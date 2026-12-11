import {
  BpmnEdge,
  BpmnNode,
  BpmnNodeType,
  BpmnProcess,
  DmnDecisionTable,
  DmnModel,
  FlattenedSchemaVariable,
} from '../types/model';
import { validateJuelExpression } from './juel';
import { getTransitiveDmnInputs } from './validator';

export interface SuggestedVariableInfo {
  path: string;
  variable?: FlattenedSchemaVariable;
  sourceLabel: string;
  localName?: string;
  distance: number;
}

export interface JuelConditionSuggestion {
  expression: string;
  label: string;
  path: string;
  sourceLabel: string;
  isLabelMatch?: boolean;
}

export function isGatewayNodeType(type: BpmnNodeType): boolean {
  return (
    type === 'exclusiveGateway' ||
    type === 'parallelGateway' ||
    type === 'inclusiveGateway' ||
    type === 'eventBasedGateway' ||
    type === 'complexGateway'
  );
}

/**
 * Collects all output variable paths directly produced by a BPMN node
 * (explicit outputMappings, linked DMN/FEEL decision outputs, and task resultVariable).
 */
export function collectNodeOutputs(
  node: BpmnNode,
  dmnModel: DmnModel,
  varByPath: Map<string, FlattenedSchemaVariable>
): { path: string; localName?: string; variable?: FlattenedSchemaVariable }[] {
  const seen = new Set<string>();
  const results: {
    path: string;
    localName?: string;
    variable?: FlattenedSchemaVariable;
  }[] = [];

  const pushPath = (rawPath: string | undefined, localName?: string) => {
    const path = (rawPath || '').trim();
    if (!path || seen.has(path)) return;
    seen.add(path);
    results.push({
      path,
      localName: localName?.trim() || undefined,
      variable: varByPath.get(path),
    });
  };

  for (const outMap of node.outputMappings || []) {
    if (outMap.schemaPath) {
      pushPath(outMap.schemaPath, outMap.localName);
    } else if (outMap.localName) {
      pushPath(outMap.localName, outMap.localName);
    }
  }

  if (
    (node.type === 'businessRuleTask' || node.type === 'expressionTask') &&
    node.decisionRef
  ) {
    const linkedDec = dmnModel.decisions.find(
      (d) => d.decisionKey === node.decisionRef || d.id === node.decisionRef
    );
    if (linkedDec) {
      for (const outCol of linkedDec.outputs) {
        if (outCol.schemaPath) {
          pushPath(outCol.schemaPath, outCol.name);
        } else if (outCol.name) {
          pushPath(
            linkedDec.outputs.length === 1 && node.resultVariable
              ? node.resultVariable
              : `${linkedDec.decisionKey}.${outCol.name}`,
            outCol.name
          );
        }
      }
    }
  }

  if (node.resultVariable && varByPath.has(node.resultVariable)) {
    pushPath(node.resultVariable, node.resultVariable);
  }

  return results;
}

/**
 * Finds output parameters relevant for a Sequence Flow's JUEL condition.
 * - If the source is a Task/Activity, uses its outputs (falling back to upstream outputs if none).
 * - If the source is a Gateway, traverses incoming flows backwards (including chained gateways)
 *   to find the outputs of the Task(s) feeding the gateway.
 */
