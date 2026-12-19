import type { NewTradeEvent, OhlcvCandle, Timeframe, TradeExecution } from '../types/exchange';
import { generateMarketCandles } from './indicatorsEngine';

export const CANDLE_TIMEFRAME_SECONDS: Record<Timeframe, number> = {
  '1s': 1,
  '1m': 60,
  '5m': 300,
  '15m': 900,
  '1h': 3600,
  '1D': 86400,
};

export function alignCandleBucketSec(timestampMs: number, timeframe: Timeframe): number {
  const step = CANDLE_TIMEFRAME_SECONDS[timeframe];
  const sec = Math.floor(timestampMs / 1000);
  return sec - (sec % step);
}

export interface CandleMutationResult {
  candles: OhlcvCandle[];
  updatedCandle: OhlcvCandle;
  previousCandle: OhlcvCandle | null;
  isNewCandle: boolean;
}

/**
 * Applies a single executed trade into the OHLCV candle array:
 * - First trade in a new time bucket creates Open=High=Low=Close=price, Volume=qty.
 * - Subsequent trades in the same bucket update High, Low, Close, and Volume+=qty.
 */
export function applyTradeToCandleSeries(
  existing: OhlcvCandle[],
  trade: NewTradeEvent,
  timeframe: Timeframe,
): CandleMutationResult {
  const bucketSec = alignCandleBucketSec(trade.timestamp, timeframe);
  const price = Number(trade.price.toFixed(12));
  const qty = Number(Math.max(1e-8, trade.quantity).toFixed(8));

  const next = [...existing];
  const last = next[next.length - 1];

  if (!last || bucketSec > last.time) {
    // Fill continuity gap if bucket jumped slightly, or append new candle
    const openPx = price;
    const created: OhlcvCandle = {
      time: bucketSec,
      open: openPx,
      high: price,
      low: price,
      close: price,
      volume: qty,
    };
    next.push(created);
    if (next.length > 360) next.shift();
    return {
      candles: next,
      updatedCandle: created,
      previousCandle: last ?? null,
      isNewCandle: true,
    };
  }

  // Locate matching bucket (usually the tail candle)
  let targetIdx = -1;
  for (let i = next.length - 1; i >= 0; i--) {
    if (next[i].time === bucketSec) {
      targetIdx = i;
      break;
    }
    if (next[i].time < bucketSec) break;
  }

  if (targetIdx === -1) {
    // Trade falls in between historical buckets: update nearest preceding or insert sorted
    const created: OhlcvCandle = {
      time: bucketSec,
      open: price,
      high: price,
      low: price,
      close: price,
      volume: qty,
    };
    next.push(created);
    next.sort((a, b) => a.time - b.time);
    return {
      candles: next,
      updatedCandle: created,
      previousCandle: null,
      isNewCandle: true,
    };
  }

  const prev = next[targetIdx];
  const updated: OhlcvCandle = {
    time: prev.time,
    open: prev.open,
    high: Number(Math.max(prev.high, price).toFixed(12)),
    low: Number(Math.min(prev.low, price).toFixed(12)),
    close: price,
    volume: Number((prev.volume + qty).toFixed(8)),
  };
  next[targetIdx] = updated;

  return {
    candles: next,
    updatedCandle: updated,
    previousCandle: prev,
    isNewCandle: false,
  };
}

/**
 * Generates an accurate OHLCV series combining seeded pre-market context with
 * every real executed trade from Firestore & live NEW_TRADE stream events.
 */
export function buildRealTimeCandlesFromTrades(params: {
  symbol: string;
  timeframe: Timeframe;
  currentPrice: number;
  prevPrice24h: number;
  trades: TradeExecution[];
  liveTicks?: NewTradeEvent[];
  baselineCount?: number;
}): OhlcvCandle[] {
  const {
    symbol,
    timeframe,
    currentPrice,
    prevPrice24h,
    trades,
    liveTicks = [],
    baselineCount = 96,
  } = params;

  const symbolTrades = trades
    .filter((t) => t.symbol === symbol && t.price > 0 && t.quantity > 0)
    .map((t) => ({
      event: 'NEW_TRADE' as const,
      symbol: t.symbol,
      price: t.price,
      quantity: t.quantity,
      side: (t.side === 'buy' ? 'BUY' : 'SELL') as 'BUY' | 'SELL',
      timestamp: Date.parse(t.createdAt) || Date.now(),
      tradeId: t.id,
    }));

  const seenTradeIds = new Set(symbolTrades.map((t) => t.tradeId).filter(Boolean));
  const mergedTrades: NewTradeEvent[] = [...symbolTrades];

  for (const tick of liveTicks) {
    if (tick.symbol !== symbol) continue;
    if (tick.tradeId && seenTradeIds.has(tick.tradeId)) continue;
    mergedTrades.push(tick);
  }

  mergedTrades.sort((a, b) => a.timestamp - b.timestamp);

  // Anchor baseline price cleanly to earliest real trade or prevPrice24h
  const anchorPrice = mergedTrades.length > 0 ? mergedTrades[0].price : currentPrice;
  const baseCandles = generateMarketCandles(
    symbol,
    anchorPrice,
    prevPrice24h,
    timeframe,
    baselineCount,
  );

  if (mergedTrades.length === 0) {
    return baseCandles;
  }

  // Trim baseline candles at or after the first real trade bucket so real trades own all live buckets
  const firstRealBucket = alignCandleBucketSec(mergedTrades[0].timestamp, timeframe);
  let series = baseCandles.filter((c) => c.time < firstRealBucket);

  if (series.length === 0) {
    const step = CANDLE_TIMEFRAME_SECONDS[timeframe];
    series = [
      {
        time: firstRealBucket - step,
        open: anchorPrice,
        high: anchorPrice,
        low: anchorPrice,
        close: anchorPrice,
        volume: 0,
      },
    ];
  }

  for (const trade of mergedTrades) {
    series = applyTradeToCandleSeries(series, trade, timeframe).candles;
  }

  // Ensure the latest candle reflects live company.currentPrice if price moved via liquidity pool
  const tail = series[series.length - 1];
  const nowBucket = alignCandleBucketSec(Date.now(), timeframe);
  if (tail && currentPrice > 0 && Math.abs(tail.close - currentPrice) > 1e-12) {
    if (nowBucket === tail.time) {
      series[series.length - 1] = {
        ...tail,
        high: Number(Math.max(tail.high, currentPrice).toFixed(12)),
        low: Number(Math.min(tail.low, currentPrice).toFixed(12)),
        close: Number(currentPrice.toFixed(12)),
      };
    }
  }

  return series;
}
