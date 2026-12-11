import type { FormulaDef } from '../types/session.js';

export type FormulaErrorCode =
  | 'EMPTY_EXPRESSION'
  | 'EXPRESSION_TOO_LONG'
  | 'EXPRESSION_TOO_COMPLEX'
  | 'UNEXPECTED_CHAR'
  | 'UNEXPECTED_TOKEN'
  | 'MAX_DEPTH_EXCEEDED'
  | 'UNKNOWN_VARIABLE'
  | 'NON_FINITE_VARIABLE'
  | 'UNKNOWN_FUNCTION'
  | 'INVALID_ARITY'
  | 'REVERSED_CLAMP_BOUNDS'
  | 'DIVISION_BY_ZERO'
  | 'NON_FINITE_RESULT';

export interface FormulaEvalOptions {
  /** 最大表达式字符数（默认 500，与 FormulaDefSchema 一致） */
  maxLength?: number;
  /** 最大词法 Token 数量（默认 256） */
  maxTokens?: number;
  /** 最大递归嵌套深度（涵盖括号、连续一元运算符与函数嵌套，默认 64） */
  maxDepth?: number;
  /** clamp(v, lo, hi) 上下界反转策略：'normalize' 自动交换并告警（默认），'error' 报错 */
  reversedClamp?: 'normalize' | 'error';
  /** 除零策略：'zero' 按 0 兜底并告警（默认），'error' 报错 */
  divisionByZero?: 'zero' | 'error';
}

export type FormulaEvalResult =
  | { ok: true; value: number; warnings: string[] }
  | { ok: false; code: FormulaErrorCode; message: string; warnings: string[] };

export interface FormulaTrace {
  key: string;
  targetKey: string;
  expression: string;
  ok: boolean;
  value?: number;
  code?: FormulaErrorCode;
  error?: string;
  warnings: string[];
}

export interface FormulaBatchResult {
  values: Record<string, number>;
  traces: FormulaTrace[];
}

type Token =
  | { type: 'number'; value: number; pos: number }
  | { type: 'ident'; name: string; pos: number }
  | { type: 'op'; op: '+' | '-' | '*' | '/'; pos: number }
  | { type: 'lparen' | 'rparen' | 'comma'; pos: number };

const DEFAULT_MAX_LENGTH = 500;
const DEFAULT_MAX_TOKENS = 256;
const DEFAULT_MAX_DEPTH = 64;
const NUMBER_RE = /^(?:\d+(?:\.\d+)?|\.\d+)(?:[eE][+-]?\d+)?/;
const IDENT_RE = /^[\p{L}_][\p{L}\p{N}_]*/u;
const PUNCT_MAP: Readonly<Record<string, 'lparen' | 'rparen' | 'comma'>> = {
  '(': 'lparen',
  ')': 'rparen',
  ',': 'comma',
};

class FormulaParseError extends Error {
  readonly code: FormulaErrorCode;
  constructor(code: FormulaErrorCode, message: string) {
    super(message);
    this.code = code;
  }
}

function normalizeZero(n: number): number {
  return Object.is(n, -0) ? 0 : n;
}

