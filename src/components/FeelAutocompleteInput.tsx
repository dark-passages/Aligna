import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { FEEL_REFERENCE_ENTRIES } from '../engine/feelReference';
import { FlattenedSchemaVariable } from '../types/model';

export interface FeelCompletionItem {
  id: string;
  label: string;
  insertText: string;
  detail: string;
  kind: 'variable' | 'property' | 'function' | 'keyword' | 'snippet' | 'operator';
}

interface FeelAutocompleteInputProps {
  value: string;
  onChange: (next: string) => void;
  schemaVariables?: FlattenedSchemaVariable[];
  extraIdentifiers?: { name: string; detail?: string }[];
  multiline?: boolean;
  rows?: number;
  placeholder?: string;
  className?: string;
  inputRef?: React.RefObject<HTMLInputElement | null>;
  textareaRef?: React.RefObject<HTMLTextAreaElement | null>;
  ariaLabel?: string;
  spellCheck?: boolean;
  manualOnly?: boolean;
  onKeyDown?: (e: React.KeyboardEvent<HTMLInputElement | HTMLTextAreaElement>) => void;
  onBlur?: (e: React.FocusEvent<HTMLInputElement | HTMLTextAreaElement>) => void;
}

export function FeelAutocompleteInput({
  value,
  onChange,
  schemaVariables = [],
  extraIdentifiers = [],
  multiline = false,
  rows = 3,
  placeholder,
  className = '',
  inputRef: externalInputRef,
  textareaRef: externalTextareaRef,
  ariaLabel,
  spellCheck = false,
  manualOnly = false,
  onKeyDown,
  onBlur,
}: FeelAutocompleteInputProps) {
  const internalInputRef = useRef<HTMLInputElement>(null);
  const internalTextareaRef = useRef<HTMLTextAreaElement>(null);
  const activeElRef = multiline
    ? externalTextareaRef || internalTextareaRef
    : externalInputRef || internalInputRef;

  const [cursorPos, setCursorPos] = useState(0);
  const [open, setOpen] = useState(false);
  const [selectedIdx, setSelectedIdx] = useState(0);
  const [forceOpen, setForceOpen] = useState(false);
  const [popoverCoords, setPopoverCoords] = useState<{ left: number; top: number } | null>(null);
  const containerRef = useRef<HTMLDivElement>(null);
  const popoverRef = useRef<HTMLDivElement>(null);

  const tokenContext = useMemo(() => {
    const before = value.slice(0, cursorPos);
    const match = before.match(/([a-zA-Z_$][a-zA-Z0-9_$. ]*)$/);
    if (!match) {
      return { token: '', start: cursorPos, dotPrefix: '', query: '' };
    }
    const raw = match[1];
    // Trim leading spaces in multi-word matching only after operators/spaces
    const cleanMatch = before.match(/([a-zA-Z_$][a-zA-Z0-9_$.]*)$/);
    const token = cleanMatch ? cleanMatch[1] : raw.trimStart();
    const start = cursorPos - token.length;
    const lastDot = token.lastIndexOf('.');
    if (lastDot >= 0) {
      return {
        token,
        start,
        dotPrefix: token.slice(0, lastDot),
        query: token.slice(lastDot + 1),
      };
    }
    return { token, start, dotPrefix: '', query: token };
  }, [value, cursorPos]);

  const suggestions: FeelCompletionItem[] = useMemo(() => {
    const items: FeelCompletionItem[] = [];
    const seen = new Set<string>();
    const add = (item: FeelCompletionItem) => {
      const k = `${item.kind}:${item.label}`;
      if (!seen.has(k)) {
        seen.add(k);
        items.push(item);
      }
    };

    const { dotPrefix, query } = tokenContext;
    const qLower = query.toLowerCase();

    if (dotPrefix) {
      // Suggest child paths under dotPrefix (e.g. "applicant.")
      const prefixDot = `${dotPrefix}.`;
      for (const v of schemaVariables) {
        if (v.path.startsWith(prefixDot)) {
          const rest = v.path.slice(prefixDot.length);
          const nextSeg = rest.split('.')[0];
          if (nextSeg && nextSeg.toLowerCase().includes(qLower)) {
            add({
              id: `prop_${v.path}`,
              label: nextSeg,
              insertText: `${dotPrefix}.${nextSeg}`,
              detail: v.friendlyName ? `${v.type} · ${v.friendlyName}` : v.type,
              kind: 'property',
            });
          }
        }
      }
      // Temporal property hints
      ['year', 'month', 'day', 'weekday', 'hour', 'minute', 'second'].forEach((tp) => {
        if (tp.includes(qLower)) {
          add({
            id: `tprop_${tp}`,
            label: tp,
            insertText: `${dotPrefix}.${tp}`,
            detail: 'FEEL temporal property',
            kind: 'property',
          });
        }
      });
      return items.slice(0, 14);
    }

    if (!forceOpen && !query) return [];

    // 1. Extra local identifiers (inputVariables / BKM names)
    for (const ex of extraIdentifiers) {
      if (!qLower || ex.name.toLowerCase().includes(qLower)) {
        add({
          id: `ext_${ex.name}`,
          label: ex.name,
          insertText: ex.name,
          detail: ex.detail || 'Input / local',
          kind: 'variable',
        });
      }
    }

    // 2. Top-level & full schema variable paths
    const rootsAdded = new Set<string>();
    for (const v of schemaVariables) {
      const root = v.path.split('.')[0];
      if (root && !rootsAdded.has(root) && root !== v.path) {
        rootsAdded.add(root);
        if (!qLower || root.toLowerCase().includes(qLower)) {
          add({
            id: `root_${root}`,
            label: root,
            insertText: root,
            detail: 'Schema object',
            kind: 'variable',
          });
        }
      }
      if (
        !qLower ||
        v.path.toLowerCase().includes(qLower) ||
        (v.friendlyName || '').toLowerCase().includes(qLower)
      ) {
        add({
          id: `var_${v.path}`,
          label: v.path,
          insertText: v.path,
          detail: v.friendlyName ? `${v.type} · ${v.friendlyName}` : v.type,
          kind: 'variable',
        });
      }
    }

    // 3. Built-in FEEL functions, keywords, and snippets
    for (const ref of FEEL_REFERENCE_ENTRIES) {
      if (
        !qLower ||
        ref.label.toLowerCase().includes(qLower) ||
        ref.insertText.toLowerCase().includes(qLower)
      ) {
        add({
          id: ref.id,
          label: ref.label,
          insertText: ref.insertText,
          detail: ref.signature,
          kind: ref.kind,
        });
      }
    }

    return items.slice(0, 14);
  }, [tokenContext, forceOpen, extraIdentifiers, schemaVariables]);

  useEffect(() => {
    setSelectedIdx(0);
    if (
      suggestions.length > 0 &&
      (forceOpen ||
        (!manualOnly &&
          (tokenContext.query.length >= 1 || tokenContext.dotPrefix.length >= 1)))
    ) {
      setOpen(true);
    } else if (suggestions.length === 0 || (manualOnly && !forceOpen)) {
      setOpen(false);
    }
  }, [suggestions.length, forceOpen, manualOnly, tokenContext.query, tokenContext.dotPrefix]);

  useLayoutEffect(() => {
    if (!open || suggestions.length === 0) {
      setPopoverCoords(null);
      return;
    }

    const updatePosition = () => {
      const anchor = containerRef.current;
      if (!anchor) return;
      const rect = anchor.getBoundingClientRect();
      const pop = popoverRef.current;
      const popW = pop?.offsetWidth || Math.min(320, window.innerWidth - 16);
      const popH = pop?.offsetHeight || 256;
      const margin = 8;
      const vw = window.innerWidth;
      const vh = window.innerHeight;

      const left = Math.max(margin, Math.min(rect.left, vw - popW - margin));
      let top = rect.bottom + 4;
      if (top + popH > vh - margin) {
        const above = rect.top - popH - 4;
        top = above >= margin ? above : Math.max(margin, vh - popH - margin);
      }
      top = Math.max(margin, Math.min(top, vh - popH - margin));
      setPopoverCoords({ left: Math.round(left), top: Math.round(top) });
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
  }, [open, suggestions.length]);

  useEffect(() => {
    const onDocDown = (e: MouseEvent) => {
      const target = e.target as Node;
      if (
        containerRef.current &&
        !containerRef.current.contains(target) &&
        (!popoverRef.current || !popoverRef.current.contains(target))
      ) {
        setOpen(false);
        setForceOpen(false);
      }
    };
    document.addEventListener('mousedown', onDocDown);
    return () => document.removeEventListener('mousedown', onDocDown);
  }, []);

  const applyCompletion = (item: FeelCompletionItem) => {
    const start = tokenContext.start;
    const before = value.slice(0, start);
    const after = value.slice(cursorPos);
    const nextValue = `${before}${item.insertText}${after}`;
    onChange(nextValue);
    setOpen(false);
    setForceOpen(false);

    requestAnimationFrame(() => {
      const el = activeElRef.current;
      if (!el) return;
      el.focus();
      const parenIdx = item.insertText.indexOf('()');
      const nextCursor =
        parenIdx >= 0 ? start + parenIdx + 1 : start + item.insertText.length;
      el.setSelectionRange(nextCursor, nextCursor);
      setCursorPos(nextCursor);
    });
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement | HTMLTextAreaElement>) => {
    if ((e.ctrlKey || e.metaKey) && e.code === 'Space') {
      e.preventDefault();
      setCursorPos(e.currentTarget.selectionStart ?? value.length);
      setForceOpen(true);
      setOpen(true);
      return;
    }

    if (open && suggestions.length > 0) {
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        setSelectedIdx((i) => (i + 1) % suggestions.length);
        return;
      }
      if (e.key === 'ArrowUp') {
        e.preventDefault();
        setSelectedIdx((i) => (i - 1 + suggestions.length) % suggestions.length);
        return;
      }
      if (e.key === 'Tab' || (e.key === 'Enter' && !multiline)) {
        e.preventDefault();
        applyCompletion(suggestions[selectedIdx] || suggestions[0]);
        return;
      }
      if (e.key === 'Enter' && multiline && open) {
        e.preventDefault();
        applyCompletion(suggestions[selectedIdx] || suggestions[0]);
        return;
      }
      if (e.key === 'Escape') {
        e.preventDefault();
        setOpen(false);
        setForceOpen(false);
        return;
      }
    }

    onKeyDown?.(e);
  };

  const badgeColors: Record<FeelCompletionItem['kind'], string> = {
    variable: 'text-blue-700 bg-blue-50',
    property: 'text-emerald-700 bg-emerald-50',
    function: 'text-violet-700 bg-violet-50',
    keyword: 'text-amber-700 bg-amber-50',
    snippet: 'text-slate-700 bg-slate-100',
    operator: 'text-rose-700 bg-rose-50',
  };

  return (
    <div ref={containerRef} className="relative w-full">
      {multiline ? (
        <textarea
          ref={activeElRef as React.RefObject<HTMLTextAreaElement>}
          value={value}
          rows={rows}
          aria-label={ariaLabel}
          placeholder={placeholder}
          spellCheck={spellCheck}
          className={className}
          onChange={(e) => {
            setForceOpen(false);
            setCursorPos(e.target.selectionStart ?? e.target.value.length);
            onChange(e.target.value);
          }}
          onClick={(e) => setCursorPos(e.currentTarget.selectionStart ?? 0)}
          onKeyUp={(e) => {
            if (!['ArrowDown', 'ArrowUp', 'Enter', 'Escape', 'Tab'].includes(e.key)) {
              setCursorPos(e.currentTarget.selectionStart ?? 0);
            }
          }}
          onKeyDown={handleKeyDown}
          onBlur={onBlur}
        />
      ) : (
        <input
          ref={activeElRef as React.RefObject<HTMLInputElement>}
          type="text"
          value={value}
          aria-label={ariaLabel}
          placeholder={placeholder}
          spellCheck={spellCheck}
          className={className}
          onChange={(e) => {
            setForceOpen(false);
            setCursorPos(e.target.selectionStart ?? e.target.value.length);
            onChange(e.target.value);
          }}
          onClick={(e) => setCursorPos(e.currentTarget.selectionStart ?? 0)}
          onKeyUp={(e) => {
            if (!['ArrowDown', 'ArrowUp', 'Enter', 'Escape', 'Tab'].includes(e.key)) {
              setCursorPos(e.currentTarget.selectionStart ?? 0);
            }
          }}
          onKeyDown={handleKeyDown}
          onBlur={onBlur}
        />
      )}

      {open &&
        suggestions.length > 0 &&
        createPortal(
          <div
            ref={popoverRef}
            style={{
              left: `${popoverCoords?.left ?? -9999}px`,
              top: `${popoverCoords?.top ?? -9999}px`,
              visibility: popoverCoords ? 'visible' : 'hidden',
            }}
            className="fixed z-[150] w-80 max-w-[calc(100vw-16px)] bg-white border border-slate-200 rounded-md shadow-lg overflow-hidden"
            role="listbox"
          >
            <div className="px-2.5 py-1 bg-slate-50 border-b border-slate-100 flex items-center justify-between text-[10px] text-slate-500">
              <span>FEEL Suggestions</span>
              <span>Tab / Enter to insert</span>
            </div>
            <div className="max-h-56 overflow-y-auto divide-y divide-slate-100">
              {suggestions.map((item, idx) => (
                <button
                  key={item.id}
                  type="button"
                  onMouseDown={(e) => {
                    e.preventDefault();
                    applyCompletion(item);
                  }}
                  onMouseEnter={() => setSelectedIdx(idx)}
                  className={`w-full px-2.5 py-1.5 text-left flex items-center justify-between gap-2 text-xs cursor-pointer ${
                    idx === selectedIdx ? 'bg-blue-50/90' : 'hover:bg-slate-50'
                  }`}
                >
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-1.5">
                      <span className="font-mono font-semibold text-slate-900 truncate">
                        {item.label}
                      </span>
                    </div>
                    <p className="text-[10px] text-slate-500 truncate">{item.detail}</p>
                  </div>
                  <span
                    className={`text-[9px] font-semibold uppercase px-1.5 py-0.5 rounded shrink-0 ${badgeColors[item.kind]}`}
                  >
                    {item.kind}
                  </span>
                </button>
              ))}
            </div>
          </div>,
          document.body
        )}
    </div>
  );
}
