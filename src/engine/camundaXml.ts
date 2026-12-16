import {
  BpmnEdge,
  BpmnExecutionListener,
  BpmnFormField,
  BpmnMultiInstanceConfig,
  BpmnNode,
  BpmnNodeType,
  BpmnProcess,
  BpmnTaskListener,
  CamundaMapDecisionResult,
  CamundaTypeRef,
  ConsistencyRuleSettings,
  DatabaseSource,
  DmnCollectAggregator,
  DmnDecisionTable,
  DmnDrdGraph,
  DmnHitPolicy,
  DmnInputColumn,
  DmnInputData,
  DmnKnowledgeSource,
  DmnModel,
  DmnOutputColumn,
  DmnRequirementEdge,
  DmnRuleRow,
  EngineTargetProfile,
  ProcessSchema,
  SchemaField,
  SchemaFieldType,
  ServiceImplementationType,
  VariableMapping,
  VersionedBindingKind,
  WorkspaceProject,
} from '../types/model';
import { mergeConsistencyRules } from './consistencyRules';
import { ensureDecisionMinimumStructure, ensureDmnDrds } from './dmnDefaults';
import { generateMeaningfulId } from './idGenerator';
import { normalizeBooleanKeywords, normalizeDmnBooleanCell } from './juel';
import {
  computeEdgeLabelLayout,
  getBpmnShapeKind,
  getEdgeOrthogonalPoints,
  intersectRayWithShapePerimeter,
  NodeRect,
  PerimeterShape,
  projectPointToPolylineT,
} from './orthogonalRouting';
import { replaceReferences } from './referenceSync';
import {
  addVariableToSchema,
  deriveDatabaseTableData,
  flattenSchemaVariables,
  humanizeVariableName,
  jsonSchemaToProcessSchema,
} from './schemaSync';

export interface OperatonCompanionData {
  format: 'operaton-modeler-data';
  version: string;
  project?: {
    name?: string;
    description?: string;
    engineProfile?: EngineTargetProfile;
    consistencyRules?: Partial<ConsistencyRuleSettings>;
  };
  databaseSources: DatabaseSource[];
  dmnMetadata?: {
    drds?: { id: string; name: string }[];
    activeDrdId?: string;
    decisions?: {
      decisionKey: string;
      drdId?: string;
      decisionKind?: 'decisionTable' | 'literalExpression';
      expressionLanguage?: 'feel';
      expressionText?: string;
      resultVariable?: string;
      mapDecisionResult?: CamundaMapDecisionResult;
      historyTimeToLive?: string;
      versionTag?: string;
      description?: string;
      annotation?: string;
      inputs?: {
        id?: string;
        label?: string;
        inputMode?: 'variable' | 'expression';
        inputExpression?: string;
        inputVariable?: string;
        typeRef?: CamundaTypeRef;
        schemaPath: string;
        sourceKind?: 'process' | 'database' | 'dmnOutput';
      }[];
      outputs?: { id?: string; label?: string; name: string; schemaPath: string; typeRef?: CamundaTypeRef; allowedValues?: string[] }[];
    }[];
    inputData?: {
      key: string;
      drdId?: string;
      annotation?: string;
    }[];
    knowledgeSources?: {
      key: string;
      drdId?: string;
      databaseSourceId?: string;
      description?: string;
      annotation?: string;
    }[];
  };
}

export function exportProjectCompanionJson(project: WorkspaceProject): string {
  const normalizedDatabases: DatabaseSource[] = project.databaseSources.map((db) => {
    const { columns, rows } = deriveDatabaseTableData(db);
    return {
      ...db,
      columns,
      rows,
    };
  });

  const payload: OperatonCompanionData = {
    format: 'operaton-modeler-data',
    version: '1.0.0',
    project: {
      name: project.name,
      description: project.description,
      engineProfile: project.engineProfile || 'operaton',
      consistencyRules: project.consistencyRules,
    },
    databaseSources: normalizedDatabases,
    dmnMetadata: {
      drds: project.dmnModel.drds,
      activeDrdId: project.dmnModel.activeDrdId,
      decisions: project.dmnModel.decisions.map((dec) => ({
        decisionKey: dec.decisionKey,
        drdId: dec.drdId,
        decisionKind: dec.decisionKind,
        expressionLanguage: dec.expressionLanguage,
        expressionText: dec.expressionText,
        resultVariable: dec.resultVariable,
        mapDecisionResult: dec.mapDecisionResult,
        historyTimeToLive: dec.historyTimeToLive,
        versionTag: dec.versionTag,
        description: dec.description,
        annotation: dec.annotation,
        inputs: dec.inputs.map((inp) => ({
          id: inp.id,
          label: inp.label,
          inputMode: inp.inputMode,
          inputExpression: inp.inputExpression,
          inputVariable: inp.inputVariable,
          typeRef: inp.typeRef,
          schemaPath: inp.schemaPath,
          sourceKind: inp.sourceKind,
        })),
        outputs: dec.outputs.map((out) => ({
          id: out.id,
          label: out.label,
          name: out.name,
          schemaPath: out.schemaPath,
          typeRef: out.typeRef,
          allowedValues: out.allowedValues,
        })),
      })),
      inputData: project.dmnModel.inputData
        .filter((inp) => Boolean(inp.annotation || inp.drdId))
        .map((inp) => ({
          key: inp.key,
          drdId: inp.drdId,
          annotation: inp.annotation,
        })),
      knowledgeSources: project.dmnModel.knowledgeSources.map((ks) => ({
        key: ks.key,
        drdId: ks.drdId,
        databaseSourceId: ks.databaseSourceId,
        description: ks.description,
        annotation: ks.annotation,
      })),
    },
  };

  return JSON.stringify(payload, null, 2);
}

