import { useEffect, useRef, useState } from 'react';

// CourtCrew animated splash: plays the logo animation once (sped up so it
// lasts about 2 s), then fades into the app. A tap, click or key press skips
// it, so nobody has to wait for it. Players with "Reduce Motion" on see the
// still logo instead. If the video can't play (old browser, data saver), a
// timer still lets the app open.
const BG = '#152023';           // matches the animation's own background
const STILL_MS = 700;           // how long the still logo shows
const MAX_MS = 2600;            // hard cap so the splash can never get stuck
const SPEED = 1.5;              // the 3 s animation plays in 2 s
const FADE_MS = 250;

export default function SplashScreen({ onDone }: { onDone: () => void }) {
  const [fading, setFading] = useState(false);
  const finished = useRef(false);
  const reduceMotion =
    typeof window !== 'undefined' &&
    window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

  const finish = () => {
    if (finished.current) return;
    finished.current = true;
    setFading(true);
    setTimeout(onDone, FADE_MS);
  };

  useEffect(() => {
    const t = setTimeout(finish, reduceMotion ? STILL_MS : MAX_MS);
    window.addEventListener('keydown', finish);
    return () => { clearTimeout(t); window.removeEventListener('keydown', finish); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <div
      onPointerDown={finish}
      style={{
      position: 'fixed', inset: 0, zIndex: 99999, background: BG,
      display: 'flex', alignItems: 'center', justifyContent: 'center',
      opacity: fading ? 0 : 1, transition: `opacity ${FADE_MS}ms ease`,
      // While fading out, taps already reach the app underneath.
      pointerEvents: fading ? 'none' : 'auto',
    }}>
      {reduceMotion ? (
        <img src="/brand/splash-poster.jpg" alt="CourtCrew"
          style={{ width: '100%', maxWidth: 640, height: 'auto' }} />
      ) : (
        <video
          autoPlay muted playsInline preload="auto"
          poster="/brand/splash-poster.jpg"
          ref={v => { if (v) v.playbackRate = SPEED; }}
          onLoadedMetadata={e => { e.currentTarget.playbackRate = SPEED; }}
          onEnded={finish}
          onError={finish}
          aria-label="CourtCrew"
          style={{ width: '100%', maxWidth: 640, height: 'auto' }}
        >
          <source src="/brand/splash.webm" type="video/webm" />
          <source src="/brand/splash.mp4" type="video/mp4" />
        </video>
      )}
    </div>
  );
}
