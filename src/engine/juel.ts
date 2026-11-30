import { CamundaTypeRef, FlattenedSchemaVariable, SchemaFieldType } from '../types/model';
import { getValueAtPath } from './schemaSync';

type TokenType =
  | 'IDENT'
  | 'NUMBER'
  | 'STRING'
  | 'BOOLEAN'
  | 'OP'
  | 'DOT'
  | 'LPAREN'
  | 'RPAREN'
  | 'NOT'
  | 'EOF';

interface Token {
  type: TokenType;
  value: string;
}

export interface JuelValidationResult {
  valid: boolean;
  errors: string[];
  warnings: string[];
  referencedPaths: string[];
  inferredType: SchemaFieldType | 'unknown';
}

export function stripJuelWrapper(expr: string): string {
  const trimmed = expr.trim();
  if ((trimmed.startsWith('${') || trimmed.startsWith('#{')) && trimmed.endsWith('}')) {
    return trimmed.slice(2, -1).trim();
  }
  return trimmed;
}

/**
 * Normalizes unquoted boolean literals (`True`, `False`, `TRUE`, `FALSE`) to lowercase
 * `true` / `false` because Camunda and Operaton FEEL/JUEL evaluators are case-sensitive.
 * Preserves string literals inside quotes and property segments adjacent to `.`.
 */
export function normalizeBooleanKeywords(text: string): string {
  if (!text) return text;
  let result = '';
  let i = 0;
  let inQuote: '"' | "'" | null = null;

  while (i < text.length) {
    const ch = text[i];

    if (inQuote) {
      result += ch;
      if (ch === '\\' && i + 1 < text.length) {
        result += text[i + 1];
        i += 2;
        continue;
      }
      if (ch === inQuote) {
        inQuote = null;
      }
      i++;
      continue;
    }

    if (ch === '"' || ch === "'") {
      inQuote = ch;
      result += ch;
      i++;
      continue;
    }

    if (/[a-zA-Z_$]/.test(ch)) {
      const prevChar = i > 0 ? text[i - 1] : '';
      let ident = '';
      const start = i;
      while (i < text.length && /[a-zA-Z0-9_$]/.test(text[i])) {
        ident += text[i];
        i++;
      }
      const nextChar = i < text.length ? text[i] : '';
      const lower = ident.toLowerCase();
      if (
        prevChar !== '.' &&
        nextChar !== '.' &&
        (start === 0 || !/[a-zA-Z0-9_$]/.test(prevChar)) &&
        (lower === 'true' || lower === 'false')
      ) {
        result += lower;
      } else {
        result += ident;
      }
      continue;
    }

    result += ch;
    i++;
  }

  return result;
}

/**
 * Normalizes DMN / parameter boolean values (`True`/`False`, `Ja`/`Nee`, `Yes`/`No`,
 * `"Ja"`/`'Nee'`, `not(Ja)`, `Yes, No`) to Camunda/Operaton-compatible lowercase `true` / `false`.
 */