export function getUpstreamOutputsForEdge(
  edge: BpmnEdge,
  process: BpmnProcess,
  dmnModel: DmnModel,
  schemaVariables: FlattenedSchemaVariable[]
): {
  sourceNode: BpmnNode | null;
  sourceIsGateway: boolean;
  feedingTaskNames: string[];
  outputs: SuggestedVariableInfo[];
} {
  const varByPath = new Map(schemaVariables.map((v) => [v.path, v]));
  const nodeById = new Map(process.nodes.map((n) => [n.id, n]));
  const sourceNode = nodeById.get(edge.sourceId) || null;
  if (!sourceNode) {
    return {
      sourceNode: null,
      sourceIsGateway: false,
      feedingTaskNames: [],
      outputs: [],
    };
  }

  const sourceIsGateway = isGatewayNodeType(sourceNode.type);
  const incomingByTarget = new Map<string, BpmnEdge[]>();
  for (const e of process.edges) {
    const list = incomingByTarget.get(e.targetId) || [];
    list.push(e);
    incomingByTarget.set(e.targetId, list);
  }

  const collected: SuggestedVariableInfo[] = [];
  const seenPaths = new Set<string>();
  const feedingTaskNames: string[] = [];
  const seenTaskNames = new Set<string>();

  const addOutputsFromNode = (node: BpmnNode, distance: number, labelPrefix = '') => {
    const outs = collectNodeOutputs(node, dmnModel, varByPath);
    if (outs.length === 0) return false;
    const nodeTitle = node.name?.trim() || node.elementId || node.id;
    const label = labelPrefix ? `${labelPrefix}${nodeTitle}` : nodeTitle;
    if (!seenTaskNames.has(nodeTitle)) {
      seenTaskNames.add(nodeTitle);
      feedingTaskNames.push(nodeTitle);
    }
    for (const o of outs) {
      if (seenPaths.has(o.path)) continue;
      seenPaths.add(o.path);
      collected.push({
        path: o.path,
        variable: o.variable,
        localName: o.localName,
        sourceLabel: label,
        distance,
      });
    }
    return true;
  };

  if (!sourceIsGateway) {
    const hasDirect = addOutputsFromNode(sourceNode, 0);
    if (hasDirect) {
      return {
        sourceNode,
        sourceIsGateway: false,
        feedingTaskNames,
        outputs: collected,
      };
    }
  }

  // BFS backwards through incoming edges to locate the feeding Task(s) with outputs.
  // If we hit a feeding task that has outputs, record it and don't expand past it on that branch;
  // if a predecessor task has no outputs (e.g. a manual/intermediate step), continue upstream.
  const visited = new Set<string>([sourceNode.id]);
  const queue: { nodeId: string; distance: number }[] = [];

  for (const inc of incomingByTarget.get(sourceNode.id) || []) {
    if (!visited.has(inc.sourceId)) {
      visited.add(inc.sourceId);
      queue.push({ nodeId: inc.sourceId, distance: 1 });
    }
  }

  while (queue.length > 0) {
    const { nodeId, distance } = queue.shift()!;
    const curr = nodeById.get(nodeId);
    if (!curr) continue;

    let producedOutputs = false;
    if (!isGatewayNodeType(curr.type)) {
      producedOutputs = addOutputsFromNode(curr, distance);
    }

    if (!producedOutputs && distance < 10) {
      for (const inc of incomingByTarget.get(curr.id) || []) {
        if (!visited.has(inc.sourceId)) {
          visited.add(inc.sourceId);
          queue.push({ nodeId: inc.sourceId, distance: distance + 1 });
        }
      }
    }
  }

  return {
    sourceNode,
    sourceIsGateway,
    feedingTaskNames,
    outputs: collected,
  };
}

/**
 * Generates ready-to-insert JUEL condition snippets for suggested output parameters.
 */
