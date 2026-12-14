import {
  BpmnNode,
  BpmnProcess,
  ConsistencyRuleSettings,
  DmnDecisionTable,
  DmnModel,
  EngineTargetProfile,
  FlattenedSchemaVariable,
  ValidationDiagnostic,
  VariableMapping,
  WorkspaceProject,
} from '../types/model';
import { mergeConsistencyRules } from './consistencyRules';
import {
  analyzeFeelDecisionExpression,
  sortDecisionsTopologically,
  validateFeelExpression,
} from './dmnEvaluator';
import {
  normalizeBooleanKeywords,
  normalizeDmnBooleanCell,
  validateJuelExpression,
  validateUnaryTest,
} from './juel';
import { flattenSchemaVariables, toCamundaTypeRef } from './schemaSync';

/**
 * Collects all schema paths required by a DMN decision and its upstream DRD dependencies.
 */
export function getTransitiveDmnInputs(
  dmnModel: DmnModel,
  decisionId: string
): { schemaPath: string; inputVariable: string; fromDecision?: string }[] {
  const topo = sortDecisionsTopologically(dmnModel, decisionId);
  const target = dmnModel.decisions.find((d) => d.id === decisionId);
  if (!target) return [];

  const upstreamOutputs = new Set<string>();
  const collected = new Map<string, { schemaPath: string; inputVariable: string; fromDecision?: string }>();

  for (const decId of topo.orderedDecisionIds) {
    const dec = dmnModel.decisions.find((d) => d.id === decId);
    if (!dec) continue;

    for (const inp of dec.inputs) {
      if (inp.inputMode === 'expression') continue;
      if (!inp.schemaPath) continue;
      if (inp.sourceKind === 'dmnOutput' && upstreamOutputs.has(inp.schemaPath)) {
        continue;
      }
      if (!collected.has(inp.schemaPath)) {
        collected.set(inp.schemaPath, {
          schemaPath: inp.schemaPath,
          inputVariable: inp.inputVariable || inp.schemaPath.split('.').pop() || inp.schemaPath,
          fromDecision: dec.id === decisionId ? undefined : dec.name,
        });
      }
    }

    for (const out of dec.outputs) {
      if (out.schemaPath) upstreamOutputs.add(out.schemaPath);
    }
  }

  return Array.from(collected.values());
}

/**
 * Automatically maps BPMN Business Rule / Expression Task inputs & outputs from the linked DMN table & DRD chain,
 * preserving any user-added custom (non-autoMapped) parameter rows.
 */
export function autoMapBusinessRuleTask(
  node: BpmnNode,
  dmnModel: DmnModel
): BpmnNode {
  const decision = dmnModel.decisions.find(
    (d) => d.decisionKey === node.decisionRef || d.id === node.decisionRef
  );
  if (!decision) return node;

  const requiredInputs = getTransitiveDmnInputs(dmnModel, decision.id);

  const autoInputs: VariableMapping[] = requiredInputs.map((req, idx) => ({
    id: `map_in_${idx}_${req.schemaPath}`,
    localName: req.inputVariable,
    schemaPath: req.schemaPath,
    expression: `\${${req.schemaPath}}`,
    direction: 'input',
    autoMapped: true,
  }));

  const isExpression = decision.decisionKind === 'literalExpression';
  const expectedType: BpmnNode['type'] = isExpression
    ? 'expressionTask'
    : 'businessRuleTask';

  const isCollectList =
    !isExpression &&
    ((decision.hitPolicy === 'COLLECT' && (!decision.aggregation || decision.aggregation === 'NONE')) ||
      decision.hitPolicy === 'RULE ORDER');
  const mapDecisionResult =
    decision.mapDecisionResult ||
    (isExpression
      ? 'singleEntry'
      : isCollectList
      ? decision.outputs.length <= 1
        ? 'collectEntries'
        : 'resultList'
      : decision.outputs.length <= 1
      ? 'singleEntry'
      : 'singleResult');

  const primaryOut = decision.outputs[0];
  const singleOutputVar =
    decision.outputs.length <= 1
      ? (primaryOut?.schemaPath || primaryOut?.name || '').trim()
      : '';
  const resultVariable =
    singleOutputVar ||
    decision.resultVariable?.trim() ||
    `${decision.decisionKey}Result`;

  const autoOutputs: VariableMapping[] = decision.outputs
    .filter((o) => Boolean(o.schemaPath || o.name))
    .map((out, idx) => {
      const targetPath = out.schemaPath || out.name;
      const outKey = out.name || out.schemaPath;
      return {
        id: `map_out_${idx}_${targetPath}`,
        localName: outKey,
        schemaPath: targetPath,
        expression:
          decision.outputs.length <= 1
            ? `\${${resultVariable}}`
            : `\${${resultVariable}.${outKey}}`,
        direction: 'output',
        autoMapped: true,
      };
    });

  return {
    ...node,
    type: expectedType,
    name: decision.name || node.name,
    decisionRef: decision.decisionKey,
    resultVariable,
    mapDecisionResult,
    inputMappings: autoInputs,
    outputMappings: autoOutputs,
  };
}

function mappingsEqual(a: VariableMapping[], b: VariableMapping[]): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    if (
      a[i].localName !== b[i].localName ||
      a[i].schemaPath !== b[i].schemaPath ||
      a[i].expression !== b[i].expression ||
      a[i].direction !== b[i].direction ||
      Boolean(a[i].autoMapped) !== Boolean(b[i].autoMapped)
    ) {
      return false;
    }
  }
  return true;
}

/**
 * Keeps all Business Rule Tasks & FEEL Expression Tasks across the workspace
 * continuously synchronized whenever DMN tables, expressions, or DRD links change.
 */
export function syncAllBpmnDecisionTasksWithDmn(
  processes: BpmnProcess[],
  dmnModel: DmnModel
): BpmnProcess[] {
  let anyProcessChanged = false;
  const nextProcesses = processes.map((proc) => {
    let procChanged = false;
    const nextNodes = proc.nodes.map((node) => {
      if (
        (node.type !== 'businessRuleTask' && node.type !== 'expressionTask') ||
        !node.decisionRef
      ) {
        return node;
      }
      const synced = autoMapBusinessRuleTask(node, dmnModel);
      if (
        synced === node ||
        (synced.type === node.type &&
          synced.name === node.name &&
          synced.decisionRef === node.decisionRef &&
          synced.resultVariable === node.resultVariable &&
          synced.mapDecisionResult === node.mapDecisionResult &&
          mappingsEqual(synced.inputMappings, node.inputMappings) &&
          mappingsEqual(synced.outputMappings, node.outputMappings))
      ) {
        return node;
      }
      procChanged = true;
      return synced;
    });
    if (!procChanged) return proc;
    anyProcessChanged = true;
    return { ...proc, nodes: nextNodes };
  });
  return anyProcessChanged ? nextProcesses : processes;
}

