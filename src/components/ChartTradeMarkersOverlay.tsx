import { useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { ArrowDownRight, ArrowUpRight, Zap } from 'lucide-react';
import { tradingEventBus } from '../engines/tradingEventBus';
import type { NewTradeEvent, PrecisionMode } from '../types/exchange';
import { formatPrecisionKsh, formatPrecisionQty, MAX_SUPPORTED_PRECISION } from '../utils/formatters';

export interface ChartExecutionMarker {
  id: string;
  symbol: string;
  side: 'BUY' | 'SELL';
  quantity: number;
  price: number;
  totalKsh: number;
  isLarge: boolean;
  label: string;
}

interface CanvasSpark {
  x: number;
  y: number;
  vx: number;
  vy: number;
  radius: number;
  alpha: number;
  color: string;
}

interface ChartTradeMarkersOverlayProps {
  symbol: string;
  latestCandleBullish: boolean;
  pulseEvent: { id: string; side: 'BUY' | 'SELL'; isLarge: boolean } | null;
  pricePrecision?: PrecisionMode;
  referenceValues?: number[];
  assetMaxPrecision?: number;
}

export function ChartTradeMarkersOverlay({
  symbol,
  pulseEvent,
  pricePrecision = 'auto',
  referenceValues = [],
  assetMaxPrecision = MAX_SUPPORTED_PRECISION,
}: ChartTradeMarkersOverlayProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const sparksRef = useRef<CanvasSpark[]>([]);
  const [markers, setMarkers] = useState<ChartExecutionMarker[]>([]);
  const seenIdsRef = useRef(new Set<string>());

  const spawnCanvasBurst = (side: 'BUY' | 'SELL', isLarge: boolean) => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    if (
      typeof window !== 'undefined' &&
      window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
    ) {
      return;
    }

    const w = canvas.width || 640;
    const h = canvas.height || 380;
    const originX = w * 0.82;
    const originY = side === 'BUY' ? h * 0.54 : h * 0.42;
    const count = isLarge ? 36 : 16;

    for (let i = 0; i < count; i++) {
      const angle =
        side === 'BUY'
          ? -Math.PI / 2 + (Math.random() - 0.5) * 1.4
          : Math.PI / 2 + (Math.random() - 0.5) * 1.4;
      const speed = (isLarge ? 2.4 : 1.3) + Math.random() * 2.8;
      sparksRef.current.push({
        x: originX + (Math.random() - 0.5) * 28,
        y: originY + (Math.random() - 0.5) * 20,
        vx: Math.cos(angle) * speed,
        vy: Math.sin(angle) * speed,
        radius: isLarge ? 2.6 + Math.random() * 2 : 1.6 + Math.random() * 1.4,
        alpha: 0.9,
        color: side === 'BUY' ? '#10B981' : '#F43F5E',
      });
    }
    if (sparksRef.current.length > 260) {
      sparksRef.current = sparksRef.current.slice(-260);
    }
  };

  useEffect(() => {
    if (pulseEvent) {
      spawnCanvasBurst(pulseEvent.side, pulseEvent.isLarge);
    }
  }, [pulseEvent]);

  // Listen to NEW_TRADE, LARGE_ORDER_FILLED, ORDER_FILLED, LIMIT_ORDER_MATCHED, PRICE_IMPACT
  useEffect(() => {
    const unsub = tradingEventBus.subscribe((ev) => {
      if (ev.symbol && ev.symbol !== symbol) return;
      if (seenIdsRef.current.has(ev.id)) return;
      seenIdsRef.current.add(ev.id);

      const p = ev.payload ?? {};
      if (
        ev.topic === 'NEW_TRADE' ||
        ev.topic === 'ORDER_FILLED' ||
        ev.topic === 'LIMIT_ORDER_MATCHED' ||
        ev.topic === 'LARGE_ORDER_FILLED'
      ) {
        const trade = (p.trade as NewTradeEvent | undefined) ?? undefined;
        const sideRaw = String(trade?.side ?? p.side ?? 'BUY').toUpperCase();
        const side: 'BUY' | 'SELL' = sideRaw === 'SELL' ? 'SELL' : 'BUY';
        const price = Number(trade?.price ?? p.price ?? p.avgExecPrice ?? 0);
        const qty = Number(trade?.quantity ?? p.quantity ?? p.filledQty ?? 0);
        const totalKsh = Number(trade?.totalKsh ?? p.totalKsh ?? price * qty);
        if (price <= 0 || qty <= 0) return;

        const isLarge = totalKsh >= 50_000 || ev.topic === 'LARGE_ORDER_FILLED';
        const marker: ChartExecutionMarker = {
          id: ev.id,
          symbol,
          side,
          quantity: qty,
          price,
          totalKsh,
          isLarge,
          label: `${side} ${side === 'BUY' ? '+' : '-'}${formatPrecisionQty(qty, pricePrecision, assetMaxPrecision)} ${symbol}`,
        };

        setMarkers((prev) => [marker, ...prev].slice(0, 4));
        spawnCanvasBurst(side, isLarge);

        setTimeout(() => {
          setMarkers((prev) => prev.filter((m) => m.id !== marker.id));
        }, 3600);
      }
    });
    return unsub;
  }, [symbol]);

  // 60FPS Canvas render loop for trade impact sparks
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const resize = () => {
      const parent = canvas.parentElement;
      if (!parent) return;
      canvas.width = parent.clientWidth;
      canvas.height = parent.clientHeight;
    };
    resize();
    const ro = new ResizeObserver(resize);
    if (canvas.parentElement) ro.observe(canvas.parentElement);

    let rafId = 0;
    const tick = () => {
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      const list = sparksRef.current;
      for (let i = list.length - 1; i >= 0; i--) {
        const s = list[i];
        s.x += s.vx;
        s.y += s.vy;
        s.alpha -= 0.024;
        if (s.alpha <= 0) {
          list.splice(i, 1);
          continue;
        }
        ctx.globalAlpha = s.alpha;
        ctx.fillStyle = s.color;
        ctx.beginPath();
        ctx.arc(s.x, s.y, s.radius, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.globalAlpha = 1;
      rafId = requestAnimationFrame(tick);
    };
    rafId = requestAnimationFrame(tick);

    return () => {
      cancelAnimationFrame(rafId);
      ro.disconnect();
    };
  }, []);

  return (
    <div className="pointer-events-none absolute inset-0 z-20 overflow-hidden">
      <canvas ref={canvasRef} className="w-full h-full" />

      {/* Framer Motion Buy / Sell Execution Markers pinned to chart edge */}
      <div className="absolute right-20 top-3 flex flex-col items-end gap-1.5">
        <AnimatePresence initial={false}>
          {markers.map((m) => (
            <motion.div
              key={m.id}
              initial={
                m.side === 'BUY'
                  ? { opacity: 0, scale: 0.2, y: 14 }
                  : { opacity: 0, scale: 0.2, y: -14 }
              }
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.9, y: m.side === 'BUY' ? -8 : 8 }}
              transition={{ type: 'spring', stiffness: 460, damping: 28 }}
              className={`px-2.5 py-1.5 rounded border text-[11px] font-mono tabular-nums shadow-lg backdrop-blur-sm flex items-center gap-1.5 ${
                m.side === 'BUY'
                  ? 'bg-emerald-950/90 border-emerald-500/50 text-emerald-300'
                  : 'bg-rose-950/90 border-rose-500/50 text-rose-300'
              }`}
            >
              {m.isLarge ? (
                <Zap className="w-3 h-3 text-amber-400 shrink-0" />
              ) : m.side === 'BUY' ? (
                <ArrowUpRight className="w-3 h-3 shrink-0" />
              ) : (
                <ArrowDownRight className="w-3 h-3 shrink-0" />
              )}
              <span className="font-semibold">{m.label}</span>
              <span className="text-slate-300">
                @ {formatPrecisionKsh(m.price, pricePrecision, referenceValues, assetMaxPrecision)}
              </span>
            </motion.div>
          ))}
        </AnimatePresence>
      </div>
    </div>
  );
}
