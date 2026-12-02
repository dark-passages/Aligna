import { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  ArrowLeft,
  ArrowRight,
  CheckCircle2,
  ChevronRight,
  FolderOpen,
  LayoutGrid,
  Link2,
  Maximize2,
  MessageSquarePlus,
  Minimize2,
  Plus,
  Sparkles,
  Trash2,
  Wand2,
} from 'lucide-react';
import { reorganiseBpmnProcessLayout } from '../engine/bpmnAutoLayout';
import { defaultBpmnNodeSize } from '../engine/camundaXml';
import { createDecisionItem, ensureDmnDrds } from '../engine/dmnDefaults';
import {
  clearModelerDrag,
  getActiveModelerDragPayload,
  readModelerDragPayload,
} from '../engine/dragDrop';
import {
  DrawingReferenceItem,
  getDrawingReferencesForBpmnNode,
} from '../engine/drawingReferences';
import {
  buildJuelConditionSuggestions,
  getTaskRelatedVariableSuggestions,
  getUpstreamOutputsForEdge,
} from '../engine/flowSuggestions';
import {
  generatePrefixedId,
  generateSequenceFlowId,
  getBpmnNodeIdPrefix,
  MAX_BPMN_ID_LENGTH,
} from '../engine/idGenerator';
import { normalizeBooleanKeywords, validateJuelExpression } from '../engine/juel';
import { getObjectColorPreset } from '../engine/objectColors';
import {
  buildRoundedOrthogonalPath,
  computeEdgeLabelLayout,
  dragOrthogonalSegment,
  findPolylineMidpointWithSegment,
  getBpmnShapeKind,
  getEdgeOrthogonalPoints,
  getEdgeSegments,
  intersectRayWithShapePerimeter,
  NodeRect,
  PerimeterShape,
  simplifyOrthogonalPoints,
} from '../engine/orthogonalRouting';
import { syncDecisionOutputObject } from '../engine/schemaSync';
import { compareAlpha, sortByAlpha } from '../engine/sortUtils';
import { clampSvgSingleLine, wrapSvgTextLines } from '../engine/svgTextWrap';
import { autoMapBusinessRuleTask } from '../engine/validator';
import { useResizablePanel } from '../hooks/useResizablePanel';
import {
  BpmnAssociation,
  BpmnEdge,
  BpmnEventDefinition,
  BpmnLane,
  BpmnNode,
  BpmnNodeType,
  BpmnPool,
  BpmnProcess,
  BpmnTextAnnotation,
  CamundaMapDecisionResult,
  DatabaseSource,
  DiagramPoint,
  DmnDecisionKind,
  DmnHitPolicy,
  DmnModel,
  EngineTargetProfile,
  FlattenedSchemaVariable,
  ObjectBackgroundColor,
  ProcessSchema,
  ValidationDiagnostic,
  VariableMapping,
} from '../types/model';
import { CanvasMinimap, MinimapEdge, MinimapItem } from './CanvasMinimap';
import { DecisionRefPicker } from './DecisionRefPicker';
import { EditablePanelTitle } from './EditablePanelTitle';
import { ObjectColorPickerButton } from './ObjectColorPicker';
import { ObjectDiagnosticsPanel } from './ObjectDiagnosticsPanel';
import { PanelResizeHandle } from './PanelResizeHandle';
import {
  NodeProductionSection,
  ProcessProductionSection,
} from './ProductionPropertiesSection';
import { RenameReferenceRequest } from './SchemaWorkbench';
import { TaskCreationModal, TaskCreationResult } from './TaskCreationModal';
import { TaskDrawingReferencesList } from './TaskDrawingReferencesList';
import {
  CanvasDecisionGlyph,
  DmnTableIcon,
  ExpressionBracesIcon,
} from './TaskIcons';
import { NewVariableInput, VariablePicker } from './VariablePicker';
import { BpmnAddCommand } from './WorkspaceSidebar';

interface BpmnWorkbenchProps {
  process: BpmnProcess;
  allProcesses?: BpmnProcess[];
  engineProfile?: EngineTargetProfile;
  dmnModel: DmnModel;
  schema: ProcessSchema;
  schemaVariables: FlattenedSchemaVariable[];
  databaseSources: DatabaseSource[];
  diagnostics: ValidationDiagnostic[];
  selectedElementId: string | null;
  activeSubProcessId?: string | null;
  pendingAddCommand?: BpmnAddCommand | null;
  onSelectElement: (id: string | null) => void;
  onChangeActiveSubProcessId?: (subProcessId: string | null) => void;
  onChangeProcess: (next: BpmnProcess) => void;
  onChangeDmnModel: (next: DmnModel) => void;
  onCreateTaskWithDecision: (
    nextProcess: BpmnProcess,
    nextDmn: DmnModel,
    nextSchema: ProcessSchema,
    newNodeId: string
  ) => void;
  onCreateVariable: (input: NewVariableInput) => void;
  onJumpToDecision: (decisionId: string) => void;
  onJumpToDrd?: (drdId: string, decisionId?: string) => void;
  onJumpToProcess?: (
    processId: string,
    subProcessId?: string | null,
    elementId?: string | null
  ) => void;
  onRenameLinkedDecision?: (
    decisionIdOrKey: string,
    nextName: string
  ) => void;
  onRenameLinkedProcess?: (
    processIdOrKey: string,
    nextName: string,
    extraProcPatch?: Partial<BpmnProcess>
  ) => void;
  onRequestReferenceCheck?: (req: RenameReferenceRequest) => void;
  onFixDiagnostic?: (diag: ValidationDiagnostic) => void;
}

const HIT_POLICIES: DmnHitPolicy[] = [
  'UNIQUE',
  'FIRST',
  'PRIORITY',
  'ANY',
  'COLLECT',
  'RULE ORDER',
];

const EVENT_DEFINITION_OPTIONS: { value: BpmnEventDefinition; label: string }[] = [
  { value: 'none', label: 'None' },
  { value: 'message', label: 'Message' },
  { value: 'timer', label: 'Timer' },
  { value: 'error', label: 'Error' },
  { value: 'signal', label: 'Signal' },
  { value: 'escalation', label: 'Escalation' },
  { value: 'conditional', label: 'Conditional' },
  { value: 'link', label: 'Link' },
  { value: 'compensate', label: 'Compensate' },
  { value: 'cancel', label: 'Cancel' },
  { value: 'terminate', label: 'Terminate' },
  { value: 'multiple', label: 'Multiple' },
  { value: 'parallelMultiple', label: 'Parallel Multiple' },
];

type BpmnEventNodeType =
  | 'startEvent'
  | 'intermediateCatchEvent'
  | 'intermediateThrowEvent'
  | 'boundaryEvent'
  | 'endEvent';

const ALLOWED_EVENT_DEFINITIONS_BY_TYPE: Record<BpmnEventNodeType, BpmnEventDefinition[]> = {
  startEvent: [
    'none',
    'message',
    'timer',
    'conditional',
    'signal',
    'error',
    'escalation',
    'compensate',
    'multiple',
    'parallelMultiple',
  ],
  intermediateCatchEvent: [
    'timer',
    'message',
    'conditional',
    'signal',
    'link',
    'multiple',
    'parallelMultiple',
  ],
  intermediateThrowEvent: [
    'none',
    'message',
    'escalation',
    'compensate',
    'link',
    'signal',
    'multiple',
  ],
  boundaryEvent: [
    'timer',
    'message',
    'escalation',
    'conditional',
    'error',
    'cancel',
    'compensate',
    'signal',
    'multiple',
    'parallelMultiple',
  ],
  endEvent: [
    'none',
    'message',
    'escalation',
    'error',
    'cancel',
    'compensate',
    'signal',
    'terminate',
    'multiple',
  ],
};

function getDefaultEventDefinitionForType(
  nodeType: BpmnEventNodeType
): BpmnEventDefinition {
  if (nodeType === 'intermediateCatchEvent' || nodeType === 'boundaryEvent') {
    return 'timer';
  }
  return 'none';
}

const GATEWAY_TYPE_OPTIONS: { value: BpmnNodeType; label: string }[] = [
  { value: 'exclusiveGateway', label: 'Exclusive Gateway (XOR)' },
  { value: 'parallelGateway', label: 'Parallel Gateway (AND)' },
  { value: 'inclusiveGateway', label: 'Inclusive Gateway (OR)' },
  { value: 'eventBasedGateway', label: 'Event-Based Gateway' },
  { value: 'complexGateway', label: 'Complex Gateway' },
];

const EVENT_TYPE_OPTIONS: { value: BpmnEventNodeType; label: string }[] = [
  { value: 'startEvent', label: 'Start Event' },
  { value: 'intermediateCatchEvent', label: 'Intermediate Catch Event' },
  { value: 'intermediateThrowEvent', label: 'Intermediate Throw Event' },
  { value: 'boundaryEvent', label: 'Boundary Event' },
  { value: 'endEvent', label: 'End Event' },
];

const TASK_TYPE_OPTIONS: { value: BpmnNodeType; label: string }[] = [
  { value: 'task', label: 'Task (Generic)' },
  { value: 'userTask', label: 'User Task' },
  { value: 'serviceTask', label: 'Service Task' },
  { value: 'businessRuleTask', label: 'Business Rule Task (DMN)' },
  { value: 'expressionTask', label: 'Expression Task (FEEL)' },
  { value: 'scriptTask', label: 'Script Task' },
  { value: 'sendTask', label: 'Send Task' },
  { value: 'receiveTask', label: 'Receive Task' },
  { value: 'manualTask', label: 'Manual Task' },
  { value: 'callActivity', label: 'Call Activity' },
  { value: 'subProcess', label: 'Sub-Process' },
];

type PoolResizeHandle = 'nw' | 'n' | 'ne' | 'e' | 'se' | 's' | 'sw' | 'w';

const BPMN_GRID = 20;

function snapCenterToGrid(
  x: number,
  y: number,
  w: number,
  h: number,
  grid = BPMN_GRID,
  minCoord = 20
): { x: number; y: number } {
  const cx = Math.round((x + w / 2) / grid) * grid;
  const cy = Math.round((y + h / 2) / grid) * grid;
  return {
    x: Math.max(minCoord, Math.round(cx - w / 2)),
    y: Math.max(minCoord, Math.round(cy - h / 2)),
  };
}

function isResizableNodeType(type: BpmnNodeType): boolean {
  return !isEventType(type) && !isGatewayType(type) && !isArtifactType(type);
}

interface ResizeBoxState {
  targetKind: 'pool' | 'node' | 'textAnnotation';
  id: string;
  handle: PoolResizeHandle;
  startMouseX: number;
  startMouseY: number;
  origX: number;
  origY: number;
  origW: number;
  origH: number;
}

function isEventType(type: BpmnNodeType): boolean {
  return (
    type === 'startEvent' ||
    type === 'intermediateCatchEvent' ||
    type === 'intermediateThrowEvent' ||
    type === 'boundaryEvent' ||
    type === 'endEvent'
  );
}

function isGatewayType(type: BpmnNodeType): boolean {
  return (
    type === 'exclusiveGateway' ||
    type === 'parallelGateway' ||
    type === 'inclusiveGateway' ||
    type === 'eventBasedGateway' ||
    type === 'complexGateway'
  );
}

function isArtifactType(type: BpmnNodeType): boolean {
  return type === 'dataObjectReference' || type === 'dataStoreReference';
}

function getNodeBox(node: BpmnNode): { w: number; h: number } {
  const def = defaultBpmnNodeSize(node.type);
  return {
    w: node.width && node.width > 0 ? node.width : def.w,
    h: node.height && node.height > 0 ? node.height : def.h,
  };
}

type GatewaySide = 'bottom' | 'top' | 'right' | 'left';

interface GatewayLabelLayout {
  lines: string[];
  x: number;
  y: number;
  textAnchor: 'middle' | 'start' | 'end';
  lineHeight: number;
}

function getGatewayLabelLayout(
  node: BpmnNode,
  box: { w: number; h: number },
  edges: BpmnEdge[],
  associations: BpmnAssociation[],
  allNodes: BpmnNode[]
): GatewayLabelLayout {
  const cx = box.w / 2;
  const cy = box.h / 2;
  const gCx = node.x + cx;
  const gCy = node.y + cy;
  const lineHeight = 13;

  const maxLineLimit = Math.max(20, Math.ceil((node.name || '').length / 8) + 4);
  const lines = wrapSvgTextLines(node.name, 148, 6.1, maxLineLimit);
  const estMaxChars = Math.max(...lines.map((l) => l.length), 1);
  const estWidth = Math.ceil(estMaxChars * 6.2);
  const estHeight = lines.length * lineHeight;

  const counts: Record<GatewaySide, number> = {
    bottom: 0,
    top: 0,
    right: 0,
    left: 0,
  };

  const classifyVector = (dx: number, dy: number): GatewaySide => {
    if (Math.abs(dx) >= Math.abs(dy)) {
      return dx >= 0 ? 'right' : 'left';
    }
    return dy >= 0 ? 'bottom' : 'top';
  };

  for (const edge of edges) {
    if (edge.sourceId !== node.id && edge.targetId !== node.id) continue;
    if (edge.waypoints && edge.waypoints.length >= 2) {
      if (edge.sourceId === node.id) {
        const p0 = edge.waypoints[0];
        const p1 = edge.waypoints[1];
        let dx = p0.x - gCx;
        let dy = p0.y - gCy;
        if (Math.hypot(dx, dy) < 6) {
          dx = p1.x - gCx;
          dy = p1.y - gCy;
        }
        counts[classifyVector(dx, dy)]++;
      }
      if (edge.targetId === node.id) {
        const pLast = edge.waypoints[edge.waypoints.length - 1];
        const pPrev = edge.waypoints[edge.waypoints.length - 2];
        let dx = pLast.x - gCx;
        let dy = pLast.y - gCy;
        if (Math.hypot(dx, dy) < 6) {
          dx = pPrev.x - gCx;
          dy = pPrev.y - gCy;
        }
        counts[classifyVector(dx, dy)]++;
      }
    } else {
      if (edge.sourceId === node.id) counts.right++;
      if (edge.targetId === node.id) counts.left++;
    }
  }

  for (const assoc of associations) {
    if (assoc.sourceId !== node.id && assoc.targetId !== node.id) continue;
    if (assoc.waypoints && assoc.waypoints.length >= 2) {
      const pt =
        assoc.sourceId === node.id
          ? assoc.waypoints[0]
          : assoc.waypoints[assoc.waypoints.length - 1];
      const next =
        assoc.sourceId === node.id
          ? assoc.waypoints[1]
          : assoc.waypoints[assoc.waypoints.length - 2];
      let dx = pt.x - gCx;
      let dy = pt.y - gCy;
      if (Math.hypot(dx, dy) < 6) {
        dx = next.x - gCx;
        dy = next.y - gCy;
      }
      counts[classifyVector(dx, dy)]++;
    } else {
      const otherId = assoc.sourceId === node.id ? assoc.targetId : assoc.sourceId;
      const otherNode = allNodes.find((n) => n.id === otherId);
      if (otherNode) {
        const ob = getNodeBox(otherNode);
        counts[classifyVector(otherNode.x + ob.w / 2 - gCx, otherNode.y + ob.h / 2 - gCy)]++;
      }
    }
  }

  const order: GatewaySide[] = ['bottom', 'top', 'right', 'left'];
  const fitsCanvas = (side: GatewaySide): boolean => {
    if (side === 'top') return node.y - 8 - estHeight >= 6;
    if (side === 'left') return node.x - 10 - estWidth >= 6;
    if (side === 'right') return node.y + cy - estHeight / 2 >= 6;
    return true;
  };

  const freeSides = order.filter((s) => counts[s] === 0);

  if (freeSides.length > 0) {
    const sortedFree = [...freeSides].sort((a, b) => {
      const aFits = fitsCanvas(a) ? 0 : 1;
      const bFits = fitsCanvas(b) ? 0 : 1;
      if (aFits !== bFits) return aFits - bFits;
      return order.indexOf(a) - order.indexOf(b);
    });
    const chosen = sortedFree[0];

    if (chosen === 'bottom') {
      return { lines, x: cx, y: box.h + 15, textAnchor: 'middle', lineHeight };
    }
    if (chosen === 'top') {
      const rawY = -8 - (lines.length - 1) * lineHeight;
      const minSafeY = 14 - node.y;
      return {
        lines,
        x: rawY < minSafeY ? box.w - 2 : cx,
        y: Math.max(minSafeY, rawY),
        textAnchor: rawY < minSafeY ? 'start' : 'middle',
        lineHeight,
      };
    }
    if (chosen === 'right') {
      const rawY = cy + 4 - ((lines.length - 1) * lineHeight) / 2;
      return {
        lines,
        x: box.w + 10,
        y: Math.max(14 - node.y, rawY),
        textAnchor: 'start',
        lineHeight,
      };
    }
    const rawY = cy + 4 - ((lines.length - 1) * lineHeight) / 2;
    if (node.x - 10 - estWidth < 6) {
      return {
        lines,
        x: Math.max(6 - node.x, -10 - estWidth),
        y: Math.max(14 - node.y, rawY),
        textAnchor: 'start',
        lineHeight,
      };
    }
    return {
      lines,
      x: -10,
      y: Math.max(14 - node.y, rawY),
      textAnchor: 'end',
      lineHeight,
    };
  }

  if (node.y - 6 - estHeight >= 6) {
    return {
      lines,
      x: box.w - 2,
      y: 4 - (lines.length - 1) * lineHeight,
      textAnchor: 'start',
      lineHeight,
    };
  }
  return {
    lines,
    x: box.w - 2,
    y: box.h + 4,
    textAnchor: 'start',
    lineHeight,
  };
}

function polylineMidpoint(pts: DiagramPoint[]): DiagramPoint {
  if (pts.length === 0) return { x: 0, y: 0 };
  if (pts.length === 1) return pts[0];
  let total = 0;
  const segLens: number[] = [];
  for (let i = 0; i < pts.length - 1; i++) {
    const len = Math.hypot(pts[i + 1].x - pts[i].x, pts[i + 1].y - pts[i].y);
    segLens.push(len);
    total += len;
  }
  if (total === 0) return pts[0];
  let target = total / 2;
  for (let i = 0; i < segLens.length; i++) {
    if (target <= segLens[i] || i === segLens.length - 1) {
      const ratio = segLens[i] > 0 ? target / segLens[i] : 0;
      return {
        x: pts[i].x + (pts[i + 1].x - pts[i].x) * ratio,
        y: pts[i].y + (pts[i + 1].y - pts[i].y) * ratio,
      };
    }
    target -= segLens[i];
  }
  return pts[Math.floor(pts.length / 2)];
}

function renderEventInnerGlyph(
  def: BpmnEventDefinition | undefined,
  filled: boolean,
  cx: number,
  cy: number
) {
  if (!def || def === 'none') return null;
  const stroke = filled ? '#ffffff' : '#0f172a';
  const fill = filled ? '#0f172a' : 'none';

  switch (def) {
    case 'timer':
      return (
        <g transform={`translate(${cx}, ${cy})`}>
          <circle cx={0} cy={0} r={8} fill="none" stroke="#0f172a" strokeWidth={1.3} />
          <path d="M 0 -5 L 0 0 L 4 2" fill="none" stroke="#0f172a" strokeWidth={1.4} strokeLinecap="round" />
        </g>
      );
    case 'message':
      return (
        <g transform={`translate(${cx - 8}, ${cy - 5.5})`}>
          <rect x={0} y={0} width={16} height={11} rx={1} fill={fill} stroke="#0f172a" strokeWidth={1.3} />
          <path d="M 0.5 0.8 L 8 6.5 L 15.5 0.8" fill="none" stroke={stroke} strokeWidth={1.3} />
        </g>
      );
    case 'signal':
      return (
        <polygon
          points={`${cx},${cy - 7} ${cx + 7},${cy + 5} ${cx - 7},${cy + 5}`}
          fill={fill}
          stroke="#0f172a"
          strokeWidth={1.3}
          strokeLinejoin="round"
        />
      );
    case 'error':
      return (
        <path
          d={`M ${cx - 6} ${cy + 5} L ${cx - 2} ${cy - 5} L ${cx + 2} ${cy + 1} L ${cx + 6} ${cy - 5} L ${cx + 2} ${cy + 5} L ${cx - 2} ${cy - 1} Z`}
          fill={fill}
          stroke="#0f172a"
          strokeWidth={1.2}
          strokeLinejoin="round"
        />
      );
    case 'escalation':
      return (
        <polygon
          points={`${cx},${cy - 7} ${cx + 6},${cy + 5} ${cx},${cy + 1.5} ${cx - 6},${cy + 5}`}
          fill={fill}
          stroke="#0f172a"
          strokeWidth={1.3}
          strokeLinejoin="round"
        />
      );
    case 'conditional':
      return (
        <g transform={`translate(${cx - 6}, ${cy - 7})`}>
          <rect x={0} y={0} width={12} height={14} fill="#ffffff" stroke="#0f172a" strokeWidth={1.2} />
          <line x1={2.5} y1={4} x2={9.5} y2={4} stroke="#0f172a" strokeWidth={1.1} />
          <line x1={2.5} y1={7.5} x2={9.5} y2={7.5} stroke="#0f172a" strokeWidth={1.1} />
          <line x1={2.5} y1={11} x2={7.5} y2={11} stroke="#0f172a" strokeWidth={1.1} />
        </g>
      );
    case 'terminate':
      return <circle cx={cx} cy={cy} r={9.5} fill="#0f172a" />;
    case 'link':
      return (
        <path
          d={`M ${cx - 6} ${cy - 2.5} L ${cx + 1} ${cy - 2.5} L ${cx + 1} ${cy - 5.5} L ${cx + 7} ${cy} L ${cx + 1} ${cy + 5.5} L ${cx + 1} ${cy + 2.5} L ${cx - 6} ${cy + 2.5} Z`}
          fill={fill}
          stroke="#0f172a"
          strokeWidth={1.2}
          strokeLinejoin="round"
        />
      );
    case 'compensate':
      return (
        <g fill={fill} stroke="#0f172a" strokeWidth={1.25} strokeLinejoin="round">
          <polygon points={`${cx - 0.5},${cy - 5} ${cx - 7.5},${cy} ${cx - 0.5},${cy + 5}`} />
          <polygon points={`${cx + 6.5},${cy - 5} ${cx - 0.5},${cy} ${cx + 6.5},${cy + 5}`} />
        </g>
      );
    case 'cancel':
      return (
        <polygon
          points={`${cx - 6},${cy - 4.2} ${cx - 4.2},${cy - 6} ${cx},${cy - 1.8} ${cx + 4.2},${cy - 6} ${cx + 6},${cy - 4.2} ${cx + 1.8},${cy} ${cx + 6},${cy + 4.2} ${cx + 4.2},${cy + 6} ${cx},${cy + 1.8} ${cx - 4.2},${cy + 6} ${cx - 6},${cy + 4.2} ${cx - 1.8},${cy}`}
          fill={fill}
          stroke="#0f172a"
          strokeWidth={1.2}
          strokeLinejoin="round"
        />
      );
    case 'multiple':
      return (
        <polygon
          points={`${cx},${cy - 7} ${cx + 6.7},${cy - 2.1} ${cx + 4.1},${cy + 5.7} ${cx - 4.1},${cy + 5.7} ${cx - 6.7},${cy - 2.1}`}
          fill={fill}
          stroke="#0f172a"
          strokeWidth={1.3}
          strokeLinejoin="round"
        />
      );
    case 'parallelMultiple':
      return (
        <polygon
          points={`${cx - 2},${cy - 7} ${cx + 2},${cy - 7} ${cx + 2},${cy - 2} ${cx + 7},${cy - 2} ${cx + 7},${cy + 2} ${cx + 2},${cy + 2} ${cx + 2},${cy + 7} ${cx - 2},${cy + 7} ${cx - 2},${cy + 2} ${cx - 7},${cy + 2} ${cx - 7},${cy - 2} ${cx - 2},${cy - 2}`}
          fill={fill}
          stroke="#0f172a"
          strokeWidth={1.2}
          strokeLinejoin="round"
        />
      );
    default:
      return null;
  }
}

