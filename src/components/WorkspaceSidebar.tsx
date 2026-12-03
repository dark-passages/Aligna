import { useMemo, useState } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  BookOpen,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Circle,
  CornerDownRight,
  Database,
  Diamond,
  FileCode2,
  FileInput,
  FileText,
  Folder,
  FolderOpen,
  GitBranch,
  GripVertical,
  Layers,
  Plus,
  Rows2,
  Search,
  Square,
  SquarePlus,
  StickyNote,
  Trash2,
  Workflow,
  X,
} from 'lucide-react';
import { ensureDmnDrds } from '../engine/dmnDefaults';
import { clearModelerDrag, startModelerDrag } from '../engine/dragDrop';
import { compareAlpha } from '../engine/sortUtils';
import { useResizablePanel } from '../hooks/useResizablePanel';
import {
  BpmnNodeType,
  DmnDecisionKind,
  DmnDecisionTable,
  ValidationDiagnostic,
  WorkspaceMode,
  WorkspaceProject,
} from '../types/model';
import { PanelResizeHandle } from './PanelResizeHandle';
import { DmnTableIcon, ExpressionBracesIcon } from './TaskIcons';

export interface BpmnAddCommand {
  id: number;
  kind: 'node' | 'pool' | 'textAnnotation';
  nodeType?: BpmnNodeType;
}

export interface DrdAddCommand {
  id: number;
  kind: 'decisionTable' | 'literalExpression' | 'inputData' | 'knowledgeSource';
}

interface WorkspaceSidebarProps {
  project: WorkspaceProject;
  activeMode: WorkspaceMode;
  schemaSubTab: 'variables' | 'databases';
  activeSubProcessId: string | null;
  diagnostics: ValidationDiagnostic[];
  onSelectMode: (mode: WorkspaceMode) => void;
  onSelectSchemaTab: (tab: 'variables' | 'databases') => void;
  onSelectDecision: (decisionId: string) => void;
  onSelectDrd?: (drdId: string) => void;
  onSelectProcess: (processId: string) => void;
  onSelectSubProcess: (processId: string, subProcessId: string) => void;
  onAddDecision: (kind?: DmnDecisionKind, drdId?: string) => void;
  onAddDrd?: () => void;
  onDeleteDrd?: (drdId: string) => void;
  onAddProcess: () => void;
  onDeleteProcess?: (processId: string) => void;
  onAddBpmnObject: (kind: 'node' | 'pool' | 'textAnnotation', nodeType?: BpmnNodeType) => void;
  onAddDrdObject: (kind: DrdAddCommand['kind']) => void;
  onOpenDiagnosticsDrawer: () => void;
}

const BPMN_ADD_BUTTONS: {
  key: string;
  label: string;
  kind: 'node' | 'pool' | 'textAnnotation';
  nodeType?: BpmnNodeType;
  hint: string;
}[] = [
  { key: 'startEvent', label: 'Event', kind: 'node', nodeType: 'startEvent', hint: 'Click or drag onto canvas to add Event' },
  { key: 'task', label: 'Task', kind: 'node', nodeType: 'task', hint: 'Click or drag onto canvas to add Task' },
  { key: 'exclusiveGateway', label: 'Gateway', kind: 'node', nodeType: 'exclusiveGateway', hint: 'Click or drag onto canvas to add Gateway' },
  { key: 'subProcess', label: 'Sub-Process', kind: 'node', nodeType: 'subProcess', hint: 'Click or drag onto canvas to add Sub-Process' },
  { key: 'pool', label: 'Pool / Participant', kind: 'pool', hint: 'Click or drag onto canvas to add Pool / Participant' },
  { key: 'dataObjectReference', label: 'Data Object', kind: 'node', nodeType: 'dataObjectReference', hint: 'Click or drag onto canvas to add Data Object' },
  { key: 'dataStoreReference', label: 'Data Store', kind: 'node', nodeType: 'dataStoreReference', hint: 'Click or drag onto canvas to add Data Store' },
  { key: 'textAnnotation', label: 'Annotation', kind: 'textAnnotation', hint: 'Click or drag onto canvas to add Annotation' },
];

const MAX_VISIBLE_PROCESSES = 60;

