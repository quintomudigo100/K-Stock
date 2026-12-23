export type OrderSide = 'buy' | 'sell';
export type OrderType = 'limit' | 'market';

export type OrderLifecycleStatus =
  | 'Created'
  | 'Validated'
  | 'Accepted'
  | 'Open'
  | 'Matching'
  | 'Partially Filled'
  | 'Filled'
  | 'Settled'
  | 'Cancelled';

export type MarketStateStatus =
  | 'Loading'
  | 'Processing'
  | 'Ranking'
  | 'Live'
  | 'Error Recovery';

export type ShareApprovalStatus = 'pending' | 'approved' | 'declined' | 'suspended';
export type EscrowProviderStatus = 'pending' | 'approved' | 'rejected' | 'paused';
export type KycStatus = 'verified' | 'pending' | 'suspended';
export type DisputeStatus = 'open' | 'investigating' | 'resolved' | 'dismissed';

export type Timeframe = '1s' | '1m' | '5m' | '15m' | '1h' | '1D';

export type PrecisionMode = 'auto' | 2 | 4 | 6 | 8 | 'full';

export type NavPage =
  | 'dashboard'
  | 'markets'
  | 'trade'
  | 'swap'
  | 'liquidity'
  | 'create'
  | 'wallets'
  | 'escrow'
  | 'shareholder'
  | 'admin';

