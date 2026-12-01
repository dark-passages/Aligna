import { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  ChevronDown,
  Database,
  GitBranch,
  Layers,
  Plus,
  Search,
  Sparkles,
  Wand2,
  X,
} from 'lucide-react';
import { generateMeaningfulId } from '../engine/idGenerator';
import { normalizeDmnBooleanCell } from '../engine/juel';
import { sortByAlpha } from '../engine/sortUtils';
import {
  DatabaseSource,
  DmnDecisionTable,
  FlattenedSchemaVariable,
  SchemaFieldType,
  VariableSourceKind,
} from '../types/model';

export interface NewVariableInput {
  path: string;
  friendlyName: string;
  type: SchemaFieldType;
  sourceKind: VariableSourceKind;
  sourceRef?: string;
  dbColumn?: string;
  enumValues?: string[];
  defaultValue?: string;
  description?: string;
}

export interface VariableSuggestionItem {
  path: string;
  badge?: string;
}

interface VariablePickerProps {
  value: string;
  variables: FlattenedSchemaVariable[];
  databaseSources: DatabaseSource[];
  decisions: DmnDecisionTable[];
  suggestedItems?: VariableSuggestionItem[];
  suggestedGroupTitle?: string;
  onSelect: (variablePath: string, variable?: FlattenedSchemaVariable) => void;
  onCreateVariable: (input: NewVariableInput) => void;
  placeholder?: string;
  allowSourceKind?: VariableSourceKind[];
  allowCreateDmnOutput?: boolean;
  excludeObjectContainers?: boolean;
  compact?: boolean;
}

const FIELD_TYPES: SchemaFieldType[] = [
  'string',
  'integer',
  'double',
  'boolean',
  'date',
  'enum',
];

function toCamelPath(label: string): string {
  const words = label
    .trim()
    .replace(/[^a-zA-Z0-9\s.]/g, ' ')
    .split(/\s+/)
    .filter(Boolean);
  if (words.length === 0) return '';
  return words
    .map((w, i) =>
      i === 0
        ? w.charAt(0).toLowerCase() + w.slice(1)
        : w.charAt(0).toUpperCase() + w.slice(1)
    )
    .join('');
}

