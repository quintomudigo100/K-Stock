import React, { useMemo, useState } from 'react';
import { AlertTriangle, Clock, ShieldCheck } from 'lucide-react';
import { useExchangeStore } from '../store/useExchangeStore';
import { BLUEPRINT_CONSTRAINTS } from '../types/exchange';
import { formatKsh } from '../utils/formatters';

export function EscrowPage() {
  const {
    account,
    escrowProviders,
    escrowTransactions,
    feeConfig,
    applyEscrowProvider,
    resubmitEscrowProvider,
    updateEscrowRates,
    executeEscrowSettlement,
  } = useExchangeStore();

  const approvedProviders = useMemo(
    () => escrowProviders.filter((p) => p.status === 'approved'),
    [escrowProviders],
  );

  const myProvider = useMemo(
    () => escrowProviders.find((p) => p.uid === account.uid),
    [escrowProviders, account.uid],
  );

  // Settlement Form
  const [selectedProviderUid, setSelectedProviderUid] = useState(approvedProviders[0]?.uid ?? '');
  const [direction, setDirection] = useState<'cash_in' | 'cash_out'>('cash_in');
  const [amount, setAmount] = useState('10000');
  const [settling, setSettling] = useState(false);

  // Provider Application / Rate Settings
  const [businessName, setBusinessName] = useState(myProvider?.businessName ?? '');
  const [registrationNumber, setRegistrationNumber] = useState(myProvider?.registrationNumber ?? '');
  const [collateral, setCollateral] = useState(String(myProvider?.collateralKsh ?? 5000));
  const [flToKsh, setFlToKsh] = useState(String(myProvider?.floatLinkToKshRate ?? 0.995));
  const [kshToFl, setKshToFl] = useState(String(myProvider?.kshToFloatLinkRate ?? 1.005));
  const [applying, setApplying] = useState(false);

  const activeProvider =
    approvedProviders.find((p) => p.uid === selectedProviderUid) ?? approvedProviders[0];

  const previewRate = activeProvider
    ? direction === 'cash_in'
      ? activeProvider.floatLinkToKshRate
      : activeProvider.kshToFloatLinkRate
    : 1;
  const previewOutput = (Number(amount) || 0) * previewRate;

  const handleSettle = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeProvider || settling) return;
    setSettling(true);
    try {
      await executeEscrowSettlement({
        providerUid: activeProvider.uid,
        direction,
        amount: Number(amount) || 0,
      });
    } finally {
      setSettling(false);
    }
  };

  const handleApplyProvider = async (e: React.FormEvent) => {
    e.preventDefault();
    if (applying) return;
    setApplying(true);
    try {
      const payload = {
        businessName,
        registrationNumber,
        collateralKsh: Number(collateral) || BLUEPRINT_CONSTRAINTS.ESCROW_MIN_COLLATERAL_KSH,
        floatLinkToKshRate: Number(flToKsh) || 0.995,
        kshToFloatLinkRate: Number(kshToFl) || 1.005,
      };
      if (myProvider?.status === 'rejected') {
        await resubmitEscrowProvider(payload);
      } else {
        await applyEscrowProvider(payload);
      }
    } finally {
      setApplying(false);
    }
  };

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-xl font-bold text-white">FloatLink Escrow Marketplace</h1>
        <p className="text-xs text-slate-400 mt-0.5">
          Only admin-approved funding providers can offer FloatLink ↔ KSH settlement · Application Fee: {formatKsh(feeConfig.escrowApplicationFeeKsh)} + KSH 5,000 minimum collateral
        </p>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Cash-In / Cash-Out Settlement */}
        <form
          onSubmit={handleSettle}
          className="lg:col-span-6 bg-[#11161F] border border-[#1E2633] rounded-lg p-5 space-y-4"
        >
          <div className="flex items-center justify-between">
            <h2 className="text-base font-semibold text-white">Escrow Settlement</h2>
            <div className="flex items-center gap-1 p-1 bg-[#0B0F15] border border-[#1E2633] rounded">
              <button
                type="button"
                onClick={() => setDirection('cash_in')}
                className={`px-3 py-1 text-xs font-medium rounded transition-colors ${
                  direction === 'cash_in' ? 'bg-emerald-500 text-slate-950' : 'text-slate-400'
                }`}
              >
                Cash-In (FloatLink → KSH)
              </button>
              <button
                type="button"
                onClick={() => setDirection('cash_out')}
                className={`px-3 py-1 text-xs font-medium rounded transition-colors ${
                  direction === 'cash_out' ? 'bg-amber-500 text-slate-950' : 'text-slate-400'
                }`}
              >
                Cash-Out (KSH → FloatLink)
              </button>
            </div>
          </div>

          {approvedProviders.length === 0 ? (
            <div className="p-6 text-center text-xs text-slate-400 border border-dashed border-[#232B38] rounded-md space-y-1">
              <div className="font-semibold text-slate-200">No Approved Funding Providers Live</div>
              <div>
                Funding providers must apply and pass administrator approval before settlement services open.
              </div>
            </div>
          ) : (
            <>
              <div>
                <label className="block text-xs text-slate-400 mb-1">Select Approved Funding Provider</label>
                <select
                  value={activeProvider?.uid ?? ''}
                  onChange={(e) => setSelectedProviderUid(e.target.value)}
                  className="w-full px-3 py-2 bg-[#0B0F15] border border-[#232B38] rounded text-sm text-white focus:outline-none focus:border-amber-500"
                >
                  {approvedProviders.map((p) => (
                    <option key={p.uid} value={p.uid}>
                      {p.businessName} · Reg {p.registrationNumber} · Collateral {formatKsh(p.collateralKsh)}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <div className="flex justify-between text-xs text-slate-400 mb-1">
                  <span>{direction === 'cash_in' ? 'FloatLink Deposit Amount' : 'KSH Cash-Out Amount'}</span>
                  <span className="font-mono">Main Wallet: {formatKsh(account.kshBalance)}</span>
                </div>
                <input
                  type="number"
                  min="10"
                  step="any"
                  value={amount}
                  onChange={(e) => setAmount(e.target.value)}
                  className="w-full px-3 py-2 bg-[#0B0F15] border border-[#232B38] rounded font-mono text-lg text-white focus:outline-none focus:border-amber-500"
                />
              </div>

              <div className="p-3 bg-[#0B0F15] border border-[#1E2633] rounded text-xs font-mono space-y-1.5">
                <div className="flex justify-between">
                  <span className="text-slate-400">Provider Exchange Rate</span>
                  <span className="text-slate-200">{previewRate.toFixed(4)}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-400">
                    You Receive ({direction === 'cash_in' ? 'KSH' : 'FloatLink'})
                  </span>
                  <span className="text-emerald-400 font-semibold">
                    {direction === 'cash_in' ? formatKsh(previewOutput) : `${previewOutput.toFixed(2)} FL`}
                  </span>
                </div>
              </div>

              <button
                type="submit"
                disabled={settling || !activeProvider}
                className="w-full py-2.5 px-4 bg-amber-500 hover:bg-amber-400 text-slate-950 font-semibold text-sm rounded-md transition-colors disabled:opacity-50"
              >
                {settling
                  ? 'Processing Escrow...'
                  : direction === 'cash_in'
                    ? 'Settle Cash-In to Main Wallet'
                    : 'Settle Cash-Out via FloatLink'}
              </button>
            </>
          )}
        </form>

        {/* Provider Onboarding or Provider Dashboard */}
        <div className="lg:col-span-6 bg-[#11161F] border border-[#1E2633] rounded-lg p-5 space-y-4">
          {myProvider && myProvider.status !== 'rejected' ? (
            <>
              <div className="flex items-center justify-between">
                <div>
                  <h2 className="text-base font-semibold text-white">Your Escrow Provider Desk</h2>
                  <p className="text-xs text-slate-400">
                    {myProvider.businessName} · Reg {myProvider.registrationNumber}
                  </p>
                </div>
                {myProvider.status === 'approved' && (
                  <span className="inline-flex items-center gap-1.5 text-xs text-emerald-400 font-medium">
                    <ShieldCheck className="w-4 h-4" />
                    Approved Provider
                  </span>
                )}
                {myProvider.status === 'pending' && (
                  <span className="inline-flex items-center gap-1.5 text-xs text-amber-400 font-medium">
                    <Clock className="w-4 h-4" />
                    Pending Admin Approval
                  </span>
                )}
                {myProvider.status === 'paused' && (
                  <span className="text-xs text-rose-400 font-medium">Paused by Admin</span>
                )}
              </div>

              <div className="grid grid-cols-2 gap-3 text-xs font-mono">
                <div className="p-3 bg-[#0B0F15] border border-[#1E2633] rounded">
                  <div className="text-slate-500 font-sans">Locked Collateral</div>
                  <div className="text-base font-bold text-white mt-0.5">{formatKsh(myProvider.collateralKsh)}</div>
                </div>
                <div className="p-3 bg-[#0B0F15] border border-[#1E2633] rounded">
                  <div className="text-slate-500 font-sans">Total Settled Volume</div>
                  <div className="text-base font-bold text-amber-300 mt-0.5">{formatKsh(myProvider.totalSettledKsh)}</div>
                </div>
              </div>

              {myProvider.status === 'approved' ? (
                <>
                  <div className="grid grid-cols-2 gap-3 pt-2">
                    <div>
                      <label className="block text-xs text-slate-400 mb-1">FloatLink → KSH Rate</label>
                      <input
                        type="number"
                        step="0.001"
                        min="0.5"
                        value={flToKsh}
                        onChange={(e) => setFlToKsh(e.target.value)}
                        className="w-full px-3 py-2 bg-[#0B0F15] border border-[#232B38] rounded font-mono text-sm text-white"
                      />
                    </div>
                    <div>
                      <label className="block text-xs text-slate-400 mb-1">KSH → FloatLink Rate</label>
                      <input
                        type="number"
                        step="0.001"
                        min="0.5"
                        value={kshToFl}
                        onChange={(e) => setKshToFl(e.target.value)}
                        className="w-full px-3 py-2 bg-[#0B0F15] border border-[#232B38] rounded font-mono text-sm text-white"
                      />
                    </div>
                  </div>

                  <button
                    type="button"
                    onClick={() => updateEscrowRates(Number(flToKsh) || 0.995, Number(kshToFl) || 1.005)}
                    className="w-full py-2.5 px-4 bg-[#161D27] hover:bg-[#1E2633] border border-[#232B38] text-white text-sm font-medium rounded-md transition-colors"
                  >
                    Update Live Provider Rates
                  </button>
                </>
              ) : (
                <div className="p-3 bg-[#0B0F15] border border-[#1E2633] rounded text-xs text-slate-300">
                  {myProvider.status === 'pending'
                    ? 'Your application and collateral are queued for administrator compliance verification before you can offer FloatLink settlements.'
                    : 'Your provider desk is currently paused by an administrator.'}
                </div>
              )}
            </>
          ) : (
            <form onSubmit={handleApplyProvider} className="space-y-3.5">
              <div>
                <h2 className="text-base font-semibold text-white">
                  {myProvider?.status === 'rejected'
                    ? 'Edit & Resubmit Funding Provider Application'
                    : 'Apply as a FloatLink Funding Provider'}
                </h2>
                <p className="text-xs text-slate-400 mt-0.5">
                  Requires administrator verification · Application Fee: {formatKsh(feeConfig.escrowApplicationFeeKsh)} · Minimum Collateral: KSH 5,000
                </p>
              </div>

              {myProvider?.status === 'rejected' && myProvider.rejectionReason && (
                <div className="p-3 bg-rose-500/10 border border-rose-500/30 rounded flex items-start gap-2 text-xs text-rose-300">
                  <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                  <span>Rejected Reason: {myProvider.rejectionReason}</span>
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs text-slate-400 mb-1">Escrow Desk Business Name</label>
                  <input
                    type="text"
                    required
                    minLength={2}
                    maxLength={BLUEPRINT_CONSTRAINTS.BUSINESS_NAME_MAX}
                    value={businessName}
                    onChange={(e) => setBusinessName(e.target.value)}
                    placeholder="e.g. Westlands Settlement Desk"
                    className="w-full px-3 py-2 bg-[#0B0F15] border border-[#232B38] rounded text-sm text-white"
                  />
                </div>
                <div>
                  <label className="block text-xs text-slate-400 mb-1">Business Registration Number</label>
                  <input
                    type="text"
                    required
                    minLength={4}
                    maxLength={BLUEPRINT_CONSTRAINTS.REG_NUMBER_MAX}
                    value={registrationNumber}
                    onChange={(e) => setRegistrationNumber(e.target.value)}
                    placeholder="e.g. PVT-KE-2026-4412"
                    className="w-full px-3 py-2 bg-[#0B0F15] border border-[#232B38] rounded font-mono text-sm text-white"
                  />
                </div>
              </div>

              <div className="grid grid-cols-3 gap-3">
                <div>
                  <label className="block text-xs text-slate-400 mb-1">Collateral (KSH)</label>
                  <input
                    type="number"
                    min="5000"
                    required
                    value={collateral}
                    onChange={(e) => setCollateral(e.target.value)}
                    className="w-full px-3 py-2 bg-[#0B0F15] border border-[#232B38] rounded font-mono text-sm text-white"
                  />
                </div>
                <div>
                  <label className="block text-xs text-slate-400 mb-1">FL → KSH Rate</label>
                  <input
                    type="number"
                    step="0.001"
                    min="0.5"
                    required
                    value={flToKsh}
                    onChange={(e) => setFlToKsh(e.target.value)}
                    className="w-full px-3 py-2 bg-[#0B0F15] border border-[#232B38] rounded font-mono text-sm text-white"
                  />
                </div>
                <div>
                  <label className="block text-xs text-slate-400 mb-1">KSH → FL Rate</label>
                  <input
                    type="number"
                    step="0.001"
                    min="0.5"
                    required
                    value={kshToFl}
                    onChange={(e) => setKshToFl(e.target.value)}
                    className="w-full px-3 py-2 bg-[#0B0F15] border border-[#232B38] rounded font-mono text-sm text-white"
                  />
                </div>
              </div>
              <button
                type="submit"
                disabled={applying}
                className="w-full py-2.5 px-4 bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-semibold text-sm rounded-md transition-colors disabled:opacity-50"
              >
                {applying
                  ? 'Submitting Application...'
                  : myProvider?.status === 'rejected'
                    ? 'Resubmit Application for Admin Review'
                    : 'Submit Provider Application for Approval'}
              </button>
            </form>
          )}
        </div>
      </div>

      {/* Settlement Ledger */}
      <div className="bg-[#11161F] border border-[#1E2633] rounded-lg overflow-hidden">
        <div className="px-5 py-3.5 border-b border-[#1E2633] flex items-center justify-between">
          <h2 className="text-base font-semibold text-white">Your Escrow Settlement History</h2>
          <span className="text-xs font-mono text-slate-400">{escrowTransactions.length} transactions</span>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-xs">
            <thead>
              <tr className="text-slate-400 border-b border-[#1E2633] bg-[#0D1117]">
                <th className="py-3 px-4 text-left font-medium">Transaction ID</th>
                <th className="py-3 px-4 text-left font-medium">Direction</th>
                <th className="py-3 px-4 text-right font-medium">FloatLink</th>
                <th className="py-3 px-4 text-right font-medium">Rate</th>
                <th className="py-3 px-4 text-right font-medium">KSH Settled</th>
                <th className="py-3 px-4 text-right font-medium">Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#1E2633] font-mono tabular-nums">
              {escrowTransactions.length === 0 ? (
                <tr>
                  <td colSpan={6} className="py-8 text-center text-slate-500 font-sans">
                    No FloatLink escrow transactions yet.
                  </td>
                </tr>
              ) : (
                escrowTransactions.map((tx) => (
                  <tr key={tx.id}>
                    <td className="py-3 px-4 text-slate-300">{tx.id}</td>
                    <td className="py-3 px-4 font-sans text-slate-200">
                      {tx.direction === 'cash_in' ? 'Cash-In (FL → KSH)' : 'Cash-Out (KSH → FL)'}
                    </td>
                    <td className="py-3 px-4 text-right text-slate-200">{tx.floatLinkAmount.toLocaleString()} FL</td>
                    <td className="py-3 px-4 text-right text-slate-400">{tx.rateApplied.toFixed(4)}</td>
                    <td className="py-3 px-4 text-right text-white font-semibold">{formatKsh(tx.kshAmount)}</td>
                    <td className="py-3 px-4 text-right text-emerald-400 uppercase">{tx.status}</td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
