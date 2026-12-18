import { Howl, Howler } from 'howler';
import * as Tone from 'tone';
import { tradingEventBus } from './tradingEventBus';
import type { TradingBusEvent } from '../types/exchange';

export type TradingSoundKind =
  | 'market_buy'
  | 'market_sell'
  | 'limit_fill'
  | 'partial_fill'
  | 'complete_fill'
  | 'order_cancel'
  | 'trade_confirm'
  | 'balance_update'
  | 'portfolio_update'
  | 'trading_alert';

export type RenderQualityMode = 'auto' | 'high' | 'medium' | 'low';

export interface AudioEffectsSettings {
  soundEnabled: boolean;
  masterVolume: number; // 0..1
  executionVolume: number; // 0..1
  notificationVolume: number; // 0..1
  particlesEnabled: boolean;
  webglEnabled: boolean;
  renderQuality: RenderQualityMode;
}

const SETTINGS_STORAGE_KEY = 'kstock_audio_effects_settings_v1';

const DEFAULT_SETTINGS: AudioEffectsSettings = {
  soundEnabled: true,
  masterVolume: 0.75,
  executionVolume: 0.85,
  notificationVolume: 0.7,
  particlesEnabled: true,
  webglEnabled: true,
  renderQuality: 'auto',
};

/**
 * Generates an in-memory PCM WAV data URI so Howler.js can preload every
 * trading sound instantaneously with zero network requests or latency.
 */
