import {
  CamundaMapDecisionResult,
  CamundaTypeRef,
  DatabaseColumn,
  DatabaseColumnType,
  DatabaseSampleRow,
  DatabaseSource,
  DmnDecisionTable,
  DmnModel,
  FlattenedSchemaVariable,
  ProcessSchema,
  SchemaField,
  SchemaFieldType,
  VariableSourceKind,
} from '../types/model';
import { generateMeaningfulId } from './idGenerator';
import { normalizeDmnBooleanCell } from './juel';

export function toCamundaTypeRef(type: SchemaFieldType): CamundaTypeRef {
  switch (type) {
    case 'integer':
      return 'integer';
    case 'double':
      return 'double';
    case 'boolean':
      return 'boolean';
    case 'date':
      return 'date';
    case 'enum':
    case 'string':
    case 'object':
    case 'array':
    default:
      return 'string';
  }
}

export function humanizeVariableName(name: string): string {
  const leaf = name.split('.').pop() || name;
  return leaf
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/[_-]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^\w/, (c) => c.toUpperCase());
}

export function flattenSchemaVariables(
  schema: ProcessSchema,
  databaseSources: DatabaseSource[] = [],
  decisionNamesById: Record<string, string> = {}
): FlattenedSchemaVariable[] {
  const result: FlattenedSchemaVariable[] = [];
  const seenPaths = new Set<string>();
  const mappedDbColumns = new Set<string>();

  const getSourceLabel = (field: SchemaField): string => {
    if (field.sourceKind === 'database') {
      const db = databaseSources.find((d) => d.id === field.sourceRef);
      return db ? `DB · ${db.name || db.tableName}` : 'Database';
    }
    if (field.sourceKind === 'dmnOutput') {
      const decName = field.sourceRef ? decisionNamesById[field.sourceRef] : undefined;
      return decName ? `DMN · ${decName}` : 'DMN Output';
    }
    return 'Process';
  };

  const getLinkedDbColumn = (field: SchemaField): DatabaseColumn | undefined => {
    if (field.sourceKind !== 'database' || !field.sourceRef) return undefined;
    const db = databaseSources.find((d) => d.id === field.sourceRef);
    if (!db) return undefined;
    const colKey = field.dbColumn || field.name;
    const { columns } = deriveDatabaseTableData(db);
    return columns.find((c) => c.name === colKey);
  };

  const walk = (
    fields: SchemaField[],
    prefix: string,
    inheritedSourceKind?: VariableSourceKind,
    inheritedLabel?: string,
    parentFriendly?: string
  ) => {
    for (const field of fields) {
      if (!field.name.trim()) continue;
      const path = prefix ? `${prefix}.${field.name.trim()}` : field.name.trim();
      const sourceKind = prefix && inheritedSourceKind ? inheritedSourceKind : field.sourceKind;
      const sourceLabel = prefix && inheritedLabel ? inheritedLabel : getSourceLabel(field);
      const linkedDbCol = getLinkedDbColumn(field);
      const effectiveType = linkedDbCol ? linkedDbCol.type : field.type;
      const ownFriendly =
        (!prefix &&
          field.sourceKind === 'dmnOutput' &&
          field.sourceRef &&
          field.type === 'object' &&
          isGeneratedOutputObject(field) &&
          decisionNamesById[field.sourceRef]) ||
        field.friendlyName?.trim() ||
        linkedDbCol?.friendlyName?.trim() ||
        (!prefix &&
          field.sourceKind === 'dmnOutput' &&
          field.sourceRef &&
          isGeneratedOutputObject(field) &&
          decisionNamesById[field.sourceRef]) ||
        '';
      const friendlyName = ownFriendly
        ? parentFriendly
          ? `${parentFriendly} · ${ownFriendly}`
          : ownFriendly
        : '';

      seenPaths.add(path);
      if (field.sourceKind === 'database' && field.sourceRef) {
        mappedDbColumns.add(`${field.sourceRef}::${field.dbColumn || field.name}`);
      }

      if ((field.type === 'object' || field.type === 'array') && field.children && field.children.length > 0) {
        // Also expose the container itself for singleResult / list mappings
        result.push({
          path,
          friendlyName,
          field,
          type: field.type,
          camundaType: toCamundaTypeRef(field.type),
          sourceKind,
          sourceLabel,
          required: field.required,
          defaultValue: field.defaultValue,
        });
        walk(field.children, path, sourceKind, sourceLabel, ownFriendly);
      } else {
        result.push({
          path,
          friendlyName,
          field,
          type: effectiveType,
          camundaType: toCamundaTypeRef(effectiveType),
          sourceKind,
          sourceLabel,
          enumValues: effectiveType === 'enum' ? field.enumValues : undefined,
          required: field.required,
          defaultValue: field.defaultValue,
        });
      }
    }
  };

  walk(schema.fields, '');

  // Automatically expose all columns defined in Database Sources
  for (const db of databaseSources) {
    const { columns, rows } = deriveDatabaseTableData(db);
    const tableKey = db.tableName.trim() || db.id;
    const firstRow = rows[0];

    for (const col of columns) {
      const colName = col.name.trim();
      if (!colName) continue;
      if (mappedDbColumns.has(`${db.id}::${colName}`)) continue;

      const path = `${tableKey}.${colName}`;
      if (seenPaths.has(path)) continue;
      seenPaths.add(path);

      const rawVal = firstRow?.values[col.id];
      const defaultValue =
        rawVal !== undefined && rawVal !== ''
          ? coerceValueToType(rawVal, col.type)
          : col.name in (db.sampleRecord || {})
          ? db.sampleRecord[col.name]
          : undefined;

      const dbFriendly = col.friendlyName?.trim() || '';
      const syntheticField: SchemaField = {
        id: `dbcol_${col.id}`,
        name: colName,
        friendlyName: dbFriendly,
        type: col.type,
        sourceKind: 'database',
        sourceRef: db.id,
        dbColumn: colName,
        required: true,
        defaultValue:
          defaultValue !== undefined
            ? (defaultValue as string | number | boolean)
            : undefined,
      };

      result.push({
        path,
        friendlyName: dbFriendly,
        field: syntheticField,
        type: col.type,
        camundaType: toCamundaTypeRef(col.type),
        sourceKind: 'database',
        sourceLabel: `DB · ${db.name || tableKey}`,
        required: true,
        defaultValue,
      });
    }
  }

  return result;
}

export function resolveSchemaVariable(
  path: string,
  variables: FlattenedSchemaVariable[]
): FlattenedSchemaVariable | undefined {
  const clean = path.trim();
  return variables.find((v) => v.path === clean);
}