function tokenize(expression: string, maxLength: number, maxTokens: number): Token[] {
  if (expression.trim().length === 0) {
    throw new FormulaParseError('EMPTY_EXPRESSION', '公式表达式不能为空');
  }
  if (expression.length > maxLength) {
    throw new FormulaParseError(
      'EXPRESSION_TOO_LONG',
      `公式长度 ${expression.length} 超过上限 ${maxLength}`,
    );
  }

  const tokens: Token[] = [];
  let idx = 0;
  while (idx < expression.length) {
    const ch = expression[idx]!;
    if (/\s/.test(ch)) {
      idx += 1;
      continue;
    }
    if (tokens.length >= maxTokens) {
      throw new FormulaParseError('EXPRESSION_TOO_COMPLEX', `公式 Token 数量超过上限 ${maxTokens}`);
    }
    if (ch === '+' || ch === '-' || ch === '*' || ch === '/') {
      tokens.push({ type: 'op', op: ch, pos: idx });
      idx += 1;
      continue;
    }
    const punct = PUNCT_MAP[ch];
    if (punct) {
      tokens.push({ type: punct, pos: idx });
      idx += 1;
      continue;
    }
    const slice = expression.slice(idx);
    const numMatch = NUMBER_RE.exec(slice);
    if (numMatch) {
      const raw = numMatch[0];
      if (expression[idx + raw.length] === '.') {
        throw new FormulaParseError('UNEXPECTED_CHAR', `位置 ${idx + raw.length} 出现多余小数点`);
      }
      const value = Number(raw);
      if (!Number.isFinite(value)) {
        throw new FormulaParseError('NON_FINITE_RESULT', `数字字面量 "${raw}" 超出有限范围`);
      }
      tokens.push({ type: 'number', value, pos: idx });
      idx += raw.length;
      continue;
    }
    const identMatch = IDENT_RE.exec(slice);
    if (identMatch) {
      tokens.push({ type: 'ident', name: identMatch[0], pos: idx });
      idx += identMatch[0].length;
      continue;
    }
    throw new FormulaParseError('UNEXPECTED_CHAR', `位置 ${idx} 出现不支持的字符 "${ch}"`);
  }
  return tokens;
}

class FormulaParser {
  private cursor = 0;
  private depth = 0;
  readonly warnings: string[] = [];

  constructor(
    private readonly tokens: Token[],
    private readonly vars: Readonly<Record<string, number>>,
    private readonly opts: Required<
      Pick<FormulaEvalOptions, 'maxDepth' | 'reversedClamp' | 'divisionByZero'>
    >,
  ) {}

  parseAll(): number {
    const result = this.parseExpression();
    if (this.cursor < this.tokens.length) {
      throw new FormulaParseError(
        'UNEXPECTED_TOKEN',
        `位置 ${this.tokens[this.cursor]!.pos} 存在多余词法单元`,
      );
    }
    return normalizeZero(this.assertFinite(result));
  }

  private peek(): Token | undefined {
    return this.tokens[this.cursor];
  }

  private consume(): Token {
    const token = this.tokens[this.cursor];
    if (!token) throw new FormulaParseError('UNEXPECTED_TOKEN', '表达式提前结束');
    this.cursor += 1;
    return token;
  }

  private withDepth<T>(fn: () => T): T {
    this.depth += 1;
    if (this.depth > this.opts.maxDepth) {
      throw new FormulaParseError(
        'MAX_DEPTH_EXCEEDED',
        `公式嵌套深度超过上限 ${this.opts.maxDepth}`,
      );
    }
    try {
      return fn();
    } finally {
      this.depth -= 1;
    }
  }

  private assertFinite(value: number): number {
    if (!Number.isFinite(value)) {
      throw new FormulaParseError('NON_FINITE_RESULT', '运算结果超出有限数值范围');
    }
    return value;
  }

  private parseExpression(): number {
    let left = this.parseTerm();
    while (true) {
      const next = this.peek();
      if (!next || next.type !== 'op' || (next.op !== '+' && next.op !== '-')) break;
      this.consume();
      const right = this.parseTerm();
      left = this.assertFinite(next.op === '+' ? left + right : left - right);
    }
    return left;
  }

  private parseTerm(): number {
    let left = this.parseUnary();
    while (true) {
      const next = this.peek();
      if (!next || next.type !== 'op' || (next.op !== '*' && next.op !== '/')) break;
      this.consume();
      const right = this.parseUnary();
      if (next.op === '*') {
        left = this.assertFinite(left * right);
      } else if (right === 0) {
        if (this.opts.divisionByZero === 'error') {
          throw new FormulaParseError('DIVISION_BY_ZERO', '公式运算发生除以零');
        }
        this.warnings.push('公式运算遇到除数为 0，已按 0 兜底');
        left = 0;
      } else {
        left = this.assertFinite(left / right);
      }
    }
    return left;
  }

