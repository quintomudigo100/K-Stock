import Decimal from 'decimal.js';
import type { ClobOrder, CompanyStock, ShareHolding } from '../types/exchange';

export const CREATOR_LOCK_REJECTION_MESSAGE =
  'These shares are creator-reserved shares and cannot be sold. Only shares purchased from the market are eligible for sale.';

export interface ResolvedShareLockBreakdown {
  totalOwned: number;
  lockedCreatorShares: number;
  sellableShares: number;
  reservedForLiquidity: number;
  openSellOrderEscrow: number;
  marketPurchasedShares: number;
  maxSellable: number;
  isCreator: boolean;
}

/**
 * Authoritative client-side breakdown matching Firestore security rule invariants.
 * Gracefully derives locked vs. sellable balances for legacy holding records
 * created before lockedCreatorShares/sellableShares fields were persisted.
 */
export function resolveShareLockBreakdown(params: {
  holding?: ShareHolding | null;
  company?: CompanyStock | null;
  userUid?: string | null;
  orders?: ClobOrder[];
}): ResolvedShareLockBreakdown {
  const { holding, company, userUid, orders } = params;
  const isCreator = Boolean(company && userUid && company.creatorUid === userUid);
  const totalOwned = holding ? Math.max(0, new Decimal(holding.quantity || 0).toDecimalPlaces(8).toNumber()) : 0;

  let lockedCreatorShares = 0;
  let sellableShares = 0;

  if (holding) {
    const hasExplicitLocked =
      typeof holding.lockedCreatorShares === 'number' && Number.isFinite(holding.lockedCreatorShares);
    const hasExplicitSellable =
      typeof holding.sellableShares === 'number' && Number.isFinite(holding.sellableShares);

    if (hasExplicitLocked) {
      lockedCreatorShares = Decimal.min(
        totalOwned,
        Decimal.max(0, new Decimal(holding.lockedCreatorShares!)),
      )
        .toDecimalPlaces(8)
        .toNumber();
      if (hasExplicitSellable) {
        sellableShares = Decimal.min(
          new Decimal(totalOwned).minus(lockedCreatorShares),
          Decimal.max(0, new Decimal(holding.sellableShares!)),
        )
          .toDecimalPlaces(8)
          .toNumber();
      } else {
        sellableShares = Decimal.max(0, new Decimal(totalOwned).minus(lockedCreatorShares))
          .toDecimalPlaces(8)
          .toNumber();
      }
    } else if (isCreator && company) {
      // Legacy fallback: creator-reserved supply up to total owned stays locked
      const legacyReserve = Math.max(0, Number(company.creatorReservedSupply ?? 0));
      lockedCreatorShares = Decimal.min(totalOwned, legacyReserve).toDecimalPlaces(8).toNumber();
      sellableShares = Decimal.max(0, new Decimal(totalOwned).minus(lockedCreatorShares))
        .toDecimalPlaces(8)
        .toNumber();
    } else {
      lockedCreatorShares = 0;
      sellableShares = totalOwned;
    }
  }

  // Open resting sell limit orders by this user already escrowed market-purchased shares
  const openSellOrderEscrow =
    orders && userUid && company
      ? orders
          .filter(
            (o) =>
              o.symbol === company.symbol &&
              o.userUid === userUid &&
              o.side === 'sell' &&
              (o.status === 'Open' || o.status === 'Partially Filled'),
          )
          .reduce(
            (sum, o) =>
              sum.plus(Decimal.max(0, new Decimal(o.quantity).minus(o.filledQuantity))),
            new Decimal(0),
          )
          .toDecimalPlaces(8)
          .toNumber()
      : 0;

  const marketPurchasedShares = new Decimal(sellableShares)
    .plus(openSellOrderEscrow)
    .toDecimalPlaces(8)
    .toNumber();

  return {
    totalOwned,
    lockedCreatorShares,
    sellableShares,
    reservedForLiquidity: lockedCreatorShares,
    openSellOrderEscrow,
    marketPurchasedShares,
    maxSellable: sellableShares,
    isCreator,
  };
}

/**
 * Splits a liquidity deposit between locked creator shares (consumed first)
 * and sellable market-purchased shares (overflow only).
 */
export function allocateLiquidityShares(
  lockedCreatorShares: number,
  sellableShares: number,
  depositShares: number,
): {
  fromLocked: number;
  fromSellable: number;
  nextLocked: number;
  nextSellable: number;
  nextTotal: number;
} {
  const lockedDec = Decimal.max(0, new Decimal(lockedCreatorShares || 0));
  const sellableDec = Decimal.max(0, new Decimal(sellableShares || 0));
  const depositDec = Decimal.max(0, new Decimal(depositShares || 0));

  const fromLocked = Decimal.min(lockedDec, depositDec);
  const fromSellable = Decimal.min(sellableDec, Decimal.max(0, depositDec.minus(fromLocked)));
  const nextLocked = Decimal.max(0, lockedDec.minus(fromLocked));
  const nextSellable = Decimal.max(0, sellableDec.minus(fromSellable));
  const nextTotal = nextLocked.plus(nextSellable);

  return {
    fromLocked: fromLocked.toDecimalPlaces(8).toNumber(),
    fromSellable: fromSellable.toDecimalPlaces(8).toNumber(),
    nextLocked: nextLocked.toDecimalPlaces(8).toNumber(),
    nextSellable: nextSellable.toDecimalPlaces(8).toNumber(),
    nextTotal: nextTotal.toDecimalPlaces(8).toNumber(),
  };
}
