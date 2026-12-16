import { useMemo, useRef, useState } from 'react';
import {
  ArrowRight,
  Database,
  FileCode2,
  FilePlus2,
  FolderOpen,
  GitBranch,
  Layers,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { ImportedFilesSummary } from '../engine/camundaXml';
import alignaLogo from '../assets/images/aligna_smart_girl_logo_1796035693223.jpg';
import {
  createProjectFromImportedFiles,
  detectImportConflicts,
  DuplicateIdStrategy,
  ImportConflict,
  ImportConflictResolution,
  validateConflictResolutions,
} from '../engine/mergeImport';
import { BrowserStorageEstimate, formatByteSize } from '../engine/projectStorage';
import { sortByAlpha } from '../engine/sortUtils';
import { readUploadedModelFiles } from '../engine/zipUpload';
import { WorkspaceProject } from '../types/model';
import { APP_DISPLAY_NAME } from '../version';
import { ImportConflictList } from './ImportConflictList';

interface LaunchHubProps {
  savedProjects: WorkspaceProject[];
  loadingSaved?: boolean;
  storageEstimate?: BrowserStorageEstimate | null;
  hideHeaderLogo?: boolean;
  onOpenProject: (project: WorkspaceProject, importSummary?: ImportedFilesSummary) => void;
  onImportFiles?: (
    files: { name: string; content: string }[],
    workspaceName: string,
    resolutions?: Record<string, ImportConflictResolution>
  ) => void;
  onCreateBlank: (name: string) => void;
  onOpenDemo: (demoKey: 'loan' | 'claim') => void;
  onDeleteProject: (projectId: string) => void;
}

export function LaunchHub({
  savedProjects,
  loadingSaved = false,
  storageEstimate,
  hideHeaderLogo = false,
  onOpenProject,
  onImportFiles,
  onCreateBlank,
  onOpenDemo,
  onDeleteProject,
}: LaunchHubProps) {
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [queuedFiles, setQueuedFiles] = useState<{ name: string; content: string }[]>([]);
  const [importName, setImportName] = useState('Imported Workspace');
  const [blankName, setBlankName] = useState('New Empty Workflow');
  const [importError, setImportError] = useState<string | null>(null);
  const [dragging, setDragging] = useState(false);
  const [conflictModalOpen, setConflictModalOpen] = useState(false);
  const [resolutions, setResolutions] = useState<
    Record<string, ImportConflictResolution>
  >({});

  const conflicts: ImportConflict[] = useMemo(() => {
    if (queuedFiles.length === 0) return [];
    return detectImportConflicts(null, queuedFiles);
  }, [queuedFiles]);

  const getEffectiveResolution = (c: ImportConflict): ImportConflictResolution => {
    const stored = resolutions[c.conflictKey];
    if (stored) {
      if (stored.strategy === 'overwrite' && !c.allowOverwrite) {
        return { strategy: 'rename_new', newId: c.suggestedNewId };
      }
      return stored;
    }
    return { strategy: 'rename_new', newId: c.suggestedNewId };
  };

  const validationErrors = useMemo(() => {
    if (!conflictModalOpen || conflicts.length === 0) return {};
    return validateConflictResolutions(
      null,
      queuedFiles,
      conflicts,
      getEffectiveResolution
    );
  }, [conflictModalOpen, queuedFiles, conflicts, resolutions]);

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
    setImportError(null);
    const { files: loaded, detectedProjectName, errors } =
      await readUploadedModelFiles(fileList);

    if (errors.length > 0) {
      setImportError(errors[0]);
    }

    if (detectedProjectName && importName === 'Imported Workspace') {
      setImportName(detectedProjectName);
    }

    if (loaded.length > 0) {
      setResolutions({});
      setConflictModalOpen(false);
      setQueuedFiles((prev) => {
        const byName = new Map(prev.map((p) => [p.name, p]));
        for (const item of loaded) byName.set(item.name, item);
        return Array.from(byName.values());
      });
    }
  };

  const finishLaunchImport = (finalResolutions?: Record<string, ImportConflictResolution>) => {
    const targetName = importName.trim() || 'Imported Workspace';
    setConflictModalOpen(false);
    if (onImportFiles) {
      onImportFiles(queuedFiles, targetName, finalResolutions);
      return;
    }
    const { project, summary } = createProjectFromImportedFiles(
      queuedFiles,
      targetName,
      finalResolutions
    );
    onOpenProject(project, summary);
  };

  const handleImportLaunch = () => {
    if (queuedFiles.length === 0) {
      setImportError('Select at least one .bpmn or .dmn file to open.');
      return;
    }
    if (conflicts.length > 0) {
      setConflictModalOpen(true);
      return;
    }
    finishLaunchImport();
  };

  const handleConfirmLaunchConflicts = () => {
    if (hasValidationErrors) return;
    const finalResolutions: Record<string, ImportConflictResolution> = {};
    for (const c of conflicts) {
      finalResolutions[c.conflictKey] = getEffectiveResolution(c);
    }
    finishLaunchImport(finalResolutions);
  };

  return (
    <div className="min-h-screen bg-slate-50 flex flex-col">
      <header className="h-14 bg-white border-b border-slate-200 px-8 flex items-center justify-between">
        <div className="flex items-center gap-2.5">
          <img
            src={alignaLogo}
            alt="Aligna logo"
            referrerPolicy="no-referrer"
            data-aligna-header-logo="true"
            className={`w-7 h-7 rounded-full object-cover border border-slate-200 shadow-xs shrink-0 ${
              hideHeaderLogo ? 'opacity-0' : 'opacity-100'
            }`}
          />
          <span className="font-display text-base font-bold tracking-tight text-slate-900">
            {APP_DISPLAY_NAME}
          </span>
        </div>
        <span className="text-xs text-slate-500">
          Process Variables · DMN DRD &amp; BPMN 2.0
        </span>
      </header>

      <main className="flex-1 max-w-6xl w-full mx-auto px-8 py-12 space-y-12">
        <section className="max-w-3xl">
          <h1 className="font-display text-3xl font-bold tracking-tight text-slate-900 text-balance">
            Visual BPMN, DMN, and DRD modeling with shared variables.
          </h1>
          <p className="mt-3 text-base text-slate-600 leading-relaxed">
            Open existing BPMN and DMN files together, explore a pre-configured multi-table workflow, or start a new project from scratch.
          </p>
        </section>

        {/* Primary 3-column Launcher */}
        <section className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-stretch">
          {/* Column 1 (5 cols): Open Existing Files */}
          <div className="lg:col-span-5 bg-white border border-slate-200 rounded-lg p-6 flex flex-col justify-between">
            <div>
              <div className="flex items-center gap-2 text-slate-900 mb-1">
                <Upload className="w-4 h-4 text-blue-600" />
                <h2 className="font-display text-base font-semibold">
                  Open Existing Files
                </h2>
              </div>
              <p className="text-xs text-slate-600 mb-4">
                Load one or more <code className="font-mono">.bpmn</code> and <code className="font-mono">.dmn</code> files together. Cross-file decision references, DRD links, and variables are imported automatically.
              </p>

              <div
                onDragOver={(e) => {
                  e.preventDefault();
                  setDragging(true);
                }}
                onDragLeave={() => setDragging(false)}
                onDrop={(e) => {
                  e.preventDefault();
                  setDragging(false);
                  handleFilesSelected(e.dataTransfer.files);
                }}
                onClick={() => fileInputRef.current?.click()}
                className={`border border-dashed rounded-lg p-6 text-center cursor-pointer transition-colors ${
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
                  onChange={(e) => handleFilesSelected(e.target.files)}
                  className="hidden"
                />
                <FileCode2 className="w-6 h-6 text-slate-400 mx-auto mb-2" />
                <p className="text-xs font-medium text-slate-800">
                  Drop an exported .zip bundle, or .bpmn, .dmn, and .json files
                </p>
                <p className="text-[11px] text-slate-500 mt-1">
                  Supports end-of-session ZIP archives or multi-file selection
                </p>
              </div>

              {queuedFiles.length > 0 && (
                <div className="mt-4 space-y-2">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-medium text-slate-700">
                      Queued Files ({queuedFiles.length})
                    </span>
                    <button
                      type="button"
                      onClick={() => {
                        setQueuedFiles([]);
                        setResolutions({});
                        setConflictModalOpen(false);
                      }}
                      className="text-[11px] text-slate-500 hover:text-slate-800 cursor-pointer"
                    >
                      Clear all
                    </button>
                  </div>
                  <div className="divide-y divide-slate-100 border border-slate-200 rounded-md max-h-32 overflow-y-auto">
                    {sortByAlpha(queuedFiles, (f) => f.name).map((f) => (
                      <div
                        key={f.name}
                        className="px-3 py-1.5 flex items-center justify-between text-xs bg-white"
                      >
                        <span className="font-mono text-slate-800 truncate">{f.name}</span>
                        <button
                          type="button"
                          onClick={() => {
                            setResolutions({});
                            setConflictModalOpen(false);
                            setQueuedFiles((prev) =>
                              prev.filter((item) => item.name !== f.name)
                            );
                          }}
                          className="text-slate-400 hover:text-red-600 cursor-pointer ml-2"
                          aria-label={`Remove ${f.name}`}
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    ))}
                  </div>

                  <div>
                    <label className="block text-[11px] font-medium text-slate-700 mb-1">
                      Workspace Name
                    </label>
                    <input
                      type="text"
                      value={importName}
                      onChange={(e) => setImportName(e.target.value)}
                      className="w-full px-3 py-1.5 text-xs border border-slate-200 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-600"
                    />
                  </div>

                  {conflicts.length > 0 && (
                    <p className="text-[11px] text-amber-800 bg-amber-50 border border-amber-200 rounded px-2.5 py-1.5">
                      {conflicts.length} duplicate ID{conflicts.length === 1 ? '' : 's'} detected across the selected files. You will be asked to choose versions or unique IDs before opening.
                    </p>
                  )}
                </div>
              )}

              {importError && (
                <p className="mt-3 text-xs text-red-600">{importError}</p>
              )}
            </div>

            <button
              type="button"
              onClick={handleImportLaunch}
              disabled={queuedFiles.length === 0}
              className={`mt-5 w-full px-4 py-2.5 text-xs font-semibold rounded-md flex items-center justify-center gap-2 transition-colors cursor-pointer ${
                queuedFiles.length > 0
                  ? 'bg-blue-600 hover:bg-blue-700 text-white'
                  : 'bg-slate-100 text-slate-400 cursor-not-allowed'
              }`}
            >
              <span>
                {conflicts.length > 0
                  ? 'Review Duplicate IDs & Open'
                  : 'Import & Open Workspace'}
              </span>
              <ArrowRight className="w-3.5 h-3.5" />
            </button>
          </div>

          {conflictModalOpen && conflicts.length > 0 && (
            <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-4">
              <div className="bg-white border border-slate-200 rounded-lg max-w-4xl w-[95vw] max-h-[90vh] flex flex-col p-6 space-y-4 shadow-xl">
                <div className="flex items-start justify-between gap-4 shrink-0">
                  <div>
                    <h2 className="font-display text-base font-semibold text-slate-900">
                      Resolve Duplicate IDs Before Opening &ldquo;{importName.trim() || 'Imported Workspace'}&rdquo;
                    </h2>
                    <p className="text-xs text-slate-600 mt-1">
                      Duplicate IDs were found inside or across the imported files. Choose which version to keep if they represent the same object, or rename IDs so every BPMN, DRD, DMN, Expression, and connection ID is unique.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => setConflictModalOpen(false)}
                    className="p-1 text-slate-400 hover:text-slate-700 rounded cursor-pointer"
                    aria-label="Close duplicate ID modal"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>

                <div className="flex-1 min-h-0 overflow-y-auto pr-1">
                  <ImportConflictList
                    conflicts={conflicts}
                    getResolution={getEffectiveResolution}
                    validationErrors={validationErrors}
                    onSetStrategy={setConflictStrategy}
                    onSetNewId={setConflictNewId}
                    onApplyAll={applyStrategyToAllConflicts}
                  />
                </div>

                <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-100 shrink-0">
                  <button
                    type="button"
                    onClick={() => setConflictModalOpen(false)}
                    className="px-4 py-2 text-xs font-medium text-slate-600 hover:text-slate-900 cursor-pointer"
                  >
                    Back
                  </button>
                  <button
                    type="button"
                    disabled={hasValidationErrors}
                    onClick={handleConfirmLaunchConflicts}
                    className="px-4 py-2 text-xs font-semibold text-white bg-blue-600 hover:bg-blue-700 disabled:bg-slate-200 disabled:text-slate-400 disabled:cursor-not-allowed rounded-md flex items-center gap-1.5 cursor-pointer"
                  >
                    <Upload className="w-3.5 h-3.5" />
                    <span>Open Workspace</span>
                  </button>
                </div>
              </div>
            </div>
          )}

          {/* Column 2 (4 cols): Pre-Configured Demo Projects */}
          <div className="lg:col-span-4 bg-white border border-slate-200 rounded-lg p-6 flex flex-col justify-between">
            <div>
              <div className="flex items-center gap-2 text-slate-900 mb-1">
                <GitBranch className="w-4 h-4 text-blue-600" />
                <h2 className="font-display text-base font-semibold">
                  Pre-Configured Demo Projects
                </h2>
              </div>
              <p className="text-xs text-slate-600 mb-4">
                Ready-to-run workspaces showcasing chained DMN DRDs, database parameter lookups, and JUEL routing.
              </p>

              <div className="space-y-3">
                <button
                  type="button"
                  onClick={() => onOpenDemo('loan')}
                  className="w-full text-left p-4 border border-slate-200 hover:border-blue-600 rounded-lg transition-colors cursor-pointer group bg-white"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-display text-sm font-semibold text-slate-900 group-hover:text-blue-600">
                      Loan Underwriting &amp; Risk Pipeline
                    </span>
                    <ArrowRight className="w-4 h-4 text-slate-400 group-hover:text-blue-600 shrink-0" />
                  </div>
                  <p className="mt-1.5 text-xs text-slate-600 leading-relaxed">
                    Two-stage DMN DRD (Credit Tier → Loan Approval), Core Banking DB lookup parameters, Knowledge Sources, and automated BPMN mapping.
                  </p>
                  <div className="mt-2.5 flex items-center gap-2 text-[11px] text-slate-500">
                    <span className="inline-flex items-center gap-1">
                      <Layers className="w-3 h-3" /> 10 typed variables
                    </span>
                    <span aria-hidden="true">·</span>
                    <span className="inline-flex items-center gap-1">
                      <Database className="w-3 h-3" /> 1 DB source
                    </span>
                    <span aria-hidden="true">·</span>
                    <span>2 chained DMNs</span>
                  </div>
                </button>

                <button
                  type="button"
                  onClick={() => onOpenDemo('claim')}
                  className="w-full text-left p-4 border border-slate-200 hover:border-blue-600 rounded-lg transition-colors cursor-pointer group bg-white"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-display text-sm font-semibold text-slate-900 group-hover:text-blue-600">
                      Insurance Claim Triage
                    </span>
                    <ArrowRight className="w-4 h-4 text-slate-400 group-hover:text-blue-600 shrink-0" />
                  </div>
                  <p className="mt-1.5 text-xs text-slate-600 leading-relaxed">
                    Enum-enforced claim routing with Claims Warehouse DB parameters and single-entry DMN output binding.
                  </p>
                  <div className="mt-2.5 flex items-center gap-2 text-[11px] text-slate-500">
                    <span>4 typed variables</span>
                    <span aria-hidden="true">·</span>
                    <span>1 DB source</span>
                    <span aria-hidden="true">·</span>
                    <span>1 DMN table</span>
                  </div>
                </button>
              </div>
            </div>
          </div>

          {/* Column 3 (3 cols): Blank Project */}
          <div className="lg:col-span-3 bg-white border border-slate-200 rounded-lg p-6 flex flex-col justify-between">
            <div>
              <div className="flex items-center gap-2 text-slate-900 mb-1">
                <FilePlus2 className="w-4 h-4 text-blue-600" />
                <h2 className="font-display text-base font-semibold">
                  Blank Project
                </h2>
              </div>
              <p className="text-xs text-slate-600 mb-4">
                Start fresh with an empty variable schema, a starter DMN table, and a clean BPMN flow.
              </p>

              <label className="block text-[11px] font-medium text-slate-700 mb-1">
                Project Name
              </label>
              <input
                type="text"
                value={blankName}
                onChange={(e) => setBlankName(e.target.value)}
                className="w-full px-3 py-2 text-xs border border-slate-200 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-600"
              />
            </div>

            <button
              type="button"
              onClick={() => onCreateBlank(blankName.trim() || 'Untitled Project')}
              className="mt-5 w-full px-4 py-2.5 text-xs font-semibold text-slate-900 bg-slate-100 hover:bg-slate-200 rounded-md transition-colors cursor-pointer"
            >
              Create Blank Project
            </button>
          </div>
        </section>

        {/* Saved Local Workspaces */}
        {(savedProjects.length > 0 || loadingSaved) && (
          <section className="pt-4 border-t border-slate-200">
            <div className="flex flex-wrap items-center justify-between gap-2 mb-4">
              <div className="flex items-center gap-2">
                <FolderOpen className="w-4 h-4 text-slate-500" />
                <h2 className="font-display text-sm font-semibold text-slate-900">
                  Saved Browser Workspaces (IndexedDB)
                </h2>
              </div>
              <div className="flex items-center gap-3 text-xs text-slate-500 tabular-nums">
                {storageEstimate && (
                  <span>
                    {formatByteSize(storageEstimate.usedBytes)} used of{' '}
                    {formatByteSize(storageEstimate.quotaBytes)}
                  </span>
                )}
                <span>
                  {loadingSaved
                    ? 'Loading...'
                    : `${savedProjects.length} ${savedProjects.length === 1 ? 'project' : 'projects'}`}
                </span>
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
              {sortByAlpha(savedProjects, (proj) => proj.name).map((proj) => (
                <div
                  key={proj.id}
                  className="bg-white border border-slate-200 rounded-lg p-4 flex items-start justify-between gap-3 hover:border-slate-300 transition-colors"
                >
                  <button
                    type="button"
                    onClick={() => onOpenProject(proj)}
                    className="text-left min-w-0 flex-1 cursor-pointer"
                  >
                    <p className="text-sm font-semibold text-slate-900 truncate hover:text-blue-600">
                      {proj.name}
                    </p>
                    <p className="mt-1 text-xs text-slate-500 line-clamp-1">
                      {proj.processes.length} BPMN · {proj.dmnModel.decisions.length} DMN ·{' '}
                      {proj.databaseSources.length} DB
                    </p>
                  </button>
                  <button
                    type="button"
                    onClick={() => onDeleteProject(proj.id)}
                    className="p-1.5 text-slate-400 hover:text-red-600 rounded cursor-pointer shrink-0"
                    aria-label={`Delete ${proj.name}`}
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              ))}
            </div>
          </section>
        )}
      </main>
    </div>
  );
}
