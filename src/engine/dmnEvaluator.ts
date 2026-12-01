import {
  DatabaseSource,
  DmnDecisionTable,
  DmnEvaluationResult,
  DmnModel,
  DmnRuleMatch,
  FlattenedSchemaVariable,
} from '../types/model';
import { evaluateUnaryTest, parseDmnOutputLiteral } from './juel';
import { getValueAtPath, setValueAtPath } from './schemaSync';

type FeelTokenType =
  | 'IDENT'
  | 'NUMBER'
  | 'STRING'
  | 'BOOLEAN'
  | 'NULL'
  | 'OP'
  | 'DOT'
  | 'COMMA'
  | 'COLON'
  | 'LPAREN'
  | 'RPAREN'
  | 'LBRACE'
  | 'RBRACE'
  | 'LBRACKET'
  | 'RBRACKET'
  | 'KW'
  | 'EOF';

interface FeelToken {
  type: FeelTokenType;
  value: string;
}

const FEEL_MULTI_WORD_FUNCS = [
  'string length',
  'upper case',
  'lower case',
  'starts with',
  'ends with',
  'substring before',
  'substring after',
  'list contains',
];

function tokenizeFeel(input: string): FeelToken[] {
  const tokens: FeelToken[] = [];
  let i = 0;

  while (i < input.length) {
    const ch = input[i];
    if (/\s/.test(ch)) {
      i++;
      continue;
    }
    if (input.slice(i, i + 2) === '//') {
      while (i < input.length && input[i] !== '\n') i++;
      continue;
    }

    const two = input.slice(i, i + 2);
    if (['!=', '>=', '<=', '==', '**'].includes(two)) {
      tokens.push({ type: 'OP', value: two === '==' ? '=' : two });
      i += 2;
      continue;
    }
    if ('=><+-*/'.includes(ch)) {
      tokens.push({ type: 'OP', value: ch });
      i++;
      continue;
    }
    if (ch === '.') {
      tokens.push({ type: 'DOT', value: '.' });
      i++;
      continue;
    }
    if (ch === ',') {
      tokens.push({ type: 'COMMA', value: ',' });
      i++;
      continue;
    }
    if (ch === ':') {
      tokens.push({ type: 'COLON', value: ':' });
      i++;
      continue;
    }
    if (ch === '(') {
      tokens.push({ type: 'LPAREN', value: '(' });
      i++;
      continue;
    }
    if (ch === ')') {
      tokens.push({ type: 'RPAREN', value: ')' });
      i++;
      continue;
    }
    if (ch === '{') {
      tokens.push({ type: 'LBRACE', value: '{' });
      i++;
      continue;
    }
    if (ch === '}') {
      tokens.push({ type: 'RBRACE', value: '}' });
      i++;
      continue;
    }
    if (ch === '[') {
      tokens.push({ type: 'LBRACKET', value: '[' });
      i++;
      continue;
    }
    if (ch === ']') {
      tokens.push({ type: 'RBRACKET', value: ']' });
      i++;
      continue;
    }
    if (ch === '"' || ch === "'") {
      const q = ch;
      i++;
      let str = '';
      while (i < input.length) {
        if (input[i] === '\\' && i + 1 < input.length) {
          str += input[i + 1];
          i += 2;
        } else if (input[i] === q) {
          i++;
          break;
        } else {
          str += input[i];
          i++;
        }
      }
      tokens.push({ type: 'STRING', value: str });
      continue;
    }
    if (/[0-9]/.test(ch)) {
      let num = '';
      let hasDot = false;
      while (i < input.length && (/[0-9]/.test(input[i]) || (input[i] === '.' && !hasDot && /[0-9]/.test(input[i + 1] || '')))) {
        if (input[i] === '.') hasDot = true;
        num += input[i];
        i++;
      }
      tokens.push({ type: 'NUMBER', value: num });
      continue;
    }
    if (/[a-zA-Z_$]/.test(ch)) {
      const rest = input.slice(i);
      const multiMatch = FEEL_MULTI_WORD_FUNCS.find((fn) =>
        new RegExp(`^${fn}\\s*\\(`, 'i').test(rest)
      );
      if (multiMatch) {
        tokens.push({ type: 'IDENT', value: multiMatch });
        i += multiMatch.length;
        continue;
      }
      let ident = '';
      while (i < input.length && /[a-zA-Z0-9_$]/.test(input[i])) {
        ident += input[i];
        i++;
      }
      const lower = ident.toLowerCase();
      if (lower === 'true' || lower === 'false') {
        tokens.push({ type: 'BOOLEAN', value: lower });
      } else if (lower === 'null') {
        tokens.push({ type: 'NULL', value: 'null' });
      } else if (['if', 'then', 'else', 'and', 'or', 'in'].includes(lower)) {
        tokens.push({ type: 'KW', value: lower });
      } else {
        tokens.push({ type: 'IDENT', value: ident });
      }
      continue;
    }
    throw new Error(`Unexpected character "${ch}" in FEEL expression.`);
  }

  tokens.push({ type: 'EOF', value: '' });
  return tokens;
}

