import { useState, useCallback, useEffect, lazy, Suspense } from 'react';
import { AppProvider, useApp } from './context/AppContext';
import Header from './components/Header';
import BottomNav from './components/BottomNav';
import SubTabBar from './components/SubTabBar';
import Toast from './components/Toast';
import DemoBanner from './components/DemoBanner';
import OfflineBanner from './components/OfflineBanner';
import ContentSkeleton from './components/ContentSkeleton';
import PullToRefresh from './components/PullToRefresh';
import SplashScreen from './components/SplashScreen';
import { takeSkipSplash } from './lib/demo/mode';
import { isNative } from './lib/native';
import RegularSessionAutoFinalizer from './components/RegularSessionAutoFinalizer';
import MascotOverlay from './components/mascot/MascotOverlay';
import ConfirmSheet from './components/ConfirmSheet';
import WelcomeBack from './components/mascot/WelcomeBack';
import HomeTab from './tabs/HomeTab';
// Code-split: only HomeTab (the landing tab) ships in the main bundle.
// Each other tab downloads on first visit; the PWA service worker still
// precaches the chunks in the background for offline use.
// The login screen is only needed by players who aren't signed in yet.
const NamePicker = lazy(() => import('./components/NamePicker'));
const ClubJoinSheet = lazy(() => import('./components/clubs/ClubJoinSheet'));
const loadPlayersTab = () => import('./tabs/PlayersTab');
const loadFeesTab = () => import('./tabs/FeesTab');
const loadAdminTab = () => import('./tabs/AdminTab');
const loadHistoryTab = () => import('./tabs/HistoryTab');
const loadMatchTab = () => import('./tabs/MatchTab');
const loadTournamentTab = () => import('./tabs/TournamentTab');
const loadExercisesTab = () => import('./tabs/ExercisesTab');
const PlayersTab = lazy(loadPlayersTab);
const FeesTab = lazy(loadFeesTab);
const AdminTab = lazy(loadAdminTab);
const HistoryTab = lazy(loadHistoryTab);
const MatchTab = lazy(loadMatchTab);
const TournamentTab = lazy(loadTournamentTab);
const ExercisesTab = lazy(loadExercisesTab);

// Once Home is on screen, fetch the other tabs quietly (one at a time, when the
// phone is idle) so the first tap on a tab doesn't wait for a download. The iOS
// app has no service worker to do this, and on a weak signal it was the delay.
let tabsPrefetched = false;
function prefetchTabs(isAdmin: boolean) {
  if (tabsPrefetched) return;
  tabsPrefetched = true;
  const queue = [loadFeesTab, loadPlayersTab, loadHistoryTab, loadTournamentTab, loadExercisesTab];
  if (isAdmin) queue.push(loadAdminTab);
  const idle = (cb: () => void) => {
    const ric = (window as { requestIdleCallback?: (cb: () => void, o?: { timeout: number }) => number }).requestIdleCallback;
    if (ric) ric(cb, { timeout: 3000 }); else setTimeout(cb, 300);
  };
  const next = () => {
    const load = queue.shift();
    if (!load) return;
    idle(() => { load().catch(() => { /* offline: it loads on tap instead */ }).finally(next); });
  };
  setTimeout(next, 1500);
}
import { getSavedTheme, applyTheme } from './lib/constants';
import { isRetiredTab } from './lib/navGroups';

function TabContent() {
  const { activeTab, dataReady, currentUser } = useApp();
  // A player who lands on Admin (an old saved tab) sees Home instead.
  const playerOnAdmin = activeTab === 'admin' && !!currentUser && currentUser.role !== 'admin';

  const isAdmin = currentUser?.role === 'admin';
  useEffect(() => { if (dataReady) prefetchTabs(isAdmin); }, [dataReady, isAdmin]);

  if (!dataReady) return <ContentSkeleton />;

  return (
    <Suspense fallback={<ContentSkeleton />}>
      <SubTabBar />
      <div key={activeTab} className="fl-tab-in">
      {(activeTab === 'sessions' || playerOnAdmin) && <HomeTab />}
      {activeTab === 'players' && <PlayersTab />}
      {activeTab === 'fees' && <FeesTab />}
      {activeTab === 'history' && <HistoryTab />}
      {activeTab === 'admin' && !playerOnAdmin && <AdminTab />}
      {activeTab === 'match' && !isRetiredTab('match') && <MatchTab />}
      {activeTab === 'tournament' && <TournamentTab />}
      {activeTab === 'exercises' && !isRetiredTab('exercises') && <ExercisesTab />}
      </div>
    </Suspense>
  );
}