export function buildDefaultPayload(
  schema: ProcessSchema,
  databaseSources: DatabaseSource[]
): Record<string, unknown> {
  const mappedDbColumns = new Set<string>();

  const buildFromFields = (fields: SchemaField[]): Record<string, unknown> => {
    const obj: Record<string, unknown> = {};
    for (const field of fields) {
      if (!field.name.trim()) continue;
      if (field.sourceKind === 'database') {
        const db = databaseSources.find((d) => d.id === field.sourceRef);
        const colName = field.dbColumn || field.name;
        if (field.sourceRef) {
          mappedDbColumns.add(`${field.sourceRef}::${colName}`);
        }
        if (db && colName in db.sampleRecord) {
          obj[field.name] = db.sampleRecord[colName];
          continue;
        }
      }
      if (field.type === 'object') {
        obj[field.name] = buildFromFields(field.children || []);
      } else if (field.type === 'array') {
        obj[field.name] = [];
      } else if (field.defaultValue !== undefined && field.defaultValue !== '') {
        obj[field.name] = coerceValueToType(field.defaultValue, field.type);
      } else if (field.type === 'enum' && field.enumValues && field.enumValues.length > 0) {
        obj[field.name] = field.enumValues[0];
      } else if (field.type === 'integer' || field.type === 'double') {
        obj[field.name] = 0;
      } else if (field.type === 'boolean') {
        obj[field.name] = false;
      } else if (field.type === 'date') {
        obj[field.name] = '2026-01-15';
      } else {
        obj[field.name] = '';
      }
    }
    return obj;
  };

  const payload = buildFromFields(schema.fields);

  for (const db of databaseSources) {
    const { columns, rows } = deriveDatabaseTableData(db);
    const tableKey = db.tableName.trim() || db.id;
    const firstRow = rows[0];

    for (const col of columns) {
      const colName = col.name.trim();
      if (!colName) continue;
      if (mappedDbColumns.has(`${db.id}::${colName}`)) continue;

      const rawVal = firstRow?.values[col.id];
      const val =
        rawVal !== undefined && rawVal !== ''
          ? coerceValueToType(rawVal, col.type)
          : colName in (db.sampleRecord || {})
          ? db.sampleRecord[colName]
          : col.type === 'integer' || col.type === 'double'
          ? 0
          : col.type === 'boolean'
          ? false
          : col.type === 'date'
          ? '2026-01-15'
          : '';

      if (
        !payload[tableKey] ||
        typeof payload[tableKey] !== 'object' ||
        Array.isArray(payload[tableKey])
      ) {
        payload[tableKey] = {};
      }
      (payload[tableKey] as Record<string, unknown>)[colName] = val;
    }
  }

  return payload;
}

export function coerceValueToType(raw: unknown, type: SchemaFieldType): unknown {
  if (raw === null || raw === undefined) return raw;
  if (type === 'integer') {
    const n = parseInt(String(raw), 10);
    return Number.isNaN(n) ? 0 : n;
  }
  if (type === 'double') {
    const n = parseFloat(String(raw));
    return Number.isNaN(n) ? 0 : n;
  }
  if (type === 'boolean') {
    if (typeof raw === 'boolean') return raw;
    const lower = String(raw).trim().toLowerCase();
    return lower === 'true' || lower === 'ja' || lower === 'yes';
  }
  return String(raw);
}

export function inferDatabaseColumnType(value: unknown): DatabaseColumnType {
  if (typeof value === 'boolean') return 'boolean';
  if (typeof value === 'number') {
    return Number.isInteger(value) ? 'integer' : 'double';
  }
  if (typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value.trim())) {
    return 'date';
  }
  return 'string';
}

export function deriveDatabaseTableData(db: DatabaseSource): {
  columns: DatabaseColumn[];
  rows: DatabaseSampleRow[];
} {
  const sampleEntries = Object.entries(db.sampleRecord || {});
  const explicitCols =
    db.columns && db.columns.length > 1
      ? db.columns.filter(
          (c) =>
            !(
              c.id === `dbc_${db.id}_0` &&
              !c.name.trim() &&
              !c.friendlyName?.trim()
            )
        )
      : db.columns;
  const columns: DatabaseColumn[] =
    explicitCols && explicitCols.length > 0
      ? explicitCols
      : sampleEntries.length > 0
      ? sampleEntries.map(([name, val], idx) => {
          const type = inferDatabaseColumnType(val);
          return {
            id: `dbc_${db.id}_${idx}_${name}`,
            name,
            type,
            sampleValue: coerceValueToType(val, type) as string | number | boolean,
          };
        })
      : [
          {
            id: `dbc_${db.id}_0`,
            name: '',
            type: 'string',
          },
        ];

  const rows: DatabaseSampleRow[] =
    db.rows && db.rows.length > 0
      ? db.rows
      : [
          {
            id: `dbr_${db.id}_0`,
            values: Object.fromEntries(
              columns.map((col) => {
                const raw =
                  col.sampleValue !== undefined
                    ? col.sampleValue
                    : col.name && col.name in (db.sampleRecord || {})
                    ? db.sampleRecord[col.name]
                    : '';
                return [
                  col.id,
                  raw === undefined || raw === null
                    ? ''
                    : (raw as string | number | boolean),
                ];
              })
            ),
          },
        ];

  return { columns, rows };
}

export function buildSampleRecordFromTable(
  columns: DatabaseColumn[],
  rows: DatabaseSampleRow[]
): Record<string, unknown> {
  const record: Record<string, unknown> = {};
  const firstRow = rows[0];
  if (!firstRow) return record;
  for (const col of columns) {
    const key = col.name.trim();
    if (!key) continue;
    const raw = firstRow.values[col.id];
    if (raw === undefined || raw === '') continue;
    record[key] = coerceValueToType(raw, col.type);
  }
  return record;
}

export function getValueAtPath(obj: Record<string, unknown>, path: string): unknown {
  if (!path) return undefined;
  if (path in obj) return obj[path];
  const parts = path.split('.');
  let curr: unknown = obj;
  for (const part of parts) {
    if (curr && typeof curr === 'object' && !Array.isArray(curr) && part in (curr as Record<string, unknown>)) {
      curr = (curr as Record<string, unknown>)[part];
    } else {
      return undefined;
    }
  }
  return curr;
}