export function buildJuelConditionSuggestions(
  edge: BpmnEdge,
  outputs: SuggestedVariableInfo[],
  process: BpmnProcess,
  schemaVariables: FlattenedSchemaVariable[]
): JuelConditionSuggestion[] {
  const varByPath = new Map(schemaVariables.map((v) => [v.path, v]));
  const edgeLabel = (edge.name || '').trim();
  const edgeLabelLower = edgeLabel.toLowerCase();
  const normalizeText = (s: string) => s.toLowerCase().replace(/[_-]+/g, ' ').trim();

  // Expressions already used on sibling outgoing edges from the same source node
  const siblingExprs = new Set(
    process.edges
      .filter((e) => e.id !== edge.id && e.sourceId === edge.sourceId && e.conditionExpression)
      .map((e) => e.conditionExpression!.replace(/\s+/g, ' ').trim())
  );

  const suggestions: JuelConditionSuggestion[] = [];
  const seenExprs = new Set<string>();

  const pushSuggestion = (item: JuelConditionSuggestion) => {
    const norm = item.expression.replace(/\s+/g, ' ').trim();
    if (seenExprs.has(norm)) return;
    seenExprs.add(norm);
    suggestions.push(item);
  };

  for (const out of outputs) {
    const v = out.variable || varByPath.get(out.path);
    const vType = v?.type;

    if (vType === 'enum' && v?.enumValues && v.enumValues.length > 0) {
      const sortedOpts = [...v.enumValues].sort((a, b) => {
        const aMatch =
          edgeLabelLower &&
          (normalizeText(a).includes(normalizeText(edgeLabel)) ||
            normalizeText(edgeLabel).includes(normalizeText(a)))
            ? 1
            : 0;
        const bMatch =
          edgeLabelLower &&
          (normalizeText(b).includes(normalizeText(edgeLabel)) ||
            normalizeText(edgeLabel).includes(normalizeText(b)))
            ? 1
            : 0;
        if (aMatch !== bMatch) return bMatch - aMatch;
        const aUsed = siblingExprs.has(`\${${out.path} == '${a}'}`) ? 1 : 0;
        const bUsed = siblingExprs.has(`\${${out.path} == '${b}'}`) ? 1 : 0;
        return aUsed - bUsed;
      });

      for (const opt of sortedOpts.slice(0, 6)) {
        const expr = `\${${out.path} == '${opt}'}`;
        const isMatch = Boolean(
          edgeLabelLower &&
            (normalizeText(opt).includes(normalizeText(edgeLabel)) ||
              normalizeText(edgeLabel).includes(normalizeText(opt)))
        );
        pushSuggestion({
          expression: expr,
          label: `${out.path} == '${opt}'`,
          path: out.path,
          sourceLabel: out.sourceLabel,
          isLabelMatch: isMatch,
        });
      }
      continue;
    }

    if (vType === 'boolean') {
      const preferFalse =
        /\b(no|nee|false|reject|rejected|declined|deny|fail|failed|invalid|not)\b/i.test(
          edgeLabelLower
        );
      const order = preferFalse ? ['false', 'true'] : ['true', 'false'];
      for (const boolVal of order) {
        pushSuggestion({
          expression: `\${${out.path} == ${boolVal}}`,
          label: `${out.path} == ${boolVal}`,
          path: out.path,
          sourceLabel: out.sourceLabel,
          isLabelMatch: Boolean(edgeLabelLower) && boolVal === order[0],
        });
      }
      continue;
    }

    if (vType === 'integer' || vType === 'double') {
      const thresh =
        v?.defaultValue && !Number.isNaN(Number(v.defaultValue))
          ? v.defaultValue
          : '0';
      pushSuggestion({
        expression: `\${${out.path} >= ${thresh}}`,
        label: `${out.path} >= ${thresh}`,
        path: out.path,
        sourceLabel: out.sourceLabel,
      });
      pushSuggestion({
        expression: `\${${out.path} < ${thresh}}`,
        label: `${out.path} < ${thresh}`,
        path: out.path,
        sourceLabel: out.sourceLabel,
      });
      continue;
    }

    // String / date / unknown type
    if (edgeLabel) {
      pushSuggestion({
        expression: `\${${out.path} == '${edgeLabel}'}`,
        label: `${out.path} == '${edgeLabel}'`,
        path: out.path,
        sourceLabel: out.sourceLabel,
        isLabelMatch: true,
      });
    }
    pushSuggestion({
      expression: `\${${out.path} == ''}`,
      label: `${out.path} == ''`,
      path: out.path,
      sourceLabel: out.sourceLabel,
    });
    pushSuggestion({
      expression: `\${${out.path} != ''}`,
      label: `${out.path} != ''`,
      path: out.path,
      sourceLabel: out.sourceLabel,
    });
  }

  return suggestions;
}

