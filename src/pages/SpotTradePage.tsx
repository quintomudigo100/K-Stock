import React, { useEffect, useMemo, useRef, useState } from 'react';
import Decimal from 'decimal.js';
import { AnimatePresence, motion } from 'framer-motion';
import gsap from 'gsap';
import {
  Activity,
  AlertTriangle,
  CandlestickChart,
  CheckCircle2,
  Lock,
  SlidersHorizontal,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import { AudioEffectsSettingsModal } from '../components/AudioEffectsSettingsModal';
import { CompanyAvatar } from '../components/CompanyAvatar';
import { HybridOrderBook } from '../components/HybridOrderBook';
import { TradingChartPanel } from '../components/TradingChartPanel';
import { TradingParticlesLayer } from '../components/TradingParticlesLayer';
import { TradingWebGLLayer } from '../components/TradingWebGLLayer';
import { getSpotPricingFromDex } from '../engines/clobEngine';
import { buildHybridOrderBook } from '../engines/hybridOrderbookEngine';
import { tradingAudioEngine } from '../engines/tradingAudioEngine';
import { tradingEventBus } from '../engines/tradingEventBus';
import { tradingWorkerClient } from '../engines/tradingWorkerClient';
import { useExchangeStore } from '../store/useExchangeStore';
import { BLUEPRINT_CONSTRAINTS, type OrderSide, type OrderType } from '../types/exchange';
import {
  detectAssetMaxPrecision,
  formatCompactKsh,
  formatPct,
  formatPrecisionInputString,
  formatPrecisionKsh,
  formatPrecisionPrice,
  formatPrecisionQty,
  PRECISION_OPTIONS,
  resolvePrecisionConfig,
} from '../utils/formatters';
import {
  CREATOR_LOCK_REJECTION_MESSAGE,
  resolveShareLockBreakdown,
} from '../utils/shareLocks';
import {
  computeTradingFrame,
  type WorkerComputeResult,
} from '../workers/tradingProcessor.worker';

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
    pricePrecision,
    spreadMode,
    activeTradeLock,
    lastTradeLifecycle,
    tradingFeed,
    setSelectedSymbol,
    setActivePage,
    setTimeframe,
    setPricePrecision,
    setSpreadMode,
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

  const hybridBook = useMemo(
    () =>
      company
        ? buildHybridOrderBook({
            company,
            pool: activePool,
            orders,
            spreadMode,
          })
        : null,
    [company, activePool, orders, spreadMode],
  );

  const referencePrices = useMemo(() => {
    const vals: number[] = [];
    if (company) {
      vals.push(company.currentPrice, company.prevPrice24h);
    }
    if (spotPricing) {
      vals.push(spotPricing.dexReferencePrice, spotPricing.buyPrice, spotPricing.sellPrice);
    }
    if (company) {
      for (let i = 0; i < orders.length && i < 40; i++) {
        if (orders[i].symbol === company.symbol) vals.push(orders[i].price);
      }
      for (let i = 0; i < trades.length && i < 40; i++) {
        if (trades[i].symbol === company.symbol) vals.push(trades[i].price);
      }
    }
    return vals.filter((v) => Number.isFinite(v) && v > 0);
  }, [company, spotPricing, orders, trades]);

  const assetMaxPrecision = useMemo(
    () => detectAssetMaxPrecision(referencePrices, company?.maxPrecision),
    [referencePrices, company?.maxPrecision],
  );

  const precisionCfg = useMemo(
    () => resolvePrecisionConfig(pricePrecision, referencePrices, assetMaxPrecision),
    [pricePrecision, referencePrices, assetMaxPrecision],
  );

  const [side, setSide] = useState<OrderSide>('buy');
  const [orderType, setOrderType] = useState<OrderType>('market');
  const [limitPrice, setLimitPrice] = useState<string>(
    company
      ? formatPrecisionInputString(company.currentPrice, pricePrecision, referencePrices, assetMaxPrecision)
      : '25.00',
  );
  const [quantity, setQuantity] = useState<string>('100');
  const [totalInput, setTotalInput] = useState<string>('');
  const [selectedBookTier, setSelectedBookTier] = useState<{
    price: number;
    side: OrderSide;
    suggestedAmount: number;
    source: 'AMM' | 'CLOB' | 'HYBRID';
  } | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [fxModalOpen, setFxModalOpen] = useState(false);
  const [mobilePanel, setMobilePanel] = useState<'terminal' | 'book'>('terminal');
  const [audioSettings, setAudioSettings] = useState(() => tradingAudioEngine.getSettings());
  const [executionBanner, setExecutionBanner] = useState<{
    id: string;
    side: OrderSide;
    message: string;
  } | null>(null);
  const [lastEventMeta, setLastEventMeta] = useState({ totalKsh: 0, shares: 0 });
  const [workerFrame, setWorkerFrame] = useState<WorkerComputeResult | null>(null);

  // GSAP refs for 60FPS hardware-accelerated DOM & numeric animations
  const terminalRootRef = useRef<HTMLDivElement | null>(null);
  const priceCardRef = useRef<HTMLDivElement | null>(null);
  const walletStripRef = useRef<HTMLDivElement | null>(null);
  const bookContainerRef = useRef<HTMLDivElement | null>(null);
  const imbalanceBarRef = useRef<HTMLDivElement | null>(null);
  const bannerRef = useRef<HTMLDivElement | null>(null);
  const amountInputRef = useRef<HTMLInputElement | null>(null);

  const [animatedKsh, setAnimatedKsh] = useState(account.kshBalance);
  const [animatedPortfolioKsh, setAnimatedPortfolioKsh] = useState(0);
  const [animatedPrice, setAnimatedPrice] = useState(spotPricing?.dexReferencePrice ?? 0);
  const animNumbersRef = useRef({
    ksh: account.kshBalance,
    portfolio: 0,
    price: spotPricing?.dexReferencePrice ?? 0,
  });

  useEffect(() => {
    return tradingAudioEngine.subscribe(setAudioSettings);
  }, []);

  useEffect(() => {
    setSelectedBookTier(null);
    if (spotPricing) {
      const nextPx = side === 'buy' ? spotPricing.buyPrice : spotPricing.sellPrice;
      setLimitPrice(
        formatPrecisionInputString(nextPx, pricePrecision, referencePrices, assetMaxPrecision),
      );
      const q = Number(quantity);
      if (Number.isFinite(q) && q > 0 && nextPx > 0) {
        const nextTotal = new Decimal(q).mul(nextPx).toDecimalPlaces(8).toNumber();
        setTotalInput(
          formatPrecisionInputString(nextTotal, pricePrecision, referencePrices, assetMaxPrecision),
        );
      }
    }
  }, [company?.symbol]);

  // Listen to confirmed execution events for visual confirmation banner & particle scaling
  useEffect(() => {
    const unsub = tradingEventBus.subscribe((ev) => {
      if (!company || (ev.symbol && ev.symbol !== company.symbol)) return;
      if (ev.topic === 'trade.executed' || ev.topic === 'order.partial_fill') {
        const p = ev.payload ?? {};
        const totalKsh = Number(p.totalKsh ?? 0);
        const shares = Number(p.filledQty ?? p.quantity ?? 0);
        setLastEventMeta({ totalKsh, shares });
        setExecutionBanner({
          id: ev.id,
          side: p.side === 'sell' ? 'sell' : 'buy',
          message: ev.message,
        });
      }
    });
    return unsub;
  }, [company?.symbol]);

  useEffect(() => {
    if (!executionBanner) return;
    const timer = setTimeout(() => setExecutionBanner(null), 4200);
    return () => clearTimeout(timer);
  }, [executionBanner]);

  // Offload orderbook, trade analytics, portfolio, and FX computations to Web Worker
  useEffect(() => {
    if (!company) return;
    let active = true;

    void tradingWorkerClient
      .compute({
        symbol: company.symbol,
        orders: orders.map((o) => ({
          id: o.id,
          symbol: o.symbol,
          side: o.side,
          price: o.price,
          quantity: o.quantity,
          filledQuantity: o.filledQuantity,
          status: o.status,
        })),
        trades: trades.map((t) => ({
          id: t.id,
          symbol: t.symbol,
          side: t.side,
          price: t.price,
          quantity: t.quantity,
          totalKsh: t.totalKsh,
          feeKsh: t.feeKsh,
          createdAt: t.createdAt,
        })),
        holdings: holdings.map((h) => ({
          symbol: h.symbol,
          quantity: h.quantity,
          avgCostKsh: h.avgCostKsh,
        })),
        companies: approvedCompanies.map((c) => ({
          symbol: c.symbol,
          currentPrice: c.currentPrice,
          prevPrice24h: c.prevPrice24h,
          volume24h: c.volume24h,
        })),
        kshBalance: account.kshBalance,
        lastEventTradeKsh: lastEventMeta.totalKsh,
        lastEventShares: lastEventMeta.shares,
      })
      .then((res) => {
        if (active) setWorkerFrame(res);
      });

    return () => {
      active = false;
    };
  }, [
    company?.symbol,
    orders,
    trades,
    holdings,
    approvedCompanies,
    account.kshBalance,
    lastEventMeta,
  ]);

  // Synchronous baseline frame while first Web Worker response settles
  const frame = useMemo(() => {
    if (workerFrame && workerFrame.symbol === company?.symbol) {
      return workerFrame;
    }
    if (!company) return null;
    return computeTradingFrame({
      requestId: 0,
      symbol: company.symbol,
      orders,
      trades,
      holdings,
      companies: approvedCompanies,
      kshBalance: account.kshBalance,
      lastEventTradeKsh: lastEventMeta.totalKsh,
      lastEventShares: lastEventMeta.shares,
    });
  }, [
    workerFrame,
    company,
    orders,
    trades,
    holdings,
    approvedCompanies,
    account.kshBalance,
    lastEventMeta,
  ]);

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

  // GSAP 60FPS numeric & panel animations
  useEffect(() => {
    const reducedMotion =
      typeof window !== 'undefined' &&
      window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

    const targetPortfolio = frame?.portfolio.totalAccountEquityKsh ?? account.kshBalance;
    const targetPrice = spotPricing?.dexReferencePrice ?? 0;

    if (reducedMotion) {
      setAnimatedKsh(account.kshBalance);
      setAnimatedPortfolioKsh(targetPortfolio);
      setAnimatedPrice(targetPrice);
      return;
    }

    const ctx = gsap.context(() => {
      gsap.to(animNumbersRef.current, {
        ksh: account.kshBalance,
        portfolio: targetPortfolio,
        price: targetPrice,
        duration: 0.42,
        ease: 'power2.out',
        onUpdate: () => {
          setAnimatedKsh(animNumbersRef.current.ksh);
          setAnimatedPortfolioKsh(animNumbersRef.current.portfolio);
          setAnimatedPrice(animNumbersRef.current.price);
        },
      });

      if (walletStripRef.current) {
        gsap.fromTo(
          walletStripRef.current,
          { scale: 0.992, opacity: 0.92 },
          { scale: 1, opacity: 1, duration: 0.28, ease: 'power2.out' },
        );
      }
    }, terminalRootRef);

    return () => ctx.revert();
  }, [account.kshBalance, frame?.portfolio.totalAccountEquityKsh, spotPricing?.dexReferencePrice]);

  // GSAP price & orderbook update transitions
  useEffect(() => {
    const reducedMotion =
      typeof window !== 'undefined' &&
      window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    if (reducedMotion) return;

    const ctx = gsap.context(() => {
      if (priceCardRef.current) {
        gsap.fromTo(
          priceCardRef.current,
          { y: -2, opacity: 0.85 },
          { y: 0, opacity: 1, duration: 0.25, ease: 'power2.out' },
        );
      }
      if (imbalanceBarRef.current && hybridBook) {
        const buyRatio = Math.min(0.95, Math.max(0.05, hybridBook.buyPressurePct / 100));
        gsap.to(imbalanceBarRef.current, {
          scaleX: buyRatio,
          duration: 0.35,
          ease: 'power2.out',
          transformOrigin: 'left center',
        });
      }
    }, terminalRootRef);

    return () => ctx.revert();
  }, [company?.currentPrice, hybridBook?.buyPressurePct]);

  // GSAP timeline for confirmed trade banner & orderbook depth pulse
  useEffect(() => {
    if (!executionBanner) return;
    const reducedMotion =
      typeof window !== 'undefined' &&
      window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    if (reducedMotion) return;

    const ctx = gsap.context(() => {
      const tl = gsap.timeline();
      if (bannerRef.current) {
        tl.fromTo(
          bannerRef.current,
          { y: -8, opacity: 0, scale: 0.98 },
          { y: 0, opacity: 1, scale: 1, duration: 0.24, ease: 'power3.out' },
        );
      }
      if (bookContainerRef.current) {
        tl.fromTo(
          bookContainerRef.current,
          { opacity: 0.88 },
          { opacity: 1, duration: 0.22, ease: 'power2.out' },
          '<',
        );
      }
    }, terminalRootRef);

    return () => ctx.revert();
  }, [executionBanner]);

  if (!company || !frame || !spotPricing) {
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

  const { analytics, portfolio, fxParams } = frame;
  const changePct =
    company.prevPrice24h > 0
      ? ((company.currentPrice - company.prevPrice24h) / company.prevPrice24h) * 100
      : 0;

  const marketExecPrice = side === 'buy' ? spotPricing.buyPrice : spotPricing.sellPrice;
  const parsedPrice = orderType === 'market' ? marketExecPrice : Number(limitPrice) || 0;
  const parsedQty = Number(quantity) || 0;
  const orderNotionalDec =
    parsedPrice > 0 && parsedQty > 0 ? new Decimal(parsedPrice).mul(parsedQty) : new Decimal(0);
  const orderNotionalKsh = orderNotionalDec.toDecimalPlaces(8).toNumber();
  const estBaseCostDec =
    parsedQty > 0
      ? orderType === 'market'
        ? new Decimal(spotPricing.dexReferencePrice).mul(parsedQty)
        : orderNotionalDec
      : new Decimal(0);
  const estSpreadRevenueKsh = estBaseCostDec
    .mul(BLUEPRINT_CONSTRAINTS.CLOB_SPREAD_FEE_RATE)
    .toDecimalPlaces(8)
    .toNumber();
  const estFinalAmountKsh =
    orderType === 'market'
      ? orderNotionalKsh
      : side === 'buy'
        ? orderNotionalKsh
        : Decimal.max(0, orderNotionalDec.minus(estSpreadRevenueKsh)).toDecimalPlaces(8).toNumber();
  const lockInfo = resolveShareLockBreakdown({
    holding: userHolding,
    company,
    userUid: account.uid,
    orders,
  });
  const heldShares = lockInfo.totalOwned;
  const maxSellableShares = lockInfo.maxSellable;
  const attemptsLockedSell =
    side === 'sell' &&
    parsedQty > 0 &&
    lockInfo.lockedCreatorShares > 0 &&
    parsedQty > maxSellableShares + 1e-9;
  const exceedsBalance =
    parsedQty > 0 &&
    parsedPrice > 0 &&
    (side === 'buy'
      ? orderNotionalKsh > account.kshBalance + 1e-9
      : parsedQty > maxSellableShares + 1e-9);
  const lastTradedPrice = symbolTrades[0]?.price ?? null;
  const limitCrossesSpot =
    orderType === 'limit' &&
    ((side === 'buy' && parsedPrice >= spotPricing.buyPrice) ||
      (side === 'sell' && parsedPrice <= spotPricing.sellPrice));

  const syncTotalFromAmountAndPrice = (qtyStr: string, priceVal: number) => {
    const q = Number(qtyStr);
    if (Number.isFinite(q) && q > 0 && Number.isFinite(priceVal) && priceVal > 0) {
      const nextTotal = new Decimal(q).mul(priceVal).toDecimalPlaces(8).toNumber();
      setTotalInput(
        formatPrecisionInputString(nextTotal, pricePrecision, referencePrices, assetMaxPrecision),
      );
    } else if (qtyStr === '') {
      setTotalInput('');
    }
  };

  const handleAmountChange = (val: string) => {
    setQuantity(val);
    syncTotalFromAmountAndPrice(val, parsedPrice);
  };

  const handleTotalChange = (val: string) => {
    setTotalInput(val);
    const total = Number(val);
    if (Number.isFinite(total) && total > 0 && parsedPrice > 0) {
      const nextQty = new Decimal(total).div(parsedPrice).toDecimalPlaces(8).toNumber();
      setQuantity(String(nextQty));
    } else if (val === '') {
      setQuantity('');
    }
  };

  const handleLimitPriceChange = (val: string) => {
    setLimitPrice(val);
    setSelectedBookTier(null);
    const px = Number(val);
    if (Number.isFinite(px) && px > 0) {
      syncTotalFromAmountAndPrice(quantity, px);
    }
  };

  const handleSelectBookLevel = (level: {
    side: OrderSide;
    price: number;
    suggestedAmount: number;
    source: 'AMM' | 'CLOB' | 'HYBRID';
  }) => {
    void tradingAudioEngine.unlockAudioContext();
    setOrderType('limit');
    setSide(level.side);
    setSelectedBookTier(level);
    setLimitPrice(
      formatPrecisionInputString(level.price, pricePrecision, referencePrices, assetMaxPrecision),
    );
    const suggestedQty = new Decimal(level.suggestedAmount).toDecimalPlaces(8).toNumber();
    const suggestedStr = formatPrecisionInputString(
      suggestedQty,
      pricePrecision,
      referencePrices,
      assetMaxPrecision,
    );
    setQuantity(suggestedStr);
    const totalKsh = new Decimal(suggestedQty).mul(level.price).toDecimalPlaces(8).toNumber();
    setTotalInput(
      formatPrecisionInputString(totalKsh, pricePrecision, referencePrices, assetMaxPrecision),
    );
    setMobilePanel('terminal');
    requestAnimationFrame(() => {
      amountInputRef.current?.focus();
      amountInputRef.current?.select();
    });
  };

  const handleSubmitOrder = async (e: React.FormEvent) => {
    e.preventDefault();
    void tradingAudioEngine.unlockAudioContext();
    if (submitting || activeTradeLock || parsedQty <= 0 || parsedPrice <= 0 || exceedsBalance) return;
    setSubmitting(true);
    try {
      const ok = await placeClobOrder({
        symbol: company.symbol,
        side,
        orderType,
        price: parsedPrice,
        quantity: parsedQty,
      });
      if (ok) {
        setSelectedBookTier(null);
      }
    } finally {
      setSubmitting(false);
    }
  };

  const applyQtyPreset = (fraction: number) => {
    void tradingAudioEngine.unlockAudioContext();
    if (side === 'buy') {
      if (parsedPrice <= 0 || account.kshBalance <= 0) return;
      const maxShares = new Decimal(account.kshBalance).mul(fraction).div(parsedPrice);
      const nextQty = maxShares.gte(1)
        ? maxShares.floor().toNumber()
        : maxShares.toDecimalPlaces(8, Decimal.ROUND_DOWN).toNumber();
      if (nextQty <= 0) return;
      const qtyStr = String(nextQty);
      setQuantity(qtyStr);
      syncTotalFromAmountAndPrice(qtyStr, parsedPrice);
    } else {
      if (maxSellableShares <= 0) return;
      const scaled = new Decimal(maxSellableShares).mul(fraction);
      const nextQty = scaled.gte(1)
        ? scaled.floor().toNumber()
        : scaled.toDecimalPlaces(8, Decimal.ROUND_DOWN).toNumber();
      if (nextQty <= 0) return;
      const qtyStr = String(nextQty);
      setQuantity(qtyStr);
      syncTotalFromAmountAndPrice(qtyStr, parsedPrice);
    }
  };

  const toggleSoundQuick = () => {
    void tradingAudioEngine.unlockAudioContext();
    tradingAudioEngine.updateSettings({ soundEnabled: !audioSettings.soundEnabled });
  };

  return (
    <div ref={terminalRootRef} className="relative space-y-4">
      {/* Real-time tsParticles Celebration / Liquidity / Breakout Overlay */}
      <TradingParticlesLayer
        symbol={company.symbol}
        particleCount={fxParams.particleCount}
        particleSpeed={fxParams.particleSpeed}
        isBreakout={analytics.isBreakout}
      />

      {/* GPU-Accelerated WebGL Market Momentum & Shockwave Layer */}
      <div className="relative rounded-lg overflow-hidden">
        <TradingWebGLLayer
          symbol={company.symbol}
          momentumPct={analytics.momentumPct}
          volatilityPct={analytics.volatilityPct}
          liquidityDepthKsh={activePool?.kshReserve ?? company.volume24h}
          webglAmplitude={fxParams.webglAmplitude}
          webglFrequency={fxParams.webglFrequency}
        />

        <div className="relative z-10 space-y-4">
          {/* Ticker Header Bar */}
          <motion.div
            initial={{ opacity: 0, y: 6 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.2, ease: [0.16, 1, 0.3, 1] }}
            className="bg-[#11161F]/95 border border-[#1E2633] rounded-lg px-4 py-3 space-y-2.5"
          >
            <div className="flex flex-wrap items-center justify-between gap-4">
              <div className="flex items-center gap-3">
                <CompanyAvatar symbol={company.symbol} name={company.name} logoUrl={company.logoUrl} />
                <div>
                  <div className="flex items-center gap-2">
                    <select
                      value={company.symbol}
                      onChange={(e) => {
                        const next = approvedCompanies.find((c) => c.symbol === e.target.value);
                        setSelectedSymbol(e.target.value);
                        if (next) {
                          setLimitPrice(
                            formatPrecisionInputString(
                              next.currentPrice,
                              pricePrecision,
                              [next.currentPrice, next.prevPrice24h],
                              next.maxPrecision ?? 12,
                            ),
                          );
                        }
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
                  <div className="text-xs text-slate-400 mt-0.5">
                    {company.sector} · {company.registrationNumber}
                  </div>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-5 text-xs font-mono tabular-nums">
                <div ref={priceCardRef}>
                  <div className="text-slate-500">DEX Reference</div>
                  <div className="text-base font-bold text-white">
                    {formatPrecisionKsh(
                      animatedPrice || spotPricing.dexReferencePrice,
                      pricePrecision,
                      referencePrices,
                      assetMaxPrecision,
                    )}
                  </div>
                </div>
                <div>
                  <div className="text-slate-500">Buy (+0.1%)</div>
                  <div className="text-emerald-400 font-semibold">
                    {formatPrecisionKsh(spotPricing.buyPrice, pricePrecision, referencePrices, assetMaxPrecision)}
                  </div>
                </div>
                <div>
                  <div className="text-slate-500">Sell (-0.1%)</div>
                  <div className="text-rose-400 font-semibold">
                    {formatPrecisionKsh(spotPricing.sellPrice, pricePrecision, referencePrices, assetMaxPrecision)}
                  </div>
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

                {/* Audio & Visual FX Quick Controls */}
                <div className="flex items-center gap-1.5 font-sans pl-2 border-l border-[#1E2633]">
                  <button
                    type="button"
                    onClick={toggleSoundQuick}
                    title={audioSettings.soundEnabled ? 'Mute Trading Audio' : 'Enable Trading Audio'}
                    className={`p-2 rounded border transition-colors ${
                      audioSettings.soundEnabled
                        ? 'bg-[#0B0F15] border-[#232B38] text-emerald-400 hover:bg-[#161D27]'
                        : 'bg-[#0B0F15] border-[#232B38] text-slate-500 hover:text-slate-300'
                    }`}
                  >
                    {audioSettings.soundEnabled ? (
                      <Volume2 className="w-3.5 h-3.5" />
                    ) : (
                      <VolumeX className="w-3.5 h-3.5" />
                    )}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      void tradingAudioEngine.unlockAudioContext();
                      setFxModalOpen(true);
                    }}
                    className="px-2.5 py-1.5 rounded border border-[#232B38] bg-[#0B0F15] hover:bg-[#161D27] text-xs font-medium text-slate-200 flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0"
                  >
                    <SlidersHorizontal className="w-3.5 h-3.5 text-amber-400" />
                    <span>Audio & FX</span>
                  </button>
                </div>
              </div>
            </div>

            {/* Display Precision Selector Bar */}
            <div className="pt-2 border-t border-[#1E2633]/80 flex flex-wrap items-center justify-between gap-2 text-xs">
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="text-slate-400 font-medium mr-1">Precision:</span>
                {PRECISION_OPTIONS.map((opt) => {
                  const active = pricePrecision === opt.value;
                  return (
                    <button
                      key={String(opt.value)}
                      type="button"
                      title={opt.label}
                      onClick={() => {
                        setPricePrecision(opt.value);
                        if (orderType === 'limit' && spotPricing) {
                          const targetPx = Number(limitPrice);
                          if (Number.isFinite(targetPx) && targetPx > 0) {
                            setLimitPrice(
                              formatPrecisionInputString(targetPx, opt.value, referencePrices, assetMaxPrecision),
                            );
                          }
                        }
                      }}
                      className={`px-2.5 py-1 rounded border font-mono text-[11px] transition-colors whitespace-nowrap shrink-0 ${
                        active
                          ? 'bg-amber-500/20 border-amber-500/50 text-amber-300 font-semibold'
                          : 'bg-[#0B0F15] border-[#232B38] text-slate-400 hover:text-slate-200 hover:border-slate-600'
                      }`}
                    >
                      {opt.label}
                    </button>
                  );
                })}
              </div>
              <div className="text-[11px] font-mono text-slate-500 tabular-nums whitespace-nowrap">
                Display: {pricePrecision === 'full' ? `Full (up to 12 dp)` : `${precisionCfg.resolvedDecimals} dp`} · Full internal accuracy preserved
              </div>
            </div>
          </motion.div>

          {/* Animated Trade Execution Confirmation Toast Banner */}
          <AnimatePresence>
            {executionBanner && (
              <motion.div
                ref={bannerRef}
                key={executionBanner.id}
                initial={{ opacity: 0, y: -8 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -6 }}
                transition={{ duration: 0.2, ease: [0.16, 1, 0.3, 1] }}
                className={`rounded-lg border px-4 py-2.5 flex items-center justify-between gap-3 text-xs ${
                  executionBanner.side === 'buy'
                    ? 'bg-emerald-500/10 border-emerald-500/35 text-emerald-300'
                    : 'bg-rose-500/10 border-rose-500/35 text-rose-300'
                }`}
              >
                <div className="flex items-center gap-2 font-medium">
                  <CheckCircle2 className="w-4 h-4 shrink-0" />
                  <span>{executionBanner.message}</span>
                </div>
                <button
                  type="button"
                  onClick={() => setExecutionBanner(null)}
                  className="p-1 text-slate-400 hover:text-white rounded"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </motion.div>
            )}
          </AnimatePresence>

          {/* Mobile Responsive Switcher */}
          <div className="flex xl:hidden items-center gap-1 p-1 bg-[#11161F] border border-[#1E2633] rounded-md">
            <button
              type="button"
              onClick={() => setMobilePanel('terminal')}
              className={`flex-1 py-2 text-xs font-semibold rounded transition-colors ${
                mobilePanel === 'terminal' ? 'bg-amber-500 text-slate-950' : 'text-slate-400'
              }`}
            >
              Chart & Order Desk
            </button>
            <button
              type="button"
              onClick={() => setMobilePanel('book')}
              className={`flex-1 py-2 text-xs font-semibold rounded transition-colors ${
                mobilePanel === 'book' ? 'bg-amber-500 text-slate-950' : 'text-slate-400'
              }`}
            >
              Orderbook & Tape
            </button>
          </div>

          {/* Main Terminal Grid: Center Chart + Right CLOB Orderbook */}
          <div className="grid grid-cols-1 xl:grid-cols-12 gap-4 items-start">
            <div
              className={`xl:col-span-8 space-y-4 ${
                mobilePanel === 'book' ? 'hidden xl:block' : 'block'
              }`}
            >
              <TradingChartPanel
                company={company}
                timeframe={timeframe}
                onTimeframeChange={setTimeframe}
                trades={trades}
                orders={orders}
                pricePrecision={pricePrecision}
                assetMaxPrecision={assetMaxPrecision}
              />

              {/* Bottom Panel: Buy/Sell Order Entry + Open Orders */}
              <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
                <motion.form
                  layout
                  onSubmit={handleSubmitOrder}
                  className="lg:col-span-6 bg-[#11161F]/95 border border-[#1E2633] rounded-lg p-4 space-y-3"
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-1 p-1 bg-[#0B0F15] rounded-md border border-[#1E2633]">
                      {(['buy', 'sell'] as const).map((tabSide) => {
                        const active = side === tabSide;
                        return (
                          <button
                            key={tabSide}
                            type="button"
                            onClick={() => {
                              void tradingAudioEngine.unlockAudioContext();
                              setSide(tabSide);
                              setTotalInput('');
                            }}
                            className={`relative px-4 py-1.5 text-xs font-semibold rounded transition-colors whitespace-nowrap ${
                              active
                                ? tabSide === 'buy'
                                  ? 'text-slate-950'
                                  : 'text-white'
                                : 'text-slate-400 hover:text-slate-200'
                            }`}
                          >
                            {active && (
                              <motion.span
                                layoutId="spotSideActive"
                                transition={{ type: 'spring', stiffness: 480, damping: 36 }}
                                className={`absolute inset-0 rounded ${
                                  tabSide === 'buy' ? 'bg-emerald-500' : 'bg-rose-500'
                                }`}
                              />
                            )}
                            <span className="relative z-10">
                              {tabSide === 'buy' ? `Buy ${company.symbol}` : `Sell ${company.symbol}`}
                            </span>
                          </button>
                        );
                      })}
                    </div>

                    <div className="flex items-center gap-1 text-xs">
                      {(['market', 'limit'] as const).map((ot) => {
                        const active = orderType === ot;
                        return (
                          <button
                            key={ot}
                            type="button"
                            onClick={() => {
                              setOrderType(ot);
                              setTotalInput('');
                              if (ot === 'market') setSelectedBookTier(null);
                            }}
                            className={`relative px-2.5 py-1 rounded uppercase font-mono transition-colors whitespace-nowrap ${
                              active ? 'text-amber-300' : 'text-slate-500 hover:text-slate-300'
                            }`}
                          >
                            {active && (
                              <motion.span
                                layoutId="spotOrderTypeActive"
                                transition={{ type: 'spring', stiffness: 480, damping: 36 }}
                                className="absolute inset-0 rounded bg-slate-800"
                              />
                            )}
                            <span className="relative z-10">{ot}</span>
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  {/* Animated Wallet & Portfolio Valuation Strip */}
                  <div
                    ref={walletStripRef}
                    className="grid grid-cols-3 gap-2 text-xs bg-[#0B0F15] border border-[#1E2633] rounded p-2.5 font-mono tabular-nums"
                  >
                    <div>
                      <div className="text-[11px] text-slate-500">Spot KSH</div>
                      <div className="text-slate-100 font-semibold truncate">
                        {formatPrecisionKsh(animatedKsh, pricePrecision, referencePrices, assetMaxPrecision)}
                      </div>
                    </div>
                    <div className="text-center">
                      <div className="text-[11px] text-slate-500">{company.symbol} Held</div>
                      <div className="text-slate-100 font-semibold truncate">
                        {formatPrecisionQty(heldShares, pricePrecision, assetMaxPrecision)}
                      </div>
                      {lockInfo.lockedCreatorShares > 0 && (
                        <div className="text-[10px] text-amber-400 flex items-center justify-center gap-0.5 truncate mt-0.5">
                          <Lock className="w-2.5 h-2.5 shrink-0" />
                          <span>{formatPrecisionQty(lockInfo.lockedCreatorShares, pricePrecision, assetMaxPrecision)} locked</span>
                        </div>
                      )}
                    </div>
                    <div className="text-right">
                      <div className="text-[11px] text-slate-500">Total Equity</div>
                      <div className="text-emerald-400 font-semibold truncate">
                        {formatPrecisionKsh(animatedPortfolioKsh, pricePrecision, referencePrices, assetMaxPrecision)}
                      </div>
                    </div>
                  </div>

                  {lockInfo.lockedCreatorShares > 0 && side === 'sell' && (
                    <div className="flex items-start gap-2 px-2.5 py-2 rounded bg-amber-500/10 border border-amber-500/30 text-[11px] text-amber-200 font-sans">
                      <Lock className="w-3.5 h-3.5 text-amber-400 shrink-0 mt-0.5" />
                      <div className="space-y-0.5">
                        <div>
                          Max sellable:{' '}
                          <span className="font-mono font-semibold text-emerald-300">
                            {formatPrecisionQty(maxSellableShares, pricePrecision, assetMaxPrecision)} {company.symbol}
                          </span>{' '}
                          (market-purchased only).
                        </div>
                        <div className="text-amber-300/80">
                          {formatPrecisionQty(lockInfo.lockedCreatorShares, pricePrecision, assetMaxPrecision)} locked creator shares can only be used to add liquidity.
                        </div>
                      </div>
                    </div>
                  )}

                  {/* Selected Order Book Tier Banner */}
                  {selectedBookTier && (
                    <div className="flex items-center justify-between gap-2 px-2.5 py-1.5 rounded bg-amber-500/10 border border-amber-500/30 text-[11px] font-mono tabular-nums">
                      <div className="min-w-0 truncate text-amber-300">
                        Loaded {selectedBookTier.source} tier @{' '}
                        {formatPrecisionKsh(
                          selectedBookTier.price,
                          pricePrecision,
                          referencePrices,
                          assetMaxPrecision,
                        )}
                      </div>
                      <div className="flex items-center gap-1.5 shrink-0">
                        <button
                          type="button"
                          onClick={() => {
                            const qStr = formatPrecisionInputString(
                              selectedBookTier.suggestedAmount,
                              pricePrecision,
                              referencePrices,
                              assetMaxPrecision,
                            );
                            handleAmountChange(qStr);
                          }}
                          className="px-1.5 py-0.5 rounded bg-amber-500/20 hover:bg-amber-500/30 text-amber-200 transition-colors whitespace-nowrap"
                          title="Reset amount to suggested tier liquidity"
                        >
                          Use {formatPrecisionQty(selectedBookTier.suggestedAmount, pricePrecision, assetMaxPrecision)}
                        </button>
                        <button
                          type="button"
                          onClick={() => setSelectedBookTier(null)}
                          className="p-0.5 text-slate-400 hover:text-white rounded"
                          title="Clear tier selection"
                        >
                          <X className="w-3 h-3" />
                        </button>
                      </div>
                    </div>
                  )}

                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <label className="block text-xs text-slate-400 mb-1">
                        {orderType === 'market'
                          ? side === 'buy'
                            ? 'Market Buy (DEX +0.1%)'
                            : 'Market Sell (DEX -0.1%)'
                          : 'Selected Price (KSH)'}
                      </label>
                      <input
                        type="number"
                        step={orderType === 'market' ? 'any' : precisionCfg.step}
                        min="0"
                        disabled={orderType === 'market'}
                        value={
                          orderType === 'market'
                            ? formatPrecisionInputString(marketExecPrice, pricePrecision, referencePrices, assetMaxPrecision)
                            : limitPrice
                        }
                        onChange={(e) => handleLimitPriceChange(e.target.value)}
                        className="w-full px-3 py-2 bg-[#0B0F15] border border-[#232B38] rounded font-mono text-sm text-white disabled:opacity-75 focus:outline-none focus:border-amber-500"
                      />
                    </div>
                    <div>
                      <div className="flex items-center justify-between mb-1 gap-1">
                        <label className="text-xs text-slate-400">Amount ({company.symbol})</label>
                        <div className="flex items-center gap-1">
                          {[0.25, 0.5, 1].map((frac) => (
                            <button
                              key={frac}
                              type="button"
                              onClick={() => applyQtyPreset(frac)}
                              className="px-1.5 py-0.5 text-[10px] font-mono bg-[#0B0F15] hover:bg-[#1A222E] text-slate-400 hover:text-white border border-[#232B38] rounded transition-colors"
                            >
                              {frac === 1 ? 'MAX' : `${frac * 100}%`}
                            </button>
                          ))}
                        </div>
                      </div>
                      <input
                        ref={amountInputRef}
                        type="number"
                        step="any"
                        min="0"
                        value={quantity}
                        onChange={(e) => handleAmountChange(e.target.value)}
                        className="w-full px-3 py-2 bg-[#0B0F15] border border-[#232B38] rounded font-mono text-sm text-white focus:outline-none focus:border-amber-500"
                      />
                    </div>
                  </div>

                  {/* Bidirectional Total Value (KSH) Input */}
                  <div>
                    <div className="flex items-center justify-between mb-1">
                      <label className="text-xs text-slate-400">Total Value (KSH)</label>
                      <span className="text-[11px] font-mono text-slate-500 tabular-nums">
                        {side === 'buy'
                          ? `Avail: ${formatPrecisionKsh(account.kshBalance, pricePrecision, referencePrices, assetMaxPrecision)}`
                          : `Sellable: ${formatPrecisionQty(maxSellableShares, pricePrecision, assetMaxPrecision)} ${company.symbol}`}
                      </span>
                    </div>
                    <input
                      type="number"
                      step="any"
                      min="0"
                      placeholder="Enter total KSH to auto-calculate shares"
                      value={
                        totalInput ||
                        (orderNotionalKsh > 0
                          ? formatPrecisionInputString(orderNotionalKsh, pricePrecision, referencePrices, assetMaxPrecision)
                          : '')
                      }
                      onChange={(e) => handleTotalChange(e.target.value)}
                      className={`w-full px-3 py-2 bg-[#0B0F15] border rounded font-mono text-sm text-white focus:outline-none ${
                        exceedsBalance
                          ? 'border-rose-500/70 focus:border-rose-500'
                          : 'border-[#232B38] focus:border-amber-500'
                      }`}
                    />
                  </div>

                  {/* Trade Safety Breakdown */}
                  <div className="space-y-1 text-xs font-mono pt-2 border-t border-[#1E2633] tabular-nums">
                    <div className="flex items-center justify-between">
                      <span className="text-slate-400">Selected Price</span>
                      <span className="text-slate-200">
                        {formatPrecisionKsh(parsedPrice, pricePrecision, referencePrices, assetMaxPrecision)}
                      </span>
                    </div>
                    <div className="flex items-center justify-between">
                      <span className="text-slate-400">
                        {side === 'buy' ? 'Estimated Cost' : 'Gross Proceeds'}
                      </span>
                      <span className="text-slate-300">
                        {formatPrecisionKsh(
                          orderType === 'market' ? estBaseCostDec.toNumber() : orderNotionalKsh,
                          pricePrecision,
                          referencePrices,
                          assetMaxPrecision,
                        )}
                      </span>
                    </div>
                    <div className="flex items-center justify-between">
                      <span className="text-slate-400">Trading Fee (0.1%)</span>
                      <span className="text-amber-400">
                        {formatPrecisionKsh(estSpreadRevenueKsh, pricePrecision, referencePrices, assetMaxPrecision)}
                      </span>
                    </div>
                    <div className="flex items-center justify-between pt-1 border-t border-[#1E2633]/70">
                      <span className="text-slate-300 font-semibold">Final Amount</span>
                      <span className="text-white font-semibold">
                        {formatPrecisionKsh(estFinalAmountKsh, pricePrecision, referencePrices, assetMaxPrecision)}
                      </span>
                    </div>
                    {exceedsBalance && (
                      <div className="flex items-start gap-1.5 text-[11px] text-rose-400 bg-rose-500/10 border border-rose-500/30 rounded px-2 py-1.5 font-sans mt-1">
                        <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                        <span>
                          {side === 'buy'
                            ? `Order exceeds available balance (${formatPrecisionKsh(account.kshBalance, pricePrecision, referencePrices, assetMaxPrecision)}).`
                            : attemptsLockedSell
                              ? CREATOR_LOCK_REJECTION_MESSAGE
                              : `Order exceeds sellable shares (${formatPrecisionQty(maxSellableShares, pricePrecision, assetMaxPrecision)} ${company.symbol}).`}
                        </span>
                      </div>
                    )}
                    {!exceedsBalance && orderType === 'limit' && (
                      <div className="text-[11px] text-slate-500 pt-0.5 font-sans">
                        {limitCrossesSpot
                          ? 'Limit price crosses live AMM/DEX spread — executes immediately (unused KSH refunded).'
                          : 'Limit price rests on CLOB book — locks exact funds until filled or cancelled.'}
                      </div>
                    )}
                  </div>

                  <motion.button
                    type="submit"
                    whileTap={{ scale: 0.985 }}
                    disabled={
                      submitting ||
                      activeTradeLock ||
                      parsedQty <= 0 ||
                      parsedPrice <= 0 ||
                      exceedsBalance
                    }
                    className={`w-full py-2.5 px-4 rounded-md font-semibold text-sm transition-colors ${
                      side === 'buy'
                        ? 'bg-emerald-500 hover:bg-emerald-400 text-slate-950'
                        : 'bg-rose-500 hover:bg-rose-400 text-white'
                    } disabled:opacity-50`}
                  >
                    {submitting || activeTradeLock
                      ? 'Settling Balances...'
                      : exceedsBalance
                        ? side === 'buy'
                          ? 'Insufficient KSH Balance'
                          : attemptsLockedSell
                            ? 'Locked Creator Shares (Not Sellable)'
                            : `Insufficient Sellable ${company.symbol}`
                        : `Confirm ${side === 'buy' ? 'Buy' : 'Sell'} ${orderType === 'market' ? 'Market' : 'Limit'} Order`}
                  </motion.button>
                </motion.form>

                {/* Open Orders & XState Lifecycle */}
                <div className="lg:col-span-6 space-y-4">
                  <div className="bg-[#11161F]/95 border border-[#1E2633] rounded-lg p-4 flex flex-col">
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
                        <AnimatePresence initial={false}>
                          {myOpenOrders.map((ord) => (
                            <motion.div
                              key={ord.id}
                              initial={{ opacity: 0, x: -6 }}
                              animate={{ opacity: 1, x: 0 }}
                              exit={{ opacity: 0, x: 8 }}
                              transition={{ duration: 0.18 }}
                              className="flex items-center justify-between gap-2 p-2.5 rounded bg-[#0B0F15] border border-[#1E2633] text-xs font-mono"
                            >
                              <div>
                                <span
                                  className={
                                    ord.side === 'buy'
                                      ? 'text-emerald-400 font-semibold'
                                      : 'text-rose-400 font-semibold'
                                  }
                                >
                                  {ord.side.toUpperCase()}
                                </span>{' '}
                                <span className="text-slate-200">
                                  {formatPrecisionQty(ord.quantity, pricePrecision, assetMaxPrecision)} @{' '}
                                  {formatPrecisionPrice(ord.price, pricePrecision, referencePrices, assetMaxPrecision)}
                                </span>
                                <div className="text-[11px] text-slate-500 mt-0.5 tabular-nums">
                                  Filled {formatPrecisionQty(ord.filledQuantity, pricePrecision, assetMaxPrecision)} · Rem{' '}
                                  <span className="text-slate-300">
                                    {formatPrecisionQty(
                                      Math.max(0, new Decimal(ord.quantity).minus(ord.filledQuantity).toNumber()),
                                      pricePrecision,
                                      assetMaxPrecision,
                                    )}
                                  </span>{' '}
                                  · {ord.status}
                                </div>
                              </div>
                              <button
                                type="button"
                                onClick={() => {
                                  void tradingAudioEngine.unlockAudioContext();
                                  void cancelClobOrder(ord.id);
                                }}
                                title="Cancel & Release Locked Balance"
                                className="p-1.5 text-slate-400 hover:text-rose-400 rounded hover:bg-slate-800 transition-colors"
                              >
                                <X className="w-3.5 h-3.5" />
                              </button>
                            </motion.div>
                          ))}
                        </AnimatePresence>
                      </div>
                    )}
                  </div>

                  {/* Live XState Settlement & Event Bus Feed */}
                  <div className="bg-[#11161F]/95 border border-[#1E2633] rounded-lg p-4 space-y-2.5">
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
                          Execute a Market or Limit trade to verify atomic wallet, pool, and audio/FX sync events.
                        </div>
                      ) : (
                        symbolEvents.map((ev) => (
                          <div
                            key={ev.id}
                            className="text-[11px] font-mono flex items-center justify-between gap-2 text-slate-400"
                          >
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

            {/* Right Column: CLOB Orderbook, Depth Imbalance & Trade Tape */}
            <div
              className={`xl:col-span-4 space-y-4 ${
                mobilePanel === 'terminal' ? 'hidden xl:block' : 'block'
              }`}
            >
              {hybridBook && (
                <HybridOrderBook
                  book={hybridBook}
                  symbol={company.symbol}
                  vwap={analytics.recentVwap || spotPricing.dexReferencePrice}
                  lastTradedPrice={lastTradedPrice}
                  pricePrecision={pricePrecision}
                  referencePrices={referencePrices}
                  assetMaxPrecision={assetMaxPrecision}
                  spreadMode={spreadMode}
                  onSpreadModeChange={setSpreadMode}
                  selectedPrice={selectedBookTier?.price ?? null}
                  selectedSide={selectedBookTier?.side ?? null}
                  onSelectLevel={handleSelectBookLevel}
                  imbalanceBarRef={imbalanceBarRef}
                  containerRef={bookContainerRef}
                />
              )}

              {/* Recent Market Trades & Orderflow Summary */}
              <div className="bg-[#11161F]/95 border border-[#1E2633] rounded-lg p-4 space-y-3">
                <div className="flex items-center justify-between">
                  <h3 className="text-sm font-semibold text-white">Recent Market Trades</h3>
                  <span className="text-[11px] font-mono text-slate-400 tabular-nums">
                    Net Flow:{' '}
                    <span className={analytics.netFlowKsh >= 0 ? 'text-emerald-400' : 'text-rose-400'}>
                      {analytics.netFlowKsh >= 0 ? '+' : ''}
                      {formatCompactKsh(analytics.netFlowKsh)}
                    </span>
                  </span>
                </div>

                <div className="grid grid-cols-3 text-[11px] text-slate-500 font-mono pb-1.5 border-b border-[#1E2633]">
                  <span>Price</span>
                  <span className="text-right">Size</span>
                  <span className="text-right">Venue</span>
                </div>
                <div className="space-y-1 max-h-[210px] overflow-y-auto">
                  {symbolTrades.length === 0 ? (
                    <div className="text-xs text-slate-500 py-4 text-center">
                      No recent trades yet.
                    </div>
                  ) : (
                    <AnimatePresence initial={false}>
                      {symbolTrades.map((trd) => (
                        <motion.div
                          key={trd.id}
                          initial={{ opacity: 0, y: -4 }}
                          animate={{ opacity: 1, y: 0 }}
                          transition={{ duration: 0.16 }}
                          className="grid grid-cols-3 text-xs font-mono py-0.5 tabular-nums"
                        >
                          <span className={trd.side === 'buy' ? 'text-emerald-400 truncate' : 'text-rose-400 truncate'}>
                            {formatPrecisionPrice(trd.price, pricePrecision, referencePrices, assetMaxPrecision)}
                          </span>
                          <span className="text-right text-slate-200 truncate">
                            {formatPrecisionQty(trd.quantity, pricePrecision, assetMaxPrecision)}
                          </span>
                          <span className="text-right text-slate-500">{trd.executionType}</span>
                        </motion.div>
                      ))}
                    </AnimatePresence>
                  )}
                </div>

                {/* Portfolio Position Analytics (computed in Web Worker) */}
                <div className="pt-2.5 border-t border-[#1E2633] grid grid-cols-2 gap-2 text-[11px] font-mono tabular-nums">
                  <div>
                    <div className="text-slate-500">Position Value</div>
                    <div className="text-slate-200 font-semibold truncate">
                      {formatPrecisionKsh(portfolio.symbolMarketValueKsh, pricePrecision, referencePrices, assetMaxPrecision)}
                    </div>
                  </div>
                  <div className="text-right">
                    <div className="text-slate-500">Total Unrealized PnL</div>
                    <div
                      className={
                        portfolio.unrealizedPnlKsh >= 0
                          ? 'text-emerald-400 font-semibold truncate'
                          : 'text-rose-400 font-semibold truncate'
                      }
                    >
                      {portfolio.unrealizedPnlKsh >= 0 ? '+' : ''}
                      {formatPrecisionKsh(portfolio.unrealizedPnlKsh, pricePrecision, referencePrices, assetMaxPrecision)} ({formatPct(portfolio.unrealizedPnlPct)})
                    </div>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* Audio & Visual FX Settings Modal */}
      <AudioEffectsSettingsModal open={fxModalOpen} onClose={() => setFxModalOpen(false)} />
    </div>
  );
}
