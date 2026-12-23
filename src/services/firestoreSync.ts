import Decimal from 'decimal.js';
import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  limit,
  onSnapshot,
  orderBy,
  query,
  runTransaction,
  serverTimestamp,
  setDoc,
  Timestamp,
  updateDoc,
  where,
  writeBatch,
  type Unsubscribe,
} from 'firebase/firestore';
import type { User } from 'firebase/auth';
import { tradingEventBus } from '../engines/tradingEventBus';
import { db, handleFirestoreError, OperationType } from '../lib/firebase';
import {
  INITIAL_FEE_CONFIG,
  INITIAL_TREASURY,
  LEGACY_DEMO_REG_NUMBERS,
  LEGACY_DEMO_SYMBOLS,
} from '../data/seedMarket';
import {
  PRIMARY_ADMIN_EMAIL,
  type AdminAuditLog,
  type ClobOrder,
  type CompanyStock,
  type DisputeTicket,
  type DividendClaimRecord,
  type DividendEntitlement,
  type DividendPoolEvent,
  type EscrowProvider,
  type EscrowTransaction,
  type LiquidityPool,
  type OrderBookRecord,
  type PlatformFeeConfig,
  type PlatformTreasury,
  type ShareHolding,
  type SharePosition,
  type TradeExecution,
  type UserAccount,
  type UserNotification,
  type WalletTransfer,
} from '../types/exchange';
import {
  assertExistingAccountProtected,
  buildNewUserWalletSeed,
  buildWalletInitAuditDetails,
  INITIAL_NEW_ACCOUNT_KSH_BALANCE,
  WALLET_INIT_AUDIT_LOG_ID,
} from '../utils/walletInitPolicy';

function tsToIso(val: unknown): string {
  if (val instanceof Timestamp) return val.toDate().toISOString();
  if (typeof val === 'string') return val;
  return new Date().toISOString();
}

export async function bootstrapUserAndExchange(firebaseUser: User): Promise<UserAccount> {
  const uid = firebaseUser.uid;
  const userRef = doc(db, 'users', uid);

  let userSnap;
  try {
    userSnap = await getDoc(userRef);
  } catch (err) {
    handleFirestoreError(err, OperationType.GET, `users/${uid}`);
  }

  const isSuperAdminEmail =
    firebaseUser.email?.toLowerCase() === PRIMARY_ADMIN_EMAIL && firebaseUser.emailVerified;

  let isManualAdmin = false;
  if (!isSuperAdminEmail && firebaseUser.emailVerified) {
    try {
      const adminSnap = await getDoc(doc(db, 'admins', uid));
      isManualAdmin = adminSnap.exists();
    } catch {
      isManualAdmin = false;
    }
  }

  const effectiveIsAdmin = isSuperAdminEmail || isManualAdmin;

  if (!userSnap.exists()) {
    const newAccount = buildNewUserWalletSeed({
      uid,
      displayName: firebaseUser.displayName || firebaseUser.email?.split('@')[0] || 'Kenya Trader',
      email: firebaseUser.email || 'trader@kstock.co.ke',
      role: effectiveIsAdmin ? 'admin' : 'trader',
      kycStatus: firebaseUser.emailVerified ? 'verified' : 'pending',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    try {
      await setDoc(userRef, newAccount);
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, `users/${uid}`);
    }
  } else {
    // Backfill legacy user docs missing kycStatus/isFrozen or ensure super admin role is synced.
    // Safeguard: NEVER modify or reset kshBalance for existing accounts.
    const existingData = userSnap.data();
    const needsBackfill =
      existingData.kycStatus === undefined ||
      existingData.isFrozen === undefined ||
      (isSuperAdminEmail && existingData.role !== 'admin');

    if (needsBackfill) {
      const backfillPayload: Record<string, unknown> = {
        kycStatus: existingData.kycStatus ?? (firebaseUser.emailVerified ? 'verified' : 'pending'),
        isFrozen: existingData.isFrozen ?? false,
        updatedAt: serverTimestamp(),
      };
      if (isSuperAdminEmail && existingData.role !== 'admin') {
        backfillPayload.role = 'admin';
      }
      assertExistingAccountProtected(true, backfillPayload);
      try {
        await updateDoc(userRef, backfillPayload);
      } catch (err) {
        console.warn('User profile backfill notice:', err);
      }
    }
  }

  // Record system wallet initialization change once in immutable adminAuditLogs
  if (effectiveIsAdmin && firebaseUser.emailVerified) {
    try {
      const policyLogRef = doc(db, 'adminAuditLogs', WALLET_INIT_AUDIT_LOG_ID);
      const policyLogSnap = await getDoc(policyLogRef);
      if (!policyLogSnap.exists()) {
        await setDoc(policyLogRef, {
          id: WALLET_INIT_AUDIT_LOG_ID,
          adminUid: uid,
          adminEmail: (firebaseUser.email || PRIMARY_ADMIN_EMAIL).slice(0, 160),
          action: 'WALLET_DEFAULT_INIT_UPDATED',
          targetType: 'platform',
          targetId: 'users-default-wallet',
          details: buildWalletInitAuditDetails(),
          createdAt: serverTimestamp(),
        });
      }
    } catch (err) {
      console.warn('Wallet policy audit log notice:', err);
    }
  }

  // Ensure global platform treasury & fee configuration exist (NO demo shares seeded)
  const treasuryRef = doc(db, 'platform', 'treasury');
  let treasurySnap;
  try {
    treasurySnap = await getDoc(treasuryRef);
  } catch (err) {
    handleFirestoreError(err, OperationType.GET, 'platform/treasury');
  }

  if (!treasurySnap.exists()) {
    try {
      const batch = writeBatch(db);
      batch.set(treasuryRef, {
        ...INITIAL_TREASURY,
        updatedAt: serverTimestamp(),
      });
      if (effectiveIsAdmin) {
        batch.set(doc(db, 'platform', 'feeConfig'), {
          ...INITIAL_FEE_CONFIG,
          updatedAt: serverTimestamp(),
        });
      }
      await batch.commit();
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, 'platform/treasury');
    }
  } else if (effectiveIsAdmin) {
    try {
      const feeRef = doc(db, 'platform', 'feeConfig');
      const feeSnap = await getDoc(feeRef);
      if (!feeSnap.exists()) {
        await setDoc(feeRef, { ...INITIAL_FEE_CONFIG, updatedAt: serverTimestamp() });
      }
    } catch (err) {
      console.warn('Fee config check:', err);
    }
  }

  // Purge any legacy demo shares / pools / demo holdings created during initial launch testing
  if (effectiveIsAdmin) {
    try {
      for (const sym of LEGACY_DEMO_SYMBOLS) {
        const compSnap = await getDoc(doc(db, 'companies', sym));
        if (compSnap.exists()) {
          const data = compSnap.data();
          if (LEGACY_DEMO_REG_NUMBERS.has(String(data.registrationNumber ?? ''))) {
            await deleteDoc(doc(db, 'companies', sym));
            const poolSnap = await getDoc(doc(db, 'pools', sym));
            if (poolSnap.exists()) {
              await deleteDoc(doc(db, 'pools', sym));
            }
          }
        }
        const holdSnap = await getDoc(doc(db, 'users', uid, 'holdings', sym));
        if (holdSnap.exists()) {
          const hd = holdSnap.data();
          if (hd.avgCostKsh === 31.4 || hd.avgCostKsh === 62.1) {
            await deleteDoc(doc(db, 'users', uid, 'holdings', sym));
          }
        }
      }
    } catch (err) {
      console.warn('Legacy demo cleanup check:', err);
    }
  }

  // Sync public email-to-UID directory entry (zero private PII)
  const preSnap = await getDoc(userRef);
  const preData = preSnap.data() ?? {};
  const emailLower = String(preData.email ?? firebaseUser.email ?? '').trim().toLowerCase();
  if (emailLower.length >= 3 && firebaseUser.emailVerified) {
    try {
      await setDoc(doc(db, 'userDirectory', emailLower), {
        uid,
        email: emailLower.slice(0, 160),
        displayName: String(preData.displayName ?? firebaseUser.displayName ?? emailLower.split('@')[0] ?? 'Trader').slice(0, 100),
        updatedAt: serverTimestamp(),
      });
    } catch (err) {
      console.warn('User directory sync notice:', err);
    }
  }

  // Claim any incoming P2P wallet transfers that arrived while offline
  if (firebaseUser.emailVerified) {
    try {
      const pendingTransfersSnap = await getDocs(
        query(
          collection(db, 'walletTransfers'),
          where('recipientUid', '==', uid),
          where('status', '==', 'Processing'),
          limit(25),
        ),
      );
      for (const txDoc of pendingTransfersSnap.docs) {
        await claimIncomingWalletTransfer(uid, txDoc.id);
      }
    } catch (err) {
      console.warn('Offline wallet transfer claim notice:', err);
    }
  }

  const finalSnap = await getDoc(userRef);
  const data = finalSnap.data() ?? {};
  return {
    uid,
    displayName: String(data.displayName ?? firebaseUser.displayName ?? 'Trader'),
    email: String(data.email ?? firebaseUser.email ?? ''),
    role: effectiveIsAdmin ? 'admin' : (data.role as 'trader' | 'admin') || 'trader',
    kycStatus: (data.kycStatus as UserAccount['kycStatus']) || 'verified',
    isFrozen: Boolean(data.isFrozen ?? false),
    kshBalance: Number(data.kshBalance ?? INITIAL_NEW_ACCOUNT_KSH_BALANCE),
    starterClaimed: Boolean(data.starterClaimed ?? false),
    createdAt: tsToIso(data.createdAt),
    updatedAt: tsToIso(data.updatedAt),
  };
}

