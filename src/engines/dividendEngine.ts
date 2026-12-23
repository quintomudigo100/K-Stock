import Decimal from 'decimal.js';
import {
  BLUEPRINT_CONSTRAINTS,
  type DividendClaimRecord,
  type DividendEntitlement,
  type ShareHolding,
} from '../types/exchange';

export interface RevenueSplitResult {
  totalRevenueKsh: number;
  platformAllocationKsh: number;
  shareholderPoolKsh: number;
}

/**
 * Splits share trading fee revenue strictly 70% Platform / 30% Shareholders Dividend Pool.
 */
export function splitTradingRevenue(totalRevenueKsh: number): RevenueSplitResult {
  if (!Number.isFinite(totalRevenueKsh) || totalRevenueKsh <= 0) {
    return {
      totalRevenueKsh: 0,
      platformAllocationKsh: 0,
      shareholderPoolKsh: 0,
    };
  }
  const rev = new Decimal(totalRevenueKsh).toDecimalPlaces(8);
  const platform = rev.mul(BLUEPRINT_CONSTRAINTS.SWAP_TREASURY_SHARE).toDecimalPlaces(8);
  const shareholder = rev.minus(platform).toDecimalPlaces(8);
  return {
    totalRevenueKsh: rev.toNumber(),
    platformAllocationKsh: platform.toNumber(),
    shareholderPoolKsh: shareholder.toNumber(),
  };
}

export interface DividendAllocationResult {
  ownershipRatio: number;
  ownershipPct: number;
  entitledAmountKsh: number;
}

/**
 * Calculates a shareholder's proportional entitlement from a 30% shareholder dividend pool
 * using their exact share ownership snapshot at the moment the dividend pool is created.
 */
export function computeShareholderDividend(params: {
  shareholderPoolKsh: number;
  sharesOwnedAtPool: number;
  issuedSharesSnapshot: number;
}): DividendAllocationResult {
  const { shareholderPoolKsh, sharesOwnedAtPool, issuedSharesSnapshot } = params;
  if (
    !Number.isFinite(shareholderPoolKsh) ||
    shareholderPoolKsh <= 0 ||
    !Number.isFinite(sharesOwnedAtPool) ||
    sharesOwnedAtPool <= 0 ||
    !Number.isFinite(issuedSharesSnapshot) ||
    issuedSharesSnapshot <= 0
  ) {
    return {
      ownershipRatio: 0,
      ownershipPct: 0,
      entitledAmountKsh: 0,
    };
  }

  const ratio = new Decimal(sharesOwnedAtPool).div(issuedSharesSnapshot);
  const cappedRatio = ratio.gt(1) ? new Decimal(1) : ratio;
  const entitled = new Decimal(shareholderPoolKsh).mul(cappedRatio).toDecimalPlaces(6);
  const pct = cappedRatio.mul(100).toDecimalPlaces(6);

  return {
    ownershipRatio: cappedRatio.toDecimalPlaces(10).toNumber(),
    ownershipPct: pct.toNumber(),
    entitledAmountKsh: entitled.toNumber(),
  };
}

export interface SymbolDividendSummary {
  symbol: string;
  unclaimedEntitlements: DividendEntitlement[];
  legacyUnclaimedKsh: number;
  totalClaimableKsh: number;
  totalClaimedAllTimeKsh: number;
}

/**
 * Derives claimable dividends strictly from persisted database entitlement records
 * (plus any one-time pre-fix holding.unclaimedDividendsKsh not yet claimed).
 * Never synthesizes artificial or recurring 24-hour dividends.
 */
export function summarizeSymbolDividends(params: {
  symbol: string;
  userUid: string;
  holding?: ShareHolding;
  entitlements: DividendEntitlement[];
  claims: DividendClaimRecord[];
}): SymbolDividendSummary {
  const { symbol, userUid, holding, entitlements, claims } = params;

  const claimedPoolIds = new Set(
    claims
      .filter((c) => c.symbol === symbol && c.userUid === userUid)
      .map((c) => c.poolId),
  );

  const unclaimedEntitlements = entitlements.filter(
    (e) =>
      e.symbol === symbol &&
      e.userUid === userUid &&
      !e.claimed &&
      !claimedPoolIds.has(e.poolId) &&
      e.entitledAmountKsh > 0,
  );

  const entitlementsSum = unclaimedEntitlements.reduce(
    (acc, e) => acc.plus(e.entitledAmountKsh),
    new Decimal(0),
  );

  const legacyAlreadyClaimed = claimedPoolIds.has(`legacy-${symbol}`);
  const legacyUnclaimedKsh =
    !legacyAlreadyClaimed && holding && holding.unclaimedDividendsKsh > 0
      ? new Decimal(holding.unclaimedDividendsKsh).toDecimalPlaces(6).toNumber()
      : 0;

  const totalClaimableKsh = entitlementsSum
    .plus(legacyUnclaimedKsh)
    .toDecimalPlaces(4)
    .toNumber();

  const totalClaimedAllTimeKsh = claims
    .filter((c) => c.symbol === symbol && c.userUid === userUid)
    .reduce((acc, c) => acc.plus(c.claimedAmountKsh), new Decimal(0))
    .toDecimalPlaces(4)
    .toNumber();

  return {
    symbol,
    unclaimedEntitlements,
    legacyUnclaimedKsh,
    totalClaimableKsh,
    totalClaimedAllTimeKsh,
  };
}