export function evaluateFeelExpression(
  expr: string,
  context: Record<string, unknown>
): unknown {
  const trimmed = expr.trim();
  if (!trimmed) return undefined;
  const tokens = tokenizeFeel(trimmed);
  let pos = 0;
  const peek = () => tokens[pos] || { type: 'EOF' as const, value: '' };
  const consume = () => tokens[pos++];

  const evalExpr = (): unknown => {
    const tok = peek();
    if (tok.type === 'KW' && tok.value === 'if') {
      consume();
      const cond = evalOr();
      if (peek().type !== 'KW' || peek().value !== 'then') {
        throw new Error('Expected "then" in FEEL if expression');
      }
      consume();
      const thenBranch = evalExpr();
      if (peek().type !== 'KW' || peek().value !== 'else') {
        throw new Error('Expected "else" in FEEL if expression');
      }
      consume();
      const elseBranch = evalExpr();
      return Boolean(cond) ? thenBranch : elseBranch;
    }
    return evalOr();
  };

  const evalOr = (): unknown => {
    let left = evalAnd();
    while (peek().type === 'KW' && peek().value === 'or') {
      consume();
      const right = evalAnd();
      left = Boolean(left) || Boolean(right);
    }
    return left;
  };

  const evalAnd = (): unknown => {
    let left = evalComparison();
    while (peek().type === 'KW' && peek().value === 'and') {
      consume();
      const right = evalComparison();
      left = Boolean(left) && Boolean(right);
    }
    return left;
  };

  const evalComparison = (): unknown => {
    let left = evalAdd();
    while (
      peek().type === 'OP' &&
      ['=', '!=', '>', '>=', '<', '<='].includes(peek().value)
    ) {
      const op = consume().value;
      const right = evalAdd();
      if (op === '=') left = left === right;
      else if (op === '!=') left = left !== right;
      else if (op === '>') left = Number(left) > Number(right);
      else if (op === '>=') left = Number(left) >= Number(right);
      else if (op === '<') left = Number(left) < Number(right);
      else if (op === '<=') left = Number(left) <= Number(right);
    }
    return left;
  };

  const evalAdd = (): unknown => {
    let left = evalMul();
    while (peek().type === 'OP' && (peek().value === '+' || peek().value === '-')) {
      const op = consume().value;
      const right = evalMul();
      if (op === '+') {
        left =
          typeof left === 'string' || typeof right === 'string'
            ? `${left ?? ''}${right ?? ''}`
            : Number(left ?? 0) + Number(right ?? 0);
      } else {
        left = Number(left ?? 0) - Number(right ?? 0);
      }
    }
    return left;
  };

  const evalMul = (): unknown => {
    let left = evalUnary();
    while (peek().type === 'OP' && (peek().value === '*' || peek().value === '/')) {
      const op = consume().value;
      const right = evalUnary();
      if (op === '*') left = Number(left ?? 0) * Number(right ?? 0);
      else left = Number(right) === 0 ? 0 : Number(left ?? 0) / Number(right);
    }
    return left;
  };

  const evalUnary = (): unknown => {
    if (peek().type === 'OP' && peek().value === '-') {
      consume();
      return -Number(evalUnary());
    }
    return evalPrimary();
  };

  const callBuiltin = (fnName: string, args: unknown[]): unknown => {
    const key = fnName.toLowerCase();
    const flatNums = args.flat().map(Number).filter((n) => !Number.isNaN(n));
    switch (key) {
      case 'not':
        return !Boolean(args[0]);
      case 'abs':
        return Math.abs(Number(args[0] ?? 0));
      case 'floor':
        return Math.floor(Number(args[0] ?? 0));
      case 'ceiling':
        return Math.ceil(Number(args[0] ?? 0));
      case 'round': {
        const val = Number(args[0] ?? 0);
        const scale = Number(args[1] ?? 0);
        const factor = Math.pow(10, scale);
        return Math.round(val * factor) / factor;
      }
      case 'min':
        return flatNums.length ? Math.min(...flatNums) : 0;
      case 'max':
        return flatNums.length ? Math.max(...flatNums) : 0;
      case 'sum':
        return flatNums.reduce((a, b) => a + b, 0);
      case 'count':
        return Array.isArray(args[0]) ? args[0].length : args.length;
      case 'string length':
        return String(args[0] ?? '').length;
      case 'upper case':
        return String(args[0] ?? '').toUpperCase();
      case 'lower case':
        return String(args[0] ?? '').toLowerCase();
      case 'contains':
        return String(args[0] ?? '').includes(String(args[1] ?? ''));
      case 'starts with':
        return String(args[0] ?? '').startsWith(String(args[1] ?? ''));
      case 'ends with':
        return String(args[0] ?? '').endsWith(String(args[1] ?? ''));
      case 'string':
        return String(args[0] ?? '');
      case 'number':
        return Number(args[0] ?? 0);
      default:
        throw new Error(`Unsupported FEEL function "${fnName}"`);
    }
  };

  const evalPrimary = (): unknown => {
    const tok = peek();
    if (tok.type === 'LPAREN') {
      consume();
      const val = evalExpr();
      if (peek().type !== 'RPAREN') throw new Error('Expected ")"');
      consume();
      return val;
    }
    if (tok.type === 'LBRACKET') {
      consume();
      const items: unknown[] = [];
      while (peek().type !== 'RBRACKET' && peek().type !== 'EOF') {
        items.push(evalExpr());
        if (peek().type === 'COMMA') consume();
        else break;
      }
      if (peek().type !== 'RBRACKET') throw new Error('Expected "]"');
      consume();
      return items;
    }
    if (tok.type === 'LBRACE') {
      consume();
      const obj: Record<string, unknown> = {};
      while (peek().type !== 'RBRACE' && peek().type !== 'EOF') {
        const keyTok = consume();
        const key = keyTok.value;
        if (peek().type !== 'COLON') throw new Error(`Expected ":" after "${key}"`);
        consume();
        obj[key] = evalExpr();
        if (peek().type === 'COMMA') consume();
        else break;
      }
      if (peek().type !== 'RBRACE') throw new Error('Expected "}"');
      consume();
      return obj;
    }
    if (tok.type === 'STRING') {
      consume();
      return tok.value;
    }
    if (tok.type === 'NUMBER') {
      consume();
      return Number(tok.value);
    }
    if (tok.type === 'BOOLEAN') {
      consume();
      return tok.value === 'true';
    }
    if (tok.type === 'NULL') {
      consume();
      return null;
    }
    if (tok.type === 'IDENT') {
      const name = consume().value;
      if (peek().type === 'LPAREN') {
        consume();
        const args: unknown[] = [];
        while (peek().type !== 'RPAREN' && peek().type !== 'EOF') {
          args.push(evalExpr());
          if (peek().type === 'COMMA') consume();
          else break;
        }
        if (peek().type !== 'RPAREN') throw new Error(`Expected ")" after ${name}(`);
        consume();
        return callBuiltin(name, args);
      }
      let path = name;
      while (peek().type === 'DOT') {
        consume();
        if (peek().type !== 'IDENT') throw new Error(`Expected property after "${path}."`);
        path += '.' + consume().value;
      }
      return getValueAtPath(context, path);
    }
    throw new Error(`Unexpected token "${tok.value || 'end'}" in FEEL expression`);
  };

  const result = evalExpr();
  if (peek().type !== 'EOF') {
    throw new Error(`Unexpected trailing token "${peek().value}"`);
  }
  return result;
}

