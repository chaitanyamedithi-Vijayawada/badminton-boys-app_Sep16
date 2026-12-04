import { useEffect } from 'react';
import { useApp } from '../../context/AppContext';
import { firstName, markSeen, playMascot, takeWelcomeBack } from '../../lib/mascot';

// Greets a signed-in player who comes back after 12+ hours away. Mounted only
// after the splash screen, which used to hide the wave. Renders
// nothing; it only decides when the mascot should wave.
export default function WelcomeBack() {
  const { myName, isLoggedIn, dataReady } = useApp();

  useEffect(() => {
    if (!dataReady || !isLoggedIn || !myName) return;
    const localDay = () => {
      const d = new Date();
      return `${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()}`;
    };
    const greet = () => {
      if (takeWelcomeBack(Date.now(), localDay())) {
        const name = firstName(myName);
        playMascot('welcome', name ? `Welcome back, ${name}!` : 'Welcome back!');
      }
    };
    const onVisibility = () => {
      if (document.visibilityState === 'visible') greet();
      else markSeen();
    };
    const t = window.setTimeout(greet, 400);
    const tick = window.setInterval(() => { if (document.visibilityState === 'visible') markSeen(); }, 60_000);
    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('pagehide', onVisibility);
    return () => {
      window.clearTimeout(t);
      window.clearInterval(tick);
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('pagehide', onVisibility);
    };
  }, [dataReady, isLoggedIn, myName]);

  return null;
}
