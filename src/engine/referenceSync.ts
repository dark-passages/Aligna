import { SchemaField, WorkspaceProject } from '../types/model';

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
    return {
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

  return project;
}
