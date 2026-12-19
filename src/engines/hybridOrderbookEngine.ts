import Decimal from 'decimal.js';
import type {
  ClobOrder,
  CompanyStock,
  HybridOrderBookLevel,
  LiquidityPool,
  OrderBookRecord,
  OrderSide,
  SpreadConfigMode,
} from '../types/exchange';
import { getSpotPricingFromDex } from './clobEngine';

export interface HybridOrderBookSnapshot {
  symbol: string;
  ammPrice: number;
  spreadStepPct: number; // e.g. 0.001 = 0.10%
  spreadMode: SpreadConfigMode;
  volatilityPct: number;
  hasPool: boolean;
  /** Sell orders sorted ascending by price (Sell 1 closest to AMM, Sell 5 highest). */
  asks: HybridOrderBookLevel[];
  /** Buy orders sorted descending by price (Buy 1 closest to AMM, Buy 5 lowest). */
  bids: HybridOrderBookLevel[];
  /** Additional resting CLOB orders placed outside the 5 automated tiers. */
  extraAsks: Array<{ price: number; quantity: number; totalKsh: number; orderCount: number }>;
  extraBids: Array<{ price: number; quantity: number; totalKsh: number; orderCount: number }>;
  bestBid: number;
  bestAsk: number;
  bidDepthKsh: number;
  askDepthKsh: number;
  buyPressurePct: number;
  sellPressurePct: number;
  dominance: 'buyer' | 'seller' | 'balanced';
  maxTierQty: number;
  clobOrderCount: number;
  record: Omit<OrderBookRecord, 'updatedAt'>;
}

const TIER_WEIGHTS = [0.1, 0.16, 0.22, 0.24, 0.28]; // Inner tier tightest, deeper tiers carry more size

export function computeDynamicSpreadStep(params: {
  company: CompanyStock;
  pool?: LiquidityPool;
  orders: ClobOrder[];
  spreadMode: SpreadConfigMode;
}): { step: number; volatilityPct: number } {
  const { company, pool, orders, spreadMode } = params;
  const prev = company.prevPrice24h > 0 ? company.prevPrice24h : company.currentPrice;
  const volatilityPct =
    prev > 0 ? Math.abs((company.currentPrice - prev) / prev) * 100 : 0;

  if (spreadMode !== 'auto') {
    return {
      step: Math.max(0.0005, Math.min(0.02, spreadMode)),
      volatilityPct,
    };
  }

  // Base automated tier step = 0.10%
  let step = 0.001;

  // Liquidity factor: thinner pools widen step slightly for protection
  const liquidityKsh = pool && pool.kshReserve > 0 ? pool.kshReserve : company.volume24h;
  if (liquidityKsh < 50_000) step += 0.0008;
  else if (liquidityKsh < 250_000) step += 0.0004;
  else if (liquidityKsh > 5_000_000) step -= 0.0001;

  // Volatility factor: higher 24h swings widen step proportionally
  if (volatilityPct >= 10) step += 0.0015;
  else if (volatilityPct >= 5) step += 0.0008;
  else if (volatilityPct >= 2) step += 0.0003;

  // Volume & CLOB depth factor: active deep books tighten step toward 0.10%
  if (company.volume24h > 1_000_000) step -= 0.0002;
  const activeCount = orders.filter(
    (o) =>
      o.symbol === company.symbol &&
      (o.status === 'Open' || o.status === 'Partially Filled'),
  ).length;
  if (activeCount >= 8) step -= 0.0002;
  else if (activeCount >= 4) step -= 0.0001;

  const clamped = Math.max(0.001, Math.min(0.005, Number(step.toFixed(5))));
  return { step: clamped, volatilityPct };
}

/**
 * Generates the hybrid AMM + CLOB Order Book centered around the live AMM reference price:
 * - 5 Sell (Ask) tiers above AMM price: +1*step .. +5*step (default +0.10% .. +0.50%)
 * - 5 Buy (Bid) tiers below AMM price: -1*step .. -5*step (default -0.10% .. -0.50%)
 * - Real resting CLOB limit orders are aggregated directly into matching tiers.
 * - AMM-backed liquidity fills remaining tier depth, strictly capped by real pool reserves.
 */
