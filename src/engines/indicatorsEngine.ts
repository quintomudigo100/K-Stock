import { ATR, BollingerBands, EMA, MACD, RSI, SMA, VWAP } from 'technicalindicators';
import type { OhlcvCandle, TechnicalAnalysisSummary, Timeframe } from '../types/exchange';

const TIMEFRAME_SECONDS: Record<Timeframe, number> = {
  '1s': 1,
  '1m': 60,
  '5m': 300,
  '15m': 900,
  '1h': 3600,
  '1D': 86400,
};

/**
 * Generates deterministic + reactive multi-timeframe OHLCV candles anchored to currentPrice.
 */
export function generateMarketCandles(
  symbol: string,
  currentPrice: number,
  prevPrice24h: number,
  timeframe: Timeframe,
  count = 120,
): OhlcvCandle[] {
  const stepSec = TIMEFRAME_SECONDS[timeframe];
  const nowSec = Math.floor(Date.now() / 1000);
  const alignedEnd = nowSec - (nowSec % stepSec);

  // Seeded deterministic pseudo-random generator per symbol
  let seed = 0;
  for (let i = 0; i < symbol.length; i++) {
    seed = (seed * 31 + symbol.charCodeAt(i)) % 1000003;
  }
  const nextRand = () => {
    seed = (seed * 1664525 + 1013904223) % 4294967296;
    return seed / 4294967296;
  };

  const candles: OhlcvCandle[] = [];
  const startPrice = prevPrice24h > 0 ? prevPrice24h * 0.96 : currentPrice * 0.94;
  let price = startPrice;
  const driftPerBar = (currentPrice - startPrice) / count;

  for (let i = 0; i < count; i++) {
    const time = alignedEnd - (count - 1 - i) * stepSec;
    const volatility = currentPrice * (timeframe === '1D' ? 0.022 : timeframe === '1h' ? 0.012 : timeframe === '1s' ? 0.0025 : 0.008);
    const wave = Math.sin(i * 0.24) * volatility * 0.55;
    const shock = (nextRand() - 0.48) * volatility;
    const open = price;
    const minFloor = Math.max(1e-12, currentPrice * 0.05);
    const close = i === count - 1 ? currentPrice : Math.max(minFloor, open + driftPerBar + wave * 0.3 + shock);
    const wickUp = nextRand() * volatility * 0.7;
    const wickDown = nextRand() * volatility * 0.7;
    const high = Math.max(open, close) + wickUp;
    const low = Math.max(Math.max(1e-12, currentPrice * 0.025), Math.min(open, close) - wickDown);
    const volume = Math.round(1800 + nextRand() * 9500 + Math.abs(close - open) * 240);

    candles.push({
      time,
      open: Number(open.toFixed(12)),
      high: Number(high.toFixed(12)),
      low: Number(low.toFixed(12)),
      close: Number(close.toFixed(12)),
      volume,
    });
    price = close;
  }

  return candles;
}

export interface ComputedIndicators {
  sma20: Array<{ time: number; value: number }>;
  ema12: Array<{ time: number; value: number }>;
  bbUpper: Array<{ time: number; value: number }>;
  bbLower: Array<{ time: number; value: number }>;
  vwap: Array<{ time: number; value: number }>;
  rsi14: Array<{ time: number; value: number }>;
  macd: Array<{ time: number; macd: number; signal: number; histogram: number }>;
  summary: TechnicalAnalysisSummary;
}

