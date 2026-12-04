import { useEffect, useRef, useState } from 'react';
import mascotSvg from '../../assets/mascot.svg?raw';
import './mascot.css';
import { MASCOT_EVENT, MASCOT_DURATION, type MascotPlay } from '../../lib/mascot';

// The mascot pops up big in the middle of the screen for a second or two when
// something happens (vote, win, drop-out, reminder, welcome back). It never
// takes taps, so buttons underneath keep working, except while a speech bubble
// shows: then one tap dismisses it.
export default function MascotOverlay() {
  const artRef = useRef<HTMLDivElement>(null);
  const [visible, setVisible] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [big, setBig] = useState(false);
  const hideTimer = useRef<number>();

  useEffect(() => {
    const onPlay = (e: Event) => {
      const { state, message: text } = (e as CustomEvent<MascotPlay>).detail;
      const svg = artRef.current?.querySelector('svg');
      if (!svg) return;
      // Restart the animation even if the same state plays twice in a row.
      svg.setAttribute('data-state', '');
      void svg.getBoundingClientRect();
      svg.setAttribute('data-state', state);
      setMessage(text ?? null);
      setBig(state === 'welcome');
      setVisible(true);
      window.clearTimeout(hideTimer.current);
      hideTimer.current = window.setTimeout(() => setVisible(false), MASCOT_DURATION[state]);
    };
    window.addEventListener(MASCOT_EVENT, onPlay);
    return () => {
      window.removeEventListener(MASCOT_EVENT, onPlay);
      window.clearTimeout(hideTimer.current);
    };
  }, []);

  const dismiss = () => {
    window.clearTimeout(hideTimer.current);
    setVisible(false);
  };

  const tappable = visible && !!message;
  return (
    <div
      className="cc-mascot"
      data-visible={visible ? 'true' : 'false'}
      data-tappable={tappable ? 'true' : 'false'}
      onClick={tappable ? dismiss : undefined}
      role={tappable ? 'status' : undefined}
      aria-hidden={tappable ? undefined : true}
    >
      {message && <div className="cc-mascot-bubble" data-big={big ? 'true' : undefined}>{message}</div>}
      <div ref={artRef} className="cc-mascot-art" aria-hidden="true" dangerouslySetInnerHTML={{ __html: mascotSvg }} />
    </div>
  );
}
