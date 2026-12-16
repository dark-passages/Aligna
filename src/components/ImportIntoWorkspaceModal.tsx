import { useMemo, useRef, useState } from 'react';
import { FileCode2, Trash2, Upload, X } from 'lucide-react';
import {
  detectImportConflicts,
  DuplicateIdStrategy,
  ImportConflict,
  ImportConflictPolicy,
  ImportConflictResolution,
  validateConflictResolutions,
} from '../engine/mergeImport';
import { sortByAlpha } from '../engine/sortUtils';
import { readUploadedModelFiles, UploadedModelFile } from '../engine/zipUpload';
import { WorkspaceProject } from '../types/model';
import { ImportConflictList } from './ImportConflictList';

interface ImportIntoWorkspaceModalProps {
  project: WorkspaceProject;
  onImport: (
    files: UploadedModelFile[],
    conflictPolicy: ImportConflictPolicy,
    resolutions?: Record<string, ImportConflictResolution>
  ) => void;
  onClose: () => void;
}

const CONFLICT_OPTIONS: {
  id: ImportConflictPolicy;
  label: string;
  hint: string;
}[] = [
  {
    id: 'overwrite',
    label: 'Update matching & add new',
    hint: 'Replaces existing objects with matching IDs and adds new ones.',
  },
  {
    id: 'skip',
    label: 'Add new only (skip existing)',
    hint: 'Keeps all existing models untouched and imports only brand-new IDs.',
  },
  {
    id: 'keepBoth',
    label: 'Keep both (rename new duplicates)',
    hint: 'Creates a new BPMN or DRD for each imported file and renames colliding IDs so both remain.',
  },
];