export function setValueAtPath(obj: Record<string, unknown>, path: string, value: unknown): Record<string, unknown> {
  const clone = structuredClone(obj);
  const parts = path.split('.');
  let curr: Record<string, unknown> = clone;
  for (let i = 0; i < parts.length - 1; i++) {
    const part = parts[i];
    if (!curr[part] || typeof curr[part] !== 'object' || Array.isArray(curr[part])) {
      curr[part] = {};
    }
    curr = curr[part] as Record<string, unknown>;
  }
  curr[parts[parts.length - 1]] = value;
  return clone;
}

function fieldToJsonSchemaNode(field: SchemaField): Record<string, unknown> {
  const base: Record<string, unknown> = {};
  if (field.friendlyName) base.title = field.friendlyName;
  if (field.description) base.description = field.description;
  if (field.sourceKind !== 'process') {
    base['x-source-kind'] = field.sourceKind;
  }
  if (field.sourceRef) base['x-source-ref'] = field.sourceRef;
  if (field.dbColumn) base['x-db-column'] = field.dbColumn;

  if (field.generatedOutput) {
    base['x-generated-output'] = true;
  }

  switch (field.type) {
    case 'integer':
      base.type = 'integer';
      break;
    case 'double':
      base.type = 'number';
      break;
    case 'boolean':
      base.type = 'boolean';
      break;
    case 'date':
      base.type = 'string';
      base.format = 'date';
      break;
    case 'enum':
      base.type = 'string';
      base.enum = field.enumValues && field.enumValues.length > 0 ? field.enumValues : ['OPTION_A'];
      break;
    case 'array': {
      base.type = 'array';
      if (field.itemType === 'object' || (field.children && field.children.length > 0)) {
        const props: Record<string, unknown> = {};
        const req: string[] = [];
        for (const child of field.children || []) {
          if (!child.name.trim()) continue;
          props[child.name] = fieldToJsonSchemaNode(child);
          if (child.required) req.push(child.name);
        }
        base.items = {
          type: 'object',
          properties: props,
          ...(req.length > 0 ? { required: req } : {}),
        };
      } else {
        base.items = {
          type:
            field.itemType === 'integer'
              ? 'integer'
              : field.itemType === 'double'
              ? 'number'
              : field.itemType === 'boolean'
              ? 'boolean'
              : 'string',
        };
      }
      break;
    }
    case 'object': {
      base.type = 'object';
      const props: Record<string, unknown> = {};
      const req: string[] = [];
      for (const child of field.children || []) {
        if (!child.name.trim()) continue;
        props[child.name] = fieldToJsonSchemaNode(child);
        if (child.required) req.push(child.name);
      }
      base.properties = props;
      if (req.length > 0) base.required = req;
      break;
    }
    case 'string':
    default:
      base.type = 'string';
      break;
  }

  if (field.defaultValue !== undefined && field.defaultValue !== '' && field.type !== 'object' && field.type !== 'array') {
    base.default = field.defaultValue;
  }

  return base;
}

export function schemaToJsonSchema(schema: ProcessSchema): string {
  const properties: Record<string, unknown> = {};
  const required: string[] = [];

  for (const field of schema.fields) {
    if (!field.name.trim()) continue;
    properties[field.name] = fieldToJsonSchemaNode(field);
    if (field.required) required.push(field.name);
  }

  const doc: Record<string, unknown> = {
    $schema: 'http://json-schema.org/draft-07/schema#',
    title: schema.title || 'ProcessDataModel',
    type: 'object',
    'x-version': schema.version || '1.0.0',
    properties,
    required,
  };

  return JSON.stringify(doc, null, 2);
}

function makeFieldId(): string {
  return `fld_${Math.random().toString(36).slice(2, 9)}`;
}

function jsonSchemaPropToField(
  name: string,
  node: Record<string, unknown>,
  requiredSet: Set<string>,
  existingByName: Map<string, SchemaField>
): SchemaField {
  const existing = existingByName.get(name);
  const id = existing?.id || makeFieldId();
  const sourceKind: VariableSourceKind =
    node['x-source-kind'] === 'database' || node['x-source-kind'] === 'dmnOutput'
      ? (node['x-source-kind'] as VariableSourceKind)
      : existing?.sourceKind || 'process';

  let type: SchemaFieldType = 'string';
  let enumValues: string[] | undefined;
  let children: SchemaField[] | undefined;
  let itemType: SchemaFieldType | undefined;

  if (Array.isArray(node.enum)) {
    type = 'enum';
    enumValues = node.enum.map((v) => String(v));
  } else if (node.type === 'integer') {
    type = 'integer';
  } else if (node.type === 'number') {
    type = 'double';
  } else if (node.type === 'boolean') {
    type = 'boolean';
  } else if (node.type === 'array') {
    type = 'array';
    const items = node.items as Record<string, unknown> | undefined;
    if (items?.type === 'object' || (items?.properties && typeof items.properties === 'object')) {
      itemType = 'object';
      const childReq = new Set<string>(Array.isArray(items?.required) ? items.required.map(String) : []);
      const childExisting = new Map<string, SchemaField>((existing?.children || []).map((c) => [c.name, c]));
      const props = ((items?.properties || {}) as Record<string, Record<string, unknown>>);
      children = Object.entries(props).map(([cName, cNode]) =>
        jsonSchemaPropToField(cName, cNode, childReq, childExisting)
      );
    } else if (items?.type === 'integer') itemType = 'integer';
    else if (items?.type === 'number') itemType = 'double';
    else if (items?.type === 'boolean') itemType = 'boolean';
    else itemType = 'string';
  } else if (node.type === 'object' || (node.properties && typeof node.properties === 'object')) {
    type = 'object';
    const childReq = new Set<string>(Array.isArray(node.required) ? node.required.map(String) : []);
    const childExisting = new Map<string, SchemaField>((existing?.children || []).map((c) => [c.name, c]));
    const props = (node.properties || {}) as Record<string, Record<string, unknown>>;
    children = Object.entries(props).map(([cName, cNode]) =>
      jsonSchemaPropToField(cName, cNode, childReq, childExisting)
    );
  } else if (node.type === 'string' && node.format === 'date') {
    type = 'date';
  } else {
    type = 'string';
  }

  const importedFriendlyName =
    (typeof node.title === 'string' && node.title.trim()) ||
    (typeof node['x-friendlyName'] === 'string' && node['x-friendlyName'].trim()) ||
    (typeof node['x-friendly-name'] === 'string' && node['x-friendly-name'].trim()) ||
    (typeof node['x-label'] === 'string' && node['x-label'].trim()) ||
    (typeof node.friendlyName === 'string' && node.friendlyName.trim()) ||
    existing?.friendlyName ||
    humanizeVariableName(name);

  return {
    id,
    name,
    friendlyName: importedFriendlyName,
    type,
    sourceKind,
    sourceRef: typeof node['x-source-ref'] === 'string' ? node['x-source-ref'] : existing?.sourceRef,
    dbColumn: typeof node['x-db-column'] === 'string' ? node['x-db-column'] : existing?.dbColumn,
    required: requiredSet.has(name),
    description: typeof node.description === 'string' ? node.description : existing?.description,
    enumValues,
    itemType,
    children,
    generatedOutput:
      typeof node['x-generated-output'] === 'boolean'
        ? node['x-generated-output']
        : existing?.generatedOutput,
    defaultValue:
      node.default !== undefined
        ? type === 'boolean'
          ? Boolean(coerceValueToType(node.default, 'boolean'))
          : (node.default as string | number | boolean)
        : existing?.defaultValue,
  };
}

