import {
  BLUEPRINT_CONSTRAINTS,
  type PlatformFeeConfig,
  type PlatformTreasury,
} from '../types/exchange';

export const HERO_NAIROBI_IMAGE = '/src/assets/images/hero_nairobi_exchange_1797497966143.jpg';

// Legacy demo ticker symbols to purge if present from early launch testing
export const LEGACY_DEMO_SYMBOLS = ['SFTK', 'NDPY', 'RVGE', 'MPLG', 'KIBO'] as const;

export const LEGACY_DEMO_REG_NUMBERS = new Set([
  'PVT-KE-2019-88412',
  'PVT-KE-2021-40918',
  'PLC-KE-2018-11204',
  'PVT-KE-2020-77310',
  'PVT-KE-2022-55109',
]);

export const INITIAL_TREASURY: PlatformTreasury = {
  maxCapKsh: BLUEPRINT_CONSTRAINTS.MAX_CAP_KSH,
  availableCapKsh: BLUEPRINT_CONSTRAINTS.MAX_CAP_KSH,
  circulatingSupplyKsh: 0,
  burnedRevenueKsh: 0,
  treasuryBalanceKsh: 0,
  creationFeesKsh: 0,
  swapFeesKsh: 0,
  tradingSpreadsKsh: 0,
  updatedAt: new Date().toISOString(),
};

export const INITIAL_FEE_CONFIG: PlatformFeeConfig = {
  listingFeeKsh: BLUEPRINT_CONSTRAINTS.STOCK_CREATION_FEE_KSH,
  swapFeeRate: BLUEPRINT_CONSTRAINTS.SWAP_FEE_RATE,
  clobSpreadRate: BLUEPRINT_CONSTRAINTS.CLOB_SPREAD_FEE_RATE,
  escrowApplicationFeeKsh: BLUEPRINT_CONSTRAINTS.ESCROW_APP_FEE_KSH,
  updatedAt: new Date().toISOString(),
};