export function ImportIntoWorkspaceModal({
  project,
  onImport,
  onClose,
}: ImportIntoWorkspaceModalProps) {
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [queuedFiles, setQueuedFiles] = useState<UploadedModelFile[]>([]);
  const [conflictPolicy, setConflictPolicy] =
    useState<ImportConflictPolicy>('overwrite');
  const [resolutions, setResolutions] = useState<
    Record<string, ImportConflictResolution>
  >({});
  const [dragging, setDragging] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const conflicts: ImportConflict[] = useMemo(() => {
    if (queuedFiles.length === 0) return [];
    return detectImportConflicts(project, queuedFiles);
  }, [project, queuedFiles]);

  const getEffectiveResolution = (c: ImportConflict): ImportConflictResolution => {
    const stored = resolutions[c.conflictKey];
    if (stored) {
      if (stored.strategy === 'overwrite' && !c.allowOverwrite) {
        return { strategy: 'rename_new', newId: c.suggestedNewId };
      }
      return stored;
    }
    if (conflictPolicy === 'keepBoth') {
      return { strategy: 'rename_new', newId: c.suggestedNewId };
    }
    if (conflictPolicy === 'skip') {
      return { strategy: 'skip' };
    }
    return c.allowOverwrite
      ? { strategy: 'overwrite' }
      : { strategy: 'rename_new', newId: c.suggestedNewId };
  };

  const validationErrors = useMemo(() => {
    if (conflicts.length === 0) return {};
    return validateConflictResolutions(
      project,
      queuedFiles,
      conflicts,
      getEffectiveResolution
    );
  }, [project, queuedFiles, conflicts, resolutions, conflictPolicy]);

  const hasValidationErrors = Object.keys(validationErrors).length > 0;

  const setConflictStrategy = (c: ImportConflict, strategy: DuplicateIdStrategy) => {
    const safeStrategy: DuplicateIdStrategy =
      strategy === 'overwrite' && !c.allowOverwrite ? 'rename_new' : strategy;
    setResolutions((prev) => {
      const existing = prev[c.conflictKey];
      let newId = existing?.newId;
      if (safeStrategy === 'rename_existing') {
        newId =
          existing?.strategy === 'rename_existing' && existing.newId
            ? existing.newId
            : c.suggestedExistingId;
      } else if (safeStrategy === 'rename_new') {
        newId =
          existing?.strategy === 'rename_new' && existing.newId
            ? existing.newId
            : c.suggestedNewId;
      } else {
        newId = undefined;
      }
      return {
        ...prev,
        [c.conflictKey]: { strategy: safeStrategy, ...(newId !== undefined ? { newId } : {}) },
      };
    });
  };

  const setConflictNewId = (c: ImportConflict, newId: string) => {
    const clean = newId.replace(/\s+/g, '_');
    setResolutions((prev) => {
      const cur = prev[c.conflictKey] || getEffectiveResolution(c);
      return {
        ...prev,
        [c.conflictKey]: { ...cur, newId: clean },
      };
    });
  };

  const applyStrategyToAllConflicts = (strategy: DuplicateIdStrategy) => {
    if (strategy === 'overwrite') setConflictPolicy('overwrite');
    else if (strategy === 'rename_new') setConflictPolicy('keepBoth');
    else if (strategy === 'skip') setConflictPolicy('skip');

    const next: Record<string, ImportConflictResolution> = {};
    for (const c of conflicts) {
      if (strategy === 'rename_existing') {
        next[c.conflictKey] = { strategy, newId: c.suggestedExistingId };
      } else if (strategy === 'rename_new') {
        next[c.conflictKey] = { strategy, newId: c.suggestedNewId };
      } else if (strategy === 'skip') {
        next[c.conflictKey] = { strategy: 'skip' };
      } else {
        next[c.conflictKey] = c.allowOverwrite
          ? { strategy: 'overwrite' }
          : { strategy: 'rename_new', newId: c.suggestedNewId };
      }
    }
    setResolutions(next);
  };

  const handleFilesSelected = async (fileList: FileList | null) => {
    if (!fileList || fileList.length === 0) return;
    setErrorMsg(null);
    const { files, errors } = await readUploadedModelFiles(fileList);
    if (errors.length > 0) {
      setErrorMsg(errors[0]);
    }
    if (files.length > 0) {
      setQueuedFiles((prev) => {
        const byName = new Map(prev.map((p) => [p.name, p]));
        for (const item of files) byName.set(item.name, item);
        return Array.from(byName.values());
      });
    }
  };

  const handleConfirmImport = () => {
    if (queuedFiles.length === 0) {
      setErrorMsg('Select at least one .zip, .bpmn, .dmn, or .json file.');
      return;
    }
    if (hasValidationErrors) {
      setErrorMsg('Resolve duplicate or empty custom IDs highlighted below before merging.');
      return;
    }
    const finalResolutions: Record<string, ImportConflictResolution> = {};
    for (const c of conflicts) {
      finalResolutions[c.conflictKey] = getEffectiveResolution(c);
    }
    const allResolutions = Object.values(finalResolutions);
    const effectivePolicy: ImportConflictPolicy =
      conflictPolicy === 'keepBoth' ||
      (conflicts.length > 0 &&
        allResolutions.length > 0 &&
        allResolutions.every((r) => r.strategy === 'rename_new'))
        ? 'keepBoth'
        : conflictPolicy;
    onImport(
      queuedFiles,
      effectivePolicy,
      conflicts.length > 0 ? finalResolutions : undefined
    );
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-4">
      <div className="bg-white border border-slate-200 rounded-lg max-w-5xl w-[95vw] min-h-[78vh] max-h-[94vh] flex flex-col p-6 space-y-4 shadow-xl">
        <div className="flex items-start justify-between gap-4 shrink-0">
          <div>
            <h2 className="font-display text-base font-semibold text-slate-900">
              Import Files into &ldquo;{project.name}&rdquo;
            </h2>
            <p className="text-xs text-slate-600 mt-1">
              Merge additional BPMN processes, DMN/DRD objects, schemas, or exported ZIP bundles into this active workspace (supports Ctrl+Z Undo).
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1 text-slate-400 hover:text-slate-700 rounded cursor-pointer"
            aria-label="Close import modal"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="flex-1 min-h-0 overflow-y-auto space-y-4 pr-1">
          <div
            onDragOver={(e) => {
              e.preventDefault();
              setDragging(true);
            }}
            onDragLeave={() => setDragging(false)}
            onDrop={(e) => {
              e.preventDefault();
              setDragging(false);
              void handleFilesSelected(e.dataTransfer.files);
            }}
            onClick={() => fileInputRef.current?.click()}
            className={`border border-dashed rounded-lg ${
              queuedFiles.length > 0 ? 'py-3 px-4' : 'p-5'
            } text-center cursor-pointer transition-colors ${
              dragging
                ? 'border-blue-600 bg-blue-50'
                : 'border-slate-300 bg-slate-50 hover:border-slate-400'
            }`}
          >
            <input
              ref={fileInputRef}
              type="file"
              multiple
              accept=".zip,.bpmn,.dmn,.json"
              onChange={(e) => void handleFilesSelected(e.target.files)}
              className="hidden"
            />
            <FileCode2 className="w-6 h-6 text-slate-400 mx-auto mb-2" />
            <p className="text-xs font-medium text-slate-800">
              Drop .zip bundles, .bpmn, .dmn, or .json files here
            </p>
            <p className="text-[11px] text-slate-500 mt-1">
              Click to browse multiple files simultaneously
            </p>
          </div>

          {queuedFiles.length > 0 && (
            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-xs font-medium text-slate-700">
                  Ready to Merge ({queuedFiles.length} file
                  {queuedFiles.length === 1 ? '' : 's'})
                </span>
                <button
                  type="button"
                  onClick={() => {
                    setQueuedFiles([]);
                    setResolutions({});
                  }}
                  className="text-[11px] text-slate-500 hover:text-slate-800 cursor-pointer"
                >
                  Clear all
                </button>
              </div>
              <div className="divide-y divide-slate-100 border border-slate-200 rounded-md max-h-36 overflow-y-auto">
                {sortByAlpha(queuedFiles, (f) => f.name).map((f) => (
                  <div
                    key={f.name}
                    className="px-3 py-1.5 flex items-center justify-between text-xs bg-white"
                  >
                    <span className="font-mono text-slate-800 break-all">{f.name}</span>
                    <button
                      type="button"
                      onClick={() =>
                        setQueuedFiles((prev) => prev.filter((item) => item.name !== f.name))
                      }
                      className="text-slate-400 hover:text-red-600 cursor-pointer ml-2"
                      aria-label={`Remove ${f.name}`}
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                ))}
              </div>
            </div>
          )}

          <div className="space-y-1.5">
            <label className="block text-[11px] font-semibold text-slate-700">
              If an imported file, diagram, or variable already exists:
            </label>
            <div className={conflicts.length > 0 ? 'grid grid-cols-1 sm:grid-cols-3 gap-2' : 'space-y-1.5'}>
              {CONFLICT_OPTIONS.map((opt) => (
                <label
                  key={opt.id}
                  className={`flex items-start gap-2.5 p-2.5 rounded-md border text-xs cursor-pointer transition-colors ${
                    conflictPolicy === opt.id
                      ? 'border-blue-500 bg-blue-50/50'
                      : 'border-slate-200 bg-white hover:bg-slate-50'
                  }`}
                >
                  <input
                    type="radio"
                    name="conflictPolicy"
                    checked={conflictPolicy === opt.id}
                    onChange={() => {
                      setConflictPolicy(opt.id);
                      setResolutions({});
                    }}
                    className="mt-0.5 text-blue-600"
                  />
                  <div className="min-w-0">
                    <p className="font-medium text-slate-900">{opt.label}</p>
                    <p className="text-[11px] text-slate-500">{opt.hint}</p>
                  </div>
                </label>
              ))}
            </div>
          </div>

          {conflicts.length > 0 && (
            <ImportConflictList
              conflicts={conflicts}
              getResolution={getEffectiveResolution}
              validationErrors={validationErrors}
              onSetStrategy={setConflictStrategy}
              onSetNewId={setConflictNewId}
              onApplyAll={applyStrategyToAllConflicts}
            />
          )}

          {errorMsg && <p className="text-xs text-red-600">{errorMsg}</p>}
        </div>

        <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-100 shrink-0">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 text-xs font-medium text-slate-600 hover:text-slate-900 cursor-pointer"
          >
            Cancel
          </button>
          <button
            type="button"
            disabled={queuedFiles.length === 0 || hasValidationErrors}
            onClick={handleConfirmImport}
            className="px-4 py-2 text-xs font-semibold text-white bg-blue-600 hover:bg-blue-700 disabled:bg-slate-200 disabled:text-slate-400 disabled:cursor-not-allowed rounded-md flex items-center gap-1.5 cursor-pointer"
          >
            <Upload className="w-3.5 h-3.5" />
            <span>Merge into Workspace</span>
          </button>
        </div>
      </div>
    </div>
  );
}
