import {
  BpmnAssociation,
  BpmnTextAnnotation,
  DmnAssociationEdge,
  DmnDecisionKind,
  DmnDecisionTable,
  DmnDrdGraph,
  DmnInputColumn,
  DmnModel,
  DmnOutputColumn,
  DmnRuleRow,
  DmnTextAnnotation,
  WorkspaceProject,
} from '../types/model';
import { generatePrefixedId } from './idGenerator';

export function createEmptyInputColumn(index = 1): DmnInputColumn {
  return {
    id: `in_${Math.random().toString(36).slice(2, 7)}`,
    label: `Input ${index}`,
    schemaPath: '',
    typeRef: 'string',
    sourceKind: 'process',
    inputVariable: `input${index}`,
  };
}

export function createEmptyOutputColumn(index = 1): DmnOutputColumn {
  return {
    id: `out_${Math.random().toString(36).slice(2, 7)}`,
    label: `Output ${index}`,
    name: `output${index}`,
    schemaPath: '',
    typeRef: 'string',
  };
}

export function createEmptyRule(
  inputs: DmnInputColumn[],
  outputs: DmnOutputColumn[]
): DmnRuleRow {
  const inputEntries: Record<string, string> = {};
  const outputEntries: Record<string, string> = {};
  for (const c of inputs) inputEntries[c.id] = '';
  for (const c of outputs) outputEntries[c.id] = '';
  return {
    id: `rule_${Math.random().toString(36).slice(2, 8)}`,
    inputEntries,
    outputEntries,
    annotation: '',
  };
}

export function ensureDecisionMinimumStructure(
  decision: DmnDecisionTable
): DmnDecisionTable {
  if (decision.decisionKind === 'literalExpression') {
    const outputs =
      decision.outputs.length > 0 ? decision.outputs : [createEmptyOutputColumn(1)];
    const singleOut = outputs.length <= 1 ? (outputs[0]?.schemaPath || outputs[0]?.name) : '';
    return {
      ...decision,
      decisionKind: 'literalExpression',
      expressionLanguage: 'feel',
      expressionText: decision.expressionText ?? '',
      outputs,
      ...(singleOut ? { resultVariable: singleOut } : {}),
    };
  }

  const hasInputs = decision.inputs.length > 0;
  const hasOutputs = decision.outputs.length > 0;
  const hasRules = decision.rules.length > 0;
  if (hasInputs && hasOutputs && hasRules) {
    if (decision.outputs.length === 1) {
      const singleOut = decision.outputs[0]?.schemaPath || decision.outputs[0]?.name;
      if (singleOut && decision.resultVariable !== singleOut) {
        return { ...decision, resultVariable: singleOut };
      }
    }
    return decision;
  }

  const inputs = hasInputs ? decision.inputs : [createEmptyInputColumn(1)];
  const outputs = hasOutputs ? decision.outputs : [createEmptyOutputColumn(1)];
  const singleOut = outputs.length === 1 ? (outputs[0]?.schemaPath || outputs[0]?.name) : '';
  const rules = hasRules
    ? decision.rules.map((r) => ({
        ...r,
        inputEntries: {
          ...Object.fromEntries(inputs.map((c) => [c.id, r.inputEntries[c.id] ?? ''])),
        },
        outputEntries: {
          ...Object.fromEntries(outputs.map((c) => [c.id, r.outputEntries[c.id] ?? ''])),
        },
      }))
    : [createEmptyRule(inputs, outputs)];

  return {
    ...decision,
    decisionKind: decision.decisionKind || 'decisionTable',
    inputs,
    outputs,
    rules,
    ...(singleOut ? { resultVariable: singleOut } : {}),
  };
}

export function ensureDmnDrds(dmnModel: DmnModel): {
  drds: DmnDrdGraph[];
  activeDrdId: string;
} {
  const drds: DmnDrdGraph[] =
    dmnModel.drds && dmnModel.drds.length > 0
      ? dmnModel.drds
      : [{ id: 'drd_main', name: dmnModel.name || 'Main DRD' }];
  const activeDrdId =
    dmnModel.activeDrdId && drds.some((g) => g.id === dmnModel.activeDrdId)
      ? dmnModel.activeDrdId
      : drds[0].id;
  return { drds, activeDrdId };
}

