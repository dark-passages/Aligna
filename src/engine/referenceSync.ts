import {
  DatabaseColumn,
  DatabaseColumnType,
  DatabaseSampleRow,
  DatabaseSource,
  DmnKnowledgeSource,
  DmnRequirementEdge,
  SchemaField,
  WorkspaceProject,
} from '../types/model';
import { ensureDmnDrds } from './dmnDefaults';
import { generatePrefixedId } from './idGenerator';
import {
  buildSampleRecordFromTable,
  coerceValueToType,
  deriveDatabaseTableData,
  humanizeVariableName,
  isGeneratedOutputObject,
  syncDecisionOutputObject,
  toLinkedOutputIdentifier,
} from './schemaSync';

export type ReferenceTargetKind =
  | 'variablePath'
  | 'decisionKey'
  | 'databaseTable'
  | 'databaseColumn'
  | 'bpmnElementId'
  | 'processKey';

export interface ReferenceMatch {
  id: string;
  scope: 'DRD' | 'DMN' | 'Expression' | 'BPMN' | 'Variables';
  label: string;
  detail: string;
}

function escapeRegex(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function containsToken(text: string | undefined, token: string): boolean {
  if (!text || !token) return false;
  const rx = new RegExp(`(?<![A-Za-z0-9_.])${escapeRegex(token)}(?![A-Za-z0-9_])`);
  return rx.test(text);
}

function replaceToken(text: string | undefined, oldToken: string, newToken: string): string {
  if (!text || !oldToken) return text || '';
  const rx = new RegExp(`(?<![A-Za-z0-9_.])${escapeRegex(oldToken)}(?![A-Za-z0-9_])`, 'g');
  return text.replace(rx, newToken);
}

function matchesPathOrChild(candidate: string | undefined, oldPath: string): boolean {
  if (!candidate || !oldPath) return false;
  return candidate === oldPath || candidate.startsWith(`${oldPath}.`);
}

function replacePathOrChild(candidate: string, oldPath: string, newPath: string): string {
  if (candidate === oldPath) return newPath;
  if (candidate.startsWith(`${oldPath}.`)) {
    return `${newPath}${candidate.slice(oldPath.length)}`;
  }
  return candidate;
}

function containsPathOrChildToken(text: string | undefined, oldPath: string): boolean {
  if (!text || !oldPath) return false;
  const rx = new RegExp(`(?<![A-Za-z0-9_.])${escapeRegex(oldPath)}(?:\\.[A-Za-z0-9_]+)*(?![A-Za-z0-9_])`);
  return rx.test(text);
}

function replacePathOrChildToken(text: string | undefined, oldPath: string, newPath: string): string {
  if (!text || !oldPath) return text || '';
  const rx = new RegExp(`(?<![A-Za-z0-9_.])${escapeRegex(oldPath)}(\\.[A-Za-z0-9_.]*)?(?![A-Za-z0-9_])`, 'g');
  return text.replace(rx, (_full, suffix = '') => `${newPath}${suffix}`);
}

export function findReferences(
  project: WorkspaceProject,
  kind: ReferenceTargetKind,
  oldValue: string
): ReferenceMatch[] {
  const clean = oldValue.trim();
  if (!clean) return [];
  const matches: ReferenceMatch[] = [];

  if (kind === 'variablePath' || kind === 'databaseTable' || kind === 'databaseColumn') {
    const matchPathFn =
      kind === 'databaseTable'
        ? (p: string | undefined) => Boolean(p && p.startsWith(`${clean}.`))
        : (p: string | undefined) => matchesPathOrChild(p, clean);

    const matchExprFn =
      kind === 'databaseTable'
        ? (expr: string | undefined) =>
            Boolean(expr && new RegExp(`(?<![A-Za-z0-9_.])${escapeRegex(clean)}\\.[A-Za-z0-9_]+`).test(expr))
        : (expr: string | undefined) => containsPathOrChildToken(expr, clean);

    // DRD Input Data
    for (const inpData of project.dmnModel.inputData) {
      if (inpData.variablePaths.some((p) => matchPathFn(p))) {
        matches.push({
          id: `drd_in_${inpData.id}`,
          scope: 'DRD',
          label: `Input Data "${inpData.name}"`,
          detail: 'Bound variable paths',
        });
      }
    }

    // DRD Knowledge Sources
    for (const ks of project.dmnModel.knowledgeSources) {
      if (ks.referencedPaths.some((p) => matchPathFn(p))) {
        matches.push({
          id: `drd_ks_${ks.id}`,
          scope: 'DRD',
          label: `Knowledge Source "${ks.name}"`,
          detail: 'Referenced parameters',
        });
      }
    }

    // DMN Tables & Expressions
    for (const dec of project.dmnModel.decisions) {
      const isExpr = dec.decisionKind === 'literalExpression';
      const scope = isExpr ? 'Expression' : 'DMN';
      if (dec.inputs.some((c) => matchPathFn(c.schemaPath))) {
        matches.push({
          id: `dmn_in_${dec.id}`,
          scope,
          label: `${isExpr ? 'Expression' : 'DMN'} "${dec.name}"`,
          detail: 'Input column binding',
        });
      }
      if (dec.outputs.some((c) => matchPathFn(c.schemaPath))) {
        matches.push({
          id: `dmn_out_${dec.id}`,
          scope,
          label: `${isExpr ? 'Expression' : 'DMN'} "${dec.name}"`,
          detail: 'Output column binding',
        });
      }
      if (isExpr && matchExprFn(dec.expressionText)) {
        matches.push({
          id: `dmn_expr_${dec.id}`,
          scope: 'Expression',
          label: `Expression "${dec.name}"`,
          detail: 'FEEL expression formula',
        });
      }
    }

    // BPMN Processes
    for (const proc of project.processes) {
      for (const node of proc.nodes) {
        const hasMap =
          node.inputMappings.some((m) => matchPathFn(m.schemaPath) || matchExprFn(m.expression)) ||
          node.outputMappings.some((m) => matchPathFn(m.schemaPath) || matchExprFn(m.expression)) ||
          (node.formFields || []).some((f) => matchPathFn(f.schemaPath)) ||
          matchPathFn(node.resultVariable);
        if (hasMap) {
          matches.push({
            id: `bpmn_node_${node.id}`,
            scope: 'BPMN',
            label: `Task "${node.name}"`,
            detail: `Process "${proc.name}" variable mapping`,
          });
        }
      }
      for (const edge of proc.edges) {
        if (matchExprFn(edge.conditionExpression)) {
          matches.push({
            id: `bpmn_edge_${edge.id}`,
            scope: 'BPMN',
            label: `Flow "${edge.name || edge.elementId}"`,
            detail: `JUEL condition: ${edge.conditionExpression}`,
          });
        }
      }
    }
  }

  if (kind === 'decisionKey') {
    for (const proc of project.processes) {
      for (const node of proc.nodes) {
        if (
          (node.type === 'businessRuleTask' || node.type === 'expressionTask') &&
          node.decisionRef === clean
        ) {
          matches.push({
            id: `bpmn_ref_${node.id}`,
            scope: 'BPMN',
            label: `Task "${node.name}"`,
            detail: `Linked decisionRef "${clean}" in "${proc.name}"`,
          });
        }
      }
    }
    const targetDec = project.dmnModel.decisions.find(
      (d) => d.decisionKey === clean || d.id === clean
    );
    const linkedOutputField =
      targetDec && targetDec.outputs.length > 1
        ? project.schema.fields.find(
            (f) =>
              f.sourceKind === 'dmnOutput' &&
              f.sourceRef === targetDec.id &&
              f.type === 'object' &&
              isGeneratedOutputObject(f)
          )
        : undefined;
    if (linkedOutputField) {
      const varRefs = findReferences(project, 'variablePath', linkedOutputField.name).filter(
        (m) => m.id !== `dmn_out_${targetDec?.id}`
      );
      matches.push(...varRefs);
    }
  }

  if (kind === 'processKey') {
    for (const proc of project.processes) {
      for (const node of proc.nodes) {
        if (node.type === 'callActivity' && node.calledElement === clean) {
          matches.push({
            id: `bpmn_call_${node.id}`,
            scope: 'BPMN',
            label: `Call Activity "${node.name}"`,
            detail: `Calls "${clean}" from process "${proc.name}"`,
          });
        }
      }
      for (const pool of proc.pools || []) {
        if (pool.processRef === clean) {
          matches.push({
            id: `bpmn_pool_${pool.id}`,
            scope: 'BPMN',
            label: `Pool "${pool.name}"`,
            detail: `Participant processRef "${clean}" in "${proc.name}"`,
          });
        }
      }
    }
  }

  if (kind === 'bpmnElementId') {
    for (const proc of project.processes) {
      for (const edge of proc.edges) {
        if (edge.conditionExpression && containsToken(edge.conditionExpression, clean)) {
          matches.push({
            id: `bpmn_el_${edge.id}`,
            scope: 'BPMN',
            label: `Flow "${edge.name || edge.elementId}"`,
            detail: edge.conditionExpression,
          });
        }
      }
    }
  }

  return matches;
}

export type VariableUsageRole =
  | 'creates'
  | 'updates'
  | 'output'
  | 'input'
  | 'condition'
  | 'drd';

export type UsageNavigationTarget =
  | { kind: 'decision'; decisionId: string }
  | {
      kind: 'drd';
      drdId?: string;
      nodeKind?: 'decision' | 'inputData' | 'knowledgeSource';
      nodeId?: string;
    }
  | { kind: 'process'; processId: string; subProcessId?: string; nodeId?: string };

export interface VariableUsageEntry {
  id: string;
  role: VariableUsageRole;
  roleLabel: string;
  objectKind: string;
  objectName: string;
  contextLabel?: string;
  detail: string;
  matchedPath: string;
  target: UsageNavigationTarget;
  priority: number;
}

export interface VariableUsageSummary {
  targetPath: string;
  writers: VariableUsageEntry[];
  readers: VariableUsageEntry[];
  primaryWriter?: VariableUsageEntry;
  totalUsages: number;
}

export function formatBpmnNodeTypeLabel(type: string): string {
  switch (type) {
    case 'startEvent':
      return 'Start Event';
    case 'intermediateCatchEvent':
      return 'Catch Event';
    case 'intermediateThrowEvent':
      return 'Throw Event';
    case 'boundaryEvent':
      return 'Boundary Event';
    case 'endEvent':
      return 'End Event';
    case 'userTask':
      return 'User Task';
    case 'serviceTask':
      return 'Service Task';
    case 'businessRuleTask':
      return 'Business Rule Task';
    case 'expressionTask':
      return 'Expression Task';
    case 'scriptTask':
      return 'Script Task';
    case 'sendTask':
      return 'Send Task';
    case 'receiveTask':
      return 'Receive Task';
    case 'manualTask':
      return 'Manual Task';
    case 'callActivity':
      return 'Call Activity';
    case 'subProcess':
      return 'Sub-Process';
    case 'exclusiveGateway':
      return 'Exclusive Gateway';
    case 'parallelGateway':
      return 'Parallel Gateway';
    case 'inclusiveGateway':
      return 'Inclusive Gateway';
    case 'eventBasedGateway':
      return 'Event-Based Gateway';
    case 'complexGateway':
      return 'Complex Gateway';
    case 'dataObjectReference':
      return 'Data Object';
    case 'dataStoreReference':
      return 'Data Store';
    default:
      return 'Task';
  }
}

export interface AnalyzeVariableUsagesOptions {
  mode?: 'variable' | 'databaseColumn' | 'databaseTable';
  dbSourceId?: string;
  includeChildPaths?: boolean;
}

export function analyzeVariableUsages(
  project: WorkspaceProject,
  targetPath: string,
  options: AnalyzeVariableUsagesOptions = {}
): VariableUsageSummary {
  const clean = targetPath.trim();
  if (!clean) {
    return { targetPath: '', writers: [], readers: [], totalUsages: 0 };
  }

  const mode = options.mode || 'variable';
  const includeChildPaths = options.includeChildPaths ?? true;
  const writers: VariableUsageEntry[] = [];
  const readers: VariableUsageEntry[] = [];

  const { drds, activeDrdId } = ensureDmnDrds(project.dmnModel);
  const defaultDrdId = activeDrdId || drds[0]?.id || 'drd_main';
  const drdNameById = new Map(drds.map((g) => [g.id, g.name]));

  // Also collect any schema variable aliases mapped explicitly to this DB column/table
  const aliasedDbPaths: string[] = [];
  if ((mode === 'databaseColumn' || mode === 'databaseTable') && options.dbSourceId) {
    const colLeaf = mode === 'databaseColumn' ? clean.split('.').slice(1).join('.') : '';
    const collectDbAliases = (fields: SchemaField[], prefix: string) => {
      for (const f of fields) {
        const fp = prefix ? `${prefix}.${f.name}` : f.name;
        if (f.sourceKind === 'database' && f.sourceRef === options.dbSourceId) {
          if (mode === 'databaseTable') {
            aliasedDbPaths.push(fp);
          } else if (colLeaf && (f.dbColumn || f.name) === colLeaf) {
            aliasedDbPaths.push(fp);
          }
        }
        if (f.children?.length) {
          collectDbAliases(f.children, fp);
        }
      }
    };
    collectDbAliases(project.schema.fields, '');
  }

  const matchSinglePath = (candidate: string | undefined, ref: string): boolean => {
    const c = candidate?.trim();
    if (!c || !ref) return false;
    if (mode === 'databaseTable' && ref === clean) {
      return c === clean || c.startsWith(`${clean}.`);
    }
    if (includeChildPaths) {
      return c === ref || c.startsWith(`${ref}.`);
    }
    return c === ref;
  };

  const matchPath = (candidate: string | undefined): boolean =>
    matchSinglePath(candidate, clean) ||
    aliasedDbPaths.some((alias) => matchSinglePath(candidate, alias));

  const matchExpr = (expr: string | undefined): boolean => {
    if (!expr) return false;
    if (mode === 'databaseTable') {
      const tblRx = new RegExp(
        `(?<![A-Za-z0-9_.])${escapeRegex(clean)}\\.[A-Za-z0-9_]+`
      );
      if (tblRx.test(expr)) return true;
    } else if (containsPathOrChildToken(expr, clean)) {
      return true;
    }
    return aliasedDbPaths.some((alias) => containsPathOrChildToken(expr, alias));
  };

  // 1. DMN Decision Tables & FEEL Expressions
  for (const dec of project.dmnModel.decisions) {
    const isExpr = dec.decisionKind === 'literalExpression';
    const objectKind = isExpr ? 'FEEL Expression' : 'DMN Table';
    const decName = dec.name || dec.decisionKey;
    const drdId = dec.drdId || defaultDrdId;
    const contextLabel = drdNameById.get(drdId) || project.dmnModel.name;

    const matchedOutputs = dec.outputs.filter((o) => matchPath(o.schemaPath));
    const matchesResultVar = matchPath(dec.resultVariable);
    if (matchedOutputs.length > 0 || matchesResultVar) {
      const outputLabels = matchedOutputs.map((o) => o.label || o.name || o.schemaPath);
      const detailParts: string[] = [];
      if (outputLabels.length > 0) {
        detailParts.push(`Outputs: ${outputLabels.join(', ')}`);
      }
      if (dec.resultVariable?.trim()) {
        detailParts.push(`Result var: ${dec.resultVariable.trim()}`);
      }
      writers.push({
        id: `dmn_out_${dec.id}`,
        role: 'output',
        roleLabel: isExpr ? 'Computes FEEL Output' : 'Produces DMN Output',
        objectKind,
        objectName: decName,
        contextLabel,
        detail: detailParts.join(' · ') || 'Produces decision output',
        matchedPath: matchedOutputs[0]?.schemaPath || dec.resultVariable || clean,
        target: { kind: 'decision', decisionId: dec.id },
        priority: 2,
      });
    }

    const matchedInputs = dec.inputs.filter((inp) =>
      inp.inputMode === 'expression'
        ? matchExpr(inp.inputExpression)
        : matchPath(inp.schemaPath)
    );
    const exprTextMatches = isExpr && matchExpr(dec.expressionText);
    if (matchedInputs.length > 0 || exprTextMatches) {
      const colNames = matchedInputs.map((i) => i.label || i.inputVariable || i.schemaPath);
      const detailParts: string[] = [];
      if (colNames.length > 0) {
        detailParts.push(
          `${colNames.length === 1 ? 'Input column' : 'Input columns'}: ${colNames.join(', ')}`
        );
      }
      if (exprTextMatches && dec.expressionText) {
        detailParts.push(`FEEL: ${dec.expressionText.trim()}`);
      }
      readers.push({
        id: `dmn_in_${dec.id}`,
        role: 'input',
        roleLabel: isExpr ? 'FEEL Expression Input' : 'DMN Input Column',
        objectKind,
        objectName: decName,
        contextLabel,
        detail: detailParts.join(' · '),
        matchedPath: matchedInputs[0]?.schemaPath || clean,
        target: { kind: 'decision', decisionId: dec.id },
        priority: 10,
      });
    }
  }

  // 2. DRD Input Data & Knowledge Sources
  for (const inpData of project.dmnModel.inputData) {
    const matched = inpData.variablePaths.filter((p) => matchPath(p));
    if (matched.length > 0) {
      const drdId = inpData.drdId || defaultDrdId;
      readers.push({
        id: `drd_in_${inpData.id}`,
        role: 'drd',
        roleLabel: 'DRD Input Data',
        objectKind: 'DRD Input Data',
        objectName: inpData.name || inpData.key,
        contextLabel: drdNameById.get(drdId) || project.dmnModel.name,
        detail: `Supplies paths: ${matched.join(', ')}`,
        matchedPath: matched[0],
        target: {
          kind: 'drd',
          drdId,
          nodeKind: 'inputData',
          nodeId: inpData.id,
        },
        priority: 20,
      });
    }
  }

  for (const ks of project.dmnModel.knowledgeSources) {
    const matched = ks.referencedPaths.filter((p) => matchPath(p));
    const dbMatch =
      (mode === 'databaseTable' || mode === 'databaseColumn') &&
      options.dbSourceId &&
      ks.sourceType === 'database' &&
      ks.databaseSourceId === options.dbSourceId &&
      (mode === 'databaseTable' || matched.length > 0 || ks.referencedPaths.length === 0);

    if (matched.length > 0 || dbMatch) {
      const drdId = ks.drdId || defaultDrdId;
      readers.push({
        id: `drd_ks_${ks.id}`,
        role: 'drd',
        roleLabel:
          ks.sourceType === 'database' ? 'DRD Database Source' : 'DRD Knowledge Source',
        objectKind: 'DRD Knowledge Source',
        objectName: ks.name || ks.key,
        contextLabel: drdNameById.get(drdId) || project.dmnModel.name,
        detail:
          matched.length > 0
            ? `Referenced columns/paths: ${matched.join(', ')}`
            : `Bound to database source`,
        matchedPath: matched[0] || clean,
        target: {
          kind: 'drd',
          drdId,
          nodeKind: 'knowledgeSource',
          nodeId: ks.id,
        },
        priority: 21,
      });
    }
  }

  // 3. BPMN Processes (Nodes & Sequence Flows)
  for (const proc of project.processes) {
    const procLabel = proc.name || proc.processKey;

    for (const node of proc.nodes) {
      const nodeKind = formatBpmnNodeTypeLabel(node.type);
      const nodeName = node.name || node.elementId;
      const subProcessId =
        node.parentSubProcessId || (node.type === 'subProcess' ? node.id : undefined);
      const nodeTarget: UsageNavigationTarget = {
        kind: 'process',
        processId: proc.id,
        subProcessId,
        nodeId: node.id,
      };

      // Writer checks on this node
      const matchedFormFields = (node.formFields || []).filter((ff) =>
        matchPath(ff.schemaPath)
      );
      const matchedOutputMaps = node.outputMappings.filter((m) =>
        matchPath(m.schemaPath)
      );
      const matchesResultVar = matchPath(node.resultVariable);

      if (matchedFormFields.length > 0 || matchedOutputMaps.length > 0 || matchesResultVar) {
        const mechanisms: string[] = [];
        const details: string[] = [];
        let role: VariableUsageRole = 'updates';
        let roleLabel = 'Updates Value';
        let priority = 5;

        if (matchedFormFields.length > 0) {
          const isStart = node.type === 'startEvent';
          role = isStart ? 'creates' : 'updates';
          mechanisms.push(isStart ? 'Start Form' : 'Form Field');
          details.push(
            `Form: ${matchedFormFields
              .map((ff) => `${ff.label || ff.schemaPath} (${ff.schemaPath})`)
              .join(', ')}`
          );
          priority = isStart ? 1 : 3;
        }
        if (matchesResultVar) {
          if (node.type === 'businessRuleTask' || node.type === 'expressionTask') {
            mechanisms.push('Decision Result');
            if (matchedFormFields.length === 0) {
              role = 'output';
              priority = 4;
            }
          } else {
            mechanisms.push('Result Variable');
            if (matchedFormFields.length === 0) priority = 4;
          }
          details.push(`resultVariable: ${node.resultVariable}`);
        }
        if (matchedOutputMaps.length > 0) {
          mechanisms.push('Output Mapping');
          details.push(
            `Output ${matchedOutputMaps.length === 1 ? 'mapping' : 'mappings'}: ${matchedOutputMaps
              .map((m) => `${m.schemaPath} ← ${m.localName || m.expression}`)
              .join(', ')}`
          );
          if (matchedFormFields.length === 0 && !matchesResultVar) {
            role = node.type === 'startEvent' ? 'creates' : 'updates';
            priority = node.type === 'startEvent' ? 1 : 4;
          }
        }

        if (mechanisms.length === 1) {
          if (mechanisms[0] === 'Start Form') roleLabel = 'Creates (Start Form)';
          else if (mechanisms[0] === 'Form Field') roleLabel = 'Creates / Updates (Form)';
          else if (mechanisms[0] === 'Decision Result') roleLabel = 'Writes Decision Result';
          else if (mechanisms[0] === 'Result Variable') roleLabel = 'Writes Result Variable';
          else roleLabel = 'Updates (Output Mapping)';
        } else {
          roleLabel = `Writes (${mechanisms.join(' + ')})`;
        }

        const firstMatchedPath =
          matchedFormFields[0]?.schemaPath ||
          matchedOutputMaps[0]?.schemaPath ||
          node.resultVariable ||
          clean;

        writers.push({
          id: `bpmn_write_${proc.id}_${node.id}`,
          role,
          roleLabel,
          objectKind: nodeKind,
          objectName: nodeName,
          contextLabel: procLabel,
          detail: details.join(' · '),
          matchedPath: firstMatchedPath,
          target: nodeTarget,
          priority,
        });
      }

      // Reader checks on this node
      const matchedInputMaps = node.inputMappings.filter(
        (m) => matchPath(m.schemaPath) || matchExpr(m.expression)
      );
      const matchedOutExprOnly = node.outputMappings.filter(
        (m) => !matchPath(m.schemaPath) && matchExpr(m.expression)
      );
      const scriptMatch = matchExpr(node.script);
      const implExprMatch = matchExpr(node.expression) || matchExpr(node.delegateExpression);
      const miMatch =
        matchPath(node.multiInstance?.collection) ||
        matchExpr(node.multiInstance?.collection) ||
        matchExpr(node.multiInstance?.completionCondition);

      if (
        matchedInputMaps.length > 0 ||
        matchedOutExprOnly.length > 0 ||
        scriptMatch ||
        implExprMatch ||
        miMatch
      ) {
        const readDetails: string[] = [];
        if (matchedInputMaps.length > 0) {
          readDetails.push(
            `Input ${matchedInputMaps.length === 1 ? 'mapping' : 'mappings'}: ${matchedInputMaps
              .map((m) => `${m.localName || m.schemaPath} (${m.schemaPath || m.expression})`)
              .join(', ')}`
          );
        }
        if (matchedOutExprOnly.length > 0) {
          readDetails.push(
            `Output expr: ${matchedOutExprOnly.map((m) => m.expression).join(', ')}`
          );
        }
        if (scriptMatch) readDetails.push('Referenced in task script');
        if (implExprMatch) readDetails.push('Referenced in task expression');
        if (miMatch) readDetails.push('Multi-instance loop collection/condition');

        readers.push({
          id: `bpmn_read_${proc.id}_${node.id}`,
          role: 'input',
          roleLabel:
            matchedInputMaps.length > 0 ? 'Input Mapping' : 'Task Expression Input',
          objectKind: nodeKind,
          objectName: nodeName,
          contextLabel: procLabel,
          detail: readDetails.join(' · '),
          matchedPath: matchedInputMaps[0]?.schemaPath || clean,
          target: nodeTarget,
          priority: 12,
        });
      }
    }

    for (const edge of proc.edges) {
      if (edge.conditionExpression && matchExpr(edge.conditionExpression)) {
        const sourceNode = proc.nodes.find((n) => n.id === edge.sourceId);
        readers.push({
          id: `bpmn_edge_${proc.id}_${edge.id}`,
          role: 'condition',
          roleLabel: 'Flow Condition',
          objectKind: 'Sequence Flow',
          objectName: edge.name || edge.elementId,
          contextLabel: sourceNode
            ? `${procLabel} · from "${sourceNode.name}"`
            : procLabel,
          detail: `Condition: ${edge.conditionExpression}`,
          matchedPath: clean,
          target: {
            kind: 'process',
            processId: proc.id,
            subProcessId: sourceNode?.parentSubProcessId,
            nodeId: edge.id,
          },
          priority: 15,
        });
      }
    }
  }

  writers.sort((a, b) => a.priority - b.priority);
  readers.sort((a, b) => a.priority - b.priority);

  return {
    targetPath: clean,
    writers,
    readers,
    primaryWriter: writers[0],
    totalUsages: writers.length + readers.length,
  };
}

export function replaceReferences(
  project: WorkspaceProject,
  kind: ReferenceTargetKind,
  oldValue: string,
  newValue: string
): WorkspaceProject {
  const cleanOld = oldValue.trim();
  const cleanNew = newValue.trim();
  if (!cleanOld || !cleanNew || cleanOld === cleanNew) return project;

  if (kind === 'variablePath' || kind === 'databaseTable' || kind === 'databaseColumn') {
    const replacePath = (p: string): string => {
      if (kind === 'databaseTable') {
        return p.startsWith(`${cleanOld}.`)
          ? `${cleanNew}${p.slice(cleanOld.length)}`
          : p;
      }
      return replacePathOrChild(p, cleanOld, cleanNew);
    };

    const replaceExpr = (expr: string | undefined): string | undefined => {
      if (!expr) return expr;
      if (kind === 'databaseTable') {
        const rx = new RegExp(
          `(?<![A-Za-z0-9_.])${escapeRegex(cleanOld)}(\\.[A-Za-z0-9_]+)`,
          'g'
        );
        return expr.replace(rx, `${cleanNew}$1`);
      }
      return replacePathOrChildToken(expr, cleanOld, cleanNew);
    };

    const nextNewLeaf = cleanNew.split('.').pop() || cleanNew;
    const oldLeaf = cleanOld.split('.').pop() || cleanOld;

    const updateSchemaDbRefs = (fields: SchemaField[]): SchemaField[] =>
      fields.map((f) => ({
        ...f,
        dbColumn:
          kind === 'databaseColumn' && f.dbColumn === oldLeaf ? nextNewLeaf : f.dbColumn,
        children: f.children ? updateSchemaDbRefs(f.children) : undefined,
      }));

    return {
      ...project,
      schema: {
        ...project.schema,
        fields: updateSchemaDbRefs(project.schema.fields),
      },
      dmnModel: {
        ...project.dmnModel,
        inputData: project.dmnModel.inputData.map((inp) => ({
          ...inp,
          variablePaths: inp.variablePaths.map(replacePath),
        })),
        knowledgeSources: project.dmnModel.knowledgeSources.map((ks) => ({
          ...ks,
          referencedPaths: ks.referencedPaths.map(replacePath),
        })),
        decisions: project.dmnModel.decisions.map((dec) => ({
          ...dec,
          resultVariable: dec.resultVariable
            ? replacePath(dec.resultVariable)
            : dec.resultVariable,
          expressionText:
            dec.decisionKind === 'literalExpression'
              ? replaceExpr(dec.expressionText)
              : dec.expressionText,
          inputs: dec.inputs.map((inp) => {
            const nextSchemaPath = replacePath(inp.schemaPath);
            return {
              ...inp,
              schemaPath: nextSchemaPath,
              inputVariable:
                inp.schemaPath === cleanOld && inp.inputVariable === oldLeaf
                  ? nextNewLeaf
                  : inp.inputVariable,
            };
          }),
          outputs: dec.outputs.map((out) => {
            const nextSchemaPath = replacePath(out.schemaPath);
            return {
              ...out,
              schemaPath: nextSchemaPath,
              name:
                out.schemaPath === cleanOld && out.name === oldLeaf
                  ? nextNewLeaf
                  : out.name,
            };
          }),
        })),
      },
      processes: project.processes.map((proc) => ({
        ...proc,
        nodes: proc.nodes.map((node) => ({
          ...node,
          resultVariable: node.resultVariable
            ? replacePath(node.resultVariable)
            : node.resultVariable,
          formFields: node.formFields?.map((ff) => ({
            ...ff,
            schemaPath: replacePath(ff.schemaPath),
          })),
          inputMappings: node.inputMappings.map((m) => ({
            ...m,
            schemaPath: replacePath(m.schemaPath),
            expression: replaceExpr(m.expression) || m.expression,
            localName:
              m.schemaPath === cleanOld && m.localName === oldLeaf
                ? nextNewLeaf
                : m.localName,
          })),
          outputMappings: node.outputMappings.map((m) => ({
            ...m,
            schemaPath: replacePath(m.schemaPath),
            expression: replaceExpr(m.expression) || m.expression,
            localName:
              m.schemaPath === cleanOld && m.localName === oldLeaf
                ? nextNewLeaf
                : m.localName,
          })),
        })),
        edges: proc.edges.map((edge) => ({
          ...edge,
          conditionExpression: edge.conditionExpression
            ? replaceExpr(edge.conditionExpression)
            : edge.conditionExpression,
        })),
      })),
    };
  }

  if (kind === 'decisionKey') {
    const renamedDec = project.dmnModel.decisions.find(
      (d) => d.decisionKey === cleanNew || d.decisionKey === cleanOld
    );
    const linkedOutputField =
      renamedDec && renamedDec.outputs.length > 1
        ? project.schema.fields.find(
            (f) =>
              f.sourceKind === 'dmnOutput' &&
              f.sourceRef === renamedDec.id &&
              f.type === 'object' &&
              isGeneratedOutputObject(f)
          )
        : undefined;
    const sanitizedNewKey = linkedOutputField
      ? toLinkedOutputIdentifier(
          cleanNew,
          project.schema.fields
            .filter((f) => f.id !== linkedOutputField.id)
            .map((f) => f.name),
          linkedOutputField.name
        )
      : cleanNew.replace(/[^a-zA-Z0-9_]/g, '_');

    let nextProject: WorkspaceProject = {
      ...project,
      processes: project.processes.map((proc) => ({
        ...proc,
        nodes: proc.nodes.map((node) =>
          (node.type === 'businessRuleTask' || node.type === 'expressionTask') &&
          node.decisionRef === cleanOld
            ? {
                ...node,
                decisionRef: cleanNew,
              }
            : node
        ),
      })),
    };

    if (
      linkedOutputField &&
      sanitizedNewKey &&
      linkedOutputField.name !== sanitizedNewKey
    ) {
      const oldVarName = linkedOutputField.name;
      nextProject = {
        ...nextProject,
        schema: {
          ...nextProject.schema,
          fields: nextProject.schema.fields.map((f) =>
            f.id === linkedOutputField.id ? { ...f, name: sanitizedNewKey } : f
          ),
        },
      };
      nextProject = replaceReferences(nextProject, 'variablePath', oldVarName, sanitizedNewKey);
    }

    return nextProject;
  }

  if (kind === 'processKey') {
    return {
      ...project,
      processes: project.processes.map((proc) => ({
        ...proc,
        nodes: proc.nodes.map((node) =>
          node.type === 'callActivity' && node.calledElement === cleanOld
            ? {
                ...node,
                calledElement: cleanNew,
              }
            : node
        ),
        pools: proc.pools?.map((pool) =>
          pool.processRef === cleanOld
            ? {
                ...pool,
                processRef: cleanNew,
              }
            : pool
        ),
      })),
    };
  }

  if (kind === 'bpmnElementId') {
    return {
      ...project,
      processes: project.processes.map((proc) => ({
        ...proc,
        edges: proc.edges.map((edge) =>
          edge.conditionExpression && containsToken(edge.conditionExpression, cleanOld)
            ? {
                ...edge,
                conditionExpression: replaceToken(
                  edge.conditionExpression,
                  cleanOld,
                  cleanNew
                ),
              }
            : edge
        ),
      })),
    };
  }

  return project;
}

export function syncLinkedDecisionName(
  project: WorkspaceProject,
  decisionIdOrKey: string,
  newName: string
): WorkspaceProject {
  const target = project.dmnModel.decisions.find(
    (d) => d.id === decisionIdOrKey || d.decisionKey === decisionIdOrKey
  );
  if (!target) return project;

  const oldTargetName = target.name.trim();
  return {
    ...project,
    dmnModel: {
      ...project.dmnModel,
      decisions: project.dmnModel.decisions.map((d) =>
        d.id === target.id
          ? {
              ...d,
              name: newName,
              outputs:
                d.outputs.length === 1
                  ? d.outputs.map((out) =>
                      !out.label?.trim() ||
                      out.label.trim() === 'Result' ||
                      /^Output\s*\d+$/i.test(out.label.trim()) ||
                      out.label.trim() === oldTargetName
                        ? { ...out, label: newName }
                        : out
                    )
                  : d.outputs,
            }
          : d
      ),
    },
    processes: project.processes.map((proc) => ({
      ...proc,
      nodes: proc.nodes.map((node) =>
        (node.type === 'businessRuleTask' || node.type === 'expressionTask') &&
        (node.decisionRef === target.decisionKey || node.decisionRef === target.id)
          ? { ...node, name: newName }
          : node
      ),
    })),
    schema: {
      ...project.schema,
      fields: project.schema.fields.map((f) => {
        if (f.sourceKind !== 'dmnOutput' || f.sourceRef !== target.id) return f;
        if (f.type === 'object') {
          return { ...f, friendlyName: newName };
        }
        if (
          f.generatedOutput &&
          (!f.friendlyName?.trim() || f.friendlyName.trim() === oldTargetName)
        ) {
          return { ...f, friendlyName: newName };
        }
        return f;
      }),
    },
  };
}

export function syncLinkedProcessName(
  project: WorkspaceProject,
  processIdOrKey: string,
  newName: string
): WorkspaceProject {
  const target = project.processes.find(
    (p) => p.id === processIdOrKey || p.processKey === processIdOrKey
  );
  if (!target) return project;

  return {
    ...project,
    processes: project.processes.map((proc) => ({
      ...proc,
      ...(proc.id === target.id ? { name: newName } : {}),
      nodes: proc.nodes.map((node) =>
        node.type === 'callActivity' && node.calledElement === target.processKey
          ? { ...node, name: newName }
          : node
      ),
    })),
  };
}

export function syncLinkedVariableFriendlyName(
  project: WorkspaceProject,
  schemaPath: string,
  newFriendlyName: string
): WorkspaceProject {
  const updateField = (fields: SchemaField[], parts: string[]): SchemaField[] => {
    if (parts.length === 0) return fields;
    return fields.map((f) => {
      if (f.name !== parts[0]) return f;
      if (parts.length === 1) {
        return { ...f, friendlyName: newFriendlyName };
      }
      return { ...f, children: updateField(f.children || [], parts.slice(1)) };
    });
  };
  const cleanPath = schemaPath.trim();
  const nextLabel = newFriendlyName.trim();
  return {
    ...project,
    schema: {
      ...project.schema,
      fields: updateField(project.schema.fields, cleanPath.split('.').filter(Boolean)),
    },
    dmnModel: {
      ...project.dmnModel,
      decisions: project.dmnModel.decisions.map((dec) => ({
        ...dec,
        inputs: dec.inputs.map((inp) =>
          inp.inputMode !== 'expression' && inp.schemaPath === cleanPath
            ? {
                ...inp,
                label: nextLabel || inp.inputVariable || inp.schemaPath.split('.').pop() || inp.schemaPath,
              }
            : inp
        ),
        outputs: dec.outputs.map((out) =>
          out.schemaPath === cleanPath
            ? {
                ...out,
                label: nextLabel || out.name || out.schemaPath.split('.').pop() || out.schemaPath,
              }
            : out
        ),
      })),
    },
  };
}

/**
 * Collapses any legacy generated object container in ProcessSchema for a DMN
 * that only has 1 output variable into a direct scalar result variable and remaps
 * any references to the legacy child path.
 */
export function normalizeSingleOutputDmnSchemas(
  project: WorkspaceProject
): WorkspaceProject {
  let nextProject = project;
  let changed = false;

  for (const dec of project.dmnModel.decisions) {
    if (dec.outputs.length > 1) continue;
    const legacyObj = nextProject.schema.fields.find(
      (f) =>
        f.sourceKind === 'dmnOutput' &&
        f.sourceRef === dec.id &&
        f.type === 'object' &&
        isGeneratedOutputObject(f)
    );
    if (!legacyObj) continue;

    const oldChildPaths = Array.from(
      new Set([
        ...(legacyObj.children || []).map((c) => `${legacyObj.name}.${c.name}`),
        ...(dec.outputs[0]?.schemaPath &&
        dec.outputs[0].schemaPath.startsWith(`${legacyObj.name}.`)
          ? [dec.outputs[0].schemaPath]
          : []),
      ])
    );

    const currentDec =
      nextProject.dmnModel.decisions.find((d) => d.id === dec.id) || dec;
    const { schema: nextSchema, decision: syncedDec } = syncDecisionOutputObject(
      nextProject.schema,
      currentDec
    );

    changed = true;
    nextProject = {
      ...nextProject,
      schema: nextSchema,
      dmnModel: {
        ...nextProject.dmnModel,
        decisions: nextProject.dmnModel.decisions.map((d) =>
          d.id === dec.id ? syncedDec : d
        ),
      },
    };

    const newPath = syncedDec.outputs[0]?.schemaPath;
    if (newPath) {
      for (const oldPath of oldChildPaths) {
        if (oldPath && oldPath !== newPath) {
          nextProject = replaceReferences(nextProject, 'variablePath', oldPath, newPath);
        }
      }
    }
  }

  return changed ? nextProject : project;
}

export interface ConvertToDatabaseTablesResult {
  project: WorkspaceProject;
  targetPath: string;
  createdTables: DatabaseSource[];
  updatedTables: DatabaseSource[];
  updatedRefCount: number;
}

/**
 * Converts a nested object/array SchemaField subtree (e.g. "zaak.aanvraag.persoon.adreshouding.huisvesting")
 * OR maps a nested leaf SchemaField (e.g. "zaak.aanvraag.persoon.adreshouding.huisvesting.Begindatum")
 * into linked DatabaseSource tables—reusing and adding columns to any already-existing matching tables
 * instead of duplicating the table hierarchy—then removes converted empty nodes from schema.fields,
 * rewrites all variable/expression references across DMN & BPMN, and updates DRD nodes.
 */
export function convertObjectSubtreeToDatabaseTables(
  project: WorkspaceProject,
  targetFieldId: string
): ConvertToDatabaseTablesResult | null {
  const isContainerNode = (f: SchemaField): boolean =>
    f.type === 'object' ||
    (f.type === 'array' &&
      (f.itemType === 'object' || Boolean(f.children && f.children.length > 0)));

  const findTarget = (
    fields: SchemaField[],
    prefix: string,
    ancestors: SchemaField[]
  ): { field: SchemaField; path: string; ancestors: SchemaField[] } | null => {
    for (const f of fields) {
      const path = prefix ? `${prefix}.${f.name.trim()}` : f.name.trim();
      if (f.id === targetFieldId) return { field: f, path, ancestors };
      if (f.children && f.children.length > 0) {
        const hit = findTarget(f.children, path, [...ancestors, f]);
        if (hit) return hit;
      }
    }
    return null;
  };

  const found = findTarget(project.schema.fields, '', []);
  if (!found) return null;

  const { field: targetField, path: targetPath, ancestors } = found;
  const isLeafTarget = !isContainerNode(targetField);

  if (
    isGeneratedOutputObject(targetField) ||
    ancestors.some((a) => isGeneratedOutputObject(a)) ||
    (isLeafTarget && ancestors.length === 0)
  ) {
    return null;
  }

  const makeDbId = (prefix: string) =>
    `${prefix}_${Math.random().toString(36).slice(2, 9)}`;

  const workingDbs: DatabaseSource[] = project.databaseSources.map((db) => ({
    ...db,
    columns: db.columns ? db.columns.map((c) => ({ ...c })) : [],
    rows: db.rows
      ? db.rows.map((r) => ({ ...r, values: { ...r.values } }))
      : [],
    sampleRecord: { ...(db.sampleRecord || {}) },
  }));

  const createdDbIds = new Set<string>();
  const updatedDbIds = new Set<string>();
  const usedTableNamesLower = new Set(
    workingDbs.map((db) => db.tableName.trim().toLowerCase()).filter(Boolean)
  );

  const pickUniqueTableName = (rawName: string, parentTableName?: string): string => {
    const clean =
      rawName.trim().replace(/[^a-zA-Z0-9_]/g, '_') || 'lookup_table';
    if (!usedTableNamesLower.has(clean.toLowerCase())) {
      usedTableNamesLower.add(clean.toLowerCase());
      return clean;
    }
    if (parentTableName) {
      const withParent = `${parentTableName}_${clean}`;
      if (!usedTableNamesLower.has(withParent.toLowerCase())) {
        usedTableNamesLower.add(withParent.toLowerCase());
        return withParent;
      }
    }
    let idx = 2;
    while (usedTableNamesLower.has(`${clean}_${idx}`.toLowerCase())) idx++;
    const unique = `${clean}_${idx}`;
    usedTableNamesLower.add(unique.toLowerCase());
    return unique;
  };

  const getParentFkTableLower = (db: DatabaseSource): string | undefined => {
    const descMatch = db.description?.match(/Linked from\s+([A-Za-z0-9_]+)/i);
    if (descMatch?.[1]) return descMatch[1].toLowerCase();
    const { columns } = deriveDatabaseTableData(db);
    const fkCol = columns.find((c) => c.name.trim().toLowerCase().endsWith('_id'));
    if (fkCol) return fkCol.name.trim().slice(0, -3).toLowerCase();
    return undefined;
  };

  const findMatchingExistingDb = (
    rawName: string,
    parentDb?: DatabaseSource
  ): DatabaseSource | undefined => {
    const clean =
      rawName.trim().replace(/[^a-zA-Z0-9_]/g, '_') || 'lookup_table';
    const cleanLower = clean.toLowerCase();

    if (parentDb) {
      const qualifiedLower = `${parentDb.tableName}_${clean}`.toLowerCase();
      const qualifiedMatch = workingDbs.find(
        (d) => d.tableName.trim().toLowerCase() === qualifiedLower
      );
      if (qualifiedMatch) return qualifiedMatch;
    }

    const directMatch = workingDbs.find(
      (d) => d.tableName.trim().toLowerCase() === cleanLower
    );
    if (!directMatch) return undefined;

    if (!parentDb) return directMatch;

    const existingParentLower = getParentFkTableLower(directMatch);
    const parentLower = parentDb.tableName.trim().toLowerCase();
    if (!existingParentLower || existingParentLower === parentLower) {
      return directMatch;
    }
    return undefined;
  };

  const markDbUpdated = (db: DatabaseSource) => {
    if (!createdDbIds.has(db.id)) {
      updatedDbIds.add(db.id);
    }
  };

  const replaceWorkingDb = (nextDb: DatabaseSource) => {
    const idx = workingDbs.findIndex((d) => d.id === nextDb.id);
    if (idx >= 0) {
      workingDbs[idx] = nextDb;
    }
  };

  const upsertColumnIntoDb = (
    db: DatabaseSource,
    spec: {
      name: string;
      friendlyName?: string;
      type: DatabaseColumnType;
      sampleValue?: string | number | boolean;
    },
    preserveSampleOnExisting = true
  ): { nextDb: DatabaseSource; resolvedColName: string } => {
    const cleanName = spec.name.trim();
    const { columns, rows } = deriveDatabaseTableData(db);
    const emptyColIds = new Set(
      columns.filter((c) => !c.name.trim()).map((c) => c.id)
    );
    const nextCols = columns
      .filter((c) => c.name.trim().length > 0)
      .map((c) => ({ ...c }));
    const nextRows: DatabaseSampleRow[] =
      rows.length > 0
        ? rows.map((r) => {
            const values = { ...r.values };
            for (const eid of emptyColIds) {
              delete values[eid];
            }
            return { ...r, values };
          })
        : [{ id: makeDbId('dbr'), values: {} }];

    const existingIdx = nextCols.findIndex(
      (c) => c.name.trim().toLowerCase() === cleanName.toLowerCase()
    );

    if (existingIdx >= 0) {
      const existingCol = nextCols[existingIdx];
      let changed = emptyColIds.size > 0;
      if (!existingCol.friendlyName?.trim() && spec.friendlyName?.trim()) {
        existingCol.friendlyName = spec.friendlyName.trim();
        changed = true;
      }
      if (
        !preserveSampleOnExisting &&
        existingCol.sampleValue === undefined &&
        spec.sampleValue !== undefined
      ) {
        existingCol.sampleValue = spec.sampleValue;
        nextRows.forEach((r) => {
          if (r.values[existingCol.id] === undefined || r.values[existingCol.id] === '') {
            r.values[existingCol.id] = spec.sampleValue!;
          }
        });
        changed = true;
      }
      if (!changed) {
        return { nextDb: db, resolvedColName: existingCol.name.trim() };
      }
      const updatedDb: DatabaseSource = {
        ...db,
        columns: nextCols,
        rows: nextRows,
        sampleRecord: buildSampleRecordFromTable(nextCols, nextRows),
      };
      replaceWorkingDb(updatedDb);
      markDbUpdated(updatedDb);
      return { nextDb: updatedDb, resolvedColName: existingCol.name.trim() };
    }

    const newCol: DatabaseColumn = {
      id: makeDbId('dbc'),
      name: cleanName,
      friendlyName: spec.friendlyName?.trim() || humanizeVariableName(cleanName),
      type: spec.type,
      ...(spec.sampleValue !== undefined ? { sampleValue: spec.sampleValue } : {}),
    };
    nextCols.push(newCol);
    for (const r of nextRows) {
      r.values[newCol.id] = spec.sampleValue !== undefined ? spec.sampleValue : '';
    }

    const updatedDb: DatabaseSource = {
      ...db,
      columns: nextCols,
      rows: nextRows,
      sampleRecord: buildSampleRecordFromTable(nextCols, nextRows),
    };
    replaceWorkingDb(updatedDb);
    markDbUpdated(updatedDb);
    return { nextDb: updatedDb, resolvedColName: cleanName };
  };

  const ensureParentChildLinks = (
    parentDb: DatabaseSource,
    childDb: DatabaseSource
  ): DatabaseSource => {
    let nextChild = childDb;
    const fkName = `${parentDb.tableName}_id`;
    const fkRes = upsertColumnIntoDb(nextChild, {
      name: fkName,
      friendlyName: `${parentDb.name} ID`,
      type: 'string',
      sampleValue: '1',
    });
    nextChild = fkRes.nextDb;

    const linkedNote = `Linked from ${parentDb.tableName}`;
    if (!nextChild.description?.toLowerCase().includes(linkedNote.toLowerCase())) {
      nextChild = {
        ...nextChild,
        description: nextChild.description ? `${linkedNote} · ${nextChild.description}` : linkedNote,
      };
      replaceWorkingDb(nextChild);
      markDbUpdated(nextChild);
    }

    // Update parent's "Links to: ..." metadata cleanly without duplicates
    const latestParent = workingDbs.find((d) => d.id === parentDb.id) || parentDb;
    const existingLinksMatch = latestParent.description?.match(/Links to:\s*(.+)$/i);
    if (existingLinksMatch) {
      const existingNames = existingLinksMatch[1]
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean);
      if (!existingNames.some((n) => n.toLowerCase() === nextChild.tableName.toLowerCase())) {
        const prefixDesc = latestParent.description!.replace(/\s*·?\s*Links to:\s*.+$/i, '').trim();
        const linksText = `Links to: ${[...existingNames, nextChild.tableName].join(', ')}`;
        const nextParent: DatabaseSource = {
          ...latestParent,
          description: prefixDesc ? `${prefixDesc} · ${linksText}` : linksText,
        };
        replaceWorkingDb(nextParent);
        markDbUpdated(nextParent);
      }
    } else {
      const linksText = `Links to: ${nextChild.tableName}`;
      const nextParent: DatabaseSource = {
        ...latestParent,
        description: latestParent.description
          ? `${latestParent.description} · ${linksText}`
          : linksText,
      };
      replaceWorkingDb(nextParent);
      markDbUpdated(nextParent);
    }

    return nextChild;
  };

  const schemaFieldToColSpec = (sc: SchemaField) => {
    const colName = sc.name.trim();
    const colType: DatabaseColumnType =
      sc.type === 'integer' ||
      sc.type === 'double' ||
      sc.type === 'boolean' ||
      sc.type === 'date'
        ? sc.type
        : 'string';
    const rawDefault =
      sc.defaultValue !== undefined && sc.defaultValue !== ''
        ? sc.defaultValue
        : sc.type === 'enum' && sc.enumValues && sc.enumValues.length > 0
        ? sc.enumValues[0]
        : undefined;
    const sampleValue =
      rawDefault !== undefined
        ? (coerceValueToType(rawDefault, colType) as string | number | boolean)
        : undefined;
    return {
      name: colName,
      friendlyName: sc.friendlyName?.trim() || humanizeVariableName(colName),
      type: colType,
      sampleValue,
    };
  };

  const pathRemaps: { oldPath: string; newPath: string; dbId: string }[] = [];

  const ensureTableForContainer = (
    node: SchemaField,
    nodePath: string,
    parentDb: DatabaseSource | undefined,
    includeSubtree: boolean
  ): DatabaseSource => {
    const children = (node.children || []).filter((c) => c.name.trim().length > 0);
    const childContainers = children.filter(isContainerNode);
    const scalarChildren = children.filter((c) => !isContainerNode(c));

    let targetDb = findMatchingExistingDb(node.name, parentDb);

    if (!targetDb) {
      const tableName = pickUniqueTableName(node.name, parentDb?.tableName);
      const dbId = makeDbId('db');
      const displayName =
        node.friendlyName?.trim() || humanizeVariableName(node.name || tableName);

      const columns: DatabaseColumn[] = [];
      const firstRow: DatabaseSampleRow = { id: makeDbId('dbr'), values: {} };
      targetDb = {
        id: dbId,
        name: displayName,
        tableName,
        connectionName: 'jdbc/PrimaryDS',
        columns,
        rows: [firstRow],
        sampleRecord: {},
      };
      workingDbs.push(targetDb);
      createdDbIds.add(dbId);
    }

    // Ensure 'id' primary key if part of hierarchy or has no scalar columns yet
    const needsId = Boolean(
      parentDb || childContainers.length > 0 || (includeSubtree && scalarChildren.length === 0)
    );
    const hasExplicitIdInScalars =
      includeSubtree && scalarChildren.some((c) => c.name.trim().toLowerCase() === 'id');
    if (needsId && !hasExplicitIdInScalars) {
      targetDb = upsertColumnIntoDb(targetDb, {
        name: 'id',
        friendlyName: 'ID',
        type: 'string',
        sampleValue: '1',
      }).nextDb;
    }

    if (parentDb) {
      targetDb = ensureParentChildLinks(parentDb, targetDb);
    }

    if (includeSubtree) {
      for (const sc of scalarChildren) {
        const colName = sc.name.trim();
        if (!colName) continue;
        const spec = schemaFieldToColSpec(sc);
        const colRes = upsertColumnIntoDb(targetDb, spec, false);
        targetDb = colRes.nextDb;
        pathRemaps.push({
          oldPath: `${nodePath}.${colName}`,
          newPath: `${targetDb.tableName}.${colRes.resolvedColName}`,
          dbId: targetDb.id,
        });
      }

      pathRemaps.push({
        oldPath: nodePath,
        newPath: targetDb.tableName,
        dbId: targetDb.id,
      });

      for (const childNode of childContainers) {
        const childPath = `${nodePath}.${childNode.name.trim()}`;
        ensureTableForContainer(childNode, childPath, targetDb, true);
        targetDb = workingDbs.find((d) => d.id === targetDb!.id) || targetDb;
      }
    }

    return workingDbs.find((d) => d.id === targetDb!.id) || targetDb;
  };

  if (isLeafTarget) {
    // Ensure/reuse every ancestor table in the chain, then add the leaf as a column on its immediate parent table
    let curParentDb: DatabaseSource | undefined;
    let curPrefix = '';
    for (const anc of ancestors) {
      curPrefix = curPrefix ? `${curPrefix}.${anc.name.trim()}` : anc.name.trim();
      curParentDb = ensureTableForContainer(anc, curPrefix, curParentDb, false);
    }

    if (!curParentDb) return null;
    const colSpec = schemaFieldToColSpec(targetField);
    const colRes = upsertColumnIntoDb(curParentDb, colSpec, false);
    curParentDb = colRes.nextDb;
    pathRemaps.push({
      oldPath: targetPath,
      newPath: `${curParentDb.tableName}.${colRes.resolvedColName}`,
      dbId: curParentDb.id,
    });
  } else {
    // If any immediate ancestor already exists in Database Sources, link to it via FK
    let existingParentDb: DatabaseSource | undefined;
    for (const anc of ancestors) {
      const matched = findMatchingExistingDb(anc.name, existingParentDb);
      if (!matched) {
        existingParentDb = undefined;
        break;
      }
      existingParentDb = matched;
    }
    ensureTableForContainer(targetField, targetPath, existingParentDb, true);
  }

  const createdTables = workingDbs.filter((d) => createdDbIds.has(d.id));
  const updatedTables = workingDbs.filter((d) => updatedDbIds.has(d.id));

  // Remove converted field from schema.fields and prune any ancestor shells that became empty
  const ancestorIds = new Set(ancestors.map((a) => a.id));
  const removeAndPrune = (fields: SchemaField[]): SchemaField[] =>
    fields
      .filter((f) => f.id !== targetFieldId)
      .map((f) =>
        f.children ? { ...f, children: removeAndPrune(f.children) } : f
      )
      .filter(
        (f) => !(ancestorIds.has(f.id) && (!f.children || f.children.length === 0))
      );

  const nextSchema = {
    ...project.schema,
    fields: removeAndPrune(project.schema.fields),
  };

  // Sort longest oldPath first for collision-free prefix & regex replacement
  const sortedRemaps = [...pathRemaps].sort(
    (a, b) => b.oldPath.length - a.oldPath.length
  );
  const remapByOld = new Map(sortedRemaps.map((r) => [r.oldPath, r]));
  const combinedExprRx =
    sortedRemaps.length > 0
      ? new RegExp(
          `(?<![A-Za-z0-9_.])(${sortedRemaps
            .map((r) => escapeRegex(r.oldPath))
            .join('|')})(?![A-Za-z0-9_])`,
          'g'
        )
      : null;

  let updatedRefCount = 0;

  const remapPath = (
    rawPath: string
  ): { nextPath: string; matchedDbId?: string; changed: boolean } => {
    const clean = rawPath.trim();
    if (!clean) return { nextPath: rawPath, changed: false };
    for (const r of sortedRemaps) {
      if (clean === r.oldPath) {
        updatedRefCount++;
        return { nextPath: r.newPath, matchedDbId: r.dbId, changed: true };
      }
      if (clean.startsWith(`${r.oldPath}.`)) {
        updatedRefCount++;
        return {
          nextPath: `${r.newPath}${clean.slice(r.oldPath.length)}`,
          matchedDbId: r.dbId,
          changed: true,
        };
      }
    }
    return { nextPath: rawPath, changed: false };
  };

  const remapExpr = (
    expr: string | undefined
  ): { nextExpr: string | undefined; matchedDbIds: { dbId: string; newPath: string }[] } => {
    if (!expr || !combinedExprRx) {
      return { nextExpr: expr, matchedDbIds: [] };
    }
    const matchedDbIds: { dbId: string; newPath: string }[] = [];
    const nextExpr = expr.replace(combinedExprRx, (_full, matchedOld: string) => {
      const entry = remapByOld.get(matchedOld);
      if (!entry) return matchedOld;
      updatedRefCount++;
      matchedDbIds.push({ dbId: entry.dbId, newPath: entry.newPath });
      return entry.newPath;
    });
    return { nextExpr, matchedDbIds };
  };

  const { drds, activeDrdId } = ensureDmnDrds(project.dmnModel);
  const defaultDrdId = activeDrdId || drds[0]?.id || 'drd_main';
  const dbById = new Map(workingDbs.map((d) => [d.id, d]));

  // Rewrite DMN decisions and collect DB links needed on each DRD
  const dbUsagePerDecision: { decisionId: string; drdId: string; dbId: string; path: string }[] = [];

  const nextDecisions = project.dmnModel.decisions.map((dec) => {
    const decDrdId = dec.drdId || defaultDrdId;
    const nextInputs = dec.inputs.map((inp) => {
      if (inp.inputMode === 'expression') {
        const { nextExpr, matchedDbIds } = remapExpr(inp.inputExpression);
        for (const m of matchedDbIds) {
          dbUsagePerDecision.push({
            decisionId: dec.id,
            drdId: decDrdId,
            dbId: m.dbId,
            path: m.newPath,
          });
        }
        return nextExpr !== inp.inputExpression
          ? { ...inp, inputExpression: nextExpr }
          : inp;
      }
      const res = remapPath(inp.schemaPath);
      if (!res.changed) return inp;
      if (res.matchedDbId) {
        dbUsagePerDecision.push({
          decisionId: dec.id,
          drdId: decDrdId,
          dbId: res.matchedDbId,
          path: res.nextPath,
        });
      }
      const oldLeaf = inp.schemaPath.split('.').pop() || inp.schemaPath;
      const newLeaf = res.nextPath.split('.').pop() || res.nextPath;
      return {
        ...inp,
        schemaPath: res.nextPath,
        sourceKind: 'database' as const,
        inputVariable: inp.inputVariable === oldLeaf ? newLeaf : inp.inputVariable,
      };
    });

    const nextOutputs = dec.outputs.map((out) => {
      const res = remapPath(out.schemaPath);
      if (!res.changed) return out;
      const oldLeaf = out.schemaPath.split('.').pop() || out.schemaPath;
      const newLeaf = res.nextPath.split('.').pop() || res.nextPath;
      return {
        ...out,
        schemaPath: res.nextPath,
        name: out.name === oldLeaf ? newLeaf : out.name,
      };
    });

    let nextExpressionText = dec.expressionText;
    if (dec.decisionKind === 'literalExpression' && dec.expressionText) {
      const { nextExpr, matchedDbIds } = remapExpr(dec.expressionText);
      nextExpressionText = nextExpr;
      for (const m of matchedDbIds) {
        dbUsagePerDecision.push({
          decisionId: dec.id,
          drdId: decDrdId,
          dbId: m.dbId,
          path: m.newPath,
        });
      }
    }

    const nextResultVar = dec.resultVariable
      ? remapPath(dec.resultVariable).nextPath
      : dec.resultVariable;

    return {
      ...dec,
      resultVariable: nextResultVar,
      expressionText: nextExpressionText,
      inputs: nextInputs,
      outputs: nextOutputs,
    };
  });

  // Migrate DRD InputData nodes referencing converted paths into Database KnowledgeSources
  let nextKnowledgeSources: DmnKnowledgeSource[] = [...project.dmnModel.knowledgeSources];
  let nextRequirements: DmnRequirementEdge[] = [...project.dmnModel.requirements];
  const removedInputDataIds = new Set<string>();

  const ensureKsForDrd = (
    drdId: string,
    dbId: string,
    paths: string[],
    anchorX = 160,
    anchorY = 320
  ): DmnKnowledgeSource | undefined => {
    const db = dbById.get(dbId);
    if (!db) return undefined;
    let ks = nextKnowledgeSources.find(
      (k) =>
        (k.drdId || defaultDrdId) === drdId &&
        k.sourceType === 'database' &&
        k.databaseSourceId === dbId
    );
    if (!ks) {
      const siblingKeys = nextKnowledgeSources.map((k) => k.key);
      ks = {
        id: makeDbId('ks'),
        key: generatePrefixedId('KnowledgeSource', db.name || db.tableName, siblingKeys),
        name: db.name || db.tableName,
        drdId,
        sourceType: 'database',
        databaseSourceId: db.id,
        referencedPaths: Array.from(new Set(paths)),
        x: anchorX,
        y: anchorY,
      };
      nextKnowledgeSources.push(ks);
    } else {
      const mergedPaths = Array.from(new Set([...ks.referencedPaths, ...paths]));
      if (mergedPaths.length !== ks.referencedPaths.length) {
        ks = { ...ks, referencedPaths: mergedPaths };
        nextKnowledgeSources = nextKnowledgeSources.map((k) =>
          k.id === ks!.id ? ks! : k
        );
      }
    }
    return ks;
  };

  const ensureAuthEdge = (ksId: string, targetDecisionId: string, drdId: string) => {
    const exists = nextRequirements.some(
      (r) =>
        r.kind === 'authorityRequirement' &&
        r.sourceId === ksId &&
        r.targetDecisionId === targetDecisionId
    );
    if (!exists) {
      nextRequirements.push({
        id: makeDbId('req'),
        kind: 'authorityRequirement',
        drdId,
        sourceId: ksId,
        targetDecisionId,
      });
    }
  };

  const nextInputData = project.dmnModel.inputData
    .map((inp) => {
      const remainingPaths: string[] = [];
      const convertedByDb = new Map<string, string[]>();

      for (const vp of inp.variablePaths) {
        const res = remapPath(vp);
        if (res.changed && res.matchedDbId) {
          const arr = convertedByDb.get(res.matchedDbId) || [];
          arr.push(res.nextPath);
          convertedByDb.set(res.matchedDbId, arr);
        } else {
          remainingPaths.push(vp);
        }
      }

      if (convertedByDb.size > 0) {
        const inpDrdId = inp.drdId || defaultDrdId;
        const connectedDecIds = nextRequirements
          .filter((r) => r.kind === 'requiredInput' && r.sourceId === inp.id)
          .map((r) => r.targetDecisionId);

        let offsetIdx = 0;
        for (const [dbId, paths] of convertedByDb.entries()) {
          const ks = ensureKsForDrd(
            inpDrdId,
            dbId,
            paths,
            inp.x + offsetIdx * 40,
            inp.y + offsetIdx * 20
          );
          offsetIdx++;
          if (ks) {
            for (const decId of connectedDecIds) {
              ensureAuthEdge(ks.id, decId, inpDrdId);
            }
          }
        }
      }

      if (remainingPaths.length === 0 && convertedByDb.size > 0) {
        removedInputDataIds.add(inp.id);
        return null;
      }
      return remainingPaths.length !== inp.variablePaths.length
        ? { ...inp, variablePaths: remainingPaths }
        : inp;
    })
    .filter((inp): inp is NonNullable<typeof inp> => Boolean(inp));

  if (removedInputDataIds.size > 0) {
    nextRequirements = nextRequirements.filter(
      (r) => !(r.kind === 'requiredInput' && removedInputDataIds.has(r.sourceId))
    );
  }

  for (const usage of dbUsagePerDecision) {
    const dec = nextDecisions.find((d) => d.id === usage.decisionId);
    const ks = ensureKsForDrd(
      usage.drdId,
      usage.dbId,
      [usage.path],
      dec ? Math.max(40, dec.x + 120) : 160,
      dec ? dec.y + 180 : 320
    );
    if (ks) {
      ensureAuthEdge(ks.id, usage.decisionId, usage.drdId);
    }
  }

  // Rewrite BPMN mappings, form fields, and flow conditions
  const nextProcesses = project.processes.map((proc) => ({
    ...proc,
    nodes: proc.nodes.map((node) => ({
      ...node,
      resultVariable: node.resultVariable
        ? remapPath(node.resultVariable).nextPath
        : node.resultVariable,
      formFields: node.formFields?.map((ff) => ({
        ...ff,
        schemaPath: remapPath(ff.schemaPath).nextPath,
      })),
      inputMappings: node.inputMappings.map((m) => {
        const pathRes = remapPath(m.schemaPath);
        const exprRes = remapExpr(m.expression);
        const oldLeaf = m.schemaPath.split('.').pop() || m.schemaPath;
        const newLeaf = pathRes.nextPath.split('.').pop() || pathRes.nextPath;
        return {
          ...m,
          schemaPath: pathRes.nextPath,
          expression: exprRes.nextExpr || m.expression,
          localName: pathRes.changed && m.localName === oldLeaf ? newLeaf : m.localName,
        };
      }),
      outputMappings: node.outputMappings.map((m) => {
        const pathRes = remapPath(m.schemaPath);
        const exprRes = remapExpr(m.expression);
        const oldLeaf = m.schemaPath.split('.').pop() || m.schemaPath;
        const newLeaf = pathRes.nextPath.split('.').pop() || pathRes.nextPath;
        return {
          ...m,
          schemaPath: pathRes.nextPath,
          expression: exprRes.nextExpr || m.expression,
          localName: pathRes.changed && m.localName === oldLeaf ? newLeaf : m.localName,
        };
      }),
    })),
    edges: proc.edges.map((edge) => ({
      ...edge,
      conditionExpression: edge.conditionExpression
        ? remapExpr(edge.conditionExpression).nextExpr
        : edge.conditionExpression,
    })),
  }));

  const nextProject: WorkspaceProject = {
    ...project,
    schema: nextSchema,
    databaseSources: workingDbs,
    dmnModel: {
      ...project.dmnModel,
      drds,
      activeDrdId,
      decisions: nextDecisions,
      inputData: nextInputData,
      knowledgeSources: nextKnowledgeSources,
      requirements: nextRequirements,
    },
    processes: nextProcesses,
  };

  return {
    project: nextProject,
    targetPath,
    createdTables,
    updatedTables,
    updatedRefCount,
  };
}


