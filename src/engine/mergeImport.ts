import { ImportedFilesSummary, importCamundaFiles } from './camundaXml';
import { mergeConsistencyRules } from './consistencyRules';
import { UploadedModelFile } from './zipUpload';
import {
  DatabaseSource,
  DmnAssociationEdge,
  DmnDecisionTable,
  DmnDrdGraph,
  DmnInputData,
  DmnKnowledgeSource,
  DmnRequirementEdge,
  ProcessSchema,
  SchemaField,
  WorkspaceProject,
} from '../types/model';

export type ImportConflictPolicy = 'overwrite' | 'skip' | 'keepBoth';

export interface WorkspaceMergeResult {
  project: WorkspaceProject;
  summary: ImportedFilesSummary & {
    processesAdded: number;
    processesUpdated: number;
    decisionsAdded: number;
    decisionsUpdated: number;
    drdsAdded: number;
    skippedCount: number;
  };
}

function makeUniqueKey(baseKey: string, usedKeys: Set<string>): string {
  if (!usedKeys.has(baseKey)) {
    usedKeys.add(baseKey);
    return baseKey;
  }
  let suffix = 2;
  while (usedKeys.has(`${baseKey}_${suffix}`)) {
    suffix += 1;
  }
  const unique = `${baseKey}_${suffix}`;
  usedKeys.add(unique);
  return unique;
}

function mergeSchemaFields(
  existing: SchemaField[],
  incoming: SchemaField[],
  policy: ImportConflictPolicy,
  remappedDecisionIds: Map<string, string>,
  remappedDbIds: Map<string, string>
): SchemaField[] {
  const result = existing.map((f) => ({ ...f }));
  const indexByName = new Map(result.map((f, i) => [f.name, i]));

  const remapField = (f: SchemaField): SchemaField => ({
    ...f,
    sourceRef:
      f.sourceKind === 'dmnOutput' && f.sourceRef && remappedDecisionIds.has(f.sourceRef)
        ? remappedDecisionIds.get(f.sourceRef)
        : f.sourceKind === 'database' && f.sourceRef && remappedDbIds.has(f.sourceRef)
        ? remappedDbIds.get(f.sourceRef)
        : f.sourceRef,
    children: f.children ? f.children.map(remapField) : undefined,
  });

  for (const rawInc of incoming) {
    const inc = remapField(rawInc);
    const matchIdx = indexByName.get(inc.name);
    if (matchIdx === undefined) {
      indexByName.set(inc.name, result.length);
      result.push(inc);
      continue;
    }

    const cur = result[matchIdx];
    if (policy === 'skip') {
      // Still recursively merge missing child fields inside objects
      if (cur.type === 'object' && inc.type === 'object') {
        result[matchIdx] = {
          ...cur,
          children: mergeSchemaFields(
            cur.children || [],
            inc.children || [],
            policy,
            remappedDecisionIds,
            remappedDbIds
          ),
        };
      }
      continue;
    }

    if (cur.type === 'object' && inc.type === 'object') {
      result[matchIdx] = {
        ...cur,
        ...(policy === 'overwrite'
          ? {
              friendlyName: inc.friendlyName || cur.friendlyName,
              description: inc.description || cur.description,
              required: inc.required ?? cur.required,
            }
          : {}),
        children: mergeSchemaFields(
          cur.children || [],
          inc.children || [],
          policy,
          remappedDecisionIds,
          remappedDbIds
        ),
      };
    } else if (policy === 'overwrite') {
      result[matchIdx] = {
        ...inc,
        id: cur.id,
        friendlyName: inc.friendlyName || cur.friendlyName,
        description: inc.description || cur.description,
      };
    }
  }

  return result;
}

