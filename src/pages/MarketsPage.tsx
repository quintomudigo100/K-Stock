import { useEffect, useMemo, useRef, useState } from 'react';
import gsap from 'gsap';
import { ArrowDownRight, ArrowUpRight, Search } from 'lucide-react';
import { CompanyAvatar } from '../components/CompanyAvatar';
import { useExchangeStore } from '../store/useExchangeStore';
import { formatCompactKsh, formatKsh, formatPct } from '../utils/formatters';

type RankMetric = 'marketCap' | 'volume' | 'liquidity' | 'performance';

export function MarketsPage() {
  const { account, companies, pools, setSelectedSymbol, setActivePage } = useExchangeStore();
  const [searchQuery, setSearchQuery] = useState('');
  const [sectorFilter, setSectorFilter] = useState('All');
  const [rankBy, setRankBy] = useState<RankMetric>('marketCap');
  const tableBodyRef = useRef<HTMLTableSectionElement | null>(null);

  const approvedCompanies = useMemo(
    () => companies.filter((c) => c.approvalStatus === 'approved'),
    [companies],
  );

  const sectors = useMemo(() => {
    const unique = Array.from(new Set(approvedCompanies.map((c) => c.sector)));
    return ['All', ...unique];
  }, [approvedCompanies]);

  const rankedListings = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return approvedCompanies
      .map((c) => {
        const pool = pools.find((p) => p.symbol === c.symbol);
        const marketCap = c.currentPrice * c.circulatingSupply;
        const liquidityKsh = pool ? pool.kshReserve * 2 : 0;
        const changePct = ((c.currentPrice - c.prevPrice24h) / c.prevPrice24h) * 100;
        return { company: c, marketCap, liquidityKsh, changePct };
      })
      .filter((item) => {
        const matchesSector = sectorFilter === 'All' || item.company.sector === sectorFilter;
        const matchesQuery =
          !q ||
          item.company.symbol.toLowerCase().includes(q) ||
          item.company.name.toLowerCase().includes(q) ||
          item.company.sector.toLowerCase().includes(q) ||
          item.company.description.toLowerCase().includes(q);
        return matchesSector && matchesQuery;
      })
      .sort((a, b) => {
        if (rankBy === 'marketCap') return b.marketCap - a.marketCap;
        if (rankBy === 'volume') return b.company.volume24h - a.company.volume24h;
        if (rankBy === 'liquidity') return b.liquidityKsh - a.liquidityKsh;
        return b.changePct - a.changePct;
      });
  }, [approvedCompanies, pools, searchQuery, sectorFilter, rankBy]);

  useEffect(() => {
    if (!tableBodyRef.current) return;
    const rows = tableBodyRef.current.querySelectorAll('tr');
    gsap.fromTo(
      rows,
      { opacity: 0.4, y: 6 },
      { opacity: 1, y: 0, duration: 0.28, stagger: 0.03, ease: 'power2.out' },
    );
  }, [rankBy, sectorFilter, rankedListings.length]);

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-xl font-bold text-white">Verified Kenyan Stock Market Rankings</h1>
          <p className="text-xs text-slate-400 mt-0.5">
            Only admin-verified shares created by registered businesses appear on public markets
          </p>
        </div>
        <div className="flex items-center gap-2">
          {account.role === 'admin' && (
            <button
              type="button"
              onClick={() => setActivePage('admin')}
              className="px-3.5 py-2 bg-[#161D27] hover:bg-[#1E2633] border border-[#232B38] text-slate-200 font-medium text-xs rounded-md transition-colors whitespace-nowrap shrink-0"
            >
              Review Pending Shares
            </button>
          )}
          <button
            type="button"
            onClick={() => setActivePage('create')}
            className="px-4 py-2 bg-amber-500 hover:bg-amber-400 text-slate-950 font-semibold text-xs rounded-md transition-colors whitespace-nowrap shrink-0"
          >
            Submit New Company
          </button>
        </div>
      </div>

      {/* Discovery Search & Ranking Controls */}
      <div className="bg-[#11161F] border border-[#1E2633] rounded-lg p-4 flex flex-wrap items-center justify-between gap-4">
        <div className="relative flex-1 min-w-[240px]">
          <Search className="w-4 h-4 text-slate-500 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search verified stocks by company name, ticker, or sector..."
            className="w-full pl-9 pr-3 py-2 bg-[#0B0F15] border border-[#232B38] rounded-md text-sm text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-amber-500"
          />
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <span className="text-xs text-slate-500">Rank By:</span>
          <div className="flex items-center gap-1 p-1 bg-[#0B0F15] border border-[#1E2633] rounded-md">
            {(
              [
                { id: 'marketCap', label: 'Market Cap' },
                { id: 'volume', label: '24h Volume' },
                { id: 'liquidity', label: 'Liquidity' },
                { id: 'performance', label: 'Performance' },
              ] as const
            ).map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => setRankBy(opt.id)}
                className={`px-3 py-1.5 text-xs font-medium rounded transition-colors whitespace-nowrap shrink-0 ${
                  rankBy === opt.id
                    ? 'bg-amber-500/20 text-amber-300'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* Sector Filter Bar */}
      <div className="flex items-center gap-1.5 overflow-x-auto pb-1">
        {sectors.map((sec) => (
          <button
            key={sec}
            type="button"
            onClick={() => setSectorFilter(sec)}
            className={`px-3 py-1.5 text-xs font-medium rounded-md border transition-colors whitespace-nowrap shrink-0 ${
              sectorFilter === sec
                ? 'bg-[#1A222E] border-amber-500/50 text-white'
                : 'bg-[#11161F] border-[#1E2633] text-slate-400 hover:text-slate-200'
            }`}
          >
            {sec}
          </button>
        ))}
      </div>

      {/* Ranked Equities Table */}
      <div className="bg-[#11161F] border border-[#1E2633] rounded-lg overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="text-xs text-slate-400 border-b border-[#1E2633] bg-[#0D1117]">
                <th className="py-3 px-4 text-left font-medium">#</th>
                <th className="py-3 px-4 text-left font-medium">Company</th>
                <th className="py-3 px-4 text-right font-medium">Price</th>
                <th className="py-3 px-4 text-right font-medium">24h Change</th>
                <th className="py-3 px-4 text-right font-medium">Circulating Supply</th>
                <th className="py-3 px-4 text-right font-medium">24h Volume</th>
                <th className="py-3 px-4 text-right font-medium">Pool Liquidity</th>
                <th className="py-3 px-4 text-right font-medium">Market Cap</th>
                <th className="py-3 px-4 text-right font-medium">Actions</th>
              </tr>
            </thead>
            <tbody ref={tableBodyRef} className="divide-y divide-[#1E2633]">
              {rankedListings.length === 0 ? (
                <tr>
                  <td colSpan={9} className="py-12 px-4 text-center space-y-2">
                    <div className="text-sm font-medium text-slate-200">
                      {approvedCompanies.length === 0
                        ? 'No admin-approved shares are publicly listed yet.'
                        : 'No verified equities match your search filter.'}
                    </div>
                    <div className="text-xs text-slate-500">
                      {approvedCompanies.length === 0
                        ? 'All demo shares have been removed. Submit a real Kenyan business share to enter the admin verification queue.'
                        : 'Clear your search query or sector filter to view all verified listings.'}
                    </div>
                  </td>
                </tr>
              ) : (
                rankedListings.map(({ company, marketCap, liquidityKsh, changePct }, idx) => {
                  const isPos = changePct >= 0;
                  return (
                    <tr key={company.symbol} className="hover:bg-[#161D27] transition-colors">
                      <td className="py-3.5 px-4 font-mono text-xs text-slate-500">{idx + 1}</td>
                      <td className="py-3.5 px-4">
                        <div className="flex items-center gap-3">
                          <CompanyAvatar symbol={company.symbol} name={company.name} logoUrl={company.logoUrl} />
                          <div>
                            <div className="font-semibold text-white">
                              {company.name}{' '}
                              <span className="font-mono text-xs text-amber-400 ml-1">{company.symbol}</span>
                            </div>
                            <div className="text-xs text-slate-500">
                              {company.sector} · {company.registrationNumber}
                            </div>
                          </div>
                        </div>
                      </td>
                      <td className="py-3.5 px-4 text-right font-mono font-semibold text-slate-100 tabular-nums">
                        {formatKsh(company.currentPrice)}
                      </td>
                      <td className="py-3.5 px-4 text-right font-mono tabular-nums">
                        <span
                          className={`inline-flex items-center gap-0.5 ${
                            isPos ? 'text-emerald-400' : 'text-rose-400'
                          }`}
                        >
                          {isPos ? <ArrowUpRight className="w-3.5 h-3.5" /> : <ArrowDownRight className="w-3.5 h-3.5" />}
                          {formatPct(changePct)}
                        </span>
                      </td>
                      <td className="py-3.5 px-4 text-right font-mono text-slate-300 tabular-nums">
                        {company.circulatingSupply.toLocaleString()}
                      </td>
                      <td className="py-3.5 px-4 text-right font-mono text-slate-300 tabular-nums">
                        {formatCompactKsh(company.volume24h)}
                      </td>
                      <td className="py-3.5 px-4 text-right font-mono text-slate-300 tabular-nums">
                        {liquidityKsh > 0 ? formatCompactKsh(liquidityKsh) : 'No Pool'}
                      </td>
                      <td className="py-3.5 px-4 text-right font-mono font-semibold text-white tabular-nums">
                        {formatCompactKsh(marketCap)}
                      </td>
                      <td className="py-3.5 px-4 text-right">
                        <div className="flex items-center justify-end gap-2">
                          <button
                            type="button"
                            onClick={() => {
                              setSelectedSymbol(company.symbol);
                              setActivePage('trade');
                            }}
                            className="px-3 py-1.5 text-xs font-semibold bg-amber-500 hover:bg-amber-400 text-slate-950 rounded transition-colors whitespace-nowrap"
                          >
                            Trade
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setSelectedSymbol(company.symbol);
                              setActivePage('swap');
                            }}
                            className="px-3 py-1.5 text-xs font-medium bg-[#1A222E] hover:bg-[#232B38] text-slate-200 rounded transition-colors whitespace-nowrap"
                          >
                            Swap
                          </button>
                        </div>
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
  );
}
