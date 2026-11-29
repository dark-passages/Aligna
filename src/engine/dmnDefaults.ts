import {
  DmnDecisionKind,
  DmnDecisionTable,
  DmnDrdGraph,
  DmnInputColumn,
  DmnModel,
  DmnOutputColumn,
  DmnRuleRow,
} from '../types/model';
import { generatePrefixedId } from './idGenerator';

export function createEmptyInputColumn(index = 1): DmnInputColumn {
  return {
    id: `in_${Math.random().toString(36).slice(2, 7)}`,
    label: `Input ${index}`,
    schemaPath: '',
    typeRef: 'string',
    sourceKind: 'process',
    inputVariable: `input${index}`,
  };
}

export function createEmptyOutputColumn(index = 1): DmnOutputColumn {
  return {
    id: `out_${Math.random().toString(36).slice(2, 7)}`,
    label: `Output ${index}`,
    name: `output${index}`,
    schemaPath: '',
    typeRef: 'string',
  };
}

export function createEmptyRule(
  inputs: DmnInputColumn[],
  outputs: DmnOutputColumn[]
): DmnRuleRow {
  const inputEntries: Record<string, string> = {};
  const outputEntries: Record<string, string> = {};
  for (const c of inputs) inputEntries[c.id] = '';
  for (const c of outputs) outputEntries[c.id] = '';
  return {
    id: `rule_${Math.random().toString(36).slice(2, 8)}`,
    inputEntries,
    outputEntries,
    annotation: '',
  };
}

export function ensureDecisionMinimumStructure(
  decision: DmnDecisionTable
): DmnDecisionTable {
  if (decision.decisionKind === 'literalExpression') {
    const outputs =
      decision.outputs.length > 0 ? decision.outputs : [createEmptyOutputColumn(1)];
    return {
      ...decision,
      decisionKind: 'literalExpression',
      expressionLanguage: 'feel',
      expressionText: decision.expressionText ?? '',
      outputs,
    };
  }

  const hasInputs = decision.inputs.length > 0;
  const hasOutputs = decision.outputs.length > 0;
  const hasRules = decision.rules.length > 0;
  if (hasInputs && hasOutputs && hasRules) {
    return decision;
  }

  const inputs = hasInputs ? decision.inputs : [createEmptyInputColumn(1)];
  const outputs = hasOutputs ? decision.outputs : [createEmptyOutputColumn(1)];
  const rules = hasRules
    ? decision.rules.map((r) => ({
        ...r,
        inputEntries: {
          ...Object.fromEntries(inputs.map((c) => [c.id, r.inputEntries[c.id] ?? ''])),
        },
        outputEntries: {
          ...Object.fromEntries(outputs.map((c) => [c.id, r.outputEntries[c.id] ?? ''])),
        },
      }))
    : [createEmptyRule(inputs, outputs)];

  return {
    ...decision,
    decisionKind: decision.decisionKind || 'decisionTable',
    inputs,
    outputs,
    rules,
  };
}

export function ensureDmnDrds(dmnModel: DmnModel): {
  drds: DmnDrdGraph[];
  activeDrdId: string;
} {
  const drds: DmnDrdGraph[] =
    dmnModel.drds && dmnModel.drds.length > 0
      ? dmnModel.drds
      : [{ id: 'drd_main', name: dmnModel.name || 'Main DRD' }];
  const activeDrdId =
    dmnModel.activeDrdId && drds.some((g) => g.id === dmnModel.activeDrdId)
      ? dmnModel.activeDrdId
      : drds[0].id;
  return { drds, activeDrdId };
}

export function createDecisionItem(params: {
  existingDecisions: DmnDecisionTable[];
  kind: DmnDecisionKind;
  name?: string;
  decisionKey?: string;
  drdId?: string;
  x?: number;
  y?: number;
}): DmnDecisionTable {
  const idx = params.existingDecisions.length + 1;
  const isExpr = params.kind === 'literalExpression';
  const defaultName =
    params.name?.trim() || (isExpr ? `Expression ${idx}` : `Decision Table ${idx}`);
  const siblingKeys = params.existingDecisions.map((d) => d.decisionKey);
  const key =
    params.decisionKey?.trim() ||
    generatePrefixedId(isExpr ? 'Expression' : 'Decision', defaultName, siblingKeys);
  const id = `dec_${Math.random().toString(36).slice(2, 8)}`;

  const base: DmnDecisionTable = {
    id,
    decisionKey: key,
    name: defaultName,
    drdId: params.drdId,
    decisionKind: params.kind,
    expressionLanguage: isExpr ? 'feel' : undefined,
    expressionText: isExpr ? '' : undefined,
    hitPolicy: 'UNIQUE',
    mapDecisionResult: isExpr ? 'singleEntry' : 'singleResult',
    resultVariable: `${key}Result`,
    historyTimeToLive: 'P180D',
    inputs: isExpr ? [] : [createEmptyInputColumn(1)],
    outputs: [
      {
        ...createEmptyOutputColumn(1),
        name: isExpr ? 'result' : 'output1',
        label: isExpr ? 'Result' : 'Output 1',
      },
    ],
    rules: [],
    x: params.x ?? 180 + ((idx - 1) % 3) * 230,
    y: params.y ?? 120 + Math.floor((idx - 1) / 3) * 140,
  };

  return ensureDecisionMinimumStructure(base);
}
