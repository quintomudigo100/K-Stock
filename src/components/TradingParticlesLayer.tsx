import { useEffect, useRef, useState } from 'react';
import { tsParticles, type Container, type ISourceOptions } from '@tsparticles/engine';
import { loadSlim } from '@tsparticles/slim';
import { tradingAudioEngine } from '../engines/tradingAudioEngine';
import { tradingEventBus } from '../engines/tradingEventBus';

interface TradingParticlesLayerProps {
  symbol: string;
  particleCount: number;
  particleSpeed: number;
  isBreakout: boolean;
}

let slimLoadedPromise: Promise<void> | null = null;
function ensureSlimLoaded() {
  if (!slimLoadedPromise) {
    slimLoadedPromise = loadSlim(tsParticles);
  }
  return slimLoadedPromise;
}

export function TradingParticlesLayer({
  symbol,
  particleCount,
  particleSpeed,
  isBreakout,
}: TradingParticlesLayerProps) {
  const containerRef = useRef<Container | null>(null);
  const hostRef = useRef<HTMLDivElement | null>(null);
  const [settings, setSettings] = useState(() => tradingAudioEngine.getSettings());
  const fxRef = useRef({ particleCount, particleSpeed, isBreakout });
  const seenBusIds = useRef(new Set<string>());

  useEffect(() => {
    fxRef.current = { particleCount, particleSpeed, isBreakout };
  }, [particleCount, particleSpeed, isBreakout]);

  useEffect(() => {
    return tradingAudioEngine.subscribe(setSettings);
  }, []);

  useEffect(() => {
    if (!settings.particlesEnabled) {
      if (containerRef.current) {
        containerRef.current.destroy();
        containerRef.current = null;
      }
      return;
    }

    if (
      typeof window !== 'undefined' &&
      window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
    ) {
      return;
    }

    let cancelled = false;
    const hostEl = hostRef.current;
    if (!hostEl) return;

    const qualityFps =
      settings.renderQuality === 'low' ? 30 : settings.renderQuality === 'medium' ? 45 : 60;
    const maxParticles =
      settings.renderQuality === 'low' ? 36 : settings.renderQuality === 'medium' ? 64 : 96;

    const options: ISourceOptions = {
      fullScreen: { enable: false },
      fpsLimit: qualityFps,
      detectRetina: settings.renderQuality !== 'low',
      background: { color: { value: 'transparent' } },
      particles: {
        number: {
          value: 0,
          limit: { mode: 'delete', value: maxParticles },
        },
        color: { value: ['#10B981', '#F59E0B', '#38BDF8'] },
        shape: { type: 'circle' },
        opacity: {
          value: { min: 0.25, max: 0.85 },
          animation: {
            enable: true,
            speed: 0.9,
            sync: false,
            destroy: 'min',
            startValue: 'max',
          },
        },
        size: {
          value: { min: 1.5, max: 4 },
        },
        move: {
          enable: true,
          speed: { min: 1.5, max: 5.5 },
          direction: 'top',
          random: true,
          straight: false,
          outModes: { default: 'destroy' },
        },
      },
      interactivity: {
        events: {
          onHover: { enable: false },
          onClick: { enable: false },
        },
      },
    };

    void ensureSlimLoaded().then(async () => {
      if (cancelled || !hostEl) return;
      const container = await tsParticles.load({
        id: 'kstock-trading-particles',
        element: hostEl,
        options,
      });
      if (cancelled) {
        container?.destroy();
        return;
      }
      containerRef.current = container ?? null;
    });

    return () => {
      cancelled = true;
      if (containerRef.current) {
        containerRef.current.destroy();
        containerRef.current = null;
      }
    };
  }, [settings.particlesEnabled, settings.renderQuality]);

  // Trigger dynamic particle bursts on confirmed execution, liquidity, balance, or breakout events
  useEffect(() => {
    const emitBurst = (
      mode: 'buy' | 'sell' | 'liquidity' | 'breakout' | 'balance',
      notionalKsh = 0,
      shares = 0,
    ) => {
      const container = containerRef.current;
      const host = hostRef.current;
      if (!container || !host || !settings.particlesEnabled) return;

      const rect = host.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return;

      const qualityScale =
        settings.renderQuality === 'low' ? 0.45 : settings.renderQuality === 'medium' ? 0.72 : 1;
      const valueBoost = Math.min(28, Math.round(notionalKsh / 12_000 + shares / 200));
      const baseCount = Math.round(
        Math.min(48, Math.max(8, (fxRef.current.particleCount * 0.45 + valueBoost) * qualityScale)),
      );
      const speed = Math.min(9, fxRef.current.particleSpeed);

      if (mode === 'buy' || mode === 'breakout') {
        const pos = { x: rect.width * 0.34, y: rect.height * 0.78 };
        container.particles.push(baseCount, pos, {
          color: { value: mode === 'breakout' ? ['#10B981', '#F59E0B', '#34D399'] : ['#10B981', '#34D399', '#FBBF24'] },
          move: {
            direction: 'top',
            speed: { min: speed * 0.7, max: speed * 1.45 },
            outModes: { default: 'destroy' },
          },
          size: { value: { min: 2, max: mode === 'breakout' ? 5 : 4 } },
        });
      } else if (mode === 'sell') {
        const pos = { x: rect.width * 0.34, y: rect.height * 0.36 };
        container.particles.push(baseCount, pos, {
          color: { value: ['#F43F5E', '#FB7185', '#F59E0B'] },
          move: {
            direction: 'bottom',
            speed: { min: speed * 0.6, max: speed * 1.25 },
            outModes: { default: 'destroy' },
          },
          size: { value: { min: 2, max: 3.8 } },
        });
      } else if (mode === 'liquidity') {
        const pos = { x: rect.width * 0.65, y: rect.height * 0.5 };
        container.particles.push(Math.max(8, Math.round(baseCount * 0.7)), pos, {
          color: { value: ['#38BDF8', '#F59E0B'] },
          move: {
            direction: 'none',
            speed: { min: 1.5, max: 4.2 },
            outModes: { default: 'destroy' },
          },
        });
      } else {
        const pos = { x: rect.width * 0.25, y: rect.height * 0.65 };
        container.particles.push(Math.max(6, Math.round(baseCount * 0.5)), pos, {
          color: { value: ['#F59E0B', '#10B981'] },
          move: {
            direction: 'top',
            speed: { min: 1.4, max: 3.5 },
            outModes: { default: 'destroy' },
          },
        });
      }
    };

    const unsub = tradingEventBus.subscribe((ev) => {
      if (seenBusIds.current.has(ev.id)) return;
      seenBusIds.current.add(ev.id);
      if (seenBusIds.current.size > 150) {
        const first = seenBusIds.current.values().next().value;
        if (first) seenBusIds.current.delete(first);
      }

      if (ev.symbol && ev.symbol !== symbol && ev.symbol !== 'KSH') return;
      const p = ev.payload ?? {};
      const notional = Number(p.totalKsh ?? p.notionalKsh ?? 0);
      const shares = Number(p.filledQty ?? p.quantity ?? 0);

      if (ev.topic === 'trade.executed' || ev.topic === 'order.partial_fill') {
        const side = p.side === 'sell' ? 'sell' : 'buy';
        emitBurst(side, notional, shares);
      } else if (ev.topic === 'liquidity.updated') {
        emitBurst('liquidity', notional, shares);
      } else if (ev.topic === 'trading.alert' && fxRef.current.isBreakout) {
        emitBurst('breakout', 50_000, 300);
      } else if (ev.topic === 'balance.updated' || ev.topic === 'portfolio.updated') {
        emitBurst('balance', notional, shares);
      }
    });

    return unsub;
  }, [symbol, settings.particlesEnabled, settings.renderQuality]);

  return (
    <div
      ref={hostRef}
      aria-hidden="true"
      className="pointer-events-none fixed inset-0 z-40 overflow-hidden"
    />
  );
}
