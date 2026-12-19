import gsap from 'gsap';
import type { ISeriesApi, UTCTimestamp } from 'lightweight-charts';
import type { OhlcvCandle } from '../types/exchange';

export interface CandleAnimationTarget {
  candleSeries: ISeriesApi<'Candlestick'>;
  volumeSeries: ISeriesApi<'Histogram'>;
  targetCandle: OhlcvCandle;
  isNewCandle: boolean;
  side: 'BUY' | 'SELL';
  isLargeOrder?: boolean;
  onPriceFrame?: (interpolatedPrice: number) => void;
  onNewCandleBorn?: (side: 'BUY' | 'SELL') => void;
  onVolumePulse?: (side: 'BUY' | 'SELL', isLarge: boolean) => void;
}

export class ChartAnimationController {
  private currentProxy: OhlcvCandle | null = null;
  private activeTween: gsap.core.Tween | null = null;
  private tickerHooked = false;

  constructor() {
    if (typeof window !== 'undefined' && !this.tickerHooked) {
      gsap.ticker.lagSmoothing(500, 33);
      this.tickerHooked = true;
    }
  }

  seedCurrentCandle(candle: OhlcvCandle | null) {
    this.kill();
    this.currentProxy = candle ? { ...candle } : null;
  }

  animateCandleUpdate(params: CandleAnimationTarget) {
    const {
      candleSeries,
      volumeSeries,
      targetCandle,
      isNewCandle,
      side,
      isLargeOrder = false,
      onPriceFrame,
      onNewCandleBorn,
      onVolumePulse,
    } = params;

    const reducedMotion =
      typeof window !== 'undefined' &&
      window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

    if (reducedMotion) {
      this.currentProxy = { ...targetCandle };
      candleSeries.update({
        time: targetCandle.time as UTCTimestamp,
        open: targetCandle.open,
        high: targetCandle.high,
        low: targetCandle.low,
        close: targetCandle.close,
      });
      volumeSeries.update({
        time: targetCandle.time as UTCTimestamp,
        value: targetCandle.volume,
        color:
          targetCandle.close >= targetCandle.open
            ? 'rgba(16, 185, 129, 0.38)'
            : 'rgba(244, 63, 94, 0.38)',
      });
      onPriceFrame?.(targetCandle.close);
      return;
    }

    if (this.activeTween) {
      this.activeTween.kill();
      this.activeTween = null;
    }

    // First trade in a new candle starts from open with 0 volume and expands smoothly
    if (isNewCandle || !this.currentProxy || this.currentProxy.time !== targetCandle.time) {
      this.currentProxy = {
        time: targetCandle.time,
        open: targetCandle.open,
        high: targetCandle.open,
        low: targetCandle.open,
        close: targetCandle.open,
        volume: 0,
      };
      onNewCandleBorn?.(side);
    }

    onVolumePulse?.(side, isLargeOrder);

    const proxy = this.currentProxy;
    const duration = isLargeOrder ? 0.24 : 0.36;
    const ease = isLargeOrder ? 'power3.out' : 'power2.out';

    this.activeTween = gsap.to(proxy, {
      high: targetCandle.high,
      low: targetCandle.low,
      close: targetCandle.close,
      volume: targetCandle.volume,
      duration,
      ease,
      onUpdate: () => {
        const roundedClose = Number(proxy.close.toFixed(12));
        const roundedHigh = Number(Math.max(proxy.high, proxy.open, roundedClose).toFixed(12));
        const roundedLow = Number(Math.min(proxy.low, proxy.open, roundedClose).toFixed(12));
        const bullish = roundedClose >= proxy.open;

        candleSeries.update({
          time: proxy.time as UTCTimestamp,
          open: proxy.open,
          high: roundedHigh,
          low: roundedLow,
          close: roundedClose,
        });

        volumeSeries.update({
          time: proxy.time as UTCTimestamp,
          value: Number(Math.max(0, proxy.volume).toFixed(8)),
          color: bullish
            ? isLargeOrder
              ? 'rgba(16, 185, 129, 0.65)'
              : 'rgba(16, 185, 129, 0.34)'
            : isLargeOrder
              ? 'rgba(244, 63, 94, 0.65)'
              : 'rgba(244, 63, 94, 0.34)',
        });

        onPriceFrame?.(roundedClose);
      },
      onComplete: () => {
        this.currentProxy = { ...targetCandle };
        candleSeries.update({
          time: targetCandle.time as UTCTimestamp,
          open: targetCandle.open,
          high: targetCandle.high,
          low: targetCandle.low,
          close: targetCandle.close,
        });
        volumeSeries.update({
          time: targetCandle.time as UTCTimestamp,
          value: targetCandle.volume,
          color:
            targetCandle.close >= targetCandle.open
              ? 'rgba(16, 185, 129, 0.36)'
              : 'rgba(244, 63, 94, 0.36)',
        });
        onPriceFrame?.(targetCandle.close);
        this.activeTween = null;
      },
    });
  }

  kill() {
    if (this.activeTween) {
      this.activeTween.kill();
      this.activeTween = null;
    }
  }
}