function AppInner() {
  const { activeTab, showNamePicker, refreshTab, fontSize, myName } = useApp();
  // Signed out (and not in the demo): the welcome screen is the whole app.
  // Member tabs stay hidden until sign-in, so nothing looks tappable but dead.
  const guest = !myName;
  // Entering or leaving the demo reloads the app; skip the splash that time.
  // The iOS/Android app already shows its own launch screen; a second web
  // splash made the logo jump in size, so the app skips it.
  const [splashDone, setSplashDone] = useState(() => takeSkipSplash() || isNative());
  const handleSplashDone = useCallback(() => setSplashDone(true), []);

  useEffect(() => {
    document.documentElement.style.fontSize = `${fontSize}%`;
  }, [fontSize]);

  // iPhones scroll the whole page up to show a focused input above the
  // keyboard, and often leave it there after the keyboard closes, so the
  // bottom bar ends up floating too high until the user drags it down.
  // Snap the page back once the keyboard is gone.
  useEffect(() => {
    const isTyping = () => {
      const el = document.activeElement;
      return !!el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.tagName === 'SELECT'
        || (el as HTMLElement).isContentEditable);
    };
    const resetScroll = () => {
      if (isTyping()) return;
      if (window.scrollY !== 0 || window.scrollX !== 0) window.scrollTo(0, 0);
    };
    const onFocusOut = () => setTimeout(resetScroll, 120);
    const vv = window.visualViewport;
    window.addEventListener('focusout', onFocusOut);
    window.addEventListener('orientationchange', onFocusOut);
    vv?.addEventListener('resize', resetScroll);
    return () => {
      window.removeEventListener('focusout', onFocusOut);
      window.removeEventListener('orientationchange', onFocusOut);
      vv?.removeEventListener('resize', resetScroll);
    };
  }, []);

  useEffect(() => {
    const savedTheme = getSavedTheme();
    applyTheme(savedTheme);
  }, []);

  return (
    <>
      {!splashDone && <SplashScreen onDone={handleSplashDone} />}
      
      {/* 1. This acts as your locked mobile background layer */}
      <div
        className="fixed inset-0 -z-10 transition-colors duration-500"
        style={{ background: 'var(--top-color)' }}
      />

      {/* 2. Your main app wrapper */}
      <div className="app-frame">
        <div
          /* Pinned to the screen edges (see .app-frame in index.css) and never
             animates its size, so the bottom bar snaps into place when the
             keyboard or browser toolbar changes the screen height. */
          className="app-shell text-slate-100 flex flex-col lg:flex-row w-full h-full max-w-[480px] lg:max-w-[940px] mx-auto relative bg-transparent backdrop-blur-none"
          style={{
            overflowX: 'hidden',
            overflowY: 'hidden',
            touchAction: 'pan-y',
            background: 'var(--bg-gradient)',
            borderColor: 'var(--card-border)'
          }}
        >
          {/* Phones: this column fills the screen above the bottom bar.
              Wide screens (lg, 1024px+): the bar becomes a side menu on the
              left (see .bottom-nav in index.css) and this column sits beside it. */}
          <div className="app-main flex flex-col flex-1 min-h-0 min-w-0">
            {!guest && <>
              <Header showAdmins={activeTab === 'match'} />
              <DemoBanner />
              <OfflineBanner />
              <PullToRefresh onRefresh={refreshTab}>
                <div className="app-content">
                  <TabContent />
                </div>
              </PullToRefresh>
            </>}
          </div>
          {!guest && <BottomNav />}
          <Toast />
          <MascotOverlay />
          <ConfirmSheet />
          {splashDone && <WelcomeBack />}
          <RegularSessionAutoFinalizer />
          {(showNamePicker || guest) && <Suspense fallback={null}><NamePicker /></Suspense>}
          {splashDone && !showNamePicker && <Suspense fallback={null}><ClubJoinSheet /></Suspense>}
        </div>
      </div>
    </>
  );
}

export default function App() {
  return <AppProvider><AppInner /></AppProvider>;
}