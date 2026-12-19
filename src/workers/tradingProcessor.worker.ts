// Dedicated Web Worker for background K-STOCK market, order book, portfolio, and FX computations

export interface WorkerOrderInput {
  id: string;
  symbol: string;
  side: 'buy' | 'sell';
  price: number;
  quantity: number;
  filledQuantity: number;
  status: string;
}

export interface WorkerTradeInput {
  id: string;
  symbol: string;
  side: 'buy' | 'sell';
  price: number;
  quantity: number;
  totalKsh: number;
  feeKsh: number;
  createdAt: string;
}

export interface WorkerHoldingInput {
  symbol: string;
  quantity: number;
  avgCostKsh: number;
}

export interface WorkerCompanyPriceInput {
  symbol: string;
  currentPrice: number;
  prevPrice24h: number;
  volume24h: number;
}

export interface WorkerComputeRequest {
  requestId: number;
  symbol: string;
  orders: WorkerOrderInput[];
  trades: WorkerTradeInput[];
  holdings: WorkerHoldingInput[];
  companies: WorkerCompanyPriceInput[];
  kshBalance: number;
  lastEventTradeKsh: number;
  lastEventShares: number;
}

export interface WorkerOrderBookLevel {
  price: number;
  quantity: number;
  totalKsh: number;
  orderCount: number;
  cumulativeQty: number;
}

export interface WorkerComputeResult {
  requestId: number;
  symbol: string;
  orderBook: {
    bids: WorkerOrderBookLevel[];
    asks: WorkerOrderBookLevel[];
    bestBid: number | null;
    bestAsk: number | null;
    spreadKsh: number | null;
    spreadPct: number | null;
    midPrice: number | null;
    maxBookQty: number;
    bidDepthKsh: number;
    askDepthKsh: number;
    imbalanceRatio: number;
  };
  analytics: {
    buyVolumeKsh: number;
    sellVolumeKsh: number;
    netFlowKsh: number;
    recentVwap: number;
    volatilityPct: number;
    momentumPct: number;
    tradeVelocityPerMin: number;
    isBreakout: boolean;
  };
  portfolio: {
    totalShareValueKsh: number;
    totalCostBasisKsh: number;
    unrealizedPnlKsh: number;
    unrealizedPnlPct: number;
    totalAccountEquityKsh: number;
    symbolQuantity: number;
    symbolMarketValueKsh: number;
    symbolPnlKsh: number;
  };
  fxParams: {
    particleCount: number;
    particleSpeed: number;
    particleIntensity: 'low' | 'medium' | 'high' | 'institutional';
    webglAmplitude: number;
    webglFrequency: number;
    animationDurationMs: number;
  };
}

