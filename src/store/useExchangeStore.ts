import Decimal from 'decimal.js';
import {
  collection,
  doc,
  getDoc,
  getDocs,
  increment,
  limit,
  query,
  runTransaction,
  serverTimestamp,
  setDoc,
  Timestamp,
  updateDoc,
  where,
  writeBatch,
  type WriteBatch,
} from 'firebase/firestore';
import { v4 as uuidv4 } from 'uuid';
import { create } from 'zustand';
import { INITIAL_FEE_CONFIG, INITIAL_TREASURY } from '../data/seedMarket';
import { computeAddLiquidity, quoteAmmSwap } from '../engines/ammEngine';
import { getSpotPricingFromDex, matchClobOrder } from '../engines/clobEngine';
import {
  computeShareholderDividend,
  splitTradingRevenue,
  summarizeSymbolDividends,
} from '../engines/dividendEngine';
import { buildHybridOrderBook, computeSyncedAmmPrice } from '../engines/hybridOrderbookEngine';
import { startTradeLifecycleActor } from '../engines/tradeLifecycleMachine';
import { tradingEventBus } from '../engines/tradingEventBus';
import { enqueueWalletTransferJob, startWalletTransferActor } from '../engines/walletTransferWorkflow';
import { auth, db, handleFirestoreError, OperationType } from '../lib/firebase';
import {
  allocateLiquidityShares,
  CREATOR_LOCK_REJECTION_MESSAGE,
  resolveShareLockBreakdown,
} from '../utils/shareLocks';
import {
  BLUEPRINT_CONSTRAINTS,
  PRIMARY_ADMIN_EMAIL,
  type AdminAuditLog,
  type ClobOrder,
  type CompanyStock,
  type DisputeStatus,
  type DisputeTicket,
  type DividendClaimRecord,
  type DividendEntitlement,
  type DividendPoolEvent,
  type EscrowProvider,
  type EscrowTransaction,
  type LiquidityPool,
  type MarketStateStatus,
  type NavPage,
  type NewTradeEvent,
  type OrderBookRecord,
  type OrderSide,
  type OrderType,
  type PlatformFeeConfig,
  type PlatformTreasury,
  type PrecisionMode,
  type ShareHolding,
  type SharePosition,
  type SpreadConfigMode,
  type Timeframe,
  type TradeExecution,
  type TradeSettlementState,
  type TradingBusEvent,
  type UserAccount,
  type UserNotification,
  type WalletTransfer,
  type WalletTransferStatus,
} from '../types/exchange';

export interface NotificationToast {
  id: string;
  type: 'success' | 'error' | 'info';
  title: string;
  message: string;
}

interface ExchangeState {
  activePage: NavPage;
  selectedSymbol: string;
  editingShareSymbol: string | null;
  timeframe: Timeframe;
  pricePrecision: PrecisionMode;
  spreadMode: SpreadConfigMode;
  authReady: boolean;
  isAuthenticated: boolean;
  marketStatus: MarketStateStatus;

  account: UserAccount;
  allUsers: UserAccount[];
  holdings: ShareHolding[];
  companies: CompanyStock[];
  pools: LiquidityPool[];
  orders: ClobOrder[];
  orderBooks: OrderBookRecord[];
  trades: TradeExecution[];
  escrowProviders: EscrowProvider[];
  escrowTransactions: EscrowTransaction[];
  disputes: DisputeTicket[];
  notifications: UserNotification[];
  auditLogs: AdminAuditLog[];
  walletTransfers: WalletTransfer[];
  sharePositions: SharePosition[];
  dividendPools: DividendPoolEvent[];
  dividendEntitlements: DividendEntitlement[];
  dividendClaims: DividendClaimRecord[];
  treasury: PlatformTreasury;
  feeConfig: PlatformFeeConfig;
  toasts: NotificationToast[];
  activeTradeLock: boolean;
  pendingTransferCount: number;
  lastTradeLifecycle: {
    tradeId: string;
    symbol: string;
    state: TradeSettlementState;
    history: TradeSettlementState[];
    errorMessage: string | null;
  } | null;
  lastTransferLifecycle: {
    transferId: string;
    recipientEmail: string;
    amountKsh: number;
    state: WalletTransferStatus;
    history: WalletTransferStatus[];
    errorMessage: string | null;
  } | null;
  tradingFeed: TradingBusEvent[];

  // Setters
  setActivePage: (page: NavPage) => void;
  setSelectedSymbol: (symbol: string) => void;
  setEditingShareSymbol: (symbol: string | null) => void;
  setTimeframe: (tf: Timeframe) => void;
  setPricePrecision: (mode: PrecisionMode) => void;
  setSpreadMode: (mode: SpreadConfigMode) => void;
  setAuthState: (ready: boolean, isAuth: boolean, account?: UserAccount) => void;
  setAllUsers: (users: UserAccount[]) => void;
  setHoldings: (holdings: ShareHolding[]) => void;
  setCompanies: (companies: CompanyStock[]) => void;
  setPools: (pools: LiquidityPool[]) => void;
  setOrders: (orders: ClobOrder[]) => void;
  setOrderBooks: (books: OrderBookRecord[]) => void;
  setTrades: (trades: TradeExecution[]) => void;
  setEscrowProviders: (providers: EscrowProvider[]) => void;
  setEscrowTransactions: (txs: EscrowTransaction[]) => void;
  setDisputes: (disputes: DisputeTicket[]) => void;
  setNotifications: (notifications: UserNotification[]) => void;
  setAuditLogs: (logs: AdminAuditLog[]) => void;
  setWalletTransfers: (transfers: WalletTransfer[]) => void;
  setSharePositions: (positions: SharePosition[]) => void;
  setDividendPools: (pools: DividendPoolEvent[]) => void;
  setDividendEntitlements: (entitlements: DividendEntitlement[]) => void;
  setDividendClaims: (claims: DividendClaimRecord[]) => void;
  setTreasury: (treasury: PlatformTreasury) => void;
  setFeeConfig: (feeConfig: PlatformFeeConfig) => void;
  pushToast: (toast: Omit<NotificationToast, 'id'>) => void;
  dismissToast: (id: string) => void;

  // User & Trading Actions
  sendKshTransfer: (recipientEmail: string, amountKsh: number, idempotencyKey?: string) => Promise<boolean>;
  reverseWalletTransfer: (transferId: string) => Promise<boolean>;
  createCompanyStock: (params: {
    name: string;
    registrationNumber: string;
    symbol: string;
    sector: string;
    description: string;
    logoUrl: string;
    totalSupply: number;
    initialSupply: number;
    initialPrice: number;
  }) => Promise<boolean>;
  resubmitCompanyStock: (
    symbol: string,
    params: {
      name: string;
      registrationNumber: string;
      sector: string;
      description: string;
      logoUrl: string;
      totalSupply: number;
      initialSupply: number;
      initialPrice: number;
    },
  ) => Promise<boolean>;
  addPoolLiquidity: (symbol: string, shareAmount: number, kshAmount: number) => Promise<boolean>;
  executeAmmSwap: (
    symbol: string,
    direction: 'ksh_to_shares' | 'shares_to_ksh',
    amountIn: number,
  ) => Promise<boolean>;
  placeClobOrder: (params: {
    symbol: string;
    side: OrderSide;
    orderType: OrderType;
    price: number;
    quantity: number;
  }) => Promise<boolean>;
  cancelClobOrder: (orderId: string) => Promise<boolean>;

  // Escrow Actions
  applyEscrowProvider: (params: {
    businessName: string;
    registrationNumber: string;
    collateralKsh: number;
    floatLinkToKshRate: number;
    kshToFloatLinkRate: number;
  }) => Promise<boolean>;
  resubmitEscrowProvider: (params: {
    businessName: string;
    registrationNumber: string;
    collateralKsh: number;
    floatLinkToKshRate: number;
    kshToFloatLinkRate: number;
  }) => Promise<boolean>;
  updateEscrowRates: (floatLinkToKshRate: number, kshToFloatLinkRate: number) => Promise<boolean>;
  executeEscrowSettlement: (params: {
    providerUid: string;
    direction: 'cash_in' | 'cash_out';
    amount: number;
  }) => Promise<boolean>;
  claimShareholderDividends: (symbol: string) => Promise<boolean>;

  // Disputes & Notifications
  submitDispute: (params: {
    category: DisputeTicket['category'];
    referenceId: string;
    subject: string;
    description: string;
  }) => Promise<boolean>;
  markNotificationRead: (notifId: string) => Promise<void>;

  // Admin Governance Actions
  adminReviewShare: (
    symbol: string,
    decision: 'approved' | 'declined' | 'suspended',
    reason: string,
  ) => Promise<boolean>;
  adminDeleteShare: (symbol: string) => Promise<boolean>;
  adminReviewEscrowProvider: (
    providerUid: string,
    decision: 'approved' | 'rejected' | 'paused',
    reason: string,
  ) => Promise<boolean>;
  adminUpdateUser: (
    targetUid: string,
    updates: Partial<Pick<UserAccount, 'kycStatus' | 'isFrozen'>>,
  ) => Promise<boolean>;
  adminSetAdminPrivilege: (
    targetUid: string,
    targetEmail: string,
    grant: boolean,
  ) => Promise<boolean>;
  adminResolveDispute: (
    disputeId: string,
    status: DisputeStatus,
    adminNotes: string,
    resolution: string,
  ) => Promise<boolean>;
  adminUpdateFeeConfig: (nextConfig: Omit<PlatformFeeConfig, 'updatedAt'>) => Promise<boolean>;
  adminBurnRevenue: (amountKsh: number) => Promise<boolean>;
  adminTransferCap: (amountKsh: number, recipientLabel: string) => Promise<boolean>;
}

const DEFAULT_GUEST_ACCOUNT: UserAccount = {
  uid: 'guest-session',
  displayName: 'Guest Viewer',
  email: 'guest@kstock.co.ke',
  role: 'trader',
  kycStatus: 'pending',
  isFrozen: false,
  kshBalance: 0,
  starterClaimed: false,
  createdAt: new Date().toISOString(),
  updatedAt: new Date().toISOString(),
};

const PRECISION_STORAGE_KEY = 'kstock_spot_precision';

function loadInitialPrecision(): PrecisionMode {
  if (typeof window === 'undefined') return 'auto';
  try {
    const raw = window.localStorage.getItem(PRECISION_STORAGE_KEY);
    if (raw === 'auto' || raw === 'full') return raw;
    if (raw === '2' || raw === '4' || raw === '6' || raw === '8') {
      return Number(raw) as PrecisionMode;
    }
  } catch {
    // Ignore storage read restrictions
  }
  return 'auto';
}

