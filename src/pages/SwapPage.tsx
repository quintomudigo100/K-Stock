import { useMemo, useState } from 'react';
import { AlertTriangle, ArrowDownUp, ArrowLeftRight, Lock } from 'lucide-react';
import { CompanyAvatar } from '../components/CompanyAvatar';
import { quoteAmmSwap } from '../engines/ammEngine';
import { useExchangeStore } from '../store/useExchangeStore';
import { formatKsh } from '../utils/formatters';
import { CREATOR_LOCK_REJECTION_MESSAGE, resolveShareLockBreakdown } from '../utils/shareLocks';

export function SwapPage() {
  const {
    account,
    companies,
    holdings,
    orders,
    pools,
    feeConfig,
    selectedSymbol,
    setSelectedSymbol,
    setActivePage,
    executeAmmSwap,
  } = useExchangeStore();

  const [direction, setDirection] = useState<'ksh_to_shares' | 'shares_to_ksh'>('ksh_to_shares');
  const [amountIn, setAmountIn] = useState<string>('5000');
  const [swapping, setSwapping] = useState(false);

  const approvedCompanies = useMemo(
    () => companies.filter((c) => c.approvalStatus === 'approved'),
    [companies],
  );

  const company = useMemo(
    () => approvedCompanies.find((c) => c.symbol === selectedSymbol) ?? approvedCompanies[0],
    [approvedCompanies, selectedSymbol],
  );
  const pool = useMemo(
    () => pools.find((p) => p.symbol === company?.symbol),
    [pools, company],
  );
  const holding = useMemo(
    () => holdings.find((h) => h.symbol === company?.symbol),
    [holdings, company],
  );
  const lockInfo = useMemo(
    () =>
      resolveShareLockBreakdown({
        holding,
        company,
        userUid: account.uid,
        orders,
      }),
    [holding, company, account.uid, orders],
  );

  const numericAmount = Number(amountIn) || 0;
  const attemptsLockedSwap =
    direction === 'shares_to_ksh' &&
    numericAmount > 0 &&
    lockInfo.lockedCreatorShares > 0 &&
    numericAmount > lockInfo.maxSellable + 1e-9;
  const exceedsSellable =
    direction === 'shares_to_ksh' &&
    numericAmount > 0 &&
    numericAmount > lockInfo.maxSellable + 1e-9;

  const quote = useMemo(
    () => (pool ? quoteAmmSwap(pool, direction, numericAmount, feeConfig.swapFeeRate) : null),
    [pool, direction, numericAmount, feeConfig.swapFeeRate],
  );

  const handleSwap = async () => {
    if (!company || swapping || !quote || exceedsSellable) return;
    setSwapping(true);
    try {
      await executeAmmSwap(company.symbol, direction, numericAmount);
    } finally {
      setSwapping(false);
    }
  };

  if (!company) {
    return (
      <div className="bg-[#11161F] border border-[#1E2633] rounded-lg p-10 text-center space-y-3 max-w-2xl mx-auto">
        <ArrowLeftRight className="w-8 h-8 text-amber-400 mx-auto" />
        <h1 className="text-lg font-bold text-white">No Approved Shares Available on DEX</h1>
        <p className="text-xs text-slate-400 max-w-md mx-auto">
          The AMM DEX only lists real company shares that have passed administrator verification and have locked liquidity pools.
        </p>
        <div className="flex items-center justify-center gap-3 pt-2">
          <button
            type="button"
            onClick={() => setActivePage('create')}
            className="px-4 py-2 bg-amber-500 hover:bg-amber-400 text-slate-950 font-semibold text-xs rounded-md transition-colors"
          >
            Submit Company Share
          </button>
          <button
            type="button"
            onClick={() => setActivePage('dashboard')}
            className="px-4 py-2 bg-[#161D27] hover:bg-[#1E2633] border border-[#232B38] text-slate-200 font-medium text-xs rounded-md transition-colors"
          >
            Back to Dashboard
          </button>
        </div>
      </div>
    );
  }

  const swapPctLabel = (feeConfig.swapFeeRate * 100).toFixed(2);

  return (
    <div className="max-w-2xl mx-auto space-y-5">
      <div>
        <h1 className="text-xl font-bold text-white">AMM Instant Share Swap</h1>
        <p className="text-xs text-slate-400 mt-0.5">
          Constant-product X × Y = K execution · {swapPctLabel}% swap fee distributed 70% Treasury / 30% Shareholders
        </p>
      </div>

      <div className="bg-[#11161F] border border-[#1E2633] rounded-lg p-5 space-y-4">
        <div className="flex items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <CompanyAvatar symbol={company.symbol} name={company.name} logoUrl={company.logoUrl} />
            <div>
              <label className="block text-xs text-slate-400">Verified Stock Pool</label>
              <select
                value={company.symbol}
                onChange={(e) => setSelectedSymbol(e.target.value)}
                className="mt-0.5 bg-[#0B0F15] border border-[#232B38] rounded px-3 py-1.5 text-sm font-mono font-semibold text-white focus:outline-none focus:border-amber-500"
              >
                {approvedCompanies.map((c) => (
                  <option key={c.symbol} value={c.symbol}>
                    {c.symbol} — {c.name}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <button
            type="button"
            onClick={() => {
              setDirection((d) => (d === 'ksh_to_shares' ? 'shares_to_ksh' : 'ksh_to_shares'));
              setAmountIn(direction === 'ksh_to_shares' ? '100' : '5000');
            }}
            className="px-3 py-2 bg-[#161D27] hover:bg-[#1E2633] border border-[#232B38] rounded-md text-xs font-medium text-slate-200 flex items-center gap-2 transition-colors whitespace-nowrap"
          >
            <ArrowDownUp className="w-3.5 h-3.5 text-amber-400" />
            {direction === 'ksh_to_shares' ? `KSH → ${company.symbol}` : `${company.symbol} → KSH`}
          </button>
        </div>

        {/* Input Box */}
        <div className="bg-[#0B0F15] border border-[#1E2633] rounded-md p-4 space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-400">
            <span>You Pay ({direction === 'ksh_to_shares' ? 'KSH' : `${company.symbol} Shares`})</span>
            <span className="font-mono">
              {direction === 'ksh_to_shares' ? (
                <>Balance: {formatKsh(account.kshBalance)}</>
              ) : (
                <>
                  Sellable:{' '}
                  <span className="text-emerald-400 font-semibold">
                    {lockInfo.maxSellable.toLocaleString()} {company.symbol}
                  </span>
                  {lockInfo.lockedCreatorShares > 0 && (
                    <span className="text-amber-400 ml-2 inline-flex items-center gap-0.5">
                      <Lock className="w-3 h-3" />
                      {lockInfo.lockedCreatorShares.toLocaleString()} locked
                    </span>
                  )}
                </>
              )}
            </span>
          </div>
          <input
            type="number"
            min="0"
            step="any"
            value={amountIn}
            onChange={(e) => setAmountIn(e.target.value)}
            className="w-full bg-transparent text-2xl font-mono font-bold text-white focus:outline-none tabular-nums"
          />
        </div>

        {/* Output Preview */}
        <div className="bg-[#0B0F15] border border-[#1E2633] rounded-md p-4 space-y-2">
          <div className="flex items-center justify-between text-xs text-slate-400">
            <span>You Receive ({direction === 'ksh_to_shares' ? `${company.symbol} Shares` : 'KSH'})</span>
            <span className="font-mono">Pool Spot: {formatKsh(company.currentPrice)}</span>
          </div>
          <div className="text-2xl font-mono font-bold text-emerald-400 tabular-nums">
            {quote
              ? direction === 'ksh_to_shares'
                ? `${quote.outputAmount.toLocaleString()} ${company.symbol}`
                : formatKsh(quote.outputAmount)
              : '0.00'}
          </div>
        </div>

        {/* Fee & Price Impact Breakdown */}
        {quote && (
          <div className="pt-2 border-t border-[#1E2633] space-y-2 text-xs font-mono">
            <div className="flex justify-between">
              <span className="text-slate-400">Effective Execution Price</span>
              <span className="text-slate-200">{formatKsh(quote.effectivePrice)}</span>
            </div>
            <div className="flex justify-between">
              <span className="text-slate-400">Price Impact</span>
              <span className={quote.priceImpactPct > 2 ? 'text-amber-400' : 'text-slate-200'}>
                {quote.priceImpactPct}%
              </span>
            </div>
            <div className="flex justify-between">
              <span className="text-slate-400">Total Swap Fee ({swapPctLabel}%)</span>
              <span className="text-slate-200">{formatKsh(quote.feeKsh)}</span>
            </div>
            <div className="flex justify-between text-slate-500">
              <span>70% Platform Treasury · 30% Shareholders</span>
              <span>
                {formatKsh(quote.treasuryFeeKsh)} / {formatKsh(quote.shareholderFeeKsh)}
              </span>
            </div>
          </div>
        )}

        {exceedsSellable && (
          <div className="flex items-start gap-2 text-xs text-rose-300 bg-rose-500/10 border border-rose-500/35 rounded p-3">
            <AlertTriangle className="w-4 h-4 text-rose-400 shrink-0 mt-0.5" />
            <span>
              {attemptsLockedSwap
                ? CREATOR_LOCK_REJECTION_MESSAGE
                : `Insufficient sellable balance. Maximum available to swap: ${lockInfo.maxSellable.toLocaleString()} ${company.symbol}.`}
            </span>
          </div>
        )}

        {!pool && (
          <div className="text-xs text-amber-400 bg-amber-500/10 border border-amber-500/30 rounded p-3">
            No locked liquidity pool exists yet for {company.symbol}. Create one in the Liquidity Pools page first.
          </div>
        )}

        <button
          type="button"
          disabled={!quote || swapping || exceedsSellable}
          onClick={handleSwap}
          className="w-full py-3 px-4 bg-amber-500 hover:bg-amber-400 text-slate-950 font-semibold text-sm rounded-md transition-colors disabled:opacity-50"
        >
          {swapping
            ? 'Settling AMM Swap...'
            : attemptsLockedSwap
              ? 'Locked Creator Shares (Not Sellable)'
              : exceedsSellable
                ? `Exceeds Sellable ${company.symbol}`
                : direction === 'ksh_to_shares'
                  ? `Swap KSH for ${company.symbol}`
                  : `Swap ${company.symbol} for KSH`}
        </button>
      </div>
    </div>
  );
}
