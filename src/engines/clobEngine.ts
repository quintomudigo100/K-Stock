import Decimal from 'decimal.js';
import EventEmitter from 'eventemitter3';
import { v4 as uuidv4 } from 'uuid';
import { createMachine } from 'xstate';
import {
  BLUEPRINT_CONSTRAINTS,
  type ClobOrder,
  type LiquidityPool,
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

export interface SpotDexPricing {
  dexReferencePrice: number;
  buyPrice: number;
  sellPrice: number;
  spreadRate: number;
  hasPool: boolean;
}

/**
 * Computes fixed 0.1% Spot Trading spread around the live DEX liquidity price:
 * - Buy Price  = Liquidity Market Price * 1.001 (+0.1% spread -> platform revenue)
 * - Sell Price = Liquidity Market Price * 0.999 (-0.1% spread -> platform revenue)
 */
export function getSpotPricingFromDex(
  companyPrice: number,
  pool?: LiquidityPool,
  spreadRate: number = BLUEPRINT_CONSTRAINTS.CLOB_SPREAD_FEE_RATE,
): SpotDexPricing {
  const hasPool = Boolean(pool && pool.shareReserve > 0 && pool.kshReserve > 0);
  const rawDex = hasPool && pool
    ? new Decimal(pool.kshReserve).div(pool.shareReserve)
    : new Decimal(Math.max(0.01, companyPrice));
  const rate = new Decimal(spreadRate);

  return {
    dexReferencePrice: Number(rawDex.toFixed(4)),
    buyPrice: Number(rawDex.mul(new Decimal(1).plus(rate)).toFixed(4)),
    sellPrice: Number(rawDex.mul(new Decimal(1).minus(rate)).toFixed(4)),
    spreadRate: rate.toNumber(),
    hasPool,
  };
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
  const spreadKsh =
    bestBid !== null && bestAsk !== null
      ? Number(new Decimal(bestAsk).minus(bestBid).toFixed(2))
      : null;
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

export interface CounterpartySettlement {
  tradeId: string;
  orderId: string;
  recipientUid: string;
  symbol: string;
  creditKsh: number;
  creditShares: number;
  execPrice: number;
}

export interface PoolReserveMutation {
  shareReserve: number;
  kshReserve: number;
  kInvariant: number;
  feesEarnedTreasuryKsh: number;
  swapCount: number;
  spotPriceAfter: number;
}

export interface ClobMatchResult {
  incomingOrder: ClobOrder;
  updatedCounterOrders: ClobOrder[];
  counterpartySettlements: CounterpartySettlement[];
  executedTrades: TradeExecution[];
  poolMutation: PoolReserveMutation | null;
  lastTradePrice: number | null;
  totalVolumeKsh: number;
  totalSpreadFeeKsh: number;
  takerKshDelta: number;
  takerShareDelta: number;
  lockedKshRemaining: number;
  unusedKshRefunded: number;
}

/**
 * Price-time priority CLOB + DEX Liquidity Spot Settlement Engine.
 * - Matches crossing resting CLOB orders first (generating counterparty settlement records).
 * - Settles remaining Market Orders & price-crossing Limit Orders immediately at the
 *   0.1% spread DEX reference price (Buy = DEX * 1.001, Sell = DEX * 0.999).
 * - Computes exact taker balance deltas, pool reserve mutations, and unused locked KSH refunds.
 */
export function matchClobOrder(params: {
  symbol: string;
  userUid: string;
  side: OrderSide;
  orderType: OrderType;
  price: number;
  quantity: number;
  restingOrders: ClobOrder[];
  companyPrice: number;
  pool?: LiquidityPool;
  spreadFeeRate?: number;
}): ClobMatchResult {
  const now = new Date().toISOString();
  const orderId = `ord-${uuidv4().slice(0, 12)}`;
  const spreadRate = params.spreadFeeRate ?? BLUEPRINT_CONSTRAINTS.CLOB_SPREAD_FEE_RATE;
  const spot = getSpotPricingFromDex(params.companyPrice, params.pool, spreadRate);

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
      if (params.side === 'buy') {
        if (a.price !== b.price) return a.price - b.price;
      } else {
        if (a.price !== b.price) return b.price - a.price;
      }
      return new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime();
    });

  const updatedCounterOrders: ClobOrder[] = [];
  const counterpartySettlements: CounterpartySettlement[] = [];
  const executedTrades: TradeExecution[] = [];

  let totalVolumeKsh = new Decimal(0);
  let totalSpreadFeeKsh = new Decimal(0);
  let takerKshSpentOrReceived = new Decimal(0);
  let lastTradePrice: number | null = null;

  // Step 1: Match against crossing resting CLOB limit orders (no worse than live DEX spread price for market orders)
  for (const maker of candidates) {
    if (remainingQty.lte(0)) break;

    if (params.orderType === 'limit') {
      if (params.side === 'buy' && maker.price > params.price) break;
      if (params.side === 'sell' && maker.price < params.price) break;
    } else {
      // Market order only takes resting CLOB orders that beat or equal the DEX Spot execution price
      if (params.side === 'buy' && maker.price > spot.buyPrice) break;
      if (params.side === 'sell' && maker.price < spot.sellPrice) break;
    }

    const makerRemaining = new Decimal(maker.quantity).minus(maker.filledQuantity);
    const matchQty = Decimal.min(remainingQty, makerRemaining);
    if (matchQty.lte(0)) continue;

    const execPrice = new Decimal(maker.price);
    const notionalKsh = execPrice.mul(matchQty);
    const feeKsh = notionalKsh.mul(spreadRate);

    remainingQty = remainingQty.minus(matchQty);
    filledQty = filledQty.plus(matchQty);
    totalVolumeKsh = totalVolumeKsh.plus(notionalKsh);
    totalSpreadFeeKsh = totalSpreadFeeKsh.plus(feeKsh);
    lastTradePrice = Number(execPrice.toFixed(4));

    if (params.side === 'buy') {
      const cappedByLimit =
        params.orderType === 'limit' && execPrice.mul(new Decimal(1).plus(spreadRate)).gt(params.price);
      const buyerCharge = cappedByLimit ? notionalKsh : notionalKsh.plus(feeKsh);
      const sellerCredit = cappedByLimit ? notionalKsh.minus(feeKsh) : notionalKsh;
      takerKshSpentOrReceived = takerKshSpentOrReceived.minus(buyerCharge);
      counterpartySettlements.push({
        tradeId: '',
        orderId: maker.id,
        recipientUid: maker.userUid,
        symbol: params.symbol,
        creditKsh: Number(sellerCredit.toFixed(2)),
        creditShares: 0,
        execPrice: Number(execPrice.toFixed(2)),
      });
    } else {
      // Taker (seller) receives notional minus 0.1% spread
      const sellerProceeds = notionalKsh.minus(feeKsh);
      takerKshSpentOrReceived = takerKshSpentOrReceived.plus(sellerProceeds);
      // Maker (buyer) already locked notional at maker.price; receives shares
      counterpartySettlements.push({
        tradeId: '',
        orderId: maker.id,
        recipientUid: maker.userUid,
        symbol: params.symbol,
        creditKsh: 0,
        creditShares: Number(matchQty.toFixed(6)),
        execPrice: Number(execPrice.toFixed(2)),
      });
    }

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

    counterpartySettlements[counterpartySettlements.length - 1].tradeId = trade.id;
    executedTrades.push(trade);
    clobEvents.emit('trade.executed', trade);
  }

  // Step 2: Settle remaining Market order or crossing Limit order directly at 0.1% DEX reference spread
  const crossesMarketLimit =
    params.orderType === 'limit' &&
    ((params.side === 'buy' && params.price >= spot.buyPrice) ||
      (params.side === 'sell' && params.price <= spot.sellPrice));

  let poolMutation: PoolReserveMutation | null = null;

  if (remainingQty.gt(0) && (params.orderType === 'market' || crossesMarketLimit)) {
    const qtyNum = Number(remainingQty.toFixed(6));
    const refDex = new Decimal(spot.dexReferencePrice);
    const execPrice = new Decimal(params.side === 'buy' ? spot.buyPrice : spot.sellPrice);
    const baseNotional = refDex.mul(qtyNum);
    const totalExecKsh = execPrice.mul(qtyNum);
    const spreadRevenue = baseNotional.mul(spreadRate);

    if (params.side === 'buy') {
      takerKshSpentOrReceived = takerKshSpentOrReceived.minus(totalExecKsh);
    } else {
      takerKshSpentOrReceived = takerKshSpentOrReceived.plus(totalExecKsh);
    }

    totalVolumeKsh = totalVolumeKsh.plus(totalExecKsh);
    totalSpreadFeeKsh = totalSpreadFeeKsh.plus(spreadRevenue);
    filledQty = filledQty.plus(qtyNum);
    remainingQty = new Decimal(0);

    // Update DEX liquidity pool reserves if pool exists and has adequate depth
    let marketPriceAfter = spot.dexReferencePrice;
    if (params.pool && params.pool.shareReserve > 0 && params.pool.kshReserve > 0) {
      if (params.side === 'buy' && params.pool.shareReserve > qtyNum * 1.02) {
        const nextShares = Number(new Decimal(params.pool.shareReserve).minus(qtyNum).toFixed(6));
        const nextKsh = Number(new Decimal(params.pool.kshReserve).plus(baseNotional).toFixed(4));
        const nextK = Number(new Decimal(nextShares).mul(nextKsh).toFixed(4));
        marketPriceAfter = Number(new Decimal(nextKsh).div(nextShares).toFixed(4));
        poolMutation = {
          shareReserve: nextShares,
          kshReserve: nextKsh,
          kInvariant: nextK,
          feesEarnedTreasuryKsh: Number(
            new Decimal(params.pool.feesEarnedTreasuryKsh).plus(spreadRevenue).toFixed(4),
          ),
          swapCount: params.pool.swapCount + 1,
          spotPriceAfter: marketPriceAfter,
        };
      } else if (
        params.side === 'sell' &&
        params.pool.kshReserve > baseNotional.toNumber() * 1.02
      ) {
        const nextShares = Number(new Decimal(params.pool.shareReserve).plus(qtyNum).toFixed(6));
        const nextKsh = Number(new Decimal(params.pool.kshReserve).minus(baseNotional).toFixed(4));
        const nextK = Number(new Decimal(nextShares).mul(nextKsh).toFixed(4));
        marketPriceAfter = Number(new Decimal(nextKsh).div(nextShares).toFixed(4));
        poolMutation = {
          shareReserve: nextShares,
          kshReserve: nextKsh,
          kInvariant: nextK,
          feesEarnedTreasuryKsh: Number(
            new Decimal(params.pool.feesEarnedTreasuryKsh).plus(spreadRevenue).toFixed(4),
          ),
          swapCount: params.pool.swapCount + 1,
          spotPriceAfter: marketPriceAfter,
        };
      }
    }

    lastTradePrice = Number(execPrice.toFixed(4));

    const trade: TradeExecution = {
      id: `trd-${uuidv4().slice(0, 12)}`,
      symbol: params.symbol,
      buyerUid: params.side === 'buy' ? params.userUid : `dex-${params.symbol}`,
      sellerUid: params.side === 'sell' ? params.userUid : `dex-${params.symbol}`,
      executionType: 'CLOB',
      side: params.side,
      price: Number(execPrice.toFixed(2)),
      quantity: qtyNum,
      totalKsh: Number(totalExecKsh.toFixed(2)),
      feeKsh: Number(spreadRevenue.toFixed(4)),
      createdAt: now,
    };

    executedTrades.push(trade);
    clobEvents.emit('trade.executed', trade);
  }

  // Step 3: Compute Order Lifecycle Status & Taker Asset Deltas (locking unfilled limit balances)
  let incomingStatus: OrderLifecycleStatus = 'Open';
  if (filledQty.gte(new Decimal(params.quantity).minus(0.000001))) {
    incomingStatus = 'Settled';
  } else if (params.orderType === 'market') {
    incomingStatus = filledQty.gt(0) ? 'Settled' : 'Cancelled';
  } else if (filledQty.gt(0)) {
    incomingStatus = 'Partially Filled';
  }

  const remainingNum = Math.max(0, Number(remainingQty.toFixed(6)));
  const lockedKshRemaining =
    params.orderType === 'limit' && params.side === 'buy' && remainingNum > 0
      ? Number(new Decimal(params.price).mul(remainingNum).toFixed(2))
      : 0;

  // For limit buys, total KSH deducted from wallet = executed cost + KSH locked for unfilled portion
  const takerKshDelta =
    params.side === 'buy'
      ? Number(takerKshSpentOrReceived.minus(lockedKshRemaining).toFixed(2))
      : Number(takerKshSpentOrReceived.toFixed(2));

  // Unused KSH released if limit buy executed below limit price
  const maxLimitLock = new Decimal(params.price).mul(params.quantity);
  const unusedKshRefunded =
    params.orderType === 'limit' && params.side === 'buy' && filledQty.gt(0)
      ? Math.max(0, Number(maxLimitLock.plus(takerKshDelta).toFixed(2)))
      : 0;

  // For buys, user gains filled shares; for sells, user deducts full submitted quantity (locked + sold)
  const takerShareDelta =
    params.side === 'buy'
      ? Number(filledQty.toFixed(6))
      : -Number(new Decimal(params.quantity).toFixed(6));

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
    counterpartySettlements,
    executedTrades,
    poolMutation,
    lastTradePrice,
    totalVolumeKsh: Number(totalVolumeKsh.toFixed(2)),
    totalSpreadFeeKsh: Number(totalSpreadFeeKsh.toFixed(4)),
    takerKshDelta,
    takerShareDelta,
    lockedKshRemaining,
    unusedKshRefunded,
  };
}
