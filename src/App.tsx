import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { CheckCircle2, X } from 'lucide-react';
import { BottomDrawer } from './components/BottomDrawer';
import { BpmnWorkbench } from './components/BpmnWorkbench';
import { DmnDrdWorkbench } from './components/DmnDrdWorkbench';
import { ExportModal } from './components/ExportModal';
import { ImportIntoWorkspaceModal } from './components/ImportIntoWorkspaceModal';
import { LaunchHub } from './components/LaunchHub';
import {
  getHeaderLogoRect,
  getViewportCenterLogoRect,
  LogoRect,
  LogoTransitionOverlay,
  LogoTransitionPhase,
} from './components/LogoTransitionOverlay';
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
import {
  defaultBpmnNodeSize,
  ImportedFilesSummary,
} from './engine/camundaXml';
import {
  createDecisionItem,
  createEmptyInputColumn,
  createEmptyOutputColumn,
  ensureDecisionMinimumStructure,
  ensureDmnDrds,
  migrateInlineAnnotationsToObjects,
} from './engine/dmnDefaults';
import {
  generatePrefixedId,
  generateSequenceFlowId,
  getBpmnNodeIdPrefix,
} from './engine/idGenerator';
import {
  createProjectFromImportedFiles,
  ImportConflictPolicy,
  ImportConflictResolution,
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
import {
  convertDatabaseColumnToVariable,
  convertObjectSubtreeToDatabaseTables,
  moveDatabaseColumn,
  moveVariableToContainer,
  normalizeSingleOutputDmnSchemas,
  replaceReferences,
  syncLinkedDecisionName,
  syncLinkedProcessName,
  syncLinkedVariableFriendlyName,
} from './engine/referenceSync';
import {
  addVariableToSchema,
  flattenSchemaVariables,
  syncDecisionOutputObject,
  syncDmnColumnsWithSchema,
} from './engine/schemaSync';
import {
  autoMapBusinessRuleTask,
  syncAllBpmnCallActivitiesWithProcesses,
  syncAllBpmnDecisionTasksWithDmn,
  validateProject,
} from './engine/validator';
import {
  BpmnNode,
  BpmnNodeType,
  BpmnProcess,
  ConsistencyRuleSettings,
  DmnDecisionKind,
  DmnDecisionTable,
  DmnModel,
  EngineTargetProfile,
  ProcessSchema,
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
  const [pendingBpmnAddCommand, setPendingBpmnAddCommand] = useState<BpmnAddCommand | null>(null);
  const [pendingDrdAddCommand, setPendingDrdAddCommand] = useState<DrdAddCommand | null>(null);
  const [dmnViewRequest, setDmnViewRequest] = useState<{
    id: number;
    mode: 'table' | 'drd';
    drdId?: string;
    decisionId?: string;
    selectedNodeKind?: 'decision' | 'inputData' | 'knowledgeSource';
    selectedNodeId?: string;
  } | null>(null);
  const addCommandSeqRef = useRef(0);
  const dmnViewSeqRef = useRef(0);
  const pendingSaveRef = useRef<WorkspaceProject | null>(null);
  const saveTimerRef = useRef<number | null>(null);
  const activeProjectRef = useRef<WorkspaceProject | null>(null);
  activeProjectRef.current = activeProject;

  const [logoPhase, setLogoPhase] = useState<LogoTransitionPhase>('boot-center');
  const [logoRect, setLogoRect] = useState<LogoRect>(() => getViewportCenterLogoRect());
  const bootMountedAtRef = useRef<number>(Date.now());
  const logoTimersRef = useRef<number[]>([]);
  const logoRafsRef = useRef<number[]>([]);
  const bootHandledRef = useRef(false);

  const clearLogoAnimations = useCallback(() => {
    for (const id of logoTimersRef.current) window.clearTimeout(id);
    logoTimersRef.current = [];
    for (const id of logoRafsRef.current) window.cancelAnimationFrame(id);
    logoRafsRef.current = [];
  }, []);

  useEffect(() => clearLogoAnimations, [clearLogoAnimations]);

  const refreshStorageEstimate = useCallback(() => {
    getBrowserStorageEstimate().then((est) => {
      if (est) setStorageEstimate(est);
    });
  }, []);

  useEffect(() => {
    let cancelled = false;
    loadSavedProjectsFromDb().then((projects) => {
      if (cancelled) return;
      setSavedProjects(
        projects.map((p) =>
          normalizeSingleOutputDmnSchemas(migrateInlineAnnotationsToObjects(p))
        )
      );
      setLoadingSaved(false);
      refreshStorageEstimate();
    });
    return () => {
      cancelled = true;
    };
  }, [refreshStorageEstimate]);

  // Shrink and move logo from center to header once initial page loading finishes
  useEffect(() => {
    if (loadingSaved || bootHandledRef.current) return;
    bootHandledRef.current = true;
    const elapsed = Date.now() - bootMountedAtRef.current;
    const minHoldMs = Math.max(0, 450 - elapsed);

    const t1 = window.setTimeout(() => {
      setLogoRect(getHeaderLogoRect());
      setLogoPhase('to-header');

      const t2 = window.setTimeout(() => {
        setLogoPhase('idle');
      }, 560);
      logoTimersRef.current.push(t2);
    }, minHoldMs);
    logoTimersRef.current.push(t1);
  }, [loadingSaved]);

  const runImportWithLogoAnimation = useCallback(
    (performImport: () => void) => {
      clearLogoAnimations();
      bootHandledRef.current = true;
      const startRect = getHeaderLogoRect();
      setLogoRect(startRect);
      setLogoPhase('import-from-header');

      const raf1 = window.requestAnimationFrame(() => {
        const raf2 = window.requestAnimationFrame(() => {
          setLogoRect(getViewportCenterLogoRect());
          setLogoPhase('import-center');

          const tImport = window.setTimeout(() => {
            try {
              performImport();
            } finally {
              const tHold = window.setTimeout(() => {
                const raf3 = window.requestAnimationFrame(() => {
                  setLogoRect(getHeaderLogoRect());
                  setLogoPhase('to-header');

                  const tDone = window.setTimeout(() => {
                    setLogoPhase('idle');
                  }, 560);
                  logoTimersRef.current.push(tDone);
                });
                logoRafsRef.current.push(raf3);
              }, 240);
              logoTimersRef.current.push(tHold);
            }
          }, 440);
          logoTimersRef.current.push(tImport);
        });
        logoRafsRef.current.push(raf2);
      });
      logoRafsRef.current.push(raf1);
    },
    [clearLogoAnimations]
  );

  const commitProjectUpdate = useCallback(
    (updater: (prev: WorkspaceProject) => WorkspaceProject, recordHistory = true) => {
      setActiveProject((prev) => {
        if (!prev) return prev;
        let next = updater(prev);
        if (next === prev) return prev;
        if (
          next.schema !== prev.schema ||
          next.databaseSources !== prev.databaseSources
        ) {
          const syncedDmn = syncDmnColumnsWithSchema(
            next.dmnModel,
            next.schema,
            next.databaseSources
          );
          if (syncedDmn !== next.dmnModel) {
            next = { ...next, dmnModel: syncedDmn };
          }
        }
        if (next.dmnModel !== prev.dmnModel || next.processes !== prev.processes) {
          const syncedProcesses = syncAllBpmnDecisionTasksWithDmn(
            next.processes,
            next.dmnModel
          );
          if (syncedProcesses !== next.processes) {
            next = { ...next, processes: syncedProcesses };
          }
        }
        if (next.processes !== prev.processes) {
          const syncedCallActivities = syncAllBpmnCallActivitiesWithProcesses(
            next.processes
          );
          if (syncedCallActivities !== next.processes) {
            next = { ...next, processes: syncedCallActivities };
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

  const handleOpenProject = useCallback(
    (project: WorkspaceProject, summary?: ImportedFilesSummary) => {
      const migrated = normalizeSingleOutputDmnSchemas(
        migrateInlineAnnotationsToObjects(project)
      );
      const syncedDmn = syncDmnColumnsWithSchema(
        migrated.dmnModel,
        migrated.schema,
        migrated.databaseSources
      );
      const syncedProcesses = syncAllBpmnDecisionTasksWithDmn(
        migrated.processes,
        syncedDmn
      );
      const normalized =
        syncedDmn !== migrated.dmnModel || syncedProcesses !== migrated.processes
          ? { ...migrated, dmnModel: syncedDmn, processes: syncedProcesses }
          : migrated;
      setActiveProject(normalized);
      setUndoStack([]);
      setRedoStack([]);
      lastEditTimeRef.current = 0;
      setSelectedBpmnElementId(null);
      setActiveSubProcessId(null);
      setImportBanner(summary || null);
      setActiveMode(normalized.processes.length > 0 ? 'bpmn' : 'dmn');
    },
    []
  );

  const handleImportFromLauncher = useCallback(
    (
      files: { name: string; content: string }[],
      workspaceName: string,
      resolutions?: Record<string, ImportConflictResolution>
    ) => {
      runImportWithLogoAnimation(() => {
        const { project, summary } = createProjectFromImportedFiles(
          files,
          workspaceName,
          resolutions
        );
        handleOpenProject(project, summary);
      });
    },
    [handleOpenProject, runImportWithLogoAnimation]
  );

  // Automatically collapse any legacy 1-output DMN object container into a direct scalar result
  useEffect(() => {
    if (!activeProject) return;
    const needsCollapse = activeProject.dmnModel.decisions.some(
      (dec) =>
        dec.outputs.length <= 1 &&
        activeProject.schema.fields.some(
          (f) =>
            f.sourceKind === 'dmnOutput' &&
            f.sourceRef === dec.id &&
            f.type === 'object'
        )
    );
    if (!needsCollapse) return;
    setActiveProject((prev) => {
      if (!prev) return prev;
      const collapsed = normalizeSingleOutputDmnSchemas(prev);
      if (collapsed === prev) return prev;
      const syncedDmn = syncDmnColumnsWithSchema(
        collapsed.dmnModel,
        collapsed.schema,
        collapsed.databaseSources
      );
      const syncedProcesses = syncAllBpmnDecisionTasksWithDmn(
        collapsed.processes,
        syncedDmn
      );
      return {
        ...collapsed,
        dmnModel: syncedDmn,
        processes: syncedProcesses,
      };
    });
  }, [activeProject]);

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
      if (
        !req.oldValue.trim() ||
        !req.newValue.trim() ||
        req.oldValue.trim() === req.newValue.trim()
      ) {
        return;
      }
      commitProjectUpdate((prev) =>
        replaceReferences(prev, req.kind, req.oldValue, req.newValue)
      );
      req.onCommit?.(true);
    },
    [activeProject, commitProjectUpdate]
  );

  const handleAddDecision = (
    kind: DmnDecisionKind = 'decisionTable',
    targetDrdId?: string
  ) => {
    let createdId = '';
    commitProjectUpdate((prev) => {
      const { drds, activeDrdId } = ensureDmnDrds(prev.dmnModel);
      const drdId =
        targetDrdId && drds.some((g) => g.id === targetDrdId)
          ? targetDrdId
          : activeDrdId;
      const createdDec = createDecisionItem({
        existingDecisions: prev.dmnModel.decisions,
        kind,
        drdId,
      });
      const synced = syncDecisionOutputObject(prev.schema, createdDec);
      createdId = synced.decision.id;
      return {
        ...prev,
        activeDecisionId: synced.decision.id,
        dmnModel: {
          ...prev.dmnModel,
          drds,
          activeDrdId: drdId,
          decisions: [...prev.dmnModel.decisions, synced.decision],
        },
        schema: synced.schema,
      };
    });
    if (createdId) {
      dmnViewSeqRef.current += 1;
      setDmnViewRequest({
        id: dmnViewSeqRef.current,
        mode: 'table',
        decisionId: createdId,
      });
    }
    setActiveMode('dmn');
  };

  const handleAddDrd = () => {
    const newId = `drd_${Math.random().toString(36).slice(2, 8)}`;
    commitProjectUpdate((prev) => {
      const { drds } = ensureDmnDrds(prev.dmnModel);
      const name = `DRD Diagram ${drds.length + 1}`;
      return {
        ...prev,
        dmnModel: {
          ...prev.dmnModel,
          drds: [...drds, { id: newId, name }],
          activeDrdId: newId,
        },
      };
    });
    dmnViewSeqRef.current += 1;
    setDmnViewRequest({
      id: dmnViewSeqRef.current,
      mode: 'drd',
      drdId: newId,
    });
    setActiveMode('dmn');
  };

  const handleDeleteDrd = (drdId: string) => {
    commitProjectUpdate((prev) => {
      const { drds, activeDrdId } = ensureDmnDrds(prev.dmnModel);
      if (drds.length <= 1) return prev;
      const firstDrdId = drds[0]?.id || 'drd_main';
      const remainingDrds = drds.filter((g) => g.id !== drdId);
      if (remainingDrds.length === 0) return prev;
      const fallbackDrdId = remainingDrds[0].id;
      const isTargetDrd = (itemDrdId?: string) => (itemDrdId || firstDrdId) === drdId;

      const removedNodeIds = new Set<string>();
      const nextDecisions = prev.dmnModel.decisions.filter((d) => {
        if (isTargetDrd(d.drdId)) {
          removedNodeIds.add(d.id);
          return false;
        }
        return true;
      });
      const nextInputs = prev.dmnModel.inputData.filter((i) => {
        if (isTargetDrd(i.drdId)) {
          removedNodeIds.add(i.id);
          return false;
        }
        return true;
      });
      const nextKnowledgeSources = prev.dmnModel.knowledgeSources.filter((k) => {
        if (isTargetDrd(k.drdId)) {
          removedNodeIds.add(k.id);
          return false;
        }
        return true;
      });
      const nextBkms = (prev.dmnModel.businessKnowledgeModels || []).filter((b) => {
        if (isTargetDrd(b.drdId)) {
          removedNodeIds.add(b.id);
          return false;
        }
        return true;
      });
      const nextDs = (prev.dmnModel.decisionServices || []).filter((s) => {
        if (isTargetDrd(s.drdId)) {
          removedNodeIds.add(s.id);
          return false;
        }
        return true;
      });
      const nextAnns = (prev.dmnModel.textAnnotations || []).filter((a) => {
        if (isTargetDrd(a.drdId)) {
          removedNodeIds.add(a.id);
          return false;
        }
        return true;
      });
      const nextRequirements = prev.dmnModel.requirements.filter(
        (r) =>
          !isTargetDrd(r.drdId) &&
          !removedNodeIds.has(r.sourceId) &&
          !removedNodeIds.has(r.targetDecisionId)
      );
      const nextAssociations = (prev.dmnModel.associations || []).filter(
        (a) =>
          !isTargetDrd(a.drdId) &&
          !removedNodeIds.has(a.sourceId) &&
          !removedNodeIds.has(a.targetId)
      );

      const nextActiveDrdId = activeDrdId === drdId ? fallbackDrdId : activeDrdId;
      const nextActiveDecisionId = nextDecisions.some((d) => d.id === prev.activeDecisionId)
        ? prev.activeDecisionId
        : nextDecisions[0]?.id || '';

      return {
        ...prev,
        activeDecisionId: nextActiveDecisionId,
        dmnModel: {
          ...prev.dmnModel,
          drds: remainingDrds,
          activeDrdId: nextActiveDrdId,
          decisions: nextDecisions,
          inputData: nextInputs,
          knowledgeSources: nextKnowledgeSources,
          businessKnowledgeModels: nextBkms.length > 0 ? nextBkms : undefined,
          decisionServices: nextDs.length > 0 ? nextDs : undefined,
          textAnnotations: nextAnns.length > 0 ? nextAnns : undefined,
          requirements: nextRequirements,
          associations: nextAssociations.length > 0 ? nextAssociations : undefined,
        },
      };
    });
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

  const handleDeleteProcess = (processId: string) => {
    commitProjectUpdate((prev) => {
      if (prev.processes.length <= 1) return prev;
      const remaining = prev.processes.filter((p) => p.id !== processId);
      if (remaining.length === 0) return prev;
      const nextActiveId =
        prev.activeProcessId === processId ? remaining[0].id : prev.activeProcessId;
      return {
        ...prev,
        activeProcessId: nextActiveId,
        processes: remaining,
      };
    });
    if (activeProject?.activeProcessId === processId) {
      setActiveSubProcessId(null);
      setSelectedBpmnElementId(null);
    }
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
    } else if (d.fixAction.kind === 'createDecisionRef' && d.fixAction.nodeId) {
      const nodeId = d.fixAction.nodeId;
      const targetProcId = d.fixAction.processId;
      commitProjectUpdate((prev) => {
        let targetNode: BpmnNode | undefined;
        for (const proc of prev.processes) {
          if (targetProcId && proc.id !== targetProcId) continue;
          const found = proc.nodes.find((n) => n.id === nodeId);
          if (found) {
            targetNode = found;
            break;
          }
        }
        if (!targetNode) return prev;

        const isExpr = targetNode.type === 'expressionTask';
        const { drds, activeDrdId } = ensureDmnDrds(prev.dmnModel);
        const decOnDrdCount = prev.dmnModel.decisions.filter(
          (dec) => (dec.drdId || drds[0].id) === activeDrdId
        ).length;
        const requestedKey = (targetNode.decisionRef || '').trim();
        const keyAvailable =
          requestedKey.length > 0 &&
          !prev.dmnModel.decisions.some((dec) => dec.decisionKey === requestedKey);

        const rawNewDec = createDecisionItem({
          existingDecisions: prev.dmnModel.decisions,
          kind: isExpr ? 'literalExpression' : 'decisionTable',
          name:
            targetNode.name?.trim() ||
            (isExpr ? 'FEEL Expression' : 'Decision Table'),
          decisionKey: keyAvailable ? requestedKey : undefined,
          drdId: activeDrdId,
          x: 160 + (decOnDrdCount % 3) * 230,
          y: 90 + Math.floor(decOnDrdCount / 3) * 140,
        });
        const { schema: nextSchema, decision: syncedDec } = syncDecisionOutputObject(
          prev.schema,
          rawNewDec
        );
        const nextDmn: DmnModel = {
          ...prev.dmnModel,
          drds,
          activeDrdId,
          decisions: [...prev.dmnModel.decisions, syncedDec],
        };
        return {
          ...prev,
          schema: nextSchema,
          dmnModel: nextDmn,
          activeDecisionId: syncedDec.id,
          processes: prev.processes.map((proc) => {
            if (targetProcId && proc.id !== targetProcId) return proc;
            return {
              ...proc,
              nodes: proc.nodes.map((n) =>
                n.id === nodeId
                  ? autoMapBusinessRuleTask(
                      {
                        ...n,
                        decisionRef: syncedDec.decisionKey,
                        mapDecisionResult:
                          n.mapDecisionResult ||
                          (isExpr || syncedDec.outputs.length <= 1
                            ? 'singleEntry'
                            : 'singleResult'),
                      },
                      nextDmn
                    )
                  : n
              ),
            };
          }),
        };
      });
    } else if (d.fixAction.kind === 'setHistoryTtl') {
      const targetProcId = d.fixAction.processId;
      const targetDecId = d.fixAction.decisionId;
      commitProjectUpdate((prev) => ({
        ...prev,
        processes: targetProcId
          ? prev.processes.map((proc) =>
              proc.id === targetProcId ? { ...proc, historyTimeToLive: 'P180D' } : proc
            )
          : prev.processes,
        dmnModel: targetDecId
          ? {
              ...prev.dmnModel,
              decisions: prev.dmnModel.decisions.map((dec) =>
                dec.id === targetDecId ? { ...dec, historyTimeToLive: 'P180D' } : dec
              ),
            }
          : prev.dmnModel,
      }));
    } else if (
      (d.fixAction.kind === 'addStartEvent' || d.fixAction.kind === 'addEndEvent') &&
      d.fixAction.processId
    ) {
      const targetProcId = d.fixAction.processId;
      const isStart = d.fixAction.kind === 'addStartEvent';
      const nodeType: BpmnNodeType = isStart ? 'startEvent' : 'endEvent';
      commitProjectUpdate((prev) => ({
        ...prev,
        processes: prev.processes.map((proc) => {
          if (proc.id !== targetProcId) return proc;
          const sz = defaultBpmnNodeSize(nodeType);
          const xs = proc.nodes.map((n) => n.x);
          const ys = proc.nodes.map((n) => n.y);
          const avgY =
            ys.length > 0
              ? Math.round(ys.reduce((a, b) => a + b, 0) / ys.length)
              : 180;
          const x =
            proc.nodes.length === 0
              ? isStart
                ? 100
                : 460
              : isStart
              ? Math.max(40, Math.min(...xs) - 100)
              : Math.max(...proc.nodes.map((n) => n.x + (n.width || 130))) + 80;
          const siblingIds = proc.nodes.map((n) => n.elementId);
          const label = isStart ? 'Start' : 'End';
          const newNode: BpmnNode = {
            id: `bn_${Math.random().toString(36).slice(2, 8)}`,
            elementId: generatePrefixedId(getBpmnNodeIdPrefix(nodeType), label, siblingIds),
            type: nodeType,
            name: label,
            x,
            y: Math.max(40, avgY),
            width: sz.w,
            height: sz.h,
            inputMappings: [],
            outputMappings: [],
          };
          return {
            ...proc,
            nodes: [...proc.nodes, newNode],
          };
        }),
      }));
    } else if (d.fixAction.kind === 'fixElementId' && d.fixAction.nodeId && d.fixAction.processId) {
      const targetElId = d.fixAction.nodeId;
      const targetProcId = d.fixAction.processId;
      commitProjectUpdate((prev) => ({
        ...prev,
        processes: prev.processes.map((proc) => {
          if (proc.id !== targetProcId) return proc;
          const usedIds = [
            proc.processKey,
            ...proc.nodes.filter((n) => n.id !== targetElId).map((n) => n.elementId),
            ...proc.edges.filter((e) => e.id !== targetElId).map((e) => e.elementId),
            ...(proc.pools || []).flatMap((p) => [
              p.elementId,
              ...p.lanes.map((l) => l.elementId),
            ]),
            ...(proc.textAnnotations || []).map((a) => a.elementId),
            ...(proc.associations || []).map((a) => a.elementId),
          ].filter(Boolean);

          const isNode = proc.nodes.some((n) => n.id === targetElId);
          if (isNode) {
            return {
              ...proc,
              nodes: proc.nodes.map((n) =>
                n.id === targetElId
                  ? {
                      ...n,
                      elementId: generatePrefixedId(
                        getBpmnNodeIdPrefix(n.type),
                        n.name || n.type,
                        usedIds
                      ),
                    }
                  : n
              ),
            };
          }
          return {
            ...proc,
            edges: proc.edges.map((ed) => {
              if (ed.id !== targetElId) return ed;
              const srcNode = proc.nodes.find((n) => n.id === ed.sourceId);
              return {
                ...ed,
                elementId: generateSequenceFlowId({
                  flowLabel: ed.name,
                  upstreamName: srcNode?.name,
                  upstreamElementId: srcNode?.elementId,
                  existingIds: usedIds,
                }),
              };
            }),
          };
        }),
      }));
    } else if (d.fixAction.kind === 'fixProcessKey' && d.fixAction.processId) {
      const targetProcId = d.fixAction.processId;
      commitProjectUpdate((prev) => {
        const otherKeys = prev.processes
          .filter((p) => p.id !== targetProcId)
          .map((p) => p.processKey);
        return {
          ...prev,
          processes: prev.processes.map((proc) =>
            proc.id === targetProcId
              ? {
                  ...proc,
                  processKey: generatePrefixedId(
                    'Process',
                    proc.name || 'Process',
                    otherKeys
                  ),
                }
              : proc
          ),
        };
      });
    } else if (d.fixAction.kind === 'fixDecisionKey' && d.fixAction.decisionId) {
      const targetDecId = d.fixAction.decisionId;
      commitProjectUpdate((prev) => {
        const targetDec = prev.dmnModel.decisions.find((dec) => dec.id === targetDecId);
        if (!targetDec) return prev;
        const otherKeys = prev.dmnModel.decisions
          .filter((dec) => dec.id !== targetDecId)
          .map((dec) => dec.decisionKey);
        const nextKey = generatePrefixedId(
          'Decision',
          targetDec.name || 'Decision',
          otherKeys
        );
        const oldKey = targetDec.decisionKey;
        return {
          ...prev,
          dmnModel: {
            ...prev.dmnModel,
            decisions: prev.dmnModel.decisions.map((dec) =>
              dec.id === targetDecId ? { ...dec, decisionKey: nextKey } : dec
            ),
          },
          processes: oldKey
            ? prev.processes.map((proc) => ({
                ...proc,
                nodes: proc.nodes.map((n) =>
                  n.decisionRef === oldKey ? { ...n, decisionRef: nextKey } : n
                ),
              }))
            : prev.processes,
        };
      });
    } else if (
      d.fixAction.kind === 'syncDmnColType' &&
      d.fixAction.decisionId &&
      d.fixAction.colId &&
      d.fixAction.expectedType
    ) {
      const { decisionId, colRole, colId, expectedType } = d.fixAction;
      commitProjectUpdate((prev) => ({
        ...prev,
        dmnModel: {
          ...prev.dmnModel,
          decisions: prev.dmnModel.decisions.map((dec) => {
            if (dec.id !== decisionId) return dec;
            if (colRole === 'input') {
              return {
                ...dec,
                inputs: dec.inputs.map((inp) =>
                  inp.id === colId ? { ...inp, typeRef: expectedType } : inp
                ),
              };
            }
            return {
              ...dec,
              outputs: dec.outputs.map((out) =>
                out.id === colId ? { ...out, typeRef: expectedType } : out
              ),
            };
          }),
        },
      }));
    } else if (
      d.fixAction.kind === 'fixDmnBooleanCell' &&
      d.fixAction.decisionId &&
      d.fixAction.subTargetId &&
      d.fixAction.colId &&
      d.fixAction.targetValue
    ) {
      const { decisionId, subTargetId, colId, targetValue } = d.fixAction;
      commitProjectUpdate((prev) => ({
        ...prev,
        dmnModel: {
          ...prev.dmnModel,
          decisions: prev.dmnModel.decisions.map((dec) =>
            dec.id === decisionId
              ? {
                  ...dec,
                  rules: dec.rules.map((r) =>
                    r.id === subTargetId
                      ? {
                          ...r,
                          outputEntries: {
                            ...r.outputEntries,
                            [colId]: targetValue,
                          },
                        }
                      : r
                  ),
                }
              : dec
          ),
        },
      }));
    } else if (
      (d.fixAction.kind === 'addDmnInputCol' || d.fixAction.kind === 'addDmnOutputCol') &&
      d.fixAction.decisionId
    ) {
      const decisionId = d.fixAction.decisionId;
      const isInput = d.fixAction.kind === 'addDmnInputCol';
      const targetSchemaPath = d.fixAction.schemaPath;
      commitProjectUpdate((prev) => {
        const schemaVars = targetSchemaPath ? flattenSchemaVariables(prev.schema) : [];
        const matchedVar = targetSchemaPath
          ? schemaVars.find((v) => v.path === targetSchemaPath)
          : undefined;
        return {
          ...prev,
          dmnModel: {
            ...prev.dmnModel,
            decisions: prev.dmnModel.decisions.map((dec) => {
              if (dec.id !== decisionId) return dec;
              if (isInput) {
                const newCol = createEmptyInputColumn(dec.inputs.length + 1);
                const populatedCol = targetSchemaPath
                  ? {
                      ...newCol,
                      schemaPath: targetSchemaPath,
                      label:
                        matchedVar?.friendlyName ||
                        targetSchemaPath.split('.').pop() ||
                        targetSchemaPath,
                      inputVariable: targetSchemaPath.split('.').pop() || targetSchemaPath,
                      typeRef: matchedVar?.camundaType || newCol.typeRef,
                      sourceKind: matchedVar?.sourceKind || newCol.sourceKind,
                    }
                  : newCol;
                return ensureDecisionMinimumStructure({
                  ...dec,
                  inputs: [...dec.inputs, populatedCol],
                });
              }
              const newCol = createEmptyOutputColumn(dec.outputs.length + 1);
              return ensureDecisionMinimumStructure({
                ...dec,
                outputs: [...dec.outputs, newCol],
              });
            }),
          },
        };
      });
    } else if (
      d.fixAction.kind === 'setServiceTopic' &&
      d.fixAction.nodeId &&
      d.fixAction.processId
    ) {
      const { nodeId, processId } = d.fixAction;
      commitProjectUpdate((prev) => ({
        ...prev,
        processes: prev.processes.map((proc) =>
          proc.id !== processId
            ? proc
            : {
                ...proc,
                nodes: proc.nodes.map((n) => {
                  if (n.id !== nodeId) return n;
                  const topic =
                    (n.name || 'service-task')
                      .toLowerCase()
                      .replace(/[^a-z0-9]+/g, '-')
                      .replace(/^-+|-+$/g, '') || 'service-task';
                  return { ...n, topic };
                }),
              }
        ),
      }));
    } else if (
      d.fixAction.kind === 'markGatewayDefaultFlow' &&
      d.fixAction.nodeId &&
      d.fixAction.processId
    ) {
      const edgeId = d.fixAction.nodeId;
      const processId = d.fixAction.processId;
      commitProjectUpdate((prev) => ({
        ...prev,
        processes: prev.processes.map((proc) => {
          if (proc.id !== processId) return proc;
          const targetEdge = proc.edges.find((e) => e.id === edgeId);
          if (!targetEdge) return proc;
          return {
            ...proc,
            edges: proc.edges.map((e) =>
              e.id === edgeId
                ? { ...e, isDefault: true, conditionExpression: '' }
                : e.sourceId === targetEdge.sourceId
                ? { ...e, isDefault: false }
                : e
            ),
          };
        }),
      }));
    } else if (
      d.fixAction.kind === 'normalizeFlowJuel' &&
      d.fixAction.nodeId &&
      d.fixAction.processId &&
      d.fixAction.targetValue
    ) {
      const edgeId = d.fixAction.nodeId;
      const processId = d.fixAction.processId;
      const nextExpr = d.fixAction.targetValue;
      commitProjectUpdate((prev) => ({
        ...prev,
        processes: prev.processes.map((proc) =>
          proc.id !== processId
            ? proc
            : {
                ...proc,
                edges: proc.edges.map((e) =>
                  e.id === edgeId ? { ...e, conditionExpression: nextExpr } : e
                ),
              }
        ),
      }));
    } else if (
      d.fixAction.kind === 'resetBindingLatest' &&
      d.fixAction.nodeId &&
      d.fixAction.processId
    ) {
      const { nodeId, processId } = d.fixAction;
      commitProjectUpdate((prev) => ({
        ...prev,
        processes: prev.processes.map((proc) =>
          proc.id !== processId
            ? proc
            : {
                ...proc,
                nodes: proc.nodes.map((n) => {
                  if (n.id !== nodeId) return n;
                  if (n.type === 'callActivity') {
                    return { ...n, calledElementBinding: 'latest' };
                  }
                  return { ...n, decisionRefBinding: 'latest' };
                }),
              }
        ),
      }));
    } else if (
      d.fixAction.kind === 'createCallActivityTarget' &&
      d.fixAction.targetValue
    ) {
      const targetKey = d.fixAction.targetValue;
      commitProjectUpdate((prev) => {
        if (prev.processes.some((p) => p.processKey === targetKey)) return prev;
        const startSz = defaultBpmnNodeSize('startEvent');
        const taskSz = defaultBpmnNodeSize('task');
        const endSz = defaultBpmnNodeSize('endEvent');
        const startId = `bn_${Math.random().toString(36).slice(2, 8)}`;
        const taskId = `bn_${Math.random().toString(36).slice(2, 8)}`;
        const endId = `bn_${Math.random().toString(36).slice(2, 8)}`;
        const niceName =
          targetKey
            .replace(/[_-]+/g, ' ')
            .replace(/([a-z])([A-Z])/g, '$1 $2')
            .trim() || targetKey;
        const newProc: BpmnProcess = {
          id: `proc_${Math.random().toString(36).slice(2, 8)}`,
          processKey: targetKey,
          name: niceName,
          isExecutable: true,
          historyTimeToLive: 'P180D',
          nodes: [
            {
              id: startId,
              elementId: 'StartEvent_1',
              type: 'startEvent',
              name: 'Start',
              x: 100,
              y: 162,
              width: startSz.w,
              height: startSz.h,
              inputMappings: [],
              outputMappings: [],
            },
            {
              id: taskId,
              elementId: 'Task_Step1',
              type: 'task',
              name: 'Process Step',
              x: 220,
              y: 140,
              width: taskSz.w,
              height: taskSz.h,
              inputMappings: [],
              outputMappings: [],
            },
            {
              id: endId,
              elementId: 'EndEvent_1',
              type: 'endEvent',
              name: 'End',
              x: 430,
              y: 162,
              width: endSz.w,
              height: endSz.h,
              inputMappings: [],
              outputMappings: [],
            },
          ],
          edges: [
            {
              id: `be_${Math.random().toString(36).slice(2, 8)}`,
              elementId: 'Flow_Start_1',
              sourceId: startId,
              targetId: taskId,
            },
            {
              id: `be_${Math.random().toString(36).slice(2, 8)}`,
              elementId: 'Flow_ProcessStep_End',
              sourceId: taskId,
              targetId: endId,
            },
          ],
        };
        return {
          ...prev,
          processes: [...prev.processes, newProc],
        };
      });
    } else if (d.fixAction.kind === 'createMissingVariable' && d.fixAction.schemaPath) {
      const path = d.fixAction.schemaPath;
      const inferredSourceKind = d.id.startsWith('diag_dmn_out_')
        ? ('dmnOutput' as const)
        : d.id.startsWith('diag_ks_var')
        ? ('database' as const)
        : ('process' as const);
      const rawType = d.fixAction.expectedType;
      const inferredType =
        rawType === 'integer' ||
        rawType === 'double' ||
        rawType === 'boolean' ||
        rawType === 'date' ||
        rawType === 'string'
          ? rawType
          : 'string';
      commitProjectUpdate((prev) => ({
        ...prev,
        schema: addVariableToSchema(prev.schema, path, {
          type: inferredType,
          sourceKind: inferredSourceKind,
          required: true,
        }),
      }));
    }
  };

  const handleRenameLinkedDecision = (
    decisionIdOrKey: string,
    nextName: string,
    extraDecisionPatch?: Partial<DmnDecisionTable>
  ) => {
    commitProjectUpdate((prev) => {
      const synced = syncLinkedDecisionName(prev, decisionIdOrKey, nextName);
      if (!extraDecisionPatch) return synced;
      return {
        ...synced,
        dmnModel: {
          ...synced.dmnModel,
          decisions: synced.dmnModel.decisions.map((d) =>
            d.id === decisionIdOrKey || d.decisionKey === decisionIdOrKey
              ? { ...d, ...extraDecisionPatch }
              : d
          ),
        },
      };
    });
  };

  const handleRenameLinkedProcess = (
    processIdOrKey: string,
    nextName: string,
    extraProcPatch?: Partial<BpmnProcess>
  ) => {
    commitProjectUpdate((prev) => {
      const synced = syncLinkedProcessName(prev, processIdOrKey, nextName);
      if (!extraProcPatch) return synced;
      return {
        ...synced,
        processes: synced.processes.map((p) =>
          p.id === processIdOrKey || p.processKey === processIdOrKey
            ? { ...p, ...extraProcPatch }
            : p
        ),
      };
    });
  };

  const handleSyncLinkedVariableFriendlyName = (
    schemaPath: string,
    nextFriendlyName: string,
    nextSchemaOverride?: ProcessSchema
  ) => {
    commitProjectUpdate((prev) => {
      const base = nextSchemaOverride ? { ...prev, schema: nextSchemaOverride } : prev;
      return syncLinkedVariableFriendlyName(base, schemaPath, nextFriendlyName);
    });
  };

  const activeProcess = activeProject
    ? activeProject.processes.find((p) => p.id === activeProject.activeProcessId) ||
      activeProject.processes[0]
    : null;

  const handleExitToLauncher = () => {
    void flushPendingSave();
    setUndoStack([]);
    setRedoStack([]);
    setPendingBpmnAddCommand(null);
    setPendingDrdAddCommand(null);
    setActiveSubProcessId(null);
    setActiveProject(null);
  };

  const hideHeaderLogo = logoPhase !== 'idle';

  return (
    <>
      {!activeProject ? (
        <LaunchHub
          savedProjects={savedProjects}
          loadingSaved={loadingSaved}
          storageEstimate={storageEstimate}
          hideHeaderLogo={hideHeaderLogo}
          onOpenProject={handleOpenProject}
          onImportFiles={handleImportFromLauncher}
          onCreateBlank={handleCreateBlank}
          onOpenDemo={handleOpenDemo}
          onDeleteProject={handleDeleteSavedProject}
        />
      ) : (
        <div className="h-screen flex flex-col overflow-hidden bg-slate-50">
          <TopBar
            projectName={activeProject.name}
            activeMode={activeMode}
            engineProfile={activeProject.engineProfile || 'operaton'}
            canUndo={undoStack.length > 0}
            canRedo={redoStack.length > 0}
            undoCount={undoStack.length}
            hideHeaderLogo={hideHeaderLogo}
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
          onSelectMode={(mode) => {
            setPendingBpmnAddCommand(null);
            setPendingDrdAddCommand(null);
            setActiveMode(mode);
          }}
          onSelectSchemaTab={(tab) => {
            setPendingBpmnAddCommand(null);
            setPendingDrdAddCommand(null);
            setSchemaSubTab(tab);
            setActiveMode('schema');
          }}
          onSelectDecision={(decId) => {
            setPendingBpmnAddCommand(null);
            setPendingDrdAddCommand(null);
            dmnViewSeqRef.current += 1;
            setDmnViewRequest({
              id: dmnViewSeqRef.current,
              mode: 'table',
              decisionId: decId,
            });
            commitProjectUpdate((prev) => {
              const dec = prev.dmnModel.decisions.find((d) => d.id === decId);
              return {
                ...prev,
                activeDecisionId: decId,
                dmnModel:
                  dec?.drdId && dec.drdId !== prev.dmnModel.activeDrdId
                    ? { ...prev.dmnModel, activeDrdId: dec.drdId }
                    : prev.dmnModel,
              };
            }, false);
            setActiveMode('dmn');
          }}
          onSelectDrd={(drdId) => {
            setPendingBpmnAddCommand(null);
            setPendingDrdAddCommand(null);
            dmnViewSeqRef.current += 1;
            setDmnViewRequest({
              id: dmnViewSeqRef.current,
              mode: 'drd',
              drdId,
            });
            commitProjectUpdate((prev) => {
              const { drds } = ensureDmnDrds(prev.dmnModel);
              const firstDrdId = drds[0]?.id || 'drd_main';
              const knownIds = new Set(drds.map((g) => g.id));
              const firstInDrd = prev.dmnModel.decisions.find(
                (d) => (d.drdId && knownIds.has(d.drdId) ? d.drdId : firstDrdId) === drdId
              );
              return {
                ...prev,
                activeDecisionId: firstInDrd?.id ?? prev.activeDecisionId,
                dmnModel: { ...prev.dmnModel, activeDrdId: drdId },
              };
            }, false);
            setActiveMode('dmn');
          }}
          onSelectProcess={(procId) => {
            setPendingBpmnAddCommand(null);
            setPendingDrdAddCommand(null);
            setActiveSubProcessId(null);
            setSelectedBpmnElementId(null);
            commitProjectUpdate((prev) => ({ ...prev, activeProcessId: procId }), false);
          }}
          onSelectSubProcess={(procId, subId) => {
            setPendingBpmnAddCommand(null);
            setPendingDrdAddCommand(null);
            commitProjectUpdate((prev) => ({ ...prev, activeProcessId: procId }), false);
            setActiveSubProcessId(subId);
            setSelectedBpmnElementId(null);
            setActiveMode('bpmn');
          }}
          onAddDecision={handleAddDecision}
          onAddDrd={handleAddDrd}
          onDeleteDrd={handleDeleteDrd}
          onAddProcess={handleAddProcess}
          onDeleteProcess={handleDeleteProcess}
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
        />

        <div className="flex-1 flex flex-col min-w-0 min-h-0 overflow-hidden">
          {activeMode === 'schema' && (
            <SchemaWorkbench
              schema={activeProject.schema}
              databaseSources={activeProject.databaseSources}
              dmnModel={activeProject.dmnModel}
              processes={activeProject.processes}
              activeSubTab={schemaSubTab}
              onChangeSubTab={setSchemaSubTab}
              onChangeSchema={(nextSchema) =>
                commitProjectUpdate((prev) => ({ ...prev, schema: nextSchema }))
              }
              onChangeDatabaseSources={(nextDbs) =>
                commitProjectUpdate((prev) => ({ ...prev, databaseSources: nextDbs }))
              }
              onRenameVariableFriendlyName={handleSyncLinkedVariableFriendlyName}
              onRenameLinkedDecision={handleRenameLinkedDecision}
              onOpenDecision={(decId) => {
                dmnViewSeqRef.current += 1;
                setDmnViewRequest({
                  id: dmnViewSeqRef.current,
                  mode: 'table',
                  decisionId: decId,
                });
                commitProjectUpdate((prev) => ({ ...prev, activeDecisionId: decId }), false);
                setActiveMode('dmn');
              }}
              onOpenDrd={(drdId, nodeKind, nodeId) => {
                dmnViewSeqRef.current += 1;
                setDmnViewRequest({
                  id: dmnViewSeqRef.current,
                  mode: 'drd',
                  drdId,
                  selectedNodeKind: nodeKind,
                  selectedNodeId: nodeId,
                });
                if (drdId) {
                  commitProjectUpdate(
                    (prev) => ({
                      ...prev,
                      dmnModel: { ...prev.dmnModel, activeDrdId: drdId },
                    }),
                    false
                  );
                }
                setActiveMode('dmn');
              }}
              onOpenProcess={(procId, subId, elementId) => {
                setPendingBpmnAddCommand(null);
                setPendingDrdAddCommand(null);
                commitProjectUpdate((prev) => ({ ...prev, activeProcessId: procId }), false);
                setActiveSubProcessId(subId || null);
                setSelectedBpmnElementId(elementId || null);
                setActiveMode('bpmn');
              }}
              onRequestReferenceCheck={handleRequestReferenceCheck}
              onConvertToDatabaseTables={(fieldId, targetDbId) => {
                const preview = convertObjectSubtreeToDatabaseTables(
                  activeProject,
                  fieldId,
                  targetDbId
                );
                if (!preview) return null;
                commitProjectUpdate((prev) => {
                  const res = convertObjectSubtreeToDatabaseTables(prev, fieldId, targetDbId);
                  return res ? res.project : prev;
                });
                return preview;
              }}
              onConvertDbColumnToVariable={(dbSourceId, columnId, targetParentFieldId) => {
                const preview = convertDatabaseColumnToVariable(
                  activeProject,
                  dbSourceId,
                  columnId,
                  targetParentFieldId
                );
                if (!preview) return null;
                commitProjectUpdate((prev) => {
                  const res = convertDatabaseColumnToVariable(
                    prev,
                    dbSourceId,
                    columnId,
                    targetParentFieldId
                  );
                  return res ? res.project : prev;
                });
                return preview;
              }}
              onMoveDatabaseColumn={(sourceDbId, columnId, targetDbId, targetIndex) => {
                const preview = moveDatabaseColumn(
                  activeProject,
                  sourceDbId,
                  columnId,
                  targetDbId,
                  targetIndex
                );
                if (!preview) return null;
                commitProjectUpdate((prev) => {
                  const res = moveDatabaseColumn(
                    prev,
                    sourceDbId,
                    columnId,
                    targetDbId,
                    targetIndex
                  );
                  return res ? res.project : prev;
                });
                return preview;
              }}
              onMoveVariableToContainer={(sourceFieldId, targetParentFieldId) => {
                const preview = moveVariableToContainer(
                  activeProject,
                  sourceFieldId,
                  targetParentFieldId
                );
                if (!preview) return null;
                commitProjectUpdate((prev) => {
                  const res = moveVariableToContainer(
                    prev,
                    sourceFieldId,
                    targetParentFieldId
                  );
                  return res ? res.project : prev;
                });
                return preview;
              }}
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
              onConsumeAddCommand={() => setPendingDrdAddCommand(null)}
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
              onRenameLinkedDecision={handleRenameLinkedDecision}
              onSyncVariableFriendlyName={handleSyncLinkedVariableFriendlyName}
              onSelectDecision={(decId) =>
                commitProjectUpdate((prev) => ({ ...prev, activeDecisionId: decId }), false)
              }
              onOpenBpmnDrawing={(procId, subId, elementId) => {
                setPendingBpmnAddCommand(null);
                setPendingDrdAddCommand(null);
                commitProjectUpdate((prev) => ({ ...prev, activeProcessId: procId }), false);
                setActiveSubProcessId(subId || null);
                setSelectedBpmnElementId(elementId || null);
                setActiveMode('bpmn');
              }}
              onCreateVariable={handleCreateVariableInline}
              onRequestReferenceCheck={handleRequestReferenceCheck}
              onFixDiagnostic={handleFixDiagnostic}
              onOpenDatabaseSources={() => {
                setSchemaSubTab('databases');
                setActiveMode('schema');
              }}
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
              onConsumeAddCommand={() => setPendingBpmnAddCommand(null)}
              onSelectElement={setSelectedBpmnElementId}
              onFixDiagnostic={handleFixDiagnostic}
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
              onChangeDmnAndSchema={(nextDmn, nextSchema) =>
                commitProjectUpdate((prev) => ({
                  ...prev,
                  dmnModel: nextDmn,
                  schema: nextSchema,
                }))
              }
              onSyncVariableFriendlyName={handleSyncLinkedVariableFriendlyName}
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
              onRenameLinkedDecision={handleRenameLinkedDecision}
              onRenameLinkedProcess={handleRenameLinkedProcess}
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
              project={activeProject}
              onClose={() => setImportOpen(false)}
              onImport={(
                files: UploadedModelFile[],
                conflictPolicy: ImportConflictPolicy,
                resolutions?: Record<string, ImportConflictResolution>
              ) => {
                setImportOpen(false);
                runImportWithLogoAnimation(() => {
                  const currentProj = activeProjectRef.current;
                  if (!currentProj) return;
                  const merged = mergeImportedFilesIntoProject(
                    currentProj,
                    files,
                    conflictPolicy,
                    resolutions
                  );
                  commitProjectUpdate(() =>
                    migrateInlineAnnotationsToObjects(merged.project)
                  );
                  setImportBanner(merged.summary);
                });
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

        </div>
      )}
      <LogoTransitionOverlay phase={logoPhase} rect={logoRect} />
    </>
  );
}
