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
