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
  updatedRefCount: number;
}

/**
 * Converts a nested object/array SchemaField subtree (e.g. "zaak.aanvraag.persoon.adreshouding.huisvesting")
 * into linked DatabaseSource tables, removes the converted subtree from schema.fields,
 * rewrites all variable/expression references across DMN & BPMN, and updates DRD nodes
 * from InputData to Database KnowledgeSources.
 */
export function convertObjectSubtreeToDatabaseTables(
  project: WorkspaceProject,
  targetFieldId: string
): ConvertToDatabaseTablesResult | null {
  const findTarget = (
    fields: SchemaField[],
    prefix: string
  ): { field: SchemaField; path: string } | null => {
    for (const f of fields) {
      const path = prefix ? `${prefix}.${f.name.trim()}` : f.name.trim();
      if (f.id === targetFieldId) return { field: f, path };
      if (f.children && f.children.length > 0) {
        const hit = findTarget(f.children, path);
        if (hit) return hit;
      }
    }
    return null;
  };

  const found = findTarget(project.schema.fields, '');
  if (!found) return null;

  const { field: targetField, path: targetPath } = found;
  const isConvertibleContainer =
    targetField.type === 'object' ||
    (targetField.type === 'array' &&
      (targetField.itemType === 'object' || Boolean(targetField.children?.length)));
  if (!isConvertibleContainer || isGeneratedOutputObject(targetField)) {
    return null;
  }

  const makeDbId = (prefix: string) =>
    `${prefix}_${Math.random().toString(36).slice(2, 9)}`;

  const usedTableNames = new Set(
    project.databaseSources.map((db) => db.tableName.trim()).filter(Boolean)
  );
  const pickUniqueTableName = (rawName: string, parentTableName?: string): string => {
    const clean =
      rawName.trim().replace(/[^a-zA-Z0-9_]/g, '_') || 'lookup_table';
    if (!usedTableNames.has(clean)) {
      usedTableNames.add(clean);
      return clean;
    }
    if (parentTableName) {
      const withParent = `${parentTableName}_${clean}`;
      if (!usedTableNames.has(withParent)) {
        usedTableNames.add(withParent);
        return withParent;
      }
    }
    let idx = 2;
    while (usedTableNames.has(`${clean}_${idx}`)) idx++;
    const unique = `${clean}_${idx}`;
    usedTableNames.add(unique);
    return unique;
  };

  const createdTables: DatabaseSource[] = [];
  const pathRemaps: { oldPath: string; newPath: string; dbId: string }[] = [];

  const isContainerNode = (f: SchemaField): boolean =>
    f.type === 'object' ||
    (f.type === 'array' &&
      (f.itemType === 'object' || Boolean(f.children && f.children.length > 0)));

  const buildTablesFromNode = (
    node: SchemaField,
    nodePath: string,
    parentDb?: DatabaseSource
  ): DatabaseSource => {
    const tableName = pickUniqueTableName(node.name, parentDb?.tableName);
    const dbId = makeDbId('db');
    const displayName =
      node.friendlyName?.trim() || humanizeVariableName(node.name || tableName);

    const children = (node.children || []).filter((c) => c.name.trim().length > 0);
    const childContainers = children.filter(isContainerNode);
    const scalarChildren = children.filter((c) => !isContainerNode(c));

    const columns: DatabaseColumn[] = [];
    const usedColNames = new Set<string>();

    // Include primary key 'id' when part of a linked table hierarchy or when no scalar columns exist
    const hasExplicitId = scalarChildren.some((c) => c.name.trim() === 'id');
    if ((parentDb || childContainers.length > 0 || scalarChildren.length === 0) && !hasExplicitId) {
      usedColNames.add('id');
      columns.push({
        id: makeDbId('dbc'),
        name: 'id',
        friendlyName: 'ID',
        type: 'string',
        sampleValue: '1',
      });
    }

    if (parentDb) {
      const fkName = `${parentDb.tableName}_id`;
      if (!usedColNames.has(fkName)) {
        usedColNames.add(fkName);
        columns.push({
          id: makeDbId('dbc'),
          name: fkName,
          friendlyName: `${parentDb.name} ID`,
          type: 'string',
          sampleValue: '1',
        });
      }
    }

    for (const sc of scalarChildren) {
      const colName = sc.name.trim();
      if (!colName || usedColNames.has(colName)) continue;
      usedColNames.add(colName);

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

      columns.push({
        id: makeDbId('dbc'),
        name: colName,
        friendlyName: sc.friendlyName?.trim() || humanizeVariableName(colName),
        type: colType,
        ...(sampleValue !== undefined ? { sampleValue } : {}),
      });

      pathRemaps.push({
        oldPath: `${nodePath}.${colName}`,
        newPath: `${tableName}.${colName}`,
        dbId,
      });
    }

    pathRemaps.push({
      oldPath: nodePath,
      newPath: tableName,
      dbId,
    });

    const firstRow: DatabaseSampleRow = {
      id: makeDbId('dbr'),
      values: Object.fromEntries(
        columns.map((c) => [c.id, c.sampleValue !== undefined ? c.sampleValue : ''])
      ),
    };
    const rows = [firstRow];

    const draftDb: DatabaseSource = {
      id: dbId,
      name: displayName,
      tableName,
      connectionName: 'jdbc/PrimaryDS',
      description: parentDb ? `Linked from ${parentDb.tableName}` : undefined,
      columns,
      rows,
      sampleRecord: buildSampleRecordFromTable(columns, rows),
    };

    createdTables.push(draftDb);

    const childTableNames: string[] = [];
    for (const childNode of childContainers) {
      const childPath = `${nodePath}.${childNode.name.trim()}`;
      const childDb = buildTablesFromNode(childNode, childPath, draftDb);
      childTableNames.push(childDb.tableName);
    }

    if (childTableNames.length > 0) {
      const childNote = `Links to: ${childTableNames.join(', ')}`;
      draftDb.description = draftDb.description
        ? `${draftDb.description} · ${childNote}`
        : childNote;
    }

    return draftDb;
  };

  buildTablesFromNode(targetField, targetPath);

  // Remove converted field from schema.fields
  const removeFieldById = (fields: SchemaField[]): SchemaField[] =>
    fields
      .filter((f) => f.id !== targetFieldId)
      .map((f) =>
        f.children ? { ...f, children: removeFieldById(f.children) } : f
      );

  const nextSchema = {
    ...project.schema,
    fields: removeFieldById(project.schema.fields),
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
  const dbById = new Map(createdTables.map((d) => [d.id, d]));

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
    databaseSources: [...project.databaseSources, ...createdTables],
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
    updatedRefCount,
  };
}


