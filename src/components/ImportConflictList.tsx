import { AlertTriangle, ArrowRightLeft, Workflow } from 'lucide-react';
import {
  DuplicateIdStrategy,
  ImportConflict,
  ImportConflictCategory,
  ImportConflictResolution,
} from '../engine/mergeImport';
import {
  DmnTableIcon,
  DrdFolderIcon,
  ExpressionBracesIcon,
  OBJECT_REF_STYLES,
} from './TaskIcons';

interface ImportConflictListProps {
  conflicts: ImportConflict[];
  getResolution: (conflict: ImportConflict) => ImportConflictResolution;
  validationErrors: Record<string, string>;
  onSetStrategy: (conflict: ImportConflict, strategy: DuplicateIdStrategy) => void;
  onSetNewId: (conflict: ImportConflict, newId: string) => void;
  onApplyAll?: (strategy: DuplicateIdStrategy) => void;
  maxListHeightClass?: string;
}

function getConflictVisual(category: ImportConflictCategory): {
  badgeClass: string;
  renderIcon: () => React.ReactNode;
} {
  switch (category) {
    case 'decision':
      return {
        badgeClass: OBJECT_REF_STYLES.dmn.badgeClass,
        renderIcon: () => <DmnTableIcon size={14} />,
      };
    case 'expression':
      return {
        badgeClass: OBJECT_REF_STYLES.expression.badgeClass,
        renderIcon: () => <ExpressionBracesIcon size={14} />,
      };
    case 'drd':
    case 'inputData':
    case 'knowledgeSource':
    case 'bkm':
    case 'decisionService':
    case 'dmnAnnotation':
      return {
        badgeClass: OBJECT_REF_STYLES.drd.badgeClass,
        renderIcon: () => <DrdFolderIcon size={14} />,
      };
    case 'dmnConnection':
      return {
        badgeClass: OBJECT_REF_STYLES.drd.badgeClass,
        renderIcon: () => (
          <ArrowRightLeft className="w-3.5 h-3.5 text-amber-600 shrink-0" aria-hidden="true" />
        ),
      };
    case 'bpmnConnection':
      return {
        badgeClass: OBJECT_REF_STYLES.bpmn.badgeClass,
        renderIcon: () => (
          <ArrowRightLeft className="w-3.5 h-3.5 text-slate-600 shrink-0" aria-hidden="true" />
        ),
      };
    case 'process':
    case 'bpmnElement':
    default:
      return {
        badgeClass: OBJECT_REF_STYLES.bpmn.badgeClass,
        renderIcon: () => (
          <Workflow className="w-3.5 h-3.5 text-slate-600 shrink-0" aria-hidden="true" />
        ),
      };
  }
}