export async function claimIncomingWalletTransfer(
  recipientUid: string,
  transferId: string,
): Promise<{ claimed: boolean; amountKsh: number; senderEmail: string; nextBalance: number }> {
  const transferRef = doc(db, 'walletTransfers', transferId);
  const userRef = doc(db, 'users', recipientUid);

  let result = { claimed: false, amountKsh: 0, senderEmail: '', nextBalance: 0 };

  await runTransaction(db, async (tx) => {
    const transferSnap = await tx.get(transferRef);
    if (!transferSnap.exists()) return;
    const tData = transferSnap.data();
    if (tData.recipientUid !== recipientUid || tData.status !== 'Processing') return;

    const userSnap = await tx.get(userRef);
    if (!userSnap.exists()) return;
    const uData = userSnap.data();

    const amountKsh = Number(tData.amountKsh ?? 0);
    if (!Number.isFinite(amountKsh) || amountKsh <= 0) return;

    const curBal = Number(uData.kshBalance ?? 0);
    const nextBalance = Number(new Decimal(curBal).plus(amountKsh).toFixed(2));

    const userUpdates: Record<string, unknown> = {
      kshBalance: nextBalance,
      updatedAt: serverTimestamp(),
    };
    if (uData.kycStatus === undefined) userUpdates.kycStatus = 'verified';
    if (uData.isFrozen === undefined) userUpdates.isFrozen = false;
    if (uData.starterClaimed === undefined) userUpdates.starterClaimed = false;

    tx.update(userRef, userUpdates);
    tx.update(transferRef, {
      status: 'Completed',
      errorReason: '',
      updatedAt: serverTimestamp(),
    });

    result = {
      claimed: true,
      amountKsh,
      senderEmail: String(tData.senderEmail ?? ''),
      nextBalance,
    };
  });

  if (result.claimed) {
    tradingEventBus.publish(
      'wallet.receiver.credited',
      'KSH',
      `Received +KSH ${result.amountKsh.toLocaleString()} from ${result.senderEmail}`,
      { transferId, recipientUid, amountKsh: result.amountKsh, nextBalance: result.nextBalance },
    );
    tradingEventBus.publish(
      'wallet.transfer.completed',
      'KSH',
      `P2P transfer ${transferId} completed`,
      { transferId, recipientUid, amountKsh: result.amountKsh },
    );
    tradingEventBus.publish(
      'balance.updated',
      'KSH',
      `Main KSH Wallet credited: KSH ${result.nextBalance.toLocaleString()}`,
      { uid: recipientUid, kshBalance: result.nextBalance },
    );
    tradingEventBus.publish(
      'wallet.updated',
      'KSH',
      `Main KSH Wallet synchronized`,
      { uid: recipientUid, kshBalance: result.nextBalance },
    );
  }

  return result;
}