/**
 * Keeps all Call Activity node names continuously aligned with the referenced target process name.
 */
export function syncAllBpmnCallActivitiesWithProcesses(
  processes: BpmnProcess[]
): BpmnProcess[] {
  const byKey = new Map<string, BpmnProcess>();
  for (const p of processes) {
    if (p.processKey) byKey.set(p.processKey, p);
  }
  let anyChanged = false;
  const nextProcesses = processes.map((proc) => {
    let procChanged = false;
    const nextNodes = proc.nodes.map((node) => {
      if (node.type !== 'callActivity' || !node.calledElement) return node;
      const target = byKey.get(node.calledElement);
      if (!target || !target.name || node.name === target.name) return node;
      procChanged = true;
      return { ...node, name: target.name };
    });
    if (!procChanged) return proc;
    anyChanged = true;
    return { ...proc, nodes: nextNodes };
  });
  return anyChanged ? nextProcesses : processes;
}

export function validateProject(project: WorkspaceProject): ValidationDiagnostic[] {
  const diagnostics: ValidationDiagnostic[] = [];
  const engineProfile: EngineTargetProfile = project.engineProfile || 'operaton';
  const isFunctionalDesign = engineProfile === 'functional';
  const rules = mergeConsistencyRules(project.consistencyRules);

  let idPatternRegex: RegExp | null = null;
  if (!isFunctionalDesign && rules.enforceElementIdPattern && rules.elementIdPattern.trim()) {
    try {
      idPatternRegex = new RegExp(rules.elementIdPattern.trim());
    } catch {
      idPatternRegex = /^[A-Za-z_][A-Za-z0-9_.-]*$/;
    }
  }

  const decisionNamesById = Object.fromEntries(project.dmnModel.decisions.map((d) => [d.id, d.name]));
  const flatVars = flattenSchemaVariables(project.schema, project.databaseSources, decisionNamesById);
  const varByPath = new Map<string, FlattenedSchemaVariable>(flatVars.map((v) => [v.path, v]));
  const decisionByKeyOrId = new Map<string, DmnDecisionTable>();
  for (const dec of project.dmnModel.decisions) {
    if (dec.decisionKey) decisionByKeyOrId.set(dec.decisionKey, dec);
    decisionByKeyOrId.set(dec.id, dec);
  }

  const processByKey = new Map<string, BpmnProcess>();
  for (const proc of project.processes) {
    if (proc.processKey) processByKey.set(proc.processKey, proc);
  }

  // 1. Schema diagnostics
  const seenPaths = new Set<string>();
  for (const v of flatVars) {
    if (seenPaths.has(v.path)) {
      diagnostics.push({
        id: `diag_dup_${v.path}`,
        severity: 'error',
        scope: 'schema',
        targetId: v.field.id,
        title: `Duplicate variable path "${v.path}"`,
        message: 'Two fields in the schema resolve to the same path.',
      });
    }
    seenPaths.add(v.path);

    if (v.type === 'enum' && (!v.enumValues || v.enumValues.length === 0)) {
      diagnostics.push({
        id: `diag_enum_${v.field.id}`,
        severity: 'error',
        scope: 'schema',
        targetId: v.field.id,
        title: `Empty enum options on "${v.path}"`,
        message: 'Enum fields must define at least one allowed value for DMN and JUEL type checking.',
      });
    }

    if (v.sourceKind === 'database') {
      const dbExists = project.databaseSources.some((db) => db.id === v.field.sourceRef);
      if (!dbExists) {
        diagnostics.push({
          id: `diag_db_${v.field.id}`,
          severity: 'error',
          scope: 'schema',
          targetId: v.field.id,
          title: `Missing Database Source on "${v.path}"`,
          message: 'Database parameter references a database connection that no longer exists.',
        });
      }
    }
  }

  // 2. DRD diagnostics
  const drdNodeInfoById = new Map<
    string,
    { kind: 'decision' | 'inputData' | 'knowledgeSource' | 'bkm' | 'decisionService'; name: string }
  >();
  for (const d of project.dmnModel.decisions) {
    drdNodeInfoById.set(d.id, { kind: 'decision', name: d.name || d.decisionKey });
  }
  for (const i of project.dmnModel.inputData) {
    drdNodeInfoById.set(i.id, { kind: 'inputData', name: i.name || i.key });
  }
  for (const k of project.dmnModel.knowledgeSources) {
    drdNodeInfoById.set(k.id, { kind: 'knowledgeSource', name: k.name || k.key });
  }
  for (const b of project.dmnModel.businessKnowledgeModels || []) {
    drdNodeInfoById.set(b.id, { kind: 'bkm', name: b.name || b.key });
  }
  for (const s of project.dmnModel.decisionServices || []) {
    drdNodeInfoById.set(s.id, { kind: 'decisionService', name: s.name || s.key });
  }

  const kindLabel = (
    k: 'decision' | 'inputData' | 'knowledgeSource' | 'bkm' | 'decisionService'
  ): string => {
    switch (k) {
      case 'decision':
        return 'Decision';
      case 'inputData':
        return 'Input Data';
      case 'knowledgeSource':
        return 'Knowledge Source';
      case 'bkm':
        return 'Business Knowledge Model';
      case 'decisionService':
        return 'Decision Service';
    }
  };

  const seenReqPairs = new Set<string>();
  for (const req of project.dmnModel.requirements) {
    const srcInfo = drdNodeInfoById.get(req.sourceId);
    const tgtInfo = drdNodeInfoById.get(req.targetDecisionId);
    if (!srcInfo || !tgtInfo) {
      diagnostics.push({
        id: `diag_drd_broken_req_${req.id}`,
        severity: 'error',
        scope: 'drd',
        targetId: req.id,
        title: 'Broken DRD connection',
        message: 'This DRD connection references a missing source or target node.',
      });
      continue;
    }

    const pairKey = `${req.kind}::${req.sourceId}::${req.targetDecisionId}`;
    if (seenReqPairs.has(pairKey)) {
      diagnostics.push({
        id: `diag_drd_dup_req_${req.id}`,
        severity: 'error',
        scope: 'drd',
        targetId: req.id,
        title: `Duplicate connection "${srcInfo.name}" → "${tgtInfo.name}"`,
        message: `A ${req.kind} link between "${srcInfo.name}" and "${tgtInfo.name}" already exists.`,
      });
      continue;
    }
    seenReqPairs.add(pairKey);

    if (req.sourceId === req.targetDecisionId) {
      diagnostics.push({
        id: `diag_drd_self_req_${req.id}`,
        severity: 'error',
        scope: 'drd',
        targetId: req.id,
        title: `Self-referencing connection on "${srcInfo.name}"`,
        message: `In DMN, "${srcInfo.name}" cannot connect to itself because a decision element cannot depend on its own output.`,
      });
      continue;
    }

    let invalidReason: string | null = null;
    if (srcInfo.kind === 'decisionService' || tgtInfo.kind === 'decisionService') {
      invalidReason = `Decision Service "${
        srcInfo.kind === 'decisionService' ? srcInfo.name : tgtInfo.name
      }" is a grouping boundary and cannot directly connect with requirement arrows; connect the underlying Decisions inside it instead.`;
    } else if (tgtInfo.kind === 'inputData') {
      invalidReason = `Input Data "${tgtInfo.name}" represents external input data and cannot depend on ${kindLabel(
        srcInfo.kind
      )} "${srcInfo.name}". Draw connections from Input Data toward a Decision or Knowledge Source instead.`;
    } else if (tgtInfo.kind === 'bkm' && (srcInfo.kind === 'decision' || srcInfo.kind === 'inputData')) {
      invalidReason = `A Business Knowledge Model ("${tgtInfo.name}") defines reusable logic and cannot depend on ${kindLabel(
        srcInfo.kind
      )} "${srcInfo.name}". Connect "${tgtInfo.name}" to a Decision or invoke another BKM / Knowledge Source instead.`;
    } else if (srcInfo.kind === 'bkm' && tgtInfo.kind === 'knowledgeSource') {
      invalidReason = `Business Knowledge Model "${srcInfo.name}" cannot govern Knowledge Source "${tgtInfo.name}". Knowledge Requirements may only point from a BKM to a Decision or another BKM.`;
    } else if (req.kind === 'requiredInput' && (srcInfo.kind !== 'inputData' || tgtInfo.kind !== 'decision')) {
      invalidReason = `Information Requirement (requiredInput) must go from Input Data to a Decision, not from ${kindLabel(
        srcInfo.kind
      )} "${srcInfo.name}" to ${kindLabel(tgtInfo.kind)} "${tgtInfo.name}".`;
    } else if (req.kind === 'requiredDecision' && (srcInfo.kind !== 'decision' || tgtInfo.kind !== 'decision')) {
      invalidReason = `Information Requirement (requiredDecision) must go from a Decision to another Decision, not from ${kindLabel(
        srcInfo.kind
      )} "${srcInfo.name}" to ${kindLabel(tgtInfo.kind)} "${tgtInfo.name}".`;
    } else if (req.kind === 'knowledgeRequirement' && (srcInfo.kind !== 'bkm' || (tgtInfo.kind !== 'decision' && tgtInfo.kind !== 'bkm'))) {
      invalidReason = `Knowledge Requirement must connect from a Business Knowledge Model to a Decision or BKM, not from ${kindLabel(
        srcInfo.kind
      )} "${srcInfo.name}" to ${kindLabel(tgtInfo.kind)} "${tgtInfo.name}".`;
    } else if (
      req.kind === 'authorityRequirement' &&
      !(
        (srcInfo.kind === 'knowledgeSource' &&
          (tgtInfo.kind === 'decision' || tgtInfo.kind === 'bkm' || tgtInfo.kind === 'knowledgeSource')) ||
        (tgtInfo.kind === 'knowledgeSource' &&
          (srcInfo.kind === 'decision' || srcInfo.kind === 'inputData'))
      )
    ) {
      invalidReason = `Authority Requirement must either connect from a Knowledge Source to a Decision / BKM / Knowledge Source, or from Input Data / Decision to a Knowledge Source.`;
    }

    if (invalidReason) {
      diagnostics.push({
        id: `diag_drd_invalid_req_${req.id}`,
        severity: 'error',
        scope: 'drd',
        targetId: req.id,
        title: `Invalid DRD connection: ${srcInfo.name} → ${tgtInfo.name}`,
        message: invalidReason,
      });
    }
  }

  const topo = sortDecisionsTopologically(project.dmnModel);
  if (topo.hasCycle) {
    diagnostics.push({
      id: 'diag_drd_cycle',
      severity: 'error',
      scope: 'drd',
      targetId: topo.cycleNodes[0] || project.dmnModel.decisions[0]?.id || 'drd',
      title: 'Circular DRD decision dependency',
      message: 'DMN tables cannot form a circular requiredDecision loop.',
    });
  }

  for (const inpData of project.dmnModel.inputData) {
    if (inpData.variablePaths.length === 0) {
      diagnostics.push({
        id: `diag_inpdata_${inpData.id}`,
        severity: 'warning',
        scope: 'drd',
        targetId: inpData.id,
        title: `Input Data "${inpData.name}" has no bound variables`,
        message: 'Bind existing schema variables or create new variables on this Input Data node.',
      });
    }
    for (const p of inpData.variablePaths) {
      if (!varByPath.has(p)) {
        diagnostics.push({
          id: `diag_inpdata_missing_${inpData.id}_${p}`,
          severity: 'error',
          scope: 'drd',
          targetId: inpData.id,
          title: `Unresolved Input Data variable "${p}"`,
          message: `Input Data "${inpData.name}" references "${p}", which is missing from the variable schema.`,
          fixAction: p.trim()
            ? {
                label: `Create "${p}"`,
                kind: 'createMissingVariable',
                schemaPath: p,
              }
            : undefined,
        });
      }
    }
  }

  for (const ks of project.dmnModel.knowledgeSources) {
    if (ks.sourceType === 'database' && ks.databaseSourceId) {
      if (!project.databaseSources.some((d) => d.id === ks.databaseSourceId)) {
        diagnostics.push({
          id: `diag_ks_db_${ks.id}`,
          severity: 'error',
          scope: 'drd',
          targetId: ks.id,
          title: `Broken DB link on Knowledge Source "${ks.name}"`,
          message: 'Referenced Database Source does not exist.',
        });
      }
    }
    for (const p of ks.referencedPaths) {
      if (!varByPath.has(p)) {
        diagnostics.push({
          id: `diag_ks_var_${ks.id}_${p}`,
          severity: 'error',
          scope: 'drd',
          targetId: ks.id,
          title: `Unresolved Knowledge Source variable "${p}"`,
          message: `Knowledge Source "${ks.name}" references unknown variable "${p}".`,
          fixAction: p.trim()
            ? {
                label: `Create "${p}"`,
                kind: 'createMissingVariable',
                schemaPath: p,
              }
            : undefined,
        });
      }
    }
  }

  const knownBkmFunctions = (project.dmnModel.businessKnowledgeModels || []).flatMap((b) =>
    [b.name, b.key].filter(Boolean)
  );
  for (const bkm of project.dmnModel.businessKnowledgeModels || []) {
    if (bkm.expressionText?.trim()) {
      const bkmCheck = validateFeelExpression(bkm.expressionText, knownBkmFunctions);
      if (!bkmCheck.valid) {
        diagnostics.push({
          id: `diag_bkm_expr_syntax_${bkm.id}`,
          severity: 'error',
          scope: 'drd',
          targetId: bkm.id,
          title: `Invalid FEEL syntax in BKM "${bkm.name}"`,
          message: bkmCheck.error || 'Unable to parse FEEL expression.',
        });
      }
    }
  }

  // 3. DMN Decision Table diagnostics
  for (const decision of project.dmnModel.decisions) {
    validateDecisionTable(
      decision,
      project.dmnModel,
      varByPath,
      engineProfile,
      rules,
      idPatternRegex,
      diagnostics
    );
  }

  // 4. BPMN Process diagnostics (O(N) cross-process indexed checks)
  const seenProcessKeys = new Set<string>();
  for (const process of project.processes) {
    if (!isFunctionalDesign && seenProcessKeys.has(process.processKey)) {
      diagnostics.push({
        id: `diag_bpmn_dup_prockey_${process.id}`,
        severity: 'error',
        scope: 'bpmn',
        targetId: process.id,
        processId: process.id,
        title: `Duplicate Process Key "${process.processKey}"`,
        message: 'Each deployable BPMN process must have a unique process ID (processKey).',
        fixAction: {
          label: 'Generate Unique Key',
          kind: 'fixProcessKey',
          processId: process.id,
        },
      });
    }
    seenProcessKeys.add(process.processKey);

    validateBpmnProcess(
      process,
      project.dmnModel,
      decisionByKeyOrId,
      processByKey,
      varByPath,
      engineProfile,
      rules,
      idPatternRegex,
      diagnostics
    );
  }

  return diagnostics;
}

