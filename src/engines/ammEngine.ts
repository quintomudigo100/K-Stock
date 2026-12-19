import Decimal from 'decimal.js';
import { BLUEPRINT_CONSTRAINTS, type LiquidityPool } from '../types/exchange';

export interface SwapQuote {
  inputAmount: number;
  outputAmount: number;
  feeKsh: number;
  treasuryFeeKsh: number;
  shareholderFeeKsh: number;
  effectivePrice: number;
  spotPriceBefore: number;
  spotPriceAfter: number;
  priceImpactPct: number;
  newShareReserve: number;
  newKshReserve: number;
  kInvariant: number;
}

/**
 * Constant-product AMM (X * Y = K) swap calculator with 0.1% fee:
 * 70% routed to Platform Treasury, 30% routed to Shareholders Dividend Pool.
 */
export function quoteAmmSwap(
  pool: LiquidityPool,
  direction: 'ksh_to_shares' | 'shares_to_ksh',
  rawAmountIn: number,
  feeRateOverride?: number,
): SwapQuote | null {
  if (!Number.isFinite(rawAmountIn) || rawAmountIn <= 0) return null;
  if (pool.shareReserve <= 0 || pool.kshReserve <= 0) return null;

  const xShares = new Decimal(pool.shareReserve);
  const yKsh = new Decimal(pool.kshReserve);
  const k = xShares.mul(yKsh);
  const amountIn = new Decimal(rawAmountIn);
  const feeRate = new Decimal(feeRateOverride ?? BLUEPRINT_CONSTRAINTS.SWAP_FEE_RATE);
  const spotBefore = yKsh.div(xShares);

  if (direction === 'ksh_to_shares') {
    const totalFeeKsh = amountIn.mul(feeRate);
    const treasuryFee = totalFeeKsh.mul(BLUEPRINT_CONSTRAINTS.SWAP_TREASURY_SHARE);
    const shareholderFee = totalFeeKsh.mul(BLUEPRINT_CONSTRAINTS.SWAP_SHAREHOLDER_SHARE);
    const netKshIn = amountIn.minus(totalFeeKsh);

    if (netKshIn.lte(0)) return null;

    const newKshReserve = yKsh.plus(netKshIn);
    const newShareReserve = k.div(newKshReserve);
    const sharesOut = xShares.minus(newShareReserve);

    if (sharesOut.lte(0) || newShareReserve.lte(0)) return null;

    const effectivePrice = amountIn.div(sharesOut);
    const spotAfter = newKshReserve.div(newShareReserve);
    const priceImpact = spotAfter.minus(spotBefore).abs().div(spotBefore).mul(100);

    return {
      inputAmount: amountIn.toNumber(),
      outputAmount: Number(sharesOut.toFixed(8)),
      feeKsh: Number(totalFeeKsh.toFixed(8)),
      treasuryFeeKsh: Number(treasuryFee.toFixed(8)),
      shareholderFeeKsh: Number(shareholderFee.toFixed(8)),
      effectivePrice: Number(effectivePrice.toFixed(12)),
      spotPriceBefore: Number(spotBefore.toFixed(12)),
      spotPriceAfter: Number(spotAfter.toFixed(12)),
      priceImpactPct: Number(priceImpact.toFixed(6)),
      newShareReserve: Number(newShareReserve.toFixed(8)),
      newKshReserve: Number(newKshReserve.toFixed(8)),
      kInvariant: Number(newShareReserve.mul(newKshReserve).toFixed(8)),
    };
  } else {
    // shares_to_ksh: compute gross KSH out from constant product, then deduct 0.1% KSH fee
    if (amountIn.gte(xShares.mul(0.95))) return null; // safety cap against draining pool

    const newShareReserve = xShares.plus(amountIn);
    const newKshReserveBeforeFee = k.div(newShareReserve);
    const grossKshOut = yKsh.minus(newKshReserveBeforeFee);

    if (grossKshOut.lte(0)) return null;

    const totalFeeKsh = grossKshOut.mul(feeRate);
    const treasuryFee = totalFeeKsh.mul(BLUEPRINT_CONSTRAINTS.SWAP_TREASURY_SHARE);
    const shareholderFee = totalFeeKsh.mul(BLUEPRINT_CONSTRAINTS.SWAP_SHAREHOLDER_SHARE);
    const netKshOut = grossKshOut.minus(totalFeeKsh);

    const effectivePrice = netKshOut.div(amountIn);
    const spotAfter = newKshReserveBeforeFee.div(newShareReserve);
    const priceImpact = spotBefore.minus(spotAfter).abs().div(spotBefore).mul(100);

    return {
      inputAmount: amountIn.toNumber(),
      outputAmount: Number(netKshOut.toFixed(8)),
      feeKsh: Number(totalFeeKsh.toFixed(8)),
      treasuryFeeKsh: Number(treasuryFee.toFixed(8)),
      shareholderFeeKsh: Number(shareholderFee.toFixed(8)),
      effectivePrice: Number(effectivePrice.toFixed(12)),
      spotPriceBefore: Number(spotBefore.toFixed(12)),
      spotPriceAfter: Number(spotAfter.toFixed(12)),
      priceImpactPct: Number(priceImpact.toFixed(6)),
      newShareReserve: Number(newShareReserve.toFixed(8)),
      newKshReserve: Number(newKshReserveBeforeFee.toFixed(8)),
      kInvariant: Number(newShareReserve.mul(newKshReserveBeforeFee).toFixed(8)),
    };
  }
}

/**
 * Adds permanently locked liquidity to an X * Y = K pool.
 * K only changes when additional liquidity is deposited.
 */
export function computeAddLiquidity(
  pool: LiquidityPool | undefined,
  addShares: number,
  addKsh: number,
): { shareReserve: number; kshReserve: number; kInvariant: number; spotPrice: number } {
  const s = new Decimal(pool?.shareReserve ?? 0).plus(addShares);
  const ksh = new Decimal(pool?.kshReserve ?? 0).plus(addKsh);
  const kInv = s.mul(ksh);
  const spot = ksh.div(s);

  return {
    shareReserve: Number(s.toFixed(8)),
    kshReserve: Number(ksh.toFixed(8)),
    kInvariant: Number(kInv.toFixed(8)),
    spotPrice: Number(spot.toFixed(12)),
  };
}
