import React, { useMemo, useState } from 'react';
import { Droplets, Lock } from 'lucide-react';
import { CompanyAvatar } from '../components/CompanyAvatar';
import { useExchangeStore } from '../store/useExchangeStore';
import { formatCompactKsh, formatKsh } from '../utils/formatters';
import { resolveShareLockBreakdown } from '../utils/shareLocks';

export function LiquidityPage() {
  const {
    account,
    companies,
    holdings,
    pools,
    selectedSymbol,
    setSelectedSymbol,
    setActivePage,
    addPoolLiquidity,
  } = useExchangeStore();

  const approvedCompanies = useMemo(
    () => companies.filter((c) => c.approvalStatus === 'approved'),
    [companies],
  );

  const company = useMemo(
    () => approvedCompanies.find((c) => c.symbol === selectedSymbol) ?? approvedCompanies[0],
    [approvedCompanies, selectedSymbol],
  );

  const [shareAmount, setShareAmount] = useState('500');
  const [kshAmount, setKshAmount] = useState(
    company ? String(Math.round(500 * company.currentPrice)) : '12500',
  );
  const [submitting, setSubmitting] = useState(false);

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
      }),
    [holding, company, account.uid],
  );
  const activePool = useMemo(
    () => pools.find((p) => p.symbol === company?.symbol),
    [pools, company],
  );

  const approvedPools = useMemo(
    () => pools.filter((p) => approvedCompanies.some((c) => c.symbol === p.symbol)),
    [pools, approvedCompanies],
  );

  const handleAddLiquidity = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!company || submitting) return;
    const shares = Number(shareAmount);
    const ksh = Number(kshAmount);
    if (shares <= 0 || ksh <= 0) return;

    setSubmitting(true);
    try {
      await addPoolLiquidity(company.symbol, shares, ksh);
    } finally {
      setSubmitting(false);
    }
  };

  if (!company) {
    return (
      <div className="bg-[#11161F] border border-[#1E2633] rounded-lg p-10 text-center space-y-3 max-w-2xl mx-auto">
        <Droplets className="w-8 h-8 text-amber-400 mx-auto" />
        <h1 className="text-lg font-bold text-white">No Approved Shares for Liquidity Pools</h1>
        <p className="text-xs text-slate-400 max-w-md mx-auto">
          Permanently locked X·Y=K liquidity pools can only be created once a company share submission is verified and approved by an administrator.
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

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-xl font-bold text-white">Permanently Locked Liquidity Pools (X × Y = K)</h1>
        <p className="text-xs text-slate-400 mt-0.5">
          Pair Verified Company Shares with KSH · Liquidity is permanently locked and K increases only on new deposits
        </p>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        <form
          onSubmit={handleAddLiquidity}
          className="lg:col-span-5 bg-[#11161F] border border-[#1E2633] rounded-lg p-5 space-y-4"
        >
          <div className="flex items-center justify-between">
            <h2 className="text-base font-semibold text-white">
              {activePool ? `Add Liquidity to ${company.symbol}` : `Create ${company.symbol} Pool`}
            </h2>
            <span className="inline-flex items-center gap-1 text-xs text-amber-400 font-mono">
              <Lock className="w-3.5 h-3.5" />
              Permanent Lock
            </span>
          </div>

          <div>
            <label className="block text-xs text-slate-400 mb-1">Approved Company Stock</label>
            <select
              value={company.symbol}
              onChange={(e) => {
                const next = approvedCompanies.find((c) => c.symbol === e.target.value);
                setSelectedSymbol(e.target.value);
                if (next) {
                  setKshAmount(String(Math.round((Number(shareAmount) || 500) * next.currentPrice)));
                }
              }}
              className="w-full px-3 py-2 bg-[#0B0F15] border border-[#232B38] rounded text-sm font-mono text-white focus:outline-none focus:border-amber-500"
            >
              {approvedCompanies.map((c) => (
                <option key={c.symbol} value={c.symbol}>
                  {c.symbol} — {c.name} ({formatKsh(c.currentPrice)})
                </option>
              ))}
            </select>
          </div>

          <div>
            <div className="flex flex-wrap justify-between gap-1 text-xs text-slate-400 mb-1">
              <span>Share Deposit ({company.symbol})</span>
              <span className="font-mono">
                Total: {lockInfo.totalOwned.toLocaleString()}
                {lockInfo.lockedCreatorShares > 0 && (
                  <span className="text-amber-400 ml-2">
                    ({lockInfo.lockedCreatorShares.toLocaleString()} locked)
                  </span>
                )}
              </span>
            </div>
            <input
              type="number"
              min="1"
              step="any"
              value={shareAmount}
              onChange={(e) => {
                setShareAmount(e.target.value);
                const s = Number(e.target.value) || 0;
                setKshAmount(String(Math.round(s * company.currentPrice)));
              }}
              className="w-full px-3 py-2 bg-[#0B0F15] border border-[#232B38] rounded font-mono text-sm text-white focus:outline-none focus:border-amber-500"
            />
            {lockInfo.lockedCreatorShares > 0 && (
              <div className="mt-1.5 text-[11px] text-amber-300/90 flex items-start gap-1.5">
                <Lock className="w-3 h-3 text-amber-400 shrink-0 mt-0.5" />
                <span>
                  Adding liquidity to {company.symbol} uses your locked creator reserve first ({lockInfo.lockedCreatorShares.toLocaleString()} reserved · {lockInfo.sellableShares.toLocaleString()} market-purchased).
                </span>
              </div>
            )}
          </div>

          <div>
            <div className="flex justify-between text-xs text-slate-400 mb-1">
              <span>KSH Deposit</span>
              <span className="font-mono">Balance: {formatKsh(account.kshBalance)}</span>
            </div>
            <input
              type="number"
              min="1"
              step="any"
              value={kshAmount}
              onChange={(e) => setKshAmount(e.target.value)}
              className="w-full px-3 py-2 bg-[#0B0F15] border border-[#232B38] rounded font-mono text-sm text-white focus:outline-none focus:border-amber-500"
            />
          </div>

          <div className="pt-2 border-t border-[#1E2633] text-xs font-mono space-y-1.5">
            <div className="flex justify-between">
              <span className="text-slate-400">Implied Pool Price</span>
              <span className="text-slate-200">
                {Number(shareAmount) > 0
                  ? formatKsh((Number(kshAmount) || 0) / Number(shareAmount))
                  : '—'}
              </span>
            </div>
            <div className="flex justify-between">
              <span className="text-slate-400">Rule Enforcement</span>
              <span className="text-emerald-400">Irreversible · K Monotonic</span>
            </div>
          </div>

          <button
            type="submit"
            disabled={submitting}
            className="w-full py-2.5 px-4 bg-amber-500 hover:bg-amber-400 text-slate-950 font-semibold text-sm rounded-md transition-colors disabled:opacity-50"
          >
            {submitting ? 'Locking Liquidity...' : 'Deposit & Permanently Lock Liquidity'}
          </button>
        </form>

        {/* Active Pools Table */}
        <div className="lg:col-span-7 bg-[#11161F] border border-[#1E2633] rounded-lg overflow-hidden">
          <div className="px-5 py-3.5 border-b border-[#1E2633] flex items-center justify-between">
            <h2 className="text-base font-semibold text-white">Active X·Y=K Pools</h2>
            <span className="text-xs font-mono text-slate-400">{approvedPools.length} locked pools</span>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead>
                <tr className="text-slate-400 border-b border-[#1E2633] bg-[#0D1117]">
                  <th className="py-3 px-4 text-left font-medium">Pool</th>
                  <th className="py-3 px-4 text-right font-medium">Share Reserve (X)</th>
                  <th className="py-3 px-4 text-right font-medium">KSH Reserve (Y)</th>
                  <th className="py-3 px-4 text-right font-medium">Invariant (K)</th>
                  <th className="py-3 px-4 text-right font-medium">Shareholder Fees</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#1E2633] font-mono tabular-nums">
                {approvedPools.length === 0 ? (
                  <tr>
                    <td colSpan={5} className="py-8 text-center text-slate-500 font-sans">
                      No locked liquidity pools created yet for {company.symbol} or other approved stocks.
                    </td>
                  </tr>
                ) : (
                  approvedPools.map((pool) => {
                    const comp = approvedCompanies.find((c) => c.symbol === pool.symbol);
                    return (
                      <tr key={pool.symbol} className="hover:bg-[#161D27]">
                        <td className="py-3 px-4 font-sans">
                          <div className="flex items-center gap-2.5">
                            <CompanyAvatar
                              symbol={pool.symbol}
                              name={comp?.name ?? pool.symbol}
                              logoUrl={comp?.logoUrl}
                              size="sm"
                            />
                            <div>
                              <div className="font-semibold text-white">{pool.symbol}/KSH</div>
                              <div className="text-[11px] text-slate-500">{pool.swapCount} swaps · Locked</div>
                            </div>
                          </div>
                        </td>
                        <td className="py-3 px-4 text-right text-slate-200">{pool.shareReserve.toLocaleString()}</td>
                        <td className="py-3 px-4 text-right text-slate-200">{formatCompactKsh(pool.kshReserve)}</td>
                        <td className="py-3 px-4 text-right text-amber-300">
                          {pool.kInvariant.toExponential(2)}
                        </td>
                        <td className="py-3 px-4 text-right text-emerald-400">
                          {formatKsh(pool.feesEarnedShareholdersKsh)}
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    </div>
  );
}
