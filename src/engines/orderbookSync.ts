import { BTree as BTreeNamedExport } from 'sorted-btree';
import { Heap } from 'heap-js';
import type { ClobOrder } from '../types/exchange';

const BTreeCtor: typeof BTreeNamedExport =
  typeof BTreeNamedExport === 'function'
    ? BTreeNamedExport
    : ((BTreeNamedExport as unknown as { BTree?: typeof BTreeNamedExport; default?: typeof BTreeNamedExport })?.BTree ??
        (BTreeNamedExport as unknown as { default?: typeof BTreeNamedExport })?.default ??
        BTreeNamedExport);

export interface IndexedBookLevel {
  price: number;
  qty: number;
  totalKsh: number;
  orderCount: number;
  cumulativeQty: number;
}

export interface LiquidityHeatmapBand {
  price: number;
  side: 'bid' | 'ask';
  notionalKsh: number;
  intensity: number; // 0..1
}

export interface OrderbookPressureSnapshot {
  symbol: string;
  bids: IndexedBookLevel[];
  asks: IndexedBookLevel[];
  bestBid: number | null;
  bestAsk: number | null;
  midPrice: number | null;
  spreadKsh: number | null;
  bidDepthKsh: number;
  askDepthKsh: number;
  dominance: 'buyer' | 'seller' | 'balanced';
  buyPressurePct: number;
  sellPressurePct: number;
  topBidWallKsh: number;
  topAskWallKsh: number;
  heatmapBands: LiquidityHeatmapBand[];
}

export function buildIndexedOrderbook(
  symbol: string,
  orders: ClobOrder[],
): OrderbookPressureSnapshot {
  // B+Tree ordered descending for Bids (highest price first)
  const bidTree = new BTreeCtor<number, { qty: number; orderCount: number }>(
    undefined,
    (a, b) => b - a,
  );
  // B+Tree ordered ascending for Asks (lowest price first)
  const askTree = new BTreeCtor<number, { qty: number; orderCount: number }>(
    undefined,
    (a, b) => a - b,
  );

  for (let i = 0; i < orders.length; i++) {
    const ord = orders[i];
    if (
      ord.symbol !== symbol ||
      (ord.status !== 'Open' && ord.status !== 'Partially Filled')
    ) {
      continue;
    }
    const rem = Math.max(0, ord.quantity - ord.filledQuantity);
    if (rem <= 0.000001) continue;

    const px = Math.round(ord.price * 100) / 100;
    const tree = ord.side === 'buy' ? bidTree : askTree;
    const prev = tree.get(px);
    if (prev) {
      tree.set(px, { qty: prev.qty + rem, orderCount: prev.orderCount + 1 });
    } else {
      tree.set(px, { qty: rem, orderCount: 1 });
    }
  }

  // Max-heaps by notional KSH to detect institutional liquidity walls & dominance
  const bidWallHeap = new Heap<IndexedBookLevel>((a, b) => b.totalKsh - a.totalKsh);
  const askWallHeap = new Heap<IndexedBookLevel>((a, b) => b.totalKsh - a.totalKsh);

  const bids: IndexedBookLevel[] = [];
  let bidCum = 0;
  let bidDepthKsh = 0;
  bidTree.forEachPair((price, info) => {
    const totalKsh = Math.round(price * info.qty * 100) / 100;
    bidDepthKsh += totalKsh;
    bidCum += info.qty;
    const level: IndexedBookLevel = {
      price,
      qty: Math.round(info.qty * 10000) / 10000,
      totalKsh,
      orderCount: info.orderCount,
      cumulativeQty: Math.round(bidCum * 10000) / 10000,
    };
    if (bids.length < 14) bids.push(level);
    bidWallHeap.push(level);
  });

  const asks: IndexedBookLevel[] = [];
  let askCum = 0;
  let askDepthKsh = 0;
  askTree.forEachPair((price, info) => {
    const totalKsh = Math.round(price * info.qty * 100) / 100;
    askDepthKsh += totalKsh;
    askCum += info.qty;
    const level: IndexedBookLevel = {
      price,
      qty: Math.round(info.qty * 10000) / 10000,
      totalKsh,
      orderCount: info.orderCount,
      cumulativeQty: Math.round(askCum * 10000) / 10000,
    };
    if (asks.length < 14) asks.push(level);
    askWallHeap.push(level);
  });

  const bestBid = bids[0]?.price ?? null;
  const bestAsk = asks[0]?.price ?? null;
  const spreadKsh =
    bestBid !== null && bestAsk !== null
      ? Math.round((bestAsk - bestBid) * 100) / 100
      : null;
  const midPrice =
    bestBid !== null && bestAsk !== null
      ? Math.round(((bestBid + bestAsk) / 2) * 100) / 100
      : bestBid ?? bestAsk;

  const totalDepth = bidDepthKsh + askDepthKsh;
  const buyPressurePct =
    totalDepth > 0 ? Math.round((bidDepthKsh / totalDepth) * 1000) / 10 : 50;
  const sellPressurePct = Math.round((100 - buyPressurePct) * 10) / 10;

  let dominance: OrderbookPressureSnapshot['dominance'] = 'balanced';
  if (buyPressurePct >= 56) dominance = 'buyer';
  else if (sellPressurePct >= 56) dominance = 'seller';

  const topBidWallKsh = bidWallHeap.peek()?.totalKsh ?? 0;
  const topAskWallKsh = askWallHeap.peek()?.totalKsh ?? 0;
  const maxWall = Math.max(1, topBidWallKsh, topAskWallKsh);

  const heatmapBands: LiquidityHeatmapBand[] = [
    ...asks.slice(0, 8).map((a) => ({
      price: a.price,
      side: 'ask' as const,
      notionalKsh: a.totalKsh,
      intensity: Math.min(1, a.totalKsh / maxWall),
    })),
    ...bids.slice(0, 8).map((b) => ({
      price: b.price,
      side: 'bid' as const,
      notionalKsh: b.totalKsh,
      intensity: Math.min(1, b.totalKsh / maxWall),
    })),
  ];

  return {
    symbol,
    bids,
    asks,
    bestBid,
    bestAsk,
    midPrice,
    spreadKsh,
    bidDepthKsh: Math.round(bidDepthKsh * 100) / 100,
    askDepthKsh: Math.round(askDepthKsh * 100) / 100,
    dominance,
    buyPressurePct,
    sellPressurePct,
    topBidWallKsh,
    topAskWallKsh,
    heatmapBands,
  };
}
