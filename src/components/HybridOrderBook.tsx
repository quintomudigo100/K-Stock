import { useState } from 'react';
import { ChevronDown, ChevronUp, Layers } from 'lucide-react';
import type { HybridOrderBookSnapshot } from '../engines/hybridOrderbookEngine';
import type { HybridOrderBookLevel, OrderSide, PrecisionMode, SpreadConfigMode } from '../types/exchange';
import {
  formatCompactKsh,
  formatPrecisionKsh,
  formatPrecisionPrice,
  formatPrecisionQty,
} from '../utils/formatters';

interface SelectedBookLevel {
  side: OrderSide;
  price: number;
  suggestedAmount: number;
  source: 'AMM' | 'CLOB' | 'HYBRID';
}

interface HybridOrderBookProps {
  book: HybridOrderBookSnapshot;
  symbol: string;
  vwap: number;
  lastTradedPrice: number | null;
  pricePrecision: PrecisionMode;
  referencePrices: number[];
  assetMaxPrecision: number;
  spreadMode: SpreadConfigMode;
  onSpreadModeChange: (mode: SpreadConfigMode) => void;
  selectedPrice: number | null;
  selectedSide: OrderSide | null;
  onSelectLevel: (level: SelectedBookLevel) => void;
  imbalanceBarRef?: React.RefObject<HTMLDivElement | null>;
  containerRef?: React.RefObject<HTMLDivElement | null>;
}

const SPREAD_OPTIONS: Array<{ value: SpreadConfigMode; label: string }> = [
  { value: 'auto', label: 'Auto' },
  { value: 0.001, label: '0.1%' },
  { value: 0.002, label: '0.2%' },
  { value: 0.003, label: '0.3%' },
  { value: 0.005, label: '0.5%' },
];

