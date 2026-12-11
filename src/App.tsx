import { useState, useCallback, useEffect, lazy, Suspense } from 'react';
import { AppProvider, useApp } from './context/AppContext';
import Header from './components/Header';
import BottomNav from './components/BottomNav';
import SubTabBar from './components/SubTabBar';
import Toast from './components/Toast';
import DemoBanner from './components/DemoBanner';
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
const PlayersTab = lazy(() => import('./tabs/PlayersTab'));
const FeesTab = lazy(() => import('./tabs/FeesTab'));
const AdminTab = lazy(() => import('./tabs/AdminTab'));
const HistoryTab = lazy(() => import('./tabs/HistoryTab'));
const MatchTab = lazy(() => import('./tabs/MatchTab'));
const TournamentTab = lazy(() => import('./tabs/TournamentTab'));
const ExercisesTab = lazy(() => import('./tabs/ExercisesTab'));
import { getSavedTheme, applyTheme } from './lib/constants';
import { isRetiredTab } from './lib/navGroups';

function TabContent() {
  const { activeTab, dataReady, currentUser } = useApp();
  // A player who lands on Admin (an old saved tab) sees Home instead.
  const playerOnAdmin = activeTab === 'admin' && !!currentUser && currentUser.role !== 'admin';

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