export function buildHybridOrderBook(params: {
  company: CompanyStock;
  pool?: LiquidityPool;
  orders: ClobOrder[];
  spreadMode?: SpreadConfigMode;
  spreadFeeRate?: number;
}): HybridOrderBookSnapshot {
  const { company, pool, orders, spreadMode = 'auto', spreadFeeRate } = params;
  const spot = getSpotPricingFromDex(company.currentPrice, pool, spreadFeeRate);
  const ammPriceDec = new Decimal(Math.max(1e-12, spot.dexReferencePrice));
  const ammPrice = ammPriceDec.toDecimalPlaces(12).toNumber();

  const { step, volatilityPct } = computeDynamicSpreadStep({
    company,
    pool,
    orders,
    spreadMode,
  });

  // Collect active resting CLOB orders for this symbol
  const activeOrders = orders.filter(
    (o) =>
      o.symbol === company.symbol &&
      (o.status === 'Open' || o.status === 'Partially Filled') &&
      o.quantity - o.filledQuantity > 1e-12,
  );

  // Determine real AMM-backed share capacity allocated across the 5 tiers (never fake unbacked walls)
  const hasPool = Boolean(pool && pool.shareReserve > 0 && pool.kshReserve > 0);
  const askCapacityShares = hasPool && pool
    ? new Decimal(pool.shareReserve).mul(0.42)
    : new Decimal(Math.max(100, company.circulatingSupply * 0.025));
  const bidCapacityKsh = hasPool && pool
    ? new Decimal(pool.kshReserve).mul(0.42)
    : askCapacityShares.mul(ammPriceDec);

  // Build 5 Sell (Ask) tiers: tier 1 (+1*step) .. tier 5 (+5*step)
  const askBuckets: Array<{
    tierIndex: number;
    offsetPct: number;
    price: number;
    clobQty: Decimal;
    orderCount: number;
    ammQty: Decimal;
  }> = [];

  for (let i = 0; i < 5; i++) {
    const tierIndex = i + 1;
    const offsetPct = Number((step * tierIndex).toFixed(6));
    const price = ammPriceDec.mul(new Decimal(1).plus(offsetPct)).toDecimalPlaces(12).toNumber();
    const ammQty = askCapacityShares.mul(TIER_WEIGHTS[i]).toDecimalPlaces(6);
    askBuckets.push({
      tierIndex,
      offsetPct,
      price,
      clobQty: new Decimal(0),
      orderCount: 0,
      ammQty,
    });
  }

  // Build 5 Buy (Bid) tiers: tier 1 (-1*step) .. tier 5 (-5*step)
  const bidBuckets: Array<{
    tierIndex: number;
    offsetPct: number;
    price: number;
    clobQty: Decimal;
    orderCount: number;
    ammQty: Decimal;
  }> = [];

  for (let i = 0; i < 5; i++) {
    const tierIndex = i + 1;
    const offsetPct = Number((step * tierIndex).toFixed(6));
    const rawPx = ammPriceDec.mul(new Decimal(1).minus(offsetPct));
    const price = Decimal.max(new Decimal('0.000000000001'), rawPx).toDecimalPlaces(12).toNumber();
    const ammQty = bidCapacityKsh.mul(TIER_WEIGHTS[i]).div(price).toDecimalPlaces(6);
    bidBuckets.push({
      tierIndex,
      offsetPct,
      price,
      clobQty: new Decimal(0),
      orderCount: 0,
      ammQty,
    });
  }

  // Bucket real resting CLOB orders into nearest tier if within 6*step, else store in extra list
  const extraAskMap = new Map<number, { qty: Decimal; count: number }>();
  const extraBidMap = new Map<number, { qty: Decimal; count: number }>();
  const maxTierSpan = step * 5.75;

  for (const ord of activeOrders) {
    const rem = new Decimal(ord.quantity).minus(ord.filledQuantity);
    if (rem.lte(1e-12)) continue;

    const relDiff = Math.abs(ord.price - ammPrice) / ammPrice;
    const buckets = ord.side === 'sell' ? askBuckets : bidBuckets;

    if (relDiff <= maxTierSpan) {
      let bestIdx = 0;
      let bestDist = Infinity;
      for (let i = 0; i < buckets.length; i++) {
        const d = Math.abs(ord.price - buckets[i].price);
        if (d < bestDist) {
          bestDist = d;
          bestIdx = i;
        }
      }
      buckets[bestIdx].clobQty = buckets[bestIdx].clobQty.plus(rem);
      buckets[bestIdx].orderCount += 1;
    } else {
      const pxKey = new Decimal(ord.price).toDecimalPlaces(12).toNumber();
      const map = ord.side === 'sell' ? extraAskMap : extraBidMap;
      const cur = map.get(pxKey) ?? { qty: new Decimal(0), count: 0 };
      map.set(pxKey, { qty: cur.qty.plus(rem), count: cur.count + 1 });
    }
  }

  let askCum = new Decimal(0);
  let askDepthKsh = new Decimal(0);
  const asks: HybridOrderBookLevel[] = askBuckets.map((b) => {
    const totalQty = b.clobQty.plus(b.ammQty);
    askCum = askCum.plus(totalQty);
    const totalKsh = totalQty.mul(b.price);
    askDepthKsh = askDepthKsh.plus(totalKsh);
    const source: HybridOrderBookLevel['source'] =
      b.clobQty.gt(0) && b.ammQty.gt(0)
        ? 'HYBRID'
        : b.clobQty.gt(0)
          ? 'CLOB'
          : 'AMM';

    return {
      tierIndex: b.tierIndex,
      offsetPct: b.offsetPct,
      price: b.price,
      quantity: totalQty.toDecimalPlaces(8).toNumber(),
      clobQty: b.clobQty.toDecimalPlaces(8).toNumber(),
      ammQty: b.ammQty.toDecimalPlaces(8).toNumber(),
      totalKsh: totalKsh.toDecimalPlaces(8).toNumber(),
      orderCount: b.orderCount,
      cumulativeQty: askCum.toDecimalPlaces(8).toNumber(),
      source,
    };
  });

  let bidCum = new Decimal(0);
  let bidDepthKsh = new Decimal(0);
  const bids: HybridOrderBookLevel[] = bidBuckets.map((b) => {
    const totalQty = b.clobQty.plus(b.ammQty);
    bidCum = bidCum.plus(totalQty);
    const totalKsh = totalQty.mul(b.price);
    bidDepthKsh = bidDepthKsh.plus(totalKsh);
    const source: HybridOrderBookLevel['source'] =
      b.clobQty.gt(0) && b.ammQty.gt(0)
        ? 'HYBRID'
        : b.clobQty.gt(0)
          ? 'CLOB'
          : 'AMM';

    return {
      tierIndex: b.tierIndex,
      offsetPct: b.offsetPct,
      price: b.price,
      quantity: totalQty.toDecimalPlaces(8).toNumber(),
      clobQty: b.clobQty.toDecimalPlaces(8).toNumber(),
      ammQty: b.ammQty.toDecimalPlaces(8).toNumber(),
      totalKsh: totalKsh.toDecimalPlaces(8).toNumber(),
      orderCount: b.orderCount,
      cumulativeQty: bidCum.toDecimalPlaces(8).toNumber(),
      source,
    };
  });

  const extraAsks = Array.from(extraAskMap.entries())
    .sort((a, b) => a[0] - b[0])
    .slice(0, 5)
    .map(([price, info]) => ({
      price,
      quantity: info.qty.toDecimalPlaces(8).toNumber(),
      totalKsh: info.qty.mul(price).toDecimalPlaces(8).toNumber(),
      orderCount: info.count,
    }));

  const extraBids = Array.from(extraBidMap.entries())
    .sort((a, b) => b[0] - a[0])
    .slice(0, 5)
    .map(([price, info]) => ({
      price,
      quantity: info.qty.toDecimalPlaces(8).toNumber(),
      totalKsh: info.qty.mul(price).toDecimalPlaces(8).toNumber(),
      orderCount: info.count,
    }));

  const totalDepth = bidDepthKsh.plus(askDepthKsh);
  const buyPressurePct = totalDepth.gt(0)
    ? Math.round(bidDepthKsh.div(totalDepth).mul(1000).toNumber()) / 10
    : 50;
  const sellPressurePct = Math.round((100 - buyPressurePct) * 10) / 10;

  let dominance: HybridOrderBookSnapshot['dominance'] = 'balanced';
  if (buyPressurePct >= 53) dominance = 'buyer';
  else if (sellPressurePct >= 53) dominance = 'seller';

  const maxTierQty = Math.max(
    1e-12,
    ...asks.map((a) => a.quantity),
    ...bids.map((b) => b.quantity),
  );

  const record: Omit<OrderBookRecord, 'updatedAt'> = {
    stockId: company.symbol,
    ammPrice,
    spreadStepPct: step,
    bidLevels: bids.map((b) => ({
      price: b.price,
      amount: b.quantity,
      totalKsh: b.totalKsh,
      source: b.source,
    })),
    askLevels: asks.map((a) => ({
      price: a.price,
      amount: a.quantity,
      totalKsh: a.totalKsh,
      source: a.source,
    })),
  };

  return {
    symbol: company.symbol,
    ammPrice,
    spreadStepPct: step,
    spreadMode,
    volatilityPct,
    hasPool,
    asks,
    bids,
    extraAsks,
    extraBids,
    bestBid: bids[0]?.price ?? ammPrice,
    bestAsk: asks[0]?.price ?? ammPrice,
    bidDepthKsh: bidDepthKsh.toDecimalPlaces(8).toNumber(),
    askDepthKsh: askDepthKsh.toDecimalPlaces(8).toNumber(),
    buyPressurePct,
    sellPressurePct,
    dominance,
    maxTierQty,
    clobOrderCount: activeOrders.length,
    record,
  };
}