export interface TopologicalOrderResult {
  orderedDecisionIds: string[];
  hasCycle: boolean;
  cycleNodes: string[];
}

/**
 * Computes topological execution order of DMN tables so upstream requiredDecisions run first.
 */
export function sortDecisionsTopologically(dmnModel: DmnModel, targetDecisionId?: string): TopologicalOrderResult {
  const decisionIds = new Set(dmnModel.decisions.map((d) => d.id));
  const deps = new Map<string, Set<string>>();

  for (const d of dmnModel.decisions) {
    deps.set(d.id, new Set());
  }

  // From explicit DRD edges
  for (const edge of dmnModel.requirements) {
    if (edge.kind === 'requiredDecision' && decisionIds.has(edge.sourceId) && decisionIds.has(edge.targetDecisionId)) {
      deps.get(edge.targetDecisionId)?.add(edge.sourceId);
    }
  }

  // Also infer from DmnInputColumn.requiredDecisionId
  for (const d of dmnModel.decisions) {
    for (const inp of d.inputs) {
      if (inp.requiredDecisionId && decisionIds.has(inp.requiredDecisionId)) {
        deps.get(d.id)?.add(inp.requiredDecisionId);
      }
    }
  }

  const visited = new Map<string, 'visiting' | 'visited'>();
  const ordered: string[] = [];
  const cycleNodes: string[] = [];
  let hasCycle = false;

  const visit = (id: string) => {
    const state = visited.get(id);
    if (state === 'visiting') {
      hasCycle = true;
      cycleNodes.push(id);
      return;
    }
    if (state === 'visited') return;

    visited.set(id, 'visiting');
    for (const depId of deps.get(id) || []) {
      visit(depId);
    }
    visited.set(id, 'visited');
    ordered.push(id);
  };

  if (targetDecisionId && decisionIds.has(targetDecisionId)) {
    visit(targetDecisionId);
  } else {
    for (const d of dmnModel.decisions) {
      visit(d.id);
    }
  }

  return { orderedDecisionIds: ordered, hasCycle, cycleNodes };
}