export interface SyncCallbacks {
  onAccount: (account: UserAccount) => void;
  onHoldings: (holdings: ShareHolding[]) => void;
  onCompanies: (companies: CompanyStock[]) => void;
  onPools: (pools: LiquidityPool[]) => void;
  onOrders: (orders: ClobOrder[]) => void;
  onTrades: (trades: TradeExecution[]) => void;
  onEscrowProviders: (providers: EscrowProvider[]) => void;
  onEscrowTxs: (txs: EscrowTransaction[]) => void;
  onDisputes: (disputes: DisputeTicket[]) => void;
  onNotifications: (notifications: UserNotification[]) => void;
  onAllUsers: (users: UserAccount[]) => void;
  onAuditLogs: (logs: AdminAuditLog[]) => void;
  onTreasury: (treasury: PlatformTreasury) => void;
  onFeeConfig: (feeConfig: PlatformFeeConfig) => void;
  onWalletTransfers: (transfers: WalletTransfer[]) => void;
  onOrderBooks: (books: OrderBookRecord[]) => void;
  onSharePositions: (positions: SharePosition[]) => void;
  onDividendPools: (pools: DividendPoolEvent[]) => void;
  onDividendEntitlements: (entitlements: DividendEntitlement[]) => void;
  onDividendClaims: (claims: DividendClaimRecord[]) => void;
}

function mapWalletTransferDoc(d: Record<string, unknown>): WalletTransfer {
  return {
    id: String(d.id),
    senderUid: String(d.senderUid),
    senderEmail: String(d.senderEmail),
    recipientUid: String(d.recipientUid),
    recipientEmail: String(d.recipientEmail),
    amountKsh: Number(d.amountKsh ?? 0),
    status: (d.status as WalletTransfer['status']) || 'Processing',
    idempotencyKey: String(d.idempotencyKey ?? ''),
    errorReason: String(d.errorReason ?? ''),
    createdAt: tsToIso(d.createdAt),
    updatedAt: tsToIso(d.updatedAt),
  };
}

function mapCompanyDoc(d: Record<string, unknown>): CompanyStock {
  const totalSupply = Number(d.totalSupply ?? 0);
  const circulatingSupply = Number(d.circulatingSupply ?? totalSupply);
  const initialSupply = Number(d.initialSupply ?? circulatingSupply);
  const creatorReservedSupply = Number(
    d.creatorReservedSupply ?? Math.max(0, totalSupply - circulatingSupply),
  );
  const currentPrice = Number(d.currentPrice ?? 0);
  const initialPrice = Number(d.initialPrice ?? currentPrice);
  const ammLiquidityAmount = Number(d.ammLiquidityAmount ?? 0);

  return {
    symbol: String(d.symbol),
    name: String(d.name),
    registrationNumber: String(d.registrationNumber),
    sector: String(d.sector),
    description: String(d.description),
    logoUrl: String(d.logoUrl),
    creatorUid: String(d.creatorUid),
    approvalStatus: (d.approvalStatus as CompanyStock['approvalStatus']) || 'pending',
    rejectionReason: String(d.rejectionReason ?? ''),
    reviewedBy: String(d.reviewedBy ?? ''),
    resubmissionCount: Number(d.resubmissionCount ?? 0),
    totalSupply,
    initialSupply,
    circulatingSupply,
    creatorReservedSupply,
    initialPrice,
    ammLiquidityAmount,
    currentPrice,
    prevPrice24h: Number(d.prevPrice24h ?? currentPrice),
    volume24h: Number(d.volume24h ?? 0),
    dividendPoolKsh: Number(d.dividendPoolKsh ?? 0),
    createdAt: tsToIso(d.createdAt),
    updatedAt: tsToIso(d.updatedAt),
  };
}

function mapProviderDoc(d: Record<string, unknown>): EscrowProvider {
  return {
    uid: String(d.uid),
    businessName: String(d.businessName),
    registrationNumber: String(d.registrationNumber ?? 'PVT-PENDING'),
    collateralKsh: Number(d.collateralKsh),
    floatLinkToKshRate: Number(d.floatLinkToKshRate),
    kshToFloatLinkRate: Number(d.kshToFloatLinkRate),
    status: (d.status as EscrowProvider['status']) || 'pending',
    rejectionReason: String(d.rejectionReason ?? ''),
    totalSettledKsh: Number(d.totalSettledKsh ?? 0),
    createdAt: tsToIso(d.createdAt),
    updatedAt: tsToIso(d.updatedAt),
  };
}

