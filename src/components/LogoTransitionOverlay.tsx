import type { CSSProperties } from 'react';
import alignaLogo from '../assets/images/aligna_smart_girl_logo_1796035693223.jpg';

export type LogoTransitionPhase =
  | 'idle'
  | 'boot-center'
  | 'import-from-header'
  | 'import-center'
  | 'to-header';

export interface LogoRect {
  left: number;
  top: number;
  width: number;
  height: number;
}

export const LOGO_BASE_SIZE = 144;

export function getViewportCenterLogoRect(): LogoRect {
  if (typeof window === 'undefined') {
    return { left: 0, top: 0, width: LOGO_BASE_SIZE, height: LOGO_BASE_SIZE };
  }
  const size = Math.min(
    LOGO_BASE_SIZE,
    Math.max(88, Math.round(Math.min(window.innerWidth, window.innerHeight) * 0.32))
  );
  return {
    left: Math.round((window.innerWidth - size) / 2),
    top: Math.round((window.innerHeight - size) / 2),
    width: size,
    height: size,
  };
}

export function getHeaderLogoRect(): LogoRect {
  if (typeof document !== 'undefined') {
    const el = document.querySelector<HTMLElement>('[data-aligna-header-logo="true"]');
    if (el) {
      const r = el.getBoundingClientRect();
      if (r.width > 0 && r.height > 0) {
        return {
          left: r.left,
          top: r.top,
          width: r.width,
          height: r.height,
        };
      }
    }
  }
  return { left: 24, top: 14, width: 28, height: 28 };
}

interface LogoTransitionOverlayProps {
  phase: LogoTransitionPhase;
  rect: LogoRect;
}

export function LogoTransitionOverlay({ phase, rect }: LogoTransitionOverlayProps) {
  if (phase === 'idle') return null;

  const isCentered = phase === 'boot-center' || phase === 'import-center';
  const showBackdrop = phase === 'boot-center' || phase === 'import-center';
  const animateTransform = phase === 'import-center' || phase === 'to-header';
  const durationMs = phase === 'import-center' ? 420 : 540;

  const scale = rect.width / LOGO_BASE_SIZE;

  const logoStyle: CSSProperties = {
    position: 'fixed',
    top: 0,
    left: 0,
    width: `${LOGO_BASE_SIZE}px`,
    height: `${LOGO_BASE_SIZE}px`,
    transformOrigin: 'top left',
    transform: `translate3d(${rect.left}px, ${rect.top}px, 0) scale(${scale})`,
    transition: animateTransform
      ? `transform ${durationMs}ms cubic-bezier(0.22, 1, 0.36, 1), box-shadow ${durationMs}ms ease`
      : 'none',
    willChange: 'transform',
  };

  return (
    <div
      className={`fixed inset-0 z-[100] ${
        phase === 'to-header' ? 'pointer-events-none' : 'pointer-events-auto'
      }`}
      aria-hidden={phase === 'to-header'}
    >
      <div
        className={`absolute inset-0 bg-slate-50/80 backdrop-blur-[2px] transition-opacity duration-400 ${
          showBackdrop ? 'opacity-100' : 'opacity-0'
        }`}
      />

      <div
        style={logoStyle}
        className={`rounded-full flex items-center justify-center ${
          isCentered
            ? 'shadow-[0_20px_50px_rgba(15,23,42,0.22)]'
            : 'shadow-xs'
        }`}
      >
        {isCentered && (
          <span
            className="absolute -inset-2 rounded-full border-2 border-blue-500/30 animate-pulse pointer-events-none"
            aria-hidden="true"
          />
        )}
        <img
          src={alignaLogo}
          alt="Aligna logo"
          referrerPolicy="no-referrer"
          className="w-full h-full rounded-full object-cover border-[4px] border-slate-200 bg-white select-none"
        />
      </div>
    </div>
  );
}
