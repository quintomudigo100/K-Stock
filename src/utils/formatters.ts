export function formatKsh(amount: number, decimals = 2): string {
  if (!Number.isFinite(amount)) return 'KSH 0.00';
  return `KSH ${amount.toLocaleString('en-KE', {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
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
