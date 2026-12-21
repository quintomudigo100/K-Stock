import React, { useMemo, useState } from 'react';
import {
  ArrowDownLeft,
  ArrowUpRight,
  Lock,
  RotateCcw,
  Send,
  ShieldCheck,
} from 'lucide-react';
import { v4 as uuidv4 } from 'uuid';
import { CompanyAvatar } from '../components/CompanyAvatar';
import { useExchangeStore } from '../store/useExchangeStore';
import type { WalletTransferStatus } from '../types/exchange';
import { formatKsh, formatPct } from '../utils/formatters';
import { resolveShareLockBreakdown } from '../utils/shareLocks';

function getTransferBadgeStyle(status: WalletTransferStatus): string {
  switch (status) {
    case 'Completed':
      return 'bg-emerald-500/10 text-emerald-400 border-emerald-500/30';
    case 'Processing':
    case 'Pending':
      return 'bg-amber-500/10 text-amber-400 border-amber-500/30';
    case 'Reversed':
      return 'bg-slate-500/10 text-slate-300 border-slate-500/30';
    case 'Failed':
      return 'bg-rose-500/10 text-rose-400 border-rose-500/30';
    default:
      return 'bg-slate-500/10 text-slate-300 border-slate-500/30';
  }
}

export function WalletsPage() {
  const {
    account,
    holdings,
    companies,
    orders,
    walletTransfers,
    pendingTransferCount,
    lastTransferLifecycle,
    tradingFeed,
    sendKshTransfer,
    reverseWalletTransfer,
    setSelectedSymbol,
    setActivePage,
  } = useExchangeStore();

  const [recipientEmail, setRecipientEmail] = useState('');
  const [transferAmount, setTransferAmount] = useState('');
  const [reversingId, setReversingId] = useState<string | null>(null);

  const portfolioRows = useMemo(() => {
    return holdings
      .filter((h) => h.quantity > 0)
      .map((h) => {
        const company = companies.find((c) => c.symbol === h.symbol);
        const price = company?.currentPrice ?? h.avgCostKsh;
        const marketValue = h.quantity * price;
        const costBasis = h.quantity * h.avgCostKsh;
        const pnlKsh = marketValue - costBasis;
        const pnlPct = costBasis > 0 ? (pnlKsh / costBasis) * 100 : 0;
        const lockInfo = resolveShareLockBreakdown({
          holding: h,
          company,
          userUid: account.uid,
          orders,
        });
        return { holding: h, company, price, marketValue, pnlKsh, pnlPct, lockInfo };
      });
  }, [holdings, companies, account.uid, orders]);

  const creatorPositions = useMemo(() => {
    return companies
      .filter((c) => c.creatorUid === account.uid)
      .map((company) => {
        const holding = holdings.find((h) => h.symbol === company.symbol);
        const lockInfo = resolveShareLockBreakdown({
          holding,
          company,
          userUid: account.uid,
          orders,
        });
        return { company, holding, lockInfo };
      });
  }, [companies, holdings, account.uid, orders]);

  const totalShareValue = useMemo(
    () => portfolioRows.reduce((sum, r) => sum + r.marketValue, 0),
    [portfolioRows],
  );

  const walletSyncEvents = useMemo(
    () =>
      tradingFeed
        .filter(
          (ev) =>
            ev.topic.startsWith('wallet.') || ev.topic === 'balance.updated',
        )
        .slice(0, 6),
    [tradingFeed],
  );

  const handleTransfer = (e: React.FormEvent) => {
    e.preventDefault();
    const email = recipientEmail.trim();
    const amt = Number(transferAmount);
    if (!email || !Number.isFinite(amt) || amt <= 0) return;

    const idempotencyKey = `wtx-${uuidv4().slice(0, 14)}`;
    // Dispatch onto the serialized background queue so simultaneous transfers are safe & non-blocking
    setTransferAmount('');
    void sendKshTransfer(email, amt, idempotencyKey).then((ok) => {
      if (!ok) {
        setTransferAmount((prev) => (prev === '' ? String(amt) : prev));
      }
    });
  };

  const handleReverse = async (transferId: string) => {
    if (reversingId) return;
    setReversingId(transferId);
    try {
      await reverseWalletTransfer(transferId);
    } finally {
      setReversingId(null);
    }
  };

  const applyPresetPct = (pct: number) => {
    if (account.kshBalance <= 0) return;
    const raw = Math.floor(account.kshBalance * pct * 100) / 100;
    setTransferAmount(raw > 0 ? String(raw) : '');
  };

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-xl font-bold text-white">Dual-Wallet Custody</h1>
        <p className="text-xs text-slate-400 mt-0.5">
          Main KSH Settlement Wallet + Shareholding Equity Wallet · Atomic P2P transfers & real-time ledger synchronization
        </p>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Main KSH Wallet */}
        <div className="lg:col-span-5 bg-[#11161F] border border-[#1E2633] rounded-lg p-5 space-y-5">
          <div className="flex items-start justify-between gap-3">
            <div>
              <div className="text-xs text-slate-400">Main Wallet (Kenyan Shilling)</div>
              <div className="text-3xl font-mono font-bold text-white mt-1 tabular-nums">
                {formatKsh(account.kshBalance)}
              </div>
              <div className="text-xs text-slate-500 mt-1">
                Used for P2P KSH transfers, share creation, liquidity pools, swaps, and spot orders.
              </div>
            </div>
            {pendingTransferCount > 0 && (
              <span className="px-2 py-1 text-[11px] font-mono bg-amber-500/10 text-amber-400 border border-amber-500/30 rounded whitespace-nowrap">
                Queued: {pendingTransferCount}
              </span>
            )}
          </div>

          <form onSubmit={handleTransfer} className="pt-4 border-t border-[#1E2633] space-y-3">
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-semibold text-white">Send KSH</h2>
              <div className="flex items-center gap-1.5">
                {[0.25, 0.5, 1].map((pct) => (
                  <button
                    key={pct}
                    type="button"
                    disabled={account.kshBalance <= 0}
                    onClick={() => applyPresetPct(pct)}
                    className="px-2 py-0.5 text-[11px] font-mono bg-[#0B0F15] hover:bg-[#1A222E] border border-[#232B38] text-slate-300 rounded transition-colors disabled:opacity-40"
                  >
                    {pct === 1 ? 'MAX' : `${pct * 100}%`}
                  </button>
                ))}
              </div>
            </div>

            <div>
              <label className="block text-xs text-slate-400 mb-1">Recipient Email</label>
              <input
                type="email"
                required
                value={recipientEmail}
                onChange={(e) => setRecipientEmail(e.target.value)}
                placeholder="recipient@gmail.com"
                className="w-full px-3 py-2 bg-[#0B0F15] border border-[#232B38] rounded text-sm text-white focus:outline-none focus:border-amber-500"
              />
            </div>

            <div>
              <label className="block text-xs text-slate-400 mb-1">Amount (KSH)</label>
              <input
                type="number"
                min="1"
                step="0.01"
                required
                value={transferAmount}
                onChange={(e) => setTransferAmount(e.target.value)}
                placeholder="0.00"
                className="w-full px-3 py-2 bg-[#0B0F15] border border-[#232B38] rounded font-mono text-sm text-white focus:outline-none focus:border-amber-500"
              />
            </div>

            {account.kshBalance <= 0 && (
              <div className="text-xs text-rose-300 bg-rose-500/10 border border-rose-500/30 rounded p-2.5 flex flex-wrap items-center justify-between gap-2">
                <span>
                  Main Wallet balance is KSH 0.00. Deposit via FloatLink Escrow or receive a P2P transfer to begin trading.
                </span>
                <button
                  type="button"
                  onClick={() => setActivePage('escrow')}
                  className="px-2.5 py-1 bg-amber-500 hover:bg-amber-400 text-slate-950 font-semibold rounded text-[11px] transition-colors whitespace-nowrap"
                >
                  Deposit Funds
                </button>
              </div>
            )}

            <button
              type="submit"
              disabled={account.kshBalance <= 0 || account.isFrozen}
              className="w-full py-2.5 px-4 bg-amber-500 hover:bg-amber-400 text-slate-950 font-semibold text-sm rounded-md transition-colors flex items-center justify-center gap-2 disabled:opacity-50"
            >
              <Send className="w-3.5 h-3.5" />
              {pendingTransferCount > 0 ? `Queue Transfer (${pendingTransferCount} active)` : 'Send KSH Instantly'}
            </button>
          </form>

          {lastTransferLifecycle && (
            <div className="pt-3 border-t border-[#1E2633] space-y-1.5">
              <div className="flex items-center justify-between text-[11px]">
                <span className="text-slate-400">
                  Last Transfer · <span className="font-mono text-slate-300">{lastTransferLifecycle.transferId}</span>
                </span>
                <span
                  className={`px-1.5 py-0.5 text-[10px] font-mono border rounded ${getTransferBadgeStyle(lastTransferLifecycle.state)}`}
                >
                  {lastTransferLifecycle.state}
                </span>
              </div>
              <div className="text-[11px] font-mono text-slate-400 truncate">
                {lastTransferLifecycle.history.join(' → ')}
              </div>
              {lastTransferLifecycle.errorMessage && (
                <div className="text-[11px] text-rose-400">
                  {lastTransferLifecycle.errorMessage}
                </div>
              )}
            </div>
          )}
        </div>

        {/* Shareholding Wallet */}
        <div className="lg:col-span-7 bg-[#11161F] border border-[#1E2633] rounded-lg overflow-hidden">
          <div className="px-5 py-4 border-b border-[#1E2633] flex items-center justify-between">
            <div>
              <h2 className="text-base font-semibold text-white">Shareholding Wallet</h2>
              <p className="text-xs text-slate-400">Owned Kenyan corporate equities & live valuation</p>
            </div>
            <div className="text-right">
              <div className="text-xs text-slate-500">Total Equity Value</div>
              <div className="text-lg font-mono font-bold text-emerald-400 tabular-nums">
                {formatKsh(totalShareValue)}
              </div>
            </div>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead>
                <tr className="text-slate-400 border-b border-[#1E2633] bg-[#0D1117]">
                  <th className="py-3 px-4 text-left font-medium">Stock</th>
                  <th className="py-3 px-3 text-right font-medium">Total Owned</th>
                  <th className="py-3 px-3 text-right font-medium">Locked</th>
                  <th className="py-3 px-3 text-right font-medium">Sellable</th>
                  <th className="py-3 px-3 text-right font-medium">Current Value</th>
                  <th className="py-3 px-3 text-right font-medium">Unrealized PnL</th>
                  <th className="py-3 px-4 text-right font-medium">Trade</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#1E2633] font-mono tabular-nums">
                {portfolioRows.length === 0 ? (
                  <tr>
                    <td colSpan={7} className="py-10 text-center text-slate-500 font-sans">
                      No shares held yet. Buy shares in Spot Terminal or Swap KSH for company equity.
                    </td>
                  </tr>
                ) : (
                  portfolioRows.map(({ holding, company, marketValue, pnlKsh, pnlPct, lockInfo }) => {
                    const isApproved = company?.approvalStatus === 'approved';
                    return (
                      <tr key={holding.symbol} className="hover:bg-[#161D27]">
                        <td className="py-3 px-4 font-sans">
                          <div className="flex items-center gap-2.5">
                            <CompanyAvatar
                              symbol={holding.symbol}
                              name={company?.name ?? holding.symbol}
                              logoUrl={company?.logoUrl}
                              size="sm"
                            />
                            <div>
                              <div className="font-semibold text-white">{holding.symbol}</div>
                              <div className="text-[11px] text-slate-500">
                                {company?.name ?? 'Listed Equity'}
                                {!isApproved && company ? ` · ${company.approvalStatus}` : ''}
                              </div>
                            </div>
                          </div>
                        </td>
                        <td className="py-3 px-3 text-right text-slate-200">
                          {lockInfo.totalOwned.toLocaleString()}
                        </td>
                        <td className="py-3 px-3 text-right text-amber-400">
                          {lockInfo.lockedCreatorShares > 0 ? (
                            <span className="inline-flex items-center gap-1 justify-end">
                              <Lock className="w-3 h-3 shrink-0" />
                              {lockInfo.lockedCreatorShares.toLocaleString()}
                            </span>
                          ) : (
                            <span className="text-slate-600">0</span>
                          )}
                        </td>
                        <td className="py-3 px-3 text-right text-emerald-400 font-semibold">
                          {lockInfo.sellableShares.toLocaleString()}
                        </td>
                        <td className="py-3 px-3 text-right text-white font-semibold">{formatKsh(marketValue)}</td>
                        <td className={`py-3 px-3 text-right ${pnlKsh >= 0 ? 'text-emerald-400' : 'text-rose-400'}`}>
                          {pnlKsh >= 0 ? '+' : ''}
                          {formatKsh(pnlKsh)} ({formatPct(pnlPct)})
                        </td>
                        <td className="py-3 px-4 text-right font-sans">
                          <button
                            type="button"
                            disabled={!isApproved}
                            onClick={() => {
                              setSelectedSymbol(holding.symbol);
                              setActivePage('trade');
                            }}
                            className="px-2.5 py-1 bg-[#1A222E] hover:bg-[#232B38] text-slate-200 rounded transition-colors disabled:opacity-40 disabled:cursor-not-allowed"
                          >
                            {isApproved ? 'Trade' : 'Pending'}
                          </button>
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

      {/* Creator Anti-Dumping Share Lock Dashboard */}
      {creatorPositions.length > 0 && (
        <div className="bg-[#11161F] border border-amber-500/30 rounded-lg p-5 space-y-4">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="flex items-start gap-2.5">
              <ShieldCheck className="w-5 h-5 text-amber-400 shrink-0 mt-0.5" />
              <div>
                <h2 className="text-base font-semibold text-white">
                  Creator Share Lock & Anti-Dumping Balances
                </h2>
                <p className="text-xs text-slate-400 mt-0.5">
                  Remaining creator-reserved shares are permanently locked for liquidity only and cannot be sold. Only shares purchased from the market are eligible for sale.
                </p>
              </div>
            </div>
            <span className="px-2 py-1 text-[11px] font-mono bg-amber-500/10 border border-amber-500/30 text-amber-300 rounded whitespace-nowrap">
              {creatorPositions.length} created {creatorPositions.length === 1 ? 'stock' : 'stocks'}
            </span>
          </div>

          <div className="space-y-4">
            {creatorPositions.map(({ company, lockInfo }) => (
              <div
                key={company.symbol}
                className="bg-[#0B0F15] border border-[#1E2633] rounded-lg p-4 space-y-3"
              >
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="flex items-center gap-2.5">
                    <CompanyAvatar
                      symbol={company.symbol}
                      name={company.name}
                      logoUrl={company.logoUrl}
                      size="sm"
                    />
                    <div>
                      <div className="text-sm font-semibold text-white">
                        {company.name}{' '}
                        <span className="font-mono text-xs text-amber-400 ml-1">{company.symbol}</span>
                      </div>
                      <div className="text-[11px] text-slate-500 font-mono">
                        Status: {company.approvalStatus.toUpperCase()} · Total Supply:{' '}
                        {company.totalSupply.toLocaleString()}
                      </div>
                    </div>
                  </div>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      disabled={company.approvalStatus !== 'approved'}
                      onClick={() => {
                        setSelectedSymbol(company.symbol);
                        setActivePage('liquidity');
                      }}
                      className="px-3 py-1.5 text-xs font-medium bg-amber-500/15 hover:bg-amber-500/25 border border-amber-500/40 text-amber-300 rounded transition-colors disabled:opacity-40 whitespace-nowrap"
                    >
                      Add Liquidity
                    </button>
                    <button
                      type="button"
                      disabled={company.approvalStatus !== 'approved'}
                      onClick={() => {
                        setSelectedSymbol(company.symbol);
                        setActivePage('trade');
                      }}
                      className="px-3 py-1.5 text-xs font-medium bg-[#161D27] hover:bg-[#1E2633] border border-[#232B38] text-slate-200 rounded transition-colors disabled:opacity-40 whitespace-nowrap"
                    >
                      Spot Terminal
                    </button>
                  </div>
                </div>

                <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2.5 text-xs font-mono tabular-nums">
                  <div className="bg-[#11161F] border border-[#1E2633] rounded p-2.5">
                    <div className="text-[10px] font-sans text-slate-400">Total Shares Owned</div>
                    <div className="text-sm font-bold text-white mt-1">
                      {lockInfo.totalOwned.toLocaleString()}
                    </div>
                  </div>
                  <div className="bg-[#11161F] border border-amber-500/25 rounded p-2.5">
                    <div className="text-[10px] font-sans text-amber-400 flex items-center gap-1">
                      <Lock className="w-3 h-3 shrink-0" />
                      Locked Creator Shares
                    </div>
                    <div className="text-sm font-bold text-amber-300 mt-1">
                      {lockInfo.lockedCreatorShares.toLocaleString()}
                    </div>
                    <div className="text-[10px] font-sans text-slate-500 mt-0.5">Not Sellable</div>
                  </div>
                  <div className="bg-[#11161F] border border-emerald-500/25 rounded p-2.5">
                    <div className="text-[10px] font-sans text-emerald-400">Sellable Shares</div>
                    <div className="text-sm font-bold text-emerald-400 mt-1">
                      {lockInfo.sellableShares.toLocaleString()}
                    </div>
                  </div>
                  <div className="bg-[#11161F] border border-[#1E2633] rounded p-2.5">
                    <div className="text-[10px] font-sans text-slate-400">Reserved for Liquidity</div>
                    <div className="text-sm font-bold text-slate-200 mt-1">
                      {lockInfo.reservedForLiquidity.toLocaleString()}
                    </div>
                  </div>
                  <div className="bg-[#11161F] border border-[#1E2633] rounded p-2.5">
                    <div className="text-[10px] font-sans text-slate-400">Market-Purchased</div>
                    <div className="text-sm font-bold text-sky-400 mt-1">
                      {lockInfo.marketPurchasedShares.toLocaleString()}
                    </div>
                    {lockInfo.openSellOrderEscrow > 0 && (
                      <div className="text-[10px] font-sans text-slate-500 mt-0.5">
                        {lockInfo.openSellOrderEscrow.toLocaleString()} in open orders
                      </div>
                    )}
                  </div>
                  <div className="bg-[#11161F] border border-emerald-500/35 rounded p-2.5">
                    <div className="text-[10px] font-sans text-emerald-300">Max Available for Sale</div>
                    <div className="text-sm font-bold text-emerald-300 mt-1">
                      {lockInfo.maxSellable.toLocaleString()}
                    </div>
                  </div>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* P2P Wallet Transfer Ledger & Live Sync Feed */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        <div className="lg:col-span-8 bg-[#11161F] border border-[#1E2633] rounded-lg overflow-hidden">
          <div className="px-5 py-4 border-b border-[#1E2633] flex items-center justify-between">
            <div>
              <h2 className="text-base font-semibold text-white">KSH Transfer Ledger</h2>
              <p className="text-xs text-slate-400">
                Real-time sent & received wallet settlements with atomic rollback protection
              </p>
            </div>
            <span className="text-xs font-mono text-slate-400 tabular-nums">
              {walletTransfers.length} records
            </span>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead>
                <tr className="text-slate-400 border-b border-[#1E2633] bg-[#0D1117]">
                  <th className="py-3 px-4 text-left font-medium">Direction</th>
                  <th className="py-3 px-4 text-left font-medium">Counterparty</th>
                  <th className="py-3 px-4 text-right font-medium">Amount</th>
                  <th className="py-3 px-4 text-left font-medium">Status</th>
                  <th className="py-3 px-4 text-right font-medium">Timestamp</th>
                  <th className="py-3 px-4 text-right font-medium">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#1E2633]">
                {walletTransfers.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="py-8 text-center text-slate-500">
                      No P2P KSH wallet transfers recorded yet.
                    </td>
                  </tr>
                ) : (
                  walletTransfers.map((tr) => {
                    const isOutgoing = tr.senderUid === account.uid;
                    const counterparty = isOutgoing ? tr.recipientEmail : tr.senderEmail;
                    const canReverse = isOutgoing && tr.status === 'Processing';
                    return (
                      <tr key={tr.id} className="hover:bg-[#161D27]">
                        <td className="py-3 px-4">
                          <div className="flex items-center gap-1.5 font-medium">
                            {isOutgoing ? (
                              <>
                                <ArrowUpRight className="w-3.5 h-3.5 text-rose-400 shrink-0" />
                                <span className="text-slate-200">Sent</span>
                              </>
                            ) : (
                              <>
                                <ArrowDownLeft className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                                <span className="text-emerald-400">Received</span>
                              </>
                            )}
                          </div>
                        </td>
                        <td className="py-3 px-4 text-slate-300 font-mono text-[11px] truncate max-w-[200px]">
                          {counterparty}
                        </td>
                        <td
                          className={`py-3 px-4 text-right font-mono tabular-nums font-semibold ${
                            isOutgoing ? 'text-rose-400' : 'text-emerald-400'
                          }`}
                        >
                          {isOutgoing ? '-' : '+'}
                          {formatKsh(tr.amountKsh)}
                        </td>
                        <td className="py-3 px-4">
                          <span
                            className={`inline-block px-2 py-0.5 text-[11px] font-mono border rounded ${getTransferBadgeStyle(tr.status)}`}
                          >
                            {tr.status}
                          </span>
                        </td>
                        <td className="py-3 px-4 text-right text-slate-500 font-mono text-[11px] whitespace-nowrap">
                          {new Date(tr.createdAt).toLocaleString()}
                        </td>
                        <td className="py-3 px-4 text-right">
                          {canReverse ? (
                            <button
                              type="button"
                              disabled={reversingId === tr.id}
                              onClick={() => handleReverse(tr.id)}
                              className="inline-flex items-center gap-1 px-2 py-1 text-[11px] bg-[#1A222E] hover:bg-[#232B38] text-amber-400 border border-[#2A3444] rounded transition-colors disabled:opacity-50"
                            >
                              <RotateCcw className="w-3 h-3" />
                              {reversingId === tr.id ? 'Reversing...' : 'Reverse'}
                            </button>
                          ) : (
                            <span className="text-[11px] font-mono text-slate-600">
                              {tr.id.slice(0, 10)}
                            </span>
                          )}
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </div>

        {/* Live Wallet Event Stream */}
        <div className="lg:col-span-4 bg-[#11161F] border border-[#1E2633] rounded-lg p-5 space-y-3">
          <div>
            <h2 className="text-sm font-semibold text-white">Real-Time Wallet Sync Events</h2>
            <p className="text-xs text-slate-400">Cross-tab & Firestore balance settlement stream</p>
          </div>
          <div className="space-y-2">
            {walletSyncEvents.length === 0 ? (
              <div className="text-xs text-slate-500 py-6 text-center">
                No wallet sync events emitted in this session yet.
              </div>
            ) : (
              walletSyncEvents.map((ev) => (
                <div
                  key={ev.id}
                  className="p-2.5 bg-[#0B0F15] border border-[#1E2633] rounded text-xs space-y-1"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-mono text-[11px] text-amber-400 truncate">
                      {ev.topic}
                    </span>
                    <span className="font-mono text-[10px] text-slate-500 shrink-0">
                      {new Date(ev.timestamp).toLocaleTimeString()}
                    </span>
                  </div>
                  <div className="text-slate-300 text-[11px] leading-snug">{ev.message}</div>
                </div>
              ))
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
