import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  CandlestickSeries,
  ColorType,
  createChart,
  CrosshairMode,
  HistogramSeries,
  LineSeries,
  type IChartApi,
  type UTCTimestamp,
} from 'lightweight-charts';
import { Maximize2, Minimize2, Minus, Slash, Trash2, TrendingUp } from 'lucide-react';
import { computeTechnicalIndicators, generateMarketCandles } from '../engines/indicatorsEngine';
import type { CompanyStock, Timeframe } from '../types/exchange';
import { formatKsh } from '../utils/formatters';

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
}

const TIMEFRAMES: Timeframe[] = ['1m', '5m', '15m', '1h', '4h', '1D'];

export function TradingChartPanel({
  company,
  timeframe,
  onTimeframeChange,
}: TradingChartPanelProps) {
  const chartContainerRef = useRef<HTMLDivElement | null>(null);
  const chartRef = useRef<IChartApi | null>(null);

  const [showSma, setShowSma] = useState(true);
  const [showEma, setShowEma] = useState(false);
  const [showBollinger, setShowBollinger] = useState(true);
  const [showVwap, setShowVwap] = useState(false);
  const [subPane, setSubPane] = useState<'none' | 'rsi' | 'macd'>('rsi');
  const [isFullscreen, setIsFullscreen] = useState(false);

  // Interactive Chart Drawing State (Trendlines, Horizontal S/R, Fibonacci Retracement)
  const [activeTool, setActiveTool] = useState<DrawingTool>('cursor');
  const [drawings, setDrawings] = useState<DrawnObject[]>([]);
  const [draftDrawing, setDraftDrawing] = useState<DrawnObject | null>(null);

  const candles = useMemo(
    () => generateMarketCandles(company.symbol, company.currentPrice, company.prevPrice24h, timeframe, 120),
    [company.symbol, company.currentPrice, company.prevPrice24h, timeframe],
  );

  const indicators = useMemo(() => computeTechnicalIndicators(candles), [candles]);
  const latestCandle = candles[candles.length - 1];

  useEffect(() => {
    const container = chartContainerRef.current;
    if (!container) return;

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
        secondsVisible: false,
      },
      width: container.clientWidth,
      height: isFullscreen ? 500 : 380,
    });

    chartRef.current = chart;

    const candleSeries = chart.addSeries(CandlestickSeries, {
      upColor: '#10B981',
      downColor: '#EF4444',
      borderVisible: false,
      wickUpColor: '#10B981',
      wickDownColor: '#EF4444',
    });

    candleSeries.setData(
      candles.map((c) => ({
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
    volumeSeries.priceScale().applyOptions({
      scaleMargins: { top: 0.82, bottom: 0 },
    });
    volumeSeries.setData(
      candles.map((c) => ({
        time: c.time as UTCTimestamp,
        value: c.volume,
        color: c.close >= c.open ? 'rgba(16, 185, 129, 0.28)' : 'rgba(239, 68, 68, 0.28)',
      })),
    );

    if (showSma) {
      const smaSeries = chart.addSeries(LineSeries, {
        color: '#F59E0B',
        lineWidth: 1,
        priceLineVisible: false,
      });
      smaSeries.setData(indicators.sma20.map((p) => ({ time: p.time as UTCTimestamp, value: p.value })));
    }

    if (showEma) {
      const emaSeries = chart.addSeries(LineSeries, {
        color: '#38BDF8',
        lineWidth: 1,
        priceLineVisible: false,
      });
      emaSeries.setData(indicators.ema12.map((p) => ({ time: p.time as UTCTimestamp, value: p.value })));
    }

    if (showVwap) {
      const vwapSeries = chart.addSeries(LineSeries, {
        color: '#C084FC',
        lineWidth: 1,
        priceLineVisible: false,
      });
      vwapSeries.setData(indicators.vwap.map((p) => ({ time: p.time as UTCTimestamp, value: p.value })));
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
      bbUp.setData(indicators.bbUpper.map((p) => ({ time: p.time as UTCTimestamp, value: p.value })));
      bbLow.setData(indicators.bbLower.map((p) => ({ time: p.time as UTCTimestamp, value: p.value })));
    }

    chart.timeScale().fitContent();

    const observer = new ResizeObserver(() => {
      if (container && chartRef.current) {
        chartRef.current.applyOptions({ width: container.clientWidth });
      }
    });
    observer.observe(container);

    return () => {
      observer.disconnect();
      chart.remove();
      chartRef.current = null;
    };
  }, [candles, indicators, showSma, showEma, showBollinger, showVwap, isFullscreen]);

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
    setDraftDrawing({ ...draftDrawing, x2: x, y2: draftDrawing.tool === 'horizontal' ? draftDrawing.y1 : y });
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
    // Fibonacci Retracement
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

  const { summary } = indicators;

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

      {/* OHLCV Readout Strip */}
      {latestCandle && (
        <div className="flex flex-wrap items-center gap-4 px-4 py-1.5 text-xs font-mono text-slate-400 border-b border-[#1E2633]/60 bg-[#0D1117]">
          <span>O {latestCandle.open.toFixed(2)}</span>
          <span>H {latestCandle.high.toFixed(2)}</span>
          <span>L {latestCandle.low.toFixed(2)}</span>
          <span className={latestCandle.close >= latestCandle.open ? 'text-emerald-400' : 'text-rose-400'}>
            C {latestCandle.close.toFixed(2)}
          </span>
          <span>Vol {latestCandle.volume.toLocaleString()}</span>
          {activeTool !== 'cursor' && (
            <span className="text-amber-400 ml-auto">
              Drawing active: drag on chart ({activeTool})
            </span>
          )}
        </div>
      )}

      {/* Main Candlestick Viewport + Interactive Drawing Canvas */}
      <div className="relative w-full overflow-hidden">
        <div ref={chartContainerRef} className="w-full" />
        <svg
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={handlePointerUp}
          className={`absolute inset-0 w-full h-full ${
            activeTool === 'cursor' ? 'pointer-events-none' : 'cursor-crosshair pointer-events-auto'
          }`}
        >
          {drawings.map(renderDrawing)}
          {draftDrawing && renderDrawing(draftDrawing)}
        </svg>
      </div>

      {/* Oscillator Sub-pane (RSI 14 or MACD) */}
      {subPane !== 'none' && (
        <div className="px-4 py-2.5 border-t border-[#1E2633] bg-[#0D1117] flex items-center justify-between gap-4 text-xs font-mono">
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
              <span className="text-slate-400">ATR (14): {summary.atr14}</span>
              <span className="text-slate-400">VWAP: {formatKsh(summary.vwap)}</span>
            </div>
          )}
        </div>
      )}

      {/* AI Market Analysis Strip */}
      <div className="px-4 py-3 border-t border-[#1E2633] bg-[#0B0F15] grid grid-cols-2 sm:grid-cols-4 gap-4 text-xs">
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
          <div className="font-mono font-semibold text-slate-100 mt-0.5">{formatKsh(summary.predictedNextPrice)}</div>
        </div>
        <div>
          <div className="text-slate-500">Support Floor</div>
          <div className="font-mono text-emerald-400 mt-0.5">{formatKsh(summary.supportLevel)}</div>
        </div>
        <div>
          <div className="text-slate-500">Resistance Ceiling</div>
          <div className="font-mono text-rose-400 mt-0.5">{formatKsh(summary.resistanceLevel)}</div>
        </div>
      </div>
    </div>
  );
}
