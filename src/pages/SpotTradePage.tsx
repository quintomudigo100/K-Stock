import React, { useEffect, useMemo, useState } from 'react';
import { Activity, CandlestickChart, CheckCircle2, X } from 'lucide-react';
import { CompanyAvatar } from '../components/CompanyAvatar';
import { TradingChartPanel } from '../components/TradingChartPanel';
import { buildOrderBookSnapshot, getSpotPricingFromDex } from '../engines/clobEngine';
import { useExchangeStore } from '../store/useExchangeStore';
import { BLUEPRINT_CONSTRAINTS, type OrderSide, type OrderType } from '../types/exchange';
import { formatCompactKsh, formatKsh, formatPct } from '../utils/formatters';

export function SpotTradePage() {
  const {
    account,
    companies,
    holdings,
    pools,
    orders,
    trades,
    selectedSymbol,
    timeframe,
    activeTradeLock,
    lastTradeLifecycle,
    tradingFeed,
    setSelectedSymbol,
    setActivePage,
    setTimeframe,
    placeClobOrder,
    cancelClobOrder,
  } = useExchangeStore();

  const approvedCompanies = useMemo(
    () => companies.filter((c) => c.approvalStatus === 'approved'),
    [companies],
  );

  const company = useMemo(
    () => approvedCompanies.find((c) => c.symbol === selectedSymbol) ?? approvedCompanies[0],
    [approvedCompanies, selectedSymbol],
  );

  const activePool = useMemo(
    () => pools.find((p) => p.symbol === company?.symbol),
    [pools, company],
  );

  const spotPricing = useMemo(
    () =>
      company
        ? getSpotPricingFromDex(
            company.currentPrice,
            activePool,
            BLUEPRINT_CONSTRAINTS.CLOB_SPREAD_FEE_RATE,
          )
        : null,
    [company, activePool],
  );

  const [side, setSide] = useState<OrderSide>('buy');
  const [orderType, setOrderType] = useState<OrderType>('market');
  const [limitPrice, setLimitPrice] = useState<string>(company ? company.currentPrice.toFixed(2) : '25.00');
  const [quantity, setQuantity] = useState<string>('100');
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    if (spotPricing) {
      setLimitPrice((side === 'buy' ? spotPricing.buyPrice : spotPricing.sellPrice).toFixed(2));
    }
  }, [company?.symbol]);

  const book = useMemo(
    () => (company ? buildOrderBookSnapshot(company.symbol, orders) : null),
    [company, orders],
  );

  const userHolding = useMemo(
    () => holdings.find((h) => h.symbol === company?.symbol),
    [holdings, company],
  );

  const myOpenOrders = useMemo(
    () =>
      orders.filter(
        (o) =>
          o.userUid === account.uid &&
          o.symbol === company?.symbol &&
          (o.status === 'Open' || o.status === 'Partially Filled'),
      ),
    [orders, account.uid, company],
  );

  const symbolTrades = useMemo(
    () => trades.filter((t) => t.symbol === company?.symbol).slice(0, 14),
    [trades, company],
  );

  const symbolEvents = useMemo(
    () => tradingFeed.filter((ev) => !company || ev.symbol === company.symbol).slice(0, 8),
    [tradingFeed, company],
  );

  if (!company || !book || !spotPricing) {
    return (
      <div className="bg-[#11161F] border border-[#1E2633] rounded-lg p-10 text-center space-y-3 max-w-2xl mx-auto">
        <CandlestickChart className="w-8 h-8 text-amber-400 mx-auto" />
        <h1 className="text-lg font-bold text-white">No Approved Shares Available for Spot Trading</h1>
        <p className="text-xs text-slate-400 max-w-md mx-auto">
          Demo shares have been removed. Only real company shares verified and approved by a K-STOCK administrator appear in the CLOB Spot Terminal.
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

  const changePct = ((company.currentPrice - company.prevPrice24h) / company.prevPrice24h) * 100;
  const maxBookQty = Math.max(
    1,
    ...book.asks.map((a) => a.cumulativeQty),
    ...book.bids.map((b) => b.cumulativeQty),
  );

  const marketExecPrice = side === 'buy' ? spotPricing.buyPrice : spotPricing.sellPrice;
  const parsedPrice = orderType === 'market' ? marketExecPrice : Number(limitPrice) || 0;
  const parsedQty = Number(quantity) || 0;
  const estTotalKsh = parsedPrice * parsedQty;
  const estSpreadRevenueKsh = parsedQty * spotPricing.dexReferencePrice * BLUEPRINT_CONSTRAINTS.CLOB_SPREAD_FEE_RATE;
  const limitCrossesSpot =
    orderType === 'limit' &&
    ((side === 'buy' && parsedPrice >= spotPricing.buyPrice) ||
      (side === 'sell' && parsedPrice <= spotPricing.sellPrice));

  const handleSubmitOrder = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submitting || activeTradeLock || parsedQty <= 0 || parsedPrice <= 0) return;
    setSubmitting(true);
    try {
      await placeClobOrder({
        symbol: company.symbol,
        side,
        orderType,
        price: parsedPrice,
        quantity: parsedQty,
      });
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="space-y-4">
      {/* Ticker Header Bar */}
      <div className="bg-[#11161F] border border-[#1E2633] rounded-lg px-4 py-3 flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <CompanyAvatar symbol={company.symbol} name={company.name} logoUrl={company.logoUrl} />
          <div>
            <div className="flex items-center gap-2">
              <select
                value={company.symbol}
                onChange={(e) => {
                  const next = approvedCompanies.find((c) => c.symbol === e.target.value);
                  setSelectedSymbol(e.target.value);
                  if (next) setLimitPrice(next.currentPrice.toFixed(2));
                }}
                className="bg-[#0B0F15] border border-[#232B38] text-white font-mono font-bold text-sm px-2.5 py-1 rounded focus:outline-none focus:border-amber-500"
              >
                {approvedCompanies.map((c) => (
                  <option key={c.symbol} value={c.symbol}>
                    {c.symbol}/KSH — {c.name}
                  </option>
                ))}
              </select>
            </div>
            <div className="text-xs text-slate-500 mt-0.5">
              {company.sector} · {company.registrationNumber}
            </div>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-5 text-xs font-mono tabular-nums">
          <div>
            <div className="text-slate-500">DEX Reference</div>
            <div className="text-base font-bold text-white">{formatKsh(spotPricing.dexReferencePrice)}</div>
          </div>
          <div>
            <div className="text-slate-500">Buy (+0.1%)</div>
            <div className="text-emerald-400 font-semibold">{formatKsh(spotPricing.buyPrice)}</div>
          </div>
          <div>
            <div className="text-slate-500">Sell (-0.1%)</div>
            <div className="text-rose-400 font-semibold">{formatKsh(spotPricing.sellPrice)}</div>
          </div>
          <div>
            <div className="text-slate-500">24h Change</div>
            <div className={changePct >= 0 ? 'text-emerald-400 font-semibold' : 'text-rose-400 font-semibold'}>
              {formatPct(changePct)}
            </div>
          </div>
          <div>
            <div className="text-slate-500">24h Volume</div>
            <div className="text-slate-200">{formatCompactKsh(company.volume24h)}</div>
          </div>
        </div>
      </div>

      {/* Main Terminal Grid: Center Chart + Right CLOB Orderbook */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-4 items-start">
        <div className="xl:col-span-8 space-y-4">
          <TradingChartPanel
            company={company}
            timeframe={timeframe}
            onTimeframeChange={setTimeframe}
          />

          {/* Bottom Panel: Buy/Sell Order Entry + Open Orders */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
            <form
              onSubmit={handleSubmitOrder}
              className="lg:col-span-6 bg-[#11161F] border border-[#1E2633] rounded-lg p-4 space-y-3"
            >
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-1 p-1 bg-[#0B0F15] rounded-md border border-[#1E2633]">
                  <button
                    type="button"
                    onClick={() => setSide('buy')}
                    className={`px-4 py-1.5 text-xs font-semibold rounded transition-colors ${
                      side === 'buy' ? 'bg-emerald-500 text-slate-950' : 'text-slate-400 hover:text-slate-200'
                    }`}
                  >
                    Buy {company.symbol}
                  </button>
                  <button
                    type="button"
                    onClick={() => setSide('sell')}
                    className={`px-4 py-1.5 text-xs font-semibold rounded transition-colors ${
                      side === 'sell' ? 'bg-rose-500 text-white' : 'text-slate-400 hover:text-slate-200'
                    }`}
                  >
                    Sell {company.symbol}
                  </button>
                </div>

                <div className="flex items-center gap-1 text-xs">
                  {(['market', 'limit'] as const).map((ot) => (
                    <button
                      key={ot}
                      type="button"
                      onClick={() => setOrderType(ot)}
                      className={`px-2.5 py-1 rounded uppercase font-mono transition-colors ${
                        orderType === ot
                          ? 'bg-slate-800 text-amber-300'
                          : 'text-slate-500 hover:text-slate-300'
                      }`}
                    >
                      {ot}
                    </button>
                  ))}
                </div>
              </div>

              <div className="grid grid-cols-2 gap-2 text-xs bg-[#0B0F15] border border-[#1E2633] rounded p-2.5 font-mono tabular-nums">
                <div>
                  <div className="text-[11px] text-slate-500">Spot KSH Wallet</div>
                  <div className="text-slate-100 font-semibold">{formatKsh(account.kshBalance)}</div>
                </div>
                <div className="text-right">
                  <div className="text-[11px] text-slate-500">{company.symbol} Holdings</div>
                  <div className="text-slate-100 font-semibold">
                    {(userHolding?.quantity ?? 0).toLocaleString()} {company.symbol}
                  </div>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs text-slate-400 mb-1">
                    {orderType === 'market'
                      ? side === 'buy'
                        ? 'Market Buy (DEX +0.1%)'
                        : 'Market Sell (DEX -0.1%)'
                      : 'Limit Price (KSH)'}
                  </label>
                  <input
                    type="number"
                    step="0.01"
                    min="0.01"
                    disabled={orderType === 'market'}
                    value={orderType === 'market' ? marketExecPrice.toFixed(2) : limitPrice}
                    onChange={(e) => setLimitPrice(e.target.value)}
                    className="w-full px-3 py-2 bg-[#0B0F15] border border-[#232B38] rounded font-mono text-sm text-white disabled:opacity-75 focus:outline-none focus:border-amber-500"
                  />
                </div>
                <div>
                  <label className="block text-xs text-slate-400 mb-1">Quantity ({company.symbol})</label>
                  <input
                    type="number"
                    step="1"
                    min="1"
                    value={quantity}
                    onChange={(e) => setQuantity(e.target.value)}
                    className="w-full px-3 py-2 bg-[#0B0F15] border border-[#232B38] rounded font-mono text-sm text-white focus:outline-none focus:border-amber-500"
                  />
                </div>
              </div>

              <div className="space-y-1 text-xs font-mono pt-2 border-t border-[#1E2633] tabular-nums">
                <div className="flex items-center justify-between">
                  <span className="text-slate-400">DEX Reference Price</span>
                  <span className="text-slate-300">{formatKsh(spotPricing.dexReferencePrice)}</span>
                </div>
                <div className="flex items-center justify-between">
                  <span className="text-slate-400">0.1% Platform Spread</span>
                  <span className="text-amber-400">{formatKsh(estSpreadRevenueKsh)}</span>
                </div>
                <div className="flex items-center justify-between">
                  <span className="text-slate-400">
                    {side === 'buy' ? 'Total KSH Deduction' : 'Net KSH Credited'}
                  </span>
                  <span className="text-slate-100 font-semibold">{formatKsh(estTotalKsh)}</span>
                </div>
                {orderType === 'limit' && (
                  <div className="text-[11px] text-slate-500 pt-0.5 font-sans">
                    {limitCrossesSpot
                      ? 'Limit price crosses live DEX spread — executes & settles immediately (unused KSH refunded).'
                      : 'Limit price rests on CLOB book — locks required assets until filled or cancelled.'}
                  </div>
                )}
              </div>

              <button
                type="submit"
                disabled={submitting || activeTradeLock || parsedQty <= 0 || parsedPrice <= 0}
                className={`w-full py-2.5 px-4 rounded-md font-semibold text-sm transition-colors ${
                  side === 'buy'
                    ? 'bg-emerald-500 hover:bg-emerald-400 text-slate-950'
                    : 'bg-rose-500 hover:bg-rose-400 text-white'
                } disabled:opacity-50`}
              >
                {submitting || activeTradeLock
                  ? 'Settling Balances...'
                  : `${side === 'buy' ? 'Place Buy' : 'Place Sell'} ${orderType === 'market' ? 'Market' : 'Limit'} Order`}
              </button>
            </form>

            {/* Open Orders & XState Lifecycle */}
            <div className="lg:col-span-6 space-y-4">
              <div className="bg-[#11161F] border border-[#1E2633] rounded-lg p-4 flex flex-col">
                <div className="flex items-center justify-between mb-3">
                  <h3 className="text-sm font-semibold text-white">Your Active CLOB Orders</h3>
                  <span className="text-xs text-slate-500 font-mono">{myOpenOrders.length} open</span>
                </div>
                {myOpenOrders.length === 0 ? (
                  <div className="flex-1 flex items-center justify-center text-xs text-slate-500 py-5">
                    No open resting limit orders for {company.symbol}.
                  </div>
                ) : (
                  <div className="space-y-2 overflow-y-auto max-h-[160px]">
                    {myOpenOrders.map((ord) => (
                      <div
                        key={ord.id}
                        className="flex items-center justify-between gap-2 p-2.5 rounded bg-[#0B0F15] border border-[#1E2633] text-xs font-mono"
                      >
                        <div>
                          <span className={ord.side === 'buy' ? 'text-emerald-400 font-semibold' : 'text-rose-400 font-semibold'}>
                            {ord.side.toUpperCase()}
                          </span>{' '}
                          <span className="text-slate-200">{ord.quantity} @ {ord.price.toFixed(2)}</span>
                          <div className="text-[11px] text-slate-500 mt-0.5">
                            Filled {ord.filledQuantity}/{ord.quantity} · {ord.status}
                          </div>
                        </div>
                        <button
                          type="button"
                          onClick={() => cancelClobOrder(ord.id)}
                          title="Cancel & Release Locked Balance"
                          className="p-1.5 text-slate-400 hover:text-rose-400 rounded hover:bg-slate-800 transition-colors"
                        >
                          <X className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* Live XState Settlement & Event Bus Telemetry */}
              <div className="bg-[#11161F] border border-[#1E2633] rounded-lg p-4 space-y-2.5">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-1.5 text-xs font-semibold text-white">
                    <Activity className="w-3.5 h-3.5 text-emerald-400" />
                    Settlement Lifecycle & Event Sync
                  </div>
                  {lastTradeLifecycle && (
                    <span className="text-[11px] font-mono text-emerald-400 flex items-center gap-1">
                      <CheckCircle2 className="w-3 h-3" />
                      {lastTradeLifecycle.state}
                    </span>
                  )}
                </div>

                {lastTradeLifecycle && (
                  <div className="text-[11px] font-mono text-slate-400 bg-[#0B0F15] border border-[#1E2633] rounded px-2.5 py-1.5 overflow-x-auto whitespace-nowrap">
                    {lastTradeLifecycle.history.join(' → ')}
                  </div>
                )}

                <div className="space-y-1 max-h-[115px] overflow-y-auto">
                  {symbolEvents.length === 0 ? (
                    <div className="text-xs text-slate-500 py-2">
                      Execute a Market or Limit trade to verify atomic wallet, pool, and price sync events.
                    </div>
                  ) : (
                    symbolEvents.map((ev) => (
                      <div key={ev.id} className="text-[11px] font-mono flex items-center justify-between gap-2 text-slate-400">
                        <span className="text-amber-400 shrink-0">{ev.topic}</span>
                        <span className="truncate">{ev.message}</span>
                      </div>
                    ))
                  )}
                </div>
              </div>
            </div>
          </div>
        </div>

        {/* Right Column: CLOB Orderbook & Trade Tape */}
        <div className="xl:col-span-4 space-y-4">
          <div className="bg-[#11161F] border border-[#1E2633] rounded-lg p-4">
            <div className="flex items-center justify-between mb-2">
              <h3 className="text-sm font-semibold text-white">Orderbook</h3>
              <span className="text-xs font-mono text-slate-500">
                {activePool ? 'CLOB + DEX Pool' : 'CLOB + Spot Desk'}
              </span>
            </div>

            <div className="grid grid-cols-3 text-[11px] text-slate-500 font-mono pb-1.5 border-b border-[#1E2633]">
              <span>Price (KSH)</span>
              <span className="text-right">Size</span>
              <span className="text-right">Total</span>
            </div>

            <div className="space-y-0.5 py-1.5">
              {[...book.asks].slice(0, 7).reverse().map((lvl) => (
                <button
                  key={`ask-${lvl.price}`}
                  type="button"
                  onClick={() => {
                    setOrderType('limit');
                    setLimitPrice(lvl.price.toFixed(2));
                  }}
                  className="w-full relative grid grid-cols-3 text-xs font-mono py-1 px-1 hover:bg-slate-800/40 rounded text-left tabular-nums"
                >
                  <div
                    className="absolute right-0 top-0 bottom-0 bg-rose-500/12 pointer-events-none"
                    style={{ width: `${Math.min(100, (lvl.cumulativeQty / maxBookQty) * 100)}%` }}
                  />
                  <span className="text-rose-400 relative z-10">{lvl.price.toFixed(2)}</span>
                  <span className="text-right text-slate-200 relative z-10">{lvl.quantity.toLocaleString()}</span>
                  <span className="text-right text-slate-400 relative z-10">{Math.round(lvl.totalKsh).toLocaleString()}</span>
                </button>
              ))}
            </div>

            <div className="my-1.5 py-1.5 px-2 bg-[#0B0F15] border border-[#1E2633] rounded flex items-center justify-between text-xs font-mono">
              <span className="text-white font-semibold">{formatKsh(spotPricing.dexReferencePrice)}</span>
              <span className="text-slate-400">
                0.1% Spread: {spotPricing.sellPrice.toFixed(2)} / {spotPricing.buyPrice.toFixed(2)}
              </span>
            </div>

            <div className="space-y-0.5 py-1.5">
              {book.bids.slice(0, 7).map((lvl) => (
                <button
                  key={`bid-${lvl.price}`}
                  type="button"
                  onClick={() => {
                    setOrderType('limit');
                    setLimitPrice(lvl.price.toFixed(2));
                  }}
                  className="w-full relative grid grid-cols-3 text-xs font-mono py-1 px-1 hover:bg-slate-800/40 rounded text-left tabular-nums"
                >
                  <div
                    className="absolute right-0 top-0 bottom-0 bg-emerald-500/12 pointer-events-none"
                    style={{ width: `${Math.min(100, (lvl.cumulativeQty / maxBookQty) * 100)}%` }}
                  />
                  <span className="text-emerald-400 relative z-10">{lvl.price.toFixed(2)}</span>
                  <span className="text-right text-slate-200 relative z-10">{lvl.quantity.toLocaleString()}</span>
                  <span className="text-right text-slate-400 relative z-10">{Math.round(lvl.totalKsh).toLocaleString()}</span>
                </button>
              ))}
            </div>
          </div>

          <div className="bg-[#11161F] border border-[#1E2633] rounded-lg p-4">
            <h3 className="text-sm font-semibold text-white mb-2">Recent Market Trades</h3>
            <div className="grid grid-cols-3 text-[11px] text-slate-500 font-mono pb-1.5 border-b border-[#1E2633]">
              <span>Price</span>
              <span className="text-right">Size</span>
              <span className="text-right">Venue</span>
            </div>
            <div className="space-y-1 pt-1.5 max-h-[220px] overflow-y-auto">
              {symbolTrades.length === 0 ? (
                <div className="text-xs text-slate-500 py-4 text-center">No recent trades yet.</div>
              ) : (
                symbolTrades.map((trd) => (
                  <div key={trd.id} className="grid grid-cols-3 text-xs font-mono py-0.5 tabular-nums">
                    <span className={trd.side === 'buy' ? 'text-emerald-400' : 'text-rose-400'}>
                      {trd.price.toFixed(2)}
                    </span>
                    <span className="text-right text-slate-200">{trd.quantity.toLocaleString()}</span>
                    <span className="text-right text-slate-500">{trd.executionType}</span>
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
