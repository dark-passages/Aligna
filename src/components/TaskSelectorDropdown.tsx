import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Check, ChevronDown } from 'lucide-react';
import { sortByAlpha } from '../engine/sortUtils';
import { DmnDecisionTable } from '../types/model';
import { DmnTableIcon, ExpressionBracesIcon } from './TaskIcons';

interface TaskSelectorDropdownProps {
  decisions: DmnDecisionTable[];
  activeDecisionId: string;
  onSelect: (decisionId: string) => void;
}

export function TaskSelectorDropdown({
  decisions,
  activeDecisionId,
  onSelect,
}: TaskSelectorDropdownProps) {
  const [open, setOpen] = useState(false);
  const [coords, setCoords] = useState<{ left: number; top: number; minWidth: number } | null>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);

  const sortedDecisions = sortByAlpha(
    decisions,
    (d) => `${d.name || d.decisionKey} ${d.decisionKey}`
  );
  const active = decisions.find((d) => d.id === activeDecisionId) || sortedDecisions[0];

  useLayoutEffect(() => {
    if (!open) {
      setCoords(null);
      return;
    }

    const updatePosition = () => {
      const btn = buttonRef.current;
      if (!btn) return;
      const rect = btn.getBoundingClientRect();
      const menu = menuRef.current;
      const minW = Math.max(rect.width, 340);
      const menuW = Math.min(menu?.offsetWidth || minW, window.innerWidth - 16);
      const menuH = menu?.offsetHeight || 280;
      const margin = 8;
      const vw = window.innerWidth;
      const vh = window.innerHeight;

      const left = Math.max(margin, Math.min(rect.left, vw - menuW - margin));
      let top = rect.bottom + 4;
      if (top + menuH > vh - margin) {
        const above = rect.top - menuH - 4;
        top = above >= margin ? above : Math.max(margin, vh - menuH - margin);
      }
      top = Math.max(margin, Math.min(top, vh - menuH - margin));
      setCoords({ left: Math.round(left), top: Math.round(top), minWidth: Math.round(minW) });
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
    const onOutside = (e: MouseEvent) => {
      const target = e.target as Node;
      if (
        buttonRef.current &&
        !buttonRef.current.contains(target) &&
        (!menuRef.current || !menuRef.current.contains(target))
      ) {
        setOpen(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', onOutside);
    window.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onOutside);
      window.removeEventListener('keydown', onKey);
    };
  }, [open]);

  if (!active) return null;
  const activeIsExpr = active.decisionKind === 'literalExpression';
  const activeFriendly = active.name?.trim() || active.decisionKey;
  const showActiveTech = Boolean(active.name?.trim() && active.decisionKey && active.name.trim() !== active.decisionKey);

  return (
    <div className="relative inline-flex min-w-0 max-w-full">
      <button
        ref={buttonRef}
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-label="Select DMN or Expression task"
        title={showActiveTech ? `${activeFriendly} (${active.decisionKey})` : activeFriendly}
        className="px-2.5 py-1.5 text-xs font-medium border border-slate-200 hover:border-slate-300 rounded-md bg-white text-slate-900 flex items-center gap-2 max-w-[min(460px,calc(100vw-240px))] cursor-pointer"
      >
        <span className="shrink-0">
          {activeIsExpr ? <ExpressionBracesIcon size={13} /> : <DmnTableIcon size={13} />}
        </span>
        <span className="min-w-0 flex-1 flex items-center gap-1.5 overflow-hidden">
          <span className="truncate min-w-0 shrink">{activeFriendly}</span>
          {showActiveTech && (
            <span className="text-[11px] font-mono text-slate-400 truncate min-w-0 shrink-[100]">
              ({active.decisionKey})
            </span>
          )}
        </span>
        <ChevronDown className="w-3.5 h-3.5 text-slate-400 shrink-0 ml-auto" />
      </button>

      {open &&
        createPortal(
          <div
            ref={menuRef}
            role="listbox"
            style={{
              left: `${coords?.left ?? -9999}px`,
              top: `${coords?.top ?? -9999}px`,
              minWidth: `${coords?.minWidth ?? 340}px`,
              visibility: coords ? 'visible' : 'hidden',
            }}
            className="fixed z-[160] w-max max-w-[min(680px,calc(100vw-16px))] max-h-[min(340px,calc(100vh-24px))] overflow-y-auto bg-white border border-slate-200 rounded-md shadow-xl p-1 space-y-0.5"
          >
            {sortedDecisions.map((d) => {
              const isExpr = d.decisionKind === 'literalExpression';
              const isSel = d.id === activeDecisionId;
              const friendly = d.name?.trim() || d.decisionKey;
              const showTech = Boolean(d.name?.trim() && d.decisionKey && d.name.trim() !== d.decisionKey);
              return (
                <button
                  key={d.id}
                  type="button"
                  role="option"
                  aria-selected={isSel}
                  title={showTech ? `${friendly} (${d.decisionKey})` : friendly}
                  onClick={() => {
                    onSelect(d.id);
                    setOpen(false);
                  }}
                  className={`w-full px-2.5 py-1.5 text-left text-xs rounded flex items-center gap-2 cursor-pointer transition-colors ${
                    isSel
                      ? isExpr
                        ? 'bg-violet-50 text-violet-800 font-semibold'
                        : 'bg-blue-50 text-blue-800 font-semibold'
                      : 'text-slate-800 hover:bg-slate-50 font-medium'
                  }`}
                >
                  <span className="shrink-0">
                    {isExpr ? <ExpressionBracesIcon size={13} /> : <DmnTableIcon size={13} />}
                  </span>
                  <div className="min-w-0 flex-1 flex items-center gap-1.5 overflow-hidden">
                    <span className="truncate min-w-0 shrink">{friendly}</span>
                    {showTech && (
                      <span className="text-[11px] font-mono text-slate-400 truncate min-w-0 shrink-[100]">
                        ({d.decisionKey})
                      </span>
                    )}
                  </div>
                  {isSel && (
                    <Check
                      className={`w-3.5 h-3.5 shrink-0 ${
                        isExpr ? 'text-violet-600' : 'text-blue-600'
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