function pathMatchesSupplied(
  candidatePath: string,
  suppliedSet: Set<string>
): boolean {
  const clean = candidatePath.trim();
  if (!clean) return false;
  if (suppliedSet.has(clean)) return true;
  const parts = clean.split('.');
  for (let i = 1; i < parts.length; i++) {
    const prefix = parts.slice(0, i).join('.');
    if (suppliedSet.has(prefix)) return true;
  }
  return false;
}

function collectSuppliedPathsForTask(
  node: BpmnNode,
  process: BpmnProcess,
  dmnModel: DmnModel,
  schemaVariables: FlattenedSchemaVariable[],
  varByPath: Map<string, FlattenedSchemaVariable>,
  allProcesses?: BpmnProcess[]
): Set<string> {
  const supplied = new Set<string>();
  const processesToCheck =
    allProcesses && allProcesses.length > 0 ? allProcesses : [process];

  const linkedDec =
    (node.type === 'businessRuleTask' || node.type === 'expressionTask') &&
    node.decisionRef
      ? dmnModel.decisions.find(
          (d) => d.decisionKey === node.decisionRef || d.id === node.decisionRef
        )
      : undefined;

  const addPath = (raw: string | undefined) => {
    const clean = (raw || '').trim();
    if (clean) supplied.add(clean);
  };

  for (const proc of processesToCheck) {
    // If this node is a Call Activity calling `proc`, outputs produced inside `proc`
    // are candidates to be mapped out of this Call Activity into the caller process.
    if (
      node.type === 'callActivity' &&
      node.calledElement &&
      proc.processKey === node.calledElement
    ) {
      continue;
    }

    for (const other of proc.nodes) {
      if (other.id === node.id) continue;
      for (const out of collectNodeOutputs(other, dmnModel, varByPath)) {
        addPath(out.path);
      }
      addPath(other.resultVariable);
      for (const ff of other.formFields || []) {
        addPath(ff.schemaPath);
      }
    }
  }

  for (const dec of dmnModel.decisions) {
    if (linkedDec && dec.id === linkedDec.id) continue;
    for (const outCol of dec.outputs) {
      addPath(outCol.schemaPath);
    }
    addPath(dec.resultVariable);
  }

  for (const v of schemaVariables) {
    if (v.sourceKind === 'database') {
      addPath(v.path);
    } else if (v.sourceKind === 'dmnOutput') {
      if (!linkedDec || v.field.sourceRef !== linkedDec.id) {
        addPath(v.path);
      }
    }
  }

  for (const ks of dmnModel.knowledgeSources) {
    if (ks.sourceType === 'database') {
      for (const rp of ks.referencedPaths) {
        addPath(rp);
      }
    }
  }

  return supplied;
}

/**
 * Computes contextually related Input and Output parameter suggestions for any BPMN node.
 */
