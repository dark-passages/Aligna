import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Check, Palette } from 'lucide-react';
import { OBJECT_COLOR_PRESETS } from '../engine/objectColors';
import { ObjectBackgroundColor } from '../types/model';

interface ObjectColorPickerButtonProps {
  value?: ObjectBackgroundColor;
  onChange: (color: ObjectBackgroundColor) => void;
  title?: string;
  compact?: boolean;
}

export function ObjectColorPickerButton({
  value,
  onChange,
  title = 'Object background color',
  compact = false,
}: ObjectColorPickerButtonProps) {
  const [open, setOpen] = useState(false);
  const [coords, setCoords] = useState<{ left: number; top: number } | null>(null);
  const containerRef = useRef<HTMLDivElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const popoverRef = useRef<HTMLDivElement>(null);

  const currentColor: ObjectBackgroundColor = value || 'white';
  const currentPreset =
    OBJECT_COLOR_PRESETS.find((p) => p.key === currentColor) ||
    OBJECT_COLOR_PRESETS[OBJECT_COLOR_PRESETS.length - 1];

  useLayoutEffect(() => {
    if (!open) {
      setCoords(null);
      return;
    }

    const updatePosition = () => {
      const btn = buttonRef.current;
      if (!btn) return;
      const rect = btn.getBoundingClientRect();
      const pop = popoverRef.current;
      const popW = pop?.offsetWidth || 176;
      const popH = pop?.offsetHeight || 42;
      const margin = 8;
      const vw = window.innerWidth;
      const vh = window.innerHeight;

      let left = rect.left;
      if (left + popW > vw - margin) {
        left = rect.right - popW;
      }
      left = Math.max(margin, Math.min(left, vw - popW - margin));

      let top = rect.bottom + 6;
      if (top + popH > vh - margin) {
        const above = rect.top - popH - 6;
        top = above >= margin ? above : Math.max(margin, vh - popH - margin);
      }
      top = Math.max(margin, Math.min(top, vh - popH - margin));

      setCoords({ left: Math.round(left), top: Math.round(top) });
    };

    updatePosition();
    const raf = requestAnimationFrame(updatePosition);
    window.addEventListener('resize', updatePosition);
    window.addEventListener('scroll', updatePosition, true);
    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener('resize', updatePosition);
      window.removeEventListener('scroll', updatePosition, true);
    };
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const handleOutside = (e: MouseEvent) => {
      const target = e.target as Node;
      if (
        containerRef.current &&
        !containerRef.current.contains(target) &&
        popoverRef.current &&
        !popoverRef.current.contains(target)
      ) {
        setOpen(false);
      }
    };
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', handleOutside);
    window.addEventListener('keydown', handleKey);
    return () => {
      document.removeEventListener('mousedown', handleOutside);
      window.removeEventListener('keydown', handleKey);
    };
  }, [open]);

  return (
    <div ref={containerRef} className="relative inline-flex">
      <button
        ref={buttonRef}
        type="button"
        onClick={(e) => {
          e.stopPropagation();
          setOpen((v) => !v);
        }}
        title={title}
        aria-label={title}
        aria-expanded={open}
        className={`flex items-center gap-1 bg-white hover:bg-slate-50 border border-slate-200 rounded text-slate-700 cursor-pointer ${
          compact ? 'px-1.5 py-1 text-[10px]' : 'px-2 py-1 text-[11px]'
        }`}
      >
        <Palette className="w-3 h-3 text-slate-500" />
        <span
          className="w-3 h-3 rounded-sm border border-slate-300 shrink-0"
          style={{ backgroundColor: currentPreset.swatch }}
        />
      </button>

      {open &&
        createPortal(
          <div
            ref={popoverRef}
            onClick={(e) => e.stopPropagation()}
            onMouseDown={(e) => e.stopPropagation()}
            style={{
              left: `${coords?.left ?? -9999}px`,
              top: `${coords?.top ?? -9999}px`,
              visibility: coords ? 'visible' : 'hidden',
            }}
            className="fixed z-[160] max-w-[calc(100vw-16px)] bg-white border border-slate-200 rounded-md shadow-lg p-2 flex items-center flex-wrap gap-1.5"
          >
            {OBJECT_COLOR_PRESETS.map((preset) => {
              const active = preset.key === currentColor;
              return (
                <button
                  key={preset.key}
                  type="button"
                  onClick={() => {
                    onChange(preset.key);
                    setOpen(false);
                  }}
                  title={preset.label}
                  aria-label={`Color ${preset.label}`}
                  className={`w-5 h-5 rounded-full border cursor-pointer flex items-center justify-center transition-transform hover:scale-110 ${
                    active
                      ? 'ring-2 ring-blue-600 ring-offset-1 border-slate-400'
                      : 'border-slate-300'
                  }`}
                  style={{ backgroundColor: preset.swatch }}
                >
                  {active && (
                    <Check
                      className={`w-3 h-3 ${
                        preset.key === 'white' ? 'text-slate-700' : 'text-white'
                      }`}
                    />
                  )}
                </button>
              );
            })}
          </div>,
          document.body
        )}
    </div>
  );
}