export function jsonSchemaToProcessSchema(
  jsonText: string,
  currentSchema: ProcessSchema
): { ok: true; schema: ProcessSchema } | { ok: false; error: string } {
  try {
    const parsed = JSON.parse(jsonText) as Record<string, unknown>;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return { ok: false, error: 'Root JSON Schema must be an object.' };
    }
    if (parsed.type && parsed.type !== 'object') {
      return { ok: false, error: 'Root schema "type" must be "object".' };
    }
    const properties = (parsed.properties || {}) as Record<string, Record<string, unknown>>;
    const requiredSet = new Set<string>(Array.isArray(parsed.required) ? parsed.required.map(String) : []);
    const existingByName = new Map<string, SchemaField>(currentSchema.fields.map((f) => [f.name, f]));

    const fields = Object.entries(properties).map(([name, node]) =>
      jsonSchemaPropToField(name, node || {}, requiredSet, existingByName)
    );

    return {
      ok: true,
      schema: {
        title: typeof parsed.title === 'string' ? parsed.title : currentSchema.title,
        version: typeof parsed['x-version'] === 'string' ? parsed['x-version'] : currentSchema.version,
        fields,
      },
    };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : 'Invalid JSON syntax' };
  }
}

function isContainerSchemaField(field: SchemaField): boolean {
  return (
    field.type === 'object' ||
    (field.type === 'array' &&
      (field.itemType === 'object' || Boolean(field.children && field.children.length > 0)))
  );
}

function mergeTwoSchemaFields(primary: SchemaField, incoming: SchemaField): SchemaField {
  const primaryIsContainer = isContainerSchemaField(primary);
  const incomingIsContainer = isContainerSchemaField(incoming);

  if (primaryIsContainer || incomingIsContainer) {
    const mergedType: SchemaFieldType =
      primary.type === 'array' || incoming.type === 'array' ? 'array' : 'object';
    const mergedChildren = mergeSchemaFieldTrees([
      ...(primary.children || []),
      ...(incoming.children || []),
    ]);
    return {
      ...primary,
      type: mergedType,
      ...(mergedType === 'array'
        ? { itemType: primary.itemType || incoming.itemType || 'object' }
        : {}),
      friendlyName: primary.friendlyName?.trim()
        ? primary.friendlyName
        : incoming.friendlyName,
      description: primary.description?.trim()
        ? primary.description
        : incoming.description,
      sourceRef: primary.sourceRef ?? incoming.sourceRef,
      dbColumn: primary.dbColumn ?? incoming.dbColumn,
      defaultValue:
        primary.defaultValue !== undefined ? primary.defaultValue : incoming.defaultValue,
      required: primary.required ?? incoming.required,
      inferred:
        primary.inferred === false || incoming.inferred === false
          ? false
          : primary.inferred,
      ...(primary.generatedOutput || incoming.generatedOutput
        ? { generatedOutput: true }
        : {}),
      children: mergedChildren,
    };
  }

  const nextType: SchemaFieldType =
    primary.type === 'string' && incoming.type !== 'string'
      ? incoming.type
      : primary.type;

  return {
    ...primary,
    type: nextType,
    friendlyName: primary.friendlyName?.trim()
      ? primary.friendlyName
      : incoming.friendlyName,
    description: primary.description?.trim()
      ? primary.description
      : incoming.description,
    sourceRef: primary.sourceRef ?? incoming.sourceRef,
    dbColumn: primary.dbColumn ?? incoming.dbColumn,
    enumValues:
      nextType === 'enum'
        ? primary.enumValues && primary.enumValues.length > 0
          ? primary.enumValues
          : incoming.enumValues
        : primary.enumValues,
    defaultValue:
      primary.defaultValue !== undefined ? primary.defaultValue : incoming.defaultValue,
    required: primary.required ?? incoming.required,
    inferred:
      primary.inferred === false || incoming.inferred === false
        ? false
        : primary.inferred,
  };
}

export function mergeSchemaFieldTrees(fields: SchemaField[]): SchemaField[] {
  const result: SchemaField[] = [];
  const indexByLowerName = new Map<string, number>();

  for (const field of fields) {
    const normalizedChildField: SchemaField =
      field.children && field.children.length > 0
        ? { ...field, children: mergeSchemaFieldTrees(field.children) }
        : field;

    const cleanName = normalizedChildField.name.trim();
    if (!cleanName || isGeneratedOutputObject(normalizedChildField)) {
      result.push(normalizedChildField);
      continue;
    }

    const lower = cleanName.toLowerCase();
    const existingIdx = indexByLowerName.get(lower);
    if (existingIdx === undefined) {
      indexByLowerName.set(lower, result.length);
      result.push(normalizedChildField);
    } else {
      result[existingIdx] = mergeTwoSchemaFields(
        result[existingIdx],
        normalizedChildField
      );
    }
  }

  return result;
}