  private parseUnary(): number {
    const next = this.peek();
    if (next && next.type === 'op' && (next.op === '+' || next.op === '-')) {
      this.consume();
      return this.withDepth(() => {
        const inner = this.parseUnary();
        return next.op === '-' ? this.assertFinite(-inner) : inner;
      });
    }
    return this.parsePrimary();
  }

  private parsePrimary(): number {
    const token = this.peek();
    if (!token) throw new FormulaParseError('UNEXPECTED_TOKEN', '缺少操作数');
    if (token.type === 'number') {
      this.consume();
      return token.value;
    }
    if (token.type === 'lparen') {
      this.consume();
      return this.withDepth(() => {
        const inner = this.parseExpression();
        const closing = this.peek();
        if (!closing || closing.type !== 'rparen') {
          throw new FormulaParseError(
            'UNEXPECTED_TOKEN',
            `位置 ${token.pos} 的左括号缺少闭合右括号`,
          );
        }
        this.consume();
        return inner;
      });
    }
    if (token.type === 'ident') {
      this.consume();
      const after = this.peek();
      if (after && after.type === 'lparen') return this.parseFunctionCall(token.name, after.pos);
      if (!Object.prototype.hasOwnProperty.call(this.vars, token.name)) {
        throw new FormulaParseError('UNKNOWN_VARIABLE', `未找到变量 "${token.name}"`);
      }
      const val = this.vars[token.name]!;
      if (typeof val !== 'number' || !Number.isFinite(val)) {
        throw new FormulaParseError('NON_FINITE_VARIABLE', `变量 "${token.name}" 的值不是有限数字`);
      }
      return val;
    }
    throw new FormulaParseError('UNEXPECTED_TOKEN', `位置 ${token.pos} 出现意外语法单元`);
  }

  private parseFunctionCall(name: string, lparenPos: number): number {
    this.consume();
    return this.withDepth(() => {
      const args: number[] = [];
      if (this.peek()?.type === 'rparen') {
        throw new FormulaParseError('INVALID_ARITY', `函数 ${name}() 至少需要 1 个参数`);
      }
      while (true) {
        args.push(this.parseExpression());
        const sep = this.peek();
        if (sep?.type === 'comma') {
          this.consume();
          continue;
        }
        if (sep?.type === 'rparen') {
          this.consume();
          break;
        }
        throw new FormulaParseError(
          'UNEXPECTED_TOKEN',
          `位置 ${lparenPos} 的函数 ${name} 缺少闭合括号`,
        );
      }
      return this.applyBuiltin(name, args);
    });
  }

  private applyBuiltin(rawName: string, args: number[]): number {
    const fn = rawName.toLowerCase();
    switch (fn) {
      case 'min':
        return Math.min(...args);
      case 'max':
        return Math.max(...args);
      case 'abs':
        return this.assertSingleArg(rawName, args, Math.abs);
      case 'floor':
        return this.assertSingleArg(rawName, args, Math.floor);
      case 'ceil':
        return this.assertSingleArg(rawName, args, Math.ceil);
      case 'round':
        return this.assertSingleArg(rawName, args, Math.round);
      case 'clamp': {
        if (args.length !== 3) {
          throw new FormulaParseError(
            'INVALID_ARITY',
            `函数 clamp 需要恰好 3 个参数，实际收到 ${args.length} 个`,
          );
        }
        const value = args[0]!;
        let lo = args[1]!;
        let hi = args[2]!;
        if (lo > hi) {
          if (this.opts.reversedClamp === 'error') {
            throw new FormulaParseError(
              'REVERSED_CLAMP_BOUNDS',
              `clamp 上下界反转：lo(${lo}) > hi(${hi})`,
            );
          }
          this.warnings.push(`clamp 上下界反转 (${lo} > ${hi})，已自动归一化为 [${hi}, ${lo}]`);
          [lo, hi] = [hi, lo];
        }
        return Math.min(Math.max(value, lo), hi);
      }
      default:
        throw new FormulaParseError('UNKNOWN_FUNCTION', `不支持的内置函数 "${rawName}"`);
    }
  }

