import { useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { Check, ChevronDown, Search, X } from 'lucide-react';
import { DmnDecisionTable, DmnDrdGraph } from '../types/model';
import { DmnTableIcon, ExpressionBracesIcon } from './TaskIcons';

interface DecisionRefPickerProps {
  value: string;
  decisions: DmnDecisionTable[];
  drds: DmnDrdGraph[];
  onSelect: (decisionKey: string) => void;
  placeholder?: string;
}

export function DecisionRefPicker({
  value,
  decisions,
  drds,
  onSelect,
  placeholder = 'Select decisionRef...',
}: DecisionRefPickerProps) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open]);

  const drdNameById = useMemo(() => {
    const map = new Map<string, string>();
    for (const drd of drds) map.set(drd.id, drd.name);
    return map;
  }, [drds]);

  const sortedDecisions = useMemo(() => {
    return [...decisions].sort((a, b) => {
      const nameCmp = (a.name || a.decisionKey).localeCompare(
        b.name || b.decisionKey,
        undefined,
        { sensitivity: 'base', numeric: true }
      );
      if (nameCmp !== 0) return nameCmp;
      return a.decisionKey.localeCompare(b.decisionKey, undefined, {
        sensitivity: 'base',
        numeric: true,
      });
    });
  }, [decisions]);

  const selectedDec = useMemo(
    () =>
      decisions.find((d) => d.decisionKey === value || d.id === value),
    [decisions, value]
  );

  const filteredDecisions = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return sortedDecisions;
    return sortedDecisions.filter((d) => {
      const drdName = (d.drdId ? drdNameById.get(d.drdId) : drds[0]?.name) || '';
      return (
        d.name.toLowerCase().includes(q) ||
        d.decisionKey.toLowerCase().includes(q) ||
        drdName.toLowerCase().includes(q)
      );
    });
  }, [sortedDecisions, query, drdNameById, drds]);

  return (
    <>
      <button
        type="button"
        onClick={() => {
          setQuery('');
          setOpen(true);
        }}
        className="w-full px-2.5 py-1.5 text-xs border border-slate-200 rounded-md bg-white hover:border-slate-300 flex items-center justify-between gap-2 text-left cursor-pointer"
      >
        <span className="flex items-center gap-1.5 min-w-0 flex-1">
          {selectedDec ? (
            <>
              {selectedDec.decisionKind === 'literalExpression' ? (
                <ExpressionBracesIcon size={13} />
              ) : (
                <DmnTableIcon size={13} />
              )}
              <span className="font-medium text-slate-900 truncate">
                {selectedDec.name}
              </span>
              <span className="text-[11px] font-mono text-slate-500 truncate">
                ({selectedDec.decisionKey})
              </span>
            </>
          ) : value ? (
            <span className="font-mono text-amber-700 truncate">{value}</span>
          ) : (
            <span className="text-slate-400 truncate">{placeholder}</span>
          )}
        </span>
        <ChevronDown className="w-3.5 h-3.5 text-slate-400 shrink-0" />
      </button>

      {open &&
        createPortal(
          <div
            className="fixed inset-0 z-[110] flex items-center justify-center bg-slate-900/35 p-4"
            onClick={() => setOpen(false)}
          >
            <div
              role="dialog"
              aria-modal="true"
              aria-label="Select decisionRef"
              onClick={(e) => e.stopPropagation()}
              className="w-full max-w-lg bg-white border border-slate-200 rounded-lg shadow-2xl overflow-hidden flex flex-col max-h-[80vh]"
            >
              <div className="flex items-center justify-between border-b border-slate-200 bg-slate-50 px-4 py-2.5 shrink-0">
                <div className="flex items-center gap-2">
                  <span className="text-xs font-semibold text-slate-900">
                    Select decisionRef ({sortedDecisions.length})
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => setOpen(false)}
                  className="p-1 text-slate-400 hover:text-slate-700 rounded cursor-pointer"
                  aria-label="Close decisionRef picker"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div className="p-3 border-b border-slate-100 shrink-0">
                <div className="flex items-center gap-2 px-3 py-2 bg-slate-50 border border-slate-200 rounded-md">
                  <Search className="w-4 h-4 text-slate-400 shrink-0" />
                  <input
                    type="text"
                    value={query}
                    onChange={(e) => setQuery(e.target.value)}
                    placeholder="Search by decision name, decisionRef key, or DRD..."
                    className="w-full bg-transparent text-xs text-slate-900 placeholder:text-slate-400 focus:outline-none"
                    autoFocus
                  />
                  {query && (
                    <button
                      type="button"
                      onClick={() => setQuery('')}
                      className="text-slate-400 hover:text-slate-700 cursor-pointer"
                      aria-label="Clear filter"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
              </div>

              <div className="flex-1 overflow-y-auto min-h-[220px]">
                {value && !query.trim() && (
                  <button
                    type="button"
                    onClick={() => {
                      onSelect('');
                      setOpen(false);
                    }}
                    className="w-full px-4 py-2 text-left text-xs text-slate-500 hover:bg-red-50 hover:text-red-700 border-b border-slate-100 flex items-center justify-between cursor-pointer"
                  >
                    <span>Clear decisionRef binding</span>
                    <X className="w-3.5 h-3.5" />
                  </button>
                )}

                {filteredDecisions.length === 0 ? (
                  <div className="p-8 text-center text-xs text-slate-500">
                    No matching DMN tables or FEEL expressions found.
                  </div>
                ) : (
                  <div className="divide-y divide-slate-100">
                    {filteredDecisions.map((dec) => {
                      const isExpr = dec.decisionKind === 'literalExpression';
                      const drdName =
                        (dec.drdId ? drdNameById.get(dec.drdId) : drds[0]?.name) ||
                        'Main DRD';
                      const isSelected =
                        value === dec.decisionKey || value === dec.id;
                      return (
                        <button
                          key={dec.id}
                          type="button"
                          onClick={() => {
                            onSelect(dec.decisionKey);
                            setOpen(false);
                          }}
                          className={`w-full text-left px-4 py-2.5 flex items-center justify-between gap-3 cursor-pointer transition-colors ${
                            isSelected
                              ? isExpr
                                ? 'bg-violet-50 text-violet-900'
                                : 'bg-blue-50 text-blue-900'
                              : 'hover:bg-slate-50'
                          }`}
                        >
                          <div className="flex items-center gap-2.5 min-w-0 flex-1">
                            {isExpr ? (
                              <ExpressionBracesIcon size={14} />
                            ) : (
                              <DmnTableIcon size={14} />
                            )}
                            <div className="min-w-0 flex-1">
                              <div className="flex items-center gap-1.5">
                                <span className="text-xs font-semibold text-slate-900 truncate">
                                  {dec.name}
                                </span>
                                {isSelected && (
                                  <Check
                                    className={`w-3.5 h-3.5 shrink-0 ${
                                      isExpr ? 'text-violet-600' : 'text-blue-600'
                                    }`}
                                  />
                                )}
                              </div>
                              <p className="text-[11px] font-mono text-slate-500 truncate">
                                {dec.decisionKey} · {drdName}
                              </p>
                            </div>
                          </div>
                          <span className="text-[11px] text-slate-500 shrink-0 tabular-nums">
                            {isExpr
                              ? 'FEEL'
                              : `${dec.inputs.length} in · ${dec.outputs.length} out`}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>
            </div>
          </div>,
          document.body
        )}
    </>
  );
}
