import { useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { Plus, Search, Wand2, X } from 'lucide-react';
import { ensureDmnDrds } from '../engine/dmnDefaults';
import { generatePrefixedId } from '../engine/idGenerator';
import { DmnDecisionKind, DmnModel } from '../types/model';
import { DmnTableIcon, ExpressionBracesIcon } from './TaskIcons';

export interface TaskCreationResult {
  mode: 'existing' | 'new';
  taskKind: DmnDecisionKind;
  existingDecisionId?: string;
  newName?: string;
  newDecisionKey?: string;
  targetDrdMode?: 'existing' | 'new';
  existingDrdId?: string;
  newDrdName?: string;
}

interface TaskCreationModalProps {
  open: boolean;
  taskKind: DmnDecisionKind;
  dmnModel: DmnModel;
  onConfirm: (result: TaskCreationResult) => void;
  onClose: () => void;
}

export function TaskCreationModal({
  open,
  taskKind,
  dmnModel,
  onConfirm,
  onClose,
}: TaskCreationModalProps) {
  const isExpr = taskKind === 'literalExpression';
  const { drds, activeDrdId } = ensureDmnDrds(dmnModel);

  const matchingDecisions = useMemo(
    () =>
      dmnModel.decisions
        .filter((d) =>
          isExpr
            ? d.decisionKind === 'literalExpression'
            : d.decisionKind !== 'literalExpression'
        )
        .sort((a, b) =>
          (a.name || a.decisionKey).localeCompare(
            b.name || b.decisionKey,
            undefined,
            { sensitivity: 'base', numeric: true }
          )
        ),
    [dmnModel.decisions, isExpr]
  );

  const [mode, setMode] = useState<'existing' | 'new'>(
    matchingDecisions.length > 0 ? 'existing' : 'new'
  );
  const [existingQuery, setExistingQuery] = useState('');
  const [selectedExistingId, setSelectedExistingId] = useState<string>(
    matchingDecisions[0]?.id || ''
  );
  const [newName, setNewName] = useState('');
  const [newKey, setNewKey] = useState('');
  const [keyManuallyEdited, setKeyManuallyEdited] = useState(false);
  const [targetDrdMode, setTargetDrdMode] = useState<'existing' | 'new'>('existing');
  const [existingDrdId, setExistingDrdId] = useState<string>(activeDrdId);
  const [newDrdName, setNewDrdName] = useState('');
  const [error, setError] = useState<string | null>(null);

  const filteredMatchingDecisions = useMemo(() => {
    const q = existingQuery.trim().toLowerCase();
    if (!q) return matchingDecisions;
    return matchingDecisions.filter((d) => {
      const drd = drds.find((g) => g.id === (d.drdId || drds[0]?.id));
      return (
        d.name.toLowerCase().includes(q) ||
        d.decisionKey.toLowerCase().includes(q) ||
        (drd?.name || '').toLowerCase().includes(q)
      );
    });
  }, [matchingDecisions, existingQuery, drds]);

  useEffect(() => {
    if (!open) return;
    const matched = dmnModel.decisions
      .filter((d) =>
        taskKind === 'literalExpression'
          ? d.decisionKind === 'literalExpression'
          : d.decisionKind !== 'literalExpression'
      )
      .sort((a, b) =>
        (a.name || a.decisionKey).localeCompare(
          b.name || b.decisionKey,
          undefined,
          { sensitivity: 'base', numeric: true }
        )
      );
    setExistingQuery('');
    const { drds: curDrds, activeDrdId: curDrdId } = ensureDmnDrds(dmnModel);
    const nextIdx = dmnModel.decisions.length + 1;
    const defaultName =
      taskKind === 'literalExpression'
        ? `Expression ${nextIdx}`
        : `Decision Table ${nextIdx}`;
    const siblingKeys = dmnModel.decisions.map((d) => d.decisionKey);

    setMode(matched.length > 0 ? 'existing' : 'new');
    setSelectedExistingId(matched[0]?.id || '');
    setNewName(defaultName);
    setNewKey(
      generatePrefixedId(
        taskKind === 'literalExpression' ? 'Expression' : 'Decision',
        defaultName,
        siblingKeys
      )
    );
    setKeyManuallyEdited(false);
    setTargetDrdMode('existing');
    setExistingDrdId(curDrds.some((g) => g.id === curDrdId) ? curDrdId : curDrds[0]?.id || 'drd_main');
    setNewDrdName(`DRD Diagram ${curDrds.length + 1}`);
    setError(null);
  }, [open, taskKind, dmnModel]);

  if (!open) return null;

  const handleAutoGenKey = () => {
    const siblingKeys = dmnModel.decisions.map((d) => d.decisionKey);
    const next = generatePrefixedId(
      isExpr ? 'Expression' : 'Decision',
      newName || (isExpr ? 'Expression' : 'Decision'),
      siblingKeys
    );
    setNewKey(next);
    setKeyManuallyEdited(true);
  };

  const handleSubmit = () => {
    if (mode === 'existing') {
      if (!selectedExistingId) {
        setError(
          isExpr
            ? 'Please choose an existing FEEL Expression or create a new one.'
            : 'Please choose an existing DMN Decision Table or create a new one.'
        );
        return;
      }
      onConfirm({
        mode: 'existing',
        taskKind,
        existingDecisionId: selectedExistingId,
      });
      return;
    }

    if (!newName.trim()) {
      setError('Task name is required.');
      return;
    }
    if (!newKey.trim()) {
      setError('Decision / Expression ID is required.');
      return;
    }
    if (targetDrdMode === 'new' && !newDrdName.trim()) {
      setError('Enter a name for the new DRD.');
      return;
    }

    onConfirm({
      mode: 'new',
      taskKind,
      newName: newName.trim(),
      newDecisionKey: newKey.trim(),
      targetDrdMode,
      existingDrdId,
      newDrdName: newDrdName.trim(),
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
        aria-label={isExpr ? 'Add FEEL Expression Task' : 'Add DMN Business Rule Task'}
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-lg bg-white border border-slate-200 rounded-lg shadow-2xl overflow-hidden flex flex-col"
      >
        <div className="px-5 py-3.5 border-b border-slate-200 bg-slate-50 flex items-center justify-between">
          <div className="flex items-center gap-2">
            {isExpr ? <ExpressionBracesIcon size={16} /> : <DmnTableIcon size={16} />}
            <h3 className="font-display text-sm font-semibold text-slate-900">
              {isExpr ? 'Add Expression Task (FEEL)' : 'Add Business Rule Task (DMN)'}
            </h3>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1 text-slate-400 hover:text-slate-700 rounded cursor-pointer"
            aria-label="Close modal"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 space-y-4 text-xs">
          <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg">
            <button
              type="button"
              onClick={() => {
                setMode('existing');
                setError(null);
              }}
              className={`flex-1 px-3 py-1.5 text-xs font-medium rounded-md cursor-pointer transition-colors ${
                mode === 'existing'
                  ? 'bg-white text-slate-900 shadow-sm'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Link Existing ({matchingDecisions.length})
            </button>
            <button
              type="button"
              onClick={() => {
                setMode('new');
                setError(null);
              }}
              className={`flex-1 px-3 py-1.5 text-xs font-medium rounded-md flex items-center justify-center gap-1 cursor-pointer transition-colors ${
                mode === 'new'
                  ? isExpr
                    ? 'bg-white text-violet-700 shadow-sm'
                    : 'bg-white text-blue-700 shadow-sm'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <Plus className="w-3.5 h-3.5" />
              <span>Create New</span>
            </button>
          </div>

          {mode === 'existing' ? (
            <div className="space-y-2.5">
              {matchingDecisions.length === 0 ? (
                <div className="p-4 bg-slate-50 border border-dashed border-slate-200 rounded-md text-center space-y-2">
                  <p className="text-slate-500">
                    No existing {isExpr ? 'FEEL Expressions' : 'DMN Decision Tables'} found yet.
                  </p>
                  <button
                    type="button"
                    onClick={() => setMode('new')}
                    className={`px-3 py-1.5 text-xs font-semibold rounded-md cursor-pointer ${
                      isExpr
                        ? 'text-violet-700 bg-violet-50 hover:bg-violet-100'
                        : 'text-blue-600 bg-blue-50 hover:bg-blue-100'
                    }`}
                  >
                    Create New {isExpr ? 'Expression' : 'DMN Table'}
                  </button>
                </div>
              ) : (
                <div className="space-y-2">
                  <div className="flex items-center gap-2 px-2.5 py-1.5 bg-slate-50 border border-slate-200 rounded-md">
                    <Search className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                    <input
                      type="text"
                      value={existingQuery}
                      onChange={(e) => setExistingQuery(e.target.value)}
                      placeholder="Search alphabetically by name, decisionRef, or DRD..."
                      className="w-full bg-transparent text-xs text-slate-900 placeholder:text-slate-400 focus:outline-none"
                    />
                    {existingQuery && (
                      <button
                        type="button"
                        onClick={() => setExistingQuery('')}
                        className="text-slate-400 hover:text-slate-700 cursor-pointer"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                  <div className="border border-slate-200 rounded-md divide-y divide-slate-100 max-h-56 overflow-y-auto">
                    {filteredMatchingDecisions.length === 0 ? (
                      <p className="p-4 text-center text-slate-500">
                        No matching {isExpr ? 'FEEL Expressions' : 'DMN Decision Tables'}.
                      </p>
                    ) : (
                      filteredMatchingDecisions.map((dec) => {
                        const drd = drds.find((g) => g.id === (dec.drdId || drds[0]?.id));
                        const isSel = selectedExistingId === dec.id;
                        return (
                          <button
                            key={dec.id}
                            type="button"
                            onClick={() => setSelectedExistingId(dec.id)}
                            className={`w-full text-left px-3.5 py-2.5 flex items-center justify-between gap-3 cursor-pointer transition-colors ${
                              isSel
                                ? isExpr
                                  ? 'bg-violet-50 text-violet-900'
                                  : 'bg-blue-50 text-blue-900'
                                : 'hover:bg-slate-50'
                            }`}
                          >
                            <div className="flex items-center gap-2.5 min-w-0">
                              {isExpr ? (
                                <ExpressionBracesIcon size={14} />
                              ) : (
                                <DmnTableIcon size={14} />
                              )}
                              <div className="min-w-0">
                                <p className="font-semibold text-slate-900 truncate">
                                  {dec.name}
                                </p>
                                <p className="text-[11px] font-mono text-slate-500 truncate">
                                  {dec.decisionKey} · {drd?.name || 'Main DRD'}
                                </p>
                              </div>
                            </div>
                            <span className="text-[11px] text-slate-500 shrink-0 tabular-nums">
                              {dec.inputs.length} in · {dec.outputs.length} out
                            </span>
                          </button>
                        );
                      })
                    )}
                  </div>
                </div>
              )}
            </div>
          ) : (
            <div className="space-y-3.5">
              <div>
                <label className="block text-[11px] font-medium text-slate-700 mb-1">
                  {isExpr ? 'Expression Name' : 'Decision Table Name'}
                </label>
                <input
                  type="text"
                  value={newName}
                  onChange={(e) => {
                    const val = e.target.value;
                    setNewName(val);
                    if (!keyManuallyEdited) {
                      const siblingKeys = dmnModel.decisions.map((d) => d.decisionKey);
                      setNewKey(
                        generatePrefixedId(
                          isExpr ? 'Expression' : 'Decision',
                          val || (isExpr ? 'Expression' : 'Decision'),
                          siblingKeys
                        )
                      );
                    }
                  }}
                  placeholder={isExpr ? 'e.g. Calculate Monthly Rate' : 'e.g. Credit Risk Rules'}
                  className="w-full px-3 py-2 border border-slate-200 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-600"
                  autoFocus
                />
              </div>

              <div>
                <label className="block text-[11px] font-medium text-slate-700 mb-1">
                  {isExpr ? 'Expression ID (decisionRef)' : 'Decision ID (decisionRef)'}
                </label>
                <div className="flex items-center gap-1.5">
                  <input
                    type="text"
                    value={newKey}
                    onChange={(e) => {
                      setNewKey(e.target.value);
                      setKeyManuallyEdited(true);
                    }}
                    className="flex-1 min-w-0 px-3 py-2 font-mono border border-slate-200 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-600"
                  />
                  <button
                    type="button"
                    onClick={handleAutoGenKey}
                    title="Auto-generate ID"
                    aria-label="Auto-generate ID"
                    className="p-2 text-slate-600 hover:text-blue-600 bg-slate-100 hover:bg-blue-50 border border-slate-200 rounded-md cursor-pointer shrink-0"
                  >
                    <Wand2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>

              <div className="p-3 bg-slate-50 border border-slate-200 rounded-md space-y-2.5">
                <p className="text-[11px] font-semibold text-slate-800">
                  Place on DRD Diagram
                </p>
                <div className="grid grid-cols-2 gap-2">
                  <label className="flex items-center gap-2 p-2 bg-white border border-slate-200 rounded cursor-pointer">
                    <input
                      type="radio"
                      name="targetDrdMode"
                      checked={targetDrdMode === 'existing'}
                      onChange={() => setTargetDrdMode('existing')}
                      className="text-blue-600"
                    />
                    <span className="font-medium text-slate-800">Existing DRD</span>
                  </label>
                  <label className="flex items-center gap-2 p-2 bg-white border border-slate-200 rounded cursor-pointer">
                    <input
                      type="radio"
                      name="targetDrdMode"
                      checked={targetDrdMode === 'new'}
                      onChange={() => setTargetDrdMode('new')}
                      className="text-blue-600"
                    />
                    <span className="font-medium text-slate-800">New DRD</span>
                  </label>
                </div>

                {targetDrdMode === 'existing' ? (
                  <select
                    value={existingDrdId}
                    onChange={(e) => setExistingDrdId(e.target.value)}
                    className="w-full px-3 py-2 border border-slate-200 rounded-md bg-white"
                  >
                    {drds.map((g) => (
                      <option key={g.id} value={g.id}>
                        {g.name}
                      </option>
                    ))}
                  </select>
                ) : (
                  <input
                    type="text"
                    value={newDrdName}
                    onChange={(e) => setNewDrdName(e.target.value)}
                    placeholder="New DRD Name"
                    className="w-full px-3 py-2 border border-slate-200 rounded-md bg-white focus:outline-none focus:ring-2 focus:ring-blue-600"
                  />
                )}
              </div>
            </div>
          )}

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
            {mode === 'existing' ? 'Add Linked Task' : 'Create & Add Task'}
          </button>
        </div>
      </div>
    </div>,
    document.body
  );
}
