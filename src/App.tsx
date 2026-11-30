import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { CheckCircle2, X } from 'lucide-react';
import { BottomDrawer } from './components/BottomDrawer';
import { BpmnWorkbench } from './components/BpmnWorkbench';
import { DmnDrdWorkbench } from './components/DmnDrdWorkbench';
import { ExportModal } from './components/ExportModal';
import { ImportIntoWorkspaceModal } from './components/ImportIntoWorkspaceModal';
import { LaunchHub } from './components/LaunchHub';
import {
  PendingReferenceCheck,
  ReferenceUpdateModal,
} from './components/ReferenceUpdateModal';
import { RenameReferenceRequest, SchemaWorkbench } from './components/SchemaWorkbench';
import { SimulatorWorkbench } from './components/SimulatorWorkbench';
import { TopBar } from './components/TopBar';
import { NewVariableInput } from './components/VariablePicker';
import { WorkspaceSidebar, BpmnAddCommand, DrdAddCommand } from './components/WorkspaceSidebar';
import {
  createBlankProject,
  createInsuranceClaimDemo,
  createLoanUnderwritingDemo,
} from './data/templates';
import { ImportedFilesSummary } from './engine/camundaXml';
import { createDecisionItem, ensureDmnDrds } from './engine/dmnDefaults';
import {
  ImportConflictPolicy,
  mergeImportedFilesIntoProject,
} from './engine/mergeImport';
import {
  BrowserStorageEstimate,
  deleteProjectFromDb,
  getBrowserStorageEstimate,
  loadSavedProjectsFromDb,
  saveProjectToDb,
} from './engine/projectStorage';
import { UploadedModelFile } from './engine/zipUpload';
import { findReferences, replaceReferences } from './engine/referenceSync';
import {
  addVariableToSchema,
  flattenSchemaVariables,
  syncDecisionOutputObject,
} from './engine/schemaSync';
import {
  autoMapBusinessRuleTask,
  syncAllBpmnDecisionTasksWithDmn,
  validateProject,
} from './engine/validator';
import {
  BpmnNodeType,
  BpmnProcess,
  ConsistencyRuleSettings,
  DmnDecisionKind,
  EngineTargetProfile,
  SchemaField,
  ValidationDiagnostic,
  WorkspaceMode,
  WorkspaceProject,
} from './types/model';

