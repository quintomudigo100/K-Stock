import { useEffect, useMemo, useState } from 'react';
import { Clock } from 'lucide-react';
import { CompanyAvatar } from '../components/CompanyAvatar';
import { useExchangeStore } from '../store/useExchangeStore';
import { BLUEPRINT_CONSTRAINTS } from '../types/exchange';
import { formatCountdown, formatKsh } from '../utils/formatters';

export function ShareholderPage() {
  const { holdings, companies, claimShareholderDividends } = useExchangeStore();
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [claimingSymbol, setClaimingSymbol] = useState<string | null>(null);

  useEffect(() => {
    const id = setInterval(() => setNowMs(Date.now()), 1000);
    return () => clearInterval(id);
  }, []);

  const shareholderPositions = useMemo(() => {
    return holdings
      .filter((h) => h.quantity > 0)
      .map((h) => {
        const company = companies.find((c) => c.symbol === h.symbol);
        const currentValue = (company?.currentPrice ?? h.avgCostKsh) * h.quantity;
        const ownershipRatio =
          company && company.circulatingSupply > 0 ? h.quantity / company.circulatingSupply : 0;
        const poolBonus = company ? company.dividendPoolKsh * ownershipRatio * 0.05 : 0;
        const expectedReward = Number(
          (h.unclaimedDividendsKsh + Math.max(poolBonus, h.quantity * 0.08)).toFixed(2),
        );
        const lastClaimMs = new Date(h.lastDividendClaimAt).getTime();
        const unlockRemainingMs = Math.max(
          0,
          lastClaimMs + BLUEPRINT_CONSTRAINTS.DIVIDEND_UNLOCK_MS - nowMs,
        );
        const isUnlocked = unlockRemainingMs === 0;

        return {
          holding: h,
          company,
          currentValue,
          expectedReward,
          unlockRemainingMs,
          isUnlocked,
        };
      });
  }, [holdings, companies, nowMs]);

  const totalClaimable = useMemo(
    () =>
      shareholderPositions
        .filter((p) => p.isUnlocked)
        .reduce((sum, p) => sum + p.expectedReward, 0),
    [shareholderPositions],
  );

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-xl font-bold text-white">Shareholder Dividend Rewards</h1>
          <p className="text-xs text-slate-400 mt-0.5">
            30% of all AMM swap fees fund shareholder pools · Rewards unlock every 24 hours per equity position
          </p>
        </div>
        <div className="bg-[#11161F] border border-[#1E2633] rounded-md px-4 py-2 text-right">
          <div className="text-[11px] text-slate-400">Currently Claimable</div>
          <div className="text-lg font-mono font-bold text-emerald-400 tabular-nums">
            {formatKsh(totalClaimable)}
          </div>
        </div>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        {shareholderPositions.length === 0 ? (
          <div className="md:col-span-2 bg-[#11161F] border border-[#1E2633] rounded-lg p-10 text-center text-sm text-slate-400">
            Acquire Kenyan company shares via Spot Trading or AMM Swap to earn 24-hour shareholder dividends.
          </div>
        ) : (
          shareholderPositions.map(
            ({ holding, company, currentValue, expectedReward, unlockRemainingMs, isUnlocked }) => (
              <div
                key={holding.symbol}
                className="bg-[#11161F] border border-[#1E2633] rounded-lg p-5 space-y-4"
              >
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-3">
                    <CompanyAvatar
                      symbol={holding.symbol}
                      name={company?.name ?? holding.symbol}
                      logoUrl={company?.logoUrl}
                    />
                    <div>
                      <div className="font-semibold text-white">
                        {company?.name ?? holding.symbol}{' '}
                        <span className="font-mono text-xs text-amber-400 ml-1">{holding.symbol}</span>
                      </div>
                      <div className="text-xs text-slate-500 font-mono">
                        {holding.quantity.toLocaleString()} shares owned
                      </div>
                    </div>
                  </div>
                  <div className="text-right">
                    <div className="text-xs text-slate-400">Position Value</div>
                    <div className="font-mono font-semibold text-white">{formatKsh(currentValue)}</div>
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-3 pt-2 border-t border-[#1E2633] text-xs font-mono">
                  <div>
                    <div className="text-slate-500 font-sans">Expected Dividend Payout</div>
                    <div className="text-base font-bold text-emerald-400 mt-0.5">{formatKsh(expectedReward)}</div>
                  </div>
                  <div>
                    <div className="text-slate-500 font-sans">24h Unlock Window</div>
                    <div className="text-sm text-slate-200 mt-0.5 flex items-center gap-1.5">
                      <Clock className="w-3.5 h-3.5 text-amber-400" />
                      {formatCountdown(unlockRemainingMs)}
                    </div>
                  </div>
                </div>

                <button
                  type="button"
                  disabled={!isUnlocked || claimingSymbol === holding.symbol}
                  onClick={async () => {
                    setClaimingSymbol(holding.symbol);
                    try {
                      await claimShareholderDividends(holding.symbol);
                    } finally {
                      setClaimingSymbol(null);
                    }
                  }}
                  className={`w-full py-2.5 px-4 rounded-md text-sm font-semibold transition-colors ${
                    isUnlocked
                      ? 'bg-emerald-500 hover:bg-emerald-400 text-slate-950'
                      : 'bg-[#161D27] text-slate-500 border border-[#232B38] cursor-not-allowed'
                  }`}
                >
                  {claimingSymbol === holding.symbol
                    ? 'Crediting Main Wallet...'
                    : isUnlocked
                      ? `Claim ${formatKsh(expectedReward)} Dividends`
                      : `Locked (${formatCountdown(unlockRemainingMs)})`}
                </button>
              </div>
            ),
          )
        )}
      </div>
    </div>
  );
}
