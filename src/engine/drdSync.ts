import {
  DatabaseSource,
  DmnDecisionTable,
  DmnInputColumn,
  DmnInputData,
  DmnKnowledgeSource,
  DmnModel,
  DmnRequirementEdge,
  FlattenedSchemaVariable,
} from '../types/model';
import { ensureDmnDrds } from './dmnDefaults';
import { generatePrefixedId } from './idGenerator';
import { deriveDatabaseTableData, humanizeVariableName, toCamundaTypeRef } from './schemaSync';

/**
 * Ensures any bound input variable on a DMN Table or Expression is visible
 * and connected on the DRD graph.
 */
export function syncInputBindingToDrd(
  dmnModel: DmnModel,
  decisionId: string,
  col: DmnInputColumn,
  schemaVariables: FlattenedSchemaVariable[],
  databaseSources: DatabaseSource[]
): DmnModel {
  const path = col.schemaPath?.trim();
  if (!path) return dmnModel;

  const { drds, activeDrdId } = ensureDmnDrds(dmnModel);
  const decision = dmnModel.decisions.find((d) => d.id === decisionId);
  if (!decision) return dmnModel;
  const targetDrdId = decision.drdId || drds[0]?.id || activeDrdId;

  const variable = schemaVariables.find((v) => v.path === path);
  const producerDecision = dmnModel.decisions.find(
    (d) => d.id !== decisionId && d.outputs.some((o) => o.schemaPath === path)
  );

  let inputData = [...dmnModel.inputData];
  let knowledgeSources = [...dmnModel.knowledgeSources];
  let requirements = [...dmnModel.requirements];

  if (producerDecision || col.sourceKind === 'dmnOutput') {
    const srcDec =
      producerDecision ||
      dmnModel.decisions.find((d) => d.id === col.requiredDecisionId);
    if (srcDec) {
      const hasEdge = requirements.some(
        (r) =>
          r.kind === 'requiredDecision' &&
          r.sourceId === srcDec.id &&
          r.targetDecisionId === decisionId
      );
      if (!hasEdge) {
        requirements.push({
          id: `req_${Math.random().toString(36).slice(2, 8)}`,
          kind: 'requiredDecision',
          drdId: targetDrdId,
          sourceId: srcDec.id,
          targetDecisionId: decisionId,
        });
      }
    }
    return {
      ...dmnModel,
      drds,
      activeDrdId,
      requirements,
    };
  }

  if (col.sourceKind === 'database' || variable?.sourceKind === 'database') {
    const dbTablePrefix = path.includes('.') ? path.split('.')[0] : '';
    const dbSource =
      databaseSources.find((d) => d.id === variable?.field.sourceRef) ||
      databaseSources.find((d) => d.tableName === dbTablePrefix);

    const sameDrdKs = knowledgeSources.filter(
      (k) => (k.drdId || targetDrdId) === targetDrdId
    );
    let ks =
      sameDrdKs.find((k) => k.referencedPaths.includes(path)) ||
      (dbSource
        ? sameDrdKs.find(
            (k) => k.sourceType === 'database' && k.databaseSourceId === dbSource.id
          )
        : undefined);

    if (!ks) {
      const ksName = dbSource?.name || (dbTablePrefix ? humanizeVariableName(dbTablePrefix) : 'Database Lookup');
      const siblingKeys = knowledgeSources.map((k) => k.key);
      ks = {
        id: `ks_${Math.random().toString(36).slice(2, 8)}`,
        key: generatePrefixedId('KnowledgeSource', ksName, siblingKeys),
        name: ksName,
        drdId: targetDrdId,
        sourceType: 'database',
        databaseSourceId: dbSource?.id,
        referencedPaths: [path],
        x: Math.max(40, decision.x + 120),
        y: decision.y + 180,
      };
      knowledgeSources.push(ks);
    } else if (!ks.referencedPaths.includes(path)) {
      knowledgeSources = knowledgeSources.map((k) =>
        k.id === ks!.id
          ? { ...k, referencedPaths: [...k.referencedPaths, path] }
          : k
      );
    }

    const hasEdge = requirements.some(
      (r) =>
        r.kind === 'authorityRequirement' &&
        r.sourceId === ks!.id &&
        r.targetDecisionId === decisionId
    );
    if (!hasEdge) {
      requirements.push({
        id: `req_${Math.random().toString(36).slice(2, 8)}`,
        kind: 'authorityRequirement',
        drdId: targetDrdId,
        sourceId: ks.id,
        targetDecisionId: decisionId,
      });
    }

    return {
      ...dmnModel,
      drds,
      activeDrdId,
      knowledgeSources,
      requirements,
    };
  }

  // Process variable -> InputData node on the same DRD
  const parentSegment = path.includes('.') ? path.split('.')[0] : '';
  const sameDrdInputs = inputData.filter(
    (i) => (i.drdId || targetDrdId) === targetDrdId
  );

  let inpNode =
    sameDrdInputs.find((i) => i.variablePaths.includes(path)) ||
    (parentSegment
      ? sameDrdInputs.find((i) =>
          i.variablePaths.some((p) => p.startsWith(`${parentSegment}.`))
        )
      : undefined) ||
    sameDrdInputs.find((i) =>
      requirements.some(
        (r) =>
          r.kind === 'requiredInput' &&
          r.sourceId === i.id &&
          r.targetDecisionId === decisionId
      )
    );

  if (!inpNode) {
    const label = parentSegment
      ? humanizeVariableName(parentSegment)
      : variable?.friendlyName || humanizeVariableName(path);
    const siblingKeys = inputData.map((i) => i.key);
    const existingCountForDec = requirements.filter(
      (r) => r.targetDecisionId === decisionId && r.kind === 'requiredInput'
    ).length;

    inpNode = {
      id: `ind_${Math.random().toString(36).slice(2, 8)}`,
      key: generatePrefixedId('InputData', label, siblingKeys),
      name: label,
      drdId: targetDrdId,
      variablePaths: [path],
      x: Math.max(40, decision.x - 40 + existingCountForDec * 170),
      y: decision.y + 185,
    };
    inputData.push(inpNode);
  } else if (!inpNode.variablePaths.includes(path)) {
    inputData = inputData.map((i) =>
      i.id === inpNode!.id
        ? { ...i, variablePaths: [...i.variablePaths, path] }
        : i
    );
  }

  const hasEdge = requirements.some(
    (r) =>
      r.kind === 'requiredInput' &&
      r.sourceId === inpNode!.id &&
      r.targetDecisionId === decisionId
  );
  if (!hasEdge) {
    requirements.push({
      id: `req_${Math.random().toString(36).slice(2, 8)}`,
      kind: 'requiredInput',
      drdId: targetDrdId,
      sourceId: inpNode.id,
      targetDecisionId: decisionId,
    });
  }

  return {
    ...dmnModel,
    drds,
    activeDrdId,
    inputData,
    requirements,
  };
}

