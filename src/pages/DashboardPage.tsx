import React, { useEffect, useMemo, useRef, useState } from 'react';
import type * as echarts from 'echarts';
import gsap from 'gsap';
import {
  ArrowDownRight,
  ArrowRight,
  ArrowUpRight,
  Bell,
  CheckCircle2,
  Clock,
  Edit3,
  Lock,
  MessageSquareWarning,
  XCircle,
} from 'lucide-react';
import { CompanyAvatar } from '../components/CompanyAvatar';
import { EChartsPanel } from '../components/EChartsPanel';
import { HERO_NAIROBI_IMAGE } from '../data/seedMarket';
import { useExchangeStore } from '../store/useExchangeStore';
import type { DisputeTicket } from '../types/exchange';
import { formatCompactKsh, formatKsh, formatPct } from '../utils/formatters';
import { resolveShareLockBreakdown } from '../utils/shareLocks';

export function DashboardPage() {
  const {
    account,
    holdings,
    companies,
    pools,
    trades,
    escrowTransactions,
    disputes,
    notifications,
    treasury,
    setActivePage,
    setSelectedSymbol,
    setEditingShareSymbol,
    submitDispute,
    markNotificationRead,
  } = useExchangeStore();

  const kshCounterRef = useRef<HTMLDivElement | null>(null);
  const equityCounterRef = useRef<HTMLDivElement | null>(null);

  const [disputeCategory, setDisputeCategory] = useState<DisputeTicket['category']>('trading');
  const [disputeRefId, setDisputeRefId] = useState('');
  const [disputeSubject, setDisputeSubject] = useState('');
  const [disputeDesc, setDisputeDesc] = useState('');
  const [submittingDispute, setSubmittingDispute] = useState(false);

  const approvedCompanies = useMemo(
    () => companies.filter((c) => c.approvalStatus === 'approved'),
    [companies],
  );

  const mySubmissions = useMemo(
    () => companies.filter((c) => c.creatorUid === account.uid),
    [companies, account.uid],
  );

  const myDisputes = useMemo(
    () => disputes.filter((d) => d.userUid === account.uid),
    [disputes, account.uid],
  );

  const shareholdingValueKsh = useMemo(() => {
    return holdings.reduce((sum, h) => {
      const comp = approvedCompanies.find((c) => c.symbol === h.symbol);
      return sum + (comp ? h.quantity * comp.currentPrice : 0);
    }, 0);
  }, [holdings, approvedCompanies]);

  const totalLiquidityKsh = useMemo(
    () => pools.reduce((sum, p) => sum + p.kshReserve * 2, 0),
    [pools],
  );

  const totalMarketCapKsh = useMemo(
    () => approvedCompanies.reduce((sum, c) => sum + c.currentPrice * c.circulatingSupply, 0),
    [approvedCompanies],
  );

  useEffect(() => {
    if (kshCounterRef.current) {
      const obj = { val: 0 };
      gsap.to(obj, {
        val: account.kshBalance,
        duration: 0.7,
        ease: 'power2.out',
        onUpdate: () => {
          if (kshCounterRef.current) {
            kshCounterRef.current.textContent = formatKsh(obj.val);
          }
        },
      });
    }
    if (equityCounterRef.current) {
      const obj = { val: 0 };
      gsap.to(obj, {
        val: shareholdingValueKsh,
        duration: 0.7,
        ease: 'power2.out',
        onUpdate: () => {
          if (equityCounterRef.current) {
            equityCounterRef.current.textContent = formatKsh(obj.val);
          }
        },
      });
    }
  }, [account.kshBalance, shareholdingValueKsh]);

  const marketCapChartOption = useMemo<echarts.EChartsOption>(() => {
    const sorted = [...approvedCompanies]
      .sort((a, b) => b.currentPrice * b.circulatingSupply - a.currentPrice * a.circulatingSupply)
      .slice(0, 6);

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
        data: sorted.map((c) => c.symbol),
        axisLine: { lineStyle: { color: '#232B38' } },
        axisLabel: { color: '#94A3B8', fontFamily: 'JetBrains Mono' },
      },
      yAxis: {
        type: 'value',
        splitLine: { lineStyle: { color: '#1A222E' } },
        axisLabel: {
          color: '#64748B',
          fontFamily: 'JetBrains Mono',
          formatter: (val: number) => `${(val / 1e6).toFixed(0)}M`,
        },
      },
      series: [
        {
          name: 'Market Cap (KSH)',
          type: 'bar',
          data: sorted.map((c) => Math.round(c.currentPrice * c.circulatingSupply)),
          barWidth: '42%',
          itemStyle: {
            color: '#F59E0B',
            borderRadius: [3, 3, 0, 0],
          },
        },
      ],
    };
  }, [approvedCompanies]);

  const topCompanies = useMemo(
    () =>
      [...approvedCompanies]
        .sort((a, b) => b.currentPrice * b.circulatingSupply - a.currentPrice * a.circulatingSupply)
        .slice(0, 5),
    [approvedCompanies],
  );

  const handleOpenDispute = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submittingDispute) return;
    setSubmittingDispute(true);
    try {
      const ok = await submitDispute({
        category: disputeCategory,
        referenceId: disputeRefId,
        subject: disputeSubject,
        description: disputeDesc,
      });
      if (ok) {
        setDisputeRefId('');
        setDisputeSubject('');
        setDisputeDesc('');
      }
    } finally {
      setSubmittingDispute(false);
    }
  };

  const unreadCount = notifications.filter((n) => !n.read).length;

  return (
    <div className="space-y-6">
      {/* Nairobi Exchange Hero Strip */}
      <div className="relative overflow-hidden rounded-lg border border-[#1E2633] bg-[#11161F]">
        <div className="grid grid-cols-1 lg:grid-cols-12 items-stretch">
          <div className="lg:col-span-7 p-6 flex flex-col justify-between gap-4">
            <div>
              <p className="text-xs text-slate-400">
                Nairobi Equity & Liquidity Network · Verified Issuers Only · KSH 10T Supply Cap Governance
              </p>
              <h1 className="text-2xl sm:text-3xl font-bold text-white tracking-tight mt-2 text-balance">
                Issue Verified Company Shares, Provide Deep Liquidity, and Trade Spot Markets
              </h1>
              <p className="text-sm text-slate-400 mt-2 max-w-xl leading-relaxed">
                Submit real Kenyan corporate equities for admin compliance review, lock constant-product pools, execute price-time limit orders, and settle KSH via verified FloatLink desks.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-3 pt-2">
              <button
                type="button"
                onClick={() => setActivePage('trade')}
                className="px-4 py-2 bg-amber-500 hover:bg-amber-400 text-slate-950 font-semibold text-sm rounded-md transition-colors whitespace-nowrap shrink-0 flex items-center gap-2"
              >
                Open Spot Terminal
                <ArrowRight className="w-4 h-4" />
              </button>
              <button
                type="button"
                onClick={() => {
                  setEditingShareSymbol(null);
                  setActivePage('create');
                }}
                className="px-4 py-2 bg-[#161D27] hover:bg-[#1E2633] text-slate-200 border border-[#232B38] font-medium text-sm rounded-md transition-colors whitespace-nowrap shrink-0"
              >
                Submit Company Stock
              </button>
            </div>
          </div>
          <div className="lg:col-span-5 relative min-h-[200px]">
            <img
              src={HERO_NAIROBI_IMAGE}
              alt="Nairobi Financial District Exchange"
              referrerPolicy="no-referrer"
              className="w-full h-full object-cover"
            />
            <div className="absolute inset-0 bg-gradient-to-r from-[#11161F] via-[#11161F]/40 to-transparent" />
          </div>
        </div>
      </div>

      {/* Primary KPI Strip */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-[#11161F] border border-[#1E2633] rounded-lg p-5">
          <div className="text-xs text-slate-400">Main Wallet Balance</div>
          <div ref={kshCounterRef} className="text-2xl font-mono font-bold text-white mt-1.5 tabular-nums">
            {formatKsh(account.kshBalance)}
          </div>
          <div className="text-xs text-slate-500 mt-1.5">
            KYC: <span className="uppercase font-mono text-slate-300">{account.kycStatus}</span>
            {account.isFrozen ? ' · Frozen' : ''}
          </div>
        </div>

        <div className="bg-[#11161F] border border-[#1E2633] rounded-lg p-5">
          <div className="text-xs text-slate-400">Shareholding Wallet Value</div>
          <div ref={equityCounterRef} className="text-2xl font-mono font-bold text-emerald-400 mt-1.5 tabular-nums">
            {formatKsh(shareholdingValueKsh)}
          </div>
          <div className="text-xs text-slate-500 mt-1.5">
            {holdings.filter((h) => h.quantity > 0).length} active equity positions
          </div>
        </div>

        <div className="bg-[#11161F] border border-[#1E2633] rounded-lg p-5">
          <div className="text-xs text-slate-400">Verified Listed Market Cap</div>
          <div className="text-2xl font-mono font-bold text-slate-100 mt-1.5 tabular-nums">
            {formatCompactKsh(totalMarketCapKsh)}
          </div>
          <div className="text-xs text-slate-500 mt-1.5">
            {approvedCompanies.length} admin-approved issuers
          </div>
        </div>

        <div className="bg-[#11161F] border border-[#1E2633] rounded-lg p-5">
          <div className="text-xs text-slate-400">Locked Pool Liquidity</div>
          <div className="text-2xl font-mono font-bold text-amber-400 mt-1.5 tabular-nums">
            {formatCompactKsh(totalLiquidityKsh)}
          </div>
          <div className="text-xs text-slate-500 mt-1.5">
            {pools.length} permanent X·Y=K pools
          </div>
        </div>
      </div>

      {/* My Share Submissions & Verification Status + Notifications Inbox */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <div className="lg:col-span-7 bg-[#11161F] border border-[#1E2633] rounded-lg p-5 space-y-3">
          <div className="flex items-center justify-between">
            <div>
              <h2 className="text-base font-semibold text-white">My Share Submissions & Approval Status</h2>
              <p className="text-xs text-slate-400">
                Track pending, approved, and declined shares · Declined shares can be edited and resubmitted
              </p>
            </div>
            <button
              type="button"
              onClick={() => {
                setEditingShareSymbol(null);
                setActivePage('create');
              }}
              className="text-xs text-amber-400 hover:text-amber-300 font-medium whitespace-nowrap"
            >
              + Submit Share
            </button>
          </div>

          {mySubmissions.length === 0 ? (
            <div className="py-8 text-center text-xs text-slate-500 border border-dashed border-[#232B38] rounded-md">
              You have not submitted any company shares yet. Click &ldquo;+ Submit Share&rdquo; to register your business equity for admin review.
            </div>
          ) : (
            <div className="divide-y divide-[#1E2633]">
              {mySubmissions.map((comp) => {
                const hold = holdings.find((h) => h.symbol === comp.symbol);
                const lockInfo = resolveShareLockBreakdown({
                  holding: hold,
                  company: comp,
                  userUid: account.uid,
                });
                return (
                <div key={comp.symbol} className="py-3 space-y-2">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div className="flex items-center gap-3 min-w-0">
                      <CompanyAvatar symbol={comp.symbol} name={comp.name} logoUrl={comp.logoUrl} size="sm" />
                      <div className="min-w-0">
                        <div className="text-sm font-semibold text-white truncate">
                          {comp.name} <span className="font-mono text-xs text-amber-400 ml-1">{comp.symbol}</span>
                        </div>
                        <div className="text-xs text-slate-500 font-mono tabular-nums">
                          Reg: {comp.registrationNumber} · Cap: {comp.totalSupply.toLocaleString()} · AMM: {comp.circulatingSupply.toLocaleString()} · @ {formatKsh(comp.currentPrice)}
                        </div>
                        <div className="text-[11px] font-mono tabular-nums mt-0.5 flex flex-wrap items-center gap-x-3 gap-y-0.5">
                          <span className="text-amber-400 inline-flex items-center gap-1">
                            <Lock className="w-3 h-3 shrink-0" />
                            Locked (Liquidity Only): {lockInfo.lockedCreatorShares.toLocaleString()}
                          </span>
                          <span className="text-emerald-400">
                            Sellable (Market): {lockInfo.sellableShares.toLocaleString()}
                          </span>
                        </div>
                      </div>
                    </div>

                    <div className="flex items-center gap-3 shrink-0">
                      {comp.approvalStatus === 'approved' && (
                        <span className="inline-flex items-center gap-1 text-xs font-semibold text-emerald-400">
                          <CheckCircle2 className="w-3.5 h-3.5" />
                          Approved
                        </span>
                      )}
                      {comp.approvalStatus === 'pending' && (
                        <span className="inline-flex items-center gap-1 text-xs font-semibold text-amber-400">
                          <Clock className="w-3.5 h-3.5" />
                          Pending Approval
                        </span>
                      )}
                      {comp.approvalStatus === 'declined' && (
                        <>
                          <span className="inline-flex items-center gap-1 text-xs font-semibold text-rose-400">
                            <XCircle className="w-3.5 h-3.5" />
                            Declined
                          </span>
                          <button
                            type="button"
                            onClick={() => {
                              setEditingShareSymbol(comp.symbol);
                              setActivePage('create');
                            }}
                            className="px-2.5 py-1 bg-amber-500 hover:bg-amber-400 text-slate-950 font-semibold text-xs rounded inline-flex items-center gap-1"
                          >
                            <Edit3 className="w-3 h-3" />
                            Edit & Resubmit
                          </button>
                        </>
                      )}
                      {comp.approvalStatus === 'suspended' && (
                        <span className="text-xs font-semibold text-rose-400">Suspended</span>
                      )}
                    </div>
                  </div>
                  {(comp.approvalStatus === 'declined' || comp.approvalStatus === 'suspended') && comp.rejectionReason && (
                    <div className="text-xs text-rose-300 bg-rose-500/10 border border-rose-500/30 rounded px-3 py-2">
                      Admin Note: {comp.rejectionReason}
                    </div>
                  )}
                </div>
                );
              })}
            </div>
          )}
        </div>

        <div className="lg:col-span-5 bg-[#11161F] border border-[#1E2633] rounded-lg p-5 space-y-3">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <Bell className="w-4 h-4 text-amber-400" />
              <h2 className="text-base font-semibold text-white">Account Notifications</h2>
            </div>
            <span className="text-xs font-mono text-slate-400">{unreadCount} unread</span>
          </div>

          {notifications.length === 0 ? (
            <div className="py-8 text-center text-xs text-slate-500 border border-dashed border-[#232B38] rounded-md">
              No compliance, listing, or dispute notifications yet.
            </div>
          ) : (
            <div className="divide-y divide-[#1E2633] max-h-[260px] overflow-y-auto">
              {notifications.slice(0, 10).map((n) => (
                <div key={n.id} className="py-2.5 flex items-start justify-between gap-3">
                  <div className="space-y-0.5 min-w-0">
                    <div className={`text-xs font-semibold ${n.read ? 'text-slate-300' : 'text-amber-300'}`}>
                      {n.title}
                    </div>
                    <div className="text-xs text-slate-400 leading-relaxed">{n.message}</div>
                  </div>
                  {!n.read && (
                    <button
                      type="button"
                      onClick={() => markNotificationRead(n.id)}
                      className="text-[11px] text-amber-400 hover:text-amber-300 shrink-0 whitespace-nowrap"
                    >
                      Mark Read
                    </button>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* Market Cap Chart & Top Approved Market Rankings */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <div className="lg:col-span-6 bg-[#11161F] border border-[#1E2633] rounded-lg p-5">
          <div className="flex items-center justify-between mb-3">
            <div>
              <h2 className="text-base font-semibold text-white">Approved Market Capitalization Leaders</h2>
              <p className="text-xs text-slate-400">Verified Price × Circulating Supply</p>
            </div>
            <button
              type="button"
              onClick={() => setActivePage('markets')}
              className="text-xs text-amber-400 hover:text-amber-300 font-medium whitespace-nowrap"
            >
              View Rankings
            </button>
          </div>
          {approvedCompanies.length === 0 ? (
            <div className="h-[240px] flex items-center justify-center text-xs text-slate-500">
              No verified shares listed yet. Approved company shares will chart here automatically.
            </div>
          ) : (
            <EChartsPanel option={marketCapChartOption} height={240} />
          )}
        </div>

        <div className="lg:col-span-6 bg-[#11161F] border border-[#1E2633] rounded-lg p-5">
          <div className="flex items-center justify-between mb-3">
            <div>
              <h2 className="text-base font-semibold text-white">Top Verified Equities</h2>
              <p className="text-xs text-slate-400">Click any verified stock to open Spot Terminal</p>
            </div>
            <span className="text-xs text-slate-500 font-mono">Verified Only</span>
          </div>
          {topCompanies.length === 0 ? (
            <div className="py-16 text-center text-xs text-slate-500">
              Zero demo shares shown. Approved user & business listings appear here once verified by an admin.
            </div>
          ) : (
            <div className="divide-y divide-[#1E2633]">
              {topCompanies.map((comp) => {
                const changePct = ((comp.currentPrice - comp.prevPrice24h) / comp.prevPrice24h) * 100;
                const isPos = changePct >= 0;
                return (
                  <button
                    key={comp.symbol}
                    type="button"
                    onClick={() => {
                      setSelectedSymbol(comp.symbol);
                      setActivePage('trade');
                    }}
                    className="w-full py-2.5 flex items-center justify-between gap-3 hover:bg-[#161D27] px-2 rounded transition-colors text-left"
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      <CompanyAvatar symbol={comp.symbol} name={comp.name} logoUrl={comp.logoUrl} size="sm" />
                      <div className="min-w-0">
                        <div className="text-sm font-semibold text-white truncate">
                          {comp.symbol} <span className="text-slate-400 font-normal">· {comp.name}</span>
                        </div>
                        <div className="text-xs text-slate-500 truncate">{comp.sector}</div>
                      </div>
                    </div>
                    <div className="text-right shrink-0">
                      <div className="text-sm font-mono font-semibold text-slate-100 tabular-nums">
                        {formatKsh(comp.currentPrice)}
                      </div>
                      <div
                        className={`text-xs font-mono flex items-center justify-end gap-0.5 tabular-nums ${
                          isPos ? 'text-emerald-400' : 'text-rose-400'
                        }`}
                      >
                        {isPos ? <ArrowUpRight className="w-3 h-3" /> : <ArrowDownRight className="w-3 h-3" />}
                        {formatPct(changePct)}
                      </div>
                    </div>
                  </button>
                );
              })}
            </div>
          )}
        </div>
      </div>

      {/* Trading Activity, Escrow Summary & User Dispute Desk */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <div className="lg:col-span-6 bg-[#11161F] border border-[#1E2633] rounded-lg p-5">
          <div className="flex items-center justify-between mb-3">
            <h2 className="text-base font-semibold text-white">Recent Exchange Executions</h2>
            <button
              type="button"
              onClick={() => setActivePage('trade')}
              className="text-xs text-amber-400 hover:text-amber-300 font-medium"
            >
              Trade Now
            </button>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead>
                <tr className="text-slate-500 border-b border-[#1E2633]">
                  <th className="py-2 text-left font-medium">Stock</th>
                  <th className="py-2 text-left font-medium">Venue</th>
                  <th className="py-2 text-left font-medium">Side</th>
                  <th className="py-2 text-right font-medium">Price</th>
                  <th className="py-2 text-right font-medium">Qty</th>
                  <th className="py-2 text-right font-medium">Notional</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#1E2633]/60 font-mono tabular-nums">
                {trades.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="py-8 text-center text-slate-500 font-sans">
                      No executed trades yet on verified listings.
                    </td>
                  </tr>
                ) : (
                  trades.slice(0, 6).map((t) => (
                    <tr key={t.id} className="hover:bg-[#161D27]">
                      <td className="py-2.5 text-slate-100 font-semibold">{t.symbol}</td>
                      <td className="py-2.5 text-slate-400">{t.executionType}</td>
                      <td className={`py-2.5 uppercase font-semibold ${t.side === 'buy' ? 'text-emerald-400' : 'text-rose-400'}`}>
                        {t.side}
                      </td>
                      <td className="py-2.5 text-right text-slate-200">{t.price.toFixed(2)}</td>
                      <td className="py-2.5 text-right text-slate-300">{t.quantity.toLocaleString()}</td>
                      <td className="py-2.5 text-right text-slate-100">{formatKsh(t.totalKsh)}</td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
          <div className="mt-4 pt-3 border-t border-[#1E2633] grid grid-cols-3 gap-3 text-xs">
            <div>
              <span className="text-slate-500 block">Max Cap</span>
              <span className="font-mono text-white">{formatCompactKsh(treasury.maxCapKsh)}</span>
            </div>
            <div>
              <span className="text-slate-500 block">Treasury Balance</span>
              <span className="font-mono text-emerald-400">{formatKsh(treasury.treasuryBalanceKsh)}</span>
            </div>
            <div>
              <span className="text-slate-500 block">Your Escrows</span>
              <span className="font-mono text-slate-200">{escrowTransactions.length} settled</span>
            </div>
          </div>
        </div>

        {/* Dispute & Complaint Submission */}
        <div className="lg:col-span-6 bg-[#11161F] border border-[#1E2633] rounded-lg p-5 space-y-4">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <MessageSquareWarning className="w-4 h-4 text-amber-400" />
              <h2 className="text-base font-semibold text-white">Submit Dispute or Compliance Complaint</h2>
            </div>
            <span className="text-xs font-mono text-slate-400">{myDisputes.length} tickets</span>
          </div>

          <form onSubmit={handleOpenDispute} className="space-y-3">
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs text-slate-400 mb-1">Category</label>
                <select
                  value={disputeCategory}
                  onChange={(e) => setDisputeCategory(e.target.value as DisputeTicket['category'])}
                  className="w-full px-3 py-2 bg-[#0B0F15] border border-[#232B38] rounded text-xs text-white"
                >
                  <option value="trading">Trading / Order Execution</option>
                  <option value="escrow">FloatLink Escrow Settlement</option>
                  <option value="listing">Share Listing / Ownership</option>
                  <option value="account">Account / KYC Verification</option>
                </select>
              </div>
              <div>
                <label className="block text-xs text-slate-400 mb-1">Reference ID (Optional)</label>
                <input
                  type="text"
                  value={disputeRefId}
                  onChange={(e) => setDisputeRefId(e.target.value)}
                  placeholder="Order, Trade, or Ticker"
                  className="w-full px-3 py-2 bg-[#0B0F15] border border-[#232B38] rounded font-mono text-xs text-white"
                />
              </div>
            </div>
            <input
              type="text"
              required
              minLength={3}
              maxLength={120}
              value={disputeSubject}
              onChange={(e) => setDisputeSubject(e.target.value)}
              placeholder="Complaint subject..."
              className="w-full px-3 py-2 bg-[#0B0F15] border border-[#232B38] rounded text-xs text-white"
            />
            <textarea
              rows={2}
              required
              minLength={5}
              maxLength={800}
              value={disputeDesc}
              onChange={(e) => setDisputeDesc(e.target.value)}
              placeholder="Describe the transaction issue or dispute for admin investigation..."
              className="w-full px-3 py-2 bg-[#0B0F15] border border-[#232B38] rounded text-xs text-white"
            />
            <button
              type="submit"
              disabled={submittingDispute}
              className="px-4 py-2 bg-[#161D27] hover:bg-[#1E2633] border border-[#232B38] text-amber-300 text-xs font-semibold rounded transition-colors disabled:opacity-50"
            >
              {submittingDispute ? 'Submitting Ticket...' : 'Submit Dispute to Admin'}
            </button>
          </form>

          {myDisputes.length > 0 && (
            <div className="pt-3 border-t border-[#1E2633] space-y-2 max-h-[150px] overflow-y-auto">
              {myDisputes.map((d) => (
                <div key={d.id} className="text-xs flex items-start justify-between gap-3 py-1.5 border-b border-[#1E2633]/60 last:border-0">
                  <div>
                    <div className="text-slate-200 font-medium">{d.subject}</div>
                    {d.resolution && <div className="text-emerald-400 mt-0.5">Resolution: {d.resolution}</div>}
                  </div>
                  <span className="font-mono uppercase text-[11px] text-amber-400 shrink-0">{d.status}</span>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
