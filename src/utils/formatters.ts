import Decimal from 'decimal.js';
import type { PrecisionMode } from '../types/exchange';

export const MAX_SUPPORTED_PRECISION = 12;

export const PRECISION_OPTIONS: Array<{ value: PrecisionMode; label: string; shortLabel: string }> = [
  { value: 'auto', label: 'Auto', shortLabel: 'Auto' },
  { value: 2, label: '2 decimals', shortLabel: '2' },
  { value: 4, label: '4 decimals', shortLabel: '4' },
  { value: 6, label: '6 decimals', shortLabel: '6' },
  { value: 8, label: '8 decimals', shortLabel: '8' },
  { value: 'full', label: 'Full precision', shortLabel: 'Full' },
];

export function countSignificantDecimals(val: number, cap = MAX_SUPPORTED_PRECISION): number {
  if (!Number.isFinite(val) || val === 0) return 0;
  try {
    const fixed = new Decimal(Math.abs(val)).toFixed(cap);
    const dot = fixed.indexOf('.');
    if (dot === -1) return 0;
    const trimmed = fixed.slice(dot + 1).replace(/0+$/, '');
    return trimmed.length;
  } catch {
    return 2;
  }
}

export function detectAssetMaxPrecision(
  referenceValues: number[],
  configuredMax?: number,
): number {
  if (configuredMax && Number.isFinite(configuredMax) && configuredMax >= 2) {
    return Math.min(MAX_SUPPORTED_PRECISION, Math.floor(configuredMax));
  }
  let maxSig = 2;
  for (let i = 0; i < referenceValues.length; i++) {
    const v = referenceValues[i];
    if (!Number.isFinite(v) || v === 0) continue;
    const sig = countSignificantDecimals(v, MAX_SUPPORTED_PRECISION);
    if (sig > maxSig) maxSig = sig;
  }
  // Always allow at least 8 decimals (up to 12 when sub-satoshi decimals exist)
  return Math.max(8, Math.min(MAX_SUPPORTED_PRECISION, maxSig));
}

export function resolvePrecisionConfig(
  mode: PrecisionMode,
  referenceValues: number[],
  assetMaxPrecision = MAX_SUPPORTED_PRECISION,
): {
  mode: PrecisionMode;
  minDecimals: number;
  maxDecimals: number;
  resolvedDecimals: number;
  isFull: boolean;
  step: string;
} {
  const safeCap = Math.max(2, Math.min(MAX_SUPPORTED_PRECISION, Math.floor(assetMaxPrecision)));

  if (mode === 'full') {
    const observed = referenceValues.reduce(
      (max, v) => Math.max(max, countSignificantDecimals(v, MAX_SUPPORTED_PRECISION)),
      2,
    );
    const resolved = Math.max(2, Math.min(MAX_SUPPORTED_PRECISION, observed));
    return {
      mode,
      minDecimals: 2,
      maxDecimals: MAX_SUPPORTED_PRECISION,
      resolvedDecimals: resolved,
      isFull: true,
      step: 'any',
    };
  }

  if (mode === 'auto') {
    const valid = referenceValues.filter((v) => Number.isFinite(v) && v > 0);
    const minVal = valid.length > 0 ? Math.min(...valid) : 1;
    let base = 2;
    if (minVal < 0.00001) base = 10;
    else if (minVal < 0.0001) base = 8;
    else if (minVal < 0.01) base = 6;
    else if (minVal < 1) base = 4;

    const observed = valid.reduce(
      (max, v) => Math.max(max, countSignificantDecimals(v, safeCap)),
      base,
    );
    const resolved = Math.max(2, Math.min(safeCap, observed));
    return {
      mode,
      minDecimals: Math.min(resolved, base),
      maxDecimals: resolved,
      resolvedDecimals: resolved,
      isFull: false,
      step: resolved >= 10 ? 'any' : `0.${'0'.repeat(Math.max(0, resolved - 1))}1`,
    };
  }

  const fixed = Math.max(0, Math.min(MAX_SUPPORTED_PRECISION, mode));
  return {
    mode,
    minDecimals: fixed,
    maxDecimals: fixed,
    resolvedDecimals: fixed,
    isFull: false,
    step: fixed === 0 ? '1' : `0.${'0'.repeat(fixed - 1)}1`,
  };
}

function addThousandsSeparators(intPart: string): string {
  return intPart.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
}

/**
 * Formats a number with full Decimal.js precision and zero scientific notation.
 */
export function formatDecimalValue(
  value: number,
  options: {
    minDecimals?: number;
    maxDecimals?: number;
    trimTrailingZeros?: boolean;
    useGrouping?: boolean;
  } = {},
): string {
  if (!Number.isFinite(value)) return '0';
  const {
    minDecimals = 2,
    maxDecimals = MAX_SUPPORTED_PRECISION,
    trimTrailingZeros = false,
    useGrouping = true,
  } = options;

  const isNeg = value < 0;
  const absDec = new Decimal(Math.abs(value));
  const rawFixed = absDec.toFixed(Math.max(minDecimals, maxDecimals));
  const [intRaw, fracRaw = ''] = rawFixed.split('.');

  let frac = fracRaw;
  if (trimTrailingZeros) {
    let trimmed = frac.replace(/0+$/, '');
    if (trimmed.length < minDecimals) {
      trimmed = trimmed.padEnd(minDecimals, '0');
    }
    frac = trimmed;
  }

  const intFormatted = useGrouping ? addThousandsSeparators(intRaw) : intRaw;
  const sign = isNeg && (intRaw !== '0' || /[1-9]/.test(frac)) ? '-' : '';
  return frac.length > 0 ? `${sign}${intFormatted}.${frac}` : `${sign}${intFormatted}`;
}