export function BpmnWorkbench({
  process,
  allProcesses = [],
  engineProfile = 'operaton',
  dmnModel,
  schema,
  schemaVariables,
  databaseSources,
  diagnostics,
  selectedElementId,
  activeSubProcessId = null,
  pendingAddCommand = null,
  onSelectElement,
  onChangeActiveSubProcessId,
  onChangeProcess,
  onChangeDmnModel,
  onCreateTaskWithDecision,
  onCreateVariable,
  onJumpToDecision,
  onJumpToDrd,
  onJumpToProcess,
  onRenameLinkedDecision,
  onRenameLinkedProcess,
  onRequestReferenceCheck,
  onFixDiagnostic,
}: BpmnWorkbenchProps) {
  const svgRef = useRef<SVGSVGElement>(null);
  const scrollContainerRef = useRef<HTMLDivElement>(null);
  const nodeAnnotationInputRef = useRef<HTMLTextAreaElement>(null);
  const didDragRef = useRef(false);
  const focusBaselineRef = useRef<Record<string, string>>({});
  const lastHandledCommandIdRef = useRef<number>(0);
  const pendingDropPosRef = useRef<{ x: number; y: number } | null>(null);
  const [connectSourceId, setConnectSourceId] = useState<string | null>(null);
  const [isConnectMode, setIsConnectMode] = useState(false);
  const [taskCreationKind, setTaskCreationKind] = useState<DmnDecisionKind | null>(null);
  const [dropHintLabel, setDropHintLabel] = useState<string | null>(null);
  const [selectedIds, setSelectedIds] = useState<string[]>(() =>
    selectedElementId ? [selectedElementId] : []
  );
  const [marquee, setMarquee] = useState<{
    startX: number;
    startY: number;
    curX: number;
    curY: number;
  } | null>(null);
  const {
    width: rightPanelWidth,
    isDragging: isRightPanelDragging,
    startResize: startRightPanelResize,
    resetWidth: resetRightPanelWidth,
  } = useResizablePanel({
    storageKey: 'aligna_panel_bpmn_right',
    defaultWidth: 360,
    minWidth: 260,
    maxWidth: 640,
    side: 'right',
  });

  useEffect(() => {
    if (!selectedElementId) {
      setSelectedIds([]);
    } else {
      setSelectedIds((prev) =>
        prev.includes(selectedElementId) ? prev : [selectedElementId]
      );
    }
  }, [selectedElementId]);

  const applyElementClickSelection = (
    id: string,
    e?: React.MouseEvent | undefined
  ) => {
    if (e && (e.shiftKey || e.metaKey || e.ctrlKey)) {
      setSelectedIds((prev) => {
        const next = prev.includes(id)
          ? prev.filter((item) => item !== id)
          : [...prev, id];
        onSelectElement(next[0] ?? null);
        return next;
      });
    } else {
      setSelectedIds([id]);
      onSelectElement(id);
    }
  };

  const focusNodeAnnotationField = () => {
    requestAnimationFrame(() => {
      nodeAnnotationInputRef.current?.focus();
    });
  };
  const [dragging, setDragging] = useState<{
    nodeId: string;
    offsetX: number;
    offsetY: number;
    baseX: number;
    baseY: number;
    w: number;
    h: number;
    groupNodeStart: Record<string, { x: number; y: number }>;
    groupAnnStart: Record<string, { x: number; y: number }>;
    groupPoolStart: Record<
      string,
      { x: number; y: number; lanes: Record<string, { x: number; y: number }> }
    >;
  } | null>(null);
  const [draggingPool, setDraggingPool] = useState<{
    poolId: string;
    offsetX: number;
    offsetY: number;
  } | null>(null);
  const [draggingAnnotation, setDraggingAnnotation] = useState<
    | {
        kind: 'textAnnotation';
        id: string;
        offsetX: number;
        offsetY: number;
        w: number;
        h: number;
        baseX: number;
        baseY: number;
        groupNodeStart: Record<string, { x: number; y: number }>;
        groupAnnStart: Record<string, { x: number; y: number }>;
      }
    | {
        kind: 'nodeAnnotation';
        nodeId: string;
        offsetX: number;
        offsetY: number;
      }
    | null
  >(null);
  const [resizingBox, setResizingBox] = useState<ResizeBoxState | null>(null);
  const [draggingEdgeSeg, setDraggingEdgeSeg] = useState<{
    edgeId: string;
    segIdx: number;
    orientation: 'horizontal' | 'vertical';
    offset: number;
    basePts: DiagramPoint[];
    srcRect: NodeRect;
    tgtRect: NodeRect;
  } | null>(null);

  const selectedNode = useMemo(
    () => process.nodes.find((n) => n.id === selectedElementId) || null,
    [process.nodes, selectedElementId]
  );

  const selectedEdge = useMemo(
    () => process.edges.find((e) => e.id === selectedElementId) || null,
    [process.edges, selectedElementId]
  );

  const selectedAssociation = useMemo(
    () => (process.associations || []).find((a) => a.id === selectedElementId) || null,
    [process.associations, selectedElementId]
  );

  const selectedPool = useMemo(
    () => (process.pools || []).find((p) => p.id === selectedElementId) || null,
    [process.pools, selectedElementId]
  );

  const selectedLaneInfo = useMemo(() => {
    for (const pool of process.pools || []) {
      const lane = pool.lanes.find((l) => l.id === selectedElementId);
      if (lane) return { pool, lane };
    }
    return null;
  }, [process.pools, selectedElementId]);

  const selectedTextAnnotation = useMemo(
    () => (process.textAnnotations || []).find((a) => a.id === selectedElementId) || null,
    [process.textAnnotations, selectedElementId]
  );

  const diagnosticsByTarget = useMemo(() => {
    const map = new Map<string, ValidationDiagnostic[]>();
    for (const d of diagnostics) {
      if (d.scope === 'bpmn') {
        const list = map.get(d.targetId) || [];
        list.push(d);
        map.set(d.targetId, list);
      }
    }
    return map;
  }, [diagnostics]);

  const activeSubProcessNode = useMemo(
    () =>
      activeSubProcessId
        ? process.nodes.find((n) => n.id === activeSubProcessId && n.type === 'subProcess') || null
        : null,
    [process.nodes, activeSubProcessId]
  );

  const subProcessBreadcrumbs = useMemo(() => {
    const chain: BpmnNode[] = [];
    const seen = new Set<string>();
    let cur: BpmnNode | null = activeSubProcessNode;
    while (cur && !seen.has(cur.id)) {
      seen.add(cur.id);
      chain.unshift(cur);
      const parentId = cur.parentSubProcessId;
      cur = parentId
        ? process.nodes.find((n) => n.id === parentId && n.type === 'subProcess') || null
        : null;
    }
    return chain;
  }, [activeSubProcessNode, process.nodes]);

  useEffect(() => {
    const container = scrollContainerRef.current;
    if (!container) return;
    const scopeNodes = activeSubProcessNode
      ? process.nodes.filter((n) => n.parentSubProcessId === activeSubProcessNode.id)
      : process.nodes.filter((n) => !n.parentSubProcessId);
    if (scopeNodes.length === 0) {
      container.scrollTo({ left: 0, top: 0 });
      return;
    }
    const minX = Math.min(...scopeNodes.map((n) => n.x));
    const minY = Math.min(...scopeNodes.map((n) => n.y));
    container.scrollTo({
      left: Math.max(0, minX - 80),
      top: Math.max(0, minY - 60),
    });
  }, [activeSubProcessNode?.id, process.id]);

  const {
    visibleNodes,
    visibleEdges,
    visibleAssociations,
    visiblePools,
    visibleTextAnnotations,
  } = useMemo(() => {
    const nodeById = new Map(process.nodes.map((n) => [n.id, n]));
    const isParentVisible = (parentId: string | undefined): boolean => {
      if (!activeSubProcessNode) {
        let cur = parentId;
        const seen = new Set<string>();
        while (cur) {
          if (seen.has(cur)) return false;
          seen.add(cur);
          const p = nodeById.get(cur);
          if (!p || p.isExpanded === false) return false;
          cur = p.parentSubProcessId;
        }
        return true;
      }
      let cur = parentId;
      const seen = new Set<string>();
      while (cur) {
        if (cur === activeSubProcessNode.id) return true;
        if (seen.has(cur)) return false;
        seen.add(cur);
        const p = nodeById.get(cur);
        if (!p || p.isExpanded === false) return false;
        cur = p.parentSubProcessId;
      }
      return false;
    };

    const vPools = activeSubProcessNode ? [] : process.pools || [];
    const vNodes = process.nodes.filter((n) => isParentVisible(n.parentSubProcessId));
    const vAnns = (process.textAnnotations || []).filter((a) =>
      isParentVisible(a.parentSubProcessId)
    );
    const vNodeIds = new Set(vNodes.map((n) => n.id));
    const vAnnIds = new Set(vAnns.map((a) => a.id));
    const vPoolIds = new Set(vPools.map((p) => p.id));
    const isRefVisible = (refId: string) =>
      vNodeIds.has(refId) || vAnnIds.has(refId) || vPoolIds.has(refId);

    const vEdges = process.edges.filter(
      (e) => vNodeIds.has(e.sourceId) && vNodeIds.has(e.targetId)
    );
    const vAssocs = (process.associations || []).filter(
      (a) => isRefVisible(a.sourceId) && isRefVisible(a.targetId)
    );

    return {
      visibleNodes: vNodes,
      visibleEdges: vEdges,
      visibleAssociations: vAssocs,
      visiblePools: vPools,
      visibleTextAnnotations: vAnns,
    };
  }, [
    activeSubProcessNode,
    process.nodes,
    process.edges,
    process.associations,
    process.pools,
    process.textAnnotations,
  ]);

  const { canvasWidth, canvasHeight } = useMemo(() => {
    let maxX = 860;
    let maxY = 440;
    for (const p of visiblePools) {
      maxX = Math.max(maxX, p.x + p.width);
      maxY = Math.max(maxY, p.y + p.height);
    }
    for (const n of visibleNodes) {
      const box = getNodeBox(n);
      const extraGwX = isGatewayType(n.type) && n.name ? 170 : 0;
      const extraGwY = isGatewayType(n.type) && n.name ? 80 : 0;
      let nodeMaxX = n.x + box.w + Math.max(extraGwX, 40);
      let nodeMaxY = n.y + box.h + Math.max(extraGwY, 40);
      if (n.annotation && n.annotation.trim()) {
        const ax =
          n.annotationOffsetX !== undefined
            ? Math.max(12, n.x + n.annotationOffsetX)
            : n.x + box.w + 26;
        const ay =
          n.annotationOffsetY !== undefined
            ? Math.max(12, n.y + n.annotationOffsetY)
            : Math.max(12, n.y - 44);
        nodeMaxX = Math.max(nodeMaxX, ax + 170);
        nodeMaxY = Math.max(nodeMaxY, ay + 44);
      }
      maxX = Math.max(maxX, nodeMaxX);
      maxY = Math.max(maxY, nodeMaxY);
    }
    for (const ann of visibleTextAnnotations) {
      maxX = Math.max(maxX, ann.x + ann.width);
      maxY = Math.max(maxY, ann.y + ann.height);
    }
    for (const edge of visibleEdges) {
      for (const wp of edge.waypoints || []) {
        maxX = Math.max(maxX, wp.x + 40);
        maxY = Math.max(maxY, wp.y + 40);
      }
    }
    for (const assoc of visibleAssociations) {
      for (const wp of assoc.waypoints || []) {
        maxX = Math.max(maxX, wp.x + 40);
        maxY = Math.max(maxY, wp.y + 40);
      }
    }
    return {
      canvasWidth: Math.max(1100, Math.ceil(maxX + 200)),
      canvasHeight: Math.max(620, Math.ceil(maxY + 180)),
    };
  }, [
    visiblePools,
    visibleTextAnnotations,
    visibleNodes,
    visibleEdges,
    visibleAssociations,
  ]);

  const { minimapItems, minimapEdges } = useMemo(() => {
    const hasTargetError = (targetId: string) =>
      (diagnosticsByTarget.get(targetId) || []).some((d) => d.severity === 'error');
    const items: MinimapItem[] = [];
    for (const p of visiblePools) {
      items.push({
        x: p.x,
        y: p.y,
        width: p.width,
        height: p.height,
        kind: 'container',
        hasError: hasTargetError(p.id) || p.lanes.some((l) => hasTargetError(l.id)),
      });
    }
    for (const n of visibleNodes) {
      const box = getNodeBox(n);
      items.push({
        x: n.x,
        y: n.y,
        width: box.w,
        height: box.h,
        hasError: hasTargetError(n.id),
        kind:
          n.type === 'subProcess'
            ? 'container'
            : isEventType(n.type)
            ? 'event'
            : isGatewayType(n.type)
            ? 'gateway'
            : n.type === 'businessRuleTask'
            ? 'decision'
            : n.type === 'expressionTask'
            ? 'expression'
            : 'node',
      });
    }
    for (const a of visibleTextAnnotations) {
      items.push({
        x: a.x,
        y: a.y,
        width: a.width,
        height: a.height,
        kind: 'annotation',
        hasError: hasTargetError(a.id),
      });
    }

    const nodeMap = new Map(visibleNodes.map((n) => [n.id, n]));
    const edges: MinimapEdge[] = [];
    for (const e of visibleEdges) {
      const edgeHasError = hasTargetError(e.id);
      const src = nodeMap.get(e.sourceId);
      const tgt = nodeMap.get(e.targetId);
      if (src && tgt) {
        const sb = getNodeBox(src);
        const tb = getNodeBox(tgt);
        const pts = getEdgeOrthogonalPoints(
          e.waypoints,
          {
            x: src.x,
            y: src.y,
            w: sb.w,
            h: sb.h,
            isGateway: isGatewayType(src.type),
            shape: getBpmnShapeKind(src.type),
          },
          {
            x: tgt.x,
            y: tgt.y,
            w: tb.w,
            h: tb.h,
            isGateway: isGatewayType(tgt.type),
            shape: getBpmnShapeKind(tgt.type),
          }
        );
        edges.push({ points: pts, hasError: edgeHasError });
      } else if (e.waypoints && e.waypoints.length >= 2) {
        edges.push({ points: e.waypoints, hasError: edgeHasError });
      }
    }
    for (const assoc of visibleAssociations) {
      if (assoc.waypoints && assoc.waypoints.length >= 2) {
        edges.push({
          points: assoc.waypoints,
          dashed: true,
          hasError: hasTargetError(assoc.id),
        });
      }
    }
    return { minimapItems: items, minimapEdges: edges };
  }, [
    visiblePools,
    visibleTextAnnotations,
    visibleNodes,
    visibleEdges,
    visibleAssociations,
    diagnosticsByTarget,
  ]);

  const getViewportCenterPosition = (
    boxW: number,
    boxH: number
  ): { x: number; y: number } => {
    const container = scrollContainerRef.current;
    const rawCenterX =
      container && container.clientWidth > 0
        ? container.scrollLeft + container.clientWidth / 2
        : 420;
    const rawCenterY =
      container && container.clientHeight > 0
        ? container.scrollTop + container.clientHeight / 2
        : 240;

    let { x, y } = snapCenterToGrid(rawCenterX - boxW / 2, rawCenterY - boxH / 2, boxW, boxH);

    let guard = 0;
    while (
      guard < 12 &&
      visibleNodes.some((n) => Math.abs(n.x - x) < 16 && Math.abs(n.y - y) < 16)
    ) {
      x += BPMN_GRID;
      y += BPMN_GRID;
      guard++;
    }
    return { x, y };
  };

  const addNode = (type: BpmnNodeType, dropCenter?: { x: number; y: number }) => {
    if (type === 'businessRuleTask') {
      pendingDropPosRef.current = dropCenter || null;
      setTaskCreationKind('decisionTable');
      return;
    }
    if (type === 'expressionTask') {
      pendingDropPosRef.current = dropCenter || null;
      setTaskCreationKind('literalExpression');
      return;
    }

    const idx = process.nodes.length + 1;
    const labelMap: Record<BpmnNodeType, string> = {
      startEvent: 'Start',
      intermediateCatchEvent: `Catch Event ${idx}`,
      intermediateThrowEvent: `Throw Event ${idx}`,
      boundaryEvent: `Boundary Event ${idx}`,
      endEvent: 'End',
      task: `Task ${idx}`,
      userTask: `User Task ${idx}`,
      serviceTask: `Service Task ${idx}`,
      scriptTask: `Script Task ${idx}`,
      sendTask: `Send Task ${idx}`,
      receiveTask: `Receive Task ${idx}`,
      manualTask: `Manual Task ${idx}`,
      businessRuleTask: `Decision Task ${idx}`,
      expressionTask: `Expression Task ${idx}`,
      callActivity: `Call Activity ${idx}`,
      subProcess: `Sub-Process ${idx}`,
      exclusiveGateway: 'Gateway?',
      parallelGateway: 'Parallel',
      inclusiveGateway: 'Inclusive',
      eventBasedGateway: 'Event Gateway',
      complexGateway: 'Complex',
      dataObjectReference: `Data Object ${idx}`,
      dataStoreReference: `Data Store ${idx}`,
    };
    const siblingIds = process.nodes.map((n) => n.elementId);
    const elementId = generatePrefixedId(
      getBpmnNodeIdPrefix(type),
      labelMap[type],
      siblingIds
    );
    const defBox = defaultBpmnNodeSize(type);
    const pos = dropCenter
      ? snapCenterToGrid(dropCenter.x - defBox.w / 2, dropCenter.y - defBox.h / 2, defBox.w, defBox.h)
      : getViewportCenterPosition(defBox.w, defBox.h);

    const newNode: BpmnNode = {
      id: `bn_${Math.random().toString(36).slice(2, 8)}`,
      elementId,
      type,
      name: labelMap[type],
      x: pos.x,
      y: pos.y,
      width: defBox.w,
      height: defBox.h,
      eventDefinition:
        type === 'intermediateCatchEvent' || type === 'boundaryEvent'
          ? 'timer'
          : undefined,
      cancelActivity: type === 'boundaryEvent' ? true : undefined,
      scriptFormat: type === 'scriptTask' ? 'javascript' : undefined,
      isExpanded: type === 'subProcess' ? false : undefined,
      ...(activeSubProcessNode ? { parentSubProcessId: activeSubProcessNode.id } : {}),
      inputMappings: [],
      outputMappings: [],
    };
    onChangeProcess({
      ...process,
      nodes: [...process.nodes, newNode],
    });
    onSelectElement(newNode.id);
  };

  const addPool = (dropCenter?: { x: number; y: number }) => {
    if (activeSubProcessNode) return;
    const existingPools = process.pools || [];
    const idx = existingPools.length + 1;
    const width = 680;
    const height = 240;
    const container = scrollContainerRef.current;
    const rawCenterX = dropCenter
      ? dropCenter.x
      : container && container.clientWidth > 0
      ? container.scrollLeft + container.clientWidth / 2
      : 420;
    const rawCenterY = dropCenter
      ? dropCenter.y
      : container && container.clientHeight > 0
      ? container.scrollTop + container.clientHeight / 2
      : 240;
    let { x, y } = snapCenterToGrid(rawCenterX - width / 2, rawCenterY - height / 2, width, height, BPMN_GRID, 40);
    let guard = 0;
    while (
      !dropCenter &&
      guard < 8 &&
      existingPools.some((p) => Math.abs(p.x - x) < 20 && Math.abs(p.y - y) < 20)
    ) {
      x += BPMN_GRID;
      y += BPMN_GRID;
      guard++;
    }
    const siblingPoolIds = existingPools.map((p) => p.elementId);
    const name = `Participant ${idx}`;
    const newPool: BpmnPool = {
      id: `pool_${Math.random().toString(36).slice(2, 8)}`,
      elementId: generatePrefixedId('Participant', name, siblingPoolIds),
      name,
      processRef: process.processKey,
      x,
      y,
      width,
      height,
      isHorizontal: true,
      lanes: [],
    };
    onChangeProcess({
      ...process,
      pools: [...existingPools, newPool],
    });
    onSelectElement(newPool.id);
  };

  const addTextAnnotation = (dropCenter?: { x: number; y: number }) => {
    const existingAnns = process.textAnnotations || [];
    const width = 160;
    const height = 60;
    const pos = dropCenter
      ? snapCenterToGrid(dropCenter.x - width / 2, dropCenter.y - height / 2, width, height)
      : getViewportCenterPosition(width, height);
    const siblingIds = [
      ...process.nodes.map((n) => n.elementId),
      ...existingAnns.map((a) => a.elementId),
    ];
    const newAnn: BpmnTextAnnotation = {
      id: `ta_${Math.random().toString(36).slice(2, 8)}`,
      elementId: generatePrefixedId(
        'TextAnnotation',
        `Annotation ${existingAnns.length + 1}`,
        siblingIds
      ),
      text: 'Annotation note',
      x: pos.x,
      y: pos.y,
      width,
      height,
      ...(activeSubProcessNode ? { parentSubProcessId: activeSubProcessNode.id } : {}),
    };
    onChangeProcess({
      ...process,
      textAnnotations: [...existingAnns, newAnn],
    });
    onSelectElement(newAnn.id);
  };

  useEffect(() => {
    if (!pendingAddCommand || pendingAddCommand.id === lastHandledCommandIdRef.current) {
      return;
    }
    lastHandledCommandIdRef.current = pendingAddCommand.id;
    if (pendingAddCommand.kind === 'pool') {
      addPool();
    } else if (pendingAddCommand.kind === 'textAnnotation') {
      addTextAnnotation();
    } else if (pendingAddCommand.nodeType) {
      addNode(pendingAddCommand.nodeType);
    }
  });

  const handleCanvasDragOver = (e: React.DragEvent<HTMLDivElement>) => {
    const payload =
      getActiveModelerDragPayload() || readModelerDragPayload(e.dataTransfer);
    if (!payload) return;
    if (
      payload.kind !== 'newBpmnNode' &&
      payload.kind !== 'newBpmnPool' &&
      payload.kind !== 'newBpmnTextAnnotation' &&
      payload.kind !== 'existingProcess' &&
      payload.kind !== 'existingDecision'
    ) {
      return;
    }
    if (payload.kind === 'newBpmnPool' && activeSubProcessNode) {
      return;
    }
    e.preventDefault();
    e.dataTransfer.dropEffect = 'copy';
    if (payload.kind === 'existingProcess') {
      setDropHintLabel(`Drop to link "${payload.name}" as Call Activity`);
    } else if (payload.kind === 'existingDecision') {
      setDropHintLabel(
        `Drop to link "${payload.name}" (${payload.decisionKind === 'literalExpression' ? 'FEEL' : 'DMN'})`
      );
    } else if (payload.kind === 'newBpmnPool') {
      setDropHintLabel('Drop to place Pool / Participant');
    } else if (payload.kind === 'newBpmnTextAnnotation') {
      setDropHintLabel('Drop to place Annotation');
    } else {
      setDropHintLabel(`Drop to place ${payload.nodeType}`);
    }
  };

  const handleCanvasDrop = (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setDropHintLabel(null);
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

    if (payload.kind === 'newBpmnNode') {
      addNode(payload.nodeType, dropPos);
      return;
    }
    if (payload.kind === 'newBpmnPool') {
      addPool(dropPos);
      return;
    }
    if (payload.kind === 'newBpmnTextAnnotation') {
      addTextAnnotation(dropPos);
      return;
    }
    if (payload.kind === 'existingProcess') {
      const defBox = defaultBpmnNodeSize('callActivity');
      const pos = dropPos
        ? snapCenterToGrid(dropPos.x - defBox.w / 2, dropPos.y - defBox.h / 2, defBox.w, defBox.h)
        : getViewportCenterPosition(defBox.w, defBox.h);
      const siblingIds = process.nodes.map((n) => n.elementId);
      const callNode: BpmnNode = {
        id: `bn_${Math.random().toString(36).slice(2, 8)}`,
        elementId: generatePrefixedId('Activity', payload.name, siblingIds),
        type: 'callActivity',
        name: payload.name,
        calledElement: payload.processKey,
        calledElementBinding: 'latest',
        inheritVariables: true,
        x: pos.x,
        y: pos.y,
        width: defBox.w,
        height: defBox.h,
        ...(activeSubProcessNode ? { parentSubProcessId: activeSubProcessNode.id } : {}),
        inputMappings: [],
        outputMappings: [],
      };
      onChangeProcess({
        ...process,
        nodes: [...process.nodes, callNode],
      });
      onSelectElement(callNode.id);
      return;
    }
    if (payload.kind === 'existingDecision') {
      const isExpr = payload.decisionKind === 'literalExpression';
      const nodeType: BpmnNodeType = isExpr ? 'expressionTask' : 'businessRuleTask';
      const defBox = defaultBpmnNodeSize(nodeType);
      const pos = dropPos
        ? snapCenterToGrid(dropPos.x - defBox.w / 2, dropPos.y - defBox.h / 2, defBox.w, defBox.h)
        : getViewportCenterPosition(defBox.w, defBox.h);
      const siblingIds = process.nodes.map((n) => n.elementId);
      const linkedDec = dmnModel.decisions.find(
        (d) => d.id === payload.decisionId || d.decisionKey === payload.decisionKey
      );
      const baseNode: BpmnNode = {
        id: `bn_${Math.random().toString(36).slice(2, 8)}`,
        elementId: generatePrefixedId('Activity', payload.name, siblingIds),
        type: nodeType,
        name: linkedDec?.name || payload.name,
        x: pos.x,
        y: pos.y,
        width: defBox.w,
        height: defBox.h,
        decisionRef: linkedDec?.decisionKey || payload.decisionKey,
        decisionRefBinding: 'latest',
        mapDecisionResult: isExpr ? 'singleEntry' : 'singleResult',
        ...(activeSubProcessNode ? { parentSubProcessId: activeSubProcessNode.id } : {}),
        inputMappings: [],
        outputMappings: [],
      };
      const mapped = linkedDec
        ? autoMapBusinessRuleTask(baseNode, dmnModel)
        : baseNode;
      onChangeProcess({
        ...process,
        nodes: [...process.nodes, mapped],
      });
      onSelectElement(mapped.id);
    }
  };

  const handleConfirmTaskCreation = (res: TaskCreationResult) => {
    const isExpr = res.taskKind === 'literalExpression';
    const nodeType: BpmnNodeType = isExpr ? 'expressionTask' : 'businessRuleTask';
    const idx = process.nodes.length + 1;
    const siblingIds = process.nodes.map((n) => n.elementId);
    const defBox = defaultBpmnNodeSize(nodeType);
    const pendingCenter = pendingDropPosRef.current;
    pendingDropPosRef.current = null;
    const pos = pendingCenter
      ? snapCenterToGrid(pendingCenter.x - defBox.w / 2, pendingCenter.y - defBox.h / 2, defBox.w, defBox.h)
      : getViewportCenterPosition(defBox.w, defBox.h);

    if (res.mode === 'existing') {
      const existingDec = dmnModel.decisions.find(
        (d) => d.id === res.existingDecisionId
      );
      const taskName =
        existingDec?.name || (isExpr ? `Expression ${idx}` : `Decision Task ${idx}`);
      const baseNode: BpmnNode = {
        id: `bn_${Math.random().toString(36).slice(2, 8)}`,
        elementId: generatePrefixedId('Task', taskName, siblingIds),
        type: nodeType,
        name: taskName,
        x: pos.x,
        y: pos.y,
        width: defBox.w,
        height: defBox.h,
        decisionRef: existingDec?.decisionKey,
        mapDecisionResult: isExpr ? 'singleEntry' : 'singleResult',
        ...(activeSubProcessNode ? { parentSubProcessId: activeSubProcessNode.id } : {}),
        inputMappings: [],
        outputMappings: [],
      };
      const mappedNode = existingDec
        ? autoMapBusinessRuleTask(baseNode, dmnModel)
        : baseNode;
      onChangeProcess({
        ...process,
        nodes: [...process.nodes, mappedNode],
      });
      onSelectElement(mappedNode.id);
      setTaskCreationKind(null);
      return;
    }

    // Create new DMN / Expression + place onto existing or new DRD + create Output Object
    const { drds, activeDrdId } = ensureDmnDrds(dmnModel);
    let nextDrds = [...drds];
    let targetDrdId = res.existingDrdId || activeDrdId;

    if (res.targetDrdMode === 'new') {
      const newDrdId = `drd_${Math.random().toString(36).slice(2, 8)}`;
      nextDrds.push({
        id: newDrdId,
        name: res.newDrdName || `DRD Diagram ${drds.length + 1}`,
      });
      targetDrdId = newDrdId;
    }

    const decOnDrdCount = dmnModel.decisions.filter(
      (d) => (d.drdId || nextDrds[0].id) === targetDrdId
    ).length;

    const rawNewDec = createDecisionItem({
      existingDecisions: dmnModel.decisions,
      kind: res.taskKind,
      name: res.newName,
      decisionKey: res.newDecisionKey,
      drdId: targetDrdId,
      x: 160 + (decOnDrdCount % 3) * 230,
      y: 90 + Math.floor(decOnDrdCount / 3) * 140,
    });

    const { schema: nextSchema, decision: syncedDec } = syncDecisionOutputObject(
      schema,
      rawNewDec
    );

    const nextDmn: DmnModel = {
      ...dmnModel,
      drds: nextDrds,
      activeDrdId: targetDrdId,
      decisions: [...dmnModel.decisions, syncedDec],
    };

    const baseNode: BpmnNode = {
      id: `bn_${Math.random().toString(36).slice(2, 8)}`,
      elementId: generatePrefixedId('Task', syncedDec.name, siblingIds),
      type: nodeType,
      name: syncedDec.name,
      x: pos.x,
      y: pos.y,
      width: defBox.w,
      height: defBox.h,
      decisionRef: syncedDec.decisionKey,
      mapDecisionResult: isExpr ? 'singleEntry' : 'singleResult',
      ...(activeSubProcessNode ? { parentSubProcessId: activeSubProcessNode.id } : {}),
      inputMappings: [],
      outputMappings: [],
    };
    const mappedNode = autoMapBusinessRuleTask(baseNode, nextDmn);

    onCreateTaskWithDecision(
      {
        ...process,
        nodes: [...process.nodes, mappedNode],
      },
      nextDmn,
      nextSchema,
      mappedNode.id
    );
    setTaskCreationKind(null);
  };

  const updateNode = (nodeId: string, updater: (n: BpmnNode) => BpmnNode) => {
    onChangeProcess({
      ...process,
      nodes: process.nodes.map((n) => (n.id === nodeId ? updater(n) : n)),
    });
  };

  const updateEdge = (edgeId: string, updater: (e: BpmnEdge) => BpmnEdge) => {
    onChangeProcess({
      ...process,
      edges: process.edges.map((e) => (e.id === edgeId ? updater(e) : e)),
    });
  };

  const deleteSelected = () => {
    const targets = new Set<string>(
      selectedIds.length > 0
        ? selectedIds
        : selectedElementId
        ? [selectedElementId]
        : []
    );
    if (targets.size === 0) return;

    const removedNodeIds = new Set<string>(
      process.nodes.filter((n) => targets.has(n.id)).map((n) => n.id)
    );
    let grew = true;
    while (grew) {
      grew = false;
      for (const n of process.nodes) {
        if (
          n.parentSubProcessId &&
          removedNodeIds.has(n.parentSubProcessId) &&
          !removedNodeIds.has(n.id)
        ) {
          removedNodeIds.add(n.id);
          grew = true;
        }
      }
    }
    const removedAnnIds = new Set<string>(
      (process.textAnnotations || [])
        .filter(
          (a) =>
            targets.has(a.id) ||
            (a.parentSubProcessId && removedNodeIds.has(a.parentSubProcessId))
        )
        .map((a) => a.id)
    );
    const isRemovedRef = (id: string) =>
      targets.has(id) || removedNodeIds.has(id) || removedAnnIds.has(id);

    onChangeProcess({
      ...process,
      nodes: process.nodes.filter((n) => !removedNodeIds.has(n.id)),
      edges: process.edges.filter(
        (e) =>
          !targets.has(e.id) &&
          !removedNodeIds.has(e.sourceId) &&
          !removedNodeIds.has(e.targetId)
      ),
      associations: (process.associations || []).filter(
        (a) => !isRemovedRef(a.id) && !isRemovedRef(a.sourceId) && !isRemovedRef(a.targetId)
      ),
      pools: (process.pools || [])
        .filter((p) => !targets.has(p.id))
        .map((p) => ({
          ...p,
          lanes: p.lanes.filter((l) => !targets.has(l.id)),
        })),
      textAnnotations: (process.textAnnotations || []).filter(
        (a) => !removedAnnIds.has(a.id)
      ),
    });
    if (activeSubProcessId && removedNodeIds.has(activeSubProcessId)) {
      onChangeActiveSubProcessId?.(null);
    }
    setSelectedIds([]);
    onSelectElement(null);
  };

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Delete' && e.key !== 'Backspace') return;
      const el = document.activeElement as HTMLElement | null;
      if (
        el &&
        (el.tagName === 'INPUT' ||
          el.tagName === 'TEXTAREA' ||
          el.tagName === 'SELECT' ||
          el.isContentEditable)
      ) {
        return;
      }
      if (selectedIds.length > 0 || selectedElementId) {
        e.preventDefault();
        deleteSelected();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  });

  const collectProcessElementIds = (excludeId?: string): string[] => {
    const ids: string[] = [];
    if (process.processKey) ids.push(process.processKey);
    for (const n of process.nodes) if (n.id !== excludeId && n.elementId) ids.push(n.elementId);
    for (const e of process.edges) if (e.id !== excludeId && e.elementId) ids.push(e.elementId);
    for (const p of process.pools || []) {
      if (p.id !== excludeId && p.elementId) ids.push(p.elementId);
      for (const l of p.lanes) if (l.id !== excludeId && l.elementId) ids.push(l.elementId);
    }
    for (const a of process.textAnnotations || []) {
      if (a.id !== excludeId && a.elementId) ids.push(a.elementId);
    }
    for (const assoc of process.associations || []) {
      if (assoc.id !== excludeId && assoc.elementId) ids.push(assoc.elementId);
    }
    return ids;
  };

  const handleNodeClick = (node: BpmnNode, e?: React.MouseEvent) => {
    if (isConnectMode) {
      if (!connectSourceId) {
        setConnectSourceId(node.id);
      } else if (connectSourceId !== node.id) {
        const srcAnn = (process.textAnnotations || []).find(
          (a) => a.id === connectSourceId
        );
        if (srcAnn) {
          const assoc: BpmnAssociation = {
            id: `assoc_${Math.random().toString(36).slice(2, 8)}`,
            elementId: generatePrefixedId(
              'Association',
              'Association',
              collectProcessElementIds()
            ),
            kind: 'association',
            sourceId: srcAnn.id,
            targetId: node.id,
            ...(activeSubProcessNode
              ? { parentSubProcessId: activeSubProcessNode.id }
              : {}),
          };
          onChangeProcess({
            ...process,
            associations: [...(process.associations || []), assoc],
          });
          setConnectSourceId(null);
          setIsConnectMode(false);
          onSelectElement(assoc.id);
          return;
        }

        const srcNode = process.nodes.find((n) => n.id === connectSourceId);
        const edge: BpmnEdge = {
          id: `be_${Math.random().toString(36).slice(2, 8)}`,
          elementId: generateSequenceFlowId({
            upstreamName: srcNode?.name,
            upstreamElementId: srcNode?.elementId,
            existingIds: collectProcessElementIds(),
          }),
          sourceId: connectSourceId,
          targetId: node.id,
        };
        onChangeProcess({
          ...process,
          edges: [...process.edges, edge],
        });
        setConnectSourceId(null);
        setIsConnectMode(false);
        onSelectElement(edge.id);
      }
      return;
    }
    applyElementClickSelection(node.id, e);
  };

  const handleTextAnnotationClick = (ann: BpmnTextAnnotation, e?: React.MouseEvent) => {
    if (isConnectMode) {
      if (!connectSourceId) {
        setConnectSourceId(ann.id);
      } else if (connectSourceId !== ann.id) {
        const assoc: BpmnAssociation = {
          id: `assoc_${Math.random().toString(36).slice(2, 8)}`,
          elementId: generatePrefixedId(
            'Association',
            'Association',
            collectProcessElementIds()
          ),
          kind: 'association',
          sourceId: connectSourceId,
          targetId: ann.id,
          ...(activeSubProcessNode
            ? { parentSubProcessId: activeSubProcessNode.id }
            : {}),
        };
        onChangeProcess({
          ...process,
          associations: [...(process.associations || []), assoc],
        });
        setConnectSourceId(null);
        setIsConnectMode(false);
        onSelectElement(assoc.id);
      }
      return;
    }
    applyElementClickSelection(ann.id, e);
  };

  const updatePool = (poolId: string, updater: (p: BpmnPool) => BpmnPool) => {
    onChangeProcess({
      ...process,
      pools: (process.pools || []).map((p) => (p.id === poolId ? updater(p) : p)),
    });
  };

  const addLaneToPool = (pool: BpmnPool) => {
    const isVertical = pool.isHorizontal === false;
    const idx = pool.lanes.length + 1;
    const laneId = `lane_${Math.random().toString(36).slice(2, 8)}`;
    const newCount = pool.lanes.length + 1;
    let nextLanes: BpmnLane[];

    if (isVertical) {
      const innerY = pool.y + 30;
      const innerH = Math.max(40, pool.height - 30);
      const laneW = Math.round(pool.width / newCount);
      nextLanes = [
        ...pool.lanes.map((l, i) => ({
          ...l,
          x: pool.x + i * laneW,
          y: innerY,
          width: laneW,
          height: innerH,
          isHorizontal: false,
        })),
        {
          id: laneId,
          elementId: generatePrefixedId('Lane', `Lane ${idx}`, pool.lanes.map((l) => l.elementId)),
          name: `Lane ${idx}`,
          x: pool.x + (newCount - 1) * laneW,
          y: innerY,
          width: pool.width - (newCount - 1) * laneW,
          height: innerH,
          isHorizontal: false,
        },
      ];
    } else {
      const innerX = pool.x + 32;
      const innerW = Math.max(80, pool.width - 32);
      const laneH = Math.round(pool.height / newCount);
      nextLanes = [
        ...pool.lanes.map((l, i) => ({
          ...l,
          x: innerX,
          y: pool.y + i * laneH,
          width: innerW,
          height: laneH,
          isHorizontal: true,
        })),
        {
          id: laneId,
          elementId: generatePrefixedId('Lane', `Lane ${idx}`, pool.lanes.map((l) => l.elementId)),
          name: `Lane ${idx}`,
          x: innerX,
          y: pool.y + (newCount - 1) * laneH,
          width: innerW,
          height: pool.height - (newCount - 1) * laneH,
          isHorizontal: true,
        },
      ];
    }

    updatePool(pool.id, (p) => ({ ...p, lanes: nextLanes }));
    onSelectElement(laneId);
  };

  const handleSvgMouseMove = (e: React.MouseEvent<SVGSVGElement>) => {
    if (!svgRef.current) return;

    if (marquee) {
      const rect = svgRef.current.getBoundingClientRect();
      const curX = e.clientX - rect.left;
      const curY = e.clientY - rect.top;
      if (Math.abs(curX - marquee.startX) > 4 || Math.abs(curY - marquee.startY) > 4) {
        didDragRef.current = true;
      }
      setMarquee({ ...marquee, curX, curY });
      return;
    }

    if (resizingBox) {
      didDragRef.current = true;
      const rect = svgRef.current.getBoundingClientRect();
      const mouseX = e.clientX - rect.left;
      const mouseY = e.clientY - rect.top;
      const dx = mouseX - resizingBox.startMouseX;
      const dy = mouseY - resizingBox.startMouseY;

      const targetNode =
        resizingBox.targetKind === 'node'
          ? process.nodes.find((n) => n.id === resizingBox.id)
          : undefined;
      const minW =
        resizingBox.targetKind === 'pool'
          ? 260
          : resizingBox.targetKind === 'textAnnotation'
          ? 90
          : targetNode?.type === 'subProcess'
          ? 140
          : 100;
      const minH =
        resizingBox.targetKind === 'pool'
          ? 140
          : resizingBox.targetKind === 'textAnnotation'
          ? 40
          : targetNode?.type === 'subProcess'
          ? 80
          : 56;

      let nextX = resizingBox.origX;
      let nextY = resizingBox.origY;
      let nextW = resizingBox.origW;
      let nextH = resizingBox.origH;
      const h = resizingBox.handle;

      if (h.includes('e')) {
        nextW = Math.max(minW, Math.round(resizingBox.origW + dx));
      }
      if (h.includes('s')) {
        nextH = Math.max(minH, Math.round(resizingBox.origH + dy));
      }
      if (h.includes('w')) {
        const clampedDx = Math.min(dx, resizingBox.origW - minW);
        nextX = Math.max(20, Math.round(resizingBox.origX + clampedDx));
        nextW = Math.max(minW, Math.round(resizingBox.origX + resizingBox.origW - nextX));
      }
      if (h.includes('n')) {
        const clampedDy = Math.min(dy, resizingBox.origH - minH);
        nextY = Math.max(20, Math.round(resizingBox.origY + clampedDy));
        nextH = Math.max(minH, Math.round(resizingBox.origY + resizingBox.origH - nextY));
      }

      if (resizingBox.targetKind === 'pool') {
        updatePool(resizingBox.id, (pool) => {
          const isVert = pool.isHorizontal === false;
          const oldW = Math.max(1, pool.width);
          const oldH = Math.max(1, pool.height);
          const nextLanes = pool.lanes.map((lane, idx) => {
            if (isVert) {
              const innerOrigW = Math.max(1, oldW);
              const relX = (lane.x - pool.x) / innerOrigW;
              const relW = lane.width / innerOrigW;
              const lx = Math.round(nextX + relX * nextW);
              const lw =
                idx === pool.lanes.length - 1
                  ? nextX + nextW - lx
                  : Math.max(50, Math.round(relW * nextW));
              return {
                ...lane,
                x: lx,
                y: nextY + 30,
                width: lw,
                height: Math.max(40, nextH - 30),
              };
            }
            const innerOrigH = Math.max(1, oldH);
            const relY = (lane.y - pool.y) / innerOrigH;
            const relH = lane.height / innerOrigH;
            const ly = Math.round(nextY + relY * nextH);
            const lh =
              idx === pool.lanes.length - 1
                ? nextY + nextH - ly
                : Math.max(40, Math.round(relH * nextH));
            return {
              ...lane,
              x: nextX + 32,
              y: ly,
              width: Math.max(80, nextW - 32),
              height: lh,
            };
          });
          return {
            ...pool,
            x: nextX,
            y: nextY,
            width: nextW,
            height: nextH,
            lanes: nextLanes,
          };
        });
      } else if (resizingBox.targetKind === 'node') {
        onChangeProcess({
          ...process,
          nodes: process.nodes.map((n) =>
            n.id === resizingBox.id
              ? { ...n, x: nextX, y: nextY, width: nextW, height: nextH }
              : n
          ),
          edges: process.edges.map((edge) =>
            edge.sourceId === resizingBox.id || edge.targetId === resizingBox.id
              ? { ...edge, waypoints: undefined }
              : edge
          ),
          associations: process.associations?.map((assoc) =>
            assoc.sourceId === resizingBox.id || assoc.targetId === resizingBox.id
              ? { ...assoc, waypoints: undefined }
              : assoc
          ),
        });
      } else if (resizingBox.targetKind === 'textAnnotation') {
        onChangeProcess({
          ...process,
          textAnnotations: (process.textAnnotations || []).map((a) =>
            a.id === resizingBox.id
              ? { ...a, x: nextX, y: nextY, width: nextW, height: nextH }
              : a
          ),
          associations: process.associations?.map((assoc) =>
            assoc.sourceId === resizingBox.id || assoc.targetId === resizingBox.id
              ? { ...assoc, waypoints: undefined }
              : assoc
          ),
        });
      }
      return;
    }

    if (draggingPool) {
      didDragRef.current = true;
      const rect = svgRef.current.getBoundingClientRect();
      const movedPool = (process.pools || []).find((p) => p.id === draggingPool.poolId);
      if (!movedPool) return;
      const snapped = snapCenterToGrid(
        e.clientX - rect.left - draggingPool.offsetX,
        e.clientY - rect.top - draggingPool.offsetY,
        movedPool.width,
        movedPool.height
      );
      const dx = snapped.x - movedPool.x;
      const dy = snapped.y - movedPool.y;
      if (dx === 0 && dy === 0) return;
      updatePool(draggingPool.poolId, (pool) => ({
        ...pool,
        x: snapped.x,
        y: snapped.y,
        lanes: pool.lanes.map((lane) => ({
          ...lane,
          x: lane.x + dx,
          y: lane.y + dy,
        })),
      }));
      return;
    }

    if (draggingEdgeSeg) {
      didDragRef.current = true;
      const rect = svgRef.current.getBoundingClientRect();
      const mouseX = e.clientX - rect.left;
      const mouseY = e.clientY - rect.top;
      const rawCoord =
        draggingEdgeSeg.orientation === 'horizontal'
          ? mouseY - draggingEdgeSeg.offset
          : mouseX - draggingEdgeSeg.offset;
      const nextPts = dragOrthogonalSegment(
        draggingEdgeSeg.basePts,
        draggingEdgeSeg.segIdx,
        draggingEdgeSeg.orientation,
        rawCoord,
        draggingEdgeSeg.srcRect,
        draggingEdgeSeg.tgtRect
      );
      onChangeProcess({
        ...process,
        edges: process.edges.map((ed) =>
          ed.id === draggingEdgeSeg.edgeId ? { ...ed, waypoints: nextPts } : ed
        ),
      });
      return;
    }

    if (draggingAnnotation) {
      didDragRef.current = true;
      const rect = svgRef.current.getBoundingClientRect();
      if (draggingAnnotation.kind === 'textAnnotation') {
        const snapped = snapCenterToGrid(
          e.clientX - rect.left - draggingAnnotation.offsetX,
          e.clientY - rect.top - draggingAnnotation.offsetY,
          draggingAnnotation.w,
          draggingAnnotation.h,
          BPMN_GRID,
          12
        );
        const dx = snapped.x - draggingAnnotation.baseX;
        const dy = snapped.y - draggingAnnotation.baseY;
        const movedNodeIds = new Set(Object.keys(draggingAnnotation.groupNodeStart));
        const movedAnnIds = new Set(Object.keys(draggingAnnotation.groupAnnStart));
        onChangeProcess({
          ...process,
          nodes:
            movedNodeIds.size > 0
              ? process.nodes.map((n) => {
                  const st = draggingAnnotation.groupNodeStart[n.id];
                  return st ? { ...n, x: Math.max(20, st.x + dx), y: Math.max(20, st.y + dy) } : n;
                })
              : process.nodes,
          textAnnotations: (process.textAnnotations || []).map((a) => {
            const st = draggingAnnotation.groupAnnStart[a.id];
            if (st) return { ...a, x: Math.max(12, st.x + dx), y: Math.max(12, st.y + dy) };
            return a.id === draggingAnnotation.id ? { ...a, x: snapped.x, y: snapped.y } : a;
          }),
          edges:
            movedNodeIds.size > 0
              ? process.edges.map((edge) =>
                  movedNodeIds.has(edge.sourceId) || movedNodeIds.has(edge.targetId)
                    ? { ...edge, waypoints: undefined }
                    : edge
                )
              : process.edges,
          associations: process.associations?.map((assoc) =>
            movedAnnIds.has(assoc.sourceId) ||
            movedAnnIds.has(assoc.targetId) ||
            movedNodeIds.has(assoc.sourceId) ||
            movedNodeIds.has(assoc.targetId)
              ? { ...assoc, waypoints: undefined }
              : assoc
          ),
        });
      } else {
        const host = process.nodes.find((n) => n.id === draggingAnnotation.nodeId);
        if (!host) return;
        const ax = Math.max(12, Math.round(e.clientX - rect.left - draggingAnnotation.offsetX));
        const ay = Math.max(12, Math.round(e.clientY - rect.top - draggingAnnotation.offsetY));
        onChangeProcess({
          ...process,
          nodes: process.nodes.map((n) =>
            n.id === host.id
              ? {
                  ...n,
                  annotationOffsetX: ax - host.x,
                  annotationOffsetY: ay - host.y,
                }
              : n
          ),
        });
      }
      return;
    }

    if (!dragging) return;
    didDragRef.current = true;
    const rect = svgRef.current.getBoundingClientRect();
    const rawX = e.clientX - rect.left - dragging.offsetX;
    const rawY = e.clientY - rect.top - dragging.offsetY;
    const snapped = snapCenterToGrid(rawX, rawY, dragging.w, dragging.h);
    const dx = snapped.x - dragging.baseX;
    const dy = snapped.y - dragging.baseY;

    const movedNodeIds = new Set(Object.keys(dragging.groupNodeStart));
    const movedAnnIds = new Set(Object.keys(dragging.groupAnnStart));

    onChangeProcess({
      ...process,
      nodes: process.nodes.map((n) => {
        const st = dragging.groupNodeStart[n.id];
        if (!st) return n;
        return { ...n, x: Math.max(20, st.x + dx), y: Math.max(20, st.y + dy) };
      }),
      textAnnotations:
        movedAnnIds.size > 0
          ? (process.textAnnotations || []).map((a) => {
              const st = dragging.groupAnnStart[a.id];
              if (!st) return a;
              return { ...a, x: Math.max(12, st.x + dx), y: Math.max(12, st.y + dy) };
            })
          : process.textAnnotations,
      pools:
        Object.keys(dragging.groupPoolStart).length > 0
          ? (process.pools || []).map((p) => {
              const st = dragging.groupPoolStart[p.id];
              if (!st) return p;
              return {
                ...p,
                x: Math.max(20, st.x + dx),
                y: Math.max(20, st.y + dy),
                lanes: p.lanes.map((l) => {
                  const lst = st.lanes[l.id];
                  return lst ? { ...l, x: Math.max(20, lst.x + dx), y: Math.max(20, lst.y + dy) } : l;
                }),
              };
            })
          : process.pools,
      edges: process.edges.map((edge) =>
        movedNodeIds.has(edge.sourceId) || movedNodeIds.has(edge.targetId)
          ? { ...edge, waypoints: undefined }
          : edge
      ),
      associations: process.associations?.map((assoc) =>
        movedNodeIds.has(assoc.sourceId) ||
        movedNodeIds.has(assoc.targetId) ||
        movedAnnIds.has(assoc.sourceId) ||
        movedAnnIds.has(assoc.targetId)
          ? { ...assoc, waypoints: undefined }
          : assoc
      ),
    });
  };

  const handleSvgMouseUpOrLeave = () => {
    if (marquee) {
      const mx1 = Math.min(marquee.startX, marquee.curX);
      const my1 = Math.min(marquee.startY, marquee.curY);
      const mx2 = Math.max(marquee.startX, marquee.curX);
      const my2 = Math.max(marquee.startY, marquee.curY);
      if (mx2 - mx1 > 6 || my2 - my1 > 6) {
        const hits: string[] = [];
        for (const n of visibleNodes) {
          const b = getNodeBox(n);
          if (n.x <= mx2 && n.x + b.w >= mx1 && n.y <= my2 && n.y + b.h >= my1) {
            hits.push(n.id);
          }
        }
        for (const a of visibleTextAnnotations) {
          if (a.x <= mx2 && a.x + a.width >= mx1 && a.y <= my2 && a.y + a.height >= my1) {
            hits.push(a.id);
          }
        }
        for (const p of visiblePools) {
          if (p.x <= mx2 && p.x + p.width >= mx1 && p.y <= my2 && p.y + p.height >= my1) {
            hits.push(p.id);
          }
        }
        setSelectedIds(hits);
        onSelectElement(hits[0] || null);
      }
      setMarquee(null);
    }
    if (draggingEdgeSeg) {
      const draggedId = draggingEdgeSeg.edgeId;
      const targetEdge = process.edges.find((ed) => ed.id === draggedId);
      if (targetEdge?.waypoints && targetEdge.waypoints.length >= 2) {
        const simplified = simplifyOrthogonalPoints(targetEdge.waypoints);
        onChangeProcess({
          ...process,
          edges: process.edges.map((ed) =>
            ed.id === draggedId ? { ...ed, waypoints: simplified } : ed
          ),
        });
      }
      setDraggingEdgeSeg(null);
    }
    if (dragging) {
      setDragging(null);
    }
    if (draggingPool) {
      setDraggingPool(null);
    }
    if (draggingAnnotation) {
      setDraggingAnnotation(null);
    }
    if (resizingBox) {
      setResizingBox(null);
    }
  };

  const scaleBpmnLayout = (factor: number) => {
    const scopeNodeIds = new Set(visibleNodes.map((n) => n.id));
    const scopePoolIds = new Set(visiblePools.map((p) => p.id));
    const scopeAnnIds = new Set(visibleTextAnnotations.map((a) => a.id));
    const scopeEdgeIds = new Set(visibleEdges.map((e) => e.id));
    const scopeAssocIds = new Set(visibleAssociations.map((a) => a.id));

    let minX = Infinity;
    let minY = Infinity;
    for (const p of visiblePools) {
      minX = Math.min(minX, p.x);
      minY = Math.min(minY, p.y);
    }
    for (const n of visibleNodes) {
      minX = Math.min(minX, n.x);
      minY = Math.min(minY, n.y);
    }
    for (const ann of visibleTextAnnotations) {
      minX = Math.min(minX, ann.x);
      minY = Math.min(minY, ann.y);
    }
    for (const e of visibleEdges) {
      for (const wp of e.waypoints || []) {
        minX = Math.min(minX, wp.x);
        minY = Math.min(minY, wp.y);
      }
    }
    if (!Number.isFinite(minX) || !Number.isFinite(minY)) return;

    const originX = Math.max(20, minX);
    const originY = Math.max(20, minY);
    const scaleX = (x: number) => Math.round(originX + (x - originX) * factor);
    const scaleY = (y: number) => Math.round(originY + (y - originY) * factor);
    const clampDim = (val: number, min: number, max: number) =>
      Math.max(min, Math.min(max, Math.round(val)));

    interface Geom {
      x: number;
      y: number;
      w: number;
      h: number;
      cx: number;
      cy: number;
    }
    const oldGeom = new Map<string, Geom>();
    const newGeom = new Map<string, Geom>();

    for (const n of visibleNodes) {
      const box = getNodeBox(n);
      oldGeom.set(n.id, {
        x: n.x,
        y: n.y,
        w: box.w,
        h: box.h,
        cx: n.x + box.w / 2,
        cy: n.y + box.h / 2,
      });
    }

    // First pass: scale non-boundary nodes in the active scope
    const interimNodes = process.nodes.map((n) => {
      if (!scopeNodeIds.has(n.id)) return n;
      if (n.type === 'boundaryEvent' && n.attachedToNodeId) return n;
      const og = oldGeom.get(n.id)!;
      const isFixedSymbol =
        isEventType(n.type) || isGatewayType(n.type) || isArtifactType(n.type);
      if (isFixedSymbol) {
        const newCx = originX + (og.cx - originX) * factor;
        const newCy = originY + (og.cy - originY) * factor;
        const nx = Math.round(newCx - og.w / 2);
        const ny = Math.round(newCy - og.h / 2);
        newGeom.set(n.id, {
          x: nx,
          y: ny,
          w: og.w,
          h: og.h,
          cx: nx + og.w / 2,
          cy: ny + og.h / 2,
        });
        return { ...n, x: nx, y: ny };
      }

      const isExpandedSubProcess =
        n.type === 'subProcess' && n.isExpanded !== false && og.h > 100;
      const nw = clampDim(
        og.w * factor,
        isExpandedSubProcess ? 110 : 96,
        isExpandedSubProcess ? 1600 : 440
      );
      const nh = clampDim(
        og.h * factor,
        isExpandedSubProcess ? 76 : 64,
        isExpandedSubProcess ? 1200 : 280
      );
      const nx = scaleX(og.x);
      const ny = scaleY(og.y);
      newGeom.set(n.id, {
        x: nx,
        y: ny,
        w: nw,
        h: nh,
        cx: nx + nw / 2,
        cy: ny + nh / 2,
      });
      return { ...n, x: nx, y: ny, width: nw, height: nh };
    });

    // Second pass: re-anchor boundary events onto their scaled host perimeter
    const nextNodes = interimNodes.map((n) => {
      if (!scopeNodeIds.has(n.id)) return n;
      if (n.type !== 'boundaryEvent' || !n.attachedToNodeId) return n;
      const og = oldGeom.get(n.id)!;
      const hostOld = oldGeom.get(n.attachedToNodeId);
      const hostNew = newGeom.get(n.attachedToNodeId);
      if (!hostOld || !hostNew) {
        const newCx = originX + (og.cx - originX) * factor;
        const newCy = originY + (og.cy - originY) * factor;
        const nx = Math.round(newCx - og.w / 2);
        const ny = Math.round(newCy - og.h / 2);
        newGeom.set(n.id, { x: nx, y: ny, w: og.w, h: og.h, cx: nx + og.w / 2, cy: ny + og.h / 2 });
        return { ...n, x: nx, y: ny };
      }
      const u = hostOld.w > 0 ? (og.cx - hostOld.x) / hostOld.w : 0.5;
      const v = hostOld.h > 0 ? (og.cy - hostOld.y) / hostOld.h : 1;
      const newCx = hostNew.x + u * hostNew.w;
      const newCy = hostNew.y + v * hostNew.h;
      const nx = Math.round(newCx - og.w / 2);
      const ny = Math.round(newCy - og.h / 2);
      newGeom.set(n.id, {
        x: nx,
        y: ny,
        w: og.w,
        h: og.h,
        cx: nx + og.w / 2,
        cy: ny + og.h / 2,
      });
      return { ...n, x: nx, y: ny };
    });

    const adjustWaypointForNode = (
      ptOld: DiagramPoint,
      nodeId: string
    ): DiagramPoint => {
      const og = oldGeom.get(nodeId);
      const ng = newGeom.get(nodeId);
      if (!og || !ng) {
        return { x: scaleX(ptOld.x), y: scaleY(ptOld.y) };
      }
      const dx = ptOld.x - og.cx;
      const dy = ptOld.y - og.cy;
      if (Math.abs(dx) <= og.w / 2 + 10 && Math.abs(dy) <= og.h / 2 + 10) {
        return {
          x: Math.round(ng.cx + dx * (og.w > 0 ? ng.w / og.w : 1)),
          y: Math.round(ng.cy + dy * (og.h > 0 ? ng.h / og.h : 1)),
        };
      }
      return { x: scaleX(ptOld.x), y: scaleY(ptOld.y) };
    };

    const nextPools = (process.pools || []).map((pool) =>
      scopePoolIds.has(pool.id)
        ? {
            ...pool,
            x: scaleX(pool.x),
            y: scaleY(pool.y),
            width: Math.max(220, Math.round(pool.width * factor)),
            height: Math.max(110, Math.round(pool.height * factor)),
            lanes: pool.lanes.map((lane) => ({
              ...lane,
              x: scaleX(lane.x),
              y: scaleY(lane.y),
              width: Math.max(180, Math.round(lane.width * factor)),
              height: Math.max(70, Math.round(lane.height * factor)),
            })),
          }
        : pool
    );

    const nextTextAnnotations = (process.textAnnotations || []).map((ann) =>
      scopeAnnIds.has(ann.id)
        ? {
            ...ann,
            x: scaleX(ann.x),
            y: scaleY(ann.y),
            width: clampDim(ann.width * factor, 90, 420),
            height: clampDim(ann.height * factor, 34, 240),
          }
        : ann
    );

    const nextEdges = process.edges.map((edge) => {
      if (!scopeEdgeIds.has(edge.id) || !edge.waypoints || edge.waypoints.length < 2) return edge;
      const pts = edge.waypoints.map((wp, idx) => {
        if (idx === 0) return adjustWaypointForNode(wp, edge.sourceId);
        if (idx === edge.waypoints!.length - 1) {
          return adjustWaypointForNode(wp, edge.targetId);
        }
        return { x: scaleX(wp.x), y: scaleY(wp.y) };
      });
      return { ...edge, waypoints: pts };
    });

    const nextAssociations = (process.associations || []).map((assoc) => {
      if (!scopeAssocIds.has(assoc.id) || !assoc.waypoints || assoc.waypoints.length < 2) return assoc;
      const pts = assoc.waypoints.map((wp, idx) => {
        if (idx === 0) return adjustWaypointForNode(wp, assoc.sourceId);
        if (idx === assoc.waypoints!.length - 1) {
          return adjustWaypointForNode(wp, assoc.targetId);
        }
        return { x: scaleX(wp.x), y: scaleY(wp.y) };
      });
      return { ...assoc, waypoints: pts };
    });

    onChangeProcess({
      ...process,
      pools: nextPools,
      nodes: nextNodes,
      textAnnotations: nextTextAnnotations,
      edges: nextEdges,
      associations: nextAssociations,
    });
  };

  const handleReorganiseLayout = () => {
    const nextProc = reorganiseBpmnProcessLayout(
      process,
      activeSubProcessNode?.id || null
    );
    onChangeProcess(nextProc);
  };

  const handleAutoMap = (node: BpmnNode) => {
    const mapped = autoMapBusinessRuleTask(node, dmnModel);
    updateNode(node.id, () => mapped);
  };

  const addTaskMapping = (node: BpmnNode, direction: 'input' | 'output') => {
    const newMap: VariableMapping = {
      id: `mp_${Math.random().toString(36).slice(2, 7)}`,
      localName: direction === 'input' ? 'param' : 'result',
      schemaPath: '',
      expression: '',
      direction,
    };
    updateNode(node.id, (n) =>
      direction === 'input'
        ? { ...n, inputMappings: [...n.inputMappings, newMap] }
        : { ...n, outputMappings: [...n.outputMappings, newMap] }
    );
  };

  const edgeJuelCheck = useMemo(() => {
    if (!selectedEdge || selectedEdge.isDefault || !selectedEdge.conditionExpression) {
      return null;
    }
    return validateJuelExpression(selectedEdge.conditionExpression, schemaVariables, true);
  }, [selectedEdge, schemaVariables]);

  const edgeSuggestionContext = useMemo(() => {
    if (!selectedEdge || selectedEdge.isDefault) return null;
    const upstream = getUpstreamOutputsForEdge(
      selectedEdge,
      process,
      dmnModel,
      schemaVariables
    );
    const juelSuggestions = buildJuelConditionSuggestions(
      selectedEdge,
      upstream.outputs,
      process,
      schemaVariables
    );
    const pickerItems = upstream.outputs.map((o) => ({
      path: o.path,
      badge: o.sourceLabel,
    }));
    return {
      ...upstream,
      juelSuggestions,
      pickerItems,
    };
  }, [selectedEdge, process, dmnModel, schemaVariables]);

  const nodeSuggestionContext = useMemo(() => {
    if (!selectedNode) return null;
    const { suggestedInputs, suggestedOutputs } = getTaskRelatedVariableSuggestions(
      selectedNode,
      process,
      dmnModel,
      schemaVariables
    );
    const mappedInPaths = new Set(selectedNode.inputMappings.map((m) => m.schemaPath));
    const mappedOutPaths = new Set(selectedNode.outputMappings.map((m) => m.schemaPath));
    return {
      suggestedInputs,
      suggestedOutputs,
      unmappedInputs: suggestedInputs.filter((s) => !mappedInPaths.has(s.path)),
      unmappedOutputs: suggestedOutputs.filter((s) => !mappedOutPaths.has(s.path)),
      inputPickerItems: suggestedInputs.map((s) => ({
        path: s.path,
        badge: s.sourceLabel,
      })),
      outputPickerItems: suggestedOutputs.map((s) => ({
        path: s.path,
        badge: s.sourceLabel,
      })),
      productionSuggestedVars: suggestedInputs.map((s) => ({
        path: s.path,
        label: s.variable?.friendlyName || s.path,
        sourceLabel: s.sourceLabel,
      })),
    };
  }, [selectedNode, process, dmnModel, schemaVariables]);

  const nodeDrawingRefs = useMemo(() => {
    if (!selectedNode) return [];
    return getDrawingReferencesForBpmnNode({
      node: selectedNode,
      currentProcess: process,
      allProcesses: allProcesses.length > 0 ? allProcesses : [process],
      dmnModel,
      activeSubProcessId,
    });
  }, [selectedNode, process, allProcesses, dmnModel, activeSubProcessId]);

  const handleOpenDrawingReference = (item: DrawingReferenceItem) => {
    if (item.target.type === 'drd') {
      if (onJumpToDrd) {
        onJumpToDrd(item.target.drdId, item.target.decisionId);
      } else {
        onJumpToDecision(item.target.decisionId);
      }
      return;
    }
    if (item.target.type === 'decisionEditor') {
      onJumpToDecision(item.target.decisionId);
      return;
    }
    if (item.target.type === 'bpmn') {
      if (item.target.processId === process.id) {
        onChangeActiveSubProcessId?.(item.target.subProcessId || null);
        if (item.target.elementId) {
          onSelectElement(item.target.elementId);
        }
      } else {
        onJumpToProcess?.(
          item.target.processId,
          item.target.subProcessId,
          item.target.elementId
        );
      }
    }
  };

  return (
    <div className="flex-1 flex flex-col min-h-0 overflow-hidden bg-slate-50">
      {/* Canvas Action Bar */}
      <div className="px-4 py-2 bg-white border-b border-slate-200 flex flex-wrap items-center justify-between gap-2 shrink-0">
        <div className="flex items-center gap-2 min-w-0">
          <span className="text-xs font-semibold text-slate-800 truncate">
            {activeSubProcessNode ? activeSubProcessNode.name : process.name}
          </span>
          <span className="text-[11px] text-slate-400">
            · Use the left panel to add BPMN objects
          </span>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={handleReorganiseLayout}
            title="Reorganise BPMN layout: place branches & return flows below the main flow, align shapes, minimize crossings & avoid overlaps"
            className="px-2.5 py-1.5 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-blue-50 hover:text-blue-700 border border-slate-200 rounded-md flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
          >
            <LayoutGrid className="w-3.5 h-3.5" />
            <span>Reorganise Layout</span>
          </button>
          <div className="flex items-center border border-slate-200 rounded-md overflow-hidden bg-slate-50">
            <button
              type="button"
              onClick={() => scaleBpmnLayout(1 / 1.16)}
              title="Shrink BPMN rectangles and spacing proportionally"
              className="px-2 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-200 flex items-center gap-1 cursor-pointer whitespace-nowrap"
            >
              <Minimize2 className="w-3.5 h-3.5" />
              <span>Smaller</span>
            </button>
            <button
              type="button"
              onClick={() => scaleBpmnLayout(1.16)}
              title="Enlarge BPMN rectangles and spacing proportionally without overlaps"
              className="px-2 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-200 border-l border-slate-200 flex items-center gap-1 cursor-pointer whitespace-nowrap"
            >
              <Maximize2 className="w-3.5 h-3.5" />
              <span>Larger</span>
            </button>
          </div>
          <button
            type="button"
            onClick={() => {
              setIsConnectMode((prev) => !prev);
              setConnectSourceId(null);
            }}
            className={`px-3 py-1.5 text-xs font-medium rounded-md flex items-center gap-1.5 cursor-pointer whitespace-nowrap ${
              isConnectMode
                ? 'bg-blue-600 text-white'
                : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
            }`}
          >
            <Link2 className="w-3.5 h-3.5" />
            <span>
              {isConnectMode
                ? connectSourceId
                  ? 'Click Target Node...'
                  : 'Click Source Node...'
                : 'Connect Flow'}
            </span>
          </button>
          {selectedElementId && (
            <button
              type="button"
              onClick={deleteSelected}
              className="px-2.5 py-1.5 text-xs font-medium text-red-600 bg-red-50 hover:bg-red-100 rounded-md flex items-center gap-1 cursor-pointer"
            >
              <Trash2 className="w-3.5 h-3.5" />
              <span>Delete</span>
            </button>
          )}
        </div>
      </div>

      {/* Sub-Process Navigation Breadcrumb Bar */}
      {activeSubProcessNode && (
        <div className="px-4 py-1.5 bg-blue-50/80 border-b border-blue-200 flex items-center justify-between gap-2 shrink-0">
          <div className="flex items-center gap-1.5 text-xs text-slate-700 min-w-0 overflow-x-auto">
            <button
              type="button"
              onClick={() =>
                onChangeActiveSubProcessId?.(activeSubProcessNode.parentSubProcessId || null)
              }
              className="px-2 py-1 text-xs font-medium text-blue-700 bg-white border border-blue-200 hover:bg-blue-50 rounded flex items-center gap-1 cursor-pointer shrink-0"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              <span>
                {subProcessBreadcrumbs.length > 1
                  ? `Back to ${subProcessBreadcrumbs[subProcessBreadcrumbs.length - 2].name}`
                  : `Back to ${process.name}`}
              </span>
            </button>
            <div className="flex items-center gap-1 min-w-0 pl-1">
              <button
                type="button"
                onClick={() => onChangeActiveSubProcessId?.(null)}
                className="text-xs font-medium text-slate-600 hover:text-blue-700 hover:underline truncate cursor-pointer"
              >
                {process.name}
              </button>
              {subProcessBreadcrumbs.map((bc, idx) => {
                const isLast = idx === subProcessBreadcrumbs.length - 1;
                return (
                  <span key={bc.id} className="flex items-center gap-1 min-w-0">
                    <ChevronRight className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                    {isLast ? (
                      <span className="font-semibold text-slate-900 truncate">
                        {bc.name}
                      </span>
                    ) : (
                      <button
                        type="button"
                        onClick={() => onChangeActiveSubProcessId?.(bc.id)}
                        className="text-xs font-medium text-slate-600 hover:text-blue-700 hover:underline truncate cursor-pointer"
                      >
                        {bc.name}
                      </button>
                    )}
                  </span>
                );
              })}
            </div>
          </div>
          <span className="text-[11px] font-medium text-blue-700 shrink-0">
            Sub-Process Drawing
          </span>
        </div>
      )}

      {/* Canvas + Inspector */}
      <div className="flex-1 flex min-h-0 overflow-hidden">
        {/* Scrollable SVG BPMN Canvas Wrapper + Pinned Minimap */}
        <div className="flex-1 relative min-h-0 flex overflow-hidden">
          <div
            ref={scrollContainerRef}
            className="flex-1 relative canvas-dot-grid overflow-auto"
            onDragOver={handleCanvasDragOver}
            onDragLeave={(e) => {
              if (
                !e.relatedTarget ||
                !e.currentTarget.contains(e.relatedTarget as Node)
              ) {
                setDropHintLabel(null);
              }
            }}
            onDrop={handleCanvasDrop}
            onClick={() => {
              if (didDragRef.current) {
                didDragRef.current = false;
                return;
              }
              onSelectElement(null);
              setIsConnectMode(false);
              setConnectSourceId(null);
            }}
          >
            {dropHintLabel && (
              <div className="pointer-events-none fixed top-20 left-1/2 -translate-x-1/2 z-30 bg-blue-600 text-white px-3.5 py-1.5 rounded-md shadow-md text-xs font-medium">
                {dropHintLabel}
              </div>
            )}
            {activeSubProcessNode && visibleNodes.length === 0 && (
              <div className="pointer-events-none absolute inset-0 flex items-center justify-center z-10">
                <div className="bg-white/95 border border-slate-200 rounded-lg px-5 py-4 text-center shadow-sm max-w-sm">
                  <p className="text-sm font-semibold text-slate-800">
                    Empty Sub-Process: {activeSubProcessNode.name}
                  </p>
                  <p className="text-xs text-slate-500 mt-1">
                    Add or drag Events, Tasks, or Gateways from the left panel to build the steps inside this sub-process.
                  </p>
                </div>
              </div>
            )}
            <div className="relative" style={{ width: canvasWidth, height: canvasHeight }}>
              <svg
                ref={svgRef}
                width={canvasWidth}
                height={canvasHeight}
                className={`block ${
                  draggingEdgeSeg
                    ? draggingEdgeSeg.orientation === 'horizontal'
                      ? 'cursor-ns-resize'
                      : 'cursor-ew-resize'
                    : ''
                }`}
                onMouseDown={(e) => {
                  didDragRef.current = false;
                  if (e.target === svgRef.current && !isConnectMode) {
                    const rect = svgRef.current.getBoundingClientRect();
                    const sx = e.clientX - rect.left;
                    const sy = e.clientY - rect.top;
                    setMarquee({ startX: sx, startY: sy, curX: sx, curY: sy });
                  }
                }}
                onMouseMove={handleSvgMouseMove}
                onMouseUp={handleSvgMouseUpOrLeave}
                onMouseLeave={handleSvgMouseUpOrLeave}
              >
                <defs>
                  <marker
                    id="bpmn-arrow"
                    viewBox="0 0 10 10"
                    refX="10"
                    refY="5"
                    markerWidth="7"
                    markerHeight="7"
                    orient="auto"
                  >
                    <path d="M 0 0 L 10 5 L 0 10 z" fill="#334155" />
                  </marker>
                  <marker
                    id="bpmn-arrow-active"
                    viewBox="0 0 10 10"
                    refX="10"
                    refY="5"
                    markerWidth="7"
                    markerHeight="7"
                    orient="auto"
                  >
                    <path d="M 0 0 L 10 5 L 0 10 z" fill="#2563eb" />
                  </marker>
                  <marker
                    id="bpmn-arrow-err"
                    viewBox="0 0 10 10"
                    refX="10"
                    refY="5"
                    markerWidth="7"
                    markerHeight="7"
                    orient="auto"
                  >
                    <path d="M 0 0 L 10 5 L 0 10 z" fill="#dc2626" />
                  </marker>
                  <marker
                    id="bpmn-open-arrow"
                    viewBox="0 0 10 10"
                    refX="9"
                    refY="5"
                    markerWidth="6"
                    markerHeight="6"
                    orient="auto"
                  >
                    <path
                      d="M 1 1 L 9 5 L 1 9"
                      fill="none"
                      stroke="#475569"
                      strokeWidth="1.5"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                    />
                  </marker>
                  <marker
                    id="bpmn-msg-arrow"
                    viewBox="0 0 10 10"
                    refX="9"
                    refY="5"
                    markerWidth="6"
                    markerHeight="6"
                    orient="auto"
                  >
                    <path d="M 0 0 L 10 5 L 0 10 z" fill="#ffffff" stroke="#475569" strokeWidth="1.4" />
                  </marker>
                  <marker
                    id="bpmn-msg-start"
                    viewBox="0 0 10 10"
                    refX="5"
                    refY="5"
                    markerWidth="6"
                    markerHeight="6"
                  >
                    <circle cx="5" cy="5" r="3.5" fill="#ffffff" stroke="#475569" strokeWidth="1.5" />
                  </marker>
                </defs>

                {/* Layer 1: Pools & Lanes */}
                {visiblePools.map((pool) => {
                  const poolVertical = pool.isHorizontal === false;
                  const isPoolSel =
                    selectedElementId === pool.id || selectedIds.includes(pool.id);
                  const poolColor = getObjectColorPreset(pool.backgroundColor);
                  const startPoolDrag = (e: React.MouseEvent) => {
                    if (isConnectMode) return;
                    const rect = svgRef.current?.getBoundingClientRect();
                    if (!rect) return;
                    setDraggingPool({
                      poolId: pool.id,
                      offsetX: e.clientX - rect.left - pool.x,
                      offsetY: e.clientY - rect.top - pool.y,
                    });
                  };
                  const resizeHandles: {
                    handle: PoolResizeHandle;
                    cx: number;
                    cy: number;
                    cursor: string;
                  }[] = [
                    { handle: 'nw', cx: pool.x, cy: pool.y, cursor: 'cursor-nwse-resize' },
                    { handle: 'n', cx: pool.x + pool.width / 2, cy: pool.y, cursor: 'cursor-ns-resize' },
                    { handle: 'ne', cx: pool.x + pool.width, cy: pool.y, cursor: 'cursor-nesw-resize' },
                    { handle: 'e', cx: pool.x + pool.width, cy: pool.y + pool.height / 2, cursor: 'cursor-ew-resize' },
                    { handle: 'se', cx: pool.x + pool.width, cy: pool.y + pool.height, cursor: 'cursor-nwse-resize' },
                    { handle: 's', cx: pool.x + pool.width / 2, cy: pool.y + pool.height, cursor: 'cursor-ns-resize' },
                    { handle: 'sw', cx: pool.x, cy: pool.y + pool.height, cursor: 'cursor-nesw-resize' },
                    { handle: 'w', cx: pool.x, cy: pool.y + pool.height / 2, cursor: 'cursor-ew-resize' },
                  ];
                  return (
                    <g key={pool.id}>
                      <rect
                        x={pool.x}
                        y={pool.y}
                        width={pool.width}
                        height={pool.height}
                        fill={poolColor.fill}
                        fillOpacity={0.78}
                        stroke={isPoolSel ? '#2563eb' : '#475569'}
                        strokeWidth={isPoolSel ? 2.5 : 1.75}
                        onMouseDown={startPoolDrag}
                        onClick={(e) => {
                          e.stopPropagation();
                          applyElementClickSelection(pool.id, e);
                        }}
                        className="cursor-move"
                      />
                      {poolVertical ? (
                        <g
                          onMouseDown={startPoolDrag}
                          onClick={(e) => {
                            e.stopPropagation();
                            applyElementClickSelection(pool.id, e);
                          }}
                          className="cursor-move"
                        >
                          <rect
                            x={pool.x}
                            y={pool.y}
                            width={pool.width}
                            height={30}
                            fill={
                              isPoolSel
                                ? '#eff6ff'
                                : pool.backgroundColor && pool.backgroundColor !== 'white'
                                ? poolColor.secondaryFill
                                : '#f1f5f9'
                            }
                            stroke={isPoolSel ? '#2563eb' : '#475569'}
                            strokeWidth={isPoolSel ? 2 : 1.5}
                          />
                          <text
                            x={pool.x + pool.width / 2}
                            y={pool.y + 16}
                            textAnchor="middle"
                            dominantBaseline="middle"
                            className="text-xs font-semibold fill-slate-800"
                          >
                            {pool.name}
                          </text>
                        </g>
                      ) : (
                        <g
                          onMouseDown={startPoolDrag}
                          onClick={(e) => {
                            e.stopPropagation();
                            applyElementClickSelection(pool.id, e);
                          }}
                          className="cursor-move"
                        >
                          <rect
                            x={pool.x}
                            y={pool.y}
                            width={32}
                            height={pool.height}
                            fill={
                              isPoolSel
                                ? '#eff6ff'
                                : pool.backgroundColor && pool.backgroundColor !== 'white'
                                ? poolColor.secondaryFill
                                : '#f1f5f9'
                            }
                            stroke={isPoolSel ? '#2563eb' : '#475569'}
                            strokeWidth={isPoolSel ? 2 : 1.5}
                          />
                          <text
                            x={pool.x + 16}
                            y={pool.y + pool.height / 2}
                            textAnchor="middle"
                            dominantBaseline="middle"
                            transform={`rotate(-90 ${pool.x + 16} ${pool.y + pool.height / 2})`}
                            className="text-xs font-semibold fill-slate-800"
                          >
                            {pool.name}
                          </text>
                        </g>
                      )}

                      {pool.lanes.map((lane) => {
                        const laneVertical =
                          lane.isHorizontal !== undefined ? lane.isHorizontal === false : poolVertical;
                        const isLaneSel = selectedElementId === lane.id;
                        const hasCustomLaneColor = Boolean(
                          lane.backgroundColor && lane.backgroundColor !== 'white'
                        );
                        const laneColor = getObjectColorPreset(
                          lane.backgroundColor,
                          'transparent',
                          '#94a3b8',
                          '#f8fafc'
                        );
                        return (
                          <g
                            key={lane.id}
                            onMouseDown={startPoolDrag}
                            onClick={(e) => {
                              e.stopPropagation();
                              if (didDragRef.current) return;
                              onSelectElement(lane.id);
                            }}
                            className="cursor-move"
                          >
                            <rect
                              x={lane.x}
                              y={lane.y}
                              width={lane.width}
                              height={lane.height}
                              fill={
                                hasCustomLaneColor
                                  ? laneColor.fill
                                  : isLaneSel
                                  ? '#eff6ff'
                                  : 'transparent'
                              }
                              fillOpacity={hasCustomLaneColor ? 0.55 : isLaneSel ? 0.35 : 0}
                              stroke={isLaneSel ? '#2563eb' : '#94a3b8'}
                              strokeWidth={isLaneSel ? 2 : 1}
                            />
                            {laneVertical ? (
                              <>
                                <rect
                                  x={lane.x}
                                  y={lane.y}
                                  width={lane.width}
                                  height={24}
                                  fill={
                                    isLaneSel
                                      ? '#dbeafe'
                                      : hasCustomLaneColor
                                      ? laneColor.secondaryFill
                                      : '#f8fafc'
                                  }
                                  fillOpacity={0.9}
                                  stroke={isLaneSel ? '#2563eb' : '#94a3b8'}
                                  strokeWidth={isLaneSel ? 1.5 : 1}
                                />
                                <text
                                  x={lane.x + lane.width / 2}
                                  y={lane.y + 12}
                                  textAnchor="middle"
                                  dominantBaseline="middle"
                                  className="text-[11px] font-medium fill-slate-700"
                                >
                                  {lane.name}
                                </text>
                              </>
                            ) : (
                              <>
                                <rect
                                  x={lane.x}
                                  y={lane.y}
                                  width={26}
                                  height={lane.height}
                                  fill={
                                    isLaneSel
                                      ? '#dbeafe'
                                      : hasCustomLaneColor
                                      ? laneColor.secondaryFill
                                      : '#f8fafc'
                                  }
                                  fillOpacity={0.9}
                                  stroke={isLaneSel ? '#2563eb' : '#94a3b8'}
                                  strokeWidth={isLaneSel ? 1.5 : 1}
                                />
                                <text
                                  x={lane.x + 13}
                                  y={lane.y + lane.height / 2}
                                  textAnchor="middle"
                                  dominantBaseline="middle"
                                  transform={`rotate(-90 ${lane.x + 13} ${lane.y + lane.height / 2})`}
                                  className="text-[11px] font-medium fill-slate-700"
                                >
                                  {lane.name}
                                </text>
                              </>
                            )}
                          </g>
                        );
                      })}

                      {isPoolSel &&
                        selectedIds.length <= 1 &&
                        resizeHandles.map((rh) => (
                          <rect
                            key={rh.handle}
                            x={rh.cx - 4.5}
                            y={rh.cy - 4.5}
                            width={9}
                            height={9}
                            rx={1.5}
                            fill="#ffffff"
                            stroke="#2563eb"
                            strokeWidth={1.75}
                            className={rh.cursor}
                            onClick={(e) => e.stopPropagation()}
                            onMouseDown={(e) => {
                              e.stopPropagation();
                              const rect = svgRef.current?.getBoundingClientRect();
                              if (!rect) return;
                              setResizingBox({
                                targetKind: 'pool',
                                id: pool.id,
                                handle: rh.handle,
                                startMouseX: e.clientX - rect.left,
                                startMouseY: e.clientY - rect.top,
                                origX: pool.x,
                                origY: pool.y,
                                origW: pool.width,
                                origH: pool.height,
                              });
                            }}
                          />
                        ))}
                    </g>
                  );
                })}

                {/* Layer 2: Expanded & Collapsed SubProcess Containers */}
                {visibleNodes
                  .filter((n) => n.type === 'subProcess')
                  .map((node) => {
                    const box = getNodeBox(node);
                    const isSel =
                      selectedElementId === node.id ||
                      selectedIds.includes(node.id) ||
                      connectSourceId === node.id;
                    const showResize =
                      selectedElementId === node.id &&
                      selectedIds.length <= 1 &&
                      !isConnectMode;
                    const nodeDiags = diagnosticsByTarget.get(node.id) || [];
                    const hasErr = nodeDiags.some((d) => d.severity === 'error');
                    const hasWarn = !hasErr && nodeDiags.some((d) => d.severity === 'warning');
                    const strokeColor = hasErr
                      ? '#dc2626'
                      : isSel
                      ? '#2563eb'
                      : hasWarn
                      ? '#d97706'
                      : '#334155';
                    const isCollapsed = node.isExpanded === false;
                    const lineHeight = 13;
                    const titleCx = box.w / 2;
                    let titleLines: string[];
                    let titleStartY: number;

                    if (isCollapsed) {
                      const topBound = 10;
                      const bottomBound = Math.max(topBound + lineHeight, box.h - 22);
                      const maxLines = Math.max(
                        1,
                        Math.floor((bottomBound - topBound) / lineHeight)
                      );
                      titleLines = wrapSvgTextLines(
                        node.name,
                        Math.max(48, box.w - 20),
                        6.6,
                        maxLines
                      );
                      const midY = (topBound + bottomBound) / 2;
                      const titleBlockOffset =
                        ((Math.max(1, titleLines.length) - 1) * lineHeight - 9) / 2;
                      titleStartY = Math.max(
                        topBound + 8,
                        Math.round(midY - titleBlockOffset)
                      );
                    } else {
                      titleLines = wrapSvgTextLines(
                        node.name,
                        Math.max(60, box.w - 28),
                        6.6,
                        2
                      );
                      titleStartY = 22;
                    }

                    const subResizeHandles: {
                      handle: PoolResizeHandle;
                      cx: number;
                      cy: number;
                      cursor: string;
                    }[] = [
                      { handle: 'nw', cx: 0, cy: 0, cursor: 'cursor-nwse-resize' },
                      { handle: 'n', cx: box.w / 2, cy: 0, cursor: 'cursor-ns-resize' },
                      { handle: 'ne', cx: box.w, cy: 0, cursor: 'cursor-nesw-resize' },
                      { handle: 'e', cx: box.w, cy: box.h / 2, cursor: 'cursor-ew-resize' },
                      { handle: 'se', cx: box.w, cy: box.h, cursor: 'cursor-nwse-resize' },
                      { handle: 's', cx: box.w / 2, cy: box.h, cursor: 'cursor-ns-resize' },
                      { handle: 'sw', cx: 0, cy: box.h, cursor: 'cursor-nesw-resize' },
                      { handle: 'w', cx: 0, cy: box.h / 2, cursor: 'cursor-ew-resize' },
                    ];

                    return (
                      <g
                        key={node.id}
                        transform={`translate(${node.x}, ${node.y})`}
                        onClick={(e) => {
                          e.stopPropagation();
                          handleNodeClick(node, e);
                        }}
                        onDoubleClick={(e) => {
                          e.stopPropagation();
                          onChangeActiveSubProcessId?.(node.id);
                        }}
                        onMouseDown={(e) => {
                          if (isConnectMode) return;
                          const rect = svgRef.current?.getBoundingClientRect();
                          if (!rect) return;
                          const groupIds = new Set<string>(
                            selectedIds.includes(node.id) && selectedIds.length > 1
                              ? selectedIds
                              : [node.id]
                          );
                          for (const n of process.nodes) {
                            if (n.attachedToNodeId && groupIds.has(n.attachedToNodeId)) {
                              groupIds.add(n.id);
                            }
                          }
                          const groupNodeStart: Record<string, { x: number; y: number }> = {};
                          for (const n of process.nodes) {
                            if (groupIds.has(n.id)) groupNodeStart[n.id] = { x: n.x, y: n.y };
                          }
                          const groupAnnStart: Record<string, { x: number; y: number }> = {};
                          for (const a of process.textAnnotations || []) {
                            if (groupIds.has(a.id)) groupAnnStart[a.id] = { x: a.x, y: a.y };
                          }
                          const groupPoolStart: Record<
                            string,
                            { x: number; y: number; lanes: Record<string, { x: number; y: number }> }
                          > = {};
                          for (const p of process.pools || []) {
                            if (groupIds.has(p.id)) {
                              const lanes: Record<string, { x: number; y: number }> = {};
                              for (const l of p.lanes) lanes[l.id] = { x: l.x, y: l.y };
                              groupPoolStart[p.id] = { x: p.x, y: p.y, lanes };
                            }
                          }
                          setDragging({
                            nodeId: node.id,
                            offsetX: e.clientX - rect.left - node.x,
                            offsetY: e.clientY - rect.top - node.y,
                            baseX: node.x,
                            baseY: node.y,
                            w: box.w,
                            h: box.h,
                            groupNodeStart,
                            groupAnnStart,
                            groupPoolStart,
                          });
                        }}
                        className="cursor-pointer"
                      >
                        <rect
                          width={box.w}
                          height={box.h}
                          rx={10}
                          fill={getObjectColorPreset(node.backgroundColor).fill}
                          fillOpacity={0.9}
                          stroke={strokeColor}
                          strokeWidth={isSel ? 2.5 : 1.75}
                        />
                        <text
                          x={titleCx}
                          y={titleStartY}
                          textAnchor="middle"
                          className="text-xs font-semibold fill-slate-800"
                        >
                          {titleLines.map((line, idx) => (
                            <tspan
                              key={idx}
                              x={titleCx}
                              dy={idx === 0 ? 0 : lineHeight}
                            >
                              {line}
                            </tspan>
                          ))}
                        </text>
                        <g
                          transform={`translate(${box.w / 2 - 7}, ${box.h - 17})`}
                          className="cursor-pointer"
                          onMouseDown={(e) => e.stopPropagation()}
                          onClick={(e) => {
                            e.stopPropagation();
                            updateNode(node.id, (n) => ({
                              ...n,
                              isExpanded: n.isExpanded === false,
                            }));
                          }}
                        >
                          <rect x={0} y={0} width={14} height={14} rx={2} fill="#ffffff" stroke="#475569" strokeWidth={1.2} />
                          {isCollapsed && (
                            <line x1={7} y1={3} x2={7} y2={11} stroke="#475569" strokeWidth={1.2} />
                          )}
                          <line x1={3} y1={7} x2={11} y2={7} stroke="#475569" strokeWidth={1.2} />
                        </g>
                        {(hasErr || hasWarn) && (
                          <g transform={`translate(${box.w - 8}, -6)`}>
                            <circle cx={8} cy={8} r={8} fill={hasErr ? '#dc2626' : '#d97706'} />
                            <text
                              x={8}
                              y={11.5}
                              textAnchor="middle"
                              className="text-[10px] font-bold fill-white tabular-nums"
                            >
                              {nodeDiags.length}
                            </text>
                          </g>
                        )}
                        {showResize &&
                          subResizeHandles.map((rh) => (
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
                                setResizingBox({
                                  targetKind: 'node',
                                  id: node.id,
                                  handle: rh.handle,
                                  startMouseX: e.clientX - rect.left,
                                  startMouseY: e.clientY - rect.top,
                                  origX: node.x,
                                  origY: node.y,
                                  origW: box.w,
                                  origH: box.h,
                                });
                              }}
                            />
                          ))}
                      </g>
                    );
                  })}

                {/* Layer 3 moved above shapes so arrows and fitted labels are always visible */}

                {/* Layer 4: Message Flows, Data Associations & Text Associations */}
                {visibleAssociations.map((assoc) => {
                  const getShapeInfo = (
                    refId: string
                  ): { shape: PerimeterShape; center: DiagramPoint; isTextAnn?: boolean } | null => {
                    const n = visibleNodes.find((item) => item.id === refId);
                    if (n) {
                      const b = getNodeBox(n);
                      const kind = getBpmnShapeKind(n.type);
                      return {
                        shape: {
                          x: n.x,
                          y: n.y,
                          w: b.w,
                          h: b.h,
                          shape: kind,
                          cornerRadius: kind === 'rect' ? (n.type === 'subProcess' ? 10 : 8) : undefined,
                        },
                        center: { x: n.x + b.w / 2, y: n.y + b.h / 2 },
                      };
                    }
                    const p = visiblePools.find((item) => item.id === refId);
                    if (p) {
                      return {
                        shape: { x: p.x, y: p.y, w: p.width, h: p.height, shape: 'rect', cornerRadius: 4 },
                        center: { x: p.x + p.width / 2, y: p.y + p.height / 2 },
                      };
                    }
                    const a = visibleTextAnnotations.find((item) => item.id === refId);
                    if (a) {
                      return {
                        shape: { x: a.x, y: a.y, w: a.width, h: a.height, shape: 'rect', cornerRadius: 0 },
                        center: { x: a.x + a.width / 2, y: a.y + a.height / 2 },
                        isTextAnn: true,
                      };
                    }
                    return null;
                  };

                  const srcInfo = getShapeInfo(assoc.sourceId);
                  const tgtInfo = getShapeInfo(assoc.targetId);

                  let pts = assoc.waypoints && assoc.waypoints.length >= 2 ? assoc.waypoints.map((p) => ({ ...p })) : null;
                  if (!pts) {
                    if (!srcInfo || !tgtInfo) return null;
                    const p2Target = srcInfo.isTextAnn
                      ? {
                          x: srcInfo.center.x < tgtInfo.center.x ? srcInfo.shape.x + srcInfo.shape.w : srcInfo.shape.x,
                          y: srcInfo.center.y,
                        }
                      : srcInfo.center;
                    const p1Target = tgtInfo.isTextAnn
                      ? {
                          x: tgtInfo.center.x < srcInfo.center.x ? tgtInfo.shape.x + tgtInfo.shape.w : tgtInfo.shape.x,
                          y: tgtInfo.center.y,
                        }
                      : tgtInfo.center;

                    const p1 = srcInfo.isTextAnn
                      ? p2Target
                      : intersectRayWithShapePerimeter(srcInfo.shape, p1Target);
                    const p2 = tgtInfo.isTextAnn
                      ? p1Target
                      : intersectRayWithShapePerimeter(tgtInfo.shape, p2Target);
                    pts = [p1, p2];
                  } else if (srcInfo && tgtInfo && pts.length >= 2) {
                    const first = pts[0];
                    const last = pts[pts.length - 1];
                    if (
                      !srcInfo.isTextAnn &&
                      Math.hypot(first.x - srcInfo.center.x, first.y - srcInfo.center.y) <= 2
                    ) {
                      pts[0] = intersectRayWithShapePerimeter(srcInfo.shape, pts[1]);
                    }
                    if (
                      !tgtInfo.isTextAnn &&
                      Math.hypot(last.x - tgtInfo.center.x, last.y - tgtInfo.center.y) <= 2
                    ) {
                      pts[pts.length - 1] = intersectRayWithShapePerimeter(
                        tgtInfo.shape,
                        pts[pts.length - 2]
                      );
                    }
                  }

                  const pathD = pts
                    .map((p, idx) => `${idx === 0 ? 'M' : 'L'} ${p.x} ${p.y}`)
                    .join(' ');
                  const isSel = selectedElementId === assoc.id;
                  const isMsg = assoc.kind === 'messageFlow';
                  const isData =
                    assoc.kind === 'dataInputAssociation' ||
                    assoc.kind === 'dataOutputAssociation';
                  const mid = polylineMidpoint(pts);

                  return (
                    <g
                      key={assoc.id}
                      onClick={(e) => {
                        e.stopPropagation();
                        onSelectElement(assoc.id);
                      }}
                      className="cursor-pointer"
                    >
                      <path d={pathD} stroke="transparent" strokeWidth={12} fill="none" />
                      <path
                        d={pathD}
                        fill="none"
                        stroke={isSel ? '#2563eb' : '#475569'}
                        strokeWidth={isSel ? 2.2 : 1.5}
                        strokeDasharray={isMsg ? '6 4' : isData ? '3 3' : '2 3'}
                        markerStart={isMsg ? 'url(#bpmn-msg-start)' : undefined}
                        markerEnd={
                          isMsg
                            ? 'url(#bpmn-msg-arrow)'
                            : isData
                            ? 'url(#bpmn-open-arrow)'
                            : undefined
                        }
                      />
                      {assoc.name && (
                        <g transform={`translate(${mid.x}, ${mid.y - 10})`}>
                          <rect
                            x={-48}
                            y={-9}
                            width={96}
                            height={18}
                            rx={3}
                            fill="#ffffff"
                            stroke="#cbd5e1"
                          />
                          <text x={0} y={3} textAnchor="middle" className="text-[10px] fill-slate-700">
                            {assoc.name.slice(0, 16)}
                          </text>
                        </g>
                      )}
                    </g>
                  );
                })}

                {/* Layer 5: All Other BPMN Nodes (non-boundary first, boundaryEvents on top) */}
                {[...visibleNodes.filter((n) => n.type !== 'subProcess')]
                  .sort((a, b) => {
                    const aB = a.type === 'boundaryEvent' ? 1 : 0;
                    const bB = b.type === 'boundaryEvent' ? 1 : 0;
                    return aB - bB;
                  })
                  .map((node) => {
                    const box = getNodeBox(node);
                    const isSel =
                      selectedElementId === node.id ||
                      selectedIds.includes(node.id) ||
                      connectSourceId === node.id;
                    const showResize =
                      selectedElementId === node.id &&
                      selectedIds.length <= 1 &&
                      isResizableNodeType(node.type) &&
                      !isConnectMode;
                    const nodeDiags = diagnosticsByTarget.get(node.id) || [];
                    const hasErr = nodeDiags.some((d) => d.severity === 'error');
                    const hasWarn = !hasErr && nodeDiags.some((d) => d.severity === 'warning');

                    const strokeColor = hasErr
                      ? '#dc2626'
                      : isSel
                      ? node.type === 'expressionTask'
                        ? '#6d28d9'
                        : '#2563eb'
                      : hasWarn
                      ? '#d97706'
                      : '#0f172a';

                    const cx = box.w / 2;
                    const cy = box.h / 2;
                    const eventRadius = Math.min(box.w, box.h) / 2 - 1;
                    const isDoubleRing =
                      node.type === 'intermediateCatchEvent' ||
                      node.type === 'intermediateThrowEvent' ||
                      node.type === 'boundaryEvent';
                    const isNonInterrupting =
                      (node.type === 'boundaryEvent' || node.type === 'startEvent') &&
                      node.cancelActivity === false;
                    const isFilledEventGlyph =
                      node.type === 'endEvent' || node.type === 'intermediateThrowEvent';

                    const nodeColor = getObjectColorPreset(node.backgroundColor);

                    return (
                      <g
                        key={node.id}
                        transform={`translate(${node.x}, ${node.y})`}
                        onClick={(e) => {
                          e.stopPropagation();
                          handleNodeClick(node, e);
                        }}
                        onMouseDown={(e) => {
                          if (isConnectMode) return;
                          const rect = svgRef.current?.getBoundingClientRect();
                          if (!rect) return;
                          const groupIds = new Set<string>(
                            selectedIds.includes(node.id) && selectedIds.length > 1
                              ? selectedIds
                              : [node.id]
                          );
                          for (const n of process.nodes) {
                            if (n.attachedToNodeId && groupIds.has(n.attachedToNodeId)) {
                              groupIds.add(n.id);
                            }
                          }
                          const groupNodeStart: Record<string, { x: number; y: number }> = {};
                          for (const n of process.nodes) {
                            if (groupIds.has(n.id)) groupNodeStart[n.id] = { x: n.x, y: n.y };
                          }
                          const groupAnnStart: Record<string, { x: number; y: number }> = {};
                          for (const a of process.textAnnotations || []) {
                            if (groupIds.has(a.id)) groupAnnStart[a.id] = { x: a.x, y: a.y };
                          }
                          const groupPoolStart: Record<
                            string,
                            { x: number; y: number; lanes: Record<string, { x: number; y: number }> }
                          > = {};
                          for (const p of process.pools || []) {
                            if (groupIds.has(p.id)) {
                              const lanes: Record<string, { x: number; y: number }> = {};
                              for (const l of p.lanes) lanes[l.id] = { x: l.x, y: l.y };
                              groupPoolStart[p.id] = { x: p.x, y: p.y, lanes };
                            }
                          }
                          setDragging({
                            nodeId: node.id,
                            offsetX: e.clientX - rect.left - node.x,
                            offsetY: e.clientY - rect.top - node.y,
                            baseX: node.x,
                            baseY: node.y,
                            w: box.w,
                            h: box.h,
                            groupNodeStart,
                            groupAnnStart,
                            groupPoolStart,
                          });
                        }}
                        className="cursor-pointer"
                      >
                        {isEventType(node.type) && (
                          <>
                            <circle
                              cx={cx}
                              cy={cy}
                              r={eventRadius}
                              fill={nodeColor.fill}
                              stroke={strokeColor}
                              strokeWidth={
                                node.type === 'endEvent' ? 3.25 : isSel ? 2.5 : 1.75
                              }
                              strokeDasharray={isNonInterrupting ? '4 2.5' : undefined}
                            />
                            {isDoubleRing && (
                              <circle
                                cx={cx}
                                cy={cy}
                                r={Math.max(8, eventRadius - 3.5)}
                                fill="none"
                                stroke={strokeColor}
                                strokeWidth={1.35}
                                strokeDasharray={isNonInterrupting ? '3.5 2' : undefined}
                              />
                            )}
                            {renderEventInnerGlyph(
                              node.eventDefinition,
                              isFilledEventGlyph,
                              cx,
                              cy
                            )}
                            {node.name && (
                              <text
                                x={cx}
                                y={box.h + 15}
                                textAnchor="middle"
                                className="text-[11px] font-medium fill-slate-700"
                              >
                                {wrapSvgTextLines(node.name, 118, 6.1, 2).map((line, idx) => (
                                  <tspan key={idx} x={cx} dy={idx === 0 ? 0 : 12}>
                                    {line}
                                  </tspan>
                                ))}
                              </text>
                            )}
                          </>
                        )}

                        {isGatewayType(node.type) && (
                          <>
                            <polygon
                              points={`${cx},0 ${box.w},${cy} ${cx},${box.h} 0,${cy}`}
                              fill={nodeColor.fill}
                              stroke={strokeColor}
                              strokeWidth={isSel ? 2.5 : 1.75}
                            />
                            {node.type === 'exclusiveGateway' && (
                              <path
                                d={`M ${cx - 8} ${cy - 8} L ${cx + 8} ${cy + 8} M ${cx + 8} ${cy - 8} L ${cx - 8} ${cy + 8}`}
                                fill="none"
                                stroke="#0f172a"
                                strokeWidth={3}
                                strokeLinecap="round"
                              />
                            )}
                            {node.type === 'parallelGateway' && (
                              <path
                                d={`M ${cx - 10} ${cy} L ${cx + 10} ${cy} M ${cx} ${cy - 10} L ${cx} ${cy + 10}`}
                                fill="none"
                                stroke="#0f172a"
                                strokeWidth={3}
                                strokeLinecap="round"
                              />
                            )}
                            {node.type === 'inclusiveGateway' && (
                              <circle
                                cx={cx}
                                cy={cy}
                                r={10}
                                fill="none"
                                stroke="#0f172a"
                                strokeWidth={2.5}
                              />
                            )}
                            {node.type === 'eventBasedGateway' && (
                              <g>
                                <circle
                                  cx={cx}
                                  cy={cy}
                                  r={11}
                                  fill="none"
                                  stroke="#0f172a"
                                  strokeWidth={1.2}
                                />
                                <circle
                                  cx={cx}
                                  cy={cy}
                                  r={8.5}
                                  fill="none"
                                  stroke="#0f172a"
                                  strokeWidth={1.1}
                                />
                                <polygon
                                  points={`${cx},${cy - 5.5} ${cx + 5.5},${cy - 1.5} ${cx + 3.5},${cy + 5} ${cx - 3.5},${cy + 5} ${cx - 5.5},${cy - 1.5}`}
                                  fill="none"
                                  stroke="#0f172a"
                                  strokeWidth={1.2}
                                />
                              </g>
                            )}
                            {node.type === 'complexGateway' && (
                              <g stroke="#0f172a" strokeWidth={2.4} strokeLinecap="round">
                                <line x1={cx - 9.5} y1={cy} x2={cx + 9.5} y2={cy} />
                                <line x1={cx} y1={cy - 9.5} x2={cx} y2={cy + 9.5} />
                                <line x1={cx - 6.7} y1={cy - 6.7} x2={cx + 6.7} y2={cy + 6.7} />
                                <line x1={cx + 6.7} y1={cy - 6.7} x2={cx - 6.7} y2={cy + 6.7} />
                              </g>
                            )}
                            {node.name && (() => {
                              const gwLabel = getGatewayLabelLayout(
                                node,
                                box,
                                visibleEdges,
                                visibleAssociations,
                                visibleNodes
                              );
                              return (
                                <text
                                  x={gwLabel.x}
                                  y={gwLabel.y}
                                  textAnchor={gwLabel.textAnchor}
                                  paintOrder="stroke"
                                  stroke="#ffffff"
                                  strokeWidth={3.5}
                                  strokeLinejoin="round"
                                  className="text-[11px] font-medium fill-slate-700"
                                >
                                  {gwLabel.lines.map((line, idx) => (
                                    <tspan
                                      key={idx}
                                      x={gwLabel.x}
                                      dy={idx === 0 ? 0 : gwLabel.lineHeight}
                                    >
                                      {line}
                                    </tspan>
                                  ))}
                                </text>
                              );
                            })()}
                          </>
                        )}

                        {node.type === 'dataObjectReference' && (
                          <>
                            <path
                              d={`M 0 0 L ${box.w - 11} 0 L ${box.w} 11 L ${box.w} ${box.h} L 0 ${box.h} Z`}
                              fill={nodeColor.fill}
                              stroke={strokeColor}
                              strokeWidth={isSel ? 2.2 : 1.5}
                            />
                            <path
                              d={`M ${box.w - 11} 0 L ${box.w - 11} 11 L ${box.w} 11`}
                              fill={
                                node.backgroundColor && node.backgroundColor !== 'white'
                                  ? nodeColor.secondaryFill
                                  : '#f8fafc'
                              }
                              stroke={strokeColor}
                              strokeWidth={1.25}
                            />
                            <text
                              x={cx}
                              y={box.h + 14}
                              textAnchor="middle"
                              className="text-[11px] font-medium fill-slate-700"
                            >
                              {wrapSvgTextLines(node.name, 118, 6.1, 2).map((line, idx) => (
                                <tspan key={idx} x={cx} dy={idx === 0 ? 0 : 12}>
                                  {line}
                                </tspan>
                              ))}
                            </text>
                          </>
                        )}

                        {node.type === 'dataStoreReference' && (
                          <>
                            <path
                              d={`M 0 9 C 0 2, ${box.w} 2, ${box.w} 9 L ${box.w} ${box.h - 7} C ${box.w} ${box.h}, 0 ${box.h}, 0 ${box.h - 7} Z`}
                              fill={nodeColor.fill}
                              stroke={strokeColor}
                              strokeWidth={isSel ? 2.2 : 1.5}
                            />
                            <ellipse
                              cx={cx}
                              cy={9}
                              rx={cx}
                              ry={6}
                              fill={
                                node.backgroundColor && node.backgroundColor !== 'white'
                                  ? nodeColor.secondaryFill
                                  : '#f8fafc'
                              }
                              stroke={strokeColor}
                              strokeWidth={1.3}
                            />
                            <path
                              d={`M 0 16 C 0 22, ${box.w} 22, ${box.w} 16`}
                              fill="none"
                              stroke={strokeColor}
                              strokeWidth={1.1}
                            />
                            <text
                              x={cx}
                              y={box.h + 15}
                              textAnchor="middle"
                              className="text-[11px] font-medium fill-slate-700"
                            >
                              {wrapSvgTextLines(node.name, 118, 6.1, 2).map((line, idx) => (
                                <tspan key={idx} x={cx} dy={idx === 0 ? 0 : 12}>
                                  {line}
                                </tspan>
                              ))}
                            </text>
                          </>
                        )}

                        {!isEventType(node.type) &&
                          !isGatewayType(node.type) &&
                          !isArtifactType(node.type) &&
                          (() => {
                            const footerY =
                              node.type === 'callActivity' ? box.h - 20 : box.h - 7;
                            const lineHeight = 13;
                            const topBound = 22;
                            const bottomBound = footerY - 10;
                            const availableTitleHeight = Math.max(
                              lineHeight,
                              bottomBound - topBound
                            );
                            const maxTitleLines = Math.max(
                              1,
                              Math.floor(availableTitleHeight / lineHeight)
                            );
                            const titleLines = wrapSvgTextLines(
                              node.name,
                              Math.max(48, box.w - 20),
                              6.6,
                              maxTitleLines
                            );
                            const midY = (topBound + bottomBound) / 2;
                            const titleBlockOffset =
                              ((Math.max(1, titleLines.length) - 1) * lineHeight - 9) / 2;
                            const titleStartY = Math.max(
                              topBound + 8,
                              Math.round(midY - titleBlockOffset)
                            );
                            const compactBadge = box.w < 122;
                            const headerMaxWidth = Math.max(36, box.w - 34);
                            const rawFooterText =
                              node.type === 'businessRuleTask' ||
                              node.type === 'expressionTask'
                                ? node.decisionRef ||
                                  (node.type === 'expressionTask'
                                    ? 'Unlinked FEEL'
                                    : 'Unlinked DMN')
                                : node.type === 'callActivity'
                                ? node.calledElement || 'calledElement?'
                                : node.type === 'scriptTask'
                                ? node.scriptFormat || 'script'
                                : `${node.inputMappings.length} in · ${node.outputMappings.length} out`;
                            const footerText = clampSvgSingleLine(
                              rawFooterText,
                              Math.max(40, box.w - 18),
                              5.7
                            );

                            return (
                              <>
                                <rect
                                  width={box.w}
                                  height={box.h}
                                  rx={8}
                                  fill={nodeColor.fill}
                                  stroke={strokeColor}
                                  strokeWidth={
                                    node.type === 'callActivity'
                                      ? isSel
                                        ? 3.25
                                        : 2.6
                                      : isSel
                                      ? 2.5
                                      : 1.5
                                  }
                                />
                                {node.type === 'businessRuleTask' ||
                                node.type === 'expressionTask' ? (
                                  (() => {
                                    const linkedDec = dmnModel.decisions.find(
                                      (d) =>
                                        d.decisionKey === node.decisionRef ||
                                        d.id === node.decisionRef
                                    );
                                    const isExpr = node.type === 'expressionTask';
                                    const badgeText = clampSvgSingleLine(
                                      isExpr
                                        ? compactBadge
                                          ? 'FEEL EXPR'
                                          : 'EXPRESSION (FEEL)'
                                        : compactBadge
                                        ? 'DMN RULE'
                                        : 'DMN RULE TASK',
                                      headerMaxWidth,
                                      5.8
                                    );
                                    return (
                                      <g
                                        onMouseDown={(e) => {
                                          if (!isConnectMode) e.stopPropagation();
                                        }}
                                        onClick={(e) => {
                                          e.stopPropagation();
                                          if (isConnectMode) {
                                            handleNodeClick(node);
                                            return;
                                          }
                                          if (linkedDec) {
                                            onJumpToDecision(linkedDec.id);
                                          } else {
                                            onSelectElement(node.id);
                                          }
                                        }}
                                        className="cursor-pointer group"
                                      >
                                        <title>
                                          {linkedDec
                                            ? `Open ${isExpr ? 'FEEL Expression' : 'DMN table'}: ${
                                                linkedDec.name
                                              }`
                                            : `Select to link ${
                                                isExpr ? 'a FEEL Expression' : 'a DMN decision table'
                                              }`}
                                        </title>
                                        <rect
                                          x={8}
                                          y={6}
                                          width={Math.max(60, box.w - 16)}
                                          height={16}
                                          rx={3}
                                          fill="transparent"
                                        />
                                        <CanvasDecisionGlyph
                                          isExpression={isExpr}
                                          x={10}
                                          y={8.5}
                                        />
                                        <text
                                          x={28}
                                          y={18}
                                          className={`text-[10px] font-semibold group-hover:underline ${
                                            isExpr ? 'fill-violet-700' : 'fill-blue-600'
                                          }`}
                                        >
                                          {badgeText}
                                        </text>
                                      </g>
                                    );
                                  })()
                                ) : node.type === 'userTask' ? (
                                  <g>
                                    <g transform="translate(10, 8.5)">
                                      <circle
                                        cx={6}
                                        cy={4}
                                        r={2.3}
                                        fill="none"
                                        stroke="#64748b"
                                        strokeWidth={1.25}
                                      />
                                      <path
                                        d="M 1.5 11 C 1.5 8.5 3.5 7.5 6 7.5 C 8.5 7.5 10.5 8.5 10.5 11"
                                        fill="none"
                                        stroke="#64748b"
                                        strokeWidth={1.25}
                                        strokeLinecap="round"
                                      />
                                    </g>
                                    <text
                                      x={26}
                                      y={18}
                                      className="text-[10px] font-semibold fill-slate-500"
                                    >
                                      {clampSvgSingleLine(
                                        compactBadge ? 'USER' : 'USER TASK',
                                        headerMaxWidth,
                                        5.8
                                      )}
                                    </text>
                                  </g>
                                ) : node.type === 'scriptTask' ? (
                                  <g>
                                    <path
                                      d="M 11 8.5 L 19 8.5 C 17 11.5 21 15.5 18 18.5 L 10 18.5 C 13 15.5 9 11.5 11 8.5 Z"
                                      fill="none"
                                      stroke="#64748b"
                                      strokeWidth={1.25}
                                    />
                                    <text
                                      x={26}
                                      y={18}
                                      className="text-[10px] font-semibold fill-slate-500"
                                    >
                                      {clampSvgSingleLine(
                                        compactBadge ? 'SCRIPT' : 'SCRIPT TASK',
                                        headerMaxWidth,
                                        5.8
                                      )}
                                    </text>
                                  </g>
                                ) : node.type === 'sendTask' ? (
                                  <g>
                                    <rect x={10} y={9.5} width={12} height={8} rx={1} fill="#475569" />
                                    <path
                                      d="M 10.5 10 L 16 14 L 21.5 10"
                                      fill="none"
                                      stroke="#ffffff"
                                      strokeWidth={1.1}
                                    />
                                    <text
                                      x={26}
                                      y={18}
                                      className="text-[10px] font-semibold fill-slate-500"
                                    >
                                      {clampSvgSingleLine(
                                        compactBadge ? 'SEND' : 'SEND TASK',
                                        headerMaxWidth,
                                        5.8
                                      )}
                                    </text>
                                  </g>
                                ) : node.type === 'receiveTask' ? (
                                  <g>
                                    <rect
                                      x={10}
                                      y={9.5}
                                      width={12}
                                      height={8}
                                      rx={1}
                                      fill="none"
                                      stroke="#475569"
                                      strokeWidth={1.2}
                                    />
                                    <path
                                      d="M 10.5 10 L 16 14 L 21.5 10"
                                      fill="none"
                                      stroke="#475569"
                                      strokeWidth={1.1}
                                    />
                                    <text
                                      x={26}
                                      y={18}
                                      className="text-[10px] font-semibold fill-slate-500"
                                    >
                                      {clampSvgSingleLine(
                                        compactBadge ? 'RECEIVE' : 'RECEIVE TASK',
                                        headerMaxWidth,
                                        5.8
                                      )}
                                    </text>
                                  </g>
                                ) : node.type === 'manualTask' ? (
                                  <g>
                                    <path
                                      d="M 11 17.5 L 11 11.5 C 11 10.5 12.5 10.5 12.5 11.5 L 12.5 13.5 L 13 10 C 13 9 14.5 9 14.5 10 L 14.5 13.5 L 15 10 C 15 9 16.5 9 16.5 10 L 16.5 13.5 L 17.5 11 C 17.5 10 19 10.5 18.5 11.5 L 18 17.5 Z"
                                      fill="none"
                                      stroke="#64748b"
                                      strokeWidth={1.15}
                                    />
                                    <text
                                      x={25}
                                      y={18}
                                      className="text-[10px] font-semibold fill-slate-500"
                                    >
                                      {clampSvgSingleLine(
                                        compactBadge ? 'MANUAL' : 'MANUAL TASK',
                                        headerMaxWidth,
                                        5.8
                                      )}
                                    </text>
                                  </g>
                                ) : node.type === 'callActivity' ? (
                                  <g>
                                    <text
                                      x={10}
                                      y={18}
                                      className="text-[10px] font-semibold fill-slate-600"
                                    >
                                      {clampSvgSingleLine(
                                        compactBadge ? 'CALL' : 'CALL ACTIVITY',
                                        Math.max(40, box.w - 20),
                                        5.8
                                      )}
                                    </text>
                                    <g transform={`translate(${box.w / 2 - 6}, ${box.h - 15})`}>
                                      <rect
                                        x={0}
                                        y={0}
                                        width={12}
                                        height={12}
                                        rx={1.5}
                                        fill="none"
                                        stroke="#334155"
                                        strokeWidth={1.2}
                                      />
                                      <line x1={6} y1={3} x2={6} y2={9} stroke="#334155" strokeWidth={1.2} />
                                      <line x1={3} y1={6} x2={9} y2={6} stroke="#334155" strokeWidth={1.2} />
                                    </g>
                                  </g>
                                ) : node.type === 'task' ? (
                                  <text
                                    x={10}
                                    y={18}
                                    className="text-[10px] font-semibold fill-slate-500"
                                  >
                                    TASK
                                  </text>
                                ) : (
                                  <g>
                                    <g transform="translate(10, 8.5) scale(0.5)">
                                      <circle
                                        cx={12}
                                        cy={12}
                                        r={3.2}
                                        fill="none"
                                        stroke="#64748b"
                                        strokeWidth={2.2}
                                      />
                                      <path
                                        d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9c.26.604.852.997 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"
                                        fill="none"
                                        stroke="#64748b"
                                        strokeWidth={2.2}
                                        strokeLinecap="round"
                                        strokeLinejoin="round"
                                      />
                                    </g>
                                    <text
                                      x={26}
                                      y={18}
                                      className="text-[10px] font-semibold fill-slate-500"
                                    >
                                      {clampSvgSingleLine(
                                        compactBadge ? 'SERVICE' : 'SERVICE TASK',
                                        headerMaxWidth,
                                        5.8
                                      )}
                                    </text>
                                  </g>
                                )}
                                <text
                                  x={cx}
                                  y={titleStartY}
                                  textAnchor="middle"
                                  className="text-xs font-semibold fill-slate-900"
                                >
                                  {titleLines.map((line, idx) => (
                                    <tspan key={idx} x={cx} dy={idx === 0 ? 0 : lineHeight}>
                                      {line}
                                    </tspan>
                                  ))}
                                </text>
                                <text x={10} y={footerY} className="text-[10px] font-mono fill-slate-500">
                                  {footerText}
                                </text>
                              </>
                            );
                          })()}

                        {(hasErr || hasWarn) && (
                          <g transform={`translate(${box.w - 8}, -6)`}>
                            <circle cx={8} cy={8} r={8} fill={hasErr ? '#dc2626' : '#d97706'} />
                            <text
                              x={8}
                              y={11.5}
                              textAnchor="middle"
                              className="text-[10px] font-bold fill-white tabular-nums"
                            >
                              {nodeDiags.length}
                            </text>
                          </g>
                        )}
                        {showResize &&
                          (
                            [
                              { handle: 'nw', cx: 0, cy: 0, cursor: 'cursor-nwse-resize' },
                              { handle: 'n', cx: box.w / 2, cy: 0, cursor: 'cursor-ns-resize' },
                              { handle: 'ne', cx: box.w, cy: 0, cursor: 'cursor-nesw-resize' },
                              { handle: 'e', cx: box.w, cy: box.h / 2, cursor: 'cursor-ew-resize' },
                              { handle: 'se', cx: box.w, cy: box.h, cursor: 'cursor-nwse-resize' },
                              { handle: 's', cx: box.w / 2, cy: box.h, cursor: 'cursor-ns-resize' },
                              { handle: 'sw', cx: 0, cy: box.h, cursor: 'cursor-nesw-resize' },
                              { handle: 'w', cx: 0, cy: box.h / 2, cursor: 'cursor-ew-resize' },
                            ] as {
                              handle: PoolResizeHandle;
                              cx: number;
                              cy: number;
                              cursor: string;
                            }[]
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
                                setResizingBox({
                                  targetKind: 'node',
                                  id: node.id,
                                  handle: rh.handle,
                                  startMouseX: e.clientX - rect.left,
                                  startMouseY: e.clientY - rect.top,
                                  origX: node.x,
                                  origY: node.y,
                                  origW: box.w,
                                  origH: box.h,
                                });
                              }}
                            />
                          ))}
                      </g>
                    );
                  })}

                {/* Layer 5b: Orthogonal Rounded Sequence Flows with Draggable Segments */}
                {visibleEdges.map((edge) => {
                  const src = visibleNodes.find((n) => n.id === edge.sourceId);
                  const tgt = visibleNodes.find((n) => n.id === edge.targetId);
                  if (!src || !tgt) return null;

                  const sBox = getNodeBox(src);
                  const tBox = getNodeBox(tgt);
                  const srcRect: NodeRect = {
                    x: src.x,
                    y: src.y,
                    w: sBox.w,
                    h: sBox.h,
                    isGateway: isGatewayType(src.type),
                    shape: getBpmnShapeKind(src.type),
                  };
                  const tgtRect: NodeRect = {
                    x: tgt.x,
                    y: tgt.y,
                    w: tBox.w,
                    h: tBox.h,
                    isGateway: isGatewayType(tgt.type),
                    shape: getBpmnShapeKind(tgt.type),
                  };

                  const pts = getEdgeOrthogonalPoints(edge.waypoints, srcRect, tgtRect);
                  if (pts.length < 2) return null;

                  const pathD = buildRoundedOrthogonalPath(pts, 10);
                  const segments = getEdgeSegments(pts);
                  const startPt = pts[0];
                  const secondPt = pts[1];

                  const isSel = selectedElementId === edge.id;
                  const edgeErrors = (diagnosticsByTarget.get(edge.id) || []).filter(
                    (d) => d.severity === 'error'
                  );
                  const hasErr = edgeErrors.length > 0;

                  // Default flow diagonal tick near source
                  const dx = secondPt.x - startPt.x;
                  const dy = secondPt.y - startPt.y;
                  const len = Math.hypot(dx, dy) || 1;
                  const ux = dx / len;
                  const uy = dy / len;
                  const slashCx = startPt.x + ux * 12;
                  const slashCy = startPt.y + uy * 12;

                  const rawLabel = (
                    edge.name ||
                    (edge.isDefault ? 'Default' : edge.conditionExpression || '')
                  ).trim();
                  const labelLayout = rawLabel ? computeEdgeLabelLayout(rawLabel, pts) : null;

                  const startSegDrag = (
                    e: React.MouseEvent,
                    segIdx: number,
                    orientation: 'horizontal' | 'vertical'
                  ) => {
                    e.stopPropagation();
                    if (!svgRef.current) return;
                    didDragRef.current = false;
                    const rect = svgRef.current.getBoundingClientRect();
                    const mouseX = e.clientX - rect.left;
                    const mouseY = e.clientY - rect.top;
                    const segStart = pts[segIdx];
                    const offset =
                      orientation === 'horizontal' ? mouseY - segStart.y : mouseX - segStart.x;
                    onSelectElement(edge.id);
                    setDraggingEdgeSeg({
                      edgeId: edge.id,
                      segIdx,
                      orientation,
                      offset,
                      basePts: pts.map((p) => ({ ...p })),
                      srcRect,
                      tgtRect,
                    });
                  };

                  // Find segment nearest label midpoint so dragging the label also drags that segment
                  const labelSeg =
                    segments.find((s) => {
                      const mid = findPolylineMidpointWithSegment(pts).point;
                      if (s.orientation === 'horizontal') {
                        return (
                          Math.abs(s.p1.y - mid.y) <= 2 &&
                          mid.x >= Math.min(s.p1.x, s.p2.x) - 2 &&
                          mid.x <= Math.max(s.p1.x, s.p2.x) + 2
                        );
                      }
                      return (
                        Math.abs(s.p1.x - mid.x) <= 2 &&
                        mid.y >= Math.min(s.p1.y, s.p2.y) - 2 &&
                        mid.y <= Math.max(s.p1.y, s.p2.y) + 2
                      );
                    }) || segments[0];

                  return (
                    <g
                      key={edge.id}
                      onClick={(e) => {
                        e.stopPropagation();
                        onSelectElement(edge.id);
                      }}
                    >
                      <path
                        d={pathD}
                        stroke={hasErr ? '#dc2626' : isSel ? '#2563eb' : '#475569'}
                        strokeWidth={isSel ? 2.5 : 1.75}
                        fill="none"
                        strokeLinecap="round"
                        strokeLinejoin="round"
                        markerEnd={
                          hasErr
                            ? 'url(#bpmn-arrow-err)'
                            : isSel
                            ? 'url(#bpmn-arrow-active)'
                            : 'url(#bpmn-arrow)'
                        }
                      />

                      {/* Interactive hit targets per orthogonal segment */}
                      {segments.map((seg) => (
                        <line
                          key={`${edge.id}_seg_${seg.index}`}
                          x1={seg.p1.x}
                          y1={seg.p1.y}
                          x2={seg.p2.x}
                          y2={seg.p2.y}
                          stroke="transparent"
                          strokeWidth={14}
                          className={
                            seg.orientation === 'horizontal'
                              ? 'cursor-ns-resize'
                              : 'cursor-ew-resize'
                          }
                          onMouseDown={(e) => startSegDrag(e, seg.index, seg.orientation)}
                        />
                      ))}

                      {/* Drag grip indicators when sequence flow is selected */}
                      {isSel &&
                        segments
                          .filter((seg) => seg.length >= 24)
                          .map((seg) => {
                            const mx = (seg.p1.x + seg.p2.x) / 2;
                            const my = (seg.p1.y + seg.p2.y) / 2;
                            return seg.orientation === 'horizontal' ? (
                              <rect
                                key={`${edge.id}_grip_${seg.index}`}
                                x={mx - 8}
                                y={my - 3}
                                width={16}
                                height={6}
                                rx={3}
                                fill="#2563eb"
                                stroke="#ffffff"
                                strokeWidth={1.2}
                                className="cursor-ns-resize"
                                onMouseDown={(e) => startSegDrag(e, seg.index, 'horizontal')}
                              />
                            ) : (
                              <rect
                                key={`${edge.id}_grip_${seg.index}`}
                                x={mx - 3}
                                y={my - 8}
                                width={6}
                                height={16}
                                rx={3}
                                fill="#2563eb"
                                stroke="#ffffff"
                                strokeWidth={1.2}
                                className="cursor-ew-resize"
                                onMouseDown={(e) => startSegDrag(e, seg.index, 'vertical')}
                              />
                            );
                          })}

                      {edge.isDefault && (
                        <line
                          x1={slashCx - 4 * uy + 3 * ux}
                          y1={slashCy + 4 * ux + 3 * uy}
                          x2={slashCx + 4 * uy - 3 * ux}
                          y2={slashCy - 4 * ux - 3 * uy}
                          stroke={hasErr ? '#dc2626' : isSel ? '#2563eb' : '#475569'}
                          strokeWidth={1.75}
                        />
                      )}

                      {labelLayout && (
                        <g
                          transform={`translate(${labelLayout.x}, ${labelLayout.y})`}
                          className={
                            labelSeg
                              ? labelSeg.orientation === 'horizontal'
                                ? 'cursor-ns-resize'
                                : 'cursor-ew-resize'
                              : 'cursor-pointer'
                          }
                          onMouseDown={(e) => {
                            if (labelSeg) {
                              startSegDrag(e, labelSeg.index, labelSeg.orientation);
                            }
                          }}
                        >
                          <rect
                            x={-labelLayout.boxW / 2}
                            y={-labelLayout.boxH / 2}
                            width={labelLayout.boxW}
                            height={labelLayout.boxH}
                            rx={5}
                            fill="#ffffff"
                            fillOpacity={0.96}
                            stroke={hasErr ? '#dc2626' : isSel ? '#2563eb' : '#cbd5e1'}
                            strokeWidth={isSel ? 1.5 : 1}
                          />
                          <text
                            x={0}
                            y={labelLayout.firstLineY}
                            textAnchor="middle"
                            className={`text-[10px] font-medium ${
                              hasErr ? 'fill-red-600' : 'fill-slate-700'
                            }`}
                          >
                            {labelLayout.lines.map((line, lIdx) => (
                              <tspan
                                key={lIdx}
                                x={0}
                                dy={lIdx === 0 ? 0 : labelLayout.lineHeight}
                              >
                                {line}
                              </tspan>
                            ))}
                          </text>
                        </g>
                      )}
                    </g>
                  );
                })}

                {/* Standalone XML Text Annotations */}
                {visibleTextAnnotations.map((ann) => {
                  const isSel =
                    selectedElementId === ann.id ||
                    selectedIds.includes(ann.id) ||
                    connectSourceId === ann.id;
                  const showResize =
                    selectedElementId === ann.id &&
                    selectedIds.length <= 1 &&
                    !isConnectMode;
                  const annColor = getObjectColorPreset(ann.backgroundColor, '#fffbeb');
                  const maxLines = Math.max(1, Math.floor((ann.height - 12) / 13));
                  const annLines = wrapSvgTextLines(
                    ann.text,
                    Math.max(48, ann.width - 16),
                    6.1,
                    maxLines
                  );
                  return (
                    <g
                      key={ann.id}
                      transform={`translate(${ann.x}, ${ann.y})`}
                      onMouseDown={(e) => {
                        if (isConnectMode) return;
                        const rect = svgRef.current?.getBoundingClientRect();
                        if (!rect) return;
                        const groupIds = new Set<string>(
                          selectedIds.includes(ann.id) && selectedIds.length > 1
                            ? selectedIds
                            : [ann.id]
                        );
                        const groupNodeStart: Record<string, { x: number; y: number }> = {};
                        for (const n of process.nodes) {
                          if (groupIds.has(n.id)) groupNodeStart[n.id] = { x: n.x, y: n.y };
                        }
                        const groupAnnStart: Record<string, { x: number; y: number }> = {};
                        for (const a of process.textAnnotations || []) {
                          if (groupIds.has(a.id)) groupAnnStart[a.id] = { x: a.x, y: a.y };
                        }
                        setDraggingAnnotation({
                          kind: 'textAnnotation',
                          id: ann.id,
                          offsetX: e.clientX - rect.left - ann.x,
                          offsetY: e.clientY - rect.top - ann.y,
                          w: ann.width,
                          h: ann.height,
                          baseX: ann.x,
                          baseY: ann.y,
                          groupNodeStart,
                          groupAnnStart,
                        });
                      }}
                      onClick={(e) => {
                        e.stopPropagation();
                        handleTextAnnotationClick(ann, e);
                      }}
                      className={isConnectMode ? 'cursor-crosshair' : 'cursor-move'}
                    >
                      <rect
                        x={1}
                        y={0}
                        width={ann.width}
                        height={ann.height}
                        fill={
                          ann.backgroundColor && ann.backgroundColor !== 'white'
                            ? annColor.fill
                            : '#fffbeb'
                        }
                        fillOpacity={0.92}
                        stroke={isSel ? '#2563eb' : 'transparent'}
                        strokeWidth={isSel ? 1.5 : 0}
                      />
                      <path
                        d={`M 10 0 L 0 0 L 0 ${ann.height} L 10 ${ann.height}`}
                        fill="none"
                        stroke={isSel ? '#2563eb' : '#475569'}
                        strokeWidth={isSel ? 2 : 1.5}
                      />
                      <text x={8} y={17} className="text-[11px] fill-slate-800">
                        {annLines.map((line, idx) => (
                          <tspan key={idx} x={8} dy={idx === 0 ? 0 : 13}>
                            {line}
                          </tspan>
                        ))}
                      </text>
                      {showResize &&
                        (
                          [
                            { handle: 'nw', cx: 0, cy: 0, cursor: 'cursor-nwse-resize' },
                            { handle: 'n', cx: ann.width / 2, cy: 0, cursor: 'cursor-ns-resize' },
                            { handle: 'ne', cx: ann.width, cy: 0, cursor: 'cursor-nesw-resize' },
                            { handle: 'e', cx: ann.width, cy: ann.height / 2, cursor: 'cursor-ew-resize' },
                            { handle: 'se', cx: ann.width, cy: ann.height, cursor: 'cursor-nwse-resize' },
                            { handle: 's', cx: ann.width / 2, cy: ann.height, cursor: 'cursor-ns-resize' },
                            { handle: 'sw', cx: 0, cy: ann.height, cursor: 'cursor-nesw-resize' },
                            { handle: 'w', cx: 0, cy: ann.height / 2, cursor: 'cursor-ew-resize' },
                          ] as {
                            handle: PoolResizeHandle;
                            cx: number;
                            cy: number;
                            cursor: string;
                          }[]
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
                              setResizingBox({
                                targetKind: 'textAnnotation',
                                id: ann.id,
                                handle: rh.handle,
                                startMouseX: e.clientX - rect.left,
                                startMouseY: e.clientY - rect.top,
                                origX: ann.x,
                                origY: ann.y,
                                origW: ann.width,
                                origH: ann.height,
                              });
                            }}
                          />
                        ))}
                    </g>
                  );
                })}

                {/* Visual Text Annotations on BPMN Canvas */}
                {visibleNodes
                  .filter((n) => Boolean(n.annotation && n.annotation.trim()))
                  .map((node) => {
                    const box = getNodeBox(node);
                    const ax =
                      node.annotationOffsetX !== undefined
                        ? Math.max(12, node.x + node.annotationOffsetX)
                        : node.x + box.w + 26;
                    const ay =
                      node.annotationOffsetY !== undefined
                        ? Math.max(12, node.y + node.annotationOffsetY)
                        : Math.max(12, node.y - 44);
                    const nodeCenterX = node.x + box.w / 2;
                    const nodeCenterY = node.y + box.h / 2;
                    const lineTargetX = ax + 80 < nodeCenterX ? ax + 160 : ax;
                    const lineTargetY = ay + 17;
                    const nodeShapeKind = getBpmnShapeKind(node.type);
                    const nodeBorderPt = intersectRayWithShapePerimeter(
                      {
                        x: node.x,
                        y: node.y,
                        w: box.w,
                        h: box.h,
                        shape: nodeShapeKind,
                        cornerRadius:
                          nodeShapeKind === 'rect'
                            ? node.type === 'subProcess'
                              ? 10
                              : 8
                            : undefined,
                      },
                      { x: lineTargetX, y: lineTargetY }
                    );
                    return (
                      <g
                        key={`ann_${node.id}`}
                        onMouseDown={(e) => {
                          if (isConnectMode) return;
                          const rect = svgRef.current?.getBoundingClientRect();
                          if (!rect) return;
                          setDraggingAnnotation({
                            kind: 'nodeAnnotation',
                            nodeId: node.id,
                            offsetX: e.clientX - rect.left - ax,
                            offsetY: e.clientY - rect.top - ay,
                          });
                        }}
                        onClick={(e) => {
                          e.stopPropagation();
                          if (didDragRef.current) return;
                          onSelectElement(node.id);
                          focusNodeAnnotationField();
                        }}
                        className="cursor-move"
                      >
                        <line
                          x1={nodeBorderPt.x}
                          y1={nodeBorderPt.y}
                          x2={lineTargetX}
                          y2={lineTargetY}
                          stroke="#64748b"
                          strokeWidth={1.25}
                          strokeDasharray="3 3"
                        />
                        <path
                          d={`M ${ax + 8} ${ay} L ${ax} ${ay} L ${ax} ${ay + 34} L ${ax + 8} ${ay + 34}`}
                          fill="none"
                          stroke="#475569"
                          strokeWidth={1.5}
                        />
                        <rect
                          x={ax + 1}
                          y={ay}
                          width={160}
                          height={34}
                          fill="#fffbeb"
                          fillOpacity={0.92}
                        />
                        <text x={ax + 8} y={ay + 21} className="text-[11px] fill-slate-800">
                          {(node.annotation || '').slice(0, 24)}
                          {(node.annotation || '').length > 24 ? '…' : ''}
                        </text>
                      </g>
                    );
                  })}

                {marquee && (
                  <rect
                    x={Math.min(marquee.startX, marquee.curX)}
                    y={Math.min(marquee.startY, marquee.curY)}
                    width={Math.abs(marquee.curX - marquee.startX)}
                    height={Math.abs(marquee.curY - marquee.startY)}
                    fill="#3b82f6"
                    fillOpacity={0.1}
                    stroke="#2563eb"
                    strokeWidth={1.25}
                    strokeDasharray="4 3"
                    pointerEvents="none"
                  />
                )}
              </svg>

              {/* Floating Context Menu next to Selected Symbol */}
              {selectedNode &&
                (() => {
                  const box = getNodeBox(selectedNode);
                  const menuLeft = selectedNode.x + box.w + 10;
                  const menuTop = Math.max(8, selectedNode.y);
                  const isConnectingFromHere =
                    isConnectMode && connectSourceId === selectedNode.id;
                  const calledProc =
                    selectedNode.type === 'callActivity'
                      ? allProcesses.find((p) => p.processKey === selectedNode.calledElement)
                      : undefined;
                  return (
                    <div
                      style={{ left: menuLeft, top: menuTop }}
                      onClick={(e) => e.stopPropagation()}
                      className="absolute z-20 flex flex-col gap-1.5"
                    >
                      <div className="flex items-center gap-1 bg-white border border-slate-200 rounded-md shadow-md p-1">
                        {selectedNode.type === 'subProcess' && onChangeActiveSubProcessId && (
                          <button
                            type="button"
                            title="Open sub-process drawing"
                            aria-label="Open sub-process drawing"
                            onClick={() => onChangeActiveSubProcessId(selectedNode.id)}
                            className="p-1.5 rounded text-blue-700 bg-blue-50 hover:bg-blue-100 transition-colors cursor-pointer"
                          >
                            <FolderOpen className="w-3.5 h-3.5" />
                          </button>
                        )}
                        {selectedNode.type === 'callActivity' && onJumpToProcess && (
                          <button
                            type="button"
                            disabled={!calledProc}
                            title={
                              calledProc
                                ? `Open called process: ${calledProc.name}`
                                : 'Link a called process first'
                            }
                            aria-label="Open called process"
                            onClick={() => calledProc && onJumpToProcess(calledProc.id)}
                            className="p-1.5 rounded text-blue-700 bg-blue-50 hover:bg-blue-100 disabled:opacity-40 disabled:cursor-not-allowed transition-colors cursor-pointer"
                          >
                            <FolderOpen className="w-3.5 h-3.5" />
                          </button>
                        )}
                        <button
                          type="button"
                          title="Connect to another symbol"
                          aria-label="Connect to another symbol"
                          onClick={() => {
                            if (isConnectingFromHere) {
                              setIsConnectMode(false);
                              setConnectSourceId(null);
                            } else {
                              setIsConnectMode(true);
                              setConnectSourceId(selectedNode.id);
                            }
                          }}
                          className={`p-1.5 rounded transition-colors cursor-pointer ${
                            isConnectingFromHere
                              ? 'bg-blue-600 text-white'
                              : 'text-slate-700 hover:bg-slate-100 hover:text-blue-600'
                          }`}
                        >
                          <ArrowRight className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          title="Edit annotation in properties panel"
                          aria-label="Edit annotation in properties panel"
                          onClick={focusNodeAnnotationField}
                          className={`p-1.5 rounded transition-colors cursor-pointer ${
                            selectedNode.annotation
                              ? 'bg-amber-50 text-amber-700 hover:bg-amber-100'
                              : 'text-slate-700 hover:bg-slate-100 hover:text-slate-900'
                          }`}
                        >
                          <MessageSquarePlus className="w-3.5 h-3.5" />
                        </button>
                        <ObjectColorPickerButton
                          value={selectedNode.backgroundColor}
                          onChange={(color: ObjectBackgroundColor) =>
                            updateNode(selectedNode.id, (n) => ({
                              ...n,
                              backgroundColor: color,
                            }))
                          }
                        />
                        <button
                          type="button"
                          title="Delete symbol"
                          aria-label="Delete symbol"
                          onClick={deleteSelected}
                          className="p-1.5 rounded text-slate-700 hover:bg-red-50 hover:text-red-600 transition-colors cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                  );
                })()}

              {/* Floating Mini Menu next to Selected Connection */}
              {selectedEdge &&
                (() => {
                  const src = visibleNodes.find((n) => n.id === selectedEdge.sourceId);
                  const tgt = visibleNodes.find((n) => n.id === selectedEdge.targetId);
                  if (!src || !tgt) return null;
                  const sBox = getNodeBox(src);
                  const tBox = getNodeBox(tgt);
                  const pts = getEdgeOrthogonalPoints(
                    selectedEdge.waypoints,
                    {
                      x: src.x,
                      y: src.y,
                      w: sBox.w,
                      h: sBox.h,
                      isGateway: isGatewayType(src.type),
                      shape: getBpmnShapeKind(src.type),
                    },
                    {
                      x: tgt.x,
                      y: tgt.y,
                      w: tBox.w,
                      h: tBox.h,
                      isGateway: isGatewayType(tgt.type),
                      shape: getBpmnShapeKind(tgt.type),
                    }
                  );
                  const mid = findPolylineMidpointWithSegment(pts).point;
                  const rawLabel = (
                    selectedEdge.name ||
                    (selectedEdge.isDefault
                      ? 'Default'
                      : selectedEdge.conditionExpression || '')
                  ).trim();
                  const labelLayout = rawLabel ? computeEdgeLabelLayout(rawLabel, pts) : null;
                  const menuX = labelLayout
                    ? labelLayout.x + labelLayout.boxW / 2 + 10
                    : mid.x + 12;
                  const menuY = Math.max(8, (labelLayout ? labelLayout.y : mid.y) - 16);
                  return (
                    <div
                      style={{ left: menuX, top: menuY }}
                      onClick={(e) => e.stopPropagation()}
                      className="absolute z-20 flex items-center gap-1 bg-white border border-slate-200 rounded-md shadow-md p-1"
                    >
                      <button
                        type="button"
                        title="Delete connection"
                        aria-label="Delete connection"
                        onClick={deleteSelected}
                        className="p-1.5 rounded text-slate-700 hover:bg-red-50 hover:text-red-600 transition-colors cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  );
                })()}

              {/* Floating Mini Menu next to Selected Pool */}
              {selectedPool && (
                <div
                  style={{
                    left: selectedPool.x + selectedPool.width + 10,
                    top: Math.max(8, selectedPool.y),
                  }}
                  onClick={(e) => e.stopPropagation()}
                  className="absolute z-20 flex items-center gap-1 bg-white border border-slate-200 rounded-md shadow-md p-1"
                >
                  <button
                    type="button"
                    title="Add swimlane to pool"
                    aria-label="Add swimlane to pool"
                    onClick={() => addLaneToPool(selectedPool)}
                    className="px-2 py-1 rounded text-[11px] font-medium text-slate-700 hover:bg-slate-100 hover:text-blue-700 transition-colors flex items-center gap-1 cursor-pointer whitespace-nowrap"
                  >
                    <Plus className="w-3 h-3" />
                    <span>Lane</span>
                  </button>
                  <ObjectColorPickerButton
                    value={selectedPool.backgroundColor}
                    onChange={(color: ObjectBackgroundColor) =>
                      updatePool(selectedPool.id, (p) => ({
                        ...p,
                        backgroundColor: color,
                      }))
                    }
                  />
                  <button
                    type="button"
                    title="Delete pool"
                    aria-label="Delete pool"
                    onClick={deleteSelected}
                    className="p-1.5 rounded text-slate-700 hover:bg-red-50 hover:text-red-600 transition-colors cursor-pointer"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              )}

              {/* Floating Mini Menu next to Selected Lane */}
              {selectedLaneInfo && (
                <div
                  style={{
                    left: selectedLaneInfo.lane.x + selectedLaneInfo.lane.width + 10,
                    top: Math.max(8, selectedLaneInfo.lane.y),
                  }}
                  onClick={(e) => e.stopPropagation()}
                  className="absolute z-20 flex items-center gap-1 bg-white border border-slate-200 rounded-md shadow-md p-1"
                >
                  <ObjectColorPickerButton
                    value={selectedLaneInfo.lane.backgroundColor}
                    onChange={(color: ObjectBackgroundColor) =>
                      updatePool(selectedLaneInfo.pool.id, (p) => ({
                        ...p,
                        lanes: p.lanes.map((l) =>
                          l.id === selectedLaneInfo.lane.id
                            ? { ...l, backgroundColor: color }
                            : l
                        ),
                      }))
                    }
                  />
                  <button
                    type="button"
                    title="Delete lane"
                    aria-label="Delete lane"
                    onClick={deleteSelected}
                    className="p-1.5 rounded text-slate-700 hover:bg-red-50 hover:text-red-600 transition-colors cursor-pointer"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              )}

              {/* Floating Mini Menu next to Selected Text Annotation */}
              {selectedTextAnnotation &&
                (() => {
                  const isConnectingFromAnn =
                    isConnectMode && connectSourceId === selectedTextAnnotation.id;
                  return (
                    <div
                      style={{
                        left: selectedTextAnnotation.x + selectedTextAnnotation.width + 10,
                        top: Math.max(8, selectedTextAnnotation.y),
                      }}
                      onClick={(e) => e.stopPropagation()}
                      className="absolute z-20 flex items-center gap-1 bg-white border border-slate-200 rounded-md shadow-md p-1"
                    >
                      <button
                        type="button"
                        title="Connect to another element"
                        aria-label="Connect to another element"
                        onClick={() => {
                          if (isConnectingFromAnn) {
                            setIsConnectMode(false);
                            setConnectSourceId(null);
                          } else {
                            setIsConnectMode(true);
                            setConnectSourceId(selectedTextAnnotation.id);
                          }
                        }}
                        className={`p-1.5 rounded transition-colors cursor-pointer ${
                          isConnectingFromAnn
                            ? 'bg-blue-600 text-white'
                            : 'text-slate-700 hover:bg-slate-100 hover:text-blue-600'
                        }`}
                      >
                        <ArrowRight className="w-3.5 h-3.5" />
                      </button>
                      <ObjectColorPickerButton
                        value={selectedTextAnnotation.backgroundColor}
                        onChange={(color: ObjectBackgroundColor) =>
                          onChangeProcess({
                            ...process,
                            textAnnotations: (process.textAnnotations || []).map((a) =>
                              a.id === selectedTextAnnotation.id
                                ? { ...a, backgroundColor: color }
                                : a
                            ),
                          })
                        }
                      />
                      <button
                        type="button"
                        title="Delete text annotation"
                        aria-label="Delete text annotation"
                        onClick={deleteSelected}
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
            containerRef={scrollContainerRef}
            contentWidth={canvasWidth}
            contentHeight={canvasHeight}
            items={minimapItems}
            edges={minimapEdges}
            title="BPMN Map"
          />
        </div>

        <PanelResizeHandle
          onMouseDown={startRightPanelResize}
          onDoubleClick={resetRightPanelWidth}
          isDragging={isRightPanelDragging}
          ariaLabel="Resize BPMN properties panel"
        />

        {/* Right Contextual BPMN Inspector */}
        <aside
          style={{ width: rightPanelWidth }}
          className="bg-white overflow-y-auto shrink-0 p-4 space-y-5 min-w-[260px]"
        >
          {!selectedNode &&
            !selectedEdge &&
            !selectedAssociation &&
            !selectedPool &&
            !selectedLaneInfo &&
            !selectedTextAnnotation &&
            (activeSubProcessNode ? (
              <div className="space-y-4">
                <EditablePanelTitle
                  value={activeSubProcessNode.name}
                  subtitle="Sub-Process Properties"
                  placeholder="Unnamed Sub-Process"
                  ariaLabel="Rename active sub-process"
                  onChange={(nextName) => {
                    const siblingIds = process.nodes
                      .filter((n) => n.id !== activeSubProcessNode.id)
                      .map((n) => n.elementId);
                    updateNode(activeSubProcessNode.id, (n) => ({
                      ...n,
                      name: nextName,
                      ...(!n.elementId.trim()
                        ? {
                            elementId: generatePrefixedId(
                              getBpmnNodeIdPrefix('subProcess'),
                              nextName,
                              siblingIds
                            ),
                          }
                        : {}),
                    }));
                  }}
                />
                {onChangeActiveSubProcessId && (
                  <button
                    type="button"
                    onClick={() =>
                      onChangeActiveSubProcessId(activeSubProcessNode.parentSubProcessId || null)
                    }
                    className="w-full px-3 py-1.5 text-xs font-medium text-blue-700 bg-blue-50 hover:bg-blue-100 border border-blue-200 rounded-md flex items-center justify-center gap-1.5 cursor-pointer"
                  >
                    <ArrowLeft className="w-3.5 h-3.5" />
                    <span>
                      {subProcessBreadcrumbs.length > 1
                        ? `Return to ${subProcessBreadcrumbs[subProcessBreadcrumbs.length - 2].name}`
                        : `Return to ${process.name}`}
                    </span>
                  </button>
                )}
                <ObjectDiagnosticsPanel
                  diagnostics={diagnosticsByTarget.get(activeSubProcessNode.id) || []}
                  onFix={onFixDiagnostic}
                />
                <div>
                  <label className="block text-[11px] font-medium text-slate-700 mb-1">
                    BPMN Element ID
                  </label>
                  <div className="flex items-center gap-1.5">
                    <input
                      type="text"
                      value={activeSubProcessNode.elementId}
                      onFocus={() => {
                        focusBaselineRef.current[`nodeid:${activeSubProcessNode.id}`] =
                          activeSubProcessNode.elementId;
                      }}
                      onChange={(e) =>
                        updateNode(activeSubProcessNode.id, (n) => ({
                          ...n,
                          elementId: e.target.value,
                        }))
                      }
                      onBlur={() => {
                        const baseline =
                          focusBaselineRef.current[`nodeid:${activeSubProcessNode.id}`];
                        delete focusBaselineRef.current[`nodeid:${activeSubProcessNode.id}`];
                        if (
                          baseline &&
                          baseline !== activeSubProcessNode.elementId &&
                          onRequestReferenceCheck
                        ) {
                          onRequestReferenceCheck({
                            kind: 'bpmnElementId',
                            oldValue: baseline,
                            newValue: activeSubProcessNode.elementId,
                            label: activeSubProcessNode.name,
                            onRevert: () =>
                              updateNode(activeSubProcessNode.id, (n) => ({
                                ...n,
                                elementId: baseline,
                              })),
                          });
                        }
                      }}
                      className="flex-1 min-w-0 px-2.5 py-1.5 text-xs font-mono border border-slate-200 rounded-md"
                    />
                    <button
                      type="button"
                      onClick={() => {
                        const oldElId = activeSubProcessNode.elementId;
                        const siblingIds = process.nodes
                          .filter((n) => n.id !== activeSubProcessNode.id)
                          .map((n) => n.elementId);
                        const nextElId = generatePrefixedId(
                          getBpmnNodeIdPrefix('subProcess'),
                          activeSubProcessNode.name || 'subProcess',
                          siblingIds
                        );
                        if (nextElId === oldElId) return;
                        updateNode(activeSubProcessNode.id, (n) => ({
                          ...n,
                          elementId: nextElId,
                        }));
                        if (oldElId && onRequestReferenceCheck) {
                          onRequestReferenceCheck({
                            kind: 'bpmnElementId',
                            oldValue: oldElId,
                            newValue: nextElId,
                            label: activeSubProcessNode.name,
                            onRevert: () =>
                              updateNode(activeSubProcessNode.id, (n) => ({
                                ...n,
                                elementId: oldElId,
                              })),
                          });
                        }
                      }}
                      title="Auto-generate BPMN Element ID"
                      aria-label="Auto-generate BPMN Element ID"
                      className="p-1.5 text-slate-600 hover:text-blue-600 bg-slate-100 hover:bg-blue-50 border border-slate-200 rounded-md cursor-pointer shrink-0"
                    >
                      <Wand2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
                <div>
                  <label className="block text-[11px] font-medium text-slate-700 mb-1">
                    Annotation
                  </label>
                  <textarea
                    rows={2}
                    value={activeSubProcessNode.annotation || ''}
                    onChange={(e) =>
                      updateNode(activeSubProcessNode.id, (n) => ({
                        ...n,
                        annotation: e.target.value,
                      }))
                    }
                    placeholder="Add workflow note for this sub-process..."
                    className="w-full px-2.5 py-1.5 text-xs border border-slate-200 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-600"
                  />
                </div>
                <label className="flex items-center gap-2 text-xs text-slate-700 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={activeSubProcessNode.isExpanded !== false}
                    onChange={(e) =>
                      updateNode(activeSubProcessNode.id, (n) => ({
                        ...n,
                        isExpanded: e.target.checked,
                      }))
                    }
                    className="rounded border-slate-300 text-blue-600"
                  />
                  <span>Expanded container on parent diagram</span>
                </label>
                <div className="grid grid-cols-4 gap-1.5 pt-1">
                  {(['x', 'y', 'width', 'height'] as const).map((coordKey) => {
                    const box = getNodeBox(activeSubProcessNode);
                    const val =
                      coordKey === 'x'
                        ? activeSubProcessNode.x
                        : coordKey === 'y'
                        ? activeSubProcessNode.y
                        : coordKey === 'width'
                        ? box.w
                        : box.h;
                    return (
                      <div key={coordKey}>
                        <label className="block text-[10px] font-medium text-slate-500 uppercase mb-0.5">
                          {coordKey === 'width' ? 'W' : coordKey === 'height' ? 'H' : coordKey}
                        </label>
                        <input
                          type="number"
                          value={Math.round(val)}
                          onChange={(e) => {
                            const num = Number(e.target.value);
                            if (!Number.isFinite(num)) return;
                            updateNode(activeSubProcessNode.id, (n) => ({
                              ...n,
                              [coordKey]: coordKey === 'width' || coordKey === 'height'
                                ? Math.max(40, Math.round(num))
                                : Math.max(20, Math.round(num)),
                            }));
                          }}
                          className="w-full px-1.5 py-1 text-[11px] font-mono border border-slate-200 rounded"
                        />
                      </div>
                    );
                  })}
                </div>
                <p className="text-xs text-slate-500 leading-relaxed">
                  Viewing separate drawing for sub-process ({visibleNodes.length}{' '}
                  {visibleNodes.length === 1 ? 'element' : 'elements'}). Select any inner step or sequence flow to configure its properties.
                </p>
              </div>
            ) : (
            <div className="space-y-4">
              <EditablePanelTitle
                value={process.name}
                subtitle="Process Properties"
                placeholder="Unnamed Process"
                ariaLabel="Rename process"
                onChange={(nextName) => {
                  const extraPatch = !process.processKey.trim()
                    ? { processKey: generatePrefixedId('Process', nextName) }
                    : undefined;
                  if (onRenameLinkedProcess) {
                    onRenameLinkedProcess(process.id, nextName, extraPatch);
                  } else {
                    onChangeProcess({
                      ...process,
                      name: nextName,
                      ...(extraPatch || {}),
                    });
                  }
                }}
              />
              <div>
                <label className="block text-[11px] font-medium text-slate-700 mb-1">
                  Process ID
                </label>
                <div className="flex items-center gap-1.5">
                  <input
                    type="text"
                    value={process.processKey}
                    onFocus={() => {
                      focusBaselineRef.current[`prockey:${process.id}`] =
                        process.processKey;
                    }}
                    onChange={(e) =>
                      onChangeProcess({ ...process, processKey: e.target.value })
                    }
                    onBlur={() => {
                      const baseline =
                        focusBaselineRef.current[`prockey:${process.id}`];
                      delete focusBaselineRef.current[`prockey:${process.id}`];
                      if (
                        baseline &&
                        baseline !== process.processKey &&
                        onRequestReferenceCheck
                      ) {
                        onRequestReferenceCheck({
                          kind: 'processKey',
                          oldValue: baseline,
                          newValue: process.processKey,
                          label: process.name,
                          onRevert: () =>
                            onChangeProcess({ ...process, processKey: baseline }),
                        });
                      }
                    }}
                    placeholder="Auto-generated from name when empty"
                    className="flex-1 min-w-0 px-2.5 py-1.5 text-xs font-mono border border-slate-200 rounded-md"
                  />
                  <button
                    type="button"
                    onClick={() => {
                      const oldKey = process.processKey;
                      const nextKey = generatePrefixedId(
                        'Process',
                        process.name || 'Process'
                      );
                      if (nextKey === oldKey) return;
                      onChangeProcess({
                        ...process,
                        processKey: nextKey,
                      });
                      if (oldKey && onRequestReferenceCheck) {
                        onRequestReferenceCheck({
                          kind: 'processKey',
                          oldValue: oldKey,
                          newValue: nextKey,
                          label: process.name,
                          onRevert: () =>
                            onChangeProcess({ ...process, processKey: oldKey }),
                        });
                      }
                    }}
                    title="Auto-generate Process ID"
                    aria-label="Auto-generate Process ID"
                    className="p-1.5 text-slate-600 hover:text-blue-600 bg-slate-100 hover:bg-blue-50 border border-slate-200 rounded-md cursor-pointer shrink-0"
                  >
                    <Wand2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
              <ProcessProductionSection
                process={process}
                engineProfile={engineProfile}
                onChangeProcess={onChangeProcess}
              />
              <ObjectDiagnosticsPanel
                diagnostics={diagnosticsByTarget.get(process.id) || []}
                onFix={onFixDiagnostic}
              />
            </div>
          ))}

          {selectedNode && (
            <div className="space-y-4">
              <div className="flex items-start gap-2">
                <div className="min-w-0 flex-1">
                  <EditablePanelTitle
                    value={selectedNode.name}
                    placeholder="Unnamed Element"
                    subtitle={
                      selectedNode.type === 'expressionTask'
                        ? 'Expression Task (FEEL)'
                        : selectedNode.type === 'subProcess'
                        ? 'Sub-Process'
                        : selectedNode.type === 'callActivity'
                        ? 'Call Activity'
                        : selectedNode.type
                    }
                    ariaLabel="Rename BPMN element"
                    rightSlot={
                      selectedNode.type === 'businessRuleTask' ? (
                        <DmnTableIcon size={14} />
                      ) : selectedNode.type === 'expressionTask' ? (
                        <ExpressionBracesIcon size={14} />
                      ) : undefined
                    }
                    onChange={(nextName) => {
                      const siblingIds = process.nodes
                        .filter((n) => n.id !== selectedNode.id)
                        .map((n) => n.elementId);
                      const nextElId = !selectedNode.elementId.trim()
                        ? generatePrefixedId(
                            getBpmnNodeIdPrefix(selectedNode.type),
                            nextName,
                            siblingIds
                          )
                        : undefined;
                      if (
                        (selectedNode.type === 'businessRuleTask' ||
                          selectedNode.type === 'expressionTask') &&
                        selectedNode.decisionRef &&
                        onRenameLinkedDecision
                      ) {
                        onRenameLinkedDecision(selectedNode.decisionRef, nextName);
                        if (nextElId) {
                          updateNode(selectedNode.id, (n) => ({
                            ...n,
                            name: nextName,
                            elementId: nextElId,
                          }));
                        }
                        return;
                      }
                      if (
                        selectedNode.type === 'callActivity' &&
                        selectedNode.calledElement &&
                        onRenameLinkedProcess
                      ) {
                        onRenameLinkedProcess(selectedNode.calledElement, nextName);
                        if (nextElId) {
                          updateNode(selectedNode.id, (n) => ({
                            ...n,
                            name: nextName,
                            elementId: nextElId,
                          }));
                        }
                        return;
                      }
                      updateNode(selectedNode.id, (n) => ({
                        ...n,
                        name: nextName,
                        ...(nextElId ? { elementId: nextElId } : {}),
                      }));
                    }}
                  />
                </div>
              </div>

              <ObjectDiagnosticsPanel
                diagnostics={diagnosticsByTarget.get(selectedNode.id) || []}
                onFix={(diag) => {
                  if (onFixDiagnostic) {
                    onFixDiagnostic(diag);
                  } else if (diag.fixAction?.kind === 'autoMapBpmn') {
                    handleAutoMap(selectedNode);
                  }
                }}
              />

              <div className="space-y-2.5">
                {isGatewayType(selectedNode.type) && (
                  <div>
                    <label className="block text-[11px] font-medium text-slate-700 mb-1">
                      Gateway Type
                    </label>
                    <select
                      value={selectedNode.type}
                      onChange={(e) => {
                        const nextType = e.target.value as BpmnNodeType;
                        updateNode(selectedNode.id, (n) => ({
                          ...n,
                          type: nextType,
                        }));
                      }}
                      className="w-full px-2.5 py-1.5 text-xs border border-slate-200 rounded-md bg-white"
                    >
                      {GATEWAY_TYPE_OPTIONS.map((opt) => (
                        <option key={opt.value} value={opt.value}>
                          {opt.label}
                        </option>
                      ))}
                    </select>
                  </div>
                )}

                {isEventType(selectedNode.type) && (
                  <div>
                    <label className="block text-[11px] font-medium text-slate-700 mb-1">
                      Event Type
                    </label>
                    <select
                      value={selectedNode.type}
                      onChange={(e) => {
                        const nextType = e.target.value as BpmnEventNodeType;
                        const defBox = defaultBpmnNodeSize(nextType);
                        updateNode(selectedNode.id, (n) => {
                          const allowedDefs =
                            ALLOWED_EVENT_DEFINITIONS_BY_TYPE[nextType];
                          const currentDef = n.eventDefinition || 'none';
                          const nextDef = allowedDefs.includes(currentDef)
                            ? currentDef
                            : getDefaultEventDefinitionForType(nextType);
                          return {
                            ...n,
                            type: nextType,
                            width: defBox.w,
                            height: defBox.h,
                            eventDefinition: nextDef,
                            cancelActivity:
                              nextType === 'boundaryEvent'
                                ? n.cancelActivity ?? true
                                : nextType === 'startEvent' &&
                                  nextDef !== 'none' &&
                                  n.cancelActivity === false
                                ? false
                                : undefined,
                            attachedToNodeId:
                              nextType === 'boundaryEvent'
                                ? n.attachedToNodeId
                                : undefined,
                            attachedToElementId:
                              nextType === 'boundaryEvent'
                                ? n.attachedToElementId
                                : undefined,
                          };
                        });
                      }}
                      className="w-full px-2.5 py-1.5 text-xs border border-slate-200 rounded-md bg-white"
                    >
                      {EVENT_TYPE_OPTIONS.map((opt) => (
                        <option key={opt.value} value={opt.value}>
                          {opt.label}
                        </option>
                      ))}
                    </select>
                  </div>
                )}

                {!isEventType(selectedNode.type) &&
                  !isGatewayType(selectedNode.type) &&
                  !isArtifactType(selectedNode.type) && (
                    <div>
                      <label className="block text-[11px] font-medium text-slate-700 mb-1">
                        Task / Activity Type
                      </label>
                      <select
                        value={selectedNode.type}
                        onChange={(e) => {
                          const nextType = e.target.value as BpmnNodeType;
                          updateNode(selectedNode.id, (n) => {
                            const base: BpmnNode = {
                              ...n,
                              type: nextType,
                              mapDecisionResult:
                                nextType === 'businessRuleTask'
                                  ? n.mapDecisionResult || 'singleResult'
                                  : nextType === 'expressionTask'
                                  ? n.mapDecisionResult || 'singleEntry'
                                  : n.mapDecisionResult,
                              scriptFormat:
                                nextType === 'scriptTask'
                                  ? n.scriptFormat || 'javascript'
                                  : n.scriptFormat,
                              isExpanded:
                                nextType === 'subProcess'
                                  ? n.isExpanded ?? true
                                  : n.isExpanded,
                            };
                            if (
                              (nextType === 'businessRuleTask' ||
                                nextType === 'expressionTask') &&
                              base.decisionRef
                            ) {
                              return autoMapBusinessRuleTask(base, dmnModel);
                            }
                            return base;
                          });
                        }}
                        className="w-full px-2.5 py-1.5 text-xs border border-slate-200 rounded-md bg-white"
                      >
                        {TASK_TYPE_OPTIONS.map((opt) => (
                          <option key={opt.value} value={opt.value}>
                            {opt.label}
                          </option>
                        ))}
                      </select>
                    </div>
                  )}

                {isArtifactType(selectedNode.type) && (
                  <div>
                    <label className="block text-[11px] font-medium text-slate-700 mb-1">
                      Object Type
                    </label>
                    <div className="w-full px-2.5 py-1.5 text-xs text-slate-700 bg-slate-50 border border-slate-200 rounded-md">
                      {selectedNode.type === 'dataObjectReference'
                        ? 'Data Object Reference'
                        : 'Data Store Reference'}
                    </div>
                  </div>
                )}

                <div>
                  <label className="block text-[11px] font-medium text-slate-700 mb-1">
                    BPMN Element ID
                  </label>
                  <div className="flex items-center gap-1.5">
                    <input
                      type="text"
                      value={selectedNode.elementId}
                      onFocus={() => {
                        focusBaselineRef.current[`nodeid:${selectedNode.id}`] =
                          selectedNode.elementId;
                      }}
                      onChange={(e) => {
                        updateNode(selectedNode.id, (n) => ({
                          ...n,
                          elementId: e.target.value,
                        }));
                      }}
                      onBlur={() => {
                        const baseline =
                          focusBaselineRef.current[`nodeid:${selectedNode.id}`];
                        delete focusBaselineRef.current[`nodeid:${selectedNode.id}`];
                        if (
                          baseline &&
                          baseline !== selectedNode.elementId &&
                          onRequestReferenceCheck
                        ) {
                          onRequestReferenceCheck({
                            kind: 'bpmnElementId',
                            oldValue: baseline,
                            newValue: selectedNode.elementId,
                            label: selectedNode.name,
                            onRevert: () =>
                              updateNode(selectedNode.id, (n) => ({
                                ...n,
                                elementId: baseline,
                              })),
                          });
                        }
                      }}
                      placeholder="Auto-generated from name when empty"
                      className="flex-1 min-w-0 px-2.5 py-1.5 text-xs font-mono border border-slate-200 rounded-md"
                    />
                    <button
                      type="button"
                      onClick={() => {
                        const oldElId = selectedNode.elementId;
                        const siblingIds = process.nodes
                          .filter((n) => n.id !== selectedNode.id)
                          .map((n) => n.elementId);
                        const nextElId = generatePrefixedId(
                          getBpmnNodeIdPrefix(selectedNode.type),
                          selectedNode.name || selectedNode.type,
                          siblingIds
                        );
                        if (nextElId === oldElId) return;
                        updateNode(selectedNode.id, (n) => ({
                          ...n,
                          elementId: nextElId,
                        }));
                        if (oldElId && onRequestReferenceCheck) {
                          onRequestReferenceCheck({
                            kind: 'bpmnElementId',
                            oldValue: oldElId,
                            newValue: nextElId,
                            label: selectedNode.name,
                            onRevert: () =>
                              updateNode(selectedNode.id, (n) => ({
                                ...n,
                                elementId: oldElId,
                              })),
                          });
                        }
                      }}
                      title="Auto-generate BPMN Element ID"
                      aria-label="Auto-generate BPMN Element ID"
                      className="p-1.5 text-slate-600 hover:text-blue-600 bg-slate-100 hover:bg-blue-50 border border-slate-200 rounded-md cursor-pointer shrink-0"
                    >
                      <Wand2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
                <div>
                  <div className="flex items-center justify-between mb-1">
                    <label className="block text-[11px] font-medium text-slate-700">
                      Annotation
                    </label>
                    {selectedNode.annotation && (
                      <button
                        type="button"
                        onClick={() =>
                          updateNode(selectedNode.id, (n) => ({
                            ...n,
                            annotation: undefined,
                          }))
                        }
                        className="text-[10px] text-slate-400 hover:text-red-600 cursor-pointer"
                      >
                        Clear
                      </button>
                    )}
                  </div>
                  <textarea
                    ref={nodeAnnotationInputRef}
                    rows={2}
                    value={selectedNode.annotation || ''}
                    onChange={(e) =>
                      updateNode(selectedNode.id, (n) => ({
                        ...n,
                        annotation: e.target.value,
                      }))
                    }
                    placeholder="Add workflow note displayed next to element..."
                    className="w-full px-2.5 py-1.5 text-xs border border-slate-200 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-600"
                  />
                </div>
              </div>

              {/* Business Rule Task / Expression Task Binding & Aligned DRD Properties */}
              {(selectedNode.type === 'businessRuleTask' ||
                selectedNode.type === 'expressionTask') &&
                (() => {
                  const linkedDec = dmnModel.decisions.find(
                    (d) =>
                      d.decisionKey === selectedNode.decisionRef ||
                      d.id === selectedNode.decisionRef
                  );
                  const isExpr = selectedNode.type === 'expressionTask';

                  return (
                    <div className="pt-3 border-t border-slate-200 space-y-3">
                      <div className="flex items-center justify-between">
                        <p className="text-xs font-semibold text-slate-900">
                          {isExpr ? 'Expression Binding & Execution' : 'DMN Binding & Execution'}
                        </p>
                        {linkedDec && (
                          <button
                            type="button"
                            onClick={() => onJumpToDecision(linkedDec.id)}
                            className={`text-[11px] hover:underline flex items-center gap-1 cursor-pointer ${
                              isExpr ? 'text-violet-700' : 'text-blue-600'
                            }`}
                          >
                            <span>{isExpr ? 'Edit Expression' : 'Open DMN'}</span>
                            <ArrowRight className="w-3 h-3" />
                          </button>
                        )}
                      </div>

                      <div>
                        <label className="block text-[11px] font-medium text-slate-700 mb-1">
                          decisionRef ({isExpr ? 'FEEL Expression' : 'DMN Table'})
                        </label>
                        <DecisionRefPicker
                          value={selectedNode.decisionRef || ''}
                          decisions={dmnModel.decisions}
                          drds={ensureDmnDrds(dmnModel).drds}
                          placeholder={
                            isExpr
                              ? 'Select FEEL Expression...'
                              : 'Select DMN Decision Table...'
                          }
                          onSelect={(nextRef) => {
                            const matchedDec = dmnModel.decisions.find(
                              (d) => d.decisionKey === nextRef || d.id === nextRef
                            );
                            const updated = autoMapBusinessRuleTask(
                              {
                                ...selectedNode,
                                decisionRef: nextRef,
                                name: matchedDec ? matchedDec.name : selectedNode.name,
                                resultVariable: undefined,
                              },
                              dmnModel
                            );
                            updateNode(selectedNode.id, () => updated);
                          }}
                        />
                      </div>

                      {linkedDec && (
                        linkedDec.decisionKind === 'literalExpression' ? (
                          <div className="p-2.5 bg-violet-50/60 border border-violet-200 rounded-md space-y-1">
                            <p className="text-[10px] font-semibold text-violet-700">
                              Language: FEEL
                            </p>
                            <p className="text-[11px] font-mono text-slate-800 truncate">
                              {linkedDec.expressionText || '(empty expression)'}
                            </p>
                          </div>
                        ) : (
                          <div>
                            <label className="block text-[11px] font-medium text-slate-700 mb-1">
                              Hit Policy (synced with DRD)
                            </label>
                            <select
                              value={linkedDec.hitPolicy}
                              onChange={(e) =>
                                onChangeDmnModel({
                                  ...dmnModel,
                                  decisions: dmnModel.decisions.map((d) =>
                                    d.id === linkedDec.id
                                      ? { ...d, hitPolicy: e.target.value as DmnHitPolicy }
                                      : d
                                  ),
                                })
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
                        )
                      )}

                      {linkedDec && (
                        <p className="text-[11px] text-emerald-700 bg-emerald-50 border border-emerald-200 rounded px-2.5 py-1.5">
                          Inputs &amp; outputs.
                        </p>
                      )}

                      <div className="grid grid-cols-2 gap-2">
                        <div>
                          <label className="block text-[11px] font-medium text-slate-700 mb-1">
                            resultVariable
                          </label>
                          <input
                            type="text"
                            value={selectedNode.resultVariable || ''}
                            onChange={(e) =>
                              updateNode(selectedNode.id, (n) => ({
                                ...n,
                                resultVariable: e.target.value,
                              }))
                            }
                            className="w-full px-2 py-1.5 text-xs font-mono border border-slate-200 rounded-md"
                          />
                        </div>
                        <div>
                          <label className="block text-[11px] font-medium text-slate-700 mb-1">
                            mapDecisionResult
                          </label>
                          <select
                            value={selectedNode.mapDecisionResult || 'singleResult'}
                            onChange={(e) =>
                              updateNode(selectedNode.id, (n) => ({
                                ...n,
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
                    </div>
                  );
                })()}

              {/* Service Task Fields */}
              {selectedNode.type === 'serviceTask' && (
                <div className="pt-3 border-t border-slate-200 space-y-2.5">
                  <div>
                    <label className="block text-[11px] font-medium text-slate-700 mb-1">
                      External Task Topic (operaton:topic)
                    </label>
                    <input
                      type="text"
                      value={selectedNode.topic || ''}
                      onChange={(e) =>
                        updateNode(selectedNode.id, (n) => ({
                          ...n,
                          topic: e.target.value,
                        }))
                      }
                      placeholder="e.g. fetch-customer-ledger"
                      className="w-full px-2.5 py-1.5 text-xs font-mono border border-slate-200 rounded-md"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-medium text-slate-700 mb-1">
                      Or Delegate Expression
                    </label>
                    <input
                      type="text"
                      value={selectedNode.delegateExpression || ''}
                      onChange={(e) =>
                        updateNode(selectedNode.id, (n) => ({
                          ...n,
                          delegateExpression: e.target.value,
                        }))
                      }
                      placeholder="${myJavaDelegate}"
                      className="w-full px-2.5 py-1.5 text-xs font-mono border border-slate-200 rounded-md"
                    />
                  </div>
                </div>
              )}

              {/* User Task Assignee */}
              {selectedNode.type === 'userTask' && (
                <div className="pt-3 border-t border-slate-200 space-y-2.5">
                  <div>
                    <label className="block text-[11px] font-medium text-slate-700 mb-1">
                      operaton:assignee
                    </label>
                    <input
                      type="text"
                      value={selectedNode.assignee || ''}
                      onChange={(e) =>
                        updateNode(selectedNode.id, (n) => ({
                          ...n,
                          assignee: e.target.value,
                        }))
                      }
                      placeholder="underwriting-team"
                      className="w-full px-2.5 py-1.5 text-xs border border-slate-200 rounded-md"
                    />
                  </div>
                </div>
              )}

              {/* Script Task Fields */}
              {selectedNode.type === 'scriptTask' && (
                <div className="pt-3 border-t border-slate-200 space-y-2.5">
                  <div>
                    <label className="block text-[11px] font-medium text-slate-700 mb-1">
                      Script Format
                    </label>
                    <input
                      type="text"
                      value={selectedNode.scriptFormat || ''}
                      onChange={(e) =>
                        updateNode(selectedNode.id, (n) => ({
                          ...n,
                          scriptFormat: e.target.value,
                        }))
                      }
                      placeholder="javascript / groovy / feel"
                      className="w-full px-2.5 py-1.5 text-xs font-mono border border-slate-200 rounded-md"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-medium text-slate-700 mb-1">
                      Script Body
                    </label>
                    <textarea
                      rows={3}
                      value={selectedNode.script || ''}
                      onChange={(e) =>
                        updateNode(selectedNode.id, (n) => ({
                          ...n,
                          script: e.target.value,
                        }))
                      }
                      placeholder="execution.setVariable('done', true);"
                      className="w-full px-2.5 py-1.5 text-xs font-mono border border-slate-200 rounded-md"
                    />
                    {(() => {
                      const scriptVars = [
                        ...selectedNode.inputMappings
                          .filter((m) => m.schemaPath || m.localName)
                          .map((m) => ({
                            key: m.localName || m.schemaPath,
                            mode: 'get' as const,
                            hint: `Input: ${m.schemaPath || m.localName}`,
                          })),
                        ...(nodeSuggestionContext?.unmappedInputs || []).map((s) => ({
                          key: s.localName || s.path.split('.').pop() || s.path,
                          mode: 'get' as const,
                          hint: s.sourceLabel,
                        })),
                        ...selectedNode.outputMappings
                          .filter((m) => m.schemaPath || m.localName)
                          .map((m) => ({
                            key: m.localName || m.schemaPath,
                            mode: 'set' as const,
                            hint: `Output: ${m.schemaPath || m.localName}`,
                          })),
                        ...(nodeSuggestionContext?.unmappedOutputs || []).map((s) => ({
                          key: s.localName || s.path.split('.').pop() || s.path,
                          mode: 'set' as const,
                          hint: s.sourceLabel,
                        })),
                      ];
                      if (scriptVars.length === 0) return null;
                      return (
                        <div className="mt-1.5 flex flex-wrap items-center gap-1">
                          <span className="text-[10px] text-slate-500">Insert snippet:</span>
                          {scriptVars.slice(0, 6).map((sv, idx) => {
                            const snippet =
                              sv.mode === 'get'
                                ? `var val = execution.getVariable('${sv.key}');`
                                : `execution.setVariable('${sv.key}', true);`;
                            return (
                              <button
                                key={`${sv.mode}:${sv.key}:${idx}`}
                                type="button"
                                title={sv.hint}
                                onClick={() =>
                                  updateNode(selectedNode.id, (n) => ({
                                    ...n,
                                    script: n.script?.trim()
                                      ? `${n.script.trimEnd()}\n${snippet}`
                                      : snippet,
                                  }))
                                }
                                className="px-1.5 py-0.5 text-[10px] font-mono bg-slate-100 hover:bg-blue-50 text-slate-700 hover:text-blue-700 border border-slate-200 rounded cursor-pointer"
                              >
                                {sv.mode === 'get' ? 'get' : 'set'}:{sv.key}
                              </button>
                            );
                          })}
                        </div>
                      );
                    })()}
                  </div>
                </div>
              )}

              {/* Unified Sub-Process / Call Activity Drawing & Target Section */}
              {(selectedNode.type === 'callActivity' || selectedNode.type === 'subProcess') &&
                (() => {
                  const calledTarget =
                    selectedNode.type === 'callActivity' && selectedNode.calledElement
                      ? allProcesses.find(
                          (p) => p.processKey === selectedNode.calledElement
                        ) || null
                      : null;
                  const innerCount =
                    selectedNode.type === 'subProcess'
                      ? process.nodes.filter((n) => n.parentSubProcessId === selectedNode.id)
                          .length
                      : calledTarget
                      ? calledTarget.nodes.length
                      : 0;
                  const canOpen =
                    selectedNode.type === 'subProcess'
                      ? Boolean(onChangeActiveSubProcessId)
                      : Boolean(calledTarget && onJumpToProcess);

                  return (
                    <div className="pt-3 border-t border-slate-200 space-y-2.5">
                      <div className="flex items-center justify-between text-[11px] text-slate-600">
                        <span>
                          {selectedNode.type === 'subProcess'
                            ? 'Embedded inner steps'
                            : 'Called process elements'}
                        </span>
                        <span className="font-semibold text-slate-800 tabular-nums">
                          {innerCount}
                        </span>
                      </div>
                      {selectedNode.type === 'callActivity' && (
                        <div>
                          <label className="block text-[11px] font-medium text-slate-700 mb-1">
                            Called Element (Process Key)
                          </label>
                          <input
                            type="text"
                            value={selectedNode.calledElement || ''}
                            onChange={(e) =>
                              updateNode(selectedNode.id, (n) => ({
                                ...n,
                                calledElement: e.target.value,
                              }))
                            }
                            placeholder="subProcessKey"
                            className="w-full px-2.5 py-1.5 text-xs font-mono border border-slate-200 rounded-md"
                          />
                        </div>
                      )}
                      {canOpen && (
                        <button
                          type="button"
                          onClick={() => {
                            if (selectedNode.type === 'subProcess') {
                              onChangeActiveSubProcessId?.(selectedNode.id);
                            } else if (calledTarget) {
                              onJumpToProcess?.(calledTarget.id);
                            }
                          }}
                          className="w-full px-3 py-2 text-xs font-semibold text-white bg-blue-600 hover:bg-blue-700 rounded-md flex items-center justify-center gap-1.5 cursor-pointer"
                        >
                          <FolderOpen className="w-3.5 h-3.5" />
                          <span>
                            {selectedNode.type === 'subProcess'
                              ? 'Open Sub-Process Drawing'
                              : 'Open Called Process Drawing'}
                          </span>
                        </button>
                      )}
                    </div>
                  );
                })()}

              {/* Referencing Drawings for Task / Activity / Sub-Process */}
              {(nodeDrawingRefs.length > 0 ||
                (!isEventType(selectedNode.type) &&
                  !isGatewayType(selectedNode.type) &&
                  !isArtifactType(selectedNode.type))) && (
                <TaskDrawingReferencesList
                  references={nodeDrawingRefs}
                  onOpenReference={handleOpenDrawingReference}
                />
              )}

              {/* Event Definition Fields */}
              {isEventType(selectedNode.type) && (() => {
                const evType = selectedNode.type as BpmnEventNodeType;
                const allowedDefs = ALLOWED_EVENT_DEFINITIONS_BY_TYPE[evType];
                const allowedOptions = EVENT_DEFINITION_OPTIONS.filter((opt) =>
                  allowedDefs.includes(opt.value)
                );
                const attachableHosts = visibleNodes.filter(
                  (n) =>
                    n.id !== selectedNode.id &&
                    !isEventType(n.type) &&
                    !isGatewayType(n.type) &&
                    !isArtifactType(n.type)
                );
                const detailPlaceholder =
                  selectedNode.eventDefinition === 'timer'
                    ? 'e.g. PT15M or R3/PT10M'
                    : selectedNode.eventDefinition === 'message'
                    ? 'e.g. Msg_PaymentReceived'
                    : selectedNode.eventDefinition === 'error'
                    ? 'e.g. ERR_VALIDATION'
                    : selectedNode.eventDefinition === 'signal'
                    ? 'e.g. Signal_Ready'
                    : selectedNode.eventDefinition === 'escalation'
                    ? 'e.g. ESC_SLA_BREACH'
                    : selectedNode.eventDefinition === 'conditional'
                    ? 'e.g. ${amount > 1000}'
                    : 'e.g. Link_Step2';

                return (
                  <div className="pt-3 border-t border-slate-200 space-y-2.5">
                    <div>
                      <label className="block text-[11px] font-medium text-slate-700 mb-1">
                        Event Trigger Definition
                      </label>
                      <select
                        value={
                          allowedDefs.includes(selectedNode.eventDefinition || 'none')
                            ? selectedNode.eventDefinition || 'none'
                            : getDefaultEventDefinitionForType(evType)
                        }
                        onChange={(e) => {
                          const nextDef = e.target.value as BpmnEventDefinition;
                          updateNode(selectedNode.id, (n) => ({
                            ...n,
                            eventDefinition: nextDef,
                            cancelActivity:
                              n.type === 'startEvent' && nextDef === 'none'
                                ? undefined
                                : n.cancelActivity,
                          }));
                        }}
                        className="w-full px-2.5 py-1.5 text-xs border border-slate-200 rounded-md bg-white"
                      >
                        {allowedOptions.map((opt) => (
                          <option key={opt.value} value={opt.value}>
                            {opt.label}
                          </option>
                        ))}
                      </select>
                    </div>
                    {selectedNode.type === 'startEvent' &&
                      selectedNode.eventDefinition &&
                      selectedNode.eventDefinition !== 'none' && (
                        <label className="flex items-center gap-2 text-xs text-slate-700 cursor-pointer">
                          <input
                            type="checkbox"
                            checked={selectedNode.cancelActivity !== false}
                            onChange={(e) =>
                              updateNode(selectedNode.id, (n) => ({
                                ...n,
                                cancelActivity: e.target.checked ? undefined : false,
                              }))
                            }
                            className="rounded border-slate-300 text-blue-600"
                          />
                          <span>Interrupting Start Event (isInterrupting)</span>
                        </label>
                      )}
                    {selectedNode.type === 'boundaryEvent' && (
                      <>
                        <label className="flex items-center gap-2 text-xs text-slate-700 cursor-pointer">
                          <input
                            type="checkbox"
                            checked={selectedNode.cancelActivity !== false}
                            onChange={(e) =>
                              updateNode(selectedNode.id, (n) => ({
                                ...n,
                                cancelActivity: e.target.checked,
                              }))
                            }
                            className="rounded border-slate-300 text-blue-600"
                          />
                          <span>Interrupting Boundary Event (cancelActivity)</span>
                        </label>
                        <div>
                          <label className="block text-[11px] font-medium text-slate-700 mb-1">
                            Attached Host Activity
                          </label>
                          <select
                            value={selectedNode.attachedToNodeId || ''}
                            onChange={(e) => {
                              const hostId = e.target.value;
                              const host = attachableHosts.find((h) => h.id === hostId);
                              updateNode(selectedNode.id, (n) => {
                                if (!host) {
                                  return {
                                    ...n,
                                    attachedToNodeId: undefined,
                                    attachedToElementId: undefined,
                                  };
                                }
                                const hBox = getNodeBox(host);
                                const bBox = getNodeBox(n);
                                return {
                                  ...n,
                                  attachedToNodeId: host.id,
                                  attachedToElementId: host.elementId,
                                  x: Math.round(host.x + hBox.w * 0.72 - bBox.w / 2),
                                  y: Math.round(host.y + hBox.h - bBox.h / 2),
                                };
                              });
                            }}
                            className="w-full px-2.5 py-1.5 text-xs border border-slate-200 rounded-md bg-white"
                          >
                            <option value="">(Unattached Boundary Event)</option>
                            {sortByAlpha(attachableHosts, (h) => h.name || h.elementId).map((h) => (
                              <option key={h.id} value={h.id}>
                                {h.name || h.elementId} ({h.type})
                              </option>
                            ))}
                          </select>
                        </div>
                      </>
                    )}
                    {selectedNode.eventDefinition &&
                      selectedNode.eventDefinition !== 'none' &&
                      selectedNode.eventDefinition !== 'terminate' && (
                        <div>
                          <label className="block text-[11px] font-medium text-slate-700 mb-1">
                            Event Expression / Ref
                          </label>
                          <input
                            type="text"
                            value={selectedNode.eventDetailText || ''}
                            onChange={(e) =>
                              updateNode(selectedNode.id, (n) => ({
                                ...n,
                                eventDetailText: e.target.value,
                              }))
                            }
                            placeholder={detailPlaceholder}
                            className="w-full px-2.5 py-1.5 text-xs font-mono border border-slate-200 rounded-md"
                          />
                        </div>
                      )}
                  </div>
                );
              })()}

              {/* Production Execution, Versioning, Routing, Async, Multi-Instance & Listeners */}
              <NodeProductionSection
                node={selectedNode}
                engineProfile={engineProfile}
                allProcesses={allProcesses}
                currentProcessId={process.id}
                suggestedVariables={nodeSuggestionContext?.productionSuggestedVars || []}
                onUpdateNode={(updater) => updateNode(selectedNode.id, updater)}
                onJumpToProcess={onJumpToProcess}
              />

              {/* Input / Output Variable Mappings */}
              {(selectedNode.type === 'businessRuleTask' ||
                selectedNode.type === 'expressionTask' ||
                selectedNode.type === 'serviceTask' ||
                selectedNode.type === 'sendTask' ||
                selectedNode.type === 'receiveTask' ||
                selectedNode.type === 'scriptTask' ||
                selectedNode.type === 'callActivity' ||
                selectedNode.type === 'subProcess' ||
                selectedNode.type === 'task' ||
                selectedNode.type === 'userTask') && (
                <div className="pt-3 border-t border-slate-200 space-y-4">
                  {/* Inputs */}
                  <div>
                    <div className="flex items-center justify-between mb-2">
                      <span className="text-xs font-semibold text-slate-800">
                        Input Parameters ({selectedNode.inputMappings.length})
                      </span>
                      <button
                        type="button"
                        onClick={() => addTaskMapping(selectedNode, 'input')}
                        className="text-[11px] font-medium text-blue-600 hover:underline flex items-center gap-0.5 cursor-pointer"
                      >
                        <Plus className="w-3 h-3" /> Add
                      </button>
                    </div>
                    {nodeSuggestionContext &&
                      nodeSuggestionContext.unmappedInputs.length > 0 && (
                        <div className="mb-2 p-2 bg-blue-50/70 border border-blue-200/80 rounded-md space-y-1.5">
                          <div className="flex items-center gap-1 text-[10px] font-semibold text-blue-800">
                            <Sparkles className="w-3 h-3 text-blue-600 shrink-0" />
                            <span>Suggested Inputs (from upstream / DMN)</span>
                          </div>
                          <div className="flex flex-wrap gap-1">
                            {[...nodeSuggestionContext.unmappedInputs]
                              .sort((a, b) => compareAlpha(a.path, b.path))
                              .slice(0, 6)
                              .map((s) => (
                              <button
                                key={`sug_in_${s.path}`}
                                type="button"
                                onClick={() => {
                                  const leaf = s.localName || s.path.split('.').pop() || s.path;
                                  const newMap: VariableMapping = {
                                    id: `mp_${Math.random().toString(36).slice(2, 7)}`,
                                    localName: leaf,
                                    schemaPath: s.path,
                                    expression: `\${${s.path}}`,
                                    direction: 'input',
                                  };
                                  updateNode(selectedNode.id, (n) => ({
                                    ...n,
                                    inputMappings: [...n.inputMappings, newMap],
                                  }));
                                }}
                                title={`${s.variable?.friendlyName || s.path} · ${s.sourceLabel}`}
                                className="px-2 py-0.5 text-[10px] font-mono bg-white hover:bg-blue-100 text-blue-800 border border-blue-200 rounded flex items-center gap-1 cursor-pointer transition-colors"
                              >
                                <Plus className="w-2.5 h-2.5" />
                                <span>{s.path}</span>
                              </button>
                            ))}
                          </div>
                        </div>
                      )}
                    <div className="space-y-2">
                      {selectedNode.inputMappings.map((m) => (
                        <div
                          key={m.id}
                          className="p-2.5 bg-slate-50 border border-slate-200 rounded-md space-y-1.5"
                        >
                          <div className="flex items-center justify-between gap-2">
                            <input
                              type="text"
                              value={m.localName}
                              onChange={(e) =>
                                updateNode(selectedNode.id, (n) => ({
                                  ...n,
                                  inputMappings: n.inputMappings.map((item) =>
                                    item.id === m.id
                                      ? { ...item, localName: e.target.value }
                                      : item
                                  ),
                                }))
                              }
                              className="flex-1 px-2 py-1 text-xs font-mono bg-white border border-slate-200 rounded"
                              placeholder="localParam"
                            />
                            <button
                              type="button"
                              onClick={() =>
                                updateNode(selectedNode.id, (n) => ({
                                  ...n,
                                  inputMappings: n.inputMappings.filter(
                                    (item) => item.id !== m.id
                                  ),
                                }))
                              }
                              className="text-slate-400 hover:text-red-600 cursor-pointer"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                          <VariablePicker
                            value={m.schemaPath}
                            variables={schemaVariables}
                            databaseSources={databaseSources}
                            decisions={dmnModel.decisions}
                            suggestedItems={nodeSuggestionContext?.inputPickerItems}
                            suggestedGroupTitle="Related Upstream & DMN Inputs"
                            onSelect={(path) =>
                              updateNode(selectedNode.id, (n) => ({
                                ...n,
                                inputMappings: n.inputMappings.map((item) =>
                                  item.id === m.id
                                    ? {
                                        ...item,
                                        schemaPath: path,
                                        expression: `\${${path}}`,
                                      }
                                    : item
                                ),
                              }))
                            }
                            onCreateVariable={(newVar) => {
                              onCreateVariable(newVar);
                              updateNode(selectedNode.id, (n) => ({
                                ...n,
                                inputMappings: n.inputMappings.map((item) =>
                                  item.id === m.id
                                    ? {
                                        ...item,
                                        schemaPath: newVar.path,
                                        expression: `\${${newVar.path}}`,
                                      }
                                    : item
                                ),
                              }));
                            }}
                            compact
                          />
                        </div>
                      ))}
                    </div>
                  </div>

                  {/* Outputs */}
                  <div>
                    <div className="flex items-center justify-between mb-2">
                      <span className="text-xs font-semibold text-slate-800">
                        Output Parameters ({selectedNode.outputMappings.length})
                      </span>
                      <button
                        type="button"
                        onClick={() => addTaskMapping(selectedNode, 'output')}
                        className="text-[11px] font-medium text-blue-600 hover:underline flex items-center gap-0.5 cursor-pointer"
                      >
                        <Plus className="w-3 h-3" /> Add
                      </button>
                    </div>
                    {nodeSuggestionContext &&
                      nodeSuggestionContext.unmappedOutputs.length > 0 && (
                        <div className="mb-2 p-2 bg-emerald-50/70 border border-emerald-200/80 rounded-md space-y-1.5">
                          <div className="flex items-center gap-1 text-[10px] font-semibold text-emerald-800">
                            <Sparkles className="w-3 h-3 text-emerald-600 shrink-0" />
                            <span>Suggested Outputs (used downstream / DMN)</span>
                          </div>
                          <div className="flex flex-wrap gap-1">
                            {sortByAlpha(nodeSuggestionContext.unmappedOutputs, (s) => s.path)
                              .slice(0, 6)
                              .map((s) => (
                              <button
                                key={`sug_out_${s.path}`}
                                type="button"
                                onClick={() => {
                                  const leaf = s.localName || s.path.split('.').pop() || s.path;
                                  const newMap: VariableMapping = {
                                    id: `mp_${Math.random().toString(36).slice(2, 7)}`,
                                    localName: leaf,
                                    schemaPath: s.path,
                                    expression: `\${${leaf}}`,
                                    direction: 'output',
                                  };
                                  updateNode(selectedNode.id, (n) => ({
                                    ...n,
                                    outputMappings: [...n.outputMappings, newMap],
                                  }));
                                }}
                                title={`${s.variable?.friendlyName || s.path} · ${s.sourceLabel}`}
                                className="px-2 py-0.5 text-[10px] font-mono bg-white hover:bg-emerald-100 text-emerald-800 border border-emerald-200 rounded flex items-center gap-1 cursor-pointer transition-colors"
                              >
                                <Plus className="w-2.5 h-2.5" />
                                <span>{s.path}</span>
                              </button>
                            ))}
                          </div>
                        </div>
                      )}
                    <div className="space-y-2">
                      {selectedNode.outputMappings.map((m) => (
                        <div
                          key={m.id}
                          className="p-2.5 bg-slate-50 border border-slate-200 rounded-md space-y-1.5"
                        >
                          <div className="flex items-center justify-between gap-2">
                            <input
                              type="text"
                              value={m.localName}
                              onChange={(e) =>
                                updateNode(selectedNode.id, (n) => ({
                                  ...n,
                                  outputMappings: n.outputMappings.map((item) =>
                                    item.id === m.id
                                      ? { ...item, localName: e.target.value }
                                      : item
                                  ),
                                }))
                              }
                              className="flex-1 px-2 py-1 text-xs font-mono bg-white border border-slate-200 rounded"
                              placeholder="sourceResultKey"
                            />
                            <button
                              type="button"
                              onClick={() =>
                                updateNode(selectedNode.id, (n) => ({
                                  ...n,
                                  outputMappings: n.outputMappings.filter(
                                    (item) => item.id !== m.id
                                  ),
                                }))
                              }
                              className="text-slate-400 hover:text-red-600 cursor-pointer"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                          <VariablePicker
                            value={m.schemaPath}
                            variables={schemaVariables}
                            databaseSources={databaseSources}
                            decisions={dmnModel.decisions}
                            suggestedItems={nodeSuggestionContext?.outputPickerItems}
                            suggestedGroupTitle="Expected Downstream & Form Outputs"
                            onSelect={(path) =>
                              updateNode(selectedNode.id, (n) => ({
                                ...n,
                                outputMappings: n.outputMappings.map((item) =>
                                  item.id === m.id
                                    ? {
                                        ...item,
                                        schemaPath: path,
                                        expression:
                                          item.expression || `\${${item.localName}}`,
                                      }
                                    : item
                                ),
                              }))
                            }
                            onCreateVariable={(newVar) => {
                              onCreateVariable(newVar);
                              updateNode(selectedNode.id, (n) => ({
                                ...n,
                                outputMappings: n.outputMappings.map((item) =>
                                  item.id === m.id
                                    ? {
                                        ...item,
                                        schemaPath: newVar.path,
                                        expression:
                                          item.expression || `\${${item.localName}}`,
                                      }
                                    : item
                                ),
                              }));
                            }}
                            compact
                          />
                        </div>
                      ))}
                    </div>
                  </div>
                </div>
              )}
              {/* Send / Receive Task Message Fields */}
              {(selectedNode.type === 'sendTask' || selectedNode.type === 'receiveTask') && (
                <div className="pt-3 border-t border-slate-200 space-y-2.5">
                  <div>
                    <label className="block text-[11px] font-medium text-slate-700 mb-1">
                      Message Name
                    </label>
                    <input
                      type="text"
                      value={selectedNode.messageName || ''}
                      onChange={(e) =>
                        updateNode(selectedNode.id, (n) => ({
                          ...n,
                          messageName: e.target.value,
                        }))
                      }
                      placeholder="e.g. OrderConfirmedMessage"
                      className="w-full px-2.5 py-1.5 text-xs font-mono border border-slate-200 rounded-md"
                    />
                  </div>
                </div>
              )}

              {/* Layout Geometry & Appearance */}
              <div className="pt-3 border-t border-slate-200 space-y-2">
                <div className="flex items-center justify-between">
                  <span className="text-[11px] font-semibold text-slate-700">
                    Position &amp; Size
                  </span>
                  <ObjectColorPickerButton
                    value={selectedNode.backgroundColor}
                    onChange={(color) =>
                      updateNode(selectedNode.id, (n) => ({
                        ...n,
                        backgroundColor: color,
                      }))
                    }
                    title="Change object color"
                  />
                </div>
                <div className="grid grid-cols-4 gap-1.5">
                  {(['x', 'y', 'width', 'height'] as const).map((coordKey) => {
                    const box = getNodeBox(selectedNode);
                    const val =
                      coordKey === 'x'
                        ? selectedNode.x
                        : coordKey === 'y'
                        ? selectedNode.y
                        : coordKey === 'width'
                        ? box.w
                        : box.h;
                    return (
                      <div key={coordKey}>
                        <label className="block text-[10px] font-medium text-slate-500 uppercase mb-0.5">
                          {coordKey === 'width' ? 'W' : coordKey === 'height' ? 'H' : coordKey}
                        </label>
                        <input
                          type="number"
                          value={Math.round(val)}
                          disabled={
                            (coordKey === 'width' || coordKey === 'height') &&
                            !isResizableNodeType(selectedNode.type)
                          }
                          onChange={(e) => {
                            const num = Number(e.target.value);
                            if (!Number.isFinite(num)) return;
                            updateNode(selectedNode.id, (n) => ({
                              ...n,
                              [coordKey]:
                                coordKey === 'width' || coordKey === 'height'
                                  ? Math.max(40, Math.round(num))
                                  : Math.max(20, Math.round(num)),
                            }));
                          }}
                          className="w-full px-1.5 py-1 text-[11px] font-mono border border-slate-200 rounded disabled:bg-slate-50 disabled:text-slate-400"
                        />
                      </div>
                    );
                  })}
                </div>
              </div>
            </div>
          )}

          {selectedEdge && (
            <div className="space-y-4">
              <EditablePanelTitle
                value={selectedEdge.name || ''}
                allowEmpty
                placeholder={selectedEdge.elementId || 'Unnamed Sequence Flow'}
                subtitle="Sequence Flow"
                ariaLabel="Rename sequence flow"
                onChange={(nextName) => {
                  const srcNode = process.nodes.find(
                    (n) => n.id === selectedEdge.sourceId
                  );
                  const curId = selectedEdge.elementId.trim();
                  const unlabeledAutoId = generateSequenceFlowId({
                    upstreamName: srcNode?.name,
                    upstreamElementId: srcNode?.elementId,
                  });
                  const shouldGen =
                    !curId ||
                    /^Flow_\d+$/.test(curId) ||
                    (!(selectedEdge.name || '').trim() &&
                      (curId === unlabeledAutoId ||
                        curId.startsWith(`${unlabeledAutoId}_`)));
                  const existingIds = collectProcessElementIds(selectedEdge.id);
                  updateEdge(selectedEdge.id, (edge) => ({
                    ...edge,
                    name: nextName,
                    ...(shouldGen
                      ? {
                          elementId: generateSequenceFlowId({
                            flowLabel: nextName,
                            upstreamName: srcNode?.name,
                            upstreamElementId: srcNode?.elementId,
                            existingIds,
                          }),
                        }
                      : {}),
                  }));
                }}
              />

              <ObjectDiagnosticsPanel
                diagnostics={diagnosticsByTarget.get(selectedEdge.id) || []}
                onFix={onFixDiagnostic}
              />

              <div className="text-[11px] text-slate-600 bg-slate-50 border border-slate-200 rounded-md px-2.5 py-1.5 flex items-center gap-1.5">
                <span className="font-medium text-slate-800 truncate">
                  {process.nodes.find((n) => n.id === selectedEdge.sourceId)?.name ||
                    selectedEdge.sourceId}
                </span>
                <ArrowRight className="w-3 h-3 text-slate-400 shrink-0" />
                <span className="font-medium text-slate-800 truncate">
                  {process.nodes.find((n) => n.id === selectedEdge.targetId)?.name ||
                    selectedEdge.targetId}
                </span>
              </div>

              <div>
                <label className="block text-[11px] font-medium text-slate-700 mb-1">
                  Sequence Flow ID
                </label>
                <div className="flex items-center gap-1.5">
                  <input
                    type="text"
                    value={selectedEdge.elementId}
                    onChange={(e) => {
                      updateEdge(selectedEdge.id, (edge) => ({
                        ...edge,
                        elementId: e.target.value,
                      }));
                    }}
                    placeholder="Auto-generated from source & label"
                    className="flex-1 min-w-0 px-2.5 py-1.5 text-xs font-mono border border-slate-200 rounded-md"
                  />
                  <button
                    type="button"
                    onClick={() => {
                      const srcNode = process.nodes.find(
                        (n) => n.id === selectedEdge.sourceId
                      );
                      const nextFlowId = generateSequenceFlowId({
                        flowLabel: selectedEdge.name,
                        upstreamName: srcNode?.name,
                        upstreamElementId: srcNode?.elementId,
                        existingIds: collectProcessElementIds(selectedEdge.id),
                      });
                      updateEdge(selectedEdge.id, (edge) => ({
                        ...edge,
                        elementId: nextFlowId,
                      }));
                    }}
                    title="Auto-generate Sequence Flow ID"
                    aria-label="Auto-generate Sequence Flow ID"
                    className="p-1.5 text-slate-600 hover:text-blue-600 bg-slate-100 hover:bg-blue-50 border border-slate-200 rounded-md cursor-pointer shrink-0"
                  >
                    <Wand2 className="w-3.5 h-3.5" />
                  </button>
                </div>
                {selectedEdge.elementId.length > MAX_BPMN_ID_LENGTH && (
                  <p className="mt-1 text-[10px] text-amber-700">
                    ID is {selectedEdge.elementId.length} chars; Camunda / Operaton limits IDs to {MAX_BPMN_ID_LENGTH} characters.
                  </p>
                )}
              </div>

              <label className="flex items-center gap-2 text-xs text-slate-700 cursor-pointer">
                <input
                  type="checkbox"
                  checked={Boolean(selectedEdge.isDefault)}
                  onChange={(e) =>
                    updateEdge(selectedEdge.id, (edge) => ({
                      ...edge,
                      isDefault: e.target.checked,
                    }))
                  }
                  className="rounded border-slate-300 text-blue-600"
                />
                <span>Default Sequence Flow (fallback branch)</span>
              </label>

              {!selectedEdge.isDefault && (
                <div className="pt-3 border-t border-slate-200 space-y-2.5">
                  <label className="block text-xs font-semibold text-slate-800">
                    JUEL Condition Expression
                  </label>
                  <textarea
                    rows={3}
                    value={selectedEdge.conditionExpression || ''}
                    onChange={(e) =>
                      updateEdge(selectedEdge.id, (edge) => ({
                        ...edge,
                        conditionExpression: e.target.value,
                      }))
                    }
                    onBlur={(e) => {
                      const normalized = normalizeBooleanKeywords(e.target.value);
                      if (normalized !== (selectedEdge.conditionExpression || '')) {
                        updateEdge(selectedEdge.id, (edge) => ({
                          ...edge,
                          conditionExpression: normalized,
                        }));
                      }
                    }}
                    placeholder="${loanDecision.outcome == 'AUTO_APPROVE'}"
                    className="w-full px-2.5 py-2 text-xs font-mono border border-slate-200 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-600"
                  />

                  {!(selectedEdge.conditionExpression || '').trim() &&
                    edgeSuggestionContext &&
                    (edgeSuggestionContext.juelSuggestions.length > 0 ? (
                      <div className="p-2.5 bg-blue-50/75 border border-blue-200 rounded-md space-y-2">
                        <div className="flex items-center gap-1.5 text-[11px] font-semibold text-blue-900">
                          <Sparkles className="w-3.5 h-3.5 text-blue-600 shrink-0" />
                          <span>
                            {edgeSuggestionContext.sourceIsGateway
                              ? `Suggested from Gateway ← ${edgeSuggestionContext.feedingTaskNames.join(', ')}`
                              : `Suggested from ${edgeSuggestionContext.feedingTaskNames.join(', ')}`}
                          </span>
                        </div>
                        <div className="flex flex-wrap gap-1.5">
                          {edgeSuggestionContext.juelSuggestions.slice(0, 8).map((sug) => (
                            <button
                              key={sug.expression}
                              type="button"
                              onClick={() =>
                                updateEdge(selectedEdge.id, (edge) => ({
                                  ...edge,
                                  conditionExpression: sug.expression,
                                }))
                              }
                              title={`From ${sug.sourceLabel} · Click to use ${sug.expression}`}
                              className={`px-2 py-1 text-[11px] font-mono rounded border cursor-pointer transition-colors text-left ${
                                sug.isLabelMatch
                                  ? 'bg-blue-600 hover:bg-blue-700 text-white border-blue-700 font-semibold'
                                  : 'bg-white hover:bg-blue-100 text-blue-800 border-blue-200'
                              }`}
                            >
                              {sug.expression}
                            </button>
                          ))}
                        </div>
                      </div>
                    ) : edgeSuggestionContext.sourceNode ? (
                      <p className="text-[11px] text-slate-500">
                        {edgeSuggestionContext.sourceIsGateway
                          ? 'No output parameters found on the task(s) feeding this gateway yet.'
                          : 'No output parameters found on the source element yet.'}
                      </p>
                    ) : null)}

                  <div>
                    <p className="text-[11px] font-medium text-slate-600 mb-1">
                      Insert Variable into JUEL
                    </p>
                    <VariablePicker
                      value=""
                      placeholder="Insert variable path..."
                      variables={schemaVariables}
                      databaseSources={databaseSources}
                      decisions={dmnModel.decisions}
                      suggestedItems={edgeSuggestionContext?.pickerItems}
                      suggestedGroupTitle={
                        edgeSuggestionContext?.sourceIsGateway
                          ? 'Outputs of Task(s) Feeding Gateway'
                          : 'Outputs of Source Object'
                      }
                      onSelect={(path, v) => {
                        const snippet =
                          v?.type === 'enum' && v.enumValues?.length
                            ? `\${${path} == '${v.enumValues[0]}'}`
                            : v?.type === 'integer' || v?.type === 'double'
                            ? `\${${path} >= 0}`
                            : v?.type === 'boolean'
                            ? `\${${path} == true}`
                            : `\${${path} == ''}`;
                        updateEdge(selectedEdge.id, (edge) => ({
                          ...edge,
                          conditionExpression: snippet,
                        }));
                      }}
                      onCreateVariable={(newVar) => {
                        onCreateVariable(newVar);
                        updateEdge(selectedEdge.id, (edge) => ({
                          ...edge,
                          conditionExpression: `\${${newVar.path} == ''}`,
                        }));
                      }}
                      compact
                    />
                  </div>

                  {edgeJuelCheck && (
                    <div
                      className={`p-2.5 rounded-md text-xs flex items-start gap-2 ${
                        edgeJuelCheck.valid
                          ? 'bg-emerald-50 text-emerald-800 border border-emerald-200'
                          : 'bg-red-50 text-red-700 border border-red-200'
                      }`}
                    >
                      {edgeJuelCheck.valid ? (
                        <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
                      ) : (
                        <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                      )}
                      <div>
                        <p className="font-medium">
                          {edgeJuelCheck.valid
                            ? 'Valid boolean JUEL expression'
                            : 'JUEL Type Error'}
                        </p>
                        {edgeJuelCheck.errors.map((err, i) => (
                          <p key={i} className="mt-0.5 text-[11px]">
                            {err}
                          </p>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              )}
            </div>
          )}

          {selectedAssociation && (
            <div className="space-y-4">
              <EditablePanelTitle
                value={selectedAssociation.name || ''}
                allowEmpty
                placeholder={selectedAssociation.elementId}
                subtitle={
                  selectedAssociation.kind === 'messageFlow'
                    ? 'Message Flow'
                    : selectedAssociation.kind === 'dataInputAssociation' ||
                      selectedAssociation.kind === 'dataOutputAssociation'
                    ? 'Data Association'
                    : 'Association'
                }
                ariaLabel="Rename association"
                onChange={(nextName) =>
                  onChangeProcess({
                    ...process,
                    associations: (process.associations || []).map((a) =>
                      a.id === selectedAssociation.id ? { ...a, name: nextName } : a
                    ),
                  })
                }
                rightSlot={
                  <button
                    type="button"
                    onClick={deleteSelected}
                    title="Delete association"
                    className="text-slate-400 hover:text-red-600 cursor-pointer p-1"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                }
              />
              <ObjectDiagnosticsPanel
                diagnostics={diagnosticsByTarget.get(selectedAssociation.id) || []}
                onFix={onFixDiagnostic}
              />
              <div>
                <label className="block text-[11px] font-medium text-slate-700 mb-1">
                  Element ID
                </label>
                <input
                  type="text"
                  value={selectedAssociation.elementId}
                  onChange={(e) =>
                    onChangeProcess({
                      ...process,
                      associations: (process.associations || []).map((a) =>
                        a.id === selectedAssociation.id
                          ? { ...a, elementId: e.target.value }
                          : a
                      ),
                    })
                  }
                  className="w-full px-2.5 py-1.5 text-xs font-mono border border-slate-200 rounded-md"
                />
              </div>
              <div className="text-[11px] text-slate-600 bg-slate-50 border border-slate-200 rounded-md px-2.5 py-1.5 flex items-center gap-1.5">
                <span className="font-medium text-slate-800 truncate">
                  {process.nodes.find((n) => n.id === selectedAssociation.sourceId)?.name ||
                    (process.pools || []).find((p) => p.id === selectedAssociation.sourceId)?.name ||
                    (process.textAnnotations || []).find((t) => t.id === selectedAssociation.sourceId)
                      ?.elementId ||
                    selectedAssociation.sourceId}
                </span>
                <ArrowRight className="w-3 h-3 text-slate-400 shrink-0" />
                <span className="font-medium text-slate-800 truncate">
                  {process.nodes.find((n) => n.id === selectedAssociation.targetId)?.name ||
                    (process.pools || []).find((p) => p.id === selectedAssociation.targetId)?.name ||
                    (process.textAnnotations || []).find((t) => t.id === selectedAssociation.targetId)
                      ?.elementId ||
                    selectedAssociation.targetId}
                </span>
              </div>
            </div>
          )}

          {selectedPool && (
            <div className="space-y-4">
              <EditablePanelTitle
                value={selectedPool.name}
                placeholder={selectedPool.elementId}
                subtitle="Pool / Participant"
                ariaLabel="Rename pool"
                onChange={(nextName) =>
                  onChangeProcess({
                    ...process,
                    pools: (process.pools || []).map((p) =>
                      p.id === selectedPool.id ? { ...p, name: nextName } : p
                    ),
                  })
                }
                rightSlot={
                  <button
                    type="button"
                    onClick={deleteSelected}
                    title="Delete pool"
                    className="text-slate-400 hover:text-red-600 cursor-pointer p-1"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                }
              />
              <ObjectDiagnosticsPanel
                diagnostics={diagnosticsByTarget.get(selectedPool.id) || []}
                onFix={onFixDiagnostic}
              />
              <div>
                <label className="block text-[11px] font-medium text-slate-700 mb-1">
                  Participant Element ID
                </label>
                <input
                  type="text"
                  value={selectedPool.elementId}
                  onChange={(e) =>
                    onChangeProcess({
                      ...process,
                      pools: (process.pools || []).map((p) =>
                        p.id === selectedPool.id ? { ...p, elementId: e.target.value } : p
                      ),
                    })
                  }
                  className="w-full px-2.5 py-1.5 text-xs font-mono border border-slate-200 rounded-md"
                />
              </div>
              <div>
                <label className="block text-[11px] font-medium text-slate-700 mb-1">
                  Process Ref
                </label>
                <input
                  type="text"
                  value={selectedPool.processRef || ''}
                  onChange={(e) =>
                    onChangeProcess({
                      ...process,
                      pools: (process.pools || []).map((p) =>
                        p.id === selectedPool.id ? { ...p, processRef: e.target.value } : p
                      ),
                    })
                  }
                  className="w-full px-2.5 py-1.5 text-xs font-mono border border-slate-200 rounded-md"
                />
              </div>
              <label className="flex items-center gap-2 text-xs text-slate-700 cursor-pointer">
                <input
                  type="checkbox"
                  checked={selectedPool.isHorizontal !== false}
                  onChange={(e) =>
                    onChangeProcess({
                      ...process,
                      pools: (process.pools || []).map((p) =>
                        p.id === selectedPool.id
                          ? { ...p, isHorizontal: e.target.checked }
                          : p
                      ),
                    })
                  }
                  className="rounded border-slate-300 text-blue-600"
                />
                <span>Horizontal Pool Orientation</span>
              </label>
              <div className="grid grid-cols-4 gap-1.5">
                {(['x', 'y', 'width', 'height'] as const).map((coordKey) => (
                  <div key={coordKey}>
                    <label className="block text-[10px] font-medium text-slate-500 uppercase mb-0.5">
                      {coordKey === 'width' ? 'W' : coordKey === 'height' ? 'H' : coordKey}
                    </label>
                    <input
                      type="number"
                      value={Math.round(selectedPool[coordKey])}
                      onChange={(e) => {
                        const num = Number(e.target.value);
                        if (!Number.isFinite(num)) return;
                        onChangeProcess({
                          ...process,
                          pools: (process.pools || []).map((p) =>
                            p.id === selectedPool.id
                              ? {
                                  ...p,
                                  [coordKey]:
                                    coordKey === 'width'
                                      ? Math.max(240, Math.round(num))
                                      : coordKey === 'height'
                                      ? Math.max(110, Math.round(num))
                                      : Math.max(10, Math.round(num)),
                                }
                              : p
                          ),
                        });
                      }}
                      className="w-full px-1.5 py-1 text-[11px] font-mono border border-slate-200 rounded"
                    />
                  </div>
                ))}
              </div>
              <div className="pt-3 border-t border-slate-200 space-y-2">
                <div className="flex items-center justify-between">
                  <p className="text-xs font-semibold text-slate-800">
                    Swimlanes ({selectedPool.lanes.length})
                  </p>
                  <button
                    type="button"
                    onClick={() => addLaneToPool(selectedPool)}
                    className="px-2 py-1 text-[11px] font-medium text-blue-700 bg-blue-50 hover:bg-blue-100 border border-blue-200 rounded flex items-center gap-1 cursor-pointer"
                  >
                    <Plus className="w-3 h-3" />
                    <span>Add Swimlane</span>
                  </button>
                </div>
                {selectedPool.lanes.length > 0 ? (
                  <div className="space-y-1.5">
                    {sortByAlpha(selectedPool.lanes, (l) => l.name || l.elementId).map((lane) => (
                      <button
                        key={lane.id}
                        type="button"
                        onClick={() => onSelectElement(lane.id)}
                        className="w-full text-left px-2.5 py-1.5 text-xs bg-slate-50 hover:bg-blue-50 border border-slate-200 rounded flex items-center justify-between cursor-pointer"
                      >
                        <span className="truncate font-medium text-slate-800">
                          {lane.name || lane.elementId}
                        </span>
                        <ArrowRight className="w-3 h-3 text-slate-400 shrink-0" />
                      </button>
                    ))}
                  </div>
                ) : (
                  <p className="text-[11px] text-slate-500">
                    Drag the pool edges or corners on the canvas to resize it, or add swimlanes.
                  </p>
                )}
              </div>
            </div>
          )}

          {selectedLaneInfo && (
            <div className="space-y-4">
              <EditablePanelTitle
                value={selectedLaneInfo.lane.name}
                placeholder={selectedLaneInfo.lane.elementId}
                subtitle={`Swimlane (${selectedLaneInfo.pool.name || selectedLaneInfo.pool.elementId})`}
                ariaLabel="Rename swimlane"
                onChange={(nextName) =>
                  onChangeProcess({
                    ...process,
                    pools: (process.pools || []).map((p) =>
                      p.id === selectedLaneInfo.pool.id
                        ? {
                            ...p,
                            lanes: p.lanes.map((l) =>
                              l.id === selectedLaneInfo.lane.id
                                ? { ...l, name: nextName }
                                : l
                            ),
                          }
                        : p
                    ),
                  })
                }
                rightSlot={
                  <button
                    type="button"
                    onClick={deleteSelected}
                    title="Delete lane"
                    className="text-slate-400 hover:text-red-600 cursor-pointer p-1"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                }
              />
              <ObjectDiagnosticsPanel
                diagnostics={diagnosticsByTarget.get(selectedLaneInfo.lane.id) || []}
                onFix={onFixDiagnostic}
              />
              <div>
                <label className="block text-[11px] font-medium text-slate-700 mb-1">
                  Lane Element ID
                </label>
                <input
                  type="text"
                  value={selectedLaneInfo.lane.elementId}
                  onChange={(e) =>
                    onChangeProcess({
                      ...process,
                      pools: (process.pools || []).map((p) =>
                        p.id === selectedLaneInfo.pool.id
                          ? {
                              ...p,
                              lanes: p.lanes.map((l) =>
                                l.id === selectedLaneInfo.lane.id
                                  ? { ...l, elementId: e.target.value }
                                  : l
                              ),
                            }
                          : p
                      ),
                    })
                  }
                  className="w-full px-2.5 py-1.5 text-xs font-mono border border-slate-200 rounded-md"
                />
              </div>
              <div className="grid grid-cols-4 gap-1.5">
                {(['x', 'y', 'width', 'height'] as const).map((coordKey) => (
                  <div key={coordKey}>
                    <label className="block text-[10px] font-medium text-slate-500 uppercase mb-0.5">
                      {coordKey === 'width' ? 'W' : coordKey === 'height' ? 'H' : coordKey}
                    </label>
                    <input
                      type="number"
                      value={Math.round(selectedLaneInfo.lane[coordKey])}
                      onChange={(e) => {
                        const num = Number(e.target.value);
                        if (!Number.isFinite(num)) return;
                        onChangeProcess({
                          ...process,
                          pools: (process.pools || []).map((p) =>
                            p.id === selectedLaneInfo.pool.id
                              ? {
                                  ...p,
                                  lanes: p.lanes.map((l) =>
                                    l.id === selectedLaneInfo.lane.id
                                      ? {
                                          ...l,
                                          [coordKey]: Math.max(20, Math.round(num)),
                                        }
                                      : l
                                  ),
                                }
                              : p
                          ),
                        });
                      }}
                      className="w-full px-1.5 py-1 text-[11px] font-mono border border-slate-200 rounded"
                    />
                  </div>
                ))}
              </div>
              <button
                type="button"
                onClick={() => onSelectElement(selectedLaneInfo.pool.id)}
                className="text-xs text-blue-600 hover:underline flex items-center gap-1 cursor-pointer"
              >
                <span>Inspect Parent Pool</span>
                <ArrowRight className="w-3 h-3" />
              </button>
            </div>
          )}

          {selectedTextAnnotation && (
            <div className="space-y-4">
              <EditablePanelTitle
                value={selectedTextAnnotation.text}
                multiline
                placeholder="Empty text annotation"
                subtitle="Text Annotation"
                ariaLabel="Edit text annotation"
                onChange={(nextText) =>
                  onChangeProcess({
                    ...process,
                    textAnnotations: (process.textAnnotations || []).map((a) =>
                      a.id === selectedTextAnnotation.id
                        ? { ...a, text: nextText }
                        : a
                    ),
                  })
                }
                rightSlot={
                  <button
                    type="button"
                    onClick={deleteSelected}
                    title="Delete annotation"
                    className="text-slate-400 hover:text-red-600 cursor-pointer p-1"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                }
              />
              <ObjectDiagnosticsPanel
                diagnostics={diagnosticsByTarget.get(selectedTextAnnotation.id) || []}
                onFix={onFixDiagnostic}
              />
              <div>
                <label className="block text-[11px] font-medium text-slate-700 mb-1">
                  Annotation Element ID
                </label>
                <input
                  type="text"
                  value={selectedTextAnnotation.elementId}
                  onChange={(e) =>
                    onChangeProcess({
                      ...process,
                      textAnnotations: (process.textAnnotations || []).map((a) =>
                        a.id === selectedTextAnnotation.id
                          ? { ...a, elementId: e.target.value }
                          : a
                      ),
                    })
                  }
                  className="w-full px-2.5 py-1.5 text-xs font-mono border border-slate-200 rounded-md"
                />
              </div>
              <div className="grid grid-cols-4 gap-1.5">
                {(['x', 'y', 'width', 'height'] as const).map((coordKey) => (
                  <div key={coordKey}>
                    <label className="block text-[10px] font-medium text-slate-500 uppercase mb-0.5">
                      {coordKey === 'width' ? 'W' : coordKey === 'height' ? 'H' : coordKey}
                    </label>
                    <input
                      type="number"
                      value={Math.round(selectedTextAnnotation[coordKey])}
                      onChange={(e) => {
                        const num = Number(e.target.value);
                        if (!Number.isFinite(num)) return;
                        onChangeProcess({
                          ...process,
                          textAnnotations: (process.textAnnotations || []).map((a) =>
                            a.id === selectedTextAnnotation.id
                              ? {
                                  ...a,
                                  [coordKey]:
                                    coordKey === 'width' || coordKey === 'height'
                                      ? Math.max(40, Math.round(num))
                                      : Math.max(12, Math.round(num)),
                                }
                              : a
                          ),
                        });
                      }}
                      className="w-full px-1.5 py-1 text-[11px] font-mono border border-slate-200 rounded"
                    />
                  </div>
                ))}
              </div>
            </div>
          )}
        </aside>
      </div>

      {taskCreationKind && (
        <TaskCreationModal
          open={Boolean(taskCreationKind)}
          taskKind={taskCreationKind}
          dmnModel={dmnModel}
          onConfirm={handleConfirmTaskCreation}
          onClose={() => {
            pendingDropPosRef.current = null;
            setTaskCreationKind(null);
          }}
        />
      )}
    </div>
  );
}