const getDmnInputKey = (col: DmnDecisionTable['inputs'][number]): string =>
  col.inputMode === 'expression'
    ? col.inputExpression?.trim() || col.inputVariable || col.label || col.id
    : col.schemaPath || col.inputVariable || col.id;

export function evaluateSingleDecision(
  decision: DmnDecisionTable,
  contextVars: Record<string, unknown>
): DmnEvaluationResult {
  const errors: string[] = [];
  const resolvedInputs: Record<string, unknown> = {};

  for (const col of decision.inputs) {
    const key = getDmnInputKey(col);
    if (col.inputMode === 'expression') {
      const expr = (col.inputExpression || '').trim();
      if (!expr) {
        errors.push(
          `Input expression for "${col.label || col.inputVariable || col.id}" is empty.`
        );
        resolvedInputs[key] = undefined;
      } else {
        try {
          const evalScope = structuredClone(contextVars) as Record<string, unknown>;
          if (col.inputVariable && !(col.inputVariable in evalScope)) {
            const fallbackVal = getValueAtPath(contextVars, col.schemaPath);
            if (fallbackVal !== undefined) {
              evalScope[col.inputVariable] = fallbackVal;
            }
          }
          resolvedInputs[key] = evaluateFeelExpression(expr, evalScope);
        } catch (err) {
          errors.push(
            `Input expression "${expr}" failed: ${
              err instanceof Error ? err.message : 'Invalid FEEL syntax'
            }`
          );
          resolvedInputs[key] = undefined;
        }
      }
      continue;
    }

    let val = getValueAtPath(contextVars, col.schemaPath);
    if (val === undefined && col.inputVariable) {
      val = getValueAtPath(contextVars, col.inputVariable);
    }
    resolvedInputs[key] = val;
  }

  if (decision.decisionKind === 'literalExpression') {
    const evalScope = structuredClone(contextVars);
    for (const col of decision.inputs) {
      const key = getDmnInputKey(col);
      if (col.inputVariable && (!(col.inputVariable in evalScope) || col.inputMode === 'expression')) {
        evalScope[col.inputVariable] = resolvedInputs[key];
      }
    }

    let finalOutput: Record<string, unknown> | unknown[] | unknown = {};
    try {
      const evaluated = evaluateFeelExpression(decision.expressionText || '', evalScope);
      if (
        evaluated &&
        typeof evaluated === 'object' &&
        !Array.isArray(evaluated)
      ) {
        finalOutput = evaluated as Record<string, unknown>;
      } else if (decision.outputs.length >= 1) {
        const outKey = decision.outputs[0].name || decision.outputs[0].schemaPath || 'result';
        finalOutput = { [outKey]: evaluated };
      } else {
        finalOutput = evaluated;
      }
    } catch (err) {
      errors.push(err instanceof Error ? err.message : 'Invalid FEEL expression');
    }

    return {
      decisionId: decision.id,
      decisionKey: decision.decisionKey,
      decisionName: decision.name,
      hitPolicy: decision.hitPolicy,
      resolvedInputs,
      matchedRules: [],
      finalOutput,
      errors,
    };
  }

  const matchedRules: DmnRuleMatch[] = [];

  decision.rules.forEach((rule, idx) => {
    const allMatch = decision.inputs.every((col) => {
      const expr = rule.inputEntries[col.id] ?? '-';
      const inputVal = resolvedInputs[getDmnInputKey(col)];
      return evaluateUnaryTest(expr, inputVal, col.typeRef);
    });

    if (allMatch) {
      const outputs: Record<string, unknown> = {};
      for (const outCol of decision.outputs) {
        const rawOut = rule.outputEntries[outCol.id] ?? '';
        outputs[outCol.name || outCol.schemaPath] = parseDmnOutputLiteral(rawOut, outCol.typeRef);
      }
      matchedRules.push({
        ruleId: rule.id,
        ruleIndex: idx + 1,
        outputs,
        annotation: rule.annotation,
      });
    }
  });

  if (decision.hitPolicy === 'UNIQUE' && matchedRules.length > 1) {
    errors.push(
      `Hit Policy UNIQUE violated: ${matchedRules.length} rules matched (${matchedRules.map((m) => `#${m.ruleIndex}`).join(', ')}).`
    );
  }

  if (decision.hitPolicy === 'ANY' && matchedRules.length > 1) {
    const firstJson = JSON.stringify(matchedRules[0].outputs);
    const allIdentical = matchedRules.every((m) => JSON.stringify(m.outputs) === firstJson);
    if (!allIdentical) {
      errors.push('Hit Policy ANY violated: multiple matching rules produced different outputs.');
    }
  }

  let finalOutput: Record<string, unknown> | unknown[] | unknown = {};

  if (matchedRules.length > 0) {
    if (decision.hitPolicy === 'COLLECT') {
      if (decision.aggregation && decision.aggregation !== 'NONE' && decision.outputs.length === 1) {
        const outKey = decision.outputs[0].name || decision.outputs[0].schemaPath;
        const vals = matchedRules.map((m) => Number(m.outputs[outKey])).filter((n) => !Number.isNaN(n));
        if (decision.aggregation === 'SUM') {
          finalOutput = { [outKey]: vals.reduce((a, b) => a + b, 0) };
        } else if (decision.aggregation === 'COUNT') {
          finalOutput = { [outKey]: matchedRules.length };
        } else if (decision.aggregation === 'MIN') {
          finalOutput = { [outKey]: vals.length ? Math.min(...vals) : 0 };
        } else if (decision.aggregation === 'MAX') {
          finalOutput = { [outKey]: vals.length ? Math.max(...vals) : 0 };
        }
      } else {
        finalOutput = matchedRules.map((m) => m.outputs);
      }
    } else if (decision.hitPolicy === 'RULE ORDER') {
      finalOutput = matchedRules.map((m) => m.outputs);
    } else {
      // UNIQUE, FIRST, PRIORITY, ANY
      finalOutput = matchedRules[0].outputs;
    }
  }

  return {
    decisionId: decision.id,
    decisionKey: decision.decisionKey,
    decisionName: decision.name,
    hitPolicy: decision.hitPolicy,
    resolvedInputs,
    matchedRules,
    finalOutput,
    errors,
  };
}

