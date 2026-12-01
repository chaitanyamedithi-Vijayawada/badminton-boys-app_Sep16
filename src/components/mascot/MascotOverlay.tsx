import { useEffect, useRef, useState } from 'react';
import mascotSvg from '../../assets/mascot.svg?raw';
import './mascot.css';
import { MASCOT_EVENT, MASCOT_DURATION, type MascotState } from '../../lib/mascot';

// The mascot pops up for a second or two when something happens. Celebrations
// ("I'm coming", a won game) play big in the middle of the screen; the quieter
// ones (drop-out, vote reminder) stay small above the bottom nav. It never
// takes taps: pointer-events are off, so buttons underneath keep working.

const CENTERED: ReadonlySet<MascotState> = new Set<MascotState>(['cheer', 'win']);
export default function MascotOverlay() {
  const hostRef = useRef<HTMLDivElement>(null);
  const [visible, setVisible] = useState(false);
  const [centered, setCentered] = useState(false);
  const hideTimer = useRef<number>();

  useEffect(() => {
    const onPlay = (e: Event) => {
      const state = (e as CustomEvent<MascotState>).detail;
      const svg = hostRef.current?.querySelector('svg');
      if (!svg) return;
      // Restart the animation even if the same state plays twice in a row.
      svg.setAttribute('data-state', '');
      void svg.getBoundingClientRect();
      svg.setAttribute('data-state', state);
      setCentered(CENTERED.has(state));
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

  return (
    <div
      ref={hostRef}
      aria-hidden="true"
      className="cc-mascot"
      data-visible={visible ? 'true' : 'false'}
      data-pos={centered ? 'center' : 'corner'}
      dangerouslySetInnerHTML={{ __html: mascotSvg }}
    />
  );
}
