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

export const MAX_BPMN_ID_LENGTH = 64;

function toPascalCaseWords(text: string): string {
  const trimmed = text.trim();
  if (!trimmed) return '';
  const words = trimmed
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .split(/[^a-zA-Z0-9]+/)
    .filter(Boolean);
  return words.map((w) => w.charAt(0).toUpperCase() + w.slice(1)).join('');
}

function randomShortCode(length = 4): string {
  const chars = 'abcdefghjkmnpqrstuvwxyz23456789';
  let out = '';
  for (let i = 0; i < length; i++) {
    out += chars.charAt(Math.floor(Math.random() * chars.length));
  }
  return out;
}

/**
 * Generates a prefixed Camunda element ID (e.g. Task_VerifyCreditScore, StartEvent_ApplicationReceived).
 */
export function generatePrefixedId(
  typePrefix: string,
  name: string,
  existingIds?: Iterable<string>,
  maxLength = MAX_BPMN_ID_LENGTH
): string {
  const trimmed = name.trim();
  if (!trimmed) return '';

  const pascalBody = toPascalCaseWords(trimmed) || 'Item';
  let base = `${typePrefix}_${pascalBody}`;
  if (base.length > maxLength) {
    base = base.slice(0, maxLength);
  }

  if (!existingIds) return base;

  const taken = new Set(Array.from(existingIds).filter(Boolean));
  if (!taken.has(base)) return base;

  let suffix = 2;
  while (true) {
    const suffixStr = `_${suffix}`;
    const trimmedBase =
      base.length + suffixStr.length > maxLength
        ? base.slice(0, Math.max(1, maxLength - suffixStr.length))
        : base;
    const candidate = `${trimmedBase}${suffixStr}`;
    if (!taken.has(candidate)) return candidate;
    suffix += 1;
  }
}

/**
 * Generates a unique Sequence Flow ID combining `Flow_` + upstream object name + flow label,
 * capped at `maxLength` (64 chars by default) and appending a short random code if not unique.
 */
export function generateSequenceFlowId(options: {
  flowLabel?: string;
  upstreamName?: string;
  upstreamElementId?: string;
  existingIds?: Iterable<string>;
  maxLength?: number;
}): string {
  const maxLength = options.maxLength ?? MAX_BPMN_ID_LENGTH;

  const rawUpstreamName = (options.upstreamName || '').trim();
  const strippedUpstreamId = (options.upstreamElementId || '')
    .trim()
    .replace(
      /^(StartEvent|EndEvent|IntermediateEvent|Event|Gateway|Activity|SubProcess|Task|DataObjectReference|DataStoreReference)_/i,
      ''
    );

  const upstreamPart = toPascalCaseWords(rawUpstreamName || strippedUpstreamId);
  const labelPart = toPascalCaseWords(options.flowLabel || '');

  let base: string;
  if (upstreamPart && labelPart) {
    const maxTotal = maxLength;
    const prefix = 'Flow_';
    const cappedLabel =
      labelPart.length > 24 && prefix.length + upstreamPart.length + 1 + labelPart.length > maxTotal
        ? labelPart.slice(0, 24)
        : labelPart;
    const maxUpstreamLen = Math.max(6, maxTotal - prefix.length - 1 - cappedLabel.length);
    const cappedUpstream =
      upstreamPart.length > maxUpstreamLen
        ? upstreamPart.slice(0, maxUpstreamLen)
        : upstreamPart;
    base = `${prefix}${cappedUpstream}_${cappedLabel}`;
    if (base.length > maxTotal) {
      base = base.slice(0, maxTotal);
    }
  } else if (upstreamPart) {
    base = `Flow_${upstreamPart}`.slice(0, maxLength);
  } else if (labelPart) {
    base = `Flow_${labelPart}`.slice(0, maxLength);
  } else {
    base = 'Flow';
  }

  const taken = new Set(Array.from(options.existingIds || []).filter(Boolean));
  if (base !== 'Flow' && !taken.has(base)) {
    return base;
  }

  for (let attempt = 0; attempt < 100; attempt++) {
    const code = `_${randomShortCode(4)}`;
    const trimmedBase =
      base.length + code.length > maxLength
        ? base.slice(0, Math.max(4, maxLength - code.length))
        : base;
    const candidate = `${trimmedBase}${code}`;
    if (!taken.has(candidate)) {
      return candidate;
    }
  }

  return `Flow_${Date.now().toString(36)}`.slice(0, maxLength);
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
