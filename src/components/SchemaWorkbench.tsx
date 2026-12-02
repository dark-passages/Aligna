import React, { useEffect, useRef, useState } from 'react';
import {
  Check,
  ChevronDown,
  ChevronRight,
  Copy,
  Database,
  Layers,
  Lock,
  Plus,
  Sparkles,
  Trash2,
  Wand2,
  X,
} from 'lucide-react';
import { generateMeaningfulId, generateSnakeId } from '../engine/idGenerator';
import { ReferenceTargetKind } from '../engine/referenceSync';
import {
  buildSampleRecordFromTable,
  coerceValueToType,
  deriveDatabaseTableData,
  isGeneratedOutputObject,
  jsonSchemaToProcessSchema,
  schemaToJsonSchema,
} from '../engine/schemaSync';
import { sortByAlpha } from '../engine/sortUtils';
import { useResizablePanel } from '../hooks/useResizablePanel';
import { PanelResizeHandle } from './PanelResizeHandle';
import {
  DatabaseColumn,
  DatabaseColumnType,
  DatabaseSampleRow,
  DatabaseSource,
  ProcessSchema,
  SchemaField,
  SchemaFieldType,
  VariableSourceKind,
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
  activeSubTab?: 'variables' | 'databases';
  onChangeSubTab?: (tab: 'variables' | 'databases') => void;
  onChangeSchema: (next: ProcessSchema) => void;
  onChangeDatabaseSources: (next: DatabaseSource[]) => void;
  onRenameVariableFriendlyName?: (
    schemaPath: string,
    nextFriendlyName: string,
    nextSchema?: ProcessSchema
  ) => void;
  onRequestReferenceCheck?: (req: RenameReferenceRequest) => void;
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

export function SchemaWorkbench({
  schema,
  databaseSources,
  activeSubTab,
  onChangeSubTab,
  onChangeSchema,
  onChangeDatabaseSources,
  onRenameVariableFriendlyName,
  onRequestReferenceCheck,
}: SchemaWorkbenchProps) {
  const [internalSubTab, setInternalSubTab] = useState<'variables' | 'databases'>('variables');
  const subTab = activeSubTab ?? internalSubTab;
  const setSubTab = (tab: 'variables' | 'databases') => {
    setInternalSubTab(tab);
    onChangeSubTab?.(tab);
  };
  const [sourceFilter, setSourceFilter] = useState<'all' | VariableSourceKind>('all');
  const [jsonText, setJsonText] = useState(() => schemaToJsonSchema(schema));
  const [jsonError, setJsonError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [collapsedIds, setCollapsedIds] = useState<Set<string>>(() => new Set());
  const [enumDrafts, setEnumDrafts] = useState<Record<string, string>>({});
  const [activeEditGroup, setActiveEditGroup] = useState<string | null>(null);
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

  const renderVariablesTable = (
    fields: SchemaField[],
    parentPath: string,
    depth: number
  ): React.ReactNode => {
    const visibleFields =
      depth === 0 && sourceFilter !== 'all'
        ? fields.filter((f) => f.sourceKind === sourceFilter)
        : fields;

    if (visibleFields.length === 0) {
      return (
        <div className="p-4 text-center text-xs text-slate-400">
          {depth === 0 ? 'No variables match the current filter.' : 'No nested properties yet.'}
        </div>
      );
    }

    const groupKey = `vars:${parentPath || 'root'}`;
    const sortedFields = sortByAlpha(visibleFields, (f) => f.friendlyName || f.name);
    const frozenIds = activeEditGroup === groupKey ? frozenOrdersRef.current[groupKey] : null;
    const orderedFields = frozenIds
      ? [
          ...frozenIds
            .map((id) => sortedFields.find((f) => f.id === id))
            .filter((f): f is SchemaField => Boolean(f)),
          ...sortedFields.filter((f) => !frozenIds.includes(f.id)),
        ]
      : sortedFields;

    return (
      <table className="w-full border-collapse text-xs">
        <thead>
          <tr className="bg-slate-50 border-b border-slate-200 text-[11px] font-semibold text-slate-600">
            <th className="px-3 py-2 text-left min-w-[165px]">Friendly Name</th>
            <th className="px-3 py-2 text-left min-w-[170px]">Variable Name</th>
            <th className="px-3 py-2 text-left w-32">Type</th>
            {depth === 0 && <th className="px-3 py-2 text-left w-36">Origin</th>}
            <th className="px-3 py-2 text-left min-w-[190px]">Default / Options</th>
            <th className="px-2 py-2 text-center w-12">Req</th>
            <th className="px-3 py-2 text-right w-28">Actions</th>
          </tr>
        </thead>
        <tbody
          className="divide-y divide-slate-100 bg-white"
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
            const hasSubGrid =
              field.type === 'object' ||
              (field.type === 'array' &&
                (field.itemType === 'object' || Boolean(field.children && field.children.length > 0)));
            const isExpanded = !collapsedIds.has(field.id);
            const enumList = field.enumValues || [];
            const draftOpt = enumDrafts[field.id] || '';
            const colCount = depth === 0 ? 7 : 6;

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
                <tr className="hover:bg-slate-50/70 transition-colors align-top">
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
                        value={field.friendlyName || ''}
                        onFocus={() => {
                          if (!field.name.trim()) {
                            autoIdSessionRef.current = `field:${field.id}`;
                          }
                        }}
                        onChange={(e) => {
                          const nextFriendly = e.target.value;
                          const sessionKey = `field:${field.id}`;
                          const shouldGen =
                            autoIdSessionRef.current === sessionKey || !field.name.trim();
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
                          if (!field.name.trim() && (field.friendlyName || '').trim()) {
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
                        value={field.name}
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
                        title="Variable Name (path segment)"
                        className="flex-1 min-w-0 px-2 py-1 text-xs font-mono text-slate-700 bg-white border border-slate-200 rounded focus:outline-none focus:ring-2 focus:ring-blue-600"
                      />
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
                        disabled={isGeneratedObj}
                        title={
                          isGeneratedObj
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
                        <span className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium text-violet-700 bg-violet-50 border border-violet-200 rounded">
                          <Lock className="w-3 h-3 shrink-0" />
                          <span>Output Object</span>
                        </span>
                      ) : field.sourceKind === 'database' ? (
                        <div className="space-y-1">
                          <span className="inline-block text-[11px] font-medium text-slate-700">
                            Database Param
                          </span>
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
                            className="w-full px-1.5 py-1 text-[11px] bg-white border border-slate-200 rounded text-slate-700"
                          >
                            <option value="">Select DB...</option>
                            {sortByAlpha(databaseSources, (db) => db.tableName || db.name).map((db) => (
                              <option key={db.id} value={db.id}>
                                {db.tableName}
                              </option>
                            ))}
                          </select>
                        </div>
                      ) : (
                        <select
                          value={field.sourceKind}
                          onChange={(e) => {
                            const nextKind = e.target.value as VariableSourceKind;
                            onChangeSchema({
                              ...schema,
                              fields: updateFieldInTree(schema.fields, field.id, (f) => ({
                                ...f,
                                sourceKind: nextKind,
                                sourceRef:
                                  nextKind === 'database' ? databaseSources[0]?.id : undefined,
                                inferred: false,
                              })),
                            });
                          }}
                          className="w-full px-2 py-1 text-xs bg-white border border-slate-200 rounded text-slate-700"
                        >
                          <option value="process">Process Var</option>
                        </select>
                      )}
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
                  <td className="p-2 text-right">
                    <div className="inline-flex items-center justify-end gap-1">
                      {field.inferred && (
                        <button
                          type="button"
                          onClick={() =>
                            onChangeSchema({
                              ...schema,
                              fields: updateFieldInTree(schema.fields, field.id, (f) => ({
                                ...f,
                                inferred: false,
                              })),
                            })
                          }
                          className="px-1.5 py-0.5 text-[10px] font-medium text-amber-700 bg-amber-50 hover:bg-amber-100 rounded cursor-pointer"
                          title="Confirm imported inferred type"
                        >
                          Confirm
                        </button>
                      )}
                      {isContainer && !isGeneratedObj && (
                        <button
                          type="button"
                          onClick={() => addChildField(field.id)}
                          className="px-1.5 py-1 text-[11px] font-medium text-blue-600 hover:bg-blue-50 rounded cursor-pointer inline-flex items-center gap-0.5"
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
                  <tr className="bg-slate-50/70">
                    <td colSpan={colCount} className="p-2 pl-7 pr-3">
                      <div className="border border-slate-200 rounded-md overflow-hidden bg-white shadow-xs">
                        <div className="px-3 py-1.5 bg-slate-100/80 border-b border-slate-200 flex items-center justify-between text-[11px]">
                          <span className="font-semibold text-slate-700">
                            {field.type === 'array'
                              ? `Array Item Properties (${fullPath}[])`
                              : `Nested Properties (${fullPath})`}
                          </span>
                          {!isGeneratedObj && (
                            <button
                              type="button"
                              onClick={() => addChildField(field.id)}
                              className="text-blue-600 hover:underline font-medium flex items-center gap-0.5 cursor-pointer"
                            >
                              <Plus className="w-3 h-3" />
                              <span>Add Child Field</span>
                            </button>
                          )}
                        </div>
                        {renderVariablesTable(field.children || [], fullPath, depth + 1)}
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

          {subTab === 'variables' ? (
            <div className="flex items-center gap-2">
              <select
                value={sourceFilter}
                onChange={(e) => setSourceFilter(e.target.value as 'all' | VariableSourceKind)}
                className="px-2.5 py-1.5 text-xs border border-slate-200 rounded-md bg-white text-slate-700"
              >
                <option value="all">All Origins</option>
                <option value="process">Process Variables</option>
                <option value="dmnOutput">Generated Outputs</option>
              </select>
              <button
                type="button"
                onClick={addTopLevelField}
                className="px-3 py-1.5 text-xs font-semibold text-white bg-blue-600 hover:bg-blue-700 rounded-md flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>Add Variable</span>
              </button>
            </div>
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

        <div className="flex-1 overflow-auto">
          {subTab === 'variables' ? (
            schema.fields.length === 0 ? (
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
            )
          ) : (
            (() => {
              const dbGroupKey = 'dbSources';
              const sortedDbs = sortByAlpha(databaseSources, (d) => d.name || d.tableName);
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
                  ) : (
                    orderedDbs.map((db) => (
                      <div
                        key={db.id}
                        className="border border-slate-200 rounded-lg p-4 space-y-3 bg-white"
                      >
                        <div className="flex items-center justify-between gap-3">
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
                        onClick={() =>
                          onChangeDatabaseSources(
                            databaseSources.filter((item) => item.id !== db.id)
                          )
                        }
                        className="p-1.5 text-slate-400 hover:text-red-600 cursor-pointer"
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
                                    return (
                                      <th
                                        key={col.id}
                                        className="min-w-[170px] p-0 text-left align-top border-r border-slate-200 bg-slate-50"
                                      >
                                        <div className="flex items-stretch h-full">
                                          <div className="flex-1 min-w-0 p-2 space-y-1.5">
                                            <div className="flex items-center gap-1">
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
                                                      `${db.name}.${col.name}`,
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
                                                className="flex-1 min-w-0 px-2 py-1 font-mono text-xs font-semibold text-slate-900 bg-white border border-slate-200 rounded focus:outline-none focus:ring-2 focus:ring-blue-600"
                                              />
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
                                                className="p-1 text-slate-400 hover:text-red-600 cursor-pointer disabled:opacity-35 disabled:cursor-not-allowed disabled:hover:text-slate-400"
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
                ))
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
    </div>
  );
}