export function subscribeExchangeFirestore(
  uid: string,
  isAdminUser: boolean,
  cb: SyncCallbacks,
): Unsubscribe {
  const unsubs: Unsubscribe[] = [];

  // 1. Private user account
  unsubs.push(
    onSnapshot(
      doc(db, 'users', uid),
      (snap) => {
        if (!snap.exists()) return;
        const d = snap.data();
        const isSuper = String(d.email ?? '').toLowerCase() === PRIMARY_ADMIN_EMAIL;
        cb.onAccount({
          uid: d.uid,
          displayName: d.displayName,
          email: d.email,
          role: isSuper || isAdminUser ? 'admin' : d.role,
          kycStatus: d.kycStatus || 'verified',
          isFrozen: Boolean(d.isFrozen ?? false),
          kshBalance: Number(d.kshBalance ?? 0),
          starterClaimed: Boolean(d.starterClaimed),
          createdAt: tsToIso(d.createdAt),
          updatedAt: tsToIso(d.updatedAt),
        });
      },
      (err) => handleFirestoreError(err, OperationType.GET, `users/${uid}`),
    ),
  );

  // 2. Private shareholding wallet (+ lazy sync of non-PII sharePositions for proportional dividends)
  const syncedPosQty = new Map<string, number>();
  unsubs.push(
    onSnapshot(
      query(collection(db, 'users', uid, 'holdings'), where('ownerUid', '==', uid), limit(50)),
      (snap) => {
        const list: ShareHolding[] = snap.docs.map((docSnap) => {
          const d = docSnap.data();
          return {
            symbol: d.symbol,
            ownerUid: d.ownerUid,
            quantity: Number(d.quantity ?? 0),
            lockedCreatorShares:
              typeof d.lockedCreatorShares === 'number' ? Number(d.lockedCreatorShares) : undefined,
            sellableShares:
              typeof d.sellableShares === 'number' ? Number(d.sellableShares) : undefined,
            avgCostKsh: Number(d.avgCostKsh ?? 0),
            unclaimedDividendsKsh: Number(d.unclaimedDividendsKsh ?? 0),
            lastDividendClaimAt: tsToIso(d.lastDividendClaimAt),
            updatedAt: tsToIso(d.updatedAt),
          };
        });
        cb.onHoldings(list);

        // Keep public non-PII sharePositions synced so every existing shareholder is eligible for new trade dividends
        list.forEach((h) => {
          const posId = `${h.symbol}_${uid}`;
          if (syncedPosQty.get(posId) === h.quantity) return;
          syncedPosQty.set(posId, h.quantity);
          void getDoc(doc(db, 'sharePositions', posId))
            .then((posSnap) => {
              const existingQty = posSnap.exists() ? Number(posSnap.data().quantity ?? -1) : -1;
              if (existingQty !== h.quantity && (h.quantity > 0 || posSnap.exists())) {
                return setDoc(doc(db, 'sharePositions', posId), {
                  id: posId,
                  symbol: h.symbol,
                  ownerUid: uid,
                  quantity: h.quantity,
                  updatedAt: serverTimestamp(),
                });
              }
              return undefined;
            })
            .catch((err) => console.warn('Share position sync notice:', err));
        });
      },
      (err) => handleFirestoreError(err, OperationType.LIST, `users/${uid}/holdings`),
    ),
  );

  // 3. Companies (Admin sees all; regular users subscribe to approved + their own submissions)
  if (isAdminUser) {
    unsubs.push(
      onSnapshot(
        query(collection(db, 'companies'), limit(100)),
        (snap) => {
          cb.onCompanies(snap.docs.map((docSnap) => mapCompanyDoc(docSnap.data())));
        },
        (err) => handleFirestoreError(err, OperationType.LIST, 'companies'),
      ),
    );
  } else {
    let approvedList: CompanyStock[] = [];
    let ownList: CompanyStock[] = [];
    const mergeCompanies = () => {
      const map = new Map<string, CompanyStock>();
      approvedList.forEach((c) => map.set(c.symbol, c));
      ownList.forEach((c) => map.set(c.symbol, c));
      cb.onCompanies(Array.from(map.values()));
    };

    unsubs.push(
      onSnapshot(
        query(collection(db, 'companies'), where('approvalStatus', '==', 'approved'), limit(50)),
        (snap) => {
          approvedList = snap.docs.map((docSnap) => mapCompanyDoc(docSnap.data()));
          mergeCompanies();
        },
        (err) => handleFirestoreError(err, OperationType.LIST, 'companies'),
      ),
    );

    unsubs.push(
      onSnapshot(
        query(collection(db, 'companies'), where('creatorUid', '==', uid), limit(30)),
        (snap) => {
          ownList = snap.docs.map((docSnap) => mapCompanyDoc(docSnap.data()));
          mergeCompanies();
        },
        (err) => handleFirestoreError(err, OperationType.LIST, 'companies'),
      ),
    );
  }

  // 4. Liquidity pools
  unsubs.push(
    onSnapshot(
      query(collection(db, 'pools'), where('locked', '==', true), limit(50)),
      (snap) => {
        const list: LiquidityPool[] = snap.docs.map((docSnap) => {
          const d = docSnap.data();
          return {
            symbol: d.symbol,
            creatorUid: d.creatorUid,
            shareReserve: Number(d.shareReserve),
            kshReserve: Number(d.kshReserve),
            kInvariant: Number(d.kInvariant),
            totalLiquidityAddedKsh: Number(d.totalLiquidityAddedKsh),
            feesEarnedTreasuryKsh: Number(d.feesEarnedTreasuryKsh),
            feesEarnedShareholdersKsh: Number(d.feesEarnedShareholdersKsh),
            swapCount: Number(d.swapCount),
            locked: Boolean(d.locked),
            createdAt: tsToIso(d.createdAt),
            updatedAt: tsToIso(d.updatedAt),
          };
        });
        cb.onPools(list);
      },
      (err) => handleFirestoreError(err, OperationType.LIST, 'pools'),
    ),
  );

  // 5. CLOB Orders (Admin sees up to 100 across all states; traders see Open/Partially Filled)
  const ordersQuery = isAdminUser
    ? query(collection(db, 'orders'), limit(100))
    : query(collection(db, 'orders'), where('status', 'in', ['Open', 'Partially Filled']), limit(100));

  unsubs.push(
    onSnapshot(
      ordersQuery,
      (snap) => {
        const liveOrders: ClobOrder[] = snap.docs.map((docSnap) => {
          const d = docSnap.data();
          return {
            id: d.id,
            symbol: d.symbol,
            userUid: d.userUid,
            side: d.side,
            orderType: d.orderType,
            price: Number(d.price),
            quantity: Number(d.quantity),
            filledQuantity: Number(d.filledQuantity),
            status: d.status,
            createdAt: tsToIso(d.createdAt),
            updatedAt: tsToIso(d.updatedAt),
          };
        });
        cb.onOrders(liveOrders);
      },
      (err) => handleFirestoreError(err, OperationType.LIST, 'orders'),
    ),
  );

  // 6. Recent Trades
  unsubs.push(
    onSnapshot(
      query(collection(db, 'trades'), where('totalKsh', '>', 0), orderBy('totalKsh'), limit(100)),
      (snap) => {
        const liveTrades: TradeExecution[] = snap.docs
          .map((docSnap) => {
            const d = docSnap.data();
            return {
              id: d.id,
              symbol: d.symbol,
              buyerUid: d.buyerUid,
              sellerUid: d.sellerUid,
              executionType: d.executionType,
              side: d.side,
              price: Number(d.price),
              quantity: Number(d.quantity),
              totalKsh: Number(d.totalKsh),
              feeKsh: Number(d.feeKsh),
              createdAt: tsToIso(d.createdAt),
            };
          })
          .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
        cb.onTrades(liveTrades);
      },
      (err) => handleFirestoreError(err, OperationType.LIST, 'trades'),
    ),
  );

  // 7. Escrow Providers (Admin sees all; users see approved + their own application)
  if (isAdminUser) {
    unsubs.push(
      onSnapshot(
        query(collection(db, 'escrowProviders'), limit(50)),
        (snap) => {
          cb.onEscrowProviders(snap.docs.map((docSnap) => mapProviderDoc(docSnap.data())));
        },
        (err) => handleFirestoreError(err, OperationType.LIST, 'escrowProviders'),
      ),
    );
  } else {
    let approvedProvs: EscrowProvider[] = [];
    let ownProv: EscrowProvider[] = [];
    const mergeProvs = () => {
      const map = new Map<string, EscrowProvider>();
      approvedProvs.forEach((p) => map.set(p.uid, p));
      ownProv.forEach((p) => map.set(p.uid, p));
      cb.onEscrowProviders(Array.from(map.values()));
    };

    unsubs.push(
      onSnapshot(
        query(collection(db, 'escrowProviders'), where('status', '==', 'approved'), limit(30)),
        (snap) => {
          approvedProvs = snap.docs.map((docSnap) => mapProviderDoc(docSnap.data()));
          mergeProvs();
        },
        (err) => handleFirestoreError(err, OperationType.LIST, 'escrowProviders'),
      ),
    );

    unsubs.push(
      onSnapshot(
        query(collection(db, 'escrowProviders'), where('uid', '==', uid), limit(1)),
        (snap) => {
          ownProv = snap.docs.map((docSnap) => mapProviderDoc(docSnap.data()));
          mergeProvs();
        },
        (err) => handleFirestoreError(err, OperationType.LIST, 'escrowProviders'),
      ),
    );
  }

  // 8. Escrow Transactions
  const escrowTxQuery = isAdminUser
    ? query(collection(db, 'escrowTransactions'), limit(80))
    : query(collection(db, 'escrowTransactions'), where('userUid', '==', uid), limit(30));

  unsubs.push(
    onSnapshot(
      escrowTxQuery,
      (snap) => {
        const txs: EscrowTransaction[] = snap.docs
          .map((docSnap) => {
            const d = docSnap.data();
            return {
              id: d.id,
              userUid: d.userUid,
              providerUid: d.providerUid,
              direction: d.direction,
              floatLinkAmount: Number(d.floatLinkAmount),
              kshAmount: Number(d.kshAmount),
              rateApplied: Number(d.rateApplied),
              status: d.status,
              createdAt: tsToIso(d.createdAt),
              updatedAt: tsToIso(d.updatedAt),
            };
          })
          .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
        cb.onEscrowTxs(txs);
      },
      (err) => handleFirestoreError(err, OperationType.LIST, 'escrowTransactions'),
    ),
  );

  // 9. Disputes
  const disputeQuery = isAdminUser
    ? query(collection(db, 'disputes'), limit(60))
    : query(collection(db, 'disputes'), where('userUid', '==', uid), limit(30));

  unsubs.push(
    onSnapshot(
      disputeQuery,
      (snap) => {
        const list: DisputeTicket[] = snap.docs
          .map((docSnap) => {
            const d = docSnap.data();
            return {
              id: d.id,
              userUid: d.userUid,
              userEmail: d.userEmail,
              category: d.category,
              referenceId: d.referenceId ?? '',
              subject: d.subject,
              description: d.description,
              status: d.status,
              adminNotes: d.adminNotes ?? '',
              resolution: d.resolution ?? '',
              createdAt: tsToIso(d.createdAt),
              updatedAt: tsToIso(d.updatedAt),
            };
          })
          .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
        cb.onDisputes(list);
      },
      (err) => handleFirestoreError(err, OperationType.LIST, 'disputes'),
    ),
  );

  // 10. Notifications for current user
  unsubs.push(
    onSnapshot(
      query(collection(db, 'notifications'), where('userUid', '==', uid), limit(30)),
      (snap) => {
        const list: UserNotification[] = snap.docs
          .map((docSnap) => {
            const d = docSnap.data();
            return {
              id: d.id,
              userUid: d.userUid,
              type: d.type,
              title: d.title,
              message: d.message,
              read: Boolean(d.read),
              createdAt: tsToIso(d.createdAt),
            };
          })
          .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
        cb.onNotifications(list);
      },
      (err) => handleFirestoreError(err, OperationType.LIST, 'notifications'),
    ),
  );

  // 11. Registered Users & Security Audit Logs (Admin only)
  const backfilledDirEmails = new Set<string>();
  if (isAdminUser) {
    unsubs.push(
      onSnapshot(
        query(collection(db, 'users'), limit(100)),
        (snap) => {
          const usersList: UserAccount[] = snap.docs.map((docSnap) => {
            const d = docSnap.data();
            const emailLower = String(d.email ?? '').trim().toLowerCase();
            if (emailLower.length >= 3 && !backfilledDirEmails.has(emailLower)) {
              backfilledDirEmails.add(emailLower);
              void getDoc(doc(db, 'userDirectory', emailLower))
                .then((dirSnap) => {
                  if (!dirSnap.exists()) {
                    return setDoc(doc(db, 'userDirectory', emailLower), {
                      uid: String(d.uid),
                      email: emailLower.slice(0, 160),
                      displayName: String(d.displayName || emailLower.split('@')[0] || 'Trader').slice(0, 100),
                      updatedAt: serverTimestamp(),
                    });
                  }
                  return undefined;
                })
                .catch((err) => console.warn('Directory backfill notice:', err));
            }
            return {
              uid: d.uid,
              displayName: d.displayName,
              email: d.email,
              role: emailLower === PRIMARY_ADMIN_EMAIL ? 'admin' : d.role,
              kycStatus: d.kycStatus || 'verified',
              isFrozen: Boolean(d.isFrozen ?? false),
              kshBalance: Number(d.kshBalance ?? 0),
              starterClaimed: Boolean(d.starterClaimed),
              createdAt: tsToIso(d.createdAt),
              updatedAt: tsToIso(d.updatedAt),
            };
          });
          cb.onAllUsers(usersList);
        },
        (err) => handleFirestoreError(err, OperationType.LIST, 'users'),
      ),
    );

    unsubs.push(
      onSnapshot(
        query(collection(db, 'adminAuditLogs'), limit(100)),
        (snap) => {
          const logs: AdminAuditLog[] = snap.docs
            .map((docSnap) => {
              const d = docSnap.data();
              return {
                id: d.id,
                adminUid: d.adminUid,
                adminEmail: d.adminEmail,
                action: d.action,
                targetType: d.targetType,
                targetId: d.targetId,
                details: d.details,
                createdAt: tsToIso(d.createdAt),
              };
            })
            .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
          cb.onAuditLogs(logs);
        },
        (err) => handleFirestoreError(err, OperationType.LIST, 'adminAuditLogs'),
      ),
    );
  }

  // 12. Global Platform Treasury & KSH 10T Supply Cap
  unsubs.push(
    onSnapshot(
      doc(db, 'platform', 'treasury'),
      (snap) => {
        if (!snap.exists()) return;
        const d = snap.data();
        cb.onTreasury({
          maxCapKsh: Number(d.maxCapKsh),
          availableCapKsh: Number(d.availableCapKsh),
          circulatingSupplyKsh: Number(d.circulatingSupplyKsh),
          burnedRevenueKsh: Number(d.burnedRevenueKsh),
          treasuryBalanceKsh: Number(d.treasuryBalanceKsh),
          creationFeesKsh: Number(d.creationFeesKsh),
          swapFeesKsh: Number(d.swapFeesKsh),
          tradingSpreadsKsh: Number(d.tradingSpreadsKsh),
          updatedAt: tsToIso(d.updatedAt),
        });
      },
      (err) => handleFirestoreError(err, OperationType.GET, 'platform/treasury'),
    ),
  );

  // 13. Platform Fee Config
  unsubs.push(
    onSnapshot(
      doc(db, 'platform', 'feeConfig'),
      (snap) => {
        if (!snap.exists()) return;
        const d = snap.data();
        cb.onFeeConfig({
          listingFeeKsh: Number(d.listingFeeKsh ?? INITIAL_FEE_CONFIG.listingFeeKsh),
          swapFeeRate: Number(d.swapFeeRate ?? INITIAL_FEE_CONFIG.swapFeeRate),
          clobSpreadRate: Number(d.clobSpreadRate ?? INITIAL_FEE_CONFIG.clobSpreadRate),
          escrowApplicationFeeKsh: Number(d.escrowApplicationFeeKsh ?? INITIAL_FEE_CONFIG.escrowApplicationFeeKsh),
          updatedAt: tsToIso(d.updatedAt),
        });
      },
      (err) => handleFirestoreError(err, OperationType.GET, 'platform/feeConfig'),
    ),
  );

  // 14. Real-time Counterparty Limit Order Settlement Claimer
  const claimingIds = new Set<string>();
  unsubs.push(
    onSnapshot(
      query(
        collection(db, 'pendingSettlements'),
        where('recipientUid', '==', uid),
        where('claimed', '==', false),
        limit(20),
      ),
      (snap) => {
        snap.docs.forEach(async (docSnap) => {
          const settlementId = docSnap.id;
          if (claimingIds.has(settlementId)) return;
          claimingIds.add(settlementId);
          const s = docSnap.data();
          try {
            const symbol = String(s.symbol);
            const creditKsh = Number(s.creditKsh ?? 0);
            const creditShares = Number(s.creditShares ?? 0);
            const execPrice = Number(s.execPrice ?? 0);

            const batch = writeBatch(db);
            const userSnap = await getDoc(doc(db, 'users', uid));
            if (userSnap.exists() && creditKsh > 0) {
              const curBal = Number(userSnap.data().kshBalance ?? 0);
              batch.update(doc(db, 'users', uid), {
                kshBalance: Number((curBal + creditKsh).toFixed(2)),
                updatedAt: serverTimestamp(),
              });
            }
            if (creditShares > 0) {
              const holdRef = doc(db, 'users', uid, 'holdings', symbol);
              const holdSnap = await getDoc(holdRef);
              if (holdSnap.exists()) {
                const hd = holdSnap.data();
                const prevQty = Number(hd.quantity ?? 0);
                const prevAvg = Number(hd.avgCostKsh ?? execPrice);
                let prevLocked = 0;
                if (typeof hd.lockedCreatorShares === 'number') {
                  prevLocked = Math.max(0, Math.min(prevQty, Number(hd.lockedCreatorShares)));
                } else {
                  const compSnap = await getDoc(doc(db, 'companies', symbol));
                  if (compSnap.exists() && compSnap.data().creatorUid === uid) {
                    prevLocked = Math.max(
                      0,
                      Math.min(prevQty, Number(compSnap.data().creatorReservedSupply ?? 0)),
                    );
                  }
                }
                const prevSellable =
                  typeof hd.sellableShares === 'number'
                    ? Math.max(0, Math.min(prevQty - prevLocked, Number(hd.sellableShares)))
                    : Math.max(0, prevQty - prevLocked);
                const nextQty = new Decimal(prevQty).plus(creditShares).toDecimalPlaces(8).toNumber();
                const nextSellable = new Decimal(prevSellable).plus(creditShares).toDecimalPlaces(8).toNumber();
                const nextAvg =
                  nextQty > 0
                    ? new Decimal(prevQty)
                        .mul(prevAvg)
                        .plus(new Decimal(creditShares).mul(execPrice))
                        .div(nextQty)
                        .toDecimalPlaces(12)
                        .toNumber()
                    : execPrice;
                batch.update(holdRef, {
                  quantity: nextQty,
                  lockedCreatorShares: prevLocked,
                  sellableShares: nextSellable,
                  avgCostKsh: nextAvg,
                  updatedAt: serverTimestamp(),
                });
                const posId = `${symbol}_${uid}`;
                batch.set(doc(db, 'sharePositions', posId), {
                  id: posId,
                  symbol,
                  ownerUid: uid,
                  quantity: nextQty,
                  updatedAt: serverTimestamp(),
                });
              } else {
                const cleanCredit = new Decimal(creditShares).toDecimalPlaces(8).toNumber();
                batch.set(holdRef, {
                  symbol,
                  ownerUid: uid,
                  quantity: cleanCredit,
                  lockedCreatorShares: 0,
                  sellableShares: cleanCredit,
                  avgCostKsh: execPrice,
                  unclaimedDividendsKsh: 0,
                  lastDividendClaimAt: Timestamp.now(),
                  updatedAt: serverTimestamp(),
                });
                const posId = `${symbol}_${uid}`;
                batch.set(doc(db, 'sharePositions', posId), {
                  id: posId,
                  symbol,
                  ownerUid: uid,
                  quantity: cleanCredit,
                  updatedAt: serverTimestamp(),
                });
              }
            }
            batch.update(doc(db, 'pendingSettlements', settlementId), { claimed: true });
            await batch.commit();

            tradingEventBus.publish(
              'balance.updated',
              symbol,
              `Limit order fill settled: ${creditKsh > 0 ? `+KSH ${creditKsh.toFixed(2)}` : `+${creditShares} ${symbol}`}`,
              { settlementId, symbol, creditKsh, creditShares },
            );
            tradingEventBus.publish('wallet.updated', symbol, `Spot & Main wallets synchronized`, {
              symbol,
              creditKsh,
              creditShares,
            });
          } catch (err) {
            console.warn('Counterparty settlement claim notice:', err);
            claimingIds.delete(settlementId);
          }
        });
      },
      (err) => console.warn('Pending settlements listener notice:', err),
    ),
  );

  // 15. Real-time P2P KSH Wallet Transfers & Atomic Receiver Auto-Claim
  let sentTransfers: WalletTransfer[] = [];
  let receivedTransfers: WalletTransfer[] = [];
  const claimingTransferIds = new Set<string>();

  const mergeWalletTransfers = () => {
    const map = new Map<string, WalletTransfer>();
    sentTransfers.forEach((t) => map.set(t.id, t));
    receivedTransfers.forEach((t) => map.set(t.id, t));
    const sorted = Array.from(map.values()).sort(
      (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime(),
    );
    cb.onWalletTransfers(sorted);
  };

  unsubs.push(
    onSnapshot(
      query(collection(db, 'walletTransfers'), where('senderUid', '==', uid), limit(50)),
      (snap) => {
        sentTransfers = snap.docs.map((docSnap) => mapWalletTransferDoc(docSnap.data()));
        mergeWalletTransfers();
      },
      (err) => console.warn('Outgoing wallet transfers listener notice:', err),
    ),
  );

  unsubs.push(
    onSnapshot(
      query(collection(db, 'walletTransfers'), where('recipientUid', '==', uid), limit(50)),
      (snap) => {
        receivedTransfers = snap.docs.map((docSnap) => mapWalletTransferDoc(docSnap.data()));
        mergeWalletTransfers();

        receivedTransfers.forEach((tr) => {
          if (tr.status === 'Processing' && !claimingTransferIds.has(tr.id)) {
            claimingTransferIds.add(tr.id);
            void claimIncomingWalletTransfer(uid, tr.id).catch((err) => {
              console.warn('Incoming P2P transfer claim notice:', err);
              claimingTransferIds.delete(tr.id);
            });
          }
        });
      },
      (err) => console.warn('Incoming wallet transfers listener notice:', err),
    ),
  );

  // 16. Real-time Hybrid AMM + CLOB Order Books
  unsubs.push(
    onSnapshot(
      query(collection(db, 'orderBooks'), where('ammPrice', '>', 0), limit(50)),
      (snap) => {
        const books: OrderBookRecord[] = snap.docs.map((docSnap) => {
          const d = docSnap.data();
          const mapLevels = (raw: unknown): OrderBookRecord['bidLevels'] =>
            Array.isArray(raw)
              ? raw.slice(0, 10).map((item) => {
                  const row = item as Record<string, unknown>;
                  return {
                    price: Number(row.price ?? 0),
                    amount: Number(row.amount ?? 0),
                    totalKsh: Number(row.totalKsh ?? 0),
                    source: (row.source === 'CLOB' || row.source === 'HYBRID' ? row.source : 'AMM'),
                  };
                })
              : [];
          return {
            stockId: String(d.stockId ?? docSnap.id),
            ammPrice: Number(d.ammPrice ?? 0),
            spreadStepPct: Number(d.spreadStepPct ?? 0.001),
            bidLevels: mapLevels(d.bidLevels),
            askLevels: mapLevels(d.askLevels),
            updatedAt: tsToIso(d.updatedAt),
          };
        });
        cb.onOrderBooks(books);
      },
      (err) => console.warn('OrderBooks listener notice:', err),
    ),
  );

  // 17. Real-time Non-PII Share Positions (for proportional dividend distribution)
  unsubs.push(
    onSnapshot(
      query(collection(db, 'sharePositions'), where('quantity', '>=', 0), limit(300)),
      (snap) => {
        const positions: SharePosition[] = snap.docs.map((docSnap) => {
          const d = docSnap.data();
          return {
            id: String(d.id ?? docSnap.id),
            symbol: String(d.symbol ?? ''),
            ownerUid: String(d.ownerUid ?? ''),
            quantity: Number(d.quantity ?? 0),
            updatedAt: tsToIso(d.updatedAt),
          };
        });
        cb.onSharePositions(positions);
      },
      (err) => console.warn('SharePositions listener notice:', err),
    ),
  );

  // 18. Per-Trade 30% Shareholder Dividend Pools
  unsubs.push(
    onSnapshot(
      query(collection(db, 'dividendPools'), where('shareholderPoolKsh', '>', 0), limit(200)),
      (snap) => {
        const pools: DividendPoolEvent[] = snap.docs
          .map((docSnap) => {
            const d = docSnap.data();
            return {
              id: String(d.id ?? docSnap.id),
              sourceTradeId: String(d.sourceTradeId ?? ''),
              symbol: String(d.symbol ?? ''),
              revenueSource: String(d.revenueSource ?? 'Trading Revenue'),
              totalRevenueKsh: Number(d.totalRevenueKsh ?? 0),
              platformAllocationKsh: Number(d.platformAllocationKsh ?? 0),
              shareholderPoolKsh: Number(d.shareholderPoolKsh ?? 0),
              issuedSharesSnapshot: Number(d.issuedSharesSnapshot ?? 0),
              remainingPoolKsh: Number(d.remainingPoolKsh ?? 0),
              claimedPoolKsh: Number(d.claimedPoolKsh ?? 0),
              createdAt: tsToIso(d.createdAt),
              updatedAt: tsToIso(d.updatedAt),
            };
          })
          .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
        cb.onDividendPools(pools);
      },
      (err) => console.warn('DividendPools listener notice:', err),
    ),
  );

  // 19. User's Stored Dividend Entitlements
  unsubs.push(
    onSnapshot(
      query(collection(db, 'dividendEntitlements'), where('userUid', '==', uid), limit(200)),
      (snap) => {
        const entitlements: DividendEntitlement[] = snap.docs
          .map((docSnap) => {
            const d = docSnap.data();
            return {
              id: String(d.id ?? docSnap.id),
              poolId: String(d.poolId ?? ''),
              sourceTradeId: String(d.sourceTradeId ?? ''),
              symbol: String(d.symbol ?? ''),
              userUid: String(d.userUid ?? ''),
              revenueSource: String(d.revenueSource ?? 'Trading Revenue'),
              sharesOwnedAtPool: Number(d.sharesOwnedAtPool ?? 0),
              issuedSharesSnapshot: Number(d.issuedSharesSnapshot ?? 0),
              ownershipPct: Number(d.ownershipPct ?? 0),
              entitledAmountKsh: Number(d.entitledAmountKsh ?? 0),
              claimed: Boolean(d.claimed),
              poolGeneratedAt: String(d.poolGeneratedAt ?? tsToIso(d.createdAt)),
              claimedAt: d.claimedAt ? tsToIso(d.claimedAt) : null,
              createdAt: tsToIso(d.createdAt),
              updatedAt: tsToIso(d.updatedAt),
            };
          })
          .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
        cb.onDividendEntitlements(entitlements);
      },
      (err) => handleFirestoreError(err, OperationType.LIST, 'dividendEntitlements'),
    ),
  );

  // 20. User's Immutable Dividend Claim History
  unsubs.push(
    onSnapshot(
      query(collection(db, 'dividendClaims'), where('userUid', '==', uid), limit(200)),
      (snap) => {
        const claims: DividendClaimRecord[] = snap.docs
          .map((docSnap) => {
            const d = docSnap.data();
            return {
              id: String(d.id ?? docSnap.id),
              poolId: String(d.poolId ?? ''),
              sourceTradeId: String(d.sourceTradeId ?? ''),
              symbol: String(d.symbol ?? ''),
              userUid: String(d.userUid ?? ''),
              revenueSource: String(d.revenueSource ?? 'Trading Revenue'),
              poolGeneratedAt: String(d.poolGeneratedAt ?? ''),
              sharesOwnedAtPool: Number(d.sharesOwnedAtPool ?? 0),
              issuedSharesSnapshot: Number(d.issuedSharesSnapshot ?? 0),
              ownershipPct: Number(d.ownershipPct ?? 0),
              claimedAmountKsh: Number(d.claimedAmountKsh ?? 0),
              remainingUnclaimedAfterKsh: Number(d.remainingUnclaimedAfterKsh ?? 0),
              claimedAt: tsToIso(d.claimedAt),
            };
          })
          .sort((a, b) => new Date(b.claimedAt).getTime() - new Date(a.claimedAt).getTime());
        cb.onDividendClaims(claims);
      },
      (err) => handleFirestoreError(err, OperationType.LIST, 'dividendClaims'),
    ),
  );

  return () => {
    unsubs.forEach((u) => u());
  };
}