export function addVariableToSchema(
  schema: ProcessSchema,
  path: string,
  config: {
    friendlyName?: string;
    type: SchemaFieldType;
    sourceKind: VariableSourceKind;
    sourceRef?: string;
    dbColumn?: string;
    enumValues?: string[];
    required?: boolean;
    description?: string;
    defaultValue?: string | number | boolean;
    inferred?: boolean;
    generatedOutput?: boolean;
    children?: SchemaField[];
    itemType?: SchemaFieldType;
  }
): ProcessSchema {
  const parts = path.split('.').map((p) => p.trim()).filter(Boolean);
  if (parts.length === 0) return schema;

  const findMatchingSiblingIndex = (fields: SchemaField[], key: string): number => {
    const exact = fields.findIndex(
      (f) =>
        (config.generatedOutput || !isGeneratedOutputObject(f)) &&
        f.name.trim() === key
    );
    if (exact >= 0) return exact;
    const keyLower = key.toLowerCase();
    return fields.findIndex(
      (f) =>
        (config.generatedOutput || !isGeneratedOutputObject(f)) &&
        f.name.trim().toLowerCase() === keyLower
    );
  };

  const insertInto = (fields: SchemaField[], idx: number): SchemaField[] => {
    const key = parts[idx];
    const isLeaf = idx === parts.length - 1;
    const existingIdx = findMatchingSiblingIndex(fields, key);

    if (isLeaf) {
      const existing = existingIdx >= 0 ? fields[existingIdx] : undefined;
      const existingIsContainer = existing ? isContainerSchemaField(existing) : false;
      const incomingIsContainer =
        config.type === 'object' ||
        (config.type === 'array' &&
          (config.itemType === 'object' || Boolean(config.children?.length)));

      const resolvedName = existing ? existing.name : key;
      const resolvedType: SchemaFieldType =
        existingIsContainer && !incomingIsContainer
          ? existing!.type
          : config.type;

      const leaf: SchemaField = {
        id: existing ? existing.id : makeFieldId(),
        name: resolvedName,
        friendlyName:
          config.friendlyName?.trim() ||
          existing?.friendlyName ||
          humanizeVariableName(resolvedName),
        type: resolvedType,
        ...(resolvedType === 'array'
          ? { itemType: config.itemType || existing?.itemType || 'object' }
          : {}),
        sourceKind: config.sourceKind,
        sourceRef: config.sourceRef ?? existing?.sourceRef,
        dbColumn: config.dbColumn ?? existing?.dbColumn,
        enumValues:
          resolvedType === 'enum'
            ? config.enumValues || existing?.enumValues || ['VALUE_1', 'VALUE_2']
            : existing?.enumValues,
        required: config.required ?? existing?.required ?? true,
        description: config.description ?? existing?.description,
        defaultValue:
          config.defaultValue !== undefined ? config.defaultValue : existing?.defaultValue,
        inferred:
          config.inferred === false || existing?.inferred === false
            ? false
            : config.inferred !== undefined
            ? config.inferred
            : existing?.inferred,
        ...(config.generatedOutput || existing?.generatedOutput
          ? { generatedOutput: true }
          : {}),
        ...(existing?.children || config.children
          ? {
              children: mergeSchemaFieldTrees([
                ...(existing?.children || []),
                ...(config.children || []),
              ]),
            }
          : {}),
      };
      if (existingIdx >= 0) {
        const next = [...fields];
        next[existingIdx] = { ...fields[existingIdx], ...leaf };
        return next;
      }
      return [...fields, leaf];
    }

    if (existingIdx >= 0) {
      const existing = fields[existingIdx];
      const next = [...fields];
      const containerType: SchemaFieldType =
        existing.type === 'array' ? 'array' : 'object';
      next[existingIdx] = {
        ...existing,
        type: containerType,
        ...(containerType === 'array'
          ? { itemType: existing.itemType || 'object' }
          : {}),
        ...(config.generatedOutput || existing.generatedOutput
          ? { generatedOutput: true }
          : {}),
        children: insertInto(existing.children || [], idx + 1),
      };
      return next;
    }

    const parentObj: SchemaField = {
      id: makeFieldId(),
      name: key,
      friendlyName: humanizeVariableName(key),
      type: 'object',
      sourceKind: config.sourceKind,
      sourceRef: config.sourceRef,
      ...(config.generatedOutput ? { generatedOutput: true } : {}),
      required: true,
      children: insertInto([], idx + 1),
      inferred: config.inferred,
    };
    return [...fields, parentObj];
  };

  return {
    ...schema,
    fields: mergeSchemaFieldTrees(insertInto(schema.fields, 0)),
  };
}

/**
 * Expands a field whose name contains a dotted path (e.g. "zaak.aanvraag...Begindatum")
 * into nested object nodes, merging any duplicate parent/leaf identifiers with the existing schema.
 */
export function expandDottedFieldNameInSchema(
  schema: ProcessSchema,
  fieldId: string,
  rawDottedName: string
): { schema: ProcessSchema; expandedPath: string } | null {
  const rawSegments = rawDottedName
    .split('.')
    .map((s) => s.trim())
    .filter(Boolean);
  if (rawSegments.length < 2) return null;

  const findWithAncestors = (
    fields: SchemaField[],
    ancestors: string[]
  ): { field: SchemaField; ancestors: string[] } | null => {
    for (const f of fields) {
      if (f.id === fieldId) return { field: f, ancestors };
      if (f.children && f.children.length > 0) {
        const hit = findWithAncestors(f.children, [...ancestors, f.name.trim()]);
        if (hit) return hit;
      }
    }
    return null;
  };

  const found = findWithAncestors(schema.fields, []);
  if (!found) return null;

  const { field, ancestors } = found;
  const overlapsFullAncestors =
    ancestors.length > 0 &&
    rawSegments.length >= ancestors.length &&
    ancestors.every((a, i) => a.toLowerCase() === rawSegments[i].toLowerCase());

  const targetSegments = overlapsFullAncestors
    ? rawSegments
    : [...ancestors, ...rawSegments];
  if (targetSegments.length === 0) return null;

  const removeFieldById = (fields: SchemaField[]): SchemaField[] =>
    fields
      .filter((f) => f.id !== fieldId)
      .map((f) =>
        f.children ? { ...f, children: removeFieldById(f.children) } : f
      );

  const schemaWithoutTarget: ProcessSchema = {
    ...schema,
    fields: removeFieldById(schema.fields),
  };

  const leafSeg = targetSegments[targetSegments.length - 1];
  const oldFriendly = (field.friendlyName || '').trim();
  const nextFriendly =
    oldFriendly && oldFriendly !== rawDottedName.trim()
      ? oldFriendly
      : humanizeVariableName(leafSeg);

  const nextSchema = addVariableToSchema(schemaWithoutTarget, targetSegments.join('.'), {
    friendlyName: nextFriendly,
    type: field.type,
    itemType: field.itemType,
    sourceKind: field.sourceKind,
    sourceRef: field.sourceRef,
    dbColumn: field.dbColumn,
    enumValues: field.enumValues,
    required: field.required,
    description: field.description,
    defaultValue: field.defaultValue,
    inferred: false,
    generatedOutput: field.generatedOutput,
    children: field.children,
  });

  // Resolve canonical path after case-insensitive merges
  const resolveCanonicalPath = (
    fields: SchemaField[],
    segs: string[],
    acc: string[]
  ): string => {
    if (segs.length === 0) return acc.join('.');
    const [head, ...rest] = segs;
    const match =
      fields.find((f) => f.name.trim() === head) ||
      fields.find((f) => f.name.trim().toLowerCase() === head.toLowerCase());
    if (!match) return [...acc, ...segs].join('.');
    return resolveCanonicalPath(match.children || [], rest, [...acc, match.name.trim()]);
  };

  return {
    schema: nextSchema,
    expandedPath: resolveCanonicalPath(nextSchema.fields, targetSegments, []),
  };
}

