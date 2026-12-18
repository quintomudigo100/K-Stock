import Decimal from 'decimal.js';
import EventEmitter from 'eventemitter3';
import { v4 as uuidv4 } from 'uuid';
import { createMachine } from 'xstate';
import {
  BLUEPRINT_CONSTRAINTS,
  type ClobOrder,
  type OrderLifecycleStatus,
  type OrderSide,
  type OrderType,
  type TradeExecution,
} from '../types/exchange';

export const orderLifecycleMachine = createMachine({
  id: 'clobOrderLifecycle',
  initial: 'Created',
  states: {
    Created: { on: { VALIDATE: 'Validated', CANCEL: 'Cancelled' } },
    Validated: { on: { ACCEPT: 'Accepted', CANCEL: 'Cancelled' } },
    Accepted: { on: { OPEN: 'Open', MATCH: 'Matching' } },
    Open: { on: { MATCH: 'Matching', CANCEL: 'Cancelled' } },
    Matching: {
      on: {
        PARTIAL_FILL: 'Partially Filled',
        FILL: 'Filled',
        OPEN: 'Open',
      },
    },
    'Partially Filled': {
      on: {
        MATCH: 'Matching',
        FILL: 'Filled',
        CANCEL: 'Cancelled',
      },
    },
    Filled: { on: { SETTLE: 'Settled' } },
    Settled: { type: 'final' },
    Cancelled: { type: 'final' },
  },
});

export interface OrderBookLevel {
  price: number;
  quantity: number;
  totalKsh: number;
  orderCount: number;
  cumulativeQty: number;
}

export interface OrderBookSnapshot {
  symbol: string;
  bids: OrderBookLevel[];
  asks: OrderBookLevel[];
  bestBid: number | null;
  bestAsk: number | null;
  spreadKsh: number | null;
  spreadPct: number | null;
  midPrice: number | null;
}

export const clobEvents = new EventEmitter<{
  'order.created': (order: ClobOrder) => void;
  'trade.executed': (trade: TradeExecution) => void;
  'order.cancelled': (orderId: string) => void;
}>();

/**
 * Aggregates live Open / Partially Filled orders into price-indexed bid/ask depth levels.
 */
export function buildOrderBookSnapshot(symbol: string, orders: ClobOrder[]): OrderBookSnapshot {
  const active = orders.filter(
    (o) =>
      o.symbol === symbol &&
      (o.status === 'Open' || o.status === 'Partially Filled') &&
      o.quantity - o.filledQuantity > 0.000001,
  );

  const bidMap = new Map<number, { qty: Decimal; count: number }>();
  const askMap = new Map<number, { qty: Decimal; count: number }>();

  for (const order of active) {
    const remaining = new Decimal(order.quantity).minus(order.filledQuantity);
    const priceKey = Number(new Decimal(order.price).toFixed(2));
    const target = order.side === 'buy' ? bidMap : askMap;
    const existing = target.get(priceKey) ?? { qty: new Decimal(0), count: 0 };
    target.set(priceKey, {
      qty: existing.qty.plus(remaining),
      count: existing.count + 1,
    });
  }

  const sortedBids = Array.from(bidMap.entries()).sort((a, b) => b[0] - a[0]);
  const sortedAsks = Array.from(askMap.entries()).sort((a, b) => a[0] - b[0]);

  let bidCum = new Decimal(0);
  const bids: OrderBookLevel[] = sortedBids.slice(0, 14).map(([price, info]) => {
    bidCum = bidCum.plus(info.qty);
    return {
      price,
      quantity: Number(info.qty.toFixed(4)),
      totalKsh: Number(info.qty.mul(price).toFixed(2)),
      orderCount: info.count,
      cumulativeQty: Number(bidCum.toFixed(4)),
    };
  });

  let askCum = new Decimal(0);
  const asks: OrderBookLevel[] = sortedAsks.slice(0, 14).map(([price, info]) => {
    askCum = askCum.plus(info.qty);
    return {
      price,
      quantity: Number(info.qty.toFixed(4)),
      totalKsh: Number(info.qty.mul(price).toFixed(2)),
      orderCount: info.count,
      cumulativeQty: Number(askCum.toFixed(4)),
    };
  });

  const bestBid = bids.length > 0 ? bids[0].price : null;
  const bestAsk = asks.length > 0 ? asks[0].price : null;
  const spreadKsh = bestBid !== null && bestAsk !== null ? Number(new Decimal(bestAsk).minus(bestBid).toFixed(2)) : null;
  const midPrice =
    bestBid !== null && bestAsk !== null
      ? Number(new Decimal(bestBid).plus(bestAsk).div(2).toFixed(2))
      : bestBid ?? bestAsk;
  const spreadPct =
    spreadKsh !== null && midPrice && midPrice > 0
      ? Number(new Decimal(spreadKsh).div(midPrice).mul(100).toFixed(3))
      : null;

  return {
    symbol,
    bids,
    asks,
    bestBid,
    bestAsk,
    spreadKsh,
    spreadPct,
    midPrice,
  };
}

export interface ClobMatchResult {
  incomingOrder: ClobOrder;
  updatedCounterOrders: ClobOrder[];
  executedTrades: TradeExecution[];
  lastTradePrice: number | null;
  totalVolumeKsh: number;
  totalSpreadFeeKsh: number;
}