export function ImportConflictList({
  conflicts,
  getResolution,
  validationErrors,
  onSetStrategy,
  onSetNewId,
  onApplyAll,
  maxListHeightClass = 'max-h-[54vh]',
}: ImportConflictListProps) {
  if (conflicts.length === 0) return null;

  const allIntra = conflicts.every((c) => c.isIntraImport);

  return (
    <div className="space-y-2.5 border border-amber-200 bg-amber-50/40 rounded-lg p-3.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0" />
          <div>
            <p className="text-xs font-semibold text-slate-900">
              {conflicts.length} Duplicate Object ID{conflicts.length === 1 ? '' : 's'} Detected
            </p>
            <p className="text-[11px] text-slate-600">
              Review the parent names and object names below. If both refer to the same object, choose which version to keep—otherwise assign a unique ID so all BPMN, DRD, DMN, Expression, and connection IDs remain unique.
            </p>
          </div>
        </div>
        {onApplyAll && conflicts.length > 1 && (
          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={() => onApplyAll('overwrite')}
              className="px-2 py-1 text-[10px] font-medium bg-white border border-slate-200 rounded hover:bg-slate-50 text-slate-700 cursor-pointer"
            >
              {allIntra ? 'Keep 2nd (replace)' : 'Keep imported (overwrite)'}
            </button>
            <button
              type="button"
              onClick={() => onApplyAll('rename_existing')}
              className="px-2 py-1 text-[10px] font-medium bg-white border border-slate-200 rounded hover:bg-slate-50 text-slate-700 cursor-pointer"
            >
              {allIntra ? 'Change 1st IDs' : 'Change existing IDs'}
            </button>
            <button
              type="button"
              onClick={() => onApplyAll('rename_new')}
              className="px-2 py-1 text-[10px] font-medium bg-white border border-slate-200 rounded hover:bg-slate-50 text-slate-700 cursor-pointer"
            >
              {allIntra ? 'Change 2nd IDs' : 'Change imported IDs'}
            </button>
            <button
              type="button"
              onClick={() => onApplyAll('skip')}
              className="px-2 py-1 text-[10px] font-medium bg-white border border-slate-200 rounded hover:bg-slate-50 text-slate-700 cursor-pointer"
            >
              {allIntra ? 'Keep 1st (skip 2nd)' : 'Keep existing (skip)'}
            </button>
          </div>
        )}
      </div>

      <div className={`space-y-2.5 ${maxListHeightClass} overflow-y-auto pr-1`}>
        {conflicts.map((c) => {
          const res = getResolution(c);
          const visual = getConflictVisual(c.category);
          const err = validationErrors[c.conflictKey];
          const isIntra = Boolean(c.isIntraImport);

          const leftTitle = isIntra ? '1st Version (earlier file)' : 'Existing in Workspace';
          const rightTitle = isIntra ? '2nd Version (duplicate)' : 'Imported Version';

          return (
            <div
              key={c.conflictKey}
              className="bg-white border border-slate-200 rounded-md p-3 space-y-2.5 text-xs"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-2 min-w-0">
                  <span
                    className={`inline-flex items-center gap-1.5 px-2 py-0.5 text-[10px] font-medium border rounded shrink-0 ${visual.badgeClass}`}
                  >
                    {visual.renderIcon()}
                    <span>{c.categoryLabel}</span>
                  </span>
                  <span className="font-mono font-semibold text-slate-900 break-all whitespace-normal">
                    {c.id}
                  </span>
                </div>
                {!c.allowOverwrite && (
                  <span className="text-[10px] font-medium text-amber-800 bg-amber-50 border border-amber-200 px-2 py-0.5 rounded">
                    Different parents &mdash; rename an ID to keep both
                  </span>
                )}
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 bg-slate-50/80 border border-slate-200/80 rounded p-2">
                <div className="min-w-0 space-y-0.5">
                  <p className="text-[10px] font-semibold uppercase tracking-wide text-slate-500">
                    {leftTitle}
                  </p>
                  {c.existingParentName && (
                    <p className="text-[11px] text-slate-600 truncate" title={c.existingParentName}>
                      Parent: <span className="font-medium text-slate-800">{c.existingParentName}</span>
                    </p>
                  )}
                  <p className="text-xs font-semibold text-slate-900 break-words">
                    {c.existingName}
                  </p>
                  {c.existingDetail && (
                    <p className="text-[10px] text-slate-500">{c.existingDetail}</p>
                  )}
                </div>

                <div className="min-w-0 space-y-0.5 sm:border-l sm:border-slate-200 sm:pl-2.5">
                  <p className="text-[10px] font-semibold uppercase tracking-wide text-slate-500">
                    {rightTitle}
                  </p>
                  {c.incomingParentName && (
                    <p className="text-[11px] text-slate-600 truncate" title={c.incomingParentName}>
                      Parent: <span className="font-medium text-slate-800">{c.incomingParentName}</span>
                    </p>
                  )}
                  <p className="text-xs font-semibold text-slate-900 break-words">
                    {c.incomingName}
                  </p>
                  {c.incomingDetail && (
                    <p className="text-[10px] text-slate-500">{c.incomingDetail}</p>
                  )}
                </div>
              </div>

              <div
                className={`grid grid-cols-1 sm:grid-cols-2 ${
                  c.allowOverwrite ? 'lg:grid-cols-4' : 'lg:grid-cols-3'
                } gap-2`}
              >
                {c.allowOverwrite && (
                  <label
                    className={`flex items-center gap-1.5 px-2.5 py-1.5 rounded border cursor-pointer transition-colors ${
                      res.strategy === 'overwrite'
                        ? 'border-blue-500 bg-blue-50/60 text-blue-900 font-medium'
                        : 'border-slate-200 hover:bg-slate-50 text-slate-700'
                    }`}
                  >
                    <input
                      type="radio"
                      name={`conflict_${c.conflictKey}`}
                      checked={res.strategy === 'overwrite'}
                      onChange={() => onSetStrategy(c, 'overwrite')}
                      className="text-blue-600"
                    />
                    <span className="text-[11px]">
                      {isIntra ? 'Keep 2nd (replace 1st)' : 'Keep imported (overwrite)'}
                    </span>
                  </label>
                )}

                <label
                  className={`flex items-center gap-1.5 px-2.5 py-1.5 rounded border cursor-pointer transition-colors ${
                    res.strategy === 'rename_existing'
                      ? 'border-blue-500 bg-blue-50/60 text-blue-900 font-medium'
                      : 'border-slate-200 hover:bg-slate-50 text-slate-700'
                  }`}
                >
                  <input
                    type="radio"
                    name={`conflict_${c.conflictKey}`}
                    checked={res.strategy === 'rename_existing'}
                    onChange={() => onSetStrategy(c, 'rename_existing')}
                    className="text-blue-600"
                  />
                  <span className="text-[11px]">
                    {isIntra ? 'Change 1st ID' : 'Change existing ID'}
                  </span>
                </label>

                <label
                  className={`flex items-center gap-1.5 px-2.5 py-1.5 rounded border cursor-pointer transition-colors ${
                    res.strategy === 'rename_new'
                      ? 'border-blue-500 bg-blue-50/60 text-blue-900 font-medium'
                      : 'border-slate-200 hover:bg-slate-50 text-slate-700'
                  }`}
                >
                  <input
                    type="radio"
                    name={`conflict_${c.conflictKey}`}
                    checked={res.strategy === 'rename_new'}
                    onChange={() => onSetStrategy(c, 'rename_new')}
                    className="text-blue-600"
                  />
                  <span className="text-[11px]">
                    {isIntra ? 'Change 2nd ID' : 'Change imported ID'}
                  </span>
                </label>

                <label
                  className={`flex items-center gap-1.5 px-2.5 py-1.5 rounded border cursor-pointer transition-colors ${
                    res.strategy === 'skip'
                      ? 'border-blue-500 bg-blue-50/60 text-blue-900 font-medium'
                      : 'border-slate-200 hover:bg-slate-50 text-slate-700'
                  }`}
                >
                  <input
                    type="radio"
                    name={`conflict_${c.conflictKey}`}
                    checked={res.strategy === 'skip'}
                    onChange={() => onSetStrategy(c, 'skip')}
                    className="text-blue-600"
                  />
                  <span className="text-[11px]">
                    {isIntra ? 'Keep 1st (skip 2nd)' : 'Keep existing (skip)'}
                  </span>
                </label>
              </div>

              {(res.strategy === 'rename_existing' || res.strategy === 'rename_new') && (
                <div className="space-y-1 pt-0.5">
                  <div className="flex items-center gap-2">
                    <label className="text-[11px] font-medium text-slate-600 shrink-0">
                      {res.strategy === 'rename_existing'
                        ? isIntra
                          ? 'New ID for 1st version:'
                          : 'New ID for existing object:'
                        : isIntra
                        ? 'New ID for 2nd version:'
                        : 'New ID for imported object:'}
                    </label>
                    <input
                      type="text"
                      value={
                        res.newId ??
                        (res.strategy === 'rename_existing'
                          ? c.suggestedExistingId
                          : c.suggestedNewId)
                      }
                      onChange={(e) => onSetNewId(c, e.target.value)}
                      placeholder={
                        res.strategy === 'rename_existing'
                          ? c.suggestedExistingId
                          : c.suggestedNewId
                      }
                      className={`flex-1 px-2 py-1 text-xs font-mono border rounded bg-white text-slate-900 focus:outline-none ${
                        err
                          ? 'border-red-500 focus:border-red-600'
                          : 'border-slate-300 focus:border-blue-500'
                      }`}
                    />
                  </div>
                  {err && <p className="text-[11px] text-red-600">{err}</p>}
                </div>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}
