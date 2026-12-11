import { ImportedFilesSummary, importCamundaFiles } from './camundaXml';
import { mergeConsistencyRules } from './consistencyRules';
import {
  isGeneratedOutputObject,
  mergeSchemaFieldTrees,
  toLinkedOutputIdentifier,
} from './schemaSync';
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

export type DuplicateIdStrategy =
  | 'overwrite'
  | 'rename_existing'
  | 'rename_new'
  | 'skip';

export type ImportConflictCategory =
  | 'process'
  | 'decision'
  | 'inputData'
  | 'knowledgeSource'
  | 'bkm'
  | 'decisionService';

export interface ImportConflict {
  conflictKey: string;
  category: ImportConflictCategory;
  categoryLabel: string;
  id: string;
  existingName: string;
  incomingName: string;
  suggestedExistingId: string;
  suggestedNewId: string;
}

export interface ImportConflictResolution {
  strategy: DuplicateIdStrategy;
  newId?: string;
}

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

function makeUniqueDisplayName(baseName: string, usedNamesLower: Set<string>): string {
  const trimmed = baseName.trim() || 'Untitled';
  if (!usedNamesLower.has(trimmed.toLowerCase())) {
    usedNamesLower.add(trimmed.toLowerCase());
    return trimmed;
  }
  let suffix = 2;
  while (usedNamesLower.has(`${trimmed} (${suffix})`.toLowerCase())) {
    suffix += 1;
  }
  const unique = `${trimmed} (${suffix})`;
  usedNamesLower.add(unique.toLowerCase());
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
  const indexByLowerName = new Map<string, number>();
  result.forEach((f, i) => {
    const key = f.name.trim().toLowerCase();
    if (key && !indexByLowerName.has(key)) {
      indexByLowerName.set(key, i);
    }
  });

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

  const isContainerLike = (f: SchemaField) =>
    f.type === 'object' ||
    (f.type === 'array' &&
      (f.itemType === 'object' || Boolean(f.children && f.children.length > 0)));

  for (const rawInc of incoming) {
    const inc = remapField(rawInc);
    const incKey = inc.name.trim().toLowerCase();
    const exactIdx = result.findIndex((f) => f.name.trim() === inc.name.trim());
    const matchIdx = exactIdx >= 0 ? exactIdx : indexByLowerName.get(incKey);
    if (matchIdx === undefined) {
      if (incKey && !indexByLowerName.has(incKey)) {
        indexByLowerName.set(incKey, result.length);
      }
      result.push(inc);
      continue;
    }

    const cur = result[matchIdx];
    if (policy === 'skip') {
      // Still recursively merge missing child fields inside objects/arrays
      if (isContainerLike(cur) && isContainerLike(inc)) {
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

    if (isContainerLike(cur) && isContainerLike(inc)) {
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
        name: cur.name,
        friendlyName: inc.friendlyName || cur.friendlyName,
        description: inc.description || cur.description,
      };
    }
  }

  return mergeSchemaFieldTrees(result);
}

export function detectImportConflicts(
  current: WorkspaceProject,
  files: UploadedModelFile[]
): ImportConflict[] {
  if (files.length === 0) return [];
  const hasBpmn = files.some((f) => f.name.toLowerCase().endsWith('.bpmn'));
  const hasDmn = files.some((f) => f.name.toLowerCase().endsWith('.dmn'));
  const { project: parsed } = importCamundaFiles(files, current.name);

  const conflicts: ImportConflict[] = [];
  const seenConflictKeys = new Set<string>();

  if (hasBpmn) {
    const existingByKey = new Map(current.processes.map((p) => [p.processKey, p]));
    const allUsed = new Set([
      ...current.processes.map((p) => p.processKey),
      ...parsed.processes.map((p) => p.processKey),
    ]);
    for (const inc of parsed.processes) {
      const existing = existingByKey.get(inc.processKey);
      if (!existing) continue;
      const conflictKey = `process::${inc.processKey}`;
      if (seenConflictKeys.has(conflictKey)) continue;
      seenConflictKeys.add(conflictKey);
      conflicts.push({
        conflictKey,
        category: 'process',
        categoryLabel: 'BPMN Process',
        id: inc.processKey,
        existingName: existing.name || existing.processKey,
        incomingName: inc.name || inc.processKey,
        suggestedExistingId: makeUniqueKey(`${inc.processKey}_old`, new Set(allUsed)),
        suggestedNewId: makeUniqueKey(inc.processKey, new Set(allUsed)),
      });
    }
  }

  if (hasDmn) {
    const pushDmnConflicts = <T extends { name: string }>(
      category: Exclude<ImportConflictCategory, 'process'>,
      categoryLabel: string,
      existingItems: T[],
      incomingItems: T[],
      getKey: (item: T) => string
    ) => {
      const existingByKey = new Map(existingItems.map((item) => [getKey(item), item]));
      const allUsed = new Set([
        ...existingItems.map(getKey),
        ...incomingItems.map(getKey),
      ]);
      for (const inc of incomingItems) {
        const key = getKey(inc);
        const existing = existingByKey.get(key);
        if (!existing) continue;
        const conflictKey = `${category}::${key}`;
        if (seenConflictKeys.has(conflictKey)) continue;
        seenConflictKeys.add(conflictKey);
        conflicts.push({
          conflictKey,
          category,
          categoryLabel,
          id: key,
          existingName: existing.name || key,
          incomingName: inc.name || key,
          suggestedExistingId: makeUniqueKey(`${key}_old`, new Set(allUsed)),
          suggestedNewId: makeUniqueKey(key, new Set(allUsed)),
        });
      }
    };

    pushDmnConflicts(
      'decision',
      'DMN Decision / Expression',
      current.dmnModel.decisions,
      parsed.dmnModel.decisions,
      (d) => d.decisionKey
    );
    pushDmnConflicts(
      'inputData',
      'DRD Input Data',
      current.dmnModel.inputData,
      parsed.dmnModel.inputData,
      (i) => i.key
    );
    pushDmnConflicts(
      'knowledgeSource',
      'DRD Knowledge Source',
      current.dmnModel.knowledgeSources,
      parsed.dmnModel.knowledgeSources,
      (k) => k.key
    );
    pushDmnConflicts(
      'bkm',
      'Business Knowledge Model',
      current.dmnModel.businessKnowledgeModels || [],
      parsed.dmnModel.businessKnowledgeModels || [],
      (b) => b.key
    );
    pushDmnConflicts(
      'decisionService',
      'Decision Service',
      current.dmnModel.decisionServices || [],
      parsed.dmnModel.decisionServices || [],
      (s) => s.key
    );
  }

  return conflicts;
}

export function mergeImportedFilesIntoProject(
  current: WorkspaceProject,
  files: UploadedModelFile[],
  policy: ImportConflictPolicy = 'overwrite',
  resolutions?: Record<string, ImportConflictResolution>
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
  const incomingProcessIndices = new Set<number>();
  const renamedExistingProcessKeys = new Map<string, string>();
  const renamedIncomingProcessKeys = new Map<string, string>();
  let nextActiveProcessId = current.activeProcessId;
  if (hasBpmn) {
    const procIdxByKey = new Map(nextProcesses.map((p, i) => [p.processKey, i]));
    const usedProcKeys = new Set([
      ...nextProcesses.map((p) => p.processKey),
      ...parsed.processes.map((p) => p.processKey),
    ]);
    const usedProcNames = new Set(
      nextProcesses.map((p) => (p.name || p.processKey).trim().toLowerCase())
    );
    const consumedProcConflicts = new Set<string>();

    for (const incProc of parsed.processes) {
      const existingIdx = procIdxByKey.get(incProc.processKey);
      const conflictKey = `process::${incProc.processKey}`;
      const rawRes =
        existingIdx !== undefined && !consumedProcConflicts.has(conflictKey)
          ? resolutions?.[conflictKey]
          : undefined;
      if (rawRes) consumedProcConflicts.add(conflictKey);

      const rawStrategy =
        rawRes?.strategy ||
        (policy === 'overwrite' ? 'overwrite' : policy === 'keepBoth' ? 'rename_new' : 'skip');
      const strategy =
        policy === 'keepBoth' && rawStrategy !== 'rename_existing' ? 'rename_new' : rawStrategy;

      if (existingIdx === undefined) {
        usedProcKeys.add(incProc.processKey);
        const procName =
          policy === 'keepBoth'
            ? makeUniqueDisplayName(incProc.name || incProc.processKey, usedProcNames)
            : incProc.name;
        if (policy !== 'keepBoth') {
          usedProcNames.add((procName || incProc.processKey).trim().toLowerCase());
        }
        const addedProc = { ...incProc, name: procName };
        const targetIdx = nextProcesses.length;
        procIdxByKey.set(incProc.processKey, targetIdx);
        incomingProcessIndices.add(targetIdx);
        nextProcesses.push(addedProc);
        processesAdded += 1;
        nextActiveProcessId = addedProc.id;
      } else if (strategy === 'overwrite') {
        const preservedId = nextProcesses[existingIdx].id;
        incomingProcessIndices.add(existingIdx);
        nextProcesses[existingIdx] = {
          ...incProc,
          id: preservedId,
        };
        processesUpdated += 1;
        nextActiveProcessId = preservedId;
      } else if (strategy === 'rename_existing') {
        const requestedExisting = (rawRes?.newId || '').trim() || `${incProc.processKey}_old`;
        const renamedExistingKey = makeUniqueKey(requestedExisting, usedProcKeys);
        renamedExistingProcessKeys.set(incProc.processKey, renamedExistingKey);
        nextProcesses[existingIdx] = {
          ...nextProcesses[existingIdx],
          processKey: renamedExistingKey,
        };
        procIdxByKey.set(renamedExistingKey, existingIdx);
        usedProcNames.add((incProc.name || incProc.processKey).trim().toLowerCase());
        const newIdx = nextProcesses.length;
        procIdxByKey.set(incProc.processKey, newIdx);
        incomingProcessIndices.add(newIdx);
        nextProcesses.push(incProc);
        processesAdded += 1;
        nextActiveProcessId = incProc.id;
      } else if (strategy === 'rename_new') {
        const requestedNew = (rawRes?.newId || '').trim() || incProc.processKey;
        const uniqueKey = makeUniqueKey(requestedNew, usedProcKeys);
        renamedIncomingProcessKeys.set(incProc.processKey, uniqueKey);
        const uniqueName = makeUniqueDisplayName(incProc.name || uniqueKey, usedProcNames);
        const updatedPools = incProc.pools?.map((pool) => ({
          ...pool,
          processRef: pool.processRef === incProc.processKey ? uniqueKey : pool.processRef,
        }));
        const cloned = {
          ...incProc,
          id: `proc_${Math.random().toString(36).slice(2, 8)}`,
          processKey: uniqueKey,
          name: uniqueName,
          ...(updatedPools ? { pools: updatedPools } : {}),
        };
        const clonedIdx = nextProcesses.length;
        procIdxByKey.set(uniqueKey, clonedIdx);
        incomingProcessIndices.add(clonedIdx);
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
  const skippedIncomingNodeIds = new Set<string>();
  const drdIdMap = new Map<string, string>();
  const renamedExistingDecisionKeys = new Map<string, string>();
  const renamedIncomingDecisionKeys = new Map<string, string>();
  let nextDmnModel = current.dmnModel;
  let nextActiveDecisionId = current.activeDecisionId;

  if (hasDmn) {
    const baseDrds: DmnDrdGraph[] =
      current.dmnModel.drds && current.dmnModel.drds.length > 0
        ? [...current.dmnModel.drds]
        : [{ id: 'drd_main', name: `${current.name} DRD` }];
    const drdById = new Map(baseDrds.map((d) => [d.id, d]));
    const drdByName = new Map(baseDrds.map((d) => [d.name.toLowerCase(), d]));
    const usedDrdIds = new Set(baseDrds.map((d) => d.id));
    const usedDrdNames = new Set(baseDrds.map((d) => d.name.trim().toLowerCase()));
    let lastAddedDrdId: string | undefined;

    for (const incDrd of parsed.dmnModel.drds || []) {
      if (policy === 'keepBoth') {
        const newDrdId = makeUniqueKey(incDrd.id || 'drd_main', usedDrdIds);
        const newDrdName = makeUniqueDisplayName(incDrd.name || 'Imported DRD', usedDrdNames);
        const createdDrd: DmnDrdGraph = { id: newDrdId, name: newDrdName };
        drdIdMap.set(incDrd.id, newDrdId);
        baseDrds.push(createdDrd);
        drdById.set(newDrdId, createdDrd);
        drdByName.set(newDrdName.toLowerCase(), createdDrd);
        drdsAdded += 1;
        lastAddedDrdId = newDrdId;
      } else {
        const existingSameId = drdById.get(incDrd.id);
        const existingSameName = drdByName.get(incDrd.name.toLowerCase());
        if (existingSameId) {
          drdIdMap.set(incDrd.id, existingSameId.id);
        } else if (existingSameName) {
          drdIdMap.set(incDrd.id, existingSameName.id);
        } else {
          drdIdMap.set(incDrd.id, incDrd.id);
          usedDrdIds.add(incDrd.id);
          usedDrdNames.add(incDrd.name.trim().toLowerCase());
          baseDrds.push(incDrd);
          drdById.set(incDrd.id, incDrd);
          drdByName.set(incDrd.name.toLowerCase(), incDrd);
          drdsAdded += 1;
          lastAddedDrdId = incDrd.id;
        }
      }
    }

    if (policy === 'keepBoth' && drdsAdded === 0) {
      const fallbackDrdId = makeUniqueKey('drd_main', usedDrdIds);
      const fallbackDrdName = makeUniqueDisplayName('Imported DRD', usedDrdNames);
      const fallbackDrd: DmnDrdGraph = { id: fallbackDrdId, name: fallbackDrdName };
      baseDrds.push(fallbackDrd);
      drdById.set(fallbackDrdId, fallbackDrd);
      drdByName.set(fallbackDrdName.toLowerCase(), fallbackDrd);
      drdsAdded += 1;
      lastAddedDrdId = fallbackDrdId;
    }

    const resolveDrdId = (raw?: string): string | undefined =>
      raw ? drdIdMap.get(raw) || raw : lastAddedDrdId || baseDrds[0]?.id;

    // Merge Decisions
    const nextDecisions: DmnDecisionTable[] = [...current.dmnModel.decisions];
    const decIdxByKey = new Map(nextDecisions.map((d, i) => [d.decisionKey, i]));
    const usedDecKeys = new Set([
      ...nextDecisions.map((d) => d.decisionKey),
      ...parsed.dmnModel.decisions.map((d) => d.decisionKey),
    ]);
    const consumedDecConflicts = new Set<string>();
    const renamedIncomingById = new Map<string, { oldKey: string; newKey: string }>();

    for (const incDec of parsed.dmnModel.decisions) {
      const idx = decIdxByKey.get(incDec.decisionKey);
      const mappedDrdId = resolveDrdId(incDec.drdId);
      const conflictKey = `decision::${incDec.decisionKey}`;
      const rawRes =
        idx !== undefined && !consumedDecConflicts.has(conflictKey)
          ? resolutions?.[conflictKey]
          : undefined;
      if (rawRes) consumedDecConflicts.add(conflictKey);

      const rawStrategy =
        rawRes?.strategy ||
        (policy === 'overwrite' ? 'overwrite' : policy === 'keepBoth' ? 'rename_new' : 'skip');
      const strategy =
        policy === 'keepBoth' && rawStrategy !== 'rename_existing' ? 'rename_new' : rawStrategy;

      if (idx === undefined) {
        usedDecKeys.add(incDec.decisionKey);
        decIdxByKey.set(incDec.decisionKey, nextDecisions.length);
        nodeIdMap.set(incDec.id, incDec.id);
        nextDecisions.push({ ...incDec, drdId: mappedDrdId });
        decisionsAdded += 1;
        nextActiveDecisionId = incDec.id;
      } else if (strategy === 'overwrite') {
        const preservedId = nextDecisions[idx].id;
        nodeIdMap.set(incDec.id, preservedId);
        nextDecisions[idx] = {
          ...incDec,
          id: preservedId,
          drdId: mappedDrdId || nextDecisions[idx].drdId,
        };
        decisionsUpdated += 1;
        nextActiveDecisionId = preservedId;
      } else if (strategy === 'rename_existing') {
        const requestedExisting = (rawRes?.newId || '').trim() || `${incDec.decisionKey}_old`;
        const renamedExistingKey = makeUniqueKey(requestedExisting, usedDecKeys);
        renamedExistingDecisionKeys.set(incDec.decisionKey, renamedExistingKey);
        nextDecisions[idx] = {
          ...nextDecisions[idx],
          decisionKey: renamedExistingKey,
        };
        decIdxByKey.set(renamedExistingKey, idx);
        const newIdx = nextDecisions.length;
        decIdxByKey.set(incDec.decisionKey, newIdx);
        nodeIdMap.set(incDec.id, incDec.id);
        nextDecisions.push({ ...incDec, drdId: mappedDrdId });
        decisionsAdded += 1;
        nextActiveDecisionId = incDec.id;
      } else if (strategy === 'rename_new') {
        const requestedNew = (rawRes?.newId || '').trim() || incDec.decisionKey;
        const uniqueKey = makeUniqueKey(requestedNew, usedDecKeys);
        renamedIncomingDecisionKeys.set(incDec.decisionKey, uniqueKey);
        const newId = `dec_${Math.random().toString(36).slice(2, 8)}`;
        nodeIdMap.set(incDec.id, newId);
        renamedIncomingById.set(newId, { oldKey: incDec.decisionKey, newKey: uniqueKey });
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
        skippedIncomingNodeIds.add(incDec.id);
        skippedCount += 1;
      }
    }

    // Remap BPMN decisionRef & calledElement references if existing or incoming keys were renamed
    if (
      renamedExistingDecisionKeys.size > 0 ||
      renamedIncomingDecisionKeys.size > 0 ||
      renamedExistingProcessKeys.size > 0 ||
      renamedIncomingProcessKeys.size > 0
    ) {
      for (let i = 0; i < nextProcesses.length; i++) {
        const isAddedFromIncoming = incomingProcessIndices.has(i);
        const decMap = isAddedFromIncoming
          ? renamedIncomingDecisionKeys
          : renamedExistingDecisionKeys;
        const procMap = isAddedFromIncoming
          ? renamedIncomingProcessKeys
          : renamedExistingProcessKeys;
        if (decMap.size === 0 && procMap.size === 0) continue;
        nextProcesses[i] = {
          ...nextProcesses[i],
          nodes: nextProcesses[i].nodes.map((n) => ({
            ...n,
            ...(n.decisionRef && decMap.has(n.decisionRef)
              ? { decisionRef: decMap.get(n.decisionRef) }
              : {}),
            ...(n.calledElement && procMap.has(n.calledElement)
              ? { calledElement: procMap.get(n.calledElement) }
              : {}),
          })),
        };
      }
    }

    // Merge InputData
    const nextInputData: DmnInputData[] = [...current.dmnModel.inputData];
    const inpIdxByKey = new Map(nextInputData.map((i, idx) => [i.key, idx]));
    const usedInpKeys = new Set([
      ...nextInputData.map((i) => i.key),
      ...parsed.dmnModel.inputData.map((i) => i.key),
    ]);
    const consumedInpConflicts = new Set<string>();
    for (const incInp of parsed.dmnModel.inputData) {
      const idx = inpIdxByKey.get(incInp.key);
      const mappedDrdId = resolveDrdId(incInp.drdId);
      const conflictKey = `inputData::${incInp.key}`;
      const rawRes =
        idx !== undefined && !consumedInpConflicts.has(conflictKey)
          ? resolutions?.[conflictKey]
          : undefined;
      if (rawRes) consumedInpConflicts.add(conflictKey);
      const rawStrategy =
        rawRes?.strategy ||
        (policy === 'overwrite' ? 'overwrite' : policy === 'keepBoth' ? 'rename_new' : 'skip');
      const strategy =
        policy === 'keepBoth' && rawStrategy !== 'rename_existing' ? 'rename_new' : rawStrategy;

      if (idx === undefined) {
        usedInpKeys.add(incInp.key);
        inpIdxByKey.set(incInp.key, nextInputData.length);
        nodeIdMap.set(incInp.id, incInp.id);
        nextInputData.push({ ...incInp, drdId: mappedDrdId });
      } else if (strategy === 'overwrite') {
        const preservedId = nextInputData[idx].id;
        nodeIdMap.set(incInp.id, preservedId);
        nextInputData[idx] = {
          ...incInp,
          id: preservedId,
          drdId: mappedDrdId || nextInputData[idx].drdId,
        };
      } else if (strategy === 'rename_existing') {
        const requestedExisting = (rawRes?.newId || '').trim() || `${incInp.key}_old`;
        const renamedExistingKey = makeUniqueKey(requestedExisting, usedInpKeys);
        nextInputData[idx] = { ...nextInputData[idx], key: renamedExistingKey };
        inpIdxByKey.set(renamedExistingKey, idx);
        inpIdxByKey.set(incInp.key, nextInputData.length);
        nodeIdMap.set(incInp.id, incInp.id);
        nextInputData.push({ ...incInp, drdId: mappedDrdId });
      } else if (strategy === 'rename_new') {
        const requestedNew = (rawRes?.newId || '').trim() || incInp.key;
        const uniqueKey = makeUniqueKey(requestedNew, usedInpKeys);
        const newId = `inp_${Math.random().toString(36).slice(2, 8)}`;
        nodeIdMap.set(incInp.id, newId);
        inpIdxByKey.set(uniqueKey, nextInputData.length);
        nextInputData.push({ ...incInp, id: newId, key: uniqueKey, drdId: mappedDrdId });
      } else {
        nodeIdMap.set(incInp.id, nextInputData[idx].id);
        skippedIncomingNodeIds.add(incInp.id);
        skippedCount += 1;
      }
    }

    // Merge KnowledgeSources
    const nextKnowledgeSources: DmnKnowledgeSource[] = [...current.dmnModel.knowledgeSources];
    const ksIdxByKey = new Map(nextKnowledgeSources.map((k, idx) => [k.key, idx]));
    const usedKsKeys = new Set([
      ...nextKnowledgeSources.map((k) => k.key),
      ...parsed.dmnModel.knowledgeSources.map((k) => k.key),
    ]);
    const consumedKsConflicts = new Set<string>();
    for (const incKs of parsed.dmnModel.knowledgeSources) {
      const idx = ksIdxByKey.get(incKs.key);
      const mappedDrdId = resolveDrdId(incKs.drdId);
      const conflictKey = `knowledgeSource::${incKs.key}`;
      const rawRes =
        idx !== undefined && !consumedKsConflicts.has(conflictKey)
          ? resolutions?.[conflictKey]
          : undefined;
      if (rawRes) consumedKsConflicts.add(conflictKey);
      const rawStrategy =
        rawRes?.strategy ||
        (policy === 'overwrite' ? 'overwrite' : policy === 'keepBoth' ? 'rename_new' : 'skip');
      const strategy =
        policy === 'keepBoth' && rawStrategy !== 'rename_existing' ? 'rename_new' : rawStrategy;

      if (idx === undefined) {
        usedKsKeys.add(incKs.key);
        ksIdxByKey.set(incKs.key, nextKnowledgeSources.length);
        nodeIdMap.set(incKs.id, incKs.id);
        nextKnowledgeSources.push({ ...incKs, drdId: mappedDrdId });
      } else if (strategy === 'overwrite') {
        const preservedId = nextKnowledgeSources[idx].id;
        nodeIdMap.set(incKs.id, preservedId);
        nextKnowledgeSources[idx] = {
          ...incKs,
          id: preservedId,
          drdId: mappedDrdId || nextKnowledgeSources[idx].drdId,
        };
      } else if (strategy === 'rename_existing') {
        const requestedExisting = (rawRes?.newId || '').trim() || `${incKs.key}_old`;
        const renamedExistingKey = makeUniqueKey(requestedExisting, usedKsKeys);
        nextKnowledgeSources[idx] = { ...nextKnowledgeSources[idx], key: renamedExistingKey };
        ksIdxByKey.set(renamedExistingKey, idx);
        ksIdxByKey.set(incKs.key, nextKnowledgeSources.length);
        nodeIdMap.set(incKs.id, incKs.id);
        nextKnowledgeSources.push({ ...incKs, drdId: mappedDrdId });
      } else if (strategy === 'rename_new') {
        const requestedNew = (rawRes?.newId || '').trim() || incKs.key;
        const uniqueKey = makeUniqueKey(requestedNew, usedKsKeys);
        const newId = `ks_${Math.random().toString(36).slice(2, 8)}`;
        nodeIdMap.set(incKs.id, newId);
        ksIdxByKey.set(uniqueKey, nextKnowledgeSources.length);
        nextKnowledgeSources.push({ ...incKs, id: newId, key: uniqueKey, drdId: mappedDrdId });
      } else {
        nodeIdMap.set(incKs.id, nextKnowledgeSources[idx].id);
        skippedIncomingNodeIds.add(incKs.id);
        skippedCount += 1;
      }
    }

    // Merge BKMs, DecisionServices, and TextAnnotations
    const nextBkms = [...(current.dmnModel.businessKnowledgeModels || [])];
    const bkmIdx = new Map(nextBkms.map((b, i) => [b.key, i]));
    const usedBkmKeys = new Set([
      ...nextBkms.map((b) => b.key),
      ...(parsed.dmnModel.businessKnowledgeModels || []).map((b) => b.key),
    ]);
    const consumedBkmConflicts = new Set<string>();
    for (const inc of parsed.dmnModel.businessKnowledgeModels || []) {
      const idx = bkmIdx.get(inc.key);
      const drdId = resolveDrdId(inc.drdId);
      const conflictKey = `bkm::${inc.key}`;
      const rawRes =
        idx !== undefined && !consumedBkmConflicts.has(conflictKey)
          ? resolutions?.[conflictKey]
          : undefined;
      if (rawRes) consumedBkmConflicts.add(conflictKey);
      const rawStrategy =
        rawRes?.strategy ||
        (policy === 'overwrite' ? 'overwrite' : policy === 'keepBoth' ? 'rename_new' : 'skip');
      const strategy =
        policy === 'keepBoth' && rawStrategy !== 'rename_existing' ? 'rename_new' : rawStrategy;

      if (idx === undefined) {
        usedBkmKeys.add(inc.key);
        bkmIdx.set(inc.key, nextBkms.length);
        nodeIdMap.set(inc.id, inc.id);
        nextBkms.push({ ...inc, drdId });
      } else if (strategy === 'overwrite') {
        nodeIdMap.set(inc.id, nextBkms[idx].id);
        nextBkms[idx] = { ...inc, id: nextBkms[idx].id, drdId: drdId || nextBkms[idx].drdId };
      } else if (strategy === 'rename_existing') {
        const requestedExisting = (rawRes?.newId || '').trim() || `${inc.key}_old`;
        const renamedExistingKey = makeUniqueKey(requestedExisting, usedBkmKeys);
        nextBkms[idx] = { ...nextBkms[idx], key: renamedExistingKey };
        bkmIdx.set(renamedExistingKey, idx);
        bkmIdx.set(inc.key, nextBkms.length);
        nodeIdMap.set(inc.id, inc.id);
        nextBkms.push({ ...inc, drdId });
      } else if (strategy === 'rename_new') {
        const requestedNew = (rawRes?.newId || '').trim() || inc.key;
        const uniqueKey = makeUniqueKey(requestedNew, usedBkmKeys);
        const newId = `bkm_${Math.random().toString(36).slice(2, 8)}`;
        nodeIdMap.set(inc.id, newId);
        bkmIdx.set(uniqueKey, nextBkms.length);
        nextBkms.push({ ...inc, id: newId, key: uniqueKey, drdId });
      } else {
        nodeIdMap.set(inc.id, nextBkms[idx].id);
        skippedIncomingNodeIds.add(inc.id);
        skippedCount += 1;
      }
    }

    const nextDs = [...(current.dmnModel.decisionServices || [])];
    const dsIdx = new Map(nextDs.map((s, i) => [s.key, i]));
    const usedDsKeys = new Set([
      ...nextDs.map((s) => s.key),
      ...(parsed.dmnModel.decisionServices || []).map((s) => s.key),
    ]);
    const consumedDsConflicts = new Set<string>();
    const remapDsKeys = (keys?: string[]) =>
      keys?.map((k) => renamedIncomingDecisionKeys.get(k) || k);
    for (const inc of parsed.dmnModel.decisionServices || []) {
      const idx = dsIdx.get(inc.key);
      const drdId = resolveDrdId(inc.drdId);
      const conflictKey = `decisionService::${inc.key}`;
      const rawRes =
        idx !== undefined && !consumedDsConflicts.has(conflictKey)
          ? resolutions?.[conflictKey]
          : undefined;
      if (rawRes) consumedDsConflicts.add(conflictKey);
      const rawStrategy =
        rawRes?.strategy ||
        (policy === 'overwrite' ? 'overwrite' : policy === 'keepBoth' ? 'rename_new' : 'skip');
      const strategy =
        policy === 'keepBoth' && rawStrategy !== 'rename_existing' ? 'rename_new' : rawStrategy;
      const incMapped = {
        ...inc,
        outputDecisionKeys: remapDsKeys(inc.outputDecisionKeys),
        encapsulatedDecisionKeys: remapDsKeys(inc.encapsulatedDecisionKeys),
      };

      if (idx === undefined) {
        usedDsKeys.add(inc.key);
        dsIdx.set(inc.key, nextDs.length);
        nodeIdMap.set(inc.id, inc.id);
        nextDs.push({ ...incMapped, drdId });
      } else if (strategy === 'overwrite') {
        nodeIdMap.set(inc.id, nextDs[idx].id);
        nextDs[idx] = { ...incMapped, id: nextDs[idx].id, drdId: drdId || nextDs[idx].drdId };
      } else if (strategy === 'rename_existing') {
        const requestedExisting = (rawRes?.newId || '').trim() || `${inc.key}_old`;
        const renamedExistingKey = makeUniqueKey(requestedExisting, usedDsKeys);
        nextDs[idx] = { ...nextDs[idx], key: renamedExistingKey };
        dsIdx.set(renamedExistingKey, idx);
        dsIdx.set(inc.key, nextDs.length);
        nodeIdMap.set(inc.id, inc.id);
        nextDs.push({ ...incMapped, drdId });
      } else if (strategy === 'rename_new') {
        const requestedNew = (rawRes?.newId || '').trim() || inc.key;
        const uniqueKey = makeUniqueKey(requestedNew, usedDsKeys);
        const newId = `ds_${Math.random().toString(36).slice(2, 8)}`;
        nodeIdMap.set(inc.id, newId);
        dsIdx.set(uniqueKey, nextDs.length);
        nextDs.push({ ...incMapped, id: newId, key: uniqueKey, drdId });
      } else {
        nodeIdMap.set(inc.id, nextDs[idx].id);
        skippedIncomingNodeIds.add(inc.id);
        skippedCount += 1;
      }
    }

    const nextAnns = [...(current.dmnModel.textAnnotations || [])];
    const annIdx = new Map(nextAnns.map((a, i) => [a.key, i]));
    const usedAnnKeys = new Set([
      ...nextAnns.map((a) => a.key),
      ...(parsed.dmnModel.textAnnotations || []).map((a) => a.key),
    ]);
    for (const inc of parsed.dmnModel.textAnnotations || []) {
      const idx = annIdx.get(inc.key);
      const drdId = resolveDrdId(inc.drdId);
      if (idx === undefined) {
        usedAnnKeys.add(inc.key);
        annIdx.set(inc.key, nextAnns.length);
        nodeIdMap.set(inc.id, inc.id);
        nextAnns.push({ ...inc, drdId });
      } else if (policy === 'overwrite') {
        nodeIdMap.set(inc.id, nextAnns[idx].id);
        nextAnns[idx] = { ...inc, id: nextAnns[idx].id, drdId: drdId || nextAnns[idx].drdId };
      } else if (policy === 'keepBoth') {
        const uniqueKey = makeUniqueKey(inc.key, usedAnnKeys);
        const newId = `dta_${Math.random().toString(36).slice(2, 8)}`;
        nodeIdMap.set(inc.id, newId);
        annIdx.set(uniqueKey, nextAnns.length);
        nextAnns.push({ ...inc, id: newId, key: uniqueKey, drdId });
      } else {
        nodeIdMap.set(inc.id, nextAnns[idx].id);
        skippedIncomingNodeIds.add(inc.id);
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
      if (skippedIncomingNodeIds.has(r.targetDecisionId)) continue;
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
      if (
        skippedIncomingNodeIds.has(a.sourceId) &&
        skippedIncomingNodeIds.has(a.targetId)
      ) {
        continue;
      }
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

    // Sync output schemaPaths & resultVariable on decisions whose decisionKey was renamed during merge
    const renamedExistingById = new Map<string, { oldKey: string; newKey: string }>();
    if (renamedExistingDecisionKeys.size > 0) {
      for (const curDec of current.dmnModel.decisions) {
        const newKey = renamedExistingDecisionKeys.get(curDec.decisionKey);
        if (newKey) {
          renamedExistingById.set(curDec.id, { oldKey: curDec.decisionKey, newKey });
        }
      }
    }

    const remapDecisionOutputsForKeyRename = (
      dec: DmnDecisionTable,
      oldKey: string,
      newKey: string
    ): DmnDecisionTable => {
      const nextOutKey = toLinkedOutputIdentifier(newKey, [], newKey);
      const replacePrefix = (p?: string) => {
        if (!p) return p;
        if (p === oldKey) return nextOutKey;
        if (p.startsWith(`${oldKey}.`)) return `${nextOutKey}${p.slice(oldKey.length)}`;
        return p;
      };
      return {
        ...dec,
        resultVariable: replacePrefix(dec.resultVariable),
        outputs: dec.outputs.map((o) => ({
          ...o,
          schemaPath: replacePrefix(o.schemaPath) || o.schemaPath,
          name: o.schemaPath === oldKey && o.name === oldKey ? nextOutKey : o.name,
        })),
      };
    };

    // Remap requiredDecisionId references on imported decisions & renamed output schemaPaths
    const remappedDecisions = nextDecisions.map((d) => {
      let updated: DmnDecisionTable = {
        ...d,
        inputs: d.inputs.map((inp) => ({
          ...inp,
          requiredDecisionId:
            inp.requiredDecisionId && nodeIdMap.has(inp.requiredDecisionId)
              ? nodeIdMap.get(inp.requiredDecisionId)
              : inp.requiredDecisionId,
        })),
      };
      const exRename = renamedExistingById.get(d.id);
      if (exRename) {
        updated = remapDecisionOutputsForKeyRename(updated, exRename.oldKey, exRename.newKey);
      } else {
        const incRename = renamedIncomingById.get(d.id);
        if (incRename) {
          updated = remapDecisionOutputsForKeyRename(updated, incRename.oldKey, incRename.newKey);
        }
      }
      return updated;
    });

    const nextActiveDrdId =
      lastAddedDrdId ||
      (nextActiveDecisionId
        ? remappedDecisions.find((d) => d.id === nextActiveDecisionId)?.drdId
        : undefined) ||
      current.dmnModel.activeDrdId;

    nextDmnModel = {
      ...current.dmnModel,
      drds: baseDrds,
      activeDrdId: nextActiveDrdId,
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
  const applyDecisionKeyRenamesToSchemaFields = (
    fields: SchemaField[],
    decisionsList: DmnDecisionTable[],
    renamedKeys: Map<string, string>
  ): SchemaField[] => {
    if (renamedKeys.size === 0) return fields;
    const decById = new Map(decisionsList.map((d) => [d.id, d]));
    return fields.map((f) => {
      if (f.sourceKind === 'dmnOutput' && f.sourceRef && isGeneratedOutputObject(f)) {
        const dec = decById.get(f.sourceRef);
        const newKey = dec ? renamedKeys.get(dec.decisionKey) : undefined;
        if (newKey) {
          const nextName = toLinkedOutputIdentifier(
            newKey,
            fields.filter((x) => x.id !== f.id).map((x) => x.name),
            f.name
          );
          return { ...f, name: nextName };
        }
      }
      return f;
    });
  };

  const preparedExistingFields = applyDecisionKeyRenamesToSchemaFields(
    current.schema.fields,
    current.dmnModel.decisions,
    renamedExistingDecisionKeys
  );
  const preparedIncomingFields = applyDecisionKeyRenamesToSchemaFields(
    parsed.schema.fields,
    parsed.dmnModel.decisions,
    renamedIncomingDecisionKeys
  );

  const shouldMergeSchema =
    hasSchema || hasBpmn || hasDmn || parsed.schema.fields.length > 0;
  const nextSchema: ProcessSchema = shouldMergeSchema
    ? {
        ...current.schema,
        fields: mergeSchemaFields(
          preparedExistingFields,
          preparedIncomingFields,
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