export function WorkspaceSidebar({
  project,
  activeMode,
  schemaSubTab,
  activeSubProcessId,
  diagnostics,
  onSelectMode,
  onSelectSchemaTab,
  onSelectDecision,
  onSelectDrd,
  onSelectProcess,
  onSelectSubProcess,
  onAddDecision,
  onAddDrd,
  onDeleteDrd,
  onAddProcess,
  onDeleteProcess,
  onAddBpmnObject,
  onAddDrdObject,
  onOpenDiagnosticsDrawer,
}: WorkspaceSidebarProps) {
  const [searchQuery, setSearchQuery] = useState('');
  const [expandedDrds, setExpandedDrds] = useState<Record<string, boolean>>({});
  const [processesCollapsed, setProcessesCollapsed] = useState(false);
  const [showAllProcesses, setShowAllProcesses] = useState(false);
  const { width, isDragging, startResize, resetWidth } = useResizablePanel({
    storageKey: 'aligna_panel_left_sidebar',
    defaultWidth: 256,
    minWidth: 200,
    maxWidth: 480,
    side: 'left',
  });

  const errorCount = diagnostics.filter((d) => d.severity === 'error').length;
  const warningCount = diagnostics.filter((d) => d.severity === 'warning').length;

  const q = searchQuery.trim().toLowerCase();
  const isSearching = q.length > 0;

  const { drds, activeDrdId } = useMemo(
    () => ensureDmnDrds(project.dmnModel),
    [project.dmnModel]
  );

  const drdGroups = useMemo(() => {
    const firstDrdId = drds[0]?.id || 'drd_main';
    const knownDrdIds = new Set(drds.map((g) => g.id));
    const byDrd = new Map<string, DmnDecisionTable[]>();
    for (const g of drds) byDrd.set(g.id, []);

    for (const dec of project.dmnModel.decisions) {
      const targetDrd =
        dec.drdId && knownDrdIds.has(dec.drdId) ? dec.drdId : firstDrdId;
      const list = byDrd.get(targetDrd) || [];
      list.push(dec);
      byDrd.set(targetDrd, list);
    }

    return [...drds]
      .sort((a, b) => compareAlpha(a.name, b.name))
      .map((g) => {
        const allItems = [...(byDrd.get(g.id) || [])].sort((a, b) =>
          compareAlpha(a.name || a.decisionKey, b.name || b.decisionKey)
        );
        const drdNameMatch = isSearching && g.name.toLowerCase().includes(q);
        const filteredItems = !isSearching || drdNameMatch
          ? allItems
          : allItems.filter(
              (d) =>
                d.name.toLowerCase().includes(q) ||
                d.decisionKey.toLowerCase().includes(q)
            );
        return {
          drd: g,
          totalCount: allItems.length,
          items: filteredItems,
          visible: !isSearching || drdNameMatch || filteredItems.length > 0,
        };
      })
      .filter((group) => group.visible);
  }, [drds, project.dmnModel.decisions, isSearching, q]);

  const filteredProcesses = useMemo(() => {
    const sorted = [...project.processes].sort((a, b) =>
      compareAlpha(a.name || a.processKey, b.name || b.processKey)
    );
    if (!isSearching) return sorted;
    return sorted.filter((proc) => {
      if (
        proc.name.toLowerCase().includes(q) ||
        proc.processKey.toLowerCase().includes(q)
      ) {
        return true;
      }
      return proc.nodes.some(
        (n) =>
          n.type === 'subProcess' &&
          (n.name.toLowerCase().includes(q) || n.elementId.toLowerCase().includes(q))
      );
    });
  }, [project.processes, isSearching, q]);

  const visibleProcesses = useMemo(() => {
    if (isSearching || showAllProcesses || filteredProcesses.length <= MAX_VISIBLE_PROCESSES) {
      return filteredProcesses;
    }
    const sliced = filteredProcesses.slice(0, MAX_VISIBLE_PROCESSES);
    if (!sliced.some((p) => p.id === project.activeProcessId)) {
      const active = filteredProcesses.find((p) => p.id === project.activeProcessId);
      if (active) return [active, ...sliced.slice(0, MAX_VISIBLE_PROCESSES - 1)];
    }
    return sliced;
  }, [filteredProcesses, isSearching, showAllProcesses, project.activeProcessId]);

  const hiddenProcessesCount = filteredProcesses.length - visibleProcesses.length;

  return (
    <>
      <aside
        style={{ width }}
        className="bg-white flex flex-col shrink-0 select-none min-w-[200px] h-full overflow-hidden"
      >
      {/* Fixed Top Controls: Add Object + Search + Data Schema */}
      <div className="shrink-0">
        {/* Top Object Palette (Click OR Drag onto Canvas) */}
        <div className="p-2.5 border-b border-slate-200 bg-slate-50/60">
          {activeMode === 'dmn' ? (
            <>
              <div className="px-1 flex items-center justify-between mb-1.5">
                <p className="text-[11px] font-semibold text-slate-500">
                  Add DRD Object
                </p>
                <span className="text-[10px] text-slate-400">Click or drag</span>
              </div>
              <div className="grid grid-cols-2 gap-1">
                <button
                  type="button"
                  draggable
                  onDragStart={(e) =>
                    startModelerDrag(e, { kind: 'newDrdItem', itemKind: 'decisionTable' })
                  }
                  onDragEnd={clearModelerDrag}
                  onClick={() => onAddDrdObject('decisionTable')}
                  title="Click or drag onto DRD canvas to add DMN Table"
                  className="w-full px-2 py-1.5 text-[11px] font-medium text-blue-700 bg-white hover:bg-blue-50 border border-slate-200 rounded-md flex items-center gap-1.5 transition-colors cursor-grab active:cursor-grabbing truncate"
                >
                  <DmnTableIcon size={13} />
                  <span className="truncate">DMN Table</span>
                </button>
                <button
                  type="button"
                  draggable
                  onDragStart={(e) =>
                    startModelerDrag(e, { kind: 'newDrdItem', itemKind: 'literalExpression' })
                  }
                  onDragEnd={clearModelerDrag}
                  onClick={() => onAddDrdObject('literalExpression')}
                  title="Click or drag onto DRD canvas to add FEEL Expression"
                  className="w-full px-2 py-1.5 text-[11px] font-medium text-violet-700 bg-white hover:bg-violet-50 border border-slate-200 rounded-md flex items-center gap-1.5 transition-colors cursor-grab active:cursor-grabbing truncate"
                >
                  <ExpressionBracesIcon size={13} />
                  <span className="truncate">FEEL Expr</span>
                </button>
                <button
                  type="button"
                  draggable
                  onDragStart={(e) =>
                    startModelerDrag(e, { kind: 'newDrdItem', itemKind: 'inputData' })
                  }
                  onDragEnd={clearModelerDrag}
                  onClick={() => onAddDrdObject('inputData')}
                  title="Click or drag onto DRD canvas to add Input Data"
                  className="w-full px-2 py-1.5 text-[11px] font-medium text-slate-700 bg-white hover:bg-slate-100 border border-slate-200 rounded-md flex items-center gap-1.5 transition-colors cursor-grab active:cursor-grabbing truncate"
                >
                  <FileInput className="w-3.5 h-3.5 text-slate-600 shrink-0" />
                  <span className="truncate">Input Data</span>
                </button>
                <button
                  type="button"
                  draggable
                  onDragStart={(e) =>
                    startModelerDrag(e, { kind: 'newDrdItem', itemKind: 'knowledgeSource' })
                  }
                  onDragEnd={clearModelerDrag}
                  onClick={() => onAddDrdObject('knowledgeSource')}
                  title="Click or drag onto DRD canvas to add Knowledge Source"
                  className="w-full px-2 py-1.5 text-[11px] font-medium text-slate-700 bg-white hover:bg-slate-100 border border-slate-200 rounded-md flex items-center gap-1.5 transition-colors cursor-grab active:cursor-grabbing truncate"
                >
                  <BookOpen className="w-3.5 h-3.5 text-slate-600 shrink-0" />
                  <span className="truncate">Knowledge</span>
                </button>
              </div>
            </>
          ) : (
            <>
              <div className="px-1 flex items-center justify-between mb-1.5">
                <p className="text-[11px] font-semibold text-slate-500">
                  Add BPMN Object
                </p>
                <span className="text-[10px] text-slate-400">Click or drag</span>
              </div>
              <div className="grid grid-cols-2 gap-1">
                {BPMN_ADD_BUTTONS.map((btn) => {
                  const isPoolInsideSubProcess =
                    btn.kind === 'pool' && Boolean(activeSubProcessId);
                  return (
                    <button
                      key={btn.key}
                      type="button"
                      disabled={isPoolInsideSubProcess}
                      draggable={!isPoolInsideSubProcess}
                      onDragStart={(e) => {
                        if (isPoolInsideSubProcess) return;
                        if (btn.kind === 'pool') {
                          startModelerDrag(e, { kind: 'newBpmnPool' });
                        } else if (btn.kind === 'textAnnotation') {
                          startModelerDrag(e, { kind: 'newBpmnTextAnnotation' });
                        } else if (btn.nodeType) {
                          startModelerDrag(e, {
                            kind: 'newBpmnNode',
                            nodeType: btn.nodeType,
                          });
                        }
                      }}
                      onDragEnd={clearModelerDrag}
                      title={
                        isPoolInsideSubProcess
                          ? 'Pools are top-level diagram containers'
                          : btn.hint
                      }
                      onClick={() => onAddBpmnObject(btn.kind, btn.nodeType)}
                      className="w-full px-2 py-1.5 text-[11px] font-medium text-slate-700 bg-white hover:bg-blue-50 hover:text-blue-700 hover:border-blue-200 disabled:opacity-40 disabled:cursor-not-allowed border border-slate-200 rounded-md flex items-center gap-1.5 transition-colors cursor-grab active:cursor-grabbing truncate"
                    >
                      {btn.key === 'startEvent' && (
                        <Circle className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                      )}
                      {btn.key === 'task' && (
                        <Square className="w-3.5 h-3.5 text-blue-600 shrink-0" />
                      )}
                      {btn.key === 'exclusiveGateway' && (
                        <Diamond className="w-3.5 h-3.5 text-amber-600 shrink-0" />
                      )}
                      {btn.key === 'subProcess' && (
                        <SquarePlus className="w-3.5 h-3.5 text-indigo-600 shrink-0" />
                      )}
                      {btn.key === 'pool' && (
                        <Rows2 className="w-3.5 h-3.5 text-slate-700 shrink-0" />
                      )}
                      {btn.key === 'dataObjectReference' && (
                        <FileText className="w-3.5 h-3.5 text-slate-600 shrink-0" />
                      )}
                      {btn.key === 'dataStoreReference' && (
                        <Database className="w-3.5 h-3.5 text-slate-600 shrink-0" />
                      )}
                      {btn.key === 'textAnnotation' && (
                        <StickyNote className="w-3.5 h-3.5 text-amber-600 shrink-0" />
                      )}
                      <span className="truncate">
                        {btn.key === 'pool' ? 'Pool' : btn.label}
                      </span>
                    </button>
                  );
                })}
              </div>
            </>
          )}
        </div>

        {/* Live Search / Filter Bar */}
        <div className="px-2.5 py-2 border-b border-slate-100 bg-white">
          <div className="relative">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search flows, DRDs, tables..."
              aria-label="Search flows, DRDs, and decision tables"
              className="w-full pl-7 pr-7 py-1.5 text-xs bg-slate-50 border border-slate-200 rounded-md text-slate-800 placeholder:text-slate-400 focus:outline-none focus:bg-white focus:border-blue-400"
            />
            {isSearching && (
              <button
                type="button"
                onClick={() => setSearchQuery('')}
                className="p-0.5 text-slate-400 hover:text-slate-700 absolute right-2 top-1/2 -translate-y-1/2 cursor-pointer"
                aria-label="Clear search"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>
        </div>

        {/* Data Schema Quick Bar */}
        <div className="px-2.5 py-1.5 border-b border-slate-200 bg-white grid grid-cols-2 gap-1">
          <button
            type="button"
            onClick={() => onSelectSchemaTab('variables')}
            className={`px-2 py-1.5 rounded-md text-[11px] flex items-center justify-between transition-colors cursor-pointer ${
              activeMode === 'schema' && schemaSubTab === 'variables'
                ? 'bg-blue-50 text-blue-700 font-medium'
                : 'text-slate-700 hover:bg-slate-50 border border-slate-100'
            }`}
          >
            <span className="flex items-center gap-1.5 truncate">
              <Layers className="w-3.5 h-3.5 shrink-0" />
              <span className="truncate">Variables</span>
            </span>
            <span className="text-[10px] text-slate-500 tabular-nums shrink-0">
              {project.schema.fields.length}
            </span>
          </button>
          <button
            type="button"
            onClick={() => onSelectSchemaTab('databases')}
            className={`px-2 py-1.5 rounded-md text-[11px] flex items-center justify-between transition-colors cursor-pointer ${
              activeMode === 'schema' && schemaSubTab === 'databases'
                ? 'bg-blue-50 text-blue-700 font-medium'
                : 'text-slate-700 hover:bg-slate-50 border border-slate-100'
            }`}
          >
            <span className="flex items-center gap-1.5 truncate">
              <Database className="w-3.5 h-3.5 shrink-0" />
              <span className="truncate">DBs</span>
            </span>
            <span className="text-[10px] text-slate-500 tabular-nums shrink-0">
              {project.databaseSources.length}
            </span>
          </button>
        </div>
      </div>

      {/* Split Scrollable Area: DMN & DRDs (Top) + BPMN Processes (Bottom) */}
      <div className="flex-1 min-h-0 flex flex-col divide-y divide-slate-200">
        {/* DMN Tables & FEEL Expressions Grouped by Collapsible DRD */}
        <div className="flex-1 min-h-0 flex flex-col">
          <div className="px-3.5 py-2 flex items-center justify-between gap-1 shrink-0 bg-white border-b border-slate-100">
            <p className="text-[11px] font-semibold text-slate-500 truncate">
              DMN &amp; DRDs ({project.dmnModel.decisions.length})
            </p>
            <div className="flex items-center gap-1 shrink-0">
              <button
                type="button"
                onClick={() => {
                  const next: Record<string, boolean> = {};
                  for (const g of drds) next[g.id] = true;
                  setExpandedDrds(next);
                }}
                className="px-1.5 py-0.5 text-[10px] font-medium text-slate-500 hover:text-slate-800 hover:bg-slate-100 rounded cursor-pointer"
                title="Open all DRD groups"
              >
                Open all
              </button>
              <button
                type="button"
                onClick={() => setExpandedDrds({})}
                className="px-1.5 py-0.5 text-[10px] font-medium text-slate-500 hover:text-slate-800 hover:bg-slate-100 rounded cursor-pointer"
                title="Close all DRD groups"
              >
                Close all
              </button>
              <button
                type="button"
                onClick={() => onAddDrd?.()}
                className="p-1 text-slate-500 hover:text-blue-600 rounded cursor-pointer"
                title="Add DRD"
                aria-label="Add DRD"
              >
                <Plus className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>

          <div className="flex-1 min-h-0 overflow-y-auto px-2.5 py-1.5 space-y-1">
            {drdGroups.length === 0 ? (
              <p className="px-2 py-2 text-[11px] text-slate-400">
                No matching DRDs or decisions.
              </p>
            ) : (
              drdGroups.map(({ drd, items }) => {
                const isExpanded = isSearching || Boolean(expandedDrds[drd.id]);
                const isActiveDrd = activeMode === 'dmn' && activeDrdId === drd.id;
                const canDeleteDrd = drds.length > 1;
                return (
                  <div key={drd.id} className="space-y-0.5">
                    <div
                      className={`w-full px-1.5 py-1.5 rounded-md text-xs flex items-center justify-between gap-1 transition-colors ${
                        isActiveDrd
                          ? 'bg-slate-100 text-slate-900 font-medium'
                          : 'text-slate-700 hover:bg-slate-50'
                      }`}
                    >
                      <div className="flex items-center gap-1 min-w-0 flex-1">
                        <button
                          type="button"
                          onClick={() =>
                            setExpandedDrds((prev) => ({
                              ...prev,
                              [drd.id]: !prev[drd.id],
                            }))
                          }
                          className="p-0.5 text-slate-400 hover:text-slate-700 rounded cursor-pointer shrink-0"
                          aria-label={isExpanded ? `Collapse ${drd.name}` : `Expand ${drd.name}`}
                        >
                          {isExpanded ? (
                            <ChevronDown className="w-3.5 h-3.5" />
                          ) : (
                            <ChevronRight className="w-3.5 h-3.5" />
                          )}
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            onSelectDrd?.(drd.id);
                            onSelectMode('dmn');
                          }}
                          title={`Open DRD "${drd.name}"`}
                          className="flex items-center gap-1.5 min-w-0 flex-1 text-left cursor-pointer"
                        >
                          {isExpanded ? (
                            <FolderOpen className="w-3.5 h-3.5 text-amber-600 shrink-0" />
                          ) : (
                            <Folder className="w-3.5 h-3.5 text-amber-600 shrink-0" />
                          )}
                          <span className="truncate">{drd.name}</span>
                        </button>
                      </div>
                      <div className="flex items-center gap-0.5 shrink-0">
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            setExpandedDrds((prev) => ({
                              ...prev,
                              [drd.id]: true,
                            }));
                            onAddDecision('decisionTable', drd.id);
                          }}
                          className="p-1 text-slate-500 hover:text-blue-600 rounded cursor-pointer"
                          title={`Add DMN Decision Table to "${drd.name}"`}
                          aria-label={`Add DMN Decision Table to ${drd.name}`}
                        >
                          <Plus className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            setExpandedDrds((prev) => ({
                              ...prev,
                              [drd.id]: true,
                            }));
                            onAddDecision('literalExpression', drd.id);
                          }}
                          className="px-1 py-0.5 text-[10px] font-mono font-bold text-violet-700 hover:bg-violet-50 rounded cursor-pointer"
                          title={`Add FEEL Expression to "${drd.name}"`}
                          aria-label={`Add FEEL Expression to ${drd.name}`}
                        >
                          +{'{}'}
                        </button>
                        {onDeleteDrd && (
                          <button
                            type="button"
                            disabled={!canDeleteDrd}
                            onClick={(e) => {
                              e.stopPropagation();
                              onDeleteDrd(drd.id);
                            }}
                            className="p-1 text-slate-400 hover:text-red-600 disabled:opacity-30 disabled:cursor-not-allowed rounded cursor-pointer"
                            title={
                              canDeleteDrd
                                ? `Delete DRD "${drd.name}"`
                                : 'At least one DRD diagram is required'
                            }
                            aria-label={`Delete DRD ${drd.name}`}
                          >
                            <Trash2 className="w-3 h-3" />
                          </button>
                        )}
                      </div>
                    </div>

                    {isExpanded && (
                      <div className="pl-3 space-y-0.5">
                        {items.length === 0 ? (
                          <p className="px-2 py-1 text-[11px] text-slate-400 italic">
                            Empty DRD
                          </p>
                        ) : (
                          items.map((dec) => {
                            const isSelected =
                              activeMode === 'dmn' && project.activeDecisionId === dec.id;
                            const isExpr = dec.decisionKind === 'literalExpression';
                            return (
                              <button
                                key={dec.id}
                                type="button"
                                draggable
                                onDragStart={(e) =>
                                  startModelerDrag(e, {
                                    kind: 'existingDecision',
                                    decisionId: dec.id,
                                    decisionKey: dec.decisionKey,
                                    name: dec.name,
                                    decisionKind:
                                      dec.decisionKind || 'decisionTable',
                                  })
                                }
                                onDragEnd={clearModelerDrag}
                                title="Click to open, or drag onto BPMN or DRD canvas"
                                onClick={() => {
                                  onSelectDecision(dec.id);
                                  onSelectMode('dmn');
                                }}
                                className={`w-full px-2 py-1.5 rounded-md text-xs flex items-center justify-between gap-2 transition-colors cursor-grab active:cursor-grabbing ${
                                  isSelected
                                    ? isExpr
                                      ? 'bg-violet-50 text-violet-800 font-medium'
                                      : 'bg-blue-50 text-blue-700 font-medium'
                                    : 'text-slate-700 hover:bg-slate-50'
                                }`}
                              >
                                <span className="flex items-center gap-1.5 min-w-0">
                                  {isExpr ? (
                                    <ExpressionBracesIcon size={13} />
                                  ) : (
                                    <DmnTableIcon size={13} />
                                  )}
                                  <span className="truncate">{dec.name}</span>
                                </span>
                                <span className="text-[10px] font-mono text-slate-400 shrink-0">
                                  {isExpr ? 'FEEL' : dec.hitPolicy.slice(0, 1)}
                                </span>
                              </button>
                            );
                          })
                        )}
                      </div>
                    )}
                  </div>
                );
              })
            )}
          </div>

          <div className="px-3.5 py-1.5 text-[11px] text-slate-500 flex items-center gap-2 shrink-0 border-t border-slate-100 bg-slate-50/40">
            <GitBranch className="w-3 h-3 text-slate-400 shrink-0" />
            <span className="truncate">
              {project.dmnModel.inputData.length} Input Data ·{' '}
              {project.dmnModel.knowledgeSources.length} Knowledge
            </span>
          </div>
        </div>

        {/* BPMN Processes Section (Collapsible, Searchable, Draggable for Call Activity) */}
        <div className={`${processesCollapsed ? 'shrink-0' : 'flex-1 min-h-0'} flex flex-col`}>
          <div className="px-3.5 py-2 flex items-center justify-between shrink-0 bg-white border-b border-slate-100">
            <button
              type="button"
              onClick={() => setProcessesCollapsed((p) => !p)}
              className="flex items-center gap-1 text-[11px] font-semibold text-slate-500 hover:text-slate-800 cursor-pointer"
            >
              {processesCollapsed ? (
                <ChevronRight className="w-3.5 h-3.5 text-slate-400" />
              ) : (
                <ChevronDown className="w-3.5 h-3.5 text-slate-400" />
              )}
              <span>
                BPMN Processes ({isSearching ? `${filteredProcesses.length}/${project.processes.length}` : project.processes.length})
              </span>
            </button>
            <button
              type="button"
              onClick={onAddProcess}
              className="p-1 text-slate-500 hover:text-blue-600 rounded cursor-pointer"
              title="Add BPMN Process"
              aria-label="Add BPMN Process"
            >
              <Plus className="w-3.5 h-3.5" />
            </button>
          </div>

          {!processesCollapsed && (
            <div className="flex-1 min-h-0 overflow-y-auto px-2.5 py-1.5 space-y-0.5">
              {visibleProcesses.length === 0 ? (
                <p className="px-2 py-2 text-[11px] text-slate-400">
                  No matching BPMN flows.
                </p>
              ) : (
                visibleProcesses.map((proc) => {
                  const isSelected =
                    activeMode === 'bpmn' &&
                    project.activeProcessId === proc.id &&
                    !activeSubProcessId;
                  const rootNodesCount = proc.nodes.filter((n) => !n.parentSubProcessId).length;
                  const renderSubTree = (parentId: string | undefined, depth: number) => {
                    const subs = proc.nodes
                      .filter(
                        (n) =>
                          n.type === 'subProcess' &&
                          (n.parentSubProcessId || undefined) === parentId &&
                          (!isSearching ||
                            proc.name.toLowerCase().includes(q) ||
                            proc.processKey.toLowerCase().includes(q) ||
                            n.name.toLowerCase().includes(q) ||
                            n.elementId.toLowerCase().includes(q))
                      )
                      .sort((a, b) =>
                        compareAlpha(a.name || a.elementId, b.name || b.elementId)
                      );
                    if (subs.length === 0) return null;
                    const indentCls =
                      depth === 0 ? 'pl-6' : depth === 1 ? 'pl-9' : 'pl-12';
                    return subs.map((sub) => {
                      const isSubSelected =
                        activeMode === 'bpmn' &&
                        project.activeProcessId === proc.id &&
                        activeSubProcessId === sub.id;
                      const innerCount = proc.nodes.filter(
                        (c) => c.parentSubProcessId === sub.id
                      ).length;
                      return (
                        <div key={sub.id} className="space-y-0.5">
                          <button
                            type="button"
                            onClick={() => onSelectSubProcess(proc.id, sub.id)}
                            className={`w-full pr-2.5 py-1.5 ${indentCls} rounded-md text-xs flex items-center justify-between gap-2 transition-colors cursor-pointer ${
                              isSubSelected
                                ? 'bg-blue-50 text-blue-700 font-medium'
                                : 'text-slate-600 hover:bg-slate-50 hover:text-slate-900'
                            }`}
                          >
                            <span className="flex items-center gap-1.5 min-w-0">
                              <CornerDownRight className="w-3 h-3 text-slate-400 shrink-0" />
                              <span className="truncate">{sub.name || sub.elementId}</span>
                            </span>
                            <span className="text-[11px] text-slate-400 tabular-nums shrink-0">
                              {innerCount}
                            </span>
                          </button>
                          {renderSubTree(sub.id, depth + 1)}
                        </div>
                      );
                    });
                  };
                  const canDeleteProcess = project.processes.length > 1;
                  return (
                    <div key={proc.id} className="space-y-0.5">
                      <div
                        className={`w-full pl-2.5 pr-1 py-1 rounded-md text-xs flex items-center justify-between gap-1 transition-colors ${
                          isSelected
                            ? 'bg-blue-50 text-blue-700 font-medium'
                            : 'text-slate-700 hover:bg-slate-50'
                        }`}
                      >
                        <button
                          type="button"
                          draggable
                          onDragStart={(e) =>
                            startModelerDrag(e, {
                              kind: 'existingProcess',
                              processId: proc.id,
                              processKey: proc.processKey,
                              name: proc.name,
                            })
                          }
                          onDragEnd={clearModelerDrag}
                          title="Click to open, or drag onto BPMN canvas to link as a Call Activity"
                          onClick={() => {
                            onSelectProcess(proc.id);
                            onSelectMode('bpmn');
                          }}
                          className="flex-1 min-w-0 py-0.5 flex items-center justify-between gap-2 text-left cursor-grab active:cursor-grabbing"
                        >
                          <span className="flex items-center gap-2 min-w-0">
                            <Workflow className="w-3.5 h-3.5 shrink-0" />
                            <span className="truncate">{proc.name}</span>
                          </span>
                          <span className="text-[11px] text-slate-400 tabular-nums shrink-0">
                            {rootNodesCount}
                          </span>
                        </button>
                        {onDeleteProcess && (
                          <button
                            type="button"
                            disabled={!canDeleteProcess}
                            onClick={(e) => {
                              e.stopPropagation();
                              onDeleteProcess(proc.id);
                            }}
                            className="p-1 text-slate-400 hover:text-red-600 disabled:opacity-30 disabled:cursor-not-allowed rounded cursor-pointer shrink-0"
                            title={
                              canDeleteProcess
                                ? `Delete BPMN diagram "${proc.name}"`
                                : 'At least one BPMN diagram is required'
                            }
                            aria-label={`Delete BPMN diagram ${proc.name}`}
                          >
                            <Trash2 className="w-3 h-3" />
                          </button>
                        )}
                      </div>
                      {renderSubTree(undefined, 0)}
                    </div>
                  );
                })
              )}

              {hiddenProcessesCount > 0 && (
                <button
                  type="button"
                  onClick={() => setShowAllProcesses(true)}
                  className="w-full mt-1.5 px-2.5 py-1.5 text-[11px] font-medium text-blue-700 bg-blue-50/70 hover:bg-blue-100 rounded-md text-center cursor-pointer"
                >
                  Show all {filteredProcesses.length} processes (+{hiddenProcessesCount} more)
                </button>
              )}
              {showAllProcesses && filteredProcesses.length > MAX_VISIBLE_PROCESSES && !isSearching && (
                <button
                  type="button"
                  onClick={() => setShowAllProcesses(false)}
                  className="w-full mt-1.5 px-2.5 py-1 text-[11px] text-slate-500 hover:text-slate-800 text-center cursor-pointer"
                >
                  Show first {MAX_VISIBLE_PROCESSES}
                </button>
              )}
            </div>
          )}
        </div>
      </div>

      {/* Validation Status Summary Footer */}
      <button
        type="button"
        onClick={onOpenDiagnosticsDrawer}
        className="shrink-0 p-3.5 border-t border-slate-200 bg-slate-50 hover:bg-slate-100 text-left transition-colors cursor-pointer"
      >
        <div className="flex items-center justify-between text-xs">
          <span className="font-medium text-slate-800 flex items-center gap-1.5">
            {errorCount > 0 ? (
              <AlertCircle className="w-3.5 h-3.5 text-red-600" />
            ) : warningCount > 0 ? (
              <AlertTriangle className="w-3.5 h-3.5 text-amber-600" />
            ) : (
              <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600" />
            )}
            <span>Consistency &amp; Types</span>
          </span>
          <FileCode2 className="w-3.5 h-3.5 text-slate-400" />
        </div>
        <div className="mt-1.5 flex items-center gap-3 text-[11px] tabular-nums">
          <span className={errorCount > 0 ? 'text-red-600 font-medium' : 'text-slate-500'}>
            {errorCount} {errorCount === 1 ? 'error' : 'errors'}
          </span>
          <span aria-hidden="true" className="text-slate-300">
            ·
          </span>
          <span className={warningCount > 0 ? 'text-amber-600 font-medium' : 'text-slate-500'}>
            {warningCount} {warningCount === 1 ? 'warning' : 'warnings'}
          </span>
        </div>
      </button>
    </aside>
    <PanelResizeHandle
      onMouseDown={startResize}
      onDoubleClick={resetWidth}
      isDragging={isDragging}
      ariaLabel="Resize left navigation panel"
    />
  </>
  );
}