export function HybridOrderBook({
  book,
  symbol,
  vwap,
  lastTradedPrice,
  pricePrecision,
  referencePrices,
  assetMaxPrecision,
  spreadMode,
  onSpreadModeChange,
  selectedPrice,
  selectedSide,
  onSelectLevel,
  imbalanceBarRef,
  containerRef,
}: HybridOrderBookProps) {
  const [showOutsideOrders, setShowOutsideOrders] = useState(false);

  const orderedAsks = [...book.asks].reverse(); // Sell 5 (highest) down to Sell 1 (closest to AMM)
  const stepPctDisplay = `${(book.spreadStepPct * 100).toFixed(2)}%`;
  const outsideCount = book.extraAsks.length + book.extraBids.length;

  const isSelected = (side: OrderSide, price: number) =>
    selectedSide === side && selectedPrice !== null && Math.abs(selectedPrice - price) < 1e-12;

  const renderTierRow = (lvl: HybridOrderBookLevel, rowSide: 'ask' | 'bid') => {
    const isAsk = rowSide === 'ask';
    // Clicking a Sell/Ask row defaults order panel to BUY at that Ask price; clicking Buy/Bid defaults to SELL
    const actionSide: OrderSide = isAsk ? 'buy' : 'sell';
    const active = isSelected(actionSide, lvl.price);
    const barPct = Math.min(100, (lvl.quantity / book.maxTierQty) * 100);
    const offsetLabel = `${isAsk ? '+' : '-'}${(lvl.offsetPct * 100).toFixed(2)}%`;
    const sourceLabel = lvl.source === 'HYBRID' ? 'HYB' : lvl.source;

    return (
      <button
        key={`${rowSide}-${lvl.tierIndex}-${lvl.price}`}
        type="button"
        onClick={() =>
          onSelectLevel({
            side: actionSide,
            price: lvl.price,
            suggestedAmount: lvl.quantity,
            source: lvl.source,
          })
        }
        title={`Click to open ${actionSide.toUpperCase()} limit order at ${formatPrecisionKsh(lvl.price, pricePrecision, referencePrices, assetMaxPrecision)} (${offsetLabel} from AMM)`}
        className={`w-full relative grid grid-cols-12 items-center gap-1 text-xs font-mono py-1.5 px-1.5 rounded text-left tabular-nums transition-colors border ${
          active
            ? isAsk
              ? 'border-rose-500/60 bg-rose-500/15'
              : 'border-emerald-500/60 bg-emerald-500/15'
            : 'border-transparent hover:bg-slate-800/50'
        }`}
      >
        <div
          className={`absolute right-0 top-0 bottom-0 pointer-events-none rounded-r ${
            isAsk ? 'bg-rose-500/12' : 'bg-emerald-500/12'
          }`}
          style={{ width: `${barPct}%` }}
        />

        <div className="col-span-5 relative z-10 flex items-center gap-1.5 min-w-0">
          <span className={`font-semibold truncate ${isAsk ? 'text-rose-400' : 'text-emerald-400'}`}>
            {formatPrecisionPrice(lvl.price, pricePrecision, referencePrices, assetMaxPrecision)}
          </span>
          <span className="text-[9px] text-slate-500 shrink-0 hidden sm:inline">
            {offsetLabel}
          </span>
        </div>

        <div className="col-span-4 relative z-10 text-right flex items-center justify-end gap-1 min-w-0">
          <span className="text-slate-100 truncate">
            {formatPrecisionQty(lvl.quantity, pricePrecision, assetMaxPrecision)}
          </span>
          <span
            className={`text-[9px] px-1 rounded shrink-0 ${
              lvl.source === 'CLOB'
                ? 'bg-sky-500/15 text-sky-400'
                : lvl.source === 'HYBRID'
                  ? 'bg-amber-500/15 text-amber-300'
                  : 'text-slate-500'
            }`}
          >
            {sourceLabel}
          </span>
        </div>

        <div className="col-span-3 relative z-10 text-right text-slate-400 truncate">
          {formatCompactKsh(lvl.totalKsh).replace('KSH ', '')}
        </div>
      </button>
    );
  };

  return (
    <div
      ref={containerRef}
      className="bg-[#11161F]/95 border border-[#1E2633] rounded-lg p-4 flex flex-col"
    >
      {/* Header + Dominance */}
      <div className="flex items-center justify-between gap-2 mb-2">
        <div className="flex items-center gap-1.5">
          <Layers className="w-3.5 h-3.5 text-amber-400 shrink-0" />
          <h3 className="text-sm font-semibold text-white">Order Book</h3>
          <span className="text-[10px] font-mono text-amber-300 bg-amber-500/10 border border-amber-500/25 px-1.5 py-0.5 rounded whitespace-nowrap">
            AMM + CLOB
          </span>
        </div>
        <span
          className={`text-[11px] font-mono tabular-nums whitespace-nowrap ${
            book.dominance === 'buyer'
              ? 'text-emerald-400'
              : book.dominance === 'seller'
                ? 'text-rose-400'
                : 'text-slate-400'
          }`}
        >
          {book.dominance === 'buyer'
            ? `Buy ${book.buyPressurePct.toFixed(0)}%`
            : book.dominance === 'seller'
              ? `Sell ${book.sellPressurePct.toFixed(0)}%`
              : 'Balanced'}
        </span>
      </div>

      {/* Configurable Spread Step Controls */}
      <div className="flex items-center justify-between gap-2 pb-2.5 mb-2.5 border-b border-[#1E2633]">
        <span className="text-[10px] text-slate-400 font-medium whitespace-nowrap">
          Step ({stepPctDisplay})
        </span>
        <div className="flex items-center gap-1">
          {SPREAD_OPTIONS.map((opt) => {
            const active = spreadMode === opt.value;
            return (
              <button
                key={String(opt.value)}
                type="button"
                onClick={() => onSpreadModeChange(opt.value)}
                className={`px-1.5 py-0.5 text-[10px] font-mono rounded border transition-colors whitespace-nowrap shrink-0 ${
                  active
                    ? 'bg-amber-500/20 border-amber-500/50 text-amber-300 font-semibold'
                    : 'bg-[#0B0F15] border-[#232B38] text-slate-400 hover:text-slate-200'
                }`}
              >
                {opt.label}
              </button>
            );
          })}
        </div>
      </div>

      {/* Bid / Ask Depth Imbalance Bar */}
      <div className="mb-3 space-y-1">
        <div className="flex items-center justify-between text-[10px] font-mono tabular-nums text-slate-400">
          <span className="text-emerald-400">Bids {formatCompactKsh(book.bidDepthKsh)}</span>
          <span className="truncate px-1">
            VWAP {formatPrecisionPrice(vwap, pricePrecision, referencePrices, assetMaxPrecision)}
          </span>
          <span className="text-rose-400">Asks {formatCompactKsh(book.askDepthKsh)}</span>
        </div>
        <div className="h-1.5 w-full bg-rose-500/40 rounded overflow-hidden">
          <div
            ref={imbalanceBarRef}
            className="h-full w-full bg-emerald-500 origin-left"
            style={{
              transform: `scaleX(${Math.min(0.95, Math.max(0.05, book.buyPressurePct / 100))})`,
            }}
          />
        </div>
      </div>

      {/* SELL ORDERS (ASK) Header */}
      <div className="flex items-center justify-between text-[10px] font-mono uppercase tracking-wider text-rose-400/90 pb-1">
        <span>Sell Orders (Ask)</span>
        <span className="text-slate-500">5 Tiers Above AMM</span>
      </div>
      <div className="grid grid-cols-12 text-[10px] text-slate-500 font-mono pb-1 border-b border-[#1E2633]">
        <span className="col-span-5">Price (KSH)</span>
        <span className="col-span-4 text-right">Amount ({symbol})</span>
        <span className="col-span-3 text-right">Total</span>
      </div>

      {/* 5 Automated Sell Levels (highest Sell 5 at top -> lowest Sell 1 right above AMM) */}
      <div className="space-y-0.5 py-1.5">
        {orderedAsks.map((lvl) => renderTierRow(lvl, 'ask'))}
      </div>

      {/* CENTER ANCHOR: AMM MARKET PRICE */}
      <div className="my-2 py-2.5 px-3 bg-[#0B0F15] border-y-2 border-amber-500/50 rounded-sm text-center space-y-1">
        <div className="text-[10px] font-mono tracking-widest uppercase text-amber-400">
          AMM Market Price
        </div>
        <div className="text-lg font-mono font-bold text-white tabular-nums tracking-tight">
          {formatPrecisionKsh(book.ammPrice, pricePrecision, referencePrices, assetMaxPrecision)}
        </div>
        <div className="flex items-center justify-center gap-3 text-[10px] font-mono text-slate-400 tabular-nums">
          <span>
            Last:{' '}
            {formatPrecisionPrice(
              lastTradedPrice ?? book.ammPrice,
              pricePrecision,
              referencePrices,
              assetMaxPrecision,
            )}
          </span>
          <span className="text-slate-600">·</span>
          <span>
            {book.hasPool ? 'Pool Synced' : 'Reference'} · {book.clobOrderCount} CLOB
          </span>
        </div>
      </div>

      {/* BUY ORDERS (BID) Header */}
      <div className="flex items-center justify-between text-[10px] font-mono uppercase tracking-wider text-emerald-400/90 pt-1 pb-1">
        <span>Buy Orders (Bid)</span>
        <span className="text-slate-500">5 Tiers Below AMM</span>
      </div>
      <div className="grid grid-cols-12 text-[10px] text-slate-500 font-mono pb-1 border-b border-[#1E2633]">
        <span className="col-span-5">Price (KSH)</span>
        <span className="col-span-4 text-right">Amount ({symbol})</span>
        <span className="col-span-3 text-right">Total</span>
      </div>

      {/* 5 Automated Buy Levels (highest Buy 1 right below AMM -> lowest Buy 5 at bottom) */}
      <div className="space-y-0.5 py-1.5">
        {book.bids.map((lvl) => renderTierRow(lvl, 'bid'))}
      </div>

      <div className="mt-1.5 pt-2 border-t border-[#1E2633] flex items-center justify-between text-[10px] text-slate-500">
        <span>Click any tier to load editable Limit Order</span>
        {outsideCount > 0 && (
          <button
            type="button"
            onClick={() => setShowOutsideOrders((v) => !v)}
            className="flex items-center gap-0.5 text-amber-400 hover:text-amber-300 font-mono whitespace-nowrap"
          >
            <span>{outsideCount} wide</span>
            {showOutsideOrders ? <ChevronUp className="w-3 h-3" /> : <ChevronDown className="w-3 h-3" />}
          </button>
        )}
      </div>

      {/* Extra Resting CLOB Limit Orders Outside the 5-Tier Band */}
      {showOutsideOrders && outsideCount > 0 && (
        <div className="mt-2 pt-2 border-t border-[#1E2633]/70 space-y-1 text-[11px] font-mono tabular-nums">
          {book.extraAsks.map((a) => (
            <button
              key={`xa-${a.price}`}
              type="button"
              onClick={() =>
                onSelectLevel({
                  side: 'buy',
                  price: a.price,
                  suggestedAmount: a.quantity,
                  source: 'CLOB',
                })
              }
              className="w-full flex items-center justify-between px-1.5 py-1 rounded hover:bg-slate-800/50 text-rose-400"
            >
              <span>{formatPrecisionPrice(a.price, pricePrecision, referencePrices, assetMaxPrecision)}</span>
              <span className="text-slate-300">
                {formatPrecisionQty(a.quantity, pricePrecision, assetMaxPrecision)} CLOB
              </span>
            </button>
          ))}
          {book.extraBids.map((b) => (
            <button
              key={`xb-${b.price}`}
              type="button"
              onClick={() =>
                onSelectLevel({
                  side: 'sell',
                  price: b.price,
                  suggestedAmount: b.quantity,
                  source: 'CLOB',
                })
              }
              className="w-full flex items-center justify-between px-1.5 py-1 rounded hover:bg-slate-800/50 text-emerald-400"
            >
              <span>{formatPrecisionPrice(b.price, pricePrecision, referencePrices, assetMaxPrecision)}</span>
              <span className="text-slate-300">
                {formatPrecisionQty(b.quantity, pricePrecision, assetMaxPrecision)} CLOB
              </span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
