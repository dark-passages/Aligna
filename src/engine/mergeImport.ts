import {
  getDmnAssociationXmlId,
  getDmnRequirementXmlId,
  ImportedFilesSummary,
  ParsedDrdSlotMeta,
  ParsedImportBundle,
  parseCamundaFilesForMerge,
} from './camundaXml';
import { mergeConsistencyRules } from './consistencyRules';
import { ensureDmnDrds } from './dmnDefaults';
import { formatBpmnNodeTypeLabel } from './referenceSync';
import {
  isGeneratedOutputObject,
  mergeSchemaFieldTrees,
  toLinkedOutputIdentifier,
} from './schemaSync';
import { UploadedModelFile } from './zipUpload';
import {
  BpmnAssociation,
  BpmnEdge,
  BpmnNode,
  BpmnPool,
  BpmnProcess,
  BpmnTextAnnotation,
  DatabaseSource,
  DmnAssociationEdge,
  DmnBusinessKnowledgeModel,
  DmnDecisionService,
  DmnDecisionTable,
  DmnDrdGraph,
  DmnInputData,
  DmnKnowledgeSource,
  DmnModel,
  DmnRequirementEdge,
  DmnTextAnnotation,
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
  | 'bpmnElement'
  | 'bpmnConnection'
  | 'drd'
  | 'decision'
  | 'expression'
  | 'inputData'
  | 'knowledgeSource'
  | 'bkm'
  | 'decisionService'
  | 'dmnAnnotation'
  | 'dmnConnection';

export interface ImportConflict {
  conflictKey: string;
  category: ImportConflictCategory;
  categoryLabel: string;
  id: string;
  existingName: string;
  incomingName: string;
  existingParentName?: string;
  incomingParentName?: string;
  existingDetail?: string;
  incomingDetail?: string;
  allowOverwrite: boolean;
  isIntraImport?: boolean;
  suggestedExistingId: string;
  suggestedNewId: string;
  namespaceGroup: 'bpmnProcess' | 'bpmnElement' | 'drd' | 'dmn';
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
  const clean = baseKey.trim() || 'id';
  if (!usedKeys.has(clean)) {
    usedKeys.add(clean);
    return clean;
  }
  let suffix = 2;
  while (usedKeys.has(`${clean}_${suffix}`)) {
    suffix += 1;
  }
  const unique = `${clean}_${suffix}`;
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

function formatRequirementKindLabel(kind: DmnRequirementEdge['kind']): string {
  switch (kind) {
    case 'requiredDecision':
      return 'Decision Requirement';
    case 'requiredInput':
      return 'Input Data Requirement';
    case 'authorityRequirement':
      return 'Authority Requirement';
    case 'knowledgeRequirement':
      return 'Knowledge Requirement';
    default:
      return 'Requirement';
  }
}

function formatBpmnAssociationKindLabel(kind: BpmnAssociation['kind']): string {
  switch (kind) {
    case 'messageFlow':
      return 'Message Flow';
    case 'dataInputAssociation':
      return 'Data Input Association';
    case 'dataOutputAssociation':
      return 'Data Output Association';
    default:
      return 'Association';
  }
}

function buildDmnNodeNameMap(dmn: {
  decisions: DmnDecisionTable[];
  inputData: DmnInputData[];
  knowledgeSources: DmnKnowledgeSource[];
  businessKnowledgeModels?: DmnBusinessKnowledgeModel[];
  decisionServices?: DmnDecisionService[];
  textAnnotations?: DmnTextAnnotation[];
}): Map<string, string> {
  const map = new Map<string, string>();
  for (const d of dmn.decisions) map.set(d.id, d.name || d.decisionKey);
  for (const i of dmn.inputData) map.set(i.id, i.name || i.key);
  for (const k of dmn.knowledgeSources) map.set(k.id, k.name || k.key);
  for (const b of dmn.businessKnowledgeModels || []) map.set(b.id, b.name || b.key);
  for (const s of dmn.decisionServices || []) map.set(s.id, s.name || s.key);
  for (const a of dmn.textAnnotations || []) {
    const short = a.text?.trim().slice(0, 32);
    map.set(a.id, short || a.key);
  }
  return map;
}

function buildBpmnElementLabelMap(proc: BpmnProcess): Map<string, string> {
  const map = new Map<string, string>();
  for (const n of proc.nodes) map.set(n.id, n.name || n.elementId);
  for (const p of proc.pools || []) {
    map.set(p.id, p.name || p.elementId);
    for (const l of p.lanes) map.set(l.id, l.name || l.elementId);
  }
  for (const a of proc.textAnnotations || []) {
    const short = a.text?.trim().slice(0, 32);
    map.set(a.id, short || a.elementId);
  }
  return map;
}

function formatBpmnEdgeHumanName(
  edge: BpmnEdge,
  labelMap: Map<string, string>
): string {
  const src = labelMap.get(edge.sourceId) || edge.sourceId;
  const tgt = labelMap.get(edge.targetId) || edge.targetId;
  const route = `${src} → ${tgt}`;
  return edge.name?.trim() ? `${edge.name.trim()} (${route})` : route;
}

function formatBpmnAssocHumanName(
  assoc: BpmnAssociation,
  labelMap: Map<string, string>
): string {
  const src = labelMap.get(assoc.sourceId) || assoc.sourceId;
  const tgt = labelMap.get(assoc.targetId) || assoc.targetId;
  const route = `${src} → ${tgt}`;
  return assoc.name?.trim() ? `${assoc.name.trim()} (${route})` : route;
}

function collectAllBpmnElementIdsFromProcesses(processes: BpmnProcess[]): Set<string> {
  const ids = new Set<string>();
  for (const p of processes) {
    for (const n of p.nodes) ids.add(n.elementId);
    for (const pool of p.pools || []) {
      ids.add(pool.elementId);
      for (const l of pool.lanes) ids.add(l.elementId);
    }
    for (const a of p.textAnnotations || []) ids.add(a.elementId);
    for (const e of p.edges) ids.add(e.elementId);
    for (const assoc of p.associations || []) ids.add(assoc.elementId);
  }
  return ids;
}

function collectAllDmnXmlIdsFromModel(dmn: DmnModel): Set<string> {
  const ids = new Set<string>();
  for (const d of dmn.decisions) ids.add(d.decisionKey);
  for (const i of dmn.inputData) ids.add(i.key);
  for (const k of dmn.knowledgeSources) ids.add(k.key);
  for (const b of dmn.businessKnowledgeModels || []) ids.add(b.key);
  for (const s of dmn.decisionServices || []) ids.add(s.key);
  for (const a of dmn.textAnnotations || []) ids.add(a.key);
  for (const r of dmn.requirements) ids.add(getDmnRequirementXmlId(r));
  for (const a of dmn.associations || []) ids.add(getDmnAssociationXmlId(a));
  return ids;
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

interface BpmnRegistryEntry {
  category: 'bpmnElement' | 'bpmnConnection';
  categoryLabel: string;
  name: string;
  detail: string;
  parentProcessKey: string;
  parentName: string;
  isExisting: boolean;
}

interface DmnRegistryEntry {
  category: Exclude<
    ImportConflictCategory,
    'process' | 'bpmnElement' | 'bpmnConnection' | 'drd'
  >;
  categoryLabel: string;
  name: string;
  detail: string;
  parentDrdXmlId: string;
  parentDrdName: string;
  isExisting: boolean;
}

function detectImportConflictsFromBundle(
  current: WorkspaceProject | null,
  bundle: ParsedImportBundle,
  hasBpmn: boolean,
  hasDmn: boolean
): ImportConflict[] {
  const conflicts: ImportConflict[] = [];
  const conflictKeyCounts = new Map<string, number>();
  const allocateConflictKey = (base: string): string => {
    const n = (conflictKeyCounts.get(base) || 0) + 1;
    conflictKeyCounts.set(base, n);
    return n === 1 ? base : `${base}::${n}`;
  };

  if (hasBpmn) {
    const existingProcKeys = new Set((current?.processes || []).map((p) => p.processKey));
    const procRegistry = new Map<
      string,
      { name: string; parentName: string; isExisting: boolean }
    >();
    const bpmnElRegistry = new Map<string, BpmnRegistryEntry>();

    for (const p of current?.processes || []) {
      const procName = p.name || p.processKey;
      procRegistry.set(p.processKey, {
        name: procName,
        parentName: current?.name || 'Current Workspace',
        isExisting: true,
      });
      const labelMap = buildBpmnElementLabelMap(p);
      for (const n of p.nodes) {
        bpmnElRegistry.set(n.elementId, {
          category: 'bpmnElement',
          categoryLabel: 'BPMN Element',
          name: n.name || n.elementId,
          detail: formatBpmnNodeTypeLabel(n.type),
          parentProcessKey: p.processKey,
          parentName: procName,
          isExisting: true,
        });
      }
      for (const pool of p.pools || []) {
        bpmnElRegistry.set(pool.elementId, {
          category: 'bpmnElement',
          categoryLabel: 'BPMN Element',
          name: pool.name || pool.elementId,
          detail: 'Pool',
          parentProcessKey: p.processKey,
          parentName: procName,
          isExisting: true,
        });
        for (const lane of pool.lanes) {
          bpmnElRegistry.set(lane.elementId, {
            category: 'bpmnElement',
            categoryLabel: 'BPMN Element',
            name: lane.name || lane.elementId,
            detail: 'Lane',
            parentProcessKey: p.processKey,
            parentName: procName,
            isExisting: true,
          });
        }
      }
      for (const ann of p.textAnnotations || []) {
        bpmnElRegistry.set(ann.elementId, {
          category: 'bpmnElement',
          categoryLabel: 'BPMN Element',
          name: ann.text?.trim().slice(0, 40) || ann.elementId,
          detail: 'Text Annotation',
          parentProcessKey: p.processKey,
          parentName: procName,
          isExisting: true,
        });
      }
      for (const edge of p.edges) {
        bpmnElRegistry.set(edge.elementId, {
          category: 'bpmnConnection',
          categoryLabel: 'BPMN Connection',
          name: formatBpmnEdgeHumanName(edge, labelMap),
          detail: 'Sequence Flow',
          parentProcessKey: p.processKey,
          parentName: procName,
          isExisting: true,
        });
      }
      for (const assoc of p.associations || []) {
        bpmnElRegistry.set(assoc.elementId, {
          category: 'bpmnConnection',
          categoryLabel: 'BPMN Connection',
          name: formatBpmnAssocHumanName(assoc, labelMap),
          detail: formatBpmnAssociationKindLabel(assoc.kind),
          parentProcessKey: p.processKey,
          parentName: procName,
          isExisting: true,
        });
      }
    }

    const reservedProcKeys = new Set([
      ...procRegistry.keys(),
      ...bundle.project.processes.map((p) => p.processKey),
    ]);
    const reservedBpmnElIds = new Set([
      ...bpmnElRegistry.keys(),
      ...collectAllBpmnElementIdsFromProcesses(bundle.project.processes),
    ]);

    for (const incProc of bundle.project.processes) {
      const incProcName = incProc.name || incProc.processKey;
      const incFileName = bundle.processSourceFiles.get(incProc.id) || 'BPMN File';
      const existingProc = procRegistry.get(incProc.processKey);
      const isSameKeyAsWorkspaceProc = existingProcKeys.has(incProc.processKey);

      if (existingProc) {
        const conflictKey = allocateConflictKey(`process::${incProc.processKey}`);
        conflicts.push({
          conflictKey,
          category: 'process',
          categoryLabel: 'BPMN Process',
          id: incProc.processKey,
          existingName: existingProc.name,
          incomingName: incProcName,
          existingParentName: existingProc.parentName,
          incomingParentName: incFileName,
          allowOverwrite: true,
          isIntraImport: !existingProc.isExisting,
          suggestedExistingId: makeUniqueKey(`${incProc.processKey}_old`, reservedProcKeys),
          suggestedNewId: makeUniqueKey(incProc.processKey, reservedProcKeys),
          namespaceGroup: 'bpmnProcess',
        });
      } else {
        procRegistry.set(incProc.processKey, {
          name: incProcName,
          parentName: incFileName,
          isExisting: false,
        });
      }

      const incLabelMap = buildBpmnElementLabelMap(incProc);
      const checkBpmnItem = (
        elId: string,
        category: 'bpmnElement' | 'bpmnConnection',
        categoryLabel: string,
        itemName: string,
        detail: string
      ) => {
        const existingEntry = bpmnElRegistry.get(elId);
        if (!existingEntry) {
          bpmnElRegistry.set(elId, {
            category,
            categoryLabel,
            name: itemName,
            detail,
            parentProcessKey: incProc.processKey,
            parentName: incProcName,
            isExisting: false,
          });
          return;
        }
        // If updating the exact same process from workspace, skip prompting 50 identical child elements
        // (if the user chooses Keep Both on the process, child element IDs are cleanly uniquified automatically).
        if (
          existingEntry.isExisting &&
          isSameKeyAsWorkspaceProc &&
          existingEntry.parentProcessKey === incProc.processKey
        ) {
          return;
        }
        const conflictKey = allocateConflictKey(`${category}::${elId}`);
        conflicts.push({
          conflictKey,
          category,
          categoryLabel,
          id: elId,
          existingName: existingEntry.name,
          incomingName: itemName,
          existingParentName: existingEntry.parentName,
          incomingParentName: incProcName,
          existingDetail: existingEntry.detail,
          incomingDetail: detail,
          allowOverwrite: false,
          isIntraImport: !existingEntry.isExisting,
          suggestedExistingId: makeUniqueKey(`${elId}_old`, reservedBpmnElIds),
          suggestedNewId: makeUniqueKey(elId, reservedBpmnElIds),
          namespaceGroup: 'bpmnElement',
        });
      };

      for (const n of incProc.nodes) {
        checkBpmnItem(
          n.elementId,
          'bpmnElement',
          'BPMN Element',
          n.name || n.elementId,
          formatBpmnNodeTypeLabel(n.type)
        );
      }
      for (const pool of incProc.pools || []) {
        checkBpmnItem(
          pool.elementId,
          'bpmnElement',
          'BPMN Element',
          pool.name || pool.elementId,
          'Pool'
        );
        for (const lane of pool.lanes) {
          checkBpmnItem(
            lane.elementId,
            'bpmnElement',
            'BPMN Element',
            lane.name || lane.elementId,
            'Lane'
          );
        }
      }
      for (const ann of incProc.textAnnotations || []) {
        checkBpmnItem(
          ann.elementId,
          'bpmnElement',
          'BPMN Element',
          ann.text?.trim().slice(0, 40) || ann.elementId,
          'Text Annotation'
        );
      }
      for (const edge of incProc.edges) {
        checkBpmnItem(
          edge.elementId,
          'bpmnConnection',
          'BPMN Connection',
          formatBpmnEdgeHumanName(edge, incLabelMap),
          'Sequence Flow'
        );
      }
      for (const assoc of incProc.associations || []) {
        checkBpmnItem(
          assoc.elementId,
          'bpmnConnection',
          'BPMN Connection',
          formatBpmnAssocHumanName(assoc, incLabelMap),
          formatBpmnAssociationKindLabel(assoc.kind)
        );
      }
    }
  }

  if (hasDmn) {
    const existingDrds = current ? ensureDmnDrds(current.dmnModel).drds : [];
    const defaultExistingDrd = existingDrds[0];
    const existingDrdById = new Map(existingDrds.map((d) => [d.id, d]));
    const drdRegistry = new Map<
      string,
      { name: string; parentName: string; isExisting: boolean }
    >();
    for (const d of existingDrds) {
      drdRegistry.set(d.id, {
        name: d.name || d.id,
        parentName: current?.name || 'Current Workspace',
        isExisting: true,
      });
    }

    const reservedDrdIds = new Set([
      ...drdRegistry.keys(),
      ...bundle.drdSlots.map((s) => s.xmlId),
    ]);

    for (const slot of bundle.drdSlots) {
      const existingDrd = drdRegistry.get(slot.xmlId);
      if (existingDrd) {
        const conflictKey = allocateConflictKey(`drd::${slot.xmlId}`);
        conflicts.push({
          conflictKey,
          category: 'drd',
          categoryLabel: 'DRD Diagram',
          id: slot.xmlId,
          existingName: existingDrd.name,
          incomingName: slot.name,
          existingParentName: existingDrd.parentName,
          incomingParentName: slot.sourceFileName,
          allowOverwrite: true,
          isIntraImport: !existingDrd.isExisting,
          suggestedExistingId: makeUniqueKey(`${slot.xmlId}_old`, reservedDrdIds),
          suggestedNewId: makeUniqueKey(slot.xmlId, reservedDrdIds),
          namespaceGroup: 'drd',
        });
      } else {
        drdRegistry.set(slot.xmlId, {
          name: slot.name,
          parentName: slot.sourceFileName,
          isExisting: false,
        });
      }
    }

    const dmnXmlRegistry = new Map<string, DmnRegistryEntry>();
    if (current) {
      const existingNodeNames = buildDmnNodeNameMap(current.dmnModel);
      const getExistingDrdMeta = (drdId?: string) => {
        const resolved = drdId
          ? existingDrdById.get(drdId) || defaultExistingDrd
          : defaultExistingDrd;
        return {
          xmlId: resolved?.id || 'drd_main',
          name: resolved?.name || current.dmnModel.name || 'DRD',
        };
      };

      for (const dec of current.dmnModel.decisions) {
        const isExpr = dec.decisionKind === 'literalExpression';
        const dm = getExistingDrdMeta(dec.drdId);
        dmnXmlRegistry.set(dec.decisionKey, {
          category: isExpr ? 'expression' : 'decision',
          categoryLabel: isExpr ? 'FEEL Expression' : 'DMN Decision Table',
          name: dec.name || dec.decisionKey,
          detail: isExpr ? 'FEEL Expression' : 'DMN Decision Table',
          parentDrdXmlId: dm.xmlId,
          parentDrdName: dm.name,
          isExisting: true,
        });
      }
      for (const inp of current.dmnModel.inputData) {
        const dm = getExistingDrdMeta(inp.drdId);
        dmnXmlRegistry.set(inp.key, {
          category: 'inputData',
          categoryLabel: 'DRD Input Data',
          name: inp.name || inp.key,
          detail: 'Input Data',
          parentDrdXmlId: dm.xmlId,
          parentDrdName: dm.name,
          isExisting: true,
        });
      }
      for (const ks of current.dmnModel.knowledgeSources) {
        const dm = getExistingDrdMeta(ks.drdId);
        dmnXmlRegistry.set(ks.key, {
          category: 'knowledgeSource',
          categoryLabel: 'DRD Knowledge Source',
          name: ks.name || ks.key,
          detail: 'Knowledge Source',
          parentDrdXmlId: dm.xmlId,
          parentDrdName: dm.name,
          isExisting: true,
        });
      }
      for (const bkm of current.dmnModel.businessKnowledgeModels || []) {
        const dm = getExistingDrdMeta(bkm.drdId);
        dmnXmlRegistry.set(bkm.key, {
          category: 'bkm',
          categoryLabel: 'Business Knowledge Model',
          name: bkm.name || bkm.key,
          detail: 'Business Knowledge Model',
          parentDrdXmlId: dm.xmlId,
          parentDrdName: dm.name,
          isExisting: true,
        });
      }
      for (const ds of current.dmnModel.decisionServices || []) {
        const dm = getExistingDrdMeta(ds.drdId);
        dmnXmlRegistry.set(ds.key, {
          category: 'decisionService',
          categoryLabel: 'Decision Service',
          name: ds.name || ds.key,
          detail: 'Decision Service',
          parentDrdXmlId: dm.xmlId,
          parentDrdName: dm.name,
          isExisting: true,
        });
      }
      for (const ann of current.dmnModel.textAnnotations || []) {
        const dm = getExistingDrdMeta(ann.drdId);
        dmnXmlRegistry.set(ann.key, {
          category: 'dmnAnnotation',
          categoryLabel: 'DRD Annotation',
          name: ann.text?.trim().slice(0, 40) || ann.key,
          detail: 'Text Annotation',
          parentDrdXmlId: dm.xmlId,
          parentDrdName: dm.name,
          isExisting: true,
        });
      }
      for (const req of current.dmnModel.requirements) {
        const dm = getExistingDrdMeta(req.drdId);
        const srcName = existingNodeNames.get(req.sourceId) || req.sourceId;
        const tgtName = existingNodeNames.get(req.targetDecisionId) || req.targetDecisionId;
        dmnXmlRegistry.set(getDmnRequirementXmlId(req), {
          category: 'dmnConnection',
          categoryLabel: 'DRD Connection',
          name: `${srcName} → ${tgtName}`,
          detail: formatRequirementKindLabel(req.kind),
          parentDrdXmlId: dm.xmlId,
          parentDrdName: dm.name,
          isExisting: true,
        });
      }
      for (const assoc of current.dmnModel.associations || []) {
        const dm = getExistingDrdMeta(assoc.drdId);
        const srcName = existingNodeNames.get(assoc.sourceId) || assoc.sourceId;
        const tgtName = existingNodeNames.get(assoc.targetId) || assoc.targetId;
        dmnXmlRegistry.set(getDmnAssociationXmlId(assoc), {
          category: 'dmnConnection',
          categoryLabel: 'DRD Connection',
          name: `${srcName} → ${tgtName}`,
          detail: 'Association',
          parentDrdXmlId: dm.xmlId,
          parentDrdName: dm.name,
          isExisting: true,
        });
      }
    }

    const reservedDmnXmlIds = new Set([
      ...dmnXmlRegistry.keys(),
      ...collectAllDmnXmlIdsFromModel(bundle.project.dmnModel),
    ]);

    const slotByKey = new Map(bundle.drdSlots.map((s) => [s.slotKey, s]));
    const firstSlot = bundle.drdSlots[0];
    const getIncDrdMeta = (drdId?: string) => {
      const slot = (drdId && slotByKey.get(drdId)) || firstSlot;
      return {
        xmlId: slot?.xmlId || drdId || 'drd_main',
        name: slot?.name || bundle.project.dmnModel.name || 'Imported DRD',
      };
    };

    const incomingNodeNames = buildDmnNodeNameMap(bundle.project.dmnModel);

    const checkDmnItem = (
      xmlKey: string,
      category: DmnRegistryEntry['category'],
      categoryLabel: string,
      name: string,
      detail: string,
      drdId: string | undefined,
      isConnection: boolean
    ) => {
      const dm = getIncDrdMeta(drdId);
      const existing = dmnXmlRegistry.get(xmlKey);
      if (!existing) {
        dmnXmlRegistry.set(xmlKey, {
          category,
          categoryLabel,
          name,
          detail,
          parentDrdXmlId: dm.xmlId,
          parentDrdName: dm.name,
          isExisting: false,
        });
        return;
      }
      const sameDrd = existing.parentDrdXmlId === dm.xmlId;
      const allowOverwrite = isConnection ? sameDrd : true;
      const conflictKey = allocateConflictKey(`${category}::${xmlKey}`);
      conflicts.push({
        conflictKey,
        category,
        categoryLabel,
        id: xmlKey,
        existingName: existing.name,
        incomingName: name,
        existingParentName: existing.parentDrdName,
        incomingParentName: dm.name,
        existingDetail: existing.detail,
        incomingDetail: detail,
        allowOverwrite,
        isIntraImport: !existing.isExisting,
        suggestedExistingId: makeUniqueKey(`${xmlKey}_old`, reservedDmnXmlIds),
        suggestedNewId: makeUniqueKey(xmlKey, reservedDmnXmlIds),
        namespaceGroup: 'dmn',
      });
    };

    for (const dec of bundle.project.dmnModel.decisions) {
      const isExpr = dec.decisionKind === 'literalExpression';
      checkDmnItem(
        dec.decisionKey,
        isExpr ? 'expression' : 'decision',
        isExpr ? 'FEEL Expression' : 'DMN Decision Table',
        dec.name || dec.decisionKey,
        isExpr ? 'FEEL Expression' : 'DMN Decision Table',
        dec.drdId,
        false
      );
    }
    for (const inp of bundle.project.dmnModel.inputData) {
      checkDmnItem(
        inp.key,
        'inputData',
        'DRD Input Data',
        inp.name || inp.key,
        'Input Data',
        inp.drdId,
        false
      );
    }
    for (const ks of bundle.project.dmnModel.knowledgeSources) {
      checkDmnItem(
        ks.key,
        'knowledgeSource',
        'DRD Knowledge Source',
        ks.name || ks.key,
        'Knowledge Source',
        ks.drdId,
        false
      );
    }
    for (const bkm of bundle.project.dmnModel.businessKnowledgeModels || []) {
      checkDmnItem(
        bkm.key,
        'bkm',
        'Business Knowledge Model',
        bkm.name || bkm.key,
        'Business Knowledge Model',
        bkm.drdId,
        false
      );
    }
    for (const ds of bundle.project.dmnModel.decisionServices || []) {
      checkDmnItem(
        ds.key,
        'decisionService',
        'Decision Service',
        ds.name || ds.key,
        'Decision Service',
        ds.drdId,
        false
      );
    }
    for (const ann of bundle.project.dmnModel.textAnnotations || []) {
      checkDmnItem(
        ann.key,
        'dmnAnnotation',
        'DRD Annotation',
        ann.text?.trim().slice(0, 40) || ann.key,
        'Text Annotation',
        ann.drdId,
        false
      );
    }
    for (const req of bundle.project.dmnModel.requirements) {
      const srcName = incomingNodeNames.get(req.sourceId) || req.sourceId;
      const tgtName = incomingNodeNames.get(req.targetDecisionId) || req.targetDecisionId;
      checkDmnItem(
        getDmnRequirementXmlId(req),
        'dmnConnection',
        'DRD Connection',
        `${srcName} → ${tgtName}`,
        formatRequirementKindLabel(req.kind),
        req.drdId,
        true
      );
    }
    for (const assoc of bundle.project.dmnModel.associations || []) {
      const srcName = incomingNodeNames.get(assoc.sourceId) || assoc.sourceId;
      const tgtName = incomingNodeNames.get(assoc.targetId) || assoc.targetId;
      checkDmnItem(
        getDmnAssociationXmlId(assoc),
        'dmnConnection',
        'DRD Connection',
        `${srcName} → ${tgtName}`,
        'Association',
        assoc.drdId,
        true
      );
    }
  }

  return conflicts;
}

export function detectImportConflicts(
  current: WorkspaceProject | null,
  files: UploadedModelFile[]
): ImportConflict[] {
  if (files.length === 0) return [];
  const hasBpmn = files.some((f) => f.name.toLowerCase().endsWith('.bpmn'));
  const hasDmn = files.some((f) => f.name.toLowerCase().endsWith('.dmn'));
  const bundle = parseCamundaFilesForMerge(files, current?.name || 'Imported Workspace');
  return detectImportConflictsFromBundle(current, bundle, hasBpmn, hasDmn);
}

export function validateConflictResolutions(
  current: WorkspaceProject | null,
  files: UploadedModelFile[],
  conflicts: ImportConflict[],
  getResolution: (c: ImportConflict) => ImportConflictResolution
): Record<string, string> {
  if (conflicts.length === 0) return {};
  const bundle = parseCamundaFilesForMerge(files, current?.name || 'Imported Workspace');
  const errors: Record<string, string> = {};

  const baseUsedByNs: Record<ImportConflict['namespaceGroup'], Set<string>> = {
    bpmnProcess: new Set([
      ...(current?.processes || []).map((p) => p.processKey),
      ...bundle.project.processes.map((p) => p.processKey),
    ]),
    bpmnElement: new Set([
      ...collectAllBpmnElementIdsFromProcesses(current?.processes || []),
      ...collectAllBpmnElementIdsFromProcesses(bundle.project.processes),
    ]),
    drd: new Set([
      ...(current ? ensureDmnDrds(current.dmnModel).drds.map((d) => d.id) : []),
      ...bundle.drdSlots.map((s) => s.xmlId),
    ]),
    dmn: new Set([
      ...(current ? Array.from(collectAllDmnXmlIdsFromModel(current.dmnModel)) : []),
      ...Array.from(collectAllDmnXmlIdsFromModel(bundle.project.dmnModel)),
    ]),
  };

  const claimedCustomIds: Record<ImportConflict['namespaceGroup'], Map<string, string[]>> = {
    bpmnProcess: new Map(),
    bpmnElement: new Map(),
    drd: new Map(),
    dmn: new Map(),
  };

  for (const c of conflicts) {
    const res = getResolution(c);
    if (res.strategy !== 'rename_existing' && res.strategy !== 'rename_new') continue;
    const raw = (res.newId ?? '').trim();
    if (!raw) {
      errors[c.conflictKey] = 'Enter a non-empty ID.';
      continue;
    }
    const existingSet = baseUsedByNs[c.namespaceGroup];
    if (existingSet.has(raw)) {
      errors[c.conflictKey] = `ID "${raw}" is already used — choose a unique ID.`;
      continue;
    }
    const claimed = claimedCustomIds[c.namespaceGroup];
    const list = claimed.get(raw) || [];
    list.push(c.conflictKey);
    claimed.set(raw, list);
  }

  for (const ns of ['bpmnProcess', 'bpmnElement', 'drd', 'dmn'] as const) {
    for (const [id, keys] of claimedCustomIds[ns].entries()) {
      if (keys.length > 1) {
        for (const k of keys) {
          errors[k] = `Duplicate target ID "${id}" assigned to multiple items.`;
        }
      }
    }
  }

  return errors;
}

function makeFreshId(prefix: string, used: Set<string>): string {
  let candidate = `${prefix}_${Math.random().toString(36).slice(2, 8)}`;
  while (used.has(candidate)) {
    candidate = `${prefix}_${Math.random().toString(36).slice(2, 8)}`;
  }
  used.add(candidate);
  return candidate;
}

function cloneProcessWithUniqueIds(
  proc: BpmnProcess,
  newProcessKey: string,
  newName: string,
  usedProcIds: Set<string>,
  usedElIds: Set<string>,
  usedInternalIds: Set<string>
): BpmnProcess {
  const newProcId = makeFreshId('proc', usedProcIds);
  const nodeIdMap = new Map<string, string>();
  const elIdMap = new Map<string, string>();

  const nextNodes: BpmnNode[] = proc.nodes.map((n) => {
    const nextNodeId = makeFreshId('bn', usedInternalIds);
    nodeIdMap.set(n.id, nextNodeId);
    const nextElId = makeUniqueKey(n.elementId, usedElIds);
    if (nextElId !== n.elementId) elIdMap.set(n.elementId, nextElId);
    return {
      ...n,
      id: nextNodeId,
      elementId: nextElId,
    };
  });

  const laneIdMap = new Map<string, string>();
  const poolIdMap = new Map<string, string>();
  const nextPools: BpmnPool[] | undefined = proc.pools?.map((pool) => {
    const nextPoolId = makeFreshId('pool', usedInternalIds);
    poolIdMap.set(pool.id, nextPoolId);
    const nextPoolElId = makeUniqueKey(pool.elementId, usedElIds);
    return {
      ...pool,
      id: nextPoolId,
      elementId: nextPoolElId,
      processRef: pool.processRef === proc.processKey ? newProcessKey : pool.processRef,
      lanes: pool.lanes.map((lane) => {
        const nextLaneId = makeFreshId('lane', usedInternalIds);
        laneIdMap.set(lane.id, nextLaneId);
        return {
          ...lane,
          id: nextLaneId,
          elementId: makeUniqueKey(lane.elementId, usedElIds),
        };
      }),
    };
  });

  const resolvedNodes = nextNodes.map((n) => ({
    ...n,
    ...(n.parentSubProcessId && nodeIdMap.has(n.parentSubProcessId)
      ? { parentSubProcessId: nodeIdMap.get(n.parentSubProcessId) }
      : {}),
    ...(n.laneId && laneIdMap.has(n.laneId) ? { laneId: laneIdMap.get(n.laneId) } : {}),
    ...(n.attachedToNodeId && nodeIdMap.has(n.attachedToNodeId)
      ? { attachedToNodeId: nodeIdMap.get(n.attachedToNodeId) }
      : {}),
    ...(n.attachedToElementId && elIdMap.has(n.attachedToElementId)
      ? { attachedToElementId: elIdMap.get(n.attachedToElementId) }
      : {}),
  }));

  const annIdMap = new Map<string, string>();
  const nextAnns: BpmnTextAnnotation[] | undefined = proc.textAnnotations?.map((ann) => {
    const nextAnnId = makeFreshId('bta', usedInternalIds);
    annIdMap.set(ann.id, nextAnnId);
    return {
      ...ann,
      id: nextAnnId,
      elementId: makeUniqueKey(ann.elementId, usedElIds),
      ...(ann.parentSubProcessId && nodeIdMap.has(ann.parentSubProcessId)
        ? { parentSubProcessId: nodeIdMap.get(ann.parentSubProcessId) }
        : {}),
    };
  });

  const nextEdges: BpmnEdge[] = proc.edges.map((edge) => ({
    ...edge,
    id: makeFreshId('be', usedInternalIds),
    elementId: makeUniqueKey(edge.elementId, usedElIds),
    sourceId: nodeIdMap.get(edge.sourceId) || edge.sourceId,
    targetId: nodeIdMap.get(edge.targetId) || edge.targetId,
  }));

  const resolveEndpoint = (id: string) =>
    nodeIdMap.get(id) || annIdMap.get(id) || poolIdMap.get(id) || id;

  const nextAssocs: BpmnAssociation[] | undefined = proc.associations?.map((assoc) => ({
    ...assoc,
    id: makeFreshId('ba', usedInternalIds),
    elementId: makeUniqueKey(assoc.elementId, usedElIds),
    sourceId: resolveEndpoint(assoc.sourceId),
    targetId: resolveEndpoint(assoc.targetId),
    ...(assoc.parentSubProcessId && nodeIdMap.has(assoc.parentSubProcessId)
      ? { parentSubProcessId: nodeIdMap.get(assoc.parentSubProcessId) }
      : {}),
  }));

  return {
    ...proc,
    id: newProcId,
    processKey: newProcessKey,
    name: newName,
    nodes: resolvedNodes,
    edges: nextEdges,
    ...(nextPools ? { pools: nextPools } : {}),
    ...(nextAnns ? { textAnnotations: nextAnns } : {}),
    ...(nextAssocs ? { associations: nextAssocs } : {}),
  };
}

function deduplicateProcessChildElementIds(
  proc: BpmnProcess,
  usedElIds: Set<string>,
  suffixHint: string
): BpmnProcess {
  const elIdMap = new Map<string, string>();
  const allocEl = (cur: string) => {
    const next = makeUniqueKey(`${cur}${suffixHint}`, usedElIds);
    if (next !== cur) elIdMap.set(cur, next);
    return next;
  };
  const nextNodes = proc.nodes.map((n) => ({
    ...n,
    elementId: usedElIds.has(n.elementId) ? allocEl(n.elementId) : (usedElIds.add(n.elementId), n.elementId),
  }));
  const fixedNodes =
    elIdMap.size > 0
      ? nextNodes.map((n) =>
          n.attachedToElementId && elIdMap.has(n.attachedToElementId)
            ? { ...n, attachedToElementId: elIdMap.get(n.attachedToElementId) }
            : n
        )
      : nextNodes;
  const nextPools = proc.pools?.map((pool) => ({
    ...pool,
    elementId: usedElIds.has(pool.elementId)
      ? allocEl(pool.elementId)
      : (usedElIds.add(pool.elementId), pool.elementId),
    lanes: pool.lanes.map((lane) => ({
      ...lane,
      elementId: usedElIds.has(lane.elementId)
        ? allocEl(lane.elementId)
        : (usedElIds.add(lane.elementId), lane.elementId),
    })),
  }));
  const nextAnns = proc.textAnnotations?.map((ann) => ({
    ...ann,
    elementId: usedElIds.has(ann.elementId)
      ? allocEl(ann.elementId)
      : (usedElIds.add(ann.elementId), ann.elementId),
  }));
  const nextEdges = proc.edges.map((edge) => ({
    ...edge,
    elementId: usedElIds.has(edge.elementId)
      ? allocEl(edge.elementId)
      : (usedElIds.add(edge.elementId), edge.elementId),
  }));
  const nextAssocs = proc.associations?.map((assoc) => ({
    ...assoc,
    elementId: usedElIds.has(assoc.elementId)
      ? allocEl(assoc.elementId)
      : (usedElIds.add(assoc.elementId), assoc.elementId),
  }));

  return {
    ...proc,
    nodes: fixedNodes,
    edges: nextEdges,
    ...(nextPools ? { pools: nextPools } : {}),
    ...(nextAnns ? { textAnnotations: nextAnns } : {}),
    ...(nextAssocs ? { associations: nextAssocs } : {}),
  };
}

function finalizeUniqueWorkspaceIds(project: WorkspaceProject): WorkspaceProject {
  const usedProcIds = new Set<string>();
  const usedProcKeys = new Set<string>();
  const usedBpmnElIds = new Set<string>();
  const usedBpmnInternalIds = new Set<string>();
  const renamedProcKeys = new Map<string, string>();

  const nextProcesses = project.processes.map((proc) => {
    const nextProcId = usedProcIds.has(proc.id)
      ? makeFreshId('proc', usedProcIds)
      : (usedProcIds.add(proc.id), proc.id);
    const nextProcKey = makeUniqueKey(proc.processKey, usedProcKeys);
    if (nextProcKey !== proc.processKey && !renamedProcKeys.has(proc.processKey)) {
      renamedProcKeys.set(proc.processKey, nextProcKey);
    }

    const nodeIdMap = new Map<string, string>();
    const elIdMap = new Map<string, string>();

    const nextNodes = proc.nodes.map((n) => {
      const nId = usedBpmnInternalIds.has(n.id)
        ? makeFreshId('bn', usedBpmnInternalIds)
        : (usedBpmnInternalIds.add(n.id), n.id);
      if (nId !== n.id) nodeIdMap.set(n.id, nId);
      const eId = makeUniqueKey(n.elementId, usedBpmnElIds);
      if (eId !== n.elementId) elIdMap.set(n.elementId, eId);
      return nId !== n.id || eId !== n.elementId ? { ...n, id: nId, elementId: eId } : n;
    });

    const laneIdMap = new Map<string, string>();
    const poolIdMap = new Map<string, string>();
    const nextPools = proc.pools?.map((pool) => {
      const pId = usedBpmnInternalIds.has(pool.id)
        ? makeFreshId('pool', usedBpmnInternalIds)
        : (usedBpmnInternalIds.add(pool.id), pool.id);
      if (pId !== pool.id) poolIdMap.set(pool.id, pId);
      const peId = makeUniqueKey(pool.elementId, usedBpmnElIds);
      const nextLanes = pool.lanes.map((lane) => {
        const lId = usedBpmnInternalIds.has(lane.id)
          ? makeFreshId('lane', usedBpmnInternalIds)
          : (usedBpmnInternalIds.add(lane.id), lane.id);
        if (lId !== lane.id) laneIdMap.set(lane.id, lId);
        const leId = makeUniqueKey(lane.elementId, usedBpmnElIds);
        return lId !== lane.id || leId !== lane.elementId
          ? { ...lane, id: lId, elementId: leId }
          : lane;
      });
      return {
        ...pool,
        id: pId,
        elementId: peId,
        processRef: pool.processRef === proc.processKey ? nextProcKey : pool.processRef,
        lanes: nextLanes,
      };
    });

    const resolvedNodes = nextNodes.map((n) => ({
      ...n,
      ...(n.parentSubProcessId && nodeIdMap.has(n.parentSubProcessId)
        ? { parentSubProcessId: nodeIdMap.get(n.parentSubProcessId) }
        : {}),
      ...(n.laneId && laneIdMap.has(n.laneId) ? { laneId: laneIdMap.get(n.laneId) } : {}),
      ...(n.attachedToNodeId && nodeIdMap.has(n.attachedToNodeId)
        ? { attachedToNodeId: nodeIdMap.get(n.attachedToNodeId) }
        : {}),
      ...(n.attachedToElementId && elIdMap.has(n.attachedToElementId)
        ? { attachedToElementId: elIdMap.get(n.attachedToElementId) }
        : {}),
    }));

    const annIdMap = new Map<string, string>();
    const nextAnns = proc.textAnnotations?.map((ann) => {
      const aId = usedBpmnInternalIds.has(ann.id)
        ? makeFreshId('bta', usedBpmnInternalIds)
        : (usedBpmnInternalIds.add(ann.id), ann.id);
      if (aId !== ann.id) annIdMap.set(ann.id, aId);
      const aeId = makeUniqueKey(ann.elementId, usedBpmnElIds);
      return {
        ...ann,
        id: aId,
        elementId: aeId,
        ...(ann.parentSubProcessId && nodeIdMap.has(ann.parentSubProcessId)
          ? { parentSubProcessId: nodeIdMap.get(ann.parentSubProcessId) }
          : {}),
      };
    });

    const nextEdges = proc.edges.map((edge) => {
      const edId = usedBpmnInternalIds.has(edge.id)
        ? makeFreshId('be', usedBpmnInternalIds)
        : (usedBpmnInternalIds.add(edge.id), edge.id);
      const eeId = makeUniqueKey(edge.elementId, usedBpmnElIds);
      return {
        ...edge,
        id: edId,
        elementId: eeId,
        sourceId: nodeIdMap.get(edge.sourceId) || edge.sourceId,
        targetId: nodeIdMap.get(edge.targetId) || edge.targetId,
      };
    });

    const resolveEndpoint = (id: string) =>
      nodeIdMap.get(id) || annIdMap.get(id) || poolIdMap.get(id) || id;

    const nextAssocs = proc.associations?.map((assoc) => {
      const asId = usedBpmnInternalIds.has(assoc.id)
        ? makeFreshId('ba', usedBpmnInternalIds)
        : (usedBpmnInternalIds.add(assoc.id), assoc.id);
      const aeId = makeUniqueKey(assoc.elementId, usedBpmnElIds);
      return {
        ...assoc,
        id: asId,
        elementId: aeId,
        sourceId: resolveEndpoint(assoc.sourceId),
        targetId: resolveEndpoint(assoc.targetId),
        ...(assoc.parentSubProcessId && nodeIdMap.has(assoc.parentSubProcessId)
          ? { parentSubProcessId: nodeIdMap.get(assoc.parentSubProcessId) }
          : {}),
      };
    });

    return {
      ...proc,
      id: nextProcId,
      processKey: nextProcKey,
      nodes: resolvedNodes,
      edges: nextEdges,
      ...(nextPools ? { pools: nextPools } : {}),
      ...(nextAnns ? { textAnnotations: nextAnns } : {}),
      ...(nextAssocs ? { associations: nextAssocs } : {}),
    };
  });

  const usedDrdIds = new Set<string>();
  const drdMap = new Map<string, string>();
  const nextDrds = (project.dmnModel.drds || []).map((drd) => {
    const nextId = makeUniqueKey(drd.id, usedDrdIds);
    if (!drdMap.has(drd.id)) drdMap.set(drd.id, nextId);
    return nextId !== drd.id ? { ...drd, id: nextId } : drd;
  });

  const usedDmnInternalIds = new Set<string>();
  const usedDmnXmlIds = new Set<string>();
  const dmnInternalIdMap = new Map<string, string>();

  const nextDecisions = project.dmnModel.decisions.map((dec) => {
    const nextId = usedDmnInternalIds.has(dec.id)
      ? makeFreshId('dec', usedDmnInternalIds)
      : (usedDmnInternalIds.add(dec.id), dec.id);
    if (nextId !== dec.id) dmnInternalIdMap.set(dec.id, nextId);
    const nextKey = makeUniqueKey(dec.decisionKey, usedDmnXmlIds);
    return {
      ...dec,
      id: nextId,
      decisionKey: nextKey,
      drdId: dec.drdId ? drdMap.get(dec.drdId) || dec.drdId : dec.drdId,
    };
  });

  const nextInputData = project.dmnModel.inputData.map((inp) => {
    const nextId = usedDmnInternalIds.has(inp.id)
      ? makeFreshId('ind', usedDmnInternalIds)
      : (usedDmnInternalIds.add(inp.id), inp.id);
    if (nextId !== inp.id) dmnInternalIdMap.set(inp.id, nextId);
    return {
      ...inp,
      id: nextId,
      key: makeUniqueKey(inp.key, usedDmnXmlIds),
      drdId: inp.drdId ? drdMap.get(inp.drdId) || inp.drdId : inp.drdId,
    };
  });

  const nextKs = project.dmnModel.knowledgeSources.map((ks) => {
    const nextId = usedDmnInternalIds.has(ks.id)
      ? makeFreshId('ks', usedDmnInternalIds)
      : (usedDmnInternalIds.add(ks.id), ks.id);
    if (nextId !== ks.id) dmnInternalIdMap.set(ks.id, nextId);
    return {
      ...ks,
      id: nextId,
      key: makeUniqueKey(ks.key, usedDmnXmlIds),
      drdId: ks.drdId ? drdMap.get(ks.drdId) || ks.drdId : ks.drdId,
    };
  });

  const nextBkms = project.dmnModel.businessKnowledgeModels?.map((b) => {
    const nextId = usedDmnInternalIds.has(b.id)
      ? makeFreshId('bkm', usedDmnInternalIds)
      : (usedDmnInternalIds.add(b.id), b.id);
    if (nextId !== b.id) dmnInternalIdMap.set(b.id, nextId);
    return {
      ...b,
      id: nextId,
      key: makeUniqueKey(b.key, usedDmnXmlIds),
      drdId: b.drdId ? drdMap.get(b.drdId) || b.drdId : b.drdId,
    };
  });

  const nextDs = project.dmnModel.decisionServices?.map((s) => {
    const nextId = usedDmnInternalIds.has(s.id)
      ? makeFreshId('ds', usedDmnInternalIds)
      : (usedDmnInternalIds.add(s.id), s.id);
    if (nextId !== s.id) dmnInternalIdMap.set(s.id, nextId);
    return {
      ...s,
      id: nextId,
      key: makeUniqueKey(s.key, usedDmnXmlIds),
      drdId: s.drdId ? drdMap.get(s.drdId) || s.drdId : s.drdId,
    };
  });

  const nextAnns = project.dmnModel.textAnnotations?.map((a) => {
    const nextId = usedDmnInternalIds.has(a.id)
      ? makeFreshId('dta', usedDmnInternalIds)
      : (usedDmnInternalIds.add(a.id), a.id);
    if (nextId !== a.id) dmnInternalIdMap.set(a.id, nextId);
    return {
      ...a,
      id: nextId,
      key: makeUniqueKey(a.key, usedDmnXmlIds),
      drdId: a.drdId ? drdMap.get(a.drdId) || a.drdId : a.drdId,
    };
  });

  const nextReqs = project.dmnModel.requirements.map((r) => {
    const nextId = usedDmnInternalIds.has(r.id)
      ? makeFreshId('req', usedDmnInternalIds)
      : (usedDmnInternalIds.add(r.id), r.id);
    const rawKey = getDmnRequirementXmlId({ ...r, id: nextId });
    const nextKey = makeUniqueKey(rawKey, usedDmnXmlIds);
    return {
      ...r,
      id: nextId,
      ...(r.key || nextKey !== rawKey ? { key: nextKey } : {}),
      drdId: r.drdId ? drdMap.get(r.drdId) || r.drdId : r.drdId,
      sourceId: dmnInternalIdMap.get(r.sourceId) || r.sourceId,
      targetDecisionId: dmnInternalIdMap.get(r.targetDecisionId) || r.targetDecisionId,
    };
  });

  const nextAssocs = project.dmnModel.associations?.map((a) => {
    const nextId = usedDmnInternalIds.has(a.id)
      ? makeFreshId('da', usedDmnInternalIds)
      : (usedDmnInternalIds.add(a.id), a.id);
    const rawKey = getDmnAssociationXmlId({ ...a, id: nextId });
    const nextKey = makeUniqueKey(rawKey, usedDmnXmlIds);
    return {
      ...a,
      id: nextId,
      ...(a.key || nextKey !== rawKey ? { key: nextKey } : {}),
      drdId: a.drdId ? drdMap.get(a.drdId) || a.drdId : a.drdId,
      sourceId: dmnInternalIdMap.get(a.sourceId) || a.sourceId,
      targetId: dmnInternalIdMap.get(a.targetId) || a.targetId,
    };
  });

  const remappedDecisions =
    dmnInternalIdMap.size > 0
      ? nextDecisions.map((d) => ({
          ...d,
          inputs: d.inputs.map((inp) => ({
            ...inp,
            requiredDecisionId:
              inp.requiredDecisionId && dmnInternalIdMap.has(inp.requiredDecisionId)
                ? dmnInternalIdMap.get(inp.requiredDecisionId)
                : inp.requiredDecisionId,
          })),
        }))
      : nextDecisions;

  return {
    ...project,
    processes: nextProcesses,
    activeProcessId:
      nextProcesses.find((p) => p.id === project.activeProcessId)?.id ||
      nextProcesses[0]?.id ||
      project.activeProcessId,
    activeDecisionId:
      (project.activeDecisionId && dmnInternalIdMap.get(project.activeDecisionId)) ||
      remappedDecisions.find((d) => d.id === project.activeDecisionId)?.id ||
      remappedDecisions[0]?.id ||
      project.activeDecisionId,
    dmnModel: {
      ...project.dmnModel,
      drds: nextDrds,
      activeDrdId: project.dmnModel.activeDrdId
        ? drdMap.get(project.dmnModel.activeDrdId) || project.dmnModel.activeDrdId
        : nextDrds[0]?.id,
      decisions: remappedDecisions,
      inputData: nextInputData,
      knowledgeSources: nextKs,
      businessKnowledgeModels: nextBkms,
      decisionServices: nextDs,
      textAnnotations: nextAnns,
      requirements: nextReqs,
      associations: nextAssocs,
    },
  };
}

function mergeBundleIntoWorkspace(
  current: WorkspaceProject,
  bundle: ParsedImportBundle,
  flags: {
    hasBpmn: boolean;
    hasDmn: boolean;
    hasSchema: boolean;
    hasCompanion: boolean;
  },
  policy: ImportConflictPolicy = 'overwrite',
  resolutions?: Record<string, ImportConflictResolution>
): WorkspaceMergeResult {
  const { hasBpmn, hasDmn, hasSchema, hasCompanion } = flags;
  const { project: parsed, summary, drdSlots } = bundle;

  let processesAdded = 0;
  let processesUpdated = 0;
  let decisionsAdded = 0;
  let decisionsUpdated = 0;
  let drdsAdded = 0;
  let skippedCount = 0;

  const conflictKeyCounts = new Map<string, number>();
  const nextConflictKey = (base: string): string => {
    const n = (conflictKeyCounts.get(base) || 0) + 1;
    conflictKeyCounts.set(base, n);
    return n === 1 ? base : `${base}::${n}`;
  };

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

  // 2. Merge BPMN Processes + Element & Connection ID uniqueness
  const nextProcesses: BpmnProcess[] = current.processes.map((p) => ({
    ...p,
    nodes: [...p.nodes],
    edges: [...p.edges],
    ...(p.pools ? { pools: p.pools.map((pool) => ({ ...pool, lanes: [...pool.lanes] })) } : {}),
    ...(p.textAnnotations ? { textAnnotations: [...p.textAnnotations] } : {}),
    ...(p.associations ? { associations: [...p.associations] } : {}),
  }));
  const incomingProcessIndices = new Set<number>();
  const renamedExistingProcessKeys = new Map<string, string>();
  const renamedIncomingProcessKeys = new Map<string, string>();
  let nextActiveProcessId = current.activeProcessId;

  if (hasBpmn) {
    const existingOriginalProcKeys = new Set(current.processes.map((p) => p.processKey));
    const procIdxByKey = new Map(nextProcesses.map((p, i) => [p.processKey, i]));
    const usedProcKeys = new Set([
      ...nextProcesses.map((p) => p.processKey),
      ...parsed.processes.map((p) => p.processKey),
    ]);
    const usedProcIds = new Set(nextProcesses.map((p) => p.id));
    const usedProcNames = new Set(
      nextProcesses.map((p) => (p.name || p.processKey).trim().toLowerCase())
    );
    const usedBpmnElIds = new Set([
      ...collectAllBpmnElementIdsFromProcesses(nextProcesses),
      ...collectAllBpmnElementIdsFromProcesses(parsed.processes),
    ]);
    const usedBpmnInternalIds = new Set<string>();
    for (const p of nextProcesses) {
      for (const n of p.nodes) usedBpmnInternalIds.add(n.id);
      for (const e of p.edges) usedBpmnInternalIds.add(e.id);
      for (const pool of p.pools || []) {
        usedBpmnInternalIds.add(pool.id);
        for (const l of pool.lanes) usedBpmnInternalIds.add(l.id);
      }
      for (const a of p.textAnnotations || []) usedBpmnInternalIds.add(a.id);
      for (const a of p.associations || []) usedBpmnInternalIds.add(a.id);
    }

    type BpmnElOwner = {
      procIndex: number;
      parentProcessKey: string;
      isOriginal: boolean;
    };
    const bpmnElOwnerById = new Map<string, BpmnElOwner>();
    const registerProcessElements = (proc: BpmnProcess, procIndex: number, isOriginal: boolean) => {
      const entry: BpmnElOwner = {
        procIndex,
        parentProcessKey: proc.processKey,
        isOriginal,
      };
      for (const n of proc.nodes) bpmnElOwnerById.set(n.elementId, entry);
      for (const pool of proc.pools || []) {
        bpmnElOwnerById.set(pool.elementId, entry);
        for (const l of pool.lanes) bpmnElOwnerById.set(l.elementId, entry);
      }
      for (const a of proc.textAnnotations || []) bpmnElOwnerById.set(a.elementId, entry);
      for (const e of proc.edges) bpmnElOwnerById.set(e.elementId, entry);
      for (const a of proc.associations || []) bpmnElOwnerById.set(a.elementId, entry);
    };
    const unregisterProcessElements = (procIndex: number) => {
      for (const [k, v] of Array.from(bpmnElOwnerById.entries())) {
        if (v.procIndex === procIndex) bpmnElOwnerById.delete(k);
      }
    };
    nextProcesses.forEach((p, idx) => registerProcessElements(p, idx, true));

    const renameElementInProcess = (procIdx: number, oldElId: string, newElId: string) => {
      const target = nextProcesses[procIdx];
      if (!target) return;
      const nextNodes = target.nodes.map((n) => {
        let updated = n.elementId === oldElId ? { ...n, elementId: newElId } : n;
        if (updated.attachedToElementId === oldElId) {
          updated = { ...updated, attachedToElementId: newElId };
        }
        return updated;
      });
      const nextPools = target.pools?.map((pool) => ({
        ...pool,
        elementId: pool.elementId === oldElId ? newElId : pool.elementId,
        lanes: pool.lanes.map((l) =>
          l.elementId === oldElId ? { ...l, elementId: newElId } : l
        ),
      }));
      const nextAnns = target.textAnnotations?.map((a) =>
        a.elementId === oldElId ? { ...a, elementId: newElId } : a
      );
      const nextEdges = target.edges.map((e) =>
        e.elementId === oldElId ? { ...e, elementId: newElId } : e
      );
      const nextAssocs = target.associations?.map((a) =>
        a.elementId === oldElId ? { ...a, elementId: newElId } : a
      );
      nextProcesses[procIdx] = {
        ...target,
        nodes: nextNodes,
        edges: nextEdges,
        ...(nextPools ? { pools: nextPools } : {}),
        ...(nextAnns ? { textAnnotations: nextAnns } : {}),
        ...(nextAssocs ? { associations: nextAssocs } : {}),
      };
      const owner = bpmnElOwnerById.get(oldElId);
      if (owner) {
        bpmnElOwnerById.delete(oldElId);
        bpmnElOwnerById.set(newElId, owner);
      }
    };

    const resolveIncomingProcessChildCollisions = (
      incProc: BpmnProcess,
      targetProcIdx: number,
      skipSameProcessKeyCheck: boolean,
      forceAutoDedupe: boolean
    ): BpmnProcess => {
      const elIdMap = new Map<string, string>();
      const skippedNodeIds = new Set<string>();
      const skippedAnnIds = new Set<string>();
      const skippedPoolIds = new Set<string>();

      const resolveOneEl = (
        elId: string,
        category: 'bpmnElement' | 'bpmnConnection',
        onRenameIncoming: (nextElId: string) => void,
        onSkipIncoming: () => void
      ) => {
        const owner = bpmnElOwnerById.get(elId);
        if (!owner) {
          usedBpmnElIds.add(elId);
          bpmnElOwnerById.set(elId, {
            procIndex: targetProcIdx,
            parentProcessKey: incProc.processKey,
            isOriginal: false,
          });
          return;
        }
        // Only match detectImportConflicts condition
        const wasSameWorkspaceKey =
          owner.isOriginal &&
          existingOriginalProcKeys.has(incProc.processKey) &&
          owner.parentProcessKey === incProc.processKey;

        if (wasSameWorkspaceKey && skipSameProcessKeyCheck) {
          // Parent process was duplicated (Keep both) — auto-uniquify child ID cleanly
          const uniqueNew = makeUniqueKey(elId, usedBpmnElIds);
          elIdMap.set(elId, uniqueNew);
          onRenameIncoming(uniqueNew);
          bpmnElOwnerById.set(uniqueNew, {
            procIndex: targetProcIdx,
            parentProcessKey: incProc.processKey,
            isOriginal: false,
          });
          return;
        }

        const cKey = nextConflictKey(`${category}::${elId}`);
        const rawRes = resolutions?.[cKey];
        const rawStrategy =
          rawRes?.strategy ||
          (policy === 'skip' ? 'skip' : 'rename_new');
        const strategy =
          forceAutoDedupe && rawStrategy === 'overwrite'
            ? 'rename_new'
            : rawStrategy === 'overwrite'
            ? 'rename_new'
            : rawStrategy;

        if (strategy === 'rename_existing') {
          const requestedExisting = (rawRes?.newId || '').trim() || `${elId}_old`;
          const uniqueExisting = makeUniqueKey(requestedExisting, usedBpmnElIds);
          renameElementInProcess(owner.procIndex, elId, uniqueExisting);
          usedBpmnElIds.add(elId);
          bpmnElOwnerById.set(elId, {
            procIndex: targetProcIdx,
            parentProcessKey: incProc.processKey,
            isOriginal: false,
          });
        } else if (strategy === 'skip') {
          skippedCount += 1;
          onSkipIncoming();
        } else {
          const requestedNew = (rawRes?.newId || '').trim() || elId;
          const uniqueNew = makeUniqueKey(requestedNew, usedBpmnElIds);
          if (uniqueNew !== elId) elIdMap.set(elId, uniqueNew);
          onRenameIncoming(uniqueNew);
          bpmnElOwnerById.set(uniqueNew, {
            procIndex: targetProcIdx,
            parentProcessKey: incProc.processKey,
            isOriginal: false,
          });
        }
      };

      const nextNodes: BpmnNode[] = [];
      for (const n of incProc.nodes) {
        let renamedEl = n.elementId;
        let skip = false;
        resolveOneEl(
          n.elementId,
          'bpmnElement',
          (id) => {
            renamedEl = id;
          },
          () => {
            skip = true;
            skippedNodeIds.add(n.id);
          }
        );
        if (!skip) {
          nextNodes.push(renamedEl !== n.elementId ? { ...n, elementId: renamedEl } : n);
        }
      }

      const nextPools: BpmnPool[] = [];
      for (const pool of incProc.pools || []) {
        let renamedPoolEl = pool.elementId;
        let skipPool = false;
        resolveOneEl(
          pool.elementId,
          'bpmnElement',
          (id) => {
            renamedPoolEl = id;
          },
          () => {
            skipPool = true;
            skippedPoolIds.add(pool.id);
          }
        );
        if (skipPool) continue;
        const nextLanes = [];
        for (const lane of pool.lanes) {
          let renamedLaneEl = lane.elementId;
          let skipLane = false;
          resolveOneEl(
            lane.elementId,
            'bpmnElement',
            (id) => {
              renamedLaneEl = id;
            },
            () => {
              skipLane = true;
            }
          );
          if (!skipLane) {
            nextLanes.push(
              renamedLaneEl !== lane.elementId
                ? { ...lane, elementId: renamedLaneEl }
                : lane
            );
          }
        }
        nextPools.push({
          ...pool,
          elementId: renamedPoolEl,
          lanes: nextLanes,
        });
      }

      const nextAnns: BpmnTextAnnotation[] = [];
      for (const ann of incProc.textAnnotations || []) {
        let renamedAnnEl = ann.elementId;
        let skipAnn = false;
        resolveOneEl(
          ann.elementId,
          'bpmnElement',
          (id) => {
            renamedAnnEl = id;
          },
          () => {
            skipAnn = true;
            skippedAnnIds.add(ann.id);
          }
        );
        if (!skipAnn) {
          nextAnns.push(
            renamedAnnEl !== ann.elementId ? { ...ann, elementId: renamedAnnEl } : ann
          );
        }
      }

      const nextEdges: BpmnEdge[] = [];
      for (const edge of incProc.edges) {
        if (skippedNodeIds.has(edge.sourceId) || skippedNodeIds.has(edge.targetId)) continue;
        let renamedEdgeEl = edge.elementId;
        let skipEdge = false;
        resolveOneEl(
          edge.elementId,
          'bpmnConnection',
          (id) => {
            renamedEdgeEl = id;
          },
          () => {
            skipEdge = true;
          }
        );
        if (!skipEdge) {
          nextEdges.push(
            renamedEdgeEl !== edge.elementId ? { ...edge, elementId: renamedEdgeEl } : edge
          );
        }
      }

      const nextAssocs: BpmnAssociation[] = [];
      for (const assoc of incProc.associations || []) {
        if (
          skippedNodeIds.has(assoc.sourceId) ||
          skippedNodeIds.has(assoc.targetId) ||
          skippedAnnIds.has(assoc.sourceId) ||
          skippedAnnIds.has(assoc.targetId) ||
          skippedPoolIds.has(assoc.sourceId) ||
          skippedPoolIds.has(assoc.targetId)
        ) {
          continue;
        }
        let renamedAssocEl = assoc.elementId;
        let skipAssoc = false;
        resolveOneEl(
          assoc.elementId,
          'bpmnConnection',
          (id) => {
            renamedAssocEl = id;
          },
          () => {
            skipAssoc = true;
          }
        );
        if (!skipAssoc) {
          nextAssocs.push(
            renamedAssocEl !== assoc.elementId
              ? { ...assoc, elementId: renamedAssocEl }
              : assoc
          );
        }
      }

      const fixedNodes =
        elIdMap.size > 0
          ? nextNodes.map((n) =>
              n.attachedToElementId && elIdMap.has(n.attachedToElementId)
                ? { ...n, attachedToElementId: elIdMap.get(n.attachedToElementId) }
                : n
            )
          : nextNodes;

      return {
        ...incProc,
        nodes: fixedNodes,
        edges: nextEdges,
        ...(incProc.pools ? { pools: nextPools } : {}),
        ...(incProc.textAnnotations ? { textAnnotations: nextAnns } : {}),
        ...(incProc.associations ? { associations: nextAssocs } : {}),
      };
    };

    for (const incProc of parsed.processes) {
      const existingIdx = procIdxByKey.get(incProc.processKey);
      const isNew = existingIdx === undefined;
      const conflictKey = isNew ? '' : nextConflictKey(`process::${incProc.processKey}`);
      const rawRes = !isNew && conflictKey ? resolutions?.[conflictKey] : undefined;

      const rawStrategy =
        rawRes?.strategy ||
        (policy === 'overwrite' ? 'overwrite' : policy === 'keepBoth' ? 'rename_new' : 'skip');
      const strategy =
        policy === 'keepBoth' && rawStrategy !== 'rename_existing' ? 'rename_new' : rawStrategy;

      if (isNew) {
        usedProcKeys.add(incProc.processKey);
        const procName =
          policy === 'keepBoth'
            ? makeUniqueDisplayName(incProc.name || incProc.processKey, usedProcNames)
            : incProc.name;
        if (policy !== 'keepBoth') {
          usedProcNames.add((procName || incProc.processKey).trim().toLowerCase());
        }
        const targetIdx = nextProcesses.length;
        const resolvedInc = resolveIncomingProcessChildCollisions(
          { ...incProc, name: procName },
          targetIdx,
          false,
          false
        );
        procIdxByKey.set(incProc.processKey, targetIdx);
        incomingProcessIndices.add(targetIdx);
        nextProcesses.push(resolvedInc);
        processesAdded += 1;
        nextActiveProcessId = resolvedInc.id;
      } else if (strategy === 'overwrite') {
        const preservedId = nextProcesses[existingIdx].id;
        unregisterProcessElements(existingIdx);
        const resolvedInc = resolveIncomingProcessChildCollisions(
          { ...incProc, id: preservedId },
          existingIdx,
          false,
          false
        );
        incomingProcessIndices.add(existingIdx);
        nextProcesses[existingIdx] = resolvedInc;
        processesUpdated += 1;
        nextActiveProcessId = preservedId;
      } else if (strategy === 'rename_existing') {
        const requestedExisting = (rawRes?.newId || '').trim() || `${incProc.processKey}_old`;
        const renamedExistingKey = makeUniqueKey(requestedExisting, usedProcKeys);
        renamedExistingProcessKeys.set(incProc.processKey, renamedExistingKey);
        unregisterProcessElements(existingIdx);
        const oldProc = nextProcesses[existingIdx];
        const renamedExistingProc = deduplicateProcessChildElementIds(
          {
            ...oldProc,
            processKey: renamedExistingKey,
            pools: oldProc.pools?.map((pool) => ({
              ...pool,
              processRef:
                pool.processRef === incProc.processKey ? renamedExistingKey : pool.processRef,
            })),
          },
          new Set(
            Array.from(bpmnElOwnerById.keys())
          ),
          '_old'
        );
        nextProcesses[existingIdx] = renamedExistingProc;
        procIdxByKey.set(renamedExistingKey, existingIdx);
        registerProcessElements(renamedExistingProc, existingIdx, false);

        usedProcNames.add((incProc.name || incProc.processKey).trim().toLowerCase());
        const newIdx = nextProcesses.length;
        const resolvedInc = resolveIncomingProcessChildCollisions(
          incProc,
          newIdx,
          false,
          true
        );
        procIdxByKey.set(incProc.processKey, newIdx);
        incomingProcessIndices.add(newIdx);
        nextProcesses.push(resolvedInc);
        processesAdded += 1;
        nextActiveProcessId = resolvedInc.id;
      } else if (strategy === 'rename_new') {
        const requestedNew = (rawRes?.newId || '').trim() || incProc.processKey;
        const uniqueKey = makeUniqueKey(requestedNew, usedProcKeys);
        renamedIncomingProcessKeys.set(incProc.processKey, uniqueKey);
        const uniqueName = makeUniqueDisplayName(incProc.name || uniqueKey, usedProcNames);
        const clonedIdx = nextProcesses.length;
        const clonedBase = cloneProcessWithUniqueIds(
          incProc,
          uniqueKey,
          uniqueName,
          usedProcIds,
          new Set(), // resolveIncomingProcessChildCollisions handles elementId uniqueness + user choices cleanly!
          usedBpmnInternalIds
        );
        const resolvedCloned = resolveIncomingProcessChildCollisions(
          clonedBase,
          clonedIdx,
          true,
          true
        );
        procIdxByKey.set(uniqueKey, clonedIdx);
        incomingProcessIndices.add(clonedIdx);
        nextProcesses.push(resolvedCloned);
        processesAdded += 1;
        nextActiveProcessId = resolvedCloned.id;
      } else {
        skippedCount += 1;
      }
    }
  }

  // 3. Merge DMN & DRD Model
  const nodeIdMap = new Map<string, string>();
  const skippedIncomingNodeIds = new Set<string>();
  const renamedExistingDecisionKeys = new Map<string, string>();
  const renamedIncomingDecisionKeys = new Map<string, string>();
  let nextDmnModel = current.dmnModel;
  let nextActiveDecisionId = current.activeDecisionId;

  if (hasDmn) {
    const baseDrds: DmnDrdGraph[] =
      current.dmnModel.drds && current.dmnModel.drds.length > 0
        ? current.dmnModel.drds.map((d) => ({ ...d }))
        : [];
    const drdIdxById = new Map(baseDrds.map((d, i) => [d.id, i]));
    const usedDrdIds = new Set([
      ...baseDrds.map((d) => d.id),
      ...drdSlots.map((s) => s.xmlId),
    ]);
    const usedDrdNames = new Set(baseDrds.map((d) => d.name.trim().toLowerCase()));
    const drdSlotToFinalId = new Map<string, string>();
    const skippedDrdSlotKeys = new Set<string>();
    const renamedExistingDrdIds = new Map<string, string>();
    let lastAddedDrdId: string | undefined;

    for (const slot of drdSlots) {
      const existingIdx = drdIdxById.get(slot.xmlId);
      if (existingIdx === undefined) {
        if (policy === 'keepBoth') {
          const newDrdId = makeUniqueKey(slot.xmlId || 'drd_main', usedDrdIds);
          const newDrdName = makeUniqueDisplayName(slot.name || 'Imported DRD', usedDrdNames);
          const created: DmnDrdGraph = { id: newDrdId, name: newDrdName };
          drdIdxById.set(newDrdId, baseDrds.length);
          baseDrds.push(created);
          drdSlotToFinalId.set(slot.slotKey, newDrdId);
          drdsAdded += 1;
          lastAddedDrdId = newDrdId;
        } else {
          usedDrdIds.add(slot.xmlId);
          usedDrdNames.add(slot.name.trim().toLowerCase());
          const created: DmnDrdGraph = { id: slot.xmlId, name: slot.name };
          drdIdxById.set(slot.xmlId, baseDrds.length);
          baseDrds.push(created);
          drdSlotToFinalId.set(slot.slotKey, slot.xmlId);
          drdsAdded += 1;
          lastAddedDrdId = slot.xmlId;
        }
        continue;
      }

      const conflictKey = nextConflictKey(`drd::${slot.xmlId}`);
      const rawRes = resolutions?.[conflictKey];
      const rawStrategy =
        rawRes?.strategy ||
        (policy === 'overwrite' ? 'overwrite' : policy === 'keepBoth' ? 'rename_new' : 'skip');
      const strategy =
        policy === 'keepBoth' && rawStrategy !== 'rename_existing' ? 'rename_new' : rawStrategy;

      if (strategy === 'overwrite') {
        baseDrds[existingIdx] = {
          ...baseDrds[existingIdx],
          name: slot.name || baseDrds[existingIdx].name,
        };
        drdSlotToFinalId.set(slot.slotKey, slot.xmlId);
        lastAddedDrdId = slot.xmlId;
      } else if (strategy === 'skip') {
        skippedDrdSlotKeys.add(slot.slotKey);
        drdSlotToFinalId.set(slot.slotKey, slot.xmlId);
        skippedCount += 1;
      } else if (strategy === 'rename_existing') {
        const requestedExisting = (rawRes?.newId || '').trim() || `${slot.xmlId}_old`;
        const renamedOldId = makeUniqueKey(requestedExisting, usedDrdIds);
        renamedExistingDrdIds.set(slot.xmlId, renamedOldId);
        baseDrds[existingIdx] = { ...baseDrds[existingIdx], id: renamedOldId };
        drdIdxById.set(renamedOldId, existingIdx);
        const created: DmnDrdGraph = { id: slot.xmlId, name: slot.name };
        drdIdxById.set(slot.xmlId, baseDrds.length);
        baseDrds.push(created);
        drdSlotToFinalId.set(slot.slotKey, slot.xmlId);
        drdsAdded += 1;
        lastAddedDrdId = slot.xmlId;
      } else {
        const requestedNew = (rawRes?.newId || '').trim() || slot.xmlId;
        const newDrdId = makeUniqueKey(requestedNew, usedDrdIds);
        const newDrdName = makeUniqueDisplayName(slot.name || 'Imported DRD', usedDrdNames);
        const created: DmnDrdGraph = { id: newDrdId, name: newDrdName };
        drdIdxById.set(newDrdId, baseDrds.length);
        baseDrds.push(created);
        drdSlotToFinalId.set(slot.slotKey, newDrdId);
        drdsAdded += 1;
        lastAddedDrdId = newDrdId;
      }
    }

    if (baseDrds.length === 0) {
      baseDrds.push({ id: 'drd_main', name: `${current.name} DRD` });
    }

    const firstExistingDrdOriginalId = current.dmnModel.drds?.[0]?.id;
    const remapExistingItemDrdId = (drdId?: string): string | undefined => {
      const effective = drdId || firstExistingDrdOriginalId;
      if (effective && renamedExistingDrdIds.has(effective)) {
        return renamedExistingDrdIds.get(effective);
      }
      return drdId;
    };

    const resolveDrdId = (raw?: string): string | undefined =>
      raw ? drdSlotToFinalId.get(raw) || raw : lastAddedDrdId || baseDrds[0]?.id;

    // Unified DMN XML ID tracking across Decisions, Expressions, InputData, KS, BKMs, DS, Annotations & Connections
    const nextDecisions: DmnDecisionTable[] = current.dmnModel.decisions.map((d) => ({
      ...d,
      drdId: remapExistingItemDrdId(d.drdId),
    }));
    const nextInputData: DmnInputData[] = current.dmnModel.inputData.map((i) => ({
      ...i,
      drdId: remapExistingItemDrdId(i.drdId),
    }));
    const nextKnowledgeSources: DmnKnowledgeSource[] = current.dmnModel.knowledgeSources.map((k) => ({
      ...k,
      drdId: remapExistingItemDrdId(k.drdId),
    }));
    const nextBkms: DmnBusinessKnowledgeModel[] = (
      current.dmnModel.businessKnowledgeModels || []
    ).map((b) => ({
      ...b,
      drdId: remapExistingItemDrdId(b.drdId),
    }));
    const nextDs: DmnDecisionService[] = (current.dmnModel.decisionServices || []).map((s) => ({
      ...s,
      drdId: remapExistingItemDrdId(s.drdId),
    }));
    const nextAnns: DmnTextAnnotation[] = (current.dmnModel.textAnnotations || []).map((a) => ({
      ...a,
      drdId: remapExistingItemDrdId(a.drdId),
    }));
    const nextRequirements: DmnRequirementEdge[] = current.dmnModel.requirements.map((r) => ({
      ...r,
      drdId: remapExistingItemDrdId(r.drdId),
    }));
    const nextAssociations: DmnAssociationEdge[] = (current.dmnModel.associations || []).map((a) => ({
      ...a,
      drdId: remapExistingItemDrdId(a.drdId),
    }));

    type DmnXmlOwner = {
      kind: ImportConflictCategory;
      index: number;
    };
    const dmnOwnerByXmlId = new Map<string, DmnXmlOwner>();
    nextDecisions.forEach((d, idx) =>
      dmnOwnerByXmlId.set(d.decisionKey, {
        kind: d.decisionKind === 'literalExpression' ? 'expression' : 'decision',
        index: idx,
      })
    );
    nextInputData.forEach((i, idx) =>
      dmnOwnerByXmlId.set(i.key, { kind: 'inputData', index: idx })
    );
    nextKnowledgeSources.forEach((k, idx) =>
      dmnOwnerByXmlId.set(k.key, { kind: 'knowledgeSource', index: idx })
    );
    nextBkms.forEach((b, idx) => dmnOwnerByXmlId.set(b.key, { kind: 'bkm', index: idx }));
    nextDs.forEach((s, idx) =>
      dmnOwnerByXmlId.set(s.key, { kind: 'decisionService', index: idx })
    );
    nextAnns.forEach((a, idx) =>
      dmnOwnerByXmlId.set(a.key, { kind: 'dmnAnnotation', index: idx })
    );
    nextRequirements.forEach((r, idx) =>
      dmnOwnerByXmlId.set(getDmnRequirementXmlId(r), { kind: 'dmnConnection', index: idx })
    );
    nextAssociations.forEach((a, idx) =>
      dmnOwnerByXmlId.set(getDmnAssociationXmlId(a), { kind: 'dmnConnection', index: idx })
    );

    const usedDmnXmlIds = new Set<string>([
      ...dmnOwnerByXmlId.keys(),
      ...collectAllDmnXmlIdsFromModel(parsed.dmnModel),
    ]);
    const usedDmnColIds = new Set<string>([
      ...nextDecisions.flatMap((d) => [...d.inputs.map((i) => i.id), ...d.outputs.map((o) => o.id)]),
      ...parsed.dmnModel.decisions.flatMap((d) => [
        ...d.inputs.map((i) => i.id),
        ...d.outputs.map((o) => o.id),
      ]),
    ]);
    const usedDmnRuleIds = new Set<string>([
      ...nextDecisions.flatMap((d) => d.rules.map((r) => r.id)),
      ...parsed.dmnModel.decisions.flatMap((d) => d.rules.map((r) => r.id)),
    ]);

    const renameAnyDmnOwnerKey = (oldKey: string, newKey: string) => {
      const owner = dmnOwnerByXmlId.get(oldKey);
      if (!owner) return;
      dmnOwnerByXmlId.delete(oldKey);
      dmnOwnerByXmlId.set(newKey, owner);
      if (owner.kind === 'decision' || owner.kind === 'expression') {
        const cur = nextDecisions[owner.index];
        if (cur) {
          renamedExistingDecisionKeys.set(cur.decisionKey, newKey);
          nextDecisions[owner.index] = { ...cur, decisionKey: newKey };
        }
      } else if (owner.kind === 'inputData') {
        const cur = nextInputData[owner.index];
        if (cur) nextInputData[owner.index] = { ...cur, key: newKey };
      } else if (owner.kind === 'knowledgeSource') {
        const cur = nextKnowledgeSources[owner.index];
        if (cur) nextKnowledgeSources[owner.index] = { ...cur, key: newKey };
      } else if (owner.kind === 'bkm') {
        const cur = nextBkms[owner.index];
        if (cur) nextBkms[owner.index] = { ...cur, key: newKey };
      } else if (owner.kind === 'decisionService') {
        const cur = nextDs[owner.index];
        if (cur) nextDs[owner.index] = { ...cur, key: newKey };
      } else if (owner.kind === 'dmnAnnotation') {
        const cur = nextAnns[owner.index];
        if (cur) nextAnns[owner.index] = { ...cur, key: newKey };
      } else if (owner.kind === 'dmnConnection') {
        const reqAtIdx = nextRequirements[owner.index];
        if (reqAtIdx && getDmnRequirementXmlId(reqAtIdx) === oldKey) {
          nextRequirements[owner.index] = { ...reqAtIdx, key: newKey };
        } else {
          const assocAtIdx = nextAssociations[owner.index];
          if (assocAtIdx && getDmnAssociationXmlId(assocAtIdx) === oldKey) {
            nextAssociations[owner.index] = { ...assocAtIdx, key: newKey };
          }
        }
      }
    };

    const renamedIncomingById = new Map<string, { oldKey: string; newKey: string }>();

    // Merge Decisions & FEEL Expressions
    for (const incDec of parsed.dmnModel.decisions) {
      if (incDec.drdId && skippedDrdSlotKeys.has(incDec.drdId)) {
        skippedIncomingNodeIds.add(incDec.id);
        skippedCount += 1;
        continue;
      }
      const category: 'expression' | 'decision' =
        incDec.decisionKind === 'literalExpression' ? 'expression' : 'decision';
      const mappedDrdId = resolveDrdId(incDec.drdId);
      const owner = dmnOwnerByXmlId.get(incDec.decisionKey);

      if (!owner) {
        usedDmnXmlIds.add(incDec.decisionKey);
        const idx = nextDecisions.length;
        dmnOwnerByXmlId.set(incDec.decisionKey, { kind: category, index: idx });
        nodeIdMap.set(incDec.id, incDec.id);
        nextDecisions.push({ ...incDec, drdId: mappedDrdId });
        decisionsAdded += 1;
        nextActiveDecisionId = incDec.id;
        continue;
      }

      const conflictKey = nextConflictKey(`${category}::${incDec.decisionKey}`);
      const altConflictKey =
        category === 'expression'
          ? `decision::${incDec.decisionKey}`
          : `expression::${incDec.decisionKey}`;
      const rawRes = resolutions?.[conflictKey] || resolutions?.[altConflictKey];
      const rawStrategy =
        rawRes?.strategy ||
        (policy === 'overwrite' ? 'overwrite' : policy === 'keepBoth' ? 'rename_new' : 'skip');
      const strategy =
        policy === 'keepBoth' && rawStrategy !== 'rename_existing' ? 'rename_new' : rawStrategy;
      const sameOwnerKind = owner.kind === 'decision' || owner.kind === 'expression';

      if (strategy === 'overwrite' && sameOwnerKind) {
        const preservedId = nextDecisions[owner.index].id;
        nodeIdMap.set(incDec.id, preservedId);
        nextDecisions[owner.index] = {
          ...incDec,
          id: preservedId,
          drdId: mappedDrdId || nextDecisions[owner.index].drdId,
        };
        dmnOwnerByXmlId.set(incDec.decisionKey, { kind: category, index: owner.index });
        decisionsUpdated += 1;
        nextActiveDecisionId = preservedId;
      } else if (strategy === 'rename_existing') {
        const requestedExisting = (rawRes?.newId || '').trim() || `${incDec.decisionKey}_old`;
        const renamedExistingKey = makeUniqueKey(requestedExisting, usedDmnXmlIds);
        renameAnyDmnOwnerKey(incDec.decisionKey, renamedExistingKey);
        const newIdx = nextDecisions.length;
        dmnOwnerByXmlId.set(incDec.decisionKey, { kind: category, index: newIdx });
        nodeIdMap.set(incDec.id, incDec.id);
        nextDecisions.push({ ...incDec, drdId: mappedDrdId });
        decisionsAdded += 1;
        nextActiveDecisionId = incDec.id;
      } else if (strategy === 'rename_new' || (strategy === 'overwrite' && !sameOwnerKind)) {
        const requestedNew = (rawRes?.newId || '').trim() || incDec.decisionKey;
        const uniqueKey = makeUniqueKey(requestedNew, usedDmnXmlIds);
        renamedIncomingDecisionKeys.set(incDec.decisionKey, uniqueKey);
        const newId = `dec_${Math.random().toString(36).slice(2, 8)}`;
        nodeIdMap.set(incDec.id, newId);
        renamedIncomingById.set(newId, { oldKey: incDec.decisionKey, newKey: uniqueKey });

        const colIdMap = new Map<string, string>();
        const clonedInputs = incDec.inputs.map((inp) => {
          const cid = makeUniqueKey(inp.id, usedDmnColIds);
          if (cid !== inp.id) colIdMap.set(inp.id, cid);
          return { ...inp, id: cid };
        });
        const clonedOutputs = incDec.outputs.map((out) => {
          const cid = makeUniqueKey(out.id, usedDmnColIds);
          if (cid !== out.id) colIdMap.set(out.id, cid);
          return { ...out, id: cid };
        });
        const clonedRules = incDec.rules.map((r) => {
          const rid = makeUniqueKey(r.id, usedDmnRuleIds);
          const nextIn: Record<string, string> = {};
          for (const [k, v] of Object.entries(r.inputEntries)) nextIn[colIdMap.get(k) || k] = v;
          const nextOut: Record<string, string> = {};
          for (const [k, v] of Object.entries(r.outputEntries)) nextOut[colIdMap.get(k) || k] = v;
          return { ...r, id: rid, inputEntries: nextIn, outputEntries: nextOut };
        });

        const newIdx = nextDecisions.length;
        dmnOwnerByXmlId.set(uniqueKey, { kind: category, index: newIdx });
        nextDecisions.push({
          ...incDec,
          id: newId,
          decisionKey: uniqueKey,
          drdId: mappedDrdId,
          inputs: clonedInputs,
          outputs: clonedOutputs,
          rules: clonedRules,
        });
        decisionsAdded += 1;
        nextActiveDecisionId = newId;
      } else {
        if (sameOwnerKind) {
          nodeIdMap.set(incDec.id, nextDecisions[owner.index].id);
        }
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

    // Generic helper for InputData, KnowledgeSources, BKMs, DecisionServices, TextAnnotations
    const mergeDmnNodeCollection = <T extends { id: string; key: string; drdId?: string }>(
      incomingItems: T[],
      targetList: T[],
      category: 'inputData' | 'knowledgeSource' | 'bkm' | 'decisionService' | 'dmnAnnotation',
      idPrefix: string,
      transformIncoming?: (item: T) => T
    ) => {
      for (const rawInc of incomingItems) {
        if (rawInc.drdId && skippedDrdSlotKeys.has(rawInc.drdId)) {
          skippedIncomingNodeIds.add(rawInc.id);
          skippedCount += 1;
          continue;
        }
        const inc = transformIncoming ? transformIncoming(rawInc) : rawInc;
        const mappedDrdId = resolveDrdId(inc.drdId);
        const owner = dmnOwnerByXmlId.get(inc.key);

        if (!owner) {
          usedDmnXmlIds.add(inc.key);
          dmnOwnerByXmlId.set(inc.key, { kind: category, index: targetList.length });
          nodeIdMap.set(inc.id, inc.id);
          targetList.push({ ...inc, drdId: mappedDrdId });
          continue;
        }

        const conflictKey = nextConflictKey(`${category}::${inc.key}`);
        const rawRes = resolutions?.[conflictKey];
        const rawStrategy =
          rawRes?.strategy ||
          (policy === 'overwrite' ? 'overwrite' : policy === 'keepBoth' ? 'rename_new' : 'skip');
        const strategy =
          policy === 'keepBoth' && rawStrategy !== 'rename_existing' ? 'rename_new' : rawStrategy;
        const sameOwnerKind = owner.kind === category;

        if (strategy === 'overwrite' && sameOwnerKind) {
          const preservedId = targetList[owner.index].id;
          nodeIdMap.set(inc.id, preservedId);
          targetList[owner.index] = {
            ...inc,
            id: preservedId,
            drdId: mappedDrdId || targetList[owner.index].drdId,
          };
        } else if (strategy === 'rename_existing') {
          const requestedExisting = (rawRes?.newId || '').trim() || `${inc.key}_old`;
          const renamedExistingKey = makeUniqueKey(requestedExisting, usedDmnXmlIds);
          renameAnyDmnOwnerKey(inc.key, renamedExistingKey);
          dmnOwnerByXmlId.set(inc.key, { kind: category, index: targetList.length });
          nodeIdMap.set(inc.id, inc.id);
          targetList.push({ ...inc, drdId: mappedDrdId });
        } else if (strategy === 'rename_new' || (strategy === 'overwrite' && !sameOwnerKind)) {
          const requestedNew = (rawRes?.newId || '').trim() || inc.key;
          const uniqueKey = makeUniqueKey(requestedNew, usedDmnXmlIds);
          const newId = `${idPrefix}_${Math.random().toString(36).slice(2, 8)}`;
          nodeIdMap.set(inc.id, newId);
          dmnOwnerByXmlId.set(uniqueKey, { kind: category, index: targetList.length });
          targetList.push({ ...inc, id: newId, key: uniqueKey, drdId: mappedDrdId });
        } else {
          if (sameOwnerKind) {
            nodeIdMap.set(inc.id, targetList[owner.index].id);
          }
          skippedIncomingNodeIds.add(inc.id);
          skippedCount += 1;
        }
      }
    };

    mergeDmnNodeCollection(parsed.dmnModel.inputData, nextInputData, 'inputData', 'inp');
    mergeDmnNodeCollection(
      parsed.dmnModel.knowledgeSources,
      nextKnowledgeSources,
      'knowledgeSource',
      'ks'
    );
    mergeDmnNodeCollection(
      parsed.dmnModel.businessKnowledgeModels || [],
      nextBkms,
      'bkm',
      'bkm'
    );
    const remapDsKeys = (keys?: string[]) =>
      keys?.map((k) => renamedIncomingDecisionKeys.get(k) || k);
    mergeDmnNodeCollection(
      parsed.dmnModel.decisionServices || [],
      nextDs,
      'decisionService',
      'ds',
      (inc) => ({
        ...inc,
        outputDecisionKeys: remapDsKeys(inc.outputDecisionKeys),
        encapsulatedDecisionKeys: remapDsKeys(inc.encapsulatedDecisionKeys),
      })
    );
    mergeDmnNodeCollection(
      parsed.dmnModel.textAnnotations || [],
      nextAnns,
      'dmnAnnotation',
      'dta'
    );

    const resolveMergedNodeDrdId = (id: string): string | undefined =>
      nextDecisions.find((d) => d.id === id)?.drdId ||
      nextInputData.find((i) => i.id === id)?.drdId ||
      nextKnowledgeSources.find((k) => k.id === id)?.drdId ||
      nextBkms.find((b) => b.id === id)?.drdId ||
      nextDs.find((s) => s.id === id)?.drdId ||
      nextAnns.find((a) => a.id === id)?.drdId;

    // Remap and merge DRD Requirements (Connections)
    const reqIndexByComposite = new Map<string, number>();
    nextRequirements.forEach((r, idx) =>
      reqIndexByComposite.set(`${r.kind}::${r.sourceId}::${r.targetDecisionId}`, idx)
    );

    for (const r of parsed.dmnModel.requirements) {
      if (
        (r.drdId && skippedDrdSlotKeys.has(r.drdId)) ||
        skippedIncomingNodeIds.has(r.sourceId) ||
        skippedIncomingNodeIds.has(r.targetDecisionId)
      ) {
        continue;
      }
      const src = nodeIdMap.get(r.sourceId) || r.sourceId;
      const tgt = nodeIdMap.get(r.targetDecisionId) || r.targetDecisionId;
      const tgtDrdId = resolveMergedNodeDrdId(tgt);
      const srcDrdId = resolveMergedNodeDrdId(src);
      const drdId =
        tgtDrdId && srcDrdId && tgtDrdId === srcDrdId
          ? tgtDrdId
          : resolveDrdId(r.drdId) || tgtDrdId || srcDrdId;
      const composite = `${r.kind}::${src}::${tgt}`;
      const rawXmlKey = getDmnRequirementXmlId(r);
      const existingXmlOwner = dmnOwnerByXmlId.get(rawXmlKey);

      if (!existingXmlOwner) {
        if (reqIndexByComposite.has(composite)) continue;
        usedDmnXmlIds.add(rawXmlKey);
        const nextIdx = nextRequirements.length;
        dmnOwnerByXmlId.set(rawXmlKey, { kind: 'dmnConnection', index: nextIdx });
        reqIndexByComposite.set(composite, nextIdx);
        nextRequirements.push({
          ...r,
          sourceId: src,
          targetDecisionId: tgt,
          drdId,
        });
        continue;
      }

      const conflictKey = nextConflictKey(`dmnConnection::${rawXmlKey}`);
      const rawRes = resolutions?.[conflictKey];
      const rawStrategy =
        rawRes?.strategy ||
        (policy === 'overwrite' ? 'overwrite' : policy === 'keepBoth' ? 'rename_new' : 'skip');
      const strategy =
        policy === 'keepBoth' && rawStrategy !== 'rename_existing' ? 'rename_new' : rawStrategy;

      const sameEndpointsIdx = reqIndexByComposite.get(composite);
      const isSameDrdOverwrite =
        strategy === 'overwrite' &&
        existingXmlOwner.kind === 'dmnConnection' &&
        sameEndpointsIdx !== undefined;

      if (isSameDrdOverwrite) {
        nextRequirements[sameEndpointsIdx] = {
          ...nextRequirements[sameEndpointsIdx],
          ...(r.waypoints ? { waypoints: r.waypoints } : {}),
          drdId: drdId || nextRequirements[sameEndpointsIdx].drdId,
        };
      } else if (strategy === 'skip') {
        skippedCount += 1;
      } else if (strategy === 'rename_existing') {
        const requestedExisting = (rawRes?.newId || '').trim() || `${rawXmlKey}_old`;
        const uniqueExisting = makeUniqueKey(requestedExisting, usedDmnXmlIds);
        renameAnyDmnOwnerKey(rawXmlKey, uniqueExisting);
        if (sameEndpointsIdx !== undefined) {
          nextRequirements[sameEndpointsIdx] = {
            ...nextRequirements[sameEndpointsIdx],
            ...(r.waypoints ? { waypoints: r.waypoints } : {}),
            key: rawXmlKey,
            drdId: drdId || nextRequirements[sameEndpointsIdx].drdId,
          };
        } else {
          const nextIdx = nextRequirements.length;
          dmnOwnerByXmlId.set(rawXmlKey, { kind: 'dmnConnection', index: nextIdx });
          reqIndexByComposite.set(composite, nextIdx);
          nextRequirements.push({
            ...r,
            key: rawXmlKey,
            sourceId: src,
            targetDecisionId: tgt,
            drdId,
          });
        }
      } else {
        // rename_new (also safe fallback when overwrite isn't applicable across different DRDs/endpoints)
        if (sameEndpointsIdx !== undefined) continue;
        const requestedNew = (rawRes?.newId || '').trim() || rawXmlKey;
        const uniqueNew = makeUniqueKey(requestedNew, usedDmnXmlIds);
        const newId = `req_${Math.random().toString(36).slice(2, 8)}`;
        const nextIdx = nextRequirements.length;
        dmnOwnerByXmlId.set(uniqueNew, { kind: 'dmnConnection', index: nextIdx });
        reqIndexByComposite.set(composite, nextIdx);
        nextRequirements.push({
          ...r,
          id: newId,
          key: uniqueNew,
          sourceId: src,
          targetDecisionId: tgt,
          drdId,
        });
      }
    }

    // Remap and merge DRD Associations (Connections)
    const assocIndexByComposite = new Map<string, number>();
    nextAssociations.forEach((a, idx) =>
      assocIndexByComposite.set(`${a.sourceId}::${a.targetId}`, idx)
    );

    for (const a of parsed.dmnModel.associations || []) {
      if (
        (a.drdId && skippedDrdSlotKeys.has(a.drdId)) ||
        (skippedIncomingNodeIds.has(a.sourceId) && skippedIncomingNodeIds.has(a.targetId))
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
      const rawXmlKey = getDmnAssociationXmlId(a);
      const existingXmlOwner = dmnOwnerByXmlId.get(rawXmlKey);

      if (!existingXmlOwner) {
        if (assocIndexByComposite.has(composite)) continue;
        usedDmnXmlIds.add(rawXmlKey);
        const nextIdx = nextAssociations.length;
        dmnOwnerByXmlId.set(rawXmlKey, { kind: 'dmnConnection', index: nextIdx });
        assocIndexByComposite.set(composite, nextIdx);
        nextAssociations.push({ ...a, sourceId: src, targetId: tgt, drdId });
        continue;
      }

      const conflictKey = nextConflictKey(`dmnConnection::${rawXmlKey}`);
      const rawRes = resolutions?.[conflictKey];
      const rawStrategy =
        rawRes?.strategy ||
        (policy === 'overwrite' ? 'overwrite' : policy === 'keepBoth' ? 'rename_new' : 'skip');
      const strategy =
        policy === 'keepBoth' && rawStrategy !== 'rename_existing' ? 'rename_new' : rawStrategy;

      const sameEndpointsIdx = assocIndexByComposite.get(composite);
      if (
        strategy === 'overwrite' &&
        existingXmlOwner.kind === 'dmnConnection' &&
        sameEndpointsIdx !== undefined
      ) {
        nextAssociations[sameEndpointsIdx] = {
          ...nextAssociations[sameEndpointsIdx],
          ...(a.waypoints ? { waypoints: a.waypoints } : {}),
          drdId: drdId || nextAssociations[sameEndpointsIdx].drdId,
        };
      } else if (strategy === 'skip') {
        skippedCount += 1;
      } else if (strategy === 'rename_existing') {
        const requestedExisting = (rawRes?.newId || '').trim() || `${rawXmlKey}_old`;
        const uniqueExisting = makeUniqueKey(requestedExisting, usedDmnXmlIds);
        renameAnyDmnOwnerKey(rawXmlKey, uniqueExisting);
        if (sameEndpointsIdx !== undefined) {
          nextAssociations[sameEndpointsIdx] = {
            ...nextAssociations[sameEndpointsIdx],
            ...(a.waypoints ? { waypoints: a.waypoints } : {}),
            key: rawXmlKey,
            drdId: drdId || nextAssociations[sameEndpointsIdx].drdId,
          };
        } else {
          const nextIdx = nextAssociations.length;
          dmnOwnerByXmlId.set(rawXmlKey, { kind: 'dmnConnection', index: nextIdx });
          assocIndexByComposite.set(composite, nextIdx);
          nextAssociations.push({ ...a, key: rawXmlKey, sourceId: src, targetId: tgt, drdId });
        }
      } else {
        if (sameEndpointsIdx !== undefined) continue;
        const requestedNew = (rawRes?.newId || '').trim() || rawXmlKey;
        const uniqueNew = makeUniqueKey(requestedNew, usedDmnXmlIds);
        const newId = `da_${Math.random().toString(36).slice(2, 8)}`;
        const nextIdx = nextAssociations.length;
        dmnOwnerByXmlId.set(uniqueNew, { kind: 'dmnConnection', index: nextIdx });
        assocIndexByComposite.set(composite, nextIdx);
        nextAssociations.push({
          ...a,
          id: newId,
          key: uniqueNew,
          sourceId: src,
          targetId: tgt,
          drdId,
        });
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

    const currentActiveDrdRemapped =
      current.dmnModel.activeDrdId && renamedExistingDrdIds.has(current.dmnModel.activeDrdId)
        ? renamedExistingDrdIds.get(current.dmnModel.activeDrdId)
        : current.dmnModel.activeDrdId;

    const nextActiveDrdId =
      lastAddedDrdId ||
      (nextActiveDecisionId
        ? remappedDecisions.find((d) => d.id === nextActiveDecisionId)?.drdId
        : undefined) ||
      currentActiveDrdRemapped ||
      baseDrds[0]?.id;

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

  const mergedProject = finalizeUniqueWorkspaceIds({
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
  });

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

  const bundle = parseCamundaFilesForMerge(files, current.name);
  return mergeBundleIntoWorkspace(
    current,
    bundle,
    { hasBpmn, hasDmn, hasSchema, hasCompanion },
    policy,
    resolutions
  );
}

export function createProjectFromImportedFiles(
  files: UploadedModelFile[],
  projectName = 'Imported Operaton Workspace',
  resolutions?: Record<string, ImportConflictResolution>
): { project: WorkspaceProject; summary: ImportedFilesSummary } {
  const hasBpmn = files.some((f) => f.name.toLowerCase().endsWith('.bpmn'));
  const hasDmn = files.some((f) => f.name.toLowerCase().endsWith('.dmn'));
  const bundle = parseCamundaFilesForMerge(files, projectName);

  const emptyBase: WorkspaceProject = {
    ...bundle.project,
    processes: [],
    dmnModel: {
      ...bundle.project.dmnModel,
      drds: [],
      decisions: [],
      inputData: [],
      knowledgeSources: [],
      businessKnowledgeModels: undefined,
      decisionServices: undefined,
      textAnnotations: undefined,
      associations: undefined,
      requirements: [],
    },
  };

  const merged = mergeBundleIntoWorkspace(
    emptyBase,
    bundle,
    { hasBpmn: true, hasDmn: true, hasSchema: true, hasCompanion: true },
    'overwrite',
    resolutions
  );

  let finalProj = merged.project;
  // Restore clean fallback process/decision if user only imported DMN or only BPMN
  if (!hasBpmn && bundle.usedFallbackProcess && finalProj.processes.length === 0) {
    finalProj = { ...finalProj, processes: bundle.project.processes };
  }
  if (!hasDmn && bundle.usedFallbackDecision && finalProj.dmnModel.decisions.length === 0) {
    finalProj = {
      ...finalProj,
      dmnModel: { ...finalProj.dmnModel, decisions: bundle.project.dmnModel.decisions },
    };
  }
  finalProj = finalizeUniqueWorkspaceIds(finalProj);

  return {
    project: finalProj,
    summary: {
      ...bundle.summary,
      processCount: finalProj.processes.length,
      decisionCount: finalProj.dmnModel.decisions.length,
      inputDataCount: finalProj.dmnModel.inputData.length,
      knowledgeSourceCount: finalProj.dmnModel.knowledgeSources.length,
    },
  };
}
