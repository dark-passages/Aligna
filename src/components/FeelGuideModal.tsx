import { useMemo, useState } from 'react';
import { BookOpen, Copy, Check, Plus, Search, X } from 'lucide-react';
import {
  FEEL_REFERENCE_ENTRIES,
  FeelDocCategory,
  FeelReferenceEntry,
} from '../engine/feelReference';

interface FeelGuideModalProps {
  open: boolean;
  onClose: () => void;
  onInsertSnippet?: (snippet: string) => void;
}

const CATEGORIES: ('All' | FeelDocCategory)[] = [
  'All',
  'Syntax & Types',
  'Control & Loops',
  'Unary Tests',
  'String',
  'List',
  'Numeric',
  'Temporal & Range',
  'Context & Boolean',
];

export function FeelGuideModal({
  open,
  onClose,
  onInsertSnippet,
}: FeelGuideModalProps) {
  const [category, setCategory] = useState<'All' | FeelDocCategory>('All');
  const [query, setQuery] = useState('');
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return FEEL_REFERENCE_ENTRIES.filter((entry) => {
      if (category !== 'All' && entry.category !== category) return false;
      if (!q) return true;
      return (
        entry.label.toLowerCase().includes(q) ||
        entry.signature.toLowerCase().includes(q) ||
        entry.description.toLowerCase().includes(q) ||
        entry.example.toLowerCase().includes(q)
      );
    });
  }, [category, query]);

  if (!open) return null;

  const copyExample = (entry: FeelReferenceEntry) => {
    navigator.clipboard?.writeText(entry.example);
    setCopiedId(entry.id);
    setTimeout(() => setCopiedId((cur) => (cur === entry.id ? null : cur)), 1500);
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-[1px] flex items-center justify-center p-4"
      onClick={onClose}
    >
      <div
        className="bg-white border border-slate-200 rounded-xl shadow-2xl w-full max-w-4xl max-h-[85vh] flex flex-col overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between bg-slate-50">
          <div className="flex items-center gap-2.5">
            <BookOpen className="w-4 h-4 text-violet-600" />
            <div>
              <h2 className="font-display text-sm font-bold text-slate-900">
                Complete FEEL Language Guide (DMN 1.3)
              </h2>
              <p className="text-[11px] text-slate-500">
                Friendly Enough Expression Language syntax, unary tests, ranges, temporals, and built-in functions. Tip: press Ctrl+Space while typing for live suggestions.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 text-slate-500 hover:text-slate-800 rounded-md hover:bg-slate-200/70 cursor-pointer"
            aria-label="Close FEEL Guide"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="px-5 py-3 border-b border-slate-200 space-y-2.5 bg-white">
          <div className="relative">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search FEEL functions, syntax, loops, ranges, unary tests..."
              className="w-full pl-8 pr-8 py-1.5 text-xs border border-slate-200 rounded-md bg-slate-50 focus:bg-white focus:outline-none focus:border-violet-400"
            />
            {query && (
              <button
                type="button"
                onClick={() => setQuery('')}
                className="p-0.5 text-slate-400 hover:text-slate-700 absolute right-2.5 top-1/2 -translate-y-1/2 cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>

          <div className="flex flex-wrap gap-1">
            {CATEGORIES.map((cat) => (
              <button
                key={cat}
                type="button"
                onClick={() => setCategory(cat)}
                className={`px-2.5 py-1 text-[11px] font-medium rounded-md border transition-colors cursor-pointer ${
                  category === cat
                    ? 'bg-violet-50 text-violet-800 border-violet-300'
                    : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50'
                }`}
              >
                {cat}
              </button>
            ))}
          </div>
        </div>

        <div className="flex-1 overflow-y-auto p-5 grid grid-cols-1 md:grid-cols-2 gap-3 bg-slate-50/50">
          {filtered.length === 0 ? (
            <div className="col-span-2 py-12 text-center text-xs text-slate-500">
              No FEEL reference items match "{query}".
            </div>
          ) : (
            filtered.map((entry) => (
              <div
                key={entry.id}
                className="bg-white border border-slate-200 rounded-lg p-3.5 flex flex-col justify-between gap-2"
              >
                <div>
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <span className="font-mono text-xs font-bold text-slate-900">
                        {entry.label}
                      </span>
                      <p className="font-mono text-[11px] text-violet-700 mt-0.5 break-all">
                        {entry.signature}
                      </p>
                    </div>
                    <span className="text-[10px] font-medium text-slate-500 bg-slate-100 px-1.5 py-0.5 rounded shrink-0">
                      {entry.category}
                    </span>
                  </div>
                  <p className="text-xs text-slate-600 mt-1.5 leading-relaxed">
                    {entry.description}
                  </p>
                </div>

                <div className="pt-2 border-t border-slate-100 space-y-1.5">
                  <div className="bg-slate-900 text-slate-100 rounded px-2.5 py-1.5 font-mono text-[11px] flex items-center justify-between gap-2">
                    <span className="truncate" title={entry.example}>
                      {entry.example}
                    </span>
                    <button
                      type="button"
                      onClick={() => copyExample(entry)}
                      className="text-slate-400 hover:text-white shrink-0 cursor-pointer"
                      title="Copy example"
                    >
                      {copiedId === entry.id ? (
                        <Check className="w-3.5 h-3.5 text-emerald-400" />
                      ) : (
                        <Copy className="w-3.5 h-3.5" />
                      )}
                    </button>
                  </div>
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[10px] text-slate-500 truncate">
                      {entry.result ? `Result: ${entry.result}` : ''}
                    </span>
                    {onInsertSnippet && (
                      <button
                        type="button"
                        onClick={() => {
                          onInsertSnippet(entry.insertText);
                          onClose();
                        }}
                        className="inline-flex items-center gap-1 px-2 py-0.5 text-[11px] font-medium text-violet-700 bg-violet-50 hover:bg-violet-100 rounded cursor-pointer shrink-0"
                      >
                        <Plus className="w-3 h-3" />
                        <span>Insert</span>
                      </button>
                    )}
                  </div>
                </div>
              </div>
            ))
          )}
        </div>
      </div>
    </div>
  );
}