/**
 * Price-time priority matching engine using Decimal.js precision.
 * Matches an incoming limit or market order against resting book orders.
 */
export function matchClobOrder(params: {
  symbol: string;
  userUid: string;
  side: OrderSide;
  orderType: OrderType;
  price: number;
  quantity: number;
  restingOrders: ClobOrder[];
  spreadFeeRate?: number;
}): ClobMatchResult {
  const now = new Date().toISOString();
  const orderId = `ord-${uuidv4().slice(0, 12)}`;
  let remainingQty = new Decimal(params.quantity);
  let filledQty = new Decimal(0);

  const counterSide: OrderSide = params.side === 'buy' ? 'sell' : 'buy';
  const candidates = params.restingOrders
    .filter(
      (o) =>
        o.symbol === params.symbol &&
        o.side === counterSide &&
        o.userUid !== params.userUid &&
        (o.status === 'Open' || o.status === 'Partially Filled') &&
        o.quantity - o.filledQuantity > 0.000001,
    )
    .sort((a, b) => {
      // Price-time priority: lowest asks for buys, highest bids for sells, FIFO on tie
      if (params.side === 'buy') {
        if (a.price !== b.price) return a.price - b.price;
      } else {
        if (a.price !== b.price) return b.price - a.price;
      }
      return new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime();
    });

  const updatedCounterOrders: ClobOrder[] = [];
  const executedTrades: TradeExecution[] = [];
  let totalVolumeKsh = new Decimal(0);
  let totalSpreadFeeKsh = new Decimal(0);
  let lastTradePrice: number | null = null;
  const effectiveSpreadRate = params.spreadFeeRate ?? BLUEPRINT_CONSTRAINTS.CLOB_SPREAD_FEE_RATE;

  for (const maker of candidates) {
    if (remainingQty.lte(0)) break;

    if (params.orderType === 'limit') {
      if (params.side === 'buy' && maker.price > params.price) break;
      if (params.side === 'sell' && maker.price < params.price) break;
    }

    const makerRemaining = new Decimal(maker.quantity).minus(maker.filledQuantity);
    const matchQty = Decimal.min(remainingQty, makerRemaining);
    if (matchQty.lte(0)) continue;

    const execPrice = new Decimal(maker.price);
    const notionalKsh = execPrice.mul(matchQty);
    const feeKsh = notionalKsh.mul(effectiveSpreadRate);

    remainingQty = remainingQty.minus(matchQty);
    filledQty = filledQty.plus(matchQty);
    totalVolumeKsh = totalVolumeKsh.plus(notionalKsh);
    totalSpreadFeeKsh = totalSpreadFeeKsh.plus(feeKsh);
    lastTradePrice = execPrice.toNumber();

    const newMakerFilled = new Decimal(maker.filledQuantity).plus(matchQty).toNumber();
    const makerStatus: OrderLifecycleStatus =
      newMakerFilled >= maker.quantity - 0.000001 ? 'Settled' : 'Partially Filled';

    updatedCounterOrders.push({
      ...maker,
      filledQuantity: Number(newMakerFilled.toFixed(6)),
      status: makerStatus,
      updatedAt: now,
    });

    const trade: TradeExecution = {
      id: `trd-${uuidv4().slice(0, 12)}`,
      symbol: params.symbol,
      buyerUid: params.side === 'buy' ? params.userUid : maker.userUid,
      sellerUid: params.side === 'sell' ? params.userUid : maker.userUid,
      executionType: 'CLOB',
      side: params.side,
      price: Number(execPrice.toFixed(2)),
      quantity: Number(matchQty.toFixed(6)),
      totalKsh: Number(notionalKsh.toFixed(2)),
      feeKsh: Number(feeKsh.toFixed(4)),
      createdAt: now,
    };

    executedTrades.push(trade);
    clobEvents.emit('trade.executed', trade);
  }

  let incomingStatus: OrderLifecycleStatus = 'Open';
  if (filledQty.gte(new Decimal(params.quantity).minus(0.000001))) {
    incomingStatus = 'Settled';
  } else if (params.orderType === 'market') {
    incomingStatus = filledQty.gt(0) ? 'Settled' : 'Cancelled';
  } else if (filledQty.gt(0)) {
    incomingStatus = 'Partially Filled';
  }

  const incomingOrder: ClobOrder = {
    id: orderId,
    symbol: params.symbol,
    userUid: params.userUid,
    side: params.side,
    orderType: params.orderType,
    price: Number(new Decimal(lastTradePrice ?? params.price).toFixed(2)),
    quantity: Number(new Decimal(params.quantity).toFixed(6)),
    filledQuantity: Number(filledQty.toFixed(6)),
    status: incomingStatus,
    createdAt: now,
    updatedAt: now,
  };

  clobEvents.emit('order.created', incomingOrder);

  return {
    incomingOrder,
    updatedCounterOrders,
    executedTrades,
    lastTradePrice,
    totalVolumeKsh: Number(totalVolumeKsh.toFixed(2)),
    totalSpreadFeeKsh: Number(totalSpreadFeeKsh.toFixed(4)),
  };
}
