import { FolderOpen, Redo2, Undo2, Upload } from 'lucide-react';
import alignaLogo from '../assets/images/aligna_smart_girl_logo_1796035693223.jpg';
import { EngineTargetProfile, WorkspaceMode } from '../types/model';
import { APP_DISPLAY_NAME } from '../version';

interface TopBarProps {
  projectName: string;
  activeMode: WorkspaceMode;
  engineProfile: EngineTargetProfile;
  canUndo: boolean;
  canRedo: boolean;
  undoCount: number;
  onSelectMode: (mode: WorkspaceMode) => void;
  onChangeEngineProfile: (profile: EngineTargetProfile) => void;
  onImportFiles: () => void;
  onExportBundle: () => void;
  onReturnToLauncher: () => void;
  onOpenLauncher: () => void;
  onUndo: () => void;
  onRedo: () => void;
  hideHeaderLogo?: boolean;
}

const MODES: { id: WorkspaceMode; label: string }[] = [
  { id: 'schema', label: 'Schema' },
  { id: 'dmn', label: 'DMN & DRD' },
  { id: 'bpmn', label: 'BPMN Flow' },
  { id: 'simulator', label: 'Simulator' },
];

export function TopBar({
  projectName,
  activeMode,
  engineProfile,
  canUndo,
  canRedo,
  undoCount,
  onSelectMode,
  onChangeEngineProfile,
  onImportFiles,
  onExportBundle,
  onReturnToLauncher,
  onOpenLauncher,
  onUndo,
  onRedo,
  hideHeaderLogo = false,
}: TopBarProps) {
  return (
    <header className="h-14 bg-white border-b border-slate-200 px-4 lg:px-6 flex items-center justify-between gap-4 shrink-0">
      {/* Zone 1: Brand + Active Workspace + Open Files */}
      <div className="flex items-center gap-3 min-w-0">
        <button
          type="button"
          onClick={onReturnToLauncher}
          className="font-display text-base font-bold tracking-tight text-slate-900 hover:text-blue-600 transition-colors whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600 rounded flex items-center gap-2"
        >
          <img
            src={alignaLogo}
            alt="Aligna logo"
            referrerPolicy="no-referrer"
            data-aligna-header-logo="true"
            className={`w-7 h-7 rounded-full object-cover border border-slate-200 shadow-xs shrink-0 ${
              hideHeaderLogo ? 'opacity-0' : 'opacity-100'
            }`}
          />
          <span>{APP_DISPLAY_NAME}</span>
        </button>

        <span className="h-5 w-px bg-slate-200 shrink-0" aria-hidden="true" />

        <div className="hidden sm:flex items-center gap-2 min-w-0">
          <span
            title={projectName}
            className="text-xs font-semibold text-slate-700 truncate max-w-[150px]"
          >
            {projectName}
          </span>
          <button
            type="button"
            onClick={onOpenLauncher}
            title="Open Files / Projects"
            className="px-2.5 py-1.5 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-md flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap shrink-0"
          >
            <FolderOpen className="w-3.5 h-3.5 text-slate-500" />
            <span>Open Files</span>
          </button>
        </div>
      </div>

      {/* Zone 2: 4 Clean Single-Line Navigation Links */}
      <nav className="flex items-center gap-5 lg:gap-7 shrink-0" aria-label="Workspace modes">
        {MODES.map((m) => {
          const isActive = activeMode === m.id;
          return (
            <button
              key={m.id}
              type="button"
              onClick={() => onSelectMode(m.id)}
              className={`relative py-4 text-sm font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600 rounded ${
                isActive
                  ? 'text-blue-600'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              {m.label}
              {isActive && (
                <span className="absolute bottom-0 left-0 right-0 h-0.5 bg-blue-600" />
              )}
            </button>
          );
        })}
      </nav>

      {/* Zone 3: Engine Profile + Undo/Redo + Export */}
      <div className="flex items-center gap-2 shrink-0">
        <select
          value={engineProfile}
          onChange={(e) =>
            onChangeEngineProfile(e.target.value as EngineTargetProfile)
          }
          aria-label="Target execution engine"
          title="Target execution engine XML namespace & validation profile"
          className="px-2 py-1.5 text-xs font-medium text-slate-700 bg-slate-50 border border-slate-200 rounded-md cursor-pointer whitespace-nowrap"
        >
          <option value="functional">Functional design</option>
          <option value="operaton">Engine: Operaton</option>
          <option value="camunda7">Engine: Camunda 7</option>
          <option value="camunda8">Engine: Camunda 8</option>
        </select>

        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={onUndo}
            disabled={!canUndo}
            title="Undo last change (Ctrl+Z)"
            aria-label="Undo"
            className="px-2.5 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-200 hover:bg-slate-50 disabled:opacity-40 disabled:cursor-not-allowed rounded-md flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap"
          >
            <Undo2 className="w-3.5 h-3.5 text-slate-500" />
            <span className="hidden md:inline">Undo</span>
            {undoCount > 0 && (
              <span className="text-[10px] text-slate-400 tabular-nums">
                ({undoCount})
              </span>
            )}
          </button>
          <button
            type="button"
            onClick={onRedo}
            disabled={!canRedo}
            title="Redo (Ctrl+Y / Ctrl+Shift+Z)"
            aria-label="Redo"
            className="px-2 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-200 hover:bg-slate-50 disabled:opacity-40 disabled:cursor-not-allowed rounded-md flex items-center justify-center transition-colors cursor-pointer"
          >
            <Redo2 className="w-3.5 h-3.5 text-slate-500" />
          </button>
        </div>

        <button
          type="button"
          onClick={onImportFiles}
          title="Import & merge BPMN, DMN, schema, or ZIP files into this workspace"
          className="px-2.5 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-200 hover:bg-slate-50 rounded-md flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600"
        >
          <Upload className="w-3.5 h-3.5 text-slate-500" />
          <span>Import</span>
        </button>

        <button
          type="button"
          onClick={onExportBundle}
          className="px-3.5 py-1.5 text-xs font-semibold text-white bg-blue-600 hover:bg-blue-700 rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600 focus-visible:ring-offset-2"
        >
          Export Bundle
        </button>
      </div>
    </header>
  );
}
