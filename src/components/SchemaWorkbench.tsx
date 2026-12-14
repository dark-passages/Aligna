import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowUpRight,
  Check,
  ChevronDown,
  ChevronRight,
  ChevronsDownUp,
  ChevronsUpDown,
  Copy,
  Database,
  HelpCircle,
  Layers,
  Lock,
  Plus,
  Search,
  Sparkles,
  Trash2,
  Wand2,
  X,
} from 'lucide-react';
import { generateMeaningfulId, generateSnakeId } from '../engine/idGenerator';
import {
  analyzeVariableUsages,
  ConvertToDatabaseTablesResult,
  ReferenceTargetKind,
  UsageNavigationTarget,
  VariableUsageEntry,
} from '../engine/referenceSync';
import {
  buildSampleRecordFromTable,
  coerceValueToType,
  deriveDatabaseTableData,
  expandDottedFieldNameInSchema,
  isGeneratedOutputObject,
  jsonSchemaToProcessSchema,
  mergeSchemaFieldTrees,
  schemaToJsonSchema,
} from '../engine/schemaSync';
import { sortByAlpha } from '../engine/sortUtils';
import { useResizablePanel } from '../hooks/useResizablePanel';
import { PanelResizeHandle } from './PanelResizeHandle';
import {
  DrdFolderIcon,
  OBJECT_REF_STYLES,
  ObjectRefIcon,
  ObjectRefKind,
} from './TaskIcons';
import {
  BpmnNode,
  BpmnProcess,
  DatabaseColumn,
  DatabaseColumnType,
  DatabaseSampleRow,
  DatabaseSource,
  DmnDecisionTable,
  DmnModel,
  ProcessSchema,
  SchemaField,
  SchemaFieldType,
  WorkspaceProject,
} from '../types/model';

export interface RenameReferenceRequest {
  kind: ReferenceTargetKind;
  oldValue: string;
  newValue: string;
  label: string;
  onRevert: () => void;
  onCommit?: (updateAllRefs: boolean) => void;
}

interface SchemaWorkbenchProps {
  schema: ProcessSchema;
  databaseSources: DatabaseSource[];
  dmnModel?: DmnModel;
  processes?: BpmnProcess[];
  activeSubTab?: 'variables' | 'databases';
  onChangeSubTab?: (tab: 'variables' | 'databases') => void;
  onChangeSchema: (next: ProcessSchema) => void;
  onChangeDatabaseSources: (next: DatabaseSource[]) => void;
  onRenameVariableFriendlyName?: (
    schemaPath: string,
    nextFriendlyName: string,
    nextSchema?: ProcessSchema
  ) => void;
  onRenameLinkedDecision?: (decisionIdOrKey: string, nextName: string) => void;
  onOpenDecision?: (decisionId: string) => void;
  onOpenDrd?: (
    drdId?: string,
    nodeKind?: 'decision' | 'inputData' | 'knowledgeSource',
    nodeId?: string
  ) => void;
  onOpenProcess?: (
    processId: string,
    subProcessId?: string | null,
    elementId?: string | null
  ) => void;
  onRequestReferenceCheck?: (req: RenameReferenceRequest) => void;
  onConvertToDatabaseTables?: (fieldId: string) => ConvertToDatabaseTablesResult | null;
}

const FIELD_TYPES: SchemaFieldType[] = [
  'string',
  'integer',
  'double',
  'boolean',
  'date',
  'enum',
  'object',
  'array',
];

const DB_COLUMN_TYPES: DatabaseColumnType[] = [
  'string',
  'integer',
  'double',
  'boolean',
  'date',
];

function makeId(prefix: string): string {
  return `${prefix}_${Math.random().toString(36).slice(2, 9)}`;
}

function resolveUsageEntryKind(
  entry: VariableUsageEntry,
  dmnModel?: DmnModel
): ObjectRefKind {
  if (entry.target.kind === 'drd') return 'drd';
  if (entry.target.kind === 'process') {
    return entry.objectKind === 'Sub-Process' ? 'subprocess' : 'bpmn';
  }
  if (entry.target.kind === 'decision') {
    if (entry.objectKind === 'FEEL Expression') return 'expression';
    const targetDecisionId = entry.target.decisionId;
    const dec = dmnModel?.decisions.find((d) => d.id === targetDecisionId);
    if (dec?.decisionKind === 'literalExpression') return 'expression';
    return 'dmn';
  }
  return 'unknown';
}