function addPathsToDecisionInputs(
  decision: DmnDecisionTable,
  entries: {
    schemaPath: string;
    label?: string;
    sourceKind?: 'process' | 'database' | 'dmnOutput';
    requiredDecisionId?: string;
    typeRef?: DmnInputColumn['typeRef'];
  }[],
  schemaVariables: FlattenedSchemaVariable[]
): DmnDecisionTable {
  const existingPaths = new Set(decision.inputs.map((i) => i.schemaPath).filter(Boolean));
  const newCols: DmnInputColumn[] = [];

  for (const entry of entries) {
    if (!entry.schemaPath || existingPaths.has(entry.schemaPath)) continue;
    existingPaths.add(entry.schemaPath);
    const vMeta = schemaVariables.find((v) => v.path === entry.schemaPath);
    const leaf = entry.schemaPath.split('.').pop() || entry.schemaPath;
    newCols.push({
      id: `in_${Math.random().toString(36).slice(2, 7)}`,
      label: entry.label || vMeta?.friendlyName || humanizeVariableName(leaf),
      schemaPath: entry.schemaPath,
      typeRef: entry.typeRef || vMeta?.camundaType || 'string',
      sourceKind: entry.sourceKind || vMeta?.sourceKind || 'process',
      requiredDecisionId: entry.requiredDecisionId,
      inputVariable: leaf,
    });
  }

  if (newCols.length === 0) return decision;

  // Replace a single placeholder unbound column if the decision only has 1 empty default column
  const onlyPlaceholder =
    decision.inputs.length === 1 && !decision.inputs[0].schemaPath.trim();

  if (onlyPlaceholder) {
    const placeholderId = decision.inputs[0].id;
    const firstNew = newCols[0];
    const remainingNew = newCols.slice(1);
    const mergedInputs = [firstNew, ...remainingNew];
    return {
      ...decision,
      inputs: mergedInputs,
      rules: decision.rules.map((r) => {
        const prevVal = r.inputEntries[placeholderId] ?? '-';
        const nextEntries = { ...r.inputEntries };
        delete nextEntries[placeholderId];
        nextEntries[firstNew.id] = prevVal || '-';
        for (const extra of remainingNew) {
          nextEntries[extra.id] = '-';
        }
        return { ...r, inputEntries: nextEntries };
      }),
    };
  }

  return {
    ...decision,
    inputs: [...decision.inputs, ...newCols],
    rules: decision.rules.map((r) => ({
      ...r,
      inputEntries: {
        ...r.inputEntries,
        ...Object.fromEntries(newCols.map((c) => [c.id, '-'])),
      },
    })),
  };
}