export function getTaskRelatedVariableSuggestions(
  node: BpmnNode,
  process: BpmnProcess,
  dmnModel: DmnModel,
  schemaVariables: FlattenedSchemaVariable[],
  allProcesses?: BpmnProcess[]
): {
  suggestedInputs: SuggestedVariableInfo[];
  suggestedOutputs: SuggestedVariableInfo[];
} {
  const varByPath = new Map(schemaVariables.map((v) => [v.path, v]));
  const nodeById = new Map(process.nodes.map((n) => [n.id, n]));
  const incomingByTarget = new Map<string, BpmnEdge[]>();
  const outgoingBySource = new Map<string, BpmnEdge[]>();
  for (const e of process.edges) {
    const inList = incomingByTarget.get(e.targetId) || [];
    inList.push(e);
    incomingByTarget.set(e.targetId, inList);

    const outList = outgoingBySource.get(e.sourceId) || [];
    outList.push(e);
    outgoingBySource.set(e.sourceId, outList);
  }

  // 1. Suggested Inputs: linked DMN required inputs + upstream tasks' outputs
  const suggestedInputs: SuggestedVariableInfo[] = [];
  const seenIn = new Set<string>();
  const pushIn = (item: SuggestedVariableInfo) => {
    if (!item.path || seenIn.has(item.path)) return;
    seenIn.add(item.path);
    suggestedInputs.push(item);
  };

  if (
    (node.type === 'businessRuleTask' || node.type === 'expressionTask') &&
    node.decisionRef
  ) {
    const linkedDec = dmnModel.decisions.find(
      (d) => d.decisionKey === node.decisionRef || d.id === node.decisionRef
    );
    if (linkedDec) {
      for (const req of getTransitiveDmnInputs(dmnModel, linkedDec.id)) {
        pushIn({
          path: req.schemaPath,
          localName: req.inputVariable,
          variable: varByPath.get(req.schemaPath),
          sourceLabel: req.fromDecision
            ? `DRD: ${req.fromDecision}`
            : `DMN: ${linkedDec.name}`,
          distance: 0,
        });
      }
    }
  }

  // Walk upstream up to depth 8 collecting produced outputs
  const upVisited = new Set<string>([node.id]);
  const upQueue: { id: string; distance: number }[] = [];
  for (const inc of incomingByTarget.get(node.id) || []) {
    if (!upVisited.has(inc.sourceId)) {
      upVisited.add(inc.sourceId);
      upQueue.push({ id: inc.sourceId, distance: 1 });
    }
  }
  while (upQueue.length > 0) {
    const { id, distance } = upQueue.shift()!;
    const pred = nodeById.get(id);
    if (!pred) continue;
    if (!isGatewayNodeType(pred.type)) {
      const label = pred.name?.trim() || pred.elementId || pred.id;
      for (const o of collectNodeOutputs(pred, dmnModel, varByPath)) {
        pushIn({
          path: o.path,
          localName: o.localName,
          variable: o.variable,
          sourceLabel: `From ${label}`,
          distance,
        });
      }
      for (const ff of pred.formFields || []) {
        if (ff.schemaPath) {
          pushIn({
            path: ff.schemaPath,
            variable: varByPath.get(ff.schemaPath),
            sourceLabel: `Form: ${label}`,
            distance,
          });
        }
      }
    }
    if (distance < 8) {
      for (const inc of incomingByTarget.get(id) || []) {
        if (!upVisited.has(inc.sourceId)) {
          upVisited.add(inc.sourceId);
          upQueue.push({ id: inc.sourceId, distance: distance + 1 });
        }
      }
    }
  }

  // 2. Suggested Outputs: linked DMN outputs, user task form fields,
  //    downstream Sequence Flow JUEL conditions (including through gateways), and downstream task inputs.
  //    Variables already supplied by another object (other tasks/events, other DMN decisions, or DB sources)
  //    are filtered out from downstream output suggestions so they aren't suggested on all other objects.
  const suppliedByOtherObjects = collectSuppliedPathsForTask(
    node,
    process,
    dmnModel,
    schemaVariables,
    varByPath,
    allProcesses
  );

  const suggestedOutputs: SuggestedVariableInfo[] = [];
  const seenOut = new Set<string>();
  const pushOut = (item: SuggestedVariableInfo, allowEvenIfSuppliedElsewhere = false) => {
    if (!item.path || seenOut.has(item.path)) return;
    if (
      !allowEvenIfSuppliedElsewhere &&
      pathMatchesSupplied(item.path, suppliedByOtherObjects)
    ) {
      return;
    }
    seenOut.add(item.path);
    suggestedOutputs.push(item);
  };

  if (
    (node.type === 'businessRuleTask' || node.type === 'expressionTask') &&
    node.decisionRef
  ) {
    const linkedDec = dmnModel.decisions.find(
      (d) => d.decisionKey === node.decisionRef || d.id === node.decisionRef
    );
    if (linkedDec) {
      for (const outCol of linkedDec.outputs) {
        if (outCol.schemaPath) {
          pushOut(
            {
              path: outCol.schemaPath,
              localName: outCol.name,
              variable: varByPath.get(outCol.schemaPath),
              sourceLabel: `DMN: ${linkedDec.name}`,
              distance: 0,
            },
            true
          );
        }
      }
    }
  }

  for (const ff of node.formFields || []) {
    if (ff.schemaPath) {
      pushOut(
        {
          path: ff.schemaPath,
          variable: varByPath.get(ff.schemaPath),
          sourceLabel: 'User Form Field',
          distance: 0,
        },
        true
      );
    }
  }

  // Walk downstream through immediate edges + gateways to inspect condition expressions and downstream task inputs
  const downVisited = new Set<string>([node.id]);
  const downQueue: { id: string; distance: number }[] = [{ id: node.id, distance: 1 }];
  while (downQueue.length > 0) {
    const { id, distance } = downQueue.shift()!;
    for (const outEdge of outgoingBySource.get(id) || []) {
      if (!outEdge.isDefault && outEdge.conditionExpression?.trim()) {
        const res = validateJuelExpression(
          outEdge.conditionExpression,
          schemaVariables,
          false
        );
        const flowName = outEdge.name?.trim() || outEdge.elementId || 'Flow';
        for (const refPath of res.referencedPaths) {
          pushOut({
            path: refPath,
            variable: varByPath.get(refPath),
            sourceLabel: `Condition: ${flowName}`,
            distance,
          });
        }
      }

      const tgt = nodeById.get(outEdge.targetId);
      if (!tgt || downVisited.has(tgt.id)) continue;
      downVisited.add(tgt.id);

      if (isGatewayNodeType(tgt.type)) {
        if (distance < 4) {
          downQueue.push({ id: tgt.id, distance: distance + 1 });
        }
      } else {
        const tgtLabel = tgt.name?.trim() || tgt.elementId || tgt.id;
        for (const inMap of tgt.inputMappings || []) {
          if (inMap.schemaPath) {
            pushOut({
              path: inMap.schemaPath,
              localName: inMap.localName,
              variable: varByPath.get(inMap.schemaPath),
              sourceLabel: `Needed by ${tgtLabel}`,
              distance,
            });
          }
        }
        if (
          (tgt.type === 'businessRuleTask' || tgt.type === 'expressionTask') &&
          tgt.decisionRef
        ) {
          const tgtDec = dmnModel.decisions.find(
            (d) => d.decisionKey === tgt.decisionRef || d.id === tgt.decisionRef
          );
          if (tgtDec) {
            for (const req of getTransitiveDmnInputs(dmnModel, tgtDec.id)) {
              pushOut({
                path: req.schemaPath,
                localName: req.inputVariable,
                variable: varByPath.get(req.schemaPath),
                sourceLabel: `Needed by ${tgtLabel}`,
                distance,
              });
            }
          }
        }
      }
    }
  }

  return { suggestedInputs, suggestedOutputs };
}