function buildToneWavDataUri(notes: Array<{ freq: number; durationMs: number; gain: number }>, waveform: 'sine' | 'triangle' = 'sine'): string {
  const sampleRate = 22050;
  const totalSamples = notes.reduce((acc, n) => acc + Math.floor((sampleRate * n.durationMs) / 1000), 0);
  const buffer = new ArrayBuffer(44 + totalSamples * 2);
  const view = new DataView(buffer);

  const writeStr = (offset: number, str: string) => {
    for (let i = 0; i < str.length; i++) {
      view.setUint8(offset + i, str.charCodeAt(i));
    }
  };

  writeStr(0, 'RIFF');
  view.setUint32(4, 36 + totalSamples * 2, true);
  writeStr(8, 'WAVE');
  writeStr(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  writeStr(36, 'data');
  view.setUint32(40, totalSamples * 2, true);

  let sampleOffset = 0;
  for (const note of notes) {
    const count = Math.floor((sampleRate * note.durationMs) / 1000);
    for (let i = 0; i < count; i++) {
      const t = i / sampleRate;
      const progress = i / Math.max(1, count - 1);
      // Fast attack, smooth exponential decay
      const attack = Math.min(1, progress * 14);
      const decay = Math.pow(1 - progress, 1.8);
      const env = attack * decay * note.gain;
      const phase = 2 * Math.PI * note.freq * t;
      const raw =
        waveform === 'sine'
          ? Math.sin(phase)
          : (2 / Math.PI) * Math.asin(Math.sin(phase));
      const sample = Math.max(-1, Math.min(1, raw * env));
      view.setInt16(44 + (sampleOffset + i) * 2, Math.round(sample * 32767), true);
    }
    sampleOffset += count;
  }

  const bytes = new Uint8Array(buffer);
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return `data:audio/wav;base64,${btoa(binary)}`;
}

class KStockTradingAudioEngine {
  private settings: AudioEffectsSettings = DEFAULT_SETTINGS;
  private listeners = new Set<(s: AudioEffectsSettings) => void>();
  private howls: Partial<Record<TradingSoundKind, Howl>> = {};
  private initialized = false;
  private toneStarted = false;
  private toneSynth: Tone.PolySynth | null = null;
  private seenEventIds = new Map<string, number>();
  private lastPlayedByKind = new Map<TradingSoundKind, number>();
  private busUnsub: (() => void) | null = null;

  constructor() {
    this.settings = this.loadSettings();
    if (typeof window !== 'undefined') {
      Howler.volume(this.settings.soundEnabled ? this.settings.masterVolume : 0);
    }
  }

  private loadSettings(): AudioEffectsSettings {
    if (typeof window === 'undefined') return DEFAULT_SETTINGS;
    try {
      const raw = localStorage.getItem(SETTINGS_STORAGE_KEY);
      if (!raw) return DEFAULT_SETTINGS;
      const parsed = JSON.parse(raw) as Partial<AudioEffectsSettings>;
      return {
        soundEnabled: parsed.soundEnabled ?? DEFAULT_SETTINGS.soundEnabled,
        masterVolume: this.clampVol(parsed.masterVolume ?? DEFAULT_SETTINGS.masterVolume),
        executionVolume: this.clampVol(parsed.executionVolume ?? DEFAULT_SETTINGS.executionVolume),
        notificationVolume: this.clampVol(parsed.notificationVolume ?? DEFAULT_SETTINGS.notificationVolume),
        particlesEnabled: parsed.particlesEnabled ?? DEFAULT_SETTINGS.particlesEnabled,
        webglEnabled: parsed.webglEnabled ?? DEFAULT_SETTINGS.webglEnabled,
        renderQuality: parsed.renderQuality ?? DEFAULT_SETTINGS.renderQuality,
      };
    } catch {
      return DEFAULT_SETTINGS;
    }
  }

  private clampVol(val: number): number {
    return Math.max(0, Math.min(1, Number.isFinite(val) ? val : 0.75));
  }

  init() {
    if (this.initialized || typeof window === 'undefined') return;
    this.initialized = true;

    const specs: Record<
      TradingSoundKind,
      { notes: Array<{ freq: number; durationMs: number; gain: number }>; wave?: 'sine' | 'triangle' }
    > = {
      market_buy: {
        notes: [
          { freq: 523.25, durationMs: 75, gain: 0.45 },
          { freq: 659.25, durationMs: 95, gain: 0.5 },
          { freq: 783.99, durationMs: 140, gain: 0.45 },
        ],
      },
      market_sell: {
        notes: [
          { freq: 659.25, durationMs: 75, gain: 0.42 },
          { freq: 493.88, durationMs: 110, gain: 0.45 },
        ],
        wave: 'triangle',
      },
      limit_fill: {
        notes: [
          { freq: 587.33, durationMs: 85, gain: 0.44 },
          { freq: 880, durationMs: 150, gain: 0.48 },
        ],
      },
      partial_fill: {
        notes: [
          { freq: 698.46, durationMs: 80, gain: 0.36 },
          { freq: 783.99, durationMs: 90, gain: 0.32 },
        ],
      },
      complete_fill: {
        notes: [
          { freq: 523.25, durationMs: 70, gain: 0.42 },
          { freq: 659.25, durationMs: 70, gain: 0.44 },
          { freq: 1046.5, durationMs: 180, gain: 0.5 },
        ],
      },
      order_cancel: {
        notes: [
          { freq: 392, durationMs: 65, gain: 0.36 },
          { freq: 293.66, durationMs: 100, gain: 0.32 },
        ],
        wave: 'triangle',
      },
      trade_confirm: {
        notes: [
          { freq: 659.25, durationMs: 65, gain: 0.38 },
          { freq: 987.77, durationMs: 120, gain: 0.4 },
        ],
      },
      balance_update: {
        notes: [
          { freq: 880, durationMs: 70, gain: 0.25 },
          { freq: 1174.66, durationMs: 110, gain: 0.24 },
        ],
      },
      portfolio_update: {
        notes: [
          { freq: 587.33, durationMs: 75, gain: 0.28 },
          { freq: 739.99, durationMs: 75, gain: 0.28 },
          { freq: 880, durationMs: 120, gain: 0.3 },
        ],
      },
      trading_alert: {
        notes: [
          { freq: 987.77, durationMs: 80, gain: 0.4 },
          { freq: 1318.51, durationMs: 120, gain: 0.42 },
        ],
      },
    };

    for (const [kind, cfg] of Object.entries(specs)) {
      const uri = buildToneWavDataUri(cfg.notes, cfg.wave ?? 'sine');
      this.howls[kind as TradingSoundKind] = new Howl({
        src: [uri],
        preload: true,
        volume: 0.8,
      });
    }

    if (!this.busUnsub) {
      this.busUnsub = tradingEventBus.subscribe((ev) => {
        this.handleConfirmedBusEvent(ev);
      });
    }
  }

  async unlockAudioContext() {
    if (typeof window === 'undefined') return;
    if (!this.initialized) this.init();
    if (!this.toneStarted) {
      try {
        await Tone.start();
        if (!this.toneSynth) {
          this.toneSynth = new Tone.PolySynth(Tone.Synth, {
            oscillator: { type: 'triangle' },
            envelope: { attack: 0.008, decay: 0.14, sustain: 0.05, release: 0.25 },
          }).toDestination();
        }
        this.syncToneVolume();
        this.toneStarted = true;
      } catch {
        // Tone AudioContext unlock deferred until next user gesture
      }
    }
  }

  private syncToneVolume() {
    if (!this.toneSynth) return;
    const effective = this.settings.soundEnabled
      ? Math.max(0.0001, this.settings.masterVolume * this.settings.executionVolume * 0.35)
      : 0;
    if (effective <= 0.0001) {
      this.toneSynth.volume.value = -Infinity;
    } else {
      this.toneSynth.volume.value = Tone.gainToDb(effective);
    }
  }

  getSettings(): AudioEffectsSettings {
    return this.settings;
  }

  subscribe(listener: (s: AudioEffectsSettings) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  updateSettings(partial: Partial<AudioEffectsSettings>) {
    this.settings = {
      ...this.settings,
      ...partial,
      masterVolume: this.clampVol(partial.masterVolume ?? this.settings.masterVolume),
      executionVolume: this.clampVol(partial.executionVolume ?? this.settings.executionVolume),
      notificationVolume: this.clampVol(partial.notificationVolume ?? this.settings.notificationVolume),
    };
    if (typeof window !== 'undefined') {
      try {
        localStorage.setItem(SETTINGS_STORAGE_KEY, JSON.stringify(this.settings));
      } catch {
        // Ignore storage quota notice
      }
      Howler.volume(this.settings.soundEnabled ? this.settings.masterVolume : 0);
      this.syncToneVolume();
    }
    this.listeners.forEach((fn) => fn(this.settings));
  }

  private isExecutionSound(kind: TradingSoundKind): boolean {
    return (
      kind === 'market_buy' ||
      kind === 'market_sell' ||
      kind === 'limit_fill' ||
      kind === 'partial_fill' ||
      kind === 'complete_fill' ||
      kind === 'order_cancel' ||
      kind === 'trade_confirm'
    );
  }

  private isDuplicateEvent(dedupeKey?: string): boolean {
    if (!dedupeKey) return false;
    const now = Date.now();
    // Prune stale keys older than 12s
    for (const [k, ts] of this.seenEventIds.entries()) {
      if (now - ts > 12_000) this.seenEventIds.delete(k);
    }
    if (this.seenEventIds.has(dedupeKey)) return true;
    this.seenEventIds.set(dedupeKey, now);
    return false;
  }

  play(kind: TradingSoundKind, options?: { dedupeKey?: string; tradeNotionalKsh?: number; bypassThrottle?: boolean }) {
    if (typeof window === 'undefined') return;
    if (!this.initialized) this.init();
    if (!this.settings.soundEnabled || this.settings.masterVolume <= 0) return;

    if (options?.dedupeKey && this.isDuplicateEvent(options.dedupeKey)) return;

    const now = Date.now();
    const lastPlayed = this.lastPlayedByKind.get(kind) ?? 0;
    if (!options?.bypassThrottle && now - lastPlayed < 90) return;
    this.lastPlayedByKind.set(kind, now);

    const catVol = this.isExecutionSound(kind)
      ? this.settings.executionVolume
      : this.settings.notificationVolume;
    const effectiveVol = this.clampVol(this.settings.masterVolume * catVol);
    if (effectiveVol <= 0) return;

    const howl = this.howls[kind];
    if (howl) {
      howl.volume(catVol);
      howl.play();
    }

    // Layer subtle institutional Tone.js harmonic accent for executions & alerts
    if (this.toneStarted && this.toneSynth) {
      try {
        this.syncToneVolume();
        const notional = options?.tradeNotionalKsh ?? 0;
        const sizeBoost = notional >= 50_000 ? 1 : 0;
        if (kind === 'market_buy' || kind === 'complete_fill') {
          this.toneSynth.triggerAttackRelease(sizeBoost ? ['C5', 'E5', 'G5'] : ['C5', 'G5'], '16n');
        } else if (kind === 'market_sell') {
          this.toneSynth.triggerAttackRelease(['G4', 'D4'], '16n');
        } else if (kind === 'limit_fill') {
          this.toneSynth.triggerAttackRelease(['D5', 'A5'], '16n');
        } else if (kind === 'trading_alert') {
          this.toneSynth.triggerAttackRelease(['A5', 'E6'], '32n');
        }
      } catch {
        // Ignore Tone scheduling notice if browser throttles background tab
      }
    }
  }

  private handleConfirmedBusEvent(ev: TradingBusEvent) {
    // Only trigger sounds for confirmed execution/settlement events, never unconfirmed drafts
    const dedupeKey = `${ev.topic}:${ev.id}`;
    const payload = ev.payload ?? {};
    const notional = Number(payload.totalKsh ?? payload.notionalKsh ?? 0);

    switch (ev.topic) {
      case 'trade.executed': {
        const tradeId = String(payload.tradeId ?? ev.id);
        if (this.isDuplicateEvent(`trade:${tradeId}`)) return;
        const side = payload.side;
        const orderType = payload.orderType;
        if (orderType === 'limit') {
          this.play('limit_fill', { dedupeKey, tradeNotionalKsh: notional });
        } else if (side === 'sell') {
          this.play('market_sell', { dedupeKey, tradeNotionalKsh: notional });
        } else {
          this.play('market_buy', { dedupeKey, tradeNotionalKsh: notional });
        }
        break;
      }
      case 'order.partial_fill':
        this.play('partial_fill', { dedupeKey });
        break;
      case 'trade.completed': {
        const status = String(payload.status ?? '');
        if (status === 'Settled') {
          this.play('complete_fill', { dedupeKey });
        } else {
          this.play('trade_confirm', { dedupeKey });
        }
        break;
      }
      case 'order.cancelled':
        this.play('order_cancel', { dedupeKey });
        break;
      case 'balance.updated':
        this.play('balance_update', { dedupeKey });
        break;
      case 'portfolio.updated':
        this.play('portfolio_update', { dedupeKey });
        break;
      case 'trading.alert':
        this.play('trading_alert', { dedupeKey });
        break;
      default:
        break;
    }
  }
}

export const tradingAudioEngine = new KStockTradingAudioEngine();