  private assertSingleArg(rawName: string, args: number[], op: (x: number) => number): number {
    if (args.length !== 1) {
      throw new FormulaParseError(
        'INVALID_ARITY',
        `函数 ${rawName} 需要恰好 1 个参数，实际收到 ${args.length} 个`,
      );
    }
    return this.assertFinite(op(args[0]!));
  }
}

/** 安全求值算术公式：绝不抛出未捕获异常，含深度/长度/clamp 反转/非有限值防护 */
export function evaluateFormula(
  expression: string,
  vars: Readonly<Record<string, number>> = {},
  options: FormulaEvalOptions = {},
): FormulaEvalResult {
  const maxLength = Math.max(1, options.maxLength ?? DEFAULT_MAX_LENGTH);
  const maxTokens = Math.max(1, options.maxTokens ?? DEFAULT_MAX_TOKENS);
  const maxDepth = Math.max(1, options.maxDepth ?? DEFAULT_MAX_DEPTH);
  try {
    const tokens = tokenize(expression, maxLength, maxTokens);
    const parser = new FormulaParser(tokens, vars, {
      maxDepth,
      reversedClamp: options.reversedClamp ?? 'normalize',
      divisionByZero: options.divisionByZero ?? 'zero',
    });
    return { ok: true, value: parser.parseAll(), warnings: parser.warnings };
  } catch (err) {
    if (err instanceof FormulaParseError) {
      return { ok: false, code: err.code, message: err.message, warnings: [] };
    }
    return { ok: false, code: 'UNEXPECTED_TOKEN', message: String(err), warnings: [] };
  }
}

/** 便捷数值求值：失败返回 null */
export function evalFormula(
  expression: string,
  vars: Readonly<Record<string, number>> = {},
  options: FormulaEvalOptions = {},
): number | null {
  const res = evaluateFormula(expression, vars, options);
  return res.ok ? res.value : null;
}

/** 提取公式中引用的所有变量名（排除函数名，保持首次出现顺序） */
export function extractFormulaVariables(
  expression: string,
  options: Pick<FormulaEvalOptions, 'maxLength' | 'maxTokens'> = {},
): { ok: true; variables: string[] } | { ok: false; code: FormulaErrorCode; message: string } {
  try {
    const tokens = tokenize(
      expression,
      Math.max(1, options.maxLength ?? DEFAULT_MAX_LENGTH),
      Math.max(1, options.maxTokens ?? DEFAULT_MAX_TOKENS),
    );
    const seen = new Set<string>();
    const variables: string[] = [];
    for (let i = 0; i < tokens.length; i += 1) {
      const tok = tokens[i]!;
      if (tok.type === 'ident' && tokens[i + 1]?.type !== 'lparen' && !seen.has(tok.name)) {
        seen.add(tok.name);
        variables.push(tok.name);
      }
    }
    return { ok: true, variables };
  } catch (err) {
    if (err instanceof FormulaParseError) {
      return { ok: false, code: err.code, message: err.message };
    }
    return { ok: false, code: 'UNEXPECTED_TOKEN', message: String(err) };
  }
}

/** 按顺序批量计算派生公式，不修改入参变量表，输出每条公式的执行诊断轨迹 */
export function evaluateFormulaList(
  formulas: readonly FormulaDef[],
  baseVars: Readonly<Record<string, number>>,
  options: FormulaEvalOptions = {},
): FormulaBatchResult {
  const working: Record<string, number> = { ...baseVars };
  const traces: FormulaTrace[] = [];

  for (const formula of formulas) {
    const targetKey = formula.targetKey?.trim() || formula.key;
    const res = evaluateFormula(formula.expression, working, options);
    if (res.ok) {
      working[targetKey] = res.value;
      traces.push({
        key: formula.key,
        targetKey,
        expression: formula.expression,
        ok: true,
        value: res.value,
        warnings: res.warnings,
      });
    } else {
      traces.push({
        key: formula.key,
        targetKey,
        expression: formula.expression,
        ok: false,
        code: res.code,
        error: res.message,
        warnings: res.warnings,
      });
    }
  }
  return { values: working, traces };
}
