import { BpmnNodeType } from '../types/model';

export function getBpmnNodeIdPrefix(type: BpmnNodeType): string {
  switch (type) {
    case 'startEvent':
      return 'StartEvent';
    case 'intermediateCatchEvent':
    case 'intermediateThrowEvent':
    case 'boundaryEvent':
      return 'Event';
    case 'endEvent':
      return 'EndEvent';
    case 'exclusiveGateway':
    case 'parallelGateway':
    case 'inclusiveGateway':
    case 'eventBasedGateway':
    case 'complexGateway':
      return 'Gateway';
    case 'subProcess':
    case 'callActivity':
      return 'Activity';
    case 'dataObjectReference':
      return 'DataObjectReference';
    case 'dataStoreReference':
      return 'DataStoreReference';
    case 'task':
    case 'userTask':
    case 'serviceTask':
    case 'scriptTask':
    case 'sendTask':
    case 'receiveTask':
    case 'manualTask':
    case 'businessRuleTask':
    case 'expressionTask':
      return 'Task';
  }
}

/**
 * Generates a prefixed Camunda element ID (e.g. Task_VerifyCreditScore, StartEvent_ApplicationReceived).
 */
export function generatePrefixedId(
  typePrefix: string,
  name: string,
  existingIds?: Iterable<string>
): string {
  const trimmed = name.trim();
  if (!trimmed) return '';

  const words = trimmed
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .split(/[^a-zA-Z0-9]+/)
    .filter(Boolean);

  const pascalBody =
    words.length === 0
      ? 'Item'
      : words.map((w) => w.charAt(0).toUpperCase() + w.slice(1)).join('');

  const base = `${typePrefix}_${pascalBody}`;

  if (!existingIds) return base;

  const taken = new Set(Array.from(existingIds).filter(Boolean));
  if (!taken.has(base)) return base;

  let suffix = 2;
  while (taken.has(`${base}_${suffix}`)) {
    suffix += 1;
  }
  return `${base}_${suffix}`;
}

/**
 * Generates valid camelCase identifiers from human-readable names (e.g. for schema variables).
 */
export function generateMeaningfulId(
  name: string,
  existingIds?: Iterable<string>,
  fallbackPrefix = 'element'
): string {
  const trimmed = name.trim();
  if (!trimmed) return '';

  const words = trimmed
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .split(/[^a-zA-Z0-9]+/)
    .filter(Boolean);

  let base =
    words.length === 0
      ? fallbackPrefix
      : words
          .map((w, idx) =>
            idx === 0
              ? w.charAt(0).toLowerCase() + w.slice(1)
              : w.charAt(0).toUpperCase() + w.slice(1)
          )
          .join('');

  if (/^[0-9]/.test(base)) {
    base = `${fallbackPrefix}_${base}`;
  }

  if (!existingIds) return base;

  const taken = new Set(Array.from(existingIds).filter(Boolean));
  if (!taken.has(base)) return base;

  let suffix = 2;
  while (taken.has(`${base}_${suffix}`)) {
    suffix += 1;
  }
  return `${base}_${suffix}`;
}

export function generateSnakeId(
  name: string,
  existingIds?: Iterable<string>,
  fallbackPrefix = 'table'
): string {
  const trimmed = name.trim();
  if (!trimmed) return '';

  const words = trimmed
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(Boolean);

  let base = words.length === 0 ? fallbackPrefix : words.join('_');
  if (/^[0-9]/.test(base)) {
    base = `${fallbackPrefix}_${base}`;
  }

  if (!existingIds) return base;

  const taken = new Set(Array.from(existingIds).filter(Boolean));
  if (!taken.has(base)) return base;

  let suffix = 2;
  while (taken.has(`${base}_${suffix}`)) {
    suffix += 1;
  }
  return `${base}_${suffix}`;
}