/**
 * Connects a DRD InputData, KnowledgeSource, or upstream Decision to a target Decision/Expression,
 * and automatically adds the upstream parameters into the target Decision/Expression inputs.
 */
export function connectDrdNodesAndSyncInputs(
  dmnModel: DmnModel,
  sourceKind: 'decision' | 'inputData' | 'knowledgeSource' | 'bkm' | 'decisionService',
  sourceId: string,
  targetNodeId: string,
  schemaVariables: FlattenedSchemaVariable[],
  databaseSources: DatabaseSource[]
): DmnModel {
  const { drds, activeDrdId } = ensureDmnDrds(dmnModel);
  const targetDecision = dmnModel.decisions.find((d) => d.id === targetNodeId);
  const targetDrdId =
    targetDecision?.drdId ||
    dmnModel.inputData.find((i) => i.id === targetNodeId)?.drdId ||
    dmnModel.knowledgeSources.find((k) => k.id === targetNodeId)?.drdId ||
    (dmnModel.businessKnowledgeModels || []).find((b) => b.id === targetNodeId)?.drdId ||
    (dmnModel.decisionServices || []).find((s) => s.id === targetNodeId)?.drdId ||
    activeDrdId ||
    drds[0]?.id;

  const reqKind: DmnRequirementEdge['kind'] =
    sourceKind === 'decision'
      ? 'requiredDecision'
      : sourceKind === 'inputData'
      ? 'requiredInput'
      : sourceKind === 'bkm'
      ? 'knowledgeRequirement'
      : 'authorityRequirement';

  const exists = dmnModel.requirements.some(
    (r) =>
      r.kind === reqKind &&
      r.sourceId === sourceId &&
      r.targetDecisionId === targetNodeId
  );

  const nextRequirements = exists
    ? dmnModel.requirements.map((r) =>
        r.kind === reqKind &&
        r.sourceId === sourceId &&
        r.targetDecisionId === targetNodeId
          ? { ...r, drdId: targetDrdId, waypoints: undefined }
          : r
      )
    : [
        ...dmnModel.requirements,
        {
          id: `req_${Math.random().toString(36).slice(2, 8)}`,
          kind: reqKind,
          drdId: targetDrdId,
          sourceId,
          targetDecisionId: targetNodeId,
        },
      ];

  if (!targetDecision || sourceId === targetNodeId) {
    return {
      ...dmnModel,
      requirements: nextRequirements,
    };
  }

  let candidateEntries: {
    schemaPath: string;
    label?: string;
    sourceKind?: 'process' | 'database' | 'dmnOutput';
    requiredDecisionId?: string;
    typeRef?: DmnInputColumn['typeRef'];
  }[] = [];

  if (sourceKind === 'inputData') {
    const inp = dmnModel.inputData.find((i) => i.id === sourceId);
    if (inp) {
      candidateEntries = inp.variablePaths.map((p) => ({
        schemaPath: p,
      }));
    }
  } else if (sourceKind === 'knowledgeSource') {
    const ks = dmnModel.knowledgeSources.find((k) => k.id === sourceId);
    if (ks) {
      let paths = [...ks.referencedPaths];
      if (paths.length === 0 && ks.sourceType === 'database' && ks.databaseSourceId) {
        const db = databaseSources.find((d) => d.id === ks.databaseSourceId);
        if (db) {
          const { columns } = deriveDatabaseTableData(db);
          paths = columns
            .map((c) => c.name.trim())
            .filter(Boolean)
            .map((c) => `${db.tableName.trim() || db.id}.${c}`);
        }
      }
      candidateEntries = paths.map((p) => ({
        schemaPath: p,
        sourceKind: ks.sourceType === 'database' ? 'database' : undefined,
      }));
    }
  } else if (sourceKind === 'decision') {
    const upDec = dmnModel.decisions.find((d) => d.id === sourceId);
    if (upDec) {
      candidateEntries = upDec.outputs
        .filter((o) => Boolean(o.schemaPath))
        .map((o) => ({
          schemaPath: o.schemaPath,
          label: o.label || o.name,
          sourceKind: 'dmnOutput',
          requiredDecisionId: upDec.id,
          typeRef: o.typeRef || toCamundaTypeRef('string'),
        }));
    }
  }

  const nextDecisions =
    candidateEntries.length > 0
      ? dmnModel.decisions.map((d) =>
          d.id === targetNodeId
            ? addPathsToDecisionInputs(d, candidateEntries, schemaVariables)
            : d
        )
      : dmnModel.decisions;

  return {
    ...dmnModel,
    decisions: nextDecisions,
    requirements: nextRequirements,
  };
}