export function computeTradingFrame(req: WorkerComputeRequest): WorkerComputeResult {
  const { symbol, orders, trades, holdings, companies, kshBalance, lastEventTradeKsh, lastEventShares } = req;

  // 1. Order book depth & imbalance calculations
  const activeOrders = orders.filter(
    (o) =>
      o.symbol === symbol &&
      (o.status === 'Open' || o.status === 'Partially Filled') &&
      o.quantity - o.filledQuantity > 1e-12,
  );

  const bidMap = new Map<number, { qty: number; count: number }>();
  const askMap = new Map<number, { qty: number; count: number }>();

  for (let i = 0; i < activeOrders.length; i++) {
    const o = activeOrders[i];
    const rem = Math.max(0, o.quantity - o.filledQuantity);
    const priceKey = Number(o.price.toFixed(12));
    const map = o.side === 'buy' ? bidMap : askMap;
    const cur = map.get(priceKey);
    if (cur) {
      cur.qty += rem;
      cur.count += 1;
    } else {
      map.set(priceKey, { qty: rem, count: 1 });
    }
  }

  const sortedBids = Array.from(bidMap.entries()).sort((a, b) => b[0] - a[0]);
  const sortedAsks = Array.from(askMap.entries()).sort((a, b) => a[0] - b[0]);

  let bidCum = 0;
  let bidDepthKsh = 0;
  const bids: WorkerOrderBookLevel[] = sortedBids.slice(0, 14).map(([price, info]) => {
    bidCum += info.qty;
    const totalKsh = Number((info.qty * price).toFixed(8));
    bidDepthKsh += totalKsh;
    return {
      price,
      quantity: Number(info.qty.toFixed(8)),
      totalKsh,
      orderCount: info.count,
      cumulativeQty: Number(bidCum.toFixed(8)),
    };
  });

  let askCum = 0;
  let askDepthKsh = 0;
  const asks: WorkerOrderBookLevel[] = sortedAsks.slice(0, 14).map(([price, info]) => {
    askCum += info.qty;
    const totalKsh = Number((info.qty * price).toFixed(8));
    askDepthKsh += totalKsh;
    return {
      price,
      quantity: Number(info.qty.toFixed(8)),
      totalKsh,
      orderCount: info.count,
      cumulativeQty: Number(askCum.toFixed(8)),
    };
  });

  const bestBid = bids.length > 0 ? bids[0].price : null;
  const bestAsk = asks.length > 0 ? asks[0].price : null;
  const spreadKsh =
    bestBid !== null && bestAsk !== null ? Number((bestAsk - bestBid).toFixed(12)) : null;
  const midPrice =
    bestBid !== null && bestAsk !== null
      ? Number(((bestAsk + bestBid) / 2).toFixed(12))
      : bestBid ?? bestAsk;
  const spreadPct =
    spreadKsh !== null && midPrice && midPrice > 0
      ? Number(((spreadKsh / midPrice) * 100).toFixed(6))
      : null;

  const maxBookQty = Math.max(
    1e-12,
    ...asks.map((a) => a.cumulativeQty),
    ...bids.map((b) => b.cumulativeQty),
  );
  const totalDepth = bidDepthKsh + askDepthKsh;
  const imbalanceRatio = totalDepth > 0 ? (bidDepthKsh - askDepthKsh) / totalDepth : 0;

  // 2. Trade stream, volume, and price analytics
  const symbolTrades = trades.filter((t) => t.symbol === symbol);
  let buyVolumeKsh = 0;
  let sellVolumeKsh = 0;
  let sumPv = 0;
  let sumQty = 0;
  let minPrice = Infinity;
  let maxPrice = -Infinity;
  const nowMs = Date.now();
  let recentCount1Min = 0;

  for (let i = 0; i < symbolTrades.length; i++) {
    const t = symbolTrades[i];
    if (t.side === 'buy') buyVolumeKsh += t.totalKsh;
    else sellVolumeKsh += t.totalKsh;
    sumPv += t.price * t.quantity;
    sumQty += t.quantity;
    if (t.price < minPrice) minPrice = t.price;
    if (t.price > maxPrice) maxPrice = t.price;
    const tMs = Date.parse(t.createdAt);
    if (!Number.isNaN(tMs) && nowMs - tMs <= 60_000) {
      recentCount1Min += 1;
    }
  }

  const company = companies.find((c) => c.symbol === symbol);
  const currentPrice = company?.currentPrice ?? 0;
  const prevPrice = company?.prevPrice24h ?? currentPrice;
  const momentumPct = prevPrice > 0 ? ((currentPrice - prevPrice) / prevPrice) * 100 : 0;
  const recentVwap = sumQty > 0 ? sumPv / sumQty : currentPrice;
  const volatilityPct =
    minPrice < Infinity && maxPrice > 0 && recentVwap > 0
      ? ((maxPrice - minPrice) / recentVwap) * 100
      : Math.abs(momentumPct) * 0.5;
  const isBreakout = Math.abs(momentumPct) >= 3.5;

  // 3. Portfolio & valuation computations
  const priceMap = new Map<string, number>();
  for (let i = 0; i < companies.length; i++) {
    priceMap.set(companies[i].symbol, companies[i].currentPrice);
  }

  let totalShareValueKsh = 0;
  let totalCostBasisKsh = 0;
  let symbolQuantity = 0;
  let symbolMarketValueKsh = 0;
  let symbolPnlKsh = 0;

  for (let i = 0; i < holdings.length; i++) {
    const h = holdings[i];
    if (h.quantity <= 0) continue;
    const px = priceMap.get(h.symbol) ?? h.avgCostKsh;
    const mv = h.quantity * px;
    const cb = h.quantity * h.avgCostKsh;
    totalShareValueKsh += mv;
    totalCostBasisKsh += cb;
    if (h.symbol === symbol) {
      symbolQuantity = h.quantity;
      symbolMarketValueKsh = mv;
      symbolPnlKsh = mv - cb;
    }
  }

  const unrealizedPnlKsh = totalShareValueKsh - totalCostBasisKsh;
  const unrealizedPnlPct =
    totalCostBasisKsh > 0 ? (unrealizedPnlKsh / totalCostBasisKsh) * 100 : 0;
  const totalAccountEquityKsh = kshBalance + totalShareValueKsh;

  // 4. Dynamic particle & WebGL animation parameters scaled to trade value, shares, and activity
  const activityScore = Math.min(
    1,
    lastEventTradeKsh / 150_000 + lastEventShares / 1_500 + recentCount1Min * 0.08 + Math.abs(momentumPct) * 0.03,
  );
  const particleCount = Math.round(16 + activityScore * 56);
  const particleSpeed = Number((2.2 + activityScore * 5.2).toFixed(2));
  const particleIntensity: WorkerComputeResult['fxParams']['particleIntensity'] =
    activityScore > 0.72
      ? 'institutional'
      : activityScore > 0.45
        ? 'high'
        : activityScore > 0.2
          ? 'medium'
          : 'low';

  return {
    requestId: req.requestId,
    symbol,
    orderBook: {
      bids,
      asks,
      bestBid,
      bestAsk,
      spreadKsh,
      spreadPct,
      midPrice,
      maxBookQty,
      bidDepthKsh: Number(bidDepthKsh.toFixed(8)),
      askDepthKsh: Number(askDepthKsh.toFixed(8)),
      imbalanceRatio: Math.round(imbalanceRatio * 1000) / 1000,
    },
    analytics: {
      buyVolumeKsh: Number(buyVolumeKsh.toFixed(8)),
      sellVolumeKsh: Number(sellVolumeKsh.toFixed(8)),
      netFlowKsh: Number((buyVolumeKsh - sellVolumeKsh).toFixed(8)),
      recentVwap: Number(recentVwap.toFixed(12)),
      volatilityPct: Math.round(volatilityPct * 100) / 100,
      momentumPct: Math.round(momentumPct * 100) / 100,
      tradeVelocityPerMin: recentCount1Min,
      isBreakout,
    },
    portfolio: {
      totalShareValueKsh: Number(totalShareValueKsh.toFixed(8)),
      totalCostBasisKsh: Number(totalCostBasisKsh.toFixed(8)),
      unrealizedPnlKsh: Number(unrealizedPnlKsh.toFixed(8)),
      unrealizedPnlPct: Math.round(unrealizedPnlPct * 100) / 100,
      totalAccountEquityKsh: Number(totalAccountEquityKsh.toFixed(8)),
      symbolQuantity,
      symbolMarketValueKsh: Number(symbolMarketValueKsh.toFixed(8)),
      symbolPnlKsh: Number(symbolPnlKsh.toFixed(8)),
    },
    fxParams: {
      particleCount,
      particleSpeed,
      particleIntensity,
      webglAmplitude: Number((0.18 + activityScore * 0.45).toFixed(3)),
      webglFrequency: Number((1.6 + Math.min(2.5, volatilityPct * 0.25)).toFixed(3)),
      animationDurationMs: Math.round(320 - activityScore * 120),
    },
  };
}

// Worker listener
if (typeof self !== 'undefined' && typeof (self as unknown as { document?: unknown }).document === 'undefined') {
  self.onmessage = (event: MessageEvent<WorkerComputeRequest>) => {
    const res = computeTradingFrame(event.data);
    self.postMessage(res);
  };
}