export function createDecisionItem(params: {
  existingDecisions: DmnDecisionTable[];
  kind: DmnDecisionKind;
  name?: string;
  decisionKey?: string;
  drdId?: string;
  x?: number;
  y?: number;
}): DmnDecisionTable {
  const idx = params.existingDecisions.length + 1;
  const isExpr = params.kind === 'literalExpression';
  const defaultName =
    params.name?.trim() || (isExpr ? `Expression ${idx}` : `Decision Table ${idx}`);
  const siblingKeys = params.existingDecisions.map((d) => d.decisionKey);
  const key =
    params.decisionKey?.trim() ||
    generatePrefixedId(isExpr ? 'Expression' : 'Decision', defaultName, siblingKeys);
  const id = `dec_${Math.random().toString(36).slice(2, 8)}`;

  const baseOutput = {
    ...createEmptyOutputColumn(1),
    name: isExpr ? 'result' : 'output1',
    label: isExpr ? 'Result' : 'Output 1',
  };

  const base: DmnDecisionTable = {
    id,
    decisionKey: key,
    name: defaultName,
    drdId: params.drdId,
    decisionKind: params.kind,
    expressionLanguage: isExpr ? 'feel' : undefined,
    expressionText: isExpr ? '' : undefined,
    hitPolicy: 'UNIQUE',
    mapDecisionResult: isExpr ? 'singleEntry' : 'singleResult',
    resultVariable: baseOutput.name,
    historyTimeToLive: 'P180D',
    inputs: isExpr ? [] : [createEmptyInputColumn(1)],
    outputs: [baseOutput],
    rules: [],
    x: params.x ?? 180 + ((idx - 1) % 3) * 230,
    y: params.y ?? 120 + Math.floor((idx - 1) / 3) * 140,
  };

  return ensureDecisionMinimumStructure(base);
}

/**
 * Converts any legacy inline `.annotation` strings stored on BPMN nodes or DMN/DRD elements
 * into standalone TextAnnotation + Association objects so annotations always behave as first-class objects.
 */