/**
 * Evaluates a DMN decision and all upstream requiredDecisions in topological DRD order,
 * hydrating DatabaseSource sample records into the evaluation scope.
 */
export function evaluateDrdChain(
  dmnModel: DmnModel,
  targetDecisionKeyOrId: string,
  initialVars: Record<string, unknown>,
  databaseSources: DatabaseSource[],
  schemaVariables: FlattenedSchemaVariable[]
): {
  results: DmnEvaluationResult[];
  updatedVars: Record<string, unknown>;
  errors: string[];
} {
  const target = dmnModel.decisions.find(
    (d) => d.id === targetDecisionKeyOrId || d.decisionKey === targetDecisionKeyOrId
  );
  if (!target) {
    return {
      results: [],
      updatedVars: initialVars,
      errors: [`Decision "${targetDecisionKeyOrId}" not found in DMN model.`],
    };
  }

  const topo = sortDecisionsTopologically(dmnModel, target.id);
  if (topo.hasCycle) {
    return {
      results: [],
      updatedVars: initialVars,
      errors: ['Circular DRD dependency detected between DMN decision tables.'],
    };
  }

  // Hydrate DB-backed schema variables if not already explicitly overridden
  let workingVars = structuredClone(initialVars);
  for (const v of schemaVariables) {
    if (v.sourceKind === 'database') {
      const existingVal = getValueAtPath(workingVars, v.path);
      if (existingVal === undefined) {
        const db = databaseSources.find((d) => d.id === v.field.sourceRef);
        const col = v.field.dbColumn || v.field.name;
        if (db && col in db.sampleRecord) {
          workingVars = setValueAtPath(workingVars, v.path, db.sampleRecord[col]);
        }
      }
    }
  }

  const results: DmnEvaluationResult[] = [];
  const allErrors: string[] = [];

  for (const decId of topo.orderedDecisionIds) {
    const decision = dmnModel.decisions.find((d) => d.id === decId);
    if (!decision) continue;

    const evalRes = evaluateSingleDecision(decision, workingVars);
    results.push(evalRes);
    allErrors.push(...evalRes.errors);

    // Write outputs into workingVars at both output schemaPath and output name
    if (!Array.isArray(evalRes.finalOutput) && evalRes.finalOutput && typeof evalRes.finalOutput === 'object') {
      const outMap = evalRes.finalOutput as Record<string, unknown>;
      for (const outCol of decision.outputs) {
        const val = outMap[outCol.name || outCol.schemaPath];
        if (val !== undefined && outCol.schemaPath) {
          workingVars = setValueAtPath(workingVars, outCol.schemaPath, val);
        }
      }
    }
  }

  return {
    results,
    updatedVars: workingVars,
    errors: allErrors,
  };
}