export function VariablePicker({
  value,
  variables,
  decisions,
  suggestedItems,
  suggestedGroupTitle,
  onSelect,
  onCreateVariable,
  placeholder = 'Select or create variable...',
  allowSourceKind,
  allowCreateDmnOutput = false,
  excludeObjectContainers = true,
  compact = false,
}: VariablePickerProps) {
  const triggerRef = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  const [tab, setTab] = useState<'pick' | 'create'>('pick');
  const [query, setQuery] = useState('');

  // Inline create state
  const [newFriendlyName, setNewFriendlyName] = useState('');
  const [newPath, setNewPath] = useState('');
  const [pathManuallyEdited, setPathManuallyEdited] = useState(false);
  const [newType, setNewType] = useState<SchemaFieldType>('string');
  const [newSourceKind, setNewSourceKind] = useState<VariableSourceKind>(
    allowSourceKind?.find((k) => k !== 'database' && (allowCreateDmnOutput || k !== 'dmnOutput')) ||
      'process'
  );
  const [newDecId, setNewDecId] = useState(decisions[0]?.id || '');
  const [newEnumValues, setNewEnumValues] = useState<string[]>(['OPTION_A', 'OPTION_B']);
  const [newEnumOptionInput, setNewEnumOptionInput] = useState('');
  const [newDefault, setNewDefault] = useState('');
  const [createError, setCreateError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open]);

  const selectedVar = useMemo(
    () => variables.find((v) => v.path === value),
    [variables, value]
  );

  const filteredVars = useMemo(() => {
    const q = query.trim().toLowerCase();
    return variables.filter((v) => {
      if (excludeObjectContainers && v.type === 'object') return false;
      if (allowSourceKind && !allowSourceKind.includes(v.sourceKind)) return false;
      if (!q) return true;
      return (
        v.friendlyName.toLowerCase().includes(q) ||
        v.path.toLowerCase().includes(q) ||
        v.type.toLowerCase().includes(q) ||
        v.sourceLabel.toLowerCase().includes(q)
      );
    });
  }, [variables, query, allowSourceKind, excludeObjectContainers]);

  const suggestedBadgeByPath = useMemo(() => {
    const map = new Map<string, string>();
    for (const item of suggestedItems || []) {
      if (!map.has(item.path)) {
        map.set(item.path, item.badge || 'Related');
      }
    }
    return map;
  }, [suggestedItems]);

  const grouped = useMemo(() => {
    const byPath = new Map(filteredVars.map((v) => [v.path, v]));
    const suggested: FlattenedSchemaVariable[] = [];
    const seenSuggested = new Set<string>();
    for (const item of suggestedItems || []) {
      if (seenSuggested.has(item.path)) continue;
      const found = byPath.get(item.path);
      if (found) {
        seenSuggested.add(item.path);
        suggested.push(found);
      }
    }
    const byLabel = (v: FlattenedSchemaVariable) => v.friendlyName || v.path;
    return {
      suggested: sortByAlpha(suggested, byLabel),
      process: sortByAlpha(
        filteredVars.filter((v) => v.sourceKind === 'process'),
        byLabel
      ),
      database: sortByAlpha(
        filteredVars.filter((v) => v.sourceKind === 'database'),
        byLabel
      ),
      dmnOutput: sortByAlpha(
        filteredVars.filter((v) => v.sourceKind === 'dmnOutput'),
        byLabel
      ),
    };
  }, [filteredVars, suggestedItems]);

  const handleAddEnumOption = () => {
    const clean = newEnumOptionInput.trim();
    if (!clean) return;
    if (!newEnumValues.includes(clean)) {
      const next = [...newEnumValues, clean];
      setNewEnumValues(next);
      if (!newDefault) setNewDefault(clean);
    }
    setNewEnumOptionInput('');
  };

  const handleRemoveEnumOption = (opt: string) => {
    const next = newEnumValues.filter((o) => o !== opt);
    setNewEnumValues(next);
    if (newDefault === opt) {
      setNewDefault(next[0] || '');
    }
  };

  const handleAutoGenPath = () => {
    const generated = generateMeaningfulId(
      newFriendlyName.trim() || 'variable',
      variables.map((v) => v.path),
      'variable'
    );
    setNewPath(generated);
    setPathManuallyEdited(true);
  };

  const handleCreateSubmit = () => {
    const cleanPath = newPath.trim();
    const cleanFriendly = newFriendlyName.trim();

    if (!cleanPath) {
      setCreateError('Variable name / path is required (e.g. applicant.annualIncome).');
      return;
    }
    if (!/^[a-zA-Z_][a-zA-Z0-9_.]*$/.test(cleanPath) || cleanPath.endsWith('.')) {
      setCreateError('Use valid identifier segments separated by dots.');
      return;
    }
    if (variables.some((v) => v.path === cleanPath)) {
      setCreateError(`Variable "${cleanPath}" already exists in schema.`);
      return;
    }

    const enumValues = newType === 'enum' ? newEnumValues : undefined;
    if (newType === 'enum' && (!enumValues || enumValues.length === 0)) {
      setCreateError('Enum type requires at least one option.');
      return;
    }

    const normalizedDefault =
      newType === 'boolean'
        ? normalizeDmnBooleanCell(newDefault.trim(), 'boolean')
        : newDefault.trim();

    onCreateVariable({
      path: cleanPath,
      friendlyName: cleanFriendly,
      type: newType,
      sourceKind: newSourceKind,
      sourceRef: newSourceKind === 'dmnOutput' ? newDecId : undefined,
      enumValues,
      defaultValue: normalizedDefault || undefined,
    });

    setNewFriendlyName('');
    setNewPath('');
    setPathManuallyEdited(false);
    setNewEnumValues(['OPTION_A', 'OPTION_B']);
    setNewEnumOptionInput('');
    setNewDefault('');
    setCreateError(null);
    setTab('pick');
    setOpen(false);
  };

  const renderGroup = (
    title: string,
    items: FlattenedSchemaVariable[],
    icon: 'suggested' | 'process' | 'database' | 'dmn'
  ) => {
    if (items.length === 0) return null;
    const isSuggested = icon === 'suggested';
    return (
      <div>
        <div
          className={`px-4 py-2 text-[11px] font-semibold flex items-center gap-1.5 border-y sticky top-0 ${
            isSuggested
              ? 'text-blue-800 bg-blue-50/95 border-blue-100'
              : 'text-slate-600 bg-slate-50 border-slate-100'
          }`}
        >
          {icon === 'suggested' && <Sparkles className="w-3.5 h-3.5 text-blue-600" />}
          {icon === 'database' && <Database className="w-3.5 h-3.5 text-slate-400" />}
          {icon === 'dmn' && <GitBranch className="w-3.5 h-3.5 text-slate-400" />}
          {icon === 'process' && <Layers className="w-3.5 h-3.5 text-slate-400" />}
          <span>{title}</span>
          <span
            className={`tabular-nums ml-auto ${
              isSuggested ? 'text-blue-500' : 'text-slate-400'
            }`}
          >
            {items.length}
          </span>
        </div>
        <div className="divide-y divide-slate-100">
          {items.map((v) => {
            const isSelected = v.path === value;
            const suggestedBadge = isSuggested ? suggestedBadgeByPath.get(v.path) : undefined;
            return (
              <button
                key={`${icon}:${v.path}`}
                type="button"
                onClick={() => {
                  onSelect(v.path, v);
                  setOpen(false);
                }}
                className={`w-full text-left px-4 py-2.5 flex items-center justify-between gap-4 transition-colors cursor-pointer ${
                  isSelected
                    ? 'bg-blue-50 text-blue-800'
                    : isSuggested
                    ? 'bg-blue-50/25 text-slate-800 hover:bg-blue-50/70'
                    : 'text-slate-800 hover:bg-slate-50'
                }`}
              >
                <div className="min-w-0">
                  {v.friendlyName ? (
                    <>
                      <p className="text-xs font-semibold text-slate-900 truncate">
                        {v.friendlyName}
                      </p>
                      <p className="text-[11px] font-mono text-slate-500 truncate mt-0.5">
                        {v.path}
                      </p>
                    </>
                  ) : (
                    <p className="text-xs font-mono font-semibold text-slate-900 truncate">
                      {v.path}
                    </p>
                  )}
                </div>
                <div className="text-right shrink-0">
                  <span className="text-[11px] font-mono text-slate-600">
                    {v.type}
                    {v.enumValues ? ` (${v.enumValues.length})` : ''}
                  </span>
                  <p
                    className={`text-[10px] mt-0.5 ${
                      suggestedBadge ? 'text-blue-600 font-medium' : 'text-slate-400'
                    }`}
                  >
                    {suggestedBadge || v.sourceLabel}
                  </p>
                </div>
              </button>
            );
          })}
        </div>
      </div>
    );
  };

  const popupContent = open
    ? createPortal(
        <div
          className="fixed inset-0 z-[100] flex items-center justify-center bg-slate-900/35 p-4"
          onClick={() => setOpen(false)}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-label="Select or create typed variable"
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-xl bg-white border border-slate-200 rounded-lg shadow-2xl overflow-hidden flex flex-col max-h-[82vh]"
          >
            {/* Pop-up Header */}
            <div className="flex items-center justify-between border-b border-slate-200 bg-slate-50 px-4 py-2.5 shrink-0">
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => setTab('pick')}
                  className={`px-3 py-1.5 text-xs font-medium rounded-md cursor-pointer transition-colors whitespace-nowrap ${
                    tab === 'pick'
                      ? 'bg-white text-slate-900 border border-slate-200 shadow-sm'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  Existing Variables (
                  {variables.filter((v) => !excludeObjectContainers || v.type !== 'object').length})
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setTab('create');
                    setCreateError(null);
                  }}
                  className={`px-3 py-1.5 text-xs font-medium rounded-md flex items-center gap-1 cursor-pointer transition-colors whitespace-nowrap ${
                    tab === 'create'
                      ? 'bg-white text-blue-600 border border-slate-200 shadow-sm'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>Create New Variable</span>
                </button>
              </div>
              <button
                type="button"
                onClick={() => setOpen(false)}
                className="p-1.5 text-slate-400 hover:text-slate-700 rounded-md cursor-pointer"
                aria-label="Close variable picker"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {tab === 'pick' ? (
              <div className="flex flex-col min-h-0 flex-1">
                <div className="p-3 border-b border-slate-100 shrink-0">
                  <div className="flex items-center gap-2 px-3 py-2 bg-slate-50 border border-slate-200 rounded-md">
                    <Search className="w-4 h-4 text-slate-400 shrink-0" />
                    <input
                      type="text"
                      value={query}
                      onChange={(e) => setQuery(e.target.value)}
                      placeholder="Search by friendly name, variable path, type, or source..."
                      className="w-full bg-transparent text-xs text-slate-900 placeholder:text-slate-400 focus:outline-none"
                      autoFocus
                    />
                    {query && (
                      <button
                        type="button"
                        onClick={() => setQuery('')}
                        className="text-slate-400 hover:text-slate-700 cursor-pointer"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                </div>

                <div className="flex-1 overflow-y-auto min-h-[240px]">
                  {filteredVars.length === 0 ? (
                    <div className="p-8 text-center">
                      <p className="text-xs text-slate-500 mb-3">
                        No matching variables found.
                      </p>
                      <button
                        type="button"
                        onClick={() => {
                          setNewFriendlyName(query.trim());
                          setNewPath(toCamelPath(query.trim()));
                          setPathManuallyEdited(false);
                          setTab('create');
                        }}
                        className="px-3.5 py-2 text-xs font-semibold text-blue-600 bg-blue-50 hover:bg-blue-100 rounded-md cursor-pointer"
                      >
                        + Create "{query.trim() || 'New Variable'}"
                      </button>
                    </div>
                  ) : (
                    <>
                      {renderGroup(
                        suggestedGroupTitle || 'Suggested Related Variables',
                        grouped.suggested,
                        'suggested'
                      )}
                      {renderGroup('Process Variables', grouped.process, 'process')}
                      {renderGroup('Database Parameters', grouped.database, 'database')}
                      {renderGroup('DMN & Expression Outputs', grouped.dmnOutput, 'dmn')}
                    </>
                  )}
                </div>
              </div>
            ) : (
              <div className="p-5 space-y-3.5 text-xs overflow-y-auto">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-[11px] font-medium text-slate-700 mb-1">
                      Friendly Name
                    </label>
                    <input
                      type="text"
                      value={newFriendlyName}
                      onChange={(e) => {
                        const val = e.target.value;
                        setNewFriendlyName(val);
                        if (!pathManuallyEdited || !newPath.trim()) {
                          setPathManuallyEdited(false);
                          setNewPath(toCamelPath(val));
                        }
                      }}
                      placeholder="e.g. Applicant Annual Income"
                      className="w-full px-3 py-2 border border-slate-200 rounded-md text-xs focus:outline-none focus:ring-2 focus:ring-blue-600"
                      autoFocus
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-medium text-slate-700 mb-1">
                      Variable Name / Path
                    </label>
                    <div className="flex items-center gap-1.5">
                      <input
                        type="text"
                        value={newPath}
                        onChange={(e) => {
                          const next = e.target.value;
                          setNewPath(next);
                          setPathManuallyEdited(next.trim() !== '');
                        }}
                        placeholder="e.g. applicant.annualIncome"
                        className="flex-1 min-w-0 px-3 py-2 border border-slate-200 rounded-md font-mono text-xs focus:outline-none focus:ring-2 focus:ring-blue-600"
                      />
                      <button
                        type="button"
                        onClick={handleAutoGenPath}
                        title="Auto-generate variable name"
                        aria-label="Auto-generate variable name"
                        className="p-2 text-slate-600 hover:text-blue-600 bg-slate-100 hover:bg-blue-50 border border-slate-200 rounded-md cursor-pointer shrink-0"
                      >
                        <Wand2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block text-[11px] font-medium text-slate-700 mb-1">
                      Data Type
                    </label>
                    <select
                      value={newType}
                      onChange={(e) => {
                        const next = e.target.value as SchemaFieldType;
                        setNewType(next);
                        if (next === 'enum' && newEnumValues.length === 0) {
                          setNewEnumValues(['OPTION_A', 'OPTION_B']);
                          setNewDefault('OPTION_A');
                        } else if (next !== 'enum') {
                          setNewDefault('');
                        }
                      }}
                      className="w-full px-3 py-2 border border-slate-200 rounded-md text-xs bg-white focus:outline-none focus:ring-2 focus:ring-blue-600"
                    >
                      {FIELD_TYPES.map((t) => (
                        <option key={t} value={t}>
                          {t}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div>
                    <label className="block text-[11px] font-medium text-slate-700 mb-1">
                      Variable Origin
                    </label>
                    <select
                      value={newSourceKind}
                      onChange={(e) => setNewSourceKind(e.target.value as VariableSourceKind)}
                      className="w-full px-3 py-2 border border-slate-200 rounded-md text-xs bg-white focus:outline-none focus:ring-2 focus:ring-blue-600"
                    >
                      {(!allowSourceKind || allowSourceKind.includes('process')) && (
                        <option value="process">Process Variable</option>
                      )}
                      {allowCreateDmnOutput &&
                        (!allowSourceKind || allowSourceKind.includes('dmnOutput')) && (
                          <option value="dmnOutput">DMN Output</option>
                        )}
                    </select>
                  </div>
                </div>

                {allowCreateDmnOutput && newSourceKind === 'dmnOutput' && decisions.length > 0 && (
                  <div>
                    <label className="block text-[11px] font-medium text-slate-700 mb-1">
                      Producer DMN / Expression
                    </label>
                    <select
                      value={newDecId}
                      onChange={(e) => setNewDecId(e.target.value)}
                      className="w-full px-3 py-2 border border-slate-200 rounded-md text-xs bg-white"
                    >
                      {sortByAlpha(decisions, (d) => `${d.name || d.decisionKey} ${d.decisionKey}`).map((d) => (
                        <option key={d.id} value={d.id}>
                          {d.name} ({d.decisionKey})
                        </option>
                      ))}
                    </select>
                  </div>
                )}

                {newType === 'enum' && (
                  <div className="p-3 bg-slate-50 border border-slate-200 rounded-md space-y-2">
                    <label className="block text-[11px] font-semibold text-slate-800">
                      Enumeration Options ({newEnumValues.length})
                    </label>
                    <div className="flex flex-wrap gap-1.5">
                      {sortByAlpha(newEnumValues, (x) => x).map((opt) => (
                        <span
                          key={opt}
                          className="inline-flex items-center gap-1 px-2 py-0.5 text-[11px] font-mono bg-white border border-slate-200 rounded text-slate-800"
                        >
                          <span>{opt}</span>
                          <button
                            type="button"
                            onClick={() => handleRemoveEnumOption(opt)}
                            className="text-slate-400 hover:text-red-600 cursor-pointer"
                            aria-label={`Remove option ${opt}`}
                          >
                            <X className="w-3 h-3" />
                          </button>
                        </span>
                      ))}
                    </div>
                    <div className="flex items-center gap-1.5">
                      <input
                        type="text"
                        value={newEnumOptionInput}
                        onChange={(e) => setNewEnumOptionInput(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') {
                            e.preventDefault();
                            handleAddEnumOption();
                          }
                        }}
                        placeholder="Add option (Enter)..."
                        className="flex-1 px-2.5 py-1.5 font-mono text-xs bg-white border border-slate-200 rounded"
                      />
                      <button
                        type="button"
                        onClick={handleAddEnumOption}
                        className="px-2.5 py-1.5 text-xs font-medium text-white bg-blue-600 hover:bg-blue-700 rounded flex items-center gap-1 cursor-pointer"
                      >
                        <Plus className="w-3 h-3" />
                        <span>Add</span>
                      </button>
                    </div>
                  </div>
                )}

                <div>
                  <label className="block text-[11px] font-medium text-slate-700 mb-1">
                    Default / Test Value (optional)
                  </label>
                  {newType === 'enum' ? (
                    <select
                      value={newEnumValues.includes(newDefault) ? newDefault : ''}
                      onChange={(e) => setNewDefault(e.target.value)}
                      className="w-full px-3 py-2 border border-slate-200 rounded-md font-mono text-xs bg-white"
                    >
                      <option value="">-- Select default option --</option>
                      {sortByAlpha(newEnumValues, (x) => x).map((opt) => (
                        <option key={opt} value={opt}>
                          {opt}
                        </option>
                      ))}
                    </select>
                  ) : (
                    <input
                      type="text"
                      value={newDefault}
                      onChange={(e) => setNewDefault(e.target.value)}
                      onBlur={(e) => {
                        if (newType === 'boolean') {
                          const normalized = normalizeDmnBooleanCell(e.target.value, 'boolean');
                          if (normalized !== newDefault) {
                            setNewDefault(normalized);
                          }
                        }
                      }}
                      placeholder="Used in Simulator"
                      className="w-full px-3 py-2 border border-slate-200 rounded-md font-mono text-xs"
                    />
                  )}
                </div>

                {createError && <p className="text-xs text-red-600">{createError}</p>}

                <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-100">
                  <button
                    type="button"
                    onClick={() => setTab('pick')}
                    className="px-3 py-1.5 text-xs text-slate-600 hover:text-slate-900 cursor-pointer"
                  >
                    Back
                  </button>
                  <button
                    type="button"
                    onClick={handleCreateSubmit}
                    className="px-4 py-2 text-xs font-semibold text-white bg-blue-600 hover:bg-blue-700 rounded-md cursor-pointer"
                  >
                    Create &amp; Bind
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>,
        document.body
      )
    : null;

  return (
    <div className="relative">
      <button
        ref={triggerRef}
        type="button"
        onClick={() => setOpen((prev) => !prev)}
        className={`w-full flex items-center justify-between gap-2 border border-slate-200 bg-white hover:border-slate-300 rounded-md text-left transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600 ${
          compact ? 'px-2.5 py-1.5 text-xs' : 'px-3 py-2 text-xs'
        }`}
      >
        <div className="min-w-0 flex items-center gap-2">
          {selectedVar ? (
            <div className="min-w-0 flex items-center gap-1.5">
              {selectedVar.friendlyName ? (
                <>
                  <span className="font-medium text-slate-900 truncate">
                    {selectedVar.friendlyName}
                  </span>
                  <span className="text-[11px] font-mono text-slate-400 truncate">
                    ({selectedVar.path})
                  </span>
                </>
              ) : (
                <span className="font-mono font-medium text-slate-900 truncate">
                  {selectedVar.path}
                </span>
              )}
            </div>
          ) : value ? (
            <span className="font-mono text-amber-700 truncate">{value} (unbound)</span>
          ) : (
            <span className="text-slate-400 truncate">{placeholder}</span>
          )}
        </div>
        <ChevronDown className="w-3.5 h-3.5 text-slate-400 shrink-0" />
      </button>

      {popupContent}
    </div>
  );
}