export function migrateInlineAnnotationsToObjects(
  project: WorkspaceProject
): WorkspaceProject {
  let changed = false;

  const nextProcesses = project.processes.map((proc) => {
    const hasInline = proc.nodes.some((n) => n.annotation && n.annotation.trim());
    if (!hasInline) return proc;
    changed = true;
    const textAnnotations: BpmnTextAnnotation[] = [...(proc.textAnnotations || [])];
    const associations: BpmnAssociation[] = [...(proc.associations || [])];
    const usedIds = new Set<string>([
      proc.processKey,
      ...proc.nodes.map((n) => n.elementId),
      ...proc.edges.map((e) => e.elementId),
      ...textAnnotations.map((a) => a.elementId),
      ...associations.map((a) => a.elementId),
    ]);

    const nextNodes = proc.nodes.map((node) => {
      const note = node.annotation?.trim();
      if (!note) {
        if (node.annotation !== undefined || node.annotationOffsetX !== undefined || node.annotationOffsetY !== undefined) {
          const { annotation: _a, annotationOffsetX: _ox, annotationOffsetY: _oy, ...rest } = node;
          return rest;
        }
        return node;
      }
      const w = node.width || 140;
      const ax =
        node.annotationOffsetX !== undefined
          ? Math.max(12, node.x + node.annotationOffsetX)
          : node.x + w + 26;
      const ay =
        node.annotationOffsetY !== undefined
          ? Math.max(12, node.y + node.annotationOffsetY)
          : Math.max(12, node.y - 44);
      const annId = `ann_${Math.random().toString(36).slice(2, 8)}`;
      const annElId = generatePrefixedId('TextAnnotation', note.slice(0, 24), Array.from(usedIds));
      usedIds.add(annElId);
      const assocElId = generatePrefixedId('Association', 'Association', Array.from(usedIds));
      usedIds.add(assocElId);

      textAnnotations.push({
        id: annId,
        elementId: annElId,
        text: note,
        ...(node.parentSubProcessId ? { parentSubProcessId: node.parentSubProcessId } : {}),
        x: Math.round(ax),
        y: Math.round(ay),
        width: 170,
        height: Math.max(46, Math.min(120, Math.ceil(note.length / 24) * 14 + 24)),
      });
      associations.push({
        id: `assoc_${Math.random().toString(36).slice(2, 8)}`,
        elementId: assocElId,
        kind: 'association',
        sourceId: node.id,
        targetId: annId,
        ...(node.parentSubProcessId ? { parentSubProcessId: node.parentSubProcessId } : {}),
      });
      const { annotation: _a, annotationOffsetX: _ox, annotationOffsetY: _oy, ...rest } = node;
      return rest;
    });

    return {
      ...proc,
      nodes: nextNodes,
      textAnnotations,
      associations,
    };
  });

  const { drds, activeDrdId } = ensureDmnDrds(project.dmnModel);
  const fallbackDrdId = drds[0]?.id || activeDrdId;
  const dmnAnns: DmnTextAnnotation[] = [...(project.dmnModel.textAnnotations || [])];
  const dmnAssocs: DmnAssociationEdge[] = [...(project.dmnModel.associations || [])];
  const usedDmnKeys = new Set<string>([
    ...dmnAnns.map((a) => a.key),
    ...dmnAssocs.map((a) => a.key || ''),
  ]);
  let dmnChanged = false;

  const extractDmnNote = (
    item: {
      id: string;
      x: number;
      y: number;
      width?: number;
      drdId?: string;
      annotation?: string;
      annotationOffsetX?: number;
      annotationOffsetY?: number;
    },
    defaultW: number
  ) => {
    const note = item.annotation?.trim();
    if (!note) return false;
    dmnChanged = true;
    changed = true;
    const w = item.width && item.width > 0 ? item.width : defaultW;
    const ax =
      item.annotationOffsetX !== undefined
        ? Math.max(12, item.x + item.annotationOffsetX)
        : item.x + w + 26;
    const ay =
      item.annotationOffsetY !== undefined
        ? Math.max(12, item.y + item.annotationOffsetY)
        : Math.max(12, item.y - 44);
    const annId = `dmn_ann_${Math.random().toString(36).slice(2, 8)}`;
    const annKey = generatePrefixedId('TextAnnotation', note.slice(0, 24), Array.from(usedDmnKeys));
    usedDmnKeys.add(annKey);
    const assocKey = generatePrefixedId('Association', 'Association', Array.from(usedDmnKeys));
    usedDmnKeys.add(assocKey);
    const itemDrd = item.drdId || fallbackDrdId;

    dmnAnns.push({
      id: annId,
      key: annKey,
      text: note,
      drdId: itemDrd,
      x: Math.round(ax),
      y: Math.round(ay),
      width: 170,
      height: Math.max(46, Math.min(120, Math.ceil(note.length / 24) * 14 + 24)),
    });
    dmnAssocs.push({
      id: `dmn_assoc_${Math.random().toString(36).slice(2, 8)}`,
      key: assocKey,
      drdId: itemDrd,
      sourceId: item.id,
      targetId: annId,
    });
    return true;
  };

  const nextDecisions = project.dmnModel.decisions.map((d) => {
    extractDmnNote(d, 204);
    if (d.annotation !== undefined || d.annotationOffsetX !== undefined || d.annotationOffsetY !== undefined) {
      dmnChanged = true;
      changed = true;
      const { annotation: _a, annotationOffsetX: _ox, annotationOffsetY: _oy, ...rest } = d;
      return rest;
    }
    return d;
  });

  const nextInputData = project.dmnModel.inputData.map((i) => {
    extractDmnNote(i, 156);
    if (i.annotation !== undefined || i.annotationOffsetX !== undefined || i.annotationOffsetY !== undefined) {
      dmnChanged = true;
      changed = true;
      const { annotation: _a, annotationOffsetX: _ox, annotationOffsetY: _oy, ...rest } = i;
      return rest;
    }
    return i;
  });

  const nextKnowledgeSources = project.dmnModel.knowledgeSources.map((k) => {
    extractDmnNote(k, 172);
    if (k.annotation !== undefined || k.annotationOffsetX !== undefined || k.annotationOffsetY !== undefined) {
      dmnChanged = true;
      changed = true;
      const { annotation: _a, annotationOffsetX: _ox, annotationOffsetY: _oy, ...rest } = k;
      return rest;
    }
    return k;
  });

  if (!changed) return project;

  return {
    ...project,
    processes: nextProcesses,
    dmnModel: dmnChanged
      ? {
          ...project.dmnModel,
          decisions: nextDecisions,
          inputData: nextInputData,
          knowledgeSources: nextKnowledgeSources,
          textAnnotations: dmnAnns,
          associations: dmnAssocs,
        }
      : project.dmnModel,
  };
}