function escapeXml(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

export function defaultBpmnNodeSize(type: BpmnNodeType): { w: number; h: number } {
  if (type === 'startEvent' || type === 'endEvent' || type === 'intermediateCatchEvent' || type === 'intermediateThrowEvent' || type === 'boundaryEvent') {
    return { w: 36, h: 36 };
  }
  if (
    type === 'exclusiveGateway' ||
    type === 'parallelGateway' ||
    type === 'inclusiveGateway' ||
    type === 'eventBasedGateway' ||
    type === 'complexGateway'
  ) {
    return { w: 50, h: 50 };
  }
  if (type === 'dataObjectReference') return { w: 36, h: 50 };
  if (type === 'dataStoreReference') return { w: 50, h: 50 };
  if (type === 'subProcess') return { w: 156, h: 80 };
  return { w: 156, h: 80 };
}

function getEffectiveBpmnBox(node: BpmnNode): { w: number; h: number } {
  const def = defaultBpmnNodeSize(node.type);
  return {
    w: node.width && node.width > 0 ? node.width : def.w,
    h: node.height && node.height > 0 ? node.height : def.h,
  };
}

function eventDefinitionXmlTag(def?: BpmnNode['eventDefinition']): string | null {
  switch (def) {
    case 'timer':
      return 'bpmn:timerEventDefinition';
    case 'message':
      return 'bpmn:messageEventDefinition';
    case 'signal':
      return 'bpmn:signalEventDefinition';
    case 'error':
      return 'bpmn:errorEventDefinition';
    case 'escalation':
      return 'bpmn:escalationEventDefinition';
    case 'conditional':
      return 'bpmn:conditionalEventDefinition';
    case 'terminate':
      return 'bpmn:terminateEventDefinition';
    case 'link':
      return 'bpmn:linkEventDefinition';
    case 'compensate':
      return 'bpmn:compensateEventDefinition';
    case 'cancel':
      return 'bpmn:cancelEventDefinition';
    default:
      return null;
  }
}

function emitExecutionListenerLines(
  listeners: BpmnExecutionListener[],
  extPrefix: string,
  indent: string,
  lines: string[]
) {
  for (const lst of listeners) {
    const attrParts = [`event="${escapeXml(lst.event)}"`];
    if (lst.implementationType === 'delegateExpression') {
      attrParts.push(`delegateExpression="${escapeXml(lst.implementation)}"`);
    } else if (lst.implementationType === 'expression') {
      attrParts.push(`expression="${escapeXml(lst.implementation)}"`);
    } else {
      attrParts.push(`class="${escapeXml(lst.implementation)}"`);
    }
    lines.push(`${indent}<${extPrefix}:executionListener ${attrParts.join(' ')} />`);
  }
}

function emitTaskListenerLines(
  listeners: BpmnTaskListener[],
  extPrefix: string,
  indent: string,
  lines: string[]
) {
  for (const lst of listeners) {
    const attrParts = [`event="${escapeXml(lst.event)}"`];
    if (lst.implementationType === 'delegateExpression') {
      attrParts.push(`delegateExpression="${escapeXml(lst.implementation)}"`);
    } else if (lst.implementationType === 'expression') {
      attrParts.push(`expression="${escapeXml(lst.implementation)}"`);
    } else {
      attrParts.push(`class="${escapeXml(lst.implementation)}"`);
    }
    if (lst.listenerId) {
      attrParts.push(`id="${escapeXml(lst.listenerId)}"`);
    }
    lines.push(`${indent}<${extPrefix}:taskListener ${attrParts.join(' ')} />`);
  }
}

export function exportBpmnXml(
  process: BpmnProcess,
  engineProfile: EngineTargetProfile = 'operaton',
  dmnModel?: DmnModel,
  allProcesses?: BpmnProcess[]
): string {
  const decisionByRef = new Map<string, DmnDecisionTable>();
  if (dmnModel) {
    for (const d of dmnModel.decisions) {
      if (d.decisionKey) decisionByRef.set(d.decisionKey, d);
      decisionByRef.set(d.id, d);
    }
  }
  const processByKey = new Map<string, BpmnProcess>();
  if (allProcesses) {
    for (const p of allProcesses) {
      if (p.processKey) processByKey.set(p.processKey, p);
    }
  }
  const extPrefix = engineProfile === 'operaton' ? 'operaton' : 'camunda';
  const extNamespace =
    engineProfile === 'operaton'
      ? 'http://operaton.org/schema/1.0/bpmn'
      : 'http://camunda.org/schema/1.0/bpmn';
  const exporterName = engineProfile === 'operaton' ? 'Operaton modeler' : 'Camunda Modeler';
  const lines: string[] = [];
  lines.push('<?xml version="1.0" encoding="UTF-8"?>');
  lines.push(
    `<bpmn:definitions xmlns:bpmn="http://www.omg.org/spec/BPMN/20100524/MODEL" xmlns:bpmndi="http://www.omg.org/spec/BPMN/20100524/DI" xmlns:dc="http://www.omg.org/spec/DD/20100524/DC" xmlns:di="http://www.omg.org/spec/DD/20100524/DI" xmlns:${extPrefix}="${extNamespace}" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" id="Definitions_${escapeXml(process.processKey)}" targetNamespace="http://bpmn.io/schema/bpmn" exporter="${exporterName}" exporterVersion="1.0.0">`
  );

  // Global error, signal, and escalation definitions referenced by BPMN events
  const errorDefs = new Map<string, { id: string; code: string; name: string }>();
  const signalDefs = new Map<string, { id: string; name: string }>();
  const escalationDefs = new Map<string, { id: string; code: string; name: string }>();

  for (const n of process.nodes) {
    if (n.eventDefinition === 'error') {
      const code = (n.errorCode || n.eventDetailText || `ERR_${n.elementId}`).trim();
      if (!errorDefs.has(code)) {
        const cleanId = `Error_${errorDefs.size + 1}_${code.replace(/[^a-zA-Z0-9_]/g, '_')}`;
        errorDefs.set(code, { id: cleanId, code, name: code });
      }
    } else if (n.eventDefinition === 'signal') {
      const sigName = (n.signalName || n.eventDetailText || `Signal_${n.elementId}`).trim();
      if (!signalDefs.has(sigName)) {
        const cleanId = `Signal_${signalDefs.size + 1}_${sigName.replace(/[^a-zA-Z0-9_]/g, '_')}`;
        signalDefs.set(sigName, { id: cleanId, name: sigName });
      }
    } else if (n.eventDefinition === 'escalation') {
      const escCode = (n.escalationCode || n.eventDetailText || `ESC_${n.elementId}`).trim();
      if (!escalationDefs.has(escCode)) {
        const cleanId = `Escalation_${escalationDefs.size + 1}_${escCode.replace(/[^a-zA-Z0-9_]/g, '_')}`;
        escalationDefs.set(escCode, { id: cleanId, code: escCode, name: escCode });
      }
    }
  }

  for (const err of errorDefs.values()) {
    lines.push(
      `  <bpmn:error id="${escapeXml(err.id)}" name="${escapeXml(err.name)}" errorCode="${escapeXml(err.code)}" />`
    );
  }
  for (const sig of signalDefs.values()) {
    lines.push(`  <bpmn:signal id="${escapeXml(sig.id)}" name="${escapeXml(sig.name)}" />`);
  }
  for (const esc of escalationDefs.values()) {
    lines.push(
      `  <bpmn:escalation id="${escapeXml(esc.id)}" name="${escapeXml(esc.name)}" escalationCode="${escapeXml(esc.code)}" />`
    );
  }

  const hasPools = Boolean(process.pools && process.pools.length > 0);
  const collabId = `Collaboration_${process.processKey}`;

  if (hasPools && process.pools) {
    lines.push(`  <bpmn:collaboration id="${escapeXml(collabId)}">`);
    for (const pool of process.pools) {
      lines.push(
        `    <bpmn:participant id="${escapeXml(pool.elementId)}" name="${escapeXml(pool.name)}" processRef="${escapeXml(pool.processRef || process.processKey)}" />`
      );
    }
    const nodeByIdCollab = new Map(process.nodes.map((n) => [n.id, n]));
    for (const assoc of process.associations || []) {
      if (assoc.kind !== 'messageFlow') continue;
      const src = nodeByIdCollab.get(assoc.sourceId) || process.pools.find((p) => p.id === assoc.sourceId);
      const tgt = nodeByIdCollab.get(assoc.targetId) || process.pools.find((p) => p.id === assoc.targetId);
      if (!src || !tgt) continue;
      const nameAttr = assoc.name ? ` name="${escapeXml(assoc.name)}"` : '';
      lines.push(
        `    <bpmn:messageFlow id="${escapeXml(assoc.elementId)}"${nameAttr} sourceRef="${escapeXml(src.elementId)}" targetRef="${escapeXml(tgt.elementId)}" />`
      );
    }
    lines.push('  </bpmn:collaboration>');
  }

  const procAttrs: string[] = [
    `id="${escapeXml(process.processKey)}"`,
    `name="${escapeXml(process.name)}"`,
    `isExecutable="${process.isExecutable ? 'true' : 'false'}"`,
  ];
  const procTtl = (process.historyTimeToLive ?? 'P180D').trim();
  if (procTtl && engineProfile !== 'camunda8') {
    procAttrs.push(`${extPrefix}:historyTimeToLive="${escapeXml(procTtl)}"`);
  }
  if (process.versionTag?.trim() && engineProfile !== 'camunda8') {
    procAttrs.push(`${extPrefix}:versionTag="${escapeXml(process.versionTag.trim())}"`);
  }
  if (process.candidateStarterGroups?.trim() && engineProfile !== 'camunda8') {
    procAttrs.push(`${extPrefix}:candidateStarterGroups="${escapeXml(process.candidateStarterGroups.trim())}"`);
  }
  if (process.candidateStarterUsers?.trim() && engineProfile !== 'camunda8') {
    procAttrs.push(`${extPrefix}:candidateStarterUsers="${escapeXml(process.candidateStarterUsers.trim())}"`);
  }
  if (process.jobPriority?.trim() && engineProfile !== 'camunda8') {
    procAttrs.push(`${extPrefix}:jobPriority="${escapeXml(process.jobPriority.trim())}"`);
  }

  lines.push(`  <bpmn:process ${procAttrs.join(' ')}>`);

  const procListeners = process.executionListeners || [];
  const procRawExts = process.rawExtensionXml || [];
  if (procListeners.length > 0 || procRawExts.length > 0) {
    lines.push('    <bpmn:extensionElements>');
    if (procListeners.length > 0) {
      emitExecutionListenerLines(procListeners, extPrefix, '      ', lines);
    }
    for (const raw of procRawExts) {
      lines.push(`      ${raw}`);
    }
    lines.push('    </bpmn:extensionElements>');
  }

  if (hasPools && process.pools?.some((p) => p.lanes.length > 0)) {
    const allLanes = process.pools.flatMap((p) => p.lanes);
    lines.push('    <bpmn:laneSet id="LaneSet_1">');
    for (const lane of allLanes) {
      lines.push(`      <bpmn:lane id="${escapeXml(lane.elementId)}" name="${escapeXml(lane.name)}">`);
      for (const n of process.nodes.filter((node) => node.laneId === lane.id)) {
        lines.push(`        <bpmn:flowNodeRef>${escapeXml(n.elementId)}</bpmn:flowNodeRef>`);
      }
      lines.push('      </bpmn:lane>');
    }
    lines.push('    </bpmn:laneSet>');
  }

  const nodeById = new Map(process.nodes.map((n) => [n.id, n]));
  const annById = new Map((process.textAnnotations || []).map((a) => [a.id, a]));

  const emitNode = (node: BpmnNode, indent: string) => {
    const incoming = process.edges.filter((e) => e.targetId === node.id);
    const outgoing = process.edges.filter((e) => e.sourceId === node.id);
    const tag = node.type === 'expressionTask' ? 'bpmn:businessRuleTask' : `bpmn:${node.type}`;

    const liveNodeName =
      (node.type === 'businessRuleTask' || node.type === 'expressionTask') &&
      node.decisionRef
        ? decisionByRef.get(node.decisionRef)?.name || node.name
        : node.type === 'callActivity' && node.calledElement
        ? processByKey.get(node.calledElement)?.name || node.name
        : node.name;
    const attrs: string[] = [
      `id="${escapeXml(node.elementId)}"`,
      `name="${escapeXml(liveNodeName)}"`,
    ];

    if (engineProfile !== 'camunda8') {
      if (node.asyncBefore) attrs.push(`${extPrefix}:asyncBefore="true"`);
      if (node.asyncAfter) attrs.push(`${extPrefix}:asyncAfter="true"`);
      if (node.exclusive === false && (node.asyncBefore || node.asyncAfter)) {
        attrs.push(`${extPrefix}:exclusive="false"`);
      }
      if (node.jobPriority?.trim()) {
        attrs.push(`${extPrefix}:jobPriority="${escapeXml(node.jobPriority.trim())}"`);
      }
    }

    if (node.type === 'businessRuleTask' || node.type === 'expressionTask') {
      if (node.decisionRef) attrs.push(`${extPrefix}:decisionRef="${escapeXml(node.decisionRef)}"`);
      if (node.decisionRefBinding && node.decisionRefBinding !== 'latest') {
        attrs.push(`${extPrefix}:decisionRefBinding="${escapeXml(node.decisionRefBinding)}"`);
      }
      if (node.decisionRefBinding === 'version' && node.decisionRefVersion?.trim()) {
        attrs.push(`${extPrefix}:decisionRefVersion="${escapeXml(node.decisionRefVersion.trim())}"`);
      }
      if (node.decisionRefBinding === 'versionTag' && node.decisionRefVersionTag?.trim()) {
        attrs.push(`${extPrefix}:decisionRefVersionTag="${escapeXml(node.decisionRefVersionTag.trim())}"`);
      }
      if (node.decisionRefTenantId?.trim()) {
        attrs.push(`${extPrefix}:decisionRefTenantId="${escapeXml(node.decisionRefTenantId.trim())}"`);
      }
      if (node.resultVariable) attrs.push(`${extPrefix}:resultVariable="${escapeXml(node.resultVariable)}"`);
      if (node.mapDecisionResult) attrs.push(`${extPrefix}:mapDecisionResult="${escapeXml(node.mapDecisionResult)}"`);
    }
    if (node.type === 'serviceTask' || node.type === 'sendTask') {
      const implType = node.implementationType;
      if (implType === 'class' && node.className?.trim()) {
        attrs.push(`${extPrefix}:class="${escapeXml(node.className.trim())}"`);
      } else if (implType === 'expression' && node.expression?.trim()) {
        attrs.push(`${extPrefix}:expression="${escapeXml(node.expression.trim())}"`);
        if (node.resultVariable?.trim()) {
          attrs.push(`${extPrefix}:resultVariable="${escapeXml(node.resultVariable.trim())}"`);
        }
      } else if (implType === 'delegateExpression' && node.delegateExpression?.trim()) {
        attrs.push(`${extPrefix}:delegateExpression="${escapeXml(node.delegateExpression.trim())}"`);
      } else if (node.topic?.trim()) {
        attrs.push(`${extPrefix}:type="external"`, `${extPrefix}:topic="${escapeXml(node.topic.trim())}"`);
      } else if (node.delegateExpression?.trim()) {
        attrs.push(`${extPrefix}:delegateExpression="${escapeXml(node.delegateExpression.trim())}"`);
      } else if (node.className?.trim()) {
        attrs.push(`${extPrefix}:class="${escapeXml(node.className.trim())}"`);
      } else if (node.expression?.trim()) {
        attrs.push(`${extPrefix}:expression="${escapeXml(node.expression.trim())}"`);
      }
    }
    if (node.type === 'scriptTask' && node.scriptFormat) {
      attrs.push(`scriptFormat="${escapeXml(node.scriptFormat)}"`);
    }
    if (node.type === 'callActivity') {
      if (node.calledElement) attrs.push(`calledElement="${escapeXml(node.calledElement)}"`);
      if (engineProfile !== 'camunda8') {
        if (node.calledElementBinding && node.calledElementBinding !== 'latest') {
          attrs.push(`${extPrefix}:calledElementBinding="${escapeXml(node.calledElementBinding)}"`);
        }
        if (node.calledElementBinding === 'version' && node.calledElementVersion?.trim()) {
          attrs.push(`${extPrefix}:calledElementVersion="${escapeXml(node.calledElementVersion.trim())}"`);
        }
        if (node.calledElementBinding === 'versionTag' && node.calledElementVersionTag?.trim()) {
          attrs.push(`${extPrefix}:calledElementVersionTag="${escapeXml(node.calledElementVersionTag.trim())}"`);
        }
        if (node.calledElementTenantId?.trim()) {
          attrs.push(`${extPrefix}:calledElementTenantId="${escapeXml(node.calledElementTenantId.trim())}"`);
        }
      }
    }
    if (node.type === 'userTask') {
      if (node.assignee?.trim()) attrs.push(`${extPrefix}:assignee="${escapeXml(node.assignee.trim())}"`);
      if (node.candidateUsers?.trim()) attrs.push(`${extPrefix}:candidateUsers="${escapeXml(node.candidateUsers.trim())}"`);
      if (node.candidateGroups?.trim()) attrs.push(`${extPrefix}:candidateGroups="${escapeXml(node.candidateGroups.trim())}"`);
      if (node.dueDate?.trim()) attrs.push(`${extPrefix}:dueDate="${escapeXml(node.dueDate.trim())}"`);
      if (node.followUpDate?.trim()) attrs.push(`${extPrefix}:followUpDate="${escapeXml(node.followUpDate.trim())}"`);
      if (node.priority?.trim()) attrs.push(`${extPrefix}:priority="${escapeXml(node.priority.trim())}"`);
      if (node.formKey?.trim()) attrs.push(`${extPrefix}:formKey="${escapeXml(node.formKey.trim())}"`);
      if (node.formRef?.trim()) {
        attrs.push(`${extPrefix}:formRef="${escapeXml(node.formRef.trim())}"`);
        if (node.formRefBinding && node.formRefBinding !== 'latest') {
          attrs.push(`${extPrefix}:formRefBinding="${escapeXml(node.formRefBinding)}"`);
        }
      }
    }
    if (
      node.type === 'exclusiveGateway' ||
      node.type === 'inclusiveGateway' ||
      node.type === 'complexGateway'
    ) {
      const defEdge = outgoing.find((e) => e.isDefault);
      if (defEdge) attrs.push(`default="${escapeXml(defEdge.elementId)}"`);
    }
    if (node.type === 'boundaryEvent') {
      const host = node.attachedToNodeId ? nodeById.get(node.attachedToNodeId) : undefined;
      const hostElId = host?.elementId || node.attachedToElementId;
      if (hostElId) attrs.push(`attachedToRef="${escapeXml(hostElId)}"`);
      if (node.cancelActivity === false) attrs.push('cancelActivity="false"');
    }
    if (node.type === 'startEvent' && node.cancelActivity === false) {
      attrs.push('isInterrupting="false"');
    }
    if (
      (node.type === 'startEvent' ||
        node.type === 'intermediateCatchEvent' ||
        node.type === 'boundaryEvent') &&
      node.eventDefinition === 'parallelMultiple'
    ) {
      attrs.push('parallelMultiple="true"');
    }

    lines.push(`${indent}<${tag} ${attrs.join(' ')}>`);

    if (node.annotation) {
      lines.push(`${indent}  <bpmn:documentation>${escapeXml(node.annotation)}</bpmn:documentation>`);
    }

    const hasIo = node.inputMappings.length > 0 || node.outputMappings.length > 0;
    const hasForm = node.type === 'userTask' && node.formFields && node.formFields.length > 0;
    const isExprTask = node.type === 'expressionTask';
    const hasRetry = Boolean(node.jobRetryTimeCycle?.trim() && (node.asyncBefore || node.asyncAfter));
    const execListeners = node.executionListeners || [];
    const taskListeners = node.type === 'userTask' ? node.taskListeners || [] : [];
    const hasCallAllVars = node.type === 'callActivity' && Boolean(node.inheritVariables);
    const rawExts = node.rawExtensionXml || [];

    if (
      hasIo ||
      hasForm ||
      isExprTask ||
      hasRetry ||
      execListeners.length > 0 ||
      taskListeners.length > 0 ||
      hasCallAllVars ||
      rawExts.length > 0
    ) {
      lines.push(`${indent}  <bpmn:extensionElements>`);
      if (isExprTask) {
        lines.push(`${indent}    <${extPrefix}:properties>`);
        lines.push(`${indent}      <${extPrefix}:property name="taskKind" value="expressionTask" />`);
        lines.push(`${indent}    </${extPrefix}:properties>`);
      }
      if (hasRetry && node.jobRetryTimeCycle) {
        lines.push(
          `${indent}    <${extPrefix}:failedJobRetryTimeCycle>${escapeXml(node.jobRetryTimeCycle.trim())}</${extPrefix}:failedJobRetryTimeCycle>`
        );
      }
      if (hasCallAllVars) {
        lines.push(`${indent}    <${extPrefix}:in variables="all" />`);
        lines.push(`${indent}    <${extPrefix}:out variables="all" />`);
      }
      if (execListeners.length > 0) {
        emitExecutionListenerLines(execListeners, extPrefix, `${indent}    `, lines);
      }
      if (taskListeners.length > 0) {
        emitTaskListenerLines(taskListeners, extPrefix, `${indent}    `, lines);
      }
      if (hasIo) {
        if (node.type === 'callActivity') {
          for (const inp of node.inputMappings) {
            lines.push(
              `${indent}    <${extPrefix}:in sourceExpression="${escapeXml(inp.expression || `\${${inp.schemaPath}}`)}" target="${escapeXml(inp.localName)}" />`
            );
          }
          for (const out of node.outputMappings) {
            lines.push(
              `${indent}    <${extPrefix}:out source="${escapeXml(out.localName)}" target="${escapeXml(out.schemaPath)}" />`
            );
          }
        } else {
          lines.push(`${indent}    <${extPrefix}:inputOutput>`);
          for (const inp of node.inputMappings) {
            lines.push(
              `${indent}      <${extPrefix}:inputParameter name="${escapeXml(inp.localName)}">${escapeXml(inp.expression || `\${${inp.schemaPath}}`)}</${extPrefix}:inputParameter>`
            );
          }
          for (const out of node.outputMappings) {
            lines.push(
              `${indent}      <${extPrefix}:outputParameter name="${escapeXml(out.schemaPath)}">${escapeXml(out.expression || `\${${out.localName}}`)}</${extPrefix}:outputParameter>`
            );
          }
          lines.push(`${indent}    </${extPrefix}:inputOutput>`);
        }
      }
      if (hasForm && node.formFields) {
        lines.push(`${indent}    <${extPrefix}:formData>`);
        for (const ff of node.formFields) {
          lines.push(
            `${indent}      <${extPrefix}:formField id="${escapeXml(ff.schemaPath)}" label="${escapeXml(ff.label)}" type="${escapeXml(ff.type)}" />`
          );
        }
        lines.push(`${indent}    </${extPrefix}:formData>`);
      }
      for (const raw of rawExts) {
        lines.push(`${indent}    ${raw}`);
      }
      lines.push(`${indent}  </bpmn:extensionElements>`);
    }

    if (node.type === 'scriptTask' && node.script) {
      lines.push(`${indent}  <bpmn:script>${escapeXml(node.script)}</bpmn:script>`);
    }

    for (const inc of incoming) {
      lines.push(`${indent}  <bpmn:incoming>${escapeXml(inc.elementId)}</bpmn:incoming>`);
    }
    for (const out of outgoing) {
      lines.push(`${indent}  <bpmn:outgoing>${escapeXml(out.elementId)}</bpmn:outgoing>`);
    }

    if (node.multiInstance && node.multiInstance.mode !== 'none') {
      const mi = node.multiInstance;
      const miSeqAttr = mi.mode === 'sequential' ? ' isSequential="true"' : '';
      const miAttrs: string[] = [];
      if (mi.collection?.trim()) {
        miAttrs.push(`${extPrefix}:collection="${escapeXml(mi.collection.trim())}"`);
      }
      if (mi.elementVariable?.trim()) {
        miAttrs.push(`${extPrefix}:elementVariable="${escapeXml(mi.elementVariable.trim())}"`);
      }
      const miExtra = miAttrs.length > 0 ? ` ${miAttrs.join(' ')}` : '';
      lines.push(`${indent}  <bpmn:multiInstanceLoopCharacteristics${miSeqAttr}${miExtra}>`);
      if (mi.loopCardinality?.trim()) {
        lines.push(
          `${indent}    <bpmn:loopCardinality xsi:type="bpmn:tFormalExpression">${escapeXml(mi.loopCardinality.trim())}</bpmn:loopCardinality>`
        );
      }
      if (mi.completionCondition?.trim()) {
        lines.push(
          `${indent}    <bpmn:completionCondition xsi:type="bpmn:tFormalExpression">${escapeXml(mi.completionCondition.trim())}</bpmn:completionCondition>`
        );
      }
      lines.push(`${indent}  </bpmn:multiInstanceLoopCharacteristics>`);
    }

    const evDefTag = eventDefinitionXmlTag(node.eventDefinition);
    if (
      node.eventDefinition === 'multiple' ||
      node.eventDefinition === 'parallelMultiple'
    ) {
      lines.push(`${indent}  <bpmn:messageEventDefinition id="EventDef_${escapeXml(node.elementId)}_1" />`);
      lines.push(`${indent}  <bpmn:signalEventDefinition id="EventDef_${escapeXml(node.elementId)}_2" />`);
    } else if (evDefTag) {
      if (node.eventDefinition === 'timer') {
        const timerVal = node.eventDetailText?.trim();
        const timerTag =
          node.timerType === 'cycle'
            ? 'bpmn:timeCycle'
            : node.timerType === 'date'
            ? 'bpmn:timeDate'
            : 'bpmn:timeDuration';
        if (timerVal) {
          lines.push(`${indent}  <${evDefTag} id="EventDef_${escapeXml(node.elementId)}">`);
          lines.push(`${indent}    <${timerTag} xsi:type="bpmn:tFormalExpression">${escapeXml(timerVal)}</${timerTag}>`);
          lines.push(`${indent}  </${evDefTag}>`);
        } else {
          lines.push(`${indent}  <${evDefTag} id="EventDef_${escapeXml(node.elementId)}" />`);
        }
      } else if (node.eventDefinition === 'error') {
        const code = (node.errorCode || node.eventDetailText || `ERR_${node.elementId}`).trim();
        const errDef = errorDefs.get(code);
        const refAttr = errDef ? ` errorRef="${escapeXml(errDef.id)}"` : '';
        lines.push(`${indent}  <${evDefTag} id="EventDef_${escapeXml(node.elementId)}"${refAttr} />`);
      } else if (node.eventDefinition === 'signal') {
        const sigName = (node.signalName || node.eventDetailText || `Signal_${node.elementId}`).trim();
        const sigDef = signalDefs.get(sigName);
        const refAttr = sigDef ? ` signalRef="${escapeXml(sigDef.id)}"` : '';
        lines.push(`${indent}  <${evDefTag} id="EventDef_${escapeXml(node.elementId)}"${refAttr} />`);
      } else if (node.eventDefinition === 'escalation') {
        const escCode = (node.escalationCode || node.eventDetailText || `ESC_${node.elementId}`).trim();
        const escDef = escalationDefs.get(escCode);
        const refAttr = escDef ? ` escalationRef="${escapeXml(escDef.id)}"` : '';
        lines.push(`${indent}  <${evDefTag} id="EventDef_${escapeXml(node.elementId)}"${refAttr} />`);
      } else {
        lines.push(`${indent}  <${evDefTag} id="EventDef_${escapeXml(node.elementId)}" />`);
      }
    }

    if (node.type === 'subProcess') {
      const childNodes = process.nodes.filter((c) => c.parentSubProcessId === node.id);
      for (const cn of childNodes) {
        emitNode(cn, `${indent}  `);
      }
      const childIds = new Set(childNodes.map((c) => c.id));
      for (const edge of process.edges.filter((e) => childIds.has(e.sourceId) && childIds.has(e.targetId))) {
        const src = nodeById.get(edge.sourceId);
        const tgt = nodeById.get(edge.targetId);
        if (!src || !tgt) continue;
        const nameAttr = edge.name ? ` name="${escapeXml(edge.name)}"` : '';
        if (edge.conditionExpression && !edge.isDefault) {
          lines.push(
            `${indent}  <bpmn:sequenceFlow id="${escapeXml(edge.elementId)}"${nameAttr} sourceRef="${escapeXml(src.elementId)}" targetRef="${escapeXml(tgt.elementId)}">`
          );
          lines.push(
            `${indent}    <bpmn:conditionExpression xsi:type="bpmn:tFormalExpression">${escapeXml(edge.conditionExpression)}</bpmn:conditionExpression>`
          );
          lines.push(`${indent}  </bpmn:sequenceFlow>`);
        } else {
          lines.push(
            `${indent}  <bpmn:sequenceFlow id="${escapeXml(edge.elementId)}"${nameAttr} sourceRef="${escapeXml(src.elementId)}" targetRef="${escapeXml(tgt.elementId)}" />`
          );
        }
      }
      for (const ann of (process.textAnnotations || []).filter((a) => a.parentSubProcessId === node.id)) {
        lines.push(`${indent}  <bpmn:textAnnotation id="${escapeXml(ann.elementId)}">`);
        lines.push(`${indent}    <bpmn:text>${escapeXml(ann.text)}</bpmn:text>`);
        lines.push(`${indent}  </bpmn:textAnnotation>`);
      }
      for (const assoc of (process.associations || []).filter((a) => a.kind === 'association')) {
        const srcIsChild = childIds.has(assoc.sourceId) || (process.textAnnotations || []).some((t) => t.id === assoc.sourceId && t.parentSubProcessId === node.id);
        const tgtIsChild = childIds.has(assoc.targetId) || (process.textAnnotations || []).some((t) => t.id === assoc.targetId && t.parentSubProcessId === node.id);
        if (!srcIsChild || !tgtIsChild) continue;
        const src = nodeById.get(assoc.sourceId) || annById.get(assoc.sourceId);
        const tgt = nodeById.get(assoc.targetId) || annById.get(assoc.targetId);
        if (!src || !tgt) continue;
        lines.push(
          `${indent}  <bpmn:association id="${escapeXml(assoc.elementId)}" sourceRef="${escapeXml(src.elementId)}" targetRef="${escapeXml(tgt.elementId)}" />`
        );
      }
    }

    lines.push(`${indent}</${tag}>`);
  };

  for (const node of process.nodes.filter((n) => !n.parentSubProcessId)) {
    emitNode(node, '    ');
  }

  for (const edge of process.edges) {
    const src = nodeById.get(edge.sourceId);
    const tgt = nodeById.get(edge.targetId);
    if (!src || !tgt) continue;
    if (src.parentSubProcessId && src.parentSubProcessId === tgt.parentSubProcessId) continue;
    const nameAttr = edge.name ? ` name="${escapeXml(edge.name)}"` : '';
    if (edge.conditionExpression && !edge.isDefault) {
      lines.push(
        `    <bpmn:sequenceFlow id="${escapeXml(edge.elementId)}"${nameAttr} sourceRef="${escapeXml(src.elementId)}" targetRef="${escapeXml(tgt.elementId)}">`
      );
      lines.push(
        `      <bpmn:conditionExpression xsi:type="bpmn:tFormalExpression">${escapeXml(edge.conditionExpression)}</bpmn:conditionExpression>`
      );
      lines.push('    </bpmn:sequenceFlow>');
    } else {
      lines.push(
        `    <bpmn:sequenceFlow id="${escapeXml(edge.elementId)}"${nameAttr} sourceRef="${escapeXml(src.elementId)}" targetRef="${escapeXml(tgt.elementId)}" />`
      );
    }
  }

  for (const ann of (process.textAnnotations || []).filter((a) => !a.parentSubProcessId)) {
    lines.push(`    <bpmn:textAnnotation id="${escapeXml(ann.elementId)}">`);
    lines.push(`      <bpmn:text>${escapeXml(ann.text)}</bpmn:text>`);
    lines.push('    </bpmn:textAnnotation>');
  }

  for (const assoc of process.associations || []) {
    if (assoc.kind !== 'association') continue;
    const srcNode = nodeById.get(assoc.sourceId);
    const tgtNode = nodeById.get(assoc.targetId);
    const srcAnn = annById.get(assoc.sourceId);
    const tgtAnn = annById.get(assoc.targetId);
    const srcSub = srcNode?.parentSubProcessId || srcAnn?.parentSubProcessId;
    const tgtSub = tgtNode?.parentSubProcessId || tgtAnn?.parentSubProcessId;
    if (srcSub && srcSub === tgtSub) continue;
    const src = srcNode || srcAnn;
    const tgt = tgtNode || tgtAnn;
    if (!src || !tgt) continue;
    lines.push(
      `    <bpmn:association id="${escapeXml(assoc.elementId)}" sourceRef="${escapeXml(src.elementId)}" targetRef="${escapeXml(tgt.elementId)}" />`
    );
  }

  lines.push('  </bpmn:process>');
  lines.push(`  <bpmndi:BPMNDiagram id="BPMNDiagram_${escapeXml(process.processKey)}">`);
  lines.push(
    `    <bpmndi:BPMNPlane id="BPMNPlane_${escapeXml(process.processKey)}" bpmnElement="${escapeXml(
      hasPools ? collabId : process.processKey
    )}">`
  );

  for (const pool of process.pools || []) {
    const poolHoriz = pool.isHorizontal === false ? 'false' : 'true';
    lines.push(
      `      <bpmndi:BPMNShape id="${escapeXml(pool.elementId)}_di" bpmnElement="${escapeXml(pool.elementId)}" isHorizontal="${poolHoriz}">`
    );
    lines.push(
      `        <dc:Bounds x="${Math.round(pool.x)}" y="${Math.round(pool.y)}" width="${Math.round(pool.width)}" height="${Math.round(pool.height)}" />`
    );
    lines.push('      </bpmndi:BPMNShape>');
    for (const lane of pool.lanes) {
      const laneHoriz = lane.isHorizontal === false ? 'false' : 'true';
      lines.push(
        `      <bpmndi:BPMNShape id="${escapeXml(lane.elementId)}_di" bpmnElement="${escapeXml(lane.elementId)}" isHorizontal="${laneHoriz}">`
      );
      lines.push(
        `        <dc:Bounds x="${Math.round(lane.x)}" y="${Math.round(lane.y)}" width="${Math.round(lane.width)}" height="${Math.round(lane.height)}" />`
      );
      lines.push('      </bpmndi:BPMNShape>');
    }
  }

  const collapsedSubs = process.nodes.filter(
    (n) =>
      n.type === 'subProcess' &&
      n.isExpanded === false &&
      process.nodes.some((c) => c.parentSubProcessId === n.id)
  );
  const collapsedSubIdSet = new Set(collapsedSubs.map((s) => s.id));
  const collapsedDescendantIds = new Set<string>();
  if (collapsedSubIdSet.size > 0) {
    let changed = true;
    while (changed) {
      changed = false;
      for (const n of process.nodes) {
        if (
          n.parentSubProcessId &&
          (collapsedSubIdSet.has(n.parentSubProcessId) || collapsedDescendantIds.has(n.parentSubProcessId)) &&
          !collapsedDescendantIds.has(n.id)
        ) {
          collapsedDescendantIds.add(n.id);
          changed = true;
        }
      }
    }
  }

  for (const node of process.nodes.filter((n) => !collapsedDescendantIds.has(n.id))) {
    const sz = getEffectiveBpmnBox(node);
    const expandedAttr = node.type === 'subProcess' ? ` isExpanded="${node.isExpanded === false ? 'false' : 'true'}"` : '';
    lines.push(
      `      <bpmndi:BPMNShape id="${escapeXml(node.elementId)}_di" bpmnElement="${escapeXml(node.elementId)}"${expandedAttr}>`
    );
    lines.push(
      `        <dc:Bounds x="${Math.round(node.x)}" y="${Math.round(node.y)}" width="${Math.round(sz.w)}" height="${Math.round(sz.h)}" />`
    );
    lines.push('      </bpmndi:BPMNShape>');
  }

  for (const ann of (process.textAnnotations || []).filter(
    (a) => !a.parentSubProcessId || (!collapsedSubIdSet.has(a.parentSubProcessId) && !collapsedDescendantIds.has(a.parentSubProcessId))
  )) {
    lines.push(
      `      <bpmndi:BPMNShape id="${escapeXml(ann.elementId)}_di" bpmnElement="${escapeXml(ann.elementId)}">`
    );
    lines.push(
      `        <dc:Bounds x="${Math.round(ann.x)}" y="${Math.round(ann.y)}" width="${Math.round(ann.width)}" height="${Math.round(ann.height)}" />`
    );
    lines.push('      </bpmndi:BPMNShape>');
  }

  const toNodeRect = (n: BpmnNode): NodeRect => {
    const sz = getEffectiveBpmnBox(n);
    return {
      x: n.x,
      y: n.y,
      w: sz.w,
      h: sz.h,
      isGateway:
        n.type === 'exclusiveGateway' ||
        n.type === 'parallelGateway' ||
        n.type === 'inclusiveGateway' ||
        n.type === 'eventBasedGateway' ||
        n.type === 'complexGateway',
      shape: getBpmnShapeKind(n.type),
    };
  };

  for (const edge of process.edges) {
    const src = nodeById.get(edge.sourceId);
    const tgt = nodeById.get(edge.targetId);
    if (!src || !tgt) continue;
    if (collapsedDescendantIds.has(src.id) || collapsedDescendantIds.has(tgt.id)) continue;
    const obstacles = process.nodes
      .filter(
        (n) =>
          !collapsedDescendantIds.has(n.id) &&
          n.id !== src.id &&
          n.id !== tgt.id &&
          n.type !== 'subProcess' &&
          n.parentSubProcessId === src.parentSubProcessId
      )
      .map(toNodeRect);
    const routedPts = getEdgeOrthogonalPoints(
      edge.waypoints,
      toNodeRect(src),
      toNodeRect(tgt),
      obstacles
    );
    lines.push(
      `      <bpmndi:BPMNEdge id="${escapeXml(edge.elementId)}_di" bpmnElement="${escapeXml(edge.elementId)}">`
    );
    for (const wp of routedPts) {
      lines.push(`        <di:waypoint x="${Math.round(wp.x)}" y="${Math.round(wp.y)}" />`);
    }
    const rawLabel = (
      edge.name ||
      (edge.isDefault ? 'Default' : edge.conditionExpression || '')
    ).trim();
    if (rawLabel && routedPts.length >= 2) {
      const labelLayout = computeEdgeLabelLayout(rawLabel, routedPts, edge.labelT ?? 0.5);
      if (labelLayout) {
        lines.push('        <bpmndi:BPMNLabel>');
        lines.push(
          `          <dc:Bounds x="${Math.round(labelLayout.x - labelLayout.boxW / 2)}" y="${Math.round(labelLayout.y - labelLayout.boxH / 2)}" width="${Math.round(labelLayout.boxW)}" height="${Math.round(labelLayout.boxH)}" />`
        );
        lines.push('        </bpmndi:BPMNLabel>');
      }
    }
    lines.push('      </bpmndi:BPMNEdge>');
  }

  for (const assoc of process.associations || []) {
    if (collapsedDescendantIds.has(assoc.sourceId) || collapsedDescendantIds.has(assoc.targetId)) continue;
    let wps = assoc.waypoints && assoc.waypoints.length >= 2 ? assoc.waypoints : null;
    if (!wps) {
      const resolveShape = (id: string): { shape: PerimeterShape; isAnn?: boolean } | null => {
        const n = nodeById.get(id);
        if (n) {
          const sz = getEffectiveBpmnBox(n);
          const kind = getBpmnShapeKind(n.type);
          return {
            shape: {
              x: n.x,
              y: n.y,
              w: sz.w,
              h: sz.h,
              shape: kind,
              cornerRadius: kind === 'rect' ? (n.type === 'subProcess' ? 10 : 8) : undefined,
            },
          };
        }
        const a = annById.get(id);
        if (a) {
          return {
            shape: { x: a.x, y: a.y, w: a.width, h: a.height, shape: 'rect', cornerRadius: 0 },
            isAnn: true,
          };
        }
        const p = (process.pools || []).find((pool) => pool.id === id);
        if (p) {
          return {
            shape: { x: p.x, y: p.y, w: p.width, h: p.height, shape: 'rect', cornerRadius: 4 },
          };
        }
        return null;
      };
      const sInfo = resolveShape(assoc.sourceId);
      const tInfo = resolveShape(assoc.targetId);
      if (!sInfo || !tInfo) continue;
      const sCenter = { x: sInfo.shape.x + sInfo.shape.w / 2, y: sInfo.shape.y + sInfo.shape.h / 2 };
      const tCenter = { x: tInfo.shape.x + tInfo.shape.w / 2, y: tInfo.shape.y + tInfo.shape.h / 2 };
      const tTarget = sInfo.isAnn
        ? { x: sCenter.x < tCenter.x ? sInfo.shape.x + sInfo.shape.w : sInfo.shape.x, y: sCenter.y }
        : sCenter;
      const sTarget = tInfo.isAnn
        ? { x: tCenter.x < sCenter.x ? tInfo.shape.x + tInfo.shape.w : tInfo.shape.x, y: tCenter.y }
        : tCenter;
      wps = [
        sInfo.isAnn ? tTarget : intersectRayWithShapePerimeter(sInfo.shape, sTarget),
        tInfo.isAnn ? sTarget : intersectRayWithShapePerimeter(tInfo.shape, tTarget),
      ];
    }
    lines.push(
      `      <bpmndi:BPMNEdge id="${escapeXml(assoc.elementId)}_di" bpmnElement="${escapeXml(assoc.elementId)}">`
    );
    for (const wp of wps) {
      lines.push(`        <di:waypoint x="${Math.round(wp.x)}" y="${Math.round(wp.y)}" />`);
    }
    lines.push('      </bpmndi:BPMNEdge>');
  }

  lines.push('    </bpmndi:BPMNPlane>');
  lines.push('  </bpmndi:BPMNDiagram>');

  // Emit separate BPMNDiagram planes for collapsed SubProcesses
  for (const sub of collapsedSubs) {
    const subNodes = process.nodes.filter((n) => n.parentSubProcessId === sub.id);
    const subNodeIdSet = new Set(subNodes.map((n) => n.id));
    const subAnns = (process.textAnnotations || []).filter((a) => a.parentSubProcessId === sub.id);
    const subAnnIdSet = new Set(subAnns.map((a) => a.id));
    lines.push(`  <bpmndi:BPMNDiagram id="BPMNDiagram_${escapeXml(sub.elementId)}">`);
    lines.push(
      `    <bpmndi:BPMNPlane id="BPMNPlane_${escapeXml(sub.elementId)}" bpmnElement="${escapeXml(sub.elementId)}">`
    );
    for (const sn of subNodes) {
      const sz = getEffectiveBpmnBox(sn);
      const expAttr = sn.type === 'subProcess' ? ` isExpanded="${sn.isExpanded === false ? 'false' : 'true'}"` : '';
      lines.push(
        `      <bpmndi:BPMNShape id="${escapeXml(sn.elementId)}_di" bpmnElement="${escapeXml(sn.elementId)}"${expAttr}>`
      );
      lines.push(
        `        <dc:Bounds x="${Math.round(sn.x)}" y="${Math.round(sn.y)}" width="${Math.round(sz.w)}" height="${Math.round(sz.h)}" />`
      );
      lines.push('      </bpmndi:BPMNShape>');
    }
    for (const sa of subAnns) {
      lines.push(`      <bpmndi:BPMNShape id="${escapeXml(sa.elementId)}_di" bpmnElement="${escapeXml(sa.elementId)}">`);
      lines.push(
        `        <dc:Bounds x="${Math.round(sa.x)}" y="${Math.round(sa.y)}" width="${Math.round(sa.width)}" height="${Math.round(sa.height)}" />`
      );
      lines.push('      </bpmndi:BPMNShape>');
    }
    for (const se of process.edges.filter((e) => subNodeIdSet.has(e.sourceId) && subNodeIdSet.has(e.targetId))) {
      const src = nodeById.get(se.sourceId);
      const tgt = nodeById.get(se.targetId);
      if (!src || !tgt) continue;
      const subObstacles = subNodes
        .filter((n) => n.id !== src.id && n.id !== tgt.id && n.type !== 'subProcess')
        .map(toNodeRect);
      const routedPts = getEdgeOrthogonalPoints(
        se.waypoints,
        toNodeRect(src),
        toNodeRect(tgt),
        subObstacles
      );
      lines.push(`      <bpmndi:BPMNEdge id="${escapeXml(se.elementId)}_di" bpmnElement="${escapeXml(se.elementId)}">`);
      for (const wp of routedPts) {
        lines.push(`        <di:waypoint x="${Math.round(wp.x)}" y="${Math.round(wp.y)}" />`);
      }
      const rawLabel = (
        se.name ||
        (se.isDefault ? 'Default' : se.conditionExpression || '')
      ).trim();
      if (rawLabel && routedPts.length >= 2) {
        const labelLayout = computeEdgeLabelLayout(rawLabel, routedPts, se.labelT ?? 0.5);
        if (labelLayout) {
          lines.push('        <bpmndi:BPMNLabel>');
          lines.push(
            `          <dc:Bounds x="${Math.round(labelLayout.x - labelLayout.boxW / 2)}" y="${Math.round(labelLayout.y - labelLayout.boxH / 2)}" width="${Math.round(labelLayout.boxW)}" height="${Math.round(labelLayout.boxH)}" />`
          );
          lines.push('        </bpmndi:BPMNLabel>');
        }
      }
      lines.push('      </bpmndi:BPMNEdge>');
    }
    for (const assoc of (process.associations || []).filter(
      (a) =>
        a.waypoints &&
        a.waypoints.length >= 2 &&
        (subNodeIdSet.has(a.sourceId) || subAnnIdSet.has(a.sourceId)) &&
        (subNodeIdSet.has(a.targetId) || subAnnIdSet.has(a.targetId))
    )) {
      lines.push(
        `      <bpmndi:BPMNEdge id="${escapeXml(assoc.elementId)}_di" bpmnElement="${escapeXml(assoc.elementId)}">`
      );
      for (const wp of assoc.waypoints!) {
        lines.push(`        <di:waypoint x="${Math.round(wp.x)}" y="${Math.round(wp.y)}" />`);
      }
      lines.push('      </bpmndi:BPMNEdge>');
    }
    lines.push('    </bpmndi:BPMNPlane>');
    lines.push('  </bpmndi:BPMNDiagram>');
  }

  lines.push('</bpmn:definitions>');
  return lines.join('\n');
}

export function sanitizeHumanExportFilename(
  name: string | undefined,
  fallback: string
): string {
  const cleaned = (name || '')
    .replace(/[<>:"/\\|?*\x00-\x1f]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^[.\s]+|[.\s]+$/g, '');
  return cleaned || fallback;
}

export function allocateUniqueHumanFilename(
  baseName: string,
  usedLower: Set<string>
): string {
  let candidate = baseName;
  let suffix = 2;
  while (usedLower.has(candidate.toLowerCase())) {
    candidate = `${baseName} (${suffix})`;
    suffix += 1;
  }
  usedLower.add(candidate.toLowerCase());
  return candidate;
}

export interface DrdExportSlice {
  drd: DmnDrdGraph;
  fileBaseName: string;
  fileName: string;
  model: DmnModel;
  decisionCount: number;
}

export function buildDrdDmnModels(dmnModel: DmnModel): DrdExportSlice[] {
  const { drds } = ensureDmnDrds(dmnModel);
  const firstDrdId = drds[0].id;

  if (drds.length <= 1) {
    const fileBaseName = sanitizeHumanExportFilename(
      drds[0].name || dmnModel.name,
      dmnModel.id || drds[0].id || 'decisions'
    );
    return [
      {
        drd: drds[0],
        fileBaseName,
        fileName: `${fileBaseName}.dmn`,
        model: dmnModel,
        decisionCount: dmnModel.decisions.length,
      },
    ];
  }

  const usedFileNames = new Set<string>();
  return drds.map((drd, idx) => {
    const baseCandidate = sanitizeHumanExportFilename(
      drd.name,
      drd.id || `DRD ${idx + 1}`
    );
    const fileBaseName = allocateUniqueHumanFilename(baseCandidate, usedFileNames);

    const inDrd = (itemDrdId?: string) => (itemDrdId || firstDrdId) === drd.id;
    const decisions = dmnModel.decisions.filter((d) => inDrd(d.drdId));
    const inputData = dmnModel.inputData.filter((i) => inDrd(i.drdId));
    const knowledgeSources = dmnModel.knowledgeSources.filter((k) => inDrd(k.drdId));
    const businessKnowledgeModels = (dmnModel.businessKnowledgeModels || []).filter((b) =>
      inDrd(b.drdId)
    );
    const decisionServices = (dmnModel.decisionServices || []).filter((s) =>
      inDrd(s.drdId)
    );
    const textAnnotations = (dmnModel.textAnnotations || []).filter((a) =>
      inDrd(a.drdId)
    );

    const nodeIds = new Set<string>([
      ...decisions.map((d) => d.id),
      ...inputData.map((i) => i.id),
      ...knowledgeSources.map((k) => k.id),
      ...businessKnowledgeModels.map((b) => b.id),
      ...decisionServices.map((s) => s.id),
      ...textAnnotations.map((a) => a.id),
    ]);

    const requirements = dmnModel.requirements.filter(
      (r) =>
        inDrd(r.drdId) ||
        (nodeIds.has(r.sourceId) && nodeIds.has(r.targetDecisionId))
    );
    const associations = (dmnModel.associations || []).filter(
      (a) => inDrd(a.drdId) || (nodeIds.has(a.sourceId) && nodeIds.has(a.targetId))
    );

    const safeXmlId =
      (drd.id || '').replace(/[^A-Za-z0-9_.-]+/g, '_') || `drd_${idx + 1}`;

    const scopedModel: DmnModel = {
      id: safeXmlId,
      name: drd.name || dmnModel.name,
      namespace: dmnModel.namespace,
      drds: [drd],
      activeDrdId: drd.id,
      decisions,
      inputData,
      knowledgeSources,
      businessKnowledgeModels,
      decisionServices,
      textAnnotations,
      requirements,
      associations,
    };

    return {
      drd,
      fileBaseName,
      fileName: `${fileBaseName}.dmn`,
      model: scopedModel,
      decisionCount: decisions.length,
    };
  });
}

export function getDmnRequirementXmlId(edge: DmnRequirementEdge): string {
  if (edge.key?.trim()) return edge.key.trim();
  if (edge.kind === 'authorityRequirement') return `ar_${edge.id}`;
  if (edge.kind === 'knowledgeRequirement') return `kr_${edge.id}`;
  return `ir_${edge.id}`;
}

export function getDmnAssociationXmlId(assoc: { id: string; key?: string }): string {
  return assoc.key?.trim() || `Association_${assoc.id}`;
}

export function exportDmnXml(
  dmnModel: DmnModel,
  engineProfile: EngineTargetProfile = 'operaton',
  schema?: ProcessSchema,
  databaseSources?: DatabaseSource[]
): string {
  const dbById = new Map((databaseSources || []).map((db) => [db.id, db]));
  const decisionNamesById = Object.fromEntries(
    dmnModel.decisions.map((d) => [d.id, d.name])
  );
  const varByPath = new Map(
    schema
      ? flattenSchemaVariables(schema, databaseSources || [], decisionNamesById).map(
          (v) => [v.path, v] as const
        )
      : []
  );
  const extPrefix = engineProfile === 'operaton' ? 'operaton' : 'camunda';
  const extNs =
    engineProfile === 'operaton'
      ? 'http://operaton.org/schema/1.0/dmn'
      : 'http://camunda.org/schema/1.0/dmn';
  const exporterName = engineProfile === 'operaton' ? 'Operaton modeler' : 'Camunda Modeler';
  const lines: string[] = [];
  lines.push('<?xml version="1.0" encoding="UTF-8"?>');
  lines.push(
    `<definitions xmlns="https://www.omg.org/spec/DMN/20191111/MODEL/" xmlns:dmndi="https://www.omg.org/spec/DMN/20191111/DMNDI/" xmlns:dc="http://www.omg.org/spec/DMN/20180521/DC/" xmlns:di="http://www.omg.org/spec/DMN/20180521/DI/" xmlns:${extPrefix}="${extNs}" id="Definitions_${escapeXml(dmnModel.id)}" name="${escapeXml(dmnModel.name)}" namespace="${escapeXml(extNs)}" exporter="${exporterName}" exporterVersion="1.0.0">`
  );

  const decById = new Map(dmnModel.decisions.map((d) => [d.id, d]));
  const inpById = new Map(dmnModel.inputData.map((i) => [i.id, i]));
  const ksById = new Map(dmnModel.knowledgeSources.map((k) => [k.id, k]));
  const bkmById = new Map((dmnModel.businessKnowledgeModels || []).map((b) => [b.id, b]));
  const dsById = new Map((dmnModel.decisionServices || []).map((s) => [s.id, s]));
  const annById = new Map((dmnModel.textAnnotations || []).map((a) => [a.id, a]));

  const reqXmlId = (edge: DmnRequirementEdge) => getDmnRequirementXmlId(edge);

  const resolveKeyById = (id: string): string | undefined =>
    decById.get(id)?.decisionKey ||
    inpById.get(id)?.key ||
    ksById.get(id)?.key ||
    bkmById.get(id)?.key ||
    dsById.get(id)?.key ||
    annById.get(id)?.key;

  const emitRequirementsForTarget = (targetId: string) => {
    const edges = dmnModel.requirements.filter((r) => r.targetDecisionId === targetId);
    for (const edge of edges) {
      const eid = reqXmlId(edge);
      const srcKey = resolveKeyById(edge.sourceId);
      if (!srcKey) continue;
      if (edge.kind === 'requiredDecision') {
        lines.push(`    <informationRequirement id="${escapeXml(eid)}">`);
        lines.push(`      <requiredDecision href="#${escapeXml(srcKey)}" />`);
        lines.push('    </informationRequirement>');
      } else if (edge.kind === 'requiredInput') {
        lines.push(`    <informationRequirement id="${escapeXml(eid)}">`);
        lines.push(`      <requiredInput href="#${escapeXml(srcKey)}" />`);
        lines.push('    </informationRequirement>');
      } else if (edge.kind === 'authorityRequirement') {
        const innerTag = decById.has(edge.sourceId)
          ? 'requiredDecision'
          : inpById.has(edge.sourceId)
          ? 'requiredInput'
          : 'requiredAuthority';
        lines.push(`    <authorityRequirement id="${escapeXml(eid)}">`);
        lines.push(`      <${innerTag} href="#${escapeXml(srcKey)}" />`);
        lines.push('    </authorityRequirement>');
      } else if (edge.kind === 'knowledgeRequirement') {
        lines.push(`    <knowledgeRequirement id="${escapeXml(eid)}">`);
        lines.push(`      <requiredKnowledge href="#${escapeXml(srcKey)}" />`);
        lines.push('    </knowledgeRequirement>');
      }
    }
  };

  for (const inp of dmnModel.inputData) {
    lines.push(`  <inputData id="${escapeXml(inp.key)}" name="${escapeXml(inp.name)}">`);
    if (inp.variablePaths.length > 0) {
      lines.push('    <extensionElements>');
      lines.push(`      <${extPrefix}:properties>`);
      for (const p of inp.variablePaths) {
        lines.push(`        <${extPrefix}:property name="schemaPath" value="${escapeXml(p)}" />`);
      }
      lines.push(`      </${extPrefix}:properties>`);
      lines.push('    </extensionElements>');
    }
    lines.push('  </inputData>');
  }

  for (const ks of dmnModel.knowledgeSources) {
    const ksName =
      ks.sourceType === 'database' && ks.databaseSourceId
        ? dbById.get(ks.databaseSourceId)?.name || ks.name
        : ks.name;
    lines.push(`  <knowledgeSource id="${escapeXml(ks.key)}" name="${escapeXml(ksName)}">`);
    if (ks.description) {
      lines.push(`    <description>${escapeXml(ks.description)}</description>`);
    }
    emitRequirementsForTarget(ks.id);
    lines.push('    <extensionElements>');
    lines.push(`      <${extPrefix}:properties>`);
    lines.push(`        <${extPrefix}:property name="sourceType" value="${escapeXml(ks.sourceType)}" />`);
    if (ks.databaseSourceId) {
      lines.push(`        <${extPrefix}:property name="databaseSourceId" value="${escapeXml(ks.databaseSourceId)}" />`);
    }
    for (const p of ks.referencedPaths) {
      lines.push(`        <${extPrefix}:property name="schemaPath" value="${escapeXml(p)}" />`);
    }
    lines.push(`      </${extPrefix}:properties>`);
    lines.push('    </extensionElements>');
    lines.push('  </knowledgeSource>');
  }

  for (const bkm of dmnModel.businessKnowledgeModels || []) {
    lines.push(`  <businessKnowledgeModel id="${escapeXml(bkm.key)}" name="${escapeXml(bkm.name)}">`);
    if (bkm.description) {
      lines.push(`    <description>${escapeXml(bkm.description)}</description>`);
    }
    lines.push(`    <variable id="Var_${escapeXml(bkm.key)}" name="${escapeXml(bkm.name)}" />`);
    if (bkm.expressionText) {
      lines.push('    <encapsulatedLogic>');
      lines.push('      <literalExpression expressionLanguage="feel">');
      lines.push(`        <text>${escapeXml(bkm.expressionText)}</text>`);
      lines.push('      </literalExpression>');
      lines.push('    </encapsulatedLogic>');
    }
    emitRequirementsForTarget(bkm.id);
    lines.push('  </businessKnowledgeModel>');
  }

  for (const ds of dmnModel.decisionServices || []) {
    lines.push(`  <decisionService id="${escapeXml(ds.key)}" name="${escapeXml(ds.name)}">`);
    for (const outK of ds.outputDecisionKeys || []) {
      lines.push(`    <outputDecision href="#${escapeXml(outK)}" />`);
    }
    for (const encK of ds.encapsulatedDecisionKeys || []) {
      lines.push(`    <encapsulatedDecision href="#${escapeXml(encK)}" />`);
    }
    lines.push('  </decisionService>');
  }

  for (const dec of dmnModel.decisions) {
    const decAttrs = [`id="${escapeXml(dec.decisionKey)}"`, `name="${escapeXml(dec.name)}"`];
    const decTtl = (dec.historyTimeToLive ?? 'P180D').trim();
    if (decTtl && engineProfile !== 'camunda8') {
      decAttrs.push(`${extPrefix}:historyTimeToLive="${escapeXml(decTtl)}"`);
    }
    if (dec.versionTag?.trim() && engineProfile !== 'camunda8') {
      decAttrs.push(`${extPrefix}:versionTag="${escapeXml(dec.versionTag.trim())}"`);
    }
    lines.push(`  <decision ${decAttrs.join(' ')}>`);
    if (dec.description) {
      lines.push(`    <description>${escapeXml(dec.description)}</description>`);
    }

    emitRequirementsForTarget(dec.id);

    if (dec.decisionKind === 'literalExpression') {
      const out0 = dec.outputs[0];
      const out0Var = out0?.schemaPath ? varByPath.get(out0.schemaPath) : undefined;
      const out0Type = out0Var?.camundaType || out0?.typeRef || 'string';
      const varAttrs = out0?.name
        ? ` name="${escapeXml(out0.name)}" typeRef="${escapeXml(out0Type)}"`
        : '';
      lines.push(`    <variable id="Var_${escapeXml(dec.decisionKey)}"${varAttrs} />`);
      lines.push(`    <literalExpression id="LiteralExpression_${escapeXml(dec.decisionKey)}" expressionLanguage="${escapeXml(dec.expressionLanguage || 'feel')}">`);
      lines.push(`      <text>${escapeXml(dec.expressionText || '')}</text>`);
      lines.push('    </literalExpression>');
      lines.push('  </decision>');
      continue;
    }

    const aggAttr =
      dec.hitPolicy === 'COLLECT' && dec.aggregation && dec.aggregation !== 'NONE'
        ? ` aggregation="${escapeXml(dec.aggregation)}"`
        : '';
    lines.push(`    <decisionTable id="DecisionTable_${escapeXml(dec.decisionKey)}" hitPolicy="${escapeXml(dec.hitPolicy)}"${aggAttr}>`);

    for (const col of dec.inputs) {
      const exprText =
        col.inputMode === 'expression'
          ? col.inputExpression || ''
          : col.schemaPath;
      const boundVar =
        col.inputMode !== 'expression' && col.schemaPath
          ? varByPath.get(col.schemaPath)
          : undefined;
      const resolvedLabel = boundVar?.friendlyName?.trim() || col.label;
      const resolvedTypeRef = boundVar?.camundaType || col.typeRef;
      const inputVarName =
        col.inputVariable ||
        (col.inputMode === 'expression' ? col.id : col.schemaPath);
      const inputVarAttr =
        engineProfile !== 'camunda8'
          ? ` ${extPrefix}:inputVariable="${escapeXml(inputVarName)}"`
          : '';
      lines.push(`      <input id="${escapeXml(col.id)}" label="${escapeXml(resolvedLabel)}"${inputVarAttr}>`);
      lines.push(`        <inputExpression id="InputExpr_${escapeXml(col.id)}" typeRef="${escapeXml(resolvedTypeRef)}">`);
      lines.push(`          <text>${escapeXml(exprText)}</text>`);
      lines.push('        </inputExpression>');
      lines.push('      </input>');
    }

    for (const col of dec.outputs) {
      const boundVar = col.schemaPath ? varByPath.get(col.schemaPath) : undefined;
      const resolvedLabel = boundVar?.friendlyName?.trim() || col.label;
      const resolvedTypeRef = boundVar?.camundaType || col.typeRef;
      lines.push(
        `      <output id="${escapeXml(col.id)}" label="${escapeXml(resolvedLabel)}" name="${escapeXml(col.name)}" typeRef="${escapeXml(resolvedTypeRef)}" />`
      );
    }

    for (const rule of dec.rules) {
      lines.push(`      <rule id="${escapeXml(rule.id)}">`);
      if (rule.annotation) {
        lines.push(`        <description>${escapeXml(rule.annotation)}</description>`);
      }
      for (const col of dec.inputs) {
        const rawVal = rule.inputEntries[col.id];
        const val = rawVal && rawVal.trim() ? rawVal : '-';
        lines.push(`        <inputEntry id="ie_${escapeXml(rule.id)}_${escapeXml(col.id)}">`);
        lines.push(`          <text>${escapeXml(val)}</text>`);
        lines.push('        </inputEntry>');
      }
      for (const col of dec.outputs) {
        const val = rule.outputEntries[col.id] ?? '';
        lines.push(`        <outputEntry id="oe_${escapeXml(rule.id)}_${escapeXml(col.id)}">`);
        lines.push(`          <text>${escapeXml(val)}</text>`);
        lines.push('        </outputEntry>');
      }
      lines.push('      </rule>');
    }

    lines.push('    </decisionTable>');
    lines.push('  </decision>');
  }

  for (const ann of dmnModel.textAnnotations || []) {
    lines.push(`  <textAnnotation id="${escapeXml(ann.key)}">`);
    lines.push(`    <text>${escapeXml(ann.text)}</text>`);
    lines.push('  </textAnnotation>');
  }

  for (const assoc of dmnModel.associations || []) {
    const lookupKey = (id: string) =>
      decById.get(id)?.decisionKey ||
      inpById.get(id)?.key ||
      ksById.get(id)?.key ||
      bkmById.get(id)?.key ||
      dsById.get(id)?.key ||
      annById.get(id)?.key;
    const sk = lookupKey(assoc.sourceId);
    const tk = lookupKey(assoc.targetId);
    if (!sk || !tk) continue;
    lines.push(`  <association id="${escapeXml(assoc.key || `Association_${assoc.id}`)}">`);
    lines.push(`    <sourceRef href="#${escapeXml(sk)}" />`);
    lines.push(`    <targetRef href="#${escapeXml(tk)}" />`);
    lines.push('  </association>');
  }

  const drdList =
    dmnModel.drds && dmnModel.drds.length > 0
      ? dmnModel.drds
      : [{ id: 'DMNDiagram_1', name: dmnModel.name }];
  const firstDrdId = drdList[0].id;

  const nodeBoxLookup = (id: string): { x: number; y: number; w: number; h: number } | null => {
    const d = decById.get(id);
    if (d) return { x: d.x, y: d.y, w: d.width || 180, h: d.height || 80 };
    const i = inpById.get(id);
    if (i) return { x: i.x, y: i.y, w: i.width || 140, h: i.height || 45 };
    const k = ksById.get(id);
    if (k) return { x: k.x, y: k.y, w: k.width || 150, h: k.height || 60 };
    const b = bkmById.get(id);
    if (b) return { x: b.x, y: b.y, w: b.width || 150, h: b.height || 60 };
    const s = dsById.get(id);
    if (s) return { x: s.x, y: s.y, w: s.width || 240, h: s.height || 160 };
    const a = annById.get(id);
    if (a) return { x: a.x, y: a.y, w: a.width || 160, h: a.height || 50 };
    return null;
  };

  lines.push('  <dmndi:DMNDI>');
  for (const drd of drdList) {
    lines.push(`    <dmndi:DMNDiagram id="${escapeXml(drd.id)}" name="${escapeXml(drd.name)}">`);
    for (const dec of dmnModel.decisions.filter((d) => (d.drdId || firstDrdId) === drd.id)) {
      lines.push(`      <dmndi:DMNShape id="DMNShape_${escapeXml(dec.decisionKey)}" dmnElementRef="${escapeXml(dec.decisionKey)}">`);
      lines.push(`        <dc:Bounds height="${Math.round(dec.height || 80)}" width="${Math.round(dec.width || 180)}" x="${Math.round(dec.x)}" y="${Math.round(dec.y)}" />`);
      lines.push('      </dmndi:DMNShape>');
    }
    for (const inp of dmnModel.inputData.filter((i) => (i.drdId || firstDrdId) === drd.id)) {
      lines.push(`      <dmndi:DMNShape id="DMNShape_${escapeXml(inp.key)}" dmnElementRef="${escapeXml(inp.key)}">`);
      lines.push(`        <dc:Bounds height="${Math.round(inp.height || 45)}" width="${Math.round(inp.width || 140)}" x="${Math.round(inp.x)}" y="${Math.round(inp.y)}" />`);
      lines.push('      </dmndi:DMNShape>');
    }
    for (const ks of dmnModel.knowledgeSources.filter((k) => (k.drdId || firstDrdId) === drd.id)) {
      lines.push(`      <dmndi:DMNShape id="DMNShape_${escapeXml(ks.key)}" dmnElementRef="${escapeXml(ks.key)}">`);
      lines.push(`        <dc:Bounds height="${Math.round(ks.height || 60)}" width="${Math.round(ks.width || 150)}" x="${Math.round(ks.x)}" y="${Math.round(ks.y)}" />`);
      lines.push('      </dmndi:DMNShape>');
    }
    for (const bkm of (dmnModel.businessKnowledgeModels || []).filter((b) => (b.drdId || firstDrdId) === drd.id)) {
      lines.push(`      <dmndi:DMNShape id="DMNShape_${escapeXml(bkm.key)}" dmnElementRef="${escapeXml(bkm.key)}">`);
      lines.push(`        <dc:Bounds height="${Math.round(bkm.height || 60)}" width="${Math.round(bkm.width || 150)}" x="${Math.round(bkm.x)}" y="${Math.round(bkm.y)}" />`);
      lines.push('      </dmndi:DMNShape>');
    }
    for (const ds of (dmnModel.decisionServices || []).filter((s) => (s.drdId || firstDrdId) === drd.id)) {
      lines.push(`      <dmndi:DMNShape id="DMNShape_${escapeXml(ds.key)}" dmnElementRef="${escapeXml(ds.key)}">`);
      lines.push(`        <dc:Bounds height="${Math.round(ds.height || 160)}" width="${Math.round(ds.width || 240)}" x="${Math.round(ds.x)}" y="${Math.round(ds.y)}" />`);
      lines.push('      </dmndi:DMNShape>');
    }
    for (const ann of (dmnModel.textAnnotations || []).filter((a) => (a.drdId || firstDrdId) === drd.id)) {
      lines.push(`      <dmndi:DMNShape id="DMNShape_${escapeXml(ann.key)}" dmnElementRef="${escapeXml(ann.key)}">`);
      lines.push(`        <dc:Bounds height="${Math.round(ann.height || 50)}" width="${Math.round(ann.width || 160)}" x="${Math.round(ann.x)}" y="${Math.round(ann.y)}" />`);
      lines.push('      </dmndi:DMNShape>');
    }
    for (const edge of dmnModel.requirements.filter((r) => (r.drdId || firstDrdId) === drd.id)) {
      const eid = reqXmlId(edge);
      const sBox = nodeBoxLookup(edge.sourceId);
      const tBox = nodeBoxLookup(edge.targetDecisionId);
      if (!sBox || !tBox) continue;
      lines.push(`      <dmndi:DMNEdge id="DMNEdge_${escapeXml(eid)}" dmnElementRef="${escapeXml(eid)}">`);
      if (edge.waypoints && edge.waypoints.length >= 2) {
        for (const wp of edge.waypoints) {
          lines.push(`        <di:waypoint x="${Math.round(wp.x)}" y="${Math.round(wp.y)}" />`);
        }
      } else {
        const toShape = (id: string, box: { x: number; y: number; w: number; h: number }): PerimeterShape => {
          if (inpById.has(id)) return { ...box, shape: 'rect', cornerRadius: box.h / 2 };
          if (ksById.has(id)) return { ...box, shape: 'rect', cornerRadius: 0, bottomOffset: 7 };
          if (bkmById.has(id)) return { ...box, shape: 'rect', chamferCut: 12 };
          if (dsById.has(id)) return { ...box, shape: 'rect', cornerRadius: 10 };
          return { ...box, shape: 'rect', cornerRadius: 6 };
        };
        const sCenter = { x: sBox.x + sBox.w / 2, y: sBox.y + sBox.h / 2 };
        const tCenter = { x: tBox.x + tBox.w / 2, y: tBox.y + tBox.h / 2 };
        const p1 = intersectRayWithShapePerimeter(toShape(edge.sourceId, sBox), tCenter);
        const p2 = intersectRayWithShapePerimeter(toShape(edge.targetDecisionId, tBox), sCenter);
        lines.push(`        <di:waypoint x="${Math.round(p1.x)}" y="${Math.round(p1.y)}" />`);
        lines.push(`        <di:waypoint x="${Math.round(p2.x)}" y="${Math.round(p2.y)}" />`);
      }
      lines.push('      </dmndi:DMNEdge>');
    }
    for (const assoc of (dmnModel.associations || []).filter((a) => (a.drdId || firstDrdId) === drd.id)) {
      const aid = assoc.key || `Association_${assoc.id}`;
      const sBox = nodeBoxLookup(assoc.sourceId);
      const tBox = nodeBoxLookup(assoc.targetId);
      if (!sBox || !tBox) continue;
      lines.push(`      <dmndi:DMNEdge id="DMNEdge_${escapeXml(aid)}" dmnElementRef="${escapeXml(aid)}">`);
      if (assoc.waypoints && assoc.waypoints.length >= 2) {
        for (const wp of assoc.waypoints) {
          lines.push(`        <di:waypoint x="${Math.round(wp.x)}" y="${Math.round(wp.y)}" />`);
        }
      } else {
        const toShape = (id: string, box: { x: number; y: number; w: number; h: number }): { shape: PerimeterShape; isAnn?: boolean } => {
          if (inpById.has(id)) return { shape: { ...box, shape: 'rect', cornerRadius: box.h / 2 } };
          if (ksById.has(id)) return { shape: { ...box, shape: 'rect', cornerRadius: 0, bottomOffset: 7 } };
          if (bkmById.has(id)) return { shape: { ...box, shape: 'rect', chamferCut: 12 } };
          if (dsById.has(id)) return { shape: { ...box, shape: 'rect', cornerRadius: 10 } };
          if (annById.has(id)) return { shape: { ...box, shape: 'rect', cornerRadius: 0 }, isAnn: true };
          return { shape: { ...box, shape: 'rect', cornerRadius: 6 } };
        };
        const sInfo = toShape(assoc.sourceId, sBox);
        const tInfo = toShape(assoc.targetId, tBox);
        const sCenter = { x: sBox.x + sBox.w / 2, y: sBox.y + sBox.h / 2 };
        const tCenter = { x: tBox.x + tBox.w / 2, y: tBox.y + tBox.h / 2 };
        const tTarget = sInfo.isAnn
          ? { x: sCenter.x < tCenter.x ? sBox.x + sBox.w : sBox.x, y: sCenter.y }
          : sCenter;
        const sTarget = tInfo.isAnn
          ? { x: tCenter.x < sCenter.x ? tBox.x + tBox.w : tBox.x, y: tCenter.y }
          : tCenter;
        const p1 = sInfo.isAnn ? tTarget : intersectRayWithShapePerimeter(sInfo.shape, sTarget);
        const p2 = tInfo.isAnn ? sTarget : intersectRayWithShapePerimeter(tInfo.shape, tTarget);
        lines.push(`        <di:waypoint x="${Math.round(p1.x)}" y="${Math.round(p1.y)}" />`);
        lines.push(`        <di:waypoint x="${Math.round(p2.x)}" y="${Math.round(p2.y)}" />`);
      }
      lines.push('      </dmndi:DMNEdge>');
    }
    lines.push('    </dmndi:DMNDiagram>');
  }
  lines.push('  </dmndi:DMNDI>');
  lines.push('</definitions>');
  return lines.join('\n');
}

function getElementsByLocalName(parent: Element | Document, localName: string): Element[] {
  const all = parent.getElementsByTagName('*');
  const matches: Element[] = [];
  for (let i = 0; i < all.length; i++) {
    const el = all[i];
    if (el.localName === localName || el.tagName === localName || el.tagName.endsWith(`:${localName}`)) {
      matches.push(el);
    }
  }
  return matches;
}

function getDirectChildElements(parent: Element, localName: string): Element[] {
  const matches: Element[] = [];
  for (let i = 0; i < parent.children.length; i++) {
    const el = parent.children[i];
    if (el.localName === localName || el.tagName === localName || el.tagName.endsWith(`:${localName}`)) {
      matches.push(el);
    }
  }
  return matches;
}

function getCamundaAttr(el: Element, name: string): string | undefined {
  return (
    el.getAttribute(`operaton:${name}`) ||
    el.getAttribute(`camunda:${name}`) ||
    el.getAttributeNS('http://operaton.org/schema/1.0/bpmn', name) ||
    el.getAttributeNS('http://operaton.org/schema/1.0/dmn', name) ||
    el.getAttributeNS('http://camunda.org/schema/1.0/bpmn', name) ||
    el.getAttributeNS('http://camunda.org/schema/1.0/dmn', name) ||
    undefined
  );
}

function mapCamundaTypeRefToSchema(typeRef?: string | null): SchemaFieldType {
  switch ((typeRef || '').toLowerCase()) {
    case 'integer':
    case 'long':
      return 'integer';
    case 'double':
    case 'number':
      return 'double';
    case 'boolean':
      return 'boolean';
    case 'date':
      return 'date';
    default:
      return 'string';
  }
}

function sanitizeCamundaTypeRef(typeRef?: string | null): CamundaTypeRef {
  switch ((typeRef || '').toLowerCase()) {
    case 'integer':
      return 'integer';
    case 'long':
      return 'long';
    case 'double':
    case 'number':
      return 'double';
    case 'boolean':
      return 'boolean';
    case 'date':
      return 'date';
    default:
      return 'string';
  }
}

function detectEventDefinition(el: Element): BpmnNode['eventDefinition'] {
  const matched: BpmnNode['eventDefinition'][] = [];
  if (getDirectChildElements(el, 'timerEventDefinition').length > 0) matched.push('timer');
  if (getDirectChildElements(el, 'messageEventDefinition').length > 0) matched.push('message');
  if (getDirectChildElements(el, 'signalEventDefinition').length > 0) matched.push('signal');
  if (getDirectChildElements(el, 'errorEventDefinition').length > 0) matched.push('error');
  if (getDirectChildElements(el, 'escalationEventDefinition').length > 0) matched.push('escalation');
  if (getDirectChildElements(el, 'conditionalEventDefinition').length > 0) matched.push('conditional');
  if (getDirectChildElements(el, 'terminateEventDefinition').length > 0) matched.push('terminate');
  if (getDirectChildElements(el, 'linkEventDefinition').length > 0) matched.push('link');
  if (getDirectChildElements(el, 'compensateEventDefinition').length > 0) matched.push('compensate');
  if (getDirectChildElements(el, 'cancelEventDefinition').length > 0) matched.push('cancel');
  if (matched.length >= 2) {
    return el.getAttribute('parallelMultiple') === 'true' ? 'parallelMultiple' : 'multiple';
  }
  if (matched.length === 1) return matched[0];
  return 'none';
}

function parseFiniteAttr(val: string | null | undefined, fallback: number): number {
  if (val === null || val === undefined) return fallback;
  const trimmed = val.trim();
  if (!trimmed) return fallback;
  const num = Number(trimmed);
  return Number.isFinite(num) ? num : fallback;
}

function getShapeOwnBounds(shapeEl: Element): Element | undefined {
  const direct = getDirectChildElements(shapeEl, 'Bounds')[0];
  if (direct) return direct;
  // Fallback: pick first Bounds element that is NOT inside a BPMNLabel/DMNLabel
  for (const b of getElementsByLocalName(shapeEl, 'Bounds')) {
    const parentLocal = b.parentElement?.localName || b.parentElement?.tagName.replace(/^.*:/, '') || '';
    if (parentLocal !== 'BPMNLabel' && parentLocal !== 'DMNLabel') {
      return b;
    }
  }
  return undefined;
}

function extractWaypoints(edgeEl: Element): { x: number; y: number }[] {
  const pts: { x: number; y: number }[] = [];
  const direct = getDirectChildElements(edgeEl, 'waypoint');
  const wpEls = direct.length > 0 ? direct : getElementsByLocalName(edgeEl, 'waypoint');
  for (const wp of wpEls) {
    const rawX = wp.getAttribute('x');
    const rawY = wp.getAttribute('y');
    if (rawX === null || rawY === null || !rawX.trim() || !rawY.trim()) continue;
    const x = Number(rawX);
    const y = Number(rawY);
    if (Number.isFinite(x) && Number.isFinite(y)) {
      pts.push({ x, y });
    }
  }
  return pts;
}

const KNOWN_MODELED_EXTENSION_TAGS = new Set([
  'inputOutput',
  'formData',
  'properties',
  'executionListener',
  'taskListener',
  'failedJobRetryTimeCycle',
  'in',
  'out',
]);

function parseListenersAndRawExts(
  extEls: Element[],
  xmlSerializer: XMLSerializer
): {
  executionListeners: BpmnExecutionListener[];
  taskListeners: BpmnTaskListener[];
  rawExtensionXml: string[];
} {
  const executionListeners: BpmnExecutionListener[] = [];
  const taskListeners: BpmnTaskListener[] = [];
  const rawExtensionXml: string[] = [];

  for (const ext of extEls) {
    for (let j = 0; j < ext.children.length; j++) {
      const child = ext.children[j];
      const local = child.localName || child.tagName.replace(/^.*:/, '');
      if (local === 'executionListener') {
        const cls = child.getAttribute('class');
        const del = child.getAttribute('delegateExpression');
        const exp = child.getAttribute('expression');
        executionListeners.push({
          id: `el_${Math.random().toString(36).slice(2, 8)}`,
          event: (child.getAttribute('event') || 'start') as BpmnExecutionListener['event'],
          implementationType: del ? 'delegateExpression' : exp ? 'expression' : 'class',
          implementation: del || exp || cls || '',
        });
      } else if (local === 'taskListener') {
        const cls = child.getAttribute('class');
        const del = child.getAttribute('delegateExpression');
        const exp = child.getAttribute('expression');
        taskListeners.push({
          id: `tl_${Math.random().toString(36).slice(2, 8)}`,
          event: (child.getAttribute('event') || 'create') as BpmnTaskListener['event'],
          implementationType: del ? 'delegateExpression' : exp ? 'expression' : 'class',
          implementation: del || exp || cls || '',
          listenerId: child.getAttribute('id') || undefined,
        });
      } else if (!KNOWN_MODELED_EXTENSION_TAGS.has(local)) {
        try {
          rawExtensionXml.push(xmlSerializer.serializeToString(child));
        } catch {
          // Ignore unserializable fragments
        }
      }
    }
  }

  return { executionListeners, taskListeners, rawExtensionXml };
}

export interface ImportedFilesSummary {
  processCount: number;
  decisionCount: number;
  inputDataCount: number;
  knowledgeSourceCount: number;
  inferredVariablesCount: number;
  warnings: string[];
}

export interface ParsedDrdSlotMeta {
  slotKey: string;
  xmlId: string;
  name: string;
  sourceFileName: string;
}

export interface ParsedImportBundle {
  project: WorkspaceProject;
  summary: ImportedFilesSummary;
  drdSlots: ParsedDrdSlotMeta[];
  processSourceFiles: Map<string, string>;
  usedFallbackProcess: boolean;
  usedFallbackDecision: boolean;
}

function makeUniqueImportedId(base: string, used: Set<string>): string {
  const clean = base.trim() || 'id';
  if (!used.has(clean)) {
    used.add(clean);
    return clean;
  }
  let suffix = 2;
  while (used.has(`${clean}_${suffix}`)) {
    suffix += 1;
  }
  const unique = `${clean}_${suffix}`;
  used.add(unique);
  return unique;
}

function importCamundaFilesCore(
  files: { name: string; content: string }[],
  projectName = 'Imported Operaton Workspace',
  preserveRawDuplicates = false
): ParsedImportBundle {
  const parser = new DOMParser();
  const xmlSerializer = new XMLSerializer();
  const warnings: string[] = [];
  let detectedProfile: EngineTargetProfile | undefined;

  for (const f of files) {
    const lower = f.name.toLowerCase();
    if (!lower.endsWith('.bpmn') && !lower.endsWith('.dmn')) continue;
    if (
      f.content.includes('http://operaton.org/schema/1.0/') ||
      f.content.includes('xmlns:operaton=')
    ) {
      detectedProfile = 'operaton';
      break;
    }
    if (f.content.includes('http://camunda.org/schema/zeebe/1.0') || f.content.includes('xmlns:zeebe=')) {
      detectedProfile = 'camunda8';
    } else if (
      !detectedProfile &&
      (f.content.includes('http://camunda.org/schema/1.0/') || f.content.includes('xmlns:camunda='))
    ) {
      detectedProfile = 'camunda7';
    }
  }

  let schema: ProcessSchema = {
    title: 'ImportedProcessSchema',
    version: '1.0.0',
    fields: [],
  };
  const databaseSources: DatabaseSource[] = [];
  const decisions: DmnDecisionTable[] = [];
  const inputData: DmnInputData[] = [];
  const knowledgeSources: DmnKnowledgeSource[] = [];
  const businessKnowledgeModels: NonNullable<DmnModel['businessKnowledgeModels']> = [];
  const decisionServices: NonNullable<DmnModel['decisionServices']> = [];
  const dmnTextAnnotations: NonNullable<DmnModel['textAnnotations']> = [];
  const dmnAssociations: NonNullable<DmnModel['associations']> = [];
  const requirements: DmnRequirementEdge[] = [];
  const importedDrds: { id: string; name: string }[] = [];
  const drdSlots: ParsedDrdSlotMeta[] = [];
  const processes: BpmnProcess[] = [];
  const processSourceFiles = new Map<string, string>();

  let companionData: OperatonCompanionData | null = null;
  let resolvedProjectName = projectName;
  let resolvedDescription = `Imported from ${files.map((f) => f.name).join(', ')}`;
  let inferredVariablesCount = 0;

  // 1. Parse companion metadata and .schema.json files first
  for (const file of files) {
    if (!file.name.toLowerCase().endsWith('.json')) continue;
    try {
      const rawJson = JSON.parse(file.content) as Record<string, unknown>;
      if (rawJson && rawJson.format === 'operaton-modeler-data') {
        companionData = rawJson as unknown as OperatonCompanionData;
        if (Array.isArray(companionData.databaseSources)) {
          databaseSources.push(...companionData.databaseSources);
        }
        if (
          companionData.project?.name &&
          projectName === 'Imported Operaton Workspace'
        ) {
          resolvedProjectName = companionData.project.name;
        }
        if (companionData.project?.description) {
          resolvedDescription = companionData.project.description;
        }
        continue;
      }
    } catch {
      // Let jsonSchemaToProcessSchema report parse errors below
    }

    const parsed = jsonSchemaToProcessSchema(file.content, schema);
    if (parsed.ok) {
      schema = parsed.schema;
    } else {
      warnings.push(`Schema file "${file.name}" skipped: ${parsed.error}`);
    }
  }

  const dbExposedPaths = new Set(
    flattenSchemaVariables({ title: '', version: '1.0.0', fields: [] }, databaseSources).map(
      (v) => v.path
    )
  );
  const dbExposedLower = new Map<string, string>();
  for (const p of dbExposedPaths) {
    if (!dbExposedLower.has(p.toLowerCase())) dbExposedLower.set(p.toLowerCase(), p);
  }
  const schemaJsonPaths = new Set(
    flattenSchemaVariables(schema, databaseSources).map((v) => v.path)
  );
  const schemaJsonLower = new Map<string, string>();
  for (const p of schemaJsonPaths) {
    if (!schemaJsonLower.has(p.toLowerCase())) schemaJsonLower.set(p.toLowerCase(), p);
  }
  const existingSchemaPaths = new Set(schemaJsonPaths);
  const existingSchemaLower = new Map<string, string>(schemaJsonLower);
  const pendingVarRenames = new Map<string, string>();

  const isGenericPlaceholderSegment = (seg: string): boolean =>
    /^(formfield|field|var|variable|param|parameter|input|output|inputdata|col|arg|item)(?:_[a-zA-Z0-9-]+|\d+)?$/i.test(
      seg.trim()
    );

  const shouldNormalizeVariableSegment = (seg: string): boolean => {
    const trimmed = seg.trim();
    if (!trimmed) return true;
    if (/\s/.test(trimmed) || /_/.test(trimmed) || /-/.test(trimmed)) return true;
    if (!/^[a-z][a-zA-Z0-9]*$/.test(trimmed)) return true;
    if (isGenericPlaceholderSegment(trimmed)) return true;
    return false;
  };

  const resolveImportedFriendlyName = (
    rawKeyOrPath: string,
    rawLabel?: string | null
  ): string => {
    const cleanRaw = rawKeyOrPath.replace(/^\$\{/, '').replace(/\}$/, '').trim();
    const leaf = cleanRaw.split('.').pop()?.trim() || cleanRaw;
    const trimmedLabel = (rawLabel || '').trim();
    if (trimmedLabel && !isGenericPlaceholderSegment(trimmedLabel)) {
      if (/\s/.test(trimmedLabel)) return trimmedLabel;
      return humanizeVariableName(trimmedLabel);
    }
    return humanizeVariableName(leaf || 'variable');
  };

  const getSiblingNamesAtPrefix = (prefix: string): string[] => {
    if (!prefix) return schema.fields.map((f) => f.name);
    const parts = prefix.split('.').filter(Boolean);
    let cur = schema.fields;
    for (const p of parts) {
      const pLower = p.toLowerCase();
      const match =
        cur.find((f) => f.name === p) ||
        cur.find((f) => f.name.trim().toLowerCase() === pLower);
      if (!match) return [];
      cur = match.children || [];
    }
    return cur.map((f) => f.name);
  };

  const normalizeProcessVarPath = (
    rawPath: string,
    explicitLabel?: string | null
  ): { path: string; friendly: string } => {
    const clean = rawPath.replace(/^\$\{/, '').replace(/\}$/, '').trim();
    const fallbackFriendly = resolveImportedFriendlyName(clean, explicitLabel);
    if (!clean) return { path: '', friendly: fallbackFriendly };

    const canonicalDb = dbExposedPaths.has(clean)
      ? clean
      : dbExposedLower.get(clean.toLowerCase());
    if (canonicalDb) {
      return { path: canonicalDb, friendly: fallbackFriendly };
    }
    const canonicalSchema = schemaJsonPaths.has(clean)
      ? clean
      : schemaJsonLower.get(clean.toLowerCase());
    if (canonicalSchema) {
      return { path: canonicalSchema, friendly: fallbackFriendly };
    }
    const alreadyRemapped = pendingVarRenames.get(clean);
    if (alreadyRemapped) {
      return {
        path: alreadyRemapped,
        friendly: resolveImportedFriendlyName(alreadyRemapped, explicitLabel),
      };
    }

    const parts = clean.split('.').map((p) => p.trim()).filter(Boolean);
    if (parts.length === 0) return { path: '', friendly: fallbackFriendly };

    const normalizedParts: string[] = [];
    let prefixAcc = '';
    for (let i = 0; i < parts.length; i++) {
      const seg = parts[i];
      const isLast = i === parts.length - 1;
      const segFriendly = isLast
        ? resolveImportedFriendlyName(seg, explicitLabel)
        : humanizeVariableName(seg);
      const siblings = getSiblingNamesAtPrefix(prefixAcc);
      const candidateBase = shouldNormalizeVariableSegment(seg)
        ? generateMeaningfulId(segFriendly || seg, undefined, 'variable') || seg
        : seg;
      const segLower = seg.toLowerCase();
      const baseLower = candidateBase.toLowerCase();
      const existingSibling =
        siblings.find((s) => s === seg || s === candidateBase) ||
        siblings.find(
          (s) => s.toLowerCase() === segLower || s.toLowerCase() === baseLower
        );

      let nextSeg = seg;
      if (existingSibling && (!isLast || !isGenericPlaceholderSegment(seg))) {
        // Reuse existing parent/leaf identifier so double identifiers merge instead of creating _2 clones
        nextSeg = existingSibling;
      } else if (shouldNormalizeVariableSegment(seg)) {
        const generated = isGenericPlaceholderSegment(seg)
          ? generateMeaningfulId(segFriendly || seg, siblings, 'variable')
          : candidateBase;
        if (generated) nextSeg = generated;
      }
      normalizedParts.push(nextSeg);
      prefixAcc = prefixAcc ? `${prefixAcc}.${nextSeg}` : nextSeg;
    }

    const nextPath = normalizedParts.join('.');
    if (nextPath && nextPath !== clean && !pendingVarRenames.has(clean)) {
      pendingVarRenames.set(clean, nextPath);
    }
    return {
      path: nextPath || clean,
      friendly: fallbackFriendly,
    };
  };

  const setFriendlyNameIfBlank = (
    fields: SchemaField[],
    parts: string[],
    friendlyName: string
  ): boolean => {
    if (parts.length === 0) return false;
    const headLower = parts[0].toLowerCase();
    for (const f of fields) {
      if (f.name !== parts[0] && f.name.trim().toLowerCase() !== headLower) continue;
      if (parts.length === 1) {
        if (!f.friendlyName?.trim()) {
          f.friendlyName = friendlyName;
          return true;
        }
        return false;
      }
      if (f.children) {
        return setFriendlyNameIfBlank(f.children, parts.slice(1), friendlyName);
      }
    }
    return false;
  };

  const ensureVar = (
    path: string,
    type: SchemaFieldType,
    sourceKind: 'process' | 'database' | 'dmnOutput',
    sourceRef?: string,
    friendlyName?: string,
    generatedOutput?: boolean
  ) => {
    const clean = path.replace(/^\$\{/, '').replace(/\}$/, '').trim();
    if (!clean || /\s/.test(clean) || /[()+\-*/><=!]/.test(clean)) return;
    const trimmedFriendly = resolveImportedFriendlyName(clean, friendlyName);
    if (dbExposedPaths.has(clean) || dbExposedLower.has(clean.toLowerCase())) return;
    const matchedExisting = existingSchemaPaths.has(clean)
      ? clean
      : existingSchemaLower.get(clean.toLowerCase());
    if (matchedExisting) {
      if (trimmedFriendly) {
        setFriendlyNameIfBlank(
          schema.fields,
          matchedExisting.split('.').map((p) => p.trim()).filter(Boolean),
          trimmedFriendly
        );
      }
      if (generatedOutput) {
        const rootName = matchedExisting.split('.')[0]?.trim();
        if (rootName) {
          schema = {
            ...schema,
            fields: schema.fields.map((f) =>
              f.name === rootName && !f.generatedOutput
                ? { ...f, generatedOutput: true }
                : f
            ),
          };
        }
      }
      return;
    }
    schema = addVariableToSchema(schema, clean, {
      friendlyName: trimmedFriendly,
      type,
      sourceKind,
      sourceRef,
      required: true,
      inferred: false,
      generatedOutput,
    });
    existingSchemaPaths.add(clean);
    existingSchemaLower.set(clean.toLowerCase(), clean);
    inferredVariablesCount++;
  };

  const extractDmnRef = (raw: string | null | undefined): string => {
    if (!raw) return '';
    const trimmed = raw.trim();
    const hashIdx = trimmed.lastIndexOf('#');
    return hashIdx >= 0 ? trimmed.slice(hashIdx + 1).trim() : trimmed;
  };

  interface PendingDecisionLink {
    targetDecisionId: string;
    kind: DmnRequirementEdge['kind'];
    hrefKey: string;
    reqId?: string;
    fileNodeIdByKey: Map<string, string>;
    fileEdgeWaypointsByRef: Map<string, { drdId?: string; waypoints: { x: number; y: number }[] }>;
  }
  const pendingDecisionLinks: PendingDecisionLink[] = [];
  const pendingDmnAssocs: {
    key: string;
    sourceKey: string;
    targetKey: string;
    drdId?: string;
    waypoints?: { x: number; y: number }[];
    fileNodeIdByKey: Map<string, string>;
  }[] = [];
  const usedImportedDrdIds = new Set<string>();
  const allocateImportedDrdId = (preferred: string): string => {
    const base = preferred.trim() || 'drd_main';
    if (!usedImportedDrdIds.has(base)) {
      usedImportedDrdIds.add(base);
      return base;
    }
    let suffix = 2;
    while (usedImportedDrdIds.has(`${base}_${suffix}`)) {
      suffix += 1;
    }
    const unique = `${base}_${suffix}`;
    usedImportedDrdIds.add(unique);
    return unique;
  };

  // 2. Parse DMN files
  for (const file of files) {
    if (!file.name.toLowerCase().endsWith('.dmn')) continue;
    const doc = parser.parseFromString(file.content, 'application/xml');
    if (doc.getElementsByTagName('parsererror').length > 0) {
      warnings.push(`Failed to parse DMN XML "${file.name}".`);
      continue;
    }

    const boundsMap = new Map<
      string,
      { x: number; y: number; width: number; height: number; drdId?: string }
    >();
    const fileDrdIdMap = new Map<string, string>();
    const fileNodeIdByKey = new Map<string, string>();
    const fileEdgeWaypointsByRef = new Map<
      string,
      { drdId?: string; waypoints: { x: number; y: number }[] }
    >();
    const fileBaseName = file.name.replace(/\.dmn$/i, '').trim() || 'Imported DRD';

    const diagrams = getElementsByLocalName(doc, 'DMNDiagram');
    let fileDefaultDrdId: string | undefined;
    if (diagrams.length > 0) {
      diagrams.forEach((diag, diagIdx) => {
        const rawDrdId = diag.getAttribute('id')?.trim() || `drd_${drdSlots.length + 1}`;
        const slotKey = `__drd_slot_${drdSlots.length}`;
        const drdId = preserveRawDuplicates ? slotKey : allocateImportedDrdId(rawDrdId);
        fileDrdIdMap.set(rawDrdId, drdId);
        if (!fileDefaultDrdId) fileDefaultDrdId = drdId;
        const drdName =
          diag.getAttribute('name')?.trim() ||
          (diagrams.length > 1
            ? `${fileBaseName} (${diagIdx + 1})`
            : fileBaseName);
        drdSlots.push({
          slotKey: drdId,
          xmlId: rawDrdId,
          name: drdName,
          sourceFileName: file.name,
        });
        importedDrds.push({ id: drdId, name: drdName });

        for (const shape of getElementsByLocalName(diag, 'DMNShape')) {
          const ref = extractDmnRef(shape.getAttribute('dmnElementRef'));
          const b = getShapeOwnBounds(shape);
          if (ref && b) {
            boundsMap.set(ref, {
              x: parseFiniteAttr(b.getAttribute('x'), 120),
              y: parseFiniteAttr(b.getAttribute('y'), 120),
              width: parseFiniteAttr(b.getAttribute('width'), 180),
              height: parseFiniteAttr(b.getAttribute('height'), 80),
              drdId,
            });
          }
        }

        for (const edge of getElementsByLocalName(diag, 'DMNEdge')) {
          const ref = extractDmnRef(edge.getAttribute('dmnElementRef'));
          const wps = extractWaypoints(edge);
          if (ref && wps.length >= 2) {
            let totalLen = 0;
            for (let i = 1; i < wps.length; i++) {
              totalLen += Math.hypot(wps[i].x - wps[i - 1].x, wps[i].y - wps[i - 1].y);
            }
            fileEdgeWaypointsByRef.set(ref, {
              drdId,
              waypoints: totalLen >= 2 ? wps : [],
            });
          } else if (ref) {
            fileEdgeWaypointsByRef.set(ref, { drdId, waypoints: [] });
          }
        }
      });
    } else {
      const compDrd0 = companionData?.dmnMetadata?.drds?.[0];
      const rawDrdId = compDrd0?.id?.trim() || 'drd_main';
      const slotKey = `__drd_slot_${drdSlots.length}`;
      const fallbackDrdId = preserveRawDuplicates
        ? slotKey
        : allocateImportedDrdId(
            compDrd0?.id && !usedImportedDrdIds.has(compDrd0.id) ? compDrd0.id : 'drd_main'
          );
      fileDefaultDrdId = fallbackDrdId;
      const drdName =
        compDrd0?.name && rawDrdId === compDrd0.id ? compDrd0.name : fileBaseName;
      drdSlots.push({
        slotKey: fallbackDrdId,
        xmlId: rawDrdId,
        name: drdName,
        sourceFileName: file.name,
      });
      importedDrds.push({
        id: fallbackDrdId,
        name: drdName,
      });
      for (const shape of getElementsByLocalName(doc, 'DMNShape')) {
        const ref = extractDmnRef(shape.getAttribute('dmnElementRef'));
        const b = getShapeOwnBounds(shape);
        if (ref && b) {
          boundsMap.set(ref, {
            x: parseFiniteAttr(b.getAttribute('x'), 120),
            y: parseFiniteAttr(b.getAttribute('y'), 120),
            width: parseFiniteAttr(b.getAttribute('width'), 180),
            height: parseFiniteAttr(b.getAttribute('height'), 80),
            drdId: fallbackDrdId,
          });
        }
      }
      for (const edge of getElementsByLocalName(doc, 'DMNEdge')) {
        const ref = extractDmnRef(edge.getAttribute('dmnElementRef'));
        const wps = extractWaypoints(edge);
        if (ref && wps.length >= 2) {
          let totalLen = 0;
          for (let i = 1; i < wps.length; i++) {
            totalLen += Math.hypot(wps[i].x - wps[i - 1].x, wps[i].y - wps[i - 1].y);
          }
          if (totalLen >= 2) {
            fileEdgeWaypointsByRef.set(ref, { drdId: fallbackDrdId, waypoints: wps });
          }
        }
      }
    }

    const resolveMetaDrdId = (metaDrdId?: string): string | undefined => {
      if (!metaDrdId) return undefined;
      if (fileDrdIdMap.has(metaDrdId)) return fileDrdIdMap.get(metaDrdId);
      if (!preserveRawDuplicates && !usedImportedDrdIds.has(metaDrdId)) return metaDrdId;
      return undefined;
    };

    const collectElementRequirements = (parentEl: Element, targetId: string) => {
      for (const ir of getDirectChildElements(parentEl, 'informationRequirement')) {
        const reqId = ir.getAttribute('id') || undefined;
        const reqDec = getDirectChildElements(ir, 'requiredDecision')[0];
        const reqDecHref = extractDmnRef(reqDec?.getAttribute('href'));
        if (reqDecHref) {
          pendingDecisionLinks.push({
            targetDecisionId: targetId,
            kind: 'requiredDecision',
            hrefKey: reqDecHref,
            reqId,
            fileNodeIdByKey,
            fileEdgeWaypointsByRef,
          });
        }
        const reqInp = getDirectChildElements(ir, 'requiredInput')[0];
        const reqInpHref = extractDmnRef(reqInp?.getAttribute('href'));
        if (reqInpHref) {
          pendingDecisionLinks.push({
            targetDecisionId: targetId,
            kind: 'requiredInput',
            hrefKey: reqInpHref,
            reqId,
            fileNodeIdByKey,
            fileEdgeWaypointsByRef,
          });
        }
      }

      for (const ar of getDirectChildElements(parentEl, 'authorityRequirement')) {
        const reqId = ar.getAttribute('id') || undefined;
        for (const tagName of ['requiredAuthority', 'requiredDecision', 'requiredInput'] as const) {
          const refEl = getDirectChildElements(ar, tagName)[0];
          const refHref = extractDmnRef(refEl?.getAttribute('href'));
          if (refHref) {
            pendingDecisionLinks.push({
              targetDecisionId: targetId,
              kind: 'authorityRequirement',
              hrefKey: refHref,
              reqId,
              fileNodeIdByKey,
              fileEdgeWaypointsByRef,
            });
          }
        }
      }

      for (const kr of getDirectChildElements(parentEl, 'knowledgeRequirement')) {
        const reqId = kr.getAttribute('id') || undefined;
        const reqKn = getDirectChildElements(kr, 'requiredKnowledge')[0];
        const reqKnHref = extractDmnRef(reqKn?.getAttribute('href'));
        if (reqKnHref) {
          pendingDecisionLinks.push({
            targetDecisionId: targetId,
            kind: 'knowledgeRequirement',
            hrefKey: reqKnHref,
            reqId,
            fileNodeIdByKey,
            fileEdgeWaypointsByRef,
          });
        }
      }
    };

    // Input Data nodes
    for (const inpEl of getElementsByLocalName(doc, 'inputData')) {
      const key = inpEl.getAttribute('id') || `InputData_${inputData.length + 1}`;
      const name = inpEl.getAttribute('name') || key;
      const pos = boundsMap.get(key) || {
        x: 100 + inputData.length * 180,
        y: 340,
        width: 140,
        height: 45,
      };
      const varPaths: string[] = [];

      for (const prop of getElementsByLocalName(inpEl, 'property')) {
        if (prop.getAttribute('name') === 'schemaPath' && prop.getAttribute('value')) {
          varPaths.push(prop.getAttribute('value')!);
        }
      }
      const inpFriendly = resolveImportedFriendlyName(key, inpEl.getAttribute('name'));
      if (varPaths.length === 0) {
        const generatedId = generateMeaningfulId(
          inpFriendly,
          Array.from(existingSchemaPaths),
          'variable'
        );
        if (generatedId) {
          varPaths.push(generatedId);
          ensureVar(generatedId, 'string', 'process', undefined, inpFriendly);
        }
      } else {
        for (let vi = 0; vi < varPaths.length; vi++) {
          const vp = varPaths[vi];
          const norm = normalizeProcessVarPath(vp, vp.includes('.') ? undefined : inpFriendly);
          if (norm.path) {
            varPaths[vi] = norm.path;
            ensureVar(norm.path, 'string', 'process', undefined, norm.friendly);
          }
        }
      }
      const inpMeta = companionData?.dmnMetadata?.inputData?.find((i) => i.key === key);
      const inpId = `ind_${Math.random().toString(36).slice(2, 8)}`;
      fileNodeIdByKey.set(key, inpId);
      inputData.push({
        id: inpId,
        key,
        name,
        drdId: resolveMetaDrdId(inpMeta?.drdId) || pos.drdId || fileDefaultDrdId,
        variablePaths: varPaths,
        x: pos.x,
        y: pos.y,
        width: pos.width,
        height: pos.height,
        annotation: inpMeta?.annotation,
      });
    }

    // Knowledge Sources
    for (const ksEl of getElementsByLocalName(doc, 'knowledgeSource')) {
      const key = ksEl.getAttribute('id') || `KS_${knowledgeSources.length + 1}`;
      const name = ksEl.getAttribute('name') || key;
      const ksId = `ks_${Math.random().toString(36).slice(2, 8)}`;
      const pos = boundsMap.get(key) || {
        x: 480,
        y: 340,
        width: 150,
        height: 60,
      };
      const ksMeta = companionData?.dmnMetadata?.knowledgeSources?.find((k) => k.key === key);
      let sourceType: DmnKnowledgeSource['sourceType'] = 'policy';
      let databaseSourceId: string | undefined = ksMeta?.databaseSourceId;
      const refPaths: string[] = [];

      for (const prop of getElementsByLocalName(ksEl, 'property')) {
        const pName = prop.getAttribute('name');
        const pVal = prop.getAttribute('value') || '';
        if (
          pName === 'sourceType' &&
          (pVal === 'database' || pVal === 'policy' || pVal === 'regulation' || pVal === 'model')
        ) {
          sourceType = pVal;
        }
        if (pName === 'databaseSourceId' && pVal) databaseSourceId = pVal;
        if (pName === 'schemaPath' && pVal) refPaths.push(pVal);
      }

      const xmlDescription = getDirectChildElements(ksEl, 'description')[0]?.textContent?.trim();

      fileNodeIdByKey.set(key, ksId);
      knowledgeSources.push({
        id: ksId,
        key,
        name,
        drdId: resolveMetaDrdId(ksMeta?.drdId) || pos.drdId || fileDefaultDrdId,
        sourceType,
        databaseSourceId,
        referencedPaths: refPaths,
        description: ksMeta?.description || xmlDescription,
        annotation: ksMeta?.annotation,
        x: pos.x,
        y: pos.y,
        width: pos.width,
        height: pos.height,
      });
      collectElementRequirements(ksEl, ksId);
    }

    // Business Knowledge Models
    for (const bkmEl of getElementsByLocalName(doc, 'businessKnowledgeModel')) {
      const key = bkmEl.getAttribute('id') || `BKM_${businessKnowledgeModels.length + 1}`;
      const name = bkmEl.getAttribute('name') || key;
      const bkmId = `bkm_${Math.random().toString(36).slice(2, 8)}`;
      const pos = boundsMap.get(key) || {
        x: 220 + businessKnowledgeModels.length * 180,
        y: 300,
        width: 150,
        height: 60,
      };
      const litEl = getElementsByLocalName(bkmEl, 'literalExpression')[0];
      const exprText = litEl ? getDirectChildElements(litEl, 'text')[0]?.textContent?.trim() : undefined;
      const xmlDescription = getDirectChildElements(bkmEl, 'description')[0]?.textContent?.trim();
      fileNodeIdByKey.set(key, bkmId);
      businessKnowledgeModels.push({
        id: bkmId,
        key,
        name,
        drdId: pos.drdId || fileDefaultDrdId,
        expressionText: exprText,
        description: xmlDescription,
        x: pos.x,
        y: pos.y,
        width: pos.width,
        height: pos.height,
      });
      collectElementRequirements(bkmEl, bkmId);
    }

    // Decision Services
    for (const dsEl of getElementsByLocalName(doc, 'decisionService')) {
      const key = dsEl.getAttribute('id') || `DecisionService_${decisionServices.length + 1}`;
      const name = dsEl.getAttribute('name') || key;
      const pos = boundsMap.get(key) || { x: 100, y: 80, width: 260, height: 180 };
      const outputDecisionKeys = getDirectChildElements(dsEl, 'outputDecision')
        .map((e) => extractDmnRef(e.getAttribute('href')))
        .filter(Boolean);
      const encapsulatedDecisionKeys = getDirectChildElements(dsEl, 'encapsulatedDecision')
        .map((e) => extractDmnRef(e.getAttribute('href')))
        .filter(Boolean);
      const dsId = `ds_${Math.random().toString(36).slice(2, 8)}`;
      fileNodeIdByKey.set(key, dsId);
      decisionServices.push({
        id: dsId,
        key,
        name,
        drdId: pos.drdId || fileDefaultDrdId,
        outputDecisionKeys,
        encapsulatedDecisionKeys,
        x: pos.x,
        y: pos.y,
        width: pos.width,
        height: pos.height,
      });
    }

    // DMN Text Annotations & Associations
    for (const annEl of getElementsByLocalName(doc, 'textAnnotation')) {
      const key = annEl.getAttribute('id') || `TextAnnotation_${dmnTextAnnotations.length + 1}`;
      const text = getDirectChildElements(annEl, 'text')[0]?.textContent?.trim() || '';
      const pos = boundsMap.get(key) || { x: 420, y: 80, width: 160, height: 50 };
      const annId = `dta_${Math.random().toString(36).slice(2, 8)}`;
      fileNodeIdByKey.set(key, annId);
      dmnTextAnnotations.push({
        id: annId,
        key,
        text,
        drdId: pos.drdId || fileDefaultDrdId,
        x: pos.x,
        y: pos.y,
        width: pos.width,
        height: pos.height,
      });
    }

    for (const assocEl of getElementsByLocalName(doc, 'association')) {
      const key = assocEl.getAttribute('id') || `Assoc_${pendingDmnAssocs.length + 1}`;
      const sRef = extractDmnRef(getDirectChildElements(assocEl, 'sourceRef')[0]?.getAttribute('href'));
      const tRef = extractDmnRef(getDirectChildElements(assocEl, 'targetRef')[0]?.getAttribute('href'));
      if (!sRef || !tRef) continue;
      const wpInfo = fileEdgeWaypointsByRef.get(key);
      pendingDmnAssocs.push({
        key,
        sourceKey: sRef,
        targetKey: tRef,
        drdId: wpInfo?.drdId || fileDefaultDrdId,
        waypoints: wpInfo?.waypoints,
        fileNodeIdByKey,
      });
    }

    // Decisions (Decision Tables, Literal Expressions, or placeholder DRD Decisions)
    for (const decEl of getElementsByLocalName(doc, 'decision')) {
      const decKey = decEl.getAttribute('id') || `decision_${decisions.length + 1}`;
      const decName = decEl.getAttribute('name') || decKey;
      const decId = `dec_${Math.random().toString(36).slice(2, 8)}`;
      fileNodeIdByKey.set(decKey, decId);
      const pos = boundsMap.get(decKey) || {
        x: 140 + decisions.length * 260,
        y: 120,
        width: 180,
        height: 80,
      };
      const decMeta = companionData?.dmnMetadata?.decisions?.find((d) => d.decisionKey === decKey);
      const decXmlDescription = getDirectChildElements(decEl, 'description')[0]?.textContent?.trim();
      const decTtl = getCamundaAttr(decEl, 'historyTimeToLive') || decMeta?.historyTimeToLive;
      const decVersionTag = getCamundaAttr(decEl, 'versionTag') || decMeta?.versionTag;

      collectElementRequirements(decEl, decId);

      const dtEl = getDirectChildElements(decEl, 'decisionTable')[0];
      const litEl = getDirectChildElements(decEl, 'literalExpression')[0];

      if (!dtEl) {
        const varEl = getDirectChildElements(decEl, 'variable')[0];
        const rawExprText =
          decMeta?.expressionText ??
          (litEl ? getDirectChildElements(litEl, 'text')[0]?.textContent?.trim() : '') ??
          '';
        const exprText = rawExprText ? normalizeBooleanKeywords(rawExprText) : '';

        const inputs: DmnInputColumn[] = (decMeta?.inputs || []).map((im, idx) => {
          const kind = im.sourceKind || (dbExposedPaths.has(im.schemaPath) ? 'database' : 'process');
          const tRef = sanitizeCamundaTypeRef(im.typeRef);
          const resolved =
            kind === 'process'
              ? normalizeProcessVarPath(im.schemaPath, im.label)
              : {
                  path: im.schemaPath,
                  friendly: resolveImportedFriendlyName(im.schemaPath, im.label),
                };
          ensureVar(resolved.path, mapCamundaTypeRefToSchema(tRef), kind, undefined, resolved.friendly);
          return {
            id: im.id || `in_${idx + 1}`,
            label: resolved.friendly,
            schemaPath: resolved.path,
            typeRef: tRef,
            sourceKind: kind,
            inputVariable: im.inputVariable || resolved.path.split('.').pop() || resolved.path,
          };
        });

        const outputs: DmnOutputColumn[] =
          decMeta?.outputs && decMeta.outputs.length > 0
            ? decMeta.outputs.map((om, idx) => {
                const tRef = sanitizeCamundaTypeRef(om.typeRef);
                ensureVar(om.schemaPath, mapCamundaTypeRefToSchema(tRef), 'dmnOutput', decId, om.label, true);
                return {
                  id: om.id || `out_${idx + 1}`,
                  label: om.label || humanizeVariableName(om.name),
                  name: om.name,
                  schemaPath: om.schemaPath,
                  typeRef: tRef,
                  allowedValues: om.allowedValues,
                };
              })
            : [
                (() => {
                  const sanitizedDecKey =
                    decKey.replace(/[^a-zA-Z0-9_]/g, '_') || 'expressionResult';
                  const name =
                    varEl?.getAttribute('name') ||
                    (litEl ? sanitizedDecKey : 'result');
                  const tRef = sanitizeCamundaTypeRef(varEl?.getAttribute('typeRef'));
                  const schemaPath = litEl
                    ? sanitizedDecKey
                    : `${sanitizedDecKey}.${name}`;
                  const outFriendly = litEl
                    ? decName
                    : resolveImportedFriendlyName(name, decName);
                  ensureVar(schemaPath, mapCamundaTypeRefToSchema(tRef), 'dmnOutput', decId, outFriendly, true);
                  return {
                    id: 'out_1',
                    label: outFriendly,
                    name,
                    schemaPath,
                    typeRef: tRef,
                  };
                })(),
              ];

        const resolvedExprText =
          outputs.length === 1 && outputs[0].typeRef === 'boolean'
            ? normalizeDmnBooleanCell(exprText, 'boolean')
            : exprText;

        decisions.push({
          id: decId,
          decisionKey: decKey,
          name: decName,
          drdId: resolveMetaDrdId(decMeta?.drdId) || pos.drdId || fileDefaultDrdId,
          decisionKind: litEl ? 'literalExpression' : decMeta?.decisionKind || 'decisionTable',
          expressionLanguage: litEl ? 'feel' : undefined,
          expressionText: resolvedExprText,
          resultVariable: decMeta?.resultVariable,
          mapDecisionResult: decMeta?.mapDecisionResult || (litEl ? 'singleEntry' : 'singleResult'),
          historyTimeToLive: decTtl,
          versionTag: decVersionTag,
          hitPolicy: 'UNIQUE',
          inputs,
          outputs,
          rules: [],
          x: pos.x,
          y: pos.y,
          width: pos.width,
          height: pos.height,
          description: decMeta?.description || decXmlDescription,
          annotation: decMeta?.annotation,
        });
        continue;
      }

      const hitPolicy = (dtEl.getAttribute('hitPolicy') || 'UNIQUE') as DmnHitPolicy;
      const aggregation = (dtEl.getAttribute('aggregation') || 'NONE') as DmnCollectAggregator;

      const inputs: DmnInputColumn[] = [];
      for (const inEl of getDirectChildElements(dtEl, 'input')) {
        const colId = inEl.getAttribute('id') || `in_${inputs.length + 1}`;
        const label = inEl.getAttribute('label') || colId;
        const inputVariable = getCamundaAttr(inEl, 'inputVariable') || '';
        const exprEl = getDirectChildElements(inEl, 'inputExpression')[0];
        const typeRef = sanitizeCamundaTypeRef(exprEl?.getAttribute('typeRef'));
        const exprText =
          getDirectChildElements(exprEl || inEl, 'text')[0]?.textContent?.trim() ||
          inputVariable ||
          label;
        const inpMeta = decMeta?.inputs?.find(
          (im) => im.id === colId || (im.schemaPath && im.schemaPath === exprText.replace(/\s+/g, ''))
        );
        const isPlainVarPath =
          /^[a-zA-Z_][a-zA-Z0-9_.]*$/.test(exprText) && !exprText.endsWith('.');
        const isExpressionMode =
          inpMeta?.inputMode === 'expression' || !isPlainVarPath;

        if (isExpressionMode) {
          inputs.push({
            id: colId,
            label,
            inputMode: 'expression',
            inputExpression: inpMeta?.inputExpression ?? exprText,
            schemaPath: '',
            typeRef,
            sourceKind: 'process',
            inputVariable: inputVariable || colId,
          });
        } else {
          const rawSchemaPath = exprText.replace(/\s+/g, '');
          const inferredKind =
            inpMeta?.sourceKind ||
            (dbExposedPaths.has(rawSchemaPath) ? 'database' : 'process');

          const explicitInputLabel = label && label !== colId ? label : undefined;
          const resolved =
            inferredKind === 'process'
              ? normalizeProcessVarPath(rawSchemaPath, explicitInputLabel)
              : {
                  path: rawSchemaPath,
                  friendly: resolveImportedFriendlyName(rawSchemaPath, explicitInputLabel),
                };
          const schemaPath = resolved.path || rawSchemaPath;
          const leafSeg = schemaPath.split('.').pop() || schemaPath;
          ensureVar(
            schemaPath,
            mapCamundaTypeRefToSchema(typeRef),
            inferredKind,
            undefined,
            resolved.friendly
          );

          inputs.push({
            id: colId,
            label: resolved.friendly || label,
            inputMode: 'variable',
            schemaPath,
            typeRef,
            sourceKind: inferredKind,
            inputVariable: inputVariable || leafSeg || colId,
          });
        }
      }

      const outEls = getDirectChildElements(dtEl, 'output');
      const isSingleTableOutput = outEls.length <= 1;
      const sanitizedDecKey = decKey.replace(/[^a-zA-Z0-9_]/g, '_');
      const outputs: DmnOutputColumn[] = [];
      for (const outEl of outEls) {
        const colId = outEl.getAttribute('id') || `out_${outputs.length + 1}`;
        const name = outEl.getAttribute('name') || colId;
        const label = outEl.getAttribute('label') || name;
        const typeRef = sanitizeCamundaTypeRef(outEl.getAttribute('typeRef'));
        const outMeta = decMeta?.outputs?.find(
          (om) => om.id === colId || om.name === name
        );
        const schemaPath =
          outMeta?.schemaPath ||
          (isSingleTableOutput ? sanitizedDecKey || name : `${decKey}.${name}`);
        const outFriendly = resolveImportedFriendlyName(
          name,
          label && label !== colId && label !== name ? label : isSingleTableOutput ? decName : undefined
        );

        ensureVar(schemaPath, mapCamundaTypeRefToSchema(typeRef), 'dmnOutput', decId, outFriendly, true);

        outputs.push({
          id: colId,
          label: outFriendly || label,
          name: isSingleTableOutput ? schemaPath.split('.').pop() || name : name,
          schemaPath,
          typeRef,
          allowedValues: outMeta?.allowedValues,
        });
      }

      const rules: DmnRuleRow[] = [];
      for (const ruleEl of getDirectChildElements(dtEl, 'rule')) {
        const ruleId = ruleEl.getAttribute('id') || `rule_${rules.length + 1}`;
        const annotation = getDirectChildElements(ruleEl, 'description')[0]?.textContent?.trim();
        const inputEntries: Record<string, string> = {};
        const outputEntries: Record<string, string> = {};

        const inEntries = getDirectChildElements(ruleEl, 'inputEntry');
        inputs.forEach((col, i) => {
          const text = inEntries[i]
            ? getDirectChildElements(inEntries[i], 'text')[0]?.textContent?.trim() ?? '-'
            : '-';
          inputEntries[col.id] = normalizeDmnBooleanCell(text || '-', col.typeRef);
        });

        const outEntries = getDirectChildElements(ruleEl, 'outputEntry');
        outputs.forEach((col, i) => {
          const text = outEntries[i]
            ? getDirectChildElements(outEntries[i], 'text')[0]?.textContent?.trim() ?? ''
            : '';
          outputEntries[col.id] = normalizeDmnBooleanCell(text, col.typeRef);
        });

        rules.push({
          id: ruleId,
          inputEntries,
          outputEntries,
          annotation,
        });
      }

      decisions.push({
        id: decId,
        decisionKey: decKey,
        name: decName,
        drdId: resolveMetaDrdId(decMeta?.drdId) || pos.drdId || fileDefaultDrdId,
        decisionKind: decMeta?.decisionKind || 'decisionTable',
        resultVariable:
          decMeta?.resultVariable ||
          (outputs.length <= 1 ? outputs[0]?.schemaPath : undefined),
        mapDecisionResult:
          decMeta?.mapDecisionResult ||
          (outputs.length <= 1 ? 'singleEntry' : 'singleResult'),
        historyTimeToLive: decTtl,
        versionTag: decVersionTag,
        hitPolicy,
        aggregation,
        inputs,
        outputs,
        rules,
        x: pos.x,
        y: pos.y,
        width: pos.width,
        height: pos.height,
        description: decMeta?.description || decXmlDescription,
        annotation: decMeta?.annotation,
      });
    }
  }

  // Unified lookup across all DRD node kinds (preferring nodes from the same file)
  const resolveDmnKeyId = (k: string, fileMap?: Map<string, string>): string | undefined =>
    fileMap?.get(k) ||
    decisions.find((d) => d.decisionKey === k)?.id ||
    inputData.find((i) => i.key === k)?.id ||
    knowledgeSources.find((x) => x.key === k)?.id ||
    businessKnowledgeModels.find((b) => b.key === k)?.id ||
    decisionServices.find((s) => s.key === k)?.id ||
    dmnTextAnnotations.find((a) => a.key === k)?.id;

  const resolveDmnNodeDrdId = (id: string): string | undefined =>
    decisions.find((d) => d.id === id)?.drdId ||
    inputData.find((i) => i.id === id)?.drdId ||
    knowledgeSources.find((k) => k.id === id)?.drdId ||
    businessKnowledgeModels.find((b) => b.id === id)?.drdId ||
    decisionServices.find((s) => s.id === id)?.drdId ||
    dmnTextAnnotations.find((a) => a.id === id)?.drdId;

  // Resolve DRD pending links & preserve waypoints
  for (const link of pendingDecisionLinks) {
    const wpEntry = link.reqId ? link.fileEdgeWaypointsByRef.get(link.reqId) : undefined;
    const srcId = resolveDmnKeyId(link.hrefKey, link.fileNodeIdByKey);
    if (!srcId) continue;

    const tgtDrdId = resolveDmnNodeDrdId(link.targetDecisionId);
    const srcDrdId = resolveDmnNodeDrdId(srcId);
    const drdId =
      tgtDrdId && srcDrdId && tgtDrdId === srcDrdId
        ? tgtDrdId
        : wpEntry?.drdId || tgtDrdId || srcDrdId;
    const waypoints =
      wpEntry?.waypoints && wpEntry.waypoints.length >= 2 ? wpEntry.waypoints : undefined;

    requirements.push({
      id: `req_${Math.random().toString(36).slice(2, 8)}`,
      ...(link.reqId ? { key: link.reqId } : {}),
      kind: link.kind,
      drdId,
      sourceId: srcId,
      targetDecisionId: link.targetDecisionId,
      waypoints,
    });

    if (link.kind === 'requiredDecision') {
      const upDec = decisions.find((d) => d.id === srcId);
      const downDec = decisions.find((d) => d.id === link.targetDecisionId);
      if (upDec && downDec) {
        for (const inp of downDec.inputs) {
          const matchedOut = upDec.outputs.find(
            (o) =>
              o.name === inp.inputVariable ||
              o.name === inp.schemaPath ||
              o.schemaPath === inp.schemaPath
          );
          if (matchedOut) {
            inp.sourceKind = 'dmnOutput';
            inp.requiredDecisionId = upDec.id;
            inp.schemaPath = matchedOut.schemaPath;
          }
        }
      }
    }
  }

  for (const pa of pendingDmnAssocs) {
    const sid = resolveDmnKeyId(pa.sourceKey, pa.fileNodeIdByKey);
    const tid = resolveDmnKeyId(pa.targetKey, pa.fileNodeIdByKey);
    if (sid && tid) {
      dmnAssociations.push({
        id: `da_${Math.random().toString(36).slice(2, 8)}`,
        key: pa.key,
        drdId: pa.drdId || resolveDmnNodeDrdId(sid) || resolveDmnNodeDrdId(tid),
        sourceId: sid,
        targetId: tid,
        waypoints: pa.waypoints,
      });
    }
  }

  // Shift negative DMN coordinates per diagram into positive coordinate space
  const dmnXVals = [
    ...decisions.map((d) => d.x),
    ...inputData.map((i) => i.x),
    ...knowledgeSources.map((k) => k.x),
    ...businessKnowledgeModels.map((b) => b.x),
    ...decisionServices.map((s) => s.x),
    ...dmnTextAnnotations.map((a) => a.x),
    ...requirements.flatMap((r) => (r.waypoints || []).map((w) => w.x)),
    ...dmnAssociations.flatMap((a) => (a.waypoints || []).map((w) => w.x)),
  ];
  const dmnYVals = [
    ...decisions.map((d) => d.y),
    ...inputData.map((i) => i.y),
    ...knowledgeSources.map((k) => k.y),
    ...businessKnowledgeModels.map((b) => b.y),
    ...decisionServices.map((s) => s.y),
    ...dmnTextAnnotations.map((a) => a.y),
    ...requirements.flatMap((r) => (r.waypoints || []).map((w) => w.y)),
    ...dmnAssociations.flatMap((a) => (a.waypoints || []).map((w) => w.y)),
  ];
  const dmnMinX = dmnXVals.length ? Math.min(...dmnXVals) : 40;
  const dmnMinY = dmnYVals.length ? Math.min(...dmnYVals) : 40;
  const dmnShiftX = dmnMinX < 36 ? 40 - dmnMinX : 0;
  const dmnShiftY = dmnMinY < 36 ? 40 - dmnMinY : 0;
  if (dmnShiftX !== 0 || dmnShiftY !== 0) {
    decisions.forEach((d) => {
      d.x += dmnShiftX;
      d.y += dmnShiftY;
    });
    inputData.forEach((i) => {
      i.x += dmnShiftX;
      i.y += dmnShiftY;
    });
    knowledgeSources.forEach((k) => {
      k.x += dmnShiftX;
      k.y += dmnShiftY;
    });
    businessKnowledgeModels.forEach((b) => {
      b.x += dmnShiftX;
      b.y += dmnShiftY;
    });
    decisionServices.forEach((s) => {
      s.x += dmnShiftX;
      s.y += dmnShiftY;
    });
    dmnTextAnnotations.forEach((a) => {
      a.x += dmnShiftX;
      a.y += dmnShiftY;
    });
    requirements.forEach((r) => {
      if (r.waypoints) {
        r.waypoints = r.waypoints.map((w) => ({ x: w.x + dmnShiftX, y: w.y + dmnShiftY }));
      }
    });
    dmnAssociations.forEach((a) => {
      if (a.waypoints) {
        a.waypoints = a.waypoints.map((w) => ({ x: w.x + dmnShiftX, y: w.y + dmnShiftY }));
      }
    });
  }

  // 3. Parse BPMN files
  const supportedNodeTagMap: Record<string, BpmnNodeType> = {
    startEvent: 'startEvent',
    intermediateCatchEvent: 'intermediateCatchEvent',
    intermediateThrowEvent: 'intermediateThrowEvent',
    boundaryEvent: 'boundaryEvent',
    endEvent: 'endEvent',
    task: 'task',
    userTask: 'userTask',
    serviceTask: 'serviceTask',
    scriptTask: 'scriptTask',
    sendTask: 'sendTask',
    receiveTask: 'receiveTask',
    manualTask: 'manualTask',
    businessRuleTask: 'businessRuleTask',
    callActivity: 'callActivity',
    subProcess: 'subProcess',
    adHocSubProcess: 'subProcess',
    transaction: 'subProcess',
    exclusiveGateway: 'exclusiveGateway',
    parallelGateway: 'parallelGateway',
    inclusiveGateway: 'inclusiveGateway',
    eventBasedGateway: 'eventBasedGateway',
    complexGateway: 'complexGateway',
    dataObjectReference: 'dataObjectReference',
    dataStoreReference: 'dataStoreReference',
  };

  for (const file of files) {
    if (!file.name.toLowerCase().endsWith('.bpmn')) continue;
    const doc = parser.parseFromString(file.content, 'application/xml');
    if (doc.getElementsByTagName('parsererror').length > 0) {
      warnings.push(`Failed to parse BPMN XML "${file.name}".`);
      continue;
    }

    interface BpmnShapeBox {
      x: number;
      y: number;
      width: number;
      height: number;
      isExpanded?: boolean;
      isHorizontal?: boolean;
    }

    interface ParsedBpmnDiagramDi {
      planeElementRef: string | null;
      shapeBounds: Map<string, BpmnShapeBox>;
      edgeWaypoints: Map<string, { x: number; y: number }[]>;
      edgeLabelCenters: Map<string, { x: number; y: number }>;
    }

    const collectDiFromContainer = (container: Element | Document): Omit<ParsedBpmnDiagramDi, 'planeElementRef'> => {
      const sb = new Map<string, BpmnShapeBox>();
      const ew = new Map<string, { x: number; y: number }[]>();
      const elc = new Map<string, { x: number; y: number }>();
      for (const shape of getElementsByLocalName(container, 'BPMNShape')) {
        const elRef = shape.getAttribute('bpmnElement');
        const b = getShapeOwnBounds(shape);
        if (elRef && b) {
          const expAttr = shape.getAttribute('isExpanded');
          const horizAttr = shape.getAttribute('isHorizontal');
          sb.set(elRef, {
            x: parseFiniteAttr(b.getAttribute('x'), 100),
            y: parseFiniteAttr(b.getAttribute('y'), 160),
            width: parseFiniteAttr(b.getAttribute('width'), 0),
            height: parseFiniteAttr(b.getAttribute('height'), 0),
            isExpanded:
              expAttr === 'false' ? false : expAttr === 'true' ? true : undefined,
            isHorizontal:
              horizAttr === 'false' ? false : horizAttr === 'true' ? true : undefined,
          });
        }
      }
      for (const bEdge of getElementsByLocalName(container, 'BPMNEdge')) {
        const elRef = bEdge.getAttribute('bpmnElement');
        const wps = extractWaypoints(bEdge);
        if (elRef && wps.length >= 2) {
          ew.set(elRef, wps);
        }
        if (elRef) {
          const labelEl = getDirectChildElements(bEdge, 'BPMNLabel')[0];
          const labelBounds = labelEl ? getDirectChildElements(labelEl, 'Bounds')[0] : undefined;
          if (labelBounds) {
            const lx = parseFiniteAttr(labelBounds.getAttribute('x'), NaN);
            const ly = parseFiniteAttr(labelBounds.getAttribute('y'), NaN);
            const lw = parseFiniteAttr(labelBounds.getAttribute('width'), 0);
            const lh = parseFiniteAttr(labelBounds.getAttribute('height'), 0);
            if (Number.isFinite(lx) && Number.isFinite(ly)) {
              elc.set(elRef, { x: lx + lw / 2, y: ly + lh / 2 });
            }
          }
        }
      }
      return { shapeBounds: sb, edgeWaypoints: ew, edgeLabelCenters: elc };
    };

    const bpmnDiagrams = getElementsByLocalName(doc, 'BPMNDiagram');
    const parsedDiagrams: ParsedBpmnDiagramDi[] =
      bpmnDiagrams.length > 0
        ? bpmnDiagrams.map((diagEl) => {
            const planeEl = getDirectChildElements(diagEl, 'BPMNPlane')[0] || getElementsByLocalName(diagEl, 'BPMNPlane')[0];
            const di = collectDiFromContainer(planeEl || diagEl);
            return {
              planeElementRef: planeEl?.getAttribute('bpmnElement') || null,
              ...di,
            };
          })
        : [{ planeElementRef: null, ...collectDiFromContainer(doc) }];

    const procElements = getElementsByLocalName(doc, 'process');
    const procIds = new Set(procElements.map((p) => p.getAttribute('id')).filter(Boolean) as string[]);
    const collabEl = getElementsByLocalName(doc, 'collaboration')[0];
    const collabId = collabEl?.getAttribute('id') || null;
    const collabParticipants = collabEl
      ? getDirectChildElements(collabEl, 'participant')
      : [];

    // Helper to pick the BPMNDiagram belonging to the given root plane (never a collapsed subProcess plane)
    const selectDiagramForRoot = (preferredIds: (string | null | undefined)[]): ParsedBpmnDiagramDi => {
      for (const id of preferredIds) {
        if (!id) continue;
        const match = parsedDiagrams.find((d) => d.planeElementRef === id);
        if (match) return match;
      }
      const rootFallback = parsedDiagrams.find(
        (d) =>
          !d.planeElementRef ||
          d.planeElementRef === collabId ||
          procIds.has(d.planeElementRef)
      );
      return rootFallback || parsedDiagrams[0];
    };

    const collabDiagram = selectDiagramForRoot([collabId, ...procElements.map((p) => p.getAttribute('id'))]);

    // Helper to compute collapsed subProcess descendant IDs so hidden inner nodes don't skew bounds or render
    const getCollapsedDescendantIds = (nodes: BpmnNode[]): Set<string> => {
      const collapsedSubIds = new Set(
        nodes.filter((n) => n.type === 'subProcess' && n.isExpanded === false).map((n) => n.id)
      );
      const hidden = new Set<string>();
      if (collapsedSubIds.size === 0) return hidden;
      let changed = true;
      while (changed) {
        changed = false;
        for (const n of nodes) {
          if (
            n.parentSubProcessId &&
            (collapsedSubIds.has(n.parentSubProcessId) || hidden.has(n.parentSubProcessId)) &&
            !hidden.has(n.id)
          ) {
            hidden.add(n.id);
            changed = true;
          }
        }
      }
      return hidden;
    };

    const globalErrorsById = new Map<string, { code: string; name: string }>();
    for (const errEl of getElementsByLocalName(doc, 'error')) {
      const id = errEl.getAttribute('id');
      if (id) {
        globalErrorsById.set(id, {
          code: errEl.getAttribute('errorCode') || errEl.getAttribute('name') || id,
          name: errEl.getAttribute('name') || id,
        });
      }
    }
    const globalSignalsById = new Map<string, { name: string }>();
    for (const sigEl of getElementsByLocalName(doc, 'signal')) {
      const id = sigEl.getAttribute('id');
      if (id) {
        globalSignalsById.set(id, { name: sigEl.getAttribute('name') || id });
      }
    }
    const globalEscalationsById = new Map<string, { code: string; name: string }>();
    for (const escEl of getElementsByLocalName(doc, 'escalation')) {
      const id = escEl.getAttribute('id');
      if (id) {
        globalEscalationsById.set(id, {
          code: escEl.getAttribute('escalationCode') || escEl.getAttribute('name') || id,
          name: escEl.getAttribute('name') || id,
        });
      }
    }

    // Helper to parse a <bpmn:process> element (and recursively nested subProcesses)
    const parseSingleProcessEl = (procEl: Element, diagramDi: ParsedBpmnDiagramDi) => {
      const shapeBounds = diagramDi.shapeBounds;
      const edgeWaypoints = diagramDi.edgeWaypoints;
      const processKey = procEl.getAttribute('id') || `Process_${processes.length + 1}`;
      const rawProcessName = procEl.getAttribute('name')?.trim() || '';
      const processName = rawProcessName || file.name.replace(/\.bpmn$/i, '');
      const isExecutable = procEl.getAttribute('isExecutable') !== 'false';
      const procHistoryTimeToLive = getCamundaAttr(procEl, 'historyTimeToLive');
      const procVersionTag = getCamundaAttr(procEl, 'versionTag');
      const procCandidateStarterUsers = getCamundaAttr(procEl, 'candidateStarterUsers');
      const procCandidateStarterGroups = getCamundaAttr(procEl, 'candidateStarterGroups');
      const procJobPriority = getCamundaAttr(procEl, 'jobPriority');
      const procExtParsed = parseListenersAndRawExts(
        getDirectChildElements(procEl, 'extensionElements'),
        xmlSerializer
      );

      // Baseline fallback Y from positioned shapes in this plane so any unshaped node stays near the flow
      const shapeYs = Array.from(shapeBounds.values())
        .map((b) => b.y)
        .filter((y) => Number.isFinite(y))
        .sort((a, b) => a - b);
      const baselineFallbackY =
        shapeYs.length > 0 ? shapeYs[Math.floor(shapeYs.length / 2)] : 180;

      const nodes: BpmnNode[] = [];
      const elementIdToNodeId = new Map<string, string>();
      const defaultEdgeIds = new Set<string>();
      const rawSequenceFlows: { el: Element; di: ParsedBpmnDiagramDi }[] = [];
      const rawTextAnnotations: { el: Element; parentSubProcessId?: string; di: ParsedBpmnDiagramDi }[] = [];
      const rawAssociations: { el: Element; di: ParsedBpmnDiagramDi }[] = [];

      // Collect lanes & flowNodeRef lookup (preserve raw bounds presence)
      const pendingLanes: {
        id: string;
        elementId: string;
        name: string;
        lb?: BpmnShapeBox;
        flowNodeRefs: string[];
      }[] = [];
      const elementIdToLaneId = new Map<string, string>();
      for (const laneEl of getElementsByLocalName(procEl, 'lane')) {
        const laneElId = laneEl.getAttribute('id') || `Lane_${pendingLanes.length + 1}`;
        const laneId = `lane_${Math.random().toString(36).slice(2, 8)}`;
        const lb = shapeBounds.get(laneElId);
        const refs: string[] = [];
        for (const fnRef of getDirectChildElements(laneEl, 'flowNodeRef')) {
          const refText = fnRef.textContent?.trim();
          if (refText) {
            elementIdToLaneId.set(refText, laneId);
            refs.push(refText);
          }
        }
        pendingLanes.push({
          id: laneId,
          elementId: laneElId,
          name: laneEl.getAttribute('name') || laneElId,
          lb,
          flowNodeRefs: refs,
        });
      }

      let fallbackX = 80;

      const parseContainerChildren = (
        container: Element,
        parentSubProcessId?: string,
        activeDi: ParsedBpmnDiagramDi = diagramDi,
        localBaselineY = baselineFallbackY
      ) => {
        for (let i = 0; i < container.children.length; i++) {
          const el = container.children[i];
          const local = el.localName || el.tagName.replace(/^.*:/, '');

          if (local === 'sequenceFlow') {
            rawSequenceFlows.push({ el, di: activeDi });
            continue;
          }
          if (local === 'textAnnotation') {
            rawTextAnnotations.push({ el, parentSubProcessId, di: activeDi });
            continue;
          }
          if (local === 'association') {
            rawAssociations.push({ el, di: activeDi });
            continue;
          }

          const mappedType = supportedNodeTagMap[local];
          if (!mappedType) continue;

          const elementId = el.getAttribute('id') || `${mappedType}_${nodes.length + 1}`;
          const nodeId = `bn_${Math.random().toString(36).slice(2, 8)}`;
          elementIdToNodeId.set(elementId, nodeId);

          const b = activeDi.shapeBounds.get(elementId) || shapeBounds.get(elementId);
          const defBox = defaultBpmnNodeSize(mappedType);
          const pos = b || {
            x: fallbackX,
            y: localBaselineY,
            width: defBox.w,
            height: defBox.h,
          };
          if (!b) fallbackX += 160;

          if (
            (mappedType === 'exclusiveGateway' ||
              mappedType === 'inclusiveGateway' ||
              mappedType === 'complexGateway') &&
            el.getAttribute('default')
          ) {
            defaultEdgeIds.add(el.getAttribute('default')!);
          }

          const inputMappings: VariableMapping[] = [];
          const outputMappings: VariableMapping[] = [];
          const formFields: BpmnFormField[] = [];

          // Parse direct extensionElements for this task (avoiding nested subProcess children's mappings!)
          const extEls = getDirectChildElements(el, 'extensionElements');
          for (const ext of extEls) {
            for (const inpParam of getElementsByLocalName(ext, 'inputParameter')) {
              const localName = inpParam.getAttribute('name') || 'input';
              const rawExpr = (inpParam.textContent || '').trim();
              const expr =
                rawExpr.startsWith('${') || rawExpr.startsWith('#{')
                  ? normalizeBooleanKeywords(rawExpr)
                  : rawExpr;
              const rawPath = expr.replace(/^\$\{/, '').replace(/\}$/, '').trim() || localName;
              const resolved = normalizeProcessVarPath(rawPath);
              const finalPath = resolved.path || rawPath;
              ensureVar(finalPath, 'string', 'process', undefined, resolved.friendly);
              inputMappings.push({
                id: `mp_${Math.random().toString(36).slice(2, 8)}`,
                localName,
                schemaPath: finalPath,
                expression: expr || `\${${finalPath}}`,
                direction: 'input',
              });
            }

            for (const outParam of getElementsByLocalName(ext, 'outputParameter')) {
              const rawTargetPath = outParam.getAttribute('name') || 'output';
              const rawExpr = (outParam.textContent || '').trim();
              const expr =
                rawExpr.startsWith('${') || rawExpr.startsWith('#{')
                  ? normalizeBooleanKeywords(rawExpr)
                  : rawExpr;
              const localName = expr.replace(/^\$\{/, '').replace(/\}$/, '').trim() || rawTargetPath;
              const resolved = normalizeProcessVarPath(rawTargetPath);
              const targetPath = resolved.path || rawTargetPath;
              ensureVar(targetPath, 'string', 'process', undefined, resolved.friendly);
              outputMappings.push({
                id: `mp_${Math.random().toString(36).slice(2, 8)}`,
                localName,
                schemaPath: targetPath,
                expression: expr || `\${${localName}}`,
                direction: 'output',
              });
            }

            for (const ff of getElementsByLocalName(ext, 'formField')) {
              const rawFfId = ff.getAttribute('id')?.trim() || '';
              const rawFfLabel = ff.getAttribute('label')?.trim() || '';
              const ffType = sanitizeCamundaTypeRef(ff.getAttribute('type'));
              const ffFriendly = resolveImportedFriendlyName(
                rawFfId || rawFfLabel || 'field',
                rawFfLabel || undefined
              );
              const resolved = rawFfId
                ? normalizeProcessVarPath(rawFfId, ffFriendly)
                : {
                    path: generateMeaningfulId(
                      ffFriendly,
                      Array.from(existingSchemaPaths),
                      'variable'
                    ),
                    friendly: ffFriendly,
                  };
              const ffSchemaPath = resolved.path || 'field';
              ensureVar(
                ffSchemaPath,
                mapCamundaTypeRefToSchema(ffType),
                'process',
                undefined,
                resolved.friendly
              );
              formFields.push({
                id: `ff_${Math.random().toString(36).slice(2, 8)}`,
                schemaPath: ffSchemaPath,
                label: resolved.friendly,
                type: ffType,
                required: true,
              });
            }

            let inheritVariables = false;
            for (const cIn of getElementsByLocalName(ext, 'in')) {
              if (cIn.getAttribute('variables') === 'all') {
                inheritVariables = true;
              }
              const tgt = cIn.getAttribute('target') || cIn.getAttribute('variables') || 'inVar';
              const src = cIn.getAttribute('source') || cIn.getAttribute('sourceExpression') || tgt;
              if (src && tgt !== 'all') {
                const clean = src.replace(/^\$\{/, '').replace(/\}$/, '').trim();
                const resolved = clean
                  ? normalizeProcessVarPath(clean)
                  : { path: '', friendly: resolveImportedFriendlyName(tgt) };
                if (resolved.path) {
                  ensureVar(resolved.path, 'string', 'process', undefined, resolved.friendly);
                }
                inputMappings.push({
                  id: `mp_${Math.random().toString(36).slice(2, 8)}`,
                  localName: tgt,
                  schemaPath: resolved.path || clean || tgt,
                  expression: src.includes('${') ? src : `\${${resolved.path || clean || tgt}}`,
                  direction: 'input',
                });
              }
            }
            for (const cOut of getElementsByLocalName(ext, 'out')) {
              const src = cOut.getAttribute('source') || cOut.getAttribute('variables') || 'outVar';
              const rawTgt = cOut.getAttribute('target') || src;
              if (rawTgt && src !== 'all') {
                const resolved = normalizeProcessVarPath(rawTgt);
                const tgt = resolved.path || rawTgt;
                ensureVar(tgt, 'string', 'process', undefined, resolved.friendly);
                outputMappings.push({
                  id: `mp_${Math.random().toString(36).slice(2, 8)}`,
                  localName: src,
                  schemaPath: tgt,
                  expression: `\${${src}}`,
                  direction: 'output',
                });
              }
            }
            if (inheritVariables) {
              (el as unknown as { _inheritAll?: boolean })._inheritAll = true;
            }
          }

          const nodeExtParsed = parseListenersAndRawExts(extEls, xmlSerializer);
          const retryEl = extEls
            .flatMap((ext) => getElementsByLocalName(ext, 'failedJobRetryTimeCycle'))[0];
          const jobRetryTimeCycle = retryEl?.textContent?.trim() || undefined;

          const decisionRef = getCamundaAttr(el, 'decisionRef');
          const linkedDec = decisionRef
            ? decisions.find((d) => d.decisionKey === decisionRef)
            : undefined;
          const resultVariable = getCamundaAttr(el, 'resultVariable');
          const mapDecisionResult = getCamundaAttr(el, 'mapDecisionResult') as CamundaMapDecisionResult | undefined;
          if (resultVariable) {
            const alreadyHasDmnOutput = Boolean(
              linkedDec &&
                schema.fields.some(
                  (f) => f.sourceKind === 'dmnOutput' && f.sourceRef === linkedDec.id
                )
            );
            if (!alreadyHasDmnOutput) {
              ensureVar(
                resultVariable,
                'string',
                'dmnOutput',
                linkedDec?.id,
                linkedDec?.name || el.getAttribute('name') || undefined
              );
            }
          }

          const docText = getDirectChildElements(el, 'documentation')[0]?.textContent?.trim();
          const hasExpressionTaskExt =
            mappedType === 'businessRuleTask' &&
            extEls.some((ext) =>
              getElementsByLocalName(ext, 'property').some(
                (p) => p.getAttribute('name') === 'taskKind' && p.getAttribute('value') === 'expressionTask'
              )
            );
          const isExpressionTask =
            mappedType === 'businessRuleTask' &&
            (linkedDec
              ? linkedDec.decisionKind === 'literalExpression'
              : hasExpressionTaskExt);
          const resolvedType: BpmnNodeType = isExpressionTask ? 'expressionTask' : mappedType;

          const eventDefinition =
            resolvedType === 'startEvent' ||
            resolvedType === 'endEvent' ||
            resolvedType === 'intermediateCatchEvent' ||
            resolvedType === 'intermediateThrowEvent' ||
            resolvedType === 'boundaryEvent'
              ? detectEventDefinition(el)
              : undefined;

          let timerType: BpmnNode['timerType'];
          let timerCond: string | undefined;
          if (eventDefinition === 'timer') {
            const dur = getElementsByLocalName(el, 'timeDuration')[0]?.textContent?.trim();
            const cyc = getElementsByLocalName(el, 'timeCycle')[0]?.textContent?.trim();
            const dt = getElementsByLocalName(el, 'timeDate')[0]?.textContent?.trim();
            if (cyc) {
              timerType = 'cycle';
              timerCond = cyc;
            } else if (dt) {
              timerType = 'date';
              timerCond = dt;
            } else if (dur) {
              timerType = 'duration';
              timerCond = dur;
            }
          }

          let errorCode: string | undefined;
          if (eventDefinition === 'error') {
            const errDefEl = getDirectChildElements(el, 'errorEventDefinition')[0];
            const errRef = errDefEl?.getAttribute('errorRef');
            if (errRef && globalErrorsById.has(errRef)) {
              errorCode = globalErrorsById.get(errRef)!.code;
            }
          }

          let signalName: string | undefined;
          if (eventDefinition === 'signal') {
            const sigDefEl = getDirectChildElements(el, 'signalEventDefinition')[0];
            const sigRef = sigDefEl?.getAttribute('signalRef');
            if (sigRef && globalSignalsById.has(sigRef)) {
              signalName = globalSignalsById.get(sigRef)!.name;
            }
          }

          let escalationCode: string | undefined;
          if (eventDefinition === 'escalation') {
            const escDefEl = getDirectChildElements(el, 'escalationEventDefinition')[0];
            const escRef = escDefEl?.getAttribute('escalationRef');
            if (escRef && globalEscalationsById.has(escRef)) {
              escalationCode = globalEscalationsById.get(escRef)!.code;
            }
          }

          const miEl = getDirectChildElements(el, 'multiInstanceLoopCharacteristics')[0];
          let multiInstance: BpmnMultiInstanceConfig | undefined;
          if (miEl) {
            multiInstance = {
              mode: miEl.getAttribute('isSequential') === 'true' ? 'sequential' : 'parallel',
              collection: getCamundaAttr(miEl, 'collection'),
              elementVariable: getCamundaAttr(miEl, 'elementVariable'),
              loopCardinality: getDirectChildElements(miEl, 'loopCardinality')[0]?.textContent?.trim() || undefined,
              completionCondition: getDirectChildElements(miEl, 'completionCondition')[0]?.textContent?.trim() || undefined,
            };
          }

          const topic = getCamundaAttr(el, 'topic');
          const delegateExpression = getCamundaAttr(el, 'delegateExpression');
          const className = getCamundaAttr(el, 'class');
          const expression = getCamundaAttr(el, 'expression');
          let implementationType: ServiceImplementationType | undefined;
          if (topic) implementationType = 'topic';
          else if (delegateExpression) implementationType = 'delegateExpression';
          else if (className) implementationType = 'class';
          else if (expression) implementationType = 'expression';

          // Capture dataInputAssociation / dataOutputAssociation references on tasks/events
          for (const dia of getDirectChildElements(el, 'dataInputAssociation')) {
            rawAssociations.push({ el: dia, di: activeDi });
          }
          for (const doa of getDirectChildElements(el, 'dataOutputAssociation')) {
            rawAssociations.push({ el: doa, di: activeDi });
          }

          nodes.push({
            id: nodeId,
            elementId,
            type: resolvedType,
            name: el.getAttribute('name') || (resolvedType === 'boundaryEvent' ? '' : elementId),
            x: pos.x,
            y: pos.y,
            width: pos.width > 0 ? pos.width : defBox.w,
            height: pos.height > 0 ? pos.height : defBox.h,
            parentSubProcessId,
            laneId: elementIdToLaneId.get(elementId),
            eventDefinition,
            timerType,
            errorCode,
            signalName,
            escalationCode,
            attachedToElementId:
              resolvedType === 'boundaryEvent' ? el.getAttribute('attachedToRef') || undefined : undefined,
            cancelActivity:
              resolvedType === 'boundaryEvent'
                ? el.getAttribute('cancelActivity') !== 'false'
                : resolvedType === 'startEvent' &&
                  el.getAttribute('isInterrupting') === 'false'
                ? false
                : undefined,
            decisionRef,
            decisionRefBinding: getCamundaAttr(el, 'decisionRefBinding') as VersionedBindingKind | undefined,
            decisionRefVersion: getCamundaAttr(el, 'decisionRefVersion'),
            decisionRefVersionTag: getCamundaAttr(el, 'decisionRefVersionTag'),
            decisionRefTenantId: getCamundaAttr(el, 'decisionRefTenantId'),
            resultVariable,
            mapDecisionResult:
              mapDecisionResult ||
              (resolvedType === 'expressionTask'
                ? 'singleEntry'
                : resolvedType === 'businessRuleTask'
                ? 'singleResult'
                : undefined),
            implementationType,
            delegateExpression,
            topic,
            className,
            expression,
            scriptFormat: el.getAttribute('scriptFormat') || undefined,
            script:
              resolvedType === 'scriptTask'
                ? getDirectChildElements(el, 'script')[0]?.textContent || undefined
                : undefined,
            calledElement: el.getAttribute('calledElement') || undefined,
            calledElementBinding: getCamundaAttr(el, 'calledElementBinding') as VersionedBindingKind | undefined,
            calledElementVersion: getCamundaAttr(el, 'calledElementVersion'),
            calledElementVersionTag: getCamundaAttr(el, 'calledElementVersionTag'),
            calledElementTenantId: getCamundaAttr(el, 'calledElementTenantId'),
            inheritVariables: Boolean((el as unknown as { _inheritAll?: boolean })._inheritAll),
            messageName: el.getAttribute('messageRef') || undefined,
            eventDetailText: timerCond || errorCode || signalName || escalationCode,
            isExpanded: resolvedType === 'subProcess' ? b?.isExpanded ?? true : undefined,
            assignee: getCamundaAttr(el, 'assignee'),
            candidateUsers: getCamundaAttr(el, 'candidateUsers'),
            candidateGroups: getCamundaAttr(el, 'candidateGroups'),
            dueDate: getCamundaAttr(el, 'dueDate'),
            followUpDate: getCamundaAttr(el, 'followUpDate'),
            priority: getCamundaAttr(el, 'priority'),
            formKey: getCamundaAttr(el, 'formKey'),
            formRef: getCamundaAttr(el, 'formRef'),
            formRefBinding: getCamundaAttr(el, 'formRefBinding') as VersionedBindingKind | undefined,
            formFields: formFields.length > 0 ? formFields : undefined,
            asyncBefore: getCamundaAttr(el, 'asyncBefore') === 'true' || undefined,
            asyncAfter: getCamundaAttr(el, 'asyncAfter') === 'true' || undefined,
            exclusive: getCamundaAttr(el, 'exclusive') === 'false' ? false : undefined,
            jobRetryTimeCycle,
            jobPriority: getCamundaAttr(el, 'jobPriority'),
            multiInstance,
            executionListeners:
              nodeExtParsed.executionListeners.length > 0
                ? nodeExtParsed.executionListeners
                : undefined,
            taskListeners:
              nodeExtParsed.taskListeners.length > 0 ? nodeExtParsed.taskListeners : undefined,
            rawExtensionXml:
              nodeExtParsed.rawExtensionXml.length > 0 ? nodeExtParsed.rawExtensionXml : undefined,
            inputMappings,
            outputMappings,
            annotation: docText,
          });

          // Recurse into embedded subProcess / transaction / adHocSubProcess (respecting collapsed sub-diagram plane if present)
          if (resolvedType === 'subProcess') {
            const subDi =
              parsedDiagrams.find((d) => d.planeElementRef === elementId) || activeDi;
            const subYs = Array.from(subDi.shapeBounds.values())
              .map((sb) => sb.y)
              .filter((yy) => Number.isFinite(yy))
              .sort((a, b2) => a - b2);
            const subBaselineY =
              subYs.length > 0 ? subYs[Math.floor(subYs.length / 2)] : 160;
            parseContainerChildren(el, nodeId, subDi, subBaselineY);
          }
        }
      };

      parseContainerChildren(procEl, undefined, diagramDi, baselineFallbackY);

      // Resolve boundaryEvent attachedToNodeId & attach unshaped boundary events to host bottom border
      const nodeByIdLocal = new Map(nodes.map((n) => [n.id, n]));
      for (const node of nodes) {
        if (node.type === 'boundaryEvent' && node.attachedToElementId) {
          const hostId = elementIdToNodeId.get(node.attachedToElementId);
          node.attachedToNodeId = hostId;
          if (!shapeBounds.has(node.elementId) && hostId) {
            const host = nodeByIdLocal.get(hostId);
            if (host) {
              const hBox = getEffectiveBpmnBox(host);
              node.x = host.x + hBox.w / 2 - (node.width || 36) / 2;
              node.y = host.y + hBox.h - (node.height || 36) / 2;
            }
          }
        }
      }

      // Build lanes with DI bounds, or derive clean bounding box from member nodes if DI is omitted
      const lanes: NonNullable<BpmnProcess['pools']>[number]['lanes'] = pendingLanes.map((pl, idx) => {
        if (pl.lb) {
          return {
            id: pl.id,
            elementId: pl.elementId,
            name: pl.name,
            x: pl.lb.x,
            y: pl.lb.y,
            width: pl.lb.width || 800,
            height: pl.lb.height || 240,
            isHorizontal: pl.lb.isHorizontal,
          };
        }
        const memberNodes = pl.flowNodeRefs
          .map((ref) => elementIdToNodeId.get(ref))
          .map((id) => (id ? nodeByIdLocal.get(id) : undefined))
          .filter((n): n is BpmnNode => Boolean(n));
        if (memberNodes.length > 0) {
          const minNX = Math.min(...memberNodes.map((n) => n.x)) - 60;
          const minNY = Math.min(...memberNodes.map((n) => n.y)) - 40;
          const maxNX = Math.max(...memberNodes.map((n) => n.x + getEffectiveBpmnBox(n).w)) + 60;
          const maxNY = Math.max(...memberNodes.map((n) => n.y + getEffectiveBpmnBox(n).h)) + 40;
          return {
            id: pl.id,
            elementId: pl.elementId,
            name: pl.name,
            x: minNX,
            y: minNY,
            width: Math.max(400, maxNX - minNX),
            height: Math.max(140, maxNY - minNY),
          };
        }
        return {
          id: pl.id,
          elementId: pl.elementId,
          name: pl.name,
          x: 40,
          y: baselineFallbackY - 40 + idx * 240,
          width: 800,
          height: 240,
        };
      });

      const edges: BpmnEdge[] = [];
      for (const { el: sf, di: sfDi } of rawSequenceFlows) {
        const elementId = sf.getAttribute('id') || `Flow_${edges.length + 1}`;
        const srcElId = sf.getAttribute('sourceRef') || '';
        const tgtElId = sf.getAttribute('targetRef') || '';
        const sourceId = elementIdToNodeId.get(srcElId);
        const targetId = elementIdToNodeId.get(tgtElId);
        if (!sourceId || !targetId) continue;

        const condEl = getDirectChildElements(sf, 'conditionExpression')[0];
        const rawConditionExpression = condEl?.textContent?.trim();
        const conditionExpression = rawConditionExpression
          ? normalizeBooleanKeywords(rawConditionExpression)
          : undefined;

        if (conditionExpression) {
          const inner = conditionExpression.replace(/^\$\{/, '').replace(/\}$/, '');
          const matches = inner.match(/[a-zA-Z_][a-zA-Z0-9_.]*/g) || [];
          for (const m of matches) {
            if (!['true', 'false', 'and', 'or', 'not', 'eq', 'ne', 'gt', 'ge', 'lt', 'le'].includes(m)) {
              const resolved = normalizeProcessVarPath(m);
              if (resolved.path) {
                ensureVar(resolved.path, 'string', 'process', undefined, resolved.friendly);
              }
            }
          }
        }

        const importedWaypoints = sfDi.edgeWaypoints.get(elementId) || edgeWaypoints.get(elementId);
        const labelCenter = sfDi.edgeLabelCenters.get(elementId);
        const srcNode = nodeByIdLocal.get(sourceId);
        const tgtNode = nodeByIdLocal.get(targetId);
        let importedLabelT: number | undefined;
        if (labelCenter && srcNode && tgtNode) {
          const sBox = getEffectiveBpmnBox(srcNode);
          const tBox = getEffectiveBpmnBox(tgtNode);
          const routedPts = getEdgeOrthogonalPoints(
            importedWaypoints,
            { x: srcNode.x, y: srcNode.y, w: sBox.w, h: sBox.h, shape: getBpmnShapeKind(srcNode.type) },
            { x: tgtNode.x, y: tgtNode.y, w: tBox.w, h: tBox.h, shape: getBpmnShapeKind(tgtNode.type) }
          );
          if (routedPts.length >= 2) {
            importedLabelT = projectPointToPolylineT(routedPts, labelCenter);
          }
        }

        edges.push({
          id: `be_${Math.random().toString(36).slice(2, 8)}`,
          elementId,
          name: sf.getAttribute('name') || undefined,
          sourceId,
          targetId,
          conditionExpression,
          isDefault: defaultEdgeIds.has(elementId),
          waypoints: importedWaypoints,
          ...(importedLabelT !== undefined ? { labelT: importedLabelT } : {}),
        });
      }

      const textAnnotations: NonNullable<BpmnProcess['textAnnotations']> = [];
      const annElementToId = new Map<string, string>();
      for (const { el: ta, parentSubProcessId: taParentSubId, di: taDi } of rawTextAnnotations) {
        const elId = ta.getAttribute('id') || `TextAnnotation_${textAnnotations.length + 1}`;
        const aid = `bta_${Math.random().toString(36).slice(2, 8)}`;
        annElementToId.set(elId, aid);
        const b = taDi.shapeBounds.get(elId) || shapeBounds.get(elId);
        textAnnotations.push({
          id: aid,
          elementId: elId,
          text: getDirectChildElements(ta, 'text')[0]?.textContent?.trim() || '',
          parentSubProcessId: taParentSubId,
          x: b?.x ?? 200,
          y: b?.y ?? Math.max(40, baselineFallbackY - 80),
          width: b?.width || 140,
          height: b?.height || 40,
        });
      }

      const associations: NonNullable<BpmnProcess['associations']> = [];
      for (const { el: assoc, di: assocDi } of rawAssociations) {
        const local = assoc.localName || assoc.tagName.replace(/^.*:/, '');
        const elId = assoc.getAttribute('id') || `Assoc_${associations.length + 1}`;
        const wps = assocDi.edgeWaypoints.get(elId) || edgeWaypoints.get(elId);
        if (local === 'association') {
          const sElId = assoc.getAttribute('sourceRef') || '';
          const tElId = assoc.getAttribute('targetRef') || '';
          const sId = elementIdToNodeId.get(sElId) || annElementToId.get(sElId);
          const tId = elementIdToNodeId.get(tElId) || annElementToId.get(tElId);
          if (sId && tId) {
            associations.push({
              id: `ba_${Math.random().toString(36).slice(2, 8)}`,
              elementId: elId,
              kind: 'association',
              sourceId: sId,
              targetId: tId,
              waypoints: wps,
            });
          }
        } else if (local === 'dataInputAssociation') {
          const parentElId = assoc.parentElement?.getAttribute('id') || '';
          const sElId = getDirectChildElements(assoc, 'sourceRef')[0]?.textContent?.trim() || '';
          const sId = elementIdToNodeId.get(sElId);
          const tId = elementIdToNodeId.get(parentElId);
          if (sId && tId) {
            associations.push({
              id: `ba_${Math.random().toString(36).slice(2, 8)}`,
              elementId: elId,
              kind: 'dataInputAssociation',
              sourceId: sId,
              targetId: tId,
              waypoints: wps,
            });
          }
        } else if (local === 'dataOutputAssociation') {
          const parentElId = assoc.parentElement?.getAttribute('id') || '';
          const tElId = getDirectChildElements(assoc, 'targetRef')[0]?.textContent?.trim() || '';
          const sId = elementIdToNodeId.get(parentElId);
          const tId = elementIdToNodeId.get(tElId);
          if (sId && tId) {
            associations.push({
              id: `ba_${Math.random().toString(36).slice(2, 8)}`,
              elementId: elId,
              kind: 'dataOutputAssociation',
              sourceId: sId,
              targetId: tId,
              waypoints: wps,
            });
          }
        }
      }

      return {
        processKey,
        rawProcessName,
        processName,
        isExecutable,
        historyTimeToLive: procHistoryTimeToLive,
        versionTag: procVersionTag,
        candidateStarterUsers: procCandidateStarterUsers,
        candidateStarterGroups: procCandidateStarterGroups,
        jobPriority: procJobPriority,
        executionListeners:
          procExtParsed.executionListeners.length > 0
            ? procExtParsed.executionListeners
            : undefined,
        rawExtensionXml:
          procExtParsed.rawExtensionXml.length > 0 ? procExtParsed.rawExtensionXml : undefined,
        nodes,
        edges,
        lanes,
        textAnnotations,
        associations,
        elementIdToNodeId,
        annElementToId,
      };
    };

    if (collabParticipants.length > 0 && procElements.length > 0) {
      // Combine collaboration pools, lanes, nodes, edges, and messageFlows into a unified collaboration canvas
      const referencedProcKeys = new Set(
        collabParticipants.map((p) => p.getAttribute('processRef')).filter(Boolean) as string[]
      );
      const activeProcEls =
        referencedProcKeys.size > 0
          ? procElements.filter((p) => referencedProcKeys.has(p.getAttribute('id') || ''))
          : procElements;
      const parsedProcs = (activeProcEls.length > 0 ? activeProcEls : procElements).map((pEl) =>
        parseSingleProcessEl(pEl, collabDiagram)
      );

      const pools: NonNullable<BpmnProcess['pools']> = [];
      const poolByElementId = new Map<string, string>();
      const globalElementToNodeId = new Map<string, string>();
      const globalAnnElementToId = new Map<string, string>();

      const allNodes: BpmnNode[] = [];
      const allEdges: BpmnEdge[] = [];
      const allAnnotations: NonNullable<BpmnProcess['textAnnotations']> = [];
      const allAssociations: NonNullable<BpmnProcess['associations']> = [];

      for (const pp of parsedProcs) {
        allNodes.push(...pp.nodes);
        allEdges.push(...pp.edges);
        allAnnotations.push(...pp.textAnnotations);
        allAssociations.push(...pp.associations);
        pp.elementIdToNodeId.forEach((v, k) => globalElementToNodeId.set(k, v));
        pp.annElementToId.forEach((v, k) => globalAnnElementToId.set(k, v));
      }

      for (const part of collabParticipants) {
        const partElId = part.getAttribute('id') || `Participant_${pools.length + 1}`;
        const procRef = part.getAttribute('processRef') || undefined;
        const pb = collabDiagram.shapeBounds.get(partElId);
        const matchingProc = parsedProcs.find((p) => p.processKey === procRef);
        const partName =
          part.getAttribute('name')?.trim() || matchingProc?.rawProcessName || partElId;
        const poolId = `pool_${Math.random().toString(36).slice(2, 8)}`;
        poolByElementId.set(partElId, poolId);
        pools.push({
          id: poolId,
          elementId: partElId,
          name: partName,
          processRef: procRef,
          x: pb?.x ?? 40,
          y: pb?.y ?? 40 + pools.length * 280,
          width: pb?.width || 900,
          height: pb?.height || 240,
          isHorizontal: pb?.isHorizontal,
          lanes: matchingProc?.lanes || [],
        });
      }

      if (collabEl) {
        for (const ta of getDirectChildElements(collabEl, 'textAnnotation')) {
          const elId = ta.getAttribute('id') || `TextAnnotation_${allAnnotations.length + 1}`;
          const aid = `bta_${Math.random().toString(36).slice(2, 8)}`;
          globalAnnElementToId.set(elId, aid);
          const b = collabDiagram.shapeBounds.get(elId);
          allAnnotations.push({
            id: aid,
            elementId: elId,
            text: getDirectChildElements(ta, 'text')[0]?.textContent?.trim() || '',
            x: b?.x ?? 200,
            y: b?.y ?? 60,
            width: b?.width || 140,
            height: b?.height || 40,
          });
        }
        for (const assoc of getDirectChildElements(collabEl, 'association')) {
          const elId = assoc.getAttribute('id') || `Assoc_${allAssociations.length + 1}`;
          const sElId = assoc.getAttribute('sourceRef') || '';
          const tElId = assoc.getAttribute('targetRef') || '';
          const sId =
            globalElementToNodeId.get(sElId) ||
            poolByElementId.get(sElId) ||
            globalAnnElementToId.get(sElId);
          const tId =
            globalElementToNodeId.get(tElId) ||
            poolByElementId.get(tElId) ||
            globalAnnElementToId.get(tElId);
          if (sId && tId) {
            allAssociations.push({
              id: `ba_${Math.random().toString(36).slice(2, 8)}`,
              elementId: elId,
              kind: 'association',
              sourceId: sId,
              targetId: tId,
              waypoints: collabDiagram.edgeWaypoints.get(elId),
            });
          }
        }
        for (const mf of getDirectChildElements(collabEl, 'messageFlow')) {
          const mfId = mf.getAttribute('id') || `Flow_${allAssociations.length + 1}`;
          const srcElId = mf.getAttribute('sourceRef') || '';
          const tgtElId = mf.getAttribute('targetRef') || '';
          const sId = globalElementToNodeId.get(srcElId) || poolByElementId.get(srcElId);
          const tId = globalElementToNodeId.get(tgtElId) || poolByElementId.get(tgtElId);
          if (sId && tId) {
            allAssociations.push({
              id: `ba_${Math.random().toString(36).slice(2, 8)}`,
              elementId: mfId,
              kind: 'messageFlow',
              name: mf.getAttribute('name') || undefined,
              sourceId: sId,
              targetId: tId,
              waypoints: collabDiagram.edgeWaypoints.get(mfId),
            });
          }
        }
      }

      // Normalize negative coordinates cleanly (ignoring collapsed subProcess children)
      const hiddenNodeIds = getCollapsedDescendantIds(allNodes);
      const visibleNodes = allNodes.filter((n) => !hiddenNodeIds.has(n.id));
      const visibleAnns = allAnnotations.filter(
        (a) => !a.parentSubProcessId || !hiddenNodeIds.has(a.parentSubProcessId)
      );
      const visibleEdges = allEdges.filter(
        (e) => !hiddenNodeIds.has(e.sourceId) && !hiddenNodeIds.has(e.targetId)
      );
      const visibleAssocs = allAssociations.filter(
        (a) => !hiddenNodeIds.has(a.sourceId) && !hiddenNodeIds.has(a.targetId)
      );

      const xVals = [
        ...pools.map((p) => p.x),
        ...pools.flatMap((p) => p.lanes.map((l) => l.x)),
        ...visibleNodes.map((n) => n.x),
        ...visibleAnns.map((a) => a.x),
        ...visibleEdges.flatMap((e) => (e.waypoints || []).map((w) => w.x)),
        ...visibleAssocs.flatMap((a) => (a.waypoints || []).map((w) => w.x)),
      ].filter((v) => Number.isFinite(v));
      const yVals = [
        ...pools.map((p) => p.y),
        ...pools.flatMap((p) => p.lanes.map((l) => l.y)),
        ...visibleNodes.map((n) => n.y),
        ...visibleAnns.map((a) => a.y),
        ...visibleEdges.flatMap((e) => (e.waypoints || []).map((w) => w.y)),
        ...visibleAssocs.flatMap((a) => (a.waypoints || []).map((w) => w.y)),
      ].filter((v) => Number.isFinite(v));
      const minX = xVals.length ? Math.min(...xVals) : 40;
      const minY = yVals.length ? Math.min(...yVals) : 40;
      const sx = minX < 36 ? 40 - minX : 0;
      const sy = minY < 36 ? 40 - minY : 0;
      if (sx !== 0 || sy !== 0) {
        pools.forEach((p) => {
          p.x += sx;
          p.y += sy;
          p.lanes.forEach((l) => {
            l.x += sx;
            l.y += sy;
          });
        });
        visibleNodes.forEach((n) => {
          n.x += sx;
          n.y += sy;
        });
        visibleAnns.forEach((a) => {
          a.x += sx;
          a.y += sy;
        });
        visibleEdges.forEach((e) => {
          if (e.waypoints) e.waypoints = e.waypoints.map((w) => ({ x: w.x + sx, y: w.y + sy }));
        });
        visibleAssocs.forEach((a) => {
          if (a.waypoints) a.waypoints = a.waypoints.map((w) => ({ x: w.x + sx, y: w.y + sy }));
        });
      }

      const resolvedCollabProcessName =
        parsedProcs.find((p) => p.rawProcessName)?.rawProcessName ||
        collabEl?.getAttribute('name')?.trim() ||
        (pools.length === 1 && pools[0].name.trim() !== pools[0].elementId
          ? pools[0].name.trim()
          : '') ||
        file.name.replace(/\.bpmn$/i, '') ||
        parsedProcs[0].processKey;

      const collabProcId = `proc_${Math.random().toString(36).slice(2, 8)}`;
      processSourceFiles.set(collabProcId, file.name);
      processes.push({
        id: collabProcId,
        processKey: parsedProcs[0].processKey,
        name: resolvedCollabProcessName,
        isExecutable: parsedProcs.some((p) => p.isExecutable),
        historyTimeToLive: parsedProcs[0].historyTimeToLive,
        versionTag: parsedProcs[0].versionTag,
        candidateStarterUsers: parsedProcs[0].candidateStarterUsers,
        candidateStarterGroups: parsedProcs[0].candidateStarterGroups,
        jobPriority: parsedProcs[0].jobPriority,
        executionListeners: parsedProcs[0].executionListeners,
        rawExtensionXml: parsedProcs[0].rawExtensionXml,
        nodes: allNodes,
        edges: allEdges,
        pools,
        textAnnotations: allAnnotations,
        associations: allAssociations,
      });
    } else {
      for (const procEl of procElements) {
        const procDi = selectDiagramForRoot([procEl.getAttribute('id')]);
        const pp = parseSingleProcessEl(procEl, procDi);

        const pools: NonNullable<BpmnProcess['pools']> =
          pp.lanes.length > 0
            ? [
                (() => {
                  const minLX = Math.min(...pp.lanes.map((l) => l.x));
                  const minLY = Math.min(...pp.lanes.map((l) => l.y));
                  const maxLX = Math.max(...pp.lanes.map((l) => l.x + l.width));
                  const maxLY = Math.max(...pp.lanes.map((l) => l.y + l.height));
                  return {
                    id: `pool_${Math.random().toString(36).slice(2, 8)}`,
                    elementId: `Pool_${pp.processKey}`,
                    name: pp.processName,
                    processRef: pp.processKey,
                    x: minLX,
                    y: minLY,
                    width: Math.max(400, maxLX - minLX),
                    height: Math.max(140, maxLY - minLY),
                    isHorizontal: pp.lanes[0]?.isHorizontal,
                    lanes: pp.lanes,
                  };
                })(),
              ]
            : [];

        const hiddenNodeIds = getCollapsedDescendantIds(pp.nodes);
        const visibleNodes = pp.nodes.filter((n) => !hiddenNodeIds.has(n.id));
        const visibleAnns = pp.textAnnotations.filter(
          (a) => !a.parentSubProcessId || !hiddenNodeIds.has(a.parentSubProcessId)
        );
        const visibleEdges = pp.edges.filter(
          (e) => !hiddenNodeIds.has(e.sourceId) && !hiddenNodeIds.has(e.targetId)
        );
        const visibleAssocs = pp.associations.filter(
          (a) => !hiddenNodeIds.has(a.sourceId) && !hiddenNodeIds.has(a.targetId)
        );

        const xVals = [
          ...pools.map((p) => p.x),
          ...pools.flatMap((p) => p.lanes.map((l) => l.x)),
          ...visibleNodes.map((n) => n.x),
          ...visibleAnns.map((a) => a.x),
          ...visibleEdges.flatMap((e) => (e.waypoints || []).map((w) => w.x)),
          ...visibleAssocs.flatMap((a) => (a.waypoints || []).map((w) => w.x)),
        ].filter((v) => Number.isFinite(v));
        const yVals = [
          ...pools.map((p) => p.y),
          ...pools.flatMap((p) => p.lanes.map((l) => l.y)),
          ...visibleNodes.map((n) => n.y),
          ...visibleAnns.map((a) => a.y),
          ...visibleEdges.flatMap((e) => (e.waypoints || []).map((w) => w.y)),
          ...visibleAssocs.flatMap((a) => (a.waypoints || []).map((w) => w.y)),
        ].filter((v) => Number.isFinite(v));
        const minX = xVals.length ? Math.min(...xVals) : 40;
        const minY = yVals.length ? Math.min(...yVals) : 40;
        const sx = minX < 36 ? 40 - minX : 0;
        const sy = minY < 36 ? 40 - minY : 0;
        if (sx !== 0 || sy !== 0) {
          pools.forEach((p) => {
            p.x += sx;
            p.y += sy;
            p.lanes.forEach((l) => {
              l.x += sx;
              l.y += sy;
            });
          });
          visibleNodes.forEach((n) => {
            n.x += sx;
            n.y += sy;
          });
          visibleAnns.forEach((a) => {
            a.x += sx;
            a.y += sy;
          });
          visibleEdges.forEach((e) => {
            if (e.waypoints) e.waypoints = e.waypoints.map((w) => ({ x: w.x + sx, y: w.y + sy }));
          });
          visibleAssocs.forEach((a) => {
            if (a.waypoints) a.waypoints = a.waypoints.map((w) => ({ x: w.x + sx, y: w.y + sy }));
          });
        }

        const singleProcId = `proc_${Math.random().toString(36).slice(2, 8)}`;
        processSourceFiles.set(singleProcId, file.name);
        processes.push({
          id: singleProcId,
          processKey: pp.processKey,
          name: pp.processName,
          isExecutable: pp.isExecutable,
          historyTimeToLive: pp.historyTimeToLive,
          versionTag: pp.versionTag,
          candidateStarterUsers: pp.candidateStarterUsers,
          candidateStarterGroups: pp.candidateStarterGroups,
          jobPriority: pp.jobPriority,
          executionListeners: pp.executionListeners,
          rawExtensionXml: pp.rawExtensionXml,
          nodes: pp.nodes,
          edges: pp.edges,
          pools: pools.length > 0 ? pools : undefined,
          textAnnotations: pp.textAnnotations.length > 0 ? pp.textAnnotations : undefined,
          associations: pp.associations.length > 0 ? pp.associations : undefined,
        });
      }
    }
  }

  let usedFallbackProcess = false;
  let usedFallbackDecision = false;

  // Fallback blank process or decision if user imported only DMN or only BPMN
  if (processes.length === 0) {
    usedFallbackProcess = true;
    processes.push({
      id: 'proc_default',
      processKey: 'main_process',
      name: 'Main Workflow Process',
      isExecutable: true,
      historyTimeToLive: 'P180D',
      nodes: [
        { id: 'n_start', elementId: 'StartEvent_1', type: 'startEvent', name: 'Start', x: 100, y: 180, inputMappings: [], outputMappings: [] },
        {
          id: 'n_brt',
          elementId: 'Activity_Decision',
          type: 'businessRuleTask',
          name: decisions[0]?.name || 'Evaluate Decision',
          x: 260,
          y: 158,
          decisionRef: decisions[0]?.decisionKey,
          resultVariable: decisions[0]?.outputs[0]?.schemaPath || 'decisionResult',
          mapDecisionResult:
            (decisions[0]?.outputs.length ?? 0) <= 1 ? 'singleEntry' : 'singleResult',
          inputMappings: [],
          outputMappings: [],
        },
        { id: 'n_end', elementId: 'EndEvent_1', type: 'endEvent', name: 'End', x: 520, y: 180, inputMappings: [], outputMappings: [] },
      ],
      edges: [
        { id: 'e_1', elementId: 'Flow_1', sourceId: 'n_start', targetId: 'n_brt' },
        { id: 'e_2', elementId: 'Flow_2', sourceId: 'n_brt', targetId: 'n_end' },
      ],
    });
  }

  if (decisions.length === 0) {
    usedFallbackDecision = true;
    decisions.push(
      ensureDecisionMinimumStructure({
        id: 'dec_default',
        decisionKey: 'decision_1',
        name: 'Primary Decision Table',
        historyTimeToLive: 'P180D',
        hitPolicy: 'UNIQUE',
        inputs: [],
        outputs: [],
        rules: [],
        x: 180,
        y: 120,
      })
    );
  }

  const companionDrds = companionData?.dmnMetadata?.drds || [];
  const mergedDrds = [...importedDrds];
  for (const cd of companionDrds) {
    const alreadyExists = preserveRawDuplicates
      ? drdSlots.some((s) => s.xmlId === cd.id)
      : mergedDrds.some((d) => d.id === cd.id);
    if (!alreadyExists) {
      mergedDrds.push(cd);
      if (preserveRawDuplicates) {
        drdSlots.push({
          slotKey: cd.id,
          xmlId: cd.id,
          name: cd.name,
          sourceFileName: 'environment-data.json',
        });
      }
    }
  }
  const finalDrds =
    mergedDrds.length > 0
      ? mergedDrds
      : [{ id: 'drd_main', name: `${resolvedProjectName} DRD` }];
  if (preserveRawDuplicates && drdSlots.length === 0 && finalDrds.length > 0) {
    for (const d of finalDrds) {
      drdSlots.push({
        slotKey: d.id,
        xmlId: d.id,
        name: d.name,
        sourceFileName: files.find((f) => f.name.toLowerCase().endsWith('.dmn'))?.name || resolvedProjectName,
      });
    }
  }

  const resolvedEngineProfile: EngineTargetProfile =
    companionData?.project?.engineProfile || detectedProfile || 'operaton';

  const fillMissingFriendlyNames = (fields: SchemaField[]): SchemaField[] =>
    fields.map((f) => {
      const linkedDec =
        f.sourceKind === 'dmnOutput' && f.sourceRef
          ? decisions.find((d) => d.id === f.sourceRef)
          : undefined;
      const filledFriendly =
        f.friendlyName?.trim() ||
        (linkedDec && (f.type === 'object' || f.generatedOutput) ? linkedDec.name : '') ||
        humanizeVariableName(f.name);
      return {
        ...f,
        friendlyName: filledFriendly,
        ...(f.children ? { children: fillMissingFriendlyNames(f.children) } : {}),
      };
    });

  let project: WorkspaceProject = {
    id: `proj_${Date.now()}`,
    name: resolvedProjectName,
    description: resolvedDescription,
    updatedAt: new Date().toISOString(),
    engineProfile: resolvedEngineProfile,
    consistencyRules: mergeConsistencyRules(companionData?.project?.consistencyRules),
    schema: {
      ...schema,
      fields: fillMissingFriendlyNames(schema.fields),
    },
    databaseSources,
    dmnModel: {
      id: `dmn_${Date.now()}`,
      name: `${resolvedProjectName} Decisions`,
      namespace:
        resolvedEngineProfile === 'operaton'
          ? 'http://operaton.org/schema/1.0/dmn'
          : 'http://camunda.org/schema/1.0/dmn',
      drds: finalDrds,
      activeDrdId: companionData?.dmnMetadata?.activeDrdId || finalDrds[0].id,
      decisions,
      inputData,
      knowledgeSources,
      businessKnowledgeModels:
        businessKnowledgeModels.length > 0 ? businessKnowledgeModels : undefined,
      decisionServices: decisionServices.length > 0 ? decisionServices : undefined,
      textAnnotations: dmnTextAnnotations.length > 0 ? dmnTextAnnotations : undefined,
      associations: dmnAssociations.length > 0 ? dmnAssociations : undefined,
      requirements,
    },
    processes,
    activeProcessId: processes[0].id,
    activeDecisionId: decisions[0].id,
  };

  if (pendingVarRenames.size > 0) {
    const sortedRenames = Array.from(pendingVarRenames.entries()).sort(
      (a, b) => b[0].length - a[0].length
    );
    for (const [oldVarPath, newVarPath] of sortedRenames) {
      if (oldVarPath && newVarPath && oldVarPath !== newVarPath) {
        project = replaceReferences(project, 'variablePath', oldVarPath, newVarPath);
      }
    }
  }

  return {
    project,
    summary: {
      processCount: processes.length,
      decisionCount: decisions.length,
      inputDataCount: inputData.length,
      knowledgeSourceCount: knowledgeSources.length,
      inferredVariablesCount,
      warnings,
    },
    drdSlots,
    processSourceFiles,
    usedFallbackProcess,
    usedFallbackDecision,
  };
}

export function ensureImportedProjectIdsUnique(project: WorkspaceProject): WorkspaceProject {
  const usedProcKeys = new Set<string>();
  const usedProcIds = new Set<string>();
  const usedBpmnElementIds = new Set<string>();
  const renamedProcKeys = new Map<string, string>();

  const dedupedProcesses = project.processes.map((proc) => {
    const nextProcId = makeUniqueImportedId(proc.id, usedProcIds);
    const nextProcKey = makeUniqueImportedId(proc.processKey, usedProcKeys);
    if (nextProcKey !== proc.processKey && !renamedProcKeys.has(proc.processKey)) {
      renamedProcKeys.set(proc.processKey, nextProcKey);
    }

    const renamedNodesMap = new Map<string, string>();
    const nextNodes = proc.nodes.map((node) => {
      const nextElId = makeUniqueImportedId(node.elementId, usedBpmnElementIds);
      if (nextElId !== node.elementId) {
        renamedNodesMap.set(node.elementId, nextElId);
      }
      return nextElId !== node.elementId ? { ...node, elementId: nextElId } : node;
    });
    const fixedNodes =
      renamedNodesMap.size > 0
        ? nextNodes.map((n) =>
            n.attachedToElementId && renamedNodesMap.has(n.attachedToElementId)
              ? { ...n, attachedToElementId: renamedNodesMap.get(n.attachedToElementId) }
              : n
          )
        : nextNodes;

    const nextPools = proc.pools?.map((pool) => ({
      ...pool,
      elementId: makeUniqueImportedId(pool.elementId, usedBpmnElementIds),
      processRef: pool.processRef === proc.processKey ? nextProcKey : pool.processRef,
      lanes: pool.lanes.map((lane) => ({
        ...lane,
        elementId: makeUniqueImportedId(lane.elementId, usedBpmnElementIds),
      })),
    }));

    const nextAnns = proc.textAnnotations?.map((ann) => ({
      ...ann,
      elementId: makeUniqueImportedId(ann.elementId, usedBpmnElementIds),
    }));

    const nextEdges = proc.edges.map((edge) => ({
      ...edge,
      elementId: makeUniqueImportedId(edge.elementId, usedBpmnElementIds),
    }));

    const nextAssocs = proc.associations?.map((assoc) => ({
      ...assoc,
      elementId: makeUniqueImportedId(assoc.elementId, usedBpmnElementIds),
    }));

    return {
      ...proc,
      id: nextProcId,
      processKey: nextProcKey,
      nodes: fixedNodes,
      edges: nextEdges,
      ...(nextPools ? { pools: nextPools } : {}),
      ...(nextAnns ? { textAnnotations: nextAnns } : {}),
      ...(nextAssocs ? { associations: nextAssocs } : {}),
    };
  });

  const finalProcesses =
    renamedProcKeys.size > 0
      ? dedupedProcesses.map((proc) => ({
          ...proc,
          nodes: proc.nodes.map((n) =>
            n.calledElement && renamedProcKeys.has(n.calledElement)
              ? { ...n, calledElement: renamedProcKeys.get(n.calledElement) }
              : n
          ),
        }))
      : dedupedProcesses;

  const usedDrdIds = new Set<string>();
  const drdMap = new Map<string, string>();
  const finalDrds = (project.dmnModel.drds || []).map((drd) => {
    const uniqueDrdId = makeUniqueImportedId(drd.id, usedDrdIds);
    if (!drdMap.has(drd.id)) drdMap.set(drd.id, uniqueDrdId);
    return uniqueDrdId !== drd.id ? { ...drd, id: uniqueDrdId } : drd;
  });

  const usedDmnKeys = new Set<string>();
  const usedDecisionKeys = new Set<string>();
  const usedTableColIds = new Set<string>();
  const usedTableRuleIds = new Set<string>();

  const nextDecisions = project.dmnModel.decisions.map((dec) => {
    const nextDecKey = makeUniqueImportedId(dec.decisionKey, usedDmnKeys);
    usedDecisionKeys.add(nextDecKey);

    const colIdMap = new Map<string, string>();
    const nextInputs = dec.inputs.map((inp) => {
      const nextId = makeUniqueImportedId(inp.id, usedTableColIds);
      if (nextId !== inp.id) colIdMap.set(inp.id, nextId);
      return nextId !== inp.id ? { ...inp, id: nextId } : inp;
    });
    const nextOutputs = dec.outputs.map((out) => {
      const nextId = makeUniqueImportedId(out.id, usedTableColIds);
      if (nextId !== out.id) colIdMap.set(out.id, nextId);
      return nextId !== out.id ? { ...out, id: nextId } : out;
    });
    const nextRules = dec.rules.map((rule) => {
      const nextRuleId = makeUniqueImportedId(rule.id, usedTableRuleIds);
      if (colIdMap.size === 0 && nextRuleId === rule.id) return rule;
      const nextInEntries: Record<string, string> = {};
      for (const [k, v] of Object.entries(rule.inputEntries)) {
        nextInEntries[colIdMap.get(k) || k] = v;
      }
      const nextOutEntries: Record<string, string> = {};
      for (const [k, v] of Object.entries(rule.outputEntries)) {
        nextOutEntries[colIdMap.get(k) || k] = v;
      }
      return {
        ...rule,
        id: nextRuleId,
        inputEntries: nextInEntries,
        outputEntries: nextOutEntries,
      };
    });

    return {
      ...dec,
      decisionKey: nextDecKey,
      drdId: dec.drdId ? drdMap.get(dec.drdId) || dec.drdId : dec.drdId,
      inputs: nextInputs,
      outputs: nextOutputs,
      rules: nextRules,
    };
  });

  const nextInputData = project.dmnModel.inputData.map((inp) => ({
    ...inp,
    key: makeUniqueImportedId(inp.key, usedDmnKeys),
    drdId: inp.drdId ? drdMap.get(inp.drdId) || inp.drdId : inp.drdId,
  }));
  const nextKs = project.dmnModel.knowledgeSources.map((ks) => ({
    ...ks,
    key: makeUniqueImportedId(ks.key, usedDmnKeys),
    drdId: ks.drdId ? drdMap.get(ks.drdId) || ks.drdId : ks.drdId,
  }));
  const nextBkms = project.dmnModel.businessKnowledgeModels?.map((b) => ({
    ...b,
    key: makeUniqueImportedId(b.key, usedDmnKeys),
    drdId: b.drdId ? drdMap.get(b.drdId) || b.drdId : b.drdId,
  }));
  const nextDs = project.dmnModel.decisionServices?.map((s) => ({
    ...s,
    key: makeUniqueImportedId(s.key, usedDmnKeys),
    drdId: s.drdId ? drdMap.get(s.drdId) || s.drdId : s.drdId,
  }));
  const nextDmnAnns = project.dmnModel.textAnnotations?.map((a) => ({
    ...a,
    key: makeUniqueImportedId(a.key, usedDmnKeys),
    drdId: a.drdId ? drdMap.get(a.drdId) || a.drdId : a.drdId,
  }));
  const nextReqs = project.dmnModel.requirements.map((r) => {
    const rawKey = getDmnRequirementXmlId(r);
    const nextKey = makeUniqueImportedId(rawKey, usedDmnKeys);
    return {
      ...r,
      ...(r.key || nextKey !== rawKey ? { key: nextKey } : {}),
      drdId: r.drdId ? drdMap.get(r.drdId) || r.drdId : r.drdId,
    };
  });
  const nextDmnAssocs = project.dmnModel.associations?.map((a) => {
    const rawKey = getDmnAssociationXmlId(a);
    const nextKey = makeUniqueImportedId(rawKey, usedDmnKeys);
    return {
      ...a,
      ...(a.key || nextKey !== rawKey ? { key: nextKey } : {}),
      drdId: a.drdId ? drdMap.get(a.drdId) || a.drdId : a.drdId,
    };
  });

  return {
    ...project,
    processes: finalProcesses,
    activeProcessId: finalProcesses[0]?.id || project.activeProcessId,
    dmnModel: {
      ...project.dmnModel,
      drds: finalDrds,
      activeDrdId: project.dmnModel.activeDrdId
        ? drdMap.get(project.dmnModel.activeDrdId) || project.dmnModel.activeDrdId
        : finalDrds[0]?.id,
      decisions: nextDecisions,
      inputData: nextInputData,
      knowledgeSources: nextKs,
      businessKnowledgeModels: nextBkms,
      decisionServices: nextDs,
      textAnnotations: nextDmnAnns,
      requirements: nextReqs,
      associations: nextDmnAssocs,
    },
  };
}

export function parseCamundaFilesForMerge(
  files: { name: string; content: string }[],
  projectName = 'Imported Operaton Workspace'
): ParsedImportBundle {
  return importCamundaFilesCore(files, projectName, true);
}

export function importCamundaFiles(
  files: { name: string; content: string }[],
  projectName = 'Imported Operaton Workspace'
): { project: WorkspaceProject; summary: ImportedFilesSummary } {
  const { project, summary } = importCamundaFilesCore(files, projectName, false);
  return {
    project: ensureImportedProjectIdsUnique(project),
    summary,
  };
}