/**
 * Computes related input & output variable suggestions for a DMN Decision / Expression,
 * considering DRD connections and referencing BPMN processes.
 */
export function getDecisionRelatedVariableSuggestions(
  decision: DmnDecisionTable,
  dmnModel: DmnModel,
  processes: BpmnProcess[],
  schemaVariables: FlattenedSchemaVariable[]
): {
  suggestedInputs: SuggestedVariableInfo[];
  suggestedOutputs: SuggestedVariableInfo[];
} {
  const varByPath = new Map(schemaVariables.map((v) => [v.path, v]));
  const suggestedInputs: SuggestedVariableInfo[] = [];
  const suggestedOutputs: SuggestedVariableInfo[] = [];
  const seenIn = new Set<string>();
  const seenOut = new Set<string>();

  const suppliedByOtherObjects = new Set<string>();
  const addOtherSupplied = (raw: string | undefined) => {
    const clean = (raw || '').trim();
    if (clean) suppliedByOtherObjects.add(clean);
  };
  for (const dec of dmnModel.decisions) {
    if (dec.id === decision.id) continue;
    for (const outCol of dec.outputs) {
      addOtherSupplied(outCol.schemaPath);
    }
    addOtherSupplied(dec.resultVariable);
  }
  for (const proc of processes) {
    for (const n of proc.nodes) {
      const invokesThisDecision =
        (n.type === 'businessRuleTask' || n.type === 'expressionTask') &&
        (n.decisionRef === decision.decisionKey || n.decisionRef === decision.id);
      if (invokesThisDecision) continue;
      for (const out of collectNodeOutputs(n, dmnModel, varByPath)) {
        addOtherSupplied(out.path);
      }
      addOtherSupplied(n.resultVariable);
      for (const ff of n.formFields || []) {
        addOtherSupplied(ff.schemaPath);
      }
    }
  }
  for (const v of schemaVariables) {
    if (v.sourceKind === 'database') {
      addOtherSupplied(v.path);
    } else if (v.sourceKind === 'dmnOutput' && v.field.sourceRef !== decision.id) {
      addOtherSupplied(v.path);
    }
  }
  for (const ks of dmnModel.knowledgeSources) {
    if (ks.sourceType === 'database') {
      for (const rp of ks.referencedPaths) {
        addOtherSupplied(rp);
      }
    }
  }

  const pushIn = (item: SuggestedVariableInfo) => {
    if (!item.path || seenIn.has(item.path)) return;
    seenIn.add(item.path);
    suggestedInputs.push(item);
  };
  const pushOut = (item: SuggestedVariableInfo, allowEvenIfSuppliedElsewhere = false) => {
    if (!item.path || seenOut.has(item.path)) return;
    if (
      !allowEvenIfSuppliedElsewhere &&
      pathMatchesSupplied(item.path, suppliedByOtherObjects)
    ) {
      return;
    }
    seenOut.add(item.path);
    suggestedOutputs.push(item);
  };

  // DRD upstream requirements feeding into this decision
  for (const req of dmnModel.requirements) {
    if (req.targetDecisionId === decision.id) {
      if (req.kind === 'requiredInput') {
        const inp = dmnModel.inputData.find((i) => i.id === req.sourceId);
        if (inp) {
          for (const vp of inp.variablePaths) {
            pushIn({
              path: vp,
              variable: varByPath.get(vp),
              sourceLabel: `DRD Input: ${inp.name}`,
              distance: 0,
            });
          }
        }
      } else if (req.kind === 'requiredDecision') {
        const upDec = dmnModel.decisions.find((d) => d.id === req.sourceId);
        if (upDec) {
          for (const outCol of upDec.outputs) {
            if (outCol.schemaPath) {
              pushIn({
                path: outCol.schemaPath,
                variable: varByPath.get(outCol.schemaPath),
                sourceLabel: `DRD Decision: ${upDec.name}`,
                distance: 0,
              });
            }
          }
        }
      } else if (req.kind === 'authorityRequirement') {
        const ks = dmnModel.knowledgeSources.find((k) => k.id === req.sourceId);
        if (ks) {
          for (const vp of ks.referencedPaths) {
            pushIn({
              path: vp,
              variable: varByPath.get(vp),
              sourceLabel: `Knowledge: ${ks.name}`,
              distance: 0,
            });
          }
        }
      }
    }

    // DRD downstream decisions consuming this decision
    if (req.kind === 'requiredDecision' && req.sourceId === decision.id) {
      const downDec = dmnModel.decisions.find((d) => d.id === req.targetDecisionId);
      if (downDec) {
        const downDirectSuppliers = new Set<string>();
        for (const downReq of dmnModel.requirements) {
          if (downReq.targetDecisionId !== downDec.id) continue;
          if (downReq.kind === 'requiredInput') {
            const inp = dmnModel.inputData.find((i) => i.id === downReq.sourceId);
            for (const vp of inp?.variablePaths || []) {
              if (vp.trim()) downDirectSuppliers.add(vp.trim());
            }
          } else if (downReq.kind === 'authorityRequirement') {
            const ks = dmnModel.knowledgeSources.find((k) => k.id === downReq.sourceId);
            for (const rp of ks?.referencedPaths || []) {
              if (rp.trim()) downDirectSuppliers.add(rp.trim());
            }
          }
        }
        for (const inpCol of downDec.inputs) {
          if (
            inpCol.schemaPath &&
            !pathMatchesSupplied(inpCol.schemaPath, downDirectSuppliers)
          ) {
            pushOut({
              path: inpCol.schemaPath,
              variable: varByPath.get(inpCol.schemaPath),
              sourceLabel: `Used by ${downDec.name}`,
              distance: 0,
            });
          }
        }
      }
    }
  }

  // Schema outputs tagged for this DMN decision
  for (const v of schemaVariables) {
    if (v.sourceKind === 'dmnOutput' && v.field.sourceRef === decision.id) {
      pushOut(
        {
          path: v.path,
          variable: v,
          sourceLabel: `${decision.name} Output`,
          distance: 0,
        },
        true
      );
    }
  }

  // BPMN tasks invoking this decision: include upstream task outputs as inputs,
  // and downstream conditions / task inputs as expected outputs
  for (const proc of processes) {
    for (const node of proc.nodes) {
      if (
        (node.type === 'businessRuleTask' || node.type === 'expressionTask') &&
        (node.decisionRef === decision.decisionKey || node.decisionRef === decision.id)
      ) {
        const taskRel = getTaskRelatedVariableSuggestions(
          node,
          proc,
          dmnModel,
          schemaVariables,
          processes
        );
        for (const m of node.inputMappings) {
          if (m.schemaPath) {
            pushIn({
              path: m.schemaPath,
              variable: varByPath.get(m.schemaPath),
              sourceLabel: `BPMN: ${node.name}`,
              distance: 0,
            });
          }
        }
        for (const ti of taskRel.suggestedInputs) {
          pushIn(ti);
        }
        for (const to of taskRel.suggestedOutputs) {
          pushOut(to);
        }
      }
    }
  }

  return { suggestedInputs, suggestedOutputs };
}

