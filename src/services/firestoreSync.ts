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
  serverTimestamp,
  setDoc,
  Timestamp,
  where,
  writeBatch,
  type Unsubscribe,
} from 'firebase/firestore';
import type { User } from 'firebase/auth';
import { db, handleFirestoreError, OperationType } from '../lib/firebase';
import {
  INITIAL_FEE_CONFIG,
  INITIAL_TREASURY,
  LEGACY_DEMO_REG_NUMBERS,
  LEGACY_DEMO_SYMBOLS,
} from '../data/seedMarket';
import type {
  ClobOrder,
  CompanyStock,
  DisputeTicket,
  EscrowProvider,
  EscrowTransaction,
  LiquidityPool,
  PlatformFeeConfig,
  PlatformTreasury,
  ShareHolding,
  TradeExecution,
  UserAccount,
  UserNotification,
} from '../types/exchange';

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

  const isBootAdmin = firebaseUser.email === 'mudigoomondi@gmail.com' && firebaseUser.emailVerified;

  if (!userSnap.exists()) {
    const newAccount = {
      uid,
      displayName: (firebaseUser.displayName || firebaseUser.email?.split('@')[0] || 'Kenya Trader').slice(0, 100),
      email: (firebaseUser.email || 'trader@kstock.co.ke').slice(0, 160),
      role: 'trader' as const,
      kycStatus: firebaseUser.emailVerified ? ('verified' as const) : ('pending' as const),
      isFrozen: false,
      kshBalance: 100_000,
      starterClaimed: true,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    };
    try {
      await setDoc(userRef, newAccount);
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, `users/${uid}`);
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
      if (isBootAdmin) {
        batch.set(doc(db, 'platform', 'feeConfig'), {
          ...INITIAL_FEE_CONFIG,
          updatedAt: serverTimestamp(),
        });
      }
      await batch.commit();
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, 'platform/treasury');
    }
  } else if (isBootAdmin) {
    // Ensure feeConfig exists for admin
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
  if (isBootAdmin) {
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

  const finalSnap = await getDoc(userRef);
  const data = finalSnap.data() ?? {};
  return {
    uid,
    displayName: String(data.displayName ?? firebaseUser.displayName ?? 'Trader'),
    email: String(data.email ?? firebaseUser.email ?? ''),
    role: isBootAdmin ? 'admin' : (data.role as 'trader' | 'admin') || 'trader',
    kycStatus: (data.kycStatus as UserAccount['kycStatus']) || 'verified',
    isFrozen: Boolean(data.isFrozen ?? false),
    kshBalance: Number(data.kshBalance ?? 100_000),
    starterClaimed: Boolean(data.starterClaimed ?? true),
    createdAt: tsToIso(data.createdAt),
    updatedAt: tsToIso(data.updatedAt),
  };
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
  onTreasury: (treasury: PlatformTreasury) => void;
  onFeeConfig: (feeConfig: PlatformFeeConfig) => void;
}

function mapCompanyDoc(d: Record<string, unknown>): CompanyStock {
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
    totalSupply: Number(d.totalSupply),
    circulatingSupply: Number(d.circulatingSupply),
    currentPrice: Number(d.currentPrice),
    prevPrice24h: Number(d.prevPrice24h),
    volume24h: Number(d.volume24h),
    dividendPoolKsh: Number(d.dividendPoolKsh),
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
        cb.onAccount({
          uid: d.uid,
          displayName: d.displayName,
          email: d.email,
          role: d.email === 'mudigoomondi@gmail.com' ? 'admin' : d.role,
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

  // 2. Private shareholding wallet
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
            avgCostKsh: Number(d.avgCostKsh ?? 0),
            unclaimedDividendsKsh: Number(d.unclaimedDividendsKsh ?? 0),
            lastDividendClaimAt: tsToIso(d.lastDividendClaimAt),
            updatedAt: tsToIso(d.updatedAt),
          };
        });
        cb.onHoldings(list);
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

  // 5. Open CLOB Orders (Live only, zero demo orders)
  unsubs.push(
    onSnapshot(
      query(collection(db, 'orders'), where('status', 'in', ['Open', 'Partially Filled']), limit(100)),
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

  // 6. Recent Trades (Live only, zero demo trades)
  unsubs.push(
    onSnapshot(
      query(collection(db, 'trades'), where('totalKsh', '>', 0), orderBy('totalKsh'), limit(60)),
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

  // 8. Escrow Transactions (Admin sees all for dispute audits; users see their own)
  const escrowTxQuery = isAdminUser
    ? query(collection(db, 'escrowTransactions'), limit(60))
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

  // 9. Disputes (Admin sees all; users see their own)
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

  // 11. Registered Users (Admin only)
  if (isAdminUser) {
    unsubs.push(
      onSnapshot(
        query(collection(db, 'users'), limit(60)),
        (snap) => {
          const usersList: UserAccount[] = snap.docs.map((docSnap) => {
            const d = docSnap.data();
            return {
              uid: d.uid,
              displayName: d.displayName,
              email: d.email,
              role: d.email === 'mudigoomondi@gmail.com' ? 'admin' : d.role,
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

  return () => {
    unsubs.forEach((u) => u());
  };
}