export const useExchangeStore = create<ExchangeState>((set, get) => ({
  activePage: 'dashboard',
  selectedSymbol: '',
  editingShareSymbol: null,
  timeframe: '1h',
  pricePrecision: loadInitialPrecision(),
  spreadMode: 'auto',
  authReady: false,
  isAuthenticated: false,
  marketStatus: 'Live',

  account: DEFAULT_GUEST_ACCOUNT,
  allUsers: [],
  holdings: [],
  companies: [],
  pools: [],
  orders: [],
  orderBooks: [],
  trades: [],
  escrowProviders: [],
  escrowTransactions: [],
  disputes: [],
  notifications: [],
  auditLogs: [],
  walletTransfers: [],
  sharePositions: [],
  dividendPools: [],
  dividendEntitlements: [],
  dividendClaims: [],
  treasury: INITIAL_TREASURY,
  feeConfig: INITIAL_FEE_CONFIG,
  toasts: [],
  activeTradeLock: false,
  pendingTransferCount: 0,
  lastTradeLifecycle: null,
  lastTransferLifecycle: null,
  tradingFeed: tradingEventBus.getRecentEvents(),

  setActivePage: (activePage) => set({ activePage }),
  setSelectedSymbol: (selectedSymbol) => set({ selectedSymbol }),
  setEditingShareSymbol: (editingShareSymbol) => set({ editingShareSymbol }),
  setTimeframe: (timeframe) => set({ timeframe }),
  setPricePrecision: (pricePrecision) => {
    try {
      window.localStorage.setItem(PRECISION_STORAGE_KEY, String(pricePrecision));
    } catch {
      // Ignore storage restrictions
    }
    set({ pricePrecision });
  },
  setSpreadMode: (spreadMode) => set({ spreadMode }),
  setAuthState: (authReady, isAuthenticated, account) =>
    set((state) => ({
      authReady,
      isAuthenticated,
      account: account ?? (isAuthenticated ? state.account : DEFAULT_GUEST_ACCOUNT),
      ...(isAuthenticated
        ? {}
        : {
            holdings: [],
            companies: [],
            pools: [],
            orders: [],
            trades: [],
            escrowProviders: [],
            escrowTransactions: [],
            disputes: [],
            notifications: [],
            auditLogs: [],
            walletTransfers: [],
            sharePositions: [],
            dividendPools: [],
            dividendEntitlements: [],
            dividendClaims: [],
            allUsers: [],
            lastTransferLifecycle: null,
            pendingTransferCount: 0,
          }),
    })),
  setAllUsers: (allUsers) => set({ allUsers }),
  setHoldings: (holdings) => set({ holdings }),
  setCompanies: (companies) =>
    set((state) => {
      const approved = companies.filter((c) => c.approvalStatus === 'approved');
      const stillValid = approved.some((c) => c.symbol === state.selectedSymbol);
      return {
        companies,
        selectedSymbol: stillValid ? state.selectedSymbol : (approved[0]?.symbol ?? ''),
      };
    }),
  setPools: (pools) => set({ pools }),
  setOrders: (orders) => set({ orders }),
  setOrderBooks: (orderBooks) => set({ orderBooks }),
  setTrades: (trades) => set({ trades }),
  setEscrowProviders: (escrowProviders) => set({ escrowProviders }),
  setEscrowTransactions: (escrowTransactions) => set({ escrowTransactions }),
  setDisputes: (disputes) => set({ disputes }),
  setNotifications: (notifications) => set({ notifications }),
  setAuditLogs: (auditLogs) => set({ auditLogs }),
  setWalletTransfers: (walletTransfers) => set({ walletTransfers }),
  setSharePositions: (sharePositions) => set({ sharePositions }),
  setDividendPools: (dividendPools) => set({ dividendPools }),
  setDividendEntitlements: (dividendEntitlements) => set({ dividendEntitlements }),
  setDividendClaims: (dividendClaims) => set({ dividendClaims }),
  setTreasury: (treasury) => set({ treasury }),
  setFeeConfig: (feeConfig) => set({ feeConfig }),

  pushToast: (toast) => {
    const id = uuidv4().slice(0, 8);
    set((s) => ({ toasts: [...s.toasts.slice(-3), { ...toast, id }] }));
    setTimeout(() => {
      set((s) => ({ toasts: s.toasts.filter((t) => t.id !== id) }));
    }, 5000);
  },

  dismissToast: (id) => set((s) => ({ toasts: s.toasts.filter((t) => t.id !== id) })),

  sendKshTransfer: async (recipientEmail, amountKsh, explicitIdempotencyKey) => {
    const { account, allUsers, walletTransfers, isAuthenticated, pushToast } = get();
    if (!isAuthenticated || !auth.currentUser) {
      pushToast({ type: 'error', title: 'Sign In Required', message: 'Sign in with Google to transfer KSH.' });
      return false;
    }
    if (account.isFrozen) {
      pushToast({ type: 'error', title: 'Account Restricted', message: 'Your account is frozen pending admin review.' });
      return false;
    }

    const targetEmail = recipientEmail.trim().toLowerCase();
    const cleanAmount = Number(new Decimal(Number.isFinite(amountKsh) ? amountKsh : 0).toFixed(2));

    if (!targetEmail.includes('@') || targetEmail.length < 3 || targetEmail.length > 160) {
      pushToast({ type: 'error', title: 'Invalid Recipient', message: 'Enter a valid registered recipient email.' });
      return false;
    }
    if (targetEmail === account.email.trim().toLowerCase()) {
      pushToast({ type: 'error', title: 'Self-Transfer Blocked', message: 'Recipient email must belong to another K-STOCK user.' });
      return false;
    }
    if (!Number.isFinite(cleanAmount) || cleanAmount <= 0) {
      pushToast({ type: 'error', title: 'Invalid Transfer', message: 'Enter a positive KSH transfer amount.' });
      return false;
    }
    if (account.kshBalance <= 0) {
      pushToast({ type: 'error', title: 'Zero Balance Guard', message: 'Main KSH Wallet balance is zero.' });
      return false;
    }
    if (cleanAmount > account.kshBalance) {
      pushToast({
        type: 'error',
        title: 'Insufficient Balance',
        message: `Transfer requires KSH ${cleanAmount.toLocaleString()} (Available: KSH ${account.kshBalance.toLocaleString()}).`,
      });
      return false;
    }

    const uid = auth.currentUser.uid;
    const idempotencyKey = (explicitIdempotencyKey || `wtx-${uuidv4().slice(0, 14)}`).slice(0, 128);
    if (walletTransfers.some((t) => t.idempotencyKey === idempotencyKey && t.status !== 'Failed')) {
      pushToast({ type: 'info', title: 'Duplicate Blocked', message: 'This transfer request was already submitted.' });
      return false;
    }

    // Lookup recipient UID in /userDirectory/{emailKey} (with Admin allUsers fallback)
    let recipientUid = '';
    try {
      const dirSnap = await getDoc(doc(db, 'userDirectory', targetEmail));
      if (dirSnap.exists()) {
        recipientUid = String(dirSnap.data().uid ?? '');
      } else if (hasAdminAuthority(account)) {
        const matched = allUsers.find((u) => u.email.trim().toLowerCase() === targetEmail);
        if (matched) {
          recipientUid = matched.uid;
          await setDoc(doc(db, 'userDirectory', targetEmail), {
            uid: matched.uid,
            email: targetEmail,
            displayName: (matched.displayName || targetEmail.split('@')[0] || 'Trader').slice(0, 100),
            updatedAt: serverTimestamp(),
          });
        }
      }
    } catch (err) {
      console.warn('Recipient directory lookup notice:', err);
    }

    if (!recipientUid) {
      pushToast({
        type: 'error',
        title: 'Recipient Not Found',
        message: `No verified wallet found for ${targetEmail}. Ask the recipient to sign in once first.`,
      });
      return false;
    }
    if (recipientUid === uid) {
      pushToast({ type: 'error', title: 'Self-Transfer Blocked', message: 'Cannot send KSH to your own wallet.' });
      return false;
    }

    const transferId = `wtr-${uuidv4().slice(0, 12)}`;
    const actor = startWalletTransferActor({
      transferId,
      senderUid: uid,
      recipientEmail: targetEmail,
      amountKsh: cleanAmount,
    });

    const syncTransferLifecycle = () => {
      const snap = actor.getSnapshot();
      set({
        lastTransferLifecycle: {
          transferId,
          recipientEmail: targetEmail,
          amountKsh: cleanAmount,
          state: snap.value as WalletTransferStatus,
          history: snap.context.history,
          errorMessage: snap.context.errorMessage,
        },
        tradingFeed: tradingEventBus.getRecentEvents(),
      });
    };

    set((s) => ({ pendingTransferCount: s.pendingTransferCount + 1 }));
    syncTransferLifecycle();

    try {
      return await enqueueWalletTransferJob(idempotencyKey, async () => {
        const prevAccount = { ...get().account };
        const prevTransfers = [...get().walletTransfers];
        const isAdmin = hasAdminAuthority(prevAccount);

        actor.send({ type: 'PROCESS' });
        syncTransferLifecycle();

        tradingEventBus.publish(
          'wallet.transfer.created',
          'KSH',
          `Initiated KSH ${cleanAmount.toLocaleString()} transfer to ${targetEmail}`,
          { transferId, senderUid: uid, recipientUid, amountKsh: cleanAmount },
        );

        const executeAtomicTransfer = async () => {
          return runTransaction(db, async (tx) => {
            const senderRef = doc(db, 'users', uid);
            const senderSnap = await tx.get(senderRef);
            if (!senderSnap.exists()) {
              throw new Error('Sender wallet account could not be found.');
            }
            const sData = senderSnap.data();
            if (sData.isFrozen === true) {
              throw new Error('Sender account is frozen.');
            }

            const freshSenderBal = Number(sData.kshBalance ?? 0);
            if (freshSenderBal <= 0 || cleanAmount > freshSenderBal) {
              throw new Error(
                `Insufficient KSH balance (Available: KSH ${freshSenderBal.toLocaleString()}).`,
              );
            }

            const nextSenderBal = Number(new Decimal(freshSenderBal).minus(cleanAmount).toFixed(2));
            const senderUpdates: Record<string, unknown> = {
              kshBalance: nextSenderBal,
              updatedAt: serverTimestamp(),
            };
            if (sData.kycStatus === undefined) senderUpdates.kycStatus = 'verified';
            if (sData.isFrozen === undefined) senderUpdates.isFrozen = false;
            if (sData.starterClaimed === undefined) senderUpdates.starterClaimed = false;

            const transferRef = doc(db, 'walletTransfers', transferId);
            const senderEmail = String(sData.email ?? prevAccount.email).slice(0, 160);

            if (isAdmin) {
              const recipientRef = doc(db, 'users', recipientUid);
              const recipientSnap = await tx.get(recipientRef);
              if (!recipientSnap.exists()) {
                throw new Error(`Recipient wallet for ${targetEmail} does not exist.`);
              }
              const rData = recipientSnap.data();
              const freshRecipientBal = Number(rData.kshBalance ?? 0);
              const nextRecipientBal = Number(
                new Decimal(freshRecipientBal).plus(cleanAmount).toFixed(2),
              );
              const recipientUpdates: Record<string, unknown> = {
                kshBalance: nextRecipientBal,
                updatedAt: serverTimestamp(),
              };
              if (rData.kycStatus === undefined) recipientUpdates.kycStatus = 'verified';
              if (rData.isFrozen === undefined) recipientUpdates.isFrozen = false;
              if (rData.starterClaimed === undefined) recipientUpdates.starterClaimed = false;

              tx.update(senderRef, senderUpdates);
              tx.update(recipientRef, recipientUpdates);
              tx.set(transferRef, {
                id: transferId,
                senderUid: uid,
                senderEmail,
                recipientUid,
                recipientEmail: targetEmail,
                amountKsh: cleanAmount,
                status: 'Completed',
                idempotencyKey,
                errorReason: '',
                createdAt: serverTimestamp(),
                updatedAt: serverTimestamp(),
              });

              const notifId = `ntf-${uuidv4().slice(0, 12)}`;
              tx.set(doc(db, 'notifications', notifId), {
                id: notifId,
                userUid: recipientUid,
                type: 'system',
                title: `Received KSH ${cleanAmount.toLocaleString()}`,
                message: `${senderEmail} transferred KSH ${cleanAmount.toLocaleString()} to your Main KSH Wallet.`,
                read: false,
                createdAt: serverTimestamp(),
              });

              return {
                status: 'Completed' as WalletTransferStatus,
                nextSenderBal,
                nextRecipientBal,
                senderEmail,
              };
            }

            tx.update(senderRef, senderUpdates);
            tx.set(transferRef, {
              id: transferId,
              senderUid: uid,
              senderEmail,
              recipientUid,
              recipientEmail: targetEmail,
              amountKsh: cleanAmount,
              status: 'Processing',
              idempotencyKey,
              errorReason: '',
              createdAt: serverTimestamp(),
              updatedAt: serverTimestamp(),
            });

            return {
              status: 'Processing' as WalletTransferStatus,
              nextSenderBal,
              nextRecipientBal: null,
              senderEmail,
            };
          });
        };

        try {
          let txRes: Awaited<ReturnType<typeof executeAtomicTransfer>>;
          try {
            txRes = await executeAtomicTransfer();
          } catch (firstErr) {
            const msg = firstErr instanceof Error ? firstErr.message : String(firstErr);
            const isBusinessError =
              msg.includes('Insufficient') ||
              msg.includes('frozen') ||
              msg.includes('permission') ||
              msg.includes('does not exist');
            if (isBusinessError) throw firstErr;
            // Automatic retry on transient Firestore transaction contention
            actor.send({ type: 'FAIL', error: msg });
            actor.send({ type: 'RETRY' });
            syncTransferLifecycle();
            txRes = await executeAtomicTransfer();
          }

          const nowIso = new Date().toISOString();
          const newRecord: WalletTransfer = {
            id: transferId,
            senderUid: uid,
            senderEmail: txRes.senderEmail,
            recipientUid,
            recipientEmail: targetEmail,
            amountKsh: cleanAmount,
            status: txRes.status,
            idempotencyKey,
            errorReason: '',
            createdAt: nowIso,
            updatedAt: nowIso,
          };

          const existingList = get().walletTransfers.filter((t) => t.id !== transferId);
          set({
            account: { ...get().account, kshBalance: txRes.nextSenderBal, updatedAt: nowIso },
            walletTransfers: [newRecord, ...existingList],
          });

          tradingEventBus.publish(
            'wallet.sender.debited',
            'KSH',
            `Debited KSH ${cleanAmount.toLocaleString()} from ${txRes.senderEmail} (New Bal: KSH ${txRes.nextSenderBal.toLocaleString()})`,
            { transferId, uid, amountKsh: cleanAmount, kshBalance: txRes.nextSenderBal },
          );
          tradingEventBus.publish(
            'balance.updated',
            'KSH',
            `Main KSH Wallet updated to KSH ${txRes.nextSenderBal.toLocaleString()}`,
            { uid, kshBalance: txRes.nextSenderBal },
          );
          tradingEventBus.publish(
            'wallet.updated',
            'KSH',
            `Wallet state synchronized`,
            { uid, kshBalance: txRes.nextSenderBal },
          );

          if (txRes.status === 'Completed') {
            actor.send({ type: 'COMPLETE' });
            tradingEventBus.publish(
              'wallet.receiver.credited',
              'KSH',
              `Credited +KSH ${cleanAmount.toLocaleString()} to ${targetEmail}`,
              { transferId, recipientUid, amountKsh: cleanAmount, nextRecipientBal: txRes.nextRecipientBal },
            );
            tradingEventBus.publish(
              'wallet.transfer.completed',
              'KSH',
              `Transfer ${transferId} completed atomically`,
              { transferId, amountKsh: cleanAmount },
            );
          }

          syncTransferLifecycle();
          pushToast({
            type: 'success',
            title: txRes.status === 'Completed' ? 'KSH Transfer Completed' : 'KSH Transfer Dispatched',
            message:
              txRes.status === 'Completed'
                ? `Sent KSH ${cleanAmount.toLocaleString()} to ${targetEmail}. Recipient balance credited immediately.`
                : `Debited KSH ${cleanAmount.toLocaleString()} for ${targetEmail}. Recipient wallet will auto-credit on live sync.`,
          });
          return true;
        } catch (err) {
          const errMsg = err instanceof Error ? err.message : String(err);
          set({ account: prevAccount, walletTransfers: prevTransfers });
          actor.send({ type: 'FAIL', error: errMsg });
          actor.send({ type: 'REVERSE' });
          tradingEventBus.publish(
            'wallet.transfer.failed',
            'KSH',
            `Transfer ${transferId} failed: ${errMsg}`,
            { transferId, error: errMsg },
          );
          tradingEventBus.publish(
            'wallet.transfer.reversed',
            'KSH',
            `Rolled back debit for ${transferId}`,
            { transferId },
          );
          syncTransferLifecycle();
          pushToast({
            type: 'error',
            title: 'Transfer Failed & Rolled Back',
            message: errMsg.includes('permission')
              ? 'Firestore rejected the transfer permissions check. No funds were deducted.'
              : errMsg,
          });
          return false;
        }
      });
    } catch (queueErr) {
      const msg = queueErr instanceof Error ? queueErr.message : String(queueErr);
      pushToast({ type: 'info', title: 'Transfer Queue Notice', message: msg });
      return false;
    } finally {
      set((s) => ({ pendingTransferCount: Math.max(0, s.pendingTransferCount - 1) }));
      actor.stop();
    }
  },

  reverseWalletTransfer: async (transferId) => {
    const { account, walletTransfers, isAuthenticated, pushToast } = get();
    if (!isAuthenticated || !auth.currentUser) return false;
    const uid = auth.currentUser.uid;
    const target = walletTransfers.find((t) => t.id === transferId);
    if (!target || target.senderUid !== uid || target.status !== 'Processing') {
      pushToast({ type: 'error', title: 'Cannot Reverse', message: 'Only unclaimed outgoing transfers can be reversed.' });
      return false;
    }

    try {
      return await enqueueWalletTransferJob(`reverse-${transferId}`, async () => {
        const result = await runTransaction(db, async (tx) => {
          const transferRef = doc(db, 'walletTransfers', transferId);
          const tSnap = await tx.get(transferRef);
          if (!tSnap.exists()) throw new Error('Transfer record not found.');
          const tData = tSnap.data();
          if (tData.senderUid !== uid || tData.status !== 'Processing') {
            throw new Error('Transfer was already claimed or closed.');
          }

          const senderRef = doc(db, 'users', uid);
          const sSnap = await tx.get(senderRef);
          if (!sSnap.exists()) throw new Error('Sender wallet missing.');
          const sData = sSnap.data();
          const amt = Number(tData.amountKsh ?? 0);
          const nextBal = Number(new Decimal(Number(sData.kshBalance ?? 0)).plus(amt).toFixed(2));

          tx.update(senderRef, { kshBalance: nextBal, updatedAt: serverTimestamp() });
          tx.update(transferRef, {
            status: 'Reversed',
            errorReason: 'Reversed by sender prior to recipient claim',
            updatedAt: serverTimestamp(),
          });
          return { amt, nextBal };
        });

        const nowIso = new Date().toISOString();
        set({
          account: { ...account, kshBalance: result.nextBal, updatedAt: nowIso },
          walletTransfers: walletTransfers.map((t) =>
            t.id === transferId
              ? { ...t, status: 'Reversed', errorReason: 'Reversed by sender prior to recipient claim', updatedAt: nowIso }
              : t,
          ),
        });

        tradingEventBus.publish(
          'wallet.transfer.reversed',
          'KSH',
          `Reversed KSH ${result.amt.toLocaleString()} transfer ${transferId} back to sender`,
          { transferId, nextBal: result.nextBal },
        );
        tradingEventBus.publish(
          'balance.updated',
          'KSH',
          `Refunded KSH ${result.amt.toLocaleString()} to Main Wallet`,
          { uid, kshBalance: result.nextBal },
        );
        set({ tradingFeed: tradingEventBus.getRecentEvents() });

        pushToast({
          type: 'info',
          title: 'Transfer Reversed',
          message: `Refunded KSH ${result.amt.toLocaleString()} to your Main KSH Wallet.`,
        });
        return true;
      });
    } catch (err) {
      pushToast({
        type: 'error',
        title: 'Reversal Failed',
        message: err instanceof Error ? err.message : 'Unable to reverse transfer.',
      });
      return false;
    }
  },

  createCompanyStock: async (params) => {
    const { account, companies, holdings, feeConfig, isAuthenticated, pushToast } = get();
    if (!isAuthenticated || !auth.currentUser) {
      pushToast({ type: 'error', title: 'Sign In Required', message: 'Sign in with Google to submit a company share for approval.' });
      return false;
    }
    if (account.isFrozen) {
      pushToast({ type: 'error', title: 'Account Restricted', message: 'Frozen accounts cannot submit new share listings.' });
      return false;
    }

    const symbol = params.symbol.trim().toUpperCase();
    const fee = Number(feeConfig.listingFeeKsh ?? 0);
    const totalSupply = Math.floor(Number(params.totalSupply));
    const initialSupply = Math.floor(Number(params.initialSupply));
    const initialPrice = Number(params.initialPrice);

    // Rule 3: Prevent fake stock creation with missing/invalid price or liquidity
    if (!Number.isFinite(totalSupply) || totalSupply <= 0) {
      pushToast({
        type: 'error',
        title: 'Invalid Total Supply',
        message: 'Total supply must be a positive number of shares.',
      });
      return false;
    }
    if (!Number.isFinite(initialSupply) || initialSupply <= 0 || !Number.isFinite(initialPrice) || initialPrice <= 0) {
      pushToast({
        type: 'error',
        title: 'Liquidity Backing Required',
        message: 'Initial supply and initial AMM price must both be greater than zero.',
      });
      return false;
    }

    // Rule 1: Initial Supply <= Total Supply
    if (initialSupply > totalSupply) {
      pushToast({
        type: 'error',
        title: 'Invalid Supply Allocation',
        message: 'Initial supply cannot exceed total supply.',
      });
      return false;
    }

    const ammLiquidityAmount = Number(new Decimal(initialSupply).mul(initialPrice).toFixed(2));
    const creatorReservedSupply = totalSupply - initialSupply;
    const totalRequiredKsh = Number(new Decimal(ammLiquidityAmount).plus(fee).toFixed(2));

    // Rule 2: Creator must have enough funds for initial AMM liquidity (+ listing fee)
    if (account.kshBalance <= 0 || account.kshBalance < ammLiquidityAmount) {
      pushToast({
        type: 'error',
        title: 'Insufficient AMM Liquidity Funds',
        message: 'Insufficient funds. You do not have enough balance to create this initial supply at the selected AMM price.',
      });
      return false;
    }
    if (account.kshBalance < totalRequiredKsh) {
      pushToast({
        type: 'error',
        title: 'Insufficient KSH Balance',
        message: `Required liquidity (KSH ${ammLiquidityAmount.toLocaleString()}) plus listing fee (KSH ${fee.toLocaleString()}) totals KSH ${totalRequiredKsh.toLocaleString()}.`,
      });
      return false;
    }
    if (!BLUEPRINT_CONSTRAINTS.SYMBOL_PATTERN.test(symbol)) {
      pushToast({
        type: 'error',
        title: 'Invalid Ticker Symbol',
        message: 'Symbol must be 2–10 uppercase alphanumeric characters.',
      });
      return false;
    }
    if (companies.some((c) => c.symbol === symbol)) {
      pushToast({
        type: 'error',
        title: 'Duplicate Ticker',
        message: `${symbol} already exists on K-STOCK.`,
      });
      return false;
    }

    // Check Firestore directly in case another user has already submitted this ticker in Pending/Declined state
    try {
      const existingCompanySnap = await getDoc(doc(db, 'companies', symbol));
      if (existingCompanySnap.exists()) {
        pushToast({
          type: 'error',
          title: 'Ticker Already Registered',
          message: `The symbol ${symbol} is already taken or pending verification. Choose a unique ticker.`,
        });
        return false;
      }
    } catch (err) {
      console.warn('Ticker availability lookup notice:', err);
    }

    const uid = auth.currentUser.uid;
    const now = new Date().toISOString();
    const newBalance = Number(new Decimal(account.kshBalance).minus(totalRequiredKsh).toFixed(2));
    const newCompany: CompanyStock = {
      symbol,
      name: params.name.trim().slice(0, BLUEPRINT_CONSTRAINTS.COMPANY_NAME_MAX),
      registrationNumber: params.registrationNumber.trim().slice(0, BLUEPRINT_CONSTRAINTS.REG_NUMBER_MAX),
      sector: params.sector.trim().slice(0, BLUEPRINT_CONSTRAINTS.SECTOR_MAX),
      description: params.description.trim().slice(0, BLUEPRINT_CONSTRAINTS.DESCRIPTION_MAX),
      logoUrl: params.logoUrl.slice(0, 115000),
      creatorUid: uid,
      approvalStatus: 'pending',
      rejectionReason: '',
      reviewedBy: '',
      resubmissionCount: 0,
      totalSupply,
      initialSupply,
      circulatingSupply: initialSupply,
      creatorReservedSupply,
      initialPrice,
      ammLiquidityAmount,
      currentPrice: initialPrice,
      prevPrice24h: initialPrice,
      volume24h: 0,
      dividendPoolKsh: 0,
      createdAt: now,
      updatedAt: now,
    };

    const existingHolding = holdings.find((h) => h.symbol === symbol);

    try {
      const batch = writeBatch(db);
      batch.update(doc(db, 'users', uid), {
        kshBalance: newBalance,
        updatedAt: serverTimestamp(),
      });
      batch.set(doc(db, 'companies', symbol), {
        ...newCompany,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      // Allocate remaining creator reserve shares (Total Supply - Initial Supply) as PERMANENTLY LOCKED (not sellable)
      if (existingHolding) {
        batch.update(doc(db, 'users', uid, 'holdings', symbol), {
          quantity: creatorReservedSupply,
          lockedCreatorShares: creatorReservedSupply,
          sellableShares: 0,
          avgCostKsh: initialPrice,
          updatedAt: serverTimestamp(),
        });
      } else {
        batch.set(doc(db, 'users', uid, 'holdings', symbol), {
          symbol,
          ownerUid: uid,
          quantity: creatorReservedSupply,
          lockedCreatorShares: creatorReservedSupply,
          sellableShares: 0,
          avgCostKsh: initialPrice,
          unclaimedDividendsKsh: 0,
          lastDividendClaimAt: Timestamp.now(),
          updatedAt: serverTimestamp(),
        });
      }
      const posId = `${symbol}_${uid}`;
      batch.set(doc(db, 'sharePositions', posId), {
        id: posId,
        symbol,
        ownerUid: uid,
        quantity: creatorReservedSupply,
        updatedAt: serverTimestamp(),
      });
      batch.update(doc(db, 'platform', 'treasury'), {
        treasuryBalanceKsh: increment(fee),
        creationFeesKsh: increment(fee),
        updatedAt: serverTimestamp(),
      });
      await batch.commit();
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, `companies/${symbol}`);
    }

    set({ activePage: 'dashboard', editingShareSymbol: null });
    pushToast({
      type: 'info',
      title: `${symbol} Submitted with Locked Creator Reserve`,
      message: `Locked KSH ${ammLiquidityAmount.toLocaleString()} for ${initialSupply.toLocaleString()} initial AMM shares. Remaining ${creatorReservedSupply.toLocaleString()} creator shares are permanently locked (liquidity only, not sellable). Pending Admin Approval.`,
    });
    return true;
  },

  resubmitCompanyStock: async (symbol, params) => {
    const { account, companies, holdings, isAuthenticated, pushToast } = get();
    if (!isAuthenticated || !auth.currentUser) return false;
    const existing = companies.find((c) => c.symbol === symbol);
    if (!existing || existing.approvalStatus !== 'declined') {
      pushToast({ type: 'error', title: 'Cannot Resubmit', message: 'Only declined share submissions can be edited and resubmitted.' });
      return false;
    }

    const totalSupply = Math.floor(Number(params.totalSupply));
    const initialSupply = Math.floor(Number(params.initialSupply));
    const initialPrice = Number(params.initialPrice);

    if (!Number.isFinite(totalSupply) || totalSupply <= 0 || !Number.isFinite(initialSupply) || initialSupply <= 0 || !Number.isFinite(initialPrice) || initialPrice <= 0) {
      pushToast({
        type: 'error',
        title: 'Invalid Supply or Price',
        message: 'Total supply, initial supply, and initial AMM price must all be greater than zero.',
      });
      return false;
    }
    if (initialSupply > totalSupply) {
      pushToast({
        type: 'error',
        title: 'Invalid Supply Allocation',
        message: 'Initial supply cannot exceed total supply.',
      });
      return false;
    }

    const ammLiquidityAmount = Number(new Decimal(initialSupply).mul(initialPrice).toFixed(2));
    const creatorReservedSupply = totalSupply - initialSupply;
    const prevLockedLiquidity = Number(existing.ammLiquidityAmount ?? 0);
    const liquidityDelta = Number(new Decimal(ammLiquidityAmount).minus(prevLockedLiquidity).toFixed(2));

    if (liquidityDelta > 0 && account.kshBalance < liquidityDelta) {
      pushToast({
        type: 'error',
        title: 'Insufficient AMM Liquidity Funds',
        message: 'Insufficient funds to create this initial supply on the AMM.',
      });
      return false;
    }

    const uid = auth.currentUser.uid;
    const nextBalance = Number(new Decimal(account.kshBalance).minus(liquidityDelta).toFixed(2));
    const existingHolding = holdings.find((h) => h.symbol === symbol);

    try {
      const batch = writeBatch(db);
      if (liquidityDelta !== 0) {
        batch.update(doc(db, 'users', uid), {
          kshBalance: Math.max(0, nextBalance),
          updatedAt: serverTimestamp(),
        });
      }
      batch.update(doc(db, 'companies', symbol), {
        name: params.name.trim().slice(0, BLUEPRINT_CONSTRAINTS.COMPANY_NAME_MAX),
        registrationNumber: params.registrationNumber.trim().slice(0, BLUEPRINT_CONSTRAINTS.REG_NUMBER_MAX),
        sector: params.sector.trim().slice(0, BLUEPRINT_CONSTRAINTS.SECTOR_MAX),
        description: params.description.trim().slice(0, BLUEPRINT_CONSTRAINTS.DESCRIPTION_MAX),
        logoUrl: params.logoUrl.slice(0, 115000),
        totalSupply,
        initialSupply,
        circulatingSupply: initialSupply,
        creatorReservedSupply,
        initialPrice,
        ammLiquidityAmount,
        currentPrice: initialPrice,
        prevPrice24h: initialPrice,
        approvalStatus: 'pending',
        rejectionReason: '',
        resubmissionCount: existing.resubmissionCount + 1,
        updatedAt: serverTimestamp(),
      });
      if (existingHolding) {
        batch.update(doc(db, 'users', uid, 'holdings', symbol), {
          quantity: creatorReservedSupply,
          lockedCreatorShares: creatorReservedSupply,
          sellableShares: 0,
          avgCostKsh: initialPrice,
          updatedAt: serverTimestamp(),
        });
      } else {
        batch.set(doc(db, 'users', uid, 'holdings', symbol), {
          symbol,
          ownerUid: uid,
          quantity: creatorReservedSupply,
          lockedCreatorShares: creatorReservedSupply,
          sellableShares: 0,
          avgCostKsh: initialPrice,
          unclaimedDividendsKsh: 0,
          lastDividendClaimAt: Timestamp.now(),
          updatedAt: serverTimestamp(),
        });
      }
      const posId = `${symbol}_${uid}`;
      batch.set(doc(db, 'sharePositions', posId), {
        id: posId,
        symbol,
        ownerUid: uid,
        quantity: creatorReservedSupply,
        updatedAt: serverTimestamp(),
      });
      await batch.commit();
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `companies/${symbol}`);
    }

    set({ activePage: 'dashboard', editingShareSymbol: null });
    pushToast({
      type: 'success',
      title: `${symbol} Resubmitted`,
      message: 'Updated supply allocation and AMM backing submitted for admin verification.',
    });
    return true;
  },

  addPoolLiquidity: async (symbol, shareAmount, kshAmount) => {
    const { account, holdings, pools, companies, isAuthenticated, pushToast } = get();
    if (!isAuthenticated || !auth.currentUser) {
      pushToast({ type: 'error', title: 'Sign In Required', message: 'Sign in with Google to provide liquidity.' });
      return false;
    }
    const comp = companies.find((c) => c.symbol === symbol);
    if (!comp || comp.approvalStatus !== 'approved') {
      pushToast({ type: 'error', title: 'Unapproved Listing', message: 'Liquidity pools can only be created for admin-approved shares.' });
      return false;
    }

    const holding = holdings.find((h) => h.symbol === symbol);
    if (account.kshBalance <= 0 || account.kshBalance < kshAmount) {
      pushToast({ type: 'error', title: 'Insufficient KSH', message: 'Not enough KSH in Main Wallet.' });
      return false;
    }
    if (!holding || holding.quantity < shareAmount || shareAmount <= 0 || kshAmount <= 0) {
      pushToast({ type: 'error', title: 'Insufficient Shares', message: `You need at least ${shareAmount} ${symbol} shares.` });
      return false;
    }

    const uid = auth.currentUser.uid;
    const lockInfo = resolveShareLockBreakdown({ holding, company: comp, userUid: uid });
    const alloc = allocateLiquidityShares(
      lockInfo.lockedCreatorShares,
      lockInfo.sellableShares,
      shareAmount,
    );
    const existingPool = pools.find((p) => p.symbol === symbol);
    const nextPoolCalc = computeAddLiquidity(existingPool, shareAmount, kshAmount);
    const newKshBal = Number(new Decimal(account.kshBalance).minus(kshAmount).toFixed(2));

    try {
      const batch = writeBatch(db);
      batch.update(doc(db, 'users', uid), { kshBalance: newKshBal, updatedAt: serverTimestamp() });
      batch.update(doc(db, 'users', uid, 'holdings', symbol), {
        quantity: alloc.nextTotal,
        lockedCreatorShares: alloc.nextLocked,
        sellableShares: alloc.nextSellable,
        updatedAt: serverTimestamp(),
      });
      const posId = `${symbol}_${uid}`;
      batch.set(doc(db, 'sharePositions', posId), {
        id: posId,
        symbol,
        ownerUid: uid,
        quantity: alloc.nextTotal,
        updatedAt: serverTimestamp(),
      });
      if (existingPool) {
        batch.update(doc(db, 'pools', symbol), {
          shareReserve: nextPoolCalc.shareReserve,
          kshReserve: nextPoolCalc.kshReserve,
          kInvariant: nextPoolCalc.kInvariant,
          totalLiquidityAddedKsh: existingPool.totalLiquidityAddedKsh + kshAmount * 2,
          updatedAt: serverTimestamp(),
        });
      } else {
        batch.set(doc(db, 'pools', symbol), {
          symbol,
          creatorUid: uid,
          shareReserve: nextPoolCalc.shareReserve,
          kshReserve: nextPoolCalc.kshReserve,
          kInvariant: nextPoolCalc.kInvariant,
          totalLiquidityAddedKsh: kshAmount * 2,
          feesEarnedTreasuryKsh: 0,
          feesEarnedShareholdersKsh: 0,
          swapCount: 0,
          locked: true,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }
      const companyUpdates: Record<string, unknown> = {
        currentPrice: nextPoolCalc.spotPrice,
        updatedAt: serverTimestamp(),
      };
      if (comp.creatorUid === uid && alloc.fromLocked > 0) {
        const nextCirculating = Math.min(
          comp.totalSupply,
          new Decimal(comp.circulatingSupply).plus(alloc.fromLocked).toDecimalPlaces(8).toNumber(),
        );
        const nextReserved = Math.max(
          0,
          new Decimal(comp.creatorReservedSupply).minus(alloc.fromLocked).toDecimalPlaces(8).toNumber(),
        );
        companyUpdates.circulatingSupply = nextCirculating;
        companyUpdates.creatorReservedSupply = nextReserved;
      }
      batch.update(doc(db, 'companies', symbol), companyUpdates);
      await batch.commit();
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, `pools/${symbol}`);
    }

    tradingEventBus.publish(
      'LIQUIDITY_ADDED',
      symbol,
      `Added ${shareAmount.toLocaleString()} ${symbol} + KSH ${kshAmount.toLocaleString()} liquidity`,
      { symbol, shareAmount, kshAmount, totalKsh: kshAmount * 2, spotPrice: nextPoolCalc.spotPrice },
    );
    tradingEventBus.publish(
      'PRICE_UPDATE',
      symbol,
      `${symbol} pool price anchored at KSH ${nextPoolCalc.spotPrice.toFixed(2)}`,
      { symbol, price: nextPoolCalc.spotPrice },
    );
    set({ tradingFeed: tradingEventBus.getRecentEvents() });

    pushToast({
      type: 'success',
      title: 'Liquidity Permanently Locked',
      message: `Added ${shareAmount.toLocaleString()} ${symbol} + KSH ${kshAmount.toLocaleString()} to X·Y=K pool.`,
    });
    return true;
  },

  executeAmmSwap: async (symbol, direction, amountIn) => {
    const { account, holdings, pools, companies, treasury, feeConfig, isAuthenticated, pushToast } = get();
    if (!isAuthenticated || !auth.currentUser) {
      pushToast({ type: 'error', title: 'Sign In Required', message: 'Sign in with Google to swap.' });
      return false;
    }
    if (account.isFrozen) {
      pushToast({ type: 'error', title: 'Account Frozen', message: 'Trading is suspended on your account.' });
      return false;
    }

    const pool = pools.find((p) => p.symbol === symbol);
    const company = companies.find((c) => c.symbol === symbol && c.approvalStatus === 'approved');
    if (!pool || !company) {
      pushToast({ type: 'error', title: 'Pool Unavailable', message: `No approved liquidity pool found for ${symbol}.` });
      return false;
    }

    const quote = quoteAmmSwap(pool, direction, amountIn, feeConfig.swapFeeRate);
    if (!quote) {
      pushToast({ type: 'error', title: 'Invalid Swap Quote', message: 'Check swap amount against pool reserves.' });
      return false;
    }

    const uid = auth.currentUser.uid;
    const holding = holdings.find((h) => h.symbol === symbol);
    const lockInfo = resolveShareLockBreakdown({ holding, company, userUid: uid });

    if (direction === 'ksh_to_shares') {
      if (account.kshBalance <= 0 || account.kshBalance < amountIn) {
        pushToast({ type: 'error', title: 'Insufficient KSH Balance', message: 'Main Wallet KSH balance is insufficient.' });
        return false;
      }
    } else if (lockInfo.lockedCreatorShares > 0 && amountIn > lockInfo.sellableShares + 1e-9) {
      pushToast({
        type: 'error',
        title: 'Locked Creator Shares',
        message: CREATOR_LOCK_REJECTION_MESSAGE,
      });
      return false;
    } else if (!holding || lockInfo.sellableShares < amountIn - 1e-9) {
      pushToast({ type: 'error', title: 'Insufficient Sellable Shares', message: `Not enough sellable ${symbol} shares to swap.` });
      return false;
    }

    const nextKshBal =
      direction === 'ksh_to_shares'
        ? Number(new Decimal(account.kshBalance).minus(amountIn).toFixed(2))
        : Number(new Decimal(account.kshBalance).plus(quote.outputAmount).toFixed(2));

    const nextLockedShares = lockInfo.lockedCreatorShares;
    const nextSellableShares =
      direction === 'ksh_to_shares'
        ? new Decimal(lockInfo.sellableShares).plus(quote.outputAmount).toDecimalPlaces(8).toNumber()
        : Math.max(0, new Decimal(lockInfo.sellableShares).minus(amountIn).toDecimalPlaces(8).toNumber());
    const nextShareQty = new Decimal(nextLockedShares).plus(nextSellableShares).toDecimalPlaces(8).toNumber();

    const tradeVolumeKsh = direction === 'ksh_to_shares' ? amountIn : quote.outputAmount;
    const tradeId = `trd-${uuidv4().slice(0, 12)}`;
    const revenueSplit = splitTradingRevenue(quote.feeKsh);
    const issuedSharesSnapshot = company.totalSupply > 0 ? company.totalSupply : company.circulatingSupply;
    const liveHolders = await fetchLiveSymbolSharePositions(symbol, uid, get().sharePositions);

    try {
      const batch = writeBatch(db);
      batch.update(doc(db, 'users', uid), { kshBalance: nextKshBal, updatedAt: serverTimestamp() });
      const holdRef = doc(db, 'users', uid, 'holdings', symbol);
      if (holding) {
        batch.update(holdRef, {
          quantity: nextShareQty,
          lockedCreatorShares: nextLockedShares,
          sellableShares: nextSellableShares,
          updatedAt: serverTimestamp(),
        });
      } else {
        batch.set(holdRef, {
          symbol,
          ownerUid: uid,
          quantity: nextShareQty,
          lockedCreatorShares: 0,
          sellableShares: nextSellableShares,
          avgCostKsh: quote.effectivePrice,
          unclaimedDividendsKsh: 0,
          lastDividendClaimAt: Timestamp.now(),
          updatedAt: serverTimestamp(),
        });
      }
      const posId = `${symbol}_${uid}`;
      batch.set(doc(db, 'sharePositions', posId), {
        id: posId,
        symbol,
        ownerUid: uid,
        quantity: nextShareQty,
        updatedAt: serverTimestamp(),
      });
      batch.update(doc(db, 'pools', symbol), {
        shareReserve: quote.newShareReserve,
        kshReserve: quote.newKshReserve,
        kInvariant: quote.kInvariant,
        feesEarnedTreasuryKsh: Number((pool.feesEarnedTreasuryKsh + revenueSplit.platformAllocationKsh).toFixed(8)),
        feesEarnedShareholdersKsh: Number((pool.feesEarnedShareholdersKsh + revenueSplit.shareholderPoolKsh).toFixed(8)),
        swapCount: pool.swapCount + 1,
        updatedAt: serverTimestamp(),
      });
      batch.update(doc(db, 'companies', symbol), {
        currentPrice: quote.spotPriceAfter,
        volume24h: Number((company.volume24h + tradeVolumeKsh).toFixed(2)),
        dividendPoolKsh: Number((company.dividendPoolKsh + revenueSplit.shareholderPoolKsh).toFixed(8)),
        updatedAt: serverTimestamp(),
      });
      batch.set(doc(db, 'trades', tradeId), {
        id: tradeId,
        symbol,
        buyerUid: direction === 'ksh_to_shares' ? uid : `amm-${symbol}`,
        sellerUid: direction === 'shares_to_ksh' ? uid : `amm-${symbol}`,
        executionType: 'AMM',
        side: direction === 'ksh_to_shares' ? 'buy' : 'sell',
        price: quote.spotPriceAfter,
        quantity: direction === 'ksh_to_shares' ? quote.outputAmount : amountIn,
        totalKsh: Number(tradeVolumeKsh.toFixed(2)),
        feeKsh: revenueSplit.totalRevenueKsh,
        createdAt: serverTimestamp(),
      });
      batch.update(doc(db, 'platform', 'treasury'), {
        treasuryBalanceKsh: increment(revenueSplit.platformAllocationKsh),
        swapFeesKsh: increment(revenueSplit.platformAllocationKsh),
        updatedAt: serverTimestamp(),
      });
      const overflowEntitlements = stageTradeDividendDistributions({
        mainBatch: batch,
        tradeEvents: [
          {
            tradeId,
            revenueSource: 'AMM Swap Fee',
            feeKsh: revenueSplit.totalRevenueKsh,
          },
        ],
        symbol,
        issuedSharesSnapshot,
        holders: liveHolders,
        maxMainBatchEntitlements: 4,
      });
      await batch.commit();
      if (overflowEntitlements.length > 0) {
        await commitOverflowDividendEntitlements(overflowEntitlements);
      }
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, `pools/${symbol}`);
    }

    const filledQty = direction === 'ksh_to_shares' ? quote.outputAmount : amountIn;
    const tradeSide: 'BUY' | 'SELL' = direction === 'ksh_to_shares' ? 'BUY' : 'SELL';
    const newTradePayload: NewTradeEvent = {
      event: 'NEW_TRADE',
      symbol,
      price: quote.spotPriceAfter,
      quantity: filledQty,
      side: tradeSide,
      timestamp: Date.now(),
      source: 'liquidity',
      totalKsh: Number(tradeVolumeKsh.toFixed(2)),
      tradeId,
    };

    tradingEventBus.publish(
      'NEW_TRADE',
      symbol,
      `AMM ${tradeSide} ${filledQty.toFixed(2)} ${symbol} @ KSH ${quote.spotPriceAfter.toFixed(2)}`,
      { ...newTradePayload, trade: newTradePayload },
    );
    tradingEventBus.publish(
      'PRICE_UPDATE',
      symbol,
      `${symbol} price updated to KSH ${quote.spotPriceAfter.toFixed(2)}`,
      { symbol, price: quote.spotPriceAfter, previousPrice: company.currentPrice },
    );
    tradingEventBus.publish(
      direction === 'ksh_to_shares' ? 'LIQUIDITY_REMOVED' : 'LIQUIDITY_ADDED',
      symbol,
      `DEX pool reserves updated (${quote.newShareReserve.toFixed(2)} ${symbol})`,
      {
        symbol,
        newShareReserve: quote.newShareReserve,
        newKshReserve: quote.newKshReserve,
        totalKsh: Number(tradeVolumeKsh.toFixed(2)),
      },
    );
    if (tradeVolumeKsh >= 50_000) {
      tradingEventBus.publish(
        'LARGE_ORDER_FILLED',
        symbol,
        `Large AMM swap: KSH ${Number(tradeVolumeKsh.toFixed(0)).toLocaleString()} ${symbol}`,
        { symbol, side: tradeSide, price: quote.spotPriceAfter, quantity: filledQty, totalKsh: tradeVolumeKsh },
      );
      tradingEventBus.publish(
        'VOLUME_SPIKE',
        symbol,
        `Volume spike on ${symbol} AMM pool`,
        { symbol, totalKsh: tradeVolumeKsh, quantity: filledQty },
      );
    }

    tradingEventBus.publish(
      'trade.executed',
      symbol,
      `AMM ${direction === 'ksh_to_shares' ? 'BUY' : 'SELL'} ${symbol} @ KSH ${quote.spotPriceAfter.toFixed(2)}`,
      {
        tradeId,
        symbol,
        side: direction === 'ksh_to_shares' ? 'buy' : 'sell',
        orderType: 'market',
        filledQty,
        totalKsh: Number(tradeVolumeKsh.toFixed(2)),
      },
    );
    tradingEventBus.publish('liquidity.updated', symbol, `DEX pool swapped (${direction})`, {
      symbol,
      newShareReserve: quote.newShareReserve,
      newKshReserve: quote.newKshReserve,
      totalKsh: Number(tradeVolumeKsh.toFixed(2)),
    });
    tradingEventBus.publish('price.updated', symbol, `${symbol} DEX price updated to KSH ${quote.spotPriceAfter.toFixed(2)}`, {
      symbol,
      price: quote.spotPriceAfter,
    });
    tradingEventBus.publish('balance.updated', symbol, `AMM swap balances settled`, {
      symbol,
      nextKshBal,
      nextShareQty,
    });
    tradingEventBus.publish('portfolio.updated', symbol, `Portfolio share balance updated (${symbol})`, {
      symbol,
      shareBalance: nextShareQty,
      totalKsh: Number(tradeVolumeKsh.toFixed(2)),
    });
    set({ tradingFeed: tradingEventBus.getRecentEvents() });

    pushToast({
      type: 'success',
      title: 'AMM Swap Executed',
      message:
        direction === 'ksh_to_shares'
          ? `Swapped KSH ${amountIn.toLocaleString()} for ${quote.outputAmount.toFixed(2)} ${symbol}.`
          : `Swapped ${amountIn.toLocaleString()} ${symbol} for KSH ${quote.outputAmount.toLocaleString()}.`,
    });
    return true;
  },

  placeClobOrder: async ({ symbol, side, orderType, price, quantity }) => {
    const state = get();
    const { account, holdings, orders, companies, pools, isAuthenticated, activeTradeLock, pushToast } = state;

    if (activeTradeLock) {
      pushToast({ type: 'info', title: 'Settlement In Progress', message: 'Wait for the current order settlement to complete.' });
      return false;
    }
    if (!isAuthenticated || !auth.currentUser) {
      pushToast({ type: 'error', title: 'Sign In Required', message: 'Sign in with Google to place orders.' });
      return false;
    }
    if (account.isFrozen) {
      pushToast({ type: 'error', title: 'Account Frozen', message: 'Trading is suspended on your account.' });
      return false;
    }

    const company = companies.find((c) => c.symbol === symbol && c.approvalStatus === 'approved');
    if (!company) {
      pushToast({ type: 'error', title: 'Not Approved', message: 'Only admin-approved shares can be traded.' });
      return false;
    }
    if (!Number.isFinite(quantity) || quantity <= 0) {
      pushToast({ type: 'error', title: 'Invalid Quantity', message: 'Order quantity must be greater than zero.' });
      return false;
    }

    const workflowId = `wf-${uuidv4().slice(0, 10)}`;
    const actor = startTradeLifecycleActor({
      tradeId: workflowId,
      symbol,
      side,
      orderType,
      quantity,
    });
    const syncLifecycle = () => {
      const snap = actor.getSnapshot();
      set({
        lastTradeLifecycle: {
          tradeId: workflowId,
          symbol,
          state: snap.value as TradeSettlementState,
          history: snap.context.history,
          errorMessage: snap.context.errorMessage,
        },
        tradingFeed: tradingEventBus.getRecentEvents(),
      });
    };

    set({ activeTradeLock: true, marketStatus: 'Processing' });
    syncLifecycle();

    // Save state snapshot for FailedTradeRecoveryWorkflow rollback
    const prevAccount = { ...account };
    const prevHoldings = [...holdings];
    const prevCompanies = [...companies];
    const prevPools = [...pools];
    const prevOrders = [...orders];
    const prevTrades = [...state.trades];

    try {
      // 1. VALIDATING (XState VALIDATING)
      actor.send({ type: 'VALIDATE' });
      syncLifecycle();

      const pool = pools.find((p) => p.symbol === symbol);
      const spreadRate = BLUEPRINT_CONSTRAINTS.CLOB_SPREAD_FEE_RATE; // fixed 0.1% spread
      const spot = getSpotPricingFromDex(company.currentPrice, pool, spreadRate);
      const effectiveOrderPrice =
        orderType === 'market' ? (side === 'buy' ? spot.buyPrice : spot.sellPrice) : price;

      if (!Number.isFinite(effectiveOrderPrice) || effectiveOrderPrice <= 0) {
        actor.send({ type: 'FAIL', error: 'Order price must be greater than zero.' });
        actor.send({ type: 'DO_ROLLBACK' });
        syncLifecycle();
        pushToast({ type: 'error', title: 'Invalid Price', message: 'Enter a valid order price above zero.' });
        return false;
      }

      const requiredKsh = new Decimal(effectiveOrderPrice).mul(quantity);
      const holding = holdings.find((h) => h.symbol === symbol);
      const lockInfo = resolveShareLockBreakdown({
        holding,
        company,
        userUid: auth.currentUser.uid,
        orders,
      });

      if (side === 'buy') {
        if (account.kshBalance <= 0 || requiredKsh.gt(account.kshBalance)) {
          actor.send({ type: 'FAIL', error: `Insufficient KSH. Required: KSH ${requiredKsh.toFixed(2)}` });
          actor.send({ type: 'DO_ROLLBACK' });
          syncLifecycle();
          pushToast({
            type: 'error',
            title: 'Insufficient KSH Balance',
            message: `Order requires KSH ${requiredKsh.toFixed(2)} (Balance: KSH ${account.kshBalance.toFixed(2)}).`,
          });
          return false;
        }
      } else if (lockInfo.lockedCreatorShares > 0 && quantity > lockInfo.sellableShares + 1e-9) {
        actor.send({ type: 'FAIL', error: CREATOR_LOCK_REJECTION_MESSAGE });
        actor.send({ type: 'DO_ROLLBACK' });
        syncLifecycle();
        pushToast({
          type: 'error',
          title: 'Creator Shares Locked',
          message: CREATOR_LOCK_REJECTION_MESSAGE,
        });
        return false;
      } else if (!holding || lockInfo.sellableShares <= 0 || lockInfo.sellableShares < quantity - 1e-9) {
        actor.send({ type: 'FAIL', error: `Insufficient sellable ${symbol} shares.` });
        actor.send({ type: 'DO_ROLLBACK' });
        syncLifecycle();
        pushToast({
          type: 'error',
          title: 'Insufficient Sellable Shares',
          message: `You have ${lockInfo.sellableShares.toLocaleString()} sellable ${symbol} shares.`,
        });
        return false;
      }

      tradingEventBus.publish('trade.created', symbol, `${orderType.toUpperCase()} ${side.toUpperCase()} ${quantity} ${symbol}`, {
        workflowId,
        symbol,
        side,
        orderType,
        quantity,
        price: effectiveOrderPrice,
      });
      tradingEventBus.publish('trade.validated', symbol, `Validated ${symbol} order & DEX reference KSH ${spot.dexReferencePrice.toFixed(2)}`, {
        workflowId,
        dexReferencePrice: spot.dexReferencePrice,
      });

      // 2. ASSET_LOCKED -> MATCHING -> EXECUTING
      actor.send({ type: 'LOCK_ASSETS' });
      syncLifecycle();

      actor.send({ type: 'MATCH' });
      syncLifecycle();

      const uid = auth.currentUser.uid;
      const match = matchClobOrder({
        symbol,
        userUid: uid,
        side,
        orderType,
        price: effectiveOrderPrice,
        quantity,
        restingOrders: orders,
        companyPrice: company.currentPrice,
        pool,
        spreadFeeRate: spreadRate,
      });

      if (orderType === 'market' && match.executedTrades.length === 0) {
        actor.send({ type: 'FAIL', error: 'No liquidity available for market execution.' });
        actor.send({ type: 'DO_ROLLBACK' });
        syncLifecycle();
        pushToast({
          type: 'error',
          title: 'Execution Unavailable',
          message: 'Unable to execute market order due to zero liquidity.',
        });
        return false;
      }

      actor.send({ type: 'EXECUTE' });
      syncLifecycle();

      const filledQty = match.incomingOrder.filledQuantity;
      const filledNotional = match.totalVolumeKsh;
      const spreadFee = match.totalSpreadFeeKsh;

      const nextKshBal = new Decimal(account.kshBalance).plus(match.takerKshDelta).toDecimalPlaces(8).toNumber();
      if (nextKshBal < -1e-6) {
        actor.send({ type: 'FAIL', error: 'Settlement would cause negative KSH balance.' });
        actor.send({ type: 'DO_ROLLBACK' });
        syncLifecycle();
        pushToast({ type: 'error', title: 'Insufficient KSH', message: 'Balance check failed during settlement.' });
        return false;
      }
      const safeKshBal = Math.max(0, nextKshBal);

      const prevShares = holding?.quantity ?? 0;
      const nextLockedShares = lockInfo.lockedCreatorShares;
      const nextSellableSharesRaw = new Decimal(lockInfo.sellableShares)
        .plus(match.takerShareDelta)
        .toDecimalPlaces(8)
        .toNumber();
      if (nextSellableSharesRaw < -1e-8) {
        actor.send({ type: 'FAIL', error: CREATOR_LOCK_REJECTION_MESSAGE });
        actor.send({ type: 'DO_ROLLBACK' });
        syncLifecycle();
        pushToast({
          type: 'error',
          title: 'Creator Shares Locked',
          message: lockInfo.lockedCreatorShares > 0 ? CREATOR_LOCK_REJECTION_MESSAGE : 'Share balance check failed during settlement.',
        });
        return false;
      }
      const safeNextSellableShares = Math.max(0, nextSellableSharesRaw);
      const safeNextShares = new Decimal(nextLockedShares)
        .plus(safeNextSellableShares)
        .toDecimalPlaces(8)
        .toNumber();

      const avgExecPrice =
        filledQty > 0
          ? new Decimal(filledNotional).div(filledQty).toDecimalPlaces(12).toNumber()
          : effectiveOrderPrice;
      const prevAvgCost = holding?.avgCostKsh ?? avgExecPrice;
      const nextAvgCost =
        side === 'buy' && filledQty > 0 && safeNextShares > 0
          ? new Decimal(prevShares)
              .mul(prevAvgCost)
              .plus(new Decimal(filledQty).mul(avgExecPrice))
              .div(safeNextShares)
              .toDecimalPlaces(12)
              .toNumber()
          : prevAvgCost;

      // AMM-CLOB Price Synchronization:
      // - If AMM liquidity pool mutated directly, adopt pool spot price.
      // - If trade matched resting CLOB orders only, sync AMM reference price by volume, pressure & liquidity ratio.
      const ammSync =
        !match.poolMutation && filledNotional > 0
          ? computeSyncedAmmPrice({
              currentAmmPrice: spot.dexReferencePrice,
              pool,
              side,
              executedNotionalKsh: filledNotional,
              circulatingSupply: company.circulatingSupply,
            })
          : null;

      const nextMarketPrice = match.poolMutation
        ? match.poolMutation.spotPriceAfter
        : ammSync
          ? ammSync.newAmmPrice
          : match.lastTradePrice ?? company.currentPrice;

      const nextPoolState: LiquidityPool | undefined = match.poolMutation && pool
        ? {
            ...pool,
            shareReserve: match.poolMutation.shareReserve,
            kshReserve: match.poolMutation.kshReserve,
            kInvariant: match.poolMutation.kInvariant,
            feesEarnedTreasuryKsh: match.poolMutation.feesEarnedTreasuryKsh,
            swapCount: match.poolMutation.swapCount,
          }
        : ammSync?.syncedPool && pool
          ? {
              ...pool,
              shareReserve: ammSync.syncedPool.shareReserve,
              kshReserve: ammSync.syncedPool.kshReserve,
              kInvariant: ammSync.syncedPool.kInvariant,
            }
          : pool;

      const liveHolders =
        match.executedTrades.some((t) => t.feeKsh > 0)
          ? await fetchLiveSymbolSharePositions(symbol, uid, get().sharePositions)
          : [];
      const issuedSharesSnapshot =
        company.totalSupply > 0 ? company.totalSupply : company.circulatingSupply;

      let clobPlatformTotal = new Decimal(0);
      let clobShareholderTotal = new Decimal(0);
      const clobRevenueEvents = match.executedTrades
        .filter((trd) => trd.feeKsh > 0)
        .map((trd) => {
          const split = splitTradingRevenue(trd.feeKsh);
          clobPlatformTotal = clobPlatformTotal.plus(split.platformAllocationKsh);
          clobShareholderTotal = clobShareholderTotal.plus(split.shareholderPoolKsh);
          const isDexCounterparty =
            trd.buyerUid.startsWith('dex-') || trd.sellerUid.startsWith('dex-');
          return {
            tradeId: trd.id,
            revenueSource: isDexCounterparty ? 'Spot DEX Spread Fee' : 'CLOB Match Fee',
            feeKsh: split.totalRevenueKsh,
          };
        });

      const clobPlatformAllocationKsh = clobPlatformTotal.toDecimalPlaces(8).toNumber();
      const clobShareholderPoolKsh = clobShareholderTotal.toDecimalPlaces(8).toNumber();

      // 3. SETTLING (BalanceSettlementWorkflow -> atomic Firestore writeBatch)
      actor.send({ type: 'SETTLE' });
      syncLifecycle();

      const batch = writeBatch(db);
      batch.update(doc(db, 'users', uid), {
        kshBalance: safeKshBal,
        updatedAt: serverTimestamp(),
      });

      const holdRef = doc(db, 'users', uid, 'holdings', symbol);
      const existingHoldingSnap = await getDoc(holdRef);
      if (existingHoldingSnap.exists()) {
        batch.update(holdRef, {
          quantity: safeNextShares,
          lockedCreatorShares: nextLockedShares,
          sellableShares: safeNextSellableShares,
          avgCostKsh: nextAvgCost,
          updatedAt: serverTimestamp(),
        });
      } else if (safeNextShares > 0 || side === 'buy') {
        batch.set(holdRef, {
          symbol,
          ownerUid: uid,
          quantity: safeNextShares,
          lockedCreatorShares: 0,
          sellableShares: safeNextSellableShares,
          avgCostKsh: nextAvgCost,
          unclaimedDividendsKsh: 0,
          lastDividendClaimAt: Timestamp.now(),
          updatedAt: serverTimestamp(),
        });
      }

      if (existingHoldingSnap.exists() || safeNextShares > 0 || side === 'buy') {
        const posId = `${symbol}_${uid}`;
        batch.set(doc(db, 'sharePositions', posId), {
          id: posId,
          symbol,
          ownerUid: uid,
          quantity: safeNextShares,
          updatedAt: serverTimestamp(),
        });
      }

      batch.set(doc(db, 'orders', match.incomingOrder.id), {
        ...match.incomingOrder,
        userUid: uid,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });

      for (const maker of match.updatedCounterOrders) {
        batch.update(doc(db, 'orders', maker.id), {
          filledQuantity: maker.filledQuantity,
          status: maker.status,
          updatedAt: serverTimestamp(),
        });
      }

      for (const trd of match.executedTrades) {
        batch.set(doc(db, 'trades', trd.id), {
          ...trd,
          buyerUid: side === 'buy' ? uid : trd.buyerUid,
          sellerUid: side === 'sell' ? uid : trd.sellerUid,
          createdAt: serverTimestamp(),
        });
      }

      for (const cs of match.counterpartySettlements) {
        const settleId = `stl-${uuidv4().slice(0, 12)}`;
        batch.set(doc(db, 'pendingSettlements', settleId), {
          id: settleId,
          tradeId: cs.tradeId,
          orderId: cs.orderId,
          senderUid: uid,
          recipientUid: cs.recipientUid,
          symbol: cs.symbol,
          creditKsh: cs.creditKsh,
          creditShares: cs.creditShares,
          execPrice: cs.execPrice,
          claimed: false,
          createdAt: serverTimestamp(),
        });
      }

      if (match.poolMutation && pool) {
        batch.update(doc(db, 'pools', symbol), {
          shareReserve: match.poolMutation.shareReserve,
          kshReserve: match.poolMutation.kshReserve,
          kInvariant: match.poolMutation.kInvariant,
          feesEarnedTreasuryKsh: match.poolMutation.feesEarnedTreasuryKsh,
          feesEarnedShareholdersKsh: match.poolMutation.feesEarnedShareholdersKsh,
          swapCount: match.poolMutation.swapCount,
          updatedAt: serverTimestamp(),
        });
      } else if (ammSync?.syncedPool && pool) {
        batch.update(doc(db, 'pools', symbol), {
          shareReserve: ammSync.syncedPool.shareReserve,
          kshReserve: ammSync.syncedPool.kshReserve,
          kInvariant: ammSync.syncedPool.kInvariant,
          updatedAt: serverTimestamp(),
        });
      }

      batch.update(doc(db, 'companies', symbol), {
        currentPrice: nextMarketPrice,
        volume24h: Number(new Decimal(company.volume24h).plus(filledNotional).toFixed(8)),
        dividendPoolKsh: Number(
          new Decimal(company.dividendPoolKsh).plus(clobShareholderPoolKsh).toFixed(8),
        ),
        updatedAt: serverTimestamp(),
      });

      if (clobPlatformAllocationKsh > 0) {
        batch.update(doc(db, 'platform', 'treasury'), {
          treasuryBalanceKsh: increment(clobPlatformAllocationKsh),
          tradingSpreadsKsh: increment(clobPlatformAllocationKsh),
          updatedAt: serverTimestamp(),
        });
      }

      const overflowEntitlements =
        clobRevenueEvents.length > 0
          ? stageTradeDividendDistributions({
              mainBatch: batch,
              tradeEvents: clobRevenueEvents,
              symbol,
              issuedSharesSnapshot,
              holders: liveHolders,
              maxMainBatchEntitlements: 4,
            })
          : [];

      // Synchronize Order Book snapshot document atomically with trade
      const makerPreviewMap = new Map(match.updatedCounterOrders.map((m) => [m.id, m]));
      const nextOrdersPreview = [
        match.incomingOrder,
        ...orders.map((o) => makerPreviewMap.get(o.id) ?? o),
      ];
      const nextCompanyPreview: CompanyStock = {
        ...company,
        currentPrice: nextMarketPrice,
        volume24h: Number(new Decimal(company.volume24h).plus(filledNotional).toFixed(8)),
        dividendPoolKsh: Number(
          new Decimal(company.dividendPoolKsh).plus(clobShareholderPoolKsh).toFixed(8),
        ),
      };
      const bookSnapshot = buildHybridOrderBook({
        company: nextCompanyPreview,
        pool: nextPoolState,
        orders: nextOrdersPreview,
        spreadMode: state.spreadMode,
        spreadFeeRate: spreadRate,
      });
      batch.set(doc(db, 'orderBooks', symbol), {
        ...bookSnapshot.record,
        updatedAt: serverTimestamp(),
      });

      await batch.commit();
      if (overflowEntitlements.length > 0) {
        await commitOverflowDividendEntitlements(overflowEntitlements);
      }

      // 4. BALANCE_UPDATED -> COMPLETED (Instant Zustand + Cross-Node Event Broadcast)
      const nowIso = new Date().toISOString();
      const updatedAccount: UserAccount = { ...account, kshBalance: safeKshBal, updatedAt: nowIso };
      const updatedHoldings: ShareHolding[] = holding
        ? holdings.map((h) =>
            h.symbol === symbol
              ? {
                  ...h,
                  quantity: safeNextShares,
                  lockedCreatorShares: nextLockedShares,
                  sellableShares: safeNextSellableShares,
                  avgCostKsh: nextAvgCost,
                  updatedAt: nowIso,
                }
              : h,
          )
        : [
            ...holdings,
            {
              symbol,
              ownerUid: uid,
              quantity: safeNextShares,
              lockedCreatorShares: 0,
              sellableShares: safeNextSellableShares,
              avgCostKsh: nextAvgCost,
              unclaimedDividendsKsh: 0,
              lastDividendClaimAt: nowIso,
              updatedAt: nowIso,
            },
          ];

      const updatedCompanies = companies.map((c) =>
        c.symbol === symbol
          ? {
              ...c,
              currentPrice: nextMarketPrice,
              volume24h: Number((c.volume24h + filledNotional).toFixed(2)),
              updatedAt: nowIso,
            }
          : c,
      );

      const updatedPools = nextPoolState && pool
        ? pools.map((p) => (p.symbol === symbol ? { ...nextPoolState, updatedAt: nowIso } : p))
        : pools;

      const updatedOrders = nextOrdersPreview;
      const updatedTrades = [...match.executedTrades, ...state.trades].slice(0, 100);
      const nextBookRecord: OrderBookRecord = { ...bookSnapshot.record, updatedAt: nowIso };
      const updatedOrderBooks = [
        nextBookRecord,
        ...state.orderBooks.filter((b) => b.stockId !== symbol),
      ];

      set({
        account: updatedAccount,
        holdings: updatedHoldings,
        companies: updatedCompanies,
        pools: updatedPools,
        orders: updatedOrders,
        orderBooks: updatedOrderBooks,
        trades: updatedTrades,
        marketStatus: 'Live',
      });

      tradingEventBus.publish(
        'ORDERBOOK_UPDATE',
        symbol,
        `Order book synced @ AMM ${nextMarketPrice}`,
        {
          symbol,
          ammPrice: nextMarketPrice,
          spreadStepPct: bookSnapshot.spreadStepPct,
          bestBid: bookSnapshot.bestBid,
          bestAsk: bookSnapshot.bestAsk,
        },
      );

      actor.send({ type: 'MARK_BALANCE_UPDATED' });
      syncLifecycle();

      actor.send({ type: 'COMPLETE' });
      syncLifecycle();

      // Publish real-time trade & candle events + BroadcastChannel node sync
      if (match.executedTrades.length > 0) {
        const tradeSideUpper: 'BUY' | 'SELL' = side === 'buy' ? 'BUY' : 'SELL';
        for (let i = 0; i < match.executedTrades.length; i++) {
          const trd = match.executedTrades[i];
          const source: NewTradeEvent['source'] =
            trd.executionType === 'CLOB'
              ? 'matching'
              : match.poolMutation
                ? 'liquidity'
                : 'execution';
          const newTradePayload: NewTradeEvent = {
            event: 'NEW_TRADE',
            symbol,
            price: trd.price,
            quantity: trd.quantity,
            side: tradeSideUpper,
            timestamp: Date.now() + i,
            source,
            totalKsh: trd.totalKsh,
            tradeId: trd.id,
          };

          tradingEventBus.publish(
            'NEW_TRADE',
            symbol,
            `${tradeSideUpper} ${trd.quantity.toLocaleString()} ${symbol} @ KSH ${trd.price.toFixed(2)}`,
            { ...newTradePayload, trade: newTradePayload },
          );

          tradingEventBus.publish(
            trd.executionType === 'CLOB' ? 'LIMIT_ORDER_MATCHED' : 'ORDER_FILLED',
            symbol,
            `${trd.executionType} ${tradeSideUpper} ${trd.quantity.toLocaleString()} ${symbol} @ KSH ${trd.price.toFixed(2)}`,
            {
              tradeId: trd.id,
              symbol,
              side: tradeSideUpper,
              price: trd.price,
              quantity: trd.quantity,
              totalKsh: trd.totalKsh,
            },
          );

          if (trd.totalKsh >= 50_000) {
            tradingEventBus.publish(
              'LARGE_ORDER_FILLED',
              symbol,
              `Institutional block: ${tradeSideUpper} ${trd.quantity.toLocaleString()} ${symbol} (KSH ${trd.totalKsh.toLocaleString()})`,
              {
                tradeId: trd.id,
                symbol,
                side: tradeSideUpper,
                price: trd.price,
                quantity: trd.quantity,
                totalKsh: trd.totalKsh,
              },
            );
          }
        }

        tradingEventBus.publish(
          'trade.executed',
          symbol,
          `Executed ${side.toUpperCase()} ${filledQty} ${symbol} @ KSH ${avgExecPrice.toFixed(2)}`,
          {
            tradeId: match.executedTrades[0].id,
            symbol,
            side,
            orderType,
            filledQty,
            avgExecPrice,
            totalKsh: filledNotional,
            spreadFee,
          },
        );
      }

      if (
        match.incomingOrder.status === 'Open' ||
        match.incomingOrder.status === 'Partially Filled'
      ) {
        tradingEventBus.publish(
          side === 'buy' ? 'BID_INCREASE' : 'ASK_INCREASE',
          symbol,
          `Resting ${side.toUpperCase()} limit added: ${(quantity - filledQty).toLocaleString()} ${symbol} @ KSH ${effectiveOrderPrice.toFixed(2)}`,
          {
            orderId: match.incomingOrder.id,
            symbol,
            side,
            price: effectiveOrderPrice,
            remainingQty: quantity - filledQty,
          },
        );
      }

      if (match.incomingOrder.status === 'Partially Filled') {
        tradingEventBus.publish(
          'order.partial_fill',
          symbol,
          `Partial fill ${filledQty}/${quantity} ${symbol} @ KSH ${avgExecPrice.toFixed(2)}`,
          { orderId: match.incomingOrder.id, symbol, side, filledQty, quantity, totalKsh: filledNotional },
        );
      }
      tradingEventBus.publish(
        'balance.updated',
        symbol,
        `KSH: ${safeKshBal.toLocaleString()} · ${symbol}: ${safeNextShares.toLocaleString()}`,
        { kshBalance: safeKshBal, shareBalance: safeNextShares, symbol },
      );
      tradingEventBus.publish(
        'wallet.updated',
        symbol,
        `Spot & Portfolio wallets updated immediately`,
        { uid, kshBalance: safeKshBal, symbol, shareBalance: safeNextShares },
      );
      if (filledQty > 0) {
        tradingEventBus.publish(
          'portfolio.updated',
          symbol,
          `Portfolio updated: ${safeNextShares.toLocaleString()} ${symbol} @ KSH ${nextMarketPrice.toFixed(2)}`,
          { symbol, shareBalance: safeNextShares, marketPrice: nextMarketPrice, totalKsh: filledNotional },
        );
      }
      if (match.poolMutation) {
        tradingEventBus.publish(
          'liquidity.updated',
          symbol,
          `Pool reserves: ${match.poolMutation.shareReserve.toLocaleString()} ${symbol} / KSH ${match.poolMutation.kshReserve.toLocaleString()}`,
          { symbol, ...match.poolMutation },
        );
      }
      if (filledQty > 0) {
        tradingEventBus.publish(
          'PRICE_UPDATE',
          symbol,
          `${symbol} market price: KSH ${nextMarketPrice.toFixed(2)}`,
          { symbol, price: nextMarketPrice, previousPrice: company.currentPrice },
        );
        tradingEventBus.publish(
          'price.updated',
          symbol,
          `${symbol} reference market price: KSH ${nextMarketPrice.toFixed(2)}`,
          { symbol, price: nextMarketPrice },
        );

        const execImpactPct =
          company.currentPrice > 0
            ? Math.abs((nextMarketPrice - company.currentPrice) / company.currentPrice)
            : 0;
        if (execImpactPct >= 0.005) {
          tradingEventBus.publish(
            'PRICE_IMPACT',
            symbol,
            `${symbol} execution price impact ${(execImpactPct * 100).toFixed(2)}%`,
            { symbol, price: nextMarketPrice, execImpactPct },
          );
        }

        if (filledNotional >= 25_000) {
          tradingEventBus.publish(
            'VOLUME_SPIKE',
            symbol,
            `${symbol} volume surge: +KSH ${filledNotional.toLocaleString()}`,
            { symbol, totalKsh: filledNotional, quantity: filledQty },
          );
        }

        const pctMove =
          company.prevPrice24h > 0
            ? Math.abs((nextMarketPrice - company.prevPrice24h) / company.prevPrice24h)
            : 0;
        if (pctMove >= 0.015) {
          tradingEventBus.publish(
            'MARKET_VOLATILITY_CHANGE',
            symbol,
            `${symbol} volatility shift (${(pctMove * 100).toFixed(2)}% 24h range)`,
            { symbol, price: nextMarketPrice, pctMove },
          );
        }
        if (pctMove >= 0.035 || filledNotional >= 50_000) {
          tradingEventBus.publish(
            'trading.alert',
            symbol,
            pctMove >= 0.035
              ? `${symbol} breakout alert: ${(pctMove * 100).toFixed(2)}% 24h move`
              : `Institutional block fill: KSH ${filledNotional.toLocaleString()} in ${symbol}`,
            { symbol, price: nextMarketPrice, totalKsh: filledNotional, pctMove },
          );
        }
      }
      tradingEventBus.publish(
        'trade.completed',
        symbol,
        `Order ${match.incomingOrder.id} ${match.incomingOrder.status} (${actor.getSnapshot().value})`,
        { orderId: match.incomingOrder.id, status: match.incomingOrder.status, totalKsh: filledNotional },
      );
      set({ tradingFeed: tradingEventBus.getRecentEvents() });

      pushToast({
        type: 'success',
        title: `Spot ${side.toUpperCase()} ${match.incomingOrder.status}`,
        message:
          filledQty > 0
            ? `Settled ${filledQty.toLocaleString()} ${symbol} @ KSH ${avgExecPrice.toFixed(2)} · KSH Bal: KSH ${safeKshBal.toLocaleString()}`
            : `Locked assets for resting ${side} limit order (${quantity} ${symbol} @ KSH ${effectiveOrderPrice.toFixed(2)}).`,
      });
      return true;
    } catch (err) {
      // FailedTradeRecoveryWorkflow: restore previous state & transition XState FAILED -> ROLLBACK -> RETRY
      set({
        account: prevAccount,
        holdings: prevHoldings,
        companies: prevCompanies,
        pools: prevPools,
        orders: prevOrders,
        trades: prevTrades,
        marketStatus: 'Error Recovery',
      });
      const errMsg = err instanceof Error ? err.message : String(err);
      actor.send({ type: 'FAIL', error: errMsg });
      actor.send({ type: 'DO_ROLLBACK' });
      actor.send({ type: 'DO_RETRY' });
      syncLifecycle();
      handleFirestoreError(err, OperationType.WRITE, `orders/${symbol}`);
    } finally {
      set({ activeTradeLock: false, marketStatus: 'Live' });
      actor.stop();
    }
    return false;
  },

  cancelClobOrder: async (orderId) => {
    const { account, orders, holdings, companies, pools, orderBooks, spreadMode, isAuthenticated, pushToast } = get();
    if (!isAuthenticated || !auth.currentUser) return false;
    const order = orders.find((o) => o.id === orderId);
    if (!order || order.status === 'Settled' || order.status === 'Cancelled') return false;

    const uid = auth.currentUser.uid;
    const remainingQty = Math.max(0, new Decimal(order.quantity).minus(order.filledQuantity).toDecimalPlaces(8).toNumber());
    const refundKsh = order.side === 'buy'
      ? new Decimal(remainingQty).mul(order.price).toDecimalPlaces(8).toNumber()
      : 0;
    const refundShares = order.side === 'sell' ? remainingQty : 0;
    const nextKsh = new Decimal(account.kshBalance).plus(refundKsh).toDecimalPlaces(8).toNumber();
    const holding = holdings.find((h) => h.symbol === order.symbol);
    const anyCompany = companies.find((c) => c.symbol === order.symbol);
    const cancelLockInfo = resolveShareLockBreakdown({
      holding,
      company: anyCompany,
      userUid: uid,
    });
    const nextLocked = cancelLockInfo.lockedCreatorShares;
    const nextSellable = new Decimal(cancelLockInfo.sellableShares)
      .plus(refundShares)
      .toDecimalPlaces(8)
      .toNumber();
    const nextShares = new Decimal(nextLocked).plus(nextSellable).toDecimalPlaces(8).toNumber();
    const nextOrders = orders.map((o) => (o.id === orderId ? { ...o, status: 'Cancelled' as const } : o));
    const company = companies.find((c) => c.symbol === order.symbol && c.approvalStatus === 'approved');
    const pool = pools.find((p) => p.symbol === order.symbol);

    try {
      const batch = writeBatch(db);
      batch.update(doc(db, 'orders', orderId), { status: 'Cancelled', updatedAt: serverTimestamp() });
      if (refundKsh > 0) {
        batch.update(doc(db, 'users', uid), {
          kshBalance: nextKsh,
          updatedAt: serverTimestamp(),
        });
      }
      if (refundShares > 0) {
        const holdRef = doc(db, 'users', uid, 'holdings', order.symbol);
        const holdSnap = await getDoc(holdRef);
        if (holdSnap.exists()) {
          batch.update(holdRef, {
            quantity: nextShares,
            lockedCreatorShares: nextLocked,
            sellableShares: nextSellable,
            updatedAt: serverTimestamp(),
          });
        } else {
          batch.set(holdRef, {
            symbol: order.symbol,
            ownerUid: uid,
            quantity: nextShares,
            lockedCreatorShares: 0,
            sellableShares: nextSellable,
            avgCostKsh: order.price,
            unclaimedDividendsKsh: 0,
            lastDividendClaimAt: Timestamp.now(),
            updatedAt: serverTimestamp(),
          });
        }
        const posId = `${order.symbol}_${uid}`;
        batch.set(doc(db, 'sharePositions', posId), {
          id: posId,
          symbol: order.symbol,
          ownerUid: uid,
          quantity: nextShares,
          updatedAt: serverTimestamp(),
        });
      }
      let nextBookRecord: OrderBookRecord | null = null;
      if (company) {
        const bookSnap = buildHybridOrderBook({
          company,
          pool,
          orders: nextOrders,
          spreadMode,
        });
        nextBookRecord = { ...bookSnap.record, updatedAt: new Date().toISOString() };
        batch.set(doc(db, 'orderBooks', order.symbol), {
          ...bookSnap.record,
          updatedAt: serverTimestamp(),
        });
      }
      await batch.commit();

      const nowIso = new Date().toISOString();
      set({
        account: refundKsh > 0 ? { ...account, kshBalance: nextKsh, updatedAt: nowIso } : account,
        holdings:
          refundShares > 0
            ? holding
              ? holdings.map((h) =>
                  h.symbol === order.symbol
                    ? {
                        ...h,
                        quantity: nextShares,
                        lockedCreatorShares: nextLocked,
                        sellableShares: nextSellable,
                        updatedAt: nowIso,
                      }
                    : h,
                )
              : [
                  ...holdings,
                  {
                    symbol: order.symbol,
                    ownerUid: uid,
                    quantity: nextShares,
                    lockedCreatorShares: 0,
                    sellableShares: nextSellable,
                    avgCostKsh: order.price,
                    unclaimedDividendsKsh: 0,
                    lastDividendClaimAt: nowIso,
                    updatedAt: nowIso,
                  },
                ]
            : holdings,
        orders: nextOrders.map((o) => (o.id === orderId ? { ...o, updatedAt: nowIso } : o)),
        orderBooks: nextBookRecord
          ? [nextBookRecord, ...orderBooks.filter((b) => b.stockId !== order.symbol)]
          : orderBooks,
      });

      tradingEventBus.publish(
        'order.cancelled',
        order.symbol,
        `Cancelled ${orderId} (${order.side.toUpperCase()} ${order.quantity} ${order.symbol})`,
        { orderId, symbol: order.symbol, refundKsh, refundShares },
      );
      tradingEventBus.publish(
        'ORDERBOOK_UPDATE',
        order.symbol,
        `Order book updated after cancel ${orderId}`,
        { symbol: order.symbol, orderId },
      );
      tradingEventBus.publish(
        'wallet.updated',
        order.symbol,
        `Cancelled ${orderId}; released ${refundKsh > 0 ? `KSH ${refundKsh}` : `${refundShares} ${order.symbol}`}`,
        { orderId, refundKsh, refundShares },
      );
      set({ tradingFeed: tradingEventBus.getRecentEvents() });
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `orders/${orderId}`);
    }

    pushToast({ type: 'info', title: 'Order Cancelled & Unlocked', message: `Order ${orderId} cancelled and locked funds released.` });
    return true;
  },

  applyEscrowProvider: async ({
    businessName,
    registrationNumber,
    collateralKsh,
    floatLinkToKshRate,
    kshToFloatLinkRate,
  }) => {
    const { account, treasury, feeConfig, isAuthenticated, pushToast } = get();
    if (!isAuthenticated || !auth.currentUser) {
      pushToast({ type: 'error', title: 'Sign In Required', message: 'Sign in with Google to apply as a Funding Provider.' });
      return false;
    }

    const appFee = feeConfig.escrowApplicationFeeKsh;
    const totalCost = appFee + collateralKsh;

    if (collateralKsh < BLUEPRINT_CONSTRAINTS.ESCROW_MIN_COLLATERAL_KSH) {
      pushToast({ type: 'error', title: 'Collateral Too Low', message: 'Minimum collateral is KSH 5,000.' });
      return false;
    }
    if (account.kshBalance <= 0 || account.kshBalance < totalCost) {
      pushToast({
        type: 'error',
        title: 'Insufficient KSH',
        message: `Application requires KSH ${appFee.toLocaleString()} fee + KSH ${collateralKsh.toLocaleString()} collateral.`,
      });
      return false;
    }

    const uid = auth.currentUser.uid;
    const nextBal = Number(new Decimal(account.kshBalance).minus(totalCost).toFixed(2));
    try {
      const batch = writeBatch(db);
      batch.update(doc(db, 'users', uid), { kshBalance: nextBal, updatedAt: serverTimestamp() });
      batch.set(doc(db, 'escrowProviders', uid), {
        uid,
        businessName: businessName.trim().slice(0, BLUEPRINT_CONSTRAINTS.BUSINESS_NAME_MAX),
        registrationNumber: registrationNumber.trim().slice(0, BLUEPRINT_CONSTRAINTS.REG_NUMBER_MAX),
        collateralKsh,
        floatLinkToKshRate,
        kshToFloatLinkRate,
        status: 'pending',
        rejectionReason: '',
        totalSettledKsh: 0,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      batch.update(doc(db, 'platform', 'treasury'), {
        treasuryBalanceKsh: increment(appFee),
        updatedAt: serverTimestamp(),
      });
      await batch.commit();
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, `escrowProviders/${uid}`);
    }

    pushToast({
      type: 'info',
      title: 'Provider Application Submitted',
      message: 'Your FloatLink funding provider application is Pending Admin Approval.',
    });
    return true;
  },

  resubmitEscrowProvider: async ({
    businessName,
    registrationNumber,
    collateralKsh,
    floatLinkToKshRate,
    kshToFloatLinkRate,
  }) => {
    if (!auth.currentUser) return false;
    const uid = auth.currentUser.uid;
    try {
      await updateDoc(doc(db, 'escrowProviders', uid), {
        businessName: businessName.trim().slice(0, BLUEPRINT_CONSTRAINTS.BUSINESS_NAME_MAX),
        registrationNumber: registrationNumber.trim().slice(0, BLUEPRINT_CONSTRAINTS.REG_NUMBER_MAX),
        collateralKsh: Math.max(BLUEPRINT_CONSTRAINTS.ESCROW_MIN_COLLATERAL_KSH, collateralKsh),
        floatLinkToKshRate,
        kshToFloatLinkRate,
        status: 'pending',
        rejectionReason: '',
        updatedAt: serverTimestamp(),
      });
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `escrowProviders/${uid}`);
    }
    get().pushToast({
      type: 'info',
      title: 'Application Resubmitted',
      message: 'Updated funding provider details submitted for admin review.',
    });
    return true;
  },

  updateEscrowRates: async (floatLinkToKshRate, kshToFloatLinkRate) => {
    const { account, escrowProviders, isAuthenticated, pushToast } = get();
    if (!isAuthenticated || !auth.currentUser) return false;
    const myProvider = escrowProviders.find((p) => p.uid === account.uid);
    if (!myProvider || myProvider.status !== 'approved') return false;

    const uid = auth.currentUser.uid;
    try {
      await updateDoc(doc(db, 'escrowProviders', uid), {
        floatLinkToKshRate,
        kshToFloatLinkRate,
        updatedAt: serverTimestamp(),
      });
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `escrowProviders/${uid}`);
    }

    pushToast({ type: 'success', title: 'Escrow Rates Updated', message: 'Your FloatLink ↔ KSH rates are now live.' });
    return true;
  },

  executeEscrowSettlement: async ({ providerUid, direction, amount }) => {
    const { account, escrowProviders, treasury, isAuthenticated, pushToast } = get();
    if (!isAuthenticated || !auth.currentUser) {
      pushToast({ type: 'error', title: 'Sign In Required', message: 'Sign in with Google to use FloatLink Escrow.' });
      return false;
    }
    const provider = escrowProviders.find((p) => p.uid === providerUid && p.status === 'approved');
    if (!provider || amount <= 0) {
      pushToast({ type: 'error', title: 'No Approved Provider', message: 'Select an admin-approved funding provider.' });
      return false;
    }

    const rate = direction === 'cash_in' ? provider.floatLinkToKshRate : provider.kshToFloatLinkRate;
    const kshAmount = direction === 'cash_in' ? Number((amount * rate).toFixed(2)) : Number(amount.toFixed(2));
    const floatLinkAmount = direction === 'cash_in' ? Number(amount.toFixed(2)) : Number((amount * rate).toFixed(2));

    if (direction === 'cash_out' && (account.kshBalance <= 0 || account.kshBalance < kshAmount)) {
      pushToast({ type: 'error', title: 'Insufficient KSH', message: 'Main Wallet KSH balance is insufficient for cash-out.' });
      return false;
    }
    if (direction === 'cash_in' && kshAmount > treasury.availableCapKsh) {
      pushToast({ type: 'error', title: 'Supply Cap Exceeded', message: 'Requested KSH exceeds remaining platform supply cap.' });
      return false;
    }

    const uid = auth.currentUser.uid;
    const txId = `esc-${uuidv4().slice(0, 12)}`;
    const nextKshBal =
      direction === 'cash_in'
        ? Number((account.kshBalance + kshAmount).toFixed(2))
        : Number((account.kshBalance - kshAmount).toFixed(2));

    const nextAvailableCap =
      direction === 'cash_in' ? treasury.availableCapKsh - kshAmount : treasury.availableCapKsh + kshAmount;
    const nextCirculating =
      direction === 'cash_in' ? treasury.circulatingSupplyKsh + kshAmount : Math.max(0, treasury.circulatingSupplyKsh - kshAmount);

    try {
      const batch = writeBatch(db);
      batch.update(doc(db, 'users', uid), { kshBalance: nextKshBal, updatedAt: serverTimestamp() });
      batch.set(doc(db, 'escrowTransactions', txId), {
        id: txId,
        userUid: uid,
        providerUid,
        direction,
        floatLinkAmount,
        kshAmount,
        rateApplied: rate,
        status: 'completed',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      batch.update(doc(db, 'platform', 'treasury'), {
        availableCapKsh: nextAvailableCap,
        circulatingSupplyKsh: nextCirculating,
        updatedAt: serverTimestamp(),
      });
      batch.update(doc(db, 'escrowProviders', providerUid), {
        totalSettledKsh: increment(kshAmount),
        updatedAt: serverTimestamp(),
      });
      await batch.commit();
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, `escrowTransactions/${txId}`);
    }

    pushToast({
      type: 'success',
      title: direction === 'cash_in' ? 'FloatLink Cash-In Completed' : 'FloatLink Cash-Out Completed',
      message:
        direction === 'cash_in'
          ? `Settled ${floatLinkAmount.toLocaleString()} FloatLink → KSH ${kshAmount.toLocaleString()}.`
          : `Settled KSH ${kshAmount.toLocaleString()} → ${floatLinkAmount.toLocaleString()} FloatLink.`,
    });
    return true;
  },

  claimShareholderDividends: async (symbol) => {
    const {
      holdings,
      companies,
      dividendEntitlements,
      dividendClaims,
      isAuthenticated,
      pushToast,
    } = get();
    if (!isAuthenticated || !auth.currentUser) return false;
    const uid = auth.currentUser.uid;
    const holding = holdings.find((h) => h.symbol === symbol);
    const company = companies.find((c) => c.symbol === symbol);
    if (!company && !holding) return false;

    const summary = summarizeSymbolDividends({
      symbol,
      userUid: uid,
      holding,
      entitlements: dividendEntitlements,
      claims: dividendClaims,
    });

    if (summary.totalClaimableKsh <= 0) {
      pushToast({
        type: 'info',
        title: 'No New Dividends Available',
        message: `${symbol} dividends are only generated from 30% of new share trading revenue.`,
      });
      return false;
    }

    let remainingAcrossSymbol = new Decimal(summary.totalClaimableKsh);
    let totalClaimedNow = new Decimal(0);

    try {
      // Process database-backed dividend entitlements in chunks of 3 per transaction (strictly under Firestore's 20-lookup limit)
      const entList = summary.unclaimedEntitlements;
      for (let idx = 0; idx < entList.length; idx += 3) {
        const chunk = entList.slice(idx, idx + 3);
        const chunkClaimed = await runTransaction(db, async (tx) => {
          const userRef = doc(db, 'users', uid);
          const compRef = doc(db, 'companies', symbol);
          const holdRef = doc(db, 'users', uid, 'holdings', symbol);

          const [userSnap, compSnap, holdSnap] = await Promise.all([
            tx.get(userRef),
            tx.get(compRef),
            tx.get(holdRef),
          ]);
          if (!userSnap.exists()) return 0;

          const chunkReads = await Promise.all(
            chunk.map(async (ent) => {
              const poolRef = doc(db, 'dividendPools', ent.poolId);
              const entRef = doc(db, 'dividendEntitlements', ent.id);
              const claimId = `divclaim-${ent.poolId}-${uid}`;
              const claimRef = doc(db, 'dividendClaims', claimId);
              const [poolSnap, entSnap, claimSnap] = await Promise.all([
                tx.get(poolRef),
                tx.get(entRef),
                tx.get(claimRef),
              ]);
              return { ent, poolRef, entRef, claimId, claimRef, poolSnap, entSnap, claimSnap };
            }),
          );

          let batchClaimDec = new Decimal(0);
          let runningRemaining = remainingAcrossSymbol;

          for (const item of chunkReads) {
            if (!item.poolSnap.exists() || !item.entSnap.exists() || item.claimSnap.exists()) {
              continue;
            }
            const entData = item.entSnap.data();
            const poolData = item.poolSnap.data();
            if (Boolean(entData.claimed)) continue;

            const entitledAmt = new Decimal(Number(entData.entitledAmountKsh ?? 0));
            const poolRemaining = new Decimal(Number(poolData.remainingPoolKsh ?? 0));
            const poolClaimed = new Decimal(Number(poolData.claimedPoolKsh ?? 0));
            const claimAmtDec = Decimal.min(entitledAmt, poolRemaining).toDecimalPlaces(6);
            if (claimAmtDec.lte(0)) continue;

            const claimAmt = claimAmtDec.toNumber();
            runningRemaining = Decimal.max(0, runningRemaining.minus(claimAmtDec));
            const remainingAfterNum = runningRemaining.toDecimalPlaces(4).toNumber();

            const nextPoolRemaining = Math.max(
              0,
              poolRemaining.minus(claimAmtDec).toDecimalPlaces(6).toNumber(),
            );
            const nextPoolClaimed = poolClaimed.plus(claimAmtDec).toDecimalPlaces(6).toNumber();

            tx.update(item.entRef, {
              claimed: true,
              claimedAt: serverTimestamp(),
              updatedAt: serverTimestamp(),
            });
            tx.set(item.claimRef, {
              id: item.claimId,
              poolId: item.ent.poolId,
              sourceTradeId: item.ent.sourceTradeId,
              symbol,
              userUid: uid,
              revenueSource: item.ent.revenueSource,
              poolGeneratedAt: item.ent.poolGeneratedAt,
              sharesOwnedAtPool: item.ent.sharesOwnedAtPool,
              issuedSharesSnapshot: item.ent.issuedSharesSnapshot,
              ownershipPct: item.ent.ownershipPct,
              claimedAmountKsh: claimAmt,
              remainingUnclaimedAfterKsh: remainingAfterNum,
              claimedAt: serverTimestamp(),
            });
            tx.update(item.poolRef, {
              remainingPoolKsh: nextPoolRemaining,
              claimedPoolKsh: nextPoolClaimed,
              updatedAt: serverTimestamp(),
            });

            batchClaimDec = batchClaimDec.plus(claimAmtDec);
          }

          if (batchClaimDec.lte(0)) return 0;

          const curBal = Number(userSnap.data().kshBalance ?? 0);
          const nextBal = new Decimal(curBal).plus(batchClaimDec).toDecimalPlaces(4).toNumber();
          tx.update(userRef, { kshBalance: nextBal, updatedAt: serverTimestamp() });

          if (compSnap.exists()) {
            const curPool = Number(compSnap.data().dividendPoolKsh ?? 0);
            const nextPool = Math.max(
              0,
              new Decimal(curPool).minus(batchClaimDec).toDecimalPlaces(6).toNumber(),
            );
            tx.update(compRef, { dividendPoolKsh: nextPool, updatedAt: serverTimestamp() });
          }

          if (holdSnap.exists()) {
            tx.update(holdRef, {
              lastDividendClaimAt: serverTimestamp(),
              updatedAt: serverTimestamp(),
            });
          }

          remainingAcrossSymbol = runningRemaining;
          return batchClaimDec.toNumber();
        });

        totalClaimedNow = totalClaimedNow.plus(chunkClaimed);
      }

      // One-time claim drain for any pre-fix legacy holding.unclaimedDividendsKsh
      if (summary.legacyUnclaimedKsh > 0) {
        const legacyClaimed = await runTransaction(db, async (tx) => {
          const userRef = doc(db, 'users', uid);
          const holdRef = doc(db, 'users', uid, 'holdings', symbol);
          const compRef = doc(db, 'companies', symbol);
          const legacyPoolId = `legacy-${symbol}`;
          const claimId = `divclaim-${legacyPoolId}-${uid}`;
          const claimRef = doc(db, 'dividendClaims', claimId);

          const [userSnap, holdSnap, compSnap, claimSnap] = await Promise.all([
            tx.get(userRef),
            tx.get(holdRef),
            tx.get(compRef),
            tx.get(claimRef),
          ]);
          if (!userSnap.exists() || !holdSnap.exists() || claimSnap.exists()) return 0;

          const legacyAmt = new Decimal(Number(holdSnap.data().unclaimedDividendsKsh ?? 0))
            .toDecimalPlaces(4);
          if (legacyAmt.lte(0)) return 0;

          const issuedSnapshot = compSnap.exists()
            ? Number(compSnap.data().totalSupply ?? compSnap.data().circulatingSupply ?? 1)
            : 1;
          const heldQty = Number(holdSnap.data().quantity ?? 0);
          const pct = issuedSnapshot > 0 ? Number(((heldQty / issuedSnapshot) * 100).toFixed(4)) : 0;

          tx.update(userRef, {
            kshBalance: new Decimal(Number(userSnap.data().kshBalance ?? 0))
              .plus(legacyAmt)
              .toDecimalPlaces(4)
              .toNumber(),
            updatedAt: serverTimestamp(),
          });
          tx.update(holdRef, {
            unclaimedDividendsKsh: 0,
            lastDividendClaimAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
          tx.set(claimRef, {
            id: claimId,
            poolId: legacyPoolId,
            sourceTradeId: legacyPoolId,
            symbol,
            userUid: uid,
            revenueSource: 'Prior Unclaimed Swap Balance',
            poolGeneratedAt: new Date(holdSnap.data().updatedAt?.toMillis?.() ?? Date.now()).toISOString(),
            sharesOwnedAtPool: heldQty,
            issuedSharesSnapshot: Math.max(1, issuedSnapshot),
            ownershipPct: Math.min(100, pct),
            claimedAmountKsh: legacyAmt.toNumber(),
            remainingUnclaimedAfterKsh: 0,
            claimedAt: serverTimestamp(),
          });
          return legacyAmt.toNumber();
        });
        totalClaimedNow = totalClaimedNow.plus(legacyClaimed);
      }
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, `dividendClaims/${symbol}`);
      return false;
    }

    const finalClaimed = totalClaimedNow.toDecimalPlaces(4).toNumber();
    if (finalClaimed <= 0) {
      pushToast({
        type: 'info',
        title: 'Already Claimed',
        message: `All generated dividends for ${symbol} have already been claimed.`,
      });
      return false;
    }

    tradingEventBus.publish(
      'balance.updated',
      symbol,
      `Claimed KSH ${finalClaimed.toLocaleString()} ${symbol} dividends`,
      { symbol, claimedKsh: finalClaimed },
    );
    pushToast({
      type: 'success',
      title: `${symbol} Dividends Claimed`,
      message: `Credited KSH ${finalClaimed.toLocaleString()} to your Main Wallet. Remaining claimable balance: KSH 0.00.`,
    });
    return true;
  },

  submitDispute: async ({ category, referenceId, subject, description }) => {
    const { account, isAuthenticated, pushToast } = get();
    if (!isAuthenticated || !auth.currentUser) {
      pushToast({ type: 'error', title: 'Sign In Required', message: 'Sign in with Google to submit a dispute.' });
      return false;
    }

    const uid = auth.currentUser.uid;
    const disputeId = `dsp-${uuidv4().slice(0, 12)}`;
    try {
      await updateDocOrSetDispute(disputeId, {
        id: disputeId,
        userUid: uid,
        userEmail: account.email,
        category,
        referenceId: referenceId.trim().slice(0, 128),
        subject: subject.trim().slice(0, 120),
        description: description.trim().slice(0, 800),
        status: 'open',
        adminNotes: '',
        resolution: '',
      });
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, `disputes/${disputeId}`);
    }

    pushToast({
      type: 'success',
      title: 'Dispute Ticket Opened',
      message: `Ticket ${disputeId} submitted to K-STOCK Compliance & Dispute Desk.`,
    });
    return true;
  },

  markNotificationRead: async (notifId) => {
    if (!auth.currentUser) return;
    try {
      await updateDoc(doc(db, 'notifications', notifId), { read: true });
    } catch (err) {
      console.warn('Notification read update:', err);
    }
  },

  // Admin Governance Actions (with immutable audit logging)
  adminReviewShare: async (symbol, decision, reason) => {
    const { account, companies, pushToast } = get();
    if (!auth.currentUser || !hasAdminAuthority(account)) return false;
    const comp = companies.find((c) => c.symbol === symbol);
    if (!comp) return false;

    if ((decision === 'declined' || decision === 'suspended') && !reason.trim()) {
      pushToast({ type: 'error', title: 'Reason Required', message: 'Provide a clear reason when declining or suspending a listing.' });
      return false;
    }

    const companyRef = doc(db, 'companies', symbol);
    let existingData: Record<string, unknown> = {};
    try {
      const snap = await getDoc(companyRef);
      if (!snap.exists()) {
        pushToast({ type: 'error', title: 'Listing Not Found', message: `${symbol} no longer exists.` });
        return false;
      }
      existingData = snap.data();
    } catch (err) {
      handleFirestoreError(err, OperationType.GET, `companies/${symbol}`);
      return false;
    }

    const rawName = String(existingData.name ?? comp.name ?? symbol).trim();
    const safeName = (rawName.length >= 2 ? rawName : `${symbol} Holdings`).slice(0, BLUEPRINT_CONSTRAINTS.COMPANY_NAME_MAX);

    const rawReg = String(existingData.registrationNumber ?? comp.registrationNumber ?? '').trim();
    const safeReg = (rawReg.length >= 4 ? rawReg : `PVT-${symbol}-REG`).slice(0, BLUEPRINT_CONSTRAINTS.REG_NUMBER_MAX);

    const rawSector = String(existingData.sector ?? comp.sector ?? 'General').trim();
    const safeSector = (rawSector.length >= 2 ? rawSector : 'General').slice(0, BLUEPRINT_CONSTRAINTS.SECTOR_MAX);

    const rawDesc = String(existingData.description ?? comp.description ?? '').trim();
    const safeDesc = (rawDesc.length >= 1 ? rawDesc : `${safeName} corporate equity listed on K-STOCK.`).slice(0, BLUEPRINT_CONSTRAINTS.DESCRIPTION_MAX);

    const rawLogo = String(existingData.logoUrl ?? comp.logoUrl ?? '').trim();
    const safeLogo = (rawLogo.length >= 1 ? rawLogo : '/src/assets/images/logo_nairobi_fintech_1797497965012.jpg').slice(0, 115000);

    const rawCreator = String(existingData.creatorUid ?? comp.creatorUid ?? '').trim();
    const safeCreatorUid = /^[a-zA-Z0-9_-]{1,128}$/.test(rawCreator) ? rawCreator : auth.currentUser.uid;

    const totalSupply = Math.max(1, Number(existingData.totalSupply ?? comp.totalSupply ?? 1000) || 1000);
    const circulatingSupply = Math.min(
      totalSupply,
      Math.max(0, Number(existingData.circulatingSupply ?? comp.circulatingSupply ?? totalSupply) || 0),
    );
    const initialSupply = Math.min(
      totalSupply,
      Math.max(1, Number(existingData.initialSupply ?? comp.initialSupply ?? circulatingSupply) || circulatingSupply || totalSupply),
    );
    const creatorReservedSupply = Math.min(
      totalSupply,
      Math.max(0, Number(existingData.creatorReservedSupply ?? comp.creatorReservedSupply ?? totalSupply - circulatingSupply) || 0),
    );
    const currentPrice = Math.max(0.01, Number(existingData.currentPrice ?? comp.currentPrice ?? 1) || 1);
    const initialPrice = Math.max(0.01, Number(existingData.initialPrice ?? comp.initialPrice ?? currentPrice) || currentPrice);
    const ammLiquidityAmount = Math.max(
      0,
      Number(existingData.ammLiquidityAmount ?? comp.ammLiquidityAmount ?? 0) || 0,
    );
    const prevPrice24h = Math.max(0.01, Number(existingData.prevPrice24h ?? currentPrice) || currentPrice);
    const volume24h = Math.max(0, Number(existingData.volume24h ?? comp.volume24h ?? 0) || 0);
    const dividendPoolKsh = Math.max(0, Number(existingData.dividendPoolKsh ?? comp.dividendPoolKsh ?? 0) || 0);
    const resubmissionCount = Math.max(0, Number(existingData.resubmissionCount ?? comp.resubmissionCount ?? 0) || 0);

    let shouldInitAmmPool = false;
    if (decision === 'approved' && initialSupply > 0 && ammLiquidityAmount > 0) {
      try {
        const poolSnap = await getDoc(doc(db, 'pools', symbol));
        shouldInitAmmPool = !poolSnap.exists();
      } catch {
        shouldInitAmmPool = false;
      }
    }

    const notifId = `ntf-${uuidv4().slice(0, 12)}`;
    const notifType = decision === 'approved' ? 'share_approved' : 'share_declined';
    const notifTitle = (
      decision === 'approved'
        ? `${symbol} Share Approved for Trading`
        : decision === 'declined'
          ? `${symbol} Share Listing Declined`
          : `${symbol} Share Listing Suspended`
    ).slice(0, 120);
    const notifMsg = (
      decision === 'approved'
        ? `${safeName} (${symbol}) passed compliance verification and is now live on Markets, Spot Terminal, and DEX Swap.${shouldInitAmmPool ? ` Initial AMM pool funded with ${initialSupply.toLocaleString()} ${symbol} + KSH ${ammLiquidityAmount.toLocaleString()}.` : ''}`
        : `Reason: ${reason.trim()}. You may edit and resubmit ${symbol} from your Dashboard.`
    ).slice(0, 600);

    try {
      const batch = writeBatch(db);
      batch.set(companyRef, {
        symbol,
        name: safeName,
        registrationNumber: safeReg,
        sector: safeSector,
        description: safeDesc,
        logoUrl: safeLogo,
        creatorUid: safeCreatorUid,
        approvalStatus: decision,
        rejectionReason: decision === 'approved' ? '' : reason.trim().slice(0, 500),
        reviewedBy: auth.currentUser.uid,
        resubmissionCount,
        totalSupply,
        initialSupply,
        circulatingSupply,
        creatorReservedSupply,
        initialPrice,
        ammLiquidityAmount,
        currentPrice: shouldInitAmmPool
          ? Number(new Decimal(ammLiquidityAmount).div(initialSupply).toFixed(4))
          : currentPrice,
        prevPrice24h,
        volume24h,
        dividendPoolKsh,
        createdAt: existingData.createdAt instanceof Timestamp ? existingData.createdAt : serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      if (shouldInitAmmPool) {
        const kInvariant = Number(new Decimal(initialSupply).mul(ammLiquidityAmount).toFixed(4));
        batch.set(doc(db, 'pools', symbol), {
          symbol,
          creatorUid: safeCreatorUid,
          shareReserve: initialSupply,
          kshReserve: ammLiquidityAmount,
          kInvariant,
          totalLiquidityAddedKsh: Number(new Decimal(ammLiquidityAmount).mul(2).toFixed(2)),
          feesEarnedTreasuryKsh: 0,
          feesEarnedShareholdersKsh: 0,
          swapCount: 0,
          locked: true,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }
      batch.set(doc(db, 'notifications', notifId), {
        id: notifId,
        userUid: safeCreatorUid,
        type: notifType,
        title: notifTitle,
        message: notifMsg,
        read: false,
        createdAt: serverTimestamp(),
      });
      appendAuditLog(
        batch,
        auth.currentUser.uid,
        account.email,
        `SHARE_${decision.toUpperCase()}`,
        'share',
        symbol,
        decision === 'approved'
          ? `Approved ${safeName} (${symbol}, Reg ${safeReg})${shouldInitAmmPool ? ` · Seeded AMM pool (${initialSupply.toLocaleString()} shares / KSH ${ammLiquidityAmount.toLocaleString()})` : ''}`
          : `Set ${symbol} to ${decision}. Reason: ${reason.trim()}`,
      );
      await batch.commit();
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, `companies/${symbol}`);
    }

    pushToast({
      type: decision === 'approved' ? 'success' : 'info',
      title: notifTitle,
      message: `Owner notified & audit log recorded. Status set to ${decision}.`,
    });
    return true;
  },

  adminDeleteShare: async (symbol) => {
    const { account, pools } = get();
    if (!auth.currentUser || !hasAdminAuthority(account)) return false;
    try {
      const batch = writeBatch(db);
      batch.delete(doc(db, 'companies', symbol));
      if (pools.some((p) => p.symbol === symbol)) {
        batch.delete(doc(db, 'pools', symbol));
      }
      appendAuditLog(
        batch,
        auth.currentUser.uid,
        account.email,
        'SHARE_DELETED',
        'share',
        symbol,
        `Removed suspicious or invalid share listing ${symbol}`,
      );
      await batch.commit();
    } catch (err) {
      handleFirestoreError(err, OperationType.DELETE, `companies/${symbol}`);
    }
    get().pushToast({ type: 'info', title: 'Listing Removed', message: `${symbol} permanently removed and logged.` });
    return true;
  },

  adminReviewEscrowProvider: async (providerUid, decision, reason) => {
    const { account, pushToast } = get();
    if (!auth.currentUser || !hasAdminAuthority(account)) return false;
    if (decision === 'rejected' && !reason.trim()) {
      pushToast({ type: 'error', title: 'Reason Required', message: 'Provide a rejection reason for the applicant.' });
      return false;
    }

    const notifId = `ntf-${uuidv4().slice(0, 12)}`;
    try {
      const batch = writeBatch(db);
      batch.update(doc(db, 'escrowProviders', providerUid), {
        status: decision,
        rejectionReason: decision === 'rejected' ? reason.trim().slice(0, 400) : '',
        updatedAt: serverTimestamp(),
      });
      batch.set(doc(db, 'notifications', notifId), {
        id: notifId,
        userUid: providerUid,
        type: decision === 'approved' ? 'provider_approved' : 'provider_rejected',
        title:
          decision === 'approved'
            ? 'Funding Provider Application Approved'
            : decision === 'rejected'
              ? 'Funding Provider Application Rejected'
              : 'Funding Provider Status Paused',
        message:
          decision === 'approved'
            ? 'Your FloatLink escrow desk is now live for platform cash-in and cash-out settlements.'
            : reason.trim() || 'Your funding provider status was updated by an administrator.',
        read: false,
        createdAt: serverTimestamp(),
      });
      appendAuditLog(
        batch,
        auth.currentUser.uid,
        account.email,
        `PROVIDER_${decision.toUpperCase()}`,
        'provider',
        providerUid,
        `Set FloatLink provider ${providerUid} to ${decision}${reason.trim() ? `: ${reason.trim()}` : ''}`,
      );
      await batch.commit();
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, `escrowProviders/${providerUid}`);
    }

    pushToast({
      type: decision === 'approved' ? 'success' : 'info',
      title: `Provider ${decision}`,
      message: 'Applicant notified, permissions updated, and action logged.',
    });
    return true;
  },

  adminUpdateUser: async (targetUid, updates) => {
    const { account } = get();
    if (!auth.currentUser || !hasAdminAuthority(account)) return false;
    try {
      const batch = writeBatch(db);
      batch.update(doc(db, 'users', targetUid), {
        ...updates,
        updatedAt: serverTimestamp(),
      });
      appendAuditLog(
        batch,
        auth.currentUser.uid,
        account.email,
        'USER_UPDATED',
        'user',
        targetUid,
        `Updated user account fields: ${JSON.stringify(updates)}`,
      );
      await batch.commit();
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `users/${targetUid}`);
    }
    get().pushToast({ type: 'success', title: 'User Updated', message: 'User verification/account state saved & logged.' });
    return true;
  },

  adminSetAdminPrivilege: async (targetUid, targetEmail, grant) => {
    const { account, pushToast } = get();
    if (!auth.currentUser || account.email.toLowerCase() !== PRIMARY_ADMIN_EMAIL) {
      pushToast({
        type: 'error',
        title: 'Super Admin Required',
        message: `Only ${PRIMARY_ADMIN_EMAIL} can manually grant or revoke administrator privileges.`,
      });
      return false;
    }
    if (targetEmail.toLowerCase() === PRIMARY_ADMIN_EMAIL && !grant) {
      pushToast({ type: 'error', title: 'Protected Super Admin', message: 'Primary super admin cannot be revoked.' });
      return false;
    }

    try {
      const batch = writeBatch(db);
      if (grant) {
        batch.set(doc(db, 'admins', targetUid), {
          uid: targetUid,
          email: targetEmail.slice(0, 160),
          approvedBy: account.email,
          createdAt: serverTimestamp(),
        });
      } else {
        batch.delete(doc(db, 'admins', targetUid));
      }
      batch.update(doc(db, 'users', targetUid), {
        role: grant ? 'admin' : 'trader',
        updatedAt: serverTimestamp(),
      });
      appendAuditLog(
        batch,
        auth.currentUser.uid,
        account.email,
        grant ? 'ADMIN_GRANTED' : 'ADMIN_REVOKED',
        'admin',
        targetUid,
        `${grant ? 'Manually approved' : 'Revoked'} admin privileges for ${targetEmail}`,
      );
      await batch.commit();
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, `admins/${targetUid}`);
    }

    pushToast({
      type: 'success',
      title: grant ? 'Admin Approved' : 'Admin Revoked',
      message: `${targetEmail} ${grant ? 'added to' : 'removed from'} platform administrators.`,
    });
    return true;
  },

  adminResolveDispute: async (disputeId, status, adminNotes, resolution) => {
    const { account, disputes, pushToast } = get();
    if (!auth.currentUser || !hasAdminAuthority(account)) return false;
    const dispute = disputes.find((d) => d.id === disputeId);
    if (!dispute) return false;

    const notifId = `ntf-${uuidv4().slice(0, 12)}`;
    try {
      const batch = writeBatch(db);
      batch.update(doc(db, 'disputes', disputeId), {
        status,
        adminNotes: adminNotes.trim().slice(0, 500),
        resolution: resolution.trim().slice(0, 500),
        updatedAt: serverTimestamp(),
      });
      batch.set(doc(db, 'notifications', notifId), {
        id: notifId,
        userUid: dispute.userUid,
        type: 'dispute_update',
        title: `Dispute ${disputeId} (${status})`,
        message: resolution.trim() || adminNotes.trim() || `Your dispute status was updated to ${status}.`,
        read: false,
        createdAt: serverTimestamp(),
      });
      appendAuditLog(
        batch,
        auth.currentUser.uid,
        account.email,
        `DISPUTE_${status.toUpperCase()}`,
        'dispute',
        disputeId,
        `Updated dispute ${disputeId} (${dispute.userEmail}) to ${status}: ${resolution.trim() || adminNotes.trim() || 'Updated'}`,
      );
      await batch.commit();
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, `disputes/${disputeId}`);
    }

    pushToast({ type: 'success', title: 'Dispute Updated', message: `Ticket ${disputeId} marked ${status} & logged.` });
    return true;
  },

  adminUpdateFeeConfig: async (nextConfig) => {
    const { account } = get();
    if (!auth.currentUser || !hasAdminAuthority(account)) return false;
    try {
      const batch = writeBatch(db);
      batch.set(
        doc(db, 'platform', 'feeConfig'),
        {
          ...nextConfig,
          updatedAt: serverTimestamp(),
        },
        { merge: true },
      );
      appendAuditLog(
        batch,
        auth.currentUser.uid,
        account.email,
        'FEE_CONFIG_UPDATED',
        'platform',
        'feeConfig',
        `Updated fees: Listing KSH ${nextConfig.listingFeeKsh}, Swap ${(nextConfig.swapFeeRate * 100).toFixed(3)}%, CLOB ${(nextConfig.clobSpreadRate * 100).toFixed(3)}%, Escrow KSH ${nextConfig.escrowApplicationFeeKsh}`,
      );
      await batch.commit();
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, 'platform/feeConfig');
    }
    get().pushToast({ type: 'success', title: 'Platform Fees Updated', message: 'New listing, swap, and spread rates are active.' });
    return true;
  },

  adminBurnRevenue: async (amountKsh) => {
    const { account, treasury, isAuthenticated, pushToast } = get();
    if (!isAuthenticated || !auth.currentUser || !hasAdminAuthority(account)) return false;
    if (!Number.isFinite(amountKsh) || amountKsh <= 0 || amountKsh > treasury.treasuryBalanceKsh) {
      pushToast({ type: 'error', title: 'Invalid Burn Amount', message: 'Amount exceeds current Treasury Revenue balance.' });
      return false;
    }

    const nextTreasuryBal = Number((treasury.treasuryBalanceKsh - amountKsh).toFixed(2));
    const nextBurned = Number((treasury.burnedRevenueKsh + amountKsh).toFixed(2));
    const nextCirculating = Math.max(0, Number((treasury.circulatingSupplyKsh - amountKsh).toFixed(2)));
    const nextAvailable = Math.min(
      BLUEPRINT_CONSTRAINTS.MAX_CAP_KSH,
      Number((treasury.availableCapKsh + amountKsh).toFixed(2)),
    );

    try {
      const batch = writeBatch(db);
      batch.update(doc(db, 'platform', 'treasury'), {
        treasuryBalanceKsh: nextTreasuryBal,
        burnedRevenueKsh: nextBurned,
        circulatingSupplyKsh: nextCirculating,
        availableCapKsh: nextAvailable,
        updatedAt: serverTimestamp(),
      });
      appendAuditLog(
        batch,
        auth.currentUser.uid,
        account.email,
        'TREASURY_BURN',
        'platform',
        'treasury',
        `Burned KSH ${amountKsh.toLocaleString()} treasury revenue back into Available Cap`,
      );
      await batch.commit();
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, 'platform/treasury');
    }

    pushToast({
      type: 'success',
      title: 'Treasury Revenue Burned',
      message: `Burned KSH ${amountKsh.toLocaleString()} back into Available Cap.`,
    });
    return true;
  },

  adminTransferCap: async (amountKsh, recipientLabel) => {
    const { account, treasury, isAuthenticated, pushToast } = get();
    if (!isAuthenticated || !auth.currentUser || !hasAdminAuthority(account)) return false;
    if (!Number.isFinite(amountKsh) || amountKsh <= 0 || amountKsh > treasury.availableCapKsh) {
      pushToast({ type: 'error', title: 'Invalid Cap Transfer', message: 'Amount exceeds Available KSH Cap.' });
      return false;
    }

    const uid = auth.currentUser.uid;
    const nextAvailable = Number((treasury.availableCapKsh - amountKsh).toFixed(2));
    const nextCirculating = Number((treasury.circulatingSupplyKsh + amountKsh).toFixed(2));
    const isSelfCredit = recipientLabel.toLowerCase().includes('self') || recipientLabel.toLowerCase().includes('main');

    try {
      const batch = writeBatch(db);
      batch.update(doc(db, 'platform', 'treasury'), {
        availableCapKsh: nextAvailable,
        circulatingSupplyKsh: nextCirculating,
        updatedAt: serverTimestamp(),
      });
      if (isSelfCredit) {
        batch.update(doc(db, 'users', uid), {
          kshBalance: Number((account.kshBalance + amountKsh).toFixed(2)),
          updatedAt: serverTimestamp(),
        });
      }
      appendAuditLog(
        batch,
        uid,
        account.email,
        'CAP_TRANSFER',
        'platform',
        'treasury',
        `Allocated KSH ${amountKsh.toLocaleString()} from Cap Fund to ${recipientLabel}`,
      );
      await batch.commit();
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, 'platform/treasury');
    }

    pushToast({
      type: 'success',
      title: 'Cap Allocation Executed',
      message: `Allocated KSH ${amountKsh.toLocaleString()} from Cap Fund to ${recipientLabel}.`,
    });
    return true;
  },
}));

