import { useState } from 'react';

interface CompanyAvatarProps {
  symbol: string;
  name: string;
  logoUrl?: string;
  size?: 'sm' | 'md' | 'lg';
}

export function CompanyAvatar({ symbol, name, logoUrl, size = 'md' }: CompanyAvatarProps) {
  const [failed, setFailed] = useState(false);

  const dims =
    size === 'sm' ? 'w-7 h-7 text-[11px]' : size === 'lg' ? 'w-12 h-12 text-sm' : 'w-9 h-9 text-xs';

  if (!logoUrl || failed) {
    return (
      <div
        className={`${dims} rounded-md bg-slate-800/90 border border-[#232B38] flex items-center justify-center font-mono font-semibold text-amber-400 shrink-0 select-none`}
        title={name}
      >
        {symbol.slice(0, 3)}
      </div>
    );
  }

  return (
    <img
      src={logoUrl}
      alt={`${name} emblem`}
      referrerPolicy="no-referrer"
      onError={() => setFailed(true)}
      className={`${dims} rounded-md object-cover border border-[#232B38] bg-slate-900 shrink-0`}
    />
  );
}
