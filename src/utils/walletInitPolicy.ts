/**
 * K-STOCK New Account Wallet Initialization Policy & Migration Safeguards
 *
 * Enforces that newly registered accounts always start at KSh 0 with no automatic
 * credit allocation while strictly protecting existing user account balances from
 * any unintended migration, reset, or backfill overwrites.
 */

export const PREVIOUS_DEFAULT_WALLET_KSH_BALANCE = 100_000;
export const INITIAL_NEW_ACCOUNT_KSH_BALANCE = 0;

export const WALLET_INIT_AUDIT_LOG_ID = 'log-wallet-init-zero-ksh-v1';

export const WALLET_INIT_CHANGE_POLICY = {
  effectiveAt: '2026-12-21T01:31:12-08:00',
  responsibleSystem: 'K-STOCK Engineering / Automated Wallet Initialization Policy',
  previousDefaultKsh: PREVIOUS_DEFAULT_WALLET_KSH_BALANCE,
  newDefaultKsh: INITIAL_NEW_ACCOUNT_KSH_BALANCE,
  appliesTo: 'new_accounts_only' as const,
  migrationExecuted: false,
} as const;

export interface NewUserWalletSeedParams {
  uid: string;
  displayName: string;
  email: string;
  role: 'trader' | 'admin';
  kycStatus: 'verified' | 'pending' | 'suspended';
  createdAt: unknown;
  updatedAt: unknown;
}

/**
 * Builds the Firestore document payload for a brand-new user registration.
 * Strictly initializes kshBalance to 0 KSh and starterClaimed to false.
 */
export function buildNewUserWalletSeed(params: NewUserWalletSeedParams) {
  if (INITIAL_NEW_ACCOUNT_KSH_BALANCE !== 0) {
    throw new Error('Wallet initialization policy violation: default balance must be 0 KSh.');
  }
  return {
    uid: params.uid,
    displayName: params.displayName.slice(0, 100),
    email: params.email.slice(0, 160),
    role: params.role,
    kycStatus: params.kycStatus,
    isFrozen: false,
    kshBalance: INITIAL_NEW_ACCOUNT_KSH_BALANCE,
    starterClaimed: false,
    createdAt: params.createdAt,
    updatedAt: params.updatedAt,
  };
}

/**
 * Migration safety guard: blocks any bootstrap/backfill or migration routine
 * from writing or resetting kshBalance on an already-existing user account.
 */
export function assertExistingAccountProtected(
  accountAlreadyExists: boolean,
  mutationPayload: Record<string, unknown>,
): void {
  if (!accountAlreadyExists) {
    throw new Error('Safeguard error: existing-account protection invoked for non-existent user.');
  }
  if ('kshBalance' in mutationPayload || 'starterClaimed' in mutationPayload) {
    throw new Error(
      'Migration safeguard blocked: existing user wallet balances cannot be altered or reset during bootstrap/backfill.',
    );
  }
}

export function buildWalletInitAuditDetails(): string {
  return (
    `Date/Time: ${WALLET_INIT_CHANGE_POLICY.effectiveAt} | ` +
    `Responsible: ${WALLET_INIT_CHANGE_POLICY.responsibleSystem} | ` +
    `Previous Default: KSH ${PREVIOUS_DEFAULT_WALLET_KSH_BALANCE.toLocaleString()} | ` +
    `New Default: KSH ${INITIAL_NEW_ACCOUNT_KSH_BALANCE.toLocaleString()} | ` +
    `Safeguard: New accounts only; existing account balances preserved with zero migration reset.`
  ).slice(0, 600);
}
