import { useCallback, useEffect, useRef, useState } from 'react';

interface UseResizablePanelOptions {
  storageKey: string;
  defaultWidth: number;
  minWidth: number;
  maxWidth: number;
  /** 'left': panel sits on left edge (dragging right widens). 'right': panel sits on right edge (dragging left widens). */
  side: 'left' | 'right';
}

function readStoredWidth(
  key: string,
  fallback: number,
  min: number,
  max: number
): number {
  try {
    const raw = window.localStorage.getItem(key);
    if (!raw) return fallback;
    const parsed = Number(raw);
    if (!Number.isFinite(parsed)) return fallback;
    return Math.min(max, Math.max(min, Math.round(parsed)));
  } catch {
    return fallback;
  }
}

export function useResizablePanel({
  storageKey,
  defaultWidth,
  minWidth,
  maxWidth,
  side,
}: UseResizablePanelOptions) {
  const [width, setWidth] = useState<number>(() =>
    readStoredWidth(storageKey, defaultWidth, minWidth, maxWidth)
  );
  const [isDragging, setIsDragging] = useState(false);
  const dragOriginRef = useRef<{ startX: number; startWidth: number } | null>(null);

  useEffect(() => {
    try {
      window.localStorage.setItem(storageKey, String(width));
    } catch {
      // Ignore storage quota errors
    }
  }, [storageKey, width]);

  useEffect(() => {
    if (!isDragging) return;
    document.body.style.cursor = 'col-resize';
    document.body.classList.add('select-none');

    const handleMouseMove = (e: MouseEvent) => {
      const origin = dragOriginRef.current;
      if (!origin) return;
      const delta =
        side === 'left'
          ? e.clientX - origin.startX
          : origin.startX - e.clientX;
      const viewportCap = Math.max(minWidth, window.innerWidth - 260);
      const effectiveMax = Math.min(maxWidth, viewportCap);
      const clamped = Math.min(
        effectiveMax,
        Math.max(minWidth, Math.round(origin.startWidth + delta))
      );
      setWidth(clamped);
    };

    const handleMouseUp = () => {
      dragOriginRef.current = null;
      setIsDragging(false);
    };

    window.addEventListener('mousemove', handleMouseMove);
    window.addEventListener('mouseup', handleMouseUp);
    return () => {
      document.body.style.cursor = '';
      document.body.classList.remove('select-none');
      window.removeEventListener('mousemove', handleMouseMove);
      window.removeEventListener('mouseup', handleMouseUp);
    };
  }, [isDragging, minWidth, maxWidth, side]);

  const startResize = useCallback(
    (e: React.MouseEvent) => {
      e.preventDefault();
      dragOriginRef.current = { startX: e.clientX, startWidth: width };
      setIsDragging(true);
    },
    [width]
  );

  const resetWidth = useCallback(() => {
    setWidth(defaultWidth);
  }, [defaultWidth]);

  return { width, isDragging, startResize, resetWidth };
}