export function normalizeDmnBooleanCell(raw: string, typeRef: CamundaTypeRef): string {
  if (typeRef !== 'boolean') return raw;
  const trimmed = raw.trim();
  if (!trimmed) return raw;

  const mapBoolWord = (word: string): string | null => {
    const lower = word.toLowerCase();
    if (lower === 'true' || lower === 'ja' || lower === 'yes') return 'true';
    if (lower === 'false' || lower === 'nee' || lower === 'no') return 'false';
    return null;
  };

  const unquotedWhole = trimmed.replace(/^(['"])(.*)\1$/, '$2').trim();
  const direct = mapBoolWord(unquotedWhole);
  if (direct) return direct;

  const innerMatch = trimmed.match(/^not\s*\(([\s\S]*)\)$/i);
  const body = innerMatch ? innerMatch[1].trim() : trimmed;
  const parts = body.split(',').map((p) => {
    const pt = p.trim();
    const stripped = pt.replace(/^(['"])(.*)\1$/, '$2').trim();
    return mapBoolWord(stripped) ?? pt;
  });
  const joined = parts.join(', ');
  return innerMatch ? `not(${joined})` : joined;
}

function tokenizeJuel(input: string): { tokens: Token[]; error?: string } {
  const tokens: Token[] = [];
  let i = 0;

  while (i < input.length) {
    const ch = input[i];
    if (/\s/.test(ch)) {
      i++;
      continue;
    }

    // Two-char operators
    const two = input.slice(i, i + 2);
    if (['==', '!=', '>=', '<=', '&&', '||'].includes(two)) {
      tokens.push({ type: 'OP', value: two });
      i += 2;
      continue;
    }

    if (ch === '>' || ch === '<' || ch === '+' || ch === '-' || ch === '*' || ch === '/') {
      tokens.push({ type: 'OP', value: ch });
      i++;
      continue;
    }

    if (ch === '!') {
      tokens.push({ type: 'NOT', value: '!' });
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

    if (ch === '.') {
      tokens.push({ type: 'DOT', value: '.' });
      i++;
      continue;
    }

    // String literals ('...' or "...")
    if (ch === "'" || ch === '"') {
      const quote = ch;
      i++;
      let str = '';
      let closed = false;
      while (i < input.length) {
        if (input[i] === '\\' && i + 1 < input.length) {
          str += input[i + 1];
          i += 2;
        } else if (input[i] === quote) {
          closed = true;
          i++;
          break;
        } else {
          str += input[i];
          i++;
        }
      }
      if (!closed) {
        return { tokens, error: `Unterminated string literal starting with ${quote}` };
      }
      tokens.push({ type: 'STRING', value: str });
      continue;
    }

    // Numbers
    if (/[0-9]/.test(ch)) {
      let num = '';
      let hasDot = false;
      while (i < input.length && (/[0-9]/.test(input[i]) || (input[i] === '.' && !hasDot))) {
        if (input[i] === '.') hasDot = true;
        num += input[i];
        i++;
      }
      tokens.push({ type: 'NUMBER', value: num });
      continue;
    }

    // Identifiers and JUEL keyword operators
    if (/[a-zA-Z_$]/.test(ch)) {
      let ident = '';
      while (i < input.length && /[a-zA-Z0-9_$]/.test(input[i])) {
        ident += input[i];
        i++;
      }
      if (ident === 'true' || ident === 'false') {
        tokens.push({ type: 'BOOLEAN', value: ident });
      } else if (ident === 'and') {
        tokens.push({ type: 'OP', value: '&&' });
      } else if (ident === 'or') {
        tokens.push({ type: 'OP', value: '||' });
      } else if (ident === 'not') {
        tokens.push({ type: 'NOT', value: '!' });
      } else if (ident === 'eq') {
        tokens.push({ type: 'OP', value: '==' });
      } else if (ident === 'ne') {
        tokens.push({ type: 'OP', value: '!=' });
      } else if (ident === 'gt') {
        tokens.push({ type: 'OP', value: '>' });
      } else if (ident === 'ge') {
        tokens.push({ type: 'OP', value: '>=' });
      } else if (ident === 'lt') {
        tokens.push({ type: 'OP', value: '<' });
      } else if (ident === 'le') {
        tokens.push({ type: 'OP', value: '<=' });
      } else {
        tokens.push({ type: 'IDENT', value: ident });
      }
      continue;
    }

    return { tokens, error: `Unexpected character "${ch}" in JUEL expression.` };
  }

  tokens.push({ type: 'EOF', value: '' });
  return { tokens };
}

type AstNode =
  | { kind: 'literal'; value: string | number | boolean; literalType: 'string' | 'number' | 'boolean' }
  | { kind: 'path'; path: string }
  | { kind: 'unary'; op: '!' | '-'; expr: AstNode }
  | { kind: 'binary'; op: string; left: AstNode; right: AstNode };

function parseJuelAst(tokens: Token[]): { ast?: AstNode; error?: string } {
  let pos = 0;
  const peek = () => tokens[pos] || { type: 'EOF', value: '' };
  const consume = () => tokens[pos++];

  const parseOr = (): AstNode => {
    let left = parseAnd();
    while (peek().type === 'OP' && peek().value === '||') {
      const op = consume().value;
      const right = parseAnd();
      left = { kind: 'binary', op, left, right };
    }
    return left;
  };

  const parseAnd = (): AstNode => {
    let left = parseEquality();
    while (peek().type === 'OP' && peek().value === '&&') {
      const op = consume().value;
      const right = parseEquality();
      left = { kind: 'binary', op, left, right };
    }
    return left;
  };

  const parseEquality = (): AstNode => {
    let left = parseComparison();
    while (peek().type === 'OP' && (peek().value === '==' || peek().value === '!=')) {
      const op = consume().value;
      const right = parseComparison();
      left = { kind: 'binary', op, left, right };
    }
    return left;
  };

  const parseComparison = (): AstNode => {
    let left = parseAdditive();
    while (peek().type === 'OP' && ['>', '>=', '<', '<='].includes(peek().value)) {
      const op = consume().value;
      const right = parseAdditive();
      left = { kind: 'binary', op, left, right };
    }
    return left;
  };

  const parseAdditive = (): AstNode => {
    let left = parseMultiplicative();
    while (peek().type === 'OP' && (peek().value === '+' || peek().value === '-')) {
      const op = consume().value;
      const right = parseMultiplicative();
      left = { kind: 'binary', op, left, right };
    }
    return left;
  };

  const parseMultiplicative = (): AstNode => {
    let left = parseUnary();
    while (peek().type === 'OP' && (peek().value === '*' || peek().value === '/')) {
      const op = consume().value;
      const right = parseUnary();
      left = { kind: 'binary', op, left, right };
    }
    return left;
  };

  const parseUnary = (): AstNode => {
    if (peek().type === 'NOT') {
      consume();
      return { kind: 'unary', op: '!', expr: parseUnary() };
    }
    if (peek().type === 'OP' && peek().value === '-') {
      consume();
      return { kind: 'unary', op: '-', expr: parseUnary() };
    }
    return parsePrimary();
  };

  const parsePrimary = (): AstNode => {
    const tok = peek();
    if (tok.type === 'LPAREN') {
      consume();
      const expr = parseOr();
      if (peek().type !== 'RPAREN') {
        throw new Error('Expected closing parenthesis ")"');
      }
      consume();
      return expr;
    }
    if (tok.type === 'STRING') {
      consume();
      return { kind: 'literal', value: tok.value, literalType: 'string' };
    }
    if (tok.type === 'NUMBER') {
      consume();
      return { kind: 'literal', value: Number(tok.value), literalType: 'number' };
    }
    if (tok.type === 'BOOLEAN') {
      consume();
      return { kind: 'literal', value: tok.value === 'true', literalType: 'boolean' };
    }
    if (tok.type === 'IDENT') {
      let path = consume().value;
      while (peek().type === 'DOT') {
        consume();
        if (peek().type !== 'IDENT') {
          throw new Error(`Expected property name after "${path}."`);
        }
        path += '.' + consume().value;
      }
      return { kind: 'path', path };
    }
    throw new Error(`Unexpected token "${tok.value || 'end of expression'}"`);
  };

  try {
    const ast = parseOr();
    if (peek().type !== 'EOF') {
      return { error: `Unexpected trailing token "${peek().value}"` };
    }
    return { ast };
  } catch (err) {
    return { error: err instanceof Error ? err.message : 'Invalid expression syntax' };
  }
}

export function validateJuelExpression(
  rawExpr: string,
  variables: FlattenedSchemaVariable[],
  requireBoolean = false
): JuelValidationResult {
  const trimmed = rawExpr.trim();
  const errors: string[] = [];
  const warnings: string[] = [];
  const referencedPaths = new Set<string>();

  if (!trimmed) {
    return {
      valid: false,
      errors: ['JUEL expression cannot be empty.'],
      warnings,
      referencedPaths: [],
      inferredType: 'unknown',
    };
  }

  if (!trimmed.startsWith('${') || !trimmed.endsWith('}')) {
    warnings.push('JUEL expressions should be wrapped in ${...}.');
  }

  const inner = stripJuelWrapper(trimmed);
  const { tokens, error: lexError } = tokenizeJuel(inner);
  if (lexError) {
    return {
      valid: false,
      errors: [lexError],
      warnings,
      referencedPaths: [],
      inferredType: 'unknown',
    };
  }

  const { ast, error: parseError } = parseJuelAst(tokens);
  if (parseError || !ast) {
    return {
      valid: false,
      errors: [parseError || 'Unable to parse JUEL expression.'],
      warnings,
      referencedPaths: [],
      inferredType: 'unknown',
    };
  }

  const varByPath = new Map(variables.map((v) => [v.path, v]));
  const isNumericType = (t: SchemaFieldType | 'unknown') => t === 'integer' || t === 'double';
  const isStringLikeType = (t: SchemaFieldType | 'unknown') => t === 'string' || t === 'enum' || t === 'date';

  const checkNode = (node: AstNode): SchemaFieldType | 'unknown' => {
    if (node.kind === 'literal') {
      if (node.literalType === 'boolean') return 'boolean';
      if (node.literalType === 'number') return Number.isInteger(node.value) ? 'integer' : 'double';
      return 'string';
    }

    if (node.kind === 'path') {
      referencedPaths.add(node.path);
      const found = varByPath.get(node.path);
      if (!found) {
        errors.push(`Unknown variable path "${node.path}" — not defined in the variable schema.`);
        return 'unknown';
      }
      return found.type;
    }

    if (node.kind === 'unary') {
      const innerType = checkNode(node.expr);
      if (node.op === '!') {
        if (innerType !== 'unknown' && innerType !== 'boolean') {
          errors.push(`Logical negation "!" expects boolean, found ${innerType}.`);
        }
        return 'boolean';
      }
      if (innerType !== 'unknown' && !isNumericType(innerType)) {
        errors.push(`Unary "-" expects numeric type, found ${innerType}.`);
      }
      return innerType;
    }

    const leftType = checkNode(node.left);
    const rightType = checkNode(node.right);

    if (node.op === '&&' || node.op === '||') {
      if (leftType !== 'unknown' && leftType !== 'boolean') {
        errors.push(`Left side of "${node.op}" must be boolean (got ${leftType}).`);
      }
      if (rightType !== 'unknown' && rightType !== 'boolean') {
        errors.push(`Right side of "${node.op}" must be boolean (got ${rightType}).`);
      }
      return 'boolean';
    }

    if (node.op === '==' || node.op === '!=') {
      // Enum value enforcement!
      if (node.left.kind === 'path' && node.right.kind === 'literal' && node.right.literalType === 'string') {
        const schemaVar = varByPath.get(node.left.path);
        if (schemaVar?.type === 'enum' && schemaVar.enumValues && !schemaVar.enumValues.includes(String(node.right.value))) {
          errors.push(
            `Value "${node.right.value}" is not a valid enum option for "${node.left.path}" (expected: ${schemaVar.enumValues.join(', ')}).`
          );
        }
      }
      if (node.right.kind === 'path' && node.left.kind === 'literal' && node.left.literalType === 'string') {
        const schemaVar = varByPath.get(node.right.path);
        if (schemaVar?.type === 'enum' && schemaVar.enumValues && !schemaVar.enumValues.includes(String(node.left.value))) {
          errors.push(
            `Value "${node.left.value}" is not a valid enum option for "${node.right.path}" (expected: ${schemaVar.enumValues.join(', ')}).`
          );
        }
      }
      if (leftType !== 'unknown' && rightType !== 'unknown') {
        const bothNumeric = isNumericType(leftType) && isNumericType(rightType);
        const bothStr = isStringLikeType(leftType) && isStringLikeType(rightType);
        if (leftType !== rightType && !bothNumeric && !bothStr) {
          errors.push(`Incompatible comparison "${leftType} ${node.op} ${rightType}".`);
        }
      }
      return 'boolean';
    }

    if (['>', '>=', '<', '<='].includes(node.op)) {
      if (leftType !== 'unknown' && !isNumericType(leftType) && leftType !== 'date') {
        errors.push(`Operator "${node.op}" cannot be applied to ${leftType} on left side.`);
      }
      if (rightType !== 'unknown' && !isNumericType(rightType) && rightType !== 'date') {
        errors.push(`Operator "${node.op}" cannot be applied to ${rightType} on right side.`);
      }
      return 'boolean';
    }

    // Arithmetic
    if (leftType !== 'unknown' && !isNumericType(leftType) && !(node.op === '+' && isStringLikeType(leftType))) {
      errors.push(`Arithmetic "${node.op}" incompatible with ${leftType}.`);
    }
    return isNumericType(leftType) || isNumericType(rightType) ? 'double' : 'unknown';
  };

  const inferredType = checkNode(ast);
  if (requireBoolean && inferredType !== 'unknown' && inferredType !== 'boolean') {
    errors.push(`Gateway condition must evaluate to boolean, but resolves to ${inferredType}.`);
  }

  return {
    valid: errors.length === 0,
    errors,
    warnings,
    referencedPaths: Array.from(referencedPaths),
    inferredType,
  };
}

export function evaluateJuelExpression(rawExpr: string, context: Record<string, unknown>): unknown {
  const inner = stripJuelWrapper(rawExpr);
  if (!inner) return undefined;
  const { tokens, error: lexError } = tokenizeJuel(inner);
  if (lexError) throw new Error(lexError);
  const { ast, error: parseError } = parseJuelAst(tokens);
  if (parseError || !ast) throw new Error(parseError || 'Invalid JUEL');

  const evalNode = (node: AstNode): unknown => {
    if (node.kind === 'literal') return node.value;
    if (node.kind === 'path') return getValueAtPath(context, node.path);
    if (node.kind === 'unary') {
      const val = evalNode(node.expr);
      return node.op === '!' ? !Boolean(val) : -Number(val);
    }
    const left = evalNode(node.left);
    if (node.op === '&&') return Boolean(left) && Boolean(evalNode(node.right));
    if (node.op === '||') return Boolean(left) || Boolean(evalNode(node.right));
    const right = evalNode(node.right);
    switch (node.op) {
      case '==':
        return left === right;
      case '!=':
        return left !== right;
      case '>':
        return Number(left) > Number(right);
      case '>=':
        return Number(left) >= Number(right);
      case '<':
        return Number(left) < Number(right);
      case '<=':
        return Number(left) <= Number(right);
      case '+':
        return typeof left === 'string' || typeof right === 'string'
          ? `${left ?? ''}${right ?? ''}`
          : Number(left) + Number(right);
      case '-':
        return Number(left) - Number(right);
      case '*':
        return Number(left) * Number(right);
      case '/':
        return Number(right) === 0 ? 0 : Number(left) / Number(right);
      default:
        return undefined;
    }
  };

  return evalNode(ast);
}

/** Validates DMN Unary Test cells (e.g. "-", ">= 700", "[100..500]", "\"HIGH\", \"MEDIUM\"", "not(\"REJECT\")") */
export function validateUnaryTest(
  cellValue: string,
  typeRef: CamundaTypeRef,
  enumValues?: string[]
): { valid: boolean; error?: string } {
  const trimmed = cellValue.trim();
  if (!trimmed || trimmed === '-') return { valid: true };

  // Strip optional not(...) wrapper
  let inner = trimmed;
  if (inner.startsWith('not(') && inner.endsWith(')')) {
    inner = inner.slice(4, -1).trim();
  }

  // Split comma-separated disjunctions outside quotes
  const parts: string[] = [];
  let current = '';
  let inQuote: string | null = null;
  for (let i = 0; i < inner.length; i++) {
    const ch = inner[i];
    if ((ch === '"' || ch === "'") && inner[i - 1] !== '\\') {
      inQuote = inQuote === ch ? null : ch;
      current += ch;
    } else if (ch === ',' && !inQuote) {
      parts.push(current.trim());
      current = '';
    } else {
      current += ch;
    }
  }
  if (current.trim()) parts.push(current.trim());

  for (const part of parts) {
    if (typeRef === 'boolean') {
      if (part !== 'true' && part !== 'false') {
        return { valid: false, error: `Boolean cell must be true, false, or "-" (found "${part}").` };
      }
      continue;
    }

    if (typeRef === 'integer' || typeRef === 'long' || typeRef === 'double') {
      const rangeMatch = part.match(/^([[(])\s*(-?\d+(?:\.\d+)?)\s*\.\.\s*(-?\d+(?:\.\d+)?)\s*([\])])$/);
      if (rangeMatch) {
        const min = Number(rangeMatch[2]);
        const max = Number(rangeMatch[3]);
        if (min > max) {
          return { valid: false, error: `Invalid range ${part}: lower bound exceeds upper bound.` };
        }
        continue;
      }
      const compMatch = part.match(/^(>=|<=|>|<)?\s*(-?\d+(?:\.\d+)?)$/);
      if (!compMatch) {
        return { valid: false, error: `Numeric cell expects number, comparison (>= 10), or range ([10..50]) (found "${part}").` };
      }
      if (typeRef === 'integer' && compMatch[2].includes('.')) {
        return { valid: false, error: `Column is integer, but cell contains decimal "${part}".` };
      }
      continue;
    }

    // String / enum / date
    const unquoted = part.replace(/^["']|["']$/g, '');
    if ((part.startsWith('"') && !part.endsWith('"')) || (part.startsWith("'") && !part.endsWith("'"))) {
      return { valid: false, error: `Unclosed string quote in "${part}".` };
    }
    if (enumValues && enumValues.length > 0 && !enumValues.includes(unquoted)) {
      return {
        valid: false,
        error: `"${unquoted}" is not in allowed enum values (${enumValues.join(', ')}).`,
      };
    }
  }

  return { valid: true };
}

export function evaluateUnaryTest(cellValue: string, inputVal: unknown, typeRef: CamundaTypeRef): boolean {
  const trimmed = cellValue.trim();
  if (!trimmed || trimmed === '-') return true;

  let negate = false;
  let inner = trimmed;
  if (inner.startsWith('not(') && inner.endsWith(')')) {
    negate = true;
    inner = inner.slice(4, -1).trim();
  }

  // Split comma-separated disjunctions
  const parts: string[] = [];
  let current = '';
  let inQuote: string | null = null;
  for (let i = 0; i < inner.length; i++) {
    const ch = inner[i];
    if ((ch === '"' || ch === "'") && inner[i - 1] !== '\\') {
      inQuote = inQuote === ch ? null : ch;
      current += ch;
    } else if (ch === ',' && !inQuote) {
      parts.push(current.trim());
      current = '';
    } else {
      current += ch;
    }
  }
  if (current.trim()) parts.push(current.trim());

  const matchesAny = parts.some((part) => {
    if (typeRef === 'boolean') {
      return Boolean(inputVal) === (part === 'true');
    }

    if (typeRef === 'integer' || typeRef === 'long' || typeRef === 'double') {
      const num = Number(inputVal);
      if (Number.isNaN(num)) return false;

      const rangeMatch = part.match(/^([[(])\s*(-?\d+(?:\.\d+)?)\s*\.\.\s*(-?\d+(?:\.\d+)?)\s*([\])])$/);
      if (rangeMatch) {
        const minInclusive = rangeMatch[1] === '[';
        const min = Number(rangeMatch[2]);
        const max = Number(rangeMatch[3]);
        const maxInclusive = rangeMatch[4] === ']';
        const minOk = minInclusive ? num >= min : num > min;
        const maxOk = maxInclusive ? num <= max : num < max;
        return minOk && maxOk;
      }

      const compMatch = part.match(/^(>=|<=|>|<)?\s*(-?\d+(?:\.\d+)?)$/);
      if (compMatch) {
        const op = compMatch[1] || '==';
        const target = Number(compMatch[2]);
        if (op === '>=') return num >= target;
        if (op === '<=') return num <= target;
        if (op === '>') return num > target;
        if (op === '<') return num < target;
        return num === target;
      }
      return false;
    }

    const expected = part.replace(/^["']|["']$/g, '');
    return String(inputVal ?? '') === expected;
  });

  return negate ? !matchesAny : matchesAny;
}

export function parseDmnOutputLiteral(raw: string, typeRef: CamundaTypeRef): unknown {
  const trimmed = raw.trim();
  if (!trimmed) return undefined;
  if (typeRef === 'boolean') return trimmed === 'true';
  if (typeRef === 'integer' || typeRef === 'long') {
    const n = parseInt(trimmed, 10);
    return Number.isNaN(n) ? 0 : n;
  }
  if (typeRef === 'double') {
    const n = parseFloat(trimmed);
    return Number.isNaN(n) ? 0 : n;
  }
  return trimmed.replace(/^["']|["']$/g, '');
}
