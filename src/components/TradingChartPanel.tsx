import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import gsap from 'gsap';
import {
  CandlestickSeries,
  ColorType,
  createChart,
  CrosshairMode,
  HistogramSeries,
  LineSeries,
  type IChartApi,
  type ISeriesApi,
  type UTCTimestamp,
} from 'lightweight-charts';
import { Maximize2, Minimize2, Minus, Slash, Trash2, TrendingUp } from 'lucide-react';
import { applyTradeToCandleSeries, buildRealTimeCandlesFromTrades } from '../engines/candleGenerator';
import { ChartAnimationController } from '../engines/chartAnimationController';
import { computeTechnicalIndicators } from '../engines/indicatorsEngine';
import { buildIndexedOrderbook } from '../engines/orderbookSync';
import { tradingEventBus } from '../engines/tradingEventBus';
import type {
  ClobOrder,
  CompanyStock,
  NewTradeEvent,
  OhlcvCandle,
  PrecisionMode,
  TechnicalAnalysisSummary,
  Timeframe,
  TradeExecution,
} from '../types/exchange';
import {
  formatPrecisionKsh,
  formatPrecisionPrice,
  formatPrecisionQty,
  MAX_SUPPORTED_PRECISION,
  resolvePrecisionConfig,
} from '../utils/formatters';
import { ChartD3Overlay } from './ChartD3Overlay';
import { ChartTradeMarkersOverlay } from './ChartTradeMarkersOverlay';

type DrawingTool = 'cursor' | 'trendline' | 'horizontal' | 'fibonacci';

interface DrawnObject {
  id: string;
  tool: Exclude<DrawingTool, 'cursor'>;
  x1: number;
  y1: number;
  x2: number;
  y2: number;
}

interface TradingChartPanelProps {
  company: CompanyStock;
  timeframe: Timeframe;
  onTimeframeChange: (tf: Timeframe) => void;
  trades?: TradeExecution[];
  orders?: ClobOrder[];
  pricePrecision?: PrecisionMode;
  assetMaxPrecision?: number;
}

const TIMEFRAMES: Timeframe[] = ['1s', '1m', '5m', '15m', '1h', '1D'];

