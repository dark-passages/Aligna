import { useEffect, useRef, useState } from 'react';
import { Pencil } from 'lucide-react';

interface EditablePanelTitleProps {
  value: string;
  onChange: (nextValue: string) => void;
  placeholder?: string;
  subtitle?: string;
  readOnly?: boolean;
  multiline?: boolean;
  allowEmpty?: boolean;
  ariaLabel?: string;
  rightSlot?: React.ReactNode;
}

export function EditablePanelTitle({
  value,
  onChange,
  placeholder = 'Untitled',
  subtitle,
  readOnly = false,
  multiline = false,
  allowEmpty = false,
  ariaLabel = 'Edit object title',
  rightSlot,
}: EditablePanelTitleProps) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(value);
  const inputRef = useRef<HTMLInputElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    if (!editing) {
      setDraft(value);
    }
  }, [value, editing]);

  useEffect(() => {
    if (!editing) return;
    const el = multiline ? textareaRef.current : inputRef.current;
    if (el) {
      el.focus();
      el.select();
    }
  }, [editing, multiline]);

  const commit = () => {
    setEditing(false);
    const trimmed = draft.trim();
    if (!trimmed && !allowEmpty) {
      setDraft(value);
      return;
    }
    const next = allowEmpty ? draft : trimmed;
    if (next !== value) {
      onChange(next);
    }
  };

  const cancel = () => {
    setDraft(value);
    setEditing(false);
  };

  return (
    <div className="min-w-0 flex-1">
      <div className="flex items-start justify-between gap-2">
        {editing && !readOnly ? (
          multiline ? (
            <textarea
              ref={textareaRef}
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              onBlur={commit}
              onKeyDown={(e) => {
                if (e.key === 'Escape') {
                  e.preventDefault();
                  cancel();
                } else if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
                  e.preventDefault();
                  commit();
                }
              }}
              rows={2}
              aria-label={ariaLabel}
              placeholder={placeholder}
              className="w-full px-2 py-1 text-sm font-bold font-display text-slate-900 bg-white border border-blue-500 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-500/20"
            />
          ) : (
            <input
              ref={inputRef}
              type="text"
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              onBlur={commit}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  commit();
                } else if (e.key === 'Escape') {
                  e.preventDefault();
                  cancel();
                }
              }}
              aria-label={ariaLabel}
              placeholder={placeholder}
              className="w-full px-2 py-0.5 text-sm font-bold font-display text-slate-900 bg-white border border-blue-500 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-500/20"
            />
          )
        ) : readOnly ? (
          <h3 className="font-display text-sm font-bold text-slate-900 leading-snug break-words">
            {value || placeholder}
          </h3>
        ) : (
          <button
            type="button"
            onClick={() => {
              setDraft(value);
              setEditing(true);
            }}
            title="Click to rename"
            aria-label={ariaLabel}
            className="group inline-flex items-center gap-1.5 min-w-0 max-w-full text-left rounded px-1 -mx-1 py-0.5 hover:bg-slate-100 transition-colors cursor-text"
          >
            <span className="font-display text-sm font-bold text-slate-900 leading-snug break-words">
              {value || <span className="text-slate-400 italic font-semibold">{placeholder}</span>}
            </span>
            <Pencil className="w-3 h-3 text-slate-400 opacity-0 group-hover:opacity-100 shrink-0 transition-opacity" />
          </button>
        )}
        {rightSlot ? <div className="shrink-0 flex items-center gap-1">{rightSlot}</div> : null}
      </div>
      {subtitle ? (
        <p className="text-[11px] font-medium text-slate-500 mt-0.5 truncate">{subtitle}</p>
      ) : null}
    </div>
  );
}
