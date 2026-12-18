import React, { useMemo, useState } from 'react';
import { Send } from 'lucide-react';
import { CompanyAvatar } from '../components/CompanyAvatar';
import { useExchangeStore } from '../store/useExchangeStore';
import { formatKsh, formatPct } from '../utils/formatters';

export function WalletsPage() {
  const {
    account,
    holdings,
    companies,
    sendKshTransfer,
    setSelectedSymbol,
    setActivePage,
  } = useExchangeStore();

  const [recipientEmail, setRecipientEmail] = useState('');
  const [transferAmount, setTransferAmount] = useState('');
  const [sending, setSending] = useState(false);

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
        return { holding: h, company, price, marketValue, pnlKsh, pnlPct };
      });
  }, [holdings, companies]);

  const totalShareValue = useMemo(
    () => portfolioRows.reduce((sum, r) => sum + r.marketValue, 0),
    [portfolioRows],
  );

  const handleTransfer = async (e: React.FormEvent) => {
    e.preventDefault();
    if (sending) return;
    setSending(true);
    try {
      const ok = await sendKshTransfer(recipientEmail.trim(), Number(transferAmount));
      if (ok) {
        setRecipientEmail('');
        setTransferAmount('');
      }
    } finally {
      setSending(false);
    }
  };

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-xl font-bold text-white">Dual-Wallet Custody</h1>
        <p className="text-xs text-slate-400 mt-0.5">
          Main KSH Settlement Wallet + Shareholding Equity Wallet · Instant balance updates with zero-balance protection
        </p>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Main KSH Wallet */}
        <div className="lg:col-span-5 bg-[#11161F] border border-[#1E2633] rounded-lg p-5 space-y-5">
          <div>
            <div className="text-xs text-slate-400">Main Wallet (Kenyan Shilling)</div>
            <div className="text-3xl font-mono font-bold text-white mt-1 tabular-nums">
              {formatKsh(account.kshBalance)}
            </div>
            <div className="text-xs text-slate-500 mt-1">
              Used for share creation, liquidity pools, AMM swaps, CLOB orders, and escrow.
            </div>
          </div>

          <form onSubmit={handleTransfer} className="pt-4 border-t border-[#1E2633] space-y-3">
            <h2 className="text-sm font-semibold text-white">Send KSH</h2>
            <div>
              <label className="block text-xs text-slate-400 mb-1">Recipient Email</label>
              <input
                type="email"
                required
                value={recipientEmail}
                onChange={(e) => setRecipientEmail(e.target.value)}
                placeholder="recipient@company.co.ke"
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
              <div className="text-xs text-rose-400 bg-rose-500/10 border border-rose-500/30 rounded p-2.5">
                Main Wallet balance is zero. Outgoing transfers are blocked until funded via FloatLink Escrow.
              </div>
            )}

            <button
              type="submit"
              disabled={sending || account.kshBalance <= 0}
              className="w-full py-2.5 px-4 bg-amber-500 hover:bg-amber-400 text-slate-950 font-semibold text-sm rounded-md transition-colors flex items-center justify-center gap-2 disabled:opacity-50"
            >
              <Send className="w-3.5 h-3.5" />
              {sending ? 'Sending...' : 'Send KSH Instantly'}
            </button>
          </form>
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
                  <th className="py-3 px-4 text-right font-medium">Quantity</th>
                  <th className="py-3 px-4 text-right font-medium">Avg Cost</th>
                  <th className="py-3 px-4 text-right font-medium">Current Value</th>
                  <th className="py-3 px-4 text-right font-medium">Unrealized PnL</th>
                  <th className="py-3 px-4 text-right font-medium">Trade</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#1E2633] font-mono tabular-nums">
                {portfolioRows.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="py-10 text-center text-slate-500 font-sans">
                      No shares held yet. Buy shares in Spot Terminal or Swap KSH for company equity.
                    </td>
                  </tr>
                ) : (
                  portfolioRows.map(({ holding, company, marketValue, pnlKsh, pnlPct }) => {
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
                        <td className="py-3 px-4 text-right text-slate-200">{holding.quantity.toLocaleString()}</td>
                        <td className="py-3 px-4 text-right text-slate-400">{formatKsh(holding.avgCostKsh)}</td>
                        <td className="py-3 px-4 text-right text-white font-semibold">{formatKsh(marketValue)}</td>
                        <td className={`py-3 px-4 text-right ${pnlKsh >= 0 ? 'text-emerald-400' : 'text-rose-400'}`}>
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
    </div>
  );
}
