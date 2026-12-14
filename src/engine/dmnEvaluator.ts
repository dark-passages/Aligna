import {
  DatabaseSource,
  DmnDecisionTable,
  DmnEvaluationResult,
  DmnModel,
  DmnRuleMatch,
  FlattenedSchemaVariable,
} from '../types/model';
import { getValueAtPath, setValueAtPath } from './schemaSync';

/* ============================================================================
 * FEEL Temporal & Range Runtime Types
 * ==========================================================================*/

export class FeelDate {
  readonly __feel = 'date' as const;
  readonly year: number;
  readonly month: number;
  readonly day: number;
  readonly iso: string;

  constructor(iso: string) {
    const m = iso.trim().match(/^(-?\d{4,})-(\d{2})-(\d{2})$/);
    if (!m) throw new Error(`Invalid FEEL date literal "${iso}"`);
    this.year = Number(m[1]);
    this.month = Number(m[2]);
    this.day = Number(m[3]);
    if (this.month < 1 || this.month > 12 || this.day < 1 || this.day > 31) {
      throw new Error(`Invalid FEEL date values in "${iso}"`);
    }
    this.iso = `${String(this.year).padStart(4, '0')}-${String(this.month).padStart(2, '0')}-${String(this.day).padStart(2, '0')}`;
  }

  get weekday(): number {
    const d = new Date(Date.UTC(this.year, this.month - 1, this.day));
    const wd = d.getUTCDay();
    return wd === 0 ? 7 : wd;
  }

  toEpochMs(): number {
    return Date.UTC(this.year, this.month - 1, this.day);
  }
  toString(): string {
    return this.iso;
  }
  toJSON(): string {
    return this.iso;
  }
}

export class FeelTime {
  readonly __feel = 'time' as const;
  readonly hour: number;
  readonly minute: number;
  readonly second: number;
  readonly iso: string;

  constructor(iso: string) {
    const m = iso.trim().match(/^(\d{2}):(\d{2})(?::(\d{2}(?:\.\d+)?))?(Z|[+-]\d{2}:\d{2}|@.*)?$/);
    if (!m) throw new Error(`Invalid FEEL time literal "${iso}"`);
    this.hour = Number(m[1]);
    this.minute = Number(m[2]);
    this.second = m[3] ? Number(m[3]) : 0;
    if (this.hour > 23 || this.minute > 59 || this.second >= 60) {
      throw new Error(`Invalid FEEL time values in "${iso}"`);
    }
    this.iso = iso.trim();
  }

  toSecondsOfDay(): number {
    return this.hour * 3600 + this.minute * 60 + this.second;
  }
  toString(): string {
    return this.iso;
  }
  toJSON(): string {
    return this.iso;
  }
}

export class FeelDateTime {
  readonly __feel = 'date and time' as const;
  readonly date: FeelDate;
  readonly time: FeelTime;
  readonly iso: string;

  constructor(iso: string) {
    const clean = iso.trim();
    const m = clean.match(/^(-?\d{4,}-\d{2}-\d{2})T(.+)$/);
    if (!m) throw new Error(`Invalid FEEL date and time literal "${iso}"`);
    this.date = new FeelDate(m[1]);
    this.time = new FeelTime(m[2]);
    this.iso = clean;
  }

  get year() {
    return this.date.year;
  }
  get month() {
    return this.date.month;
  }
  get day() {
    return this.date.day;
  }
  get weekday() {
    return this.date.weekday;
  }
  get hour() {
    return this.time.hour;
  }
  get minute() {
    return this.time.minute;
  }
  get second() {
    return this.time.second;
  }

  toEpochMs(): number {
    const parsed = Date.parse(this.iso);
    if (!Number.isNaN(parsed)) return parsed;
    return this.date.toEpochMs() + this.time.toSecondsOfDay() * 1000;
  }
  toString(): string {
    return this.iso;
  }
  toJSON(): string {
    return this.iso;
  }
}

export class FeelDuration {
  readonly __feel = 'duration' as const;
  readonly milliseconds: number;
  readonly iso: string;

  constructor(isoOrMs: string | number) {
    if (typeof isoOrMs === 'number') {
      this.milliseconds = isoOrMs;
      const sign = isoOrMs < 0 ? '-' : '';
      const absSec = Math.abs(isoOrMs) / 1000;
      const days = Math.floor(absSec / 86400);
      const rem1 = absSec - days * 86400;
      const hours = Math.floor(rem1 / 3600);
      const rem2 = rem1 - hours * 3600;
      const mins = Math.floor(rem2 / 60);
      const secs = Math.round((rem2 - mins * 60) * 1000) / 1000;
      const dPart = days ? `${days}D` : '';
      const tPart = hours || mins || secs ? `T${hours ? `${hours}H` : ''}${mins ? `${mins}M` : ''}${secs ? `${secs}S` : ''}` : days ? '' : 'T0S';
      this.iso = `${sign}P${dPart}${tPart}`;
      return;
    }
    const clean = isoOrMs.trim();
    const m = clean.match(/^(-?)P(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+(?:\.\d+)?)S)?)?$/);
    if (!m || clean === 'P' || clean === '-P' || clean.endsWith('T')) {
      throw new Error(`Invalid days and time duration "${isoOrMs}"`);
    }
    const sign = m[1] === '-' ? -1 : 1;
    const days = Number(m[2] || 0);
    const hours = Number(m[3] || 0);
    const mins = Number(m[4] || 0);
    const secs = Number(m[5] || 0);
    this.milliseconds = sign * (((days * 24 + hours) * 60 + mins) * 60 + secs) * 1000;
    this.iso = clean;
  }

  get days(): number {
    return Math.trunc(this.milliseconds / 86400000);
  }
  get hours(): number {
    return Math.trunc((this.milliseconds % 86400000) / 3600000);
  }
  get minutes(): number {
    return Math.trunc((this.milliseconds % 3600000) / 60000);
  }
  get seconds(): number {
    return (this.milliseconds % 60000) / 1000;
  }

  toString(): string {
    return this.iso;
  }
  toJSON(): string {
    return this.iso;
  }
}

export class FeelYearsMonthsDuration {
  readonly __feel = 'years and months duration' as const;
  readonly totalMonths: number;
  readonly iso: string;

  constructor(isoOrMonths: string | number) {
    if (typeof isoOrMonths === 'number') {
      this.totalMonths = Math.trunc(isoOrMonths);
      const sign = this.totalMonths < 0 ? '-' : '';
      const absM = Math.abs(this.totalMonths);
      const y = Math.floor(absM / 12);
      const m = absM % 12;
      this.iso = `${sign}P${y ? `${y}Y` : ''}${m || !y ? `${m}M` : ''}`;
      return;
    }
    const clean = isoOrMonths.trim();
    const m = clean.match(/^(-?)P(?:(\d+)Y)?(?:(\d+)M)?$/);
    if (!m || clean === 'P' || clean === '-P') {
      throw new Error(`Invalid years and months duration "${isoOrMonths}"`);
    }
    const sign = m[1] === '-' ? -1 : 1;
    this.totalMonths = sign * (Number(m[2] || 0) * 12 + Number(m[3] || 0));
    this.iso = clean;
  }

  get years(): number {
    return Math.trunc(this.totalMonths / 12);
  }
  get months(): number {
    return this.totalMonths % 12;
  }
  toString(): string {
    return this.iso;
  }
  toJSON(): string {
    return this.iso;
  }
}

export class FeelRange {
  readonly __feel = 'range' as const;
  constructor(
    public readonly startIncluded: boolean,
    public readonly start: unknown,
    public readonly end: unknown,
    public readonly endIncluded: boolean
  ) {}

  contains(val: unknown): boolean {
    const startOk =
      this.start === null || this.start === undefined
        ? true
        : this.startIncluded
        ? compareFeelValues(val, this.start) >= 0
        : compareFeelValues(val, this.start) > 0;
    const endOk =
      this.end === null || this.end === undefined
        ? true
        : this.endIncluded
        ? compareFeelValues(val, this.end) <= 0
        : compareFeelValues(val, this.end) < 0;
    return startOk && endOk;
  }

  toString(): string {
    const l = this.startIncluded ? '[' : '(';
    const r = this.endIncluded ? ']' : ')';
    return `${l}${String(this.start)}..${String(this.end)}${r}`;
  }
  toJSON(): string {
    return this.toString();
  }
}

interface FeelUserFunction {
  readonly __feelFn: true;
  params: string[];
  invoke: (args: unknown[]) => unknown;
}

function isFeelFunction(val: unknown): val is FeelUserFunction {
  return Boolean(val && typeof val === 'object' && '__feelFn' in val);
}

function parseTemporalLiteral(raw: string): unknown {
  const s = raw.trim();
  if (/^-?P(?:\d+Y)?(?:\d+M)?$/.test(s) && s !== 'P' && s !== '-P') {
    return new FeelYearsMonthsDuration(s);
  }
  if (/^-?P/.test(s)) {
    return new FeelDuration(s);
  }
  if (/^-?\d{4,}-\d{2}-\d{2}T/.test(s)) {
    return new FeelDateTime(s);
  }
  if (/^-?\d{4,}-\d{2}-\d{2}$/.test(s)) {
    return new FeelDate(s);
  }
  if (/^\d{2}:\d{2}/.test(s)) {
    return new FeelTime(s);
  }
  throw new Error(`Invalid FEEL temporal literal @"${raw}"`);
}

function toComparableScalar(v: unknown): number | string | boolean | null {
  if (v === null || v === undefined) return null;
  if (v instanceof FeelDate) return v.toEpochMs();
  if (v instanceof FeelDateTime) return v.toEpochMs();
  if (v instanceof FeelTime) return v.toSecondsOfDay();
  if (v instanceof FeelDuration) return v.milliseconds;
  if (v instanceof FeelYearsMonthsDuration) return v.totalMonths;
  if (typeof v === 'number' || typeof v === 'string' || typeof v === 'boolean') return v;
  return String(v);
}

export function feelValuesEqual(a: unknown, b: unknown): boolean {
  if ((a === null || a === undefined) && (b === null || b === undefined)) return true;
  if (a === null || a === undefined || b === null || b === undefined) return false;
  if (a instanceof FeelRange && b instanceof FeelRange) {
    return (
      a.startIncluded === b.startIncluded &&
      a.endIncluded === b.endIncluded &&
      feelValuesEqual(a.start, b.start) &&
      feelValuesEqual(a.end, b.end)
    );
  }
  if (a instanceof FeelDate || a instanceof FeelTime || a instanceof FeelDateTime || a instanceof FeelDuration || a instanceof FeelYearsMonthsDuration) {
    return toComparableScalar(a) === toComparableScalar(b);
  }
  if (Array.isArray(a) && Array.isArray(b)) {
    return a.length === b.length && a.every((v, i) => feelValuesEqual(v, b[i]));
  }
  if (typeof a === 'object' && typeof b === 'object' && !Array.isArray(a) && !Array.isArray(b)) {
    const ka = Object.keys(a as Record<string, unknown>);
    const kb = Object.keys(b as Record<string, unknown>);
    if (ka.length !== kb.length) return false;
    return ka.every((k) => feelValuesEqual((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k]));
  }
  return a === b;
}

function compareFeelValues(a: unknown, b: unknown): number {
  const ca = toComparableScalar(a);
  const cb = toComparableScalar(b);
  if (ca === null || cb === null) return NaN;
  if (typeof ca === 'number' && typeof cb === 'number') {
    return ca < cb ? -1 : ca > cb ? 1 : 0;
  }
  const sa = String(ca);
  const sb = String(cb);
  return sa < sb ? -1 : sa > sb ? 1 : 0;
}

function addMonthsToDate(d: FeelDate, deltaMonths: number): FeelDate {
  const total = d.year * 12 + (d.month - 1) + deltaMonths;
  const newYear = Math.floor(total / 12);
  const newMonth = ((total % 12) + 12) % 12 + 1;
  const maxDay = new Date(Date.UTC(newYear, newMonth, 0)).getUTCDate();
  const newDay = Math.min(d.day, maxDay);
  return new FeelDate(
    `${String(newYear).padStart(4, '0')}-${String(newMonth).padStart(2, '0')}-${String(newDay).padStart(2, '0')}`
  );
}

function feelPropertyAccess(target: unknown, key: string): unknown {
  if (target === null || target === undefined) return undefined;
  if (Array.isArray(target)) {
    return target.map((item) => feelPropertyAccess(item, key));
  }
  if (target instanceof FeelRange) {
    if (key === 'start') return target.start;
    if (key === 'end') return target.end;
    if (key === 'start included') return target.startIncluded;
    if (key === 'end included') return target.endIncluded;
    return undefined;
  }
  if (
    target instanceof FeelDate ||
    target instanceof FeelTime ||
    target instanceof FeelDateTime ||
    target instanceof FeelDuration ||
    target instanceof FeelYearsMonthsDuration
  ) {
    return (target as unknown as Record<string, unknown>)[key];
  }
  if (typeof target === 'object') {
    return (target as Record<string, unknown>)[key];
  }
  return undefined;
}

/* ============================================================================
 * FEEL Lexer
 * ==========================================================================*/

type FeelTokenType =
  | 'IDENT'
  | 'NUMBER'
  | 'STRING'
  | 'TEMPORAL'
  | 'BOOLEAN'
  | 'NULL'
  | 'OP'
  | 'DOTDOT'
  | 'DOT'
  | 'COMMA'
  | 'COLON'
  | 'QUESTION'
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

const FEEL_MULTI_WORD_NAMES = [
  'years and months duration',
  'days and time duration',
  'round half down',
  'round half up',
  'overlaps before',
  'overlaps after',
  'substring before',
  'substring after',
  'distinct values',
  'date and time',
  'string length',
  'insert before',
  'list contains',
  'random number',
  'month of year',
  'day of year',
  'day of week',
  'week of year',
  'list replace',
  'context merge',
  'get entries',
  'context put',
  'finished by',
  'started by',
  'starts with',
  'string join',
  'get or else',
  'upper case',
  'lower case',
  'round down',
  'ends with',
  'is defined',
  'get value',
  'index of',
  'round up',
  'met by',
];

const FEEL_KEYWORDS = new Set([
  'if',
  'then',
  'else',
  'for',
  'in',
  'return',
  'partial',
  'some',
  'every',
  'satisfies',
  'between',
  'and',
  'or',
  'instance',
  'of',
  'function',
]);