export function isGeneratedOutputObject(field: SchemaField): boolean {
  return Boolean(
    field.generatedOutput || (field.sourceKind === 'dmnOutput' && field.type === 'object')
  );
}

function camundaTypeToSchemaType(
  typeRef: CamundaTypeRef,
  allowedValues?: string[]
): SchemaFieldType {
  if (allowedValues && allowedValues.length > 0) return 'enum';
  switch (typeRef) {
    case 'integer':
    case 'long':
      return 'integer';
    case 'double':
      return 'double';
    case 'boolean':
      return 'boolean';
    case 'date':
      return 'date';
    default:
      return 'string';
  }
}

export function toLinkedOutputIdentifier(
  decisionKey: string,
  siblingTopNames: string[],
  fallback = 'decisionResult'
): string {
  let clean = (decisionKey || fallback).trim().replace(/[^a-zA-Z0-9_]/g, '_');
  if (!clean) clean = fallback;
  if (!/^[a-zA-Z_]/.test(clean)) clean = `_${clean}`;
  const used = new Set(siblingTopNames.map((n) => n.trim()).filter(Boolean));
  if (!used.has(clean)) return clean;
  let n = 2;
  while (used.has(`${clean}_${n}`)) n++;
  return `${clean}_${n}`;
}

function findFieldByPathInFields(
  fields: SchemaField[],
  path: string
): SchemaField | undefined {
  const parts = path.split('.').map((p) => p.trim()).filter(Boolean);
  let cur: SchemaField[] = fields;
  let found: SchemaField | undefined;
  for (const part of parts) {
    found = cur.find((f) => f.name === part);
    if (!found) return undefined;
    cur = found.children || [];
  }
  return found;
}

/**
 * Ensures a DMN Decision Table or Expression has a corresponding output representation
 * in ProcessSchema:
 * - Any DMN (Decision Table or literalExpression) with 1 output produces a scalar field
 *   (unless bound to an existing custom variable).
 * - Multi-output decisions (> 1 output) produce an Output Object container whose ID is linked to decisionKey.
 */