export interface UserAccount {
  uid: string;
  displayName: string;
  email: string;
  role: 'trader' | 'admin';
  kycStatus: KycStatus;
  isFrozen: boolean;
  kshBalance: number;
  starterClaimed: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface ShareHolding {
  symbol: string;
  ownerUid: string;
  quantity: number;
  lockedCreatorShares?: number;
  sellableShares?: number;
  avgCostKsh: number;
  unclaimedDividendsKsh: number;
  lastDividendClaimAt: string;
  updatedAt: string;
}

export interface CompanyStock {
  symbol: string;
  name: string;
  registrationNumber: string;
  sector: string;
  description: string;
  logoUrl: string;
  creatorUid: string;
  approvalStatus: ShareApprovalStatus;
  rejectionReason: string;
  reviewedBy: string;
  resubmissionCount: number;
  totalSupply: number;
  initialSupply: number;
  circulatingSupply: number;
  creatorReservedSupply: number;
  initialPrice: number;
  ammLiquidityAmount: number;
  currentPrice: number;
  prevPrice24h: number;
  volume24h: number;
  dividendPoolKsh: number;
  maxPrecision?: number;
  createdAt: string;
  updatedAt: string;
}

export interface LiquidityPool {
  symbol: string;
  creatorUid: string;
  shareReserve: number;
  kshReserve: number;
  kInvariant: number;
  totalLiquidityAddedKsh: number;
  feesEarnedTreasuryKsh: number;
  feesEarnedShareholdersKsh: number;
  swapCount: number;
  locked: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface ClobOrder {
  id: string;
  symbol: string;
  userUid: string;
  side: OrderSide;
  orderType: OrderType;
  price: number;
  quantity: number;
  filledQuantity: number;
  status: OrderLifecycleStatus;
  createdAt: string;
  updatedAt: string;
}

export interface TradeExecution {
  id: string;
  symbol: string;
  buyerUid: string;
  sellerUid: string;
  executionType: 'CLOB' | 'AMM';
  side: OrderSide;
  price: number;
  quantity: number;
  totalKsh: number;
  feeKsh: number;
  createdAt: string;
}

export type SpreadConfigMode = 'auto' | 0.001 | 0.002 | 0.003 | 0.005;

export interface HybridOrderBookLevel {
  tierIndex: number; // 1..5
  offsetPct: number; // e.g. 0.001 for 0.10%
  price: number;
  quantity: number; // total available (clobQty + ammQty)
  clobQty: number;
  ammQty: number;
  totalKsh: number;
  orderCount: number;
  cumulativeQty: number;
  source: 'AMM' | 'CLOB' | 'HYBRID';
}

export interface OrderBookRecord {
  stockId: string;
  ammPrice: number;
  spreadStepPct: number;
  bidLevels: Array<{
    price: number;
    amount: number;
    totalKsh: number;
    source: 'AMM' | 'CLOB' | 'HYBRID';
  }>;
  askLevels: Array<{
    price: number;
    amount: number;
    totalKsh: number;
    source: 'AMM' | 'CLOB' | 'HYBRID';
  }>;
  updatedAt: string;
}

export interface EscrowProvider {
  uid: string;
  businessName: string;
  registrationNumber: string;
  collateralKsh: number;
  floatLinkToKshRate: number;
  kshToFloatLinkRate: number;
  status: EscrowProviderStatus;
  rejectionReason: string;
  totalSettledKsh: number;
  createdAt: string;
  updatedAt: string;
}

export interface EscrowTransaction {
  id: string;
  userUid: string;
  providerUid: string;
  direction: 'cash_in' | 'cash_out';
  floatLinkAmount: number;
  kshAmount: number;
  rateApplied: number;
  status: 'pending' | 'locked' | 'completed' | 'cancelled';
  createdAt: string;
  updatedAt: string;
}

export interface DisputeTicket {
  id: string;
  userUid: string;
  userEmail: string;
  category: 'trading' | 'escrow' | 'listing' | 'account';
  referenceId: string;
  subject: string;
  description: string;
  status: DisputeStatus;
  adminNotes: string;
  resolution: string;
  createdAt: string;
  updatedAt: string;
}

export interface UserNotification {
  id: string;
  userUid: string;
  type:
    | 'share_approved'
    | 'share_declined'
    | 'provider_approved'
    | 'provider_rejected'
    | 'dispute_update'
    | 'system';
  title: string;
  message: string;
  read: boolean;
  createdAt: string;
}

export interface PlatformTreasury {
  maxCapKsh: number;
  availableCapKsh: number;
  circulatingSupplyKsh: number;
  burnedRevenueKsh: number;
  treasuryBalanceKsh: number;
  creationFeesKsh: number;
  swapFeesKsh: number;
  tradingSpreadsKsh: number;
  updatedAt: string;
}

export interface PlatformFeeConfig {
  listingFeeKsh: number;
  swapFeeRate: number;
  clobSpreadRate: number;
  escrowApplicationFeeKsh: number;
  updatedAt: string;
}

export interface OhlcvCandle {
  time: number;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
}

export interface TechnicalAnalysisSummary {
  regime: 'Bullish Trend' | 'Bearish Trend' | 'Sideways Consolidation' | 'Upside Breakout' | 'Reversal Watch';
  confidence: number;
  predictedNextPrice: number;
  rsi14: number;
  macdHistogram: number;
  sma20: number;
  ema12: number;
  vwap: number;
  atr14: number;
  supportLevel: number;
  resistanceLevel: number;
}

export interface AdminAuditLog {
  id: string;
  adminUid: string;
  adminEmail: string;
  action: string;
  targetType: 'share' | 'user' | 'provider' | 'dispute' | 'platform' | 'admin';
  targetId: string;
  details: string;
  createdAt: string;
}

export type TradeSettlementState =
  | 'CREATED'
  | 'VALIDATING'
  | 'ASSET_LOCKED'
  | 'MATCHING'
  | 'EXECUTING'
  | 'SETTLING'
  | 'BALANCE_UPDATED'
  | 'COMPLETED'
  | 'FAILED'
  | 'ROLLBACK'
  | 'RETRY';

export interface PendingSettlement {
  id: string;
  tradeId: string;
  orderId: string;
  senderUid: string;
  recipientUid: string;
  symbol: string;
  creditKsh: number;
  creditShares: number;
  execPrice: number;
  claimed: boolean;
  createdAt: string;
}

export type WalletTransferStatus =
  | 'Pending'
  | 'Processing'
  | 'Completed'
  | 'Failed'
  | 'Reversed';

export interface WalletTransfer {
  id: string;
  senderUid: string;
  senderEmail: string;
  recipientUid: string;
  recipientEmail: string;
  amountKsh: number;
  status: WalletTransferStatus;
  idempotencyKey: string;
  errorReason: string;
  createdAt: string;
  updatedAt: string;
}

export interface SharePosition {
  id: string;
  symbol: string;
  ownerUid: string;
  quantity: number;
  updatedAt: string;
}

export interface DividendPoolEvent {
  id: string;
  sourceTradeId: string;
  symbol: string;
  revenueSource: string;
  totalRevenueKsh: number;
  platformAllocationKsh: number;
  shareholderPoolKsh: number;
  issuedSharesSnapshot: number;
  remainingPoolKsh: number;
  claimedPoolKsh: number;
  createdAt: string;
  updatedAt: string;
}

export interface DividendEntitlement {
  id: string;
  poolId: string;
  sourceTradeId: string;
  symbol: string;
  userUid: string;
  revenueSource: string;
  sharesOwnedAtPool: number;
  issuedSharesSnapshot: number;
  ownershipPct: number;
  entitledAmountKsh: number;
  claimed: boolean;
  poolGeneratedAt: string;
  claimedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface DividendClaimRecord {
  id: string;
  poolId: string;
  sourceTradeId: string;
  symbol: string;
  userUid: string;
  revenueSource: string;
  poolGeneratedAt: string;
  sharesOwnedAtPool: number;
  issuedSharesSnapshot: number;
  ownershipPct: number;
  claimedAmountKsh: number;
  remainingUnclaimedAfterKsh: number;
  claimedAt: string;
}

export interface NewTradeEvent {
  event: 'NEW_TRADE';
  symbol: string;
  price: number;
  quantity: number;
  side: 'BUY' | 'SELL';
  timestamp: number;
  source?: 'matching' | 'execution' | 'liquidity' | 'market_maker';
  totalKsh?: number;
  tradeId?: string;
}

export type TradingBusTopic =
  | 'trade.created'
  | 'trade.validated'
  | 'trade.executed'
  | 'trade.completed'
  | 'order.partial_fill'
  | 'order.cancelled'
  | 'balance.updated'
  | 'wallet.updated'
  | 'portfolio.updated'
  | 'liquidity.updated'
  | 'price.updated'
  | 'trading.alert'
  | 'NEW_TRADE'
  | 'PRICE_UPDATE'
  | 'ORDER_FILLED'
  | 'LIMIT_ORDER_MATCHED'
  | 'LIQUIDITY_ADDED'
  | 'LIQUIDITY_REMOVED'
  | 'VOLUME_SPIKE'
  | 'MARKET_VOLATILITY_CHANGE'
  | 'BID_INCREASE'
  | 'ASK_INCREASE'
  | 'LARGE_ORDER_FILLED'
  | 'PRICE_IMPACT'
  | 'ORDERBOOK_UPDATE'
  | 'wallet.transfer.created'
  | 'wallet.sender.debited'
  | 'wallet.receiver.credited'
  | 'wallet.transfer.completed'
  | 'wallet.transfer.failed'
  | 'wallet.transfer.reversed';

export interface TradingBusEvent {
  id: string;
  topic: TradingBusTopic;
  symbol: string;
  message: string;
  payload: Record<string, unknown>;
  timestamp: string;
}

export const PRIMARY_ADMIN_EMAIL = 'mudigoomondi@gmail.com';

export const BLUEPRINT_CONSTRAINTS = {
  MAX_CAP_KSH: 10_000_000_000_000,
  STOCK_CREATION_FEE_KSH: 1_000,
  ESCROW_APP_FEE_KSH: 5_000,
  ESCROW_MIN_COLLATERAL_KSH: 5_000,
  SWAP_FEE_RATE: 0.001, // 0.1%
  SWAP_TREASURY_SHARE: 0.7, // 70%
  SWAP_SHAREHOLDER_SHARE: 0.3, // 30%
  CLOB_SPREAD_FEE_RATE: 0.001, // 0.1% spot trading spread
  DIVIDEND_UNLOCK_MS: 24 * 60 * 60 * 1000, // 24 hours
  SYMBOL_PATTERN: /^[A-Z0-9]{2,10}$/,
  ID_PATTERN: /^[a-zA-Z0-9_-]{1,128}$/,
  COMPANY_NAME_MAX: 80,
  REG_NUMBER_MAX: 40,
  SECTOR_MAX: 40,
  DESCRIPTION_MAX: 600,
  BUSINESS_NAME_MAX: 80,
} as const;