export function computeTechnicalIndicators(candles: OhlcvCandle[]): ComputedIndicators {
  const closes = candles.map((c) => c.close);
  const highs = candles.map((c) => c.high);
  const lows = candles.map((c) => c.low);
  const volumes = candles.map((c) => c.volume);

  const smaVals = SMA.calculate({ period: 20, values: closes });
  const emaVals = EMA.calculate({ period: 12, values: closes });
  const bbVals = BollingerBands.calculate({ period: 20, stdDev: 2, values: closes });
  const rsiVals = RSI.calculate({ period: 14, values: closes });
  const macdVals = MACD.calculate({
    values: closes,
    fastPeriod: 12,
    slowPeriod: 26,
    signalPeriod: 9,
    SimpleMAOscillator: false,
    SimpleMASignal: false,
  });
  const atrVals = ATR.calculate({ high: highs, low: lows, close: closes, period: 14 });
  const vwapVals = VWAP.calculate({ high: highs, low: lows, close: closes, volume: volumes });

  const align = <T, R>(arr: T[], mapFn: (val: T, time: number) => R): R[] => {
    const offset = candles.length - arr.length;
    return arr.map((val, idx) => mapFn(val, candles[offset + idx].time));
  };

  const sma20 = align(smaVals, (value, time) => ({ time, value: Number(value.toFixed(12)) }));
  const ema12 = align(emaVals, (value, time) => ({ time, value: Number(value.toFixed(12)) }));
  const bbUpper = align(bbVals, (v, time) => ({ time, value: Number(v.upper.toFixed(12)) }));
  const bbLower = align(bbVals, (v, time) => ({ time, value: Number(v.lower.toFixed(12)) }));
  const vwap = align(vwapVals, (value, time) => ({ time, value: Number(value.toFixed(12)) }));
  const rsi14 = align(rsiVals, (value, time) => ({ time, value: Number(value.toFixed(2)) }));
  const macd = align(macdVals, (v, time) => ({
    time,
    macd: Number((v.MACD ?? 0).toFixed(8)),
    signal: Number((v.signal ?? 0).toFixed(8)),
    histogram: Number((v.histogram ?? 0).toFixed(8)),
  }));

  // Linear regression over last 24 candles for AI trend & price forecast
  const lookback = candles.slice(-24);
  const n = lookback.length;
  let sumX = 0;
  let sumY = 0;
  let sumXY = 0;
  let sumXX = 0;
  for (let i = 0; i < n; i++) {
    sumX += i;
    sumY += lookback[i].close;
    sumXY += i * lookback[i].close;
    sumXX += i * i;
  }
  const slope = n > 1 ? (n * sumXY - sumX * sumY) / (n * sumXX - sumX * sumX || 1) : 0;
  const lastPrice = closes[closes.length - 1] ?? 0;
  const latestRsi = rsi14[rsi14.length - 1]?.value ?? 50;
  const latestMacdHist = macd[macd.length - 1]?.histogram ?? 0;
  const latestSma = sma20[sma20.length - 1]?.value ?? lastPrice;
  const latestEma = ema12[ema12.length - 1]?.value ?? lastPrice;
  const latestVwap = vwap[vwap.length - 1]?.value ?? lastPrice;
  const latestAtr = atrVals[atrVals.length - 1] ?? lastPrice * 0.01;
  const latestBbUpper = bbUpper[bbUpper.length - 1]?.value ?? lastPrice * 1.03;
  const latestBbLower = bbLower[bbLower.length - 1]?.value ?? lastPrice * 0.97;

  const recentLow = Math.min(...lookback.map((c) => c.low));
  const recentHigh = Math.max(...lookback.map((c) => c.high));

  let regime: TechnicalAnalysisSummary['regime'] = 'Sideways Consolidation';
  let confidence = 68;

  if (lastPrice > latestBbUpper * 0.995 && slope > 0) {
    regime = 'Upside Breakout';
    confidence = 84;
  } else if (latestRsi >= 72 || latestRsi <= 28) {
    regime = 'Reversal Watch';
    confidence = 76;
  } else if (slope > lastPrice * 0.0012 && latestMacdHist > 0) {
    regime = 'Bullish Trend';
    confidence = 81;
  } else if (slope < -lastPrice * 0.0012 && latestMacdHist < 0) {
    regime = 'Bearish Trend';
    confidence = 79;
  }

  const predictedNextPrice = Number(
    Math.max(Math.max(1e-12, lastPrice * 0.05), lastPrice + slope * 3 + latestMacdHist * 0.25).toFixed(12),
  );

  return {
    sma20,
    ema12,
    bbUpper,
    bbLower,
    vwap,
    rsi14,
    macd,
    summary: {
      regime,
      confidence,
      predictedNextPrice,
      rsi14: Number(latestRsi.toFixed(1)),
      macdHistogram: Number(latestMacdHist.toFixed(8)),
      sma20: Number(latestSma.toFixed(12)),
      ema12: Number(latestEma.toFixed(12)),
      vwap: Number(latestVwap.toFixed(12)),
      atr14: Number(latestAtr.toFixed(12)),
      supportLevel: Number(Math.max(recentLow, latestBbLower).toFixed(12)),
      resistanceLevel: Number(Math.min(recentHigh, latestBbUpper).toFixed(12)),
    },
  };
}