export function syncDecisionOutputObject(
  schema: ProcessSchema,
  decision: DmnDecisionTable
): { schema: ProcessSchema; decision: DmnDecisionTable } {
  const isSingleOutputDecision = decision.outputs.length <= 1;

  if (isSingleOutputDecision) {
    const out = decision.outputs[0];
    const existingGenIdx = schema.fields.findIndex(
      (f) => f.sourceKind === 'dmnOutput' && f.sourceRef === decision.id && isGeneratedOutputObject(f)
    );
    const existingGen = existingGenIdx >= 0 ? schema.fields[existingGenIdx] : undefined;

    const isCollectList =
      decision.decisionKind !== 'literalExpression' &&
      ((decision.hitPolicy === 'COLLECT' && (!decision.aggregation || decision.aggregation === 'NONE')) ||
        decision.hitPolicy === 'RULE ORDER');
    const nextMapDecisionResult: CamundaMapDecisionResult =
      decision.mapDecisionResult && decision.mapDecisionResult !== 'singleResult'
        ? decision.mapDecisionResult
        : isCollectList
        ? 'collectEntries'
        : 'singleEntry';

    // If the user explicitly bound this DMN's single output to a custom / nested variable
    // (e.g. "applicant.creditScore" or an existing non-generated field), keep it intact!
    if (out?.schemaPath) {
      const boundField = findFieldByPathInFields(schema.fields, out.schemaPath);
      const isLegacyGeneratedChild = Boolean(
        existingGen?.type === 'object' &&
          out.schemaPath.startsWith(`${existingGen.name}.`) &&
          boundField?.sourceKind === 'dmnOutput' &&
          boundField?.sourceRef === decision.id
      );
      if (
        boundField &&
        !isLegacyGeneratedChild &&
        (!boundField.generatedOutput || boundField.sourceRef !== decision.id)
      ) {
        const nextFields =
          existingGenIdx >= 0
            ? schema.fields.filter((_, i) => i !== existingGenIdx)
            : schema.fields;
        const leaf = out.schemaPath.split('.').pop() || out.schemaPath;
        return {
          schema: nextFields === schema.fields ? schema : { ...schema, fields: nextFields },
          decision: {
            ...decision,
            resultVariable: out.schemaPath,
            mapDecisionResult: nextMapDecisionResult,
            outputs: decision.outputs.map((o, i) =>
              i === 0 ? { ...o, name: o.name || leaf } : o
            ),
          },
        };
      }
    }

    const siblingTopNames = schema.fields
      .filter((f) => f.id !== existingGen?.id)
      .map((f) => f.name);

    const fallbackPrefix =
      decision.decisionKind === 'literalExpression' ? 'expressionResult' : 'decisionResult';
    const preferredInitialName =
      (out?.schemaPath && !out.schemaPath.includes('.') ? out.schemaPath : '') ||
      (out?.name && out.name !== 'result' ? out.name : '') ||
      (decision.name
        ? generateMeaningfulId(decision.name, siblingTopNames, fallbackPrefix)
        : '') ||
      decision.decisionKey?.trim() ||
      fallbackPrefix;
    const varName =
      existingGen && existingGen.type !== 'object'
        ? existingGen.name
        : toLinkedOutputIdentifier(
            preferredInitialName,
            siblingTopNames,
            fallbackPrefix
          );

    const existingLeaf =
      existingGen?.type === 'object'
        ? existingGen.children?.find(
            (c) =>
              c.id === `fld_out_${out?.id}` ||
              (out?.schemaPath && `${existingGen.name}.${c.name}` === out.schemaPath) ||
              c.name === out?.name
          ) || existingGen.children?.[0]
        : existingGen;
    const resolvedType: SchemaFieldType =
      existingLeaf?.type === 'enum' || (out?.allowedValues && out.allowedValues.length > 0)
        ? 'enum'
        : existingLeaf?.type && existingLeaf.type !== 'object'
        ? existingLeaf.type
        : camundaTypeToSchemaType(out?.typeRef || 'string', out?.allowedValues);

    const existingLeafFriendly = existingLeaf?.friendlyName?.trim() || '';
    const existingLeafIsGeneric =
      !existingLeafFriendly ||
      existingLeafFriendly === existingLeaf?.name ||
      /^Output\s*\d+$/i.test(existingLeafFriendly) ||
      existingLeafFriendly === 'Result';
    const existingGenFriendly = existingGen?.friendlyName?.trim() || '';
    const existingScalarFriendly =
      (!existingLeafIsGeneric ? existingLeafFriendly : '') || existingGenFriendly || '';
    const explicitOutLabel =
      out?.label &&
      out.label.trim() &&
      out.label.trim() !== varName &&
      out.label.trim() !== 'Result' &&
      !/^Output\s*\d+$/i.test(out.label.trim())
        ? out.label.trim()
        : '';
    const resolvedFriendlyName =
      existingScalarFriendly || explicitOutLabel || decision.name || '';

    const nextScalarField: SchemaField = {
      id: existingGen?.id || `fld_out_${decision.id}`,
      name: varName,
      friendlyName: resolvedFriendlyName,
      type: resolvedType,
      sourceKind: 'dmnOutput',
      sourceRef: decision.id,
      generatedOutput: true,
      required: existingLeaf?.required ?? false,
      enumValues:
        resolvedType === 'enum'
          ? out?.allowedValues || existingLeaf?.enumValues || ['OPTION_A', 'OPTION_B']
          : undefined,
      defaultValue: existingLeaf?.defaultValue,
      description:
        existingLeaf?.description ||
        existingGen?.description ||
        `Single result returned by ${
          decision.decisionKind === 'literalExpression' ? 'Expression' : 'DMN'
        } "${decision.name}"`,
    };

    const nextFields =
      existingGenIdx >= 0
        ? schema.fields.map((f, i) => (i === existingGenIdx ? nextScalarField : f))
        : [...schema.fields, nextScalarField];

    const updatedOutputs = decision.outputs.map((o, idx) =>
      idx === 0
        ? {
            ...o,
            name: varName,
            label:
              resolvedFriendlyName ||
              (o.label && o.label.trim() !== 'Result' && !/^Output\s*\d+$/i.test(o.label.trim())
                ? o.label.trim()
                : '') ||
              varName,
            schemaPath: varName,
            allowedValues: nextScalarField.enumValues,
          }
        : o
    );

    return {
      schema: { ...schema, fields: nextFields },
      decision: {
        ...decision,
        resultVariable: varName,
        mapDecisionResult: nextMapDecisionResult,
        outputs: updatedOutputs,
      },
    };
  }

  const existingIdx = schema.fields.findIndex(
    (f) => f.sourceKind === 'dmnOutput' && f.sourceRef === decision.id && isGeneratedOutputObject(f)
  );

  const existingField = existingIdx >= 0 ? schema.fields[existingIdx] : undefined;
  const existingObj = existingField?.type === 'object' ? existingField : undefined;
  const siblingTopNames = schema.fields
    .filter((f) => f.id !== existingField?.id)
    .map((f) => f.name);

  const objectName = decision.decisionKey?.trim()
    ? toLinkedOutputIdentifier(
        decision.decisionKey,
        siblingTopNames,
        decision.name ? generateMeaningfulId(decision.name, siblingTopNames, 'decisionOutput') : 'decisionOutput'
      )
    : existingObj?.name ||
      toLinkedOutputIdentifier(
        decision.decisionKey,
        siblingTopNames,
        decision.name ? generateMeaningfulId(decision.name, siblingTopNames, 'decisionOutput') : 'decisionOutput'
      );

  const existingChildren =
    existingObj?.children || (existingField && existingField.type !== 'object' ? [existingField] : []);
  const nextChildren: SchemaField[] = [];
  const updatedOutputs = decision.outputs.map((out, idx) => {
    const boundExistingField = out.schemaPath
      ? findFieldByPathInFields(schema.fields, out.schemaPath)
      : undefined;
    const isCustomExternalBinding = Boolean(
      boundExistingField &&
        !boundExistingField.generatedOutput &&
        boundExistingField.sourceRef !== decision.id
    );

    const rawOutName =
      (out.name && out.name.trim()) ||
      (out.schemaPath ? out.schemaPath.split('.').pop() || '' : '');
    const childKey =
      !isCustomExternalBinding && (!rawOutName || rawOutName === objectName)
        ? `output${idx + 1}`
        : rawOutName || `output${idx + 1}`;
    const targetPath = isCustomExternalBinding
      ? out.schemaPath
      : `${objectName}.${childKey}`;
    const matchChild = existingChildren.find(
      (c) =>
        c.name === childKey ||
        c.id === `fld_out_${out.id}` ||
        (idx === 0 && c.id === `fld_out_${decision.id}`)
    );

    const resolvedType: SchemaFieldType = isCustomExternalBinding && boundExistingField
      ? boundExistingField.type
      : matchChild?.type === 'enum' || (out.allowedValues && out.allowedValues.length > 0)
      ? 'enum'
      : matchChild?.type && matchChild.type !== 'object'
      ? matchChild.type
      : camundaTypeToSchemaType(out.typeRef, out.allowedValues);

    const fallbackOutLabel =
      out.label && out.label.trim() && out.label.trim() !== childKey
        ? out.label.trim()
        : '';

    if (!isCustomExternalBinding) {
      const childField: SchemaField = {
        id: matchChild?.id === `fld_out_${decision.id}` ? `fld_out_${out.id}` : matchChild?.id || `fld_out_${out.id}`,
        name: childKey,
        friendlyName:
          matchChild?.friendlyName !== undefined ? matchChild.friendlyName : fallbackOutLabel,
        type: resolvedType,
        sourceKind: 'dmnOutput',
        sourceRef: decision.id,
        required: matchChild?.required ?? false,
        enumValues:
          resolvedType === 'enum'
            ? out.allowedValues || matchChild?.enumValues || ['OPTION_A', 'OPTION_B']
            : undefined,
        defaultValue: matchChild?.defaultValue,
        description: matchChild?.description,
      };

      nextChildren.push(childField);
    }

    return {
      ...out,
      name: childKey,
      label: out.label || boundExistingField?.friendlyName || childKey,
      schemaPath: targetPath,
      allowedValues:
        resolvedType === 'enum'
          ? boundExistingField?.enumValues || out.allowedValues || matchChild?.enumValues || ['OPTION_A', 'OPTION_B']
          : undefined,
    };
  });

  const nextObj: SchemaField = {
    id: existingField?.id || `fld_out_${decision.id}`,
    name: objectName,
    friendlyName:
      decision.name ||
      existingObj?.friendlyName ||
      existingField?.friendlyName ||
      '',
    type: 'object',
    sourceKind: 'dmnOutput',
    sourceRef: decision.id,
    generatedOutput: true,
    required: false,
    description:
      existingObj?.description ||
      `Auto-generated outputs from ${decision.decisionKind === 'literalExpression' ? 'Expression' : 'DMN'} "${decision.name}"`,
    children: nextChildren,
  };

  const nextFields =
    existingIdx >= 0
      ? schema.fields.map((f, i) => (i === existingIdx ? nextObj : f))
      : [...schema.fields, nextObj];

  const nextMapDecisionResult: CamundaMapDecisionResult =
    !decision.mapDecisionResult || decision.mapDecisionResult === 'singleEntry'
      ? 'singleResult'
      : decision.mapDecisionResult;

  return {
    schema: { ...schema, fields: nextFields },
    decision: {
      ...decision,
      resultVariable:
        !decision.resultVariable ||
        decision.resultVariable === existingField?.name ||
        decision.resultVariable === 'result' ||
        decision.resultVariable === 'output1'
          ? objectName
          : decision.resultVariable,
      mapDecisionResult: nextMapDecisionResult,
      outputs: updatedOutputs,
    },
  };
}