function validateDecisionTable(
  decision: DmnDecisionTable,
  dmnModel: DmnModel,
  varByPath: Map<string, FlattenedSchemaVariable>,
  engineProfile: EngineTargetProfile,
  rules: ConsistencyRuleSettings,
  idPatternRegex: RegExp | null,
  diagnostics: ValidationDiagnostic[]
) {
  if (idPatternRegex && !idPatternRegex.test(decision.decisionKey || '')) {
    diagnostics.push({
      id: `diag_dmn_id_pattern_${decision.id}`,
      severity: 'error',
      scope: 'dmn',
      targetId: decision.id,
      ruleId: 'enforceElementIdPattern',
      title: `Invalid Decision ID "${decision.decisionKey || '(empty)'}"`,
      message: `Decision ID in "${decision.name}" must match rule pattern ${rules.elementIdPattern}.`,
      fixAction: {
        label: 'Generate Valid ID',
        kind: 'fixDecisionKey',
        decisionId: decision.id,
      },
    });
  }

  if (
    rules.requireProcessHistoryTtl &&
    engineProfile !== 'camunda8' &&
    engineProfile !== 'functional' &&
    !(decision.historyTimeToLive || '').trim()
  ) {
    diagnostics.push({
      id: `diag_dmn_ttl_${decision.id}`,
      severity: 'warning',
      scope: 'dmn',
      targetId: decision.id,
      ruleId: 'requireProcessHistoryTtl',
      title: `Missing DMN historyTimeToLive on "${decision.name}"`,
      message: 'Camunda 7 / Operaton recommends specifying historyTimeToLive (e.g. P180D) on DMN decisions.',
      fixAction: {
        label: 'Set P180D',
        kind: 'setHistoryTtl',
        decisionId: decision.id,
      },
    });
  }

  if (decision.inputs.length === 0 && decision.decisionKind !== 'literalExpression') {
    diagnostics.push({
      id: `diag_dmn_no_in_${decision.id}`,
      severity: 'warning',
      scope: 'dmn',
      targetId: decision.id,
      title: `DMN "${decision.name}" has no input columns`,
      message: 'Add at least one input column bound to a schema variable.',
      fixAction: {
        label: 'Add Input Column',
        kind: 'addDmnInputCol',
        decisionId: decision.id,
      },
    });
  }

  if (decision.outputs.length === 0) {
    diagnostics.push({
      id: `diag_dmn_no_out_${decision.id}`,
      severity: 'error',
      scope: 'dmn',
      targetId: decision.id,
      title: `DMN "${decision.name}" has no output columns`,
      message: 'A DMN table requires at least one typed output column.',
      fixAction: {
        label: 'Add Output Column',
        kind: 'addDmnOutputCol',
        decisionId: decision.id,
      },
    });
  }

  for (const inp of decision.inputs) {
    if (inp.inputMode === 'expression') {
      const expr = (inp.inputExpression || '').trim();
      if (!expr) {
        diagnostics.push({
          id: `diag_dmn_in_expr_empty_${decision.id}_${inp.id}`,
          severity: 'error',
          scope: 'dmn',
          targetId: decision.id,
          subTargetId: inp.id,
          title: `Empty DMN input expression "${inp.label || inp.inputVariable || inp.id}"`,
          message: `Input "${inp.label || inp.id}" in "${decision.name}" is set to Expression mode and needs a valid FEEL expression.`,
        });
      } else if (decision.decisionKind !== 'literalExpression') {
        const knownFns = (dmnModel.businessKnowledgeModels || []).flatMap((b) =>
          [b.name, b.key].filter(Boolean)
        );
        const syntax = validateFeelExpression(expr, knownFns);
        if (!syntax.valid) {
          diagnostics.push({
            id: `diag_dmn_in_expr_syntax_${decision.id}_${inp.id}`,
            severity: 'error',
            scope: 'dmn',
            targetId: decision.id,
            subTargetId: inp.id,
            title: `Invalid DMN input expression "${inp.label || inp.inputVariable || inp.id}"`,
            message: syntax.error || `Unable to parse FEEL expression "${expr}".`,
          });
        }
      }
      continue;
    }

    const schemaVar = varByPath.get(inp.schemaPath);
    if (!inp.schemaPath || !schemaVar) {
      diagnostics.push({
        id: `diag_dmn_in_unbound_${decision.id}_${inp.id}`,
        severity: 'error',
        scope: 'dmn',
        targetId: decision.id,
        subTargetId: inp.id,
        title: `Unbound DMN input "${inp.label || inp.inputVariable}"`,
        message: `Input "${inp.schemaPath || '(none)'}" in "${decision.name}" is not bound to a valid schema variable.`,
        fixAction: inp.schemaPath?.trim()
          ? {
              label: `Create "${inp.schemaPath}"`,
              kind: 'createMissingVariable',
              schemaPath: inp.schemaPath.trim(),
            }
          : undefined,
      });
    } else {
      const expectedCamunda = toCamundaTypeRef(schemaVar.type);
      if (inp.typeRef !== expectedCamunda) {
        diagnostics.push({
          id: `diag_dmn_in_type_${decision.id}_${inp.id}`,
          severity: 'error',
          scope: 'dmn',
          targetId: decision.id,
          subTargetId: inp.id,
          title: `Type mismatch on DMN input "${inp.label}"`,
          message: `Column typeRef is "${inp.typeRef}", but schema path "${inp.schemaPath}" is "${schemaVar.type}" (${expectedCamunda}).`,
          fixAction: {
            label: `Sync Type (${expectedCamunda})`,
            kind: 'syncDmnColType',
            decisionId: decision.id,
            colRole: 'input',
            colId: inp.id,
            expectedType: expectedCamunda,
          },
        });
      }
      if (inp.requiredDecisionId) {
        const up = dmnModel.decisions.find((d) => d.id === inp.requiredDecisionId);
        if (!up) {
          diagnostics.push({
            id: `diag_dmn_reqdec_${decision.id}_${inp.id}`,
            severity: 'error',
            scope: 'dmn',
            targetId: decision.id,
            title: `Missing upstream DMN table for "${inp.label}"`,
            message: 'Input references an upstream DMN decision that no longer exists.',
          });
        }
      }
    }
  }

  for (const out of decision.outputs) {
    const schemaVar = varByPath.get(out.schemaPath);
    if (!out.schemaPath || !schemaVar) {
      diagnostics.push({
        id: `diag_dmn_out_unbound_${decision.id}_${out.id}`,
        severity: 'error',
        scope: 'dmn',
        targetId: decision.id,
        subTargetId: out.id,
        title: `Unbound DMN output "${out.label || out.name}"`,
        message: `Output "${out.schemaPath || '(none)'}" in "${decision.name}" must bind to a schema variable.`,
        fixAction: out.schemaPath?.trim()
          ? {
              label: `Create "${out.schemaPath}"`,
              kind: 'createMissingVariable',
              schemaPath: out.schemaPath.trim(),
            }
          : undefined,
      });
    } else {
      const expectedCamunda = toCamundaTypeRef(schemaVar.type);
      if (out.typeRef !== expectedCamunda) {
        diagnostics.push({
          id: `diag_dmn_out_type_${decision.id}_${out.id}`,
          severity: 'error',
          scope: 'dmn',
          targetId: decision.id,
          subTargetId: out.id,
          title: `Type mismatch on DMN output "${out.label}"`,
          message: `Output typeRef is "${out.typeRef}", but schema path "${out.schemaPath}" is "${schemaVar.type}" (${expectedCamunda}).`,
          fixAction: {
            label: `Sync Type (${expectedCamunda})`,
            kind: 'syncDmnColType',
            decisionId: decision.id,
            colRole: 'output',
            colId: out.id,
            expectedType: expectedCamunda,
          },
        });
      }
    }
  }

  if (decision.decisionKind === 'literalExpression') {
    const analysis = analyzeFeelDecisionExpression(decision, dmnModel, varByPath);
    if (!decision.expressionText || !decision.expressionText.trim()) {
      diagnostics.push({
        id: `diag_expr_empty_${decision.id}`,
        severity: 'error',
        scope: 'dmn',
        targetId: decision.id,
        title: `Empty FEEL expression on "${decision.name}"`,
        message: 'Enter a FEEL expression formula for this Expression task.',
      });
      for (const issue of analysis.issues) {
        diagnostics.push({
          id: issue.id,
          severity: issue.severity,
          scope: 'dmn',
          targetId: decision.id,
          subTargetId: issue.subTargetId,
          title: issue.title,
          message: issue.message,
        });
      }
    } else if (!analysis.validSyntax) {
      diagnostics.push({
        id: `diag_expr_syntax_${decision.id}`,
        severity: 'error',
        scope: 'dmn',
        targetId: decision.id,
        title: `Invalid FEEL syntax in "${decision.name}"`,
        message: analysis.syntaxError || 'Unable to parse FEEL expression.',
      });
    } else {
      for (const issue of analysis.issues) {
        diagnostics.push({
          id: issue.id,
          severity: issue.severity,
          scope: 'dmn',
          targetId: decision.id,
          subTargetId: issue.subTargetId,
          title: issue.title,
          message: issue.message,
          fixAction: issue.suggestedSchemaPath
            ? {
                label: `Add Input "${issue.suggestedSchemaPath}"`,
                kind: 'addDmnInputCol',
                decisionId: decision.id,
                schemaPath: issue.suggestedSchemaPath,
                drawerOnly: true,
              }
            : undefined,
        });
      }
    }
    return;
  }

  decision.rules.forEach((rule, rowIdx) => {
    for (const inp of decision.inputs) {
      const schemaVar =
        inp.inputMode === 'expression' ? undefined : varByPath.get(inp.schemaPath);
      const effectiveType = schemaVar?.camundaType || inp.typeRef;
      const cell = rule.inputEntries[inp.id] ?? '-';
      const check = validateUnaryTest(cell, effectiveType, schemaVar?.enumValues);
      if (!check.valid) {
        diagnostics.push({
          id: `diag_dmn_cell_in_${decision.id}_${rule.id}_${inp.id}`,
          severity: 'error',
          scope: 'dmn',
          targetId: decision.id,
          subTargetId: rule.id,
          title: `Invalid DMN cell in "${decision.name}" Row #${rowIdx + 1}`,
          message: `${inp.label}: ${check.error}`,
        });
      }
    }

    for (const out of decision.outputs) {
      const schemaVar = varByPath.get(out.schemaPath);
      const cell = (rule.outputEntries[out.id] ?? '').trim();
      if (!cell) {
        diagnostics.push({
          id: `diag_dmn_cell_out_empty_${decision.id}_${rule.id}_${out.id}`,
          severity: 'warning',
          scope: 'dmn',
          targetId: decision.id,
          subTargetId: rule.id,
          title: `Empty output in "${decision.name}" Row #${rowIdx + 1}`,
          message: `Output "${out.label}" is empty on row #${rowIdx + 1}.`,
        });
        continue;
      }
      const effectiveOutType = schemaVar?.camundaType || out.typeRef;
      if (schemaVar?.type === 'enum' && schemaVar.enumValues) {
        const clean = cell.replace(/^["']|["']$/g, '');
        if (!schemaVar.enumValues.includes(clean)) {
          diagnostics.push({
            id: `diag_dmn_cell_out_enum_${decision.id}_${rule.id}_${out.id}`,
            severity: 'error',
            scope: 'dmn',
            targetId: decision.id,
            subTargetId: rule.id,
            title: `Invalid enum output in "${decision.name}" Row #${rowIdx + 1}`,
            message: `"${clean}" is not a valid option for ${out.schemaPath} (${schemaVar.enumValues.join(', ')}).`,
          });
        }
      } else if (effectiveOutType === 'boolean') {
        const normalizedBool = normalizeDmnBooleanCell(cell, 'boolean');
        if (normalizedBool !== 'true' && normalizedBool !== 'false') {
          diagnostics.push({
            id: `diag_dmn_cell_out_bool_${decision.id}_${rule.id}_${out.id}`,
            severity: 'error',
            scope: 'dmn',
            targetId: decision.id,
            subTargetId: rule.id,
            title: `Invalid boolean output in "${decision.name}" Row #${rowIdx + 1}`,
            message: `"${cell}" is not a valid boolean (expected true or false).`,
          });
        }
      } else if (
        (effectiveOutType === 'integer' || effectiveOutType === 'double') &&
        Number.isNaN(Number(cell))
      ) {
        diagnostics.push({
          id: `diag_dmn_cell_out_num_${decision.id}_${rule.id}_${out.id}`,
          severity: 'error',
          scope: 'dmn',
          targetId: decision.id,
          subTargetId: rule.id,
          title: `Invalid numeric output in "${decision.name}" Row #${rowIdx + 1}`,
          message: `"${cell}" is not a valid ${effectiveOutType}.`,
        });
      }
    }
  });
}

function validateBpmnProcess(
  process: BpmnProcess,
  dmnModel: DmnModel,
  decisionByKeyOrId: Map<string, DmnDecisionTable>,
  processByKey: Map<string, BpmnProcess>,
  varByPath: Map<string, FlattenedSchemaVariable>,
  engineProfile: EngineTargetProfile,
  rules: ConsistencyRuleSettings,
  idPatternRegex: RegExp | null,
  diagnostics: ValidationDiagnostic[]
) {
  const isFunctionalDesign = engineProfile === 'functional';

  if (idPatternRegex && !idPatternRegex.test(process.processKey || '')) {
    diagnostics.push({
      id: `diag_bpmn_prockey_pattern_${process.id}`,
      severity: 'error',
      scope: 'bpmn',
      targetId: process.id,
      processId: process.id,
      ruleId: 'enforceElementIdPattern',
      title: `Invalid Process Key "${process.processKey || '(empty)'}"`,
      message: `Process "${process.name}" Key must match ${rules.elementIdPattern}.`,
      fixAction: {
        label: 'Generate Valid Key',
        kind: 'fixProcessKey',
        processId: process.id,
      },
    });
  }

  if (
    !isFunctionalDesign &&
    rules.requireProcessHistoryTtl &&
    engineProfile !== 'camunda8' &&
    process.isExecutable &&
    !(process.historyTimeToLive || '').trim()
  ) {
    diagnostics.push({
      id: `diag_bpmn_proc_ttl_${process.id}`,
      severity: 'warning',
      scope: 'bpmn',
      targetId: process.id,
      processId: process.id,
      ruleId: 'requireProcessHistoryTtl',
      title: `Missing historyTimeToLive on "${process.name}"`,
      message: 'Executable Camunda 7 / Operaton processes require historyTimeToLive (e.g. P180D).',
      fixAction: {
        label: 'Set P180D',
        kind: 'setHistoryTtl',
        processId: process.id,
      },
    });
  }

  const hasStart = process.nodes.some((n) => n.type === 'startEvent');
  const hasEnd = process.nodes.some((n) => n.type === 'endEvent');

  if (!hasStart) {
    diagnostics.push({
      id: `diag_bpmn_nostart_${process.id}`,
      severity: 'error',
      scope: 'bpmn',
      targetId: process.id,
      processId: process.id,
      title: `Process "${process.name}" has no Start Event`,
      message: 'Every BPMN process requires at least one Start Event.',
      fixAction: {
        label: 'Add Start Event',
        kind: 'addStartEvent',
        processId: process.id,
      },
    });
  }
  if (!hasEnd) {
    diagnostics.push({
      id: `diag_bpmn_noend_${process.id}`,
      severity: 'warning',
      scope: 'bpmn',
      targetId: process.id,
      processId: process.id,
      title: `Process "${process.name}" has no End Event`,
      message: 'Add an End Event to cleanly terminate process instances.',
      fixAction: {
        label: 'Add End Event',
        kind: 'addEndEvent',
        processId: process.id,
      },
    });
  }

  const incomingByNode = new Map<string, typeof process.edges>();
  const outgoingByNode = new Map<string, typeof process.edges>();
  for (const edge of process.edges) {
    const inc = incomingByNode.get(edge.targetId) || [];
    inc.push(edge);
    incomingByNode.set(edge.targetId, inc);

    const out = outgoingByNode.get(edge.sourceId) || [];
    out.push(edge);
    outgoingByNode.set(edge.sourceId, out);
  }

  if (!isFunctionalDesign) {
    const seenElIds = new Map<string, string>();
    const checkUniqueElementId = (
      elementId: string | undefined,
      targetId: string,
      label: string
    ) => {
      const id = (elementId || '').trim();
      if (!id) {
        diagnostics.push({
          id: `diag_bpmn_empty_id_${targetId}`,
          severity: 'error',
          scope: 'bpmn',
          targetId,
          processId: process.id,
          title: `Missing BPMN Element ID on "${label}"`,
          message: 'Every BPMN element and sequence flow requires a unique XML ID.',
          fixAction: {
            label: 'Generate ID',
            kind: 'fixElementId',
            nodeId: targetId,
            processId: process.id,
          },
        });
        return;
      }
      if (id.length > 64) {
        diagnostics.push({
          id: `diag_bpmn_id_len_${targetId}`,
          severity: 'warning',
          scope: 'bpmn',
          targetId,
          processId: process.id,
          title: `ID exceeds 64 characters on "${label}"`,
          message: `ID "${id}" is ${id.length} characters. Camunda 7 and Operaton enforce a 64-character limit on several engine/history ID columns.`,
          fixAction: {
            label: 'Generate Short ID',
            kind: 'fixElementId',
            nodeId: targetId,
            processId: process.id,
          },
        });
      }
      const prevLabel = seenElIds.get(id);
      if (prevLabel) {
        diagnostics.push({
          id: `diag_bpmn_dup_id_${targetId}`,
          severity: 'error',
          scope: 'bpmn',
          targetId,
          processId: process.id,
          title: `Duplicate BPMN ID "${id}"`,
          message: `"${label}" shares the same XML ID "${id}" as "${prevLabel}". All BPMN element and flow IDs must be unique.`,
          fixAction: {
            label: 'Generate Unique ID',
            kind: 'fixElementId',
            nodeId: targetId,
            processId: process.id,
          },
        });
      } else {
        seenElIds.set(id, label);
      }
    };

    for (const node of process.nodes) {
      checkUniqueElementId(node.elementId, node.id, node.name || node.id);
    }
    for (const edge of process.edges) {
      checkUniqueElementId(edge.elementId, edge.id, edge.name || edge.elementId || 'Sequence Flow');
    }
  }

  const allVarsList = Array.from(varByPath.values());

  for (const node of process.nodes) {
    const incoming = incomingByNode.get(node.id) || [];
    const outgoing = outgoingByNode.get(node.id) || [];
    const isDataArtifact =
      node.type === 'dataObjectReference' || node.type === 'dataStoreReference';

    if (idPatternRegex && !idPatternRegex.test(node.elementId || '')) {
      diagnostics.push({
        id: `diag_bpmn_elid_pattern_${node.id}`,
        severity: 'error',
        scope: 'bpmn',
        targetId: node.id,
        processId: process.id,
        ruleId: 'enforceElementIdPattern',
        title: `Invalid Element ID "${node.elementId || '(empty)'}"`,
        message: `Element "${node.name || node.id}" ID must match ${rules.elementIdPattern}.`,
        fixAction: {
          label: 'Generate Valid ID',
          kind: 'fixElementId',
          nodeId: node.id,
          processId: process.id,
        },
      });
    }

    if (
      node.type !== 'startEvent' &&
      node.type !== 'boundaryEvent' &&
      !isDataArtifact &&
      incoming.length === 0
    ) {
      diagnostics.push({
        id: `diag_bpmn_orphan_${node.id}`,
        severity: 'warning',
        scope: 'bpmn',
        targetId: node.id,
        processId: process.id,
        title: `Unreachable node "${node.name || node.elementId}"`,
        message: `Element "${node.name || node.elementId}" has no incoming sequence flows.`,
      });
    }
    if (node.type !== 'endEvent' && !isDataArtifact && outgoing.length === 0) {
      diagnostics.push({
        id: `diag_bpmn_deadend_${node.id}`,
        severity: 'warning',
        scope: 'bpmn',
        targetId: node.id,
        processId: process.id,
        title: `Dead-end node "${node.name || node.elementId}"`,
        message: `Element "${node.name || node.elementId}" has no outgoing sequence flows.`,
      });
    }

    // Business Rule Task & Expression Task DMN bindings
    if (node.type === 'businessRuleTask' || node.type === 'expressionTask') {
      const linkedDecision = node.decisionRef
        ? decisionByKeyOrId.get(node.decisionRef)
        : undefined;
      if (!node.decisionRef || !linkedDecision) {
        const isExpr = node.type === 'expressionTask';
        diagnostics.push({
          id: `diag_bpmn_brt_ref_${node.id}`,
          severity: 'error',
          scope: 'bpmn',
          targetId: node.id,
          processId: process.id,
          title: `Missing DMN decisionRef on "${node.name}"`,
          message: isExpr
            ? 'Select or create a FEEL Expression for this Expression Task.'
            : 'Select or create a DMN Decision Table for this Business Rule Task.',
          fixAction: {
            label: isExpr ? 'Create FEEL Expression' : 'Create DMN Table',
            kind: 'createDecisionRef',
            nodeId: node.id,
            processId: process.id,
          },
        });
      } else {
        const expectedType: BpmnNode['type'] =
          linkedDecision.decisionKind === 'literalExpression'
            ? 'expressionTask'
            : 'businessRuleTask';
        if (node.type !== expectedType) {
          diagnostics.push({
            id: `diag_bpmn_brt_kind_${node.id}`,
            severity: 'error',
            scope: 'bpmn',
            targetId: node.id,
            processId: process.id,
            title: `Task type out of sync with "${linkedDecision.name}"`,
            message: `"${linkedDecision.name}" is defined on the DRD as a ${
              linkedDecision.decisionKind === 'literalExpression'
                ? 'FEEL Expression'
                : 'DMN Decision Table'
            }.`,
            fixAction: {
              label: 'Sync from DRD',
              kind: 'autoMapBpmn',
              nodeId: node.id,
            },
          });
        }

        if (!isFunctionalDesign) {
          const requiredInputs = getTransitiveDmnInputs(dmnModel, linkedDecision.id);
          const mappedSchemas = new Set(node.inputMappings.map((m) => m.schemaPath));
          const missingInputs = requiredInputs.filter((req) => !mappedSchemas.has(req.schemaPath));

          if (missingInputs.length > 0) {
            diagnostics.push({
              id: `diag_bpmn_brt_in_${node.id}`,
              severity: 'error',
              scope: 'bpmn',
              targetId: node.id,
              processId: process.id,
              title: `Missing DMN input mappings on "${node.name}"`,
              message: `Decision "${linkedDecision.name}" requires ${missingInputs.map((m) => m.schemaPath).join(', ')}.`,
              fixAction: {
                label: 'Sync from DMN',
                kind: 'autoMapBpmn',
                nodeId: node.id,
              },
            });
          }

          if (!node.resultVariable) {
            diagnostics.push({
              id: `diag_bpmn_brt_res_${node.id}`,
              severity: 'error',
              scope: 'bpmn',
              targetId: node.id,
              processId: process.id,
              title: `Missing resultVariable on "${node.name}"`,
              message: 'Specify resultVariable or sync outputs from the linked DMN decision.',
              fixAction: {
                label: 'Sync from DMN',
                kind: 'autoMapBpmn',
                nodeId: node.id,
              },
            });
          }
        }
      }

      if (
        !isFunctionalDesign &&
        ((node.decisionRefBinding === 'version' && !(node.decisionRefVersion || '').trim()) ||
          (node.decisionRefBinding === 'versionTag' && !(node.decisionRefVersionTag || '').trim()))
      ) {
        diagnostics.push({
          id: `diag_bpmn_brt_ver_${node.id}`,
          severity: 'error',
          scope: 'bpmn',
          targetId: node.id,
          processId: process.id,
          title: `Missing binding version on "${node.name}"`,
          message: `decisionRefBinding="${node.decisionRefBinding}" requires a target version value.`,
          fixAction: {
            label: 'Use Latest Binding',
            kind: 'resetBindingLatest',
            nodeId: node.id,
            processId: process.id,
          },
        });
      }
    }

    // Call Activity cross-process validation
    if (node.type === 'callActivity' && rules.requireCallActivityTargetExists) {
      const targetKey = (node.calledElement || '').trim();
      if (!targetKey) {
        diagnostics.push({
          id: `diag_bpmn_call_empty_${node.id}`,
          severity: 'error',
          scope: 'bpmn',
          targetId: node.id,
          processId: process.id,
          ruleId: 'requireCallActivityTargetExists',
          title: `Missing calledElement on "${node.name || node.elementId}"`,
          message: 'Specify the Process Key (calledElement) invoked by this Call Activity.',
        });
      } else if (!processByKey.has(targetKey)) {
        diagnostics.push({
          id: `diag_bpmn_call_missing_${node.id}`,
          severity: 'error',
          scope: 'bpmn',
          targetId: node.id,
          processId: process.id,
          ruleId: 'requireCallActivityTargetExists',
          title: `Unresolved Call Activity target "${targetKey}"`,
          message: `Call Activity "${node.name}" references process "${targetKey}", which is not loaded in this workspace.`,
          fixAction: {
            label: 'Create Target Process',
            kind: 'createCallActivityTarget',
            nodeId: node.id,
            processId: process.id,
            targetValue: targetKey,
          },
        });
      }
      if (
        !isFunctionalDesign &&
        ((node.calledElementBinding === 'version' && !(node.calledElementVersion || '').trim()) ||
          (node.calledElementBinding === 'versionTag' && !(node.calledElementVersionTag || '').trim()))
      ) {
        diagnostics.push({
          id: `diag_bpmn_call_ver_${node.id}`,
          severity: 'error',
          scope: 'bpmn',
          targetId: node.id,
          processId: process.id,
          title: `Missing calledElement version on "${node.name}"`,
          message: `calledElementBinding="${node.calledElementBinding}" requires a version number or tag.`,
          fixAction: {
            label: 'Use Latest Binding',
            kind: 'resetBindingLatest',
            nodeId: node.id,
            processId: process.id,
          },
        });
      }
    }

    // Service / Send Task implementation rule
    if (
      !isFunctionalDesign &&
      (node.type === 'serviceTask' || node.type === 'sendTask') &&
      rules.requireServiceImplementation
    ) {
      const hasImpl =
        Boolean((node.topic || '').trim()) ||
        Boolean((node.delegateExpression || '').trim()) ||
        Boolean((node.className || '').trim()) ||
        Boolean((node.expression || '').trim());
      if (!hasImpl) {
        diagnostics.push({
          id: `diag_bpmn_svc_impl_${node.id}`,
          severity: 'warning',
          scope: 'bpmn',
          targetId: node.id,
          processId: process.id,
          ruleId: 'requireServiceImplementation',
          title: `Missing implementation on "${node.name || node.elementId}"`,
          message: 'Set an External Topic, Delegate Expression, Java Class, or Expression.',
          fixAction: {
            label: 'Set External Topic',
            kind: 'setServiceTopic',
            nodeId: node.id,
            processId: process.id,
          },
        });
      }
    }

    // User Task assignee/candidate rule
    if (!isFunctionalDesign && node.type === 'userTask' && rules.requireUserTaskAssignment) {
      const hasOwner =
        Boolean((node.assignee || '').trim()) ||
        Boolean((node.candidateUsers || '').trim()) ||
        Boolean((node.candidateGroups || '').trim());
      if (!hasOwner) {
        diagnostics.push({
          id: `diag_bpmn_ut_owner_${node.id}`,
          severity: 'warning',
          scope: 'bpmn',
          targetId: node.id,
          processId: process.id,
          ruleId: 'requireUserTaskAssignment',
          title: `Unassigned User Task "${node.name || node.elementId}"`,
          message: 'Define an assignee, candidateUsers, or candidateGroups for production task routing.',
        });
      }
    }

    // Multi-Instance loop validation
    if (
      !isFunctionalDesign &&
      node.multiInstance &&
      node.multiInstance.mode !== 'none' &&
      rules.requireMultiInstanceConfig
    ) {
      const hasCollection = Boolean((node.multiInstance.collection || '').trim());
      const hasCard = Boolean((node.multiInstance.loopCardinality || '').trim());
      if (!hasCollection && !hasCard) {
        diagnostics.push({
          id: `diag_bpmn_mi_${node.id}`,
          severity: 'error',
          scope: 'bpmn',
          targetId: node.id,
          processId: process.id,
          ruleId: 'requireMultiInstanceConfig',
          title: `Incomplete Multi-Instance config on "${node.name}"`,
          message: 'Parallel/Sequential Multi-Instance activities require a collection or loopCardinality.',
        });
      }
    }

    // Validate custom task input/output mappings
    if (!isFunctionalDesign) {
      for (const m of [...node.inputMappings, ...node.outputMappings]) {
        if (!m.schemaPath || !varByPath.has(m.schemaPath)) {
          diagnostics.push({
            id: `diag_bpmn_map_${node.id}_${m.id}`,
            severity: 'error',
            scope: 'bpmn',
            targetId: node.id,
            processId: process.id,
            title: `Invalid variable mapping "${m.localName}" on "${node.name}"`,
            message: `Mapped schema path "${m.schemaPath || '(none)'}" does not exist in the variable schema.`,
          });
        }
      }
    }

    // Validate Exclusive & Inclusive Gateway branches
    if (
      (node.type === 'exclusiveGateway' || node.type === 'inclusiveGateway') &&
      outgoing.length > 1
    ) {
      const hasDefaultEdge = outgoing.some((e) => e.isDefault);
      const nonDefaultEdges = outgoing.filter((e) => !e.isDefault);
      for (const edge of nonDefaultEdges) {
        if (rules.requireGatewayBranchLabels && !(edge.name || '').trim()) {
          diagnostics.push({
            id: `diag_bpmn_gw_label_${edge.id}`,
            severity: 'warning',
            scope: 'bpmn',
            targetId: edge.id,
            processId: process.id,
            ruleId: 'requireGatewayBranchLabels',
            title: `Unlabeled branch on gateway "${node.name}"`,
            message: `Label outgoing flow "${edge.elementId}" to clarify decision branching.`,
          });
        }

        if (!isFunctionalDesign) {
          if (!edge.conditionExpression || !edge.conditionExpression.trim()) {
            diagnostics.push({
              id: `diag_bpmn_gw_cond_${edge.id}`,
              severity: 'error',
              scope: 'bpmn',
              targetId: edge.id,
              processId: process.id,
              title: `Missing JUEL condition on gateway "${node.name}"`,
              message: `Outgoing sequence flow "${edge.name || edge.elementId}" requires a JUEL condition or Default flag.`,
              fixAction: !hasDefaultEdge
                ? {
                    label: 'Mark as Default Flow',
                    kind: 'markGatewayDefaultFlow',
                    nodeId: edge.id,
                    processId: process.id,
                  }
                : undefined,
            });
          } else {
            const juelRes = validateJuelExpression(edge.conditionExpression, allVarsList, true);
            if (!juelRes.valid) {
              const normalizedJuel = normalizeBooleanKeywords(edge.conditionExpression);
              const normalizedValid =
                normalizedJuel !== edge.conditionExpression &&
                validateJuelExpression(normalizedJuel, allVarsList, true).valid;
              diagnostics.push({
                id: `diag_bpmn_juel_${edge.id}`,
                severity: 'error',
                scope: 'bpmn',
                targetId: edge.id,
                processId: process.id,
                title: `Invalid JUEL on "${edge.name || edge.elementId}"`,
                message: juelRes.errors[0],
                fixAction: normalizedValid
                  ? {
                      label: 'Fix Boolean Keywords',
                      kind: 'normalizeFlowJuel',
                      nodeId: edge.id,
                      processId: process.id,
                      targetValue: normalizedJuel,
                    }
                  : undefined,
              });
            }
          }
        }
      }
    }
  }
}

