import { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  ArrowRight,
  BookOpen,
  CheckCircle2,
  Copy,
  Database,
  GitBranch,
  GripVertical,
  Link2,
  Maximize2,
  MessageSquarePlus,
  Minimize2,
  Plus,
  SlidersHorizontal,
  Trash2,
  Wand2,
} from 'lucide-react';
import {
  createDecisionItem,
  createEmptyInputColumn,
  createEmptyOutputColumn,
  createEmptyRule,
  ensureDecisionMinimumStructure,
  ensureDmnDrds,
} from '../engine/dmnDefaults';
import { evaluateFeelExpression, validateFeelExpression } from '../engine/dmnEvaluator';
import {
  clearModelerDrag,
  getActiveModelerDragPayload,
  readModelerDragPayload,
} from '../engine/dragDrop';
import {
  connectDrdNodesAndSyncInputs,
  syncDrdSourceVariablesToConnectedDecisions,
  syncInputBindingToDrd,
} from '../engine/drdSync';
import {
  DrawingReferenceItem,
  getDrawingReferencesForDecision,
} from '../engine/drawingReferences';
import {
  getDecisionRelatedVariableSuggestions,
  getDrdSourceRelatedVariableSuggestions,
} from '../engine/flowSuggestions';
import { generatePrefixedId } from '../engine/idGenerator';
import {
  normalizeBooleanKeywords,
  normalizeDmnBooleanCell,
  validateUnaryTest,
} from '../engine/juel';
import { getObjectColorPreset } from '../engine/objectColors';
import {
  CanvasViewportBox,
  clampPopupToViewport,
  intersectRayWithShapePerimeter,
  movePolylineJoint,
  PerimeterShape,
  placeConnectionPopupMenu,
} from '../engine/orthogonalRouting';
import {
  addVariableToSchema,
  buildDefaultPayload,
  getValueAtPath,
  removeDecisionOutputObject,
  syncDecisionOutputObject,
  toCamundaTypeRef,
} from '../engine/schemaSync';
import { clampSvgSingleLine, wrapSvgTextLines } from '../engine/svgTextWrap';
import { sortByAlpha } from '../engine/sortUtils';
import { useResizablePanel } from '../hooks/useResizablePanel';
import {
  BpmnProcess,
  CamundaMapDecisionResult,
  CamundaTypeRef,
  DatabaseSource,
  DiagramPoint,
  DmnCollectAggregator,
  DmnDecisionKind,
  DmnDecisionTable,
  DmnHitPolicy,
  DmnInputData,
  DmnKnowledgeSource,
  DmnModel,
  DmnRequirementEdge,
  DmnRuleRow,
  EngineTargetProfile,
  FlattenedSchemaVariable,
  ObjectBackgroundColor,
  ProcessSchema,
  SchemaField,
  ValidationDiagnostic,
} from '../types/model';
import { CanvasMinimap, MinimapEdge, MinimapItem } from './CanvasMinimap';
import { EditablePanelTitle } from './EditablePanelTitle';
import { FeelAutocompleteInput } from './FeelAutocompleteInput';
import { FeelGuideModal } from './FeelGuideModal';
import { ObjectColorPickerButton } from './ObjectColorPicker';
import { ObjectDiagnosticsPanel } from './ObjectDiagnosticsPanel';
import { PanelResizeHandle } from './PanelResizeHandle';
import {
  ParameterPropertiesDraft,
  ParameterPropertiesModal,
} from './ParameterPropertiesModal';
import { RenameReferenceRequest } from './SchemaWorkbench';
import { TaskDrawingReferencesList } from './TaskDrawingReferencesList';
import {
  CanvasDecisionGlyph,
  DmnTableIcon,
  ExpressionBracesIcon,
} from './TaskIcons';
import { TaskSelectorDropdown } from './TaskSelectorDropdown';
import { NewVariableInput, VariablePicker } from './VariablePicker';
import { DrdAddCommand } from './WorkspaceSidebar';

interface DmnDrdWorkbenchProps {
  dmnModel: DmnModel;
  processes?: BpmnProcess[];
  engineProfile?: EngineTargetProfile;
  activeDecisionId: string;
  schema: ProcessSchema;
  schemaVariables: FlattenedSchemaVariable[];
  databaseSources: DatabaseSource[];
  diagnostics: ValidationDiagnostic[];
  pendingAddCommand?: DrdAddCommand | null;
  onConsumeAddCommand?: () => void;
  preferredViewRequest?: {
    id: number;
    mode: 'table' | 'drd';
    drdId?: string;
    decisionId?: string;
  } | null;
  onChangeDmnModel: (next: DmnModel) => void;
  onChangeDmnAndSchema: (nextDmn: DmnModel, nextSchema: ProcessSchema) => void;
  onSelectDecision: (id: string) => void;
  onOpenBpmnDrawing?: (
    processId: string,
    subProcessId?: string | null,
    elementId?: string | null
  ) => void;
  onCreateVariable: (input: NewVariableInput) => void;
  onRequestReferenceCheck?: (req: RenameReferenceRequest) => void;
  onRenameLinkedDecision?: (
    decisionIdOrKey: string,
    nextName: string,
    extraDecisionPatch?: Partial<DmnDecisionTable>
  ) => void;
  onSyncVariableFriendlyName?: (schemaPath: string, nextFriendlyName: string) => void;
  onFixDiagnostic?: (diag: ValidationDiagnostic) => void;
  onOpenDatabaseSources?: () => void;
}

const HIT_POLICIES: DmnHitPolicy[] = [
  'UNIQUE',
  'FIRST',
  'PRIORITY',
  'ANY',
  'COLLECT',
  'RULE ORDER',
];

type DrdNodeKind =
  | 'decision'
  | 'inputData'
  | 'knowledgeSource'
  | 'bkm'
  | 'decisionService';

type DrdSelectedItem =
  | { kind: DrdNodeKind; id: string }
  | { kind: 'requirement'; id: string }
  | { kind: 'annotation'; id: string }
  | { kind: 'association'; id: string }
  | null;

const DRD_GRID = 20;

function snapDrdCenterToGrid(
  x: number,
  y: number,
  w: number,
  h: number,
  grid = DRD_GRID,
  minCoord = 20
): { x: number; y: number } {
  const cx = Math.round((x + w / 2) / grid) * grid;
  const cy = Math.round((y + h / 2) / grid) * grid;
  return {
    x: Math.max(minCoord, Math.round(cx - w / 2)),
    y: Math.max(minCoord, Math.round(cy - h / 2)),
  };
}

type DrdMultiSelectionEntry = { kind: DrdNodeKind | 'annotation'; id: string };

type EditingParamTarget =
  | {
      role: 'input' | 'output';
      decisionId: string;
      colId: string;
      oldPath: string;
      draft: ParameterPropertiesDraft;
      isDbReadonlyPath: boolean;
    }
  | null;

function findFieldInSchema(fields: SchemaField[], path: string): SchemaField | undefined {
  const parts = path.split('.').filter(Boolean);
  let currFields = fields;
  for (let i = 0; i < parts.length; i++) {
    const found = currFields.find((f) => f.name === parts[i]);
    if (!found) return undefined;
    if (i === parts.length - 1) return found;
    currFields = found.children || [];
  }
  return undefined;
}

function updateFieldByPath(
  fields: SchemaField[],
  path: string,
  updater: (f: SchemaField) => SchemaField
): SchemaField[] {
  const parts = path.split('.').filter(Boolean);
  if (parts.length === 0) return fields;
  const walk = (list: SchemaField[], idx: number): SchemaField[] =>
    list.map((f) => {
      if (f.name !== parts[idx]) return f;
      if (idx === parts.length - 1) return updater(f);
      return {
        ...f,
        children: walk(f.children || [], idx + 1),
      };
    });
  return walk(fields, 0);
}

function removeFieldByPath(fields: SchemaField[], path: string): SchemaField[] {
  const parts = path.split('.').filter(Boolean);
  if (parts.length === 0) return fields;
  const walk = (list: SchemaField[], idx: number): SchemaField[] => {
    if (idx === parts.length - 1) {
      return list.filter((f) => f.name !== parts[idx]);
    }
    return list.map((f) =>
      f.name === parts[idx]
        ? { ...f, children: walk(f.children || [], idx + 1) }
        : f
    );
  };
  return walk(fields, 0);
}