export interface AmmSyncResult {
  newAmmPrice: number;
  priceDeltaPct: number;
  syncedPool?: {
    shareReserve: number;
    kshReserve: number;
    kInvariant: number;
  };
}

/**
 * Synchronizes the AMM reference market price after a CLOB-matched trade
 * using executed volume, buy/sell pressure, and pool liquidity ratio.
 * Keeps X * Y = K invariant intact when a live AMM pool exists.
 */
export function computeSyncedAmmPrice(params: {
  currentAmmPrice: number;
  pool?: LiquidityPool;
  side: OrderSide;
  executedNotionalKsh: number;
  circulatingSupply: number;
}): AmmSyncResult {
  const { currentAmmPrice, pool, side, executedNotionalKsh, circulatingSupply } = params;
  if (currentAmmPrice <= 0 || executedNotionalKsh <= 0) {
    return { newAmmPrice: currentAmmPrice, priceDeltaPct: 0 };
  }

  const baseLiquidityKsh =
    pool && pool.kshReserve > 0
      ? pool.kshReserve
      : Math.max(50_000, circulatingSupply * currentAmmPrice * 0.1);

  // Impact proportional to trade size vs pool liquidity ratio, clamped to +/-5%
  const rawRatio = executedNotionalKsh / baseLiquidityKsh;
  const clampedImpact = Math.min(0.05, Math.max(0.0001, rawRatio * 0.65));
  const direction = side === 'buy' ? 1 : -1;
  const multiplier = new Decimal(1).plus(clampedImpact * direction);

  const newPriceDec = Decimal.max(
    new Decimal('0.000000000001'),
    new Decimal(currentAmmPrice).mul(multiplier),
  );
  const newAmmPrice = newPriceDec.toDecimalPlaces(12).toNumber();
  const priceDeltaPct = Number((clampedImpact * direction * 100).toFixed(4));

  if (pool && pool.shareReserve > 0 && pool.kshReserve > 0) {
    // Rebalance pool reserves along X * Y = K curve to reflect the synced price P' = Y'/X'
    const k = new Decimal(pool.shareReserve).mul(pool.kshReserve);
    const nextShareReserve = k.div(newPriceDec).sqrt();
    const nextKshReserve = k.div(nextShareReserve);
    return {
      newAmmPrice: nextKshReserve.div(nextShareReserve).toDecimalPlaces(12).toNumber(),
      priceDeltaPct,
      syncedPool: {
        shareReserve: nextShareReserve.toDecimalPlaces(8).toNumber(),
        kshReserve: nextKshReserve.toDecimalPlaces(8).toNumber(),
        kInvariant: nextShareReserve.mul(nextKshReserve).toDecimalPlaces(8).toNumber(),
      },
    };
  }

  return { newAmmPrice, priceDeltaPct };
}
