import { useEffect, useState } from 'react';
import { onAuthStateChanged } from 'firebase/auth';
import { AnimatePresence, motion } from 'framer-motion';
import {
  ArrowLeftRight,
  Award,
  BarChart3,
  Building2,
  CandlestickChart,
  Droplets,
  LayoutDashboard,
  Menu,
  Shield,
  Sliders,
  Wallet,
  X,
} from 'lucide-react';
import { ErrorBoundary } from './components/ErrorBoundary';
import { auth, logOut, signInWithGoogle, testConnection } from './lib/firebase';
import { AdminPage } from './pages/AdminPage';
import { CreateStockPage } from './pages/CreateStockPage';
import { DashboardPage } from './pages/DashboardPage';
import { EscrowPage } from './pages/EscrowPage';
import { LiquidityPage } from './pages/LiquidityPage';
import { MarketsPage } from './pages/MarketsPage';
import { ShareholderPage } from './pages/ShareholderPage';
import { SpotTradePage } from './pages/SpotTradePage';
import { SwapPage } from './pages/SwapPage';
import { WalletsPage } from './pages/WalletsPage';
import { tradingAudioEngine } from './engines/tradingAudioEngine';
import { tradingEventBus } from './engines/tradingEventBus';
import { bootstrapUserAndExchange, subscribeExchangeFirestore } from './services/firestoreSync';
import { useExchangeStore } from './store/useExchangeStore';
import { PRIMARY_ADMIN_EMAIL, type NavPage } from './types/exchange';
import { formatKsh } from './utils/formatters';

const NAV_ITEMS: Array<{ id: NavPage; label: string; icon: typeof LayoutDashboard }> = [
  { id: 'dashboard', label: 'Dashboard', icon: LayoutDashboard },
  { id: 'markets', label: 'Markets', icon: BarChart3 },
  { id: 'trade', label: 'Spot Terminal', icon: CandlestickChart },
  { id: 'swap', label: 'AMM Swap', icon: ArrowLeftRight },
  { id: 'liquidity', label: 'Liquidity Pools', icon: Droplets },
  { id: 'create', label: 'Create Stock', icon: Building2 },
  { id: 'wallets', label: 'Wallets', icon: Wallet },
  { id: 'escrow', label: 'FloatLink Escrow', icon: Shield },
  { id: 'shareholder', label: 'Shareholders', icon: Award },
  { id: 'admin', label: 'Admin & Cap', icon: Sliders },
];

const TOP_NAV_LINKS: Array<{ id: NavPage; label: string }> = [
  { id: 'markets', label: 'Markets' },
  { id: 'trade', label: 'Spot Trade' },
  { id: 'swap', label: 'Swap' },
  { id: 'escrow', label: 'Escrow' },
];