export function SchemaWorkbench({
  schema,
  databaseSources,
  dmnModel,
  processes = [],
  activeSubTab,
  onChangeSubTab,
  onChangeSchema,
  onChangeDatabaseSources,
  onRenameVariableFriendlyName,
  onRenameLinkedDecision,
  onOpenDecision,
  onOpenDrd,
  onOpenProcess,
  onRequestReferenceCheck,
  onConvertToDatabaseTables,
}: SchemaWorkbenchProps) {
  const [internalSubTab, setInternalSubTab] = useState<'variables' | 'databases'>('variables');
  const subTab = activeSubTab ?? internalSubTab;
  const setSubTab = (tab: 'variables' | 'databases') => {
    setInternalSubTab(tab);
    onChangeSubTab?.(tab);
  };
  const [searchQuery, setSearchQuery] = useState('');
  const [jsonText, setJsonText] = useState(() => schemaToJsonSchema(schema));
  const [jsonError, setJsonError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [collapsedIds, setCollapsedIds] = useState<Set<string>>(() => new Set());
  const [enumDrafts, setEnumDrafts] = useState<Record<string, string>>({});
  const [activeEditGroup, setActiveEditGroup] = useState<string | null>(null);
  const [conversionNotice, setConversionNotice] = useState<{
    targetPath: string;
    createdNames: string[];
    updatedNames: string[];
    updatedRefCount: number;
  } | null>(null);
  const [usageModalTarget, setUsageModalTarget] = useState<{
    title: string;
    path: string;
    kindLabel: string;
    mode: 'variable' | 'databaseColumn' | 'databaseTable';
    dbSourceId?: string;
  } | null>(null);
  const [usageFilter, setUsageFilter] = useState('');
  const frozenOrdersRef = useRef<Record<string, string[]>>({});
  const autoIdSessionRef = useRef<string | null>(null);
  const focusBaselineRef = useRef<Record<string, string>>({});
  const {
    width: rightPanelWidth,
    isDragging: isResizingRight,
    startResize: startResizeRight,
    resetWidth: resetRightWidth,
  } = useResizablePanel({
    storageKey: 'aligna_panel_schema_right',
    defaultWidth: 440,
    minWidth: 300,
    maxWidth: 720,
    side: 'right',
  });

  const projectSnapshot: WorkspaceProject = useMemo(
    () => ({
      id: 'schema_view',
      name: '',
      description: '',
      updatedAt: '',
      schema,
      databaseSources,
      dmnModel: dmnModel || {
        id: 'empty_dmn',
        name: '',
        namespace: '',
        decisions: [],
        inputData: [],
        knowledgeSources: [],
        requirements: [],
      },
      processes,
      activeProcessId: processes[0]?.id || '',
      activeDecisionId: dmnModel?.decisions[0]?.id || '',
    }),
    [schema, databaseSources, dmnModel, processes]
  );

  const usageModalSummary = useMemo(() => {
    if (!usageModalTarget) return null;
    return analyzeVariableUsages(projectSnapshot, usageModalTarget.path, {
      mode: usageModalTarget.mode,
      dbSourceId: usageModalTarget.dbSourceId,
      includeChildPaths: usageModalTarget.mode === 'variable',
    });
  }, [projectSnapshot, usageModalTarget]);

  const navigateToTarget = (target: UsageNavigationTarget) => {
    if (target.kind === 'decision') {
      onOpenDecision?.(target.decisionId);
      setUsageModalTarget(null);
      return;
    }
    if (target.kind === 'drd') {
      onOpenDrd?.(target.drdId, target.nodeKind, target.nodeId);
      setUsageModalTarget(null);
      return;
    }
    onOpenProcess?.(target.processId, target.subProcessId, target.nodeId);
    setUsageModalTarget(null);
  };

  // Sync visual schema changes -> JSON Schema editor
  useEffect(() => {
    setJsonText(schemaToJsonSchema(schema));
    setJsonError(null);
  }, [schema]);

  const handleJsonChange = (nextText: string) => {
    setJsonText(nextText);
    const parsed = jsonSchemaToProcessSchema(nextText, schema);
    if (parsed.ok) {
      setJsonError(null);
      onChangeSchema(parsed.schema);
    } else {
      setJsonError(parsed.error);
    }
  };

  const handleCopyJson = async () => {
    await navigator.clipboard.writeText(jsonText);
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  };

  const isFieldExpandable = (field: SchemaField): boolean =>
    field.type === 'object' ||
    (field.type === 'array' &&
      (field.itemType === 'object' || Boolean(field.children && field.children.length > 0)));

  const collectExpandableIds = (fields: SchemaField[]): string[] => {
    const ids: string[] = [];
    for (const f of fields) {
      if (isFieldExpandable(f)) {
        ids.push(f.id);
      }
      if (f.children && f.children.length > 0) {
        ids.push(...collectExpandableIds(f.children));
      }
    }
    return ids;
  };

  const expandableIds = collectExpandableIds(schema.fields);
  const allCollapsed =
    expandableIds.length > 0 && expandableIds.every((id) => collapsedIds.has(id));
  const allExpanded = expandableIds.length > 0 && collapsedIds.size === 0;

  const handleOpenAll = () => {
    setCollapsedIds(new Set());
  };

  const handleCloseAll = () => {
    setCollapsedIds(new Set(expandableIds));
  };

  const toggleCollapse = (id: string) => {
    setCollapsedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const updateFieldInTree = (
    fields: SchemaField[],
    targetId: string,
    updater: (f: SchemaField) => SchemaField
  ): SchemaField[] => {
    return fields.map((f) => {
      if (f.id === targetId) {
        return updater(f);
      }
      if (f.children) {
        return { ...f, children: updateFieldInTree(f.children, targetId, updater) };
      }
      return f;
    });
  };

  const deleteFieldInTree = (fields: SchemaField[], targetId: string): SchemaField[] => {
    return fields
      .filter((f) => f.id !== targetId)
      .map((f) => (f.children ? { ...f, children: deleteFieldInTree(f.children, targetId) } : f));
  };

  const addTopLevelField = () => {
    const idx = schema.fields.length + 1;
    const newField: SchemaField = {
      id: makeId('fld'),
      name: `variable${idx}`,
      friendlyName: '',
      type: 'string',
      sourceKind: 'process',
      required: true,
    };
    onChangeSchema({
      ...schema,
      fields: [...schema.fields, newField],
    });
  };

  const addChildField = (parentId: string) => {
    const child: SchemaField = {
      id: makeId('fld'),
      name: 'property',
      friendlyName: '',
      type: 'string',
      sourceKind: 'process',
      required: true,
    };
    setCollapsedIds((prev) => {
      const next = new Set(prev);
      next.delete(parentId);
      return next;
    });
    onChangeSchema({
      ...schema,
      fields: updateFieldInTree(schema.fields, parentId, (parent) => ({
        ...parent,
        itemType: parent.type === 'array' ? 'object' : parent.itemType,
        children: [...(parent.children || []), child],
      })),
    });
  };

  const handleConvertToDbTables = (fieldId: string) => {
    if (!onConvertToDatabaseTables) return;
    const res = onConvertToDatabaseTables(fieldId);
    if (res && (res.createdTables.length > 0 || res.updatedTables.length > 0)) {
      setConversionNotice({
        targetPath: res.targetPath,
        createdNames: res.createdTables.map((t) => t.tableName),
        updatedNames: res.updatedTables.map((t) => t.tableName),
        updatedRefCount: res.updatedRefCount,
      });
    }
  };

  const triggerRenameCheck = (
    kind: ReferenceTargetKind,
    oldVal: string,
    newVal: string,
    label: string,
    onRevert: () => void,
    onCommit?: (updateAllRefs: boolean) => void
  ) => {
    if (!oldVal.trim() || !newVal.trim() || oldVal.trim() === newVal.trim()) return;
    if (!onRequestReferenceCheck) {
      onCommit?.(false);
      return;
    }
    onRequestReferenceCheck({
      kind,
      oldValue: oldVal.trim(),
      newValue: newVal.trim(),
      label,
      onRevert,
      onCommit,
    });
  };

  const addDatabaseSource = () => {
    const emptyCol: DatabaseColumn = {
      id: makeId('dbc'),
      name: '',
      friendlyName: '',
      type: 'string',
    };
    const emptyRow: DatabaseSampleRow = {
      id: makeId('dbr'),
      values: { [emptyCol.id]: '' },
    };
    const db: DatabaseSource = {
      id: makeId('db'),
      name: `Database Lookup ${databaseSources.length + 1}`,
      tableName: `lookup_table_${databaseSources.length + 1}`,
      connectionName: 'jdbc/PrimaryDS',
      columns: [emptyCol],
      rows: [emptyRow],
      sampleRecord: {},
    };
    onChangeDatabaseSources([...databaseSources, db]);
  };

  const updateDatabaseTable = (
    dbId: string,
    updater: (data: {
      columns: DatabaseColumn[];
      rows: DatabaseSampleRow[];
    }) => {
      columns: DatabaseColumn[];
      rows: DatabaseSampleRow[];
    }
  ) => {
    onChangeDatabaseSources(
      databaseSources.map((item) => {
        if (item.id !== dbId) return item;
        const current = deriveDatabaseTableData(item);
        const next = updater(current);
        return {
          ...item,
          columns: next.columns,
          rows: next.rows,
          sampleRecord: buildSampleRecordFromTable(next.columns, next.rows),
        };
      })
    );
  };

  const resolveLinkedDecision = (
    field: SchemaField,
    fullPath: string
  ): DmnDecisionTable | undefined => {
    const decisions = dmnModel?.decisions || [];
    if (decisions.length === 0) return undefined;
    if (field.sourceRef) {
      const byRef = decisions.find(
        (d) => d.id === field.sourceRef || d.decisionKey === field.sourceRef
      );
      if (byRef) return byRef;
    }
    const cleanPath = fullPath.trim();
    if (cleanPath) {
      const byOutput = decisions.find(
        (d) =>
          d.resultVariable === cleanPath ||
          d.outputs.some(
            (o) =>
              o.schemaPath === cleanPath ||
              (o.schemaPath && o.schemaPath.startsWith(`${cleanPath}.`))
          )
      );
      if (byOutput) return byOutput;
    }
    return decisions.find((d) => d.decisionKey === field.name);
  };

  const resolveLinkedProcessTarget = (
    field: SchemaField,
    fullPath: string
  ):
    | {
        process: BpmnProcess;
        subProcessId?: string;
        node?: BpmnNode;
      }
    | undefined => {
    if (processes.length === 0) return undefined;
    const cleanPath = fullPath.trim();
    const pathMatchesVar = (candidate: string | undefined): boolean => {
      if (!candidate || !cleanPath) return false;
      const trimmed = candidate.trim();
      return trimmed === cleanPath || trimmed.startsWith(`${cleanPath}.`);
    };
    const escapedPath = cleanPath.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const exprPattern = cleanPath
      ? new RegExp(`(^|[^A-Za-z0-9_])${escapedPath}(?:\\.|[^A-Za-z0-9_]|$)`)
      : null;
    const exprReferencesVar = (expr: string | undefined): boolean =>
      Boolean(expr && exprPattern && exprPattern.test(expr));

    const findBestNodeInProcess = (
      proc: BpmnProcess
    ): { subProcessId?: string; node?: BpmnNode } | undefined => {
      // Priority 1: Node introducing/producing the variable (formFields, outputMappings, resultVariable)
      const producer = proc.nodes.find(
        (n) =>
          n.formFields?.some((ff) => pathMatchesVar(ff.schemaPath)) ||
          n.outputMappings?.some((m) => pathMatchesVar(m.schemaPath)) ||
          pathMatchesVar(n.resultVariable)
      );
      if (producer) {
        return {
          subProcessId: producer.parentSubProcessId || (producer.type === 'subProcess' ? producer.id : undefined),
          node: producer,
        };
      }

      // Priority 2: Node reading the variable via inputMappings
      const reader = proc.nodes.find((n) =>
        n.inputMappings?.some(
          (m) => pathMatchesVar(m.schemaPath) || exprReferencesVar(m.expression)
        )
      );
      if (reader) {
        return {
          subProcessId: reader.parentSubProcessId || (reader.type === 'subProcess' ? reader.id : undefined),
          node: reader,
        };
      }

      // Priority 3: Edge condition referencing the variable
      const edge = proc.edges.find((e) => exprReferencesVar(e.conditionExpression));
      if (edge) {
        const sourceNode = proc.nodes.find((n) => n.id === edge.sourceId);
        return {
          subProcessId: sourceNode?.parentSubProcessId,
          node: sourceNode,
        };
      }
      return undefined;
    };

    // 1. Explicit sourceRef match to process or node
    if (field.sourceRef) {
      const explicitProc = processes.find(
        (p) => p.id === field.sourceRef || p.processKey === field.sourceRef
      );
      if (explicitProc) {
        const best = findBestNodeInProcess(explicitProc);
        return { process: explicitProc, ...best };
      }
      for (const proc of processes) {
        const directNode = proc.nodes.find((n) => n.id === field.sourceRef);
        if (directNode) {
          return {
            process: proc,
            subProcessId:
              directNode.parentSubProcessId ||
              (directNode.type === 'subProcess' ? directNode.id : undefined),
            node: directNode,
          };
        }
      }
    }

    // 2. Dynamic reference scan across all processes
    for (const proc of processes) {
      const best = findBestNodeInProcess(proc);
      if (best) return { process: proc, ...best };
    }

    // 3. Fallback to root workspace process
    return { process: processes[0] };
  };

  const normalizedQuery = searchQuery.trim().toLowerCase();

  const fieldMatchesDirectly = (
    field: SchemaField,
    fullPath: string,
    query: string,
    depth: number
  ): boolean => {
    if (!query) return true;
    const parts: string[] = [
      field.friendlyName || '',
      field.name || '',
      fullPath,
      field.type || '',
      field.description || '',
      ...(field.enumValues || []),
    ];
    if (depth === 0) {
      if (isGeneratedOutputObject(field) || field.sourceKind === 'dmnOutput') {
        const dec = resolveLinkedDecision(field, fullPath);
        if (dec) {
          parts.push(dec.name || '', dec.decisionKey || '');
        }
      } else if (field.sourceKind === 'database') {
        const db = databaseSources.find((d) => d.id === field.sourceRef);
        if (db) {
          parts.push(db.name || '', db.tableName || '');
        }
      } else {
        const usage = analyzeVariableUsages(projectSnapshot, fullPath, {
          mode: 'variable',
          includeChildPaths: true,
        });
        if (usage.primaryWriter) {
          parts.push(
            usage.primaryWriter.objectName,
            usage.primaryWriter.objectKind,
            usage.primaryWriter.roleLabel,
            usage.primaryWriter.contextLabel || ''
          );
        }
        for (const r of usage.readers.slice(0, 3)) {
          parts.push(r.objectName, r.objectKind);
        }
        const procTarget = resolveLinkedProcessTarget(field, fullPath);
        if (procTarget) {
          parts.push(
            procTarget.process.name || '',
            procTarget.process.processKey || '',
            procTarget.node?.name || ''
          );
        }
      }
    }
    return parts.some((p) => p.toLowerCase().includes(query));
  };

  const hasMatchingDescendant = (
    field: SchemaField,
    fullPath: string,
    query: string,
    depth: number
  ): boolean => {
    if (!query || !field.children || field.children.length === 0) return false;
    return field.children.some((child) => {
      const childPath = fullPath ? `${fullPath}.${child.name}` : child.name;
      return (
        fieldMatchesDirectly(child, childPath, query, depth + 1) ||
        hasMatchingDescendant(child, childPath, query, depth + 1)
      );
    });
  };

  const renderVariablesTable = (
    fields: SchemaField[],
    parentPath: string,
    depth: number,
    parentMatchedDirectly = false,
    rootAncestorField?: SchemaField
  ): React.ReactNode => {
    const visibleFields =
      normalizedQuery && !parentMatchedDirectly
        ? fields.filter((f) => {
            const fp = parentPath ? `${parentPath}.${f.name}` : f.name;
            return (
              fieldMatchesDirectly(f, fp, normalizedQuery, depth) ||
              hasMatchingDescendant(f, fp, normalizedQuery, depth)
            );
          })
        : fields;

    if (visibleFields.length === 0) {
      return (
        <div
          className={`p-4 text-center text-xs ${
            depth > 0 ? 'bg-slate-100 text-slate-500' : 'text-slate-400'
          }`}
        >
          {depth === 0
            ? normalizedQuery
              ? `No variables matching "${searchQuery.trim()}".`
              : 'No variables match the current filter.'
            : 'No nested properties yet.'}
        </div>
      );
    }

    const groupKey = `vars:${parentPath || 'root'}`;
    const sortedFields = sortByAlpha(visibleFields, (f) => {
      if (depth === 0 && (isGeneratedOutputObject(f) || f.sourceKind === 'dmnOutput')) {
        const linked = resolveLinkedDecision(f, f.name);
        if (linked?.name) return linked.name;
      }
      return f.friendlyName || f.name;
    });
    const frozenIds = activeEditGroup === groupKey ? frozenOrdersRef.current[groupKey] : null;
    const orderedFields = frozenIds
      ? [
          ...frozenIds
            .map((id) => sortedFields.find((f) => f.id === id))
            .filter((f): f is SchemaField => Boolean(f)),
          ...sortedFields.filter((f) => !frozenIds.includes(f.id)),
        ]
      : sortedFields;

    const headerRowClass =
      depth === 0
        ? 'bg-slate-50 border-b border-slate-200 text-[11px] font-semibold text-slate-600'
        : depth === 1
        ? 'bg-slate-200/85 border-b border-slate-300 text-[11px] font-semibold text-slate-700'
        : 'bg-slate-300/85 border-b border-slate-400/70 text-[11px] font-semibold text-slate-800';
    const tbodyClass =
      depth === 0
        ? 'divide-y divide-slate-200/70 bg-white'
        : depth === 1
        ? 'divide-y divide-slate-200 bg-slate-100'
        : 'divide-y divide-slate-300/80 bg-slate-200/80';
    const rowBgClass =
      depth === 0
        ? 'bg-white hover:bg-slate-50/70'
        : depth === 1
        ? 'bg-slate-100 hover:bg-slate-200/50'
        : 'bg-slate-200/80 hover:bg-slate-300/50';

    return (
      <table className="w-full border-collapse text-xs">
        <thead>
          <tr className={headerRowClass}>
            <th className="px-3 py-2 text-left min-w-[165px]">Friendly Name</th>
            <th className="px-3 py-2 text-left min-w-[170px]">Variable Name</th>
            <th className="px-3 py-2 text-left w-32">Type</th>
            {depth === 0 && <th className="px-3 py-2 text-left w-56 min-w-[205px]">Origin</th>}
            <th className="px-3 py-2 text-left min-w-[190px]">Default / Options</th>
            <th className="px-2 py-2 text-center w-12">Req</th>
            <th className="px-2 py-2 text-right w-px whitespace-nowrap">Actions</th>
          </tr>
        </thead>
        <tbody
          className={tbodyClass}
          onFocusCapture={() => {
            if (activeEditGroup !== groupKey) {
              frozenOrdersRef.current[groupKey] = orderedFields.map((f) => f.id);
              setActiveEditGroup(groupKey);
            }
          }}
          onBlurCapture={(e) => {
            if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
              setActiveEditGroup((prev) => (prev === groupKey ? null : prev));
            }
          }}
        >
          {orderedFields.map((field) => {
            const fullPath = parentPath ? `${parentPath}.${field.name}` : field.name;
            const isContainer = field.type === 'object' || field.type === 'array';
            const isGeneratedObj = isGeneratedOutputObject(field);
            const isLinkedOutputContainer =
              depth === 0 && isGeneratedObj && field.type === 'object';
            const linkedDecision =
              depth === 0 && (isGeneratedObj || field.sourceKind === 'dmnOutput')
                ? resolveLinkedDecision(field, fullPath)
                : undefined;
            const rowUsageSummary = fullPath.trim()
              ? analyzeVariableUsages(projectSnapshot, fullPath, {
                  mode: 'variable',
                  includeChildPaths: true,
                })
              : null;
            const hasSubGrid = isFieldExpandable(field);
            const childMatchesSearch =
              Boolean(normalizedQuery) &&
              hasMatchingDescendant(field, fullPath, normalizedQuery, depth);
            const matchedDirectly =
              Boolean(normalizedQuery) &&
              fieldMatchesDirectly(field, fullPath, normalizedQuery, depth);
            const isExpanded = !collapsedIds.has(field.id) || childMatchesSearch;
            const enumList = field.enumValues || [];
            const draftOpt = enumDrafts[field.id] || '';
            const colCount = depth === 0 ? 7 : 6;
            const effectiveRootAncestor = depth === 0 ? field : rootAncestorField;

            const addEnumOption = () => {
              const clean = draftOpt.trim();
              if (!clean) return;
              if (!enumList.includes(clean)) {
                const nextEnums = [...enumList, clean];
                onChangeSchema({
                  ...schema,
                  fields: updateFieldInTree(schema.fields, field.id, (f) => ({
                    ...f,
                    enumValues: nextEnums,
                    defaultValue: f.defaultValue || clean,
                    inferred: false,
                  })),
                });
              }
              setEnumDrafts((prev) => ({ ...prev, [field.id]: '' }));
            };

            const removeEnumOption = (opt: string) => {
              const nextEnums = enumList.filter((item) => item !== opt);
              onChangeSchema({
                ...schema,
                fields: updateFieldInTree(schema.fields, field.id, (f) => ({
                  ...f,
                  enumValues: nextEnums,
                  defaultValue:
                    f.defaultValue === opt ? nextEnums[0] || '' : f.defaultValue,
                  inferred: false,
                })),
              });
            };

            return (
              <React.Fragment key={field.id}>
                <tr className={`${rowBgClass} transition-colors align-top`}>
                  {/* Friendly Name */}
                  <td className="p-2">
                    <div className="flex items-center gap-1.5">
                      {hasSubGrid ? (
                        <button
                          type="button"
                          onClick={() => toggleCollapse(field.id)}
                          className="p-0.5 text-slate-400 hover:text-slate-700 rounded cursor-pointer shrink-0"
                          aria-label={isExpanded ? 'Collapse nested properties' : 'Expand nested properties'}
                        >
                          {isExpanded ? (
                            <ChevronDown className="w-3.5 h-3.5" />
                          ) : (
                            <ChevronRight className="w-3.5 h-3.5" />
                          )}
                        </button>
                      ) : (
                        <span className="w-4 shrink-0" />
                      )}
                      <input
                        type="text"
                        value={
                          depth === 0 && isGeneratedObj && field.type === 'object' && linkedDecision
                            ? linkedDecision.name
                            : field.friendlyName || ''
                        }
                        onFocus={() => {
                          if (!(isGeneratedObj && depth === 0) && !field.name.trim()) {
                            autoIdSessionRef.current = `field:${field.id}`;
                          }
                        }}
                        onChange={(e) => {
                          const nextFriendly = e.target.value;
                          if (
                            depth === 0 &&
                            isGeneratedObj &&
                            field.type === 'object' &&
                            linkedDecision &&
                            onRenameLinkedDecision
                          ) {
                            onRenameLinkedDecision(linkedDecision.id, nextFriendly);
                            return;
                          }
                          const sessionKey = `field:${field.id}`;
                          const shouldGen =
                            !(isGeneratedObj && depth === 0) &&
                            (autoIdSessionRef.current === sessionKey || !field.name.trim());
                          if (shouldGen) autoIdSessionRef.current = sessionKey;
                          const nextSchema: ProcessSchema = {
                            ...schema,
                            fields: updateFieldInTree(schema.fields, field.id, (f) => ({
                              ...f,
                              friendlyName: nextFriendly,
                              ...(shouldGen
                                ? {
                                    name: generateMeaningfulId(
                                      nextFriendly,
                                      undefined,
                                      'variable'
                                    ),
                                    inferred: false,
                                  }
                                : {}),
                            })),
                          };
                          const effectiveLeaf = shouldGen
                            ? generateMeaningfulId(nextFriendly, undefined, 'variable')
                            : field.name;
                          const targetPath = parentPath
                            ? `${parentPath}.${effectiveLeaf}`
                            : effectiveLeaf;
                          if (onRenameVariableFriendlyName && targetPath.trim()) {
                            onRenameVariableFriendlyName(targetPath, nextFriendly, nextSchema);
                          } else {
                            onChangeSchema(nextSchema);
                          }
                        }}
                        onBlur={() => {
                          autoIdSessionRef.current = null;
                          if (
                            !(isGeneratedObj && depth === 0) &&
                            !field.name.trim() &&
                            (field.friendlyName || '').trim()
                          ) {
                            onChangeSchema({
                              ...schema,
                              fields: updateFieldInTree(schema.fields, field.id, (f) => ({
                                ...f,
                                name: generateMeaningfulId(
                                  field.friendlyName || '',
                                  undefined,
                                  'variable'
                                ),
                                inferred: false,
                              })),
                            });
                          }
                        }}
                        placeholder="Friendly Name"
                        className="w-full px-2 py-1 text-xs font-medium text-slate-900 bg-white border border-slate-200 rounded focus:outline-none focus:ring-2 focus:ring-blue-600"
                      />
                    </div>
                  </td>

                  {/* Variable Name + Auto-Gen */}
                  <td className="p-2">
                    <div className="flex items-center gap-1">
                      <input
                        type="text"
                        value={
                          isLinkedOutputContainer && linkedDecision
                            ? linkedDecision.decisionKey || field.name
                            : field.name
                        }
                        disabled={isLinkedOutputContainer}
                        onFocus={() => {
                          focusBaselineRef.current[`var:${field.id}`] = fullPath;
                        }}
                        onChange={(e) => {
                          autoIdSessionRef.current = null;
                          onChangeSchema({
                            ...schema,
                            fields: updateFieldInTree(schema.fields, field.id, (f) => ({
                              ...f,
                              name: e.target.value,
                              inferred: false,
                            })),
                          });
                        }}
                        onBlur={() => {
                          const baseline = focusBaselineRef.current[`var:${field.id}`];
                          delete focusBaselineRef.current[`var:${field.id}`];
                          if (!isLinkedOutputContainer && field.name.includes('.')) {
                            const expanded = expandDottedFieldNameInSchema(
                              schema,
                              field.id,
                              field.name
                            );
                            if (expanded) {
                              onChangeSchema(expanded.schema);
                              if (baseline && baseline !== expanded.expandedPath) {
                                triggerRenameCheck(
                                  'variablePath',
                                  baseline,
                                  expanded.expandedPath,
                                  field.friendlyName || expanded.expandedPath,
                                  () => {}
                                );
                              }
                              return;
                            }
                          }
                          const trimmedName = field.name.trim();
                          const duplicateSibling =
                            !isLinkedOutputContainer && trimmedName
                              ? fields.find(
                                  (s) =>
                                    s.id !== field.id &&
                                    !isGeneratedOutputObject(s) &&
                                    s.name.trim().toLowerCase() === trimmedName.toLowerCase()
                                )
                              : undefined;
                          if (duplicateSibling) {
                            const canonicalPath = parentPath
                              ? `${parentPath}.${duplicateSibling.name.trim()}`
                              : duplicateSibling.name.trim();
                            onChangeSchema({
                              ...schema,
                              fields: mergeSchemaFieldTrees(schema.fields),
                            });
                            if (baseline && baseline !== canonicalPath) {
                              triggerRenameCheck(
                                'variablePath',
                                baseline,
                                canonicalPath,
                                duplicateSibling.friendlyName || duplicateSibling.name,
                                () => {}
                              );
                            }
                            return;
                          }
                          const latestPath = parentPath
                            ? `${parentPath}.${field.name}`
                            : field.name;
                          if (baseline && baseline !== latestPath) {
                            const oldLeaf = baseline.split('.').pop() || baseline;
                            triggerRenameCheck(
                              'variablePath',
                              baseline,
                              latestPath,
                              field.friendlyName || field.name,
                              () =>
                                onChangeSchema({
                                  ...schema,
                                  fields: updateFieldInTree(schema.fields, field.id, (f) => ({
                                    ...f,
                                    name: oldLeaf,
                                  })),
                                })
                            );
                          }
                        }}
                        placeholder="variableName"
                        title={
                          isLinkedOutputContainer
                            ? linkedDecision
                              ? `Output Object ID is linked to DMN ID ("${linkedDecision.decisionKey}") — edit on DMN/DRD page`
                              : 'Output Object ID is linked to its DMN Decision ID'
                            : 'Variable Name (path segment)'
                        }
                        className="flex-1 min-w-0 px-2 py-1 text-xs font-mono text-slate-700 bg-white border border-slate-200 rounded disabled:bg-slate-100 disabled:text-slate-500 focus:outline-none focus:ring-2 focus:ring-blue-600"
                      />
                      {!isLinkedOutputContainer && (
                        <button
                          type="button"
                          onClick={() => {
                            const oldPath = fullPath;
                            const oldLeaf = field.name;
                            const generated = generateMeaningfulId(
                              field.friendlyName || field.name || 'variable',
                              undefined,
                              'variable'
                            );
                            if (generated === oldLeaf) return;
                            const newPath = parentPath ? `${parentPath}.${generated}` : generated;
                            onChangeSchema({
                              ...schema,
                              fields: updateFieldInTree(schema.fields, field.id, (f) => ({
                                ...f,
                                name: generated,
                                inferred: false,
                              })),
                            });
                            triggerRenameCheck(
                              'variablePath',
                              oldPath,
                              newPath,
                              field.friendlyName || generated,
                              () =>
                                onChangeSchema({
                                  ...schema,
                                  fields: updateFieldInTree(schema.fields, field.id, (f) => ({
                                    ...f,
                                    name: oldLeaf,
                                  })),
                                })
                            );
                          }}
                          title="Auto-generate variable name"
                          aria-label="Auto-generate variable name"
                          className="p-1 text-slate-500 hover:text-blue-600 bg-slate-50 hover:bg-blue-50 border border-slate-200 rounded cursor-pointer shrink-0"
                        >
                          <Wand2 className="w-3 h-3" />
                        </button>
                      )}
                    </div>
                    {depth > 0 && (
                      <p className="mt-0.5 text-[10px] font-mono text-slate-400 truncate">
                        {fullPath}
                      </p>
                    )}
                  </td>

                  {/* Type */}
                  <td className="p-2">
                    <div className="space-y-1">
                      <select
                        value={field.type}
                        disabled={isGeneratedObj && field.type === 'object'}
                        title={
                          isGeneratedObj && field.type === 'object'
                            ? 'Generated Output container type is fixed to object'
                            : 'Data Type'
                        }
                        onChange={(e) => {
                          const nextType = e.target.value as SchemaFieldType;
                          onChangeSchema({
                            ...schema,
                            fields: updateFieldInTree(schema.fields, field.id, (f) => ({
                              ...f,
                              type: nextType,
                              enumValues:
                                nextType === 'enum'
                                  ? f.enumValues?.length
                                    ? f.enumValues
                                    : ['OPTION_A', 'OPTION_B']
                                  : undefined,
                              defaultValue:
                                nextType === 'enum'
                                  ? (f.enumValues?.[0] || 'OPTION_A')
                                  : f.defaultValue,
                              itemType: nextType === 'array' ? f.itemType || 'object' : undefined,
                              children:
                                nextType === 'object' || nextType === 'array'
                                  ? f.children || []
                                  : undefined,
                              inferred: false,
                            })),
                          });
                        }}
                        className="w-full px-2 py-1 text-xs bg-white border border-slate-200 rounded text-slate-800 disabled:bg-slate-100 disabled:text-slate-500 focus:outline-none focus:ring-2 focus:ring-blue-600"
                      >
                        {FIELD_TYPES.map((t) => (
                          <option key={t} value={t}>
                            {t}
                          </option>
                        ))}
                      </select>

                      {field.type === 'array' && (
                        <select
                          value={field.itemType || (field.children?.length ? 'object' : 'string')}
                          onChange={(e) => {
                            const nextItem = e.target.value as SchemaFieldType;
                            onChangeSchema({
                              ...schema,
                              fields: updateFieldInTree(schema.fields, field.id, (f) => ({
                                ...f,
                                itemType: nextItem,
                                children:
                                  nextItem === 'object' ? f.children || [] : undefined,
                              })),
                            });
                          }}
                          title="Array item type"
                          className="w-full px-2 py-0.5 text-[10px] font-mono bg-slate-50 border border-slate-200 rounded text-slate-600"
                        >
                          <option value="object">items: object</option>
                          <option value="string">items: string</option>
                          <option value="integer">items: integer</option>
                          <option value="double">items: double</option>
                          <option value="boolean">items: boolean</option>
                        </select>
                      )}
                    </div>
                  </td>

                  {/* Origin (top-level only) */}
                  {depth === 0 && (
                    <td className="p-2">
                      {isGeneratedObj || field.sourceKind === 'dmnOutput' ? (
                        (() => {
                          const bpmnWriters = (rowUsageSummary?.writers || []).filter(
                            (w) => w.target.kind === 'process'
                          );
                          const primaryBpmnUpdater = bpmnWriters[0];
                          const decKind: ObjectRefKind = linkedDecision
                            ? linkedDecision.decisionKind === 'literalExpression'
                              ? 'expression'
                              : 'dmn'
                            : 'unknown';
                          const decStyle = OBJECT_REF_STYLES[decKind];
                          return linkedDecision && onOpenDecision ? (
                            <button
                              type="button"
                              onClick={() => onOpenDecision(linkedDecision.id)}
                              title={`Open ${
                                decKind === 'expression'
                                  ? 'FEEL Expression'
                                  : 'DMN Table'
                              }: ${linkedDecision.name || linkedDecision.decisionKey}${
                                primaryBpmnUpdater
                                  ? ` — also updated by ${primaryBpmnUpdater.objectKind} "${primaryBpmnUpdater.objectName}" (${primaryBpmnUpdater.roleLabel})`
                                  : ''
                              }`}
                              className={`group w-full max-w-[235px] inline-flex items-start gap-1.5 px-2 py-1 text-left text-[11px] border rounded transition-colors cursor-pointer ${decStyle.buttonClass}`}
                            >
                              <ObjectRefIcon kind={decKind} size={13} className="mt-0.5" />
                              <span className="flex-1 min-w-0 leading-tight">
                                <span className="block font-semibold truncate">
                                  {linkedDecision.name || linkedDecision.decisionKey}
                                </span>
                                <span className={`block text-[10px] truncate ${decStyle.subtextClass}`}>
                                  {decKind === 'expression'
                                    ? 'FEEL Expression · Computes output'
                                    : field.type === 'object'
                                    ? 'DMN Table · Output object'
                                    : 'DMN Table · Produces output'}
                                </span>
                                {primaryBpmnUpdater && (
                                  <span className={`block text-[10px] truncate ${decStyle.subtextClass}`}>
                                    {primaryBpmnUpdater.role === 'updates'
                                      ? `Updated by ${primaryBpmnUpdater.objectKind}: ${primaryBpmnUpdater.objectName}`
                                      : `Mapped by ${primaryBpmnUpdater.objectName}`}
                                    {bpmnWriters.length > 1 ? ` (+${bpmnWriters.length - 1})` : ''}
                                  </span>
                                )}
                              </span>
                              <ArrowUpRight className="w-3 h-3 shrink-0 mt-0.5 opacity-60 group-hover:opacity-100" />
                            </button>
                          ) : (
                            <span
                              className={`inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium border rounded ${OBJECT_REF_STYLES.unknown.badgeClass}`}
                            >
                              <Lock className="w-3 h-3 shrink-0 text-slate-500" />
                              <span>
                                {field.type === 'object' ? 'DMN Output Object' : 'DMN Output'}
                              </span>
                            </span>
                          );
                        })()
                      ) : field.sourceKind === 'database' ? (
                        (() => {
                          const linkedDb = field.sourceRef
                            ? databaseSources.find((db) => db.id === field.sourceRef)
                            : undefined;
                          const dbWriter = rowUsageSummary?.primaryWriter;
                          const dbStyle = OBJECT_REF_STYLES.database;
                          return (
                            <div className="space-y-1">
                              {linkedDb ? (
                                <button
                                  type="button"
                                  onClick={() => setSubTab('databases')}
                                  title={`Open Database Source: ${linkedDb.name} (${linkedDb.tableName}${
                                    field.dbColumn ? `.${field.dbColumn}` : ''
                                  })${
                                    dbWriter
                                      ? ` — populated/updated by ${dbWriter.objectKind} "${dbWriter.objectName}"`
                                      : ''
                                  }`}
                                  className={`group w-full max-w-[235px] inline-flex items-start gap-1.5 px-2 py-1 text-left text-[11px] border rounded transition-colors cursor-pointer ${dbStyle.buttonClass}`}
                                >
                                  <ObjectRefIcon kind="database" size={14} className="mt-0.5" />
                                  <span className="flex-1 min-w-0 leading-tight">
                                    <span className="block font-semibold truncate">
                                      {linkedDb.name || linkedDb.tableName}
                                    </span>
                                    <span className={`block text-[10px] truncate ${dbStyle.subtextClass}`}>
                                      DB · {linkedDb.tableName}
                                      {field.dbColumn ? `.${field.dbColumn}` : ''}
                                    </span>
                                    {dbWriter && (
                                      <span className={`block text-[10px] truncate ${dbStyle.subtextClass}`}>
                                        {dbWriter.objectKind}: {dbWriter.objectName}
                                      </span>
                                    )}
                                  </span>
                                  <ArrowUpRight className="w-3 h-3 shrink-0 mt-0.5 opacity-60 group-hover:opacity-100" />
                                </button>
                              ) : (
                                <span className="inline-block text-[11px] font-medium text-slate-700">
                                  Database Param
                                </span>
                              )}
                              <select
                                value={field.sourceRef || ''}
                                onChange={(e) =>
                                  onChangeSchema({
                                    ...schema,
                                    fields: updateFieldInTree(schema.fields, field.id, (f) => ({
                                      ...f,
                                      sourceRef: e.target.value,
                                    })),
                                  })
                                }
                                className="w-full max-w-[235px] px-1.5 py-1 text-[11px] bg-white border border-slate-200 rounded text-slate-700"
                              >
                                <option value="">Select DB...</option>
                                {sortByAlpha(
                                  databaseSources,
                                  (db) => db.name || db.tableName
                                ).map((db) => (
                                  <option key={db.id} value={db.id}>
                                    {db.name || db.tableName}
                                  </option>
                                ))}
                              </select>
                            </div>
                          );
                        })()
                      ) : (() => {
                          const primaryWriter = rowUsageSummary?.primaryWriter;
                          const allWriters = rowUsageSummary?.writers || [];
                          const drdInput = rowUsageSummary?.readers.find(
                            (r) => r.target.kind === 'drd' && r.target.nodeKind === 'inputData'
                          );
                          const firstReader = rowUsageSummary?.readers[0];

                          if (primaryWriter) {
                            const writerKind = resolveUsageEntryKind(primaryWriter, dmnModel);
                            const writerStyle = OBJECT_REF_STYLES[writerKind];
                            const extraWriters = allWriters.length - 1;
                            const nestedSubPath =
                              primaryWriter.matchedPath !== fullPath &&
                              primaryWriter.matchedPath.startsWith(`${fullPath}.`)
                                ? primaryWriter.matchedPath.slice(fullPath.length + 1)
                                : '';
                            return (
                              <button
                                type="button"
                                onClick={() => navigateToTarget(primaryWriter.target)}
                                title={`${primaryWriter.objectKind} "${primaryWriter.objectName}" (${primaryWriter.roleLabel})${
                                  primaryWriter.contextLabel
                                    ? ` in ${primaryWriter.contextLabel}`
                                    : ''
                                } — ${primaryWriter.detail}${
                                  extraWriters > 0
                                    ? ` (+${extraWriters} other ${
                                        extraWriters === 1 ? 'object updates' : 'objects update'
                                      } this)`
                                    : ''
                                }`}
                                className={`group w-full max-w-[235px] inline-flex items-start gap-1.5 px-2 py-1 text-left text-[11px] border rounded transition-colors cursor-pointer ${writerStyle.buttonClass}`}
                              >
                                <ObjectRefIcon kind={writerKind} size={13} className="mt-0.5" />
                                <span className="flex-1 min-w-0 leading-tight">
                                  <span className="block font-semibold truncate">
                                    {primaryWriter.objectName}
                                  </span>
                                  <span className={`block text-[10px] truncate ${writerStyle.subtextClass}`}>
                                    {primaryWriter.objectKind} · {primaryWriter.roleLabel}
                                  </span>
                                  {(nestedSubPath || extraWriters > 0 || processes.length > 1) && (
                                    <span className={`block text-[10px] truncate ${writerStyle.subtextClass}`}>
                                      {nestedSubPath ? `Sets .${nestedSubPath}` : ''}
                                      {nestedSubPath && extraWriters > 0 ? ' · ' : ''}
                                      {extraWriters > 0
                                        ? `+${extraWriters} more writer${extraWriters === 1 ? '' : 's'}`
                                        : !nestedSubPath && primaryWriter.contextLabel
                                        ? primaryWriter.contextLabel
                                        : ''}
                                    </span>
                                  )}
                                </span>
                                <ArrowUpRight className="w-3 h-3 shrink-0 mt-0.5 opacity-60 group-hover:opacity-100" />
                              </button>
                            );
                          }

                          if (drdInput) {
                            const drdStyle = OBJECT_REF_STYLES.drd;
                            return (
                              <button
                                type="button"
                                onClick={() =>
                                  onOpenDrd
                                    ? navigateToTarget(drdInput.target)
                                    : setUsageModalTarget({
                                        title: field.friendlyName || field.name,
                                        path: fullPath,
                                        kindLabel: 'Variable',
                                        mode: 'variable',
                                      })
                                }
                                title={`Supplied as external input by DRD Input Data "${drdInput.objectName}" (${drdInput.detail}). No task creates or modifies this value.`}
                                className={`group w-full max-w-[235px] inline-flex items-start gap-1.5 px-2 py-1 text-left text-[11px] border rounded transition-colors cursor-pointer ${drdStyle.buttonClass}`}
                              >
                                <DrdFolderIcon size={13} className="mt-0.5" />
                                <span className="flex-1 min-w-0 leading-tight">
                                  <span className="block font-semibold truncate">
                                    {drdInput.objectName}
                                  </span>
                                  <span className={`block text-[10px] truncate ${drdStyle.subtextClass}`}>
                                    DRD Input Data · External input
                                  </span>
                                  <span className={`block text-[10px] truncate ${drdStyle.subtextClass}`}>
                                    No task writes · Used in {rowUsageSummary?.readers.length || 1} obj
                                  </span>
                                </span>
                                <ArrowUpRight className="w-3 h-3 shrink-0 mt-0.5 opacity-60 group-hover:opacity-100" />
                              </button>
                            );
                          }

                          if (firstReader) {
                            const readerKind = resolveUsageEntryKind(firstReader, dmnModel);
                            const readerStyle = OBJECT_REF_STYLES[readerKind];
                            const readerHeadline =
                              readerKind === 'dmn' || readerKind === 'expression'
                                ? firstReader.objectName
                                : readerKind === 'drd'
                                ? firstReader.objectName
                                : 'External / Process Input';
                            const readerSub =
                              readerKind === 'dmn' || readerKind === 'expression' || readerKind === 'drd'
                                ? `${firstReader.objectKind} · ${firstReader.roleLabel}${
                                    (rowUsageSummary?.readers.length || 0) > 1
                                      ? ` (+${(rowUsageSummary?.readers.length || 1) - 1})`
                                      : ''
                                  }`
                                : `Read by ${firstReader.objectKind}: ${firstReader.objectName}${
                                    (rowUsageSummary?.readers.length || 0) > 1
                                      ? ` (+${(rowUsageSummary?.readers.length || 1) - 1})`
                                      : ''
                                  }`;
                            return (
                              <button
                                type="button"
                                onClick={() => navigateToTarget(firstReader.target)}
                                title={`No task or DMN creates/updates "${fullPath}" — referenced by ${firstReader.objectKind} "${firstReader.objectName}" (${firstReader.roleLabel})`}
                                className={`group w-full max-w-[235px] inline-flex items-start gap-1.5 px-2 py-1 text-left text-[11px] border rounded transition-colors cursor-pointer ${readerStyle.buttonClass}`}
                              >
                                <ObjectRefIcon kind={readerKind} size={13} className="mt-0.5" />
                                <span className="flex-1 min-w-0 leading-tight">
                                  <span className="block font-semibold truncate">
                                    {readerHeadline}
                                  </span>
                                  <span className={`block text-[10px] truncate ${readerStyle.subtextClass}`}>
                                    {readerSub}
                                  </span>
                                </span>
                                <ArrowUpRight className="w-3 h-3 shrink-0 mt-0.5 opacity-60 group-hover:opacity-100" />
                              </button>
                            );
                          }

                          return (
                            <button
                              type="button"
                              onClick={() =>
                                setUsageModalTarget({
                                  title: field.friendlyName || field.name,
                                  path: fullPath,
                                  kindLabel: 'Variable',
                                  mode: 'variable',
                                })
                              }
                              title={`"${fullPath}" is not yet created, updated, or referenced by any task, DMN, or DRD object.`}
                              className="w-full max-w-[235px] inline-flex items-start gap-1.5 px-2 py-1 text-left text-[11px] text-slate-500 bg-slate-50 hover:bg-slate-100 border border-dashed border-slate-300 rounded transition-colors cursor-pointer"
                            >
                              <HelpCircle className="w-3.5 h-3.5 shrink-0 mt-0.5 text-slate-400" />
                              <span className="flex-1 min-w-0 leading-tight">
                                <span className="block font-medium text-slate-600 truncate">
                                  Unassigned Variable
                                </span>
                                <span className="block text-[10px] text-slate-400 truncate">
                                  No creator or usage yet
                                </span>
                              </span>
                            </button>
                          );
                        })()}
                    </td>
                  )}

                  {/* Default / Enum Options */}
                  <td className="p-2">
                    {isContainer ? (
                      <span className="text-[11px] text-slate-400 italic">
                        {(field.children || []).length} nested field(s)
                      </span>
                    ) : field.type === 'enum' ? (
                      <div className="space-y-1.5">
                        {/* Default Value Dropdown */}
                        <select
                          value={
                            enumList.includes(String(field.defaultValue ?? ''))
                              ? String(field.defaultValue)
                              : ''
                          }
                          onChange={(e) =>
                            onChangeSchema({
                              ...schema,
                              fields: updateFieldInTree(schema.fields, field.id, (f) => ({
                                ...f,
                                defaultValue: e.target.value,
                              })),
                            })
                          }
                          aria-label="Default enum value"
                          className="w-full px-2 py-1 text-xs font-mono border border-slate-200 rounded bg-white text-slate-800 focus:outline-none focus:ring-2 focus:ring-blue-600"
                        >
                          <option value="">Default: (none)</option>
                          {sortByAlpha(enumList, (x) => x).map((opt) => (
                            <option key={opt} value={opt}>
                              Default: {opt}
                            </option>
                          ))}
                        </select>

                        {/* Enum Options Chip List + Builder */}
                        <div className="flex flex-wrap gap-1">
                          {sortByAlpha(enumList, (x) => x).map((opt) => (
                            <span
                              key={opt}
                              className="inline-flex items-center gap-1 px-1.5 py-0.5 text-[10px] font-mono bg-slate-100 border border-slate-200 rounded text-slate-800"
                            >
                              <span>{opt}</span>
                              <button
                                type="button"
                                onClick={() => removeEnumOption(opt)}
                                className="text-slate-400 hover:text-red-600 cursor-pointer"
                                aria-label={`Remove enum option ${opt}`}
                              >
                                <X className="w-2.5 h-2.5" />
                              </button>
                            </span>
                          ))}
                        </div>
                        <div className="flex items-center gap-1">
                          <input
                            type="text"
                            value={draftOpt}
                            onChange={(e) =>
                              setEnumDrafts((prev) => ({
                                ...prev,
                                [field.id]: e.target.value,
                              }))
                            }
                            onKeyDown={(e) => {
                              if (e.key === 'Enter') {
                                e.preventDefault();
                                addEnumOption();
                              }
                            }}
                            placeholder="Add option..."
                            className="flex-1 min-w-0 px-2 py-0.5 text-[11px] font-mono border border-slate-200 rounded bg-white"
                          />
                          <button
                            type="button"
                            onClick={addEnumOption}
                            title="Add enum option"
                            className="px-2 py-0.5 text-[11px] font-medium text-blue-700 bg-blue-50 hover:bg-blue-100 border border-blue-200 rounded cursor-pointer"
                          >
                            +
                          </button>
                        </div>
                      </div>
                    ) : field.type === 'boolean' ? (
                      <select
                        value={
                          field.defaultValue === undefined || field.defaultValue === ''
                            ? ''
                            : String(field.defaultValue)
                        }
                        onChange={(e) =>
                          onChangeSchema({
                            ...schema,
                            fields: updateFieldInTree(schema.fields, field.id, (f) => ({
                              ...f,
                              defaultValue: e.target.value,
                            })),
                          })
                        }
                        className="w-full px-2 py-1 text-xs font-mono border border-slate-200 rounded bg-white"
                      >
                        <option value="">--</option>
                        <option value="true">true</option>
                        <option value="false">false</option>
                      </select>
                    ) : (
                      <input
                        type={field.type === 'date' ? 'date' : field.type === 'integer' || field.type === 'double' ? 'number' : 'text'}
                        value={field.defaultValue !== undefined ? String(field.defaultValue) : ''}
                        onChange={(e) =>
                          onChangeSchema({
                            ...schema,
                            fields: updateFieldInTree(schema.fields, field.id, (f) => ({
                              ...f,
                              defaultValue: e.target.value,
                            })),
                          })
                        }
                        placeholder="default"
                        className="w-full px-2 py-1 text-xs font-mono border border-slate-200 rounded bg-white"
                      />
                    )}
                  </td>

                  {/* Required */}
                  <td className="p-2 text-center align-middle">
                    <input
                      type="checkbox"
                      checked={field.required}
                      onChange={(e) =>
                        onChangeSchema({
                          ...schema,
                          fields: updateFieldInTree(schema.fields, field.id, (f) => ({
                            ...f,
                            required: e.target.checked,
                          })),
                        })
                      }
                      aria-label={`Required ${field.name}`}
                      className="rounded border-slate-300 text-blue-600 cursor-pointer"
                    />
                  </td>

                  {/* Actions */}
                  <td className="px-2 py-2 text-right whitespace-nowrap">
                    <div className="inline-flex items-center justify-end gap-0.5">
                      <button
                        type="button"
                        onClick={() => {
                          setUsageFilter('');
                          setUsageModalTarget({
                            title: field.friendlyName || field.name,
                            path: fullPath,
                            kindLabel: depth === 0 ? 'Variable' : 'Nested Property',
                            mode: 'variable',
                          });
                        }}
                        title={`Find all objects using "${fullPath}" (${
                          rowUsageSummary?.writers.length || 0
                        } create/update, ${rowUsageSummary?.readers.length || 0} read/input)`}
                        aria-label={`Find all usages of ${fullPath}`}
                        className={`px-1 py-0.5 rounded cursor-pointer inline-flex items-center gap-0.5 text-[11px] font-medium transition-colors ${
                          rowUsageSummary && rowUsageSummary.totalUsages > 0
                            ? 'text-blue-700 bg-blue-50 hover:bg-blue-100 border border-blue-200'
                            : 'text-slate-400 hover:text-slate-700 hover:bg-slate-100 border border-transparent'
                        }`}
                      >
                        <Search className="w-3 h-3 shrink-0" />
                        {rowUsageSummary && rowUsageSummary.totalUsages > 0 && (
                          <span className="tabular-nums leading-none">
                            {rowUsageSummary.totalUsages}
                          </span>
                        )}
                      </button>
                      {(hasSubGrid || depth > 0) && !isGeneratedObj && onConvertToDatabaseTables && (
                        <button
                          type="button"
                          onClick={() => handleConvertToDbTables(field.id)}
                          className="p-1 text-emerald-700 hover:text-emerald-900 hover:bg-emerald-50 rounded cursor-pointer"
                          title={
                            hasSubGrid
                              ? `Convert "${fullPath}" and its nested objects to linked Database Tables (merges into existing tables when present)`
                              : `Map "${fullPath}" to existing or new linked Database Tables (adds column to "${
                                  parentPath.split('.').pop() || 'table'
                                }")`
                          }
                          aria-label={`Convert ${field.name} to database tables`}
                        >
                          <Database className="w-3.5 h-3.5" />
                        </button>
                      )}
                      {isContainer && !isGeneratedObj && (
                        <button
                          type="button"
                          onClick={() => addChildField(field.id)}
                          className="px-1 py-0.5 text-[11px] font-medium text-blue-600 hover:bg-blue-50 rounded cursor-pointer inline-flex items-center gap-0.5"
                          title="Add nested property"
                        >
                          <Plus className="w-3 h-3" />
                          <span>Child</span>
                        </button>
                      )}
                      <button
                        type="button"
                        disabled={isGeneratedObj}
                        onClick={() =>
                          onChangeSchema({
                            ...schema,
                            fields: deleteFieldInTree(schema.fields, field.id),
                          })
                        }
                        title={
                          isGeneratedObj
                            ? 'Generated Output objects are managed from their DMN Table or Expression'
                            : `Delete ${field.name}`
                        }
                        className="p-1 text-slate-400 hover:text-red-600 rounded cursor-pointer disabled:opacity-30 disabled:cursor-not-allowed disabled:hover:text-slate-400"
                        aria-label={`Delete ${field.name}`}
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </td>
                </tr>

                {/* Sub-Grid row for Object and Array children */}
                {hasSubGrid && isExpanded && (
                  <tr className={depth === 0 ? 'bg-slate-200/75' : 'bg-slate-300/75'}>
                    <td colSpan={colCount} className="py-2.5 pl-7 pr-3 border-l-4 border-slate-400/80">
                      <div
                        className={`rounded-md overflow-hidden shadow-xs border ${
                          depth === 0
                            ? 'border-slate-300 bg-slate-100'
                            : 'border-slate-400/80 bg-slate-200/80'
                        }`}
                      >
                        <div
                          className={`px-3 py-1.5 border-b flex flex-wrap items-center justify-between gap-2 text-[11px] ${
                            depth === 0
                              ? 'bg-slate-200/90 border-slate-300 text-slate-800'
                              : 'bg-slate-300/90 border-slate-400/70 text-slate-900'
                          }`}
                        >
                          <span className="font-semibold">
                            {field.type === 'array'
                              ? `Array Item Properties (${fullPath}[])`
                              : `Nested Properties (${fullPath})`}
                          </span>
                          {!isGeneratedObj && (
                            <div className="flex flex-wrap items-center gap-2">
                              {onConvertToDatabaseTables && (
                                <>
                                  {depth > 0 &&
                                    effectiveRootAncestor &&
                                    effectiveRootAncestor.id !== field.id &&
                                    !isGeneratedOutputObject(effectiveRootAncestor) && (
                                      <button
                                        type="button"
                                        onClick={() =>
                                          handleConvertToDbTables(effectiveRootAncestor.id)
                                        }
                                        title={`Convert the full "${effectiveRootAncestor.name}" hierarchy into linked Database Tables`}
                                        className="px-2 py-0.5 text-[11px] font-medium text-amber-800 bg-amber-50 hover:bg-amber-100 border border-amber-300 rounded inline-flex items-center gap-1 cursor-pointer"
                                      >
                                        <Database className="w-3 h-3 shrink-0" />
                                        <span>
                                          Convert Chain ({effectiveRootAncestor.name}) to DB Tables
                                        </span>
                                      </button>
                                    )}
                                  <button
                                    type="button"
                                    onClick={() => handleConvertToDbTables(field.id)}
                                    title={`Convert "${fullPath}" and its nested objects into linked Database Tables`}
                                    className="px-2 py-0.5 text-[11px] font-medium text-amber-800 bg-amber-50 hover:bg-amber-100 border border-amber-300 rounded inline-flex items-center gap-1 cursor-pointer"
                                  >
                                    <Database className="w-3 h-3 shrink-0" />
                                    <span>
                                      {depth > 0
                                        ? `Convert "${field.name}" to DB Tables`
                                        : 'Convert to DB Tables'}
                                    </span>
                                  </button>
                                </>
                              )}
                              <button
                                type="button"
                                onClick={() => addChildField(field.id)}
                                className="text-blue-700 hover:underline font-medium flex items-center gap-0.5 cursor-pointer"
                              >
                                <Plus className="w-3 h-3" />
                                <span>Add Child Field</span>
                              </button>
                            </div>
                          )}
                        </div>
                        {renderVariablesTable(
                          field.children || [],
                          fullPath,
                          depth + 1,
                          parentMatchedDirectly || (matchedDirectly && !childMatchesSearch),
                          effectiveRootAncestor
                        )}
                      </div>
                    </td>
                  </tr>
                )}
              </React.Fragment>
            );
          })}
        </tbody>
      </table>
    );
  };

  return (
    <div className="flex-1 flex min-h-0 overflow-hidden bg-slate-50">
      {/* Left: Visual Schema & Database Sources Builder */}
      <div className="flex-1 flex flex-col min-w-0 bg-white">
        <div className="px-5 py-3 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg">
            <button
              type="button"
              onClick={() => setSubTab('variables')}
              className={`px-3 py-1.5 text-xs font-medium rounded-md flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap ${
                subTab === 'variables'
                  ? 'bg-white text-slate-900 shadow-sm'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <Layers className="w-3.5 h-3.5" />
              <span>Variables</span>
            </button>
            <button
              type="button"
              onClick={() => setSubTab('databases')}
              className={`px-3 py-1.5 text-xs font-medium rounded-md flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap ${
                subTab === 'databases'
                  ? 'bg-white text-slate-900 shadow-sm'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <Database className="w-3.5 h-3.5" />
              <span>Database Sources ({databaseSources.length})</span>
            </button>
          </div>

          <div className="flex items-center gap-2 flex-wrap">
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder={
                  subTab === 'variables' ? 'Search variables...' : 'Search databases...'
                }
                aria-label={
                  subTab === 'variables' ? 'Search variables' : 'Search database sources'
                }
                className="w-48 sm:w-56 pl-8 pr-7 py-1.5 text-xs border border-slate-200 rounded-md bg-white text-slate-800 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-600"
              />
              {searchQuery && (
                <button
                  type="button"
                  onClick={() => setSearchQuery('')}
                  aria-label="Clear search"
                  className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700 cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </div>

            {subTab === 'variables' ? (
              <>
                <div className="inline-flex items-center rounded-md border border-slate-200 bg-slate-50 overflow-hidden">
                  <button
                    type="button"
                    onClick={handleOpenAll}
                    disabled={expandableIds.length === 0 || allExpanded}
                    title="Expand all nested objects and arrays"
                    className="px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100 disabled:opacity-45 disabled:hover:bg-slate-50 disabled:cursor-not-allowed flex items-center gap-1 cursor-pointer whitespace-nowrap border-r border-slate-200"
                  >
                    <ChevronsUpDown className="w-3.5 h-3.5" />
                    <span>Open All</span>
                  </button>
                  <button
                    type="button"
                    onClick={handleCloseAll}
                    disabled={expandableIds.length === 0 || allCollapsed}
                    title="Collapse all nested objects and arrays"
                    className="px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100 disabled:opacity-45 disabled:hover:bg-slate-50 disabled:cursor-not-allowed flex items-center gap-1 cursor-pointer whitespace-nowrap"
                  >
                    <ChevronsDownUp className="w-3.5 h-3.5" />
                    <span>Close All</span>
                  </button>
                </div>
                <button
                  type="button"
                  onClick={addTopLevelField}
                  className="px-3 py-1.5 text-xs font-semibold text-white bg-blue-600 hover:bg-blue-700 rounded-md flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>Add Variable</span>
                </button>
              </>
            ) : (
              <button
                type="button"
                onClick={addDatabaseSource}
                className="px-3 py-1.5 text-xs font-semibold text-white bg-blue-600 hover:bg-blue-700 rounded-md flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>Add Database Source</span>
              </button>
            )}
          </div>
        </div>

        <div className="flex-1 overflow-auto">
          {subTab === 'variables' ? (
            <>
              {conversionNotice && (
                <div className="mx-4 mt-3 mb-1 px-3.5 py-2.5 bg-amber-50 border border-amber-200 rounded-lg flex flex-wrap items-center justify-between gap-2 text-xs text-amber-900">
                  <div className="flex items-center gap-2 min-w-0">
                    <Database className="w-4 h-4 text-amber-700 shrink-0" />
                    <span>
                      {conversionNotice.createdNames.length > 0 &&
                      conversionNotice.updatedNames.length > 0 ? (
                        <>
                          Mapped <strong className="font-mono">{conversionNotice.targetPath}</strong>
                          : created <strong>{conversionNotice.createdNames.length}</strong>{' '}
                          {conversionNotice.createdNames.length === 1 ? 'table' : 'tables'} (
                          <span className="font-mono">
                            {conversionNotice.createdNames.join(', ')}
                          </span>
                          ) and updated <strong>{conversionNotice.updatedNames.length}</strong>{' '}
                          existing{' '}
                          {conversionNotice.updatedNames.length === 1 ? 'table' : 'tables'} (
                          <span className="font-mono">
                            {conversionNotice.updatedNames.join(', ')}
                          </span>
                          )
                        </>
                      ) : conversionNotice.updatedNames.length > 0 ? (
                        <>
                          Added <strong className="font-mono">{conversionNotice.targetPath}</strong>{' '}
                          to existing database{' '}
                          {conversionNotice.updatedNames.length === 1 ? 'table' : 'tables'} (
                          <span className="font-mono">
                            {conversionNotice.updatedNames.join(', ')}
                          </span>
                          )
                        </>
                      ) : (
                        <>
                          Converted{' '}
                          <strong className="font-mono">{conversionNotice.targetPath}</strong> into{' '}
                          <strong>{conversionNotice.createdNames.length}</strong> linked database{' '}
                          {conversionNotice.createdNames.length === 1 ? 'table' : 'tables'} (
                          <span className="font-mono">
                            {conversionNotice.createdNames.join(', ')}
                          </span>
                          )
                        </>
                      )}
                      {conversionNotice.updatedRefCount > 0
                        ? ` and updated ${conversionNotice.updatedRefCount} reference(s)`
                        : ''}
                      .
                    </span>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={() => {
                        setConversionNotice(null);
                        setSubTab('databases');
                      }}
                      className="px-2.5 py-1 text-[11px] font-medium text-amber-900 bg-white hover:bg-amber-100 border border-amber-300 rounded cursor-pointer inline-flex items-center gap-1"
                    >
                      <span>View Database Sources</span>
                      <ArrowUpRight className="w-3 h-3" />
                    </button>
                    <button
                      type="button"
                      onClick={() => setConversionNotice(null)}
                      aria-label="Dismiss conversion notice"
                      className="p-1 text-amber-700 hover:text-amber-950 cursor-pointer"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              )}
              {schema.fields.length === 0 ? (
                <div className="p-10 text-center">
                  <Sparkles className="w-6 h-6 text-slate-300 mx-auto mb-2" />
                  <p className="text-sm font-medium text-slate-800">No variables defined yet</p>
                  <p className="text-xs text-slate-500 mt-1 mb-4">
                    Define variables, enums, nested objects, and arrays here or inline inside any DMN or BPMN picker.
                  </p>
                  <button
                    type="button"
                    onClick={addTopLevelField}
                    className="px-4 py-2 text-xs font-semibold text-white bg-blue-600 hover:bg-blue-700 rounded-md cursor-pointer"
                  >
                    Add First Variable
                  </button>
                </div>
              ) : (
                <div className="min-w-[780px]">{renderVariablesTable(schema.fields, '', 0)}</div>
              )}
            </>
          ) : (
            (() => {
              const dbGroupKey = 'dbSources';
              const filteredDbs = normalizedQuery
                ? databaseSources.filter((d) =>
                    [
                      d.name || '',
                      d.tableName || '',
                      d.connectionName || '',
                      d.description || '',
                      ...(d.columns || []).flatMap((c) => [c.name || '', c.friendlyName || '']),
                    ].some((txt) => txt.toLowerCase().includes(normalizedQuery))
                  )
                : databaseSources;
              const sortedDbs = sortByAlpha(filteredDbs, (d) => d.name || d.tableName);
              const frozenDbIds =
                activeEditGroup === dbGroupKey ? frozenOrdersRef.current[dbGroupKey] : null;
              const orderedDbs = frozenDbIds
                ? [
                    ...frozenDbIds
                      .map((id) => sortedDbs.find((d) => d.id === id))
                      .filter((d): d is DatabaseSource => Boolean(d)),
                    ...sortedDbs.filter((d) => !frozenDbIds.includes(d.id)),
                  ]
                : sortedDbs;
              return (
                <div
                  className="p-5 space-y-4"
                  onFocusCapture={() => {
                    if (activeEditGroup !== dbGroupKey) {
                      frozenOrdersRef.current[dbGroupKey] = orderedDbs.map((d) => d.id);
                      setActiveEditGroup(dbGroupKey);
                    }
                  }}
                  onBlurCapture={(e) => {
                    if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
                      setActiveEditGroup((prev) => (prev === dbGroupKey ? null : prev));
                    }
                  }}
                >
                  {databaseSources.length === 0 ? (
                    <div className="p-8 text-center border border-dashed border-slate-200 rounded-lg">
                      <Database className="w-6 h-6 text-slate-300 mx-auto mb-2" />
                      <p className="text-sm font-medium text-slate-800">No Database Sources configured</p>
                      <p className="text-xs text-slate-500 mt-1 mb-4">
                        Register external SQL tables or query sources so DMN tables and Knowledge Sources can bind DB parameters.
                      </p>
                      <button
                        type="button"
                        onClick={addDatabaseSource}
                        className="px-4 py-2 text-xs font-semibold text-white bg-blue-600 hover:bg-blue-700 rounded-md cursor-pointer"
                      >
                        Add Database Source
                      </button>
                    </div>
                  ) : orderedDbs.length === 0 ? (
                    <div className="p-8 text-center border border-dashed border-slate-200 rounded-lg text-xs text-slate-500">
                      No database sources matching &ldquo;{searchQuery.trim()}&rdquo;.
                    </div>
                  ) : (
                    orderedDbs.map((db) => {
                      const dbTableUsage = db.tableName.trim()
                        ? analyzeVariableUsages(projectSnapshot, db.tableName.trim(), {
                            mode: 'databaseTable',
                            dbSourceId: db.id,
                          })
                        : null;
                      return (
                      <div
                        key={db.id}
                        className="border border-slate-200 rounded-lg p-4 space-y-3 bg-white"
                      >
                        <div className="flex items-center justify-between gap-2">
                      <input
                        type="text"
                        value={db.name}
                        onFocus={() => {
                          if (!db.tableName.trim()) {
                            autoIdSessionRef.current = `db:${db.id}`;
                          }
                        }}
                        onChange={(e) => {
                          const nextName = e.target.value;
                          const sessionKey = `db:${db.id}`;
                          const shouldGen =
                            autoIdSessionRef.current === sessionKey ||
                            !db.tableName.trim();
                          if (shouldGen) {
                            autoIdSessionRef.current = sessionKey;
                          }
                          const siblingTables = databaseSources
                            .filter((item) => item.id !== db.id)
                            .map((item) => item.tableName);
                          onChangeDatabaseSources(
                            databaseSources.map((item) =>
                              item.id === db.id
                                ? {
                                    ...item,
                                    name: nextName,
                                    ...(shouldGen
                                      ? {
                                          tableName: generateSnakeId(
                                            nextName,
                                            siblingTables,
                                            'lookup_table'
                                          ),
                                        }
                                      : {}),
                                  }
                                : item
                            )
                          );
                        }}
                        onBlur={() => {
                          autoIdSessionRef.current = null;
                          if (!db.tableName.trim() && db.name.trim()) {
                            const siblingTables = databaseSources
                              .filter((item) => item.id !== db.id)
                              .map((item) => item.tableName);
                            onChangeDatabaseSources(
                              databaseSources.map((item) =>
                                item.id === db.id
                                  ? {
                                      ...item,
                                      tableName: generateSnakeId(
                                        db.name,
                                        siblingTables,
                                        'lookup_table'
                                      ),
                                    }
                                  : item
                              )
                            );
                          }
                        }}
                        className="font-display text-sm font-semibold text-slate-900 border border-slate-200 rounded px-2.5 py-1 flex-1"
                      />
                      <button
                        type="button"
                        onClick={() => {
                          setUsageFilter('');
                          setUsageModalTarget({
                            title: db.name || db.tableName,
                            path: db.tableName.trim() || db.name,
                            kindLabel: 'Database Table',
                            mode: 'databaseTable',
                            dbSourceId: db.id,
                          });
                        }}
                        title={`Find all objects using "${db.name || db.tableName}" (${
                          dbTableUsage?.writers.length || 0
                        } create/update, ${dbTableUsage?.readers.length || 0} read/input)`}
                        aria-label={`Find all usages of database ${db.name || db.tableName}`}
                        className={`px-2 py-1.5 rounded-md text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer transition-colors shrink-0 ${
                          dbTableUsage && dbTableUsage.totalUsages > 0
                            ? 'text-blue-700 bg-blue-50 hover:bg-blue-100 border border-blue-200'
                            : 'text-slate-600 bg-slate-50 hover:bg-slate-100 border border-slate-200'
                        }`}
                      >
                        <Search className="w-3.5 h-3.5" />
                        <span>Usages</span>
                        {dbTableUsage && dbTableUsage.totalUsages > 0 && (
                          <span className="px-1 py-0.5 text-[10px] leading-none rounded bg-white/80 border border-blue-200 tabular-nums">
                            {dbTableUsage.totalUsages}
                          </span>
                        )}
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          onChangeDatabaseSources(
                            databaseSources.filter((item) => item.id !== db.id)
                          )
                        }
                        className="p-1.5 text-slate-400 hover:text-red-600 cursor-pointer shrink-0"
                        aria-label={`Delete ${db.name}`}
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>

                    <div className="grid grid-cols-2 gap-3 text-xs">
                      <div>
                        <label className="block text-[11px] font-medium text-slate-600 mb-1">
                          Table / View Name
                        </label>
                        <div className="flex items-center gap-1.5">
                          <input
                            type="text"
                            value={db.tableName}
                            onFocus={() => {
                              focusBaselineRef.current[`dbtbl:${db.id}`] = db.tableName;
                            }}
                            onChange={(e) => {
                              autoIdSessionRef.current = null;
                              onChangeDatabaseSources(
                                databaseSources.map((item) =>
                                  item.id === db.id
                                    ? { ...item, tableName: e.target.value }
                                    : item
                                )
                              );
                            }}
                            onBlur={() => {
                              const baseline = focusBaselineRef.current[`dbtbl:${db.id}`];
                              delete focusBaselineRef.current[`dbtbl:${db.id}`];
                              if (baseline && baseline !== db.tableName) {
                                triggerRenameCheck(
                                  'databaseTable',
                                  baseline,
                                  db.tableName,
                                  db.name,
                                  () =>
                                    onChangeDatabaseSources(
                                      databaseSources.map((item) =>
                                        item.id === db.id
                                          ? { ...item, tableName: baseline }
                                          : item
                                      )
                                    )
                                );
                              }
                            }}
                            className="flex-1 min-w-0 px-2.5 py-1.5 font-mono border border-slate-200 rounded-md"
                          />
                          <button
                            type="button"
                            onClick={() => {
                              const oldTbl = db.tableName;
                              const siblingTables = databaseSources
                                .filter((item) => item.id !== db.id)
                                .map((item) => item.tableName);
                              const nextTbl = generateSnakeId(
                                db.name || 'lookup_table',
                                siblingTables,
                                'lookup_table'
                              );
                              if (nextTbl === oldTbl) return;
                              onChangeDatabaseSources(
                                databaseSources.map((item) =>
                                  item.id === db.id ? { ...item, tableName: nextTbl } : item
                                )
                              );
                              triggerRenameCheck(
                                'databaseTable',
                                oldTbl,
                                nextTbl,
                                db.name,
                                () =>
                                  onChangeDatabaseSources(
                                    databaseSources.map((item) =>
                                      item.id === db.id ? { ...item, tableName: oldTbl } : item
                                    )
                                  )
                              );
                            }}
                            title="Auto-generate table name"
                            aria-label="Auto-generate table name"
                            className="p-1.5 text-slate-600 hover:text-blue-600 bg-slate-100 hover:bg-blue-50 border border-slate-200 rounded-md cursor-pointer shrink-0"
                          >
                            <Wand2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>
                      <div>
                        <label className="block text-[11px] font-medium text-slate-600 mb-1">
                          DataSource / JNDI
                        </label>
                        <input
                          type="text"
                          value={db.connectionName}
                          onChange={(e) =>
                            onChangeDatabaseSources(
                              databaseSources.map((item) =>
                                item.id === db.id
                                  ? { ...item, connectionName: e.target.value }
                                  : item
                              )
                            )
                          }
                          className="w-full px-2.5 py-1.5 font-mono border border-slate-200 rounded-md"
                        />
                      </div>
                    </div>

                    {dbTableUsage && dbTableUsage.totalUsages > 0 && (
                      <div className="px-3 py-2 bg-slate-50 border border-slate-200 rounded-md flex flex-wrap items-center gap-1.5 text-[11px]">
                        <span className="font-semibold text-slate-600 mr-1">
                          Created / Updated by:
                        </span>
                        {dbTableUsage.writers.length > 0 ? (
                          dbTableUsage.writers.map((w) => {
                            const wKind = resolveUsageEntryKind(w, dmnModel);
                            const wStyle = OBJECT_REF_STYLES[wKind];
                            return (
                              <button
                                key={w.id}
                                type="button"
                                onClick={() => navigateToTarget(w.target)}
                                title={`${w.objectKind} "${w.objectName}" (${w.roleLabel}) — ${w.detail}`}
                                className={`inline-flex items-center gap-1 px-2 py-0.5 rounded border font-medium cursor-pointer ${wStyle.buttonClass}`}
                              >
                                <ObjectRefIcon kind={wKind} size={12} />
                                <span>
                                  {w.objectKind}: {w.objectName}
                                </span>
                                <span className={wStyle.subtextClass}>({w.roleLabel})</span>
                                <ArrowUpRight className="w-3 h-3 shrink-0 opacity-70" />
                              </button>
                            );
                          })
                        ) : (
                          <span className="text-slate-500 italic">
                            External / static lookup (no task creates or updates rows)
                          </span>
                        )}
                        {dbTableUsage.readers.length > 0 && (
                          <button
                            type="button"
                            onClick={() => {
                              setUsageFilter('');
                              setUsageModalTarget({
                                title: db.name || db.tableName,
                                path: db.tableName.trim() || db.name,
                                kindLabel: 'Database Table',
                                mode: 'databaseTable',
                                dbSourceId: db.id,
                              });
                            }}
                            className="ml-auto inline-flex items-center gap-1 px-2 py-0.5 rounded bg-white hover:bg-slate-100 text-slate-700 border border-slate-200 font-medium cursor-pointer"
                          >
                            <Search className="w-3 h-3" />
                            <span>
                              {dbTableUsage.readers.length} input/DRD{' '}
                              {dbTableUsage.readers.length === 1 ? 'usage' : 'usages'}
                            </span>
                          </button>
                        )}
                      </div>
                    )}

                    <div>
                      <label className="block text-[11px] font-medium text-slate-600 mb-1.5">
                        Table Grid &amp; Sample Data
                      </label>

                      {(() => {
                        const { columns, rows } = deriveDatabaseTableData(db);
                        const addColumn = () =>
                          updateDatabaseTable(db.id, ({ columns: cols, rows: curRows }) => {
                            const newCol: DatabaseColumn = {
                              id: makeId('dbc'),
                              name: '',
                              friendlyName: '',
                              type: 'string',
                            };
                            return {
                              columns: [...cols, newCol],
                              rows: curRows.map((r) => ({
                                ...r,
                                values: { ...r.values, [newCol.id]: '' },
                              })),
                            };
                          });

                        const addRow = () =>
                          updateDatabaseTable(db.id, ({ columns: cols, rows: curRows }) => {
                            const newRow: DatabaseSampleRow = {
                              id: makeId('dbr'),
                              values: Object.fromEntries(cols.map((c) => [c.id, ''])),
                            };
                            return {
                              columns: cols,
                              rows: [...curRows, newRow],
                            };
                          });

                        return (
                          <div className="border border-slate-200 rounded-md overflow-x-auto">
                            <table className="w-full border-collapse text-xs">
                              <thead>
                                <tr className="bg-slate-50 border-b-2 border-slate-300">
                                  <th className="w-10 px-2.5 py-2 text-left font-semibold text-slate-500 border-r border-slate-200 align-top">
                                    #
                                  </th>
                                  {columns.map((col, colIdx) => {
                                    const isLastCol = colIdx === columns.length - 1;
                                    const colPath =
                                      db.tableName.trim() && col.name.trim()
                                        ? `${db.tableName.trim()}.${col.name.trim()}`
                                        : '';
                                    const colUsage = colPath
                                      ? analyzeVariableUsages(projectSnapshot, colPath, {
                                          mode: 'databaseColumn',
                                          dbSourceId: db.id,
                                          includeChildPaths: false,
                                        })
                                      : null;
                                    const colWriter = colUsage?.primaryWriter;
                                    return (
                                      <th
                                        key={col.id}
                                        className="min-w-[195px] p-0 text-left align-top border-r border-slate-200 bg-slate-50"
                                      >
                                        <div className="flex items-stretch h-full">
                                          <div className="flex-1 min-w-0 p-2 space-y-1.5">
                                            <div className="flex items-center gap-1">
                                              <input
                                                type="text"
                                                value={col.friendlyName || ''}
                                                onChange={(e) =>
                                                  updateDatabaseTable(
                                                    db.id,
                                                    ({ columns: cols, rows: curRows }) => ({
                                                      columns: cols.map((c) =>
                                                        c.id === col.id
                                                          ? { ...c, friendlyName: e.target.value }
                                                          : c
                                                      ),
                                                      rows: curRows,
                                                    })
                                                  )
                                                }
                                                placeholder="Friendly Name"
                                                aria-label="Database column friendly name"
                                                className="flex-1 min-w-0 px-2 py-1 text-xs font-medium text-slate-900 bg-white border border-slate-200 rounded focus:outline-none focus:ring-2 focus:ring-blue-600"
                                              />
                                              <button
                                                type="button"
                                                disabled={!colPath}
                                                onClick={() => {
                                                  if (!colPath) return;
                                                  setUsageFilter('');
                                                  setUsageModalTarget({
                                                    title: col.friendlyName || col.name,
                                                    path: colPath,
                                                    kindLabel: 'Database Field',
                                                    mode: 'databaseColumn',
                                                    dbSourceId: db.id,
                                                  });
                                                }}
                                                title={
                                                  colPath
                                                    ? `Find all objects using "${colPath}" (${
                                                        colUsage?.writers.length || 0
                                                      } create/update, ${
                                                        colUsage?.readers.length || 0
                                                      } read/input)`
                                                    : 'Enter a column name to search usages'
                                                }
                                                aria-label={`Find usages of ${
                                                  colPath || `column ${colIdx + 1}`
                                                }`}
                                                className={`px-1.5 py-1 rounded cursor-pointer disabled:opacity-35 disabled:cursor-not-allowed inline-flex items-center gap-0.5 text-[10px] font-semibold shrink-0 transition-colors ${
                                                  colUsage && colUsage.totalUsages > 0
                                                    ? 'text-blue-700 bg-blue-50 hover:bg-blue-100 border border-blue-200'
                                                    : 'text-slate-400 hover:text-slate-700 hover:bg-slate-200/60 border border-transparent'
                                                }`}
                                              >
                                                <Search className="w-3 h-3 shrink-0" />
                                                {colUsage && colUsage.totalUsages > 0 && (
                                                  <span className="tabular-nums leading-none">
                                                    {colUsage.totalUsages}
                                                  </span>
                                                )}
                                              </button>
                                              <button
                                                type="button"
                                                disabled={columns.length <= 1}
                                                onClick={() =>
                                                  updateDatabaseTable(
                                                    db.id,
                                                    ({ columns: cols, rows: curRows }) => ({
                                                      columns: cols.filter((c) => c.id !== col.id),
                                                      rows: curRows.map((r) => {
                                                        const nextVals = { ...r.values };
                                                        delete nextVals[col.id];
                                                        return { ...r, values: nextVals };
                                                      }),
                                                    })
                                                  )
                                                }
                                                className="p-1 text-slate-400 hover:text-red-600 cursor-pointer disabled:opacity-35 disabled:cursor-not-allowed disabled:hover:text-slate-400 shrink-0"
                                                title={
                                                  columns.length <= 1
                                                    ? 'At least one column is required'
                                                    : 'Remove column'
                                                }
                                                aria-label={`Remove column ${col.name || colIdx + 1}`}
                                              >
                                                <Trash2 className="w-3.5 h-3.5" />
                                              </button>
                                            </div>
                                            <input
                                              type="text"
                                              value={col.name}
                                              onFocus={() => {
                                                focusBaselineRef.current[`dbcol:${col.id}`] =
                                                  col.name;
                                              }}
                                              onChange={(e) =>
                                                updateDatabaseTable(
                                                  db.id,
                                                  ({ columns: cols, rows: curRows }) => ({
                                                    columns: cols.map((c) =>
                                                      c.id === col.id
                                                        ? { ...c, name: e.target.value }
                                                        : c
                                                    ),
                                                    rows: curRows,
                                                  })
                                                )
                                              }
                                              onBlur={() => {
                                                const baseline =
                                                  focusBaselineRef.current[`dbcol:${col.id}`];
                                                delete focusBaselineRef.current[
                                                  `dbcol:${col.id}`
                                                ];
                                                if (baseline && baseline !== col.name) {
                                                  const tbl = db.tableName.trim() || db.id;
                                                  triggerRenameCheck(
                                                    'databaseColumn',
                                                    `${tbl}.${baseline}`,
                                                    `${tbl}.${col.name}`,
                                                    `${db.name}.${col.friendlyName || col.name}`,
                                                    () =>
                                                      updateDatabaseTable(
                                                        db.id,
                                                        ({ columns: cols, rows: curRows }) => ({
                                                          columns: cols.map((c) =>
                                                            c.id === col.id
                                                              ? { ...c, name: baseline }
                                                              : c
                                                          ),
                                                          rows: curRows,
                                                        })
                                                      )
                                                  );
                                                }
                                              }}
                                              placeholder="column_name"
                                              aria-label="Database column name"
                                              className="w-full px-2 py-1 font-mono text-[11px] font-semibold text-slate-700 bg-white border border-slate-200 rounded focus:outline-none focus:ring-2 focus:ring-blue-600"
                                            />
                                            <select
                                              value={col.type}
                                              onChange={(e) => {
                                                const nextType = e.target.value as DatabaseColumnType;
                                                updateDatabaseTable(
                                                  db.id,
                                                  ({ columns: cols, rows: curRows }) => ({
                                                    columns: cols.map((c) =>
                                                      c.id === col.id
                                                        ? { ...c, type: nextType }
                                                        : c
                                                    ),
                                                    rows: curRows.map((r) => {
                                                      const curVal = r.values[col.id];
                                                      if (curVal === undefined || curVal === '') {
                                                        return r;
                                                      }
                                                      let nextVal: string | number | boolean = '';
                                                      if (nextType === 'boolean') {
                                                        nextVal =
                                                          curVal === true ||
                                                          String(curVal).toLowerCase() === 'true';
                                                      } else if (
                                                        nextType === 'integer' ||
                                                        nextType === 'double'
                                                      ) {
                                                        nextVal = coerceValueToType(
                                                          curVal,
                                                          nextType
                                                        ) as number;
                                                      } else if (nextType === 'date') {
                                                        const s = String(curVal);
                                                        nextVal = /^\d{4}-\d{2}-\d{2}$/.test(s)
                                                          ? s
                                                          : '';
                                                      } else {
                                                        nextVal = String(curVal);
                                                      }
                                                      return {
                                                        ...r,
                                                        values: {
                                                          ...r.values,
                                                          [col.id]: nextVal,
                                                        },
                                                      };
                                                    }),
                                                  })
                                                );
                                              }}
                                              aria-label="Database column data type"
                                              className="w-full px-2 py-1 text-[11px] font-medium bg-white border border-slate-200 rounded text-slate-600 focus:outline-none focus:ring-2 focus:ring-blue-600"
                                            >
                                              {DB_COLUMN_TYPES.map((t) => (
                                                <option key={t} value={t}>
                                                  {t}
                                                </option>
                                              ))}
                                            </select>
                                            {colWriter ? (() => {
                                              const cwKind = resolveUsageEntryKind(colWriter, dmnModel);
                                              const cwStyle = OBJECT_REF_STYLES[cwKind];
                                              return (
                                                <button
                                                  type="button"
                                                  onClick={() => navigateToTarget(colWriter.target)}
                                                  title={`${colWriter.objectKind} "${colWriter.objectName}" (${colWriter.roleLabel}) — ${colWriter.detail}`}
                                                  className={`w-full px-1.5 py-0.5 text-left text-[10px] font-medium border rounded flex items-center gap-1 cursor-pointer truncate ${cwStyle.buttonClass}`}
                                                >
                                                  <ObjectRefIcon kind={cwKind} size={11} />
                                                  <span className="truncate flex-1">
                                                    {colWriter.objectKind}: {colWriter.objectName}
                                                  </span>
                                                  {(colUsage?.writers.length || 0) > 1 && (
                                                    <span className={`shrink-0 ${cwStyle.subtextClass}`}>
                                                      +{(colUsage?.writers.length || 1) - 1}
                                                    </span>
                                                  )}
                                                </button>
                                              );
                                            })() : !(colUsage && colUsage.readers.length > 0) ? (
                                              <div className="px-1 py-0.5 text-[10px] font-normal text-slate-400 truncate">
                                                Static lookup field
                                              </div>
                                            ) : null}
                                          </div>
                                          {isLastCol && (
                                            <button
                                              type="button"
                                              onClick={addColumn}
                                              title="Add column"
                                              aria-label="Add column"
                                              className="w-7 shrink-0 border-l border-slate-200 bg-blue-50/70 hover:bg-blue-100 text-blue-700 flex items-center justify-center cursor-pointer transition-colors"
                                            >
                                              <Plus className="w-3.5 h-3.5" />
                                            </button>
                                          )}
                                        </div>
                                      </th>
                                    );
                                  })}
                                  <th className="w-10 px-2 py-2 bg-slate-50" />
                                </tr>
                              </thead>
                              <tbody className="divide-y divide-slate-200 bg-white">
                                {rows.map((row, rowIdx) => (
                                  <tr key={row.id} className="hover:bg-slate-50/70">
                                    <td className="px-2.5 py-2 font-mono text-slate-400 tabular-nums border-r border-slate-200 bg-slate-50/60">
                                      {rowIdx + 1}
                                    </td>
                                    {columns.map((col) => {
                                      const cellVal = row.values[col.id];
                                      const updateCell = (nextVal: string | number | boolean) =>
                                        updateDatabaseTable(
                                          db.id,
                                          ({ columns: cols, rows: curRows }) => ({
                                            columns: cols,
                                            rows: curRows.map((r) =>
                                              r.id === row.id
                                                ? {
                                                    ...r,
                                                    values: { ...r.values, [col.id]: nextVal },
                                                  }
                                                : r
                                            ),
                                          })
                                        );
                                      return (
                                        <td key={col.id} className="p-1.5 border-r border-slate-200">
                                          {col.type === 'boolean' ? (
                                            <select
                                              value={
                                                cellVal === '' || cellVal === undefined
                                                  ? ''
                                                  : String(
                                                      cellVal === true ||
                                                        String(cellVal).toLowerCase() === 'true'
                                                    )
                                              }
                                              onChange={(e) => {
                                                const v = e.target.value;
                                                updateCell(v === '' ? '' : v === 'true');
                                              }}
                                              aria-label="Database cell boolean"
                                              className="w-full px-2 py-1 font-mono text-xs bg-white border border-slate-200 rounded focus:outline-none focus:ring-2 focus:ring-blue-600"
                                            >
                                              <option value="">--</option>
                                              <option value="true">true</option>
                                              <option value="false">false</option>
                                            </select>
                                          ) : col.type === 'integer' || col.type === 'double' ? (
                                            <input
                                              type="number"
                                              step={col.type === 'integer' ? '1' : 'any'}
                                              value={cellVal === undefined ? '' : String(cellVal)}
                                              onChange={(e) => {
                                                const raw = e.target.value;
                                                const val =
                                                  raw === ''
                                                    ? ''
                                                    : Number.isNaN(Number(raw))
                                                    ? raw
                                                    : Number(raw);
                                                updateCell(val);
                                              }}
                                              placeholder="0"
                                              aria-label="Database cell number"
                                              className="w-full px-2 py-1 font-mono text-xs text-slate-900 bg-transparent border border-transparent hover:border-slate-200 rounded focus:outline-none focus:ring-2 focus:ring-blue-600 focus:bg-white"
                                            />
                                          ) : col.type === 'date' ? (
                                            <input
                                              type="date"
                                              value={cellVal === undefined ? '' : String(cellVal)}
                                              onChange={(e) => updateCell(e.target.value)}
                                              aria-label="Database cell date"
                                              className="w-full px-2 py-1 font-mono text-xs text-slate-900 bg-transparent border border-transparent hover:border-slate-200 rounded focus:outline-none focus:ring-2 focus:ring-blue-600 focus:bg-white"
                                            />
                                          ) : (
                                            <input
                                              type="text"
                                              value={cellVal === undefined ? '' : String(cellVal)}
                                              onChange={(e) => updateCell(e.target.value)}
                                              placeholder="Value..."
                                              aria-label="Database cell text"
                                              className="w-full px-2 py-1 font-mono text-xs text-slate-900 bg-transparent border border-transparent hover:border-slate-200 rounded focus:outline-none focus:ring-2 focus:ring-blue-600 focus:bg-white"
                                            />
                                          )}
                                        </td>
                                      );
                                    })}
                                    <td className="p-1.5 text-center">
                                      <button
                                        type="button"
                                        disabled={rows.length <= 1}
                                        onClick={() =>
                                          updateDatabaseTable(
                                            db.id,
                                            ({ columns: cols, rows: curRows }) => ({
                                              columns: cols,
                                              rows: curRows.filter((r) => r.id !== row.id),
                                            })
                                          )
                                        }
                                        className="p-1 text-slate-400 hover:text-red-600 cursor-pointer rounded hover:bg-red-50 disabled:opacity-35 disabled:cursor-not-allowed disabled:hover:bg-transparent disabled:hover:text-slate-400"
                                        title={
                                          rows.length <= 1
                                            ? 'At least one data row is required'
                                            : 'Delete data row'
                                        }
                                        aria-label={`Delete data row ${rowIdx + 1}`}
                                      >
                                        <Trash2 className="w-3.5 h-3.5" />
                                      </button>
                                    </td>
                                  </tr>
                                ))}
                                <tr className="border-t border-slate-200 bg-slate-50/50 hover:bg-blue-50/50 transition-colors">
                                  <td colSpan={columns.length + 2} className="p-0">
                                    <button
                                      type="button"
                                      onClick={addRow}
                                      className="w-full px-3 py-1.5 text-xs font-medium text-slate-600 hover:text-blue-700 flex items-center gap-1.5 cursor-pointer"
                                      aria-label="Add data row"
                                    >
                                      <Plus className="w-3.5 h-3.5" />
                                      <span>Add Row</span>
                                    </button>
                                  </td>
                                </tr>
                              </tbody>
                            </table>
                          </div>
                        );
                      })()}
                    </div>
                  </div>
                      );
                    })
              )}
            </div>
              );
            })()
          )}
        </div>
      </div>

      <PanelResizeHandle
        onMouseDown={startResizeRight}
        onDoubleClick={resetRightWidth}
        isDragging={isResizingRight}
        ariaLabel="Resize JSON schema panel"
      />

      {/* Right 40%: Live Bi-Directional JSON Schema Editor */}
      <div
        style={{ width: rightPanelWidth }}
        className="flex flex-col bg-slate-50 shrink-0"
      >
        <div className="px-4 py-3 border-b border-slate-200 bg-white flex items-center justify-between">
          <div>
            <h3 className="font-display text-xs font-semibold text-slate-900">
              JSON Schema Sync (Draft-07)
            </h3>
            <p className="text-[11px] text-slate-500">
              Bi-directional sync with visual model
            </p>
          </div>
          <button
            type="button"
            onClick={handleCopyJson}
            className="px-2.5 py-1.5 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-md flex items-center gap-1.5 cursor-pointer"
          >
            {copied ? (
              <Check className="w-3.5 h-3.5 text-emerald-600" />
            ) : (
              <Copy className="w-3.5 h-3.5" />
            )}
            <span>{copied ? 'Copied' : 'Copy'}</span>
          </button>
        </div>

        <div className="flex-1 p-3 flex flex-col min-h-0">
          <textarea
            value={jsonText}
            onChange={(e) => handleJsonChange(e.target.value)}
            spellCheck={false}
            className="flex-1 w-full p-3 font-mono text-xs leading-relaxed text-slate-800 bg-white border border-slate-200 rounded-md resize-none focus:outline-none focus:ring-2 focus:ring-blue-600"
          />
          {jsonError && (
            <p className="mt-2 text-xs text-red-600 font-medium">
              JSON Schema Sync Error: {jsonError}
            </p>
          )}
        </div>
      </div>

      {usageModalTarget && usageModalSummary && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/40 backdrop-blur-[1px] flex items-center justify-center p-4"
          onClick={() => setUsageModalTarget(null)}
        >
          <div
            className="w-full max-w-2xl max-h-[82vh] bg-white border border-slate-200 rounded-xl shadow-2xl flex flex-col overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-5 py-3.5 border-b border-slate-200 flex items-start justify-between gap-3 bg-slate-50/70">
              <div className="min-w-0">
                <div className="flex items-center gap-2 flex-wrap">
                  <Search className="w-4 h-4 text-blue-600 shrink-0" />
                  <h3 className="font-display text-sm font-semibold text-slate-900 truncate">
                    Usages of &ldquo;{usageModalTarget.title}&rdquo;
                  </h3>
                  <span className="px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide rounded bg-slate-200/80 text-slate-700">
                    {usageModalTarget.kindLabel}
                  </span>
                </div>
                <p className="mt-1 text-xs font-mono text-slate-600 truncate">
                  {usageModalTarget.path}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setUsageModalTarget(null)}
                aria-label="Close usage search dialog"
                className="p-1 text-slate-400 hover:text-slate-700 rounded cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="px-5 py-2.5 border-b border-slate-200 bg-white flex flex-wrap items-center justify-between gap-2 text-xs">
              <div className="flex items-center gap-3 text-slate-600">
                <span>
                  <strong className="text-blue-700 tabular-nums">
                    {usageModalSummary.writers.length}
                  </strong>{' '}
                  {usageModalSummary.writers.length === 1
                    ? 'object creates / updates'
                    : 'objects create / update'}
                </span>
                <span className="text-slate-300">·</span>
                <span>
                  <strong className="text-slate-900 tabular-nums">
                    {usageModalSummary.readers.length}
                  </strong>{' '}
                  {usageModalSummary.readers.length === 1
                    ? 'object uses as input / DRD'
                    : 'objects use as input / DRD'}
                </span>
              </div>
              {usageModalSummary.totalUsages > 4 && (
                <div className="relative">
                  <Search className="w-3 h-3 text-slate-400 absolute left-2 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    type="text"
                    value={usageFilter}
                    onChange={(e) => setUsageFilter(e.target.value)}
                    placeholder="Filter objects..."
                    className="pl-6 pr-2 py-1 text-[11px] border border-slate-200 rounded bg-slate-50 focus:bg-white focus:outline-none focus:ring-2 focus:ring-blue-600"
                  />
                </div>
              )}
            </div>

            <div className="flex-1 overflow-y-auto p-5 space-y-5">
              {usageModalSummary.totalUsages === 0 ? (
                <div className="py-10 text-center border border-dashed border-slate-200 rounded-lg">
                  <Search className="w-6 h-6 text-slate-300 mx-auto mb-2" />
                  <p className="text-sm font-medium text-slate-700">
                    No objects reference this{' '}
                    {usageModalTarget.kindLabel.toLowerCase()} yet
                  </p>
                  <p className="text-xs text-slate-500 mt-1">
                    Bind it in a BPMN Task input/output mapping, User Task form, DMN Table, FEEL Expression, or DRD node to see usages here.
                  </p>
                </div>
              ) : (
                (() => {
                  const q = usageFilter.trim().toLowerCase();
                  const filterList = (list: VariableUsageEntry[]) =>
                    q
                      ? list.filter((item) =>
                          [
                            item.objectName,
                            item.objectKind,
                            item.roleLabel,
                            item.contextLabel || '',
                            item.detail,
                            item.matchedPath,
                          ].some((txt) => txt.toLowerCase().includes(q))
                        )
                      : list;

                  const filteredWriters = filterList(usageModalSummary.writers);
                  const filteredReaders = filterList(usageModalSummary.readers);

                  const renderUsageRow = (
                    entry: VariableUsageEntry,
                    variant: 'writer' | 'reader'
                  ) => {
                    const entryKind = resolveUsageEntryKind(entry, dmnModel);
                    const entryStyle = OBJECT_REF_STYLES[entryKind];
                    const canOpen =
                      (entry.target.kind === 'decision' && Boolean(onOpenDecision)) ||
                      (entry.target.kind === 'drd' && Boolean(onOpenDrd)) ||
                      (entry.target.kind === 'process' && Boolean(onOpenProcess));
                    return (
                      <div
                        key={entry.id}
                        className="p-3 rounded-lg border bg-white border-slate-200 flex items-start justify-between gap-3"
                      >
                        <div className="flex items-start gap-2.5 min-w-0">
                          <div className="mt-0.5 shrink-0">
                            <ObjectRefIcon kind={entryKind} size={15} />
                          </div>
                          <div className="min-w-0 space-y-0.5">
                            <div className="flex items-center gap-1.5 flex-wrap">
                              <span className="text-xs font-semibold text-slate-900">
                                {entry.objectName}
                              </span>
                              <span
                                className={`px-1.5 py-0.5 text-[10px] font-medium rounded border ${entryStyle.badgeClass}`}
                              >
                                {entry.objectKind}
                              </span>
                              <span
                                className={`px-1.5 py-0.5 text-[10px] font-semibold rounded border ${
                                  variant === 'writer'
                                    ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                                    : entry.role === 'condition'
                                    ? 'bg-amber-50 text-amber-800 border-amber-200'
                                    : entry.role === 'drd'
                                    ? 'bg-amber-50 text-amber-800 border-amber-200'
                                    : 'bg-slate-50 text-slate-700 border-slate-200'
                                }`}
                              >
                                {entry.roleLabel}
                              </span>
                            </div>
                            {entry.contextLabel && (
                              <p className="text-[11px] text-slate-500">
                                {entry.contextLabel}
                              </p>
                            )}
                            <p className="text-[11px] font-mono text-slate-700 break-words">
                              {entry.detail}
                            </p>
                          </div>
                        </div>
                        {canOpen && (
                          <button
                            type="button"
                            onClick={() => navigateToTarget(entry.target)}
                            className={`px-2.5 py-1 text-[11px] font-medium border rounded-md inline-flex items-center gap-1 shrink-0 cursor-pointer transition-colors ${entryStyle.buttonClass}`}
                          >
                            <span>Open</span>
                            <ArrowUpRight className="w-3 h-3" />
                          </button>
                        )}
                      </div>
                    );
                  };

                  return (
                    <>
                      <div className="space-y-2">
                        <h4 className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                          Creates / Updates Value ({filteredWriters.length})
                        </h4>
                        {filteredWriters.length === 0 ? (
                          <p className="text-xs text-slate-400 italic py-2">
                            {usageModalSummary.writers.length === 0
                              ? 'No task, DMN output, or expression creates or updates this value.'
                              : 'No matching creator/updater objects.'}
                          </p>
                        ) : (
                          <div className="space-y-2">
                            {filteredWriters.map((w) => renderUsageRow(w, 'writer'))}
                          </div>
                        )}
                      </div>

                      <div className="space-y-2">
                        <h4 className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                          Uses as Input / Condition / DRD ({filteredReaders.length})
                        </h4>
                        {filteredReaders.length === 0 ? (
                          <p className="text-xs text-slate-400 italic py-2">
                            {usageModalSummary.readers.length === 0
                              ? 'No task input, DMN input, condition, or DRD node reads this value.'
                              : 'No matching input/condition objects.'}
                          </p>
                        ) : (
                          <div className="space-y-2">
                            {filteredReaders.map((r) => renderUsageRow(r, 'reader'))}
                          </div>
                        )}
                      </div>
                    </>
                  );
                })()
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