export default function App() {
  const [savedProjects, setSavedProjects] = useState<WorkspaceProject[]>([]);
  const [loadingSaved, setLoadingSaved] = useState(true);
  const [storageEstimate, setStorageEstimate] = useState<BrowserStorageEstimate | null>(null);
  const [storageWarning, setStorageWarning] = useState<string | null>(null);
  const [activeProject, setActiveProject] = useState<WorkspaceProject | null>(null);
  const [undoStack, setUndoStack] = useState<WorkspaceProject[]>([]);
  const [redoStack, setRedoStack] = useState<WorkspaceProject[]>([]);
  const lastEditTimeRef = useRef<number>(0);
  const [activeMode, setActiveMode] = useState<WorkspaceMode>('bpmn');
  const [schemaSubTab, setSchemaSubTab] = useState<'variables' | 'databases'>('variables');
  const [selectedBpmnElementId, setSelectedBpmnElementId] = useState<string | null>(null);
  const [activeSubProcessId, setActiveSubProcessId] = useState<string | null>(null);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [importOpen, setImportOpen] = useState(false);
  const [exportOpen, setExportOpen] = useState(false);
  const [importBanner, setImportBanner] = useState<ImportedFilesSummary | null>(null);
  const [pendingRefCheck, setPendingRefCheck] = useState<PendingReferenceCheck | null>(null);
  const [pendingBpmnAddCommand, setPendingBpmnAddCommand] = useState<BpmnAddCommand | null>(null);
  const [pendingDrdAddCommand, setPendingDrdAddCommand] = useState<DrdAddCommand | null>(null);
  const [dmnViewRequest, setDmnViewRequest] = useState<{
    id: number;
    mode: 'table' | 'drd';
    drdId?: string;
    decisionId?: string;
  } | null>(null);
  const addCommandSeqRef = useRef(0);
  const dmnViewSeqRef = useRef(0);
  const pendingSaveRef = useRef<WorkspaceProject | null>(null);
  const saveTimerRef = useRef<number | null>(null);

  const refreshStorageEstimate = useCallback(() => {
    getBrowserStorageEstimate().then((est) => {
      if (est) setStorageEstimate(est);
    });
  }, []);

  useEffect(() => {
    let cancelled = false;
    loadSavedProjectsFromDb().then((projects) => {
      if (cancelled) return;
      setSavedProjects(projects);
      setLoadingSaved(false);
      refreshStorageEstimate();
    });
    return () => {
      cancelled = true;
    };
  }, [refreshStorageEstimate]);

  const commitProjectUpdate = useCallback(
    (updater: (prev: WorkspaceProject) => WorkspaceProject, recordHistory = true) => {
      setActiveProject((prev) => {
        if (!prev) return prev;
        let next = updater(prev);
        if (next === prev) return prev;
        if (next.dmnModel !== prev.dmnModel) {
          const syncedProcesses = syncAllBpmnDecisionTasksWithDmn(
            next.processes,
            next.dmnModel
          );
          if (syncedProcesses !== next.processes) {
            next = { ...next, processes: syncedProcesses };
          }
        }
        if (recordHistory) {
          const now = Date.now();
          if (now - lastEditTimeRef.current > 450) {
            setUndoStack((stack) => [...stack.slice(-49), prev]);
            setRedoStack([]);
          }
          lastEditTimeRef.current = now;
        }
        return next;
      });
    },
    []
  );

  const handleUndo = useCallback(() => {
    setUndoStack((stack) => {
      if (stack.length === 0) return stack;
      const previous = stack[stack.length - 1];
      setActiveProject((curr) => {
        if (curr) {
          setRedoStack((r) => [...r.slice(-49), curr]);
        }
        return previous;
      });
      lastEditTimeRef.current = 0;
      return stack.slice(0, -1);
    });
  }, []);

  const handleRedo = useCallback(() => {
    setRedoStack((stack) => {
      if (stack.length === 0) return stack;
      const nextProj = stack[stack.length - 1];
      setActiveProject((curr) => {
        if (curr) {
          setUndoStack((u) => [...u.slice(-49), curr]);
        }
        return nextProj;
      });
      lastEditTimeRef.current = 0;
      return stack.slice(0, -1);
    });
  }, []);

  // Global Ctrl+Z / Cmd+Z (Undo) and Ctrl+Y / Cmd+Shift+Z (Redo)
  useEffect(() => {
    if (!activeProject) return;
    const onKeyDown = (e: KeyboardEvent) => {
      const mod = e.ctrlKey || e.metaKey;
      if (!mod || e.altKey) return;
      const key = e.key.toLowerCase();
      if (key === 'z' && !e.shiftKey) {
        e.preventDefault();
        handleUndo();
      } else if ((key === 'z' && e.shiftKey) || (key === 'y' && !e.shiftKey)) {
        e.preventDefault();
        handleRedo();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [activeProject, handleUndo, handleRedo]);

  const flushPendingSave = useCallback(async () => {
    if (saveTimerRef.current !== null) {
      window.clearTimeout(saveTimerRef.current);
      saveTimerRef.current = null;
    }
    const target = pendingSaveRef.current;
    if (!target) return;
    pendingSaveRef.current = null;
    try {
      await saveProjectToDb(target);
      setStorageWarning(null);
      refreshStorageEstimate();
    } catch {
      setStorageWarning(
        'Browser storage could not save recent changes. Export a .zip bundle to avoid losing work.'
      );
    }
  }, [refreshStorageEstimate]);

  // Persist activeProject changes to IndexedDB (debounced per-project write)
  useEffect(() => {
    if (!activeProject) return;
    const updated = { ...activeProject, updatedAt: new Date().toISOString() };
    pendingSaveRef.current = updated;

    setSavedProjects((prev) => {
      const idx = prev.findIndex((p) => p.id === updated.id);
      return idx >= 0
        ? prev.map((p, i) => (i === idx ? updated : p))
        : [updated, ...prev];
    });

    if (saveTimerRef.current !== null) {
      window.clearTimeout(saveTimerRef.current);
    }
    saveTimerRef.current = window.setTimeout(() => {
      saveTimerRef.current = null;
      const toWrite = pendingSaveRef.current;
      pendingSaveRef.current = null;
      if (!toWrite) return;
      saveProjectToDb(toWrite)
        .then(() => setStorageWarning(null))
        .catch(() =>
          setStorageWarning(
            'Browser storage could not save recent changes. Export a .zip bundle to avoid losing work.'
          )
        );
    }, 350);
  }, [activeProject]);

  // Flush pending IndexedDB write if user hides/closes tab
  useEffect(() => {
    const onVisibilityOrHide = () => {
      if (document.visibilityState === 'hidden') {
        void flushPendingSave();
      }
    };
    const onPageHide = () => {
      void flushPendingSave();
    };
    document.addEventListener('visibilitychange', onVisibilityOrHide);
    window.addEventListener('pagehide', onPageHide);
    return () => {
      document.removeEventListener('visibilitychange', onVisibilityOrHide);
      window.removeEventListener('pagehide', onPageHide);
    };
  }, [flushPendingSave]);

  const handleOpenProject = (
    project: WorkspaceProject,
    summary?: ImportedFilesSummary
  ) => {
    setActiveProject(project);
    setUndoStack([]);
    setRedoStack([]);
    lastEditTimeRef.current = 0;
    setSelectedBpmnElementId(null);
    setActiveSubProcessId(null);
    setImportBanner(summary || null);
    setActiveMode(project.processes.length > 0 ? 'bpmn' : 'dmn');
  };

  const handleOpenDemo = (demoKey: 'loan' | 'claim') => {
    const proj =
      demoKey === 'loan'
        ? createLoanUnderwritingDemo()
        : createInsuranceClaimDemo();
    handleOpenProject(proj);
  };

  const handleCreateBlank = (name: string) => {
    const proj = createBlankProject(name);
    handleOpenProject(proj);
    setActiveMode('schema');
  };

  const handleDeleteSavedProject = (projectId: string) => {
    setSavedProjects((prev) => prev.filter((p) => p.id !== projectId));
    deleteProjectFromDb(projectId).then(() => refreshStorageEstimate());
  };

  const decisionNamesById = useMemo(() => {
    if (!activeProject) return {};
    return Object.fromEntries(
      activeProject.dmnModel.decisions.map((d) => [d.id, d.name])
    );
  }, [activeProject]);

  const schemaVariables = useMemo(() => {
    if (!activeProject) return [];
    return flattenSchemaVariables(
      activeProject.schema,
      activeProject.databaseSources,
      decisionNamesById
    );
  }, [activeProject, decisionNamesById]);

  const diagnostics = useMemo(() => {
    if (!activeProject) return [];
    return validateProject(activeProject);
  }, [activeProject]);

  const handleCreateVariableInline = (input: NewVariableInput) => {
    commitProjectUpdate((prev) => ({
      ...prev,
      schema: addVariableToSchema(prev.schema, input.path, {
        friendlyName: input.friendlyName,
        type: input.type,
        sourceKind: input.sourceKind,
        sourceRef: input.sourceRef,
        dbColumn: input.dbColumn,
        enumValues: input.enumValues,
        defaultValue: input.defaultValue,
        description: input.description,
        required: true,
      }),
    }));
  };

  const handleRequestReferenceCheck = useCallback(
    (req: RenameReferenceRequest) => {
      if (!activeProject) return;
      if (!req.oldValue.trim() || req.oldValue === req.newValue) return;
      const matches = findReferences(activeProject, req.kind, req.oldValue);
      if (matches.length === 0) {
        req.onCommit?.(false);
        return;
      }
      setPendingRefCheck({
        kind: req.kind,
        oldValue: req.oldValue,
        newValue: req.newValue,
        label: req.label,
        matches,
        onRevert: req.onRevert,
        onApply: (updateAllRefs) => {
          if (updateAllRefs) {
            commitProjectUpdate((prev) =>
              replaceReferences(prev, req.kind, req.oldValue, req.newValue)
            );
          }
          req.onCommit?.(updateAllRefs);
        },
      });
    },
    [activeProject, commitProjectUpdate]
  );

  const handleAddDecision = (kind: DmnDecisionKind = 'decisionTable') => {
    commitProjectUpdate((prev) => {
      const { drds, activeDrdId } = ensureDmnDrds(prev.dmnModel);
      const createdDec = createDecisionItem({
        existingDecisions: prev.dmnModel.decisions,
        kind,
        drdId: activeDrdId,
      });
      const synced = syncDecisionOutputObject(prev.schema, createdDec);
      return {
        ...prev,
        activeDecisionId: synced.decision.id,
        dmnModel: {
          ...prev.dmnModel,
          drds,
          activeDrdId,
          decisions: [...prev.dmnModel.decisions, synced.decision],
        },
        schema: synced.schema,
      };
    });
    setActiveMode('dmn');
  };

  const handleAddProcess = () => {
    commitProjectUpdate((prev) => {
      const idx = prev.processes.length + 1;
      const newProc: BpmnProcess = {
        id: `proc_${Math.random().toString(36).slice(2, 8)}`,
        processKey: `process_${idx}`,
        name: `Workflow Process ${idx}`,
        isExecutable: true,
        historyTimeToLive: 'P180D',
        nodes: [
          {
            id: `n_s_${idx}`,
            elementId: `StartEvent_${idx}`,
            type: 'startEvent',
            name: 'Start',
            x: 100,
            y: 180,
            inputMappings: [],
            outputMappings: [],
          },
          {
            id: `n_e_${idx}`,
            elementId: `EndEvent_${idx}`,
            type: 'endEvent',
            name: 'End',
            x: 420,
            y: 180,
            inputMappings: [],
            outputMappings: [],
          },
        ],
        edges: [
          {
            id: `e_${idx}`,
            elementId: `Flow_${idx}`,
            sourceId: `n_s_${idx}`,
            targetId: `n_e_${idx}`,
          },
        ],
      };
      return {
        ...prev,
        activeProcessId: newProc.id,
        processes: [...prev.processes, newProc],
      };
    });
    setActiveSubProcessId(null);
    setSelectedBpmnElementId(null);
    setActiveMode('bpmn');
  };

  const handleJumpToDiagnostic = (d: ValidationDiagnostic) => {
    if (d.scope === 'schema') {
      setActiveMode('schema');
      return;
    }
    if (d.scope === 'dmn' || d.scope === 'drd') {
      commitProjectUpdate(
        (prev) =>
          prev.dmnModel.decisions.some((dec) => dec.id === d.targetId)
            ? { ...prev, activeDecisionId: d.targetId }
            : prev,
        false
      );
      setActiveMode('dmn');
      return;
    }
    if (d.scope === 'bpmn') {
      const targetProc = activeProject?.processes.find(
        (p) =>
          p.id === d.targetId ||
          p.nodes.some((n) => n.id === d.targetId) ||
          p.edges.some((e) => e.id === d.targetId)
      );
      if (targetProc) {
        commitProjectUpdate((prev) => ({ ...prev, activeProcessId: targetProc.id }), false);
        const targetNode = targetProc.nodes.find((n) => n.id === d.targetId);
        setActiveSubProcessId(targetNode?.parentSubProcessId || null);
      }
      setActiveMode('bpmn');
      setSelectedBpmnElementId(d.targetId);
    }
  };

  const handleFixDiagnostic = (d: ValidationDiagnostic) => {
    if (!d.fixAction || !activeProject) return;
    if (d.fixAction.kind === 'autoMapBpmn' && d.fixAction.nodeId) {
      const nodeId = d.fixAction.nodeId;
      commitProjectUpdate((prev) => ({
        ...prev,
        processes: prev.processes.map((proc) => ({
          ...proc,
          nodes: proc.nodes.map((n) =>
            n.id === nodeId ? autoMapBusinessRuleTask(n, prev.dmnModel) : n
          ),
        })),
      }));
    } else if (d.fixAction.kind === 'confirmInferred' && d.fixAction.nodeId) {
      const fieldId = d.fixAction.nodeId;
      const clearInferred = (fields: SchemaField[]): SchemaField[] =>
        fields.map((f) => ({
          ...f,
          inferred: f.id === fieldId ? false : f.inferred,
          children: f.children ? clearInferred(f.children) : undefined,
        }));
      commitProjectUpdate((prev) => ({
        ...prev,
        schema: {
          ...prev.schema,
          fields: clearInferred(prev.schema.fields),
        },
      }));
    }
  };

  if (!activeProject) {
    return (
      <LaunchHub
        savedProjects={savedProjects}
        loadingSaved={loadingSaved}
        storageEstimate={storageEstimate}
        onOpenProject={handleOpenProject}
        onCreateBlank={handleCreateBlank}
        onOpenDemo={handleOpenDemo}
        onDeleteProject={handleDeleteSavedProject}
      />
    );
  }

  const activeProcess =
    activeProject.processes.find((p) => p.id === activeProject.activeProcessId) ||
    activeProject.processes[0];

  const handleExitToLauncher = () => {
    void flushPendingSave();
    setUndoStack([]);
    setRedoStack([]);
    setActiveSubProcessId(null);
    setActiveProject(null);
  };

  return (
    <div className="h-screen flex flex-col overflow-hidden bg-slate-50">
      <TopBar
        projectName={activeProject.name}
        activeMode={activeMode}
        engineProfile={activeProject.engineProfile || 'operaton'}
        canUndo={undoStack.length > 0}
        canRedo={redoStack.length > 0}
        undoCount={undoStack.length}
        onSelectMode={setActiveMode}
        onChangeEngineProfile={(engineProfile: EngineTargetProfile) =>
          commitProjectUpdate((prev) => ({
            ...prev,
            engineProfile,
          }))
        }
        onImportFiles={() => setImportOpen(true)}
        onExportBundle={() => setExportOpen(true)}
        onUndo={handleUndo}
        onRedo={handleRedo}
        onOpenLauncher={handleExitToLauncher}
        onReturnToLauncher={handleExitToLauncher}
      />

      {storageWarning && (
        <div className="bg-amber-50 border-b border-amber-200 px-5 py-2 flex items-center justify-between text-xs text-amber-900 shrink-0">
          <span>{storageWarning}</span>
          <button
            type="button"
            onClick={() => setStorageWarning(null)}
            className="p-1 text-amber-700 hover:text-amber-950 cursor-pointer"
            aria-label="Dismiss storage warning"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {importBanner && (
        <div className="bg-blue-50 border-b border-blue-200 px-5 py-2 flex items-center justify-between text-xs text-blue-900 shrink-0">
          <div className="flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 text-blue-600 shrink-0" />
            <span>
              Imported <strong>{importBanner.processCount}</strong> BPMN process(es),{' '}
              <strong>{importBanner.decisionCount}</strong> DMN table(s),{' '}
              <strong>{importBanner.inputDataCount}</strong> Input Data,{' '}
              <strong>{importBanner.knowledgeSourceCount}</strong> Knowledge Source(s), and inferred{' '}
              <strong>{importBanner.inferredVariablesCount}</strong> schema variable(s).
            </span>
          </div>
          <button
            type="button"
            onClick={() => setImportBanner(null)}
            className="p-1 text-blue-600 hover:text-blue-900 cursor-pointer"
            aria-label="Dismiss import summary"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      <div className="flex-1 flex min-h-0 overflow-hidden">
        <WorkspaceSidebar
          project={activeProject}
          activeMode={activeMode}
          schemaSubTab={schemaSubTab}
          activeSubProcessId={activeSubProcessId}
          diagnostics={diagnostics}
          onSelectMode={setActiveMode}
          onSelectSchemaTab={(tab) => {
            setSchemaSubTab(tab);
            setActiveMode('schema');
          }}
          onSelectDecision={(decId) =>
            commitProjectUpdate((prev) => ({ ...prev, activeDecisionId: decId }), false)
          }
          onSelectDrd={(drdId) =>
            commitProjectUpdate(
              (prev) => ({
                ...prev,
                dmnModel: { ...prev.dmnModel, activeDrdId: drdId },
              }),
              false
            )
          }
          onSelectProcess={(procId) => {
            setActiveSubProcessId(null);
            setSelectedBpmnElementId(null);
            commitProjectUpdate((prev) => ({ ...prev, activeProcessId: procId }), false);
          }}
          onSelectSubProcess={(procId, subId) => {
            commitProjectUpdate((prev) => ({ ...prev, activeProcessId: procId }), false);
            setActiveSubProcessId(subId);
            setSelectedBpmnElementId(null);
            setActiveMode('bpmn');
          }}
          onAddDecision={handleAddDecision}
          onAddProcess={handleAddProcess}
          onAddBpmnObject={(kind, nodeType?: BpmnNodeType) => {
            setActiveMode('bpmn');
            addCommandSeqRef.current += 1;
            setPendingBpmnAddCommand({
              id: addCommandSeqRef.current,
              kind,
              nodeType,
            });
          }}
          onAddDrdObject={(kind) => {
            setActiveMode('dmn');
            addCommandSeqRef.current += 1;
            setPendingDrdAddCommand({
              id: addCommandSeqRef.current,
              kind,
            });
          }}
          onOpenDiagnosticsDrawer={() => setDrawerOpen(true)}
        />

        <div className="flex-1 flex flex-col min-w-0 min-h-0 overflow-hidden">
          {activeMode === 'schema' && (
            <SchemaWorkbench
              schema={activeProject.schema}
              databaseSources={activeProject.databaseSources}
              activeSubTab={schemaSubTab}
              onChangeSubTab={setSchemaSubTab}
              onChangeSchema={(nextSchema) =>
                commitProjectUpdate((prev) => ({ ...prev, schema: nextSchema }))
              }
              onChangeDatabaseSources={(nextDbs) =>
                commitProjectUpdate((prev) => ({ ...prev, databaseSources: nextDbs }))
              }
              onRequestReferenceCheck={handleRequestReferenceCheck}
            />
          )}

          {activeMode === 'dmn' && (
            <DmnDrdWorkbench
              dmnModel={activeProject.dmnModel}
              processes={activeProject.processes}
              engineProfile={activeProject.engineProfile || 'operaton'}
              activeDecisionId={activeProject.activeDecisionId}
              schema={activeProject.schema}
              schemaVariables={schemaVariables}
              databaseSources={activeProject.databaseSources}
              diagnostics={diagnostics}
              pendingAddCommand={pendingDrdAddCommand}
              preferredViewRequest={dmnViewRequest}
              onChangeDmnModel={(nextDmn) =>
                commitProjectUpdate((prev) => ({ ...prev, dmnModel: nextDmn }))
              }
              onChangeDmnAndSchema={(nextDmn, nextSchema) =>
                commitProjectUpdate((prev) => ({
                  ...prev,
                  dmnModel: nextDmn,
                  schema: nextSchema,
                }))
              }
              onSelectDecision={(decId) =>
                commitProjectUpdate((prev) => ({ ...prev, activeDecisionId: decId }), false)
              }
              onOpenBpmnDrawing={(procId, subId, elementId) => {
                commitProjectUpdate((prev) => ({ ...prev, activeProcessId: procId }), false);
                setActiveSubProcessId(subId || null);
                setSelectedBpmnElementId(elementId || null);
                setActiveMode('bpmn');
              }}
              onCreateVariable={handleCreateVariableInline}
              onRequestReferenceCheck={handleRequestReferenceCheck}
            />
          )}

          {activeMode === 'bpmn' && activeProcess && (
            <BpmnWorkbench
              process={activeProcess}
              allProcesses={activeProject.processes}
              engineProfile={activeProject.engineProfile || 'operaton'}
              dmnModel={activeProject.dmnModel}
              schema={activeProject.schema}
              schemaVariables={schemaVariables}
              databaseSources={activeProject.databaseSources}
              diagnostics={diagnostics}
              selectedElementId={selectedBpmnElementId}
              activeSubProcessId={activeSubProcessId}
              pendingAddCommand={pendingBpmnAddCommand}
              onSelectElement={setSelectedBpmnElementId}
              onChangeActiveSubProcessId={(subId) => {
                setSelectedBpmnElementId(null);
                setActiveSubProcessId(subId);
              }}
              onChangeProcess={(nextProc) =>
                commitProjectUpdate((prev) => ({
                  ...prev,
                  processes: prev.processes.map((p) =>
                    p.id === nextProc.id ? nextProc : p
                  ),
                }))
              }
              onChangeDmnModel={(nextDmn) =>
                commitProjectUpdate((prev) => ({ ...prev, dmnModel: nextDmn }))
              }
              onCreateTaskWithDecision={(nextProc, nextDmn, nextSchema, newNodeId) => {
                commitProjectUpdate((prev) => ({
                  ...prev,
                  processes: prev.processes.map((p) =>
                    p.id === nextProc.id ? nextProc : p
                  ),
                  dmnModel: nextDmn,
                  schema: nextSchema,
                  activeDecisionId:
                    nextDmn.decisions[nextDmn.decisions.length - 1]?.id ||
                    prev.activeDecisionId,
                }));
                setSelectedBpmnElementId(newNodeId);
              }}
              onCreateVariable={handleCreateVariableInline}
              onJumpToDecision={(decId) => {
                dmnViewSeqRef.current += 1;
                setDmnViewRequest({
                  id: dmnViewSeqRef.current,
                  mode: 'table',
                  decisionId: decId,
                });
                commitProjectUpdate((prev) => ({ ...prev, activeDecisionId: decId }), false);
                setActiveMode('dmn');
              }}
              onJumpToDrd={(drdId, decId) => {
                dmnViewSeqRef.current += 1;
                setDmnViewRequest({
                  id: dmnViewSeqRef.current,
                  mode: 'drd',
                  drdId,
                  decisionId: decId,
                });
                commitProjectUpdate(
                  (prev) => ({
                    ...prev,
                    activeDecisionId: decId || prev.activeDecisionId,
                    dmnModel: {
                      ...prev.dmnModel,
                      activeDrdId: drdId,
                    },
                  }),
                  false
                );
                setActiveMode('dmn');
              }}
              onJumpToProcess={(procId, subId, elementId) => {
                setActiveSubProcessId(subId || null);
                setSelectedBpmnElementId(elementId || null);
                commitProjectUpdate((prev) => ({ ...prev, activeProcessId: procId }), false);
                setActiveMode('bpmn');
              }}
              onRequestReferenceCheck={handleRequestReferenceCheck}
            />
          )}

          {activeMode === 'simulator' && (
            <SimulatorWorkbench
              project={activeProject}
              schemaVariables={schemaVariables}
            />
          )}

          <BottomDrawer
            open={drawerOpen}
            onToggle={() => setDrawerOpen((prev) => !prev)}
            diagnostics={diagnostics}
            project={activeProject}
            onJumpToDiagnostic={handleJumpToDiagnostic}
            onFixDiagnostic={handleFixDiagnostic}
            onChangeConsistencyRules={(nextRules: ConsistencyRuleSettings) =>
              commitProjectUpdate((prev) => ({
                ...prev,
                consistencyRules: nextRules,
              }))
            }
          />
        </div>
      </div>

      {importOpen && (
        <ImportIntoWorkspaceModal
          projectName={activeProject.name}
          onClose={() => setImportOpen(false)}
          onImport={(
            files: UploadedModelFile[],
            conflictPolicy: ImportConflictPolicy
          ) => {
            let capturedSummary: ImportedFilesSummary | null = null;
            commitProjectUpdate((prev) => {
              const merged = mergeImportedFilesIntoProject(
                prev,
                files,
                conflictPolicy
              );
              capturedSummary = merged.summary;
              return merged.project;
            });
            setImportOpen(false);
            if (capturedSummary) {
              setImportBanner(capturedSummary);
            }
          }}
        />
      )}

      {exportOpen && (
        <ExportModal
          project={activeProject}
          diagnostics={diagnostics}
          onClose={() => setExportOpen(false)}
        />
      )}

      <ReferenceUpdateModal
        pending={pendingRefCheck}
        onResolve={(decision) => {
          if (!pendingRefCheck) return;
          const current = pendingRefCheck;
          setPendingRefCheck(null);
          if (decision === 'cancel') {
            current.onRevert?.();
          } else {
            current.onApply(decision === 'updateAll');
          }
        }}
      />
    </div>
  );
}