function ExchangeAppShell() {
  const {
    activePage,
    setActivePage,
    account,
    isAuthenticated,
    setAuthState,
    setHoldings,
    setCompanies,
    setPools,
    setOrders,
    setOrderBooks,
    setTrades,
    setEscrowProviders,
    setEscrowTransactions,
    setDisputes,
    setNotifications,
    setAllUsers,
    setAuditLogs,
    setWalletTransfers,
    setTreasury,
    setFeeConfig,
    setSharePositions,
    setDividendPools,
    setDividendEntitlements,
    setDividendClaims,
    companies,
    notifications,
    toasts,
    dismissToast,
    pushToast,
  } = useExchangeStore();

  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [authBusy, setAuthBusy] = useState(false);

  // Startup Firestore connectivity test + Auth readiness gate + P2P event bus sync + Audio Engine init
  useEffect(() => {
    void testConnection();
    tradingAudioEngine.init();

    const unlockAudio = () => {
      void tradingAudioEngine.unlockAudioContext();
    };
    window.addEventListener('pointerdown', unlockAudio, { once: true, passive: true });
    window.addEventListener('keydown', unlockAudio, { once: true, passive: true });

    const unsubBus = tradingEventBus.subscribe((ev) => {
      const st = useExchangeStore.getState();
      useExchangeStore.setState({ tradingFeed: tradingEventBus.getRecentEvents() });
      if (
        ev.topic === 'wallet.receiver.credited' &&
        ev.payload?.recipientUid === st.account.uid
      ) {
        st.pushToast({
          type: 'success',
          title: 'KSH Received',
          message: ev.message,
        });
      }
    });

    let firestoreUnsub: (() => void) | null = null;
    const authUnsub = onAuthStateChanged(auth, async (firebaseUser) => {
      if (firestoreUnsub) {
        firestoreUnsub();
        firestoreUnsub = null;
      }

      if (!firebaseUser) {
        setAuthState(true, false);
        return;
      }

      try {
        const userAccount = await bootstrapUserAndExchange(firebaseUser);
        setAuthState(true, true, userAccount);

        const isAdminUser =
          userAccount.role === 'admin' ||
          userAccount.email.toLowerCase() === PRIMARY_ADMIN_EMAIL;

        firestoreUnsub = subscribeExchangeFirestore(
          firebaseUser.uid,
          isAdminUser,
          {
            onAccount: (acc) => setAuthState(true, true, acc),
            onHoldings: setHoldings,
            onCompanies: setCompanies,
            onPools: setPools,
            onOrders: setOrders,
            onOrderBooks: setOrderBooks,
            onTrades: setTrades,
            onEscrowProviders: setEscrowProviders,
            onEscrowTxs: setEscrowTransactions,
            onDisputes: setDisputes,
            onNotifications: setNotifications,
            onAllUsers: setAllUsers,
            onAuditLogs: setAuditLogs,
            onWalletTransfers: setWalletTransfers,
            onTreasury: setTreasury,
            onFeeConfig: setFeeConfig,
            onSharePositions: setSharePositions,
            onDividendPools: setDividendPools,
            onDividendEntitlements: setDividendEntitlements,
            onDividendClaims: setDividendClaims,
          },
        );
      } catch (err) {
        console.error('Firebase session initialization failed:', err);
        setAuthState(true, false);
      }
    });

    return () => {
      window.removeEventListener('pointerdown', unlockAudio);
      window.removeEventListener('keydown', unlockAudio);
      unsubBus();
      authUnsub();
      if (firestoreUnsub) firestoreUnsub();
    };
  }, [
    setAuthState,
    setHoldings,
    setCompanies,
    setPools,
    setOrders,
    setOrderBooks,
    setTrades,
    setEscrowProviders,
    setEscrowTransactions,
    setDisputes,
    setNotifications,
    setAllUsers,
    setAuditLogs,
    setWalletTransfers,
    setTreasury,
    setFeeConfig,
    setSharePositions,
    setDividendPools,
    setDividendEntitlements,
    setDividendClaims,
  ]);

  const handleAuthAction = async () => {
    if (authBusy) return;
    setAuthBusy(true);
    try {
      if (isAuthenticated) {
        await logOut();
        pushToast({ type: 'info', title: 'Signed Out', message: 'Switched to local market preview mode.' });
      } else {
        await signInWithGoogle();
        pushToast({ type: 'success', title: 'Authenticated', message: 'Connected to K-STOCK Firestore Ledger.' });
      }
    } catch (err) {
      pushToast({
        type: 'error',
        title: 'Authentication Notice',
        message: err instanceof Error ? err.message : 'Unable to complete sign-in.',
      });
    } finally {
      setAuthBusy(false);
    }
  };

  const renderPage = () => {
    switch (activePage) {
      case 'dashboard':
        return <DashboardPage />;
      case 'markets':
        return <MarketsPage />;
      case 'trade':
        return <SpotTradePage />;
      case 'swap':
        return <SwapPage />;
      case 'liquidity':
        return <LiquidityPage />;
      case 'create':
        return <CreateStockPage />;
      case 'wallets':
        return <WalletsPage />;
      case 'escrow':
        return <EscrowPage />;
      case 'shareholder':
        return <ShareholderPage />;
      case 'admin':
        return <AdminPage />;
      default:
        return <DashboardPage />;
    }
  };

  return (
    <div className="min-h-screen bg-[#090C10] text-slate-100 flex flex-col">
      {/* Top Bar Contract: 3 zones separated by gap-8 */}
      <header className="h-14 border-b border-[#1E2633] bg-[#0D1117] px-4 lg:px-6 flex items-center justify-between gap-8 sticky top-0 z-30">
        {/* Zone 1: Single-line Brand Wordmark */}
        <div className="flex items-center gap-3 shrink-0">
          <button
            type="button"
            onClick={() => setMobileNavOpen((v) => !v)}
            className="lg:hidden p-1.5 text-slate-400 hover:text-white rounded"
            aria-label="Toggle navigation"
          >
            <Menu className="w-5 h-5" />
          </button>
          <button
            type="button"
            onClick={() => setActivePage('dashboard')}
            className="text-lg font-display font-bold tracking-tight text-white whitespace-nowrap shrink-0"
          >
            K-STOCK
          </button>
        </div>

        {/* Zone 2: 4 concise single-line nav links */}
        <nav className="hidden md:flex items-center gap-6 text-sm font-medium text-slate-400">
          {TOP_NAV_LINKS.map((link) => (
            <button
              key={link.id}
              type="button"
              onClick={() => setActivePage(link.id)}
              className={`whitespace-nowrap shrink-0 transition-colors hover:text-white ${
                activePage === link.id ? 'text-amber-400' : ''
              }`}
            >
              {link.label}
            </button>
          ))}
        </nav>

        {/* Zone 3: 1 Primary Action */}
        <div className="flex items-center gap-4 shrink-0">
          <span className="hidden sm:inline font-mono text-xs text-slate-300 tabular-nums whitespace-nowrap">
            {formatKsh(account.kshBalance)}
          </span>
          <button
            type="button"
            disabled={authBusy}
            onClick={handleAuthAction}
            className="px-4 py-1.5 text-xs font-semibold rounded-md bg-amber-500 hover:bg-amber-400 text-slate-950 transition-colors whitespace-nowrap shrink-0 disabled:opacity-50"
          >
            {isAuthenticated ? 'Sign Out' : 'Sign In with Google'}
          </button>
        </div>
      </header>

      <div className="flex-1 flex relative">
        {/* Desktop Sidebar */}
        <aside className="hidden lg:flex w-60 shrink-0 flex-col border-r border-[#1E2633] bg-[#0B0F15] p-3 justify-between">
          <nav className="space-y-1">
            {NAV_ITEMS.map((item) => {
              const Icon = item.icon;
              const isActive = activePage === item.id;
              const pendingSharesCount =
                account.role === 'admin'
                  ? companies.filter((c) => c.approvalStatus === 'pending').length
                  : 0;
              const unreadNotifCount = notifications.filter((n) => !n.read).length;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setActivePage(item.id)}
                  className={`w-full flex items-center justify-between gap-2 px-3 py-2.5 rounded-md text-sm font-medium transition-colors whitespace-nowrap ${
                    isActive
                      ? 'bg-[#161D27] text-white border border-[#232B38]'
                      : 'text-slate-400 hover:text-slate-200 hover:bg-[#11161F]'
                  }`}
                >
                  <span className="flex items-center gap-3 min-w-0">
                    <Icon className={`w-4 h-4 shrink-0 ${isActive ? 'text-amber-400' : 'text-slate-500'}`} />
                    <span className="truncate">{item.label}</span>
                  </span>
                  {item.id === 'dashboard' && unreadNotifCount > 0 && (
                    <span className="font-mono text-[11px] text-amber-400">{unreadNotifCount}</span>
                  )}
                  {item.id === 'admin' && pendingSharesCount > 0 && (
                    <span className="font-mono text-[11px] text-amber-400">{pendingSharesCount}</span>
                  )}
                </button>
              );
            })}
          </nav>

          <div className="p-3 rounded-md bg-[#11161F] border border-[#1E2633] text-xs space-y-1">
            <div className="text-slate-400 truncate">{account.displayName}</div>
            <div className="text-[11px] text-slate-500 truncate">{account.email}</div>
            <div className="text-[11px] text-amber-400 font-mono pt-1">
              {isAuthenticated
                ? account.email.toLowerCase() === PRIMARY_ADMIN_EMAIL
                  ? 'Super Admin · Cloud Sync'
                  : account.role === 'admin'
                    ? 'Admin · Cloud Sync'
                    : 'Verified · Cloud Sync'
                : 'Sign In to Trade'}
            </div>
          </div>
        </aside>

        {/* Mobile Slide-Over Drawer */}
        {mobileNavOpen && (
          <div className="fixed inset-0 z-40 lg:hidden flex">
            <div
              className="fixed inset-0 bg-black/70"
              onClick={() => setMobileNavOpen(false)}
            />
            <aside className="relative w-64 bg-[#0B0F15] border-r border-[#1E2633] p-4 flex flex-col gap-2 z-50">
              <div className="flex items-center justify-between pb-3 border-b border-[#1E2633]">
                <span className="font-display font-bold text-white">K-STOCK</span>
                <button
                  type="button"
                  onClick={() => setMobileNavOpen(false)}
                  className="p-1 text-slate-400 hover:text-white"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
              {NAV_ITEMS.map((item) => {
                const Icon = item.icon;
                const isActive = activePage === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => {
                      setActivePage(item.id);
                      setMobileNavOpen(false);
                    }}
                    className={`w-full flex items-center gap-3 px-3 py-2.5 rounded-md text-sm font-medium transition-colors ${
                      isActive
                        ? 'bg-[#161D27] text-white'
                        : 'text-slate-400 hover:text-slate-200'
                    }`}
                  >
                    <Icon className={`w-4 h-4 ${isActive ? 'text-amber-400' : 'text-slate-500'}`} />
                    <span>{item.label}</span>
                  </button>
                );
              })}
            </aside>
          </div>
        )}

        {/* Main Viewport */}
        <main className="flex-1 min-w-0 p-4 sm:p-6 lg:p-7 overflow-y-auto">
          <div className="max-w-[1380px] mx-auto">
            <AnimatePresence mode="wait">
              <motion.div
                key={activePage}
                initial={{ opacity: 0, y: 6 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -4 }}
                transition={{ duration: 0.16, ease: [0.16, 1, 0.3, 1] }}
              >
                {renderPage()}
              </motion.div>
            </AnimatePresence>
          </div>
        </main>
      </div>

      {/* Toast Stack */}
      {toasts.length > 0 && (
        <div className="fixed bottom-4 right-4 z-50 space-y-2 max-w-sm w-full px-4 sm:px-0">
          {toasts.map((t) => (
            <div
              key={t.id}
              className="bg-[#11161F] border border-[#232B38] rounded-md p-3.5 shadow-xl flex items-start justify-between gap-3"
            >
              <div>
                <div
                  className={`text-xs font-semibold ${
                    t.type === 'error'
                      ? 'text-rose-400'
                      : t.type === 'success'
                        ? 'text-emerald-400'
                        : 'text-amber-400'
                  }`}
                >
                  {t.title}
                </div>
                <div className="text-xs text-slate-300 mt-0.5">{t.message}</div>
              </div>
              <button
                type="button"
                onClick={() => dismissToast(t.id)}
                className="text-slate-500 hover:text-slate-300 shrink-0"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

export default function App() {
  return (
    <ErrorBoundary>
      <ExchangeAppShell />
    </ErrorBoundary>
  );
}
