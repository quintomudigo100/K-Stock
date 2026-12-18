import { useEffect, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { Sparkles, Volume2, VolumeX, X } from 'lucide-react';
import {
  tradingAudioEngine,
  type AudioEffectsSettings,
  type RenderQualityMode,
} from '../engines/tradingAudioEngine';

interface AudioEffectsSettingsModalProps {
  open: boolean;
  onClose: () => void;
}

const QUALITY_OPTIONS: Array<{ id: RenderQualityMode; label: string }> = [
  { id: 'auto', label: 'Auto' },
  { id: 'high', label: 'High (60 FPS)' },
  { id: 'medium', label: 'Balanced' },
  { id: 'low', label: 'Low Power' },
];

export function AudioEffectsSettingsModal({ open, onClose }: AudioEffectsSettingsModalProps) {
  const [settings, setSettings] = useState<AudioEffectsSettings>(() =>
    tradingAudioEngine.getSettings(),
  );

  useEffect(() => {
    return tradingAudioEngine.subscribe(setSettings);
  }, []);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  const update = (partial: Partial<AudioEffectsSettings>) => {
    void tradingAudioEngine.unlockAudioContext();
    tradingAudioEngine.updateSettings(partial);
  };

  return (
    <AnimatePresence>
      {open && (
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.16 }}
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4"
          onClick={onClose}
        >
          <motion.div
            initial={{ opacity: 0, scale: 0.96, y: 10 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.97, y: 6 }}
            transition={{ duration: 0.18, ease: [0.16, 1, 0.3, 1] }}
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-md bg-[#11161F] border border-[#232B38] rounded-lg p-5 shadow-2xl space-y-5"
          >
            <div className="flex items-center justify-between border-b border-[#1E2633] pb-3">
              <div>
                <h2 className="text-base font-bold text-white">Terminal Audio & Visual FX</h2>
                <p className="text-xs text-slate-400">
                  Real-time execution sounds, particle bursts, and WebGL GPU rendering
                </p>
              </div>
              <button
                type="button"
                onClick={onClose}
                className="p-1.5 text-slate-400 hover:text-white rounded hover:bg-[#1A222E] transition-colors"
                aria-label="Close settings"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Audio Section */}
            <div className="space-y-4">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2">
                  {settings.soundEnabled ? (
                    <Volume2 className="w-4 h-4 text-emerald-400" />
                  ) : (
                    <VolumeX className="w-4 h-4 text-slate-500" />
                  )}
                  <span className="text-sm font-medium text-white">Trading Sound Effects</span>
                </div>
                <button
                  type="button"
                  onClick={() => update({ soundEnabled: !settings.soundEnabled })}
                  className={`px-3 py-1 text-xs font-semibold rounded transition-colors ${
                    settings.soundEnabled
                      ? 'bg-emerald-500 text-slate-950'
                      : 'bg-[#1A222E] text-slate-400 border border-[#2A3444]'
                  }`}
                >
                  {settings.soundEnabled ? 'Enabled' : 'Muted'}
                </button>
              </div>

              <div className="space-y-3 bg-[#0B0F15] border border-[#1E2633] rounded-md p-3.5">
                <label className="block space-y-1">
                  <div className="flex items-center justify-between text-xs">
                    <span className="text-slate-300">Master Trading Volume</span>
                    <span className="font-mono tabular-nums text-amber-400">
                      {Math.round(settings.masterVolume * 100)}%
                    </span>
                  </div>
                  <input
                    type="range"
                    min={0}
                    max={100}
                    value={Math.round(settings.masterVolume * 100)}
                    onChange={(e) => update({ masterVolume: Number(e.target.value) / 100 })}
                    className="w-full accent-amber-500"
                  />
                </label>

                <label className="block space-y-1">
                  <div className="flex items-center justify-between text-xs">
                    <span className="text-slate-300">Execution Sound Volume</span>
                    <span className="font-mono tabular-nums text-slate-200">
                      {Math.round(settings.executionVolume * 100)}%
                    </span>
                  </div>
                  <input
                    type="range"
                    min={0}
                    max={100}
                    value={Math.round(settings.executionVolume * 100)}
                    onChange={(e) => update({ executionVolume: Number(e.target.value) / 100 })}
                    className="w-full accent-emerald-500"
                  />
                </label>

                <label className="block space-y-1">
                  <div className="flex items-center justify-between text-xs">
                    <span className="text-slate-300">Notification & Alert Volume</span>
                    <span className="font-mono tabular-nums text-slate-200">
                      {Math.round(settings.notificationVolume * 100)}%
                    </span>
                  </div>
                  <input
                    type="range"
                    min={0}
                    max={100}
                    value={Math.round(settings.notificationVolume * 100)}
                    onChange={(e) => update({ notificationVolume: Number(e.target.value) / 100 })}
                    className="w-full accent-sky-400"
                  />
                </label>

                <div className="pt-1 flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    disabled={!settings.soundEnabled}
                    onClick={() => {
                      void tradingAudioEngine.unlockAudioContext();
                      tradingAudioEngine.play('market_buy', { bypassThrottle: true });
                    }}
                    className="px-2.5 py-1 text-[11px] bg-[#161D27] hover:bg-[#1E2633] text-emerald-400 border border-[#232B38] rounded disabled:opacity-40"
                  >
                    Test Buy
                  </button>
                  <button
                    type="button"
                    disabled={!settings.soundEnabled}
                    onClick={() => {
                      void tradingAudioEngine.unlockAudioContext();
                      tradingAudioEngine.play('market_sell', { bypassThrottle: true });
                    }}
                    className="px-2.5 py-1 text-[11px] bg-[#161D27] hover:bg-[#1E2633] text-rose-400 border border-[#232B38] rounded disabled:opacity-40"
                  >
                    Test Sell
                  </button>
                  <button
                    type="button"
                    disabled={!settings.soundEnabled}
                    onClick={() => {
                      void tradingAudioEngine.unlockAudioContext();
                      tradingAudioEngine.play('complete_fill', { bypassThrottle: true });
                    }}
                    className="px-2.5 py-1 text-[11px] bg-[#161D27] hover:bg-[#1E2633] text-amber-400 border border-[#232B38] rounded disabled:opacity-40"
                  >
                    Test Fill
                  </button>
                  <button
                    type="button"
                    disabled={!settings.soundEnabled}
                    onClick={() => {
                      void tradingAudioEngine.unlockAudioContext();
                      tradingAudioEngine.play('trading_alert', { bypassThrottle: true });
                    }}
                    className="px-2.5 py-1 text-[11px] bg-[#161D27] hover:bg-[#1E2633] text-sky-400 border border-[#232B38] rounded disabled:opacity-40"
                  >
                    Test Alert
                  </button>
                </div>
              </div>
            </div>

            {/* Visual Acceleration Controls */}
            <div className="space-y-3 pt-2 border-t border-[#1E2633]">
              <div className="flex items-center gap-2 text-sm font-medium text-white">
                <Sparkles className="w-4 h-4 text-amber-400" />
                <span>Particles & WebGL Rendering</span>
              </div>

              <div className="grid grid-cols-2 gap-2.5 text-xs">
                <button
                  type="button"
                  onClick={() => update({ particlesEnabled: !settings.particlesEnabled })}
                  className={`p-2.5 rounded border text-left transition-colors ${
                    settings.particlesEnabled
                      ? 'bg-[#161D27] border-emerald-500/40 text-white'
                      : 'bg-[#0B0F15] border-[#1E2633] text-slate-400'
                  }`}
                >
                  <div className="font-semibold">Trade Particles</div>
                  <div className="text-[11px] text-slate-400 mt-0.5">
                    {settings.particlesEnabled ? 'Active on fills' : 'Disabled'}
                  </div>
                </button>

                <button
                  type="button"
                  onClick={() => update({ webglEnabled: !settings.webglEnabled })}
                  className={`p-2.5 rounded border text-left transition-colors ${
                    settings.webglEnabled
                      ? 'bg-[#161D27] border-amber-500/40 text-white'
                      : 'bg-[#0B0F15] border-[#1E2633] text-slate-400'
                  }`}
                >
                  <div className="font-semibold">WebGL GPU Shader</div>
                  <div className="text-[11px] text-slate-400 mt-0.5">
                    {settings.webglEnabled ? 'GPU accelerated' : 'Disabled'}
                  </div>
                </button>
              </div>

              <div>
                <div className="text-xs text-slate-400 mb-1.5">Rendering Quality</div>
                <div className="grid grid-cols-4 gap-1.5">
                  {QUALITY_OPTIONS.map((q) => (
                    <button
                      key={q.id}
                      type="button"
                      onClick={() => update({ renderQuality: q.id })}
                      className={`px-2 py-1.5 text-[11px] font-medium rounded border transition-colors whitespace-nowrap ${
                        settings.renderQuality === q.id
                          ? 'bg-amber-500 text-slate-950 border-amber-500 font-semibold'
                          : 'bg-[#0B0F15] text-slate-300 border-[#232B38] hover:bg-[#161D27]'
                      }`}
                    >
                      {q.label}
                    </button>
                  ))}
                </div>
              </div>
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