export function tokenizeFeel(input: string): FeelToken[] {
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
    if (input.slice(i, i + 2) === '/*') {
      const end = input.indexOf('*/', i + 2);
      if (end === -1) throw new Error('Unterminated block comment /* ... */ in FEEL expression.');
      i = end + 2;
      continue;
    }

    // Temporal literal @"..."
    if (ch === '@' && (input[i + 1] === '"' || input[i + 1] === "'")) {
      const q = input[i + 1];
      i += 2;
      let str = '';
      let closed = false;
      while (i < input.length) {
        if (input[i] === '\\' && i + 1 < input.length) {
          str += input[i + 1];
          i += 2;
        } else if (input[i] === q) {
          closed = true;
          i++;
          break;
        } else {
          str += input[i];
          i++;
        }
      }
      if (!closed) throw new Error('Unterminated temporal literal @"..."');
      tokens.push({ type: 'TEMPORAL', value: str });
      continue;
    }

    // Backtick-escaped identifier `my field`
    if (ch === '`') {
      i++;
      let name = '';
      let closed = false;
      while (i < input.length) {
        if (input[i] === '`') {
          closed = true;
          i++;
          break;
        }
        name += input[i];
        i++;
      }
      if (!closed) throw new Error('Unterminated backtick identifier `...`');
      tokens.push({ type: 'IDENT', value: name });
      continue;
    }

    const two = input.slice(i, i + 2);
    if (two === '..') {
      tokens.push({ type: 'DOTDOT', value: '..' });
      i += 2;
      continue;
    }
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
      // Leading decimal like .5
      if (/[0-9]/.test(input[i + 1] || '')) {
        let num = '.';
        i++;
        while (i < input.length && /[0-9]/.test(input[i])) {
          num += input[i];
          i++;
        }
        tokens.push({ type: 'NUMBER', value: num });
        continue;
      }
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
    if (ch === '?') {
      tokens.push({ type: 'QUESTION', value: '?' });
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
      let closed = false;
      while (i < input.length) {
        if (input[i] === '\\' && i + 1 < input.length) {
          const esc = input[i + 1];
          if (esc === 'n') str += '\n';
          else if (esc === 't') str += '\t';
          else if (esc === 'r') str += '\r';
          else str += esc;
          i += 2;
        } else if (input[i] === q) {
          closed = true;
          i++;
          break;
        } else {
          str += input[i];
          i++;
        }
      }
      if (!closed) throw new Error(`Unterminated string literal starting with ${q}`);
      tokens.push({ type: 'STRING', value: str });
      continue;
    }
    if (/[0-9]/.test(ch)) {
      let num = '';
      let hasDot = false;
      while (
        i < input.length &&
        (/[0-9]/.test(input[i]) ||
          (input[i] === '.' &&
            !hasDot &&
            input[i + 1] !== '.' &&
            /[0-9]/.test(input[i + 1] || '')))
      ) {
        if (input[i] === '.') hasDot = true;
        num += input[i];
        i++;
      }
      tokens.push({ type: 'NUMBER', value: num });
      continue;
    }
    if (/[a-zA-Z_$]/.test(ch)) {
      const rest = input.slice(i);
      const multiMatch = FEEL_MULTI_WORD_NAMES.find((fn) =>
        new RegExp(`^${fn.replace(/ /g, '\\s+')}(?![a-zA-Z0-9_$])`, 'i').test(rest)
      );
      if (multiMatch) {
        const consumedMatch = rest.match(
          new RegExp(`^${multiMatch.replace(/ /g, '\\s+')}`, 'i')
        );
        tokens.push({ type: 'IDENT', value: multiMatch });
        i += consumedMatch ? consumedMatch[0].length : multiMatch.length;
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
      } else if (FEEL_KEYWORDS.has(lower)) {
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

/* ============================================================================
 * FEEL Three-Valued Logic & Built-in Library
 * ==========================================================================*/

function feelAnd(a: unknown, bFn: () => unknown): unknown {
  if (a === false) return false;
  const b = bFn();
  if (b === false) return false;
  if (a === true && b === true) return true;
  return null;
}

function feelOr(a: unknown, bFn: () => unknown): unknown {
  if (a === true) return true;
  const b = bFn();
  if (b === true) return true;
  if (a === false && b === false) return false;
  return null;
}

function flattenArgs(args: unknown[]): unknown[] {
  if (args.length === 1 && Array.isArray(args[0])) return args[0];
  return args;
}

function feelInstanceOfType(val: unknown, typeNameRaw: string): boolean {
  const t = typeNameRaw.toLowerCase().trim();
  if (t === 'any') return val !== null && val !== undefined;
  if (t === 'null') return val === null || val === undefined;
  if (t === 'number') return typeof val === 'number' && !Number.isNaN(val);
  if (t === 'string') return typeof val === 'string';
  if (t === 'boolean') return typeof val === 'boolean';
  if (t === 'date') return val instanceof FeelDate;
  if (t === 'time') return val instanceof FeelTime;
  if (t === 'date and time') return val instanceof FeelDateTime;
  if (t === 'duration' || t === 'days and time duration') return val instanceof FeelDuration;
  if (t === 'years and months duration') return val instanceof FeelYearsMonthsDuration;
  if (t === 'range') return val instanceof FeelRange;
  if (t === 'list') return Array.isArray(val);
  if (t === 'function') return isFeelFunction(val);
  if (t === 'context') {
    return (
      Boolean(val) &&
      typeof val === 'object' &&
      !Array.isArray(val) &&
      !(val instanceof FeelDate) &&
      !(val instanceof FeelTime) &&
      !(val instanceof FeelDateTime) &&
      !(val instanceof FeelDuration) &&
      !(val instanceof FeelYearsMonthsDuration) &&
      !(val instanceof FeelRange) &&
      !isFeelFunction(val)
    );
  }
  return false;
}

function getIsoWeekNumber(d: FeelDate): number {
  const date = new Date(Date.UTC(d.year, d.month - 1, d.day));
  const dayNum = date.getUTCDay() || 7;
  date.setUTCDate(date.getUTCDate() + 4 - dayNum);
  const yearStart = new Date(Date.UTC(date.getUTCFullYear(), 0, 1));
  return Math.ceil(((date.getTime() - yearStart.getTime()) / 86400000 + 1) / 7);
}

const FEEL_BUILTIN_FUNCTIONS = new Set([
  'not',
  'is defined',
  'get or else',
  'string',
  'number',
  'date',
  'time',
  'date and time',
  'duration',
  'years and months duration',
  'days and time duration',
  'now',
  'today',
  'day of year',
  'day of week',
  'month of year',
  'week of year',
  'substring',
  'string length',
  'upper case',
  'lower case',
  'trim',
  'substring before',
  'substring after',
  'replace',
  'contains',
  'starts with',
  'ends with',
  'matches',
  'split',
  'string join',
  'list contains',
  'count',
  'min',
  'max',
  'sum',
  'product',
  'mean',
  'median',
  'stddev',
  'mode',
  'all',
  'and',
  'any',
  'or',
  'sublist',
  'append',
  'concatenate',
  'insert before',
  'remove',
  'reverse',
  'index of',
  'union',
  'distinct values',
  'flatten',
  'sort',
  'list replace',
  'partition',
  'decimal',
  'floor',
  'ceiling',
  'round',
  'round half up',
  'round up',
  'round down',
  'round half down',
  'abs',
  'modulo',
  'sqrt',
  'log',
  'exp',
  'odd',
  'even',
  'random number',
  'get value',
  'get entries',
  'context',
  'context put',
  'context merge',
  'before',
  'after',
  'meets',
  'met by',
  'overlaps',
  'overlaps before',
  'overlaps after',
  'finishes',
  'finished by',
  'includes',
  'during',
  'starts',
  'started by',
  'coincides',
]);

function invokeFeelBuiltin(fnName: string, args: unknown[]): unknown {
  const key = fnName.toLowerCase();
  const nums = (list: unknown[]) =>
    list.map((v) => Number(v)).filter((n) => typeof n === 'number' && !Number.isNaN(n));

  switch (key) {
    // Boolean
    case 'not':
      if (args[0] === true) return false;
      if (args[0] === false) return true;
      return null;
    case 'is defined':
      return args[0] !== null && args[0] !== undefined;
    case 'get or else':
      return args[0] !== null && args[0] !== undefined ? args[0] : args[1];

    // Conversion & Temporal constructors
    case 'string':
      if (args[0] === null || args[0] === undefined) return null;
      return String(args[0]);
    case 'number': {
      if (args[0] === null || args[0] === undefined) return null;
      if (typeof args[0] === 'number') return args[0];
      let raw = String(args[0]).trim();
      const groupSep = args[1] ? String(args[1]) : undefined;
      const decSep = args[2] ? String(args[2]) : undefined;
      if (groupSep) raw = raw.split(groupSep).join('');
      if (decSep) raw = raw.replace(decSep, '.');
      const n = Number(raw);
      return Number.isNaN(n) ? null : n;
    }
    case 'date': {
      if (args.length === 3) {
        if (args.some((a) => a === null || a === undefined)) return null;
        return new FeelDate(
          `${String(args[0]).padStart(4, '0')}-${String(args[1]).padStart(2, '0')}-${String(args[2]).padStart(2, '0')}`
        );
      }
      if (args[0] === null || args[0] === undefined) return null;
      if (args[0] instanceof FeelDate) return args[0];
      if (args[0] instanceof FeelDateTime) return args[0].date;
      return new FeelDate(String(args[0]));
    }
    case 'time': {
      if (args.length >= 3) {
        if (args.slice(0, 3).some((a) => a === null || a === undefined)) return null;
        const hh = String(args[0]).padStart(2, '0');
        const mm = String(args[1]).padStart(2, '0');
        const ss = String(args[2]).padStart(2, '0');
        return new FeelTime(`${hh}:${mm}:${ss}`);
      }
      if (args[0] === null || args[0] === undefined) return null;
      if (args[0] instanceof FeelTime) return args[0];
      if (args[0] instanceof FeelDateTime) return args[0].time;
      return new FeelTime(String(args[0]));
    }
    case 'date and time': {
      if (args.length === 2) {
        if (args[0] === null || args[0] === undefined || args[1] === null || args[1] === undefined) {
          return null;
        }
        const d = args[0] instanceof FeelDate ? args[0] : new FeelDate(String(args[0]));
        const t = args[1] instanceof FeelTime ? args[1] : new FeelTime(String(args[1]));
        return new FeelDateTime(`${d.iso}T${t.iso}`);
      }
      if (args[0] === null || args[0] === undefined) return null;
      if (args[0] instanceof FeelDateTime) return args[0];
      return new FeelDateTime(String(args[0]));
    }
    case 'duration':
    case 'days and time duration': {
      if (args[0] === null || args[0] === undefined) return null;
      const s = String(args[0]).trim();
      if (/^-?P(?:\d+Y)?(?:\d+M)?$/.test(s) && s !== 'P' && s !== '-P') {
        return new FeelYearsMonthsDuration(s);
      }
      return new FeelDuration(s);
    }
    case 'years and months duration': {
      if (args.length === 2) {
        if (args[0] === null || args[0] === undefined || args[1] === null || args[1] === undefined) {
          return null;
        }
        const d1 = args[0] instanceof FeelDateTime ? args[0].date : args[0] instanceof FeelDate ? args[0] : new FeelDate(String(args[0]));
        const d2 = args[1] instanceof FeelDateTime ? args[1].date : args[1] instanceof FeelDate ? args[1] : new FeelDate(String(args[1]));
        let months = (d2.year - d1.year) * 12 + (d2.month - d1.month);
        if (months > 0 && d2.day < d1.day) months -= 1;
        else if (months < 0 && d2.day > d1.day) months += 1;
        return new FeelYearsMonthsDuration(months);
      }
      if (args[0] === null || args[0] === undefined) return null;
      return new FeelYearsMonthsDuration(String(args[0]));
    }
    case 'now':
      return new FeelDateTime(new Date().toISOString().replace(/\.\d+Z$/, 'Z'));
    case 'today': {
      const now = new Date();
      return new FeelDate(now.toISOString().slice(0, 10));
    }
    case 'day of year': {
      if (args[0] === null || args[0] === undefined) return null;
      const d = args[0] instanceof FeelDateTime ? args[0].date : args[0] instanceof FeelDate ? args[0] : new FeelDate(String(args[0]));
      const start = Date.UTC(d.year, 0, 0);
      return Math.floor((d.toEpochMs() - start) / 86400000);
    }
    case 'day of week': {
      if (args[0] === null || args[0] === undefined) return null;
      const d = args[0] instanceof FeelDateTime ? args[0].date : args[0] instanceof FeelDate ? args[0] : new FeelDate(String(args[0]));
      return ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'][d.weekday - 1];
    }
    case 'month of year': {
      if (args[0] === null || args[0] === undefined) return null;
      const d = args[0] instanceof FeelDateTime ? args[0].date : args[0] instanceof FeelDate ? args[0] : new FeelDate(String(args[0]));
      return [
        'January', 'February', 'March', 'April', 'May', 'June',
        'July', 'August', 'September', 'October', 'November', 'December',
      ][d.month - 1];
    }
    case 'week of year': {
      if (args[0] === null || args[0] === undefined) return null;
      const d = args[0] instanceof FeelDateTime ? args[0].date : args[0] instanceof FeelDate ? args[0] : new FeelDate(String(args[0]));
      return getIsoWeekNumber(d);
    }

    // String functions (FEEL uses 1-based indexing and negative from-end indexing!)
    case 'substring': {
      const str = String(args[0] ?? '');
      const startPos = Number(args[1] ?? 1);
      const startIdx = startPos > 0 ? startPos - 1 : Math.max(0, str.length + startPos);
      if (args.length < 3 || args[2] === undefined) return str.slice(startIdx);
      const len = Number(args[2] ?? 0);
      return str.slice(startIdx, startIdx + Math.max(0, len));
    }
    case 'string length':
      return String(args[0] ?? '').length;
    case 'upper case':
      return String(args[0] ?? '').toUpperCase();
    case 'lower case':
      return String(args[0] ?? '').toLowerCase();
    case 'trim':
      return String(args[0] ?? '').trim();
    case 'substring before': {
      const s = String(args[0] ?? '');
      const match = String(args[1] ?? '');
      const idx = s.indexOf(match);
      return idx === -1 ? '' : s.slice(0, idx);
    }
    case 'substring after': {
      const s = String(args[0] ?? '');
      const match = String(args[1] ?? '');
      const idx = s.indexOf(match);
      return idx === -1 ? '' : s.slice(idx + match.length);
    }
    case 'replace': {
      const input = String(args[0] ?? '');
      const pattern = String(args[1] ?? '');
      const replacement = String(args[2] ?? '');
      const flags = args[3] ? String(args[3]) : '';
      return input.replace(new RegExp(pattern, flags.includes('g') ? flags : `g${flags}`), replacement);
    }
    case 'contains':
      return String(args[0] ?? '').includes(String(args[1] ?? ''));
    case 'starts with':
      return String(args[0] ?? '').startsWith(String(args[1] ?? ''));
    case 'ends with':
      return String(args[0] ?? '').endsWith(String(args[1] ?? ''));
    case 'matches': {
      const input = String(args[0] ?? '');
      const pattern = String(args[1] ?? '');
      const flags = args[2] ? String(args[2]) : undefined;
      return new RegExp(pattern, flags).test(input);
    }
    case 'split': {
      const input = String(args[0] ?? '');
      const delimiter = String(args[1] ?? '');
      return delimiter ? input.split(new RegExp(delimiter)) : input.split('');
    }
    case 'string join': {
      const list = Array.isArray(args[0]) ? args[0] : [];
      const delim = args[1] !== undefined && args[1] !== null ? String(args[1]) : '';
      const prefix = args[2] !== undefined && args[2] !== null ? String(args[2]) : '';
      const suffix = args[3] !== undefined && args[3] !== null ? String(args[3]) : '';
      const valid = list.filter((x) => x !== null && x !== undefined);
      return valid.length === 0 && args.length < 3 ? '' : `${prefix}${valid.map(String).join(delim)}${suffix}`;
    }

    // List functions
    case 'list contains': {
      const list = Array.isArray(args[0]) ? args[0] : [];
      return list.some((item) => feelValuesEqual(item, args[1]));
    }
    case 'count':
      return Array.isArray(args[0]) ? args[0].length : args.length;
    case 'min': {
      const items = flattenArgs(args).filter((v) => v !== null && v !== undefined);
      if (items.length === 0) return null;
      return items.reduce((best, cur) => (compareFeelValues(cur, best) < 0 ? cur : best));
    }
    case 'max': {
      const items = flattenArgs(args).filter((v) => v !== null && v !== undefined);
      if (items.length === 0) return null;
      return items.reduce((best, cur) => (compareFeelValues(cur, best) > 0 ? cur : best));
    }
    case 'sum': {
      const list = nums(flattenArgs(args));
      return list.reduce((a, b) => a + b, 0);
    }
    case 'product': {
      const list = nums(flattenArgs(args));
      return list.reduce((a, b) => a * b, 1);
    }
    case 'mean': {
      const list = nums(flattenArgs(args));
      if (list.length === 0) return null;
      return list.reduce((a, b) => a + b, 0) / list.length;
    }
    case 'median': {
      const list = [...nums(flattenArgs(args))].sort((a, b) => a - b);
      if (list.length === 0) return null;
      const mid = Math.floor(list.length / 2);
      return list.length % 2 === 0 ? (list[mid - 1] + list[mid]) / 2 : list[mid];
    }
    case 'stddev': {
      const list = nums(flattenArgs(args));
      if (list.length < 2) return null;
      const avg = list.reduce((a, b) => a + b, 0) / list.length;
      const variance = list.reduce((acc, v) => acc + (v - avg) ** 2, 0) / (list.length - 1);
      return Math.sqrt(variance);
    }
    case 'mode': {
      const list = flattenArgs(args);
      if (list.length === 0) return [];
      const counts = new Map<string, { val: unknown; count: number }>();
      let maxCount = 0;
      for (const item of list) {
        const k = JSON.stringify(item);
        const cur = counts.get(k);
        const nextCount = (cur?.count || 0) + 1;
        counts.set(k, { val: item, count: nextCount });
        if (nextCount > maxCount) maxCount = nextCount;
      }
      return Array.from(counts.values())
        .filter((e) => e.count === maxCount)
        .map((e) => e.val);
    }
    case 'all':
    case 'and': {
      const items = flattenArgs(args);
      if (items.some((v) => v === false)) return false;
      if (items.some((v) => v !== true)) return null;
      return true;
    }
    case 'any':
    case 'or': {
      const items = flattenArgs(args);
      if (items.some((v) => v === true)) return true;
      if (items.some((v) => v !== false)) return null;
      return false;
    }
    case 'sublist': {
      const list = Array.isArray(args[0]) ? args[0] : [];
      const startPos = Number(args[1] ?? 1);
      const startIdx = startPos > 0 ? startPos - 1 : Math.max(0, list.length + startPos);
      if (args.length < 3 || args[2] === undefined) return list.slice(startIdx);
      const len = Number(args[2] ?? 0);
      return list.slice(startIdx, startIdx + Math.max(0, len));
    }
    case 'append': {
      const list = Array.isArray(args[0]) ? [...args[0]] : [args[0]];
      return [...list, ...args.slice(1)];
    }
    case 'concatenate': {
      const res: unknown[] = [];
      for (const a of args) {
        if (Array.isArray(a)) res.push(...a);
        else res.push(a);
      }
      return res;
    }
    case 'insert before': {
      const list = Array.isArray(args[0]) ? [...args[0]] : [];
      const pos = Number(args[1] ?? 1);
      const idx = pos > 0 ? pos - 1 : Math.max(0, list.length + pos);
      list.splice(idx, 0, args[2]);
      return list;
    }
    case 'remove': {
      const list = Array.isArray(args[0]) ? [...args[0]] : [];
      const pos = Number(args[1] ?? 1);
      const idx = pos > 0 ? pos - 1 : list.length + pos;
      if (idx >= 0 && idx < list.length) list.splice(idx, 1);
      return list;
    }
    case 'reverse':
      return Array.isArray(args[0]) ? [...args[0]].reverse() : [];
    case 'index of': {
      const list = Array.isArray(args[0]) ? args[0] : [];
      const indices: number[] = [];
      list.forEach((v, i) => {
        if (feelValuesEqual(v, args[1])) indices.push(i + 1);
      });
      return indices;
    }
    case 'union': {
      const combined = args.flatMap((a) => (Array.isArray(a) ? a : [a]));
      const out: unknown[] = [];
      for (const item of combined) {
        if (!out.some((x) => feelValuesEqual(x, item))) out.push(item);
      }
      return out;
    }
    case 'distinct values': {
      const list = Array.isArray(args[0]) ? args[0] : [];
      const out: unknown[] = [];
      for (const item of list) {
        if (!out.some((x) => feelValuesEqual(x, item))) out.push(item);
      }
      return out;
    }
    case 'flatten': {
      const flatDeep = (arr: unknown[]): unknown[] =>
        arr.flatMap((item) => (Array.isArray(item) ? flatDeep(item) : [item]));
      return Array.isArray(args[0]) ? flatDeep(args[0]) : [args[0]];
    }
    case 'sort': {
      const list = Array.isArray(args[0]) ? [...args[0]] : [];
      const cmpFn = isFeelFunction(args[1]) ? args[1] : undefined;
      return list.sort((a, b) => {
        if (cmpFn) return cmpFn.invoke([a, b]) ? -1 : 1;
        return compareFeelValues(a, b);
      });
    }
    case 'list replace': {
      const list = Array.isArray(args[0]) ? [...args[0]] : [];
      if (isFeelFunction(args[1])) {
        return list.map((item) => (args[1] as FeelUserFunction).invoke([item, args[2]]) ? args[2] : item);
      }
      const pos = Number(args[1] ?? 1);
      const idx = pos > 0 ? pos - 1 : list.length + pos;
      if (idx >= 0 && idx < list.length) list[idx] = args[2];
      return list;
    }
    case 'partition': {
      const list = Array.isArray(args[0]) ? args[0] : [];
      const size = Math.max(1, Number(args[1] ?? 1));
      const groups: unknown[][] = [];
      for (let i = 0; i < list.length; i += size) {
        groups.push(list.slice(i, i + size));
      }
      return groups;
    }

    // Numeric functions
    case 'decimal': {
      const val = Number(args[0] ?? 0);
      const scale = Number(args[1] ?? 0);
      const factor = Math.pow(10, scale);
      return Math.round(val * factor) / factor;
    }
    case 'floor': {
      const val = Number(args[0] ?? 0);
      const scale = Number(args[1] ?? 0);
      const factor = Math.pow(10, scale);
      return Math.floor(val * factor) / factor;
    }
    case 'ceiling': {
      const val = Number(args[0] ?? 0);
      const scale = Number(args[1] ?? 0);
      const factor = Math.pow(10, scale);
      return Math.ceil(val * factor) / factor;
    }
    case 'round':
    case 'round half up': {
      const val = Number(args[0] ?? 0);
      const scale = Number(args[1] ?? 0);
      const factor = Math.pow(10, scale);
      return Math.round(val * factor) / factor;
    }
    case 'round up': {
      const val = Number(args[0] ?? 0);
      const scale = Number(args[1] ?? 0);
      const factor = Math.pow(10, scale);
      return (val >= 0 ? Math.ceil(val * factor) : Math.floor(val * factor)) / factor;
    }
    case 'round down': {
      const val = Number(args[0] ?? 0);
      const scale = Number(args[1] ?? 0);
      const factor = Math.pow(10, scale);
      return (val >= 0 ? Math.floor(val * factor) : Math.ceil(val * factor)) / factor;
    }
    case 'round half down': {
      const val = Number(args[0] ?? 0);
      const scale = Number(args[1] ?? 0);
      const factor = Math.pow(10, scale);
      const scaled = val * factor;
      const frac = Math.abs(scaled - Math.trunc(scaled));
      if (frac === 0.5) return Math.trunc(scaled) / factor;
      return Math.round(scaled) / factor;
    }
    case 'abs':
      return Math.abs(Number(args[0] ?? 0));
    case 'modulo': {
      const a = Number(args[0] ?? 0);
      const b = Number(args[1] ?? 1);
      return b === 0 ? null : ((a % b) + b) % b;
    }
    case 'sqrt': {
      const v = Number(args[0] ?? 0);
      return v < 0 ? null : Math.sqrt(v);
    }
    case 'log': {
      const v = Number(args[0] ?? 0);
      return v <= 0 ? null : Math.log(v);
    }
    case 'exp':
      return Math.exp(Number(args[0] ?? 0));
    case 'odd':
      return Math.abs(Number(args[0] ?? 0)) % 2 === 1;
    case 'even':
      return Math.abs(Number(args[0] ?? 0)) % 2 === 0;
    case 'random number':
      return Math.random();

    // Context functions
    case 'get value':
      return args[0] && typeof args[0] === 'object'
        ? (args[0] as Record<string, unknown>)[String(args[1] ?? '')]
        : null;
    case 'get entries':
      return args[0] && typeof args[0] === 'object' && !Array.isArray(args[0])
        ? Object.entries(args[0] as Record<string, unknown>).map(([k, value]) => ({ key: k, value }))
        : [];
    case 'context': {
      const entries = Array.isArray(args[0]) ? args[0] : [];
      const res: Record<string, unknown> = {};
      for (const item of entries) {
        if (item && typeof item === 'object' && 'key' in item) {
          res[String((item as Record<string, unknown>).key)] = (item as Record<string, unknown>).value;
        }
      }
      return res;
    }
    case 'context put': {
      const ctx = args[0] && typeof args[0] === 'object' ? { ...(args[0] as Record<string, unknown>) } : {};
      if (Array.isArray(args[1])) {
        let cur: Record<string, unknown> = ctx;
        const keys = args[1].map(String);
        keys.forEach((k, i) => {
          if (i === keys.length - 1) cur[k] = args[2];
          else {
            cur[k] = cur[k] && typeof cur[k] === 'object' ? { ...(cur[k] as Record<string, unknown>) } : {};
            cur = cur[k] as Record<string, unknown>;
          }
        });
        return ctx;
      }
      ctx[String(args[1] ?? '')] = args[2];
      return ctx;
    }
    case 'context merge': {
      const list = Array.isArray(args[0]) ? args[0] : args;
      const out: Record<string, unknown> = {};
      for (const item of list) {
        if (item && typeof item === 'object' && !Array.isArray(item)) {
          Object.assign(out, item);
        }
      }
      return out;
    }

    // Allen's interval & point range comparison functions
    case 'before':
    case 'after':
    case 'meets':
    case 'met by':
    case 'overlaps':
    case 'overlaps before':
    case 'overlaps after':
    case 'finishes':
    case 'finished by':
    case 'includes':
    case 'during':
    case 'starts':
    case 'started by':
    case 'coincides': {
      const toBounds = (v: unknown) =>
        v instanceof FeelRange
          ? { s: v.start, e: v.end, si: v.startIncluded, ei: v.endIncluded }
          : { s: v, e: v, si: true, ei: true };
      const A = toBounds(args[0]);
      const B = toBounds(args[1]);
      if (key === 'before') return compareFeelValues(A.e, B.s) < 0 || (compareFeelValues(A.e, B.s) === 0 && (!A.ei || !B.si));
      if (key === 'after') return compareFeelValues(A.s, B.e) > 0 || (compareFeelValues(A.s, B.e) === 0 && (!A.si || !B.ei));
      if (key === 'meets') return compareFeelValues(A.e, B.s) === 0 && A.ei && B.si;
      if (key === 'met by') return compareFeelValues(A.s, B.e) === 0 && A.si && B.ei;
      if (key === 'overlaps before') return compareFeelValues(A.s, B.s) < 0 && compareFeelValues(A.e, B.s) > 0 && compareFeelValues(A.e, B.e) < 0;
      if (key === 'overlaps after') return compareFeelValues(A.s, B.s) > 0 && compareFeelValues(A.s, B.e) < 0 && compareFeelValues(A.e, B.e) > 0;
      if (key === 'overlaps') return compareFeelValues(A.e, B.s) >= 0 && compareFeelValues(B.e, A.s) >= 0;
      if (key === 'finishes') return compareFeelValues(A.e, B.e) === 0 && A.ei === B.ei && compareFeelValues(A.s, B.s) >= 0;
      if (key === 'finished by') return compareFeelValues(A.e, B.e) === 0 && A.ei === B.ei && compareFeelValues(A.s, B.s) <= 0;
      if (key === 'includes') return compareFeelValues(A.s, B.s) <= 0 && compareFeelValues(A.e, B.e) >= 0;
      if (key === 'during') return compareFeelValues(A.s, B.s) >= 0 && compareFeelValues(A.e, B.e) <= 0;
      if (key === 'starts') return compareFeelValues(A.s, B.s) === 0 && A.si === B.si && compareFeelValues(A.e, B.e) <= 0;
      if (key === 'started by') return compareFeelValues(A.s, B.s) === 0 && A.si === B.si && compareFeelValues(A.e, B.e) >= 0;
      return feelValuesEqual(args[0], args[1]);
    }

    default:
      throw new Error(`Unsupported FEEL function "${fnName}"`);
  }
}

/* ============================================================================
 * FEEL Recursive Descent Parser & Evaluator (Full DMN 1.3 Grammar)
 * ==========================================================================*/

interface FeelExecutionOptions {
  syntaxOnly?: boolean;
  knownFunctions?: Set<string>;
}

export function validateFeelExpression(
  expr: string,
  knownFunctions: Iterable<string> = []
): { valid: boolean; error?: string } {
  const trimmed = expr.trim();
  if (!trimmed) return { valid: true };
  try {
    const fnSet = new Set<string>();
    for (const f of knownFunctions) {
      if (f.trim()) fnSet.add(f.trim().toLowerCase());
    }
    runFeelParser(trimmed, {}, { syntaxOnly: true, knownFunctions: fnSet });
    return { valid: true };
  } catch (err) {
    return {
      valid: false,
      error: err instanceof Error ? err.message : `Unable to parse FEEL expression "${trimmed}".`,
    };
  }
}

export function evaluateFeelExpression(
  expr: string,
  context: Record<string, unknown>
): unknown {
  return runFeelParser(expr, context);
}

function runFeelParser(
  expr: string,
  context: Record<string, unknown>,
  options: FeelExecutionOptions = {}
): unknown {
  const trimmed = expr.trim();
  if (!trimmed) return undefined;
  const tokens = tokenizeFeel(trimmed);
  let pos = 0;
  let dryDepth = options.syntaxOnly ? 1 : 0;
  const isDry = () => dryDepth > 0;
  const peek = (offset = 0) => tokens[pos + offset] || { type: 'EOF' as const, value: '' };
  const consume = () => tokens[pos++];

  const evalExpr = (scope: Record<string, unknown>): unknown => {
    const tok = peek();

    // if <cond> then <expr> else <expr>
    if (tok.type === 'KW' && tok.value === 'if') {
      consume();
      const cond = evalOr(scope);
      if (peek().type !== 'KW' || peek().value !== 'then') {
        throw new Error('Expected "then" in FEEL if expression');
      }
      consume();
      if (isDry()) {
        evalExpr(scope);
        if (peek().type !== 'KW' || peek().value !== 'else') {
          throw new Error('Expected "else" in FEEL if expression');
        }
        consume();
        evalExpr(scope);
        return null;
      }
      if (cond === true) {
        const thenVal = evalExpr(scope);
        if (peek().type !== 'KW' || peek().value !== 'else') {
          throw new Error('Expected "else" in FEEL if expression');
        }
        consume();
        dryDepth++;
        try {
          evalExpr(scope);
        } finally {
          dryDepth--;
        }
        return thenVal;
      }
      dryDepth++;
      try {
        evalExpr(scope);
      } finally {
        dryDepth--;
      }
      if (peek().type !== 'KW' || peek().value !== 'else') {
        throw new Error('Expected "else" in FEEL if expression');
      }
      consume();
      return evalExpr(scope);
    }

    // for var in domain [, var2 in domain2] return body
    if (tok.type === 'KW' && tok.value === 'for') {
      consume();
      const generators: { varName: string; startIdx: number }[] = [];
      while (true) {
        if (peek().type !== 'IDENT') {
          throw new Error('Expected loop variable name after "for"');
        }
        const varName = consume().value;
        if (peek().type !== 'KW' || peek().value !== 'in') {
          throw new Error(`Expected "in" after loop variable "${varName}"`);
        }
        consume();
        generators.push({ varName, startIdx: pos });
        // Parse iteration domain (supports range a..b or general expression)
        break;
      }
      // Re-implement clean multi-generator loop parsing using AST-less backtracking or token span capture
      const parsedGens: { varName: string; domainTokens: FeelToken[] }[] = [
        { varName: generators[0].varName, domainTokens: [] },
      ];
      const readUntilReturnOrComma = (): FeelToken[] => {
        const sub: FeelToken[] = [];
        let depth = 0;
        while (peek().type !== 'EOF') {
          const t = peek();
          if (t.type === 'LPAREN' || t.type === 'LBRACKET' || t.type === 'LBRACE') depth++;
          else if (t.type === 'RPAREN' || t.type === 'RBRACKET' || t.type === 'RBRACE') depth--;
          if (depth === 0 && ((t.type === 'KW' && t.value === 'return') || t.type === 'COMMA')) {
            break;
          }
          sub.push(consume());
        }
        return sub;
      };
      parsedGens[0].domainTokens = readUntilReturnOrComma();
      while (peek().type === 'COMMA') {
        consume();
        if (peek().type !== 'IDENT') throw new Error('Expected variable name in FEEL for loop');
        const vn = consume().value;
        if (peek().type !== 'KW' || peek().value !== 'in') {
          throw new Error(`Expected "in" after "${vn}"`);
        }
        consume();
        parsedGens.push({ varName: vn, domainTokens: readUntilReturnOrComma() });
      }
      if (peek().type !== 'KW' || peek().value !== 'return') {
        throw new Error('Expected "return" in FEEL for expression');
      }
      consume();
      const bodyStartPos = pos;

      const evalDomain = (domainToks: FeelToken[], s: Record<string, unknown>): unknown[] => {
        if (domainToks.length === 0) {
          throw new Error('Expected iteration domain after "in" in FEEL for expression');
        }
        // Check for a..b integer range syntax
        const dotDotIdx = domainToks.findIndex((t) => t.type === 'DOTDOT');
        if (dotDotIdx > 0) {
          const leftExpr = domainToks.slice(0, dotDotIdx).map((t) => (t.type === 'STRING' ? JSON.stringify(t.value) : t.value)).join(' ');
          const rightExpr = domainToks.slice(dotDotIdx + 1).map((t) => (t.type === 'STRING' ? JSON.stringify(t.value) : t.value)).join(' ');
          if (isDry()) {
            runFeelParser(leftExpr, s, { syntaxOnly: true, knownFunctions: options.knownFunctions });
            runFeelParser(rightExpr, s, { syntaxOnly: true, knownFunctions: options.knownFunctions });
            return [];
          }
          const startNum = Number(evaluateFeelExpression(leftExpr, s));
          const endNum = Number(evaluateFeelExpression(rightExpr, s));
          const list: number[] = [];
          if (startNum <= endNum) {
            for (let k = startNum; k <= endNum && list.length < 10000; k++) list.push(k);
          } else {
            for (let k = startNum; k >= endNum && list.length < 10000; k--) list.push(k);
          }
          return list;
        }
        const saved = pos;
        const origTokens = tokens.splice(0, tokens.length, ...domainToks, { type: 'EOF', value: '' });
        pos = 0;
        let val: unknown;
        try {
          val = evalExpr(s);
          if (peek().type !== 'EOF') {
            throw new Error(`Unexpected token "${peek().value}" in FEEL for domain`);
          }
        } finally {
          tokens.splice(0, tokens.length, ...origTokens);
          pos = saved;
        }
        if (isDry()) return [];
        return Array.isArray(val) ? val : val === null || val === undefined ? [] : [val];
      };

      if (isDry()) {
        const bodyScope: Record<string, unknown> = { ...scope, partial: [] as unknown[] };
        for (const g of parsedGens) {
          evalDomain(g.domainTokens, bodyScope);
          bodyScope[g.varName] = null;
        }
        pos = bodyStartPos;
        evalExpr(bodyScope);
        return [];
      }

      const partial: unknown[] = [];
      const results: unknown[] = [];
      const runLoop = (genIdx: number, curScope: Record<string, unknown>) => {
        if (genIdx >= parsedGens.length) {
          pos = bodyStartPos;
          const val = evalExpr({ ...curScope, partial });
          partial.push(val);
          results.push(val);
          return;
        }
        const gen = parsedGens[genIdx];
        const items = evalDomain(gen.domainTokens, curScope);
        for (const item of items) {
          runLoop(genIdx + 1, { ...curScope, [gen.varName]: item });
        }
      };

      runLoop(0, scope);
      if (results.length === 0) {
        // Validate syntax of body even when list is empty
        const saved = pos;
        pos = bodyStartPos;
        dryDepth++;
        try {
          evalExpr({ ...scope, partial, ...Object.fromEntries(parsedGens.map((g) => [g.varName, null])) });
        } finally {
          dryDepth--;
          pos = saved;
        }
      }
      return results;
    }

    // some / every var in domain satisfies cond
    if (tok.type === 'KW' && (tok.value === 'some' || tok.value === 'every')) {
      const quant = consume().value as 'some' | 'every';
      const readUntilSatisfiesOrComma = (): FeelToken[] => {
        const sub: FeelToken[] = [];
        let depth = 0;
        while (peek().type !== 'EOF') {
          const t = peek();
          if (t.type === 'LPAREN' || t.type === 'LBRACKET' || t.type === 'LBRACE') depth++;
          else if (t.type === 'RPAREN' || t.type === 'RBRACKET' || t.type === 'RBRACE') depth--;
          if (depth === 0 && ((t.type === 'KW' && t.value === 'satisfies') || t.type === 'COMMA')) {
            break;
          }
          sub.push(consume());
        }
        return sub;
      };
      const gens: { varName: string; domainTokens: FeelToken[] }[] = [];
      while (true) {
        if (peek().type !== 'IDENT') throw new Error(`Expected variable name in "${quant}" expression`);
        const varName = consume().value;
        if (peek().type !== 'KW' || peek().value !== 'in') throw new Error(`Expected "in" after "${varName}"`);
        consume();
        gens.push({ varName, domainTokens: readUntilSatisfiesOrComma() });
        if (peek().type === 'COMMA') {
          consume();
          continue;
        }
        break;
      }
      if (peek().type !== 'KW' || peek().value !== 'satisfies') {
        throw new Error(`Expected "satisfies" in FEEL "${quant}" expression`);
      }
      consume();
      const bodyStartPos = pos;
      let endPos = bodyStartPos;

      const evalDomain = (domainToks: FeelToken[], s: Record<string, unknown>): unknown[] => {
        if (domainToks.length === 0) {
          throw new Error(`Expected domain expression in FEEL "${quant}"`);
        }
        const dotDotIdx = domainToks.findIndex((t) => t.type === 'DOTDOT');
        if (dotDotIdx > 0) {
          const leftExpr = domainToks.slice(0, dotDotIdx).map((t) => (t.type === 'STRING' ? JSON.stringify(t.value) : t.value)).join(' ');
          const rightExpr = domainToks.slice(dotDotIdx + 1).map((t) => (t.type === 'STRING' ? JSON.stringify(t.value) : t.value)).join(' ');
          if (isDry()) {
            runFeelParser(leftExpr, s, { syntaxOnly: true, knownFunctions: options.knownFunctions });
            runFeelParser(rightExpr, s, { syntaxOnly: true, knownFunctions: options.knownFunctions });
            return [];
          }
          const startNum = Number(evaluateFeelExpression(leftExpr, s));
          const endNum = Number(evaluateFeelExpression(rightExpr, s));
          const list: number[] = [];
          for (let k = startNum; startNum <= endNum ? k <= endNum : k >= endNum; k += startNum <= endNum ? 1 : -1) {
            list.push(k);
          }
          return list;
        }
        const saved = pos;
        const origTokens = tokens.splice(0, tokens.length, ...domainToks, { type: 'EOF', value: '' });
        pos = 0;
        let val: unknown;
        try {
          val = evalExpr(s);
          if (peek().type !== 'EOF') {
            throw new Error(`Unexpected token "${peek().value}" in FEEL "${quant}" domain`);
          }
        } finally {
          tokens.splice(0, tokens.length, ...origTokens);
          pos = saved;
        }
        if (isDry()) return [];
        return Array.isArray(val) ? val : val === null || val === undefined ? [] : [val];
      };

      if (isDry()) {
        const bodyScope = { ...scope };
        for (const g of gens) {
          evalDomain(g.domainTokens, bodyScope);
          bodyScope[g.varName] = null;
        }
        pos = bodyStartPos;
        evalExpr(bodyScope);
        return false;
      }

      const checkAllPairs = (genIdx: number, curScope: Record<string, unknown>): boolean => {
        if (genIdx >= gens.length) {
          pos = bodyStartPos;
          const res = Boolean(evalExpr(curScope));
          endPos = pos;
          return res;
        }
        const gen = gens[genIdx];
        const items = evalDomain(gen.domainTokens, curScope);
        if (quant === 'some') {
          for (const item of items) {
            if (checkAllPairs(genIdx + 1, { ...curScope, [gen.varName]: item })) return true;
          }
          return false;
        }
        for (const item of items) {
          if (!checkAllPairs(genIdx + 1, { ...curScope, [gen.varName]: item })) return false;
        }
        return true;
      };

      const outcome = checkAllPairs(0, scope);
      if (endPos === bodyStartPos) {
        pos = bodyStartPos;
        dryDepth++;
        try {
          evalExpr({ ...scope, ...Object.fromEntries(gens.map((g) => [g.varName, null])) });
        } finally {
          dryDepth--;
        }
      } else {
        pos = endPos;
      }
      return outcome;
    }

    // Inline function definition: function(a, b) expr
    if (tok.type === 'KW' && tok.value === 'function') {
      consume();
      if (peek().type !== 'LPAREN') throw new Error('Expected "(" after "function"');
      consume();
      const params: string[] = [];
      while (peek().type !== 'RPAREN' && peek().type !== 'EOF') {
        if (peek().type !== 'IDENT') throw new Error('Expected parameter name in function definition');
        params.push(consume().value);
        if (peek().type === 'COMMA') consume();
        else break;
      }
      if (peek().type !== 'RPAREN') throw new Error('Expected ")" after function parameters');
      consume();
      // Capture body tokens cleanly until outer delimiter
      const bodyStart = pos;
      const bodyTokens: FeelToken[] = [];
      let depth = 0;
      while (peek().type !== 'EOF') {
        const t = peek();
        if (t.type === 'LPAREN' || t.type === 'LBRACKET' || t.type === 'LBRACE') depth++;
        else if (t.type === 'RPAREN' || t.type === 'RBRACKET' || t.type === 'RBRACE') {
          if (depth === 0) break;
          depth--;
        } else if (t.type === 'COMMA' && depth === 0) {
          break;
        }
        bodyTokens.push(consume());
      }
      if (bodyTokens.length === 0) {
        throw new Error(`Expected function body at position ${bodyStart}`);
      }
      const invokeBody = (callArgs: unknown[], forceDry = false) => {
        const fnScope: Record<string, unknown> = { ...scope };
        params.forEach((p, idx) => {
          fnScope[p] = callArgs[idx];
        });
        const saved = pos;
        const origTokens = tokens.splice(0, tokens.length, ...bodyTokens, { type: 'EOF', value: '' });
        pos = 0;
        if (forceDry) dryDepth++;
        try {
          const out = evalExpr(fnScope);
          if (peek().type !== 'EOF') {
            throw new Error(`Unexpected trailing token "${peek().value}" in function body`);
          }
          return out;
        } finally {
          if (forceDry) dryDepth--;
          tokens.splice(0, tokens.length, ...origTokens);
          pos = saved;
        }
      };
      if (isDry()) {
        invokeBody([], true);
      }
      const fnObj: FeelUserFunction = {
        __feelFn: true,
        params,
        invoke: (callArgs: unknown[]) => invokeBody(callArgs, false),
      };
      return fnObj;
    }

    return evalOr(scope);
  };

  const evalOr = (scope: Record<string, unknown>): unknown => {
    let left = evalAnd(scope);
    while (peek().type === 'KW' && peek().value === 'or') {
      consume();
      if (left === true) {
        dryDepth++;
        try {
          evalAnd(scope);
        } finally {
          dryDepth--;
        }
        left = true;
      } else {
        left = feelOr(left, () => evalAnd(scope));
      }
    }
    return left;
  };

  const evalAnd = (scope: Record<string, unknown>): unknown => {
    let left = evalComparison(scope);
    while (peek().type === 'KW' && peek().value === 'and') {
      consume();
      if (left === false) {
        dryDepth++;
        try {
          evalComparison(scope);
        } finally {
          dryDepth--;
        }
        left = false;
      } else {
        left = feelAnd(left, () => evalComparison(scope));
      }
    }
    return left;
  };

  const evalPositiveUnaryTestAgainst = (testVal: unknown, scope: Record<string, unknown>): boolean => {
    const t = peek();
    if (t.type === 'OP' && ['>', '>=', '<', '<='].includes(t.value)) {
      const op = consume().value;
      const rhs = evalAdd(scope);
      const cmp = compareFeelValues(testVal, rhs);
      if (Number.isNaN(cmp)) return false;
      if (op === '>') return cmp > 0;
      if (op === '>=') return cmp >= 0;
      if (op === '<') return cmp < 0;
      return cmp <= 0;
    }
    if (
      (t.type === 'LBRACKET' || t.type === 'LPAREN' || t.type === 'RBRACKET') &&
      looksLikeRangeAhead(pos)
    ) {
      const range = parseRangeLiteral(scope);
      return range.contains(testVal);
    }
    const candidate = evalAdd(scope);
    if (candidate instanceof FeelRange) return candidate.contains(testVal);
    if (Array.isArray(candidate)) return candidate.some((item) => feelValuesEqual(testVal, item));
    return feelValuesEqual(testVal, candidate);
  };

  const looksLikeRangeAhead = (startIdx: number): boolean => {
    let depth = 0;
    for (let k = startIdx; k < tokens.length; k++) {
      const tk = tokens[k];
      if (tk.type === 'EOF') return false;
      if (tk.type === 'LPAREN' || tk.type === 'LBRACKET') {
        depth++;
      } else if (tk.type === 'DOTDOT' && depth === 1) {
        return true;
      } else if (tk.type === 'RPAREN' || tk.type === 'RBRACKET') {
        if (k === startIdx && tk.type === 'RBRACKET') {
          depth++;
        } else {
          depth--;
          if (depth <= 0) return false;
        }
      }
    }
    return false;
  };

  const parseRangeLiteral = (scope: Record<string, unknown>): FeelRange => {
    const openTok = consume();
    const startIncluded = openTok.type === 'LBRACKET';
    const startVal = evalAdd(scope);
    if (peek().type !== 'DOTDOT') throw new Error('Expected ".." in FEEL range literal');
    consume();
    const endVal = evalAdd(scope);
    const closeTok = peek();
    if (closeTok.type !== 'RBRACKET' && closeTok.type !== 'RPAREN' && closeTok.type !== 'LBRACKET') {
      throw new Error('Expected "]" or ")" closing FEEL range literal');
    }
    consume();
    const endIncluded = closeTok.type === 'RBRACKET';
    return new FeelRange(startIncluded, startVal, endVal, endIncluded);
  };

  const evalComparison = (scope: Record<string, unknown>): unknown => {
    let left = evalAdd(scope);

    while (true) {
      const next = peek();
      if (next.type === 'OP' && ['=', '!=', '>', '>=', '<', '<='].includes(next.value)) {
        const op = consume().value;
        const right = evalAdd(scope);
        if (op === '=') left = feelValuesEqual(left, right);
        else if (op === '!=') left = !feelValuesEqual(left, right);
        else {
          const cmp = compareFeelValues(left, right);
          if (Number.isNaN(cmp)) {
            left = null;
          } else if (op === '>') left = cmp > 0;
          else if (op === '>=') left = cmp >= 0;
          else if (op === '<') left = cmp < 0;
          else left = cmp <= 0;
        }
        continue;
      }
      if (next.type === 'KW' && next.value === 'between') {
        consume();
        const low = evalAdd(scope);
        if (peek().type !== 'KW' || peek().value !== 'and') {
          throw new Error('Expected "and" in FEEL "between ... and ..." expression');
        }
        consume();
        const high = evalAdd(scope);
        const cmpLow = compareFeelValues(left, low);
        const cmpHigh = compareFeelValues(left, high);
        left = Number.isNaN(cmpLow) || Number.isNaN(cmpHigh) ? null : cmpLow >= 0 && cmpHigh <= 0;
        continue;
      }
      if (next.type === 'KW' && next.value === 'in') {
        consume();
        if (peek().type === 'LPAREN' && !looksLikeRangeAhead(pos)) {
          consume();
          let matched = false;
          while (peek().type !== 'RPAREN' && peek().type !== 'EOF') {
            if (evalPositiveUnaryTestAgainst(left, scope)) matched = true;
            if (peek().type === 'COMMA') consume();
            else break;
          }
          if (peek().type !== 'RPAREN') throw new Error('Expected ")" after "in (...)"');
          consume();
          left = matched;
        } else {
          left = evalPositiveUnaryTestAgainst(left, scope);
        }
        continue;
      }
      if (next.type === 'KW' && next.value === 'instance') {
        consume();
        if (peek().type !== 'KW' || peek().value !== 'of') {
          throw new Error('Expected "of" after "instance"');
        }
        consume();
        const typeTok = peek();
        if (typeTok.type !== 'IDENT' && typeTok.type !== 'NULL' && typeTok.type !== 'BOOLEAN') {
          throw new Error('Expected type name after "instance of"');
        }
        const typeName = consume().value;
        left = feelInstanceOfType(left, typeName);
        continue;
      }
      break;
    }

    return left;
  };

  const evalAdd = (scope: Record<string, unknown>): unknown => {
    let left = evalMul(scope);
    while (peek().type === 'OP' && (peek().value === '+' || peek().value === '-')) {
      const op = consume().value;
      const right = evalMul(scope);
      if (isDry()) {
        left = null;
        continue;
      }
      if (op === '+') {
        if (typeof left === 'string' || typeof right === 'string') {
          left = `${left ?? ''}${right ?? ''}`;
        } else if (left instanceof FeelDate && right instanceof FeelDuration) {
          left = new FeelDate(new Date(left.toEpochMs() + right.days * 86400000).toISOString().slice(0, 10));
        } else if (left instanceof FeelDate && right instanceof FeelYearsMonthsDuration) {
          left = addMonthsToDate(left, right.totalMonths);
        } else if (left instanceof FeelDateTime && right instanceof FeelDuration) {
          left = new FeelDateTime(new Date(left.toEpochMs() + right.milliseconds).toISOString().replace(/\.\d+Z$/, 'Z'));
        } else if (left instanceof FeelDateTime && right instanceof FeelYearsMonthsDuration) {
          const nd = addMonthsToDate(left.date, right.totalMonths);
          left = new FeelDateTime(`${nd.iso}T${left.time.iso}`);
        } else if (left instanceof FeelDuration && right instanceof FeelDuration) {
          left = new FeelDuration(left.milliseconds + right.milliseconds);
        } else if (left instanceof FeelYearsMonthsDuration && right instanceof FeelYearsMonthsDuration) {
          left = new FeelYearsMonthsDuration(left.totalMonths + right.totalMonths);
        } else {
          left = Number(left ?? 0) + Number(right ?? 0);
        }
      } else {
        if (left instanceof FeelDate && right instanceof FeelDate) {
          left = new FeelDuration(left.toEpochMs() - right.toEpochMs());
        } else if (left instanceof FeelDateTime && right instanceof FeelDateTime) {
          left = new FeelDuration(left.toEpochMs() - right.toEpochMs());
        } else if (left instanceof FeelDate && right instanceof FeelDuration) {
          left = new FeelDate(new Date(left.toEpochMs() - right.days * 86400000).toISOString().slice(0, 10));
        } else if (left instanceof FeelDate && right instanceof FeelYearsMonthsDuration) {
          left = addMonthsToDate(left, -right.totalMonths);
        } else if (left instanceof FeelDateTime && right instanceof FeelDuration) {
          left = new FeelDateTime(new Date(left.toEpochMs() - right.milliseconds).toISOString().replace(/\.\d+Z$/, 'Z'));
        } else if (left instanceof FeelDuration && right instanceof FeelDuration) {
          left = new FeelDuration(left.milliseconds - right.milliseconds);
        } else if (left instanceof FeelYearsMonthsDuration && right instanceof FeelYearsMonthsDuration) {
          left = new FeelYearsMonthsDuration(left.totalMonths - right.totalMonths);
        } else {
          left = Number(left ?? 0) - Number(right ?? 0);
        }
      }
    }
    return left;
  };

  const evalMul = (scope: Record<string, unknown>): unknown => {
    let left = evalPower(scope);
    while (peek().type === 'OP' && (peek().value === '*' || peek().value === '/')) {
      const op = consume().value;
      const right = evalPower(scope);
      if (isDry()) {
        left = null;
        continue;
      }
      if (op === '*') {
        if (left instanceof FeelDuration) left = new FeelDuration(left.milliseconds * Number(right ?? 1));
        else if (right instanceof FeelDuration) left = new FeelDuration(right.milliseconds * Number(left ?? 1));
        else left = Number(left ?? 0) * Number(right ?? 0);
      } else {
        const divisor = Number(right);
        if (divisor === 0) left = null;
        else if (left instanceof FeelDuration) left = new FeelDuration(left.milliseconds / divisor);
        else left = Number(left ?? 0) / divisor;
      }
    }
    return left;
  };

  const evalPower = (scope: Record<string, unknown>): unknown => {
    const base = evalUnary(scope);
    if (peek().type === 'OP' && peek().value === '**') {
      consume();
      const exp = evalPower(scope);
      return isDry() ? null : Math.pow(Number(base ?? 0), Number(exp ?? 1));
    }
    return base;
  };

  const evalUnary = (scope: Record<string, unknown>): unknown => {
    if (peek().type === 'OP' && peek().value === '-') {
      consume();
      const val = evalUnary(scope);
      if (val instanceof FeelDuration) return new FeelDuration(-val.milliseconds);
      if (val instanceof FeelYearsMonthsDuration) return new FeelYearsMonthsDuration(-val.totalMonths);
      return -Number(val ?? 0);
    }
    if (peek().type === 'OP' && peek().value === '+') {
      consume();
      return Number(evalUnary(scope) ?? 0);
    }
    return evalPostfix(scope);
  };

  const evalPostfix = (scope: Record<string, unknown>): unknown => {
    let cur = evalPrimary(scope);

    while (true) {
      if (peek().type === 'DOT') {
        consume();
        const keyTok = peek();
        if (keyTok.type !== 'IDENT' && keyTok.type !== 'KW' && keyTok.type !== 'STRING') {
          throw new Error('Expected property name after "."');
        }
        const prop = consume().value;
        cur = feelPropertyAccess(cur, prop);
        continue;
      }
      if (peek().type === 'LBRACKET') {
        consume();
        if (isDry()) {
          const filterStartPos = pos;
          const filterToks: FeelToken[] = [];
          let depth = 0;
          while (peek().type !== 'EOF') {
            const tk = peek();
            if (tk.type === 'LBRACKET' || tk.type === 'LPAREN' || tk.type === 'LBRACE') depth++;
            else if (tk.type === 'RBRACKET' && depth === 0) break;
            else if (tk.type === 'RBRACKET' || tk.type === 'RPAREN' || tk.type === 'RBRACE') depth--;
            filterToks.push(consume());
          }
          if (peek().type !== 'RBRACKET') throw new Error(`Expected "]" for filter at position ${filterStartPos}`);
          consume();
          if (filterToks.length > 0) {
            const saved = pos;
            const orig = tokens.splice(0, tokens.length, ...filterToks, { type: 'EOF', value: '' });
            pos = 0;
            try {
              evalExpr(scope);
              if (peek().type !== 'EOF') {
                throw new Error(`Unexpected token "${peek().value}" in filter`);
              }
            } finally {
              tokens.splice(0, tokens.length, ...orig);
              pos = saved;
            }
          }
          cur = null;
          continue;
        }
        if (Array.isArray(cur)) {
          const filterStartPos = pos;
          // Evaluate filter token span per item OR numeric index
          const filterToks: FeelToken[] = [];
          let depth = 0;
          while (peek().type !== 'EOF') {
            const tk = peek();
            if (tk.type === 'LBRACKET' || tk.type === 'LPAREN' || tk.type === 'LBRACE') depth++;
            else if (tk.type === 'RBRACKET' && depth === 0) break;
            else if (tk.type === 'RBRACKET' || tk.type === 'RPAREN' || tk.type === 'RBRACE') depth--;
            filterToks.push(consume());
          }
          if (peek().type !== 'RBRACKET') throw new Error(`Expected "]" for filter at position ${filterStartPos}`);
          consume();

          // Check whether filter expression is numeric index (without referencing item/props) or predicate
          const isSingleIdentOrLit =
            filterToks.length === 1 && filterToks[0].type === 'NUMBER';
          const evalFilterOn = (evalScope: Record<string, unknown>): unknown => {
            const saved = pos;
            const orig = tokens.splice(0, tokens.length, ...filterToks, { type: 'EOF', value: '' });
            pos = 0;
            try {
              return evalExpr(evalScope);
            } finally {
              tokens.splice(0, tokens.length, ...orig);
              pos = saved;
            }
          };

          if (isSingleIdentOrLit) {
            const idxVal = Number(evalFilterOn(scope));
            if (idxVal > 0) cur = cur[idxVal - 1];
            else if (idxVal < 0) cur = cur[cur.length + idxVal];
            else cur = undefined;
          } else {
            // Try as index first if scalar number not depending on item
            let maybeIndex: unknown;
            try {
              const probe = evalFilterOn(scope);
              if (typeof probe === 'number') maybeIndex = probe;
            } catch {
              maybeIndex = undefined;
            }
            if (typeof maybeIndex === 'number' && !filterToks.some((t) => t.type === 'IDENT' && t.value === 'item')) {
              cur =
                maybeIndex > 0
                  ? cur[maybeIndex - 1]
                  : maybeIndex < 0
                  ? cur[cur.length + maybeIndex]
                  : undefined;
            } else {
              cur = cur.filter((item) => {
                const itemScope: Record<string, unknown> = {
                  ...scope,
                  item,
                  ...(item && typeof item === 'object' && !Array.isArray(item)
                    ? (item as Record<string, unknown>)
                    : {}),
                };
                return evalFilterOn(itemScope) === true;
              });
            }
          }
        } else {
          const idxVal = evalExpr(scope);
          if (peek().type !== 'RBRACKET') throw new Error('Expected "]"');
          consume();
          cur = typeof idxVal === 'string' ? feelPropertyAccess(cur, idxVal) : undefined;
        }
        continue;
      }
      if (peek().type === 'LPAREN' && (isFeelFunction(cur) || isDry())) {
        consume();
        const callArgs: unknown[] = [];
        while (peek().type !== 'RPAREN' && peek().type !== 'EOF') {
          callArgs.push(evalExpr(scope));
          if (peek().type === 'COMMA') consume();
          else break;
        }
        if (peek().type !== 'RPAREN') throw new Error('Expected ")" after function call');
        consume();
        cur = isDry() ? null : (cur as FeelUserFunction).invoke(callArgs);
        continue;
      }
      break;
    }

    return cur;
  };

  const evalPrimary = (scope: Record<string, unknown>): unknown => {
    const tok = peek();
    if (
      tok.type === 'KW' &&
      (tok.value === 'if' ||
        tok.value === 'for' ||
        tok.value === 'some' ||
        tok.value === 'every' ||
        tok.value === 'function')
    ) {
      return evalExpr(scope);
    }
    if (tok.type === 'QUESTION') {
      consume();
      return scope['?'];
    }
    if (
      (tok.type === 'LBRACKET' || tok.type === 'LPAREN' || tok.type === 'RBRACKET') &&
      looksLikeRangeAhead(pos)
    ) {
      return parseRangeLiteral(scope);
    }
    if (tok.type === 'LPAREN') {
      consume();
      const val = evalExpr(scope);
      if (peek().type !== 'RPAREN') throw new Error('Expected ")"');
      consume();
      return val;
    }
    if (tok.type === 'LBRACKET') {
      consume();
      const items: unknown[] = [];
      while (peek().type !== 'RBRACKET' && peek().type !== 'EOF') {
        items.push(evalExpr(scope));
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
      const ctxScope: Record<string, unknown> = { ...scope };
      while (peek().type !== 'RBRACE' && peek().type !== 'EOF') {
        const keyTok = consume();
        const key = keyTok.value;
        if (peek().type !== 'COLON') throw new Error(`Expected ":" after "${key}"`);
        consume();
        const val = evalExpr(ctxScope);
        obj[key] = val;
        ctxScope[key] = val;
        if (peek().type === 'COMMA') consume();
        else break;
      }
      if (peek().type !== 'RBRACE') throw new Error('Expected "}"');
      consume();
      return obj;
    }
    if (tok.type === 'TEMPORAL') {
      consume();
      return parseTemporalLiteral(tok.value);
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
        const namedArgs: Record<string, unknown> = {};
        let hasNamed = false;
        while (peek().type !== 'RPAREN' && peek().type !== 'EOF') {
          if (peek().type === 'IDENT' && peek(1).type === 'COLON') {
            hasNamed = true;
            const paramName = consume().value.toLowerCase();
            consume(); // ':'
            namedArgs[paramName] = evalExpr(scope);
          } else {
            args.push(evalExpr(scope));
          }
          if (peek().type === 'COMMA') consume();
          else break;
        }
        if (peek().type !== 'RPAREN') throw new Error(`Expected ")" after ${name}(`);
        consume();
        if (isDry()) {
          const lowerName = name.toLowerCase();
          const scopeTarget = getValueAtPath(scope, name);
          if (
            !FEEL_BUILTIN_FUNCTIONS.has(lowerName) &&
            !isFeelFunction(scopeTarget) &&
            !options.knownFunctions?.has(lowerName)
          ) {
            throw new Error(`Unsupported FEEL function "${name}"`);
          }
          return null;
        }
        const scopeTarget = getValueAtPath(scope, name);
        if (isFeelFunction(scopeTarget)) {
          return scopeTarget.invoke(
            hasNamed ? scopeTarget.params.map((p) => namedArgs[p.toLowerCase()]) : args
          );
        }
        if (hasNamed && args.length === 0) {
          const ordered: unknown[] = [];
          const keys = Object.keys(namedArgs);
          if (name.toLowerCase() === 'substring') {
            ordered.push(namedArgs['string'], namedArgs['start position'], namedArgs['length']);
          } else if (name.toLowerCase() === 'replace') {
            ordered.push(namedArgs['input'], namedArgs['pattern'], namedArgs['replacement'], namedArgs['flags']);
          } else if (name.toLowerCase() === 'matches' || name.toLowerCase() === 'contains' || name.toLowerCase() === 'starts with' || name.toLowerCase() === 'ends with') {
            ordered.push(namedArgs['input'] ?? namedArgs['string'], namedArgs['pattern'] ?? namedArgs['match'], namedArgs['flags']);
          } else {
            keys.forEach((k) => ordered.push(namedArgs[k]));
          }
          return invokeFeelBuiltin(name, ordered);
        }
        return invokeFeelBuiltin(name, args);
      }
      return name in scope ? scope[name] : getValueAtPath(scope, name);
    }
    throw new Error(`Unexpected token "${tok.value || 'end'}" in FEEL expression`);
  };

  const result = evalExpr(context);
  if (peek().type !== 'EOF') {
    throw new Error(`Unexpected trailing token "${peek().value}"`);
  }
  return result;
}

/* ============================================================================
 * FEEL Unary Tests Evaluator & Validator (for DMN Decision Table Cells)
 * ==========================================================================*/

function splitTopLevelFeelComma(input: string): string[] {
  const parts: string[] = [];
  let current = '';
  let quote: string | null = null;
  let depth = 0;

  for (let i = 0; i < input.length; i++) {
    const ch = input[i];
    if (quote) {
      current += ch;
      if (ch === '\\' && i + 1 < input.length) {
        current += input[i + 1];
        i++;
      } else if (ch === quote) {
        quote = null;
      }
      continue;
    }
    if (ch === '"' || ch === "'" || ch === '`') {
      quote = ch;
      current += ch;
      continue;
    }
    if (ch === '(' || ch === '[' || ch === '{') {
      depth++;
      current += ch;
      continue;
    }
    if (ch === ')' || ch === ']' || ch === '}') {
      depth = Math.max(0, depth - 1);
      current += ch;
      continue;
    }
    if (ch === ',' && depth === 0) {
      parts.push(current.trim());
      current = '';
      continue;
    }
    current += ch;
  }
  if (current.trim()) parts.push(current.trim());
  return parts;
}

export function evaluateFeelUnaryTest(
  cellValue: string,
  inputVal: unknown,
  contextVars: Record<string, unknown> = {}
): boolean {
  const trimmed = cellValue.trim();
  if (!trimmed || trimmed === '-') return true;

  let negate = false;
  let inner = trimmed;
  const notMatch = inner.match(/^not\s*\(([\s\S]*)\)$/i);
  if (notMatch) {
    negate = true;
    inner = notMatch[1].trim();
  }

  const parts = splitTopLevelFeelComma(inner);
  const scope: Record<string, unknown> = { ...contextVars, '?': inputVal };

  const matchesAny = parts.some((part) => {
    const p = part.trim();
    if (!p) return false;
    try {
      // Comparison unary test: >= 10, < date("2025-01-01")
      if (/^(>=|<=|>|<)/.test(p)) {
        const opMatch = p.match(/^(>=|<=|>|<)\s*([\s\S]+)$/);
        if (opMatch) {
          const rhs = evaluateFeelExpression(opMatch[2], scope);
          const cmp = compareFeelValues(inputVal, rhs);
          if (Number.isNaN(cmp)) return false;
          if (opMatch[1] === '>=') return cmp >= 0;
          if (opMatch[1] === '<=') return cmp <= 0;
          if (opMatch[1] === '>') return cmp > 0;
          return cmp < 0;
        }
      }

      // Range / interval unary test: [a..b], (a..b], ]a..b[
      if (/^[([\]][\s\S]*\.\.[\s\S]*[\])[]$/.test(p)) {
        const range = evaluateFeelExpression(p, scope);
        if (range instanceof FeelRange) {
          return range.contains(inputVal);
        }
      }

      // Explicit '?' expression e.g. ? > 10 and ? < 20, contains(?, "A")
      if (/\?/.test(p)) {
        return evaluateFeelExpression(p, scope) === true;
      }

      // General FEEL literal / expression value check
      const val = evaluateFeelExpression(p, scope);
      if (val instanceof FeelRange) return val.contains(inputVal);
      if (typeof val === 'boolean' && (p.includes('(') || p.includes(' and ') || p.includes(' or '))) {
        return val === true || feelValuesEqual(inputVal, val);
      }
      return feelValuesEqual(inputVal, val);
    } catch {
      return false;
    }
  });

  return negate ? !matchesAny : matchesAny;
}

export function validateFeelUnaryTestCell(
  cellValue: string,
  enumValues?: string[]
): { valid: boolean; error?: string } {
  const trimmed = cellValue.trim();
  if (!trimmed || trimmed === '-') return { valid: true };

  let inner = trimmed;
  const notMatch = inner.match(/^not\s*\(([\s\S]*)\)$/i);
  if (notMatch) {
    inner = notMatch[1].trim();
    if (!inner) return { valid: false, error: 'Empty "not(...)" unary test.' };
  }

  const parts = splitTopLevelFeelComma(inner);
  if (parts.length === 0) return { valid: false, error: 'Invalid unary test.' };

  for (const part of parts) {
    const p = part.trim();
    if (!p) return { valid: false, error: 'Empty disjunction entry in unary test.' };
    try {
      const dummyScope: Record<string, unknown> = { '?': 1 };
      if (/^(>=|<=|>|<)\s*([\s\S]+)$/.test(p)) {
        const m = p.match(/^(>=|<=|>|<)\s*([\s\S]+)$/)!;
        const syntax = validateFeelExpression(m[2]);
        if (!syntax.valid) {
          return {
            valid: false,
            error: syntax.error || `Invalid FEEL unary test "${p}"`,
          };
        }
        continue;
      }
      const syntax = validateFeelExpression(p);
      if (!syntax.valid) {
        return {
          valid: false,
          error: syntax.error || `Invalid FEEL unary test "${p}"`,
        };
      }
      if (enumValues && enumValues.length > 0 && !p.includes('(')) {
        try {
          const val = evaluateFeelExpression(p, dummyScope);
          if (typeof val === 'string' && !enumValues.includes(val)) {
            return {
              valid: false,
              error: `"${val}" is not in allowed enum values (${enumValues.join(', ')}).`,
            };
          }
        } catch {
          // Ignore runtime evaluation errors on dummy values when syntax is already valid
        }
      }
    } catch (err) {
      return {
        valid: false,
        error: err instanceof Error ? err.message : `Invalid FEEL unary test "${p}"`,
      };
    }
  }
  return { valid: true };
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

function parseRuleOutputValue(
  rawOut: string,
  typeRef: DmnDecisionTable['outputs'][number]['typeRef'],
  evalScope: Record<string, unknown>
): unknown {
  const trimmed = rawOut.trim();
  if (!trimmed) return undefined;
  try {
    const val = evaluateFeelExpression(trimmed, evalScope);
    if (typeRef === 'boolean') return Boolean(val);
    if (typeRef === 'integer' || typeRef === 'long') return Math.trunc(Number(val));
    if (typeRef === 'double') return Number(val);
    if (val instanceof FeelDate || val instanceof FeelTime || val instanceof FeelDateTime || val instanceof FeelDuration || val instanceof FeelYearsMonthsDuration) {
      return val.iso;
    }
    return val;
  } catch {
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
}

export function evaluateSingleDecision(
  decision: DmnDecisionTable,
  contextVars: Record<string, unknown>,
  bkmScope: Record<string, unknown> = {}
): DmnEvaluationResult {
  const errors: string[] = [];
  const resolvedInputs: Record<string, unknown> = {};
  const mergedBaseScope: Record<string, unknown> = { ...bkmScope, ...contextVars };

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
          const evalScope = { ...mergedBaseScope };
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

  const evalScope: Record<string, unknown> = { ...mergedBaseScope };
  for (const col of decision.inputs) {
    const key = getDmnInputKey(col);
    if (col.inputVariable && (!(col.inputVariable in evalScope) || col.inputMode === 'expression')) {
      evalScope[col.inputVariable] = resolvedInputs[key];
    }
  }

  if (decision.decisionKind === 'literalExpression') {
    let finalOutput: Record<string, unknown> | unknown[] | unknown =
      decision.outputs.length <= 1 ? null : {};
    try {
      const evaluated = evaluateFeelExpression(decision.expressionText || '', evalScope);
      const unwrapped =
        evaluated instanceof FeelDate ||
        evaluated instanceof FeelTime ||
        evaluated instanceof FeelDateTime ||
        evaluated instanceof FeelDuration ||
        evaluated instanceof FeelYearsMonthsDuration ||
        evaluated instanceof FeelRange
          ? evaluated.toJSON()
          : evaluated;
      if (decision.outputs.length <= 1) {
        finalOutput = unwrapped;
      } else if (
        unwrapped &&
        typeof unwrapped === 'object' &&
        !Array.isArray(unwrapped)
      ) {
        finalOutput = unwrapped as Record<string, unknown>;
      } else {
        const outKey = decision.outputs[0].name || decision.outputs[0].schemaPath || 'result';
        finalOutput = { [outKey]: unwrapped };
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
      return evaluateFeelUnaryTest(expr, inputVal, evalScope);
    });

    if (allMatch) {
      const outputs: Record<string, unknown> = {};
      for (const outCol of decision.outputs) {
        const rawOut = rule.outputEntries[outCol.id] ?? '';
        outputs[outCol.name || outCol.schemaPath] = parseRuleOutputValue(rawOut, outCol.typeRef, evalScope);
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

  const isSingleOutput = decision.outputs.length === 1;
  const singleOutKey = isSingleOutput
    ? decision.outputs[0].name || decision.outputs[0].schemaPath
    : '';
  let finalOutput: Record<string, unknown> | unknown[] | unknown = isSingleOutput
    ? decision.hitPolicy === 'RULE ORDER' ||
      (decision.hitPolicy === 'COLLECT' && (!decision.aggregation || decision.aggregation === 'NONE'))
      ? []
      : null
    : {};

  if (matchedRules.length > 0) {
    if (decision.hitPolicy === 'COLLECT') {
      if (decision.aggregation && decision.aggregation !== 'NONE' && isSingleOutput) {
        const vals = matchedRules
          .map((m) => Number(m.outputs[singleOutKey]))
          .filter((n) => !Number.isNaN(n));
        if (decision.aggregation === 'SUM') {
          finalOutput = vals.reduce((a, b) => a + b, 0);
        } else if (decision.aggregation === 'COUNT') {
          finalOutput = matchedRules.length;
        } else if (decision.aggregation === 'MIN') {
          finalOutput = vals.length ? Math.min(...vals) : 0;
        } else if (decision.aggregation === 'MAX') {
          finalOutput = vals.length ? Math.max(...vals) : 0;
        }
      } else if (isSingleOutput) {
        finalOutput = matchedRules.map((m) => m.outputs[singleOutKey]);
      } else {
        finalOutput = matchedRules.map((m) => m.outputs);
      }
    } else if (decision.hitPolicy === 'RULE ORDER') {
      finalOutput = isSingleOutput
        ? matchedRules.map((m) => m.outputs[singleOutKey])
        : matchedRules.map((m) => m.outputs);
    } else if (isSingleOutput) {
      finalOutput = matchedRules[0].outputs[singleOutKey];
    } else {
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
 * hydrating DatabaseSource sample records and BKM FEEL functions into the evaluation scope.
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

  // Build BKM callable FEEL functions into scope
  const bkmScope: Record<string, unknown> = {};
  for (const bkm of dmnModel.businessKnowledgeModels || []) {
    if (!bkm.expressionText?.trim()) continue;
    try {
      const fnVal = evaluateFeelExpression(bkm.expressionText, {});
      if (isFeelFunction(fnVal)) {
        if (bkm.name) bkmScope[bkm.name] = fnVal;
        if (bkm.key) bkmScope[bkm.key] = fnVal;
      }
    } catch {
      // Ignore invalid standalone BKM expressions until validated
    }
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

    const evalRes = evaluateSingleDecision(decision, workingVars, bkmScope);
    results.push(evalRes);
    allErrors.push(...evalRes.errors);

    // Write outputs into workingVars at both output schemaPath and output name
    if (
      decision.outputs.length > 1 &&
      !Array.isArray(evalRes.finalOutput) &&
      evalRes.finalOutput &&
      typeof evalRes.finalOutput === 'object'
    ) {
      const outMap = evalRes.finalOutput as Record<string, unknown>;
      for (const outCol of decision.outputs) {
        const val = outMap[outCol.name || outCol.schemaPath];
        if (val !== undefined && outCol.schemaPath) {
          workingVars = setValueAtPath(workingVars, outCol.schemaPath, val);
        }
      }
    } else if (decision.outputs.length === 1 && decision.outputs[0]?.schemaPath && evalRes.finalOutput !== undefined) {
      workingVars = setValueAtPath(workingVars, decision.outputs[0].schemaPath, evalRes.finalOutput);
    }
  }

  return {
    results,
    updatedVars: workingVars,
    errors: allErrors,
  };
}

/* ============================================================================
 * FEEL Expression Parameter Usage & Static Type Analyzer
 * ==========================================================================*/

export type FeelInferredKind =
  | 'integer'
  | 'double'
  | 'number'
  | 'string'
  | 'boolean'
  | 'date'
  | 'datetime'
  | 'time'
  | 'duration'
  | 'list'
  | 'context'
  | 'range'
  | 'function'
  | 'null'
  | 'unknown';

export interface FeelTypeDescriptor {
  kind: FeelInferredKind;
  literalValue?: string | number | boolean;
  enumValues?: string[];
  fields?: Record<string, FeelTypeDescriptor>;
  elementType?: FeelTypeDescriptor;
  union?: FeelTypeDescriptor[];
}

export interface FeelExpressionIssue {
  id: string;
  severity: 'error' | 'warning';
  category:
    | 'syntax'
    | 'unusedInput'
    | 'undeclaredInput'
    | 'inputType'
    | 'inputExpression'
    | 'unusedOutput'
    | 'outputType'
    | 'unknownOutputKey';
  title: string;
  message: string;
  subTargetId?: string;
  suggestedSchemaPath?: string;
}

export interface FeelDecisionAnalysis {
  validSyntax: boolean;
  syntaxError?: string;
  issues: FeelExpressionIssue[];
  usedInputIds: string[];
  unusedInputIds: string[];
  usedOutputIds: string[];
  unusedOutputIds: string[];
  undeclaredReferences: string[];
  inferredReturnType: FeelTypeDescriptor;
}

interface InputScopeNode {
  type?: FeelTypeDescriptor;
  inputId?: string;
  isObjectContainer?: boolean;
  children: Map<string, InputScopeNode>;
}

const ISO_DATE_RE = /^-?\d{4,}-\d{2}-\d{2}$/;
const ISO_DATETIME_RE = /^-?\d{4,}-\d{2}-\d{2}T.+$/;
const ISO_TIME_RE = /^\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:\d{2}|@.*)?$/;

function camundaOrSchemaTypeToFeelType(
  camundaType: string,
  schemaVar?: FlattenedSchemaVariable,
  varByPath?: Map<string, FlattenedSchemaVariable>,
  prefixPath?: string
): FeelTypeDescriptor {
  if (schemaVar) {
    if (schemaVar.type === 'enum') {
      return { kind: 'string', enumValues: schemaVar.enumValues };
    }
    if (schemaVar.type === 'integer') return { kind: 'integer' };
    if (schemaVar.type === 'double') return { kind: 'double' };
    if (schemaVar.type === 'string') return { kind: 'string' };
    if (schemaVar.type === 'boolean') return { kind: 'boolean' };
    if (schemaVar.type === 'date') return { kind: 'date' };
    if (schemaVar.type === 'array') {
      const itemType = schemaVar.field.itemType
        ? camundaOrSchemaTypeToFeelType(schemaVar.field.itemType)
        : { kind: 'unknown' as const };
      return { kind: 'list', elementType: itemType };
    }
    if (schemaVar.type === 'object') {
      const fields: Record<string, FeelTypeDescriptor> = {};
      if (varByPath && prefixPath) {
        const prefixDot = `${prefixPath}.`;
        for (const [p, v] of varByPath.entries()) {
          if (p.startsWith(prefixDot)) {
            const rel = p.slice(prefixDot.length);
            if (!rel.includes('.')) {
              fields[rel] = camundaOrSchemaTypeToFeelType(v.camundaType, v, varByPath, p);
            }
          }
        }
      }
      return { kind: 'context', fields };
    }
  }

  const lower = (camundaType || '').toLowerCase();
  if (lower === 'integer' || lower === 'long') return { kind: 'integer' };
  if (lower === 'double') return { kind: 'double' };
  if (lower === 'boolean') return { kind: 'boolean' };
  if (lower === 'date') return { kind: 'date' };
  if (lower === 'string') return { kind: 'string' };
  return { kind: 'unknown' };
}

function formatFeelTypeLabel(t: FeelTypeDescriptor): string {
  if (t.union && t.union.length > 0) {
    const labels = Array.from(new Set(t.union.map(formatFeelTypeLabel)));
    return labels.join(' | ');
  }
  if (t.enumValues && t.enumValues.length > 0) {
    return `enum (${t.enumValues.join(', ')})`;
  }
  return t.kind;
}

function isNumericKind(k: FeelInferredKind): boolean {
  return k === 'integer' || k === 'double' || k === 'number';
}

function isTemporalKind(k: FeelInferredKind): boolean {
  return k === 'date' || k === 'datetime' || k === 'time' || k === 'duration';
}

function flattenUnion(t: FeelTypeDescriptor): FeelTypeDescriptor[] {
  if (t.union && t.union.length > 0) {
    return t.union.flatMap(flattenUnion);
  }
  return [t];
}

function mergeFeelTypes(a: FeelTypeDescriptor, b: FeelTypeDescriptor): FeelTypeDescriptor {
  if (a.kind === 'null') return b;
  if (b.kind === 'null') return a;
  if (a.kind === 'unknown' || b.kind === 'unknown') {
    const branches = [...flattenUnion(a), ...flattenUnion(b)];
    const known = branches.filter((x) => x.kind !== 'unknown');
    if (known.length === 0) return { kind: 'unknown' };
    return { kind: 'unknown', union: branches };
  }
  if (
    a.kind === b.kind &&
    a.literalValue === undefined &&
    b.literalValue === undefined &&
    !a.union &&
    !b.union &&
    a.kind !== 'context'
  ) {
    return a;
  }
  if (a.kind === 'context' && b.kind === 'context' && !a.union && !b.union) {
    const mergedFields: Record<string, FeelTypeDescriptor> = {};
    const keys = new Set([...Object.keys(a.fields || {}), ...Object.keys(b.fields || {})]);
    for (const k of keys) {
      const fa = a.fields?.[k];
      const fb = b.fields?.[k];
      if (fa && fb) mergedFields[k] = mergeFeelTypes(fa, fb);
      else mergedFields[k] = { kind: 'unknown' };
    }
    return { kind: 'context', fields: mergedFields };
  }
  const combined = [...flattenUnion(a), ...flattenUnion(b)];
  const distinctKinds = Array.from(new Set(combined.map((x) => x.kind)));
  if (distinctKinds.length === 1) {
    return { kind: distinctKinds[0], union: combined };
  }
  if (distinctKinds.every((k) => k === 'integer' || k === 'double' || k === 'number')) {
    return { kind: distinctKinds.includes('double') ? 'double' : 'number', union: combined };
  }
  return { kind: 'unknown', union: combined };
}

function describeRuntimeValueType(val: unknown): FeelTypeDescriptor {
  if (val === null || val === undefined) return { kind: 'null' };
  if (typeof val === 'boolean') return { kind: 'boolean', literalValue: val };
  if (typeof val === 'number') {
    if (Number.isNaN(val)) return { kind: 'unknown' };
    return { kind: Number.isInteger(val) ? 'integer' : 'double', literalValue: val };
  }
  if (typeof val === 'string') return { kind: 'string', literalValue: val };
  if (val instanceof FeelDate) return { kind: 'date' };
  if (val instanceof FeelDateTime) return { kind: 'datetime' };
  if (val instanceof FeelTime) return { kind: 'time' };
  if (val instanceof FeelDuration || val instanceof FeelYearsMonthsDuration) {
    return { kind: 'duration' };
  }
  if (val instanceof FeelRange) return { kind: 'range' };
  if (isFeelFunction(val)) return { kind: 'function' };
  if (Array.isArray(val)) {
    return { kind: 'list' };
  }
  if (typeof val === 'object') {
    const fields: Record<string, FeelTypeDescriptor> = {};
    for (const [k, v] of Object.entries(val as Record<string, unknown>)) {
      fields[k] = describeRuntimeValueType(v);
    }
    return { kind: 'context', fields };
  }
  return { kind: 'unknown' };
}

function checkTypeCompatibility(
  actual: FeelTypeDescriptor,
  expected: FeelTypeDescriptor
): { compatible: boolean; reason?: string } {
  const branches = flattenUnion(actual);
  for (const branch of branches) {
    if (branch.kind === 'null' || branch.kind === 'unknown' || expected.kind === 'unknown') {
      continue;
    }

    if (expected.kind === 'integer') {
      if (branch.kind === 'integer' || branch.kind === 'number') {
        if (
          typeof branch.literalValue === 'number' &&
          !Number.isInteger(branch.literalValue)
        ) {
          return {
            compatible: false,
            reason: `expects integer, got decimal value ${branch.literalValue}`,
          };
        }
        continue;
      }
      return {
        compatible: false,
        reason: `expects integer, got ${formatFeelTypeLabel(branch)}`,
      };
    }

    if (expected.kind === 'double' || expected.kind === 'number') {
      if (isNumericKind(branch.kind)) continue;
      return {
        compatible: false,
        reason: `expects number (${expected.kind}), got ${formatFeelTypeLabel(branch)}`,
      };
    }

    if (expected.kind === 'boolean') {
      if (branch.kind === 'boolean') continue;
      return {
        compatible: false,
        reason: `expects boolean, got ${formatFeelTypeLabel(branch)}`,
      };
    }

    if (expected.kind === 'string') {
      if (branch.kind !== 'string') {
        return {
          compatible: false,
          reason: `expects string, got ${formatFeelTypeLabel(branch)}`,
        };
      }
      if (
        expected.enumValues &&
        expected.enumValues.length > 0 &&
        typeof branch.literalValue === 'string' &&
        !expected.enumValues.includes(branch.literalValue)
      ) {
        return {
          compatible: false,
          reason: `"${branch.literalValue}" is not one of allowed values (${expected.enumValues.join(', ')})`,
        };
      }
      continue;
    }

    if (expected.kind === 'date') {
      if (branch.kind === 'date' || branch.kind === 'datetime') continue;
      if (branch.kind === 'string') {
        if (
          typeof branch.literalValue === 'string' &&
          !ISO_DATE_RE.test(branch.literalValue) &&
          !ISO_DATETIME_RE.test(branch.literalValue)
        ) {
          return {
            compatible: false,
            reason: `expects date (YYYY-MM-DD), got string "${branch.literalValue}"`,
          };
        }
        if (branch.literalValue === undefined) {
          return {
            compatible: false,
            reason: `expects date, got string`,
          };
        }
        continue;
      }
      return {
        compatible: false,
        reason: `expects date, got ${formatFeelTypeLabel(branch)}`,
      };
    }

    if (expected.kind === 'list') {
      if (branch.kind === 'list') continue;
      return {
        compatible: false,
        reason: `expects list, got ${formatFeelTypeLabel(branch)}`,
      };
    }

    if (expected.kind === 'context') {
      if (branch.kind === 'context') continue;
      return {
        compatible: false,
        reason: `expects context { ... }, got ${formatFeelTypeLabel(branch)}`,
      };
    }
  }
  return { compatible: true };
}

function getTemporalPropertyType(prop: string): FeelTypeDescriptor | null {
  const lower = prop.toLowerCase();
  if (
    [
      'year',
      'month',
      'day',
      'weekday',
      'hour',
      'minute',
      'second',
      'days',
      'hours',
      'minutes',
      'seconds',
      'years',
      'months',
    ].includes(lower)
  ) {
    return { kind: 'integer' };
  }
  if (lower === 'date') return { kind: 'date' };
  if (lower === 'time') return { kind: 'time' };
  if (lower === 'start included' || lower === 'end included') return { kind: 'boolean' };
  if (lower === 'start' || lower === 'end') return { kind: 'unknown' };
  return null;
}

interface StaticAnalyzeOptions {
  allowSchemaFallback: boolean;
  knownFunctions: Set<string>;
  varByPath: Map<string, FlattenedSchemaVariable>;
  inputTree: Map<string, InputScopeNode>;
  outputNames: Set<string>;
  inputDataKeys: Set<string>;
  usedInputIds: Set<string>;
  undeclaredReferences: Set<string>;
  issues: FeelExpressionIssue[];
  issuePrefix: string;
  subTargetId?: string;
}

function insertIntoInputTree(
  root: Map<string, InputScopeNode>,
  pathParts: string[],
  type: FeelTypeDescriptor,
  inputId: string,
  isObjectContainer: boolean
) {
  let currentMap = root;
  for (let i = 0; i < pathParts.length; i++) {
    const part = pathParts[i];
    if (!part) continue;
    let node = currentMap.get(part);
    if (!node) {
      node = { children: new Map() };
      currentMap.set(part, node);
    }
    if (i === pathParts.length - 1) {
      node.type = type;
      node.inputId = inputId;
      node.isObjectContainer = isObjectContainer;
    }
    currentMap = node.children;
  }
}

function analyzeFeelExpressionStatic(
  expr: string,
  opts: StaticAnalyzeOptions
): { validSyntax: boolean; syntaxError?: string; inferredType: FeelTypeDescriptor } {
  const trimmed = expr.trim();
  if (!trimmed) {
    return { validSyntax: true, inferredType: { kind: 'unknown' } };
  }

  let tokens: FeelToken[];
  try {
    tokens = tokenizeFeel(trimmed);
  } catch (err) {
    const msg = err instanceof Error ? err.message : `Unable to tokenize FEEL expression "${trimmed}".`;
    return { validSyntax: false, syntaxError: msg, inferredType: { kind: 'unknown' } };
  }

  let pos = 0;
  let filterDepth = 0;
  const reportedIssues = new Set<string>();
  const pushIssue = (issue: FeelExpressionIssue) => {
    const dedupeKey = `${issue.category}:${issue.subTargetId || ''}:${issue.message}`;
    if (reportedIssues.has(dedupeKey)) return;
    reportedIssues.add(dedupeKey);
    opts.issues.push(issue);
  };

  const peek = (offset = 0): FeelToken =>
    tokens[pos + offset] || { type: 'EOF', value: '' };
  const consume = (): FeelToken => tokens[pos++];

  type LocalScope = Map<string, FeelTypeDescriptor>;

  const lookupInputPath = (
    parts: string[]
  ): { found: boolean; type: FeelTypeDescriptor } => {
    let curMap = opts.inputTree;
    let matchedContainer: { inputId: string; prefixParts: string[]; type: FeelTypeDescriptor } | null = null;
    for (let i = 0; i < parts.length; i++) {
      const node = curMap.get(parts[i]);
      if (!node) {
        if (matchedContainer) {
          opts.usedInputIds.add(matchedContainer.inputId);
          const fullPath = parts.join('.');
          const sv = opts.varByPath.get(fullPath);
          if (sv) {
            return {
              found: true,
              type: camundaOrSchemaTypeToFeelType(sv.camundaType, sv, opts.varByPath, fullPath),
            };
          }
          // Walk fields inside object container if available
          let fieldType: FeelTypeDescriptor | undefined = matchedContainer.type;
          for (let j = matchedContainer.prefixParts.length; j < parts.length; j++) {
            fieldType = fieldType?.fields?.[parts[j]];
          }
          if (fieldType) {
            return { found: true, type: fieldType };
          }
          // Temporal property on container
          const lastProp = getTemporalPropertyType(parts[parts.length - 1]);
          if (lastProp) return { found: true, type: lastProp };
          return { found: true, type: { kind: 'unknown' } };
        }
        return { found: false, type: { kind: 'unknown' } };
      }
      if (node.inputId && i === parts.length - 1) {
        opts.usedInputIds.add(node.inputId);
        return { found: true, type: node.type || { kind: 'unknown' } };
      }
      if (node.inputId) {
        matchedContainer = {
          inputId: node.inputId,
          prefixParts: parts.slice(0, i + 1),
          type: node.type || { kind: 'unknown' },
        };
      }
      curMap = node.children;
    }
    if (matchedContainer) {
      opts.usedInputIds.add(matchedContainer.inputId);
      return { found: true, type: matchedContainer.type };
    }
    return { found: false, type: { kind: 'unknown' } };
  };

  const resolveVariableChain = (
    parts: string[],
    localScope: LocalScope
  ): FeelTypeDescriptor => {
    const root = parts[0];
    const fullPath = parts.join('.');

    // 1. Local scope (loop variable, function parameter, context key, item, partial)
    if (localScope.has(root)) {
      let cur = localScope.get(root)!;
      for (let i = 1; i < parts.length; i++) {
        const prop = parts[i];
        if (cur.fields && prop in cur.fields) {
          cur = cur.fields[prop];
        } else if (isTemporalKind(cur.kind) || cur.kind === 'range') {
          cur = getTemporalPropertyType(prop) || { kind: 'unknown' };
        } else {
          cur = { kind: 'unknown' };
        }
      }
      return cur;
    }

    // 2. Declared DMN Input Parameters (handles nested schemaPath + inputVariable alias)
    const inputLookup = lookupInputPath(parts);
    if (inputLookup.found) {
      return inputLookup.type;
    }

    // Also check if root itself is an input (e.g. a date/datetime variable) and parts[1] is a FEEL temporal property
    if (parts.length === 2) {
      const rootLookup = lookupInputPath([root]);
      if (
        rootLookup.found &&
        (isTemporalKind(rootLookup.type.kind) || rootLookup.type.kind === 'range')
      ) {
        const tp = getTemporalPropertyType(parts[1]);
        if (tp) return tp;
      }
    }

    // 3. Schema fallback (for expression-mode inputs, or detecting undeclared schema refs)
    const schemaVar = opts.varByPath.get(fullPath);
    if (schemaVar) {
      const schemaType = camundaOrSchemaTypeToFeelType(
        schemaVar.camundaType,
        schemaVar,
        opts.varByPath,
        fullPath
      );
      if (!opts.allowSchemaFallback) {
        opts.undeclaredReferences.add(fullPath);
        pushIssue({
          id: `${opts.issuePrefix}_undeclared_${fullPath.replace(/[^a-zA-Z0-9_]/g, '_')}`,
          severity: 'warning',
          category: 'undeclaredInput',
          title: `Undeclared input variable "${fullPath}"`,
          message: `Expression references "${fullPath}", which is not declared in Input Parameters.`,
          suggestedSchemaPath: fullPath,
          subTargetId: opts.subTargetId,
        });
      }
      return schemaType;
    }

    // Check if fullPath is a parent prefix of schema fields (an object in schema)
    const isSchemaObjectPrefix = Array.from(opts.varByPath.keys()).some((k) =>
      k.startsWith(`${fullPath}.`)
    );
    if (isSchemaObjectPrefix) {
      const objType = camundaOrSchemaTypeToFeelType(
        'object',
        {
          id: fullPath,
          name: root,
          type: 'object',
          sourceKind: 'process',
          required: false,
        } as never,
        opts.varByPath,
        fullPath
      );
      if (!opts.allowSchemaFallback) {
        opts.undeclaredReferences.add(fullPath);
        pushIssue({
          id: `${opts.issuePrefix}_undeclared_${fullPath.replace(/[^a-zA-Z0-9_]/g, '_')}`,
          severity: 'warning',
          category: 'undeclaredInput',
          title: `Undeclared input variable "${fullPath}"`,
          message: `Expression references "${fullPath}", which is not declared in Input Parameters.`,
          suggestedSchemaPath: fullPath,
          subTargetId: opts.subTargetId,
        });
      }
      return objType;
    }

    // Check if inside list[...] predicate filter with single-segment property name
    if (filterDepth > 0 && parts.length === 1) {
      return { kind: 'unknown' };
    }

    // Check if user accidentally wrote an Output Parameter name as a value expression
    if (opts.outputNames.has(fullPath) || opts.outputNames.has(root)) {
      opts.undeclaredReferences.add(fullPath);
      pushIssue({
        id: `${opts.issuePrefix}_output_used_as_var_${fullPath.replace(/[^a-zA-Z0-9_]/g, '_')}`,
        severity: 'error',
        category: 'undeclaredInput',
        title: `Output "${fullPath}" used as variable`,
        message: `"${fullPath}" is an Output Parameter, not an Input Parameter. In FEEL, return the value directly instead of assigning with "=".`,
        subTargetId: opts.subTargetId,
      });
      return { kind: 'unknown' };
    }

    if (opts.inputDataKeys.has(root)) {
      if (!opts.allowSchemaFallback) {
        opts.undeclaredReferences.add(fullPath);
        pushIssue({
          id: `${opts.issuePrefix}_undeclared_drd_${fullPath.replace(/[^a-zA-Z0-9_]/g, '_')}`,
          severity: 'warning',
          category: 'undeclaredInput',
          title: `Undeclared DRD input "${fullPath}"`,
          message: `Expression references DRD Input Data "${fullPath}", which is not added to Input Parameters.`,
          subTargetId: opts.subTargetId,
        });
      }
      return { kind: 'unknown' };
    }

    // Unknown identifier
    opts.undeclaredReferences.add(fullPath);
    pushIssue({
      id: `${opts.issuePrefix}_unknown_${fullPath.replace(/[^a-zA-Z0-9_]/g, '_')}`,
      severity: 'error',
      category: 'undeclaredInput',
      title: `Unknown variable "${fullPath}"`,
      message: `"${fullPath}" is not defined in Input Parameters or Process Schema.`,
      subTargetId: opts.subTargetId,
    });
    return { kind: 'unknown' };
  };

  const looksLikeRangeAhead = (startIdx: number): boolean => {
    let depth = 0;
    for (let k = startIdx; k < tokens.length; k++) {
      const tk = tokens[k];
      if (tk.type === 'EOF') return false;
      if (tk.type === 'LPAREN' || tk.type === 'LBRACKET') {
        depth++;
      } else if (tk.type === 'DOTDOT' && depth === 1) {
        return true;
      } else if (tk.type === 'RPAREN' || tk.type === 'RBRACKET') {
        if (k === startIdx && tk.type === 'RBRACKET') {
          depth++;
        } else {
          depth--;
          if (depth <= 0) return false;
        }
      }
    }
    return false;
  };

  const parseRangeLiteral = (localScope: LocalScope): FeelTypeDescriptor => {
    consume(); // '[' or '(' or ']'
    parseAdd(localScope);
    if (peek().type !== 'DOTDOT') throw new Error('Expected ".." in FEEL range literal');
    consume();
    parseAdd(localScope);
    const closeTok = peek();
    if (closeTok.type !== 'RBRACKET' && closeTok.type !== 'RPAREN' && closeTok.type !== 'LBRACKET') {
      throw new Error('Expected "]" or ")" closing FEEL range literal');
    }
    consume();
    return { kind: 'range' };
  };

  const parsePositiveUnaryTestAgainst = (
    lhs: FeelTypeDescriptor,
    localScope: LocalScope
  ) => {
    const t = peek();
    if (t.type === 'OP' && ['>', '>=', '<', '<='].includes(t.value)) {
      const op = consume().value;
      const rhs = parseAdd(localScope);
      checkComparisonTypes(lhs, rhs, op);
      return;
    }
    if (
      (t.type === 'LBRACKET' || t.type === 'LPAREN' || t.type === 'RBRACKET') &&
      looksLikeRangeAhead(pos)
    ) {
      parseRangeLiteral(localScope);
      return;
    }
    const candidate = parseAdd(localScope);
    if (candidate.kind !== 'range' && candidate.kind !== 'list') {
      checkComparisonTypes(lhs, candidate, 'in');
    }
  };

  const checkComparisonTypes = (
    lhs: FeelTypeDescriptor,
    rhs: FeelTypeDescriptor,
    op: string
  ) => {
    const lBranches = flattenUnion(lhs);
    const rBranches = flattenUnion(rhs);
    if (
      lBranches.some((x) => x.kind === 'unknown' || x.kind === 'null') ||
      rBranches.some((x) => x.kind === 'unknown' || x.kind === 'null')
    ) {
      return;
    }

    // Enum literal check on '=' / '!=' / 'in'
    if (op === '=' || op === '!=' || op === 'in') {
      for (const lb of lBranches) {
        if (lb.enumValues && lb.enumValues.length > 0) {
          for (const rb of rBranches) {
            if (typeof rb.literalValue === 'string' && !lb.enumValues.includes(rb.literalValue)) {
              pushIssue({
                id: `${opts.issuePrefix}_enum_cmp_${rb.literalValue}`,
                severity: 'warning',
                category: 'inputType',
                title: `Invalid enum comparison value "${rb.literalValue}"`,
                message: `"${rb.literalValue}" is not a valid option (${lb.enumValues.join(', ')}).`,
                subTargetId: opts.subTargetId,
              });
            }
          }
        }
      }
      for (const rb of rBranches) {
        if (rb.enumValues && rb.enumValues.length > 0) {
          for (const lb of lBranches) {
            if (typeof lb.literalValue === 'string' && !rb.enumValues.includes(lb.literalValue)) {
              pushIssue({
                id: `${opts.issuePrefix}_enum_cmp_${lb.literalValue}`,
                severity: 'warning',
                category: 'inputType',
                title: `Invalid enum comparison value "${lb.literalValue}"`,
                message: `"${lb.literalValue}" is not a valid option (${rb.enumValues.join(', ')}).`,
                subTargetId: opts.subTargetId,
              });
            }
          }
        }
      }
    }

    const pairCompatible = (a: FeelTypeDescriptor, b: FeelTypeDescriptor): boolean => {
      if (isNumericKind(a.kind) && isNumericKind(b.kind)) return true;
      if (a.kind === b.kind) {
        if ((op === '<' || op === '<=' || op === '>' || op === '>=') && a.kind === 'boolean') {
          return false;
        }
        return true;
      }
      // Allow date with ISO date string or datetime
      if (
        (a.kind === 'date' && b.kind === 'datetime') ||
        (a.kind === 'datetime' && b.kind === 'date')
      ) {
        return true;
      }
      if (
        a.kind === 'date' &&
        b.kind === 'string' &&
        (b.literalValue === undefined ||
          (typeof b.literalValue === 'string' &&
            (ISO_DATE_RE.test(b.literalValue) || ISO_DATETIME_RE.test(b.literalValue))))
      ) {
        return true;
      }
      if (
        b.kind === 'date' &&
        a.kind === 'string' &&
        (a.literalValue === undefined ||
          (typeof a.literalValue === 'string' &&
            (ISO_DATE_RE.test(a.literalValue) || ISO_DATETIME_RE.test(a.literalValue))))
      ) {
        return true;
      }
      return false;
    };

    const anyValid = lBranches.some((lb) => rBranches.some((rb) => pairCompatible(lb, rb)));
    if (!anyValid) {
      pushIssue({
        id: `${opts.issuePrefix}_cmp_${op}_${lhs.kind}_${rhs.kind}`,
        severity: 'error',
        category: 'inputType',
        title: `Incompatible comparison types (${op})`,
        message: `Cannot compare ${formatFeelTypeLabel(lhs)} with ${formatFeelTypeLabel(rhs)} using "${op}".`,
        subTargetId: opts.subTargetId,
      });
    }
  };

  const checkBuiltinCallTypes = (
    fnLower: string,
    args: FeelTypeDescriptor[]
  ): FeelTypeDescriptor => {
    const requireArgType = (
      argIdx: number,
      predicate: (k: FeelInferredKind) => boolean,
      expectedLabel: string
    ) => {
      const arg = args[argIdx];
      if (!arg) return;
      const branches = flattenUnion(arg);
      if (branches.some((b) => b.kind === 'unknown' || b.kind === 'null' || predicate(b.kind))) {
        return;
      }
      pushIssue({
        id: `${opts.issuePrefix}_fn_${fnLower}_${argIdx}_${arg.kind}`,
        severity: 'error',
        category: 'inputType',
        title: `Type mismatch in ${fnLower}()`,
        message: `Argument #${argIdx + 1} of "${fnLower}(...)" expects ${expectedLabel}, got ${formatFeelTypeLabel(arg)}.`,
        subTargetId: opts.subTargetId,
      });
    };

    switch (fnLower) {
      case 'not':
        requireArgType(0, (k) => k === 'boolean', 'boolean');
        return { kind: 'boolean' };
      case 'is defined':
        return { kind: 'boolean' };
      case 'get or else':
        if (args.length >= 2) return mergeFeelTypes(args[0], args[1]);
        return args[0] || { kind: 'unknown' };
      case 'string':
        return { kind: 'string' };
      case 'number':
        requireArgType(0, (k) => k === 'string' || isNumericKind(k), 'string or number');
        if (args[0] && typeof args[0].literalValue === 'string') {
          const n = Number(args[0].literalValue);
          if (!Number.isNaN(n)) {
            return { kind: Number.isInteger(n) ? 'integer' : 'double', literalValue: n };
          }
        }
        return { kind: 'double' };
      case 'date':
        if (args.length >= 3) {
          requireArgType(0, isNumericKind, 'number');
          requireArgType(1, isNumericKind, 'number');
          requireArgType(2, isNumericKind, 'number');
        } else {
          requireArgType(0, (k) => k === 'string' || k === 'date' || k === 'datetime', 'date or string');
        }
        return { kind: 'date' };
      case 'time':
        if (args.length >= 3) {
          requireArgType(0, isNumericKind, 'number');
          requireArgType(1, isNumericKind, 'number');
          requireArgType(2, isNumericKind, 'number');
        } else {
          requireArgType(0, (k) => k === 'string' || k === 'time' || k === 'datetime', 'time or string');
        }
        return { kind: 'time' };
      case 'date and time':
        return { kind: 'datetime' };
      case 'duration':
      case 'days and time duration':
      case 'years and months duration':
        return { kind: 'duration' };
      case 'now':
        return { kind: 'datetime' };
      case 'today':
        return { kind: 'date' };
      case 'day of year':
      case 'week of year':
        requireArgType(0, (k) => k === 'date' || k === 'datetime' || k === 'string', 'date');
        return { kind: 'integer' };
      case 'day of week':
      case 'month of year':
        requireArgType(0, (k) => k === 'date' || k === 'datetime' || k === 'string', 'date');
        return { kind: 'string' };
      case 'substring':
        requireArgType(0, (k) => k === 'string', 'string');
        requireArgType(1, isNumericKind, 'number');
        if (args[2]) requireArgType(2, isNumericKind, 'number');
        return { kind: 'string' };
      case 'string length':
        requireArgType(0, (k) => k === 'string', 'string');
        return { kind: 'integer' };
      case 'upper case':
      case 'lower case':
      case 'trim':
      case 'substring before':
      case 'substring after':
      case 'replace':
        requireArgType(0, (k) => k === 'string', 'string');
        if (args[1] && (fnLower === 'substring before' || fnLower === 'substring after' || fnLower === 'replace')) {
          requireArgType(1, (k) => k === 'string', 'string');
        }
        if (args[2] && fnLower === 'replace') requireArgType(2, (k) => k === 'string', 'string');
        return { kind: 'string' };
      case 'contains':
      case 'starts with':
      case 'ends with':
      case 'matches':
        requireArgType(0, (k) => k === 'string', 'string');
        requireArgType(1, (k) => k === 'string', 'string');
        return { kind: 'boolean' };
      case 'split':
        requireArgType(0, (k) => k === 'string', 'string');
        if (args[1]) requireArgType(1, (k) => k === 'string', 'string');
        return { kind: 'list', elementType: { kind: 'string' } };
      case 'string join':
        requireArgType(0, (k) => k === 'list', 'list');
        return { kind: 'string' };
      case 'list contains':
        requireArgType(0, (k) => k === 'list', 'list');
        return { kind: 'boolean' };
      case 'count':
        return { kind: 'integer' };
      case 'min':
      case 'max':
        if (args.length === 1 && args[0]?.kind === 'list') {
          return args[0].elementType || { kind: 'unknown' };
        }
        if (args.length > 0) {
          return args.reduce((acc, cur) => mergeFeelTypes(acc, cur));
        }
        return { kind: 'unknown' };
      case 'sum':
      case 'product': {
        for (let i = 0; i < args.length; i++) {
          const a = args[i];
          if (a.kind === 'list') {
            if (a.elementType && a.elementType.kind !== 'unknown' && !isNumericKind(a.elementType.kind)) {
              pushIssue({
                id: `${opts.issuePrefix}_fn_${fnLower}_list_${a.elementType.kind}`,
                severity: 'error',
                category: 'inputType',
                title: `Type mismatch in ${fnLower}()`,
                message: `"${fnLower}(...)" expects a list of numbers, got list of ${formatFeelTypeLabel(a.elementType)}.`,
                subTargetId: opts.subTargetId,
              });
            }
          } else {
            requireArgType(i, isNumericKind, 'number');
          }
        }
        const allInt =
          args.length > 0 &&
          args.every((a) => a.kind === 'integer' || (a.kind === 'list' && a.elementType?.kind === 'integer'));
        return { kind: allInt ? 'integer' : 'double' };
      }
      case 'mean':
      case 'median':
      case 'stddev':
      case 'sqrt':
      case 'log':
      case 'exp':
        if (args.length === 1 && args[0]?.kind === 'list') {
          if (args[0].elementType && args[0].elementType.kind !== 'unknown' && !isNumericKind(args[0].elementType.kind)) {
            pushIssue({
              id: `${opts.issuePrefix}_fn_${fnLower}_list_${args[0].elementType.kind}`,
              severity: 'error',
              category: 'inputType',
              title: `Type mismatch in ${fnLower}()`,
              message: `"${fnLower}(...)" expects numbers, got list of ${formatFeelTypeLabel(args[0].elementType)}.`,
              subTargetId: opts.subTargetId,
            });
          }
        } else {
          for (let i = 0; i < args.length; i++) {
            requireArgType(i, isNumericKind, 'number');
          }
        }
        return { kind: 'double' };
      case 'random number':
        return { kind: 'double' };
      case 'mode':
        return { kind: 'list' };
      case 'all':
      case 'and':
      case 'any':
      case 'or':
        return { kind: 'boolean' };
      case 'decimal':
      case 'floor':
      case 'ceiling':
      case 'round':
      case 'round half up':
      case 'round up':
      case 'round down':
      case 'round half down': {
        requireArgType(0, isNumericKind, 'number');
        if (args[1]) requireArgType(1, isNumericKind, 'integer');
        const scaleArg = args[1];
        const returnsInteger =
          fnLower !== 'decimal' &&
          (!scaleArg || scaleArg.literalValue === 0);
        return { kind: returnsInteger ? 'integer' : 'double' };
      }
      case 'abs':
        requireArgType(0, isNumericKind, 'number');
        return args[0]?.kind === 'integer' ? { kind: 'integer' } : { kind: 'double' };
      case 'modulo':
        requireArgType(0, isNumericKind, 'number');
        requireArgType(1, isNumericKind, 'number');
        return args[0]?.kind === 'integer' && args[1]?.kind === 'integer'
          ? { kind: 'integer' }
          : { kind: 'double' };
      case 'odd':
      case 'even':
        requireArgType(0, isNumericKind, 'number');
        return { kind: 'boolean' };
      case 'index of':
        return { kind: 'list', elementType: { kind: 'integer' } };
      case 'sublist':
      case 'append':
      case 'concatenate':
      case 'insert before':
      case 'remove':
      case 'reverse':
      case 'union':
      case 'distinct values':
      case 'flatten':
      case 'sort':
      case 'list replace':
      case 'partition':
        return { kind: 'list' };
      case 'get entries':
        return { kind: 'list' };
      case 'get value':
        if (args[0]?.kind === 'context' && typeof args[1]?.literalValue === 'string') {
          return args[0].fields?.[args[1].literalValue] || { kind: 'unknown' };
        }
        return { kind: 'unknown' };
      case 'context':
      case 'context put':
      case 'context merge':
        return { kind: 'context' };
      case 'before':
      case 'after':
      case 'meets':
      case 'met by':
      case 'overlaps':
      case 'overlaps before':
      case 'overlaps after':
      case 'finishes':
      case 'finished by':
      case 'includes':
      case 'during':
      case 'starts':
      case 'started by':
      case 'coincides':
        return { kind: 'boolean' };
      default:
        return { kind: 'unknown' };
    }
  };

  const parseExpr = (localScope: LocalScope): FeelTypeDescriptor => {
    const tok = peek();

    // if <cond> then <expr> else <expr>
    if (tok.type === 'KW' && tok.value === 'if') {
      consume();
      const condType = parseOr(localScope);
      const condBranches = flattenUnion(condType);
      if (
        !condBranches.some(
          (b) => b.kind === 'boolean' || b.kind === 'unknown' || b.kind === 'null'
        )
      ) {
        pushIssue({
          id: `${opts.issuePrefix}_if_cond_${condType.kind}`,
          severity: 'error',
          category: 'inputType',
          title: 'Condition in "if ... then ... else" must be boolean',
          message: `The condition evaluates to ${formatFeelTypeLabel(condType)} instead of boolean.`,
          subTargetId: opts.subTargetId,
        });
      }
      if (peek().type !== 'KW' || peek().value !== 'then') {
        throw new Error('Expected "then" in FEEL if expression');
      }
      consume();
      const thenType = parseExpr(localScope);
      if (peek().type !== 'KW' || peek().value !== 'else') {
        throw new Error('Expected "else" in FEEL if expression');
      }
      consume();
      const elseType = parseExpr(localScope);
      return mergeFeelTypes(thenType, elseType);
    }

    // for var in domain [, var2 in domain2] return body
    if (tok.type === 'KW' && tok.value === 'for') {
      consume();
      const readUntilReturnOrComma = (): FeelToken[] => {
        const sub: FeelToken[] = [];
        let depth = 0;
        while (peek().type !== 'EOF') {
          const t = peek();
          if (t.type === 'LPAREN' || t.type === 'LBRACKET' || t.type === 'LBRACE') depth++;
          else if (t.type === 'RPAREN' || t.type === 'RBRACKET' || t.type === 'RBRACE') depth--;
          if (depth === 0 && ((t.type === 'KW' && t.value === 'return') || t.type === 'COMMA')) {
            break;
          }
          sub.push(consume());
        }
        return sub;
      };
      const gens: { varName: string; domainTokens: FeelToken[] }[] = [];
      while (true) {
        if (peek().type !== 'IDENT') {
          throw new Error('Expected loop variable name after "for"');
        }
        const varName = consume().value;
        if (peek().type !== 'KW' || peek().value !== 'in') {
          throw new Error(`Expected "in" after loop variable "${varName}"`);
        }
        consume();
        gens.push({ varName, domainTokens: readUntilReturnOrComma() });
        if (peek().type === 'COMMA') {
          consume();
          continue;
        }
        break;
      }
      if (peek().type !== 'KW' || peek().value !== 'return') {
        throw new Error('Expected "return" in FEEL for expression');
      }
      consume();
      const bodyScope: LocalScope = new Map(localScope);
      bodyScope.set('partial', { kind: 'list' });
      for (const g of gens) {
        if (g.domainTokens.length === 0) {
          throw new Error('Expected iteration domain after "in" in FEEL for expression');
        }
        const dotDotIdx = g.domainTokens.findIndex((t) => t.type === 'DOTDOT');
        if (dotDotIdx > 0) {
          const saved = pos;
          const origL = tokens.splice(0, tokens.length, ...g.domainTokens.slice(0, dotDotIdx), { type: 'EOF', value: '' });
          pos = 0;
          try {
            parseExpr(bodyScope);
            if (peek().type !== 'EOF') throw new Error(`Unexpected token "${peek().value}" in range start`);
          } finally {
            tokens.splice(0, tokens.length, ...origL);
            pos = saved;
          }
          const saved2 = pos;
          const origR = tokens.splice(0, tokens.length, ...g.domainTokens.slice(dotDotIdx + 1), { type: 'EOF', value: '' });
          pos = 0;
          try {
            parseExpr(bodyScope);
            if (peek().type !== 'EOF') throw new Error(`Unexpected token "${peek().value}" in range end`);
          } finally {
            tokens.splice(0, tokens.length, ...origR);
            pos = saved2;
          }
          bodyScope.set(g.varName, { kind: 'integer' });
        } else {
          const saved = pos;
          const orig = tokens.splice(0, tokens.length, ...g.domainTokens, { type: 'EOF', value: '' });
          pos = 0;
          let domainType: FeelTypeDescriptor = { kind: 'unknown' };
          try {
            domainType = parseExpr(bodyScope);
            if (peek().type !== 'EOF') {
              throw new Error(`Unexpected token "${peek().value}" in FEEL for domain`);
            }
          } finally {
            tokens.splice(0, tokens.length, ...orig);
            pos = saved;
          }
          bodyScope.set(
            g.varName,
            domainType.kind === 'list' && domainType.elementType
              ? domainType.elementType
              : { kind: 'unknown' }
          );
        }
      }
      const bodyType = parseExpr(bodyScope);
      return { kind: 'list', elementType: bodyType };
    }

    // some / every var in domain satisfies cond
    if (tok.type === 'KW' && (tok.value === 'some' || tok.value === 'every')) {
      const quant = consume().value;
      const readUntilSatisfiesOrComma = (): FeelToken[] => {
        const sub: FeelToken[] = [];
        let depth = 0;
        while (peek().type !== 'EOF') {
          const t = peek();
          if (t.type === 'LPAREN' || t.type === 'LBRACKET' || t.type === 'LBRACE') depth++;
          else if (t.type === 'RPAREN' || t.type === 'RBRACKET' || t.type === 'RBRACE') depth--;
          if (depth === 0 && ((t.type === 'KW' && t.value === 'satisfies') || t.type === 'COMMA')) {
            break;
          }
          sub.push(consume());
        }
        return sub;
      };
      const gens: { varName: string; domainTokens: FeelToken[] }[] = [];
      while (true) {
        if (peek().type !== 'IDENT') throw new Error(`Expected variable name in "${quant}" expression`);
        const varName = consume().value;
        if (peek().type !== 'KW' || peek().value !== 'in') throw new Error(`Expected "in" after "${varName}"`);
        consume();
        gens.push({ varName, domainTokens: readUntilSatisfiesOrComma() });
        if (peek().type === 'COMMA') {
          consume();
          continue;
        }
        break;
      }
      if (peek().type !== 'KW' || peek().value !== 'satisfies') {
        throw new Error(`Expected "satisfies" in FEEL "${quant}" expression`);
      }
      consume();
      const bodyScope: LocalScope = new Map(localScope);
      for (const g of gens) {
        if (g.domainTokens.length === 0) {
          throw new Error(`Expected domain expression in FEEL "${quant}"`);
        }
        const dotDotIdx = g.domainTokens.findIndex((t) => t.type === 'DOTDOT');
        if (dotDotIdx > 0) {
          bodyScope.set(g.varName, { kind: 'integer' });
        } else {
          const saved = pos;
          const orig = tokens.splice(0, tokens.length, ...g.domainTokens, { type: 'EOF', value: '' });
          pos = 0;
          let domainType: FeelTypeDescriptor = { kind: 'unknown' };
          try {
            domainType = parseExpr(bodyScope);
            if (peek().type !== 'EOF') {
              throw new Error(`Unexpected token "${peek().value}" in FEEL "${quant}" domain`);
            }
          } finally {
            tokens.splice(0, tokens.length, ...orig);
            pos = saved;
          }
          bodyScope.set(
            g.varName,
            domainType.kind === 'list' && domainType.elementType
              ? domainType.elementType
              : { kind: 'unknown' }
          );
        }
      }
      const satType = parseExpr(bodyScope);
      const satBranches = flattenUnion(satType);
      if (
        !satBranches.some((b) => b.kind === 'boolean' || b.kind === 'unknown' || b.kind === 'null')
      ) {
        pushIssue({
          id: `${opts.issuePrefix}_quant_sat_${quant}_${satType.kind}`,
          severity: 'error',
          category: 'inputType',
          title: `Condition after "satisfies" must be boolean`,
          message: `"${quant} ... satisfies ..." condition evaluates to ${formatFeelTypeLabel(satType)}.`,
          subTargetId: opts.subTargetId,
        });
      }
      return { kind: 'boolean' };
    }

    // function(a, b) expr
    if (tok.type === 'KW' && tok.value === 'function') {
      consume();
      if (peek().type !== 'LPAREN') throw new Error('Expected "(" after "function"');
      consume();
      const params: string[] = [];
      while (peek().type !== 'RPAREN' && peek().type !== 'EOF') {
        if (peek().type !== 'IDENT') throw new Error('Expected parameter name in function definition');
        params.push(consume().value);
        if (peek().type === 'COMMA') consume();
        else break;
      }
      if (peek().type !== 'RPAREN') throw new Error('Expected ")" after function parameters');
      consume();
      const bodyStart = pos;
      const bodyTokens: FeelToken[] = [];
      let depth = 0;
      while (peek().type !== 'EOF') {
        const t = peek();
        if (t.type === 'LPAREN' || t.type === 'LBRACKET' || t.type === 'LBRACE') depth++;
        else if (t.type === 'RPAREN' || t.type === 'RBRACKET' || t.type === 'RBRACE') {
          if (depth === 0) break;
          depth--;
        } else if (t.type === 'COMMA' && depth === 0) {
          break;
        }
        bodyTokens.push(consume());
      }
      if (bodyTokens.length === 0) {
        throw new Error(`Expected function body at position ${bodyStart}`);
      }
      const fnScope: LocalScope = new Map(localScope);
      for (const p of params) fnScope.set(p, { kind: 'unknown' });
      const saved = pos;
      const orig = tokens.splice(0, tokens.length, ...bodyTokens, { type: 'EOF', value: '' });
      pos = 0;
      try {
        parseExpr(fnScope);
        if (peek().type !== 'EOF') {
          throw new Error(`Unexpected trailing token "${peek().value}" in function body`);
        }
      } finally {
        tokens.splice(0, tokens.length, ...orig);
        pos = saved;
      }
      return { kind: 'function' };
    }

    return parseOr(localScope);
  };

  const checkLogicalSide = (side: FeelTypeDescriptor, op: 'and' | 'or') => {
    const branches = flattenUnion(side);
    if (
      branches.some((b) => b.kind === 'boolean' || b.kind === 'unknown' || b.kind === 'null')
    ) {
      return;
    }
    pushIssue({
      id: `${opts.issuePrefix}_logic_${op}_${side.kind}`,
      severity: 'error',
      category: 'inputType',
      title: `Logical operator "${op}" expects boolean`,
      message: `Operator "${op}" received ${formatFeelTypeLabel(side)} instead of boolean.`,
      subTargetId: opts.subTargetId,
    });
  };

  const parseOr = (localScope: LocalScope): FeelTypeDescriptor => {
    const left = parseAnd(localScope);
    if (peek().type === 'KW' && peek().value === 'or') {
      checkLogicalSide(left, 'or');
      while (peek().type === 'KW' && peek().value === 'or') {
        consume();
        const right = parseAnd(localScope);
        checkLogicalSide(right, 'or');
      }
      return { kind: 'boolean' };
    }
    return left;
  };

  const parseAnd = (localScope: LocalScope): FeelTypeDescriptor => {
    const left = parseComparison(localScope);
    if (peek().type === 'KW' && peek().value === 'and') {
      checkLogicalSide(left, 'and');
      while (peek().type === 'KW' && peek().value === 'and') {
        consume();
        const right = parseComparison(localScope);
        checkLogicalSide(right, 'and');
      }
      return { kind: 'boolean' };
    }
    return left;
  };

  const parseComparison = (localScope: LocalScope): FeelTypeDescriptor => {
    let left = parseAdd(localScope);
    while (true) {
      const next = peek();
      if (next.type === 'OP' && ['=', '!=', '>', '>=', '<', '<='].includes(next.value)) {
        const op = consume().value;
        const right = parseAdd(localScope);
        checkComparisonTypes(left, right, op);
        left = { kind: 'boolean' };
        continue;
      }
      if (next.type === 'KW' && next.value === 'between') {
        consume();
        const low = parseAdd(localScope);
        if (peek().type !== 'KW' || peek().value !== 'and') {
          throw new Error('Expected "and" in FEEL "between ... and ..." expression');
        }
        consume();
        const high = parseAdd(localScope);
        checkComparisonTypes(left, low, '>=');
        checkComparisonTypes(left, high, '<=');
        left = { kind: 'boolean' };
        continue;
      }
      if (next.type === 'KW' && next.value === 'in') {
        consume();
        if (peek().type === 'LPAREN' && !looksLikeRangeAhead(pos)) {
          consume();
          while (peek().type !== 'RPAREN' && peek().type !== 'EOF') {
            parsePositiveUnaryTestAgainst(left, localScope);
            if (peek().type === 'COMMA') consume();
            else break;
          }
          if (peek().type !== 'RPAREN') throw new Error('Expected ")" after "in (...)"');
          consume();
        } else {
          parsePositiveUnaryTestAgainst(left, localScope);
        }
        left = { kind: 'boolean' };
        continue;
      }
      if (next.type === 'KW' && next.value === 'instance') {
        consume();
        if (peek().type !== 'KW' || peek().value !== 'of') {
          throw new Error('Expected "of" after "instance"');
        }
        consume();
        const typeTok = peek();
        if (typeTok.type !== 'IDENT' && typeTok.type !== 'NULL' && typeTok.type !== 'BOOLEAN') {
          throw new Error('Expected type name after "instance of"');
        }
        consume();
        left = { kind: 'boolean' };
        continue;
      }
      break;
    }
    return left;
  };

  const parseAdd = (localScope: LocalScope): FeelTypeDescriptor => {
    let left = parseMul(localScope);
    while (peek().type === 'OP' && (peek().value === '+' || peek().value === '-')) {
      const op = consume().value;
      const right = parseMul(localScope);
      if (op === '+') {
        const lBranches = flattenUnion(left);
        const rBranches = flattenUnion(right);
        const lHasUnknown = lBranches.some((b) => b.kind === 'unknown' || b.kind === 'null');
        const rHasUnknown = rBranches.some((b) => b.kind === 'unknown' || b.kind === 'null');
        if (lHasUnknown || rHasUnknown) {
          left = { kind: 'unknown' };
          continue;
        }
        if (lBranches.some((b) => b.kind === 'boolean') || rBranches.some((b) => b.kind === 'boolean')) {
          pushIssue({
            id: `${opts.issuePrefix}_add_bool`,
            severity: 'error',
            category: 'inputType',
            title: 'Invalid "+" operand type',
            message: 'Operator "+" cannot be applied to boolean values.',
            subTargetId: opts.subTargetId,
          });
          left = { kind: 'unknown' };
          continue;
        }
        if (
          lBranches.some((b) => b.kind === 'list' || b.kind === 'context') ||
          rBranches.some((b) => b.kind === 'list' || b.kind === 'context')
        ) {
          pushIssue({
            id: `${opts.issuePrefix}_add_complex`,
            severity: 'error',
            category: 'inputType',
            title: 'Invalid "+" operand type',
            message: `Operator "+" cannot be applied to ${formatFeelTypeLabel(left)} and ${formatFeelTypeLabel(right)}.`,
            subTargetId: opts.subTargetId,
          });
          left = { kind: 'unknown' };
          continue;
        }
        if (left.kind === 'string' && right.kind === 'string') {
          const lit =
            typeof left.literalValue === 'string' && typeof right.literalValue === 'string'
              ? `${left.literalValue}${right.literalValue}`
              : undefined;
          left = { kind: 'string', literalValue: lit };
        } else if (left.kind === 'string' || right.kind === 'string') {
          left = { kind: 'string' };
        } else if (left.kind === 'date' || left.kind === 'datetime') {
          if (right.kind !== 'duration') {
            pushIssue({
              id: `${opts.issuePrefix}_add_date_${right.kind}`,
              severity: 'error',
              category: 'inputType',
              title: 'Invalid temporal addition',
              message: `Adding to a ${left.kind} requires a duration, got ${formatFeelTypeLabel(right)}.`,
              subTargetId: opts.subTargetId,
            });
          }
          left = { kind: left.kind };
        } else if (left.kind === 'duration' && right.kind === 'duration') {
          left = { kind: 'duration' };
        } else if (isNumericKind(left.kind) && isNumericKind(right.kind)) {
          if (
            typeof left.literalValue === 'number' &&
            typeof right.literalValue === 'number'
          ) {
            const val = left.literalValue + right.literalValue;
            left = { kind: Number.isInteger(val) && left.kind === 'integer' && right.kind === 'integer' ? 'integer' : 'double', literalValue: val };
          } else if (left.kind === 'integer' && right.kind === 'integer') {
            left = { kind: 'integer' };
          } else if (left.kind === 'double' || right.kind === 'double') {
            left = { kind: 'double' };
          } else {
            left = { kind: 'number' };
          }
        } else {
          left = { kind: 'unknown' };
        }
      } else {
        const lBranches = flattenUnion(left);
        const rBranches = flattenUnion(right);
        const lUnknown = lBranches.some((b) => b.kind === 'unknown' || b.kind === 'null');
        const rUnknown = rBranches.some((b) => b.kind === 'unknown' || b.kind === 'null');
        if (lUnknown || rUnknown) {
          left = { kind: 'unknown' };
          continue;
        }
        const canSubtract =
          (isNumericKind(left.kind) && isNumericKind(right.kind)) ||
          ((left.kind === 'date' || left.kind === 'datetime') &&
            (right.kind === left.kind || right.kind === 'duration')) ||
          (left.kind === 'duration' && right.kind === 'duration');
        if (!canSubtract) {
          pushIssue({
            id: `${opts.issuePrefix}_sub_${left.kind}_${right.kind}`,
            severity: 'error',
            category: 'inputType',
            title: 'Invalid "-" operand type',
            message: `Cannot subtract ${formatFeelTypeLabel(right)} from ${formatFeelTypeLabel(left)}.`,
            subTargetId: opts.subTargetId,
          });
          left = { kind: 'unknown' };
          continue;
        }
        if ((left.kind === 'date' || left.kind === 'datetime') && right.kind === left.kind) {
          left = { kind: 'duration' };
        } else if ((left.kind === 'date' || left.kind === 'datetime') && right.kind === 'duration') {
          left = { kind: left.kind };
        } else if (left.kind === 'duration') {
          left = { kind: 'duration' };
        } else if (
          typeof left.literalValue === 'number' &&
          typeof right.literalValue === 'number'
        ) {
          const val = left.literalValue - right.literalValue;
          left = {
            kind:
              Number.isInteger(val) && left.kind === 'integer' && right.kind === 'integer'
                ? 'integer'
                : 'double',
            literalValue: val,
          };
        } else if (left.kind === 'integer' && right.kind === 'integer') {
          left = { kind: 'integer' };
        } else if (left.kind === 'double' || right.kind === 'double') {
          left = { kind: 'double' };
        } else {
          left = { kind: 'number' };
        }
      }
    }
    return left;
  };

  const parseMul = (localScope: LocalScope): FeelTypeDescriptor => {
    let left = parsePower(localScope);
    while (peek().type === 'OP' && (peek().value === '*' || peek().value === '/')) {
      const op = consume().value;
      const right = parsePower(localScope);
      const lBranches = flattenUnion(left);
      const rBranches = flattenUnion(right);
      const lUnknown = lBranches.some((b) => b.kind === 'unknown' || b.kind === 'null');
      const rUnknown = rBranches.some((b) => b.kind === 'unknown' || b.kind === 'null');

      const validLeft = lUnknown || isNumericKind(left.kind) || left.kind === 'duration';
      const validRight =
        rUnknown || isNumericKind(right.kind) || (op === '*' && right.kind === 'duration');
      if (!validLeft || !validRight) {
        pushIssue({
          id: `${opts.issuePrefix}_mul_${op}_${left.kind}_${right.kind}`,
          severity: 'error',
          category: 'inputType',
          title: `Invalid "${op}" operand type`,
          message: `Arithmetic operator "${op}" expects numbers, got ${formatFeelTypeLabel(left)} and ${formatFeelTypeLabel(right)}.`,
          subTargetId: opts.subTargetId,
        });
        left = { kind: op === '/' ? 'double' : 'number' };
        continue;
      }

      if (left.kind === 'duration' || right.kind === 'duration') {
        left = { kind: 'duration' };
      } else if (op === '*') {
        if (
          typeof left.literalValue === 'number' &&
          typeof right.literalValue === 'number'
        ) {
          const val = left.literalValue * right.literalValue;
          left = {
            kind:
              Number.isInteger(val) && left.kind === 'integer' && right.kind === 'integer'
                ? 'integer'
                : 'double',
            literalValue: val,
          };
        } else if (left.kind === 'integer' && right.kind === 'integer') {
          left = { kind: 'integer' };
        } else if (left.kind === 'double' || right.kind === 'double') {
          left = { kind: 'double' };
        } else {
          left = { kind: 'number' };
        }
      } else {
        // Division
        if (
          typeof left.literalValue === 'number' &&
          typeof right.literalValue === 'number' &&
          right.literalValue !== 0
        ) {
          const val = left.literalValue / right.literalValue;
          left = {
            kind: Number.isInteger(val) ? 'integer' : 'double',
            literalValue: val,
          };
        } else {
          left = { kind: 'double' };
        }
      }
    }
    return left;
  };

  const parsePower = (localScope: LocalScope): FeelTypeDescriptor => {
    const base = parseUnary(localScope);
    if (peek().type === 'OP' && peek().value === '**') {
      consume();
      const exp = parsePower(localScope);
      if (
        (base.kind !== 'unknown' && base.kind !== 'null' && !isNumericKind(base.kind)) ||
        (exp.kind !== 'unknown' && exp.kind !== 'null' && !isNumericKind(exp.kind))
      ) {
        pushIssue({
          id: `${opts.issuePrefix}_pow_${base.kind}_${exp.kind}`,
          severity: 'error',
          category: 'inputType',
          title: 'Invalid "**" operand type',
          message: `Exponentiation "**" expects numbers, got ${formatFeelTypeLabel(base)} and ${formatFeelTypeLabel(exp)}.`,
          subTargetId: opts.subTargetId,
        });
      }
      if (base.kind === 'integer' && exp.kind === 'integer') {
        return { kind: 'integer' };
      }
      return { kind: 'double' };
    }
    return base;
  };

  const parseUnary = (localScope: LocalScope): FeelTypeDescriptor => {
    if (peek().type === 'OP' && (peek().value === '-' || peek().value === '+')) {
      const op = consume().value;
      const val = parseUnary(localScope);
      if (
        val.kind !== 'unknown' &&
        val.kind !== 'null' &&
        !isNumericKind(val.kind) &&
        !(op === '-' && val.kind === 'duration')
      ) {
        pushIssue({
          id: `${opts.issuePrefix}_unary_${op}_${val.kind}`,
          severity: 'error',
          category: 'inputType',
          title: `Invalid unary "${op}" operand`,
          message: `Unary "${op}" expects a number, got ${formatFeelTypeLabel(val)}.`,
          subTargetId: opts.subTargetId,
        });
      }
      if (typeof val.literalValue === 'number') {
        return { kind: val.kind, literalValue: op === '-' ? -val.literalValue : val.literalValue };
      }
      return val;
    }
    return parsePostfix(localScope);
  };

  const parsePostfix = (localScope: LocalScope): FeelTypeDescriptor => {
    // Capture chained identifier.a.b directly if primary starts with IDENT (not function call)
    if (peek().type === 'IDENT' && peek(1).type !== 'LPAREN') {
      const chain: string[] = [consume().value];
      while (peek().type === 'DOT') {
        consume();
        const keyTok = peek();
        if (keyTok.type !== 'IDENT' && keyTok.type !== 'KW' && keyTok.type !== 'STRING') {
          throw new Error('Expected property name after "."');
        }
        chain.push(consume().value);
      }
      let cur = resolveVariableChain(chain, localScope);

      // Continue with any trailing [...], (...) or .prop
      while (true) {
        if (peek().type === 'DOT') {
          consume();
          const keyTok = peek();
          if (keyTok.type !== 'IDENT' && keyTok.type !== 'KW' && keyTok.type !== 'STRING') {
            throw new Error('Expected property name after "."');
          }
          const prop = consume().value;
          if (cur.fields && prop in cur.fields) {
            cur = cur.fields[prop];
          } else if (isTemporalKind(cur.kind) || cur.kind === 'range') {
            cur = getTemporalPropertyType(prop) || { kind: 'unknown' };
          } else {
            cur = { kind: 'unknown' };
          }
          continue;
        }
        if (peek().type === 'LBRACKET') {
          cur = parseBracketAccess(cur, localScope);
          continue;
        }
        if (peek().type === 'LPAREN') {
          cur = parsePostfixCall(cur, localScope);
          continue;
        }
        break;
      }
      return cur;
    }

    let cur = parsePrimary(localScope);
    while (true) {
      if (peek().type === 'DOT') {
        consume();
        const keyTok = peek();
        if (keyTok.type !== 'IDENT' && keyTok.type !== 'KW' && keyTok.type !== 'STRING') {
          throw new Error('Expected property name after "."');
        }
        const prop = consume().value;
        if (cur.fields && prop in cur.fields) {
          cur = cur.fields[prop];
        } else if (isTemporalKind(cur.kind) || cur.kind === 'range') {
          cur = getTemporalPropertyType(prop) || { kind: 'unknown' };
        } else {
          cur = { kind: 'unknown' };
        }
        continue;
      }
      if (peek().type === 'LBRACKET') {
        cur = parseBracketAccess(cur, localScope);
        continue;
      }
      if (peek().type === 'LPAREN') {
        cur = parsePostfixCall(cur, localScope);
        continue;
      }
      break;
    }
    return cur;
  };

  const parseBracketAccess = (
    target: FeelTypeDescriptor,
    localScope: LocalScope
  ): FeelTypeDescriptor => {
    const startPos = pos;
    consume(); // '['
    const filterToks: FeelToken[] = [];
    let depth = 0;
    while (peek().type !== 'EOF') {
      const tk = peek();
      if (tk.type === 'LBRACKET' || tk.type === 'LPAREN' || tk.type === 'LBRACE') depth++;
      else if (tk.type === 'RBRACKET' && depth === 0) break;
      else if (tk.type === 'RBRACKET' || tk.type === 'RPAREN' || tk.type === 'RBRACE') depth--;
      filterToks.push(consume());
    }
    if (peek().type !== 'RBRACKET') {
      throw new Error(`Expected "]" for filter at position ${startPos}`);
    }
    consume();
    if (filterToks.length === 0) return target;

    const filterScope: LocalScope = new Map(localScope);
    filterScope.set(
      'item',
      target.kind === 'list' && target.elementType ? target.elementType : { kind: 'unknown' }
    );
    if (target.kind === 'list' && target.elementType?.fields) {
      for (const [fk, fv] of Object.entries(target.elementType.fields)) {
        filterScope.set(fk, fv);
      }
    }

    const saved = pos;
    const orig = tokens.splice(0, tokens.length, ...filterToks, { type: 'EOF', value: '' });
    pos = 0;
    filterDepth++;
    let innerType: FeelTypeDescriptor = { kind: 'unknown' };
    try {
      innerType = parseExpr(filterScope);
      if (peek().type !== 'EOF') {
        throw new Error(`Unexpected token "${peek().value}" in filter`);
      }
    } finally {
      filterDepth--;
      tokens.splice(0, tokens.length, ...orig);
      pos = saved;
    }

    if (isNumericKind(innerType.kind)) {
      return target.kind === 'list' ? target.elementType || { kind: 'unknown' } : { kind: 'unknown' };
    }
    return target.kind === 'list' ? target : { kind: 'list' };
  };

  const parsePostfixCall = (
    target: FeelTypeDescriptor,
    localScope: LocalScope
  ): FeelTypeDescriptor => {
    consume(); // '('
    while (peek().type !== 'RPAREN' && peek().type !== 'EOF') {
      parseExpr(localScope);
      if (peek().type === 'COMMA') consume();
      else break;
    }
    if (peek().type !== 'RPAREN') throw new Error('Expected ")" after function call');
    consume();
    if (target.kind !== 'function' && target.kind !== 'unknown') {
      pushIssue({
        id: `${opts.issuePrefix}_call_nonfn_${target.kind}`,
        severity: 'error',
        category: 'inputType',
        title: 'Cannot invoke non-function value',
        message: `Value of type ${formatFeelTypeLabel(target)} is not callable as a function.`,
        subTargetId: opts.subTargetId,
      });
    }
    return { kind: 'unknown' };
  };

  const parsePrimary = (localScope: LocalScope): FeelTypeDescriptor => {
    const tok = peek();
    if (
      tok.type === 'KW' &&
      (tok.value === 'if' ||
        tok.value === 'for' ||
        tok.value === 'some' ||
        tok.value === 'every' ||
        tok.value === 'function')
    ) {
      return parseExpr(localScope);
    }
    if (tok.type === 'QUESTION') {
      consume();
      return localScope.get('?') || { kind: 'unknown' };
    }
    if (
      (tok.type === 'LBRACKET' || tok.type === 'LPAREN' || tok.type === 'RBRACKET') &&
      looksLikeRangeAhead(pos)
    ) {
      return parseRangeLiteral(localScope);
    }
    if (tok.type === 'LPAREN') {
      consume();
      const val = parseExpr(localScope);
      if (peek().type !== 'RPAREN') throw new Error('Expected ")"');
      consume();
      return val;
    }
    if (tok.type === 'LBRACKET') {
      consume();
      const itemTypes: FeelTypeDescriptor[] = [];
      while (peek().type !== 'RBRACKET' && peek().type !== 'EOF') {
        itemTypes.push(parseExpr(localScope));
        if (peek().type === 'COMMA') consume();
        else break;
      }
      if (peek().type !== 'RBRACKET') throw new Error('Expected "]"');
      consume();
      const elemType =
        itemTypes.length > 0
          ? itemTypes.reduce((acc, cur) => mergeFeelTypes(acc, cur))
          : { kind: 'unknown' as const };
      return { kind: 'list', elementType: elemType };
    }
    if (tok.type === 'LBRACE') {
      consume();
      const fields: Record<string, FeelTypeDescriptor> = {};
      const ctxScope: LocalScope = new Map(localScope);
      while (peek().type !== 'RBRACE' && peek().type !== 'EOF') {
        const keyTok = consume();
        const key = keyTok.value;
        if (peek().type !== 'COLON') throw new Error(`Expected ":" after "${key}"`);
        consume();
        const valType = parseExpr(ctxScope);
        fields[key] = valType;
        ctxScope.set(key, valType);
        if (peek().type === 'COMMA') consume();
        else break;
      }
      if (peek().type !== 'RBRACE') throw new Error('Expected "}"');
      consume();
      return { kind: 'context', fields };
    }
    if (tok.type === 'TEMPORAL') {
      consume();
      const parsed = parseTemporalLiteral(tok.value);
      if (parsed instanceof FeelDate) return { kind: 'date' };
      if (parsed instanceof FeelDateTime) return { kind: 'datetime' };
      if (parsed instanceof FeelTime) return { kind: 'time' };
      return { kind: 'duration' };
    }
    if (tok.type === 'STRING') {
      consume();
      return { kind: 'string', literalValue: tok.value };
    }
    if (tok.type === 'NUMBER') {
      consume();
      const numVal = Number(tok.value);
      const isDecimal = tok.value.includes('.') && !Number.isInteger(numVal);
      return {
        kind: isDecimal || tok.value.includes('.') ? 'double' : 'integer',
        literalValue: numVal,
      };
    }
    if (tok.type === 'BOOLEAN') {
      consume();
      return { kind: 'boolean', literalValue: tok.value === 'true' };
    }
    if (tok.type === 'NULL') {
      consume();
      return { kind: 'null' };
    }
    if (tok.type === 'IDENT') {
      const name = consume().value;
      if (peek().type === 'LPAREN') {
        consume();
        const argTypes: FeelTypeDescriptor[] = [];
        const namedArgs: Record<string, FeelTypeDescriptor> = {};
        let hasNamed = false;
        while (peek().type !== 'RPAREN' && peek().type !== 'EOF') {
          if (peek().type === 'IDENT' && peek(1).type === 'COLON') {
            hasNamed = true;
            const paramName = consume().value.toLowerCase();
            consume(); // ':'
            namedArgs[paramName] = parseExpr(localScope);
          } else {
            argTypes.push(parseExpr(localScope));
          }
          if (peek().type === 'COMMA') consume();
          else break;
        }
        if (peek().type !== 'RPAREN') throw new Error(`Expected ")" after ${name}(`);
        consume();

        const lowerName = name.toLowerCase();
        if (FEEL_BUILTIN_FUNCTIONS.has(lowerName)) {
          if (hasNamed && argTypes.length === 0) {
            const ordered: FeelTypeDescriptor[] = [];
            if (lowerName === 'substring') {
              ordered.push(
                namedArgs['string'] || { kind: 'unknown' },
                namedArgs['start position'] || { kind: 'unknown' },
                ...(namedArgs['length'] ? [namedArgs['length']] : [])
              );
            } else if (lowerName === 'replace') {
              ordered.push(
                namedArgs['input'] || { kind: 'unknown' },
                namedArgs['pattern'] || { kind: 'unknown' },
                namedArgs['replacement'] || { kind: 'unknown' }
              );
            } else {
              Object.values(namedArgs).forEach((v) => ordered.push(v));
            }
            return checkBuiltinCallTypes(lowerName, ordered);
          }
          return checkBuiltinCallTypes(lowerName, argTypes);
        }

        if (localScope.has(name) || opts.knownFunctions.has(lowerName)) {
          return { kind: 'unknown' };
        }
        const inputLookup = lookupInputPath([name]);
        if (inputLookup.found && inputLookup.type.kind === 'function') {
          return { kind: 'unknown' };
        }
        throw new Error(`Unsupported FEEL function "${name}"`);
      }
      return resolveVariableChain([name], localScope);
    }
    throw new Error(`Unexpected token "${tok.value || 'end'}" in FEEL expression`);
  };

  try {
    const inferredType = parseExpr(new Map());
    if (peek().type !== 'EOF') {
      throw new Error(`Unexpected trailing token "${peek().value}"`);
    }
    return { validSyntax: true, inferredType };
  } catch (err) {
    return {
      validSyntax: false,
      syntaxError: err instanceof Error ? err.message : `Unable to parse FEEL expression "${trimmed}".`,
      inferredType: { kind: 'unknown' },
    };
  }
}

export function analyzeFeelDecisionExpression(
  decision: DmnDecisionTable,
  dmnModel: DmnModel,
  varByPath: Map<string, FlattenedSchemaVariable>,
  evaluatedValue?: unknown
): FeelDecisionAnalysis {
  const knownFunctions = new Set<string>();
  for (const bkm of dmnModel.businessKnowledgeModels || []) {
    if (bkm.name?.trim()) knownFunctions.add(bkm.name.trim().toLowerCase());
    if (bkm.key?.trim()) knownFunctions.add(bkm.key.trim().toLowerCase());
  }
  const inputDataKeys = new Set<string>(
    (dmnModel.inputData || []).map((i) => i.key).filter(Boolean)
  );

  const outputNames = new Set<string>();
  for (const out of decision.outputs) {
    if (out.name?.trim()) outputNames.add(out.name.trim());
    if (out.schemaPath?.trim()) {
      outputNames.add(out.schemaPath.trim());
      const leaf = out.schemaPath.trim().split('.').pop();
      if (leaf) outputNames.add(leaf);
    }
  }

  const inputTree = new Map<string, InputScopeNode>();
  const usedInputIds = new Set<string>();
  const undeclaredReferences = new Set<string>();
  const issues: FeelExpressionIssue[] = [];

  // Build hierarchical input scope and validate any expression-mode inputs
  for (const inp of decision.inputs) {
    if (inp.inputMode === 'expression') {
      const exprText = (inp.inputExpression || '').trim();
      const exprType = camundaOrSchemaTypeToFeelType(inp.typeRef);
      const key = (inp.inputVariable || inp.label || inp.id).trim();
      if (key) {
        insertIntoInputTree(inputTree, [key], exprType, inp.id, false);
      }
      if (exprText) {
        const exprRes = analyzeFeelExpressionStatic(exprText, {
          allowSchemaFallback: true,
          knownFunctions,
          varByPath,
          inputTree,
          outputNames,
          inputDataKeys,
          usedInputIds,
          undeclaredReferences: new Set(),
          issues,
          issuePrefix: `diag_expr_inexpr_${decision.id}_${inp.id}`,
          subTargetId: inp.id,
        });
        if (exprRes.validSyntax) {
          const compat = checkTypeCompatibility(exprRes.inferredType, exprType);
          if (!compat.compatible) {
            issues.push({
              id: `diag_expr_inexpr_type_${decision.id}_${inp.id}`,
              severity: 'error',
              category: 'inputType',
              title: `Input expression type mismatch "${inp.inputVariable || inp.label || inp.id}"`,
              message: `Input expression evaluates to ${formatFeelTypeLabel(exprRes.inferredType)}, but column type is "${inp.typeRef}" (${compat.reason}).`,
              subTargetId: inp.id,
            });
          }
        } else {
          issues.push({
            id: `diag_expr_inexpr_syntax_${decision.id}_${inp.id}`,
            severity: 'error',
            category: 'inputExpression',
            title: `Invalid input expression "${inp.inputVariable || inp.label || inp.id}"`,
            message: exprRes.syntaxError || 'Unable to parse input FEEL expression.',
            subTargetId: inp.id,
          });
        }
      }
      continue;
    }

    const schemaVar = inp.schemaPath ? varByPath.get(inp.schemaPath) : undefined;
    const typeDesc = camundaOrSchemaTypeToFeelType(
      schemaVar?.camundaType || inp.typeRef,
      schemaVar,
      varByPath,
      inp.schemaPath
    );
    const isObj = schemaVar?.type === 'object';
    if (inp.schemaPath?.trim()) {
      insertIntoInputTree(
        inputTree,
        inp.schemaPath.trim().split('.').filter(Boolean),
        typeDesc,
        inp.id,
        isObj
      );
    }
    const varAlias = inp.inputVariable?.trim();
    if (varAlias && varAlias !== inp.schemaPath?.trim()) {
      // Only add short alias if it won't overwrite a differently bound schema root
      const existing = inputTree.get(varAlias);
      if (!existing || (!existing.inputId && existing.children.size === 0)) {
        insertIntoInputTree(inputTree, [varAlias], typeDesc, inp.id, isObj);
      }
    }
  }

  const exprText = (decision.expressionText || '').trim();
  if (!exprText) {
    return {
      validSyntax: true,
      issues,
      usedInputIds: Array.from(usedInputIds),
      unusedInputIds: decision.inputs.map((i) => i.id).filter((id) => !usedInputIds.has(id)),
      usedOutputIds: [],
      unusedOutputIds: decision.outputs.map((o) => o.id),
      undeclaredReferences: Array.from(undeclaredReferences),
      inferredReturnType: { kind: 'unknown' },
    };
  }

  const mainRes = analyzeFeelExpressionStatic(exprText, {
    allowSchemaFallback: false,
    knownFunctions,
    varByPath,
    inputTree,
    outputNames,
    inputDataKeys,
    usedInputIds,
    undeclaredReferences,
    issues,
    issuePrefix: `diag_expr_${decision.id}`,
  });

  if (!mainRes.validSyntax) {
    return {
      validSyntax: false,
      syntaxError: mainRes.syntaxError,
      issues,
      usedInputIds: Array.from(usedInputIds),
      unusedInputIds: decision.inputs.map((i) => i.id).filter((id) => !usedInputIds.has(id)),
      usedOutputIds: [],
      unusedOutputIds: decision.outputs.map((o) => o.id),
      undeclaredReferences: Array.from(undeclaredReferences),
      inferredReturnType: { kind: 'unknown' },
    };
  }

  // Check unused Input Parameters
  const unusedInputIds: string[] = [];
  for (const inp of decision.inputs) {
    if (!usedInputIds.has(inp.id)) {
      unusedInputIds.push(inp.id);
      const label = inp.schemaPath || inp.inputVariable || inp.label || inp.id;
      issues.push({
        id: `diag_expr_unused_in_${decision.id}_${inp.id}`,
        severity: 'warning',
        category: 'unusedInput',
        title: `Unused input parameter "${label}"`,
        message: `Input "${label}" is configured on "${decision.name}" but never referenced in the expression.`,
        subTargetId: inp.id,
      });
    }
  }

  // Check Output Parameters usage & type compatibility
  const usedOutputIds = new Set<string>();
  const getExpectedOutputType = (out: DmnDecisionTable['outputs'][number]): FeelTypeDescriptor => {
    const sv = out.schemaPath ? varByPath.get(out.schemaPath) : undefined;
    const base = camundaOrSchemaTypeToFeelType(sv?.camundaType || out.typeRef, sv, varByPath, out.schemaPath);
    if (!base.enumValues && out.allowedValues && out.allowedValues.length > 0) {
      return { ...base, enumValues: out.allowedValues };
    }
    return base;
  };

  const getOutputKeys = (out: DmnDecisionTable['outputs'][number]): string[] => {
    const keys: string[] = [];
    if (out.name?.trim()) keys.push(out.name.trim());
    if (out.schemaPath?.trim()) {
      const leaf = out.schemaPath.trim().split('.').pop();
      if (leaf && !keys.includes(leaf)) keys.push(leaf);
      if (!keys.includes(out.schemaPath.trim())) keys.push(out.schemaPath.trim());
    }
    return keys;
  };

  const runtimeDesc =
    evaluatedValue !== undefined ? describeRuntimeValueType(evaluatedValue) : undefined;

  if (decision.outputs.length === 1) {
    const out = decision.outputs[0];
    usedOutputIds.add(out.id);
    const outLabel = out.name || out.schemaPath || out.label || 'output';
    const expectedType = getExpectedOutputType(out);

    const staticCompat = checkTypeCompatibility(mainRes.inferredType, expectedType);
    if (!staticCompat.compatible) {
      issues.push({
        id: `diag_expr_out_type_${decision.id}_${out.id}`,
        severity: 'error',
        category: 'outputType',
        title: `Output type mismatch for "${outLabel}"`,
        message: `Output "${outLabel}" ${staticCompat.reason} (expression returns ${formatFeelTypeLabel(mainRes.inferredType)}).`,
        subTargetId: out.id,
      });
    } else if (runtimeDesc && runtimeDesc.kind !== 'null' && runtimeDesc.kind !== 'unknown') {
      const runtimeCompat = checkTypeCompatibility(runtimeDesc, expectedType);
      if (!runtimeCompat.compatible) {
        issues.push({
          id: `diag_expr_out_runtime_type_${decision.id}_${out.id}`,
          severity: 'error',
          category: 'outputType',
          title: `Output value mismatch for "${outLabel}"`,
          message: `Evaluated output for "${outLabel}" ${runtimeCompat.reason}.`,
          subTargetId: out.id,
        });
      }
    }
  } else if (decision.outputs.length > 1) {
    const staticBranches = flattenUnion(mainRes.inferredType).filter(
      (b) => b.kind !== 'null' && b.kind !== 'unknown'
    );
    const allContextKeys = new Set<string>();
    const contextBranches = staticBranches.filter((b) => b.kind === 'context');
    const nonContextBranches = staticBranches.filter((b) => b.kind !== 'context');

    if (nonContextBranches.length > 0) {
      const expectedKeys = decision.outputs
        .map((o) => o.name || o.schemaPath?.split('.').pop() || o.label)
        .filter(Boolean);
      issues.push({
        id: `diag_expr_multi_out_shape_${decision.id}`,
        severity: 'error',
        category: 'unusedOutput',
        title: `Expression must return a context { ... } for ${decision.outputs.length} outputs`,
        message: `Multiple Output Parameters (${expectedKeys.join(', ')}) require returning a FEEL context { ${expectedKeys.map((k) => `${k}: ...`).join(', ')} }, got ${formatFeelTypeLabel(nonContextBranches[0])}.`,
      });
    } else if (
      contextBranches.length === 0 &&
      runtimeDesc &&
      runtimeDesc.kind !== 'null' &&
      runtimeDesc.kind !== 'unknown' &&
      runtimeDesc.kind !== 'context'
    ) {
      const expectedKeys = decision.outputs
        .map((o) => o.name || o.schemaPath?.split('.').pop() || o.label)
        .filter(Boolean);
      issues.push({
        id: `diag_expr_multi_out_runtime_shape_${decision.id}`,
        severity: 'error',
        category: 'unusedOutput',
        title: `Expression must return a context { ... } for ${decision.outputs.length} outputs`,
        message: `Multiple Output Parameters (${expectedKeys.join(', ')}) require returning a FEEL context { ... }.`,
      });
    }

    const effectiveContextBranches =
      contextBranches.length > 0
        ? contextBranches
        : runtimeDesc?.kind === 'context'
        ? [runtimeDesc]
        : [];

    if (effectiveContextBranches.length > 0) {
      for (const cb of effectiveContextBranches) {
        Object.keys(cb.fields || {}).forEach((k) => allContextKeys.add(k));
      }

      const matchedContextKeys = new Set<string>();
      for (const out of decision.outputs) {
        const keys = getOutputKeys(out);
        const outLabel = keys[0] || out.label || out.id;
        const expectedType = getExpectedOutputType(out);

        const branchMatches = effectiveContextBranches.map((cb) => {
          const hitKey = keys.find((k) => cb.fields && k in cb.fields);
          return hitKey ? { key: hitKey, type: cb.fields![hitKey] } : null;
        });

        const presentCount = branchMatches.filter(Boolean).length;
        if (presentCount === 0) {
          issues.push({
            id: `diag_expr_unused_out_${decision.id}_${out.id}`,
            severity: 'error',
            category: 'unusedOutput',
            title: `Missing output parameter "${outLabel}"`,
            message: `Output "${outLabel}" is not set in the returned FEEL context { ... }.`,
            subTargetId: out.id,
          });
        } else {
          usedOutputIds.add(out.id);
          branchMatches.forEach((m) => {
            if (m) matchedContextKeys.add(m.key);
          });
          if (presentCount < effectiveContextBranches.length) {
            issues.push({
              id: `diag_expr_partial_out_${decision.id}_${out.id}`,
              severity: 'warning',
              category: 'unusedOutput',
              title: `Output "${outLabel}" missing in a branch`,
              message: `Output "${outLabel}" is not populated in all conditional branches of the returned context.`,
              subTargetId: out.id,
            });
          }
          // Check type on every present branch
          for (const m of branchMatches) {
            if (!m) continue;
            const compat = checkTypeCompatibility(m.type, expectedType);
            if (!compat.compatible) {
              issues.push({
                id: `diag_expr_out_type_${decision.id}_${out.id}`,
                severity: 'error',
                category: 'outputType',
                title: `Output type mismatch for "${outLabel}"`,
                message: `Context property "${m.key}" ${compat.reason} (got ${formatFeelTypeLabel(m.type)}).`,
                subTargetId: out.id,
              });
              break;
            }
          }
          // Also check runtime context field if runtimeDesc is available
          if (runtimeDesc?.kind === 'context' && runtimeDesc.fields) {
            const hitKey = keys.find((k) => runtimeDesc.fields && k in runtimeDesc.fields);
            if (hitKey) {
              const rCompat = checkTypeCompatibility(runtimeDesc.fields[hitKey], expectedType);
              if (!rCompat.compatible) {
                issues.push({
                  id: `diag_expr_out_runtime_type_${decision.id}_${out.id}`,
                  severity: 'error',
                  category: 'outputType',
                  title: `Output value mismatch for "${outLabel}"`,
                  message: `Evaluated context property "${hitKey}" ${rCompat.reason}.`,
                  subTargetId: out.id,
                });
              }
            }
          }
        }
      }

      // Check unknown extra keys in returned context
      const expectedKeyHints = decision.outputs
        .map((o) => o.name || o.schemaPath?.split('.').pop() || o.label)
        .filter(Boolean);
      for (const k of allContextKeys) {
        if (!matchedContextKeys.has(k)) {
          issues.push({
            id: `diag_expr_extra_out_${decision.id}_${k.replace(/[^a-zA-Z0-9_]/g, '_')}`,
            severity: 'warning',
            category: 'unknownOutputKey',
            title: `Unknown output key "${k}"`,
            message: `Context key "${k}" does not match any declared Output Parameter (${expectedKeyHints.join(', ')}).`,
          });
        }
      }
    }
  }

  const unusedOutputIds = decision.outputs
    .map((o) => o.id)
    .filter((id) => !usedOutputIds.has(id));

  return {
    validSyntax: true,
    issues,
    usedInputIds: Array.from(usedInputIds),
    unusedInputIds,
    usedOutputIds: Array.from(usedOutputIds),
    unusedOutputIds,
    undeclaredReferences: Array.from(undeclaredReferences),
    inferredReturnType: mainRes.inferredType,
  };
}