function hasAdminAuthority(account: UserAccount): boolean {
  return account.role === 'admin' || account.email.toLowerCase() === PRIMARY_ADMIN_EMAIL;
}

function appendAuditLog(
  batch: WriteBatch,
  adminUid: string,
  adminEmail: string,
  action: string,
  targetType: AdminAuditLog['targetType'],
  targetId: string,
  details: string,
) {
  const logId = `log-${uuidv4().slice(0, 12)}`;
  batch.set(doc(db, 'adminAuditLogs', logId), {
    id: logId,
    adminUid,
    adminEmail: (adminEmail || PRIMARY_ADMIN_EMAIL).slice(0, 160),
    action: action.slice(0, 80),
    targetType,
    targetId: targetId.slice(0, 128),
    details: details.slice(0, 600),
    createdAt: serverTimestamp(),
  });
}

async function updateDocOrSetDispute(
  disputeId: string,
  payload: Omit<DisputeTicket, 'createdAt' | 'updatedAt'>,
) {
  const { setDoc } = await import('firebase/firestore');
  await setDoc(doc(db, 'disputes', disputeId), {
    ...payload,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });
}

async function fetchLiveSymbolSharePositions(
  symbol: string,
  currentUserUid: string,
  fallbackPositions: SharePosition[],
): Promise<SharePosition[]> {
  let list: SharePosition[];
  try {
    const snap = await getDocs(
      query(collection(db, 'sharePositions'), where('symbol', '==', symbol), limit(200)),
    );
    list = snap.docs
      .map((d) => {
        const data = d.data();
        return {
          id: String(data.id ?? d.id),
          symbol: String(data.symbol ?? symbol),
          ownerUid: String(data.ownerUid ?? ''),
          quantity: Number(data.quantity ?? 0),
          updatedAt: '',
        };
      })
      .filter((p) => p.quantity > 0);
  } catch {
    list = fallbackPositions.filter((p) => p.symbol === symbol && p.quantity > 0);
  }

  // Prioritize the current user first so their pre-trade entitlement stays inside the main atomic batch
  return list.sort((a, b) => {
    if (a.ownerUid === currentUserUid) return -1;
    if (b.ownerUid === currentUserUid) return 1;
    return b.quantity - a.quantity;
  });
}