export function mergeImportedFilesIntoProject(
  current: WorkspaceProject,
  files: UploadedModelFile[],
  policy: ImportConflictPolicy = 'overwrite'
): WorkspaceMergeResult {
  const hasBpmn = files.some((f) => f.name.toLowerCase().endsWith('.bpmn'));
  const hasDmn = files.some((f) => f.name.toLowerCase().endsWith('.dmn'));
  const hasSchema = files.some((f) => f.name.toLowerCase().endsWith('.schema.json'));
  const hasCompanion = files.some((f) =>
    f.name.toLowerCase().endsWith('.environment-data.json')
  );

  const { project: parsed, summary } = importCamundaFiles(files, current.name);

  let processesAdded = 0;
  let processesUpdated = 0;
  let decisionsAdded = 0;
  let decisionsUpdated = 0;
  let drdsAdded = 0;
  let skippedCount = 0;

  // 1. Merge Database Sources
  const remappedDbIds = new Map<string, string>();
  const nextDbs: DatabaseSource[] = [...current.databaseSources];
  const dbIndexByTable = new Map(
    nextDbs.map((db, i) => [(db.tableName || db.id).toLowerCase(), i])
  );
  if (hasCompanion || parsed.databaseSources.length > 0) {
    for (const incDb of parsed.databaseSources) {
      const key = (incDb.tableName || incDb.id).toLowerCase();
      const idx = dbIndexByTable.get(key);
      if (idx === undefined) {
        dbIndexByTable.set(key, nextDbs.length);
        remappedDbIds.set(incDb.id, incDb.id);
        nextDbs.push(incDb);
      } else if (policy === 'overwrite') {
        const existingId = nextDbs[idx].id;
        remappedDbIds.set(incDb.id, existingId);
        nextDbs[idx] = { ...incDb, id: existingId };
      } else if (policy === 'keepBoth') {
        const usedNames = new Set(nextDbs.map((d) => d.tableName));
        const uniqueTable = makeUniqueKey(incDb.tableName || 'table', usedNames);
        const newId = `db_${Math.random().toString(36).slice(2, 8)}`;
        remappedDbIds.set(incDb.id, newId);
        nextDbs.push({ ...incDb, id: newId, tableName: uniqueTable });
      } else {
        remappedDbIds.set(incDb.id, nextDbs[idx].id);
      }
    }
  }

  // 2. Merge BPMN Processes (only if .bpmn files were actually uploaded)
  const nextProcesses = [...current.processes];
  let nextActiveProcessId = current.activeProcessId;
  if (hasBpmn) {
    const procIdxByKey = new Map(nextProcesses.map((p, i) => [p.processKey, i]));
    const usedProcKeys = new Set(nextProcesses.map((p) => p.processKey));

    for (const incProc of parsed.processes) {
      const existingIdx = procIdxByKey.get(incProc.processKey);
      if (existingIdx === undefined) {
        usedProcKeys.add(incProc.processKey);
        procIdxByKey.set(incProc.processKey, nextProcesses.length);
        nextProcesses.push(incProc);
        processesAdded += 1;
        nextActiveProcessId = incProc.id;
      } else if (policy === 'overwrite') {
        const preservedId = nextProcesses[existingIdx].id;
        nextProcesses[existingIdx] = {
          ...incProc,
          id: preservedId,
        };
        processesUpdated += 1;
        nextActiveProcessId = preservedId;
      } else if (policy === 'keepBoth') {
        const uniqueKey = makeUniqueKey(incProc.processKey, usedProcKeys);
        const cloned = {
          ...incProc,
          id: `proc_${Math.random().toString(36).slice(2, 8)}`,
          processKey: uniqueKey,
          name: `${incProc.name}`,
        };
        nextProcesses.push(cloned);
        processesAdded += 1;
        nextActiveProcessId = cloned.id;
      } else {
        skippedCount += 1;
      }
    }
  }

  // 3. Merge DMN & DRD Model (only if .dmn files were actually uploaded)
  const nodeIdMap = new Map<string, string>();
  const drdIdMap = new Map<string, string>();
  let nextDmnModel = current.dmnModel;
  let nextActiveDecisionId = current.activeDecisionId;

  if (hasDmn) {
    const baseDrds: DmnDrdGraph[] =
      current.dmnModel.drds && current.dmnModel.drds.length > 0
        ? [...current.dmnModel.drds]
        : [{ id: 'drd_main', name: `${current.name} DRD` }];
    const drdById = new Map(baseDrds.map((d) => [d.id, d]));
    const drdByName = new Map(baseDrds.map((d) => [d.name.toLowerCase(), d]));

    for (const incDrd of parsed.dmnModel.drds || []) {
      const existingSameId = drdById.get(incDrd.id);
      const existingSameName = drdByName.get(incDrd.name.toLowerCase());
      if (existingSameId) {
        drdIdMap.set(incDrd.id, existingSameId.id);
      } else if (existingSameName) {
        drdIdMap.set(incDrd.id, existingSameName.id);
      } else {
        drdIdMap.set(incDrd.id, incDrd.id);
        baseDrds.push(incDrd);
        drdById.set(incDrd.id, incDrd);
        drdByName.set(incDrd.name.toLowerCase(), incDrd);
        drdsAdded += 1;
      }
    }

    const resolveDrdId = (raw?: string): string | undefined =>
      raw ? drdIdMap.get(raw) || raw : baseDrds[0]?.id;

    // Merge Decisions
    const nextDecisions: DmnDecisionTable[] = [...current.dmnModel.decisions];
    const decIdxByKey = new Map(nextDecisions.map((d, i) => [d.decisionKey, i]));
    const usedDecKeys = new Set(nextDecisions.map((d) => d.decisionKey));

    for (const incDec of parsed.dmnModel.decisions) {
      const idx = decIdxByKey.get(incDec.decisionKey);
      const mappedDrdId = resolveDrdId(incDec.drdId);
      if (idx === undefined) {
        usedDecKeys.add(incDec.decisionKey);
        decIdxByKey.set(incDec.decisionKey, nextDecisions.length);
        nodeIdMap.set(incDec.id, incDec.id);
        nextDecisions.push({ ...incDec, drdId: mappedDrdId });
        decisionsAdded += 1;
        nextActiveDecisionId = incDec.id;
      } else if (policy === 'overwrite') {
        const preservedId = nextDecisions[idx].id;
        nodeIdMap.set(incDec.id, preservedId);
        nextDecisions[idx] = {
          ...incDec,
          id: preservedId,
          drdId: mappedDrdId || nextDecisions[idx].drdId,
        };
        decisionsUpdated += 1;
        nextActiveDecisionId = preservedId;
      } else if (policy === 'keepBoth') {
        const uniqueKey = makeUniqueKey(incDec.decisionKey, usedDecKeys);
        const newId = `dec_${Math.random().toString(36).slice(2, 8)}`;
        nodeIdMap.set(incDec.id, newId);
        nextDecisions.push({
          ...incDec,
          id: newId,
          decisionKey: uniqueKey,
          name: `${incDec.name}`,
          drdId: mappedDrdId,
        });
        decisionsAdded += 1;
        nextActiveDecisionId = newId;
      } else {
        nodeIdMap.set(incDec.id, nextDecisions[idx].id);
        skippedCount += 1;
      }
    }

    // Merge InputData
    const nextInputData: DmnInputData[] = [...current.dmnModel.inputData];
    const inpIdxByKey = new Map(nextInputData.map((i, idx) => [i.key, idx]));
    const usedInpKeys = new Set(nextInputData.map((i) => i.key));
    for (const incInp of parsed.dmnModel.inputData) {
      const idx = inpIdxByKey.get(incInp.key);
      const mappedDrdId = resolveDrdId(incInp.drdId);
      if (idx === undefined) {
        usedInpKeys.add(incInp.key);
        nodeIdMap.set(incInp.id, incInp.id);
        nextInputData.push({ ...incInp, drdId: mappedDrdId });
      } else if (policy === 'overwrite') {
        const preservedId = nextInputData[idx].id;
        nodeIdMap.set(incInp.id, preservedId);
        nextInputData[idx] = {
          ...incInp,
          id: preservedId,
          drdId: mappedDrdId || nextInputData[idx].drdId,
        };
      } else if (policy === 'keepBoth') {
        const uniqueKey = makeUniqueKey(incInp.key, usedInpKeys);
        const newId = `inp_${Math.random().toString(36).slice(2, 8)}`;
        nodeIdMap.set(incInp.id, newId);
        nextInputData.push({ ...incInp, id: newId, key: uniqueKey, drdId: mappedDrdId });
      } else {
        nodeIdMap.set(incInp.id, nextInputData[idx].id);
      }
    }

    // Merge KnowledgeSources
    const nextKnowledgeSources: DmnKnowledgeSource[] = [...current.dmnModel.knowledgeSources];
    const ksIdxByKey = new Map(nextKnowledgeSources.map((k, idx) => [k.key, idx]));
    const usedKsKeys = new Set(nextKnowledgeSources.map((k) => k.key));
    for (const incKs of parsed.dmnModel.knowledgeSources) {
      const idx = ksIdxByKey.get(incKs.key);
      const mappedDrdId = resolveDrdId(incKs.drdId);
      if (idx === undefined) {
        usedKsKeys.add(incKs.key);
        nodeIdMap.set(incKs.id, incKs.id);
        nextKnowledgeSources.push({ ...incKs, drdId: mappedDrdId });
      } else if (policy === 'overwrite') {
        const preservedId = nextKnowledgeSources[idx].id;
        nodeIdMap.set(incKs.id, preservedId);
        nextKnowledgeSources[idx] = {
          ...incKs,
          id: preservedId,
          drdId: mappedDrdId || nextKnowledgeSources[idx].drdId,
        };
      } else if (policy === 'keepBoth') {
        const uniqueKey = makeUniqueKey(incKs.key, usedKsKeys);
        const newId = `ks_${Math.random().toString(36).slice(2, 8)}`;
        nodeIdMap.set(incKs.id, newId);
        nextKnowledgeSources.push({ ...incKs, id: newId, key: uniqueKey, drdId: mappedDrdId });
      } else {
        nodeIdMap.set(incKs.id, nextKnowledgeSources[idx].id);
      }
    }

    // Merge BKMs, DecisionServices, and TextAnnotations
    const nextBkms = [...(current.dmnModel.businessKnowledgeModels || [])];
    const bkmIdx = new Map(nextBkms.map((b, i) => [b.key, i]));
    for (const inc of parsed.dmnModel.businessKnowledgeModels || []) {
      const idx = bkmIdx.get(inc.key);
      const drdId = resolveDrdId(inc.drdId);
      if (idx === undefined) {
        nodeIdMap.set(inc.id, inc.id);
        nextBkms.push({ ...inc, drdId });
      } else if (policy === 'overwrite') {
        nodeIdMap.set(inc.id, nextBkms[idx].id);
        nextBkms[idx] = { ...inc, id: nextBkms[idx].id, drdId: drdId || nextBkms[idx].drdId };
      } else {
        nodeIdMap.set(inc.id, nextBkms[idx].id);
      }
    }

    const nextDs = [...(current.dmnModel.decisionServices || [])];
    const dsIdx = new Map(nextDs.map((s, i) => [s.key, i]));
    for (const inc of parsed.dmnModel.decisionServices || []) {
      const idx = dsIdx.get(inc.key);
      const drdId = resolveDrdId(inc.drdId);
      if (idx === undefined) {
        nodeIdMap.set(inc.id, inc.id);
        nextDs.push({ ...inc, drdId });
      } else if (policy === 'overwrite') {
        nodeIdMap.set(inc.id, nextDs[idx].id);
        nextDs[idx] = { ...inc, id: nextDs[idx].id, drdId: drdId || nextDs[idx].drdId };
      } else {
        nodeIdMap.set(inc.id, nextDs[idx].id);
      }
    }

    const nextAnns = [...(current.dmnModel.textAnnotations || [])];
    const annIdx = new Map(nextAnns.map((a, i) => [a.key, i]));
    for (const inc of parsed.dmnModel.textAnnotations || []) {
      const idx = annIdx.get(inc.key);
      const drdId = resolveDrdId(inc.drdId);
      if (idx === undefined) {
        nodeIdMap.set(inc.id, inc.id);
        nextAnns.push({ ...inc, drdId });
      } else if (policy === 'overwrite') {
        nodeIdMap.set(inc.id, nextAnns[idx].id);
        nextAnns[idx] = { ...inc, id: nextAnns[idx].id, drdId: drdId || nextAnns[idx].drdId };
      } else {
        nodeIdMap.set(inc.id, nextAnns[idx].id);
      }
    }

    const resolveMergedNodeDrdId = (id: string): string | undefined =>
      nextDecisions.find((d) => d.id === id)?.drdId ||
      nextInputData.find((i) => i.id === id)?.drdId ||
      nextKnowledgeSources.find((k) => k.id === id)?.drdId ||
      nextBkms.find((b) => b.id === id)?.drdId ||
      nextDs.find((s) => s.id === id)?.drdId ||
      nextAnns.find((a) => a.id === id)?.drdId;

    // Remap and merge DRD Requirements
    const nextRequirements: DmnRequirementEdge[] = [...current.dmnModel.requirements];
    const reqKeys = new Set(
      nextRequirements.map((r) => `${r.kind}::${r.sourceId}::${r.targetDecisionId}`)
    );
    for (const r of parsed.dmnModel.requirements) {
      const src = nodeIdMap.get(r.sourceId) || r.sourceId;
      const tgt = nodeIdMap.get(r.targetDecisionId) || r.targetDecisionId;
      const tgtDrdId = resolveMergedNodeDrdId(tgt);
      const srcDrdId = resolveMergedNodeDrdId(src);
      const drdId =
        tgtDrdId && srcDrdId && tgtDrdId === srcDrdId
          ? tgtDrdId
          : resolveDrdId(r.drdId) || tgtDrdId || srcDrdId;
      const composite = `${r.kind}::${src}::${tgt}`;
      if (!reqKeys.has(composite)) {
        reqKeys.add(composite);
        nextRequirements.push({
          ...r,
          sourceId: src,
          targetDecisionId: tgt,
          drdId,
        });
      }
    }

    // Remap and merge DRD Associations
    const nextAssociations: DmnAssociationEdge[] = [
      ...(current.dmnModel.associations || []),
    ];
    const assocKeys = new Set(
      nextAssociations.map((a) => `${a.sourceId}::${a.targetId}`)
    );
    for (const a of parsed.dmnModel.associations || []) {
      const src = nodeIdMap.get(a.sourceId) || a.sourceId;
      const tgt = nodeIdMap.get(a.targetId) || a.targetId;
      const tgtDrdId = resolveMergedNodeDrdId(tgt);
      const srcDrdId = resolveMergedNodeDrdId(src);
      const drdId =
        tgtDrdId && srcDrdId && tgtDrdId === srcDrdId
          ? tgtDrdId
          : resolveDrdId(a.drdId) || tgtDrdId || srcDrdId;
      const composite = `${src}::${tgt}`;
      if (!assocKeys.has(composite)) {
        assocKeys.add(composite);
        nextAssociations.push({ ...a, sourceId: src, targetId: tgt, drdId });
      }
    }

    // Remap requiredDecisionId references on imported decisions
    const remappedDecisions = nextDecisions.map((d) => ({
      ...d,
      inputs: d.inputs.map((inp) => ({
        ...inp,
        requiredDecisionId:
          inp.requiredDecisionId && nodeIdMap.has(inp.requiredDecisionId)
            ? nodeIdMap.get(inp.requiredDecisionId)
            : inp.requiredDecisionId,
      })),
    }));

    nextDmnModel = {
      ...current.dmnModel,
      drds: baseDrds,
      decisions: remappedDecisions,
      inputData: nextInputData,
      knowledgeSources: nextKnowledgeSources,
      businessKnowledgeModels: nextBkms.length > 0 ? nextBkms : undefined,
      decisionServices: nextDs.length > 0 ? nextDs : undefined,
      textAnnotations: nextAnns.length > 0 ? nextAnns : undefined,
      associations: nextAssociations.length > 0 ? nextAssociations : undefined,
      requirements: nextRequirements,
    };
  }

  // 4. Merge Process Schema variables (imported schema + inferred variables)
  const shouldMergeSchema =
    hasSchema || hasBpmn || hasDmn || parsed.schema.fields.length > 0;
  const nextSchema: ProcessSchema = shouldMergeSchema
    ? {
        ...current.schema,
        fields: mergeSchemaFields(
          current.schema.fields,
          parsed.schema.fields,
          policy,
          nodeIdMap,
          remappedDbIds
        ),
      }
    : current.schema;

  const mergedProject: WorkspaceProject = {
    ...current,
    updatedAt: new Date().toISOString(),
    engineProfile: current.engineProfile || parsed.engineProfile || 'operaton',
    consistencyRules: mergeConsistencyRules(current.consistencyRules),
    schema: nextSchema,
    databaseSources: nextDbs,
    dmnModel: nextDmnModel,
    processes: nextProcesses,
    activeProcessId: nextActiveProcessId,
    activeDecisionId: nextActiveDecisionId,
  };

  return {
    project: mergedProject,
    summary: {
      ...summary,
      processCount: processesAdded + processesUpdated,
      decisionCount: decisionsAdded + decisionsUpdated,
      processesAdded,
      processesUpdated,
      decisionsAdded,
      decisionsUpdated,
      drdsAdded,
      skippedCount,
    },
  };
}
