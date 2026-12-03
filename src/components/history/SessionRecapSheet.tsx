import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { X, Share2, Copy, Download } from 'lucide-react';
import { drawRecap, canvasToBlob } from '../../lib/recapImage';
import { recapText, type SessionRecap } from '../../lib/sessionRecap';

interface Props {
  recap: SessionRecap;
  /** Club web address (settings.app_url); shown on the card and in the text. */
  link?: string;
  onClose: () => void;
  showToast: (msg: string) => void;
}

/** Full-screen sheet with the recap picture and Share / Copy / Save buttons. */
export default function SessionRecapSheet({ recap, link, onClose, showToast }: Props) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [ready, setReady] = useState(false);
  const [busy, setBusy] = useState(false);
  const text = recapText(recap, link);
  const fileName = `session-recap-${recap.dateLabel.replace(/[^a-z0-9]+/gi, '-').toLowerCase()}.png`;
  const footer = link ? link.replace(/^https?:\/\//, '') : '';

  useEffect(() => {
    let alive = true;
    if (canvasRef.current) {
      drawRecap(canvasRef.current, recap, footer).then(() => { if (alive) setReady(true); });
    }
    return () => { alive = false; };
  }, [recap, footer]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    document.body.style.overflow = 'hidden';
    return () => {
      window.removeEventListener('keydown', onKey);
      document.body.style.overflow = '';
    };
  }, [onClose]);

  const getFile = async (): Promise<File | null> => {
    if (!canvasRef.current) return null;
    const blob = await canvasToBlob(canvasRef.current);
    return blob ? new File([blob], fileName, { type: 'image/png' }) : null;
  };

  const copyText = async () => {
    try {
      await navigator.clipboard.writeText(text);
      showToast('Recap text copied');
    } catch {
      showToast('Could not copy');
    }
  };

  const save = async () => {
    const file = await getFile();
    if (!file) return;
    const url = URL.createObjectURL(file);
    const a = document.createElement('a');
    a.href = url;
    a.download = fileName;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  const share = async () => {
    setBusy(true);
    try {
      const file = await getFile();
      if (file && navigator.canShare?.({ files: [file] })) {
        await navigator.share({ files: [file], text });
      } else if (navigator.share) {
        await navigator.share({ title: 'Session wrapped', text });
      } else {
        await save();
        await copyText();
      }
    } catch (e) {
      // AbortError = the person closed the share sheet; nothing to report.
      if ((e as Error)?.name !== 'AbortError') showToast('Sharing is not available here');
    } finally {
      setBusy(false);
    }
  };

  return createPortal(
    <div
      onClick={onClose}
      className="fixed inset-0 z-[9999] flex flex-col items-center justify-center gap-4 p-4"
      style={{ background: 'rgba(0,0,0,0.85)', backdropFilter: 'blur(4px)' }}
      role="dialog"
      aria-label="Session recap"
    >
      <div onClick={e => e.stopPropagation()} className="w-full max-w-sm flex flex-col gap-3">
        <div className="flex items-center justify-between">
          <div className="text-sm font-semibold text-slate-100">Share the recap</div>
          <button onClick={onClose} aria-label="Close" className="w-8 h-8 rounded-full bg-white/10 flex items-center justify-center text-slate-300">
            <X size={16} />
          </button>
        </div>
        <canvas
          ref={canvasRef}
          className="w-full h-auto rounded-2xl border border-white/15"
          style={{ aspectRatio: '4 / 5', maxHeight: '62vh', objectFit: 'contain', opacity: ready ? 1 : 0.4, transition: 'opacity .2s' }}
        />
        <button
          onClick={share}
          disabled={!ready || busy}
          className="w-full py-3 rounded-xl btn-gradient hover:brightness-110 text-white text-sm font-semibold flex items-center justify-center gap-2 disabled:opacity-60"
        >
          <Share2 size={15} /> Share to WhatsApp, Instagram…
        </button>
        <div className="grid grid-cols-2 gap-2">
          <button onClick={copyText} className="py-2.5 rounded-xl bg-white/[0.06] border border-violet-400/20 text-violet-200 text-xs font-semibold flex items-center justify-center gap-1.5">
            <Copy size={13} /> Copy text
          </button>
          <button onClick={save} disabled={!ready} className="py-2.5 rounded-xl bg-white/[0.06] border border-violet-400/20 text-violet-200 text-xs font-semibold flex items-center justify-center gap-1.5 disabled:opacity-60">
            <Download size={13} /> Save picture
          </button>
        </div>
      </div>
    </div>,
    document.body,
  );
}