export function formatPrecisionPrice(
  value: number,
  mode: PrecisionMode,
  referenceValues: number[] = [],
  assetMaxPrecision = MAX_SUPPORTED_PRECISION,
): string {
  if (!Number.isFinite(value)) return '0.00';
  const cfg = resolvePrecisionConfig(mode, [value, ...referenceValues], assetMaxPrecision);
  if (mode === 'full') {
    return formatDecimalValue(value, {
      minDecimals: 2,
      maxDecimals: MAX_SUPPORTED_PRECISION,
      trimTrailingZeros: true,
      useGrouping: true,
    });
  }
  if (mode === 'auto') {
    return formatDecimalValue(value, {
      minDecimals: cfg.minDecimals,
      maxDecimals: cfg.maxDecimals,
      trimTrailingZeros: true,
      useGrouping: true,
    });
  }
  return formatDecimalValue(value, {
    minDecimals: cfg.minDecimals,
    maxDecimals: cfg.maxDecimals,
    trimTrailingZeros: false,
    useGrouping: true,
  });
}

export function formatPrecisionKsh(
  value: number,
  mode: PrecisionMode,
  referenceValues: number[] = [],
  assetMaxPrecision = MAX_SUPPORTED_PRECISION,
): string {
  return `KSH ${formatPrecisionPrice(value, mode, referenceValues, assetMaxPrecision)}`;
}

export function formatPrecisionQty(
  value: number,
  mode: PrecisionMode,
  assetMaxPrecision = MAX_SUPPORTED_PRECISION,
): string {
  if (!Number.isFinite(value)) return '0';
  if (mode === 'full' || mode === 'auto') {
    return formatDecimalValue(value, {
      minDecimals: 0,
      maxDecimals: mode === 'full' ? MAX_SUPPORTED_PRECISION : assetMaxPrecision,
      trimTrailingZeros: true,
      useGrouping: true,
    });
  }
  return formatDecimalValue(value, {
    minDecimals: mode,
    maxDecimals: mode,
    trimTrailingZeros: false,
    useGrouping: true,
  });
}

export function formatPrecisionInputString(
  value: number,
  mode: PrecisionMode,
  referenceValues: number[] = [],
  assetMaxPrecision = MAX_SUPPORTED_PRECISION,
): string {
  if (!Number.isFinite(value)) return '0';
  const cfg = resolvePrecisionConfig(mode, [value, ...referenceValues], assetMaxPrecision);
  if (mode === 'full') {
    return formatDecimalValue(value, {
      minDecimals: 2,
      maxDecimals: MAX_SUPPORTED_PRECISION,
      trimTrailingZeros: true,
      useGrouping: false,
    });
  }
  if (mode === 'auto') {
    return formatDecimalValue(value, {
      minDecimals: cfg.minDecimals,
      maxDecimals: cfg.maxDecimals,
      trimTrailingZeros: true,
      useGrouping: false,
    });
  }
  return formatDecimalValue(value, {
    minDecimals: cfg.minDecimals,
    maxDecimals: cfg.maxDecimals,
    trimTrailingZeros: false,
    useGrouping: false,
  });
}

export function formatKsh(amount: number, decimals = 2): string {
  if (!Number.isFinite(amount)) return 'KSH 0.00';
  return `KSH ${formatDecimalValue(amount, {
    minDecimals: decimals,
    maxDecimals: decimals,
    trimTrailingZeros: false,
    useGrouping: true,
  })}`;
}

export function formatCompactKsh(amount: number): string {
  if (!Number.isFinite(amount)) return 'KSH 0';
  const abs = Math.abs(amount);
  const sign = amount < 0 ? '-' : '';
  if (abs >= 1e12) return `${sign}KSH ${(abs / 1e12).toFixed(3)}T`;
  if (abs >= 1e9) return `${sign}KSH ${(abs / 1e9).toFixed(2)}B`;
  if (abs >= 1e6) return `${sign}KSH ${(abs / 1e6).toFixed(2)}M`;
  if (abs >= 1e3) return `${sign}KSH ${(abs / 1e3).toFixed(1)}K`;
  if (abs > 0 && abs < 1) {
    return `${sign}KSH ${formatDecimalValue(abs, {
      minDecimals: 2,
      maxDecimals: MAX_SUPPORTED_PRECISION,
      trimTrailingZeros: true,
      useGrouping: true,
    })}`;
  }
  return `${sign}KSH ${abs.toFixed(2)}`;
}

export function formatNumber(val: number, decimals = 2): string {
  if (!Number.isFinite(val)) return '0';
  return val.toLocaleString('en-KE', {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  });
}

export function formatPct(val: number): string {
  if (!Number.isFinite(val)) return '0.00%';
  const sign = val > 0 ? '+' : '';
  return `${sign}${val.toFixed(2)}%`;
}

export function formatCountdown(msRemaining: number): string {
  if (msRemaining <= 0) return 'Unlocked & Claimable';
  const totalSec = Math.floor(msRemaining / 1000);
  const hrs = Math.floor(totalSec / 3600);
  const mins = Math.floor((totalSec % 3600) / 60);
  const secs = totalSec % 60;
  return `${String(hrs).padStart(2, '0')}h ${String(mins).padStart(2, '0')}m ${String(secs).padStart(2, '0')}s`;
}

export function formatDateTime(iso?: string | null): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleString('en-KE', {
    year: 'numeric',
    month: 'short',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  });
}