/**
 * Computes related variable suggestions for a DRD InputData or KnowledgeSource
 * based on connected downstream decisions.
 */
export function getDrdSourceRelatedVariableSuggestions(
  sourceKind: 'inputData' | 'knowledgeSource',
  sourceId: string,
  dmnModel: DmnModel,
  schemaVariables: FlattenedSchemaVariable[]
): SuggestedVariableInfo[] {
  const varByPath = new Map(schemaVariables.map((v) => [v.path, v]));
  const reqKind =
    sourceKind === 'inputData' ? 'requiredInput' : 'authorityRequirement';
  const results: SuggestedVariableInfo[] = [];
  const seen = new Set<string>();

  for (const req of dmnModel.requirements) {
    if (req.kind !== reqKind || req.sourceId !== sourceId) continue;
    const targetDec = dmnModel.decisions.find((d) => d.id === req.targetDecisionId);
    if (!targetDec) continue;
    for (const inp of targetDec.inputs) {
      if (!inp.schemaPath || seen.has(inp.schemaPath)) continue;
      seen.add(inp.schemaPath);
      results.push({
        path: inp.schemaPath,
        variable: varByPath.get(inp.schemaPath),
        sourceLabel: `Used by ${targetDec.name}`,
        distance: 0,
      });
    }
  }

  return results;
}