/**
 * When a user binds a new variable onto an already-connected InputData or KnowledgeSource
 * node on the DRD, propagate it as an input column on all connected downstream decisions.
 */
export function syncDrdSourceVariablesToConnectedDecisions(
  dmnModel: DmnModel,
  sourceKind: 'inputData' | 'knowledgeSource',
  sourceId: string,
  addedPath: string,
  schemaVariables: FlattenedSchemaVariable[]
): DmnModel {
  if (!addedPath.trim()) return dmnModel;
  const reqKind =
    sourceKind === 'inputData' ? 'requiredInput' : 'authorityRequirement';
  const connectedDecisionIds = new Set(
    dmnModel.requirements
      .filter((r) => r.kind === reqKind && r.sourceId === sourceId)
      .map((r) => r.targetDecisionId)
  );
  if (connectedDecisionIds.size === 0) return dmnModel;

  const ks =
    sourceKind === 'knowledgeSource'
      ? dmnModel.knowledgeSources.find((k) => k.id === sourceId)
      : undefined;

  return {
    ...dmnModel,
    decisions: dmnModel.decisions.map((d) =>
      connectedDecisionIds.has(d.id)
        ? addPathsToDecisionInputs(
            d,
            [
              {
                schemaPath: addedPath,
                sourceKind: ks?.sourceType === 'database' ? 'database' : undefined,
              },
            ],
            schemaVariables
          )
        : d
    ),
  };
}