export function TradingChartPanel({
  company,
  timeframe,
  onTimeframeChange,
  trades = [],
  orders = [],
  pricePrecision = 'auto',
  assetMaxPrecision = MAX_SUPPORTED_PRECISION,
}: TradingChartPanelProps) {
  const chartContainerRef = useRef<HTMLDivElement | null>(null);
  const chartViewportRef = useRef<HTMLDivElement | null>(null);
  const chartRef = useRef<IChartApi | null>(null);

  const candleSeriesRef = useRef<ISeriesApi<'Candlestick'> | null>(null);
  const volumeSeriesRef = useRef<ISeriesApi<'Histogram'> | null>(null);
  const smaSeriesRef = useRef<ISeriesApi<'Line'> | null>(null);
  const emaSeriesRef = useRef<ISeriesApi<'Line'> | null>(null);
  const vwapSeriesRef = useRef<ISeriesApi<'Line'> | null>(null);
  const bbUpperRef = useRef<ISeriesApi<'Line'> | null>(null);
  const bbLowerRef = useRef<ISeriesApi<'Line'> | null>(null);

  const animationControllerRef = useRef<ChartAnimationController | null>(null);
  if (!animationControllerRef.current) {
    animationControllerRef.current = new ChartAnimationController();
  }

  const candlesRef = useRef<OhlcvCandle[]>([]);
  const liveTicksRef = useRef<NewTradeEvent[]>([]);
  const seenTradeIdsRef = useRef<Set<string>>(new Set());
  const latestTradesPropRef = useRef<TradeExecution[]>(trades);
  latestTradesPropRef.current = trades;
  const companyRef = useRef<CompanyStock>(company);
  companyRef.current = company;

  const [showSma, setShowSma] = useState(true);
  const [showEma, setShowEma] = useState(false);
  const [showBollinger, setShowBollinger] = useState(true);
  const [showVwap, setShowVwap] = useState(false);
  const [subPane, setSubPane] = useState<'none' | 'rsi' | 'macd'>('rsi');
  const [isFullscreen, setIsFullscreen] = useState(false);

  const [latestCandle, setLatestCandle] = useState<OhlcvCandle | null>(null);
  const [animatedPrice, setAnimatedPrice] = useState<number>(company.currentPrice);
  const [priceBounds, setPriceBounds] = useState<{ min: number; max: number }>({
    min: company.currentPrice * 0.96,
    max: company.currentPrice * 1.04,
  });
  const [summary, setSummary] = useState<TechnicalAnalysisSummary>(() =>
    computeTechnicalIndicators(
      buildRealTimeCandlesFromTrades({
        symbol: company.symbol,
        timeframe,
        currentPrice: company.currentPrice,
        prevPrice24h: company.prevPrice24h,
        trades,
      }),
    ).summary,
  );
  const [pulseEvent, setPulseEvent] = useState<{
    id: string;
    side: 'BUY' | 'SELL';
    isLarge: boolean;
  } | null>(null);

  // Interactive Chart Drawing State (Trendlines, Horizontal S/R, Fibonacci Retracement)
  const [activeTool, setActiveTool] = useState<DrawingTool>('cursor');
  const [drawings, setDrawings] = useState<DrawnObject[]>([]);
  const [draftDrawing, setDraftDrawing] = useState<DrawnObject | null>(null);

  // B+Tree & Heap-synchronized Orderbook Pressure + Heatmap Bands
  const indexedOrderbook = useMemo(
    () => buildIndexedOrderbook(company.symbol, orders),
    [company.symbol, orders],
  );

  const referenceValues = useMemo(() => {
    const vals: number[] = [company.currentPrice, company.prevPrice24h, animatedPrice];
    if (latestCandle) {
      vals.push(latestCandle.open, latestCandle.high, latestCandle.low, latestCandle.close);
    }
    for (let i = 0; i < trades.length && i < 20; i++) {
      if (trades[i].symbol === company.symbol) vals.push(trades[i].price);
    }
    for (let i = 0; i < orders.length && i < 20; i++) {
      if (orders[i].symbol === company.symbol) vals.push(orders[i].price);
    }
    return vals.filter((v) => Number.isFinite(v) && v > 0);
  }, [company.symbol, company.currentPrice, company.prevPrice24h, animatedPrice, latestCandle, trades, orders]);

  const resolvedPrecision = useMemo(
    () => resolvePrecisionConfig(pricePrecision, referenceValues, assetMaxPrecision),
    [pricePrecision, referenceValues, assetMaxPrecision],
  );

  const precisionRef = useRef({ pricePrecision, assetMaxPrecision, referenceValues });
  precisionRef.current = { pricePrecision, assetMaxPrecision, referenceValues };

  const syncPriceBoundsFromCandles = useCallback((list: OhlcvCandle[]) => {
    if (list.length === 0) return;
    const windowCandles = list.slice(-48);
    let min = Infinity;
    let max = -Infinity;
    for (let i = 0; i < windowCandles.length; i++) {
      if (windowCandles[i].low < min) min = windowCandles[i].low;
      if (windowCandles[i].high > max) max = windowCandles[i].high;
    }
    if (Number.isFinite(min) && Number.isFinite(max)) {
      const pad = Math.max(Math.max(1e-12, Math.abs(min) * 0.02), (max - min) * 0.12);
      setPriceBounds({ min: Math.max(0, min - pad), max: max + pad });
    }
  }, []);

  const applyRealTimeTrade = useCallback(
    (tradeEvent: NewTradeEvent) => {
      const candleSeries = candleSeriesRef.current;
      const volumeSeries = volumeSeriesRef.current;
      const controller = animationControllerRef.current;
      if (!candleSeries || !volumeSeries || !controller) return;

      if (candlesRef.current.length === 0) {
        candlesRef.current = buildRealTimeCandlesFromTrades({
          symbol: companyRef.current.symbol,
          timeframe,
          currentPrice: companyRef.current.currentPrice,
          prevPrice24h: companyRef.current.prevPrice24h,
          trades: latestTradesPropRef.current,
          liveTicks: liveTicksRef.current,
        });
      }

      const mutation = applyTradeToCandleSeries(candlesRef.current, tradeEvent, timeframe);
      candlesRef.current = mutation.candles;
      setLatestCandle(mutation.updatedCandle);
      syncPriceBoundsFromCandles(mutation.candles);

      const nextInd = computeTechnicalIndicators(mutation.candles);
      setSummary(nextInd.summary);

      // Update technical overlay tail points incrementally without full teardown
      const lastSma = nextInd.sma20[nextInd.sma20.length - 1];
      if (smaSeriesRef.current && lastSma) {
        smaSeriesRef.current.update({ time: lastSma.time as UTCTimestamp, value: lastSma.value });
      }
      const lastEma = nextInd.ema12[nextInd.ema12.length - 1];
      if (emaSeriesRef.current && lastEma) {
        emaSeriesRef.current.update({ time: lastEma.time as UTCTimestamp, value: lastEma.value });
      }
      const lastVwap = nextInd.vwap[nextInd.vwap.length - 1];
      if (vwapSeriesRef.current && lastVwap) {
        vwapSeriesRef.current.update({ time: lastVwap.time as UTCTimestamp, value: lastVwap.value });
      }
      const lastBbUp = nextInd.bbUpper[nextInd.bbUpper.length - 1];
      const lastBbLow = nextInd.bbLower[nextInd.bbLower.length - 1];
      if (bbUpperRef.current && lastBbUp) {
        bbUpperRef.current.update({ time: lastBbUp.time as UTCTimestamp, value: lastBbUp.value });
      }
      if (bbLowerRef.current && lastBbLow) {
        bbLowerRef.current.update({ time: lastBbLow.time as UTCTimestamp, value: lastBbLow.value });
      }

      const totalKsh = tradeEvent.totalKsh ?? tradeEvent.price * tradeEvent.quantity;
      const isLargeOrder = totalKsh >= 50_000;

      controller.animateCandleUpdate({
        candleSeries,
        volumeSeries,
        targetCandle: mutation.updatedCandle,
        isNewCandle: mutation.isNewCandle,
        side: tradeEvent.side,
        isLargeOrder,
        onPriceFrame: (px) => setAnimatedPrice(px),
        onNewCandleBorn: (bornSide) => {
          const vp = chartViewportRef.current;
          const reducedMotion =
            typeof window !== 'undefined' &&
            window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
          if (vp && !reducedMotion) {
            gsap.fromTo(
              vp,
              {
                boxShadow:
                  bornSide === 'BUY'
                    ? 'inset 0 0 0 1px rgba(16, 185, 129, 0.5)'
                    : 'inset 0 0 0 1px rgba(244, 63, 94, 0.5)',
              },
              {
                boxShadow: 'inset 0 0 0 1px rgba(30, 38, 51, 0)',
                duration: 0.65,
                ease: 'power2.out',
              },
            );
          }
        },
        onVolumePulse: (pulseSide, large) => {
          setPulseEvent({
            id: `pulse-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
            side: pulseSide,
            isLarge: large,
          });
        },
      });
    },
    [timeframe, syncPriceBoundsFromCandles],
  );

  // Persistent TradingView Lightweight Chart Lifecycle (never tears down on live trades/price ticks)
  useEffect(() => {
    const container = chartContainerRef.current;
    if (!container) return;

    const initialCandles = buildRealTimeCandlesFromTrades({
      symbol: companyRef.current.symbol,
      timeframe,
      currentPrice: companyRef.current.currentPrice,
      prevPrice24h: companyRef.current.prevPrice24h,
      trades: latestTradesPropRef.current,
      liveTicks: liveTicksRef.current,
      baselineCount: 96,
    });

    // Seed known trade IDs for this symbol so we only animate truly incoming trades
    const initialIds = new Set<string>();
    for (const trd of latestTradesPropRef.current) {
      if (trd.symbol === companyRef.current.symbol) {
        initialIds.add(trd.id);
      }
    }
    seenTradeIdsRef.current = initialIds;

    candlesRef.current = initialCandles;
    const ind = computeTechnicalIndicators(initialCandles);
    const tail = initialCandles[initialCandles.length - 1] ?? null;
    setLatestCandle(tail);
    setAnimatedPrice(tail?.close ?? companyRef.current.currentPrice);
    setSummary(ind.summary);
    syncPriceBoundsFromCandles(initialCandles);

    const chart = createChart(container, {
      layout: {
        background: { type: ColorType.Solid, color: '#0B0F15' },
        textColor: '#8B949E',
        fontFamily: "'JetBrains Mono', monospace",
        fontSize: 11,
      },
      grid: {
        vertLines: { color: '#161D27' },
        horzLines: { color: '#161D27' },
      },
      crosshair: {
        mode: CrosshairMode.Normal,
        vertLine: { color: '#475569', labelBackgroundColor: '#1E293B' },
        horzLine: { color: '#475569', labelBackgroundColor: '#1E293B' },
      },
      rightPriceScale: {
        borderColor: '#1E2633',
      },
      timeScale: {
        borderColor: '#1E2633',
        timeVisible: true,
        secondsVisible: timeframe === '1s',
      },
      localization: {
        priceFormatter: (price: number) =>
          formatPrecisionPrice(
            price,
            precisionRef.current.pricePrecision,
            precisionRef.current.referenceValues,
            precisionRef.current.assetMaxPrecision,
          ),
      },
      width: container.clientWidth,
      height: isFullscreen ? 500 : 380,
    });

    chartRef.current = chart;

    const initDecimals = resolvePrecisionConfig(
      precisionRef.current.pricePrecision,
      initialCandles.flatMap((c) => [c.open, c.high, c.low, c.close]),
      precisionRef.current.assetMaxPrecision,
    ).resolvedDecimals;
    const initPriceFormat = {
      type: 'price' as const,
      precision: initDecimals,
      minMove: Math.max(1e-12, Math.pow(10, -initDecimals)),
    };

    const candleSeries = chart.addSeries(CandlestickSeries, {
      upColor: '#10B981',
      downColor: '#EF4444',
      borderVisible: false,
      wickUpColor: '#10B981',
      wickDownColor: '#EF4444',
      priceFormat: initPriceFormat,
    });
    candleSeriesRef.current = candleSeries;

    candleSeries.setData(
      initialCandles.map((c) => ({
        time: c.time as UTCTimestamp,
        open: c.open,
        high: c.high,
        low: c.low,
        close: c.close,
      })),
    );

    const volumeSeries = chart.addSeries(HistogramSeries, {
      priceFormat: { type: 'volume' },
      priceScaleId: '',
    });
    volumeSeriesRef.current = volumeSeries;
    volumeSeries.priceScale().applyOptions({
      scaleMargins: { top: 0.82, bottom: 0 },
    });
    volumeSeries.setData(
      initialCandles.map((c) => ({
        time: c.time as UTCTimestamp,
        value: c.volume,
        color: c.close >= c.open ? 'rgba(16, 185, 129, 0.30)' : 'rgba(239, 68, 68, 0.30)',
      })),
    );

    if (showSma) {
      const smaSeries = chart.addSeries(LineSeries, {
        color: '#F59E0B',
        lineWidth: 1,
        priceLineVisible: false,
      });
      smaSeriesRef.current = smaSeries;
      smaSeries.setData(ind.sma20.map((p) => ({ time: p.time as UTCTimestamp, value: p.value })));
    } else {
      smaSeriesRef.current = null;
    }

    if (showEma) {
      const emaSeries = chart.addSeries(LineSeries, {
        color: '#38BDF8',
        lineWidth: 1,
        priceLineVisible: false,
      });
      emaSeriesRef.current = emaSeries;
      emaSeries.setData(ind.ema12.map((p) => ({ time: p.time as UTCTimestamp, value: p.value })));
    } else {
      emaSeriesRef.current = null;
    }

    if (showVwap) {
      const vwapSeries = chart.addSeries(LineSeries, {
        color: '#C084FC',
        lineWidth: 1,
        priceLineVisible: false,
      });
      vwapSeriesRef.current = vwapSeries;
      vwapSeries.setData(ind.vwap.map((p) => ({ time: p.time as UTCTimestamp, value: p.value })));
    } else {
      vwapSeriesRef.current = null;
    }

    if (showBollinger) {
      const bbUp = chart.addSeries(LineSeries, {
        color: 'rgba(148, 163, 184, 0.45)',
        lineWidth: 1,
        lineStyle: 2,
        priceLineVisible: false,
      });
      const bbLow = chart.addSeries(LineSeries, {
        color: 'rgba(148, 163, 184, 0.45)',
        lineWidth: 1,
        lineStyle: 2,
        priceLineVisible: false,
      });
      bbUpperRef.current = bbUp;
      bbLowerRef.current = bbLow;
      bbUp.setData(ind.bbUpper.map((p) => ({ time: p.time as UTCTimestamp, value: p.value })));
      bbLow.setData(ind.bbLower.map((p) => ({ time: p.time as UTCTimestamp, value: p.value })));
    } else {
      bbUpperRef.current = null;
      bbLowerRef.current = null;
    }

    animationControllerRef.current?.seedCurrentCandle(tail);
    chart.timeScale().fitContent();

    const observer = new ResizeObserver(() => {
      if (container && chartRef.current) {
        chartRef.current.applyOptions({ width: container.clientWidth });
      }
    });
    observer.observe(container);

    return () => {
      observer.disconnect();
      animationControllerRef.current?.kill();
      chart.remove();
      chartRef.current = null;
      candleSeriesRef.current = null;
      volumeSeriesRef.current = null;
      smaSeriesRef.current = null;
      emaSeriesRef.current = null;
      vwapSeriesRef.current = null;
      bbUpperRef.current = null;
      bbLowerRef.current = null;
    };
  }, [
    company.symbol,
    timeframe,
    isFullscreen,
    showSma,
    showEma,
    showBollinger,
    showVwap,
    syncPriceBoundsFromCandles,
  ]);

  // Apply precision updates live to chart scale, crosshair, and overlays without tearing down the chart
  useEffect(() => {
    const chart = chartRef.current;
    if (!chart) return;

    const decimals = Math.max(2, Math.min(MAX_SUPPORTED_PRECISION, resolvedPrecision.resolvedDecimals));
    const minMove = Math.max(1e-12, Math.pow(10, -decimals));
    const priceFormat = {
      type: 'price' as const,
      precision: decimals,
      minMove,
    };

    chart.applyOptions({
      localization: {
        priceFormatter: (price: number) =>
          formatPrecisionPrice(
            price,
            precisionRef.current.pricePrecision,
            precisionRef.current.referenceValues,
            precisionRef.current.assetMaxPrecision,
          ),
      },
    });
    candleSeriesRef.current?.applyOptions({ priceFormat });
    smaSeriesRef.current?.applyOptions({ priceFormat });
    emaSeriesRef.current?.applyOptions({ priceFormat });
    vwapSeriesRef.current?.applyOptions({ priceFormat });
    bbUpperRef.current?.applyOptions({ priceFormat });
    bbLowerRef.current?.applyOptions({ priceFormat });
  }, [pricePrecision, resolvedPrecision.resolvedDecimals, assetMaxPrecision]);

  // Real-time NEW_TRADE event stream subscription
  useEffect(() => {
    const unsub = tradingEventBus.subscribe((ev) => {
      if (ev.topic !== 'NEW_TRADE' || ev.symbol !== company.symbol) return;
      const p = ev.payload ?? {};
      const tradeObj = (p.trade as NewTradeEvent | undefined) ?? undefined;
      const price = Number(tradeObj?.price ?? p.price ?? 0);
      const quantity = Number(tradeObj?.quantity ?? p.quantity ?? 0);
      if (!Number.isFinite(price) || price <= 0 || !Number.isFinite(quantity) || quantity <= 0) {
        return;
      }

      const tradeId = String(tradeObj?.tradeId ?? p.tradeId ?? ev.id);
      if (seenTradeIdsRef.current.has(tradeId)) return;
      seenTradeIdsRef.current.add(tradeId);

      const sideRaw = String(tradeObj?.side ?? p.side ?? 'BUY').toUpperCase();
      const normalized: NewTradeEvent = {
        event: 'NEW_TRADE',
        symbol: company.symbol,
        price,
        quantity,
        side: sideRaw === 'SELL' ? 'SELL' : 'BUY',
        timestamp: Number(tradeObj?.timestamp ?? p.timestamp ?? Date.now()),
        source: tradeObj?.source,
        totalKsh: Number(tradeObj?.totalKsh ?? p.totalKsh ?? price * quantity),
        tradeId,
      };

      liveTicksRef.current = [...liveTicksRef.current.slice(-240), normalized];
      applyRealTimeTrade(normalized);
    });
    return unsub;
  }, [company.symbol, timeframe, applyRealTimeTrade]);

  // Sync incoming counterparty trades from Firestore snapshots cleanly into live candles
  useEffect(() => {
    const incomingForSymbol = trades
      .filter((t) => t.symbol === company.symbol && !seenTradeIdsRef.current.has(t.id))
      .sort((a, b) => (Date.parse(a.createdAt) || 0) - (Date.parse(b.createdAt) || 0));

    if (incomingForSymbol.length === 0) return;

    for (const trd of incomingForSymbol) {
      seenTradeIdsRef.current.add(trd.id);
      const tradeEvent: NewTradeEvent = {
        event: 'NEW_TRADE',
        symbol: trd.symbol,
        price: trd.price,
        quantity: trd.quantity,
        side: trd.side === 'sell' ? 'SELL' : 'BUY',
        timestamp: Date.parse(trd.createdAt) || Date.now(),
        source: trd.executionType === 'AMM' ? 'liquidity' : 'matching',
        totalKsh: trd.totalKsh,
        tradeId: trd.id,
      };
      liveTicksRef.current = [...liveTicksRef.current.slice(-240), tradeEvent];
      applyRealTimeTrade(tradeEvent);
    }
  }, [trades, company.symbol, applyRealTimeTrade]);

  // Keep candle close synchronized if liquidity pool deposit/withdrawal updates spot price directly
  useEffect(() => {
    const tail = candlesRef.current[candlesRef.current.length - 1];
    if (!tail || company.currentPrice <= 0) return;
    if (Math.abs(tail.close - company.currentPrice) <= 1e-12) return;

    const syntheticTick: NewTradeEvent = {
      event: 'NEW_TRADE',
      symbol: company.symbol,
      price: company.currentPrice,
      quantity: 1e-8,
      side: company.currentPrice >= tail.close ? 'BUY' : 'SELL',
      timestamp: Date.now(),
      source: 'liquidity',
      totalKsh: 0,
    };
    applyRealTimeTrade(syntheticTick);
  }, [company.currentPrice, company.symbol, applyRealTimeTrade]);

  // SVG Drawing Overlay pointer handlers
  const handlePointerDown = (e: React.PointerEvent<SVGSVGElement>) => {
    if (activeTool === 'cursor') return;
    const rect = e.currentTarget.getBoundingClientRect();
    const x = e.clientX - rect.left;
    const y = e.clientY - rect.top;
    setDraftDrawing({
      id: `draw-${Date.now()}`,
      tool: activeTool,
      x1: x,
      y1: y,
      x2: x,
      y2: y,
    });
  };

  const handlePointerMove = (e: React.PointerEvent<SVGSVGElement>) => {
    if (!draftDrawing) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const x = e.clientX - rect.left;
    const y = e.clientY - rect.top;
    setDraftDrawing({
      ...draftDrawing,
      x2: x,
      y2: draftDrawing.tool === 'horizontal' ? draftDrawing.y1 : y,
    });
  };

  const handlePointerUp = () => {
    if (!draftDrawing) return;
    if (Math.abs(draftDrawing.x2 - draftDrawing.x1) > 6 || Math.abs(draftDrawing.y2 - draftDrawing.y1) > 6) {
      setDrawings((prev) => [...prev, draftDrawing]);
    }
    setDraftDrawing(null);
  };

  const renderDrawing = (d: DrawnObject) => {
    if (d.tool === 'trendline') {
      return (
        <g key={d.id}>
          <line x1={d.x1} y1={d.y1} x2={d.x2} y2={d.y2} stroke="#F59E0B" strokeWidth={1.75} />
          <circle cx={d.x1} cy={d.y1} r={3.5} fill="#F59E0B" />
          <circle cx={d.x2} cy={d.y2} r={3.5} fill="#F59E0B" />
        </g>
      );
    }
    if (d.tool === 'horizontal') {
      return (
        <g key={d.id}>
          <line x1={0} y1={d.y1} x2="100%" y2={d.y1} stroke="#38BDF8" strokeWidth={1.5} strokeDasharray="5 4" />
        </g>
      );
    }
    const levels = [0, 0.236, 0.382, 0.5, 0.618, 1];
    const minX = Math.min(d.x1, d.x2);
    const maxX = Math.max(d.x1, d.x2);
    return (
      <g key={d.id}>
        {levels.map((lvl) => {
          const y = d.y1 + (d.y2 - d.y1) * lvl;
          return (
            <g key={lvl}>
              <line x1={minX} y1={y} x2={maxX} y2={y} stroke="#10B981" strokeWidth={1.2} strokeDasharray="3 3" />
              <text x={minX + 4} y={y - 3} fill="#94A3B8" fontSize={10} fontFamily="JetBrains Mono">
                {(lvl * 100).toFixed(1)}%
              </text>
            </g>
          );
        })}
      </g>
    );
  };

  return (
    <div
      className={`bg-[#11161F] border border-[#1E2633] rounded-lg flex flex-col ${
        isFullscreen ? 'fixed inset-4 z-50 shadow-2xl' : ''
      }`}
    >
      {/* Chart Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-2.5 border-b border-[#1E2633]">
        <div className="flex items-center gap-1.5">
          {TIMEFRAMES.map((tf) => (
            <button
              key={tf}
              type="button"
              onClick={() => onTimeframeChange(tf)}
              className={`px-2.5 py-1 text-xs font-mono rounded transition-colors whitespace-nowrap shrink-0 ${
                timeframe === tf
                  ? 'bg-amber-500/20 text-amber-300 border border-amber-500/40'
                  : 'text-slate-400 hover:text-slate-200 hover:bg-slate-800/60'
              }`}
            >
              {tf}
            </button>
          ))}
        </div>

        {/* Indicators */}
        <div className="flex flex-wrap items-center gap-1.5 text-xs">
          {[
            { label: 'SMA 20', active: showSma, toggle: () => setShowSma((v) => !v) },
            { label: 'EMA 12', active: showEma, toggle: () => setShowEma((v) => !v) },
            { label: 'BB 20', active: showBollinger, toggle: () => setShowBollinger((v) => !v) },
            { label: 'VWAP', active: showVwap, toggle: () => setShowVwap((v) => !v) },
          ].map((ind) => (
            <button
              key={ind.label}
              type="button"
              onClick={ind.toggle}
              className={`px-2 py-1 rounded font-mono transition-colors whitespace-nowrap shrink-0 ${
                ind.active
                  ? 'bg-slate-800 text-slate-100 border border-slate-700'
                  : 'text-slate-500 hover:text-slate-300'
              }`}
            >
              {ind.label}
            </button>
          ))}

          <span className="text-slate-700 px-1">|</span>

          {(['rsi', 'macd', 'none'] as const).map((pane) => (
            <button
              key={pane}
              type="button"
              onClick={() => setSubPane(pane)}
              className={`px-2 py-1 rounded font-mono uppercase transition-colors whitespace-nowrap shrink-0 ${
                subPane === pane
                  ? 'bg-slate-800 text-emerald-300 border border-slate-700'
                  : 'text-slate-500 hover:text-slate-300'
              }`}
            >
              {pane === 'none' ? 'Hide Osc' : pane}
            </button>
          ))}
        </div>

        {/* Drawing Tools + Fullscreen */}
        <div className="flex items-center gap-1">
          <button
            type="button"
            title="Trendline Tool"
            onClick={() => setActiveTool((t) => (t === 'trendline' ? 'cursor' : 'trendline'))}
            className={`p-1.5 rounded transition-colors ${
              activeTool === 'trendline' ? 'bg-amber-500/20 text-amber-300' : 'text-slate-400 hover:text-slate-200'
            }`}
          >
            <Slash className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            title="Horizontal Support/Resistance"
            onClick={() => setActiveTool((t) => (t === 'horizontal' ? 'cursor' : 'horizontal'))}
            className={`p-1.5 rounded transition-colors ${
              activeTool === 'horizontal' ? 'bg-sky-500/20 text-sky-300' : 'text-slate-400 hover:text-slate-200'
            }`}
          >
            <Minus className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            title="Fibonacci Retracement"
            onClick={() => setActiveTool((t) => (t === 'fibonacci' ? 'cursor' : 'fibonacci'))}
            className={`p-1.5 rounded transition-colors ${
              activeTool === 'fibonacci' ? 'bg-emerald-500/20 text-emerald-300' : 'text-slate-400 hover:text-slate-200'
            }`}
          >
            <TrendingUp className="w-3.5 h-3.5" />
          </button>
          {drawings.length > 0 && (
            <button
              type="button"
              title="Clear Drawings"
              onClick={() => setDrawings([])}
              className="p-1.5 rounded text-slate-400 hover:text-rose-400 transition-colors"
            >
              <Trash2 className="w-3.5 h-3.5" />
            </button>
          )}
          <button
            type="button"
            title="Toggle Fullscreen Chart"
            onClick={() => setIsFullscreen((f) => !f)}
            className="p-1.5 rounded text-slate-400 hover:text-slate-200 transition-colors"
          >
            {isFullscreen ? <Minimize2 className="w-3.5 h-3.5" /> : <Maximize2 className="w-3.5 h-3.5" />}
          </button>
        </div>
      </div>

      {/* Real-Time Animated OHLCV Readout Strip */}
      {latestCandle && (
        <div className="flex flex-wrap items-center gap-4 px-4 py-1.5 text-xs font-mono tabular-nums text-slate-400 border-b border-[#1E2633]/60 bg-[#0D1117]">
          <span>O {formatPrecisionPrice(latestCandle.open, pricePrecision, referenceValues, assetMaxPrecision)}</span>
          <span>H {formatPrecisionPrice(latestCandle.high, pricePrecision, referenceValues, assetMaxPrecision)}</span>
          <span>L {formatPrecisionPrice(latestCandle.low, pricePrecision, referenceValues, assetMaxPrecision)}</span>
          <span className={animatedPrice >= latestCandle.open ? 'text-emerald-400 font-semibold' : 'text-rose-400 font-semibold'}>
            C {formatPrecisionPrice(animatedPrice, pricePrecision, referenceValues, assetMaxPrecision)}
          </span>
          <span>Vol {formatPrecisionQty(latestCandle.volume, pricePrecision, assetMaxPrecision)}</span>
          <span
            className={`ml-auto ${
              indexedOrderbook.dominance === 'buyer'
                ? 'text-emerald-400'
                : indexedOrderbook.dominance === 'seller'
                  ? 'text-rose-400'
                  : 'text-slate-400'
            }`}
          >
            {indexedOrderbook.dominance === 'buyer'
              ? `Buyers ${indexedOrderbook.buyPressurePct.toFixed(0)}%`
              : indexedOrderbook.dominance === 'seller'
                ? `Sellers ${indexedOrderbook.sellPressurePct.toFixed(0)}%`
                : 'Balanced Book'}
          </span>
          {activeTool !== 'cursor' && (
            <span className="text-amber-400">
              Drawing active: drag on chart ({activeTool})
            </span>
          )}
        </div>
      )}

      {/* Main Candlestick Viewport + D3 Heatmap + Canvas Sparks/Framer Markers + Drawing Canvas */}
      <div ref={chartViewportRef} className="relative w-full overflow-hidden">
        <div ref={chartContainerRef} className="w-full" />

        <ChartD3Overlay
          heatmapBands={indexedOrderbook.heatmapBands}
          minPrice={priceBounds.min}
          maxPrice={priceBounds.max}
          buyPressurePct={indexedOrderbook.buyPressurePct}
          sellPressurePct={indexedOrderbook.sellPressurePct}
          dominance={indexedOrderbook.dominance}
        />

        <ChartTradeMarkersOverlay
          symbol={company.symbol}
          latestCandleBullish={latestCandle ? latestCandle.close >= latestCandle.open : true}
          pulseEvent={pulseEvent}
          pricePrecision={pricePrecision}
          referenceValues={referenceValues}
          assetMaxPrecision={assetMaxPrecision}
        />

        <svg
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={handlePointerUp}
          className={`absolute inset-0 z-30 w-full h-full ${
            activeTool === 'cursor' ? 'pointer-events-none' : 'cursor-crosshair pointer-events-auto'
          }`}
        >
          {drawings.map(renderDrawing)}
          {draftDrawing && renderDrawing(draftDrawing)}
        </svg>
      </div>

      {/* Oscillator Sub-pane (RSI 14 or MACD) */}
      {subPane !== 'none' && (
        <div className="px-4 py-2.5 border-t border-[#1E2633] bg-[#0D1117] flex items-center justify-between gap-4 text-xs font-mono tabular-nums">
          {subPane === 'rsi' ? (
            <>
              <div className="flex items-center gap-3">
                <span className="text-slate-400">RSI (14)</span>
                <span
                  className={
                    summary.rsi14 >= 70
                      ? 'text-rose-400 font-semibold'
                      : summary.rsi14 <= 30
                        ? 'text-emerald-400 font-semibold'
                        : 'text-slate-200 font-semibold'
                  }
                >
                  {summary.rsi14}
                </span>
                <span className="text-slate-500">
                  {summary.rsi14 >= 70 ? 'Overbought Zone' : summary.rsi14 <= 30 ? 'Oversold Zone' : 'Neutral Momentum'}
                </span>
              </div>
              <div className="w-48 h-2 bg-slate-800 rounded overflow-hidden">
                <div
                  className={`h-full ${summary.rsi14 >= 70 ? 'bg-rose-500' : summary.rsi14 <= 30 ? 'bg-emerald-500' : 'bg-amber-400'}`}
                  style={{ width: `${Math.min(100, Math.max(4, summary.rsi14))}%` }}
                />
              </div>
            </>
          ) : (
            <div className="flex flex-wrap items-center gap-5">
              <span className="text-slate-400">MACD (12, 26, 9)</span>
              <span className={summary.macdHistogram >= 0 ? 'text-emerald-400' : 'text-rose-400'}>
                Histogram: {summary.macdHistogram >= 0 ? '+' : ''}
                {summary.macdHistogram}
              </span>
              <span className="text-slate-400">
                ATR (14): {formatPrecisionPrice(summary.atr14, pricePrecision, referenceValues, assetMaxPrecision)}
              </span>
              <span className="text-slate-400">
                VWAP: {formatPrecisionKsh(summary.vwap, pricePrecision, referenceValues, assetMaxPrecision)}
              </span>
            </div>
          )}
        </div>
      )}

      {/* Market Analysis Strip */}
      <div className="px-4 py-3 border-t border-[#1E2633] bg-[#0B0F15] grid grid-cols-2 sm:grid-cols-4 gap-4 text-xs tabular-nums">
        <div>
          <div className="text-slate-500">Market Regime</div>
          <div
            className={`font-semibold mt-0.5 ${
              summary.regime.includes('Bullish') || summary.regime.includes('Breakout')
                ? 'text-emerald-400'
                : summary.regime.includes('Bearish')
                  ? 'text-rose-400'
                  : 'text-amber-300'
            }`}
          >
            {summary.regime} ({summary.confidence}%)
          </div>
        </div>
        <div>
          <div className="text-slate-500">Regression Target</div>
          <div className="font-mono font-semibold text-slate-100 mt-0.5">
            {formatPrecisionKsh(summary.predictedNextPrice, pricePrecision, referenceValues, assetMaxPrecision)}
          </div>
        </div>
        <div>
          <div className="text-slate-500">Support Floor</div>
          <div className="font-mono text-emerald-400 mt-0.5">
            {formatPrecisionKsh(summary.supportLevel, pricePrecision, referenceValues, assetMaxPrecision)}
          </div>
        </div>
        <div>
          <div className="text-slate-500">Resistance Ceiling</div>
          <div className="font-mono text-rose-400 mt-0.5">
            {formatPrecisionKsh(summary.resistanceLevel, pricePrecision, referenceValues, assetMaxPrecision)}
          </div>
        </div>
      </div>
    </div>
  );
}