export function DmnDrdWorkbench({
  dmnModel,
  processes = [],
  engineProfile = 'operaton',
  activeDecisionId,
  schema,
  schemaVariables,
  databaseSources,
  diagnostics,
  pendingAddCommand = null,
  onConsumeAddCommand,
  preferredViewRequest = null,
  onChangeDmnModel,
  onChangeDmnAndSchema,
  onSelectDecision,
  onOpenBpmnDrawing,
  onCreateVariable,
  onRequestReferenceCheck,
  onRenameLinkedDecision,
  onSyncVariableFriendlyName,
  onFixDiagnostic,
  onOpenDatabaseSources,
}: DmnDrdWorkbenchProps) {
  const [viewMode, setViewMode] = useState<'table' | 'drd'>('table');
  const [drdSelected, setDrdSelected] = useState<DrdSelectedItem>({
    kind: 'decision',
    id: activeDecisionId,
  });
  const [drdSelectedItems, setDrdSelectedItems] = useState<DrdMultiSelectionEntry[]>(
    activeDecisionId ? [{ kind: 'decision', id: activeDecisionId }] : []
  );
  const [marquee, setMarquee] = useState<{
    startX: number;
    startY: number;
    curX: number;
    curY: number;
  } | null>(null);
  const [feelGuideOpen, setFeelGuideOpen] = useState(false);
  const [drdDropHint, setDrdDropHint] = useState<string | null>(null);
  const {
    width: rightPanelWidth,
    isDragging: isResizingRight,
    startResize: startResizeRight,
    resetWidth: resetRightWidth,
  } = useResizablePanel({
    storageKey: 'aligna_panel_dmn_right',
    defaultWidth: 360,
    minWidth: 260,
    maxWidth: 640,
    side: 'right',
  });

  const diagnosticsByTarget = useMemo(() => {
    const map = new Map<string, ValidationDiagnostic[]>();
    for (const d of diagnostics) {
      if (d.scope === 'dmn' || d.scope === 'drd') {
        const list = map.get(d.targetId) || [];
        list.push(d);
        map.set(d.targetId, list);
      }
    }
    return map;
  }, [diagnostics]);
  const [connectingFrom, setConnectingFrom] = useState<{
    kind: DrdNodeKind;
    id: string;
  } | null>(null);
  const [draggingNode, setDraggingNode] = useState<{
    kind: DrdNodeKind | 'annotation';
    id: string;
    offsetX: number;
    offsetY: number;
    baseX: number;
    baseY: number;
    w: number;
    h: number;
    groupStart: Record<string, { x: number; y: number }>;
    reqStartRoutes: Record<string, DiagramPoint[]>;
    assocStartRoutes: Record<string, DiagramPoint[]>;
  } | null>(null);
  const [draggingEdgeEnd, setDraggingEdgeEnd] = useState<{
    kind: 'requirement' | 'association';
    id: string;
    end: 'source' | 'target';
    anchorPt: DiagramPoint;
    curX: number;
    curY: number;
  } | null>(null);
  const [resizingDrdNode, setResizingDrdNode] = useState<{
    kind: DrdNodeKind | 'annotation';
    id: string;
    handle: 'nw' | 'n' | 'ne' | 'e' | 'se' | 's' | 'sw' | 'w';
    startMouseX: number;
    startMouseY: number;
    origX: number;
    origY: number;
    origW: number;
    origH: number;
    reqStartRoutes: Record<string, DiagramPoint[]>;
    assocStartRoutes: Record<string, DiagramPoint[]>;
  } | null>(null);
  const [draggingDrdJoint, setDraggingDrdJoint] = useState<{
    kind: 'requirement' | 'association';
    id: string;
    jointIndex: number;
    basePts: DiagramPoint[];
    srcShape: PerimeterShape;
    tgtShape: PerimeterShape;
    srcIsAnn?: boolean;
    tgtIsAnn?: boolean;
  } | null>(null);
  const [pendingDrdLineJoint, setPendingDrdLineJoint] = useState<{
    kind: 'requirement' | 'association';
    id: string;
    segIndex: number;
    startX: number;
    startY: number;
    basePts: DiagramPoint[];
    srcShape: PerimeterShape;
    tgtShape: PerimeterShape;
    srcIsAnn?: boolean;
    tgtIsAnn?: boolean;
  } | null>(null);
  const [canvasViewport, setCanvasViewport] = useState<CanvasViewportBox | null>(null);
  const [draggingRuleId, setDraggingRuleId] = useState<string | null>(null);
  const [dragOverRuleId, setDragOverRuleId] = useState<string | null>(null);
  const [editingParam, setEditingParam] = useState<EditingParamTarget>(null);
  const [newDrdNaming, setNewDrdNaming] = useState(false);
  const [newDrdNameInput, setNewDrdNameInput] = useState('');

  const svgRef = useRef<SVGSVGElement>(null);
  const drdScrollRef = useRef<HTMLDivElement>(null);
  const exprTextareaRef = useRef<HTMLTextAreaElement>(null);
  const didDragRef = useRef(false);
  const focusBaselineRef = useRef<Record<string, string>>({});
  const lastHandledCommandIdRef = useRef<number>(0);
  const lastHandledViewReqIdRef = useRef<number>(0);

  useEffect(() => {
    const el = drdScrollRef.current;
    if (!el || viewMode !== 'drd') return;
    const syncVp = () => {
      setCanvasViewport({
        scrollLeft: el.scrollLeft,
        scrollTop: el.scrollTop,
        clientWidth: el.clientWidth,
        clientHeight: el.clientHeight,
      });
    };
    syncVp();
    const ro = new ResizeObserver(syncVp);
    ro.observe(el);
    return () => ro.disconnect();
  }, [viewMode, dmnModel.activeDrdId]);

  useEffect(() => {
    if (!preferredViewRequest || preferredViewRequest.id === lastHandledViewReqIdRef.current) {
      return;
    }
    lastHandledViewReqIdRef.current = preferredViewRequest.id;
    setViewMode(preferredViewRequest.mode);
    if (preferredViewRequest.decisionId) {
      setDrdSelected({ kind: 'decision', id: preferredViewRequest.decisionId });
    } else if (preferredViewRequest.mode === 'drd') {
      const targetDrd = preferredViewRequest.drdId || dmnModel.activeDrdId;
      const firstInDrd = dmnModel.decisions.find(
        (d) => (d.drdId || dmnModel.drds?.[0]?.id || 'drd_main') === targetDrd
      );
      setDrdSelected(firstInDrd ? { kind: 'decision', id: firstInDrd.id } : null);
    }
  }, [preferredViewRequest, dmnModel.activeDrdId, dmnModel.decisions, dmnModel.drds]);

  const { drds, activeDrdId } = useMemo(() => ensureDmnDrds(dmnModel), [dmnModel]);
  const defaultDrdId = drds[0]?.id || 'drd_main';

  const activeDecision = useMemo(
    () =>
      dmnModel.decisions.find((d) => d.id === activeDecisionId) ||
      dmnModel.decisions[0],
    [dmnModel.decisions, activeDecisionId]
  );

  const isActiveExpression = activeDecision?.decisionKind === 'literalExpression';

  const decisionDrawingRefs = useMemo(() => {
    if (!activeDecision) return [];
    return getDrawingReferencesForDecision({
      decision: activeDecision,
      dmnModel,
      processes,
      currentDrdId: activeDrdId,
      currentViewMode: viewMode,
    });
  }, [activeDecision, dmnModel, processes, activeDrdId, viewMode]);

  const handleOpenDrawingReference = (item: DrawingReferenceItem) => {
    if (item.target.type === 'drd') {
      if (item.target.drdId && item.target.drdId !== activeDrdId) {
        onChangeDmnModel({ ...dmnModel, activeDrdId: item.target.drdId });
      }
      onSelectDecision(item.target.decisionId);
      setDrdSelected({ kind: 'decision', id: item.target.decisionId });
      setViewMode('drd');
      return;
    }
    if (item.target.type === 'decisionEditor') {
      onSelectDecision(item.target.decisionId);
      setDrdSelected({ kind: 'decision', id: item.target.decisionId });
      setViewMode('table');
      return;
    }
    if (item.target.type === 'bpmn') {
      onOpenBpmnDrawing?.(
        item.target.processId,
        item.target.subProcessId,
        item.target.elementId
      );
    }
  };

  const drdDecisions = useMemo(
    () => dmnModel.decisions.filter((d) => (d.drdId || defaultDrdId) === activeDrdId),
    [dmnModel.decisions, defaultDrdId, activeDrdId]
  );
  const drdInputData = useMemo(
    () => dmnModel.inputData.filter((i) => (i.drdId || defaultDrdId) === activeDrdId),
    [dmnModel.inputData, defaultDrdId, activeDrdId]
  );
  const drdKnowledgeSources = useMemo(
    () => dmnModel.knowledgeSources.filter((k) => (k.drdId || defaultDrdId) === activeDrdId),
    [dmnModel.knowledgeSources, defaultDrdId, activeDrdId]
  );
  const drdBkms = useMemo(
    () =>
      (dmnModel.businessKnowledgeModels || []).filter(
        (b) => (b.drdId || defaultDrdId) === activeDrdId
      ),
    [dmnModel.businessKnowledgeModels, defaultDrdId, activeDrdId]
  );
  const drdDecisionServices = useMemo(
    () =>
      (dmnModel.decisionServices || []).filter(
        (s) => (s.drdId || defaultDrdId) === activeDrdId
      ),
    [dmnModel.decisionServices, defaultDrdId, activeDrdId]
  );
  const drdAnnotations = useMemo(
    () =>
      (dmnModel.textAnnotations || []).filter(
        (a) => (a.drdId || defaultDrdId) === activeDrdId
      ),
    [dmnModel.textAnnotations, defaultDrdId, activeDrdId]
  );
  const drdVisibleNodeIds = useMemo(() => {
    const ids = new Set<string>();
    drdDecisions.forEach((d) => ids.add(d.id));
    drdInputData.forEach((i) => ids.add(i.id));
    drdKnowledgeSources.forEach((k) => ids.add(k.id));
    drdBkms.forEach((b) => ids.add(b.id));
    drdDecisionServices.forEach((s) => ids.add(s.id));
    drdAnnotations.forEach((a) => ids.add(a.id));
    return ids;
  }, [
    drdDecisions,
    drdInputData,
    drdKnowledgeSources,
    drdBkms,
    drdDecisionServices,
    drdAnnotations,
  ]);
  const drdRequirements = useMemo(
    () =>
      dmnModel.requirements.filter(
        (r) =>
          drdVisibleNodeIds.has(r.sourceId) &&
          drdVisibleNodeIds.has(r.targetDecisionId)
      ),
    [dmnModel.requirements, drdVisibleNodeIds]
  );
  const drdAssociations = useMemo(
    () =>
      (dmnModel.associations || []).filter(
        (a) =>
          drdVisibleNodeIds.has(a.sourceId) &&
          drdVisibleNodeIds.has(a.targetId)
      ),
    [dmnModel.associations, drdVisibleNodeIds]
  );

  const feelExtraIdentifiers = useMemo(() => {
    const list: { name: string; detail?: string }[] = [];
    if (activeDecision) {
      for (const inp of activeDecision.inputs) {
        const name = inp.inputVariable || inp.label;
        if (name) {
          list.push({
            name,
            detail: inp.inputMode === 'expression' ? 'Input expression var' : `Input · ${inp.typeRef}`,
          });
        }
      }
      for (const out of activeDecision.outputs) {
        if (out.name) {
          list.push({ name: out.name, detail: `Output · ${out.typeRef}` });
        }
      }
    }
    for (const dec of dmnModel.decisions) {
      if (dec.resultVariable) {
        list.push({ name: dec.resultVariable, detail: `Decision result (${dec.name})` });
      }
    }
    for (const bkm of dmnModel.businessKnowledgeModels || []) {
      if (bkm.name) {
        list.push({ name: bkm.name, detail: 'BKM function' });
      }
    }
    return list;
  }, [activeDecision, dmnModel.decisions, dmnModel.businessKnowledgeModels]);

  const varByPath = useMemo(
    () => new Map(schemaVariables.map((v) => [v.path, v])),
    [schemaVariables]
  );

  const decisionSuggestions = useMemo(() => {
    if (!activeDecision) {
      return { inputItems: [], outputItems: [] };
    }
    const { suggestedInputs, suggestedOutputs } =
      getDecisionRelatedVariableSuggestions(
        activeDecision,
        dmnModel,
        processes,
        schemaVariables
      );
    return {
      inputItems: suggestedInputs.map((s) => ({
        path: s.path,
        badge: s.sourceLabel,
      })),
      outputItems: suggestedOutputs.map((s) => ({
        path: s.path,
        badge: s.sourceLabel,
      })),
    };
  }, [activeDecision, dmnModel, processes, schemaVariables]);

  const drdSourceSuggestedItems = useMemo(() => {
    if (
      !drdSelected ||
      (drdSelected.kind !== 'inputData' && drdSelected.kind !== 'knowledgeSource')
    ) {
      return [];
    }
    return getDrdSourceRelatedVariableSuggestions(
      drdSelected.kind,
      drdSelected.id,
      dmnModel,
      schemaVariables
    ).map((s) => ({
      path: s.path,
      badge: s.sourceLabel,
    }));
  }, [drdSelected, dmnModel, schemaVariables]);

  useEffect(() => {
    if (viewMode !== 'table' || !activeDecision) return;
    if (activeDecision.decisionKind === 'literalExpression') {
      if (activeDecision.outputs.length === 0) {
        const normalized = ensureDecisionMinimumStructure(activeDecision);
        onChangeDmnModel({
          ...dmnModel,
          decisions: dmnModel.decisions.map((d) =>
            d.id === activeDecision.id ? normalized : d
          ),
        });
      }
      return;
    }
    if (
      activeDecision.inputs.length === 0 ||
      activeDecision.outputs.length === 0 ||
      activeDecision.rules.length === 0
    ) {
      const normalized = ensureDecisionMinimumStructure(activeDecision);
      onChangeDmnModel({
        ...dmnModel,
        decisions: dmnModel.decisions.map((d) =>
          d.id === activeDecision.id ? normalized : d
        ),
      });
    }
  }, [viewMode, activeDecision, dmnModel, onChangeDmnModel]);

  useEffect(() => {
    if (!draggingRuleId) return;
    document.body.classList.add('select-none');
    const handleMouseUp = () => {
      if (activeDecision && dragOverRuleId && draggingRuleId !== dragOverRuleId) {
        const fromIdx = activeDecision.rules.findIndex((r) => r.id === draggingRuleId);
        const toIdx = activeDecision.rules.findIndex((r) => r.id === dragOverRuleId);
        if (fromIdx !== -1 && toIdx !== -1) {
          const nextRules = [...activeDecision.rules];
          const [moved] = nextRules.splice(fromIdx, 1);
          nextRules.splice(toIdx, 0, moved);
          onChangeDmnModel({
            ...dmnModel,
            decisions: dmnModel.decisions.map((d) =>
              d.id === activeDecision.id ? { ...d, rules: nextRules } : d
            ),
          });
        }
      }
      setDraggingRuleId(null);
      setDragOverRuleId(null);
    };
    window.addEventListener('mouseup', handleMouseUp);
    return () => {
      document.body.classList.remove('select-none');
      window.removeEventListener('mouseup', handleMouseUp);
    };
  }, [draggingRuleId, dragOverRuleId, activeDecision, dmnModel, onChangeDmnModel]);

  const feelPreview = useMemo(() => {
    if (!activeDecision || activeDecision.decisionKind !== 'literalExpression') return null;
    const text = (activeDecision.expressionText || '').trim();
    if (!text) return { ok: true as const, empty: true as const, value: undefined };

    const bkmNames = (dmnModel.businessKnowledgeModels || []).flatMap((b) =>
      [b.name, b.key].filter(Boolean)
    );
    const syntaxCheck = validateFeelExpression(text, bkmNames);
    if (!syntaxCheck.valid) {
      return {
        ok: false as const,
        error: syntaxCheck.error || 'Invalid FEEL syntax',
      };
    }

    try {
      const scope: Record<string, unknown> = buildDefaultPayload(schema, databaseSources);
      for (const bkm of dmnModel.businessKnowledgeModels || []) {
        if (!bkm.expressionText?.trim()) continue;
        try {
          const fnVal = evaluateFeelExpression(bkm.expressionText, {});
          if (fnVal && typeof fnVal === 'object' && '__feelFn' in fnVal) {
            if (bkm.name) scope[bkm.name] = fnVal;
            if (bkm.key) scope[bkm.key] = fnVal;
          }
        } catch {
          // Ignore incomplete BKM
        }
      }
      for (const inpNode of dmnModel.inputData) {
        if (inpNode.key && !(inpNode.key in scope)) {
          const firstPath = inpNode.variablePaths[0];
          const resolved = firstPath ? getValueAtPath(scope, firstPath) : undefined;
          const vMeta = firstPath ? varByPath.get(firstPath) : undefined;
          if (resolved !== undefined) {
            scope[inpNode.key] = resolved;
          } else if (vMeta?.defaultValue !== undefined) {
            scope[inpNode.key] = vMeta.defaultValue;
          }
        }
      }
      for (const inp of activeDecision.inputs) {
        if (inp.inputMode === 'expression') {
          const expr = (inp.inputExpression || '').trim();
          const key = inp.inputVariable || inp.label || inp.id;
          if (expr && key) {
            scope[key] = evaluateFeelExpression(expr, scope);
          }
        } else if (inp.inputVariable && !(inp.inputVariable in scope)) {
          const vMeta = varByPath.get(inp.schemaPath);
          const resolved = inp.schemaPath ? getValueAtPath(scope, inp.schemaPath) : undefined;
          if (resolved !== undefined) {
            scope[inp.inputVariable] = resolved;
          } else if (vMeta?.defaultValue !== undefined) {
            scope[inp.inputVariable] = vMeta.defaultValue;
          } else {
            scope[inp.inputVariable] =
              inp.typeRef === 'date'
                ? '2026-01-01'
                : inp.typeRef === 'boolean'
                ? false
                : inp.typeRef === 'string'
                ? ''
                : 0;
          }
        }
      }
      const val = evaluateFeelExpression(text, scope);
      return { ok: true as const, empty: false as const, value: val };
    } catch (err) {
      return {
        ok: true as const,
        empty: false as const,
        value: undefined,
        runtimeNote: err instanceof Error ? err.message : 'Unable to evaluate against default payload',
      };
    }
  }, [activeDecision, dmnModel.businessKnowledgeModels, dmnModel.inputData, schema, databaseSources, varByPath]);

  const updateDecision = (
    decisionId: string,
    updater: (d: DmnDecisionTable) => DmnDecisionTable
  ) => {
    onChangeDmnModel({
      ...dmnModel,
      decisions: dmnModel.decisions.map((d) => (d.id === decisionId ? updater(d) : d)),
    });
  };

  const triggerRenameCheck = (
    kind: 'decisionKey' | 'variablePath',
    oldValue: string,
    newValue: string,
    label: string,
    onRevert: () => void,
    onCommit?: (updateAllRefs: boolean) => void
  ) => {
    if (!oldValue.trim() || !newValue.trim() || oldValue.trim() === newValue.trim()) return;
    if (!onRequestReferenceCheck) {
      onCommit?.(false);
      return;
    }
    onRequestReferenceCheck({
      kind,
      oldValue: oldValue.trim(),
      newValue: newValue.trim(),
      label,
      onRevert,
      onCommit,
    });
  };

  const handleBindInputColumn = (
    colId: string,
    path: string,
    pickedVar?: FlattenedSchemaVariable
  ) => {
    if (!activeDecision) return;
    const variable = pickedVar || varByPath.get(path);
    const nextTypeRef: CamundaTypeRef = variable ? variable.camundaType : 'string';

    const producerDecision = dmnModel.decisions.find(
      (d) => d.id !== activeDecision.id && d.outputs.some((o) => o.schemaPath === path)
    );

    const updatedCol = {
      ...(activeDecision.inputs.find((i) => i.id === colId) || createEmptyInputColumn(1)),
      schemaPath: path,
      label: variable?.friendlyName || path.split('.').pop() || path,
      inputVariable: path.split('.').pop() || path,
      typeRef: nextTypeRef,
      sourceKind: producerDecision
        ? ('dmnOutput' as const)
        : variable?.sourceKind || ('process' as const),
      requiredDecisionId: producerDecision?.id,
    };

    const nextDmnBase: DmnModel = {
      ...dmnModel,
      decisions: dmnModel.decisions.map((d) =>
        d.id === activeDecision.id
          ? {
              ...d,
              inputs: d.inputs.map((inp) => (inp.id === colId ? updatedCol : inp)),
              rules:
                nextTypeRef === 'boolean'
                  ? d.rules.map((r) => ({
                      ...r,
                      inputEntries: {
                        ...r.inputEntries,
                        [colId]: normalizeDmnBooleanCell(r.inputEntries[colId] ?? '', 'boolean'),
                      },
                    }))
                  : d.rules,
            }
          : d
      ),
    };

    const nextVariables =
      pickedVar && !varByPath.has(path) ? [...schemaVariables, pickedVar] : schemaVariables;

    const syncedDmn = syncInputBindingToDrd(
      nextDmnBase,
      activeDecision.id,
      updatedCol,
      nextVariables,
      databaseSources
    );
    onChangeDmnModel(syncedDmn);
  };

  const handleBindOutputColumn = (
    colId: string,
    path: string,
    pickedVar?: FlattenedSchemaVariable,
    schemaOverride?: ProcessSchema
  ) => {
    if (!activeDecision) return;
    const variable = pickedVar || varByPath.get(path);
    const nextTypeRef: CamundaTypeRef = variable ? variable.camundaType : 'string';
    const shortName = path.split('.').pop() || path;

    const updatedDec: DmnDecisionTable = {
      ...activeDecision,
      outputs: activeDecision.outputs.map((out) =>
        out.id === colId
          ? {
              ...out,
              schemaPath: path,
              name: shortName,
              label: variable?.friendlyName || shortName,
              typeRef: nextTypeRef,
              allowedValues: variable?.enumValues,
            }
          : out
      ),
      rules:
        nextTypeRef === 'boolean'
          ? activeDecision.rules.map((r) => ({
              ...r,
              outputEntries: {
                ...r.outputEntries,
                [colId]: normalizeDmnBooleanCell(r.outputEntries[colId] ?? '', 'boolean'),
              },
            }))
          : activeDecision.rules,
    };

    const { schema: nextSchema, decision: syncedDec } = syncDecisionOutputObject(
      schemaOverride ?? schema,
      updatedDec
    );
    onChangeDmnAndSchema(
      {
        ...dmnModel,
        decisions: dmnModel.decisions.map((d) =>
          d.id === activeDecision.id ? syncedDec : d
        ),
      },
      nextSchema
    );
  };

  const addInputColumn = () => {
    if (!activeDecision) return;
    const col = createEmptyInputColumn(activeDecision.inputs.length + 1);
    updateDecision(activeDecision.id, (d) => ({
      ...d,
      inputs: [...d.inputs, col],
      rules: d.rules.map((r) => ({
        ...r,
        inputEntries: { ...r.inputEntries, [col.id]: '' },
      })),
    }));
  };

  const addOutputColumn = () => {
    if (!activeDecision) return;
    const col = createEmptyOutputColumn(activeDecision.outputs.length + 1);
    const nextDec: DmnDecisionTable = {
      ...activeDecision,
      outputs: [...activeDecision.outputs, col],
      rules: activeDecision.rules.map((r) => ({
        ...r,
        outputEntries: { ...r.outputEntries, [col.id]: '' },
      })),
    };
    const { schema: nextSchema, decision: syncedDec } = syncDecisionOutputObject(
      schema,
      nextDec
    );
    onChangeDmnAndSchema(
      {
        ...dmnModel,
        decisions: dmnModel.decisions.map((d) =>
          d.id === activeDecision.id ? syncedDec : d
        ),
      },
      nextSchema
    );
  };

  const addRuleRow = () => {
    if (!activeDecision) return;
    const row = createEmptyRule(activeDecision.inputs, activeDecision.outputs);
    updateDecision(activeDecision.id, (d) => ({
      ...d,
      rules: [...d.rules, row],
    }));
  };

  const duplicateRuleRow = (ruleId: string) => {
    if (!activeDecision) return;
    updateDecision(activeDecision.id, (d) => {
      const idx = d.rules.findIndex((r) => r.id === ruleId);
      if (idx === -1) return d;
      const source = d.rules[idx];
      const copy: DmnRuleRow = {
        id: `rule_${Math.random().toString(36).slice(2, 8)}`,
        inputEntries: { ...source.inputEntries },
        outputEntries: { ...source.outputEntries },
        annotation: source.annotation,
      };
      const nextRules = [...d.rules];
      nextRules.splice(idx + 1, 0, copy);
      return { ...d, rules: nextRules };
    });
  };

  const openEditParamModal = (role: 'input' | 'output', colId: string) => {
    if (!activeDecision) return;
    if (role === 'input') {
      const col = activeDecision.inputs.find((c) => c.id === colId);
      if (!col) return;
      const vMeta = varByPath.get(col.schemaPath);
      const schemaField = col.schemaPath
        ? findFieldInSchema(schema.fields, col.schemaPath)
        : undefined;
      const defaultKey = col.inputVariable || col.schemaPath || '';
      const resolvedFriendlyName = schemaField
        ? schemaField.friendlyName || ''
        : vMeta?.sourceKind === 'database'
        ? vMeta.friendlyName || ''
        : col.label && col.label !== defaultKey
        ? col.label
        : '';
      setEditingParam({
        role: 'input',
        decisionId: activeDecision.id,
        colId,
        oldPath: col.schemaPath,
        isDbReadonlyPath: vMeta?.sourceKind === 'database' && !schemaField,
        draft: {
          friendlyName: resolvedFriendlyName,
          path: col.schemaPath || col.inputVariable || `input${activeDecision.inputs.length}`,
          type:
            schemaField?.type ||
            vMeta?.type ||
            (col.typeRef === 'long' ? 'integer' : (col.typeRef as SchemaField['type'])) ||
            'string',
          enumValues: schemaField?.enumValues || vMeta?.enumValues || [],
          defaultValue:
            vMeta?.defaultValue !== undefined ? String(vMeta.defaultValue) : '',
          required: schemaField?.required ?? true,
          description: schemaField?.description || '',
        },
      });
    } else {
      const col = activeDecision.outputs.find((c) => c.id === colId);
      if (!col) return;
      const vMeta = varByPath.get(col.schemaPath);
      const schemaField = col.schemaPath
        ? findFieldInSchema(schema.fields, col.schemaPath)
        : undefined;
      const defaultKey = col.name || col.schemaPath || '';
      const resolvedFriendlyName = schemaField
        ? schemaField.friendlyName || ''
        : vMeta?.sourceKind === 'database'
        ? vMeta.friendlyName || ''
        : col.label && col.label !== defaultKey && col.label !== 'Result'
        ? col.label
        : '';
      setEditingParam({
        role: 'output',
        decisionId: activeDecision.id,
        colId,
        oldPath: col.schemaPath,
        isDbReadonlyPath: false,
        draft: {
          friendlyName: resolvedFriendlyName,
          path: col.schemaPath || col.name || `output${activeDecision.outputs.length}`,
          type:
            schemaField?.type ||
            (col.allowedValues && col.allowedValues.length > 0 ? 'enum' : undefined) ||
            vMeta?.type ||
            (col.typeRef === 'long' ? 'integer' : (col.typeRef as SchemaField['type'])) ||
            'string',
          enumValues:
            schemaField?.enumValues || col.allowedValues || vMeta?.enumValues || [],
          defaultValue:
            vMeta?.defaultValue !== undefined ? String(vMeta.defaultValue) : '',
          required: schemaField?.required ?? false,
          description: schemaField?.description || '',
        },
      });
    }
  };

  const handleSaveParamProperties = (draft: ParameterPropertiesDraft) => {
    if (!editingParam) return;
    const dec = dmnModel.decisions.find((d) => d.id === editingParam.decisionId);
    if (!dec) {
      setEditingParam(null);
      return;
    }

    const oldPath = editingParam.oldPath;
    const nextPath = draft.path.trim();
    const leaf = nextPath.split('.').pop() || nextPath;
    const camundaType = toCamundaTypeRef(draft.type);

    const existingOldField = oldPath ? findFieldInSchema(schema.fields, oldPath) : undefined;
    const existingNextField = nextPath ? findFieldInSchema(schema.fields, nextPath) : undefined;
    const oldParent = oldPath.includes('.') ? oldPath.slice(0, oldPath.lastIndexOf('.')) : '';
    const nextParent = nextPath.includes('.') ? nextPath.slice(0, nextPath.lastIndexOf('.')) : '';

    let nextSchema = schema;
    if (existingOldField && (oldPath === nextPath || (oldParent === nextParent && !existingNextField))) {
      nextSchema = {
        ...schema,
        fields: updateFieldByPath(schema.fields, oldPath, (f) => ({
          ...f,
          name: oldPath !== nextPath ? leaf : f.name,
          friendlyName: draft.friendlyName,
          type: draft.type,
          enumValues: draft.type === 'enum' ? draft.enumValues : undefined,
          defaultValue: draft.defaultValue || undefined,
          required: draft.required,
          description: draft.description || undefined,
          inferred: false,
        })),
      };
    } else if (!editingParam.isDbReadonlyPath) {
      let baseSchema = schema;
      if (
        existingOldField &&
        oldPath &&
        oldPath !== nextPath &&
        existingOldField.sourceKind === 'dmnOutput' &&
        existingOldField.sourceRef === dec.id &&
        !existingOldField.generatedOutput
      ) {
        baseSchema = {
          ...schema,
          fields: removeFieldByPath(schema.fields, oldPath),
        };
      }
      if (existingNextField) {
        nextSchema = {
          ...baseSchema,
          fields: updateFieldByPath(baseSchema.fields, nextPath, (f) => ({
            ...f,
            friendlyName: draft.friendlyName,
            type: draft.type,
            enumValues: draft.type === 'enum' ? draft.enumValues : undefined,
            defaultValue: draft.defaultValue || undefined,
            required: draft.required,
            description: draft.description || undefined,
            inferred: false,
          })),
        };
      } else {
        nextSchema = addVariableToSchema(baseSchema, nextPath, {
          friendlyName: draft.friendlyName,
          type: draft.type,
          sourceKind: editingParam.role === 'output' ? 'dmnOutput' : 'process',
          sourceRef: editingParam.role === 'output' ? dec.id : undefined,
          enumValues: draft.type === 'enum' ? draft.enumValues : undefined,
          defaultValue: draft.defaultValue || undefined,
          required: draft.required,
          description: draft.description || undefined,
        });
      }
    }

    let updatedDec: DmnDecisionTable;
    if (editingParam.role === 'input') {
      updatedDec = {
        ...dec,
        inputs: dec.inputs.map((inp) =>
          inp.id === editingParam.colId
            ? {
                ...inp,
                label: draft.friendlyName.trim() || leaf,
                schemaPath: nextPath,
                inputVariable: leaf,
                typeRef: camundaType,
              }
            : inp
        ),
        rules:
          camundaType === 'boolean'
            ? dec.rules.map((r) => ({
                ...r,
                inputEntries: {
                  ...r.inputEntries,
                  [editingParam.colId]: normalizeDmnBooleanCell(
                    r.inputEntries[editingParam.colId] ?? '',
                    'boolean'
                  ),
                },
              }))
            : dec.rules,
      };
    } else {
      updatedDec = {
        ...dec,
        outputs: dec.outputs.map((out) =>
          out.id === editingParam.colId
            ? {
                ...out,
                label: draft.friendlyName.trim() || leaf,
                name: leaf,
                schemaPath: nextPath,
                typeRef: camundaType,
                allowedValues: draft.type === 'enum' ? draft.enumValues : undefined,
              }
            : out
        ),
        resultVariable:
          dec.outputs.length <= 1 ? nextPath : dec.resultVariable,
        rules:
          camundaType === 'boolean'
            ? dec.rules.map((r) => ({
                ...r,
                outputEntries: {
                  ...r.outputEntries,
                  [editingParam.colId]: normalizeDmnBooleanCell(
                    r.outputEntries[editingParam.colId] ?? '',
                    'boolean'
                  ),
                },
              }))
            : dec.rules,
      };
    }

    let nextDmn: DmnModel = {
      ...dmnModel,
      decisions: dmnModel.decisions.map((d) => (d.id === dec.id ? updatedDec : d)),
    };

    if (editingParam.role === 'input') {
      const boundCol = updatedDec.inputs.find((c) => c.id === editingParam.colId);
      if (boundCol) {
        nextDmn = syncInputBindingToDrd(
          nextDmn,
          dec.id,
          boundCol,
          schemaVariables,
          databaseSources
        );
      }
    }

    onChangeDmnAndSchema(nextDmn, nextSchema);
    setEditingParam(null);

    if (nextPath && onSyncVariableFriendlyName) {
      onSyncVariableFriendlyName(nextPath, draft.friendlyName.trim());
    }

    if (oldPath && oldPath !== nextPath && onRequestReferenceCheck) {
      onRequestReferenceCheck({
        kind: 'variablePath',
        oldValue: oldPath,
        newValue: nextPath,
        label: draft.friendlyName,
        onRevert: () => {},
      });
    }
  };

  const insertTokenIntoExpression = (token: string) => {
    if (!token) return;
    if (viewMode === 'drd' && selectedBkm) {
      const current = selectedBkm.expressionText || '';
      onChangeDmnModel({
        ...dmnModel,
        businessKnowledgeModels: (dmnModel.businessKnowledgeModels || []).map((b) =>
          b.id === selectedBkm.id
            ? { ...b, expressionText: current ? `${current} ${token}` : token }
            : b
        ),
      });
      return;
    }
    if (!activeDecision) return;
    const el = exprTextareaRef.current;
    const current = activeDecision.expressionText || '';
    if (!el) {
      updateDecision(activeDecision.id, (d) => ({
        ...d,
        expressionText: current ? `${current} ${token}` : token,
      }));
      return;
    }
    const start = el.selectionStart ?? current.length;
    const end = el.selectionEnd ?? current.length;
    const before = current.slice(0, start);
    const after = current.slice(end);
    const nextText = `${before}${token}${after}`;
    updateDecision(activeDecision.id, (d) => ({
      ...d,
      expressionText: nextText,
    }));
    requestAnimationFrame(() => {
      el.focus();
      const cursor = start + token.length;
      el.setSelectionRange(cursor, cursor);
    });
  };

  // DRD helpers
  const getDrdViewportCenterPosition = (
    boxW: number,
    boxH: number
  ): { x: number; y: number } => {
    const container = drdScrollRef.current;
    const rawCenterX =
      container && container.clientWidth > 0
        ? container.scrollLeft + container.clientWidth / 2
        : 420;
    const rawCenterY =
      container && container.clientHeight > 0
        ? container.scrollTop + container.clientHeight / 2
        : 240;

    let x = Math.max(20, Math.round(rawCenterX - boxW / 2));
    let y = Math.max(20, Math.round(rawCenterY - boxH / 2));

    const occupied = [
      ...drdDecisions,
      ...drdInputData,
      ...drdKnowledgeSources,
      ...drdBkms,
    ];
    let guard = 0;
    while (
      guard < 12 &&
      occupied.some((item) => Math.abs(item.x - x) < 16 && Math.abs(item.y - y) < 16)
    ) {
      x += DRD_GRID;
      y += DRD_GRID;
      guard++;
    }
    return snapDrdCenterToGrid(x, y, boxW, boxH);
  };

  const addDecisionOrExpressionOnDrd = (
    kind: DmnDecisionKind,
    dropCenter?: { x: number; y: number }
  ) => {
    const pos = dropCenter
      ? snapDrdCenterToGrid(dropCenter.x - 102, dropCenter.y - 43, 204, 86)
      : getDrdViewportCenterPosition(204, 86);
    const newDec = createDecisionItem({
      existingDecisions: dmnModel.decisions,
      kind,
      drdId: activeDrdId,
      x: pos.x,
      y: pos.y,
    });
    const { schema: nextSchema, decision: syncedDec } = syncDecisionOutputObject(
      schema,
      newDec
    );
    onChangeDmnAndSchema(
      {
        ...dmnModel,
        drds,
        activeDrdId,
        decisions: [...dmnModel.decisions, syncedDec],
      },
      nextSchema
    );
    onSelectDecision(syncedDec.id);
    setDrdSelected({ kind: 'decision', id: syncedDec.id });
  };

  const handleCreateNewDrd = () => {
    const cleanName =
      newDrdNameInput.trim() || `DRD Diagram ${drds.length + 1}`;
    const newId = `drd_${Math.random().toString(36).slice(2, 8)}`;
    onChangeDmnModel({
      ...dmnModel,
      drds: [...drds, { id: newId, name: cleanName }],
      activeDrdId: newId,
    });
    setNewDrdNaming(false);
    setNewDrdNameInput('');
    setDrdSelected(null);
  };

  const addDrdInputData = (dropCenter?: { x: number; y: number }) => {
    const id = `ind_${Math.random().toString(36).slice(2, 7)}`;
    const pos = dropCenter
      ? snapDrdCenterToGrid(dropCenter.x - 78, dropCenter.y - 26, 156, 52)
      : getDrdViewportCenterPosition(156, 52);
    const next: DmnInputData = {
      id,
      key: `InputData_${dmnModel.inputData.length + 1}`,
      name: `Input Data ${dmnModel.inputData.length + 1}`,
      drdId: activeDrdId,
      variablePaths: [],
      x: pos.x,
      y: pos.y,
    };
    onChangeDmnModel({
      ...dmnModel,
      drds,
      activeDrdId,
      inputData: [...dmnModel.inputData, next],
    });
    setDrdSelected({ kind: 'inputData', id });
    setDrdSelectedItems([{ kind: 'inputData', id }]);
  };

  const addDrdKnowledgeSource = (dropCenter?: { x: number; y: number }) => {
    const id = `ks_${Math.random().toString(36).slice(2, 7)}`;
    const pos = dropCenter
      ? snapDrdCenterToGrid(dropCenter.x - 86, dropCenter.y - 32, 172, 64)
      : getDrdViewportCenterPosition(172, 64);
    const next: DmnKnowledgeSource = {
      id,
      key: `KnowledgeSource_${dmnModel.knowledgeSources.length + 1}`,
      name: `Policy / DB Source ${dmnModel.knowledgeSources.length + 1}`,
      drdId: activeDrdId,
      sourceType: 'policy',
      referencedPaths: [],
      x: pos.x,
      y: pos.y,
    };
    onChangeDmnModel({
      ...dmnModel,
      drds,
      activeDrdId,
      knowledgeSources: [...dmnModel.knowledgeSources, next],
    });
    setDrdSelected({ kind: 'knowledgeSource', id });
  };

  useEffect(() => {
    if (!pendingAddCommand || pendingAddCommand.id === lastHandledCommandIdRef.current) {
      return;
    }
    lastHandledCommandIdRef.current = pendingAddCommand.id;
    onConsumeAddCommand?.();
    setViewMode('drd');
    if (pendingAddCommand.kind === 'decisionTable' || pendingAddCommand.kind === 'literalExpression') {
      addDecisionOrExpressionOnDrd(pendingAddCommand.kind);
    } else if (pendingAddCommand.kind === 'inputData') {
      addDrdInputData();
    } else if (pendingAddCommand.kind === 'knowledgeSource') {
      addDrdKnowledgeSource();
    }
  });

  const handleDrdDragOver = (e: React.DragEvent<HTMLDivElement>) => {
    const payload =
      getActiveModelerDragPayload() || readModelerDragPayload(e.dataTransfer);
    if (!payload) return;
    if (payload.kind === 'newDrdItem') {
      e.preventDefault();
      e.dataTransfer.dropEffect = 'copy';
      setDrdDropHint(`Drop to place ${payload.itemKind}`);
    } else if (payload.kind === 'existingDecision') {
      e.preventDefault();
      e.dataTransfer.dropEffect = 'move';
      setDrdDropHint(`Drop "${payload.name}" onto DRD`);
    } else if (
      payload.kind === 'newBpmnNode' &&
      (payload.nodeType === 'businessRuleTask' ||
        payload.nodeType === 'expressionTask' ||
        payload.nodeType === 'task')
    ) {
      e.preventDefault();
      e.dataTransfer.dropEffect = 'copy';
      setDrdDropHint(
        payload.nodeType === 'expressionTask'
          ? 'Drop to add FEEL Expression'
          : 'Drop to add DMN Decision Table'
      );
    }
  };

  const handleDrdDrop = (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setDrdDropHint(null);
    const payload =
      readModelerDragPayload(e.dataTransfer) || getActiveModelerDragPayload();
    clearModelerDrag();
    if (!payload) return;
    const rect = svgRef.current?.getBoundingClientRect();
    const dropPos = rect
      ? {
          x: Math.max(40, Math.round(e.clientX - rect.left)),
          y: Math.max(40, Math.round(e.clientY - rect.top)),
        }
      : undefined;

    if (payload.kind === 'newDrdItem') {
      if (payload.itemKind === 'decisionTable' || payload.itemKind === 'literalExpression') {
        addDecisionOrExpressionOnDrd(payload.itemKind, dropPos);
      } else if (payload.itemKind === 'inputData') {
        addDrdInputData(dropPos);
      } else if (payload.itemKind === 'knowledgeSource') {
        addDrdKnowledgeSource(dropPos);
      }
      return;
    }

    if (payload.kind === 'existingDecision') {
      const targetDec = dmnModel.decisions.find(
        (d) => d.id === payload.decisionId || d.decisionKey === payload.decisionKey
      );
      if (!targetDec) return;
      const dim = getDrdDimensions('decision', targetDec);
      const placedPos = dropPos
        ? snapDrdCenterToGrid(dropPos.x - dim.w / 2, dropPos.y - dim.h / 2, dim.w, dim.h)
        : getDrdViewportCenterPosition(dim.w, dim.h);
      onChangeDmnModel({
        ...dmnModel,
        drds,
        activeDrdId,
        decisions: dmnModel.decisions.map((d) =>
          d.id === targetDec.id
            ? { ...d, drdId: activeDrdId, x: placedPos.x, y: placedPos.y }
            : d
        ),
        requirements: dmnModel.requirements.map((r) =>
          r.sourceId === targetDec.id || r.targetDecisionId === targetDec.id
            ? { ...r, waypoints: undefined, ...(r.targetDecisionId === targetDec.id ? { drdId: activeDrdId } : {}) }
            : r
        ),
        associations: (dmnModel.associations || []).map((a) =>
          a.sourceId === targetDec.id || a.targetId === targetDec.id
            ? { ...a, waypoints: undefined }
            : a
        ),
      });
      onSelectDecision(targetDec.id);
      setDrdSelected({ kind: 'decision', id: targetDec.id });
      setDrdSelectedItems([{ kind: 'decision', id: targetDec.id }]);
      return;
    }

    if (
      payload.kind === 'newBpmnNode' &&
      (payload.nodeType === 'businessRuleTask' ||
        payload.nodeType === 'expressionTask' ||
        payload.nodeType === 'task')
    ) {
      addDecisionOrExpressionOnDrd(
        payload.nodeType === 'expressionTask' ? 'literalExpression' : 'decisionTable',
        dropPos
      );
    }
  };

  const commitDrdDecisionRename = (dec: DmnDecisionTable, nextName: string) => {
    const trimmed = nextName.trim() || dec.name;
    if (onRenameLinkedDecision) {
      onRenameLinkedDecision(dec.id, trimmed);
    } else {
      updateDecision(dec.id, (d) => ({ ...d, name: trimmed }));
    }
  };

  const handleDeleteDrdSelectedItems = () => {
    if (drdSelectedItems.length === 0) return;
    const decRemoveIds = new Set(
      drdSelectedItems.filter((s) => s.kind === 'decision').map((s) => s.id)
    );
    const remainingDecisions = dmnModel.decisions.filter((d) => !decRemoveIds.has(d.id));
    // Always retain at least one decision
    if (remainingDecisions.length === 0 && dmnModel.decisions.length > 0) {
      decRemoveIds.delete(dmnModel.decisions[0].id);
    }
    const finalDecisions = dmnModel.decisions.filter((d) => !decRemoveIds.has(d.id));
    const removedIds = new Set(
      drdSelectedItems
        .filter((s) => s.kind !== 'decision' || decRemoveIds.has(s.id))
        .map((s) => s.id)
    );
    if (removedIds.size === 0) return;

    let nextSchema = schema;
    decRemoveIds.forEach((decId) => {
      nextSchema = removeDecisionOutputObject(nextSchema, decId);
    });

    const nextDmn: DmnModel = {
      ...dmnModel,
      decisions: finalDecisions,
      inputData: dmnModel.inputData.filter((i) => !removedIds.has(i.id)),
      knowledgeSources: dmnModel.knowledgeSources.filter((k) => !removedIds.has(k.id)),
      businessKnowledgeModels: (dmnModel.businessKnowledgeModels || []).filter(
        (b) => !removedIds.has(b.id)
      ),
      decisionServices: (dmnModel.decisionServices || []).filter((s) => !removedIds.has(s.id)),
      textAnnotations: (dmnModel.textAnnotations || []).filter((a) => !removedIds.has(a.id)),
      requirements: dmnModel.requirements.filter(
        (r) => !removedIds.has(r.sourceId) && !removedIds.has(r.targetDecisionId)
      ),
      associations: (dmnModel.associations || []).filter(
        (a) => !removedIds.has(a.sourceId) && !removedIds.has(a.targetId)
      ),
    };
    onChangeDmnAndSchema(nextDmn, nextSchema);
    setDrdSelectedItems([]);
    setDrdSelected(finalDecisions[0] ? { kind: 'decision', id: finalDecisions[0].id } : null);
    if (decRemoveIds.has(activeDecisionId) && finalDecisions[0]) {
      onSelectDecision(finalDecisions[0].id);
    }
  };

  useEffect(() => {
    if (viewMode !== 'drd') return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Delete' && e.key !== 'Backspace') return;
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable)
      ) {
        return;
      }
      if (drdSelectedItems.length > 0) {
        e.preventDefault();
        handleDeleteDrdSelectedItems();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  });

  const handleDrdNodeClick = (
    kind: DrdNodeKind,
    id: string,
    e?: React.MouseEvent
  ) => {
    if (connectingFrom) {
      if (connectingFrom.id !== id) {
        const nextDmn = connectDrdNodesAndSyncInputs(
          dmnModel,
          connectingFrom.kind,
          connectingFrom.id,
          id,
          schemaVariables,
          databaseSources
        );
        const createdEdge =
          nextDmn.requirements.find(
            (r) => r.sourceId === connectingFrom.id && r.targetDecisionId === id
          ) || nextDmn.requirements[nextDmn.requirements.length - 1];
        onChangeDmnModel(nextDmn);
        if (kind === 'decision') {
          onSelectDecision(id);
        }
        if (createdEdge) {
          setDrdSelected({ kind: 'requirement', id: createdEdge.id });
          setDrdSelectedItems([]);
        } else {
          setDrdSelected({ kind, id });
          setDrdSelectedItems([{ kind, id }]);
        }
      }
      setConnectingFrom(null);
      return;
    }

    if (e && (e.shiftKey || e.ctrlKey || e.metaKey)) {
      setDrdSelectedItems((prev) => {
        const exists = prev.some((item) => item.kind === kind && item.id === id);
        if (exists) {
          const next = prev.filter((item) => !(item.kind === kind && item.id === id));
          setDrdSelected(next[next.length - 1] ?? null);
          return next;
        }
        setDrdSelected({ kind, id });
        return [...prev, { kind, id }];
      });
      if (kind === 'decision') onSelectDecision(id);
      return;
    }

    setDrdSelected({ kind, id });
    setDrdSelectedItems([{ kind, id }]);
    if (kind === 'decision') {
      onSelectDecision(id);
    }
  };

  const buildDrdGroupStartMap = (
    primaryKind: DrdNodeKind | 'annotation',
    primaryId: string,
    primaryX: number,
    primaryY: number
  ): Record<string, { x: number; y: number }> => {
    const map: Record<string, { x: number; y: number }> = {
      [`${primaryKind}:${primaryId}`]: { x: primaryX, y: primaryY },
    };
    const isPrimarySelected = drdSelectedItems.some(
      (s) => s.kind === primaryKind && s.id === primaryId
    );
    if (!isPrimarySelected || drdSelectedItems.length <= 1) {
      return map;
    }
    for (const s of drdSelectedItems) {
      const key = `${s.kind}:${s.id}`;
      if (s.kind === 'decision') {
        const item = dmnModel.decisions.find((d) => d.id === s.id);
        if (item) map[key] = { x: item.x, y: item.y };
      } else if (s.kind === 'inputData') {
        const item = dmnModel.inputData.find((i) => i.id === s.id);
        if (item) map[key] = { x: item.x, y: item.y };
      } else if (s.kind === 'knowledgeSource') {
        const item = dmnModel.knowledgeSources.find((k) => k.id === s.id);
        if (item) map[key] = { x: item.x, y: item.y };
      } else if (s.kind === 'bkm') {
        const item = (dmnModel.businessKnowledgeModels || []).find((b) => b.id === s.id);
        if (item) map[key] = { x: item.x, y: item.y };
      } else if (s.kind === 'decisionService') {
        const item = (dmnModel.decisionServices || []).find((ds) => ds.id === s.id);
        if (item) map[key] = { x: item.x, y: item.y };
      } else if (s.kind === 'annotation') {
        const item = (dmnModel.textAnnotations || []).find((a) => a.id === s.id);
        if (item) map[key] = { x: item.x, y: item.y };
      }
    }
    return map;
  };

  const getDrdDimensions = (kind: DrdNodeKind, item: { width?: number; height?: number }) => {
    if (kind === 'decision') {
      return { w: item.width && item.width > 0 ? item.width : 204, h: item.height && item.height > 0 ? item.height : 86 };
    }
    if (kind === 'inputData') {
      return { w: item.width && item.width > 0 ? item.width : 156, h: item.height && item.height > 0 ? item.height : 52 };
    }
    if (kind === 'knowledgeSource') {
      return { w: item.width && item.width > 0 ? item.width : 172, h: item.height && item.height > 0 ? item.height : 64 };
    }
    if (kind === 'bkm') {
      return { w: item.width && item.width > 0 ? item.width : 170, h: item.height && item.height > 0 ? item.height : 68 };
    }
    return { w: item.width && item.width > 0 ? item.width : 280, h: item.height && item.height > 0 ? item.height : 200 };
  };

  const resolveDrdKindById = (id: string): DrdNodeKind | 'annotation' | null => {
    if (dmnModel.decisions.some((d) => d.id === id)) return 'decision';
    if (dmnModel.inputData.some((i) => i.id === id)) return 'inputData';
    if (dmnModel.knowledgeSources.some((k) => k.id === id)) return 'knowledgeSource';
    if ((dmnModel.businessKnowledgeModels || []).some((b) => b.id === id)) return 'bkm';
    if ((dmnModel.decisionServices || []).some((s) => s.id === id)) return 'decisionService';
    if ((dmnModel.textAnnotations || []).some((a) => a.id === id)) return 'annotation';
    return null;
  };

  const buildDrdShapeForModel = (
    model: DmnModel,
    kind: DrdNodeKind | 'annotation',
    id: string
  ): { shape: PerimeterShape; center: DiagramPoint; isTextAnn?: boolean } | null => {
    if (kind === 'decision') {
      const d = model.decisions.find((item) => item.id === id);
      if (!d) return null;
      const { w, h } = getDrdDimensions('decision', d);
      return {
        shape: { x: d.x, y: d.y, w, h, shape: 'rect', cornerRadius: 6 },
        center: { x: d.x + w / 2, y: d.y + h / 2 },
      };
    }
    if (kind === 'inputData') {
      const i = model.inputData.find((item) => item.id === id);
      if (!i) return null;
      const { w, h } = getDrdDimensions('inputData', i);
      return {
        shape: { x: i.x, y: i.y, w, h, shape: 'rect', cornerRadius: h / 2 },
        center: { x: i.x + w / 2, y: i.y + h / 2 },
      };
    }
    if (kind === 'knowledgeSource') {
      const k = model.knowledgeSources.find((item) => item.id === id);
      if (!k) return null;
      const { w, h } = getDrdDimensions('knowledgeSource', k);
      return {
        shape: { x: k.x, y: k.y, w, h, shape: 'rect', cornerRadius: 0, bottomOffset: 7 },
        center: { x: k.x + w / 2, y: k.y + h / 2 },
      };
    }
    if (kind === 'bkm') {
      const b = (model.businessKnowledgeModels || []).find((item) => item.id === id);
      if (!b) return null;
      const { w, h } = getDrdDimensions('bkm', b);
      return {
        shape: { x: b.x, y: b.y, w, h, shape: 'rect', chamferCut: 12 },
        center: { x: b.x + w / 2, y: b.y + h / 2 },
      };
    }
    if (kind === 'decisionService') {
      const s = (model.decisionServices || []).find((item) => item.id === id);
      if (!s) return null;
      const { w, h } = getDrdDimensions('decisionService', s);
      return {
        shape: { x: s.x, y: s.y, w, h, shape: 'rect', cornerRadius: 10 },
        center: { x: s.x + w / 2, y: s.y + h / 2 },
      };
    }
    const a = (model.textAnnotations || []).find((item) => item.id === id);
    if (!a) return null;
    const w = a.width || 160;
    const h = a.height || 50;
    return {
      shape: { x: a.x, y: a.y, w, h, shape: 'rect', cornerRadius: 0 },
      center: { x: a.x + w / 2, y: a.y + h / 2 },
      isTextAnn: true,
    };
  };

  const resolveDrdShapeInModelAny = (model: DmnModel, id: string) =>
    buildDrdShapeForModel(model, 'decision', id) ||
    buildDrdShapeForModel(model, 'inputData', id) ||
    buildDrdShapeForModel(model, 'knowledgeSource', id) ||
    buildDrdShapeForModel(model, 'bkm', id) ||
    buildDrdShapeForModel(model, 'decisionService', id) ||
    buildDrdShapeForModel(model, 'annotation', id);

  const computeDrdAssocPts = (assoc: { sourceId: string; targetId: string; waypoints?: DiagramPoint[] }): DiagramPoint[] | null => {
    const sInfo = resolveDrdShapeInModelAny(dmnModel, assoc.sourceId);
    const tInfo = resolveDrdShapeInModelAny(dmnModel, assoc.targetId);
    let pts =
      assoc.waypoints && assoc.waypoints.length >= 2
        ? assoc.waypoints.map((p) => ({ ...p }))
        : null;
    if (!pts) {
      if (!sInfo || !tInfo) return null;
      const tTarget = sInfo.isTextAnn
        ? {
            x: sInfo.center.x < tInfo.center.x ? sInfo.shape.x + sInfo.shape.w : sInfo.shape.x,
            y: sInfo.center.y,
          }
        : sInfo.center;
      const sTarget = tInfo.isTextAnn
        ? {
            x: tInfo.center.x < sInfo.center.x ? tInfo.shape.x + tInfo.shape.w : tInfo.shape.x,
            y: tInfo.center.y,
          }
        : tInfo.center;
      const p1 = sInfo.isTextAnn
        ? tTarget
        : intersectRayWithShapePerimeter(sInfo.shape, sTarget);
      const p2 = tInfo.isTextAnn
        ? sTarget
        : intersectRayWithShapePerimeter(tInfo.shape, tTarget);
      pts = [p1, p2];
    } else if (sInfo && tInfo && pts.length >= 2) {
      const first = pts[0];
      const last = pts[pts.length - 1];
      if (
        !sInfo.isTextAnn &&
        Math.hypot(first.x - sInfo.center.x, first.y - sInfo.center.y) <= 2
      ) {
        pts[0] = intersectRayWithShapePerimeter(sInfo.shape, pts[1]);
      }
      if (
        !tInfo.isTextAnn &&
        Math.hypot(last.x - tInfo.center.x, last.y - tInfo.center.y) <= 2
      ) {
        pts[pts.length - 1] = intersectRayWithShapePerimeter(
          tInfo.shape,
          pts[pts.length - 2]
        );
      }
    }
    return pts;
  };

  const snapshotDrdRoutes = (groupStart: Record<string, { x: number; y: number }>) => {
    const touchedIds = new Set(Object.keys(groupStart).map((k) => k.split(':')[1] || ''));
    const reqStartRoutes: Record<string, DiagramPoint[]> = {};
    for (const r of dmnModel.requirements) {
      if (!touchedIds.has(r.sourceId) && !touchedIds.has(r.targetDecisionId)) continue;
      if (r.waypoints && r.waypoints.length >= 2) {
        reqStartRoutes[r.id] = r.waypoints.map((p) => ({ ...p }));
      } else {
        const s = resolveDrdShapeInModelAny(dmnModel, r.sourceId);
        const t = resolveDrdShapeInModelAny(dmnModel, r.targetDecisionId);
        if (s && t) {
          reqStartRoutes[r.id] = [
            intersectRayWithShapePerimeter(s.shape, t.center),
            intersectRayWithShapePerimeter(t.shape, s.center),
          ];
        }
      }
    }
    const assocStartRoutes: Record<string, DiagramPoint[]> = {};
    for (const a of dmnModel.associations || []) {
      if (!touchedIds.has(a.sourceId) && !touchedIds.has(a.targetId)) continue;
      const pts = computeDrdAssocPts(a);
      if (pts && pts.length >= 2) {
        assocStartRoutes[a.id] = pts.map((p) => ({ ...p }));
      }
    }
    return { reqStartRoutes, assocStartRoutes };
  };

  const rebaseDrdEdgeWaypoints = (
    basePts: DiagramPoint[] | undefined,
    srcMoved: boolean,
    tgtMoved: boolean,
    dx: number,
    dy: number,
    srcId: string,
    tgtId: string,
    nextModel: DmnModel,
    arrowTipOffset = false
  ): DiagramPoint[] | undefined => {
    if (!basePts || basePts.length < 2) return undefined;
    if (srcMoved && tgtMoved) {
      return basePts.map((p) => ({ x: p.x + dx, y: p.y + dy }));
    }
    const sInfo = resolveDrdShapeInModelAny(nextModel, srcId);
    const tInfo = resolveDrdShapeInModelAny(nextModel, tgtId);
    if (!sInfo || !tInfo) return basePts.map((p) => ({ ...p }));

    const next = basePts.map((p) => ({ ...p }));
    if (srcMoved) {
      const ref = next.length === 2
        ? (tInfo.isTextAnn
            ? { x: tInfo.center.x < sInfo.center.x ? tInfo.shape.x + tInfo.shape.w : tInfo.shape.x, y: tInfo.center.y }
            : tInfo.center)
        : next[1];
      next[0] = sInfo.isTextAnn
        ? { x: sInfo.center.x < ref.x ? sInfo.shape.x + sInfo.shape.w : sInfo.shape.x, y: sInfo.center.y }
        : intersectRayWithShapePerimeter(sInfo.shape, ref);
    }
    if (tgtMoved) {
      const last = next.length - 1;
      const ref = next.length === 2
        ? (sInfo.isTextAnn
            ? { x: sInfo.center.x < tInfo.center.x ? sInfo.shape.x + sInfo.shape.w : sInfo.shape.x, y: sInfo.center.y }
            : sInfo.center)
        : next[last - 1];
      let endPt = tInfo.isTextAnn
        ? { x: tInfo.center.x < ref.x ? tInfo.shape.x + tInfo.shape.w : tInfo.shape.x, y: tInfo.center.y }
        : intersectRayWithShapePerimeter(tInfo.shape, ref);
      if (arrowTipOffset && !tInfo.isTextAnn) {
        const vx = ref.x - endPt.x;
        const vy = ref.y - endPt.y;
        const vLen = Math.hypot(vx, vy);
        if (vLen > 1) {
          endPt = { x: endPt.x + (vx / vLen) * 1.5, y: endPt.y + (vy / vLen) * 1.5 };
        }
      }
      next[last] = endPt;
    }
    return next;
  };

  const addDrdTextAnnotationAttachedTo = (
    target: { id: string; x: number; y: number; w: number; h: number }
  ) => {
    const annId = `dmn_ann_${Math.random().toString(36).slice(2, 8)}`;
    const existingKeys = [
      ...(dmnModel.textAnnotations || []).map((a) => a.key),
      ...(dmnModel.associations || []).map((a) => a.key || ''),
    ].filter(Boolean);
    const annKey = generatePrefixedId('TextAnnotation', 'Note', existingKeys);
    const assocId = `dmn_assoc_${Math.random().toString(36).slice(2, 8)}`;
    const assocKey = generatePrefixedId('Association', 'Association', [...existingKeys, annKey]);
    onChangeDmnModel({
      ...dmnModel,
      textAnnotations: [
        ...(dmnModel.textAnnotations || []),
        {
          id: annId,
          key: annKey,
          drdId: activeDrdId,
          text: 'Annotation note...',
          x: Math.max(12, target.x + target.w + 36),
          y: Math.max(12, target.y - 46),
          width: 160,
          height: 54,
        },
      ],
      associations: [
        ...(dmnModel.associations || []),
        {
          id: assocId,
          key: assocKey,
          drdId: activeDrdId,
          sourceId: target.id,
          targetId: annId,
        },
      ],
    });
    setDrdSelected({ kind: 'annotation', id: annId });
    setDrdSelectedItems([{ kind: 'annotation', id: annId }]);
  };

  const findDrdDropTargetForEnd = (
    x: number,
    y: number,
    edgeKind: 'requirement' | 'association'
  ): { kind: DrdNodeKind | 'annotation'; id: string; x: number; y: number; w: number; h: number } | null => {
    const pad = 10;
    for (const d of drdDecisions) {
      const dim = getDrdDimensions('decision', d);
      if (x >= d.x - pad && x <= d.x + dim.w + pad && y >= d.y - pad && y <= d.y + dim.h + pad) {
        return { kind: 'decision', id: d.id, x: d.x, y: d.y, w: dim.w, h: dim.h };
      }
    }
    for (const i of drdInputData) {
      const dim = getDrdDimensions('inputData', i);
      if (x >= i.x - pad && x <= i.x + dim.w + pad && y >= i.y - pad && y <= i.y + dim.h + pad) {
        return { kind: 'inputData', id: i.id, x: i.x, y: i.y, w: dim.w, h: dim.h };
      }
    }
    for (const k of drdKnowledgeSources) {
      const dim = getDrdDimensions('knowledgeSource', k);
      if (x >= k.x - pad && x <= k.x + dim.w + pad && y >= k.y - pad && y <= k.y + dim.h + pad) {
        return { kind: 'knowledgeSource', id: k.id, x: k.x, y: k.y, w: dim.w, h: dim.h };
      }
    }
    for (const b of drdBkms) {
      const dim = getDrdDimensions('bkm', b);
      if (x >= b.x - pad && x <= b.x + dim.w + pad && y >= b.y - pad && y <= b.y + dim.h + pad) {
        return { kind: 'bkm', id: b.id, x: b.x, y: b.y, w: dim.w, h: dim.h };
      }
    }
    if (edgeKind === 'association') {
      for (const a of drdAnnotations) {
        const w = a.width || 160;
        const h = a.height || 50;
        if (x >= a.x - pad && x <= a.x + w + pad && y >= a.y - pad && y <= a.y + h + pad) {
          return { kind: 'annotation', id: a.id, x: a.x, y: a.y, w, h };
        }
      }
    }
    for (const s of drdDecisionServices) {
      const dim = getDrdDimensions('decisionService', s);
      if (x >= s.x && x <= s.x + dim.w && y >= s.y && y <= s.y + dim.h) {
        return { kind: 'decisionService', id: s.id, x: s.x, y: s.y, w: dim.w, h: dim.h };
      }
    }
    return null;
  };

  const handleSvgMouseMove = (e: React.MouseEvent<SVGSVGElement>) => {
    if (!svgRef.current) return;
    const rect = svgRef.current.getBoundingClientRect();
    if (marquee) {
      const curX = e.clientX - rect.left;
      const curY = e.clientY - rect.top;
      if (
        Math.abs(curX - marquee.startX) > 4 ||
        Math.abs(curY - marquee.startY) > 4
      ) {
        didDragRef.current = true;
      }
      setMarquee({ ...marquee, curX, curY });
      return;
    }
    if (draggingEdgeEnd) {
      didDragRef.current = true;
      setDraggingEdgeEnd({
        ...draggingEdgeEnd,
        curX: e.clientX - rect.left,
        curY: e.clientY - rect.top,
      });
      return;
    }
    if (pendingDrdLineJoint) {
      const mx = e.clientX - rect.left;
      const my = e.clientY - rect.top;
      if (Math.hypot(mx - pendingDrdLineJoint.startX, my - pendingDrdLineJoint.startY) >= 3) {
        didDragRef.current = true;
        const inserted = pendingDrdLineJoint.basePts.map((p) => ({ ...p }));
        const jointIndex = pendingDrdLineJoint.segIndex + 1;
        inserted.splice(jointIndex, 0, { x: Math.round(mx), y: Math.round(my) });
        const nextPts = movePolylineJoint(
          inserted,
          jointIndex,
          { x: Math.round(mx), y: Math.round(my) },
          pendingDrdLineJoint.srcShape,
          pendingDrdLineJoint.tgtShape,
          pendingDrdLineJoint.srcIsAnn,
          pendingDrdLineJoint.tgtIsAnn
        );
        setDrdSelected({ kind: pendingDrdLineJoint.kind, id: pendingDrdLineJoint.id });
        setDraggingDrdJoint({
          kind: pendingDrdLineJoint.kind,
          id: pendingDrdLineJoint.id,
          jointIndex,
          basePts: nextPts,
          srcShape: pendingDrdLineJoint.srcShape,
          tgtShape: pendingDrdLineJoint.tgtShape,
          srcIsAnn: pendingDrdLineJoint.srcIsAnn,
          tgtIsAnn: pendingDrdLineJoint.tgtIsAnn,
        });
        setPendingDrdLineJoint(null);
        if (pendingDrdLineJoint.kind === 'requirement') {
          onChangeDmnModel({
            ...dmnModel,
            requirements: dmnModel.requirements.map((r) =>
              r.id === pendingDrdLineJoint.id ? { ...r, waypoints: nextPts } : r
            ),
          });
        } else {
          onChangeDmnModel({
            ...dmnModel,
            associations: (dmnModel.associations || []).map((a) =>
              a.id === pendingDrdLineJoint.id ? { ...a, waypoints: nextPts } : a
            ),
          });
        }
      }
      return;
    }
    if (draggingDrdJoint) {
      didDragRef.current = true;
      const mx = Math.max(12, Math.round(e.clientX - rect.left));
      const my = Math.max(12, Math.round(e.clientY - rect.top));
      const nextPts = movePolylineJoint(
        draggingDrdJoint.basePts,
        draggingDrdJoint.jointIndex,
        { x: mx, y: my },
        draggingDrdJoint.srcShape,
        draggingDrdJoint.tgtShape,
        draggingDrdJoint.srcIsAnn,
        draggingDrdJoint.tgtIsAnn
      );
      if (draggingDrdJoint.kind === 'requirement') {
        onChangeDmnModel({
          ...dmnModel,
          requirements: dmnModel.requirements.map((r) =>
            r.id === draggingDrdJoint.id ? { ...r, waypoints: nextPts } : r
          ),
        });
      } else {
        onChangeDmnModel({
          ...dmnModel,
          associations: (dmnModel.associations || []).map((a) =>
            a.id === draggingDrdJoint.id ? { ...a, waypoints: nextPts } : a
          ),
        });
      }
      return;
    }
    if (resizingDrdNode) {
      didDragRef.current = true;
      const mouseX = e.clientX - rect.left;
      const mouseY = e.clientY - rect.top;
      const dx = mouseX - resizingDrdNode.startMouseX;
      const dy = mouseY - resizingDrdNode.startMouseY;
      const minW =
        resizingDrdNode.kind === 'decisionService'
          ? 180
          : resizingDrdNode.kind === 'decision'
          ? 120
          : resizingDrdNode.kind === 'annotation'
          ? 90
          : 100;
      const minH =
        resizingDrdNode.kind === 'decisionService'
          ? 120
          : resizingDrdNode.kind === 'decision'
          ? 64
          : resizingDrdNode.kind === 'annotation'
          ? 36
          : resizingDrdNode.kind === 'inputData'
          ? 40
          : 48;

      let nextX = resizingDrdNode.origX;
      let nextY = resizingDrdNode.origY;
      let nextW = resizingDrdNode.origW;
      let nextH = resizingDrdNode.origH;
      const h = resizingDrdNode.handle;
      if (h.includes('e')) {
        nextW = Math.max(minW, Math.round(resizingDrdNode.origW + dx));
      }
      if (h.includes('s')) {
        nextH = Math.max(minH, Math.round(resizingDrdNode.origH + dy));
      }
      if (h.includes('w')) {
        const clampedDx = Math.min(dx, resizingDrdNode.origW - minW);
        nextX = Math.max(12, Math.round(resizingDrdNode.origX + clampedDx));
        nextW = Math.max(minW, Math.round(resizingDrdNode.origX + resizingDrdNode.origW - nextX));
      }
      if (h.includes('n')) {
        const clampedDy = Math.min(dy, resizingDrdNode.origH - minH);
        nextY = Math.max(12, Math.round(resizingDrdNode.origY + clampedDy));
        nextH = Math.max(minH, Math.round(resizingDrdNode.origY + resizingDrdNode.origH - nextY));
      }

      const nextModelBase: DmnModel = {
        ...dmnModel,
        decisions:
          resizingDrdNode.kind === 'decision'
            ? dmnModel.decisions.map((d) =>
                d.id === resizingDrdNode.id
                  ? { ...d, x: nextX, y: nextY, width: nextW, height: nextH }
                  : d
              )
            : dmnModel.decisions,
        inputData:
          resizingDrdNode.kind === 'inputData'
            ? dmnModel.inputData.map((i) =>
                i.id === resizingDrdNode.id
                  ? { ...i, x: nextX, y: nextY, width: nextW, height: nextH }
                  : i
              )
            : dmnModel.inputData,
        knowledgeSources:
          resizingDrdNode.kind === 'knowledgeSource'
            ? dmnModel.knowledgeSources.map((k) =>
                k.id === resizingDrdNode.id
                  ? { ...k, x: nextX, y: nextY, width: nextW, height: nextH }
                  : k
              )
            : dmnModel.knowledgeSources,
        businessKnowledgeModels:
          resizingDrdNode.kind === 'bkm'
            ? (dmnModel.businessKnowledgeModels || []).map((b) =>
                b.id === resizingDrdNode.id
                  ? { ...b, x: nextX, y: nextY, width: nextW, height: nextH }
                  : b
              )
            : dmnModel.businessKnowledgeModels,
        decisionServices:
          resizingDrdNode.kind === 'decisionService'
            ? (dmnModel.decisionServices || []).map((s) =>
                s.id === resizingDrdNode.id
                  ? { ...s, x: nextX, y: nextY, width: nextW, height: nextH }
                  : s
              )
            : dmnModel.decisionServices,
        textAnnotations:
          resizingDrdNode.kind === 'annotation'
            ? (dmnModel.textAnnotations || []).map((a) =>
                a.id === resizingDrdNode.id
                  ? { ...a, x: nextX, y: nextY, width: nextW, height: nextH }
                  : a
              )
            : dmnModel.textAnnotations,
      };

      const shiftX = nextX + nextW / 2 - (resizingDrdNode.origX + resizingDrdNode.origW / 2);
      const shiftY = nextY + nextH / 2 - (resizingDrdNode.origY + resizingDrdNode.origH / 2);

      const nextReqs = dmnModel.requirements.map((r) => {
        const srcMoved = r.sourceId === resizingDrdNode.id;
        const tgtMoved = r.targetDecisionId === resizingDrdNode.id;
        if (!srcMoved && !tgtMoved) return r;
        const snap = resizingDrdNode.reqStartRoutes[r.id];
        const nextWp = snap
          ? rebaseDrdEdgeWaypoints(
              snap,
              srcMoved,
              tgtMoved,
              shiftX,
              shiftY,
              r.sourceId,
              r.targetDecisionId,
              nextModelBase,
              true
            )
          : r.waypoints;
        return { ...r, waypoints: nextWp };
      });

      const nextAssocs = dmnModel.associations?.map((a) => {
        const srcMoved = a.sourceId === resizingDrdNode.id;
        const tgtMoved = a.targetId === resizingDrdNode.id;
        if (!srcMoved && !tgtMoved) return a;
        const snap = resizingDrdNode.assocStartRoutes[a.id];
        const nextWp = snap
          ? rebaseDrdEdgeWaypoints(
              snap,
              srcMoved,
              tgtMoved,
              shiftX,
              shiftY,
              a.sourceId,
              a.targetId,
              nextModelBase,
              false
            )
          : a.waypoints;
        return { ...a, waypoints: nextWp };
      });

      onChangeDmnModel({
        ...nextModelBase,
        requirements: nextReqs,
        associations: nextAssocs,
      });
      return;
    }
    if (!draggingNode) return;
    didDragRef.current = true;

    const rawX = Math.max(20, e.clientX - rect.left - draggingNode.offsetX);
    const rawY = Math.max(20, e.clientY - rect.top - draggingNode.offsetY);
    const snapped = snapDrdCenterToGrid(rawX, rawY, draggingNode.w, draggingNode.h);
    const dx = snapped.x - draggingNode.baseX;
    const dy = snapped.y - draggingNode.baseY;

    const movedIds = new Set<string>(
      Object.keys(draggingNode.groupStart).map((k) => k.split(':')[1] || '')
    );
    movedIds.add(draggingNode.id);

    const applyMove = (
      kind: DrdNodeKind | 'annotation',
      id: string,
      minCoord = 20
    ): { x: number; y: number } | null => {
      const start = draggingNode.groupStart[`${kind}:${id}`];
      if (!start) return null;
      return {
        x: Math.max(minCoord, start.x + dx),
        y: Math.max(minCoord, start.y + dy),
      };
    };

    const nextModelBase: DmnModel = {
      ...dmnModel,
      decisions: dmnModel.decisions.map((d) => {
        const pos = applyMove('decision', d.id);
        return pos ? { ...d, ...pos } : d;
      }),
      inputData: dmnModel.inputData.map((i) => {
        const pos = applyMove('inputData', i.id);
        return pos ? { ...i, ...pos } : i;
      }),
      knowledgeSources: dmnModel.knowledgeSources.map((k) => {
        const pos = applyMove('knowledgeSource', k.id);
        return pos ? { ...k, ...pos } : k;
      }),
      businessKnowledgeModels: (dmnModel.businessKnowledgeModels || []).map((b) => {
        const pos = applyMove('bkm', b.id);
        return pos ? { ...b, ...pos } : b;
      }),
      decisionServices: (dmnModel.decisionServices || []).map((s) => {
        const pos = applyMove('decisionService', s.id);
        return pos ? { ...s, ...pos } : s;
      }),
      textAnnotations: (dmnModel.textAnnotations || []).map((a) => {
        const pos = applyMove('annotation', a.id, 12);
        return pos ? { ...a, ...pos } : a;
      }),
    };

    const nextReqs = dmnModel.requirements.map((r) => {
      const srcMoved = movedIds.has(r.sourceId);
      const tgtMoved = movedIds.has(r.targetDecisionId);
      if (!srcMoved && !tgtMoved) return r;
      const snap = draggingNode.reqStartRoutes[r.id];
      const nextWp = snap
        ? rebaseDrdEdgeWaypoints(
            snap,
            srcMoved,
            tgtMoved,
            dx,
            dy,
            r.sourceId,
            r.targetDecisionId,
            nextModelBase,
            true
          )
        : r.waypoints;
      return { ...r, waypoints: nextWp };
    });

    const nextAssocs = dmnModel.associations?.map((a) => {
      const srcMoved = movedIds.has(a.sourceId);
      const tgtMoved = movedIds.has(a.targetId);
      if (!srcMoved && !tgtMoved) return a;
      const snap = draggingNode.assocStartRoutes[a.id];
      const nextWp = snap
        ? rebaseDrdEdgeWaypoints(
            snap,
            srcMoved,
            tgtMoved,
            dx,
            dy,
            a.sourceId,
            a.targetId,
            nextModelBase,
            false
          )
        : a.waypoints;
      return { ...a, waypoints: nextWp };
    });

    onChangeDmnModel({
      ...nextModelBase,
      requirements: nextReqs,
      associations: nextAssocs,
    });
  };

  const scaleDrdLayout = (factor: number) => {
    const scopeMatch = (drdId?: string) => (drdId || defaultDrdId) === activeDrdId;
    let minX = Infinity;
    let minY = Infinity;
    for (const d of drdDecisions) {
      minX = Math.min(minX, d.x);
      minY = Math.min(minY, d.y);
    }
    for (const i of drdInputData) {
      minX = Math.min(minX, i.x);
      minY = Math.min(minY, i.y);
    }
    for (const k of drdKnowledgeSources) {
      minX = Math.min(minX, k.x);
      minY = Math.min(minY, k.y);
    }
    for (const b of drdBkms) {
      minX = Math.min(minX, b.x);
      minY = Math.min(minY, b.y);
    }
    for (const ds of drdDecisionServices) {
      minX = Math.min(minX, ds.x);
      minY = Math.min(minY, ds.y);
    }
    for (const a of drdAnnotations) {
      minX = Math.min(minX, a.x);
      minY = Math.min(minY, a.y);
    }
    if (!Number.isFinite(minX) || !Number.isFinite(minY)) return;

    const originX = Math.max(20, minX);
    const originY = Math.max(20, minY);
    const scaleX = (x: number) => Math.round(originX + (x - originX) * factor);
    const scaleY = (y: number) => Math.round(originY + (y - originY) * factor);
    const clampDim = (val: number, min: number, max: number) =>
      Math.max(min, Math.min(max, Math.round(val)));

    const activeReqIds = new Set(drdRequirements.map((r) => r.id));
    const activeAssocIds = new Set(drdAssociations.map((a) => a.id));

    onChangeDmnModel({
      ...dmnModel,
      decisions: dmnModel.decisions.map((d) => {
        if (!scopeMatch(d.drdId)) return d;
        const { w, h } = getDrdDimensions('decision', d);
        return {
          ...d,
          x: scaleX(d.x),
          y: scaleY(d.y),
          width: clampDim(w * factor, 130, 440),
          height: clampDim(h * factor, 64, 260),
        };
      }),
      inputData: dmnModel.inputData.map((i) => {
        if (!scopeMatch(i.drdId)) return i;
        const { w, h } = getDrdDimensions('inputData', i);
        return {
          ...i,
          x: scaleX(i.x),
          y: scaleY(i.y),
          width: clampDim(w * factor, 110, 360),
          height: clampDim(h * factor, 42, 160),
        };
      }),
      knowledgeSources: dmnModel.knowledgeSources.map((k) => {
        if (!scopeMatch(k.drdId)) return k;
        const { w, h } = getDrdDimensions('knowledgeSource', k);
        return {
          ...k,
          x: scaleX(k.x),
          y: scaleY(k.y),
          width: clampDim(w * factor, 120, 380),
          height: clampDim(h * factor, 50, 180),
        };
      }),
      businessKnowledgeModels: (dmnModel.businessKnowledgeModels || []).map((b) => {
        if (!scopeMatch(b.drdId)) return b;
        const { w, h } = getDrdDimensions('bkm', b);
        return {
          ...b,
          x: scaleX(b.x),
          y: scaleY(b.y),
          width: clampDim(w * factor, 120, 380),
          height: clampDim(h * factor, 52, 180),
        };
      }),
      decisionServices: (dmnModel.decisionServices || []).map((ds) => {
        if (!scopeMatch(ds.drdId)) return ds;
        const { w, h } = getDrdDimensions('decisionService', ds);
        return {
          ...ds,
          x: scaleX(ds.x),
          y: scaleY(ds.y),
          width: clampDim(w * factor, 180, 1400),
          height: clampDim(h * factor, 120, 1000),
        };
      }),
      textAnnotations: (dmnModel.textAnnotations || []).map((a) => {
        if (!scopeMatch(a.drdId)) return a;
        const w = a.width || 160;
        const h = a.height || 50;
        return {
          ...a,
          x: scaleX(a.x),
          y: scaleY(a.y),
          width: clampDim(w * factor, 96, 400),
          height: clampDim(h * factor, 36, 220),
        };
      }),
      requirements: dmnModel.requirements.map((r) =>
        activeReqIds.has(r.id) && r.waypoints
          ? {
              ...r,
              waypoints: r.waypoints.map((wp) => ({
                x: scaleX(wp.x),
                y: scaleY(wp.y),
              })),
            }
          : r
      ),
      associations: (dmnModel.associations || []).map((assoc) =>
        activeAssocIds.has(assoc.id) && assoc.waypoints
          ? {
              ...assoc,
              waypoints: assoc.waypoints.map((wp) => ({
                x: scaleX(wp.x),
                y: scaleY(wp.y),
              })),
            }
          : assoc
      ),
    });
  };

  const getDrdNodeBox = (
    kind: DrdNodeKind | 'annotation',
    id: string
  ): { cx: number; cy: number; hw: number; hh: number; x: number; y: number; w: number; h: number } | null => {
    if (kind === 'decision') {
      const d = dmnModel.decisions.find((item) => item.id === id);
      if (!d) return null;
      const { w, h } = getDrdDimensions('decision', d);
      return { cx: d.x + w / 2, cy: d.y + h / 2, hw: w / 2, hh: h / 2, x: d.x, y: d.y, w, h };
    }
    if (kind === 'inputData') {
      const i = dmnModel.inputData.find((item) => item.id === id);
      if (!i) return null;
      const { w, h } = getDrdDimensions('inputData', i);
      return { cx: i.x + w / 2, cy: i.y + h / 2, hw: w / 2, hh: h / 2, x: i.x, y: i.y, w, h };
    }
    if (kind === 'knowledgeSource') {
      const k = dmnModel.knowledgeSources.find((item) => item.id === id);
      if (!k) return null;
      const { w, h } = getDrdDimensions('knowledgeSource', k);
      return { cx: k.x + w / 2, cy: k.y + h / 2, hw: w / 2, hh: h / 2, x: k.x, y: k.y, w, h };
    }
    if (kind === 'bkm') {
      const b = (dmnModel.businessKnowledgeModels || []).find((item) => item.id === id);
      if (!b) return null;
      const { w, h } = getDrdDimensions('bkm', b);
      return { cx: b.x + w / 2, cy: b.y + h / 2, hw: w / 2, hh: h / 2, x: b.x, y: b.y, w, h };
    }
    if (kind === 'decisionService') {
      const s = (dmnModel.decisionServices || []).find((item) => item.id === id);
      if (!s) return null;
      const { w, h } = getDrdDimensions('decisionService', s);
      return { cx: s.x + w / 2, cy: s.y + h / 2, hw: w / 2, hh: h / 2, x: s.x, y: s.y, w, h };
    }
    const a = (dmnModel.textAnnotations || []).find((item) => item.id === id);
    if (!a) return null;
    const w = a.width || 160;
    const h = a.height || 50;
    return { cx: a.x + w / 2, cy: a.y + h / 2, hw: w / 2, hh: h / 2, x: a.x, y: a.y, w, h };
  };

  const getDrdPerimeterShape = (
    kind: DrdNodeKind | 'annotation',
    id: string
  ): { shape: PerimeterShape; center: DiagramPoint; isTextAnn?: boolean } | null => {
    const box = getDrdNodeBox(kind, id);
    if (!box) return null;
    if (kind === 'decision') {
      return {
        shape: { x: box.x, y: box.y, w: box.w, h: box.h, shape: 'rect', cornerRadius: 6 },
        center: { x: box.cx, y: box.cy },
      };
    }
    if (kind === 'inputData') {
      return {
        shape: { x: box.x, y: box.y, w: box.w, h: box.h, shape: 'rect', cornerRadius: box.h / 2 },
        center: { x: box.cx, y: box.cy },
      };
    }
    if (kind === 'knowledgeSource') {
      return {
        shape: { x: box.x, y: box.y, w: box.w, h: box.h, shape: 'rect', cornerRadius: 0, bottomOffset: 7 },
        center: { x: box.cx, y: box.cy },
      };
    }
    if (kind === 'bkm') {
      return {
        shape: { x: box.x, y: box.y, w: box.w, h: box.h, shape: 'rect', chamferCut: 12 },
        center: { x: box.cx, y: box.cy },
      };
    }
    if (kind === 'decisionService') {
      return {
        shape: { x: box.x, y: box.y, w: box.w, h: box.h, shape: 'rect', cornerRadius: 10 },
        center: { x: box.cx, y: box.cy },
      };
    }
    return {
      shape: { x: box.x, y: box.y, w: box.w, h: box.h, shape: 'rect', cornerRadius: 0 },
      center: { x: box.cx, y: box.cy },
      isTextAnn: true,
    };
  };

  const getDrdNodeBoxAny = (id: string) =>
    getDrdNodeBox('decision', id) ||
    getDrdNodeBox('inputData', id) ||
    getDrdNodeBox('knowledgeSource', id) ||
    getDrdNodeBox('bkm', id) ||
    getDrdNodeBox('decisionService', id) ||
    getDrdNodeBox('annotation', id);

  const getDrdEdgeEndpoints = (
    edge: DmnRequirementEdge
  ): { p1: DiagramPoint; p2: DiagramPoint; waypoints?: DiagramPoint[] } | null => {
    const srcKind: DrdNodeKind =
      edge.kind === 'requiredDecision'
        ? 'decision'
        : edge.kind === 'requiredInput'
        ? 'inputData'
        : edge.kind === 'knowledgeRequirement'
        ? 'bkm'
        : 'knowledgeSource';
    const resolveBoxAndShape = (preferredKind: DrdNodeKind, id: string) => {
      const candidates: DrdNodeKind[] = [
        preferredKind,
        'decision',
        'inputData',
        'knowledgeSource',
        'bkm',
        'decisionService',
      ];
      for (const k of candidates) {
        const box = getDrdNodeBox(k, id);
        if (box) {
          return { box, shapeInfo: getDrdPerimeterShape(k, id) };
        }
      }
      const annBox = getDrdNodeBox('annotation', id);
      return annBox ? { box: annBox, shapeInfo: getDrdPerimeterShape('annotation', id) } : null;
    };

    const srcResolved = resolveBoxAndShape(srcKind, edge.sourceId);
    const tgtResolved = resolveBoxAndShape(
      edge.kind === 'knowledgeRequirement' ? 'decision' : 'decision',
      edge.targetDecisionId
    );
    const src = srcResolved?.box || null;
    const tgt = tgtResolved?.box || null;

    const isInsideBox = (
      pt: DiagramPoint,
      b: { x: number; y: number; w: number; h: number },
      margin = 0
    ) =>
      pt.x > b.x + margin &&
      pt.x < b.x + b.w - margin &&
      pt.y > b.y + margin &&
      pt.y < b.y + b.h - margin;

    if (edge.waypoints && edge.waypoints.length >= 2) {
      const finitePts = edge.waypoints
        .filter((p) => Number.isFinite(p.x) && Number.isFinite(p.y))
        .map((p) => ({ x: p.x, y: p.y }));

      if (finitePts.length >= 2) {
        const allInsideSrc = src && finitePts.every((p) => isInsideBox(p, src, -1));
        const allInsideTgt = tgt && finitePts.every((p) => isInsideBox(p, tgt, -1));
        if (!allInsideSrc && !allInsideTgt) {
          const pts = finitePts.map((p) => ({ ...p }));
          if (src && tgt && srcResolved?.shapeInfo && tgtResolved?.shapeInfo) {
            if (isInsideBox(pts[0], src, 1.5)) {
              const targetRef = isInsideBox(pts[1], src, 1.5)
                ? { x: tgt.cx, y: tgt.cy }
                : pts[1];
              pts[0] = intersectRayWithShapePerimeter(srcResolved.shapeInfo.shape, targetRef);
            }
            const lastIdx = pts.length - 1;
            if (isInsideBox(pts[lastIdx], tgt, 1.5)) {
              const prevRef = isInsideBox(pts[lastIdx - 1], tgt, 1.5)
                ? { x: src.cx, y: src.cy }
                : pts[lastIdx - 1];
              const snapped = intersectRayWithShapePerimeter(
                tgtResolved.shapeInfo.shape,
                prevRef
              );
              const vx = prevRef.x - snapped.x;
              const vy = prevRef.y - snapped.y;
              const vLen = Math.hypot(vx, vy);
              pts[lastIdx] =
                vLen > 1
                  ? { x: snapped.x + (vx / vLen) * 1.5, y: snapped.y + (vy / vLen) * 1.5 }
                  : snapped;
            }
          }
          let totalLen = 0;
          for (let i = 1; i < pts.length; i++) {
            totalLen += Math.hypot(pts[i].x - pts[i - 1].x, pts[i].y - pts[i - 1].y);
          }
          const span = Math.hypot(
            pts[pts.length - 1].x - pts[0].x,
            pts[pts.length - 1].y - pts[0].y
          );
          const centerDist = src && tgt ? Math.hypot(tgt.cx - src.cx, tgt.cy - src.cy) : 0;
          if (totalLen >= 2 && (span >= 2 || centerDist < 2)) {
            return {
              p1: pts[0],
              p2: pts[pts.length - 1],
              waypoints: pts,
            };
          }
        }
      }
      if (!src || !tgt) {
        return {
          p1: edge.waypoints[0],
          p2: edge.waypoints[edge.waypoints.length - 1],
          waypoints: edge.waypoints,
        };
      }
    }

    if (!src || !tgt) return null;

    const dx = tgt.cx - src.cx;
    const dy = tgt.cy - src.cy;
    if (dx === 0 && dy === 0) {
      return { p1: { x: src.cx, y: src.cy }, p2: { x: tgt.cx, y: tgt.cy } };
    }

    const srcScale = Math.max(Math.abs(dx) / src.hw, Math.abs(dy) / src.hh);
    const tgtScale = Math.max(
      Math.abs(dx) / (tgt.hw + 1.5),
      Math.abs(dy) / (tgt.hh + 1.5)
    );

    const p1 =
      srcScale > 1
        ? { x: src.cx + dx / srcScale, y: src.cy + dy / srcScale }
        : { x: src.cx, y: src.cy };
    const p2 =
      tgtScale > 1
        ? { x: tgt.cx - dx / tgtScale, y: tgt.cy - dy / tgtScale }
        : { x: tgt.cx, y: tgt.cy };

    return { p1, p2 };
  };

  const { drdCanvasWidth, drdCanvasHeight, drdMinimapItems, drdMinimapEdges } = useMemo(() => {
    let maxX = 820;
    let maxY = 440;
    const hasTargetError = (targetId: string) =>
      (diagnosticsByTarget.get(targetId) || []).some((d) => d.severity === 'error');
    const items: MinimapItem[] = [];

    for (const ds of drdDecisionServices) {
      const { w, h } = getDrdDimensions('decisionService', ds);
      maxX = Math.max(maxX, ds.x + w);
      maxY = Math.max(maxY, ds.y + h);
      items.push({
        x: ds.x,
        y: ds.y,
        width: w,
        height: h,
        kind: 'container',
        hasError: hasTargetError(ds.id),
      });
    }
    for (const d of drdDecisions) {
      const { w, h } = getDrdDimensions('decision', d);
      maxX = Math.max(maxX, d.x + w + 30);
      maxY = Math.max(maxY, d.y + h);
      items.push({
        x: d.x,
        y: d.y,
        width: w,
        height: h,
        hasError: hasTargetError(d.id),
        kind: d.decisionKind === 'literalExpression' ? 'expression' : 'decision',
      });
    }
    for (const i of drdInputData) {
      const { w, h } = getDrdDimensions('inputData', i);
      maxX = Math.max(maxX, i.x + w + 30);
      maxY = Math.max(maxY, i.y + h);
      items.push({
        x: i.x,
        y: i.y,
        width: w,
        height: h,
        kind: 'input',
        hasError: hasTargetError(i.id),
      });
    }
    for (const k of drdKnowledgeSources) {
      const { w, h } = getDrdDimensions('knowledgeSource', k);
      maxX = Math.max(maxX, k.x + w + 30);
      maxY = Math.max(maxY, k.y + h);
      items.push({
        x: k.x,
        y: k.y,
        width: w,
        height: h,
        kind: 'node',
        hasError: hasTargetError(k.id),
      });
    }
    for (const b of drdBkms) {
      const { w, h } = getDrdDimensions('bkm', b);
      maxX = Math.max(maxX, b.x + w);
      maxY = Math.max(maxY, b.y + h);
      items.push({
        x: b.x,
        y: b.y,
        width: w,
        height: h,
        kind: 'node',
        hasError: hasTargetError(b.id),
      });
    }
    for (const a of drdAnnotations) {
      const w = a.width || 160;
      const h = a.height || 50;
      maxX = Math.max(maxX, a.x + w);
      maxY = Math.max(maxY, a.y + h);
      items.push({
        x: a.x,
        y: a.y,
        width: w,
        height: h,
        kind: 'annotation',
        hasError: hasTargetError(a.id),
      });
    }

    const edges: MinimapEdge[] = [];
    for (const r of drdRequirements) {
      for (const wp of r.waypoints || []) {
        maxX = Math.max(maxX, wp.x + 30);
        maxY = Math.max(maxY, wp.y + 30);
      }
      if (r.waypoints && r.waypoints.length >= 2) {
        edges.push({
          points: r.waypoints,
          dashed: r.kind === 'authorityRequirement' || r.kind === 'knowledgeRequirement',
          hasError: hasTargetError(r.id),
        });
      }
    }
    for (const assoc of drdAssociations) {
      for (const wp of assoc.waypoints || []) {
        maxX = Math.max(maxX, wp.x + 30);
        maxY = Math.max(maxY, wp.y + 30);
      }
    }

    return {
      drdCanvasWidth: Math.max(1050, Math.ceil(maxX + 200)),
      drdCanvasHeight: Math.max(600, Math.ceil(maxY + 180)),
      drdMinimapItems: items,
      drdMinimapEdges: edges,
    };
  }, [
    drdDecisionServices,
    drdDecisions,
    drdInputData,
    drdKnowledgeSources,
    drdBkms,
    drdAnnotations,
    drdRequirements,
    drdAssociations,
    diagnosticsByTarget,
  ]);

  const selectedInputData =
    drdSelected?.kind === 'inputData'
      ? dmnModel.inputData.find((i) => i.id === drdSelected.id)
      : undefined;
  const selectedKnowledgeSource =
    drdSelected?.kind === 'knowledgeSource'
      ? dmnModel.knowledgeSources.find((k) => k.id === drdSelected.id)
      : undefined;
  const selectedBkm =
    drdSelected?.kind === 'bkm'
      ? (dmnModel.businessKnowledgeModels || []).find((b) => b.id === drdSelected.id)
      : undefined;
  const selectedDecisionService =
    drdSelected?.kind === 'decisionService'
      ? (dmnModel.decisionServices || []).find((s) => s.id === drdSelected.id)
      : undefined;
  const selectedRequirement =
    drdSelected?.kind === 'requirement'
      ? dmnModel.requirements.find((r) => r.id === drdSelected.id)
      : undefined;
  const selectedAnnotation =
    drdSelected?.kind === 'annotation'
      ? (dmnModel.textAnnotations || []).find((a) => a.id === drdSelected.id)
      : undefined;
  const selectedAssociation =
    drdSelected?.kind === 'association'
      ? (dmnModel.associations || []).find((a) => a.id === drdSelected.id)
      : undefined;

  return (
    <div className="flex-1 flex flex-col min-h-0 overflow-hidden bg-slate-50">
      {/* Toolbar */}
      <div className="px-5 py-2.5 bg-white border-b border-slate-200 flex flex-wrap items-center justify-between gap-3 shrink-0">
        <div className="flex items-center gap-3 flex-wrap">
          <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg">
            <button
              type="button"
              onClick={() => setViewMode('table')}
              className={`px-3 py-1.5 text-xs font-medium rounded-md flex items-center gap-1.5 cursor-pointer transition-colors whitespace-nowrap ${
                viewMode === 'table'
                  ? 'bg-white text-slate-900 shadow-sm'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              {isActiveExpression ? (
                <>
                  <ExpressionBracesIcon size={13} />
                  <span>Expression ({'{}'})</span>
                </>
              ) : (
                <>
                  <DmnTableIcon size={13} />
                  <span>Decision Table</span>
                </>
              )}
            </button>
            <button
              type="button"
              onClick={() => setViewMode('drd')}
              className={`px-3 py-1.5 text-xs font-medium rounded-md flex items-center gap-1.5 cursor-pointer transition-colors whitespace-nowrap ${
                viewMode === 'drd'
                  ? 'bg-white text-slate-900 shadow-sm'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <GitBranch className="w-3.5 h-3.5" />
              <span>DRD Graph ({drdDecisions.length})</span>
            </button>
          </div>

          {viewMode === 'table' && activeDecision && (
            <div className="flex items-center gap-2 flex-wrap">
              <TaskSelectorDropdown
                decisions={dmnModel.decisions}
                activeDecisionId={activeDecision.id}
                onSelect={onSelectDecision}
              />

              {!isActiveExpression && (
                <>
                  <select
                    value={activeDecision.hitPolicy}
                    onChange={(e) =>
                      updateDecision(activeDecision.id, (d) => ({
                        ...d,
                        hitPolicy: e.target.value as DmnHitPolicy,
                      }))
                    }
                    className="px-2.5 py-1.5 text-xs font-mono border border-slate-200 rounded-md bg-white text-slate-700"
                    title="DMN Hit Policy"
                  >
                    {HIT_POLICIES.map((hp) => (
                      <option key={hp} value={hp}>
                        Hit: {hp}
                      </option>
                    ))}
                  </select>

                  {activeDecision.hitPolicy === 'COLLECT' && (
                    <select
                      value={activeDecision.aggregation || 'NONE'}
                      onChange={(e) =>
                        updateDecision(activeDecision.id, (d) => ({
                          ...d,
                          aggregation: e.target.value as DmnCollectAggregator,
                        }))
                      }
                      className="px-2 py-1.5 text-xs font-mono border border-slate-200 rounded-md bg-white"
                    >
                      <option value="NONE">List</option>
                      <option value="SUM">SUM</option>
                      <option value="COUNT">COUNT</option>
                      <option value="MIN">MIN</option>
                      <option value="MAX">MAX</option>
                    </select>
                  )}
                </>
              )}
            </div>
          )}

          {viewMode === 'drd' && (
            <div className="flex items-center gap-2">
              <select
                value={activeDrdId}
                onChange={(e) =>
                  onChangeDmnModel({ ...dmnModel, activeDrdId: e.target.value })
                }
                aria-label="Select DRD diagram"
                className="px-2.5 py-1.5 text-xs font-medium border border-slate-200 rounded-md bg-white text-slate-900"
              >
                {sortByAlpha(drds, (g) => g.name).map((g) => (
                  <option key={g.id} value={g.id}>
                    DRD: {g.name}
                  </option>
                ))}
              </select>
              {newDrdNaming ? (
                <div className="flex items-center gap-1">
                  <input
                    type="text"
                    value={newDrdNameInput}
                    onChange={(e) => setNewDrdNameInput(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') handleCreateNewDrd();
                      if (e.key === 'Escape') setNewDrdNaming(false);
                    }}
                    placeholder="DRD Name..."
                    className="px-2 py-1 text-xs border border-slate-200 rounded bg-white w-36"
                    autoFocus
                  />
                  <button
                    type="button"
                    onClick={handleCreateNewDrd}
                    className="px-2 py-1 text-xs font-semibold text-white bg-blue-600 rounded cursor-pointer"
                  >
                    Add
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  onClick={() => {
                    setNewDrdNameInput(`DRD Diagram ${drds.length + 1}`);
                    setNewDrdNaming(true);
                  }}
                  className="px-2.5 py-1.5 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-md flex items-center gap-1 cursor-pointer whitespace-nowrap"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>New DRD</span>
                </button>
              )}
            </div>
          )}
        </div>

        {viewMode === 'table' ? (
          isActiveExpression ? (
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={addInputColumn}
                className="px-3 py-1.5 text-xs font-medium text-blue-700 bg-blue-50 hover:bg-blue-100 border border-blue-200 rounded-md flex items-center gap-1 cursor-pointer whitespace-nowrap"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>Input Parameter</span>
              </button>
              <button
                type="button"
                onClick={addOutputColumn}
                className="px-3 py-1.5 text-xs font-medium text-emerald-700 bg-emerald-50 hover:bg-emerald-100 border border-emerald-200 rounded-md flex items-center gap-1 cursor-pointer whitespace-nowrap"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>Output Parameter</span>
              </button>
              <button
                type="button"
                onClick={() => setFeelGuideOpen(true)}
                className="px-3 py-1.5 text-xs font-medium text-violet-700 bg-violet-50 hover:bg-violet-100 border border-violet-200 rounded-md flex items-center gap-1 cursor-pointer whitespace-nowrap"
              >
                <BookOpen className="w-3.5 h-3.5" />
                <span>FEEL Guide</span>
              </button>
            </div>
          ) : (
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={addInputColumn}
                className="px-3 py-1.5 text-xs font-medium text-blue-700 bg-blue-50 hover:bg-blue-100 border border-blue-200 rounded-md flex items-center gap-1 cursor-pointer whitespace-nowrap"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>Input Column</span>
              </button>
              <button
                type="button"
                onClick={addOutputColumn}
                className="px-3 py-1.5 text-xs font-medium text-emerald-700 bg-emerald-50 hover:bg-emerald-100 border border-emerald-200 rounded-md flex items-center gap-1 cursor-pointer whitespace-nowrap"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>Output Column</span>
              </button>
              <button
                type="button"
                onClick={() => setFeelGuideOpen(true)}
                className="px-3 py-1.5 text-xs font-medium text-violet-700 bg-violet-50 hover:bg-violet-100 border border-violet-200 rounded-md flex items-center gap-1 cursor-pointer whitespace-nowrap"
              >
                <BookOpen className="w-3.5 h-3.5" />
                <span>FEEL Guide</span>
              </button>
              <button
                type="button"
                onClick={addRuleRow}
                className="px-3 py-1.5 text-xs font-semibold text-white bg-blue-600 hover:bg-blue-700 rounded-md flex items-center gap-1 cursor-pointer whitespace-nowrap"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>Add Rule</span>
              </button>
            </div>
          )
        ) : (
          <div className="flex flex-wrap items-center gap-1.5">
            {drdSelectedItems.length > 1 && (
              <button
                type="button"
                onClick={handleDeleteDrdSelectedItems}
                className="px-2.5 py-1.5 text-xs font-medium text-red-700 bg-red-50 hover:bg-red-100 border border-red-200 rounded-md flex items-center gap-1 cursor-pointer whitespace-nowrap"
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>Delete ({drdSelectedItems.length})</span>
              </button>
            )}
            <button
              type="button"
              onClick={() => {
                if (connectingFrom) {
                  setConnectingFrom(null);
                } else if (
                  drdSelected &&
                  (drdSelected.kind === 'decision' ||
                    drdSelected.kind === 'inputData' ||
                    drdSelected.kind === 'knowledgeSource' ||
                    drdSelected.kind === 'bkm' ||
                    drdSelected.kind === 'decisionService')
                ) {
                  setConnectingFrom({ kind: drdSelected.kind, id: drdSelected.id });
                }
              }}
              className={`px-3 py-1.5 text-xs font-medium rounded-md flex items-center gap-1.5 cursor-pointer whitespace-nowrap ${
                connectingFrom
                  ? 'bg-blue-600 text-white'
                  : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
              }`}
            >
              <Link2 className="w-3.5 h-3.5" />
              <span>
                {connectingFrom ? 'Click Target Node...' : 'Connect Dependency'}
              </span>
            </button>
            <div className="flex items-center border border-slate-200 rounded-md overflow-hidden bg-slate-50">
              <button
                type="button"
                onClick={() => scaleDrdLayout(1 / 1.16)}
                title="Shrink DRD rectangles and spacing proportionally"
                className="px-2 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-200 flex items-center gap-1 cursor-pointer whitespace-nowrap"
              >
                <Minimize2 className="w-3.5 h-3.5" />
                <span>Smaller</span>
              </button>
              <button
                type="button"
                onClick={() => scaleDrdLayout(1.16)}
                title="Enlarge DRD rectangles and spacing proportionally without overlaps"
                className="px-2 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-200 border-l border-slate-200 flex items-center gap-1 cursor-pointer whitespace-nowrap"
              >
                <Maximize2 className="w-3.5 h-3.5" />
                <span>Larger</span>
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Main Area */}
      {viewMode === 'table' && activeDecision ? (
        isActiveExpression ? (
          /* FEEL Expression Editor View */
          <div className="flex-1 overflow-auto p-5 space-y-4">
            {/* Expression Metadata Strip */}
            <div className="bg-white border border-slate-200 rounded-lg p-4 flex flex-wrap items-end gap-4">
              <div className="flex-1 min-w-[220px]">
                <EditablePanelTitle
                  value={activeDecision.name}
                  subtitle="Expression (FEEL)"
                  placeholder="Unnamed Expression"
                  ariaLabel="Expression Name"
                  onChange={(nextName) => commitDrdDecisionRename(activeDecision, nextName)}
                />
              </div>
              <div className="w-64">
                <label className="block text-[11px] font-medium text-slate-500 mb-1">
                  Expression ID (decisionRef)
                </label>
                <div className="flex items-center gap-1.5">
                  <input
                    type="text"
                    value={activeDecision.decisionKey}
                    onFocus={() => {
                      focusBaselineRef.current[`deckey:${activeDecision.id}`] =
                        activeDecision.decisionKey;
                    }}
                    onChange={(e) => {
                      updateDecision(activeDecision.id, (d) => ({
                        ...d,
                        decisionKey: e.target.value,
                      }));
                    }}
                    onBlur={() => {
                      const baseline =
                        focusBaselineRef.current[`deckey:${activeDecision.id}`];
                      delete focusBaselineRef.current[`deckey:${activeDecision.id}`];
                      if (baseline && baseline !== activeDecision.decisionKey) {
                        triggerRenameCheck(
                          'decisionKey',
                          baseline,
                          activeDecision.decisionKey,
                          activeDecision.name,
                          () =>
                            updateDecision(activeDecision.id, (d) => ({
                              ...d,
                              decisionKey: baseline,
                            }))
                        );
                      }
                    }}
                    className="flex-1 min-w-0 px-2.5 py-1.5 text-xs font-mono text-slate-900 border border-slate-200 rounded-md"
                  />
                  <button
                    type="button"
                    onClick={() => {
                      const oldKey = activeDecision.decisionKey;
                      const siblingIds = dmnModel.decisions
                        .filter((d) => d.id !== activeDecision.id)
                        .map((d) => d.decisionKey);
                      const nextKey = generatePrefixedId(
                        'Expression',
                        activeDecision.name || 'Expression',
                        siblingIds
                      );
                      if (nextKey === oldKey) return;
                      updateDecision(activeDecision.id, (d) => ({
                        ...d,
                        decisionKey: nextKey,
                      }));
                      triggerRenameCheck(
                        'decisionKey',
                        oldKey,
                        nextKey,
                        activeDecision.name,
                        () =>
                          updateDecision(activeDecision.id, (d) => ({
                            ...d,
                            decisionKey: oldKey,
                          }))
                      );
                    }}
                    title="Auto-generate Expression ID"
                    aria-label="Auto-generate Expression ID"
                    className="p-1.5 text-slate-600 hover:text-blue-600 bg-slate-100 hover:bg-blue-50 border border-slate-200 rounded-md cursor-pointer shrink-0"
                  >
                    <Wand2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            </div>

            {decisionDrawingRefs.length > 0 && (
              <div className="bg-white border border-slate-200 rounded-lg px-4 py-2.5 flex flex-wrap items-center gap-2">
                <span className="text-[11px] font-semibold text-slate-600 shrink-0">
                  Referencing Drawings:
                </span>
                {sortByAlpha(decisionDrawingRefs, (item) => item.name).map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => handleOpenDrawingReference(item)}
                    className="px-2.5 py-1 text-xs font-medium text-blue-700 bg-blue-50 hover:bg-blue-100 border border-blue-200 rounded-md flex items-center gap-1.5 cursor-pointer"
                    title={`Open ${item.name}`}
                  >
                    <span className="text-[9px] font-bold uppercase text-blue-500">
                      {item.badge}
                    </span>
                    <span>{item.name}</span>
                  </button>
                ))}
              </div>
            )}

            {(diagnosticsByTarget.get(activeDecision.id) || []).length > 0 && (
              <div className="bg-white border border-slate-200 rounded-lg p-3">
                <ObjectDiagnosticsPanel
                  diagnostics={diagnosticsByTarget.get(activeDecision.id) || []}
                  onFix={onFixDiagnostic}
                />
              </div>
            )}

            {/* Two-column Parameter Picker + FEEL Editor */}
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
              {/* Left 5 cols: Input & Output Parameter Lists (Click to insert) */}
              <div className="lg:col-span-5 space-y-4">
                {/* Input Parameters */}
                <div className="bg-white border border-blue-200 rounded-lg overflow-hidden">
                  <div className="px-4 py-2.5 bg-blue-50/80 border-b border-blue-200 flex items-center justify-between">
                    <div>
                      <h4 className="text-xs font-bold text-blue-900">
                        Input Parameters ({activeDecision.inputs.length})
                      </h4>
                      <p className="text-[10px] text-blue-700">
                        Click a parameter chip below to insert its reference at the cursor
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={addInputColumn}
                      className="px-2.5 py-1 text-[11px] font-semibold text-blue-700 bg-white hover:bg-blue-100 border border-blue-200 rounded flex items-center gap-1 cursor-pointer"
                    >
                      <Plus className="w-3 h-3" />
                      <span>Add Input</span>
                    </button>
                  </div>
                  <div className="p-3 space-y-2.5">
                    {activeDecision.inputs.length === 0 ? (
                      <p className="text-xs text-slate-500 text-center py-2">
                        No inputs added yet. Click "+ Add Input" or connect an Input Data node on DRD.
                      </p>
                    ) : (
                      activeDecision.inputs.map((col, colIdx) => {
                        const isExprMode = col.inputMode === 'expression';
                        const boundVar = isExprMode
                          ? undefined
                          : varByPath.get(col.schemaPath);
                        const liveType = boundVar?.camundaType || col.typeRef;
                        const token = isExprMode
                          ? col.inputVariable || col.label || `expr${colIdx + 1}`
                          : col.schemaPath || col.inputVariable;
                        return (
                          <div
                            key={col.id}
                            className="p-2.5 bg-slate-50 border border-slate-200 rounded-md space-y-2"
                          >
                            <div className="flex items-center justify-between gap-2">
                              <div className="min-w-0 flex items-center gap-1.5">
                                <button
                                  type="button"
                                  onClick={() => insertTokenIntoExpression(token)}
                                  title={`Insert "${token}" into FEEL expression at cursor`}
                                  className="px-2 py-0.5 text-[11px] font-mono font-semibold text-blue-800 bg-blue-100/80 hover:bg-blue-200 border border-blue-300 rounded cursor-pointer shrink-0"
                                >
                                  + Insert
                                </button>
                                <span className="px-1 py-0.5 text-[9px] font-mono bg-slate-200/80 text-slate-700 rounded shrink-0">
                                  {liveType}
                                </span>
                                {(boundVar?.friendlyName || col.label) && (
                                  <span className="text-[10px] font-medium text-slate-600 truncate">
                                    {boundVar?.friendlyName || col.label}
                                  </span>
                                )}
                              </div>
                              <div className="flex items-center gap-1 shrink-0">
                                <div className="inline-flex rounded border border-slate-300 bg-white overflow-hidden text-[10px] font-semibold">
                                  <button
                                    type="button"
                                    onClick={() =>
                                      updateDecision(activeDecision.id, (d) => ({
                                        ...d,
                                        inputs: d.inputs.map((c) =>
                                          c.id === col.id ? { ...c, inputMode: 'variable' } : c
                                        ),
                                      }))
                                    }
                                    className={`px-1.5 py-0.5 cursor-pointer ${
                                      !isExprMode
                                        ? 'bg-blue-600 text-white'
                                        : 'text-slate-600 hover:bg-slate-100'
                                    }`}
                                    title="Bind input to schema variable"
                                  >
                                    Var
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() =>
                                      updateDecision(activeDecision.id, (d) => ({
                                        ...d,
                                        inputs: d.inputs.map((c) =>
                                          c.id === col.id
                                            ? {
                                                ...c,
                                                inputMode: 'expression',
                                                inputExpression:
                                                  c.inputExpression ?? c.schemaPath ?? '',
                                                inputVariable:
                                                  c.inputVariable ||
                                                  `exprInput${colIdx + 1}`,
                                                requiredDecisionId: undefined,
                                              }
                                            : c
                                        ),
                                      }))
                                    }
                                    className={`px-1.5 py-0.5 cursor-pointer border-l border-slate-300 ${
                                      isExprMode
                                        ? 'bg-violet-600 text-white'
                                        : 'text-slate-600 hover:bg-slate-100'
                                    }`}
                                    title="Use a FEEL expression as input"
                                  >
                                    Expr
                                  </button>
                                </div>
                                {!isExprMode && (
                                  <button
                                    type="button"
                                    onClick={() => openEditParamModal('input', col.id)}
                                    title="Edit Parameter Properties"
                                    aria-label="Edit Input Parameter Properties"
                                    className="p-1 text-slate-500 hover:text-blue-700 hover:bg-blue-50 rounded cursor-pointer"
                                  >
                                    <SlidersHorizontal className="w-3.5 h-3.5" />
                                  </button>
                                )}
                                <button
                                  type="button"
                                  onClick={() =>
                                    updateDecision(activeDecision.id, (d) => ({
                                      ...d,
                                      inputs: d.inputs.filter((c) => c.id !== col.id),
                                    }))
                                  }
                                  className="p-1 text-slate-400 hover:text-red-600 rounded cursor-pointer"
                                  aria-label="Remove input parameter"
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                </button>
                              </div>
                            </div>
                            {isExprMode ? (
                              <div className="space-y-1.5">
                                <div className="flex items-center gap-1.5">
                                  <input
                                    type="text"
                                    value={col.inputVariable}
                                    onChange={(e) =>
                                      updateDecision(activeDecision.id, (d) => ({
                                        ...d,
                                        inputs: d.inputs.map((c) =>
                                          c.id === col.id
                                            ? { ...c, inputVariable: e.target.value }
                                            : c
                                        ),
                                      }))
                                    }
                                    placeholder="varName"
                                    title="Local variable name"
                                    className="flex-1 min-w-0 px-2 py-1 text-[11px] font-mono bg-white border border-slate-200 rounded"
                                  />
                                  <select
                                    value={col.typeRef}
                                    onChange={(e) =>
                                      updateDecision(activeDecision.id, (d) => ({
                                        ...d,
                                        inputs: d.inputs.map((c) =>
                                          c.id === col.id
                                            ? {
                                                ...c,
                                                typeRef: e.target.value as CamundaTypeRef,
                                              }
                                            : c
                                        ),
                                      }))
                                    }
                                    aria-label="Input expression return type"
                                    className="px-2 py-1 text-[11px] font-mono bg-white border border-slate-200 rounded"
                                  >
                                    <option value="string">string</option>
                                    <option value="integer">integer</option>
                                    <option value="long">long</option>
                                    <option value="double">double</option>
                                    <option value="boolean">boolean</option>
                                    <option value="date">date</option>
                                  </select>
                                </div>
                                <FeelAutocompleteInput
                                  value={col.inputExpression || ''}
                                  schemaVariables={schemaVariables}
                                  extraIdentifiers={feelExtraIdentifiers}
                                  onChange={(nextVal) =>
                                    updateDecision(activeDecision.id, (d) => ({
                                      ...d,
                                      inputs: d.inputs.map((c) =>
                                        c.id === col.id
                                          ? { ...c, inputExpression: nextVal }
                                          : c
                                      ),
                                    }))
                                  }
                                  spellCheck={false}
                                  placeholder="FEEL expression (e.g. applicant.income / 12)"
                                  ariaLabel="Input FEEL expression"
                                  className="w-full px-2 py-1 text-xs font-mono bg-white border border-violet-200 rounded focus:outline-none focus:ring-2 focus:ring-violet-600"
                                />
                              </div>
                            ) : (
                              <VariablePicker
                                value={col.schemaPath}
                                variables={schemaVariables}
                                databaseSources={databaseSources}
                                decisions={dmnModel.decisions}
                                suggestedItems={decisionSuggestions.inputItems}
                                suggestedGroupTitle="Related DRD & BPMN Task Inputs"
                                onSelect={(path, v) => handleBindInputColumn(col.id, path, v)}
                                onCreateVariable={(newVar) => {
                                  onCreateVariable(newVar);
                                  handleBindInputColumn(col.id, newVar.path, {
                                    path: newVar.path,
                                    friendlyName: newVar.friendlyName,
                                    field: {
                                      id: 'tmp',
                                      name: newVar.path.split('.').pop() || newVar.path,
                                      friendlyName: newVar.friendlyName,
                                      type: newVar.type,
                                      sourceKind: newVar.sourceKind,
                                      required: true,
                                      enumValues: newVar.enumValues,
                                    },
                                    type: newVar.type,
                                    camundaType: toCamundaTypeRef(newVar.type),
                                    sourceKind: newVar.sourceKind,
                                    sourceLabel: newVar.sourceKind,
                                    enumValues: newVar.enumValues,
                                    required: true,
                                  });
                                }}
                                compact
                                stacked
                              />
                            )}
                          </div>
                        );
                      })
                    )}
                  </div>
                </div>

                {/* Output Parameters */}
                <div className="bg-white border border-emerald-200 rounded-lg overflow-hidden">
                  <div className="px-4 py-2.5 bg-emerald-50/80 border-b border-emerald-200 flex items-center justify-between">
                    <div>
                      <h4 className="text-xs font-bold text-emerald-900">
                        Output Parameters ({activeDecision.outputs.length})
                      </h4>
                      <p className="text-[10px] text-emerald-700">
                        Click a parameter chip to insert its reference into the expression
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={addOutputColumn}
                      className="px-2.5 py-1 text-[11px] font-semibold text-emerald-700 bg-white hover:bg-emerald-100 border border-emerald-200 rounded flex items-center gap-1 cursor-pointer"
                    >
                      <Plus className="w-3 h-3" />
                      <span>Add Output</span>
                    </button>
                  </div>
                  <div className="p-3 space-y-2.5">
                    {activeDecision.outputs.map((col) => {
                      const boundVar = varByPath.get(col.schemaPath);
                      const liveType = boundVar?.camundaType || col.typeRef;
                      const token =
                        (col.name || col.schemaPath || '').split('.').pop() ||
                        col.name ||
                        'result';
                      return (
                        <div
                          key={col.id}
                          className="p-2.5 bg-slate-50 border border-slate-200 rounded-md space-y-2"
                        >
                          <div className="flex items-center justify-between gap-2">
                            <div className="min-w-0 flex items-center gap-1.5">
                              <button
                                type="button"
                                onClick={() => insertTokenIntoExpression(token)}
                                title={`Insert "${token}" into FEEL expression at cursor`}
                                className="px-2 py-0.5 text-[11px] font-mono font-semibold text-emerald-800 bg-emerald-100/80 hover:bg-emerald-200 border border-emerald-300 rounded cursor-pointer shrink-0"
                              >
                                + Insert
                              </button>
                              <span className="px-1 py-0.5 text-[9px] font-mono bg-emerald-100 text-emerald-800 rounded shrink-0">
                                {liveType}
                              </span>
                            </div>
                            <div className="flex items-center gap-1 shrink-0">
                              <button
                                type="button"
                                onClick={() => openEditParamModal('output', col.id)}
                                title="Edit Parameter Properties"
                                aria-label="Edit Output Parameter Properties"
                                className="p-1 text-slate-500 hover:text-emerald-700 hover:bg-emerald-50 rounded cursor-pointer"
                              >
                                <SlidersHorizontal className="w-3.5 h-3.5" />
                              </button>
                              <button
                                type="button"
                                disabled={activeDecision.outputs.length <= 1}
                                onClick={() => {
                                  const nextDec: DmnDecisionTable = {
                                    ...activeDecision,
                                    outputs: activeDecision.outputs.filter(
                                      (c) => c.id !== col.id
                                    ),
                                  };
                                  const { schema: nextSchema, decision: synced } =
                                    syncDecisionOutputObject(schema, nextDec);
                                  onChangeDmnAndSchema(
                                    {
                                      ...dmnModel,
                                      decisions: dmnModel.decisions.map((d) =>
                                        d.id === activeDecision.id ? synced : d
                                      ),
                                    },
                                    nextSchema
                                  );
                                }}
                                className="p-1 text-slate-400 hover:text-red-600 rounded cursor-pointer disabled:opacity-35 disabled:cursor-not-allowed"
                                aria-label="Remove output parameter"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          </div>
                          <VariablePicker
                            value={col.schemaPath}
                            variables={schemaVariables}
                            databaseSources={databaseSources}
                            decisions={dmnModel.decisions}
                            suggestedItems={decisionSuggestions.outputItems}
                            suggestedGroupTitle="Expected Downstream & Condition Outputs"
                            allowCreateDmnOutput
                            onSelect={(path, v) => handleBindOutputColumn(col.id, path, v)}
                            onCreateVariable={(newVar) => {
                              const outVar = {
                                ...newVar,
                                sourceKind: 'dmnOutput' as const,
                                sourceRef: activeDecision.id,
                              };
                              onCreateVariable(outVar);
                              const nextSchemaWithVar = addVariableToSchema(
                                schema,
                                outVar.path,
                                {
                                  friendlyName: outVar.friendlyName,
                                  type: outVar.type,
                                  sourceKind: outVar.sourceKind,
                                  sourceRef: outVar.sourceRef,
                                  dbColumn: outVar.dbColumn,
                                  enumValues: outVar.enumValues,
                                  defaultValue: outVar.defaultValue,
                                  description: outVar.description,
                                  required: true,
                                }
                              );
                              handleBindOutputColumn(
                                col.id,
                                newVar.path,
                                {
                                  path: newVar.path,
                                  friendlyName: newVar.friendlyName,
                                  field: {
                                    id: 'tmp',
                                    name: newVar.path.split('.').pop() || newVar.path,
                                    friendlyName: newVar.friendlyName,
                                    type: newVar.type,
                                    sourceKind: 'dmnOutput',
                                    sourceRef: activeDecision.id,
                                    required: false,
                                    enumValues: newVar.enumValues,
                                  },
                                  type: newVar.type,
                                  camundaType: toCamundaTypeRef(newVar.type),
                                  sourceKind: 'dmnOutput',
                                  sourceLabel: `DMN · ${activeDecision.name}`,
                                  enumValues: newVar.enumValues,
                                  required: false,
                                },
                                nextSchemaWithVar
                              );
                            }}
                            compact
                            stacked
                          />
                        </div>
                      );
                    })}
                  </div>
                </div>
              </div>

              {/* Right 7 cols: FEEL Formula Editor & Live Preview */}
              <div className="lg:col-span-7 bg-white border border-slate-200 rounded-lg p-4 flex flex-col space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h4 className="text-xs font-bold text-slate-900 flex items-center gap-1.5">
                      <ExpressionBracesIcon size={14} />
                      <span>FEEL Literal Expression</span>
                    </h4>
                    <p className="text-[11px] text-slate-500">
                      Click any Input or Output parameter on the left to insert it, or press Ctrl+Space for FEEL suggestions.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => setFeelGuideOpen(true)}
                    className="px-2.5 py-1 text-[11px] font-medium text-violet-700 bg-violet-50 hover:bg-violet-100 border border-violet-200 rounded flex items-center gap-1 cursor-pointer shrink-0"
                  >
                    <BookOpen className="w-3.5 h-3.5" />
                    <span>FEEL Guide</span>
                  </button>
                </div>

                {/* Quick FEEL snippets */}
                <div className="flex flex-wrap gap-1.5">
                  {[
                    { label: 'if ... then ... else', snippet: 'if condition then val1 else val2' },
                    { label: 'round(x, 2)', snippet: 'round(value, 2)' },
                    { label: 'sum(...)', snippet: 'sum(a, b)' },
                    { label: 'min(...)', snippet: 'min(a, b)' },
                    { label: 'max(...)', snippet: 'max(a, b)' },
                    { label: 'and', snippet: ' and ' },
                    { label: 'or', snippet: ' or ' },
                    { label: '=', snippet: ' = ' },
                    { label: '>=', snippet: ' >= ' },
                  ].map((chip) => (
                    <button
                      key={chip.label}
                      type="button"
                      onClick={() => insertTokenIntoExpression(chip.snippet)}
                      className="px-2 py-1 text-[11px] font-mono text-violet-700 bg-violet-50 hover:bg-violet-100 border border-violet-200 rounded cursor-pointer"
                    >
                      {chip.label}
                    </button>
                  ))}
                </div>

                <FeelAutocompleteInput
                  multiline
                  textareaRef={exprTextareaRef}
                  rows={8}
                  value={activeDecision.expressionText || ''}
                  schemaVariables={schemaVariables}
                  extraIdentifiers={feelExtraIdentifiers}
                  onChange={(nextVal) =>
                    updateDecision(activeDecision.id, (d) => ({
                      ...d,
                      expressionText: nextVal,
                    }))
                  }
                  onBlur={(e) => {
                    const isSingleBoolOutput =
                      activeDecision.outputs.length === 1 &&
                      activeDecision.outputs[0].typeRef === 'boolean';
                    const normalized = isSingleBoolOutput
                      ? normalizeDmnBooleanCell(e.target.value, 'boolean')
                      : normalizeBooleanKeywords(e.target.value);
                    if (normalized !== (activeDecision.expressionText || '')) {
                      updateDecision(activeDecision.id, (d) => ({
                        ...d,
                        expressionText: normalized,
                      }));
                    }
                  }}
                  spellCheck={false}
                  placeholder="e.g. round(loan.requestedAmount * 0.015, 2)"
                  ariaLabel="FEEL Literal Expression"
                  className="w-full p-3.5 font-mono text-xs leading-relaxed text-slate-900 bg-slate-50/60 border border-slate-200 rounded-md focus:outline-none focus:ring-2 focus:ring-violet-600 focus:bg-white"
                />

                {feelPreview && (
                  <div
                    className={`p-3 rounded-md text-xs flex items-start gap-2 border ${
                      feelPreview.ok
                        ? 'bg-emerald-50/70 border-emerald-200 text-emerald-900'
                        : 'bg-red-50 border-red-200 text-red-700'
                    }`}
                  >
                    {feelPreview.ok ? (
                      <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5 text-emerald-600" />
                    ) : (
                      <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-red-600" />
                    )}
                    <div className="min-w-0 flex-1">
                      {feelPreview.ok ? (
                        feelPreview.empty ? (
                          <span className="text-slate-600">
                            Enter a FEEL expression to evaluate against your Schema default payload.
                          </span>
                        ) : 'runtimeNote' in feelPreview && feelPreview.runtimeNote ? (
                          <div className="space-y-0.5">
                            <span className="font-semibold">FEEL Syntax Valid</span>
                            <p className="text-[11px] text-emerald-800/80">
                              Preview skipped with current sample defaults ({feelPreview.runtimeNote}).
                            </p>
                          </div>
                        ) : (
                          <div>
                            <span className="font-semibold">FEEL Preview Result: </span>
                            <code className="font-mono text-slate-900">
                              {JSON.stringify(feelPreview.value)}
                            </code>
                          </div>
                        )
                      ) : (
                        <div>
                          <span className="font-semibold">FEEL Syntax Error: </span>
                          <span>{feelPreview.error}</span>
                        </div>
                      )}
                    </div>
                  </div>
                )}
              </div>
            </div>
          </div>
        ) : (
          /* DMN Decision Table View */
          <div className="flex-1 overflow-auto p-5">
            {/* Decision Metadata Strip */}
            <div className="bg-white border border-slate-200 rounded-lg p-4 mb-4 flex flex-wrap items-end gap-4">
              <div className="flex-1 min-w-[220px]">
                <EditablePanelTitle
                  value={activeDecision.name}
                  subtitle="DMN Decision Table"
                  placeholder="Unnamed Decision"
                  ariaLabel="Decision Name"
                  onChange={(nextName) => commitDrdDecisionRename(activeDecision, nextName)}
                />
              </div>
              <div className="w-64">
                <label className="block text-[11px] font-medium text-slate-500 mb-1">
                  Decision ID (decisionRef)
                </label>
                <div className="flex items-center gap-1.5">
                  <input
                    type="text"
                    value={activeDecision.decisionKey}
                    onFocus={() => {
                      focusBaselineRef.current[`deckey:${activeDecision.id}`] =
                        activeDecision.decisionKey;
                    }}
                    onChange={(e) => {
                      updateDecision(activeDecision.id, (d) => ({
                        ...d,
                        decisionKey: e.target.value,
                      }));
                    }}
                    onBlur={() => {
                      const baseline =
                        focusBaselineRef.current[`deckey:${activeDecision.id}`];
                      delete focusBaselineRef.current[`deckey:${activeDecision.id}`];
                      if (baseline && baseline !== activeDecision.decisionKey) {
                        triggerRenameCheck(
                          'decisionKey',
                          baseline,
                          activeDecision.decisionKey,
                          activeDecision.name,
                          () =>
                            updateDecision(activeDecision.id, (d) => ({
                              ...d,
                              decisionKey: baseline,
                            }))
                        );
                      }
                    }}
                    placeholder="Auto-generated from name when empty"
                    className="flex-1 min-w-0 px-2.5 py-1.5 text-xs font-mono text-slate-900 border border-slate-200 rounded-md"
                  />
                  <button
                    type="button"
                    onClick={() => {
                      const oldKey = activeDecision.decisionKey;
                      const siblingIds = dmnModel.decisions
                        .filter((d) => d.id !== activeDecision.id)
                        .map((d) => d.decisionKey);
                      const nextKey = generatePrefixedId(
                        'Decision',
                        activeDecision.name || 'Decision',
                        siblingIds
                      );
                      if (nextKey === oldKey) return;
                      updateDecision(activeDecision.id, (d) => ({
                        ...d,
                        decisionKey: nextKey,
                      }));
                      triggerRenameCheck(
                        'decisionKey',
                        oldKey,
                        nextKey,
                        activeDecision.name,
                        () =>
                          updateDecision(activeDecision.id, (d) => ({
                            ...d,
                            decisionKey: oldKey,
                          }))
                      );
                    }}
                    title="Auto-generate Decision ID"
                    aria-label="Auto-generate Decision ID"
                    className="p-1.5 text-slate-600 hover:text-blue-600 bg-slate-100 hover:bg-blue-50 border border-slate-200 rounded-md cursor-pointer shrink-0"
                  >
                    <Wand2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            </div>

            {decisionDrawingRefs.length > 0 && (
              <div className="bg-white border border-slate-200 rounded-lg px-4 py-2.5 mb-4 flex flex-wrap items-center gap-2">
                <span className="text-[11px] font-semibold text-slate-600 shrink-0">
                  Referencing Drawings:
                </span>
                {sortByAlpha(decisionDrawingRefs, (item) => item.name).map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => handleOpenDrawingReference(item)}
                    className="px-2.5 py-1 text-xs font-medium text-blue-700 bg-blue-50 hover:bg-blue-100 border border-blue-200 rounded-md flex items-center gap-1.5 cursor-pointer"
                    title={`Open ${item.name}`}
                  >
                    <span className="text-[9px] font-bold uppercase text-blue-500">
                      {item.badge}
                    </span>
                    <span>{item.name}</span>
                  </button>
                ))}
              </div>
            )}

            {(diagnosticsByTarget.get(activeDecision.id) || []).length > 0 && (
              <div className="bg-white border border-slate-200 rounded-lg p-3 mb-4">
                <ObjectDiagnosticsPanel
                  diagnostics={diagnosticsByTarget.get(activeDecision.id) || []}
                  onFix={onFixDiagnostic}
                />
              </div>
            )}

            {/* Decision Table Grid */}
            <div className="bg-white border border-slate-300 rounded-lg overflow-x-auto">
              <table className="w-full border-collapse text-xs">
                <thead>
                  <tr className="border-b-2 border-slate-400">
                    <th className="w-16 px-3 py-2 text-left font-semibold text-slate-700 bg-slate-100 border-r-2 border-slate-400">
                      #
                    </th>
                    {activeDecision.inputs.map((col, colIdx) => {
                      const isExprMode = col.inputMode === 'expression';
                      const boundVar = isExprMode ? undefined : varByPath.get(col.schemaPath);
                      const isLastInput = colIdx === activeDecision.inputs.length - 1;
                      return (
                        <th
                          key={col.id}
                          className={`min-w-[235px] p-0 text-left align-top ${
                            isExprMode ? 'bg-violet-50/90' : 'bg-blue-100/80'
                          } ${
                            isLastInput
                              ? 'border-r-4 border-slate-500'
                              : isExprMode
                              ? 'border-r border-violet-200'
                              : 'border-r border-blue-200'
                          }`}
                        >
                          <div className="flex items-stretch h-full">
                            <div className="flex-1 min-w-0 p-2.5">
                              <div className="flex items-center justify-between gap-1.5 mb-1.5">
                                {isExprMode ? (
                                  <div className="flex items-center gap-1 min-w-0">
                                    <span className="text-[11px] font-bold text-violet-900 shrink-0">
                                      INPUT · Expr
                                    </span>
                                    <select
                                      value={col.typeRef}
                                      onChange={(e) => {
                                        const nextType = e.target.value as CamundaTypeRef;
                                        updateDecision(activeDecision.id, (d) => ({
                                          ...d,
                                          inputs: d.inputs.map((c) =>
                                            c.id === col.id
                                              ? {
                                                  ...c,
                                                  typeRef: nextType,
                                                }
                                              : c
                                          ),
                                          rules:
                                            nextType === 'boolean'
                                              ? d.rules.map((r) => ({
                                                  ...r,
                                                  inputEntries: {
                                                    ...r.inputEntries,
                                                    [col.id]: normalizeDmnBooleanCell(
                                                      r.inputEntries[col.id] ?? '',
                                                      'boolean'
                                                    ),
                                                  },
                                                }))
                                              : d.rules,
                                        }));
                                      }}
                                      aria-label="Expression input return type"
                                      className="px-1 py-0.5 text-[10px] font-mono font-semibold text-violet-900 bg-white/80 border border-violet-300 rounded cursor-pointer"
                                    >
                                      <option value="string">string</option>
                                      <option value="integer">integer</option>
                                      <option value="long">long</option>
                                      <option value="double">double</option>
                                      <option value="boolean">boolean</option>
                                      <option value="date">date</option>
                                    </select>
                                  </div>
                                ) : (
                                  <span className="text-[11px] font-bold text-blue-900 truncate">
                                    INPUT · {boundVar?.camundaType || col.typeRef}
                                    {col.requiredDecisionId ? ' · Chained DMN' : ''}
                                    {col.sourceKind === 'database' ? ' · DB' : ''}
                                  </span>
                                )}
                                <div className="flex items-center gap-1 shrink-0">
                                  <div className="inline-flex rounded border border-blue-300/80 bg-white overflow-hidden text-[10px] font-semibold">
                                    <button
                                      type="button"
                                      onClick={() => {
                                        const v = varByPath.get(col.schemaPath);
                                        const isBool = (v?.camundaType || col.typeRef) === 'boolean';
                                        updateDecision(activeDecision.id, (d) => ({
                                          ...d,
                                          inputs: d.inputs.map((c) =>
                                            c.id === col.id ? { ...c, inputMode: 'variable' } : c
                                          ),
                                          rules: isBool
                                            ? d.rules.map((r) => ({
                                                ...r,
                                                inputEntries: {
                                                  ...r.inputEntries,
                                                  [col.id]: normalizeDmnBooleanCell(
                                                    r.inputEntries[col.id] ?? '',
                                                    'boolean'
                                                  ),
                                                },
                                              }))
                                            : d.rules,
                                        }));
                                      }}
                                      className={`px-1.5 py-0.5 cursor-pointer ${
                                        !isExprMode
                                          ? 'bg-blue-600 text-white'
                                          : 'text-slate-600 hover:bg-slate-100'
                                      }`}
                                      title="Bind column to a schema variable"
                                    >
                                      Var
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => {
                                        const isBool = col.typeRef === 'boolean';
                                        updateDecision(activeDecision.id, (d) => ({
                                          ...d,
                                          inputs: d.inputs.map((c) =>
                                            c.id === col.id
                                              ? {
                                                  ...c,
                                                  inputMode: 'expression',
                                                  inputExpression:
                                                    c.inputExpression ?? c.schemaPath ?? '',
                                                  requiredDecisionId: undefined,
                                                }
                                              : c
                                          ),
                                          rules: isBool
                                            ? d.rules.map((r) => ({
                                                ...r,
                                                inputEntries: {
                                                  ...r.inputEntries,
                                                  [col.id]: normalizeDmnBooleanCell(
                                                    r.inputEntries[col.id] ?? '',
                                                    'boolean'
                                                  ),
                                                },
                                              }))
                                            : d.rules,
                                        }));
                                      }}
                                      className={`px-1.5 py-0.5 cursor-pointer border-l border-blue-200 ${
                                        isExprMode
                                          ? 'bg-violet-600 text-white'
                                          : 'text-slate-600 hover:bg-slate-100'
                                      }`}
                                      title="Use a FEEL expression as input"
                                    >
                                      Expr
                                    </button>
                                  </div>
                                  {!isExprMode && (
                                    <button
                                      type="button"
                                      onClick={() => openEditParamModal('input', col.id)}
                                      title="Edit parameter properties & enum options"
                                      aria-label="Edit input parameter properties"
                                      className="p-1 text-blue-700 hover:text-blue-950 hover:bg-blue-200/70 rounded cursor-pointer"
                                    >
                                      <SlidersHorizontal className="w-3.5 h-3.5" />
                                    </button>
                                  )}
                                  <button
                                    type="button"
                                    disabled={activeDecision.inputs.length <= 1}
                                    onClick={() =>
                                      updateDecision(activeDecision.id, (d) => ({
                                        ...d,
                                        inputs: d.inputs.filter((c) => c.id !== col.id),
                                      }))
                                    }
                                    className="text-blue-500 hover:text-red-600 cursor-pointer disabled:opacity-35 disabled:cursor-not-allowed disabled:hover:text-blue-500"
                                    title={
                                      activeDecision.inputs.length <= 1
                                        ? 'At least one input column is required'
                                        : 'Remove input column'
                                    }
                                    aria-label="Remove input column"
                                  >
                                    <Trash2 className="w-3.5 h-3.5" />
                                  </button>
                                </div>
                              </div>
                              {isExprMode ? (
                                <div className="space-y-1">
                                  <input
                                    type="text"
                                    value={col.label}
                                    onChange={(e) =>
                                      updateDecision(activeDecision.id, (d) => ({
                                        ...d,
                                        inputs: d.inputs.map((c) =>
                                          c.id === col.id ? { ...c, label: e.target.value } : c
                                        ),
                                      }))
                                    }
                                    placeholder="Column label..."
                                    aria-label="Expression input label"
                                    className="w-full px-2 py-1 text-[11px] font-medium text-slate-800 bg-white border border-violet-200 rounded focus:outline-none focus:ring-2 focus:ring-violet-600"
                                  />
                                  <FeelAutocompleteInput
                                    value={col.inputExpression || ''}
                                    schemaVariables={schemaVariables}
                                    extraIdentifiers={feelExtraIdentifiers}
                                    onChange={(nextVal) =>
                                      updateDecision(activeDecision.id, (d) => ({
                                        ...d,
                                        inputs: d.inputs.map((c) =>
                                          c.id === col.id
                                            ? { ...c, inputExpression: nextVal }
                                            : c
                                        ),
                                      }))
                                    }
                                    spellCheck={false}
                                    placeholder="e.g. applicant.income / 12"
                                    ariaLabel="Input FEEL expression"
                                    className="w-full px-2 py-1 text-xs font-mono text-violet-950 bg-white border border-violet-300 rounded focus:outline-none focus:ring-2 focus:ring-violet-600"
                                  />
                                </div>
                              ) : (
                                <>
                                  <VariablePicker
                                    value={col.schemaPath}
                                    variables={schemaVariables}
                                    databaseSources={databaseSources}
                                    decisions={dmnModel.decisions}
                                    suggestedItems={decisionSuggestions.inputItems}
                                    suggestedGroupTitle="Related DRD & BPMN Task Inputs"
                                    onSelect={(path, v) => handleBindInputColumn(col.id, path, v)}
                                    onCreateVariable={(newVar) => {
                                      onCreateVariable(newVar);
                                      const fakeVar: FlattenedSchemaVariable = {
                                        path: newVar.path,
                                        friendlyName: newVar.friendlyName,
                                        field: {
                                          id: 'tmp',
                                          name: newVar.path.split('.').pop() || newVar.path,
                                          friendlyName: newVar.friendlyName,
                                          type: newVar.type,
                                          sourceKind: newVar.sourceKind,
                                          required: true,
                                          enumValues: newVar.enumValues,
                                        },
                                        type: newVar.type,
                                        camundaType: toCamundaTypeRef(newVar.type),
                                        sourceKind: newVar.sourceKind,
                                        sourceLabel: newVar.sourceKind,
                                        enumValues: newVar.enumValues,
                                        required: true,
                                      };
                                      handleBindInputColumn(col.id, newVar.path, fakeVar);
                                    }}
                                    compact
                                    stacked
                                  />
                                  {boundVar?.enumValues && (
                                    <p className="mt-1 text-[10px] font-mono text-blue-800/80 truncate">
                                      Allowed: {sortByAlpha(boundVar.enumValues, (x) => x).join(' | ')}
                                    </p>
                                  )}
                                </>
                              )}
                            </div>
                            {isLastInput && (
                              <button
                                type="button"
                                onClick={addInputColumn}
                                title="Add input column"
                                aria-label="Add input column"
                                className="w-7 shrink-0 border-l border-blue-300 bg-blue-200/75 hover:bg-blue-200 text-blue-900 flex items-center justify-center cursor-pointer transition-colors"
                              >
                                <Plus className="w-3.5 h-3.5" />
                              </button>
                            )}
                          </div>
                        </th>
                      );
                    })}

                    {activeDecision.outputs.map((col, colIdx) => {
                      const boundVar = varByPath.get(col.schemaPath);
                      const isLastOutput = colIdx === activeDecision.outputs.length - 1;
                      return (
                        <th
                          key={col.id}
                          className={`min-w-[235px] p-0 text-left align-top bg-emerald-100/80 ${
                            isLastOutput
                              ? 'border-r-4 border-slate-500'
                              : 'border-r border-emerald-200'
                          }`}
                        >
                          <div className="flex items-stretch h-full">
                            <div className="flex-1 min-w-0 p-2.5">
                              <div className="flex items-center justify-between gap-1.5 mb-1.5">
                                <span className="text-[11px] font-bold text-emerald-900 truncate">
                                  OUTPUT · {boundVar?.camundaType || col.typeRef}
                                </span>
                                <div className="flex items-center gap-1 shrink-0">
                                  <button
                                    type="button"
                                    onClick={() => openEditParamModal('output', col.id)}
                                    title="Edit parameter properties & enum options"
                                    aria-label="Edit output parameter properties"
                                    className="p-1 text-emerald-700 hover:text-emerald-950 hover:bg-emerald-200/70 rounded cursor-pointer"
                                  >
                                    <SlidersHorizontal className="w-3.5 h-3.5" />
                                  </button>
                                  <button
                                    type="button"
                                    disabled={activeDecision.outputs.length <= 1}
                                    onClick={() => {
                                      const nextDec: DmnDecisionTable = {
                                        ...activeDecision,
                                        outputs: activeDecision.outputs.filter(
                                          (c) => c.id !== col.id
                                        ),
                                      };
                                      const { schema: nextSchema, decision: synced } =
                                        syncDecisionOutputObject(schema, nextDec);
                                      onChangeDmnAndSchema(
                                        {
                                          ...dmnModel,
                                          decisions: dmnModel.decisions.map((d) =>
                                            d.id === activeDecision.id ? synced : d
                                          ),
                                        },
                                        nextSchema
                                      );
                                    }}
                                    className="text-emerald-600 hover:text-red-600 cursor-pointer disabled:opacity-35 disabled:cursor-not-allowed disabled:hover:text-emerald-600"
                                    title={
                                      activeDecision.outputs.length <= 1
                                        ? 'At least one output column is required'
                                        : 'Remove output column'
                                    }
                                    aria-label="Remove output column"
                                  >
                                    <Trash2 className="w-3.5 h-3.5" />
                                  </button>
                                </div>
                              </div>
                              <VariablePicker
                                value={col.schemaPath}
                                variables={schemaVariables}
                                databaseSources={databaseSources}
                                decisions={dmnModel.decisions}
                                suggestedItems={decisionSuggestions.outputItems}
                                suggestedGroupTitle="Expected Downstream & Condition Outputs"
                                allowCreateDmnOutput
                                onSelect={(path, v) => handleBindOutputColumn(col.id, path, v)}
                                onCreateVariable={(newVar) => {
                                  const outVar = {
                                    ...newVar,
                                    sourceKind: 'dmnOutput' as const,
                                    sourceRef: activeDecision.id,
                                  };
                                  onCreateVariable(outVar);
                                  const nextSchemaWithVar = addVariableToSchema(
                                    schema,
                                    outVar.path,
                                    {
                                      friendlyName: outVar.friendlyName,
                                      type: outVar.type,
                                      sourceKind: outVar.sourceKind,
                                      sourceRef: outVar.sourceRef,
                                      dbColumn: outVar.dbColumn,
                                      enumValues: outVar.enumValues,
                                      defaultValue: outVar.defaultValue,
                                      description: outVar.description,
                                      required: true,
                                    }
                                  );
                                  const fakeVar: FlattenedSchemaVariable = {
                                    path: newVar.path,
                                    friendlyName: newVar.friendlyName,
                                    field: {
                                      id: 'tmp',
                                      name: newVar.path.split('.').pop() || newVar.path,
                                      friendlyName: newVar.friendlyName,
                                      type: newVar.type,
                                      sourceKind: 'dmnOutput',
                                      sourceRef: activeDecision.id,
                                      required: false,
                                      enumValues: newVar.enumValues,
                                    },
                                    type: newVar.type,
                                    camundaType: toCamundaTypeRef(newVar.type),
                                    sourceKind: 'dmnOutput',
                                    sourceLabel: 'DMN Output',
                                    enumValues: newVar.enumValues,
                                    required: false,
                                  };
                                  handleBindOutputColumn(
                                    col.id,
                                    newVar.path,
                                    fakeVar,
                                    nextSchemaWithVar
                                  );
                                }}
                                compact
                                stacked
                              />
                              {(boundVar?.enumValues || col.allowedValues) && (
                                <p className="mt-1 text-[10px] font-mono text-emerald-800/80 truncate">
                                  Enum:{' '}
                                  {sortByAlpha(
                                    boundVar?.enumValues || col.allowedValues || [],
                                    (x) => x
                                  ).join(' | ')}
                                </p>
                              )}
                            </div>
                            {isLastOutput && (
                              <button
                                type="button"
                                onClick={addOutputColumn}
                                title="Add output column"
                                aria-label="Add output column"
                                className="w-7 shrink-0 border-l border-emerald-300 bg-emerald-200/75 hover:bg-emerald-200 text-emerald-900 flex items-center justify-center cursor-pointer transition-colors"
                              >
                                <Plus className="w-3.5 h-3.5" />
                              </button>
                            )}
                          </div>
                        </th>
                      );
                    })}

                    <th className="min-w-[160px] px-3 py-2 text-left font-bold text-amber-900 bg-amber-100/75 border-r border-amber-200">
                      Annotation
                    </th>
                    <th className="w-16 px-2 py-2 bg-amber-100/75" />
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200">
                  {activeDecision.rules.map((rule, rowIdx) => {
                    const dragFromIdx = draggingRuleId
                      ? activeDecision.rules.findIndex((r) => r.id === draggingRuleId)
                      : -1;
                    const isDraggingRow = draggingRuleId === rule.id;
                    const isDropTarget =
                      Boolean(draggingRuleId) &&
                      dragOverRuleId === rule.id &&
                      draggingRuleId !== rule.id;
                    const dropIndicatorClass = isDropTarget
                      ? dragFromIdx < rowIdx
                        ? 'shadow-[inset_0_-2px_0_0_#2563eb]'
                        : 'shadow-[inset_0_2px_0_0_#2563eb]'
                      : '';

                    return (
                      <tr
                        key={rule.id}
                        onMouseEnter={() => {
                          if (draggingRuleId) setDragOverRuleId(rule.id);
                        }}
                        onMouseMove={() => {
                          if (draggingRuleId && dragOverRuleId !== rule.id) {
                            setDragOverRuleId(rule.id);
                          }
                        }}
                        className={`transition-colors ${
                          isDraggingRow ? 'opacity-60' : ''
                        } ${dropIndicatorClass}`}
                      >
                        <td className="px-2 py-2 font-mono text-slate-600 font-semibold tabular-nums bg-slate-50 border-r-2 border-slate-400 select-none">
                          <div className="flex items-center gap-1">
                            <button
                              type="button"
                              onMouseDown={(e) => {
                                e.preventDefault();
                                setDraggingRuleId(rule.id);
                                setDragOverRuleId(rule.id);
                              }}
                              className="p-0.5 text-slate-400 hover:text-slate-700 cursor-grab active:cursor-grabbing rounded hover:bg-slate-200/70"
                              title="Drag to reorder rule"
                              aria-label={`Reorder rule ${rowIdx + 1}`}
                            >
                              <GripVertical className="w-3.5 h-3.5" />
                            </button>
                            <span>{rowIdx + 1}</span>
                          </div>
                        </td>
                        {activeDecision.inputs.map((col, colIdx) => {
                          const isExprMode = col.inputMode === 'expression';
                          const schemaVar = isExprMode
                            ? undefined
                            : varByPath.get(col.schemaPath);
                          const effectiveType = schemaVar?.camundaType || col.typeRef;
                          const cellVal = rule.inputEntries[col.id] ?? '';
                          const check = validateUnaryTest(
                            cellVal,
                            effectiveType,
                            schemaVar?.enumValues
                          );
                          const isLastInput = colIdx === activeDecision.inputs.length - 1;
                          return (
                            <td
                              key={col.id}
                              className={`p-1.5 align-top ${
                                isLastInput
                                  ? 'border-r-4 border-slate-500'
                                  : 'border-r border-blue-200'
                              } ${!check.valid ? 'bg-red-100/80' : 'bg-blue-50/55 hover:bg-blue-50'}`}
                            >
                              <FeelAutocompleteInput
                                value={cellVal}
                                schemaVariables={schemaVariables}
                                extraIdentifiers={feelExtraIdentifiers}
                                manualOnly={effectiveType === 'boolean'}
                                placeholder="-"
                                onChange={(nextVal) =>
                                  updateDecision(activeDecision.id, (d) => ({
                                    ...d,
                                    rules: d.rules.map((r) =>
                                      r.id === rule.id
                                        ? {
                                            ...r,
                                            inputEntries: {
                                              ...r.inputEntries,
                                              [col.id]: nextVal,
                                            },
                                          }
                                        : r
                                    ),
                                  }))
                                }
                                onBlur={(e) => {
                                  if (effectiveType !== 'boolean') return;
                                  const normalized = normalizeDmnBooleanCell(
                                    e.target.value,
                                    effectiveType
                                  );
                                  if (normalized !== cellVal) {
                                    updateDecision(activeDecision.id, (d) => ({
                                      ...d,
                                      rules: d.rules.map((r) =>
                                        r.id === rule.id
                                          ? {
                                              ...r,
                                              inputEntries: {
                                                ...r.inputEntries,
                                                [col.id]: normalized,
                                              },
                                            }
                                          : r
                                      ),
                                    }));
                                  }
                                }}
                                onKeyDown={(e) => {
                                  if (e.key === 'Enter') {
                                    e.currentTarget.blur();
                                  }
                                }}
                                className={`w-full px-2 py-1.5 font-mono text-xs rounded border focus:outline-none focus:ring-2 focus:ring-blue-600 focus:bg-white ${
                                  check.valid
                                    ? 'border-transparent hover:border-blue-200 bg-transparent text-slate-900'
                                    : 'border-red-400 bg-white text-red-700'
                                }`}
                              />
                              {schemaVar?.enumValues && (
                                <div className="mt-1 flex flex-wrap gap-1 px-1">
                                  {sortByAlpha(schemaVar.enumValues, (x) => x).map((opt) => (
                                    <button
                                      key={opt}
                                      type="button"
                                      onClick={() =>
                                        updateDecision(activeDecision.id, (d) => ({
                                          ...d,
                                          rules: d.rules.map((r) =>
                                            r.id === rule.id
                                              ? {
                                                  ...r,
                                                  inputEntries: {
                                                    ...r.inputEntries,
                                                    [col.id]: `"${opt}"`,
                                                  },
                                                }
                                              : r
                                          ),
                                        }))
                                      }
                                      className="text-[10px] font-mono text-blue-700/80 hover:text-blue-700 cursor-pointer underline decoration-blue-200"
                                    >
                                      {opt}
                                    </button>
                                  ))}
                                </div>
                              )}
                              {!check.valid && (
                                <p className="mt-1 px-1 text-[10px] text-red-700 flex items-start gap-1">
                                  <AlertCircle className="w-3 h-3 shrink-0 mt-0.5" />
                                  <span>{check.error}</span>
                                </p>
                              )}
                            </td>
                          );
                        })}

                        {activeDecision.outputs.map((col, colIdx) => {
                          const schemaVar = varByPath.get(col.schemaPath);
                          const effectiveType = schemaVar?.camundaType || col.typeRef;
                          const enumOpts = schemaVar?.enumValues || col.allowedValues;
                          const cellVal = rule.outputEntries[col.id] ?? '';
                          const isLastOutput = colIdx === activeDecision.outputs.length - 1;
                          return (
                            <td
                              key={col.id}
                              className={`p-1.5 align-top bg-emerald-50/55 hover:bg-emerald-50 ${
                                isLastOutput
                                  ? 'border-r-4 border-slate-500'
                                  : 'border-r border-emerald-200'
                              }`}
                            >
                              {enumOpts && enumOpts.length > 0 ? (
                                <select
                                  value={cellVal.replace(/^["']|["']$/g, '')}
                                  onChange={(e) =>
                                    updateDecision(activeDecision.id, (d) => ({
                                      ...d,
                                      rules: d.rules.map((r) =>
                                        r.id === rule.id
                                          ? {
                                              ...r,
                                              outputEntries: {
                                                ...r.outputEntries,
                                                [col.id]: `"${e.target.value}"`,
                                              },
                                            }
                                          : r
                                      ),
                                    }))
                                  }
                                  className="w-full px-2 py-1.5 font-mono text-xs bg-white border border-emerald-200 rounded focus:outline-none focus:ring-2 focus:ring-emerald-600"
                                >
                                  <option value="">Select enum...</option>
                                  {sortByAlpha(enumOpts, (x) => x).map((opt) => (
                                    <option key={opt} value={opt}>
                                      "{opt}"
                                    </option>
                                  ))}
                                </select>
                              ) : (
                                <FeelAutocompleteInput
                                  value={cellVal}
                                  schemaVariables={schemaVariables}
                                  extraIdentifiers={feelExtraIdentifiers}
                                  manualOnly={effectiveType === 'boolean'}
                                  placeholder="Value..."
                                  onChange={(nextVal) =>
                                    updateDecision(activeDecision.id, (d) => ({
                                      ...d,
                                      rules: d.rules.map((r) =>
                                        r.id === rule.id
                                          ? {
                                              ...r,
                                              outputEntries: {
                                                ...r.outputEntries,
                                                [col.id]: nextVal,
                                              },
                                            }
                                          : r
                                      ),
                                    }))
                                  }
                                  onBlur={(e) => {
                                    if (effectiveType !== 'boolean') return;
                                    const normalized = normalizeDmnBooleanCell(
                                      e.target.value,
                                      effectiveType
                                    );
                                    if (normalized !== cellVal) {
                                      updateDecision(activeDecision.id, (d) => ({
                                        ...d,
                                        rules: d.rules.map((r) =>
                                          r.id === rule.id
                                            ? {
                                                ...r,
                                                outputEntries: {
                                                  ...r.outputEntries,
                                                  [col.id]: normalized,
                                                },
                                              }
                                            : r
                                        ),
                                      }));
                                    }
                                  }}
                                  onKeyDown={(e) => {
                                    if (e.key === 'Enter') {
                                      e.currentTarget.blur();
                                    }
                                  }}
                                  className="w-full px-2 py-1.5 font-mono text-xs text-slate-900 bg-transparent border border-transparent hover:border-emerald-200 rounded focus:outline-none focus:ring-2 focus:ring-emerald-600 focus:bg-white"
                                />
                              )}
                            </td>
                          );
                        })}

                        <td className="p-1.5 bg-amber-50/45 hover:bg-amber-50 border-r border-amber-200">
                          <input
                            type="text"
                            value={rule.annotation || ''}
                            onChange={(e) =>
                              updateDecision(activeDecision.id, (d) => ({
                                ...d,
                                rules: d.rules.map((r) =>
                                  r.id === rule.id ? { ...r, annotation: e.target.value } : r
                                ),
                              }))
                            }
                            placeholder="Rule note..."
                            className="w-full px-2 py-1.5 text-xs text-slate-800 bg-transparent border border-transparent hover:border-amber-200 rounded focus:outline-none focus:ring-2 focus:ring-amber-500 focus:bg-white"
                          />
                        </td>
                        <td className="p-1.5 text-center bg-amber-50/45">
                          <div className="flex items-center justify-center gap-1">
                            <button
                              type="button"
                              onClick={() => duplicateRuleRow(rule.id)}
                              className="p-1 text-slate-400 hover:text-blue-600 cursor-pointer rounded hover:bg-blue-50"
                              title="Duplicate rule"
                              aria-label={`Duplicate rule ${rowIdx + 1}`}
                            >
                              <Copy className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              disabled={activeDecision.rules.length <= 1}
                              onClick={() =>
                                updateDecision(activeDecision.id, (d) => ({
                                  ...d,
                                  rules: d.rules.filter((r) => r.id !== rule.id),
                                }))
                              }
                              className="p-1 text-slate-400 hover:text-red-600 cursor-pointer rounded hover:bg-red-50 disabled:opacity-35 disabled:cursor-not-allowed disabled:hover:bg-transparent disabled:hover:text-slate-400"
                              title={
                                activeDecision.rules.length <= 1
                                  ? 'At least one rule is required'
                                  : 'Delete rule'
                              }
                              aria-label={`Delete rule ${rowIdx + 1}`}
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                  <tr className="border-t border-slate-200 bg-slate-50/50 hover:bg-blue-50/50 transition-colors">
                    <td
                      colSpan={
                        activeDecision.inputs.length + activeDecision.outputs.length + 3
                      }
                      className="p-0"
                    >
                      <button
                        type="button"
                        onClick={addRuleRow}
                        className="w-full px-3 py-2 text-xs font-medium text-slate-600 hover:text-blue-700 flex items-center gap-1.5 cursor-pointer"
                        aria-label="Add rule"
                      >
                        <Plus className="w-3.5 h-3.5" />
                        <span>Add Rule</span>
                      </button>
                    </td>
                  </tr>
                </tbody>
              </table>
            </div>
          </div>
        )
      ) : (
        /* DRD Graph View + Inspector */
        <div className="flex-1 flex min-h-0 overflow-hidden">
          <div className="flex-1 relative min-h-0 flex overflow-hidden">
            <div
              ref={drdScrollRef}
              className="flex-1 relative canvas-dot-grid overflow-auto"
              onScroll={(e) => {
                const el = e.currentTarget;
                setCanvasViewport({
                  scrollLeft: el.scrollLeft,
                  scrollTop: el.scrollTop,
                  clientWidth: el.clientWidth,
                  clientHeight: el.clientHeight,
                });
              }}
              onDragOver={handleDrdDragOver}
              onDragLeave={(e) => {
                if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
                  setDrdDropHint(null);
                }
              }}
              onDrop={handleDrdDrop}
              onClick={() => {
                if (didDragRef.current) {
                  didDragRef.current = false;
                  return;
                }
                setDrdSelected(null);
                setDrdSelectedItems([]);
                setConnectingFrom(null);
              }}
            >
              {drdDropHint && (
                <div className="pointer-events-none fixed top-20 left-1/2 -translate-x-1/2 z-30 bg-blue-600 text-white px-3.5 py-1.5 rounded-md shadow-md text-xs font-medium">
                  {drdDropHint}
                </div>
              )}
              <div
                className="relative"
                style={{ width: drdCanvasWidth, height: drdCanvasHeight }}
              >
                <svg
                  ref={svgRef}
                  width={drdCanvasWidth}
                  height={drdCanvasHeight}
                  className="block"
                  onMouseDown={(e) => {
                    didDragRef.current = false;
                    if (e.target === e.currentTarget && svgRef.current && e.button === 0) {
                      const rect = svgRef.current.getBoundingClientRect();
                      const x = e.clientX - rect.left;
                      const y = e.clientY - rect.top;
                      setMarquee({ startX: x, startY: y, curX: x, curY: y });
                    }
                  }}
                  onMouseMove={handleSvgMouseMove}
                  onMouseUp={() => {
                    if (draggingEdgeEnd) {
                      const target = findDrdDropTargetForEnd(
                        draggingEdgeEnd.curX,
                        draggingEdgeEnd.curY,
                        draggingEdgeEnd.kind
                      );
                      if (draggingEdgeEnd.kind === 'requirement' && target && target.kind !== 'annotation') {
                        const req = dmnModel.requirements.find((r) => r.id === draggingEdgeEnd.id);
                        if (req) {
                          const nextSourceId =
                            draggingEdgeEnd.end === 'source' ? target.id : req.sourceId;
                          const nextTargetId =
                            draggingEdgeEnd.end === 'target' ? target.id : req.targetDecisionId;
                          if (
                            nextSourceId !== nextTargetId &&
                            (nextSourceId !== req.sourceId || nextTargetId !== req.targetDecisionId)
                          ) {
                            const srcKind =
                              draggingEdgeEnd.end === 'source'
                                ? target.kind
                                : (resolveDrdKindById(req.sourceId) as DrdNodeKind | null) || 'inputData';
                            const nextKind: DmnRequirementEdge['kind'] =
                              srcKind === 'decision'
                                ? 'requiredDecision'
                                : srcKind === 'knowledgeSource'
                                ? 'authorityRequirement'
                                : srcKind === 'bkm'
                                ? 'knowledgeRequirement'
                                : 'requiredInput';
                            const withoutOld: DmnModel = {
                              ...dmnModel,
                              requirements: dmnModel.requirements.filter((r) => r.id !== req.id),
                            };
                            const targetIsDecision = dmnModel.decisions.some((d) => d.id === nextTargetId);
                            let updated = targetIsDecision
                              ? connectDrdNodesAndSyncInputs(
                                  withoutOld,
                                  srcKind,
                                  nextSourceId,
                                  nextTargetId,
                                  schemaVariables,
                                  databaseSources
                                )
                              : {
                                  ...withoutOld,
                                  requirements: [
                                    ...withoutOld.requirements,
                                    {
                                      id: req.id,
                                      sourceId: nextSourceId,
                                      targetDecisionId: nextTargetId,
                                      kind: nextKind,
                                    },
                                  ],
                                };
                            const createdReq = updated.requirements.find(
                              (r) => r.sourceId === nextSourceId && r.targetDecisionId === nextTargetId
                            );
                            if (createdReq) {
                              setDrdSelected({ kind: 'requirement', id: createdReq.id });
                            }
                            onChangeDmnModel(updated);
                          }
                        }
                      } else if (draggingEdgeEnd.kind === 'association' && target) {
                        const assoc = (dmnModel.associations || []).find(
                          (a) => a.id === draggingEdgeEnd.id
                        );
                        if (assoc) {
                          const nextSourceId =
                            draggingEdgeEnd.end === 'source' ? target.id : assoc.sourceId;
                          const nextTargetId =
                            draggingEdgeEnd.end === 'target' ? target.id : assoc.targetId;
                          if (
                            nextSourceId !== nextTargetId &&
                            (nextSourceId !== assoc.sourceId || nextTargetId !== assoc.targetId)
                          ) {
                            onChangeDmnModel({
                              ...dmnModel,
                              associations: (dmnModel.associations || []).map((a) =>
                                a.id === assoc.id
                                  ? {
                                      ...a,
                                      sourceId: nextSourceId,
                                      targetId: nextTargetId,
                                      waypoints: undefined,
                                    }
                                  : a
                              ),
                            });
                          }
                        }
                      }
                      setDraggingEdgeEnd(null);
                    }
                    if (marquee) {
                      const x1 = Math.min(marquee.startX, marquee.curX);
                      const y1 = Math.min(marquee.startY, marquee.curY);
                      const x2 = Math.max(marquee.startX, marquee.curX);
                      const y2 = Math.max(marquee.startY, marquee.curY);
                      if (x2 - x1 > 5 || y2 - y1 > 5) {
                        const hits: DrdMultiSelectionEntry[] = [];
                        const overlaps = (ix: number, iy: number, iw: number, ih: number) =>
                          ix + iw >= x1 && ix <= x2 && iy + ih >= y1 && iy <= y2;
                        drdDecisions.forEach((d) => {
                          const dim = getDrdDimensions('decision', d);
                          if (overlaps(d.x, d.y, dim.w, dim.h)) hits.push({ kind: 'decision', id: d.id });
                        });
                        drdInputData.forEach((i) => {
                          const dim = getDrdDimensions('inputData', i);
                          if (overlaps(i.x, i.y, dim.w, dim.h)) hits.push({ kind: 'inputData', id: i.id });
                        });
                        drdKnowledgeSources.forEach((k) => {
                          const dim = getDrdDimensions('knowledgeSource', k);
                          if (overlaps(k.x, k.y, dim.w, dim.h)) hits.push({ kind: 'knowledgeSource', id: k.id });
                        });
                        drdBkms.forEach((b) => {
                          const dim = getDrdDimensions('bkm', b);
                          if (overlaps(b.x, b.y, dim.w, dim.h)) hits.push({ kind: 'bkm', id: b.id });
                        });
                        drdDecisionServices.forEach((ds) => {
                          const dim = getDrdDimensions('decisionService', ds);
                          if (overlaps(ds.x, ds.y, dim.w, dim.h)) hits.push({ kind: 'decisionService', id: ds.id });
                        });
                        drdAnnotations.forEach((a) => {
                          if (overlaps(a.x, a.y, a.width || 160, a.height || 50)) {
                            hits.push({ kind: 'annotation', id: a.id });
                          }
                        });
                        setDrdSelectedItems(hits);
                        setDrdSelected(hits[0] ?? null);
                        if (hits[0]?.kind === 'decision') {
                          onSelectDecision(hits[0].id);
                        }
                      }
                      setMarquee(null);
                    }
                    setDraggingNode(null);
                    setResizingDrdNode(null);
                    setDraggingDrdJoint(null);
                    setPendingDrdLineJoint(null);
                  }}
                  onMouseLeave={() => {
                    setMarquee(null);
                    setDraggingNode(null);
                    setDraggingEdgeEnd(null);
                    setResizingDrdNode(null);
                    setDraggingDrdJoint(null);
                    setPendingDrdLineJoint(null);
                  }}
                >
                  <defs>
                    <marker
                      id="drd-arrow"
                      viewBox="0 0 10 10"
                      refX="9"
                      refY="5"
                      markerWidth="7"
                      markerHeight="7"
                      orient="auto-start-reverse"
                    >
                      <path d="M 0 0 L 10 5 L 0 10 z" fill="#334155" />
                    </marker>
                    <marker
                      id="drd-arrow-auth"
                      viewBox="0 0 10 10"
                      refX="9"
                      refY="5"
                      markerWidth="7"
                      markerHeight="7"
                      orient="auto-start-reverse"
                    >
                      <path
                        d="M 1 1 L 9 5 L 1 9"
                        fill="none"
                        stroke="#64748b"
                        strokeWidth="1.6"
                        strokeLinecap="round"
                        strokeLinejoin="round"
                      />
                    </marker>
                    <marker
                      id="drd-arrow-know"
                      viewBox="0 0 10 10"
                      refX="9"
                      refY="5"
                      markerWidth="7"
                      markerHeight="7"
                      orient="auto-start-reverse"
                    >
                      <path
                        d="M 1 1 L 9 5 L 1 9"
                        fill="none"
                        stroke="#0f766e"
                        strokeWidth="1.6"
                        strokeLinecap="round"
                        strokeLinejoin="round"
                      />
                    </marker>
                    <marker
                      id="drd-arrow-active"
                      viewBox="0 0 10 10"
                      refX="9"
                      refY="5"
                      markerWidth="7"
                      markerHeight="7"
                      orient="auto-start-reverse"
                    >
                      <path d="M 0 0 L 10 5 L 0 10 z" fill="#2563eb" />
                    </marker>
                    <marker
                      id="drd-arrow-error"
                      viewBox="0 0 10 10"
                      refX="9"
                      refY="5"
                      markerWidth="7"
                      markerHeight="7"
                      orient="auto-start-reverse"
                    >
                      <path d="M 0 0 L 10 5 L 0 10 z" fill="#dc2626" />
                    </marker>
                    <marker
                      id="drd-arrow-open-error"
                      viewBox="0 0 10 10"
                      refX="9"
                      refY="5"
                      markerWidth="7"
                      markerHeight="7"
                      orient="auto-start-reverse"
                    >
                      <path
                        d="M 1 1 L 9 5 L 1 9"
                        fill="none"
                        stroke="#dc2626"
                        strokeWidth="1.6"
                        strokeLinecap="round"
                        strokeLinejoin="round"
                      />
                    </marker>
                  </defs>

                  {/* Decision Service Containers */}
                  {drdDecisionServices.map((ds) => {
                    const { w, h } = getDrdDimensions('decisionService', ds);
                    const isSel =
                      (drdSelected?.kind === 'decisionService' && drdSelected.id === ds.id) ||
                      drdSelectedItems.some((s) => s.kind === 'decisionService' && s.id === ds.id);
                    const dsDiags = diagnosticsByTarget.get(ds.id) || [];
                    const hasErr = dsDiags.some((d) => d.severity === 'error');
                    const hasWarn = !hasErr && dsDiags.some((d) => d.severity === 'warning');
                    const strokeColor = hasErr
                      ? '#dc2626'
                      : isSel
                      ? '#2563eb'
                      : hasWarn
                      ? '#d97706'
                      : '#475569';
                    return (
                      <g
                        key={ds.id}
                        transform={`translate(${ds.x}, ${ds.y})`}
                        onClick={(e) => {
                          e.stopPropagation();
                          handleDrdNodeClick('decisionService', ds.id, e);
                        }}
                        onMouseDown={(e) => {
                          if (e.button !== 0 || connectingFrom) return;
                          const rect = svgRef.current?.getBoundingClientRect();
                          if (!rect) return;
                          const groupStart = buildDrdGroupStartMap('decisionService', ds.id, ds.x, ds.y);
                          const { reqStartRoutes, assocStartRoutes } = snapshotDrdRoutes(groupStart);
                          setDraggingNode({
                            kind: 'decisionService',
                            id: ds.id,
                            offsetX: e.clientX - rect.left - ds.x,
                            offsetY: e.clientY - rect.top - ds.y,
                            baseX: ds.x,
                            baseY: ds.y,
                            w,
                            h,
                            groupStart,
                            reqStartRoutes,
                            assocStartRoutes,
                          });
                        }}
                        className="cursor-pointer"
                      >
                        <rect
                          width={w}
                          height={h}
                          rx={10}
                          fill={getObjectColorPreset(ds.backgroundColor).fill}
                          fillOpacity={0.82}
                          stroke={strokeColor}
                          strokeWidth={isSel ? 2.5 : 1.75}
                        />
                        <line
                          x1={0}
                          y1={h / 2}
                          x2={w}
                          y2={h / 2}
                          stroke="#94a3b8"
                          strokeWidth={1.25}
                          strokeDasharray="6 4"
                        />
                        <text x={12} y={20} className="text-xs font-semibold fill-slate-800">
                          {ds.name}
                        </text>
                        {(hasErr || hasWarn) && (
                          <g transform={`translate(${w - 8}, -6)`}>
                            <circle cx={8} cy={8} r={8} fill={hasErr ? '#dc2626' : '#d97706'} />
                            <text
                              x={8}
                              y={11.5}
                              textAnchor="middle"
                              className="text-[10px] font-bold fill-white tabular-nums"
                            >
                              {dsDiags.length}
                            </text>
                          </g>
                        )}
                        {drdSelected?.kind === 'decisionService' &&
                          drdSelected.id === ds.id &&
                          drdSelectedItems.length <= 1 &&
                          !connectingFrom &&
                          (
                            [
                              { handle: 'nw', cx: 0, cy: 0, cursor: 'cursor-nwse-resize' },
                              { handle: 'n', cx: w / 2, cy: 0, cursor: 'cursor-ns-resize' },
                              { handle: 'ne', cx: w, cy: 0, cursor: 'cursor-nesw-resize' },
                              { handle: 'e', cx: w, cy: h / 2, cursor: 'cursor-ew-resize' },
                              { handle: 'se', cx: w, cy: h, cursor: 'cursor-nwse-resize' },
                              { handle: 's', cx: w / 2, cy: h, cursor: 'cursor-ns-resize' },
                              { handle: 'sw', cx: 0, cy: h, cursor: 'cursor-nesw-resize' },
                              { handle: 'w', cx: 0, cy: h / 2, cursor: 'cursor-ew-resize' },
                            ] as const
                          ).map((rh) => (
                            <rect
                              key={rh.handle}
                              x={rh.cx - 4}
                              y={rh.cy - 4}
                              width={8}
                              height={8}
                              rx={1.5}
                              fill="#ffffff"
                              stroke="#2563eb"
                              strokeWidth={1.6}
                              className={rh.cursor}
                              onClick={(e) => e.stopPropagation()}
                              onMouseDown={(e) => {
                                e.stopPropagation();
                                const rect = svgRef.current?.getBoundingClientRect();
                                if (!rect) return;
                                const { reqStartRoutes, assocStartRoutes } = snapshotDrdRoutes({
                                  [`decisionService:${ds.id}`]: { x: ds.x, y: ds.y },
                                });
                                setResizingDrdNode({
                                  kind: 'decisionService',
                                  id: ds.id,
                                  handle: rh.handle,
                                  startMouseX: e.clientX - rect.left,
                                  startMouseY: e.clientY - rect.top,
                                  origX: ds.x,
                                  origY: ds.y,
                                  origW: w,
                                  origH: h,
                                  reqStartRoutes,
                                  assocStartRoutes,
                                });
                              }}
                            />
                          ))}
                      </g>
                    );
                  })}

                  {/* DRD Requirement Edges (Waypoints + Straight Fallback) */}
                  {drdRequirements.map((edge) => {
                    const pts = getDrdEdgeEndpoints(edge);
                    if (!pts) return null;
                    const fullPts =
                      pts.waypoints && pts.waypoints.length >= 2
                        ? pts.waypoints
                        : [pts.p1, pts.p2];
                    const srcResolved = resolveDrdShapeInModelAny(dmnModel, edge.sourceId);
                    const tgtResolved = resolveDrdShapeInModelAny(
                      dmnModel,
                      edge.targetDecisionId
                    );
                    const isAuth = edge.kind === 'authorityRequirement';
                    const isKnow = edge.kind === 'knowledgeRequirement';
                    const isSel =
                      drdSelected?.kind === 'requirement' && drdSelected.id === edge.id;
                    const edgeDiags = diagnosticsByTarget.get(edge.id) || [];
                    const hasErr = edgeDiags.some((d) => d.severity === 'error');
                    const pathD = fullPts
                      .map((p, idx) => `${idx === 0 ? 'M' : 'L'} ${p.x} ${p.y}`)
                      .join(' ');

                    const startReqEndDrag = (
                      e: React.MouseEvent,
                      end: 'source' | 'target'
                    ) => {
                      e.stopPropagation();
                      if (!svgRef.current) return;
                      const rect = svgRef.current.getBoundingClientRect();
                      didDragRef.current = false;
                      setDraggingEdgeEnd({
                        kind: 'requirement',
                        id: edge.id,
                        end,
                        anchorPt: end === 'source' ? { ...pts.p2 } : { ...pts.p1 },
                        curX: e.clientX - rect.left,
                        curY: e.clientY - rect.top,
                      });
                    };

                    return (
                      <g
                        key={edge.id}
                        onClick={(e) => {
                          e.stopPropagation();
                          setConnectingFrom(null);
                          setDrdSelected({ kind: 'requirement', id: edge.id });
                        }}
                        className="cursor-pointer"
                      >
                        <path
                          d={pathD}
                          fill="none"
                          strokeLinejoin="round"
                          stroke={
                            hasErr
                              ? '#dc2626'
                              : isSel
                              ? '#2563eb'
                              : isKnow
                              ? '#0f766e'
                              : isAuth
                              ? '#64748b'
                              : '#334155'
                          }
                          strokeWidth={isSel ? 2.5 : 1.75}
                          strokeDasharray={isAuth || isKnow ? '5 4' : undefined}
                          markerEnd={
                            hasErr
                              ? isAuth || isKnow
                                ? 'url(#drd-arrow-open-error)'
                                : 'url(#drd-arrow-error)'
                              : isSel
                              ? 'url(#drd-arrow-active)'
                              : isKnow
                              ? 'url(#drd-arrow-know)'
                              : isAuth
                              ? 'url(#drd-arrow-auth)'
                              : 'url(#drd-arrow)'
                          }
                        />
                        {fullPts.slice(0, -1).map((segStart, segIdx) => {
                          const segEnd = fullPts[segIdx + 1];
                          return (
                            <line
                              key={`${edge.id}_hit_${segIdx}`}
                              x1={segStart.x}
                              y1={segStart.y}
                              x2={segEnd.x}
                              y2={segEnd.y}
                              stroke="transparent"
                              strokeWidth={14}
                              className="cursor-crosshair"
                              onMouseDown={(e) => {
                                if (e.button !== 0 || connectingFrom) return;
                                e.stopPropagation();
                                if (!svgRef.current || !srcResolved || !tgtResolved) return;
                                const rect = svgRef.current.getBoundingClientRect();
                                didDragRef.current = false;
                                setPendingDrdLineJoint({
                                  kind: 'requirement',
                                  id: edge.id,
                                  segIndex: segIdx,
                                  startX: e.clientX - rect.left,
                                  startY: e.clientY - rect.top,
                                  basePts: fullPts.map((p) => ({ ...p })),
                                  srcShape: srcResolved.shape,
                                  tgtShape: tgtResolved.shape,
                                  srcIsAnn: srcResolved.isTextAnn,
                                  tgtIsAnn: tgtResolved.isTextAnn,
                                });
                              }}
                            />
                          );
                        })}
                        {isSel && !connectingFrom && (
                          <>
                            {fullPts.slice(1, -1).map((jointPt, jOffset) => {
                              const jointIdx = jOffset + 1;
                              return (
                                <circle
                                  key={`${edge.id}_joint_${jointIdx}`}
                                  cx={jointPt.x}
                                  cy={jointPt.y}
                                  r={5.5}
                                  fill="#2563eb"
                                  stroke="#ffffff"
                                  strokeWidth={1.75}
                                  className="cursor-move"
                                  onClick={(e) => e.stopPropagation()}
                                  onDoubleClick={(e) => {
                                    e.stopPropagation();
                                    const remaining = fullPts.filter((_, idx) => idx !== jointIdx);
                                    onChangeDmnModel({
                                      ...dmnModel,
                                      requirements: dmnModel.requirements.map((r) =>
                                        r.id === edge.id
                                          ? {
                                              ...r,
                                              waypoints: remaining.length > 2 ? remaining : undefined,
                                            }
                                          : r
                                      ),
                                    });
                                  }}
                                  onMouseDown={(e) => {
                                    if (e.button !== 0) return;
                                    e.stopPropagation();
                                    if (!srcResolved || !tgtResolved) return;
                                    didDragRef.current = false;
                                    setDraggingDrdJoint({
                                      kind: 'requirement',
                                      id: edge.id,
                                      jointIndex: jointIdx,
                                      basePts: fullPts.map((p) => ({ ...p })),
                                      srcShape: srcResolved.shape,
                                      tgtShape: tgtResolved.shape,
                                      srcIsAnn: srcResolved.isTextAnn,
                                      tgtIsAnn: tgtResolved.isTextAnn,
                                    });
                                  }}
                                />
                              );
                            })}
                            <circle
                              cx={pts.p1.x}
                              cy={pts.p1.y}
                              r={6}
                              fill="#ffffff"
                              stroke="#2563eb"
                              strokeWidth={2}
                              className="cursor-grab"
                              onMouseDown={(e) => startReqEndDrag(e, 'source')}
                            />
                            <circle
                              cx={pts.p2.x}
                              cy={pts.p2.y}
                              r={6}
                              fill="#ffffff"
                              stroke="#2563eb"
                              strokeWidth={2}
                              className="cursor-grab"
                              onMouseDown={(e) => startReqEndDrag(e, 'target')}
                            />
                          </>
                        )}
                      </g>
                    );
                  })}

                  {/* DRD Dotted Associations */}
                  {drdAssociations.map((assoc) => {
                    const pts = computeDrdAssocPts(assoc);
                    if (!pts || pts.length < 2) return null;
                    const srcResolved = resolveDrdShapeInModelAny(dmnModel, assoc.sourceId);
                    const tgtResolved = resolveDrdShapeInModelAny(dmnModel, assoc.targetId);
                    const pathD = pts
                      .map((p, idx) => `${idx === 0 ? 'M' : 'L'} ${p.x} ${p.y}`)
                      .join(' ');
                    const isSel =
                      drdSelected?.kind === 'association' && drdSelected.id === assoc.id;
                    const assocDiags = diagnosticsByTarget.get(assoc.id) || [];
                    const hasErr = assocDiags.some((d) => d.severity === 'error');
                    const pFirst = pts[0];
                    const pLast = pts[pts.length - 1];
                    const startAssocEndDrag = (
                      e: React.MouseEvent,
                      end: 'source' | 'target'
                    ) => {
                      e.stopPropagation();
                      if (!svgRef.current) return;
                      const rect = svgRef.current.getBoundingClientRect();
                      didDragRef.current = false;
                      setDraggingEdgeEnd({
                        kind: 'association',
                        id: assoc.id,
                        end,
                        anchorPt: end === 'source' ? { ...pLast } : { ...pFirst },
                        curX: e.clientX - rect.left,
                        curY: e.clientY - rect.top,
                      });
                    };
                    return (
                      <g
                        key={assoc.id}
                        onClick={(e) => {
                          e.stopPropagation();
                          setConnectingFrom(null);
                          setDrdSelected({ kind: 'association', id: assoc.id });
                        }}
                        className="cursor-pointer"
                      >
                        <path
                          d={pathD}
                          fill="none"
                          stroke={hasErr ? '#dc2626' : isSel ? '#2563eb' : '#64748b'}
                          strokeWidth={isSel ? 2.2 : 1.3}
                          strokeDasharray="3 3"
                        />
                        {pts.slice(0, -1).map((segStart, segIdx) => {
                          const segEnd = pts[segIdx + 1];
                          return (
                            <line
                              key={`${assoc.id}_hit_${segIdx}`}
                              x1={segStart.x}
                              y1={segStart.y}
                              x2={segEnd.x}
                              y2={segEnd.y}
                              stroke="transparent"
                              strokeWidth={12}
                              className="cursor-crosshair"
                              onMouseDown={(e) => {
                                if (e.button !== 0 || connectingFrom) return;
                                e.stopPropagation();
                                if (!svgRef.current || !srcResolved || !tgtResolved) return;
                                const rect = svgRef.current.getBoundingClientRect();
                                didDragRef.current = false;
                                setPendingDrdLineJoint({
                                  kind: 'association',
                                  id: assoc.id,
                                  segIndex: segIdx,
                                  startX: e.clientX - rect.left,
                                  startY: e.clientY - rect.top,
                                  basePts: pts.map((p) => ({ ...p })),
                                  srcShape: srcResolved.shape,
                                  tgtShape: tgtResolved.shape,
                                  srcIsAnn: srcResolved.isTextAnn,
                                  tgtIsAnn: tgtResolved.isTextAnn,
                                });
                              }}
                            />
                          );
                        })}
                        {isSel && !connectingFrom && (
                          <>
                            {pts.slice(1, -1).map((jointPt, jOffset) => {
                              const jointIdx = jOffset + 1;
                              return (
                                <circle
                                  key={`${assoc.id}_joint_${jointIdx}`}
                                  cx={jointPt.x}
                                  cy={jointPt.y}
                                  r={5.5}
                                  fill="#2563eb"
                                  stroke="#ffffff"
                                  strokeWidth={1.75}
                                  className="cursor-move"
                                  onClick={(e) => e.stopPropagation()}
                                  onDoubleClick={(e) => {
                                    e.stopPropagation();
                                    const remaining = pts.filter((_, idx) => idx !== jointIdx);
                                    onChangeDmnModel({
                                      ...dmnModel,
                                      associations: (dmnModel.associations || []).map((a) =>
                                        a.id === assoc.id
                                          ? {
                                              ...a,
                                              waypoints: remaining.length > 2 ? remaining : undefined,
                                            }
                                          : a
                                      ),
                                    });
                                  }}
                                  onMouseDown={(e) => {
                                    if (e.button !== 0) return;
                                    e.stopPropagation();
                                    if (!srcResolved || !tgtResolved) return;
                                    didDragRef.current = false;
                                    setDraggingDrdJoint({
                                      kind: 'association',
                                      id: assoc.id,
                                      jointIndex: jointIdx,
                                      basePts: pts.map((p) => ({ ...p })),
                                      srcShape: srcResolved.shape,
                                      tgtShape: tgtResolved.shape,
                                      srcIsAnn: srcResolved.isTextAnn,
                                      tgtIsAnn: tgtResolved.isTextAnn,
                                    });
                                  }}
                                />
                              );
                            })}
                            <circle
                              cx={pFirst.x}
                              cy={pFirst.y}
                              r={6}
                              fill="#ffffff"
                              stroke="#2563eb"
                              strokeWidth={2}
                              className="cursor-grab"
                              onMouseDown={(e) => startAssocEndDrag(e, 'source')}
                            />
                            <circle
                              cx={pLast.x}
                              cy={pLast.y}
                              r={6}
                              fill="#ffffff"
                              stroke="#2563eb"
                              strokeWidth={2}
                              className="cursor-grab"
                              onMouseDown={(e) => startAssocEndDrag(e, 'target')}
                            />
                          </>
                        )}
                      </g>
                    );
                  })}

                  {/* Decision & Expression Nodes (matching BPMN icons) */}
                  {drdDecisions.map((dec) => {
                    const { w, h } = getDrdDimensions('decision', dec);
                    const isSel =
                      (drdSelected?.kind === 'decision' && drdSelected.id === dec.id) ||
                      drdSelectedItems.some((s) => s.kind === 'decision' && s.id === dec.id);
                    const isExpr = dec.decisionKind === 'literalExpression';
                    const decDiags = diagnosticsByTarget.get(dec.id) || [];
                    const hasErr = decDiags.some((d) => d.severity === 'error');
                    const hasWarn = !hasErr && decDiags.some((d) => d.severity === 'warning');
                    const strokeColor = hasErr
                      ? '#dc2626'
                      : isSel
                      ? isExpr
                        ? '#6d28d9'
                        : '#2563eb'
                      : hasWarn
                      ? '#d97706'
                      : '#0f172a';
                    const footerY = h - 7;
                    const titleStartY = 32;
                    const lineHeight = 13;
                    const maxTitleLines = Math.max(
                      1,
                      Math.floor((footerY - 11 - titleStartY) / lineHeight) + 1
                    );
                    const titleLines = wrapSvgTextLines(
                      dec.name,
                      Math.max(48, w - 20),
                      6.6,
                      maxTitleLines
                    );
                    const headerLabel = clampSvgSingleLine(
                      isExpr
                        ? w < 145
                          ? 'FEEL EXPR'
                          : 'EXPRESSION (FEEL)'
                        : `DMN · ${dec.hitPolicy}`,
                      Math.max(36, w - 38),
                      5.8
                    );
                    const footerText = clampSvgSingleLine(
                      isExpr
                        ? `${dec.inputs.length} in · ${dec.outputs.length} out · FEEL`
                        : `${dec.inputs.length} in · ${dec.outputs.length} out · ${dec.rules.length} rules`,
                      Math.max(40, w - 18),
                      5.7
                    );
                    return (
                      <g
                        key={dec.id}
                        transform={`translate(${dec.x}, ${dec.y})`}
                        onClick={(e) => {
                          e.stopPropagation();
                          handleDrdNodeClick('decision', dec.id, e);
                        }}
                        onDoubleClick={() => {
                          onSelectDecision(dec.id);
                          setViewMode('table');
                        }}
                        onMouseDown={(e) => {
                          if (e.button !== 0 || connectingFrom) return;
                          const rect = svgRef.current?.getBoundingClientRect();
                          if (!rect) return;
                          const groupStart = buildDrdGroupStartMap('decision', dec.id, dec.x, dec.y);
                          const { reqStartRoutes, assocStartRoutes } = snapshotDrdRoutes(groupStart);
                          setDraggingNode({
                            kind: 'decision',
                            id: dec.id,
                            offsetX: e.clientX - rect.left - dec.x,
                            offsetY: e.clientY - rect.top - dec.y,
                            baseX: dec.x,
                            baseY: dec.y,
                            w,
                            h,
                            groupStart,
                            reqStartRoutes,
                            assocStartRoutes,
                          });
                        }}
                        className="cursor-pointer"
                      >
                        <rect
                          width={w}
                          height={h}
                          rx={6}
                          fill={getObjectColorPreset(dec.backgroundColor).fill}
                          stroke={strokeColor}
                          strokeWidth={isSel ? 2 : 1.5}
                        />
                        <CanvasDecisionGlyph isExpression={isExpr} x={10} y={8} />
                        <text
                          x={28}
                          y={17.5}
                          className={`text-[10px] font-semibold ${
                            isExpr ? 'fill-violet-700' : 'fill-blue-600'
                          }`}
                        >
                          {headerLabel}
                        </text>
                        <text x={10} y={titleStartY} className="text-xs font-semibold fill-slate-900">
                          {titleLines.map((line, idx) => (
                            <tspan key={idx} x={10} dy={idx === 0 ? 0 : lineHeight}>
                              {line}
                            </tspan>
                          ))}
                        </text>
                        <text x={10} y={footerY} className="text-[10px] font-mono fill-slate-500">
                          {footerText}
                        </text>
                        {(hasErr || hasWarn) && (
                          <g transform={`translate(${w - 8}, -6)`}>
                            <circle cx={8} cy={8} r={8} fill={hasErr ? '#dc2626' : '#d97706'} />
                            <text
                              x={8}
                              y={11.5}
                              textAnchor="middle"
                              className="text-[10px] font-bold fill-white tabular-nums"
                            >
                              {decDiags.length}
                            </text>
                          </g>
                        )}
                        {drdSelected?.kind === 'decision' &&
                          drdSelected.id === dec.id &&
                          drdSelectedItems.length <= 1 &&
                          !connectingFrom &&
                          (
                            [
                              { handle: 'nw', cx: 0, cy: 0, cursor: 'cursor-nwse-resize' },
                              { handle: 'n', cx: w / 2, cy: 0, cursor: 'cursor-ns-resize' },
                              { handle: 'ne', cx: w, cy: 0, cursor: 'cursor-nesw-resize' },
                              { handle: 'e', cx: w, cy: h / 2, cursor: 'cursor-ew-resize' },
                              { handle: 'se', cx: w, cy: h, cursor: 'cursor-nwse-resize' },
                              { handle: 's', cx: w / 2, cy: h, cursor: 'cursor-ns-resize' },
                              { handle: 'sw', cx: 0, cy: h, cursor: 'cursor-nesw-resize' },
                              { handle: 'w', cx: 0, cy: h / 2, cursor: 'cursor-ew-resize' },
                            ] as const
                          ).map((rh) => (
                            <rect
                              key={rh.handle}
                              x={rh.cx - 4}
                              y={rh.cy - 4}
                              width={8}
                              height={8}
                              rx={1.5}
                              fill="#ffffff"
                              stroke="#2563eb"
                              strokeWidth={1.6}
                              className={rh.cursor}
                              onClick={(e) => e.stopPropagation()}
                              onMouseDown={(e) => {
                                e.stopPropagation();
                                const rect = svgRef.current?.getBoundingClientRect();
                                if (!rect) return;
                                const { reqStartRoutes, assocStartRoutes } = snapshotDrdRoutes({
                                  [`decision:${dec.id}`]: { x: dec.x, y: dec.y },
                                });
                                setResizingDrdNode({
                                  kind: 'decision',
                                  id: dec.id,
                                  handle: rh.handle,
                                  startMouseX: e.clientX - rect.left,
                                  startMouseY: e.clientY - rect.top,
                                  origX: dec.x,
                                  origY: dec.y,
                                  origW: w,
                                  origH: h,
                                  reqStartRoutes,
                                  assocStartRoutes,
                                });
                              }}
                            />
                          ))}
                      </g>
                    );
                  })}

                  {/* Input Data Nodes */}
                  {drdInputData.map((inp) => {
                    const { w, h } = getDrdDimensions('inputData', inp);
                    const isSel =
                      (drdSelected?.kind === 'inputData' && drdSelected.id === inp.id) ||
                      drdSelectedItems.some((s) => s.kind === 'inputData' && s.id === inp.id);
                    const inpDiags = diagnosticsByTarget.get(inp.id) || [];
                    const hasErr = inpDiags.some((d) => d.severity === 'error');
                    const hasWarn = !hasErr && inpDiags.some((d) => d.severity === 'warning');
                    const strokeColor = hasErr
                      ? '#dc2626'
                      : isSel
                      ? '#2563eb'
                      : hasWarn
                      ? '#d97706'
                      : '#475569';
                    const footerY = h - 7;
                    const maxLines = h >= 50 ? 2 : 1;
                    const titleLines = wrapSvgTextLines(
                      inp.name,
                      Math.max(48, w - 26),
                      6.5,
                      maxLines
                    );
                    const titleStartY =
                      titleLines.length > 1
                        ? Math.max(18, Math.round((footerY - 12 - 12) / 2))
                        : Math.max(19, Math.round((footerY - 8) / 2) + 2);
                    const footerText = clampSvgSingleLine(
                      `${inp.variablePaths.length} bound vars`,
                      Math.max(40, w - 24),
                      5.7
                    );
                    return (
                      <g
                        key={inp.id}
                        transform={`translate(${inp.x}, ${inp.y})`}
                        onClick={(e) => {
                          e.stopPropagation();
                          handleDrdNodeClick('inputData', inp.id, e);
                        }}
                        onMouseDown={(e) => {
                          if (e.button !== 0 || connectingFrom) return;
                          const rect = svgRef.current?.getBoundingClientRect();
                          if (!rect) return;
                          const groupStart = buildDrdGroupStartMap('inputData', inp.id, inp.x, inp.y);
                          const { reqStartRoutes, assocStartRoutes } = snapshotDrdRoutes(groupStart);
                          setDraggingNode({
                            kind: 'inputData',
                            id: inp.id,
                            offsetX: e.clientX - rect.left - inp.x,
                            offsetY: e.clientY - rect.top - inp.y,
                            baseX: inp.x,
                            baseY: inp.y,
                            w,
                            h,
                            groupStart,
                            reqStartRoutes,
                            assocStartRoutes,
                          });
                        }}
                        className="cursor-pointer"
                      >
                        <rect
                          width={w}
                          height={h}
                          rx={h / 2}
                          fill={getObjectColorPreset(inp.backgroundColor).fill}
                          stroke={strokeColor}
                          strokeWidth={isSel ? 2 : 1.5}
                        />
                        <text
                          x={w / 2}
                          y={titleStartY}
                          textAnchor="middle"
                          className="text-xs font-semibold fill-slate-900"
                        >
                          {titleLines.map((line, idx) => (
                            <tspan key={idx} x={w / 2} dy={idx === 0 ? 0 : 12}>
                              {line}
                            </tspan>
                          ))}
                        </text>
                        <text
                          x={w / 2}
                          y={footerY}
                          textAnchor="middle"
                          className="text-[10px] font-mono fill-slate-500"
                        >
                          {footerText}
                        </text>
                        {(hasErr || hasWarn) && (
                          <g transform={`translate(${w - 8}, -6)`}>
                            <circle cx={8} cy={8} r={8} fill={hasErr ? '#dc2626' : '#d97706'} />
                            <text
                              x={8}
                              y={11.5}
                              textAnchor="middle"
                              className="text-[10px] font-bold fill-white tabular-nums"
                            >
                              {inpDiags.length}
                            </text>
                          </g>
                        )}
                        {drdSelected?.kind === 'inputData' &&
                          drdSelected.id === inp.id &&
                          drdSelectedItems.length <= 1 &&
                          !connectingFrom &&
                          (
                            [
                              { handle: 'nw', cx: 0, cy: 0, cursor: 'cursor-nwse-resize' },
                              { handle: 'n', cx: w / 2, cy: 0, cursor: 'cursor-ns-resize' },
                              { handle: 'ne', cx: w, cy: 0, cursor: 'cursor-nesw-resize' },
                              { handle: 'e', cx: w, cy: h / 2, cursor: 'cursor-ew-resize' },
                              { handle: 'se', cx: w, cy: h, cursor: 'cursor-nwse-resize' },
                              { handle: 's', cx: w / 2, cy: h, cursor: 'cursor-ns-resize' },
                              { handle: 'sw', cx: 0, cy: h, cursor: 'cursor-nesw-resize' },
                              { handle: 'w', cx: 0, cy: h / 2, cursor: 'cursor-ew-resize' },
                            ] as const
                          ).map((rh) => (
                            <rect
                              key={rh.handle}
                              x={rh.cx - 4}
                              y={rh.cy - 4}
                              width={8}
                              height={8}
                              rx={1.5}
                              fill="#ffffff"
                              stroke="#2563eb"
                              strokeWidth={1.6}
                              className={rh.cursor}
                              onClick={(e) => e.stopPropagation()}
                              onMouseDown={(e) => {
                                e.stopPropagation();
                                const rect = svgRef.current?.getBoundingClientRect();
                                if (!rect) return;
                                const { reqStartRoutes, assocStartRoutes } = snapshotDrdRoutes({
                                  [`inputData:${inp.id}`]: { x: inp.x, y: inp.y },
                                });
                                setResizingDrdNode({
                                  kind: 'inputData',
                                  id: inp.id,
                                  handle: rh.handle,
                                  startMouseX: e.clientX - rect.left,
                                  startMouseY: e.clientY - rect.top,
                                  origX: inp.x,
                                  origY: inp.y,
                                  origW: w,
                                  origH: h,
                                  reqStartRoutes,
                                  assocStartRoutes,
                                });
                              }}
                            />
                          ))}
                      </g>
                    );
                  })}

                  {/* Knowledge Source Nodes */}
                  {drdKnowledgeSources.map((ks) => {
                    const { w, h } = getDrdDimensions('knowledgeSource', ks);
                    const isSel =
                      (drdSelected?.kind === 'knowledgeSource' && drdSelected.id === ks.id) ||
                      drdSelectedItems.some((s) => s.kind === 'knowledgeSource' && s.id === ks.id);
                    const ksDiags = diagnosticsByTarget.get(ks.id) || [];
                    const hasErr = ksDiags.some((d) => d.severity === 'error');
                    const hasWarn = !hasErr && ksDiags.some((d) => d.severity === 'warning');
                    const strokeColor = hasErr
                      ? '#dc2626'
                      : isSel
                      ? '#2563eb'
                      : hasWarn
                      ? '#d97706'
                      : '#64748b';
                    const linkedDb =
                      ks.sourceType === 'database' && ks.databaseSourceId
                        ? databaseSources.find((d) => d.id === ks.databaseSourceId)
                        : undefined;
                    const displayKsTitle = linkedDb?.name || ks.name;
                    const maxLines = Math.max(1, Math.floor((h - 15 - 31) / 13) + 1);
                    const titleLines = wrapSvgTextLines(
                      displayKsTitle,
                      Math.max(48, w - 24),
                      6.5,
                      maxLines
                    );
                    return (
                      <g
                        key={ks.id}
                        transform={`translate(${ks.x}, ${ks.y})`}
                        onClick={(e) => {
                          e.stopPropagation();
                          handleDrdNodeClick('knowledgeSource', ks.id, e);
                        }}
                        onMouseDown={(e) => {
                          if (e.button !== 0 || connectingFrom) return;
                          const rect = svgRef.current?.getBoundingClientRect();
                          if (!rect) return;
                          const groupStart = buildDrdGroupStartMap('knowledgeSource', ks.id, ks.x, ks.y);
                          const { reqStartRoutes, assocStartRoutes } = snapshotDrdRoutes(groupStart);
                          setDraggingNode({
                            kind: 'knowledgeSource',
                            id: ks.id,
                            offsetX: e.clientX - rect.left - ks.x,
                            offsetY: e.clientY - rect.top - ks.y,
                            baseX: ks.x,
                            baseY: ks.y,
                            w,
                            h,
                            groupStart,
                            reqStartRoutes,
                            assocStartRoutes,
                          });
                        }}
                        className="cursor-pointer"
                      >
                        <path
                          d={`M 0 0 L ${w} 0 L ${w} ${h - 8} Q ${w * 0.75} ${h - 15}, ${w * 0.5} ${h - 6} T 0 ${h - 6} Z`}
                          fill={getObjectColorPreset(ks.backgroundColor, '#f8fafc').fill}
                          stroke={strokeColor}
                          strokeWidth={isSel ? 2 : 1.5}
                        />
                        <text x={12} y={17.5} className="text-[10px] font-semibold fill-slate-500">
                          {clampSvgSingleLine(
                            linkedDb?.tableName
                              ? `DB · ${linkedDb.tableName}`
                              : ks.sourceType === 'database'
                              ? 'DB KNOWLEDGE'
                              : 'KNOWLEDGE SOURCE',
                            Math.max(40, w - 24),
                            5.8
                          )}
                        </text>
                        <text x={12} y={31} className="text-xs font-semibold fill-slate-900">
                          {titleLines.map((line, idx) => (
                            <tspan key={idx} x={12} dy={idx === 0 ? 0 : 13}>
                              {line}
                            </tspan>
                          ))}
                        </text>
                        {(hasErr || hasWarn) && (
                          <g transform={`translate(${w - 8}, -6)`}>
                            <circle cx={8} cy={8} r={8} fill={hasErr ? '#dc2626' : '#d97706'} />
                            <text
                              x={8}
                              y={11.5}
                              textAnchor="middle"
                              className="text-[10px] font-bold fill-white tabular-nums"
                            >
                              {ksDiags.length}
                            </text>
                          </g>
                        )}
                        {drdSelected?.kind === 'knowledgeSource' &&
                          drdSelected.id === ks.id &&
                          drdSelectedItems.length <= 1 &&
                          !connectingFrom &&
                          (
                            [
                              { handle: 'nw', cx: 0, cy: 0, cursor: 'cursor-nwse-resize' },
                              { handle: 'n', cx: w / 2, cy: 0, cursor: 'cursor-ns-resize' },
                              { handle: 'ne', cx: w, cy: 0, cursor: 'cursor-nesw-resize' },
                              { handle: 'e', cx: w, cy: h / 2, cursor: 'cursor-ew-resize' },
                              { handle: 'se', cx: w, cy: h, cursor: 'cursor-nwse-resize' },
                              { handle: 's', cx: w / 2, cy: h, cursor: 'cursor-ns-resize' },
                              { handle: 'sw', cx: 0, cy: h, cursor: 'cursor-nesw-resize' },
                              { handle: 'w', cx: 0, cy: h / 2, cursor: 'cursor-ew-resize' },
                            ] as const
                          ).map((rh) => (
                            <rect
                              key={rh.handle}
                              x={rh.cx - 4}
                              y={rh.cy - 4}
                              width={8}
                              height={8}
                              rx={1.5}
                              fill="#ffffff"
                              stroke="#2563eb"
                              strokeWidth={1.6}
                              className={rh.cursor}
                              onClick={(e) => e.stopPropagation()}
                              onMouseDown={(e) => {
                                e.stopPropagation();
                                const rect = svgRef.current?.getBoundingClientRect();
                                if (!rect) return;
                                const { reqStartRoutes, assocStartRoutes } = snapshotDrdRoutes({
                                  [`knowledgeSource:${ks.id}`]: { x: ks.x, y: ks.y },
                                });
                                setResizingDrdNode({
                                  kind: 'knowledgeSource',
                                  id: ks.id,
                                  handle: rh.handle,
                                  startMouseX: e.clientX - rect.left,
                                  startMouseY: e.clientY - rect.top,
                                  origX: ks.x,
                                  origY: ks.y,
                                  origW: w,
                                  origH: h,
                                  reqStartRoutes,
                                  assocStartRoutes,
                                });
                              }}
                            />
                          ))}
                      </g>
                    );
                  })}

                  {/* Business Knowledge Model (BKM) Nodes */}
                  {drdBkms.map((bkm) => {
                    const { w, h } = getDrdDimensions('bkm', bkm);
                    const isSel =
                      (drdSelected?.kind === 'bkm' && drdSelected.id === bkm.id) ||
                      drdSelectedItems.some((s) => s.kind === 'bkm' && s.id === bkm.id);
                    const bkmDiags = diagnosticsByTarget.get(bkm.id) || [];
                    const hasErr = bkmDiags.some((d) => d.severity === 'error');
                    const hasWarn = !hasErr && bkmDiags.some((d) => d.severity === 'warning');
                    const strokeColor = hasErr
                      ? '#dc2626'
                      : isSel
                      ? '#2563eb'
                      : hasWarn
                      ? '#d97706'
                      : '#0f766e';
                    const cut = 12;
                    const maxLines = Math.max(1, Math.floor((h - 10 - 32) / 13) + 1);
                    const titleLines = wrapSvgTextLines(
                      bkm.name,
                      Math.max(48, w - 28),
                      6.5,
                      maxLines
                    );
                    return (
                      <g
                        key={bkm.id}
                        transform={`translate(${bkm.x}, ${bkm.y})`}
                        onClick={(e) => {
                          e.stopPropagation();
                          handleDrdNodeClick('bkm', bkm.id, e);
                        }}
                        onMouseDown={(e) => {
                          if (e.button !== 0 || connectingFrom) return;
                          const rect = svgRef.current?.getBoundingClientRect();
                          if (!rect) return;
                          const groupStart = buildDrdGroupStartMap('bkm', bkm.id, bkm.x, bkm.y);
                          const { reqStartRoutes, assocStartRoutes } = snapshotDrdRoutes(groupStart);
                          setDraggingNode({
                            kind: 'bkm',
                            id: bkm.id,
                            offsetX: e.clientX - rect.left - bkm.x,
                            offsetY: e.clientY - rect.top - bkm.y,
                            baseX: bkm.x,
                            baseY: bkm.y,
                            w,
                            h,
                            groupStart,
                            reqStartRoutes,
                            assocStartRoutes,
                          });
                        }}
                        className="cursor-pointer"
                      >
                        <polygon
                          points={`${cut},0 ${w},0 ${w},${h - cut} ${w - cut},${h} 0,${h} 0,${cut}`}
                          fill={getObjectColorPreset(bkm.backgroundColor, '#f0fdfa').fill}
                          stroke={strokeColor}
                          strokeWidth={isSel ? 2 : 1.5}
                        />
                        <text x={14} y={18} className="text-[10px] font-semibold fill-teal-700">
                          {clampSvgSingleLine('BUSINESS KNOWLEDGE', Math.max(40, w - 28), 5.8)}
                        </text>
                        <text x={14} y={32} className="text-xs font-semibold fill-slate-900">
                          {titleLines.map((line, idx) => (
                            <tspan key={idx} x={14} dy={idx === 0 ? 0 : 13}>
                              {line}
                            </tspan>
                          ))}
                        </text>
                        {(hasErr || hasWarn) && (
                          <g transform={`translate(${w - 8}, -6)`}>
                            <circle cx={8} cy={8} r={8} fill={hasErr ? '#dc2626' : '#d97706'} />
                            <text
                              x={8}
                              y={11.5}
                              textAnchor="middle"
                              className="text-[10px] font-bold fill-white tabular-nums"
                            >
                              {bkmDiags.length}
                            </text>
                          </g>
                        )}
                        {drdSelected?.kind === 'bkm' &&
                          drdSelected.id === bkm.id &&
                          drdSelectedItems.length <= 1 &&
                          !connectingFrom &&
                          (
                            [
                              { handle: 'nw', cx: 0, cy: 0, cursor: 'cursor-nwse-resize' },
                              { handle: 'n', cx: w / 2, cy: 0, cursor: 'cursor-ns-resize' },
                              { handle: 'ne', cx: w, cy: 0, cursor: 'cursor-nesw-resize' },
                              { handle: 'e', cx: w, cy: h / 2, cursor: 'cursor-ew-resize' },
                              { handle: 'se', cx: w, cy: h, cursor: 'cursor-nwse-resize' },
                              { handle: 's', cx: w / 2, cy: h, cursor: 'cursor-ns-resize' },
                              { handle: 'sw', cx: 0, cy: h, cursor: 'cursor-nesw-resize' },
                              { handle: 'w', cx: 0, cy: h / 2, cursor: 'cursor-ew-resize' },
                            ] as const
                          ).map((rh) => (
                            <rect
                              key={rh.handle}
                              x={rh.cx - 4}
                              y={rh.cy - 4}
                              width={8}
                              height={8}
                              rx={1.5}
                              fill="#ffffff"
                              stroke="#2563eb"
                              strokeWidth={1.6}
                              className={rh.cursor}
                              onClick={(e) => e.stopPropagation()}
                              onMouseDown={(e) => {
                                e.stopPropagation();
                                const rect = svgRef.current?.getBoundingClientRect();
                                if (!rect) return;
                                const { reqStartRoutes, assocStartRoutes } = snapshotDrdRoutes({
                                  [`bkm:${bkm.id}`]: { x: bkm.x, y: bkm.y },
                                });
                                setResizingDrdNode({
                                  kind: 'bkm',
                                  id: bkm.id,
                                  handle: rh.handle,
                                  startMouseX: e.clientX - rect.left,
                                  startMouseY: e.clientY - rect.top,
                                  origX: bkm.x,
                                  origY: bkm.y,
                                  origW: w,
                                  origH: h,
                                  reqStartRoutes,
                                  assocStartRoutes,
                                });
                              }}
                            />
                          ))}
                      </g>
                    );
                  })}

                  {/* Standalone DRD Text Annotations */}
                  {drdAnnotations.map((ann) => {
                    const w = ann.width || 160;
                    const h = ann.height || 50;
                    const isSel =
                      (drdSelected?.kind === 'annotation' && drdSelected.id === ann.id) ||
                      drdSelectedItems.some((s) => s.kind === 'annotation' && s.id === ann.id);
                    const annDiags = diagnosticsByTarget.get(ann.id) || [];
                    const hasErr = annDiags.some((d) => d.severity === 'error');
                    const hasWarn = !hasErr && annDiags.some((d) => d.severity === 'warning');
                    const strokeColor = hasErr
                      ? '#dc2626'
                      : isSel
                      ? '#2563eb'
                      : hasWarn
                      ? '#d97706'
                      : '#475569';
                    const maxLines = Math.max(1, Math.floor((h - 12) / 13));
                    const annLines = wrapSvgTextLines(
                      ann.text,
                      Math.max(48, w - 16),
                      6.1,
                      maxLines
                    );
                    return (
                      <g
                        key={ann.id}
                        transform={`translate(${ann.x}, ${ann.y})`}
                        onClick={(e) => {
                          e.stopPropagation();
                          setConnectingFrom(null);
                          if (e.shiftKey || e.ctrlKey || e.metaKey) {
                            setDrdSelectedItems((prev) => {
                              const exists = prev.some((s) => s.kind === 'annotation' && s.id === ann.id);
                              const next = exists
                                ? prev.filter((s) => !(s.kind === 'annotation' && s.id === ann.id))
                                : [...prev, { kind: 'annotation' as const, id: ann.id }];
                              setDrdSelected(next[next.length - 1] ?? null);
                              return next;
                            });
                            return;
                          }
                          setDrdSelected({ kind: 'annotation', id: ann.id });
                          setDrdSelectedItems([{ kind: 'annotation', id: ann.id }]);
                        }}
                        onMouseDown={(e) => {
                          if (e.button !== 0 || connectingFrom) return;
                          const rect = svgRef.current?.getBoundingClientRect();
                          if (!rect) return;
                          const groupStart = buildDrdGroupStartMap('annotation', ann.id, ann.x, ann.y);
                          const { reqStartRoutes, assocStartRoutes } = snapshotDrdRoutes(groupStart);
                          setDraggingNode({
                            kind: 'annotation',
                            id: ann.id,
                            offsetX: e.clientX - rect.left - ann.x,
                            offsetY: e.clientY - rect.top - ann.y,
                            baseX: ann.x,
                            baseY: ann.y,
                            w,
                            h,
                            groupStart,
                            reqStartRoutes,
                            assocStartRoutes,
                          });
                        }}
                        className="cursor-move"
                      >
                        <rect
                          x={1}
                          y={0}
                          width={w}
                          height={h}
                          fill={
                            ann.backgroundColor && ann.backgroundColor !== 'white'
                              ? getObjectColorPreset(ann.backgroundColor, '#fffbeb').fill
                              : isSel
                              ? '#fef3c7'
                              : '#fffbeb'
                          }
                          fillOpacity={0.95}
                          stroke={hasErr ? '#dc2626' : isSel ? '#2563eb' : 'transparent'}
                          strokeWidth={hasErr || isSel ? 1.5 : 0}
                          strokeDasharray={hasErr || isSel ? '4 3' : undefined}
                        />
                        <path
                          d={`M 10 0 L 0 0 L 0 ${h} L 10 ${h}`}
                          fill="none"
                          stroke={strokeColor}
                          strokeWidth={isSel || hasErr ? 2 : 1.5}
                        />
                        <text x={8} y={17} className="text-[11px] fill-slate-800">
                          {annLines.map((line, idx) => (
                            <tspan key={idx} x={8} dy={idx === 0 ? 0 : 13}>
                              {line}
                            </tspan>
                          ))}
                        </text>
                        {(hasErr || hasWarn) && (
                          <g transform={`translate(${w - 8}, -6)`}>
                            <circle cx={8} cy={8} r={8} fill={hasErr ? '#dc2626' : '#d97706'} />
                            <text
                              x={8}
                              y={11.5}
                              textAnchor="middle"
                              className="text-[10px] font-bold fill-white tabular-nums"
                            >
                              {annDiags.length}
                            </text>
                          </g>
                        )}
                        {drdSelected?.kind === 'annotation' &&
                          drdSelected.id === ann.id &&
                          drdSelectedItems.length <= 1 &&
                          !connectingFrom &&
                          (
                            [
                              { handle: 'nw', cx: 0, cy: 0, cursor: 'cursor-nwse-resize' },
                              { handle: 'n', cx: w / 2, cy: 0, cursor: 'cursor-ns-resize' },
                              { handle: 'ne', cx: w, cy: 0, cursor: 'cursor-nesw-resize' },
                              { handle: 'e', cx: w, cy: h / 2, cursor: 'cursor-ew-resize' },
                              { handle: 'se', cx: w, cy: h, cursor: 'cursor-nwse-resize' },
                              { handle: 's', cx: w / 2, cy: h, cursor: 'cursor-ns-resize' },
                              { handle: 'sw', cx: 0, cy: h, cursor: 'cursor-nesw-resize' },
                              { handle: 'w', cx: 0, cy: h / 2, cursor: 'cursor-ew-resize' },
                            ] as const
                          ).map((rh) => (
                            <rect
                              key={rh.handle}
                              x={rh.cx - 4}
                              y={rh.cy - 4}
                              width={8}
                              height={8}
                              rx={1.5}
                              fill="#ffffff"
                              stroke="#2563eb"
                              strokeWidth={1.6}
                              className={rh.cursor}
                              onClick={(e) => e.stopPropagation()}
                              onMouseDown={(e) => {
                                e.stopPropagation();
                                const rect = svgRef.current?.getBoundingClientRect();
                                if (!rect) return;
                                const { reqStartRoutes, assocStartRoutes } = snapshotDrdRoutes({
                                  [`annotation:${ann.id}`]: { x: ann.x, y: ann.y },
                                });
                                setResizingDrdNode({
                                  kind: 'annotation',
                                  id: ann.id,
                                  handle: rh.handle,
                                  startMouseX: e.clientX - rect.left,
                                  startMouseY: e.clientY - rect.top,
                                  origX: ann.x,
                                  origY: ann.y,
                                  origW: w,
                                  origH: h,
                                  reqStartRoutes,
                                  assocStartRoutes,
                                });
                              }}
                            />
                          ))}
                      </g>
                    );
                  })}

                  {draggingEdgeEnd && (() => {
                    const hoverTarget = findDrdDropTargetForEnd(
                      draggingEdgeEnd.curX,
                      draggingEdgeEnd.curY,
                      draggingEdgeEnd.kind
                    );
                    return (
                      <g pointerEvents="none">
                        {hoverTarget && (
                          <rect
                            x={hoverTarget.x - 4}
                            y={hoverTarget.y - 4}
                            width={hoverTarget.w + 8}
                            height={hoverTarget.h + 8}
                            rx={8}
                            fill="none"
                            stroke="#2563eb"
                            strokeWidth={2}
                            strokeDasharray="4 2"
                          />
                        )}
                        <line
                          x1={draggingEdgeEnd.anchorPt.x}
                          y1={draggingEdgeEnd.anchorPt.y}
                          x2={draggingEdgeEnd.curX}
                          y2={draggingEdgeEnd.curY}
                          stroke="#2563eb"
                          strokeWidth={2}
                          strokeDasharray="5 3"
                        />
                        <circle
                          cx={draggingEdgeEnd.curX}
                          cy={draggingEdgeEnd.curY}
                          r={5}
                          fill="#2563eb"
                          stroke="#ffffff"
                          strokeWidth={1.5}
                        />
                      </g>
                    );
                  })()}

                  {marquee && (
                    <rect
                      x={Math.min(marquee.startX, marquee.curX)}
                      y={Math.min(marquee.startY, marquee.curY)}
                      width={Math.abs(marquee.curX - marquee.startX)}
                      height={Math.abs(marquee.curY - marquee.startY)}
                      fill="#3b82f6"
                      fillOpacity={0.08}
                      stroke="#2563eb"
                      strokeWidth={1.25}
                      strokeDasharray="4 3"
                      className="pointer-events-none"
                    />
                  )}
                </svg>

                {/* Floating Context Menu next to Selected DRD Symbol (hidden while dragging) */}
                {!draggingNode &&
                  !resizingDrdNode &&
                  !draggingDrdJoint &&
                  !marquee &&
                  !draggingEdgeEnd &&
                  drdSelected &&
                  (drdSelected.kind === 'decision' ||
                    drdSelected.kind === 'inputData' ||
                    drdSelected.kind === 'knowledgeSource') &&
                  (() => {
                    const targetItem =
                      drdSelected.kind === 'decision'
                        ? drdDecisions.find((d) => d.id === drdSelected.id)
                        : drdSelected.kind === 'inputData'
                        ? drdInputData.find((i) => i.id === drdSelected.id)
                        : drdKnowledgeSources.find((k) => k.id === drdSelected.id);

                    if (!targetItem) return null;
                    const dim = getDrdDimensions(drdSelected.kind, targetItem);
                    const { left: menuLeft, top: menuTop } = clampPopupToViewport(
                      { x: targetItem.x, y: targetItem.y, w: dim.w, h: dim.h },
                      { w: 132, h: 38 },
                      canvasViewport
                    );
                    const isConnectingHere =
                      connectingFrom?.kind === drdSelected.kind &&
                      connectingFrom?.id === drdSelected.id;

                    const handleDeleteSymbol = () => {
                      if (drdSelected.kind === 'decision') {
                        if (dmnModel.decisions.length <= 1) return;
                        const remaining = dmnModel.decisions.filter(
                          (d) => d.id !== drdSelected.id
                        );
                        const nextSchema = removeDecisionOutputObject(schema, drdSelected.id);
                        const nextDmn: DmnModel = {
                          ...dmnModel,
                          decisions: remaining,
                          requirements: dmnModel.requirements.filter(
                            (r) =>
                              r.sourceId !== drdSelected.id &&
                              r.targetDecisionId !== drdSelected.id
                          ),
                        };
                        onChangeDmnAndSchema(nextDmn, nextSchema);
                        onSelectDecision(remaining[0].id);
                        setDrdSelected({ kind: 'decision', id: remaining[0].id });
                      } else if (drdSelected.kind === 'inputData') {
                        onChangeDmnModel({
                          ...dmnModel,
                          inputData: dmnModel.inputData.filter(
                            (i) => i.id !== drdSelected.id
                          ),
                          requirements: dmnModel.requirements.filter(
                            (r) => r.sourceId !== drdSelected.id
                          ),
                        });
                        setDrdSelected(null);
                      } else {
                        onChangeDmnModel({
                          ...dmnModel,
                          knowledgeSources: dmnModel.knowledgeSources.filter(
                            (k) => k.id !== drdSelected.id
                          ),
                          requirements: dmnModel.requirements.filter(
                            (r) => r.sourceId !== drdSelected.id
                          ),
                        });
                        setDrdSelected(null);
                      }
                    };

                    const canDelete =
                      drdSelected.kind !== 'decision' || dmnModel.decisions.length > 1;

                    return (
                      <div
                        style={{ left: menuLeft, top: menuTop }}
                        onClick={(e) => e.stopPropagation()}
                        className="absolute z-50 flex flex-col gap-1.5"
                      >
                        <div className="flex items-center gap-1 bg-white border border-slate-200 rounded-md shadow-md p-1">
                          <button
                            type="button"
                            title="Connect dependency to a decision"
                            aria-label="Connect dependency to a decision"
                            onClick={() => {
                              const fromKind =
                                drdSelected.kind === 'decision' ||
                                drdSelected.kind === 'inputData' ||
                                drdSelected.kind === 'knowledgeSource'
                                  ? drdSelected.kind
                                  : null;
                              if (!fromKind) return;
                              setConnectingFrom((prev) =>
                                prev?.id === drdSelected.id
                                  ? null
                                  : { kind: fromKind, id: drdSelected.id }
                              );
                            }}
                            className={`p-1.5 rounded transition-colors cursor-pointer ${
                              isConnectingHere
                                ? 'bg-blue-600 text-white'
                                : 'text-slate-700 hover:bg-slate-100 hover:text-blue-600'
                            }`}
                          >
                            <ArrowRight className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            title="Add standalone text annotation linked to this element"
                            aria-label="Add standalone text annotation"
                            onClick={() =>
                              addDrdTextAnnotationAttachedTo({
                                id: targetItem.id,
                                x: targetItem.x,
                                y: targetItem.y,
                                w: dim.w,
                                h: dim.h,
                              })
                            }
                            className="p-1.5 rounded text-slate-700 hover:bg-amber-50 hover:text-amber-700 transition-colors cursor-pointer"
                          >
                            <MessageSquarePlus className="w-3.5 h-3.5" />
                          </button>
                          <ObjectColorPickerButton
                            value={targetItem.backgroundColor}
                            onChange={(color: ObjectBackgroundColor) => {
                              if (drdSelected.kind === 'decision') {
                                updateDecision(drdSelected.id, (d) => ({
                                  ...d,
                                  backgroundColor: color,
                                }));
                              } else if (drdSelected.kind === 'inputData') {
                                onChangeDmnModel({
                                  ...dmnModel,
                                  inputData: dmnModel.inputData.map((i) =>
                                    i.id === drdSelected.id ? { ...i, backgroundColor: color } : i
                                  ),
                                });
                              } else {
                                onChangeDmnModel({
                                  ...dmnModel,
                                  knowledgeSources: dmnModel.knowledgeSources.map((k) =>
                                    k.id === drdSelected.id ? { ...k, backgroundColor: color } : k
                                  ),
                                });
                              }
                            }}
                          />
                          <button
                            type="button"
                            disabled={!canDelete}
                            title={
                              canDelete
                                ? 'Delete symbol'
                                : 'At least one Decision Table is required'
                            }
                            aria-label="Delete symbol"
                            onClick={handleDeleteSymbol}
                            className="p-1.5 rounded text-slate-700 hover:bg-red-50 hover:text-red-600 disabled:opacity-35 disabled:cursor-not-allowed transition-colors cursor-pointer"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>
                    );
                  })()}

                {/* Floating Mini Menu for BKM */}
                {!draggingNode &&
                  !resizingDrdNode &&
                  !draggingDrdJoint &&
                  !marquee &&
                  !draggingEdgeEnd &&
                  selectedBkm &&
                  (() => {
                    const dim = getDrdDimensions('bkm', selectedBkm);
                    const { left, top } = clampPopupToViewport(
                      { x: selectedBkm.x, y: selectedBkm.y, w: dim.w, h: dim.h },
                      { w: 132, h: 38 },
                      canvasViewport
                    );
                    return (
                      <div
                        style={{ left, top }}
                        onClick={(e) => e.stopPropagation()}
                        className="absolute z-50 flex items-center gap-1 bg-white border border-slate-200 rounded-md shadow-md p-1"
                      >
                        <button
                          type="button"
                          title="Connect BKM to a decision"
                          aria-label="Connect BKM to a decision"
                          onClick={() =>
                            setConnectingFrom((prev) =>
                              prev?.id === selectedBkm.id
                                ? null
                                : { kind: 'bkm', id: selectedBkm.id }
                            )
                          }
                          className={`p-1.5 rounded transition-colors cursor-pointer ${
                            connectingFrom?.id === selectedBkm.id
                              ? 'bg-blue-600 text-white'
                              : 'text-slate-700 hover:bg-slate-100 hover:text-blue-600'
                          }`}
                        >
                          <ArrowRight className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          title="Add standalone text annotation linked to this BKM"
                          aria-label="Add standalone text annotation"
                          onClick={() =>
                            addDrdTextAnnotationAttachedTo({
                              id: selectedBkm.id,
                              x: selectedBkm.x,
                              y: selectedBkm.y,
                              w: dim.w,
                              h: dim.h,
                            })
                          }
                          className="p-1.5 rounded text-slate-700 hover:bg-amber-50 hover:text-amber-700 transition-colors cursor-pointer"
                        >
                          <MessageSquarePlus className="w-3.5 h-3.5" />
                        </button>
                        <ObjectColorPickerButton
                          value={selectedBkm.backgroundColor}
                          onChange={(color: ObjectBackgroundColor) =>
                            onChangeDmnModel({
                              ...dmnModel,
                              businessKnowledgeModels: (
                                dmnModel.businessKnowledgeModels || []
                              ).map((b) =>
                                b.id === selectedBkm.id ? { ...b, backgroundColor: color } : b
                              ),
                            })
                          }
                        />
                        <button
                          type="button"
                          title="Delete BKM"
                          aria-label="Delete BKM"
                          onClick={() => {
                            onChangeDmnModel({
                              ...dmnModel,
                              businessKnowledgeModels: (
                                dmnModel.businessKnowledgeModels || []
                              ).filter((b) => b.id !== selectedBkm.id),
                              requirements: dmnModel.requirements.filter(
                                (r) =>
                                  r.sourceId !== selectedBkm.id &&
                                  r.targetDecisionId !== selectedBkm.id
                              ),
                            });
                            setDrdSelected(null);
                          }}
                          className="p-1.5 rounded text-slate-700 hover:bg-red-50 hover:text-red-600 transition-colors cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    );
                  })()}

                {/* Floating Mini Menu for Decision Service */}
                {!draggingNode &&
                  !resizingDrdNode &&
                  !draggingDrdJoint &&
                  !marquee &&
                  !draggingEdgeEnd &&
                  selectedDecisionService &&
                  (() => {
                    const dim = getDrdDimensions('decisionService', selectedDecisionService);
                    const { left, top } = clampPopupToViewport(
                      {
                        x: selectedDecisionService.x,
                        y: selectedDecisionService.y,
                        w: dim.w,
                        h: dim.h,
                      },
                      { w: 132, h: 38 },
                      canvasViewport
                    );
                    return (
                      <div
                        style={{ left, top }}
                        onClick={(e) => e.stopPropagation()}
                        className="absolute z-50 flex items-center gap-1 bg-white border border-slate-200 rounded-md shadow-md p-1"
                      >
                        <button
                          type="button"
                          title="Connect Decision Service"
                          aria-label="Connect Decision Service"
                          onClick={() =>
                            setConnectingFrom((prev) =>
                              prev?.id === selectedDecisionService.id
                                ? null
                                : { kind: 'decisionService', id: selectedDecisionService.id }
                            )
                          }
                          className={`p-1.5 rounded transition-colors cursor-pointer ${
                            connectingFrom?.id === selectedDecisionService.id
                              ? 'bg-blue-600 text-white'
                              : 'text-slate-700 hover:bg-slate-100 hover:text-blue-600'
                          }`}
                        >
                          <ArrowRight className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          title="Add standalone text annotation linked to this Decision Service"
                          aria-label="Add standalone text annotation"
                          onClick={() =>
                            addDrdTextAnnotationAttachedTo({
                              id: selectedDecisionService.id,
                              x: selectedDecisionService.x,
                              y: selectedDecisionService.y,
                              w: dim.w,
                              h: dim.h,
                            })
                          }
                          className="p-1.5 rounded text-slate-700 hover:bg-amber-50 hover:text-amber-700 transition-colors cursor-pointer"
                        >
                          <MessageSquarePlus className="w-3.5 h-3.5" />
                        </button>
                        <ObjectColorPickerButton
                          value={selectedDecisionService.backgroundColor}
                          onChange={(color: ObjectBackgroundColor) =>
                            onChangeDmnModel({
                              ...dmnModel,
                              decisionServices: (dmnModel.decisionServices || []).map((s) =>
                                s.id === selectedDecisionService.id
                                  ? { ...s, backgroundColor: color }
                                  : s
                              ),
                            })
                          }
                        />
                        <button
                          type="button"
                          title="Delete Decision Service"
                          aria-label="Delete Decision Service"
                          onClick={() => {
                            onChangeDmnModel({
                              ...dmnModel,
                              decisionServices: (dmnModel.decisionServices || []).filter(
                                (s) => s.id !== selectedDecisionService.id
                              ),
                            });
                            setDrdSelected(null);
                          }}
                          className="p-1.5 rounded text-slate-700 hover:bg-red-50 hover:text-red-600 transition-colors cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    );
                  })()}

                {/* Floating Mini Menu for DRD Text Annotation */}
                {!draggingNode &&
                  !resizingDrdNode &&
                  !draggingDrdJoint &&
                  !marquee &&
                  !draggingEdgeEnd &&
                  selectedAnnotation &&
                  (() => {
                    const { left, top } = clampPopupToViewport(
                      {
                        x: selectedAnnotation.x,
                        y: selectedAnnotation.y,
                        w: selectedAnnotation.width || 160,
                        h: selectedAnnotation.height || 50,
                      },
                      { w: 74, h: 38 },
                      canvasViewport
                    );
                    return (
                      <div
                        style={{ left, top }}
                        onClick={(e) => e.stopPropagation()}
                        className="absolute z-50 flex items-center gap-1 bg-white border border-slate-200 rounded-md shadow-md p-1"
                      >
                        <ObjectColorPickerButton
                          value={selectedAnnotation.backgroundColor}
                          onChange={(color: ObjectBackgroundColor) =>
                            onChangeDmnModel({
                              ...dmnModel,
                              textAnnotations: (dmnModel.textAnnotations || []).map((a) =>
                                a.id === selectedAnnotation.id
                                  ? { ...a, backgroundColor: color }
                                  : a
                              ),
                            })
                          }
                        />
                        <button
                          type="button"
                          title="Delete annotation"
                          aria-label="Delete annotation"
                          onClick={() => {
                            onChangeDmnModel({
                              ...dmnModel,
                              textAnnotations: (dmnModel.textAnnotations || []).filter(
                                (a) => a.id !== selectedAnnotation.id
                              ),
                              associations: (dmnModel.associations || []).filter(
                                (assoc) =>
                                  assoc.sourceId !== selectedAnnotation.id &&
                                  assoc.targetId !== selectedAnnotation.id
                              ),
                            });
                            setDrdSelected(null);
                          }}
                          className="p-1.5 rounded text-slate-700 hover:bg-red-50 hover:text-red-600 transition-colors cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    );
                  })()}

                {/* Floating Mini Menu next to Selected DRD Connection */}
                {!draggingNode &&
                  !resizingDrdNode &&
                  !draggingDrdJoint &&
                  !marquee &&
                  !draggingEdgeEnd &&
                  selectedRequirement &&
                  (() => {
                    const pts = getDrdEdgeEndpoints(selectedRequirement);
                    if (!pts) return null;
                    const fullPts =
                      pts.waypoints && pts.waypoints.length >= 2
                        ? pts.waypoints
                        : [pts.p1, pts.p2];
                    const gripBoxes = fullPts.slice(1, -1).map((p) => ({
                      x: p.x - 10,
                      y: p.y - 10,
                      w: 20,
                      h: 20,
                    }));
                    const { left, top } = placeConnectionPopupMenu(
                      fullPts,
                      { w: 40, h: 36 },
                      canvasViewport,
                      { gripBoxes }
                    );
                    return (
                      <div
                        style={{ left, top }}
                        onClick={(e) => e.stopPropagation()}
                        className="absolute z-50 flex items-center gap-1 bg-white border border-slate-200 rounded-md shadow-md p-1"
                      >
                        <button
                          type="button"
                          title="Delete connection"
                          aria-label="Delete connection"
                          onClick={() => {
                            onChangeDmnModel({
                              ...dmnModel,
                              requirements: dmnModel.requirements.filter(
                                (r) => r.id !== selectedRequirement.id
                              ),
                            });
                            setDrdSelected(null);
                          }}
                          className="p-1.5 rounded text-slate-700 hover:bg-red-50 hover:text-red-600 transition-colors cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    );
                  })()}

                {/* Floating Mini Menu next to Selected DRD Association Link */}
                {!draggingNode &&
                  !resizingDrdNode &&
                  !draggingDrdJoint &&
                  !marquee &&
                  !draggingEdgeEnd &&
                  selectedAssociation &&
                  (() => {
                    const pts = computeDrdAssocPts(selectedAssociation);
                    if (!pts || pts.length < 2) return null;
                    const gripBoxes = pts.slice(1, -1).map((p) => ({
                      x: p.x - 10,
                      y: p.y - 10,
                      w: 20,
                      h: 20,
                    }));
                    const { left, top } = placeConnectionPopupMenu(
                      pts,
                      { w: 40, h: 36 },
                      canvasViewport,
                      { gripBoxes }
                    );
                    return (
                      <div
                        style={{ left, top }}
                        onClick={(e) => e.stopPropagation()}
                        className="absolute z-50 flex items-center gap-1 bg-white border border-slate-200 rounded-md shadow-md p-1"
                      >
                        <button
                          type="button"
                          title="Delete association link"
                          aria-label="Delete association link"
                          onClick={() => {
                            onChangeDmnModel({
                              ...dmnModel,
                              associations: (dmnModel.associations || []).filter(
                                (a) => a.id !== selectedAssociation.id
                              ),
                            });
                            setDrdSelected(null);
                          }}
                          className="p-1.5 rounded text-slate-700 hover:bg-red-50 hover:text-red-600 transition-colors cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    );
                  })()}
              </div>
            </div>

            <CanvasMinimap
              containerRef={drdScrollRef}
              contentWidth={drdCanvasWidth}
              contentHeight={drdCanvasHeight}
              items={drdMinimapItems}
              edges={drdMinimapEdges}
              title="DRD Map"
            />
          </div>

          <PanelResizeHandle
            onMouseDown={startResizeRight}
            onDoubleClick={resetRightWidth}
            isDragging={isResizingRight}
            ariaLabel="Resize DRD inspector panel"
          />

          {/* Right DRD Inspector (Aligned Properties with BPMN Tasks) */}
          <aside
            style={{ width: rightPanelWidth }}
            className="bg-white p-4 overflow-y-auto shrink-0 space-y-4"
          >
            {selectedRequirement && (() => {
              const reqTitle =
                selectedRequirement.kind === 'requiredDecision'
                  ? 'Information Requirement (Decision)'
                  : selectedRequirement.kind === 'requiredInput'
                  ? 'Information Requirement (Input Data)'
                  : selectedRequirement.kind === 'knowledgeRequirement'
                  ? 'Knowledge Requirement (BKM)'
                  : 'Authority Requirement';
              const resolveReqNodeName = (id: string) =>
                dmnModel.decisions.find((d) => d.id === id)?.name ||
                dmnModel.inputData.find((i) => i.id === id)?.name ||
                dmnModel.knowledgeSources.find((k) => k.id === id)?.name ||
                (dmnModel.businessKnowledgeModels || []).find((b) => b.id === id)?.name ||
                (dmnModel.decisionServices || []).find((s) => s.id === id)?.name ||
                (dmnModel.textAnnotations || []).find((a) => a.id === id)?.text ||
                id;
              return (
                <div className="space-y-4">
                  <EditablePanelTitle
                    value={reqTitle}
                    subtitle="DRD Dependency Connection"
                    readOnly
                    onChange={() => {}}
                    rightSlot={
                      <button
                        type="button"
                        title="Delete connection"
                        aria-label="Delete connection"
                        onClick={() => {
                          onChangeDmnModel({
                            ...dmnModel,
                            requirements: dmnModel.requirements.filter(
                              (r) => r.id !== selectedRequirement.id
                            ),
                          });
                          setDrdSelected(null);
                        }}
                        className="text-slate-400 hover:text-red-600 cursor-pointer"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    }
                  />
                  <ObjectDiagnosticsPanel
                    diagnostics={diagnosticsByTarget.get(selectedRequirement.id) || []}
                    onFix={onFixDiagnostic}
                  />
                  <div className="space-y-2 text-xs bg-slate-50 border border-slate-200 rounded-md p-3">
                    <div>
                      <p className="text-[10px] font-medium text-slate-500">From Source</p>
                      <p className="font-medium text-slate-900">
                        {resolveReqNodeName(selectedRequirement.sourceId)}
                      </p>
                    </div>
                    <div>
                      <p className="text-[10px] font-medium text-slate-500">To Target</p>
                      <p className="font-medium text-slate-900">
                        {resolveReqNodeName(selectedRequirement.targetDecisionId)}
                      </p>
                    </div>
                    <div>
                      <p className="text-[10px] font-medium text-slate-500">Requirement ID</p>
                      <p className="font-mono text-[11px] text-slate-600">
                        {selectedRequirement.id}
                      </p>
                    </div>
                  </div>
                </div>
              );
            })()}

            {drdSelected?.kind === 'decision' && activeDecision && (
              <>
                <EditablePanelTitle
                  value={activeDecision.name}
                  subtitle={isActiveExpression ? 'Expression (FEEL)' : 'DMN Decision Table'}
                  ariaLabel={isActiveExpression ? 'Expression Name' : 'Decision Name'}
                  onChange={(nextName) => {
                    commitDrdDecisionRename(activeDecision, nextName);
                    if (!activeDecision.decisionKey.trim()) {
                      const siblingIds = dmnModel.decisions
                        .filter((d) => d.id !== activeDecision.id)
                        .map((d) => d.decisionKey);
                      updateDecision(activeDecision.id, (d) => ({
                        ...d,
                        decisionKey: generatePrefixedId(
                          isActiveExpression ? 'Expression' : 'Decision',
                          nextName,
                          siblingIds
                        ),
                      }));
                    }
                  }}
                />

                <ObjectDiagnosticsPanel
                  diagnostics={diagnosticsByTarget.get(activeDecision.id) || []}
                  onFix={onFixDiagnostic}
                />

                <div className="space-y-2.5">
                  <div>
                    <label className="block text-[11px] font-medium text-slate-700 mb-1">
                      Decision Type
                    </label>
                    <select
                      value={activeDecision.decisionKind || 'decisionTable'}
                      onChange={(e) => {
                        const nextKind = e.target.value as DmnDecisionKind;
                        const updated = ensureDecisionMinimumStructure({
                          ...activeDecision,
                          decisionKind: nextKind,
                          expressionLanguage:
                            nextKind === 'literalExpression' ? 'feel' : activeDecision.expressionLanguage,
                          mapDecisionResult:
                            nextKind === 'literalExpression'
                              ? 'singleEntry'
                              : activeDecision.outputs.length <= 1
                              ? 'singleEntry'
                              : 'singleResult',
                        });
                        const { schema: nextSchema, decision: synced } =
                          syncDecisionOutputObject(schema, updated);
                        onChangeDmnAndSchema(
                          {
                            ...dmnModel,
                            decisions: dmnModel.decisions.map((d) =>
                              d.id === activeDecision.id ? synced : d
                            ),
                          },
                          nextSchema
                        );
                      }}
                      className="w-full px-2.5 py-1.5 text-xs border border-slate-200 rounded-md bg-white"
                    >
                      <option value="decisionTable">DMN Decision Table</option>
                      <option value="literalExpression">FEEL Expression</option>
                    </select>
                  </div>
                  <div>
                    <label className="block text-[11px] font-medium text-slate-700 mb-1">
                      {isActiveExpression
                        ? 'Expression ID (decisionRef)'
                        : 'Decision ID (decisionRef)'}
                    </label>
                    <div className="flex items-center gap-1.5">
                      <input
                        type="text"
                        value={activeDecision.decisionKey}
                        onFocus={() => {
                          focusBaselineRef.current[`drdkey:${activeDecision.id}`] =
                            activeDecision.decisionKey;
                        }}
                        onChange={(e) => {
                          updateDecision(activeDecision.id, (d) => ({
                            ...d,
                            decisionKey: e.target.value,
                          }));
                        }}
                        onBlur={() => {
                          const baseline =
                            focusBaselineRef.current[`drdkey:${activeDecision.id}`];
                          delete focusBaselineRef.current[`drdkey:${activeDecision.id}`];
                          if (baseline && baseline !== activeDecision.decisionKey) {
                            triggerRenameCheck(
                              'decisionKey',
                              baseline,
                              activeDecision.decisionKey,
                              activeDecision.name,
                              () =>
                                updateDecision(activeDecision.id, (d) => ({
                                  ...d,
                                  decisionKey: baseline,
                                }))
                            );
                          }
                        }}
                        className="flex-1 min-w-0 px-2.5 py-1.5 text-xs font-mono border border-slate-200 rounded-md"
                      />
                      <button
                        type="button"
                        onClick={() => {
                          const oldKey = activeDecision.decisionKey;
                          const siblingIds = dmnModel.decisions
                            .filter((d) => d.id !== activeDecision.id)
                            .map((d) => d.decisionKey);
                          const nextKey = generatePrefixedId(
                            isActiveExpression ? 'Expression' : 'Decision',
                            activeDecision.name || 'Decision',
                            siblingIds
                          );
                          if (nextKey === oldKey) return;
                          updateDecision(activeDecision.id, (d) => ({
                            ...d,
                            decisionKey: nextKey,
                          }));
                          triggerRenameCheck(
                            'decisionKey',
                            oldKey,
                            nextKey,
                            activeDecision.name,
                            () =>
                              updateDecision(activeDecision.id, (d) => ({
                                ...d,
                                decisionKey: oldKey,
                              }))
                          );
                        }}
                        title="Auto-generate Decision ID"
                        aria-label="Auto-generate Decision ID"
                        className="p-1.5 text-slate-600 hover:text-blue-600 bg-slate-100 hover:bg-blue-50 border border-slate-200 rounded-md cursor-pointer shrink-0"
                      >
                        <Wand2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                  <div>
                    <label className="block text-[11px] font-medium text-slate-700 mb-1">
                      Description
                    </label>
                    <textarea
                      rows={2}
                      value={activeDecision.description || ''}
                      onChange={(e) =>
                        updateDecision(activeDecision.id, (d) => ({
                          ...d,
                          description: e.target.value,
                        }))
                      }
                      placeholder="Describe decision logic or scope..."
                      className="w-full px-2.5 py-1.5 text-xs border border-slate-200 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-600"
                    />
                  </div>
                </div>

                {/* Aligned Task / Decision Properties (Same as BPMN Task Inspector) */}
                <div className="pt-3 border-t border-slate-200 space-y-2.5">
                  <p className="text-xs font-semibold text-slate-900">
                    {isActiveExpression ? 'Expression Properties' : 'DMN Binding & Execution'}
                  </p>

                  {isActiveExpression ? (
                    <div className="p-2.5 bg-violet-50/60 border border-violet-200 rounded-md space-y-1">
                      <p className="text-[10px] font-semibold text-violet-700">
                        Language: FEEL
                      </p>
                      <p className="text-[11px] font-mono text-slate-800 truncate">
                        {activeDecision.expressionText || '(empty expression)'}
                      </p>
                    </div>
                  ) : (
                    <div className="grid grid-cols-2 gap-2">
                      <div>
                        <label className="block text-[11px] font-medium text-slate-700 mb-1">
                          Hit Policy
                        </label>
                        <select
                          value={activeDecision.hitPolicy}
                          onChange={(e) =>
                            updateDecision(activeDecision.id, (d) => ({
                              ...d,
                              hitPolicy: e.target.value as DmnHitPolicy,
                            }))
                          }
                          className="w-full px-2.5 py-1.5 text-xs font-mono border border-slate-200 rounded-md bg-white"
                        >
                          {HIT_POLICIES.map((hp) => (
                            <option key={hp} value={hp}>
                              {hp}
                            </option>
                          ))}
                        </select>
                      </div>
                      {activeDecision.hitPolicy === 'COLLECT' && (
                        <div>
                          <label className="block text-[11px] font-medium text-slate-700 mb-1">
                            Aggregator
                          </label>
                          <select
                            value={activeDecision.aggregation || 'NONE'}
                            onChange={(e) =>
                              updateDecision(activeDecision.id, (d) => ({
                                ...d,
                                aggregation: e.target.value as DmnCollectAggregator,
                              }))
                            }
                            className="w-full px-2.5 py-1.5 text-xs font-mono border border-slate-200 rounded-md bg-white"
                          >
                            <option value="NONE">NONE (List)</option>
                            <option value="SUM">SUM (+)</option>
                            <option value="COUNT">COUNT (#)</option>
                            <option value="MIN">MIN (&lt;)</option>
                            <option value="MAX">MAX (&gt;)</option>
                          </select>
                        </div>
                      )}
                    </div>
                  )}

                  <div className="grid grid-cols-2 gap-2">
                    <div>
                      <label className="block text-[11px] font-medium text-slate-700 mb-1">
                        {isActiveExpression || activeDecision.outputs.length <= 1
                          ? 'Output Variable'
                          : 'Result Object Variable'}
                      </label>
                      {isActiveExpression || activeDecision.outputs.length <= 1 ? (
                        <div
                          title="Derived from Output Parameter below"
                          className="w-full px-2 py-1.5 text-xs font-mono text-emerald-800 bg-emerald-50/70 border border-emerald-200 rounded-md truncate"
                        >
                          {activeDecision.outputs[0]?.schemaPath ||
                            activeDecision.outputs[0]?.name ||
                            '(unbound)'}
                        </div>
                      ) : (
                        <input
                          type="text"
                          value={activeDecision.resultVariable || ''}
                          onChange={(e) =>
                            updateDecision(activeDecision.id, (d) => ({
                              ...d,
                              resultVariable: e.target.value,
                            }))
                          }
                          placeholder={`${activeDecision.decisionKey}Result`}
                          className="w-full px-2 py-1.5 text-xs font-mono border border-slate-200 rounded-md"
                        />
                      )}
                    </div>
                    <div>
                      <label className="block text-[11px] font-medium text-slate-700 mb-1">
                        mapDecisionResult
                      </label>
                      <select
                        value={
                          activeDecision.mapDecisionResult ||
                          (activeDecision.outputs.length <= 1 ? 'singleEntry' : 'singleResult')
                        }
                        onChange={(e) =>
                          updateDecision(activeDecision.id, (d) => ({
                            ...d,
                            mapDecisionResult: e.target.value as CamundaMapDecisionResult,
                          }))
                        }
                        className="w-full px-2 py-1.5 text-xs font-mono border border-slate-200 rounded-md bg-white"
                      >
                        <option value="singleEntry">singleEntry</option>
                        <option value="singleResult">singleResult</option>
                        <option value="collectEntries">collectEntries</option>
                        <option value="resultList">resultList</option>
                      </select>
                    </div>
                  </div>
                  {engineProfile !== 'camunda8' && (
                    <div className="grid grid-cols-2 gap-2">
                      <div>
                        <label className="block text-[11px] font-medium text-slate-700 mb-1">
                          {engineProfile === 'operaton' ? 'operaton' : 'camunda'}:historyTimeToLive
                        </label>
                        <input
                          type="text"
                          value={activeDecision.historyTimeToLive || ''}
                          onChange={(e) =>
                            updateDecision(activeDecision.id, (d) => ({
                              ...d,
                              historyTimeToLive: e.target.value,
                            }))
                          }
                          placeholder="P180D"
                          className="w-full px-2 py-1.5 text-xs font-mono border border-slate-200 rounded-md"
                        />
                      </div>
                      <div>
                        <label className="block text-[11px] font-medium text-slate-700 mb-1">
                          {engineProfile === 'operaton' ? 'operaton' : 'camunda'}:versionTag
                        </label>
                        <input
                          type="text"
                          value={activeDecision.versionTag || ''}
                          onChange={(e) =>
                            updateDecision(activeDecision.id, (d) => ({
                              ...d,
                              versionTag: e.target.value,
                            }))
                          }
                          placeholder="v1.0.0"
                          className="w-full px-2 py-1.5 text-xs font-mono border border-slate-200 rounded-md"
                        />
                      </div>
                    </div>
                  )}
                </div>

                <button
                  type="button"
                  onClick={() => setViewMode('table')}
                  className={`w-full px-3 py-2 text-xs font-semibold text-white rounded-md cursor-pointer ${
                    isActiveExpression
                      ? 'bg-violet-600 hover:bg-violet-700'
                      : 'bg-blue-600 hover:bg-blue-700'
                  }`}
                >
                  {isActiveExpression ? 'Edit FEEL Expression' : 'Edit Decision Table'}
                </button>

                <TaskDrawingReferencesList
                  references={decisionDrawingRefs}
                  onOpenReference={handleOpenDrawingReference}
                />

                {/* Input & Output Parameters Summary (Matching BPMN Inspector) */}
                <div className="pt-3 border-t border-slate-200 space-y-3">
                  <div>
                    <div className="flex items-center justify-between mb-1.5">
                      <span className="text-xs font-semibold text-slate-800">
                        Input Parameters ({activeDecision.inputs.length})
                      </span>
                      <button
                        type="button"
                        onClick={addInputColumn}
                        className="text-[11px] font-medium text-blue-600 hover:underline flex items-center gap-0.5 cursor-pointer"
                      >
                        <Plus className="w-3 h-3" /> Add
                      </button>
                    </div>
                    <div className="space-y-1.5">
                      {sortByAlpha(
                        activeDecision.inputs,
                        (inp) => {
                          const vMeta =
                            inp.inputMode !== 'expression' && inp.schemaPath
                              ? varByPath.get(inp.schemaPath)
                              : undefined;
                          return (
                            vMeta?.friendlyName ||
                            inp.label ||
                            inp.inputVariable ||
                            inp.inputExpression ||
                            inp.schemaPath
                          );
                        }
                      ).map((inp) => {
                        const vMeta =
                          inp.inputMode !== 'expression' && inp.schemaPath
                            ? varByPath.get(inp.schemaPath)
                            : undefined;
                        const effectiveType = vMeta?.camundaType || inp.typeRef;
                        return (
                          <div
                            key={inp.id}
                            className="px-2.5 py-1.5 bg-slate-50 border border-slate-200 rounded flex items-center justify-between gap-2 text-xs"
                          >
                            <div className="min-w-0">
                              <p className="font-medium text-slate-900 truncate">
                                {vMeta?.friendlyName ||
                                  inp.label ||
                                  inp.inputVariable ||
                                  inp.inputExpression ||
                                  '(input)'}
                              </p>
                              <p className="text-[10px] font-mono text-slate-500 truncate">
                                {inp.inputMode === 'expression'
                                  ? `${inp.inputExpression || '(empty expression)'} · Expr · ${inp.typeRef}`
                                  : `${inp.schemaPath || '(unbound)'} · ${effectiveType}`}
                              </p>
                            </div>
                            {inp.inputMode === 'expression' ? (
                              <button
                                type="button"
                                onClick={() => setViewMode('table')}
                                className="px-1.5 py-0.5 text-[10px] font-semibold text-violet-700 bg-violet-50 hover:bg-violet-100 border border-violet-200 rounded cursor-pointer shrink-0"
                                title="Edit FEEL expression in decision editor"
                              >
                                Expr
                              </button>
                            ) : (
                              <button
                                type="button"
                                onClick={() => openEditParamModal('input', inp.id)}
                                className="p-1 text-slate-400 hover:text-blue-600 cursor-pointer shrink-0"
                                title="Edit parameter properties"
                              >
                                <SlidersHorizontal className="w-3.5 h-3.5" />
                              </button>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  </div>

                  <div>
                    <div className="flex items-center justify-between mb-1.5">
                      <span className="text-xs font-semibold text-slate-800">
                        Output Parameters ({activeDecision.outputs.length})
                      </span>
                      <button
                        type="button"
                        onClick={addOutputColumn}
                        className="text-[11px] font-medium text-emerald-700 hover:underline flex items-center gap-0.5 cursor-pointer"
                      >
                        <Plus className="w-3 h-3" /> Add
                      </button>
                    </div>
                    <div className="space-y-1.5">
                      {sortByAlpha(
                        activeDecision.outputs,
                        (out) => {
                          const vMeta = out.schemaPath
                            ? varByPath.get(out.schemaPath)
                            : undefined;
                          return vMeta?.friendlyName || out.label || out.name || out.schemaPath;
                        }
                      ).map((out) => {
                        const vMeta = out.schemaPath
                          ? varByPath.get(out.schemaPath)
                          : undefined;
                        const effectiveType = vMeta?.camundaType || out.typeRef;
                        return (
                          <div
                            key={out.id}
                            className="px-2.5 py-1.5 bg-slate-50 border border-slate-200 rounded flex items-center justify-between gap-2 text-xs"
                          >
                            <div className="min-w-0">
                              <p className="font-medium text-slate-900 truncate">
                                {vMeta?.friendlyName || out.label || out.name}
                              </p>
                              <p className="text-[10px] font-mono text-slate-500 truncate">
                                {out.schemaPath || out.name} · {effectiveType}
                              </p>
                            </div>
                            <button
                              type="button"
                              onClick={() => openEditParamModal('output', out.id)}
                              className="p-1 text-slate-400 hover:text-emerald-700 cursor-pointer shrink-0"
                              title="Edit parameter properties"
                            >
                              <SlidersHorizontal className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                </div>

                {/* DRD Dependencies */}
                <div className="pt-3 border-t border-slate-200 space-y-2">
                  <p className="text-xs font-semibold text-slate-700">
                    DRD Dependencies
                  </p>
                  {(() => {
                    const resolveDepName = (sourceId: string) =>
                      dmnModel.decisions.find((d) => d.id === sourceId)?.name ||
                      dmnModel.inputData.find((i) => i.id === sourceId)?.name ||
                      dmnModel.knowledgeSources.find((k) => k.id === sourceId)?.name ||
                      (dmnModel.businessKnowledgeModels || []).find((b) => b.id === sourceId)?.name ||
                      (dmnModel.decisionServices || []).find((s) => s.id === sourceId)?.name ||
                      (dmnModel.textAnnotations || []).find((a) => a.id === sourceId)?.text ||
                      sourceId;
                    return sortByAlpha(
                      dmnModel.requirements.filter((r) => r.targetDecisionId === activeDecision.id),
                      (req) => resolveDepName(req.sourceId)
                    ).map((req) => (
                      <div
                        key={req.id}
                        className="flex items-center justify-between text-xs p-2 bg-slate-50 border border-slate-200 rounded"
                      >
                        <span className="truncate text-slate-700">
                          {resolveDepName(req.sourceId)}
                        </span>
                        <button
                          type="button"
                          onClick={() =>
                            onChangeDmnModel({
                              ...dmnModel,
                              requirements: dmnModel.requirements.filter(
                                (item) => item.id !== req.id
                              ),
                            })
                          }
                          className="text-slate-400 hover:text-red-600 cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    ));
                  })()}
                </div>

                {/* Position, Size & Color */}
                <div className="pt-3 border-t border-slate-200 space-y-2">
                  <div className="flex items-center justify-between">
                    <p className="text-xs font-semibold text-slate-700">Position, Size &amp; Color</p>
                    <ObjectColorPickerButton
                      value={activeDecision.backgroundColor}
                      onChange={(color: ObjectBackgroundColor) =>
                        updateDecision(activeDecision.id, (d) => ({ ...d, backgroundColor: color }))
                      }
                    />
                  </div>
                  <div className="grid grid-cols-4 gap-1.5">
                    <div>
                      <label className="block text-[10px] text-slate-500 mb-0.5">X</label>
                      <input
                        type="number"
                        value={Math.round(activeDecision.x)}
                        onChange={(e) =>
                          updateDecision(activeDecision.id, (d) => ({
                            ...d,
                            x: Number(e.target.value) || 0,
                          }))
                        }
                        className="w-full px-1.5 py-1 text-xs font-mono border border-slate-200 rounded"
                      />
                    </div>
                    <div>
                      <label className="block text-[10px] text-slate-500 mb-0.5">Y</label>
                      <input
                        type="number"
                        value={Math.round(activeDecision.y)}
                        onChange={(e) =>
                          updateDecision(activeDecision.id, (d) => ({
                            ...d,
                            y: Number(e.target.value) || 0,
                          }))
                        }
                        className="w-full px-1.5 py-1 text-xs font-mono border border-slate-200 rounded"
                      />
                    </div>
                    <div>
                      <label className="block text-[10px] text-slate-500 mb-0.5">W</label>
                      <input
                        type="number"
                        min={120}
                        value={Math.round(activeDecision.width || 204)}
                        onChange={(e) =>
                          updateDecision(activeDecision.id, (d) => ({
                            ...d,
                            width: Math.max(120, Number(e.target.value) || 204),
                          }))
                        }
                        className="w-full px-1.5 py-1 text-xs font-mono border border-slate-200 rounded"
                      />
                    </div>
                    <div>
                      <label className="block text-[10px] text-slate-500 mb-0.5">H</label>
                      <input
                        type="number"
                        min={56}
                        value={Math.round(activeDecision.height || 86)}
                        onChange={(e) =>
                          updateDecision(activeDecision.id, (d) => ({
                            ...d,
                            height: Math.max(56, Number(e.target.value) || 86),
                          }))
                        }
                        className="w-full px-1.5 py-1 text-xs font-mono border border-slate-200 rounded"
                      />
                    </div>
                  </div>
                </div>
              </>
            )}

            {selectedInputData && (
              <>
                <EditablePanelTitle
                  value={selectedInputData.name}
                  subtitle="DRD Input Data"
                  ariaLabel="Input Data Name"
                  onChange={(nextName) => {
                    const trimmed = nextName.trim() || selectedInputData.name;
                    const siblingIds = dmnModel.inputData
                      .filter((i) => i.id !== selectedInputData.id)
                      .map((i) => i.key);
                    const shouldGen = !selectedInputData.key.trim();
                    onChangeDmnModel({
                      ...dmnModel,
                      inputData: dmnModel.inputData.map((i) =>
                        i.id === selectedInputData.id
                          ? {
                              ...i,
                              name: trimmed,
                              ...(shouldGen
                                ? {
                                    key: generatePrefixedId(
                                      'InputData',
                                      trimmed,
                                      siblingIds
                                    ),
                                  }
                                : {}),
                            }
                          : i
                      ),
                    });
                  }}
                  rightSlot={
                    <button
                      type="button"
                      title="Delete Input Data"
                      aria-label="Delete Input Data"
                      onClick={() => {
                        onChangeDmnModel({
                          ...dmnModel,
                          inputData: dmnModel.inputData.filter(
                            (i) => i.id !== selectedInputData.id
                          ),
                          requirements: dmnModel.requirements.filter(
                            (r) => r.sourceId !== selectedInputData.id
                          ),
                        });
                        setDrdSelected(null);
                      }}
                      className="text-slate-400 hover:text-red-600 cursor-pointer"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  }
                />
                <ObjectDiagnosticsPanel
                  diagnostics={diagnosticsByTarget.get(selectedInputData.id) || []}
                  onFix={onFixDiagnostic}
                />
                <div>
                  <label className="block text-[11px] font-medium text-slate-700 mb-1">
                    Input Data ID
                  </label>
                  <div className="flex items-center gap-1.5">
                    <input
                      type="text"
                      value={selectedInputData.key}
                      onChange={(e) => {
                        onChangeDmnModel({
                          ...dmnModel,
                          inputData: dmnModel.inputData.map((i) =>
                            i.id === selectedInputData.id
                              ? { ...i, key: e.target.value }
                              : i
                          ),
                        });
                      }}
                      placeholder="Auto-generated from name when empty"
                      className="flex-1 min-w-0 px-2.5 py-1.5 text-xs font-mono border border-slate-200 rounded-md"
                    />
                    <button
                      type="button"
                      onClick={() => {
                        const siblingIds = dmnModel.inputData
                          .filter((i) => i.id !== selectedInputData.id)
                          .map((i) => i.key);
                        const nextKey = generatePrefixedId(
                          'InputData',
                          selectedInputData.name || 'InputData',
                          siblingIds
                        );
                        onChangeDmnModel({
                          ...dmnModel,
                          inputData: dmnModel.inputData.map((i) =>
                            i.id === selectedInputData.id ? { ...i, key: nextKey } : i
                          ),
                        });
                      }}
                      title="Auto-generate Input Data ID"
                      aria-label="Auto-generate Input Data ID"
                      className="p-1.5 text-slate-600 hover:text-blue-600 bg-slate-100 hover:bg-blue-50 border border-slate-200 rounded-md cursor-pointer shrink-0"
                    >
                      <Wand2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
                <div className="pt-2 border-t border-slate-200 space-y-2">
                  <div className="flex items-center justify-between">
                    <p className="text-xs font-semibold text-slate-700">Position, Size &amp; Color</p>
                    <ObjectColorPickerButton
                      value={selectedInputData.backgroundColor}
                      onChange={(color: ObjectBackgroundColor) =>
                        onChangeDmnModel({
                          ...dmnModel,
                          inputData: dmnModel.inputData.map((i) =>
                            i.id === selectedInputData.id ? { ...i, backgroundColor: color } : i
                          ),
                        })
                      }
                    />
                  </div>
                  <div className="grid grid-cols-4 gap-1.5">
                    <div>
                      <label className="block text-[10px] text-slate-500 mb-0.5">X</label>
                      <input
                        type="number"
                        value={Math.round(selectedInputData.x)}
                        onChange={(e) =>
                          onChangeDmnModel({
                            ...dmnModel,
                            inputData: dmnModel.inputData.map((i) =>
                              i.id === selectedInputData.id
                                ? { ...i, x: Number(e.target.value) || 0 }
                                : i
                            ),
                          })
                        }
                        className="w-full px-1.5 py-1 text-xs font-mono border border-slate-200 rounded"
                      />
                    </div>
                    <div>
                      <label className="block text-[10px] text-slate-500 mb-0.5">Y</label>
                      <input
                        type="number"
                        value={Math.round(selectedInputData.y)}
                        onChange={(e) =>
                          onChangeDmnModel({
                            ...dmnModel,
                            inputData: dmnModel.inputData.map((i) =>
                              i.id === selectedInputData.id
                                ? { ...i, y: Number(e.target.value) || 0 }
                                : i
                            ),
                          })
                        }
                        className="w-full px-1.5 py-1 text-xs font-mono border border-slate-200 rounded"
                      />
                    </div>
                    <div>
                      <label className="block text-[10px] text-slate-500 mb-0.5">W</label>
                      <input
                        type="number"
                        min={100}
                        value={Math.round(selectedInputData.width || 156)}
                        onChange={(e) =>
                          onChangeDmnModel({
                            ...dmnModel,
                            inputData: dmnModel.inputData.map((i) =>
                              i.id === selectedInputData.id
                                ? { ...i, width: Math.max(100, Number(e.target.value) || 156) }
                                : i
                            ),
                          })
                        }
                        className="w-full px-1.5 py-1 text-xs font-mono border border-slate-200 rounded"
                      />
                    </div>
                    <div>
                      <label className="block text-[10px] text-slate-500 mb-0.5">H</label>
                      <input
                        type="number"
                        min={40}
                        value={Math.round(selectedInputData.height || 52)}
                        onChange={(e) =>
                          onChangeDmnModel({
                            ...dmnModel,
                            inputData: dmnModel.inputData.map((i) =>
                              i.id === selectedInputData.id
                                ? { ...i, height: Math.max(40, Number(e.target.value) || 52) }
                                : i
                            ),
                          })
                        }
                        className="w-full px-1.5 py-1 text-xs font-mono border border-slate-200 rounded"
                      />
                    </div>
                  </div>
                </div>
                <div className="space-y-2 pt-2 border-t border-slate-200">
                  <p className="text-xs font-semibold text-slate-800">
                    Provided Schema Variables
                  </p>
                  {sortByAlpha(selectedInputData.variablePaths, (vp) => varByPath.get(vp)?.friendlyName || vp).map((vp) => {
                    const vMeta = varByPath.get(vp);
                    return (
                      <div
                        key={vp}
                        className="flex items-center justify-between text-xs px-2.5 py-1.5 bg-slate-50 border border-slate-200 rounded gap-2"
                      >
                        <div className="min-w-0">
                          <p className="font-medium text-slate-900 truncate">
                            {vMeta?.friendlyName || vp}
                          </p>
                          <p className="font-mono text-[10px] text-slate-500 truncate">{vp}</p>
                        </div>
                        <button
                          type="button"
                          onClick={() =>
                            onChangeDmnModel({
                              ...dmnModel,
                              inputData: dmnModel.inputData.map((i) =>
                                i.id === selectedInputData.id
                                  ? {
                                      ...i,
                                      variablePaths: i.variablePaths.filter((p) => p !== vp),
                                    }
                                  : i
                              ),
                            })
                          }
                          className="text-slate-400 hover:text-red-600 cursor-pointer shrink-0"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    );
                  })}

                  <VariablePicker
                    value=""
                    placeholder="+ Pick or create variable..."
                    variables={schemaVariables}
                    databaseSources={databaseSources}
                    decisions={dmnModel.decisions}
                    suggestedItems={drdSourceSuggestedItems}
                    suggestedGroupTitle="Variables Used by Connected Decisions"
                    onSelect={(path) => {
                      if (!selectedInputData.variablePaths.includes(path)) {
                        const updated = {
                          ...dmnModel,
                          inputData: dmnModel.inputData.map((i) =>
                            i.id === selectedInputData.id
                              ? { ...i, variablePaths: [...i.variablePaths, path] }
                              : i
                          ),
                        };
                        onChangeDmnModel(
                          syncDrdSourceVariablesToConnectedDecisions(
                            updated,
                            'inputData',
                            selectedInputData.id,
                            path,
                            schemaVariables
                          )
                        );
                      }
                    }}
                    onCreateVariable={(newVar) => {
                      onCreateVariable(newVar);
                      const updated = {
                        ...dmnModel,
                        inputData: dmnModel.inputData.map((i) =>
                          i.id === selectedInputData.id
                            ? { ...i, variablePaths: [...i.variablePaths, newVar.path] }
                            : i
                        ),
                      };
                      onChangeDmnModel(
                        syncDrdSourceVariablesToConnectedDecisions(
                          updated,
                          'inputData',
                          selectedInputData.id,
                          newVar.path,
                          schemaVariables
                        )
                      );
                    }}
                  />
                </div>
              </>
            )}

            {selectedKnowledgeSource && (() => {
              const linkedDb =
                selectedKnowledgeSource.sourceType === 'database' &&
                selectedKnowledgeSource.databaseSourceId
                  ? databaseSources.find(
                      (d) => d.id === selectedKnowledgeSource.databaseSourceId
                    )
                  : undefined;
              return (
              <>
                <EditablePanelTitle
                  value={linkedDb?.name || selectedKnowledgeSource.name}
                  subtitle={
                    linkedDb
                      ? `DRD Knowledge Source · DB (${linkedDb.tableName})`
                      : 'DRD Knowledge Source'
                  }
                  ariaLabel="Knowledge Source Name"
                  onChange={(nextName) => {
                    const trimmed = nextName.trim() || selectedKnowledgeSource.name;
                    const siblingIds = dmnModel.knowledgeSources
                      .filter((k) => k.id !== selectedKnowledgeSource.id)
                      .map((k) => k.key);
                    const shouldGen = !selectedKnowledgeSource.key.trim();
                    onChangeDmnModel({
                      ...dmnModel,
                      knowledgeSources: dmnModel.knowledgeSources.map((k) =>
                        k.id === selectedKnowledgeSource.id
                          ? {
                              ...k,
                              name: trimmed,
                              ...(shouldGen
                                ? {
                                    key: generatePrefixedId(
                                      'KnowledgeSource',
                                      trimmed,
                                      siblingIds
                                    ),
                                  }
                                : {}),
                            }
                          : k
                      ),
                    });
                  }}
                  rightSlot={
                    <button
                      type="button"
                      title="Delete Knowledge Source"
                      aria-label="Delete Knowledge Source"
                      onClick={() => {
                        onChangeDmnModel({
                          ...dmnModel,
                          knowledgeSources: dmnModel.knowledgeSources.filter(
                            (k) => k.id !== selectedKnowledgeSource.id
                          ),
                          requirements: dmnModel.requirements.filter(
                            (r) => r.sourceId !== selectedKnowledgeSource.id
                          ),
                        });
                        setDrdSelected(null);
                      }}
                      className="text-slate-400 hover:text-red-600 cursor-pointer"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  }
                />
                <ObjectDiagnosticsPanel
                  diagnostics={diagnosticsByTarget.get(selectedKnowledgeSource.id) || []}
                  onFix={onFixDiagnostic}
                />
                <div>
                  <label className="block text-[11px] font-medium text-slate-700 mb-1">
                    Source Type
                  </label>
                  <select
                    value={selectedKnowledgeSource.sourceType}
                    onChange={(e) =>
                      onChangeDmnModel({
                        ...dmnModel,
                        knowledgeSources: dmnModel.knowledgeSources.map((k) =>
                          k.id === selectedKnowledgeSource.id
                            ? {
                                ...k,
                                sourceType: e.target.value as DmnKnowledgeSource['sourceType'],
                              }
                            : k
                        ),
                      })
                    }
                    className="w-full px-2.5 py-1.5 text-xs border border-slate-200 rounded-md bg-white"
                  >
                    <option value="policy">Business Policy</option>
                    <option value="database">Database Lookup</option>
                    <option value="regulation">Regulation</option>
                    <option value="model">Analytical Model</option>
                  </select>
                </div>
                <div>
                  <label className="block text-[11px] font-medium text-slate-700 mb-1">
                    Knowledge Source ID
                  </label>
                  <div className="flex items-center gap-1.5">
                    <input
                      type="text"
                      value={selectedKnowledgeSource.key}
                      onChange={(e) => {
                        onChangeDmnModel({
                          ...dmnModel,
                          knowledgeSources: dmnModel.knowledgeSources.map((k) =>
                            k.id === selectedKnowledgeSource.id
                              ? { ...k, key: e.target.value }
                              : k
                          ),
                        });
                      }}
                      placeholder="Auto-generated from name when empty"
                      className="flex-1 min-w-0 px-2.5 py-1.5 text-xs font-mono border border-slate-200 rounded-md"
                    />
                    <button
                      type="button"
                      onClick={() => {
                        const siblingIds = dmnModel.knowledgeSources
                          .filter((k) => k.id !== selectedKnowledgeSource.id)
                          .map((k) => k.key);
                        const nextKey = generatePrefixedId(
                          'KnowledgeSource',
                          selectedKnowledgeSource.name || 'KnowledgeSource',
                          siblingIds
                        );
                        onChangeDmnModel({
                          ...dmnModel,
                          knowledgeSources: dmnModel.knowledgeSources.map((k) =>
                            k.id === selectedKnowledgeSource.id
                              ? { ...k, key: nextKey }
                              : k
                          ),
                        });
                      }}
                      title="Auto-generate Knowledge Source ID"
                      aria-label="Auto-generate Knowledge Source ID"
                      className="p-1.5 text-slate-600 hover:text-blue-600 bg-slate-100 hover:bg-blue-50 border border-slate-200 rounded-md cursor-pointer shrink-0"
                    >
                      <Wand2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
                <div>
                  <label className="block text-[11px] font-medium text-slate-700 mb-1">
                    Description
                  </label>
                  <textarea
                    rows={2}
                    value={selectedKnowledgeSource.description || ''}
                    onChange={(e) =>
                      onChangeDmnModel({
                        ...dmnModel,
                        knowledgeSources: dmnModel.knowledgeSources.map((k) =>
                          k.id === selectedKnowledgeSource.id
                            ? { ...k, description: e.target.value }
                            : k
                        ),
                      })
                    }
                    placeholder="Describe authority or source document..."
                    className="w-full px-2.5 py-1.5 text-xs border border-slate-200 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-600"
                  />
                </div>
                <div className="pt-2 border-t border-slate-200 space-y-2">
                  <div className="flex items-center justify-between">
                    <p className="text-xs font-semibold text-slate-700">Position, Size &amp; Color</p>
                    <ObjectColorPickerButton
                      value={selectedKnowledgeSource.backgroundColor}
                      onChange={(color: ObjectBackgroundColor) =>
                        onChangeDmnModel({
                          ...dmnModel,
                          knowledgeSources: dmnModel.knowledgeSources.map((k) =>
                            k.id === selectedKnowledgeSource.id ? { ...k, backgroundColor: color } : k
                          ),
                        })
                      }
                    />
                  </div>
                  <div className="grid grid-cols-4 gap-1.5">
                    <div>
                      <label className="block text-[10px] text-slate-500 mb-0.5">X</label>
                      <input
                        type="number"
                        value={Math.round(selectedKnowledgeSource.x)}
                        onChange={(e) =>
                          onChangeDmnModel({
                            ...dmnModel,
                            knowledgeSources: dmnModel.knowledgeSources.map((k) =>
                              k.id === selectedKnowledgeSource.id
                                ? { ...k, x: Number(e.target.value) || 0 }
                                : k
                            ),
                          })
                        }
                        className="w-full px-1.5 py-1 text-xs font-mono border border-slate-200 rounded"
                      />
                    </div>
                    <div>
                      <label className="block text-[10px] text-slate-500 mb-0.5">Y</label>
                      <input
                        type="number"
                        value={Math.round(selectedKnowledgeSource.y)}
                        onChange={(e) =>
                          onChangeDmnModel({
                            ...dmnModel,
                            knowledgeSources: dmnModel.knowledgeSources.map((k) =>
                              k.id === selectedKnowledgeSource.id
                                ? { ...k, y: Number(e.target.value) || 0 }
                                : k
                            ),
                          })
                        }
                        className="w-full px-1.5 py-1 text-xs font-mono border border-slate-200 rounded"
                      />
                    </div>
                    <div>
                      <label className="block text-[10px] text-slate-500 mb-0.5">W</label>
                      <input
                        type="number"
                        min={110}
                        value={Math.round(selectedKnowledgeSource.width || 172)}
                        onChange={(e) =>
                          onChangeDmnModel({
                            ...dmnModel,
                            knowledgeSources: dmnModel.knowledgeSources.map((k) =>
                              k.id === selectedKnowledgeSource.id
                                ? { ...k, width: Math.max(110, Number(e.target.value) || 172) }
                                : k
                            ),
                          })
                        }
                        className="w-full px-1.5 py-1 text-xs font-mono border border-slate-200 rounded"
                      />
                    </div>
                    <div>
                      <label className="block text-[10px] text-slate-500 mb-0.5">H</label>
                      <input
                        type="number"
                        min={48}
                        value={Math.round(selectedKnowledgeSource.height || 64)}
                        onChange={(e) =>
                          onChangeDmnModel({
                            ...dmnModel,
                            knowledgeSources: dmnModel.knowledgeSources.map((k) =>
                              k.id === selectedKnowledgeSource.id
                                ? { ...k, height: Math.max(48, Number(e.target.value) || 64) }
                                : k
                            ),
                          })
                        }
                        className="w-full px-1.5 py-1 text-xs font-mono border border-slate-200 rounded"
                      />
                    </div>
                  </div>
                </div>

                {selectedKnowledgeSource.sourceType === 'database' && (
                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between">
                      <label className="block text-[11px] font-medium text-slate-700">
                        Linked Database Source
                      </label>
                      {linkedDb && onOpenDatabaseSources && (
                        <button
                          type="button"
                          onClick={onOpenDatabaseSources}
                          className="text-[11px] font-medium text-blue-600 hover:underline cursor-pointer"
                        >
                          Open DB Sources
                        </button>
                      )}
                    </div>
                    <div className="flex items-center gap-2">
                      <Database className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                      <select
                        value={selectedKnowledgeSource.databaseSourceId || ''}
                        onChange={(e) => {
                          const nextDbId = e.target.value;
                          const chosenDb = databaseSources.find(
                            (d) => d.id === nextDbId
                          );
                          onChangeDmnModel({
                            ...dmnModel,
                            knowledgeSources: dmnModel.knowledgeSources.map((k) =>
                              k.id === selectedKnowledgeSource.id
                                ? {
                                    ...k,
                                    databaseSourceId: nextDbId,
                                    ...(chosenDb?.name ? { name: chosenDb.name } : {}),
                                  }
                                : k
                            ),
                          });
                        }}
                        className="w-full px-2.5 py-1.5 text-xs border border-slate-200 rounded-md bg-white"
                      >
                        <option value="">Select DB source...</option>
                        {sortByAlpha(databaseSources, (db) => `${db.name} ${db.tableName}`).map((db) => (
                          <option key={db.id} value={db.id}>
                            {db.name} ({db.tableName})
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>
                )}

                <div className="space-y-2 pt-2 border-t border-slate-200">
                  <p className="text-xs font-semibold text-slate-800">
                    Governed / DB Parameters
                  </p>
                  {sortByAlpha(selectedKnowledgeSource.referencedPaths, (vp) => varByPath.get(vp)?.friendlyName || vp).map((vp) => {
                    const vMeta = varByPath.get(vp);
                    return (
                      <div
                        key={vp}
                        className="flex items-center justify-between text-xs px-2.5 py-1.5 bg-slate-50 border border-slate-200 rounded gap-2"
                      >
                        <div className="min-w-0">
                          <p className="font-medium text-slate-900 truncate">
                            {vMeta?.friendlyName || vp}
                          </p>
                          <p className="font-mono text-[10px] text-slate-500 truncate">{vp}</p>
                        </div>
                        <button
                          type="button"
                          onClick={() =>
                            onChangeDmnModel({
                              ...dmnModel,
                              knowledgeSources: dmnModel.knowledgeSources.map((k) =>
                                k.id === selectedKnowledgeSource.id
                                  ? {
                                      ...k,
                                      referencedPaths: k.referencedPaths.filter(
                                        (p) => p !== vp
                                      ),
                                    }
                                  : k
                              ),
                            })
                          }
                          className="text-slate-400 hover:text-red-600 cursor-pointer shrink-0"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    );
                  })}

                  <VariablePicker
                    value=""
                    placeholder="+ Pick or create parameter..."
                    variables={schemaVariables}
                    databaseSources={databaseSources}
                    decisions={dmnModel.decisions}
                    suggestedItems={drdSourceSuggestedItems}
                    suggestedGroupTitle="Variables Used by Connected Decisions"
                    onSelect={(path) => {
                      if (!selectedKnowledgeSource.referencedPaths.includes(path)) {
                        const updated = {
                          ...dmnModel,
                          knowledgeSources: dmnModel.knowledgeSources.map((k) =>
                            k.id === selectedKnowledgeSource.id
                              ? {
                                  ...k,
                                  referencedPaths: [...k.referencedPaths, path],
                                }
                              : k
                          ),
                        };
                        onChangeDmnModel(
                          syncDrdSourceVariablesToConnectedDecisions(
                            updated,
                            'knowledgeSource',
                            selectedKnowledgeSource.id,
                            path,
                            schemaVariables
                          )
                        );
                      }
                    }}
                    onCreateVariable={(newVar) => {
                      onCreateVariable(newVar);
                      const updated = {
                        ...dmnModel,
                        knowledgeSources: dmnModel.knowledgeSources.map((k) =>
                          k.id === selectedKnowledgeSource.id
                            ? {
                                ...k,
                                referencedPaths: [...k.referencedPaths, newVar.path],
                              }
                            : k
                        ),
                      };
                      onChangeDmnModel(
                        syncDrdSourceVariablesToConnectedDecisions(
                          updated,
                          'knowledgeSource',
                          selectedKnowledgeSource.id,
                          newVar.path,
                          schemaVariables
                        )
                      );
                    }}
                  />
                </div>
              </>
              );
            })()}

            {selectedBkm && (
              <div className="space-y-3">
                <EditablePanelTitle
                  value={selectedBkm.name}
                  subtitle="Business Knowledge Model (BKM)"
                  ariaLabel="BKM Name"
                  onChange={(nextName) => {
                    const trimmed = nextName.trim() || selectedBkm.name;
                    onChangeDmnModel({
                      ...dmnModel,
                      businessKnowledgeModels: (
                        dmnModel.businessKnowledgeModels || []
                      ).map((b) =>
                        b.id === selectedBkm.id ? { ...b, name: trimmed } : b
                      ),
                    });
                  }}
                  rightSlot={
                    <button
                      type="button"
                      title="Delete BKM"
                      aria-label="Delete BKM"
                      onClick={() => {
                        onChangeDmnModel({
                          ...dmnModel,
                          businessKnowledgeModels: (
                            dmnModel.businessKnowledgeModels || []
                          ).filter((b) => b.id !== selectedBkm.id),
                          requirements: dmnModel.requirements.filter(
                            (r) =>
                              r.sourceId !== selectedBkm.id &&
                              r.targetDecisionId !== selectedBkm.id
                          ),
                        });
                        setDrdSelected(null);
                      }}
                      className="text-slate-400 hover:text-red-600 cursor-pointer"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  }
                />
                <ObjectDiagnosticsPanel
                  diagnostics={diagnosticsByTarget.get(selectedBkm.id) || []}
                  onFix={onFixDiagnostic}
                />
                <div>
                  <label className="block text-[11px] font-medium text-slate-700 mb-1">
                    BKM ID
                  </label>
                  <input
                    type="text"
                    value={selectedBkm.key}
                    onChange={(e) =>
                      onChangeDmnModel({
                        ...dmnModel,
                        businessKnowledgeModels: (
                          dmnModel.businessKnowledgeModels || []
                        ).map((b) =>
                          b.id === selectedBkm.id ? { ...b, key: e.target.value } : b
                        ),
                      })
                    }
                    className="w-full px-2.5 py-1.5 text-xs font-mono border border-slate-200 rounded-md"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-medium text-slate-700 mb-1">
                    Description
                  </label>
                  <textarea
                    rows={2}
                    value={selectedBkm.description || ''}
                    onChange={(e) =>
                      onChangeDmnModel({
                        ...dmnModel,
                        businessKnowledgeModels: (
                          dmnModel.businessKnowledgeModels || []
                        ).map((b) =>
                          b.id === selectedBkm.id ? { ...b, description: e.target.value } : b
                        ),
                      })
                    }
                    placeholder="Describe BKM parameters or formula..."
                    className="w-full px-2.5 py-1.5 text-xs border border-slate-200 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-600"
                  />
                </div>
                <div>
                  <div className="flex items-center justify-between mb-1">
                    <label className="block text-[11px] font-medium text-slate-700">
                      FEEL Function / Expression
                    </label>
                    <button
                      type="button"
                      onClick={() => setFeelGuideOpen(true)}
                      className="inline-flex items-center gap-1 text-[11px] font-medium text-violet-700 hover:underline cursor-pointer"
                    >
                      <BookOpen className="w-3 h-3" /> FEEL Guide
                    </button>
                  </div>
                  <FeelAutocompleteInput
                    multiline
                    rows={4}
                    value={selectedBkm.expressionText || ''}
                    schemaVariables={schemaVariables}
                    extraIdentifiers={feelExtraIdentifiers}
                    placeholder="e.g. function(amount, rate) amount * rate"
                    onChange={(nextVal) =>
                      onChangeDmnModel({
                        ...dmnModel,
                        businessKnowledgeModels: (
                          dmnModel.businessKnowledgeModels || []
                        ).map((b) =>
                          b.id === selectedBkm.id
                            ? { ...b, expressionText: nextVal }
                            : b
                        ),
                      })
                    }
                    className="w-full px-2.5 py-1.5 text-xs font-mono border border-slate-200 rounded-md"
                  />
                </div>
                <div className="pt-2 border-t border-slate-200 space-y-2">
                  <div className="flex items-center justify-between">
                    <p className="text-xs font-semibold text-slate-700">Position, Size &amp; Color</p>
                    <ObjectColorPickerButton
                      value={selectedBkm.backgroundColor}
                      onChange={(color: ObjectBackgroundColor) =>
                        onChangeDmnModel({
                          ...dmnModel,
                          businessKnowledgeModels: (
                            dmnModel.businessKnowledgeModels || []
                          ).map((b) =>
                            b.id === selectedBkm.id ? { ...b, backgroundColor: color } : b
                          ),
                        })
                      }
                    />
                  </div>
                  <div className="grid grid-cols-4 gap-1.5">
                    <div>
                      <label className="block text-[10px] text-slate-500 mb-0.5">X</label>
                      <input
                        type="number"
                        value={Math.round(selectedBkm.x)}
                        onChange={(e) =>
                          onChangeDmnModel({
                            ...dmnModel,
                            businessKnowledgeModels: (
                              dmnModel.businessKnowledgeModels || []
                            ).map((b) =>
                              b.id === selectedBkm.id ? { ...b, x: Number(e.target.value) || 0 } : b
                            ),
                          })
                        }
                        className="w-full px-1.5 py-1 text-xs font-mono border border-slate-200 rounded"
                      />
                    </div>
                    <div>
                      <label className="block text-[10px] text-slate-500 mb-0.5">Y</label>
                      <input
                        type="number"
                        value={Math.round(selectedBkm.y)}
                        onChange={(e) =>
                          onChangeDmnModel({
                            ...dmnModel,
                            businessKnowledgeModels: (
                              dmnModel.businessKnowledgeModels || []
                            ).map((b) =>
                              b.id === selectedBkm.id ? { ...b, y: Number(e.target.value) || 0 } : b
                            ),
                          })
                        }
                        className="w-full px-1.5 py-1 text-xs font-mono border border-slate-200 rounded"
                      />
                    </div>
                    <div>
                      <label className="block text-[10px] text-slate-500 mb-0.5">W</label>
                      <input
                        type="number"
                        min={110}
                        value={Math.round(selectedBkm.width || 170)}
                        onChange={(e) =>
                          onChangeDmnModel({
                            ...dmnModel,
                            businessKnowledgeModels: (
                              dmnModel.businessKnowledgeModels || []
                            ).map((b) =>
                              b.id === selectedBkm.id
                                ? { ...b, width: Math.max(110, Number(e.target.value) || 170) }
                                : b
                            ),
                          })
                        }
                        className="w-full px-1.5 py-1 text-xs font-mono border border-slate-200 rounded"
                      />
                    </div>
                    <div>
                      <label className="block text-[10px] text-slate-500 mb-0.5">H</label>
                      <input
                        type="number"
                        min={48}
                        value={Math.round(selectedBkm.height || 68)}
                        onChange={(e) =>
                          onChangeDmnModel({
                            ...dmnModel,
                            businessKnowledgeModels: (
                              dmnModel.businessKnowledgeModels || []
                            ).map((b) =>
                              b.id === selectedBkm.id
                                ? { ...b, height: Math.max(48, Number(e.target.value) || 68) }
                                : b
                            ),
                          })
                        }
                        className="w-full px-1.5 py-1 text-xs font-mono border border-slate-200 rounded"
                      />
                    </div>
                  </div>
                </div>
              </div>
            )}

            {selectedDecisionService && (
              <div className="space-y-3">
                <EditablePanelTitle
                  value={selectedDecisionService.name}
                  subtitle="DMN Decision Service"
                  ariaLabel="Decision Service Name"
                  onChange={(nextName) => {
                    const trimmed = nextName.trim() || selectedDecisionService.name;
                    onChangeDmnModel({
                      ...dmnModel,
                      decisionServices: (dmnModel.decisionServices || []).map((s) =>
                        s.id === selectedDecisionService.id
                          ? { ...s, name: trimmed }
                          : s
                      ),
                    });
                  }}
                  rightSlot={
                    <button
                      type="button"
                      title="Delete Decision Service"
                      aria-label="Delete Decision Service"
                      onClick={() => {
                        onChangeDmnModel({
                          ...dmnModel,
                          decisionServices: (dmnModel.decisionServices || []).filter(
                            (s) => s.id !== selectedDecisionService.id
                          ),
                        });
                        setDrdSelected(null);
                      }}
                      className="text-slate-400 hover:text-red-600 cursor-pointer"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  }
                />
                <ObjectDiagnosticsPanel
                  diagnostics={diagnosticsByTarget.get(selectedDecisionService.id) || []}
                  onFix={onFixDiagnostic}
                />
                <div>
                  <label className="block text-[11px] font-medium text-slate-700 mb-1">
                    Service ID
                  </label>
                  <input
                    type="text"
                    value={selectedDecisionService.key}
                    onChange={(e) =>
                      onChangeDmnModel({
                        ...dmnModel,
                        decisionServices: (dmnModel.decisionServices || []).map((s) =>
                          s.id === selectedDecisionService.id
                            ? { ...s, key: e.target.value }
                            : s
                        ),
                      })
                    }
                    className="w-full px-2.5 py-1.5 text-xs font-mono border border-slate-200 rounded-md"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-medium text-slate-700 mb-1">
                    Description
                  </label>
                  <textarea
                    rows={2}
                    value={selectedDecisionService.description || ''}
                    onChange={(e) =>
                      onChangeDmnModel({
                        ...dmnModel,
                        decisionServices: (dmnModel.decisionServices || []).map((s) =>
                          s.id === selectedDecisionService.id
                            ? { ...s, description: e.target.value }
                            : s
                        ),
                      })
                    }
                    placeholder="Describe exposed decisions..."
                    className="w-full px-2.5 py-1.5 text-xs border border-slate-200 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-600"
                  />
                </div>
                <div className="pt-2 border-t border-slate-200 space-y-2">
                  <p className="text-xs font-semibold text-slate-700">Exposed Output Decisions</p>
                  <div className="max-h-32 overflow-y-auto space-y-1 bg-slate-50 border border-slate-200 rounded p-2">
                    {dmnModel.decisions.map((dec) => {
                      const checked = (selectedDecisionService.outputDecisionKeys || []).includes(
                        dec.decisionKey
                      );
                      return (
                        <label
                          key={dec.id}
                          className="flex items-center gap-2 text-xs text-slate-700 cursor-pointer"
                        >
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={(e) => {
                              const prev = selectedDecisionService.outputDecisionKeys || [];
                              const next = e.target.checked
                                ? Array.from(new Set([...prev, dec.decisionKey]))
                                : prev.filter((k) => k !== dec.decisionKey);
                              onChangeDmnModel({
                                ...dmnModel,
                                decisionServices: (dmnModel.decisionServices || []).map((s) =>
                                  s.id === selectedDecisionService.id
                                    ? { ...s, outputDecisionKeys: next }
                                    : s
                                ),
                              });
                            }}
                            className="rounded border-slate-300"
                          />
                          <span className="truncate">{dec.name}</span>
                        </label>
                      );
                    })}
                  </div>
                  <p className="text-xs font-semibold text-slate-700">Encapsulated Decisions</p>
                  <div className="max-h-32 overflow-y-auto space-y-1 bg-slate-50 border border-slate-200 rounded p-2">
                    {dmnModel.decisions.map((dec) => {
                      const checked = (
                        selectedDecisionService.encapsulatedDecisionKeys || []
                      ).includes(dec.decisionKey);
                      return (
                        <label
                          key={dec.id}
                          className="flex items-center gap-2 text-xs text-slate-700 cursor-pointer"
                        >
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={(e) => {
                              const prev = selectedDecisionService.encapsulatedDecisionKeys || [];
                              const next = e.target.checked
                                ? Array.from(new Set([...prev, dec.decisionKey]))
                                : prev.filter((k) => k !== dec.decisionKey);
                              onChangeDmnModel({
                                ...dmnModel,
                                decisionServices: (dmnModel.decisionServices || []).map((s) =>
                                  s.id === selectedDecisionService.id
                                    ? { ...s, encapsulatedDecisionKeys: next }
                                    : s
                                ),
                              });
                            }}
                            className="rounded border-slate-300"
                          />
                          <span className="truncate">{dec.name}</span>
                        </label>
                      );
                    })}
                  </div>
                </div>
                <div className="pt-2 border-t border-slate-200 space-y-2">
                  <div className="flex items-center justify-between">
                    <p className="text-xs font-semibold text-slate-700">Position, Size &amp; Color</p>
                    <ObjectColorPickerButton
                      value={selectedDecisionService.backgroundColor}
                      onChange={(color: ObjectBackgroundColor) =>
                        onChangeDmnModel({
                          ...dmnModel,
                          decisionServices: (dmnModel.decisionServices || []).map((s) =>
                            s.id === selectedDecisionService.id
                              ? { ...s, backgroundColor: color }
                              : s
                          ),
                        })
                      }
                    />
                  </div>
                  <div className="grid grid-cols-4 gap-1.5">
                    <div>
                      <label className="block text-[10px] text-slate-500 mb-0.5">X</label>
                      <input
                        type="number"
                        value={Math.round(selectedDecisionService.x)}
                        onChange={(e) =>
                          onChangeDmnModel({
                            ...dmnModel,
                            decisionServices: (dmnModel.decisionServices || []).map((s) =>
                              s.id === selectedDecisionService.id
                                ? { ...s, x: Number(e.target.value) || 0 }
                                : s
                            ),
                          })
                        }
                        className="w-full px-1.5 py-1 text-xs font-mono border border-slate-200 rounded"
                      />
                    </div>
                    <div>
                      <label className="block text-[10px] text-slate-500 mb-0.5">Y</label>
                      <input
                        type="number"
                        value={Math.round(selectedDecisionService.y)}
                        onChange={(e) =>
                          onChangeDmnModel({
                            ...dmnModel,
                            decisionServices: (dmnModel.decisionServices || []).map((s) =>
                              s.id === selectedDecisionService.id
                                ? { ...s, y: Number(e.target.value) || 0 }
                                : s
                            ),
                          })
                        }
                        className="w-full px-1.5 py-1 text-xs font-mono border border-slate-200 rounded"
                      />
                    </div>
                    <div>
                      <label className="block text-[10px] text-slate-500 mb-0.5">W</label>
                      <input
                        type="number"
                        min={160}
                        value={Math.round(selectedDecisionService.width || 280)}
                        onChange={(e) =>
                          onChangeDmnModel({
                            ...dmnModel,
                            decisionServices: (dmnModel.decisionServices || []).map((s) =>
                              s.id === selectedDecisionService.id
                                ? { ...s, width: Math.max(160, Number(e.target.value) || 280) }
                                : s
                            ),
                          })
                        }
                        className="w-full px-1.5 py-1 text-xs font-mono border border-slate-200 rounded"
                      />
                    </div>
                    <div>
                      <label className="block text-[10px] text-slate-500 mb-0.5">H</label>
                      <input
                        type="number"
                        min={120}
                        value={Math.round(selectedDecisionService.height || 200)}
                        onChange={(e) =>
                          onChangeDmnModel({
                            ...dmnModel,
                            decisionServices: (dmnModel.decisionServices || []).map((s) =>
                              s.id === selectedDecisionService.id
                                ? { ...s, height: Math.max(120, Number(e.target.value) || 200) }
                                : s
                            ),
                          })
                        }
                        className="w-full px-1.5 py-1 text-xs font-mono border border-slate-200 rounded"
                      />
                    </div>
                  </div>
                </div>
              </div>
            )}

            {selectedAnnotation && (
              <div className="space-y-3">
                <EditablePanelTitle
                  value={selectedAnnotation.text}
                  multiline
                  subtitle="DRD Text Annotation"
                  ariaLabel="Annotation Text"
                  onChange={(nextText) =>
                    onChangeDmnModel({
                      ...dmnModel,
                      textAnnotations: (dmnModel.textAnnotations || []).map((a) =>
                        a.id === selectedAnnotation.id
                          ? { ...a, text: nextText }
                          : a
                      ),
                    })
                  }
                  rightSlot={
                    <button
                      type="button"
                      title="Delete Annotation"
                      aria-label="Delete Annotation"
                      onClick={() => {
                        onChangeDmnModel({
                          ...dmnModel,
                          textAnnotations: (dmnModel.textAnnotations || []).filter(
                            (a) => a.id !== selectedAnnotation.id
                          ),
                          associations: (dmnModel.associations || []).filter(
                            (assoc) =>
                              assoc.sourceId !== selectedAnnotation.id &&
                              assoc.targetId !== selectedAnnotation.id
                          ),
                        });
                        setDrdSelected(null);
                      }}
                      className="text-slate-400 hover:text-red-600 cursor-pointer"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  }
                />
                <ObjectDiagnosticsPanel
                  diagnostics={diagnosticsByTarget.get(selectedAnnotation.id) || []}
                  onFix={onFixDiagnostic}
                />
                <div>
                  <label className="block text-[11px] font-medium text-slate-700 mb-1">
                    Annotation ID
                  </label>
                  <input
                    type="text"
                    value={selectedAnnotation.key}
                    onChange={(e) =>
                      onChangeDmnModel({
                        ...dmnModel,
                        textAnnotations: (dmnModel.textAnnotations || []).map((a) =>
                          a.id === selectedAnnotation.id
                            ? { ...a, key: e.target.value }
                            : a
                        ),
                      })
                    }
                    className="w-full px-2.5 py-1.5 text-xs font-mono border border-slate-200 rounded-md"
                  />
                </div>
                <div className="pt-2 border-t border-slate-200 space-y-2">
                  <div className="flex items-center justify-between">
                    <p className="text-xs font-semibold text-slate-700">Position, Size &amp; Color</p>
                    <ObjectColorPickerButton
                      value={selectedAnnotation.backgroundColor}
                      onChange={(color: ObjectBackgroundColor) =>
                        onChangeDmnModel({
                          ...dmnModel,
                          textAnnotations: (dmnModel.textAnnotations || []).map((a) =>
                            a.id === selectedAnnotation.id ? { ...a, backgroundColor: color } : a
                          ),
                        })
                      }
                    />
                  </div>
                  <div className="grid grid-cols-4 gap-1.5">
                    <div>
                      <label className="block text-[10px] text-slate-500 mb-0.5">X</label>
                      <input
                        type="number"
                        value={Math.round(selectedAnnotation.x)}
                        onChange={(e) =>
                          onChangeDmnModel({
                            ...dmnModel,
                            textAnnotations: (dmnModel.textAnnotations || []).map((a) =>
                              a.id === selectedAnnotation.id
                                ? { ...a, x: Number(e.target.value) || 0 }
                                : a
                            ),
                          })
                        }
                        className="w-full px-1.5 py-1 text-xs font-mono border border-slate-200 rounded"
                      />
                    </div>
                    <div>
                      <label className="block text-[10px] text-slate-500 mb-0.5">Y</label>
                      <input
                        type="number"
                        value={Math.round(selectedAnnotation.y)}
                        onChange={(e) =>
                          onChangeDmnModel({
                            ...dmnModel,
                            textAnnotations: (dmnModel.textAnnotations || []).map((a) =>
                              a.id === selectedAnnotation.id
                                ? { ...a, y: Number(e.target.value) || 0 }
                                : a
                            ),
                          })
                        }
                        className="w-full px-1.5 py-1 text-xs font-mono border border-slate-200 rounded"
                      />
                    </div>
                    <div>
                      <label className="block text-[10px] text-slate-500 mb-0.5">W</label>
                      <input
                        type="number"
                        min={100}
                        value={Math.round(selectedAnnotation.width || 160)}
                        onChange={(e) =>
                          onChangeDmnModel({
                            ...dmnModel,
                            textAnnotations: (dmnModel.textAnnotations || []).map((a) =>
                              a.id === selectedAnnotation.id
                                ? { ...a, width: Math.max(100, Number(e.target.value) || 160) }
                                : a
                            ),
                          })
                        }
                        className="w-full px-1.5 py-1 text-xs font-mono border border-slate-200 rounded"
                      />
                    </div>
                    <div>
                      <label className="block text-[10px] text-slate-500 mb-0.5">H</label>
                      <input
                        type="number"
                        min={40}
                        value={Math.round(selectedAnnotation.height || 58)}
                        onChange={(e) =>
                          onChangeDmnModel({
                            ...dmnModel,
                            textAnnotations: (dmnModel.textAnnotations || []).map((a) =>
                              a.id === selectedAnnotation.id
                                ? { ...a, height: Math.max(40, Number(e.target.value) || 58) }
                                : a
                            ),
                          })
                        }
                        className="w-full px-1.5 py-1 text-xs font-mono border border-slate-200 rounded"
                      />
                    </div>
                  </div>
                </div>
              </div>
            )}

            {selectedAssociation && (() => {
              const resolveNodeLabel = (id: string) =>
                dmnModel.decisions.find((d) => d.id === id)?.name ||
                dmnModel.inputData.find((i) => i.id === id)?.name ||
                dmnModel.knowledgeSources.find((k) => k.id === id)?.name ||
                (dmnModel.businessKnowledgeModels || []).find((b) => b.id === id)?.name ||
                (dmnModel.decisionServices || []).find((s) => s.id === id)?.name ||
                (dmnModel.textAnnotations || []).find((a) => a.id === id)?.text ||
                id;
              return (
                <div className="space-y-3">
                  <EditablePanelTitle
                    value="DRD Association Link"
                    subtitle="DRD Annotation Link"
                    readOnly
                    onChange={() => {}}
                    rightSlot={
                      <button
                        type="button"
                        title="Delete Association Link"
                        aria-label="Delete Association Link"
                        onClick={() => {
                          onChangeDmnModel({
                            ...dmnModel,
                            associations: (dmnModel.associations || []).filter(
                              (assoc) => assoc.id !== selectedAssociation.id
                            ),
                          });
                          setDrdSelected(null);
                        }}
                        className="text-slate-400 hover:text-red-600 cursor-pointer"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    }
                  />
                  <ObjectDiagnosticsPanel
                    diagnostics={diagnosticsByTarget.get(selectedAssociation.id) || []}
                    onFix={onFixDiagnostic}
                  />
                  <div className="space-y-2 text-xs bg-slate-50 border border-slate-200 rounded-md p-3">
                    <div>
                      <p className="text-[10px] font-medium text-slate-500">From Source</p>
                      <p className="font-medium text-slate-900 break-words">
                        {resolveNodeLabel(selectedAssociation.sourceId)}
                      </p>
                    </div>
                    <div>
                      <p className="text-[10px] font-medium text-slate-500">To Target</p>
                      <p className="font-medium text-slate-900 break-words">
                        {resolveNodeLabel(selectedAssociation.targetId)}
                      </p>
                    </div>
                  </div>
                  <div>
                    <label className="block text-[11px] font-medium text-slate-700 mb-1">
                      Association ID
                    </label>
                    <input
                      type="text"
                      value={selectedAssociation.key || selectedAssociation.id}
                      onChange={(e) =>
                        onChangeDmnModel({
                          ...dmnModel,
                          associations: (dmnModel.associations || []).map((assoc) =>
                            assoc.id === selectedAssociation.id
                              ? { ...assoc, key: e.target.value }
                              : assoc
                          ),
                        })
                      }
                      className="w-full px-2.5 py-1.5 text-xs font-mono border border-slate-200 rounded-md"
                    />
                  </div>
                </div>
              );
            })()}

            {!drdSelected && (
              <div className="space-y-3">
                <EditablePanelTitle
                  value={drds.find((g) => g.id === activeDrdId)?.name ?? dmnModel.name}
                  subtitle="DRD Overview"
                  placeholder="Enter DRD name..."
                  ariaLabel="DRD Name"
                  onChange={(nextName) => {
                    const fallbackName = `DRD Diagram ${
                      drds.findIndex((g) => g.id === activeDrdId) + 1
                    }`;
                    const trimmed = nextName.trim() || fallbackName;
                    const nextDrds = drds.map((g) =>
                      g.id === activeDrdId ? { ...g, name: trimmed } : g
                    );
                    onChangeDmnModel({
                      ...dmnModel,
                      ...(drds.length === 1 ? { name: trimmed } : {}),
                      drds: nextDrds,
                      activeDrdId,
                    });
                  }}
                />
                <div className="p-3 bg-slate-50 border border-slate-200 rounded-md space-y-1.5 text-xs text-slate-600">
                  <p>
                    {drdDecisions.filter((d) => d.decisionKind !== 'literalExpression').length}{' '}
                    Decision Tables
                  </p>
                  <p>
                    {drdDecisions.filter((d) => d.decisionKind === 'literalExpression').length}{' '}
                    FEEL Expressions
                  </p>
                  <p>{drdInputData.length} Input Data Nodes</p>
                  <p>{drdKnowledgeSources.length} Knowledge Sources</p>
                  {drdBkms.length > 0 && <p>{drdBkms.length} Business Knowledge Models</p>}
                  {drdDecisionServices.length > 0 && (
                    <p>{drdDecisionServices.length} Decision Services</p>
                  )}
                  <p>{drdRequirements.length} Requirement Links</p>
                </div>
                <p className="text-xs text-slate-500">
                  Click any symbol or connection on the DRD graph to inspect or edit it, or add a DMN Table / Expression above.
                </p>
              </div>
            )}
          </aside>
        </div>
      )}

      {editingParam && (
        <ParameterPropertiesModal
          open={Boolean(editingParam)}
          title={
            editingParam.role === 'input'
              ? 'Input Parameter Properties'
              : 'Output Parameter Properties'
          }
          initial={editingParam.draft}
          isDbReadonlyPath={editingParam.isDbReadonlyPath}
          onSave={handleSaveParamProperties}
          onClose={() => setEditingParam(null)}
        />
      )}

      <FeelGuideModal
        open={feelGuideOpen}
        onClose={() => setFeelGuideOpen(false)}
        onInsertSnippet={insertTokenIntoExpression}
      />
    </div>
  );
}