interface PendingOverflowEntitlement {
  id: string;
  payload: Record<string, unknown>;
}

function stageTradeDividendDistributions(params: {
  mainBatch: WriteBatch;
  tradeEvents: Array<{ tradeId: string; revenueSource: string; feeKsh: number }>;
  symbol: string;
  issuedSharesSnapshot: number;
  holders: SharePosition[];
  maxMainBatchEntitlements: number;
}): PendingOverflowEntitlement[] {
  const {
    mainBatch,
    tradeEvents,
    symbol,
    issuedSharesSnapshot,
    holders,
    maxMainBatchEntitlements,
  } = params;

  const overflow: PendingOverflowEntitlement[] = [];
  let mainEntitlementCount = 0;
  const generatedIso = new Date().toISOString();

  for (const ev of tradeEvents) {
    if (ev.feeKsh <= 0) continue;
    const split = splitTradingRevenue(ev.feeKsh);
    if (split.shareholderPoolKsh <= 0) continue;

    const poolId = `divpool-${ev.tradeId}`;
    mainBatch.set(doc(db, 'dividendPools', poolId), {
      id: poolId,
      sourceTradeId: ev.tradeId,
      symbol,
      revenueSource: ev.revenueSource.slice(0, 60),
      totalRevenueKsh: split.totalRevenueKsh,
      platformAllocationKsh: split.platformAllocationKsh,
      shareholderPoolKsh: split.shareholderPoolKsh,
      issuedSharesSnapshot: Math.max(1, issuedSharesSnapshot),
      remainingPoolKsh: split.shareholderPoolKsh,
      claimedPoolKsh: 0,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });

    for (const holder of holders) {
      if (holder.quantity <= 0) continue;
      const alloc = computeShareholderDividend({
        shareholderPoolKsh: split.shareholderPoolKsh,
        sharesOwnedAtPool: holder.quantity,
        issuedSharesSnapshot: Math.max(1, issuedSharesSnapshot),
      });
      if (alloc.entitledAmountKsh <= 0) continue;

      const entId = `${poolId}_${holder.ownerUid}`;
      const entPayload: Record<string, unknown> = {
        id: entId,
        poolId,
        sourceTradeId: ev.tradeId,
        symbol,
        userUid: holder.ownerUid,
        revenueSource: ev.revenueSource.slice(0, 60),
        sharesOwnedAtPool: holder.quantity,
        issuedSharesSnapshot: Math.max(1, issuedSharesSnapshot),
        ownershipPct: alloc.ownershipPct,
        entitledAmountKsh: alloc.entitledAmountKsh,
        claimed: false,
        poolGeneratedAt: generatedIso,
        claimedAt: null,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      };

      if (mainEntitlementCount < maxMainBatchEntitlements) {
        mainBatch.set(doc(db, 'dividendEntitlements', entId), entPayload);
        mainEntitlementCount += 1;
      } else {
        overflow.push({ id: entId, payload: entPayload });
      }
    }
  }

  return overflow;
}

async function commitOverflowDividendEntitlements(
  items: PendingOverflowEntitlement[],
): Promise<void> {
  for (let i = 0; i < items.length; i += 6) {
    const chunk = items.slice(i, i + 6);
    const batch = writeBatch(db);
    for (const item of chunk) {
      batch.set(doc(db, 'dividendEntitlements', item.id), {
        ...item.payload,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
    await batch.commit();
  }
}