export function removeDecisionOutputObject(
  schema: ProcessSchema,
  decisionId: string
): ProcessSchema {
  return {
    ...schema,
    fields: schema.fields.filter(
      (f) => !(f.sourceKind === 'dmnOutput' && f.sourceRef === decisionId && isGeneratedOutputObject(f))
    ),
  };
}

function stringArraysEqual(a?: string[], b?: string[]): boolean {
  if (!a && !b) return true;
  if (!a || !b || a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    if (a[i] !== b[i]) return false;
  }
  return true;
}

/**
 * Keeps bound DMN input/output column types, allowed enum values, labels, and DB-backed
 * Knowledge Source names continuously aligned with their canonical Schema & Database definitions.
 */
export function syncDmnColumnsWithSchema(
  dmnModel: DmnModel,
  schema: ProcessSchema,
  databaseSources: DatabaseSource[]
): DmnModel {
  const decisionNamesById = Object.fromEntries(
    dmnModel.decisions.map((d) => [d.id, d.name])
  );
  const flatVars = flattenSchemaVariables(schema, databaseSources, decisionNamesById);
  const varByPath = new Map(flatVars.map((v) => [v.path, v]));
  const dbById = new Map(databaseSources.map((db) => [db.id, db]));

  let decisionsChanged = false;
  const nextDecisions = dmnModel.decisions.map((dec) => {
    let inputsChanged = false;
    const nextInputs = dec.inputs.map((inp) => {
      if (inp.inputMode === 'expression' || !inp.schemaPath) return inp;
      const boundVar = varByPath.get(inp.schemaPath);
      if (!boundVar) return inp;
      const nextTypeRef = boundVar.camundaType;
      const nextLabel = boundVar.friendlyName?.trim() || inp.label;
      if (inp.typeRef === nextTypeRef && inp.label === nextLabel) {
        return inp;
      }
      inputsChanged = true;
      return {
        ...inp,
        typeRef: nextTypeRef,
        label: nextLabel,
      };
    });

    let outputsChanged = false;
    const nextOutputs = dec.outputs.map((out) => {
      if (!out.schemaPath) return out;
      const boundVar = varByPath.get(out.schemaPath);
      if (!boundVar) return out;
      const nextTypeRef = boundVar.camundaType;
      const nextAllowed = boundVar.type === 'enum' ? boundVar.enumValues : undefined;
      const nextLabel = boundVar.friendlyName?.trim() || out.label;
      if (
        out.typeRef === nextTypeRef &&
        out.label === nextLabel &&
        stringArraysEqual(out.allowedValues, nextAllowed)
      ) {
        return out;
      }
      outputsChanged = true;
      return {
        ...out,
        typeRef: nextTypeRef,
        label: nextLabel,
        allowedValues: nextAllowed,
      };
    });

    let rulesChanged = false;
    const boolInIds = nextInputs
      .filter((inp) => inp.typeRef === 'boolean')
      .map((inp) => inp.id);
    const boolOutIds = nextOutputs
      .filter((out) => out.typeRef === 'boolean')
      .map((out) => out.id);

    const nextRules =
      boolInIds.length > 0 || boolOutIds.length > 0
        ? dec.rules.map((r) => {
            let nextIn = r.inputEntries;
            let inDirty = false;
            for (const colId of boolInIds) {
              const cur = r.inputEntries[colId] ?? '';
              const norm = normalizeDmnBooleanCell(cur, 'boolean');
              if (norm !== cur) {
                if (!inDirty) {
                  nextIn = { ...r.inputEntries };
                  inDirty = true;
                }
                nextIn[colId] = norm;
              }
            }

            let nextOut = r.outputEntries;
            let outDirty = false;
            for (const colId of boolOutIds) {
              const cur = r.outputEntries[colId] ?? '';
              const norm = normalizeDmnBooleanCell(cur, 'boolean');
              if (norm !== cur) {
                if (!outDirty) {
                  nextOut = { ...r.outputEntries };
                  outDirty = true;
                }
                nextOut[colId] = norm;
              }
            }

            if (!inDirty && !outDirty) return r;
            rulesChanged = true;
            return {
              ...r,
              inputEntries: nextIn,
              outputEntries: nextOut,
            };
          })
        : dec.rules;

    if (!inputsChanged && !outputsChanged && !rulesChanged) return dec;
    decisionsChanged = true;
    return {
      ...dec,
      inputs: inputsChanged ? nextInputs : dec.inputs,
      outputs: outputsChanged ? nextOutputs : dec.outputs,
      rules: rulesChanged ? nextRules : dec.rules,
    };
  });

  let ksChanged = false;
  const nextKnowledgeSources = dmnModel.knowledgeSources.map((ks) => {
    if (ks.sourceType !== 'database' || !ks.databaseSourceId) return ks;
    const db = dbById.get(ks.databaseSourceId);
    if (!db || !db.name.trim() || ks.name === db.name) return ks;
    ksChanged = true;
    return {
      ...ks,
      name: db.name,
    };
  });

  if (!decisionsChanged && !ksChanged) return dmnModel;
  return {
    ...dmnModel,
    decisions: decisionsChanged ? nextDecisions : dmnModel.decisions,
    knowledgeSources: ksChanged ? nextKnowledgeSources : dmnModel.knowledgeSources,
  };
}


