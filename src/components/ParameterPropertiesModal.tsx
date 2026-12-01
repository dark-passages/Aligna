import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { Plus, SlidersHorizontal, Wand2, X } from 'lucide-react';
import { generateMeaningfulId } from '../engine/idGenerator';
import { sortByAlpha } from '../engine/sortUtils';
import { SchemaField, SchemaFieldType } from '../types/model';

export interface ParameterPropertiesDraft {
  friendlyName: string;
  path: string;
  type: SchemaFieldType;
  enumValues: string[];
  defaultValue: string;
  required: boolean;
  description: string;
}

interface ParameterPropertiesModalProps {
  open: boolean;
  title: string;
  initial: ParameterPropertiesDraft;
  existingField?: SchemaField;
  isDbReadonlyPath?: boolean;
  onSave: (draft: ParameterPropertiesDraft) => void;
  onClose: () => void;
}

const PARAM_TYPES: SchemaFieldType[] = [
  'string',
  'integer',
  'double',
  'boolean',
  'date',
  'enum',
];

export function ParameterPropertiesModal({
  open,
  title,
  initial,
  isDbReadonlyPath = false,
  onSave,
  onClose,
}: ParameterPropertiesModalProps) {
  const [friendlyName, setFriendlyName] = useState(initial.friendlyName);
  const [path, setPath] = useState(initial.path);
  const [type, setType] = useState<SchemaFieldType>(initial.type);
  const [enumValues, setEnumValues] = useState<string[]>(initial.enumValues);
  const [newEnumOption, setNewEnumOption] = useState('');
  const [defaultValue, setDefaultValue] = useState(initial.defaultValue);
  const [required, setRequired] = useState(initial.required);
  const [description, setDescription] = useState(initial.description);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setFriendlyName(initial.friendlyName);
    setPath(initial.path);
    setType(initial.type);
    setEnumValues(initial.enumValues);
    setNewEnumOption('');
    setDefaultValue(initial.defaultValue);
    setRequired(initial.required);
    setDescription(initial.description);
    setError(null);
  }, [open, initial]);

  if (!open) return null;

  const handleAddEnumOption = () => {
    const clean = newEnumOption.trim();
    if (!clean) return;
    if (!enumValues.includes(clean)) {
      const next = [...enumValues, clean];
      setEnumValues(next);
      if (!defaultValue) setDefaultValue(clean);
    }
    setNewEnumOption('');
  };

  const handleRemoveEnumOption = (opt: string) => {
    const next = enumValues.filter((o) => o !== opt);
    setEnumValues(next);
    if (defaultValue === opt) {
      setDefaultValue(next[0] || '');
    }
  };

  const handleAutoGenPath = () => {
    const baseLabel = friendlyName.trim() || 'parameter';
    const generated = generateMeaningfulId(baseLabel, undefined, 'parameter');
    if (path.includes('.')) {
      const prefix = path.slice(0, path.lastIndexOf('.'));
      setPath(`${prefix}.${generated}`);
    } else {
      setPath(generated);
    }
  };

  const handleSubmit = () => {
    const cleanPath = path.trim();
    if (!cleanPath) {
      setError('Variable name / path cannot be empty.');
      return;
    }
    if (!/^[a-zA-Z_][a-zA-Z0-9_.]*$/.test(cleanPath) || cleanPath.endsWith('.')) {
      setError('Use valid identifier segments separated by dots.');
      return;
    }
    if (type === 'enum' && enumValues.length === 0) {
      setError('Add at least one option for the enum data type.');
      return;
    }
    onSave({
      friendlyName: friendlyName.trim(),
      path: cleanPath,
      type,
      enumValues: type === 'enum' ? enumValues : [],
      defaultValue,
      required,
      description: description.trim(),
    });
  };

  return createPortal(
    <div
      className="fixed inset-0 z-[115] flex items-center justify-center bg-slate-900/40 p-4"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={title}
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-lg bg-white border border-slate-200 rounded-lg shadow-2xl overflow-hidden flex flex-col max-h-[88vh]"
      >
        <div className="px-5 py-3.5 border-b border-slate-200 bg-slate-50 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <SlidersHorizontal className="w-4 h-4 text-blue-600" />
            <h3 className="font-display text-sm font-semibold text-slate-900">
              {title}
            </h3>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1 text-slate-400 hover:text-slate-700 rounded cursor-pointer"
            aria-label="Close parameter properties"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 space-y-4 overflow-y-auto text-xs">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-[11px] font-medium text-slate-700 mb-1">
                Friendly Name
              </label>
              <input
                type="text"
                value={friendlyName}
                onChange={(e) => setFriendlyName(e.target.value)}
                placeholder="e.g. Risk Category"
                className="w-full px-3 py-2 border border-slate-200 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-600"
              />
            </div>
            <div>
              <label className="block text-[11px] font-medium text-slate-700 mb-1">
                Variable Name / Path
              </label>
              <div className="flex items-center gap-1.5">
                <input
                  type="text"
                  value={path}
                  disabled={isDbReadonlyPath}
                  onChange={(e) => setPath(e.target.value)}
                  className="flex-1 min-w-0 px-3 py-2 font-mono border border-slate-200 rounded-md disabled:bg-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-600"
                />
                {!isDbReadonlyPath && (
                  <button
                    type="button"
                    onClick={handleAutoGenPath}
                    title="Auto-generate variable name"
                    aria-label="Auto-generate variable name"
                    className="p-2 text-slate-600 hover:text-blue-600 bg-slate-100 hover:bg-blue-50 border border-slate-200 rounded-md cursor-pointer shrink-0"
                  >
                    <Wand2 className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-[11px] font-medium text-slate-700 mb-1">
                Data Type
              </label>
              <select
                value={type}
                onChange={(e) => {
                  const nextType = e.target.value as SchemaFieldType;
                  setType(nextType);
                  if (nextType === 'enum' && enumValues.length === 0) {
                    const seeded = ['OPTION_A', 'OPTION_B'];
                    setEnumValues(seeded);
                    if (!defaultValue) setDefaultValue(seeded[0]);
                  }
                }}
                className="w-full px-3 py-2 border border-slate-200 rounded-md bg-white focus:outline-none focus:ring-2 focus:ring-blue-600"
              >
                {PARAM_TYPES.map((t) => (
                  <option key={t} value={t}>
                    {t}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-[11px] font-medium text-slate-700 mb-1">
                Default Value
              </label>
              {type === 'enum' ? (
                <select
                  value={enumValues.includes(defaultValue) ? defaultValue : ''}
                  onChange={(e) => setDefaultValue(e.target.value)}
                  className="w-full px-3 py-2 font-mono border border-slate-200 rounded-md bg-white focus:outline-none focus:ring-2 focus:ring-blue-600"
                >
                  <option value="">-- Select default --</option>
                  {sortByAlpha(enumValues, (x) => x).map((opt) => (
                    <option key={opt} value={opt}>
                      {opt}
                    </option>
                  ))}
                </select>
              ) : type === 'boolean' ? (
                <select
                  value={defaultValue}
                  onChange={(e) => setDefaultValue(e.target.value)}
                  className="w-full px-3 py-2 font-mono border border-slate-200 rounded-md bg-white focus:outline-none focus:ring-2 focus:ring-blue-600"
                >
                  <option value="">-- Select default --</option>
                  <option value="true">true</option>
                  <option value="false">false</option>
                </select>
              ) : (
                <input
                  type={type === 'integer' || type === 'double' ? 'number' : type === 'date' ? 'date' : 'text'}
                  value={defaultValue}
                  onChange={(e) => setDefaultValue(e.target.value)}
                  placeholder="Default test value"
                  className="w-full px-3 py-2 font-mono border border-slate-200 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-600"
                />
              )}
            </div>
          </div>

          {type === 'enum' && (
            <div className="p-3 bg-slate-50 border border-slate-200 rounded-md space-y-2.5">
              <div className="flex items-center justify-between">
                <label className="text-[11px] font-semibold text-slate-800">
                  Enumeration Options ({enumValues.length})
                </label>
              </div>
              <div className="flex flex-wrap gap-1.5">
                {sortByAlpha(enumValues, (x) => x).map((opt) => (
                  <span
                    key={opt}
                    className="inline-flex items-center gap-1 px-2 py-1 text-xs font-mono bg-white border border-slate-200 rounded text-slate-800"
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
                {enumValues.length === 0 && (
                  <span className="text-[11px] text-slate-400">No options added yet.</span>
                )}
              </div>
              <div className="flex items-center gap-1.5">
                <input
                  type="text"
                  value={newEnumOption}
                  onChange={(e) => setNewEnumOption(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      handleAddEnumOption();
                    }
                  }}
                  placeholder="Type option name (e.g. HIGH_RISK)"
                  className="flex-1 px-2.5 py-1.5 font-mono text-xs bg-white border border-slate-200 rounded focus:outline-none focus:ring-2 focus:ring-blue-600"
                />
                <button
                  type="button"
                  onClick={handleAddEnumOption}
                  className="px-3 py-1.5 text-xs font-medium text-white bg-blue-600 hover:bg-blue-700 rounded flex items-center gap-1 cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>Add</span>
                </button>
              </div>
            </div>
          )}

          <div>
            <label className="block text-[11px] font-medium text-slate-700 mb-1">
              Description (optional)
            </label>
            <textarea
              rows={2}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="Explain what this parameter represents..."
              className="w-full px-3 py-2 border border-slate-200 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-600"
            />
          </div>

          <label className="flex items-center gap-2 text-xs text-slate-700 cursor-pointer">
            <input
              type="checkbox"
              checked={required}
              onChange={(e) => setRequired(e.target.checked)}
              className="rounded border-slate-300 text-blue-600"
            />
            <span>Required variable</span>
          </label>

          {error && <p className="text-xs text-red-600 font-medium">{error}</p>}
        </div>

        <div className="px-5 py-3 border-t border-slate-200 bg-slate-50 flex items-center justify-end gap-2">
          <button
            type="button"
            onClick={onClose}
            className="px-3 py-1.5 text-xs font-medium text-slate-600 hover:text-slate-900 rounded-md cursor-pointer"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={handleSubmit}
            className="px-4 py-1.5 text-xs font-semibold text-white bg-blue-600 hover:bg-blue-700 rounded-md cursor-pointer"
          >
            Save Properties
          </button>
        </div>
      </div>
    </div>,
    document.body
  );
}
