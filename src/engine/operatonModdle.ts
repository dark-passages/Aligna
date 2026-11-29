import { BpmnModdle } from 'bpmn-moddle';
import { DmnModdle } from 'dmn-moddle';
import camundaBpmnDescriptor from 'camunda-bpmn-moddle/resources/camunda.json';
import camundaDmnDescriptor from 'camunda-dmn-moddle/resources/camunda.json';
import { EngineTargetProfile } from '../types/model';

/**
 * Clones official camunda moddle JSON descriptors and maps namespace/prefix
 * to Operaton (http://operaton.org/schema/1.0/bpmn & /dmn) for first-class
 * schema validation and round-trip compatibility with bpmn-js / dmn-js.
 */
function buildOperatonDescriptor(
  baseDescriptor: Record<string, any>,
  targetUri: string
): Record<string, any> {
  const cloned = JSON.parse(JSON.stringify(baseDescriptor)) as Record<string, any>;
  cloned.name = 'Operaton';
  cloned.prefix = 'operaton';
  cloned.uri = targetUri;

  const rewriteTypes = (obj: unknown) => {
    if (!obj || typeof obj !== 'object') return;
    if (Array.isArray(obj)) {
      obj.forEach(rewriteTypes);
      return;
    }
    const rec = obj as Record<string, unknown>;
    if (typeof rec.type === 'string' && rec.type.startsWith('camunda:')) {
      rec.type = `operaton:${rec.type.slice('camunda:'.length)}`;
    }
    if (Array.isArray(rec.extends)) {
      rec.extends = rec.extends.map((x) =>
        typeof x === 'string' && x.startsWith('camunda:')
          ? `operaton:${x.slice('camunda:'.length)}`
          : x
      );
    }
    Object.values(rec).forEach(rewriteTypes);
  };

  rewriteTypes(cloned.types);
  return cloned;
}

export const operatonBpmnDescriptor = buildOperatonDescriptor(
  camundaBpmnDescriptor,
  'http://operaton.org/schema/1.0/bpmn'
);

export const operatonDmnDescriptor = buildOperatonDescriptor(
  camundaDmnDescriptor,
  'http://operaton.org/schema/1.0/dmn'
);

export function createBpmnModdleInstance(profile: EngineTargetProfile = 'operaton') {
  if (profile === 'operaton') {
    return new BpmnModdle({
      operaton: operatonBpmnDescriptor,
      camunda: camundaBpmnDescriptor,
    });
  }
  return new BpmnModdle({
    camunda: camundaBpmnDescriptor,
    operaton: operatonBpmnDescriptor,
  });
}

export function createDmnModdleInstance(profile: EngineTargetProfile = 'operaton') {
  if (profile === 'operaton') {
    return new DmnModdle({
      operaton: operatonDmnDescriptor,
      camunda: camundaDmnDescriptor,
    });
  }
  return new DmnModdle({
    camunda: camundaDmnDescriptor,
    operaton: operatonDmnDescriptor,
  });
}

export async function validateBpmnXmlWithModdle(
  xml: string,
  profile: EngineTargetProfile = 'operaton'
): Promise<{ valid: boolean; warnings: string[] }> {
  try {
    const moddle = createBpmnModdleInstance(profile);
    const result = await moddle.fromXML(xml);
    const warnings = (result.warnings || []).map((w: any) =>
      w?.message ? String(w.message) : String(w)
    );
    return { valid: true, warnings };
  } catch (err) {
    return {
      valid: false,
      warnings: [err instanceof Error ? err.message : 'Invalid BPMN 2.0 XML'],
    };
  }
}

export async function validateDmnXmlWithModdle(
  xml: string,
  profile: EngineTargetProfile = 'operaton'
): Promise<{ valid: boolean; warnings: string[] }> {
  try {
    const moddle = createDmnModdleInstance(profile);
    const result = await moddle.fromXML(xml);
    const warnings = (result.warnings || []).map((w: any) =>
      w?.message ? String(w.message) : String(w)
    );
    return { valid: true, warnings };
  } catch (err) {
    return {
      valid: false,
      warnings: [err instanceof Error ? err.message : 'Invalid DMN 1.3 XML'],
    };
  }
}
