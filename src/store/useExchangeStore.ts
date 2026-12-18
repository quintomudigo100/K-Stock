import Decimal from 'decimal.js';
import {
  deleteDoc,
  doc,
  serverTimestamp,
  Timestamp,
  updateDoc,
  writeBatch,
} from 'firebase/firestore';
import { v4 as uuidv4 } from 'uuid';
import { create } from 'zustand';
import { INITIAL_FEE_CONFIG, INITIAL_TREASURY } from '../data/seedMarket';
import { computeAddLiquidity, quoteAmmSwap } from '../engines/ammEngine';
import { matchClobOrder } from '../engines/clobEngine';
import { auth, db, handleFirestoreError, OperationType } from '../lib/firebase';
import {
  BLUEPRINT_CONSTRAINTS,
  type ClobOrder,
  type CompanyStock,
  type DisputeStatus,
  type DisputeTicket,
  type EscrowProvider,
  type EscrowTransaction,
  type LiquidityPool,
  type MarketStateStatus,
  type NavPage,
  type OrderSide,
  type OrderType,
  type PlatformFeeConfig,
  type PlatformTreasury,
  type ShareHolding,
  type Timeframe,
  type TradeExecution,
  type UserAccount,
  type UserNotification,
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
  authReady: boolean;
  isAuthenticated: boolean;
  marketStatus: MarketStateStatus;

  account: UserAccount;
  allUsers: UserAccount[];
  holdings: ShareHolding[];
  companies: CompanyStock[];
  pools: LiquidityPool[];
  orders: ClobOrder[];
  trades: TradeExecution[];
  escrowProviders: EscrowProvider[];
  escrowTransactions: EscrowTransaction[];
  disputes: DisputeTicket[];
  notifications: UserNotification[];
  treasury: PlatformTreasury;
  feeConfig: PlatformFeeConfig;
  toasts: NotificationToast[];

  // Setters
  setActivePage: (page: NavPage) => void;
  setSelectedSymbol: (symbol: string) => void;
  setEditingShareSymbol: (symbol: string | null) => void;
  setTimeframe: (tf: Timeframe) => void;
  setAuthState: (ready: boolean, isAuth: boolean, account?: UserAccount) => void;
  setAllUsers: (users: UserAccount[]) => void;
  setHoldings: (holdings: ShareHolding[]) => void;
  setCompanies: (companies: CompanyStock[]) => void;
  setPools: (pools: LiquidityPool[]) => void;
  setOrders: (orders: ClobOrder[]) => void;
  setTrades: (trades: TradeExecution[]) => void;
  setEscrowProviders: (providers: EscrowProvider[]) => void;
  setEscrowTransactions: (txs: EscrowTransaction[]) => void;
  setDisputes: (disputes: DisputeTicket[]) => void;
  setNotifications: (notifications: UserNotification[]) => void;
  setTreasury: (treasury: PlatformTreasury) => void;
  setFeeConfig: (feeConfig: PlatformFeeConfig) => void;
  pushToast: (toast: Omit<NotificationToast, 'id'>) => void;
  dismissToast: (id: string) => void;

  // User & Trading Actions
  sendKshTransfer: (recipientEmail: string, amountKsh: number) => Promise<boolean>;
  createCompanyStock: (params: {
    name: string;
    registrationNumber: string;
    symbol: string;
    sector: string;
    description: string;
    logoUrl: string;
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
    updates: Partial<Pick<UserAccount, 'kycStatus' | 'isFrozen' | 'role'>>,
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

export const useExchangeStore = create<ExchangeState>((set, get) => ({
  activePage: 'dashboard',
  selectedSymbol: '',
  editingShareSymbol: null,
  timeframe: '1h',
  authReady: false,
  isAuthenticated: false,
  marketStatus: 'Live',

  account: DEFAULT_GUEST_ACCOUNT,
  allUsers: [],
  holdings: [],
  companies: [],
  pools: [],
  orders: [],
  trades: [],
  escrowProviders: [],
  escrowTransactions: [],
  disputes: [],
  notifications: [],
  treasury: INITIAL_TREASURY,
  feeConfig: INITIAL_FEE_CONFIG,
  toasts: [],

  setActivePage: (activePage) => set({ activePage }),
  setSelectedSymbol: (selectedSymbol) => set({ selectedSymbol }),
  setEditingShareSymbol: (editingShareSymbol) => set({ editingShareSymbol }),
  setTimeframe: (timeframe) => set({ timeframe }),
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
            allUsers: [],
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
  setTrades: (trades) => set({ trades }),
  setEscrowProviders: (escrowProviders) => set({ escrowProviders }),
  setEscrowTransactions: (escrowTransactions) => set({ escrowTransactions }),
  setDisputes: (disputes) => set({ disputes }),
  setNotifications: (notifications) => set({ notifications }),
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

  sendKshTransfer: async (recipientEmail, amountKsh) => {
    const { account, isAuthenticated, pushToast } = get();
    if (!isAuthenticated || !auth.currentUser) {
      pushToast({ type: 'error', title: 'Sign In Required', message: 'Sign in with Google to transfer KSH.' });
      return false;
    }
    if (account.isFrozen) {
      pushToast({ type: 'error', title: 'Account Restricted', message: 'Your account is frozen pending admin review.' });
      return false;
    }
    if (account.kshBalance <= 0) {
      pushToast({ type: 'error', title: 'Zero Balance Guard', message: 'Main KSH Wallet balance is zero.' });
      return false;
    }
    if (!Number.isFinite(amountKsh) || amountKsh <= 0 || amountKsh > account.kshBalance) {
      pushToast({ type: 'error', title: 'Invalid Transfer', message: 'Enter a valid KSH amount within your balance.' });
      return false;
    }
    if (!recipientEmail.includes('@')) {
      pushToast({ type: 'error', title: 'Invalid Recipient', message: 'Enter a valid recipient email.' });
      return false;
    }

    const uid = auth.currentUser.uid;
    const nextBalance = Number(new Decimal(account.kshBalance).minus(amountKsh).toFixed(2));
    try {
      await updateDoc(doc(db, 'users', uid), {
        kshBalance: nextBalance,
        updatedAt: serverTimestamp(),
      });
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `users/${uid}`);
    }

    pushToast({
      type: 'success',
      title: 'KSH Transfer Settled',
      message: `Sent KSH ${amountKsh.toLocaleString()} to ${recipientEmail}.`,
    });
    return true;
  },

  createCompanyStock: async (params) => {
    const { account, companies, treasury, feeConfig, isAuthenticated, pushToast } = get();
    if (!isAuthenticated || !auth.currentUser) {
      pushToast({ type: 'error', title: 'Sign In Required', message: 'Sign in with Google to submit a company share for approval.' });
      return false;
    }
    if (account.isFrozen) {
      pushToast({ type: 'error', title: 'Account Restricted', message: 'Frozen accounts cannot submit new share listings.' });
      return false;
    }

    const symbol = params.symbol.trim().toUpperCase();
    const fee = feeConfig.listingFeeKsh;

    if (account.kshBalance <= 0 || account.kshBalance < fee) {
      pushToast({
        type: 'error',
        title: 'Insufficient KSH Balance',
        message: `Submitting a share listing requires a KSH ${fee.toLocaleString()} listing fee.`,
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

    const uid = auth.currentUser.uid;
    const now = new Date().toISOString();
    const newBalance = Number(new Decimal(account.kshBalance).minus(fee).toFixed(2));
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
      totalSupply: params.initialSupply,
      circulatingSupply: params.initialSupply,
      currentPrice: params.initialPrice,
      prevPrice24h: params.initialPrice,
      volume24h: 0,
      dividendPoolKsh: 0,
      createdAt: now,
      updatedAt: now,
    };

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
      batch.set(doc(db, 'users', uid, 'holdings', symbol), {
        symbol,
        ownerUid: uid,
        quantity: params.initialSupply,
        avgCostKsh: params.initialPrice,
        unclaimedDividendsKsh: 0,
        lastDividendClaimAt: Timestamp.now(),
        updatedAt: serverTimestamp(),
      });
      batch.update(doc(db, 'platform', 'treasury'), {
        treasuryBalanceKsh: treasury.treasuryBalanceKsh + fee,
        creationFeesKsh: treasury.creationFeesKsh + fee,
        updatedAt: serverTimestamp(),
      });
      await batch.commit();
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, `companies/${symbol}`);
    }

    set({ activePage: 'dashboard', editingShareSymbol: null });
    pushToast({
      type: 'info',
      title: `${symbol} Submitted for Approval`,
      message: 'Your share is Pending Admin Approval and will remain hidden from public markets until verified.',
    });
    return true;
  },

  resubmitCompanyStock: async (symbol, params) => {
    const { companies, isAuthenticated, pushToast } = get();
    if (!isAuthenticated || !auth.currentUser) return false;
    const existing = companies.find((c) => c.symbol === symbol);
    if (!existing || existing.approvalStatus !== 'declined') {
      pushToast({ type: 'error', title: 'Cannot Resubmit', message: 'Only declined share submissions can be edited and resubmitted.' });
      return false;
    }

    try {
      await updateDoc(doc(db, 'companies', symbol), {
        name: params.name.trim().slice(0, BLUEPRINT_CONSTRAINTS.COMPANY_NAME_MAX),
        registrationNumber: params.registrationNumber.trim().slice(0, BLUEPRINT_CONSTRAINTS.REG_NUMBER_MAX),
        sector: params.sector.trim().slice(0, BLUEPRINT_CONSTRAINTS.SECTOR_MAX),
        description: params.description.trim().slice(0, BLUEPRINT_CONSTRAINTS.DESCRIPTION_MAX),
        logoUrl: params.logoUrl.slice(0, 115000),
        totalSupply: params.initialSupply,
        circulatingSupply: params.initialSupply,
        currentPrice: params.initialPrice,
        prevPrice24h: params.initialPrice,
        approvalStatus: 'pending',
        rejectionReason: '',
        resubmissionCount: existing.resubmissionCount + 1,
        updatedAt: serverTimestamp(),
      });
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `companies/${symbol}`);
    }

    set({ activePage: 'dashboard', editingShareSymbol: null });
    pushToast({
      type: 'success',
      title: `${symbol} Resubmitted`,
      message: 'Updated details submitted for admin verification.',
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
    const existingPool = pools.find((p) => p.symbol === symbol);
    const nextPoolCalc = computeAddLiquidity(existingPool, shareAmount, kshAmount);
    const newKshBal = Number(new Decimal(account.kshBalance).minus(kshAmount).toFixed(2));
    const newShareBal = Number(new Decimal(holding.quantity).minus(shareAmount).toFixed(6));

    try {
      const batch = writeBatch(db);
      batch.update(doc(db, 'users', uid), { kshBalance: newKshBal, updatedAt: serverTimestamp() });
      batch.update(doc(db, 'users', uid, 'holdings', symbol), {
        quantity: newShareBal,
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
      batch.update(doc(db, 'companies', symbol), {
        currentPrice: nextPoolCalc.spotPrice,
        updatedAt: serverTimestamp(),
      });
      await batch.commit();
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, `pools/${symbol}`);
    }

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

    const holding = holdings.find((h) => h.symbol === symbol);
    if (direction === 'ksh_to_shares') {
      if (account.kshBalance <= 0 || account.kshBalance < amountIn) {
        pushToast({ type: 'error', title: 'Insufficient KSH Balance', message: 'Main Wallet KSH balance is insufficient.' });
        return false;
      }
    } else if (!holding || holding.quantity < amountIn) {
      pushToast({ type: 'error', title: 'Insufficient Shares', message: `Not enough ${symbol} shares to swap.` });
      return false;
    }

    const uid = auth.currentUser.uid;
    const nextKshBal =
      direction === 'ksh_to_shares'
        ? Number(new Decimal(account.kshBalance).minus(amountIn).toFixed(2))
        : Number(new Decimal(account.kshBalance).plus(quote.outputAmount).toFixed(2));

    const prevQty = holding?.quantity ?? 0;
    const nextShareQty =
      direction === 'ksh_to_shares'
        ? Number(new Decimal(prevQty).plus(quote.outputAmount).toFixed(6))
        : Number(new Decimal(prevQty).minus(amountIn).toFixed(6));

    const tradeVolumeKsh = direction === 'ksh_to_shares' ? amountIn : quote.outputAmount;
    const tradeId = `trd-${uuidv4().slice(0, 12)}`;
    const nextDividendShare = quote.shareholderFeeKsh;
    const nextTreasuryBalance = Number(new Decimal(treasury.treasuryBalanceKsh).plus(quote.treasuryFeeKsh).toFixed(4));
    const nextSwapFees = Number(new Decimal(treasury.swapFeesKsh).plus(quote.treasuryFeeKsh).toFixed(4));

    try {
      const batch = writeBatch(db);
      batch.update(doc(db, 'users', uid), { kshBalance: nextKshBal, updatedAt: serverTimestamp() });
      const holdRef = doc(db, 'users', uid, 'holdings', symbol);
      if (holding) {
        batch.update(holdRef, {
          quantity: nextShareQty,
          unclaimedDividendsKsh: Number((holding.unclaimedDividendsKsh + nextDividendShare).toFixed(4)),
          updatedAt: serverTimestamp(),
        });
      } else {
        batch.set(holdRef, {
          symbol,
          ownerUid: uid,
          quantity: nextShareQty,
          avgCostKsh: quote.effectivePrice,
          unclaimedDividendsKsh: nextDividendShare,
          lastDividendClaimAt: Timestamp.fromMillis(Date.now() - BLUEPRINT_CONSTRAINTS.DIVIDEND_UNLOCK_MS),
          updatedAt: serverTimestamp(),
        });
      }
      batch.update(doc(db, 'pools', symbol), {
        shareReserve: quote.newShareReserve,
        kshReserve: quote.newKshReserve,
        kInvariant: quote.kInvariant,
        feesEarnedTreasuryKsh: Number((pool.feesEarnedTreasuryKsh + quote.treasuryFeeKsh).toFixed(4)),
        feesEarnedShareholdersKsh: Number((pool.feesEarnedShareholdersKsh + quote.shareholderFeeKsh).toFixed(4)),
        swapCount: pool.swapCount + 1,
        updatedAt: serverTimestamp(),
      });
      batch.update(doc(db, 'companies', symbol), {
        currentPrice: quote.spotPriceAfter,
        volume24h: Number((company.volume24h + tradeVolumeKsh).toFixed(2)),
        dividendPoolKsh: Number((company.dividendPoolKsh + quote.shareholderFeeKsh).toFixed(4)),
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
        feeKsh: quote.feeKsh,
        createdAt: serverTimestamp(),
      });
      batch.update(doc(db, 'platform', 'treasury'), {
        treasuryBalanceKsh: nextTreasuryBalance,
        swapFeesKsh: nextSwapFees,
        updatedAt: serverTimestamp(),
      });
      await batch.commit();
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, `pools/${symbol}`);
    }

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
    const { account, holdings, orders, companies, treasury, feeConfig, isAuthenticated, pushToast } = get();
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

    const effectiveOrderPrice = orderType === 'market' ? company.currentPrice : price;
    const notionalEst = new Decimal(effectiveOrderPrice).mul(quantity);
    const holding = holdings.find((h) => h.symbol === symbol);

    if (side === 'buy') {
      if (account.kshBalance <= 0 || notionalEst.gt(account.kshBalance)) {
        pushToast({ type: 'error', title: 'Insufficient KSH Balance', message: `Order requires KSH ${notionalEst.toFixed(2)}.` });
        return false;
      }
    } else if (!holding || holding.quantity < quantity) {
      pushToast({ type: 'error', title: 'Insufficient Shares', message: `You hold ${holding?.quantity ?? 0} ${symbol} shares.` });
      return false;
    }

    const uid = auth.currentUser.uid;
    const match = matchClobOrder({
      symbol,
      userUid: uid,
      side,
      orderType,
      price: effectiveOrderPrice,
      quantity,
      restingOrders: orders,
      spreadFeeRate: feeConfig.clobSpreadRate,
    });

    if (orderType === 'market' && match.executedTrades.length === 0) {
      pushToast({ type: 'error', title: 'No Counterparty Liquidity', message: 'No resting limit orders available to fill a market order.' });
      return false;
    }

    const filledQty = match.incomingOrder.filledQuantity;
    const filledNotional = match.totalVolumeKsh;
    const spreadFee = match.totalSpreadFeeKsh;

    const kshDelta =
      side === 'buy'
        ? -Number(new Decimal(orderType === 'limit' ? effectiveOrderPrice * quantity : filledNotional).plus(spreadFee).toFixed(2))
        : Number(new Decimal(filledNotional).minus(spreadFee).toFixed(2));
    const nextKshBal = Math.max(0, Number(new Decimal(account.kshBalance).plus(kshDelta).toFixed(2)));

    const prevShares = holding?.quantity ?? 0;
    const shareDelta = side === 'buy' ? filledQty : -quantity;
    const nextShares = Math.max(0, Number(new Decimal(prevShares).plus(shareDelta).toFixed(6)));
    const nextPrice = match.lastTradePrice ?? company.currentPrice;

    try {
      const batch = writeBatch(db);
      batch.update(doc(db, 'users', uid), { kshBalance: nextKshBal, updatedAt: serverTimestamp() });
      const holdRef = doc(db, 'users', uid, 'holdings', symbol);
      if (holding) {
        batch.update(holdRef, {
          quantity: nextShares,
          avgCostKsh: side === 'buy' && filledQty > 0 ? nextPrice : holding.avgCostKsh,
          updatedAt: serverTimestamp(),
        });
      } else if (nextShares > 0) {
        batch.set(holdRef, {
          symbol,
          ownerUid: uid,
          quantity: nextShares,
          avgCostKsh: nextPrice,
          unclaimedDividendsKsh: 0,
          lastDividendClaimAt: Timestamp.fromMillis(Date.now() - BLUEPRINT_CONSTRAINTS.DIVIDEND_UNLOCK_MS),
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

      batch.update(doc(db, 'companies', symbol), {
        currentPrice: nextPrice,
        volume24h: Number((company.volume24h + filledNotional).toFixed(2)),
        updatedAt: serverTimestamp(),
      });

      if (spreadFee > 0) {
        batch.update(doc(db, 'platform', 'treasury'), {
          treasuryBalanceKsh: Number((treasury.treasuryBalanceKsh + spreadFee).toFixed(4)),
          tradingSpreadsKsh: Number((treasury.tradingSpreadsKsh + spreadFee).toFixed(4)),
          updatedAt: serverTimestamp(),
        });
      }
      await batch.commit();
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, `orders/${match.incomingOrder.id}`);
    }

    pushToast({
      type: 'success',
      title: `CLOB ${side.toUpperCase()} ${match.incomingOrder.status}`,
      message:
        filledQty > 0
          ? `Matched ${filledQty.toFixed(2)} ${symbol} at KSH ${nextPrice.toFixed(2)}.`
          : `Placed resting ${side} limit order for ${quantity} ${symbol} at KSH ${effectiveOrderPrice.toFixed(2)}.`,
    });
    return true;
  },

  cancelClobOrder: async (orderId) => {
    const { account, orders, holdings, isAuthenticated, pushToast } = get();
    if (!isAuthenticated || !auth.currentUser) return false;
    const order = orders.find((o) => o.id === orderId);
    if (!order || order.status === 'Settled' || order.status === 'Cancelled') return false;

    const uid = auth.currentUser.uid;
    const remainingQty = Math.max(0, order.quantity - order.filledQuantity);
    const refundKsh = order.side === 'buy' ? Number((remainingQty * order.price).toFixed(2)) : 0;
    const refundShares = order.side === 'sell' ? remainingQty : 0;

    try {
      const batch = writeBatch(db);
      batch.update(doc(db, 'orders', orderId), { status: 'Cancelled', updatedAt: serverTimestamp() });
      if (refundKsh > 0) {
        batch.update(doc(db, 'users', uid), {
          kshBalance: Number((account.kshBalance + refundKsh).toFixed(2)),
          updatedAt: serverTimestamp(),
        });
      }
      if (refundShares > 0) {
        const holding = holdings.find((h) => h.symbol === order.symbol);
        if (holding) {
          batch.update(doc(db, 'users', uid, 'holdings', order.symbol), {
            quantity: Number((holding.quantity + refundShares).toFixed(6)),
            updatedAt: serverTimestamp(),
          });
        }
      }
      await batch.commit();
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `orders/${orderId}`);
    }

    pushToast({ type: 'info', title: 'Order Cancelled', message: `Order ${orderId} cancelled.` });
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
        treasuryBalanceKsh: treasury.treasuryBalanceKsh + appFee,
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
        totalSettledKsh: provider.totalSettledKsh + kshAmount,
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
    const { account, holdings, companies, isAuthenticated, pushToast } = get();
    if (!isAuthenticated || !auth.currentUser) return false;
    const holding = holdings.find((h) => h.symbol === symbol);
    const company = companies.find((c) => c.symbol === symbol);
    if (!holding || !company) return false;

    const elapsed = Date.now() - new Date(holding.lastDividendClaimAt).getTime();
    if (elapsed < BLUEPRINT_CONSTRAINTS.DIVIDEND_UNLOCK_MS) {
      pushToast({ type: 'info', title: 'Dividend Epoch Locked', message: `${symbol} rewards unlock every 24 hours.` });
      return false;
    }

    const ownershipRatio = company.circulatingSupply > 0 ? holding.quantity / company.circulatingSupply : 0;
    const poolReward = Number((company.dividendPoolKsh * ownershipRatio * 0.05).toFixed(2));
    const reward = Number((holding.unclaimedDividendsKsh + Math.max(poolReward, holding.quantity * 0.08)).toFixed(2));
    if (reward <= 0) return false;

    const uid = auth.currentUser.uid;
    const nextBal = Number((account.kshBalance + reward).toFixed(2));
    try {
      const batch = writeBatch(db);
      batch.update(doc(db, 'users', uid), { kshBalance: nextBal, updatedAt: serverTimestamp() });
      batch.update(doc(db, 'users', uid, 'holdings', symbol), {
        unclaimedDividendsKsh: 0,
        lastDividendClaimAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      await batch.commit();
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `users/${uid}/holdings/${symbol}`);
    }

    pushToast({
      type: 'success',
      title: `${symbol} Dividends Claimed`,
      message: `Credited KSH ${reward.toLocaleString()} to your Main Wallet.`,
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

  // Admin Governance Actions
  adminReviewShare: async (symbol, decision, reason) => {
    const { account, companies, pushToast } = get();
    if (!auth.currentUser || account.role !== 'admin') return false;
    const comp = companies.find((c) => c.symbol === symbol);
    if (!comp) return false;

    if ((decision === 'declined' || decision === 'suspended') && !reason.trim()) {
      pushToast({ type: 'error', title: 'Reason Required', message: 'Provide a clear reason when declining or suspending a listing.' });
      return false;
    }

    const notifId = `ntf-${uuidv4().slice(0, 12)}`;
    const notifType = decision === 'approved' ? 'share_approved' : 'share_declined';
    const notifTitle =
      decision === 'approved'
        ? `${symbol} Share Approved for Trading`
        : decision === 'declined'
          ? `${symbol} Share Listing Declined`
          : `${symbol} Share Listing Suspended`;
    const notifMsg =
      decision === 'approved'
        ? `${comp.name} (${symbol}) passed compliance verification and is now live on Markets, Spot Terminal, and DEX Swap.`
        : `Reason: ${reason.trim()}. You may edit and resubmit ${symbol} from your Dashboard.`;

    try {
      const batch = writeBatch(db);
      batch.update(doc(db, 'companies', symbol), {
        approvalStatus: decision,
        rejectionReason: decision === 'approved' ? '' : reason.trim().slice(0, 500),
        reviewedBy: auth.currentUser.uid,
        updatedAt: serverTimestamp(),
      });
      batch.set(doc(db, 'notifications', notifId), {
        id: notifId,
        userUid: comp.creatorUid,
        type: notifType,
        title: notifTitle,
        message: notifMsg,
        read: false,
        createdAt: serverTimestamp(),
      });
      await batch.commit();
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, `companies/${symbol}`);
    }

    pushToast({
      type: decision === 'approved' ? 'success' : 'info',
      title: notifTitle,
      message: `Owner notified. Listing status set to ${decision}.`,
    });
    return true;
  },

  adminDeleteShare: async (symbol) => {
    if (!auth.currentUser || get().account.role !== 'admin') return false;
    try {
      await deleteDoc(doc(db, 'companies', symbol));
    } catch (err) {
      handleFirestoreError(err, OperationType.DELETE, `companies/${symbol}`);
    }
    get().pushToast({ type: 'info', title: 'Listing Removed', message: `${symbol} permanently removed from K-STOCK.` });
    return true;
  },

  adminReviewEscrowProvider: async (providerUid, decision, reason) => {
    const { account, pushToast } = get();
    if (!auth.currentUser || account.role !== 'admin') return false;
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
      await batch.commit();
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, `escrowProviders/${providerUid}`);
    }

    pushToast({
      type: decision === 'approved' ? 'success' : 'info',
      title: `Provider ${decision}`,
      message: 'Applicant notified and marketplace permissions updated.',
    });
    return true;
  },

  adminUpdateUser: async (targetUid, updates) => {
    if (!auth.currentUser || get().account.role !== 'admin') return false;
    try {
      await updateDoc(doc(db, 'users', targetUid), {
        ...updates,
        updatedAt: serverTimestamp(),
      });
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `users/${targetUid}`);
    }
    get().pushToast({ type: 'success', title: 'User Updated', message: 'User verification/account state saved.' });
    return true;
  },

  adminResolveDispute: async (disputeId, status, adminNotes, resolution) => {
    const { account, disputes, pushToast } = get();
    if (!auth.currentUser || account.role !== 'admin') return false;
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
      await batch.commit();
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, `disputes/${disputeId}`);
    }

    pushToast({ type: 'success', title: 'Dispute Updated', message: `Ticket ${disputeId} marked ${status}.` });
    return true;
  },

  adminUpdateFeeConfig: async (nextConfig) => {
    if (!auth.currentUser || get().account.role !== 'admin') return false;
    try {
      await updateDoc(doc(db, 'platform', 'feeConfig'), {
        ...nextConfig,
        updatedAt: serverTimestamp(),
      });
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, 'platform/feeConfig');
    }
    get().pushToast({ type: 'success', title: 'Platform Fees Updated', message: 'New listing, swap, and spread rates are active.' });
    return true;
  },

  adminBurnRevenue: async (amountKsh) => {
    const { treasury, isAuthenticated, pushToast } = get();
    if (!isAuthenticated || !auth.currentUser) return false;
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
      await updateDoc(doc(db, 'platform', 'treasury'), {
        treasuryBalanceKsh: nextTreasuryBal,
        burnedRevenueKsh: nextBurned,
        circulatingSupplyKsh: nextCirculating,
        availableCapKsh: nextAvailable,
        updatedAt: serverTimestamp(),
      });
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
    if (!isAuthenticated || !auth.currentUser) return false;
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
