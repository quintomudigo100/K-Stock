import React, { useMemo, useState } from 'react';
import type * as echarts from 'echarts';
import {
  Activity,
  AlertTriangle,
  ArrowRightLeft,
  CheckCircle2,
  Flame,
  Lock,
  MessageSquareWarning,
  Shield,
  Sliders,
  Trash2,
  Users,
  XCircle,
} from 'lucide-react';
import { CompanyAvatar } from '../components/CompanyAvatar';
import { EChartsPanel } from '../components/EChartsPanel';
import { useExchangeStore } from '../store/useExchangeStore';
import {
  PRIMARY_ADMIN_EMAIL,
  type CompanyStock,
  type DisputeStatus,
  type KycStatus,
  type ShareApprovalStatus,
} from '../types/exchange';
import { formatCompactKsh, formatKsh } from '../utils/formatters';

type AdminTab = 'shares' | 'revenue' | 'users' | 'disputes' | 'providers' | 'audit';

export function AdminPage() {
  const {
    account,
    allUsers,
    treasury,
    feeConfig,
    companies,
    orders,
    trades,
    escrowProviders,
    escrowTransactions,
    disputes,
    auditLogs,
    adminReviewShare,
    adminDeleteShare,
    adminReviewEscrowProvider,
    adminUpdateUser,
    adminSetAdminPrivilege,
    adminResolveDispute,
    adminUpdateFeeConfig,
    adminBurnRevenue,
    adminTransferCap,
  } = useExchangeStore();

  const [activeTab, setActiveTab] = useState<AdminTab>('shares');
  const [shareFilter, setShareFilter] = useState<'all' | ShareApprovalStatus>('pending');
  const [selectedShareSymbol, setSelectedShareSymbol] = useState<string>('');
  const [shareReason, setShareReason] = useState('');
  const [checkNoDuplicate, setCheckNoDuplicate] = useState(true);
  const [checkRegVerified, setCheckRegVerified] = useState(true);
  const [checkComplianceOk, setCheckComplianceOk] = useState(true);

  const [burnAmount, setBurnAmount] = useState('500000');
  const [transferAmount, setTransferAmount] = useState('1000000');
  const [transferTarget, setTransferTarget] = useState('Self Main Wallet Liquidity');
  const [listingFeeInput, setListingFeeInput] = useState(String(feeConfig.listingFeeKsh));
  const [swapFeePctInput, setSwapFeePctInput] = useState(String((feeConfig.swapFeeRate * 100).toFixed(3)));
  const [clobSpreadPctInput, setClobSpreadPctInput] = useState(String((feeConfig.clobSpreadRate * 100).toFixed(3)));
  const [escrowFeeInput, setEscrowFeeInput] = useState(String(feeConfig.escrowApplicationFeeKsh));

  const [userSearch, setUserSearch] = useState('');
  const [selectedDisputeId, setSelectedDisputeId] = useState<string>('');
  const [disputeNotes, setDisputeNotes] = useState('');
  const [disputeResolution, setDisputeResolution] = useState('');
  const [disputeStatus, setDisputeStatus] = useState<DisputeStatus>('resolved');

  const [providerReasons, setProviderReasons] = useState<Record<string, string>>({});
  const [processing, setProcessing] = useState(false);

  const isSuperAdmin = account.email.toLowerCase() === PRIMARY_ADMIN_EMAIL;
  const isAdmin = isSuperAdmin || account.role === 'admin';

  const revenueChartOption = useMemo<echarts.EChartsOption>(
    () => ({
      backgroundColor: 'transparent',
      tooltip: {
        trigger: 'item',
        backgroundColor: '#11161F',
        borderColor: '#232B38',
        textStyle: { color: '#E6EDF3', fontFamily: 'JetBrains Mono' },
      },
      series: [
        {
          name: 'Treasury Breakdown',
          type: 'pie',
          radius: ['52%', '78%'],
          label: { color: '#CBD5E1', fontSize: 11, fontFamily: 'DM Sans' },
          data: [
            { value: treasury.swapFeesKsh, name: 'Swap Fees (70%)', itemStyle: { color: '#F59E0B' } },
            { value: treasury.tradingSpreadsKsh, name: 'CLOB Spreads', itemStyle: { color: '#10B981' } },
            { value: treasury.creationFeesKsh, name: 'Listing Fees', itemStyle: { color: '#38BDF8' } },
          ],
        },
      ],
    }),
    [treasury],
  );

  const volumeBySymbolOption = useMemo<echarts.EChartsOption>(() => {
    const volMap = new Map<string, number>();
    trades.forEach((t) => {
      volMap.set(t.symbol, (volMap.get(t.symbol) ?? 0) + t.totalKsh);
    });
    const entries = Array.from(volMap.entries())
      .sort((a, b) => b[1] - a[1])
      .slice(0, 8);

    return {
      backgroundColor: 'transparent',
      tooltip: {
        trigger: 'axis',
        backgroundColor: '#11161F',
        borderColor: '#232B38',
        textStyle: { color: '#E6EDF3', fontFamily: 'JetBrains Mono' },
      },
      grid: { left: 48, right: 16, top: 18, bottom: 28 },
      xAxis: {
        type: 'category',
        data: entries.map(([sym]) => sym),
        axisLine: { lineStyle: { color: '#232B38' } },
        axisLabel: { color: '#94A3B8', fontFamily: 'JetBrains Mono' },
      },
      yAxis: {
        type: 'value',
        splitLine: { lineStyle: { color: '#1A222E' } },
        axisLabel: { color: '#64748B', fontFamily: 'JetBrains Mono' },
      },
      series: [
        {
          name: 'Executed Volume (KSH)',
          type: 'bar',
          data: entries.map(([, val]) => Math.round(val)),
          barWidth: '40%',
          itemStyle: { color: '#10B981', borderRadius: [3, 3, 0, 0] },
        },
      ],
    };
  }, [trades]);

  const filteredShares = useMemo(() => {
    if (shareFilter === 'all') return companies;
    return companies.filter((c) => c.approvalStatus === shareFilter);
  }, [companies, shareFilter]);

  const activeReviewShare: CompanyStock | undefined = useMemo(
    () =>
      companies.find((c) => c.symbol === selectedShareSymbol) ??
      filteredShares[0] ??
      companies[0],
    [companies, selectedShareSymbol, filteredShares],
  );

  const duplicateWarnings = useMemo(() => {
    if (!activeReviewShare) return [];
    const warnings: string[] = [];
    const sameReg = companies.filter(
      (c) =>
        c.symbol !== activeReviewShare.symbol &&
        c.registrationNumber.trim().toLowerCase() ===
          activeReviewShare.registrationNumber.trim().toLowerCase(),
    );
    if (sameReg.length > 0) {
      warnings.push(
        `Duplicate business registration number matches ${sameReg.map((s) => s.symbol).join(', ')}.`,
      );
    }
    const sameName = companies.filter(
      (c) =>
        c.symbol !== activeReviewShare.symbol &&
        c.name.trim().toLowerCase() === activeReviewShare.name.trim().toLowerCase(),
    );
    if (sameName.length > 0) {
      warnings.push(`Company name closely matches existing listing ${sameName.map((s) => s.symbol).join(', ')}.`);
    }
    return warnings;
  }, [activeReviewShare, companies]);

  const activeDispute = useMemo(
    () => disputes.find((d) => d.id === selectedDisputeId) ?? disputes[0],
    [disputes, selectedDisputeId],
  );

  const disputeUserTrades = useMemo(
    () =>
      activeDispute
        ? trades.filter(
            (t) => t.buyerUid === activeDispute.userUid || t.sellerUid === activeDispute.userUid,
          )
        : [],
    [trades, activeDispute],
  );

  const disputeUserEscrows = useMemo(
    () =>
      activeDispute
        ? escrowTransactions.filter((tx) => tx.userUid === activeDispute.userUid)
        : [],
    [escrowTransactions, activeDispute],
  );

  const filteredUsers = useMemo(() => {
    const q = userSearch.trim().toLowerCase();
    if (!q) return allUsers;
    return allUsers.filter(
      (u) =>
        u.email.toLowerCase().includes(q) ||
        u.displayName.toLowerCase().includes(q) ||
        u.uid.toLowerCase().includes(q),
    );
  }, [allUsers, userSearch]);

  const totalTradeVolumeKsh = useMemo(
    () => trades.reduce((sum, t) => sum + t.totalKsh, 0),
    [trades],
  );

  const totalEscrowVolumeKsh = useMemo(
    () => escrowTransactions.reduce((sum, tx) => sum + tx.kshAmount, 0),
    [escrowTransactions],
  );

  if (!isAdmin) {
    return (
      <div className="bg-[#11161F] border border-[#1E2633] rounded-lg p-10 text-center space-y-3 max-w-xl mx-auto">
        <Lock className="w-8 h-8 text-amber-400 mx-auto" />
        <h1 className="text-lg font-bold text-white">Administrator Authorization Required</h1>
        <p className="text-xs text-slate-400 leading-relaxed">
          Critical K-STOCK governance controls are permanently assigned to the primary super administrator (<span className="font-mono text-amber-300">{PRIMARY_ADMIN_EMAIL}</span>) and manually approved platform administrators.
        </p>
      </div>
    );
  }

  const pendingShareCount = companies.filter((c) => c.approvalStatus === 'pending').length;
  const openDisputeCount = disputes.filter(
    (d) => d.status === 'open' || d.status === 'investigating',
  ).length;
  const pendingProviderCount = escrowProviders.filter((p) => p.status === 'pending').length;
  const capUsedPct = ((treasury.circulatingSupplyKsh / treasury.maxCapKsh) * 100).toFixed(5);

  const handleBurn = async (e: React.FormEvent) => {
    e.preventDefault();
    if (processing) return;
    setProcessing(true);
    try {
      await adminBurnRevenue(Number(burnAmount) || 0);
    } finally {
      setProcessing(false);
    }
  };

  const handleTransferCap = async () => {
    if (processing) return;
    setProcessing(true);
    try {
      await adminTransferCap(Number(transferAmount) || 0, transferTarget);
    } finally {
      setProcessing(false);
    }
  };

  const handleSaveFees = async (e: React.FormEvent) => {
    e.preventDefault();
    if (processing) return;
    setProcessing(true);
    try {
      await adminUpdateFeeConfig({
        listingFeeKsh: Math.max(0, Number(listingFeeInput) || 0),
        swapFeeRate: Math.min(0.1, Math.max(0, (Number(swapFeePctInput) || 0) / 100)),
        clobSpreadRate: Math.min(0.1, Math.max(0, (Number(clobSpreadPctInput) || 0) / 100)),
        escrowApplicationFeeKsh: Math.max(0, Number(escrowFeeInput) || 0),
      });
    } finally {
      setProcessing(false);
    }
  };

  const creatorOfSelected = activeReviewShare
    ? allUsers.find((u) => u.uid === activeReviewShare.creatorUid)
    : undefined;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <div className="flex items-center gap-2.5">
            <h1 className="text-xl font-bold text-white">K-STOCK Admin Governance & Compliance Console</h1>
            <span className="text-[11px] font-mono text-amber-400">
              {isSuperAdmin ? 'SUPER ADMIN' : 'APPROVED ADMIN'} · {account.email}
            </span>
          </div>
          <p className="text-xs text-slate-400 mt-0.5">
            Share Approvals · Revenue & Fee Config · User Verification · Dispute Resolution · FloatLink Providers · Audit Trail
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-1 p-1 bg-[#11161F] border border-[#1E2633] rounded-md">
          {(
            [
              { id: 'shares', label: `Shares (${pendingShareCount})`, icon: Sliders },
              { id: 'revenue', label: 'Revenue & Fees', icon: Flame },
              { id: 'users', label: `Users (${allUsers.length})`, icon: Users },
              { id: 'disputes', label: `Disputes (${openDisputeCount})`, icon: MessageSquareWarning },
              { id: 'providers', label: `Providers (${pendingProviderCount})`, icon: Shield },
              { id: 'audit', label: `Analytics & Logs (${auditLogs.length})`, icon: Activity },
            ] as const
          ).map((tab) => {
            const Icon = tab.icon;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setActiveTab(tab.id)}
                className={`px-3 py-1.5 text-xs font-medium rounded flex items-center gap-1.5 transition-colors whitespace-nowrap ${
                  activeTab === tab.id
                    ? 'bg-amber-500 text-slate-950 font-semibold'
                    : 'text-slate-400 hover:text-white'
                }`}
              >
                <Icon className="w-3.5 h-3.5" />
                {tab.label}
              </button>
            );
          })}
        </div>
      </div>

      {/* TAB 1: SHARE APPROVALS & LISTING MANAGEMENT */}
      {activeTab === 'shares' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          <div className="lg:col-span-6 bg-[#11161F] border border-[#1E2633] rounded-lg p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-base font-semibold text-white">Submitted & Listed Shares</h2>
              <div className="flex items-center gap-1 text-xs">
                {(['pending', 'approved', 'declined', 'suspended', 'all'] as const).map((st) => (
                  <button
                    key={st}
                    type="button"
                    onClick={() => setShareFilter(st)}
                    className={`px-2.5 py-1 rounded capitalize transition-colors ${
                      shareFilter === st
                        ? 'bg-[#1E2633] text-amber-300 font-semibold'
                        : 'text-slate-400 hover:text-slate-200'
                    }`}
                  >
                    {st}
                  </button>
                ))}
              </div>
            </div>

            {filteredShares.length === 0 ? (
              <div className="py-10 text-center text-xs text-slate-500 border border-dashed border-[#232B38] rounded-md">
                No shares in &ldquo;{shareFilter}&rdquo; status.
              </div>
            ) : (
              <div className="divide-y divide-[#1E2633]">
                {filteredShares.map((c) => {
                  const isSelected = activeReviewShare?.symbol === c.symbol;
                  return (
                    <button
                      key={c.symbol}
                      type="button"
                      onClick={() => {
                        setSelectedShareSymbol(c.symbol);
                        setShareReason(c.rejectionReason || '');
                      }}
                      className={`w-full py-3 px-2.5 flex items-center justify-between gap-3 text-left rounded transition-colors ${
                        isSelected ? 'bg-[#161D27]' : 'hover:bg-[#161D27]/60'
                      }`}
                    >
                      <div className="flex items-center gap-3 min-w-0">
                        <CompanyAvatar symbol={c.symbol} name={c.name} logoUrl={c.logoUrl} size="sm" />
                        <div className="min-w-0">
                          <div className="text-sm font-semibold text-white truncate">
                            {c.symbol} · {c.name}
                          </div>
                          <div className="text-xs text-slate-500 font-mono truncate">
                            {c.registrationNumber} · {c.sector}
                          </div>
                        </div>
                      </div>
                      <div className="text-right shrink-0">
                        <div
                          className={`text-xs font-semibold uppercase ${
                            c.approvalStatus === 'approved'
                              ? 'text-emerald-400'
                              : c.approvalStatus === 'pending'
                                ? 'text-amber-400'
                                : 'text-rose-400'
                          }`}
                        >
                          {c.approvalStatus}
                        </div>
                        <div className="text-[11px] font-mono text-slate-500">
                          {formatKsh(c.currentPrice)}
                        </div>
                      </div>
                    </button>
                  );
                })}
              </div>
            )}
          </div>

          <div className="lg:col-span-6 bg-[#11161F] border border-[#1E2633] rounded-lg p-5 space-y-4">
            {!activeReviewShare ? (
              <div className="py-12 text-center text-xs text-slate-500">
                Select any submitted share on the left to inspect company registration, ownership, and compliance.
              </div>
            ) : (
              <>
                <div className="flex items-start justify-between gap-3 pb-3 border-b border-[#1E2633]">
                  <div className="flex items-center gap-3">
                    <CompanyAvatar
                      symbol={activeReviewShare.symbol}
                      name={activeReviewShare.name}
                      logoUrl={activeReviewShare.logoUrl}
                    />
                    <div>
                      <h2 className="text-base font-bold text-white">
                        {activeReviewShare.name} ({activeReviewShare.symbol})
                      </h2>
                      <div className="text-xs text-slate-400 font-mono">
                        Reg #: {activeReviewShare.registrationNumber} · Resubmissions: {activeReviewShare.resubmissionCount}
                      </div>
                    </div>
                  </div>
                  <span className="text-xs font-mono uppercase text-amber-400">
                    {activeReviewShare.approvalStatus}
                  </span>
                </div>

                {duplicateWarnings.length > 0 && (
                  <div className="p-3 bg-rose-500/10 border border-rose-500/30 rounded text-xs text-rose-300 space-y-1">
                    <div className="font-semibold flex items-center gap-1.5">
                      <AlertTriangle className="w-3.5 h-3.5" />
                      Duplicate / Compliance Alert
                    </div>
                    {duplicateWarnings.map((w) => (
                      <div key={w}>{w}</div>
                    ))}
                  </div>
                )}

                <div className="grid grid-cols-2 gap-3 text-xs">
                  <div className="p-3 bg-[#0B0F15] border border-[#1E2633] rounded">
                    <div className="text-slate-500">Owner / Issuer Account</div>
                    <div className="text-slate-200 font-medium mt-0.5 truncate">
                      {creatorOfSelected?.displayName ?? activeReviewShare.creatorUid}
                    </div>
                    <div className="text-slate-400 font-mono text-[11px] truncate">
                      {creatorOfSelected?.email ?? 'UID ' + activeReviewShare.creatorUid}
                    </div>
                  </div>
                  <div className="p-3 bg-[#0B0F15] border border-[#1E2633] rounded space-y-0.5">
                    <div className="text-slate-500">Supply &amp; AMM Backing</div>
                    <div className="text-slate-200 font-mono font-semibold tabular-nums">
                      Cap {activeReviewShare.totalSupply.toLocaleString()} · AMM {activeReviewShare.initialSupply.toLocaleString()} @ {formatKsh(activeReviewShare.initialPrice || activeReviewShare.currentPrice)}
                    </div>
                    <div className="text-slate-400 font-mono text-[11px] tabular-nums">
                      Reserve {activeReviewShare.creatorReservedSupply.toLocaleString()} · Liquidity {formatCompactKsh(activeReviewShare.ammLiquidityAmount)}
                    </div>
                  </div>
                </div>

                <div className="text-xs text-slate-300 bg-[#0B0F15] border border-[#1E2633] rounded p-3">
                  <div className="text-slate-500 mb-1">Company Prospectus & Operations</div>
                  {activeReviewShare.description}
                </div>

                {/* Admin Verification Checklist */}
                <div className="space-y-2 text-xs text-slate-300 pt-1">
                  <div className="text-slate-400 font-medium">Compliance Verification Checklist</div>
                  <label className="flex items-center gap-2 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={checkNoDuplicate}
                      onChange={(e) => setCheckNoDuplicate(e.target.checked)}
                      className="accent-amber-500"
                    />
                    Confirmed no duplicate ticker or duplicate registration number
                  </label>
                  <label className="flex items-center gap-2 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={checkRegVerified}
                      onChange={(e) => setCheckRegVerified(e.target.checked)}
                      className="accent-amber-500"
                    />
                    Business registration & company legal details verified
                  </label>
                  <label className="flex items-center gap-2 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={checkComplianceOk}
                      onChange={(e) => setCheckComplianceOk(e.target.checked)}
                      className="accent-amber-500"
                    />
                    Share ownership & anti-fraud compliance confirmed
                  </label>
                </div>

                <div>
                  <label className="block text-xs text-slate-400 mb-1">
                    Admin Decision Reason (Required for Decline or Suspension)
                  </label>
                  <input
                    type="text"
                    value={shareReason}
                    onChange={(e) => setShareReason(e.target.value)}
                    placeholder="e.g. Registration number does not match legal company entity"
                    className="w-full px-3 py-2 bg-[#0B0F15] border border-[#232B38] rounded text-xs text-white"
                  />
                </div>

                <div className="flex flex-wrap items-center gap-2.5 pt-2">
                  <button
                    type="button"
                    disabled={processing || !checkNoDuplicate || !checkRegVerified || !checkComplianceOk}
                    onClick={async () => {
                      setProcessing(true);
                      try {
                        await adminReviewShare(activeReviewShare.symbol, 'approved', '');
                      } finally {
                        setProcessing(false);
                      }
                    }}
                    className="px-4 py-2 bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-semibold text-xs rounded inline-flex items-center gap-1.5 disabled:opacity-50"
                  >
                    <CheckCircle2 className="w-3.5 h-3.5" />
                    Approve for Public Trading
                  </button>

                  <button
                    type="button"
                    disabled={processing}
                    onClick={async () => {
                      setProcessing(true);
                      try {
                        await adminReviewShare(activeReviewShare.symbol, 'declined', shareReason);
                      } finally {
                        setProcessing(false);
                      }
                    }}
                    className="px-4 py-2 bg-rose-500 hover:bg-rose-400 text-white font-semibold text-xs rounded inline-flex items-center gap-1.5 disabled:opacity-50"
                  >
                    <XCircle className="w-3.5 h-3.5" />
                    Decline Share
                  </button>

                  {activeReviewShare.approvalStatus === 'approved' && (
                    <button
                      type="button"
                      disabled={processing}
                      onClick={async () => {
                        setProcessing(true);
                        try {
                          await adminReviewShare(activeReviewShare.symbol, 'suspended', shareReason);
                        } finally {
                          setProcessing(false);
                        }
                      }}
                      className="px-3.5 py-2 bg-[#161D27] hover:bg-[#1E2633] border border-[#232B38] text-amber-300 font-medium text-xs rounded disabled:opacity-50"
                    >
                      Suspend Listing
                    </button>
                  )}

                  <button
                    type="button"
                    disabled={processing}
                    onClick={async () => {
                      setProcessing(true);
                      try {
                        await adminDeleteShare(activeReviewShare.symbol);
                        setSelectedShareSymbol('');
                      } finally {
                        setProcessing(false);
                      }
                    }}
                    className="px-3 py-2 bg-[#161D27] hover:bg-rose-500/20 border border-[#232B38] text-rose-400 text-xs rounded inline-flex items-center gap-1 ml-auto disabled:opacity-50"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    Remove Listing
                  </button>
                </div>
              </>
            )}
          </div>
        </div>
      )}

      {/* TAB 2: REVENUE, FEE CONFIG & KSH 10T CAP */}
      {activeTab === 'revenue' && (
        <div className="space-y-6">
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <div className="bg-[#11161F] border border-[#1E2633] rounded-lg p-5">
              <div className="text-xs text-slate-400">Platform Maximum Cap</div>
              <div className="text-xl font-mono font-bold text-white mt-1.5 tabular-nums">
                {formatKsh(treasury.maxCapKsh, 0)}
              </div>
              <div className="text-xs text-slate-500 mt-1">Hard monetary ceiling</div>
            </div>
            <div className="bg-[#11161F] border border-[#1E2633] rounded-lg p-5">
              <div className="text-xs text-slate-400">Available Unissued Cap</div>
              <div className="text-xl font-mono font-bold text-emerald-400 mt-1.5 tabular-nums">
                {formatCompactKsh(treasury.availableCapKsh)}
              </div>
              <div className="text-xs text-slate-500 mt-1">{capUsedPct}% currently circulating</div>
            </div>
            <div className="bg-[#11161F] border border-[#1E2633] rounded-lg p-5">
              <div className="text-xs text-slate-400">Treasury Revenue Balance</div>
              <div className="text-xl font-mono font-bold text-amber-400 mt-1.5 tabular-nums">
                {formatKsh(treasury.treasuryBalanceKsh)}
              </div>
              <div className="text-xs text-slate-500 mt-1">Listing + Swap + Spread fees</div>
            </div>
            <div className="bg-[#11161F] border border-[#1E2633] rounded-lg p-5">
              <div className="text-xs text-slate-400">Cumulative Burned Revenue</div>
              <div className="text-xl font-mono font-bold text-rose-400 mt-1.5 tabular-nums">
                {formatCompactKsh(treasury.burnedRevenueKsh)}
              </div>
              <div className="text-xs text-slate-500 mt-1">Returned to Available Cap</div>
            </div>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
            <form
              onSubmit={handleSaveFees}
              className="lg:col-span-4 bg-[#11161F] border border-[#1E2633] rounded-lg p-5 space-y-3"
            >
              <div>
                <h2 className="text-base font-semibold text-white">Platform Fee Schedule</h2>
                <p className="text-xs text-slate-400">Manage live listing, AMM swap, CLOB, and escrow fees</p>
              </div>
              <div className="grid grid-cols-2 gap-3 text-xs">
                <div>
                  <label className="block text-slate-400 mb-1">Listing Fee (KSH)</label>
                  <input
                    type="number"
                    min="0"
                    step="100"
                    value={listingFeeInput}
                    onChange={(e) => setListingFeeInput(e.target.value)}
                    className="w-full px-3 py-2 bg-[#0B0F15] border border-[#232B38] rounded font-mono text-white"
                  />
                </div>
                <div>
                  <label className="block text-slate-400 mb-1">Escrow App Fee (KSH)</label>
                  <input
                    type="number"
                    min="0"
                    step="100"
                    value={escrowFeeInput}
                    onChange={(e) => setEscrowFeeInput(e.target.value)}
                    className="w-full px-3 py-2 bg-[#0B0F15] border border-[#232B38] rounded font-mono text-white"
                  />
                </div>
                <div>
                  <label className="block text-slate-400 mb-1">AMM Swap Fee (%)</label>
                  <input
                    type="number"
                    min="0"
                    max="10"
                    step="0.01"
                    value={swapFeePctInput}
                    onChange={(e) => setSwapFeePctInput(e.target.value)}
                    className="w-full px-3 py-2 bg-[#0B0F15] border border-[#232B38] rounded font-mono text-white"
                  />
                </div>
                <div>
                  <label className="block text-slate-400 mb-1">CLOB Spread (%)</label>
                  <input
                    type="number"
                    min="0"
                    max="10"
                    step="0.01"
                    value={clobSpreadPctInput}
                    onChange={(e) => setClobSpreadPctInput(e.target.value)}
                    className="w-full px-3 py-2 bg-[#0B0F15] border border-[#232B38] rounded font-mono text-white"
                  />
                </div>
              </div>
              <button
                type="submit"
                disabled={processing}
                className="w-full py-2.5 bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-semibold text-xs rounded-md transition-colors disabled:opacity-50"
              >
                Save Platform Fee Rates
              </button>
            </form>

            <form
              onSubmit={handleBurn}
              className="lg:col-span-4 bg-[#11161F] border border-[#1E2633] rounded-lg p-5 space-y-4"
            >
              <div>
                <h2 className="text-base font-semibold text-white">Burn Treasury Revenue</h2>
                <p className="text-xs text-slate-400 mt-0.5">
                  Return collected fees back into Available Cap
                </p>
              </div>
              <div>
                <label className="block text-xs text-slate-400 mb-1">Amount to Burn (KSH)</label>
                <input
                  type="number"
                  min="1"
                  step="any"
                  value={burnAmount}
                  onChange={(e) => setBurnAmount(e.target.value)}
                  className="w-full px-3 py-2 bg-[#0B0F15] border border-[#232B38] rounded font-mono text-sm text-white"
                />
              </div>
              <button
                type="submit"
                disabled={processing || treasury.treasuryBalanceKsh <= 0}
                className="w-full py-2.5 px-4 bg-rose-500 hover:bg-rose-400 text-white font-semibold text-sm rounded-md transition-colors flex items-center justify-center gap-2 disabled:opacity-50"
              >
                <Flame className="w-4 h-4" />
                Burn Revenue into Cap
              </button>

              <div className="pt-2 border-t border-[#1E2633] space-y-3">
                <h3 className="text-sm font-semibold text-white">Transfer Cap Fund</h3>
                <input
                  type="text"
                  value={transferTarget}
                  onChange={(e) => setTransferTarget(e.target.value)}
                  className="w-full px-3 py-2 bg-[#0B0F15] border border-[#232B38] rounded text-xs text-white"
                />
                <div className="flex gap-2">
                  <input
                    type="number"
                    min="1"
                    step="any"
                    value={transferAmount}
                    onChange={(e) => setTransferAmount(e.target.value)}
                    className="flex-1 px-3 py-2 bg-[#0B0F15] border border-[#232B38] rounded font-mono text-xs text-white"
                  />
                  <button
                    type="button"
                    disabled={processing}
                    onClick={handleTransferCap}
                    className="px-3.5 py-2 bg-amber-500 hover:bg-amber-400 text-slate-950 font-semibold text-xs rounded inline-flex items-center gap-1.5"
                  >
                    <ArrowRightLeft className="w-3.5 h-3.5" />
                    Allocate
                  </button>
                </div>
              </div>
            </form>

            <div className="lg:col-span-4 bg-[#11161F] border border-[#1E2633] rounded-lg p-5">
              <h2 className="text-base font-semibold text-white mb-1">Treasury Fee Streams</h2>
              <p className="text-xs text-slate-400 mb-2">Listing, AMM Swap & CLOB Spread earnings</p>
              <EChartsPanel option={revenueChartOption} height={240} />
            </div>
          </div>
        </div>
      )}

      {/* TAB 3: USER MANAGEMENT & ADMIN APPROVALS */}
      {activeTab === 'users' && (
        <div className="bg-[#11161F] border border-[#1E2633] rounded-lg overflow-hidden">
          <div className="px-5 py-4 border-b border-[#1E2633] flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-base font-semibold text-white">Registered Users, KYC & Admin Access</h2>
              <p className="text-xs text-slate-400">
                Primary Super Admin ({PRIMARY_ADMIN_EMAIL}) is permanently authorized and controls manual admin approvals
              </p>
            </div>
            <input
              type="text"
              value={userSearch}
              onChange={(e) => setUserSearch(e.target.value)}
              placeholder="Search user email, name, or UID..."
              className="px-3 py-1.5 bg-[#0B0F15] border border-[#232B38] rounded text-xs text-white w-64"
            />
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead>
                <tr className="text-slate-400 border-b border-[#1E2633] bg-[#0D1117]">
                  <th className="py-3 px-4 text-left font-medium">User</th>
                  <th className="py-3 px-4 text-right font-medium">Main Wallet</th>
                  <th className="py-3 px-4 text-center font-medium">KYC Status</th>
                  <th className="py-3 px-4 text-center font-medium">Role</th>
                  <th className="py-3 px-4 text-center font-medium">Account Status</th>
                  <th className="py-3 px-4 text-right font-medium">Governance Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#1E2633]">
                {filteredUsers.map((u) => {
                  const userListings = companies.filter((c) => c.creatorUid === u.uid).length;
                  const isRowSuperAdmin = u.email.toLowerCase() === PRIMARY_ADMIN_EMAIL;
                  return (
                    <tr key={u.uid} className="hover:bg-[#161D27]">
                      <td className="py-3 px-4">
                        <div className="font-semibold text-white">{u.displayName}</div>
                        <div className="text-slate-400 font-mono text-[11px]">
                          {u.email} · {userListings} shares submitted
                        </div>
                      </td>
                      <td className="py-3 px-4 text-right font-mono text-slate-100">
                        {formatKsh(u.kshBalance)}
                      </td>
                      <td className="py-3 px-4 text-center">
                        <select
                          value={u.kycStatus}
                          onChange={(e) =>
                            adminUpdateUser(u.uid, { kycStatus: e.target.value as KycStatus })
                          }
                          className="bg-[#0B0F15] border border-[#232B38] rounded px-2 py-1 text-xs font-mono text-slate-200"
                        >
                          <option value="verified">verified</option>
                          <option value="pending">pending</option>
                          <option value="suspended">suspended</option>
                        </select>
                      </td>
                      <td className="py-3 px-4 text-center font-mono uppercase text-amber-300">
                        {isRowSuperAdmin ? 'super admin' : u.role}
                      </td>
                      <td className="py-3 px-4 text-center font-semibold">
                        <span className={u.isFrozen ? 'text-rose-400' : 'text-emerald-400'}>
                          {u.isFrozen ? 'Frozen' : 'Active'}
                        </span>
                      </td>
                      <td className="py-3 px-4 text-right space-x-2">
                        {!isRowSuperAdmin && (
                          <button
                            type="button"
                            onClick={() => adminUpdateUser(u.uid, { isFrozen: !u.isFrozen })}
                            className="px-2.5 py-1 bg-[#161D27] hover:bg-[#1E2633] border border-[#232B38] rounded text-slate-200"
                          >
                            {u.isFrozen ? 'Unfreeze' : 'Freeze'}
                          </button>
                        )}
                        {isSuperAdmin && !isRowSuperAdmin && (
                          <button
                            type="button"
                            onClick={() =>
                              adminSetAdminPrivilege(u.uid, u.email, u.role !== 'admin')
                            }
                            className="px-2.5 py-1 bg-[#161D27] hover:bg-[#1E2633] border border-[#232B38] rounded text-amber-300"
                          >
                            {u.role === 'admin' ? 'Revoke Admin' : 'Approve Admin'}
                          </button>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* TAB 4: DISPUTE RESOLUTION */}
      {activeTab === 'disputes' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          <div className="lg:col-span-5 bg-[#11161F] border border-[#1E2633] rounded-lg p-5 space-y-3">
            <h2 className="text-base font-semibold text-white">User Complaints & Trading Disputes</h2>
            {disputes.length === 0 ? (
              <div className="py-10 text-center text-xs text-slate-500 border border-dashed border-[#232B38] rounded">
                No open or historical disputes filed yet.
              </div>
            ) : (
              <div className="divide-y divide-[#1E2633]">
                {disputes.map((d) => (
                  <button
                    key={d.id}
                    type="button"
                    onClick={() => {
                      setSelectedDisputeId(d.id);
                      setDisputeNotes(d.adminNotes);
                      setDisputeResolution(d.resolution);
                      setDisputeStatus(d.status);
                    }}
                    className={`w-full py-3 px-2.5 text-left rounded transition-colors ${
                      activeDispute?.id === d.id ? 'bg-[#161D27]' : 'hover:bg-[#161D27]/60'
                    }`}
                  >
                    <div className="flex items-center justify-between text-xs">
                      <span className="font-mono text-amber-400">{d.id}</span>
                      <span className="uppercase font-mono text-slate-300">{d.status}</span>
                    </div>
                    <div className="text-sm font-semibold text-white mt-0.5">{d.subject}</div>
                    <div className="text-xs text-slate-400 mt-0.5">
                      {d.userEmail} · {d.category} {d.referenceId ? `· Ref ${d.referenceId}` : ''}
                    </div>
                  </button>
                ))}
              </div>
            )}
          </div>

          <div className="lg:col-span-7 bg-[#11161F] border border-[#1E2633] rounded-lg p-5 space-y-4">
            {!activeDispute ? (
              <div className="py-12 text-center text-xs text-slate-500">
                Select a dispute ticket to review transaction history and record a resolution.
              </div>
            ) : (
              <>
                <div className="flex items-start justify-between gap-3 pb-3 border-b border-[#1E2633]">
                  <div>
                    <h2 className="text-base font-bold text-white">{activeDispute.subject}</h2>
                    <div className="text-xs text-slate-400 font-mono">
                      Ticket {activeDispute.id} · {activeDispute.userEmail} · Category: {activeDispute.category}
                    </div>
                  </div>
                  <span className="font-mono text-xs uppercase text-amber-400">{activeDispute.status}</span>
                </div>

                <div className="p-3 bg-[#0B0F15] border border-[#1E2633] rounded text-xs text-slate-200">
                  {activeDispute.description}
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
                  <div className="p-3 bg-[#0B0F15] border border-[#1E2633] rounded space-y-1.5">
                    <div className="font-semibold text-slate-300">
                      User Trades ({disputeUserTrades.length})
                    </div>
                    {disputeUserTrades.length === 0 ? (
                      <div className="text-slate-500">No trades found for this user.</div>
                    ) : (
                      disputeUserTrades.slice(0, 5).map((t) => (
                        <div key={t.id} className="font-mono text-[11px] text-slate-400 flex justify-between">
                          <span>
                            {t.symbol} {t.side.toUpperCase()} {t.quantity}
                          </span>
                          <span>{formatKsh(t.totalKsh)}</span>
                        </div>
                      ))
                    )}
                  </div>
                  <div className="p-3 bg-[#0B0F15] border border-[#1E2633] rounded space-y-1.5">
                    <div className="font-semibold text-slate-300">
                      User Escrow Txs ({disputeUserEscrows.length})
                    </div>
                    {disputeUserEscrows.length === 0 ? (
                      <div className="text-slate-500">No escrow settlements for this user.</div>
                    ) : (
                      disputeUserEscrows.slice(0, 5).map((tx) => (
                        <div key={tx.id} className="font-mono text-[11px] text-slate-400 flex justify-between">
                          <span>{tx.direction}</span>
                          <span>{formatKsh(tx.kshAmount)}</span>
                        </div>
                      ))
                    )}
                  </div>
                </div>

                <div className="space-y-3 pt-2 border-t border-[#1E2633] text-xs">
                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <label className="block text-slate-400 mb-1">Dispute Status</label>
                      <select
                        value={disputeStatus}
                        onChange={(e) => setDisputeStatus(e.target.value as DisputeStatus)}
                        className="w-full px-3 py-2 bg-[#0B0F15] border border-[#232B38] rounded text-white"
                      >
                        <option value="open">open</option>
                        <option value="investigating">investigating</option>
                        <option value="resolved">resolved</option>
                        <option value="dismissed">dismissed</option>
                      </select>
                    </div>
                    <div>
                      <label className="block text-slate-400 mb-1">Internal Investigation Notes</label>
                      <input
                        type="text"
                        value={disputeNotes}
                        onChange={(e) => setDisputeNotes(e.target.value)}
                        placeholder="Audit findings..."
                        className="w-full px-3 py-2 bg-[#0B0F15] border border-[#232B38] rounded text-white"
                      />
                    </div>
                  </div>
                  <div>
                    <label className="block text-slate-400 mb-1">Resolution Message (Sent to User)</label>
                    <textarea
                      rows={2}
                      value={disputeResolution}
                      onChange={(e) => setDisputeResolution(e.target.value)}
                      placeholder="Explain resolution decision to the complainant..."
                      className="w-full px-3 py-2 bg-[#0B0F15] border border-[#232B38] rounded text-white"
                    />
                  </div>
                  <button
                    type="button"
                    disabled={processing}
                    onClick={async () => {
                      setProcessing(true);
                      try {
                        await adminResolveDispute(
                          activeDispute.id,
                          disputeStatus,
                          disputeNotes,
                          disputeResolution,
                        );
                      } finally {
                        setProcessing(false);
                      }
                    }}
                    className="px-4 py-2 bg-amber-500 hover:bg-amber-400 text-slate-950 font-semibold rounded transition-colors disabled:opacity-50"
                  >
                    Save Dispute Decision & Notify User
                  </button>
                </div>
              </>
            )}
          </div>
        </div>
      )}

      {/* TAB 5: FUNDING PROVIDER APPROVALS */}
      {activeTab === 'providers' && (
        <div className="bg-[#11161F] border border-[#1E2633] rounded-lg p-5 space-y-4">
          <div>
            <h2 className="text-base font-semibold text-white">
              FloatLink Funding Provider Applications ({escrowProviders.length})
            </h2>
            <p className="text-xs text-slate-400">
              Review registration numbers, collateral stakes, and conversion spreads before approving settlement providers
            </p>
          </div>

          {escrowProviders.length === 0 ? (
            <div className="py-10 text-center text-xs text-slate-500 border border-dashed border-[#232B38] rounded">
              No funding provider applications submitted yet.
            </div>
          ) : (
            <div className="divide-y divide-[#1E2633]">
              {escrowProviders.map((p) => (
                <div key={p.uid} className="py-4 space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-4">
                    <div>
                      <div className="text-sm font-semibold text-white">
                        {p.businessName}{' '}
                        <span className="font-mono text-xs text-amber-400 ml-1">({p.status.toUpperCase()})</span>
                      </div>
                      <div className="text-xs text-slate-400 font-mono">
                        Reg: {p.registrationNumber} · Collateral: {formatKsh(p.collateralKsh)} · Rates: {p.floatLinkToKshRate} / {p.kshToFloatLinkRate}
                      </div>
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      <input
                        type="text"
                        value={providerReasons[p.uid] ?? ''}
                        onChange={(e) =>
                          setProviderReasons((prev) => ({ ...prev, [p.uid]: e.target.value }))
                        }
                        placeholder="Rejection / pause reason..."
                        className="px-2.5 py-1.5 bg-[#0B0F15] border border-[#232B38] rounded text-xs text-white w-56"
                      />
                      <button
                        type="button"
                        disabled={processing}
                        onClick={async () => {
                          setProcessing(true);
                          try {
                            await adminReviewEscrowProvider(p.uid, 'approved', '');
                          } finally {
                            setProcessing(false);
                          }
                        }}
                        className="px-3 py-1.5 bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-semibold text-xs rounded"
                      >
                        Approve
                      </button>
                      <button
                        type="button"
                        disabled={processing}
                        onClick={async () => {
                          setProcessing(true);
                          try {
                            await adminReviewEscrowProvider(
                              p.uid,
                              'rejected',
                              providerReasons[p.uid] ?? '',
                            );
                          } finally {
                            setProcessing(false);
                          }
                        }}
                        className="px-3 py-1.5 bg-rose-500 hover:bg-rose-400 text-white font-semibold text-xs rounded"
                      >
                        Reject
                      </button>
                      <button
                        type="button"
                        disabled={processing}
                        onClick={async () => {
                          setProcessing(true);
                          try {
                            await adminReviewEscrowProvider(
                              p.uid,
                              'paused',
                              providerReasons[p.uid] ?? 'Temporarily paused by admin.',
                            );
                          } finally {
                            setProcessing(false);
                          }
                        }}
                        className="px-3 py-1.5 bg-[#161D27] hover:bg-[#1E2633] border border-[#232B38] text-slate-200 text-xs rounded"
                      >
                        Pause
                      </button>
                    </div>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* TAB 6: PLATFORM ANALYTICS, TRANSACTIONS & SECURITY AUDIT LOGS */}
      {activeTab === 'audit' && (
        <div className="space-y-6">
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <div className="bg-[#11161F] border border-[#1E2633] rounded-lg p-5">
              <div className="text-xs text-slate-400">Platform Trade Volume</div>
              <div className="text-xl font-mono font-bold text-emerald-400 mt-1.5 tabular-nums">
                {formatCompactKsh(totalTradeVolumeKsh)}
              </div>
              <div className="text-xs text-slate-500 mt-1">{trades.length} executed trades</div>
            </div>
            <div className="bg-[#11161F] border border-[#1E2633] rounded-lg p-5">
              <div className="text-xs text-slate-400">FloatLink Escrow Settled</div>
              <div className="text-xl font-mono font-bold text-white mt-1.5 tabular-nums">
                {formatCompactKsh(totalEscrowVolumeKsh)}
              </div>
              <div className="text-xs text-slate-500 mt-1">{escrowTransactions.length} settlements</div>
            </div>
            <div className="bg-[#11161F] border border-[#1E2633] rounded-lg p-5">
              <div className="text-xs text-slate-400">CLOB Orders Tracked</div>
              <div className="text-xl font-mono font-bold text-amber-400 mt-1.5 tabular-nums">
                {orders.length}
              </div>
              <div className="text-xs text-slate-500 mt-1">
                {orders.filter((o) => o.status === 'Open' || o.status === 'Partially Filled').length} currently resting
              </div>
            </div>
            <div className="bg-[#11161F] border border-[#1E2633] rounded-lg p-5">
              <div className="text-xs text-slate-400">Admin Security Logs</div>
              <div className="text-xl font-mono font-bold text-slate-100 mt-1.5 tabular-nums">
                {auditLogs.length}
              </div>
              <div className="text-xs text-slate-500 mt-1">Immutable governance trail</div>
            </div>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
            <div className="lg:col-span-5 bg-[#11161F] border border-[#1E2633] rounded-lg p-5">
              <h2 className="text-base font-semibold text-white mb-1">Volume by Listed Asset</h2>
              <p className="text-xs text-slate-400 mb-2">Total executed KSH volume per ticker</p>
              {trades.length === 0 ? (
                <div className="h-[220px] flex items-center justify-center text-xs text-slate-500">
                  No executed trades recorded yet.
                </div>
              ) : (
                <EChartsPanel option={volumeBySymbolOption} height={220} />
              )}
            </div>

            <div className="lg:col-span-7 bg-[#11161F] border border-[#1E2633] rounded-lg p-5 overflow-hidden">
              <h2 className="text-base font-semibold text-white mb-3">Recent Platform Transactions</h2>
              <div className="overflow-x-auto max-h-[240px]">
                <table className="w-full text-xs">
                  <thead>
                    <tr className="text-slate-400 border-b border-[#1E2633]">
                      <th className="py-2 text-left font-medium">Stock</th>
                      <th className="py-2 text-left font-medium">Venue</th>
                      <th className="py-2 text-right font-medium">Qty</th>
                      <th className="py-2 text-right font-medium">Total KSH</th>
                      <th className="py-2 text-right font-medium">Fee KSH</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#1E2633]/60 font-mono tabular-nums">
                    {trades.length === 0 ? (
                      <tr>
                        <td colSpan={5} className="py-8 text-center text-slate-500 font-sans">
                          No executed transactions yet.
                        </td>
                      </tr>
                    ) : (
                      trades.slice(0, 15).map((t) => (
                        <tr key={t.id}>
                          <td className="py-2 text-white font-semibold">{t.symbol}</td>
                          <td className="py-2 text-slate-400">{t.executionType} · {t.side.toUpperCase()}</td>
                          <td className="py-2 text-right text-slate-300">{t.quantity.toLocaleString()}</td>
                          <td className="py-2 text-right text-slate-100">{formatKsh(t.totalKsh)}</td>
                          <td className="py-2 text-right text-emerald-400">{formatKsh(t.feeKsh)}</td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          </div>

          <div className="bg-[#11161F] border border-emerald-500/25 rounded-lg p-4 grid grid-cols-1 md:grid-cols-4 gap-3 text-xs">
            <div>
              <div className="text-[11px] text-slate-400">New Account Wallet Default</div>
              <div className="font-mono font-bold text-emerald-400 text-sm mt-0.5">KSH 0.00</div>
              <div className="text-[11px] text-slate-500 mt-0.5">Previous default: KSH 100,000</div>
            </div>
            <div>
              <div className="text-[11px] text-slate-400">Policy Scope & Protection</div>
              <div className="font-semibold text-white mt-0.5">New Registrations Only</div>
              <div className="text-[11px] text-slate-500 mt-0.5">Existing user balances untouched</div>
            </div>
            <div>
              <div className="text-[11px] text-slate-400">Effective Timestamp</div>
              <div className="font-mono text-slate-200 mt-0.5">2026-12-21T01:31:12-08:00</div>
              <div className="text-[11px] text-slate-500 mt-0.5">Enforced by Firestore Rules</div>
            </div>
            <div>
              <div className="text-[11px] text-slate-400">Responsible System</div>
              <div className="text-slate-200 mt-0.5">K-STOCK Automated Wallet Policy</div>
              <div className="text-[11px] text-slate-500 mt-0.5">Zero migration balance resets</div>
            </div>
          </div>

          <div className="bg-[#11161F] border border-[#1E2633] rounded-lg overflow-hidden">
            <div className="px-5 py-3.5 border-b border-[#1E2633] flex items-center justify-between">
              <div>
                <h2 className="text-base font-semibold text-white">Immutable Admin Security Audit Log</h2>
                <p className="text-xs text-slate-400">
                  Every share review, user governance change, fee update, cap allocation, wallet initialization policy update, and admin approval is permanently recorded
                </p>
              </div>
              <span className="text-xs font-mono text-slate-400">{auditLogs.length} entries</span>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead>
                  <tr className="text-slate-400 border-b border-[#1E2633] bg-[#0D1117]">
                    <th className="py-3 px-4 text-left font-medium">Timestamp</th>
                    <th className="py-3 px-4 text-left font-medium">Administrator</th>
                    <th className="py-3 px-4 text-left font-medium">Action</th>
                    <th className="py-3 px-4 text-left font-medium">Target</th>
                    <th className="py-3 px-4 text-left font-medium">Audit Details</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#1E2633]">
                  {auditLogs.length === 0 ? (
                    <tr>
                      <td colSpan={5} className="py-8 text-center text-slate-500">
                        No administrative actions recorded yet. Actions performed in this console appear here immediately.
                      </td>
                    </tr>
                  ) : (
                    auditLogs.map((log) => (
                      <tr key={log.id} className="hover:bg-[#161D27]">
                        <td className="py-2.5 px-4 font-mono text-[11px] text-slate-400 whitespace-nowrap">
                          {new Date(log.createdAt).toLocaleString()}
                        </td>
                        <td className="py-2.5 px-4 font-mono text-amber-300">{log.adminEmail}</td>
                        <td className="py-2.5 px-4 font-mono text-white font-semibold">{log.action}</td>
                        <td className="py-2.5 px-4 font-mono text-slate-300">
                          {log.targetType}:{log.targetId}
                        </td>
                        <td className="py-2.5 px-4 text-slate-300">{log.details}</td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
