import type { RpToolHandler } from './toolTypes.js';

const MAX_DICE_GROUPS = 12;
const MAX_DICE_COUNT = 100;
const MAX_DICE_SIDES = 10_000;
const MAX_DRAW_ITEMS = 200;

/** 字符串种子哈希（FNV-1a 32-bit），确保任意字符串种子可确定性复现 */
export function hashSeedToUint32(seed: string | number): number {
  if (typeof seed === 'number' && Number.isFinite(seed)) {
    return Math.floor(seed) >>> 0;
  }
  const str = String(seed);
  let h = 0x811c9dc5;
  for (let i = 0; i < str.length; i += 1) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

/** 零依赖确定性伪随机数生成器（Mulberry32），输出区间 [0, 1) */
export function createSeededRng(seed: string | number): () => number {
  let state = hashSeedToUint32(seed);
  return (): number => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export interface DiceGroupResult {
  readonly notation: string;
  readonly sign: 1 | -1;
  readonly count: number;
  readonly sides: number;
  readonly rolls: number[];
  readonly kept: number[];
  readonly dropped: number[];
  readonly subtotal: number;
}

export interface DiceRollResult {
  readonly mode: 'dice';
  readonly expression: string;
  readonly total: number;
  readonly modifier: number;
  readonly groups: DiceGroupResult[];
  readonly seed: string | number;
  readonly summary: string;
}

export interface DrawItemsResult {
  readonly mode: 'draw';
  readonly picked: string[];
  readonly remaining: string[];
  readonly count: number;
  readonly allowRepeat: boolean;
  readonly seed: string | number;
  readonly summary: string;
}

function resolveSeedAndRng(
  explicitSeed: string | number | undefined,
  defaultSeed: string | number | undefined,
  fallbackRng?: () => number,
): { seed: string | number; rng: () => number } {
  const chosenSeed =
    explicitSeed !== undefined
      ? explicitSeed
      : defaultSeed !== undefined
        ? defaultSeed
        : Math.floor((fallbackRng ? fallbackRng() : Math.random()) * 0xffffffff);
  return { seed: chosenSeed, rng: createSeededRng(chosenSeed) };
}

/**
 * 确定性 TRPG 掷骰表达式求值：
 * 支持 `1d20+5`、`2d6`、`4d6kh3`（保留最高 3 个）、`2d20kl1`（劣势取低）、多组加减如 `2d6+1d4-2`。
 */
export function rollDiceExpression(
  rawExpression: string,
  options?: { readonly seed?: string | number; readonly fallbackRng?: () => number },
): DiceRollResult {
  const cleaned = rawExpression.replace(/\s+/g, '').toLowerCase();
  if (!cleaned || cleaned.length > 120) {
    throw new Error('掷骰表达式不能为空且长度不能超过 120 字符');
  }

  const normalized = cleaned.startsWith('+') || cleaned.startsWith('-') ? cleaned : `+${cleaned}`;
  const tokenRegex = /([+-])(?:(\d*)d(\d+)(?:(kh|kl)(\d+))?|(\d+))/g;

  const groups: DiceGroupResult[] = [];
  let modifier = 0;
  let consumedLength = 0;

  const { seed, rng } = resolveSeedAndRng(options?.seed, undefined, options?.fallbackRng);

  let match: RegExpExecArray | null;
  while ((match = tokenRegex.exec(normalized)) !== null) {
    if (match.index !== consumedLength) {
      throw new Error(`无法解析掷骰表达式中的非法片段：「${rawExpression}」`);
    }
    consumedLength += match[0].length;
    const sign: 1 | -1 = match[1] === '-' ? -1 : 1;

    if (match[6] !== undefined) {
      const flat = Number.parseInt(match[6], 10);
      if (!Number.isSafeInteger(flat) || flat > 1_000_000) {
        throw new Error('掷骰修正值过大');
      }
      modifier += sign * flat;
      continue;
    }

    if (groups.length >= MAX_DICE_GROUPS) {
      throw new Error(`单次掷骰最多包含 ${MAX_DICE_GROUPS} 组骰子`);
    }

    const count = match[2] ? Number.parseInt(match[2], 10) : 1;
    const sides = Number.parseInt(match[3] ?? '0', 10);
    if (!Number.isInteger(count) || count < 1 || count > MAX_DICE_COUNT) {
      throw new Error(`骰子数量必须在 1~${MAX_DICE_COUNT} 之间`);
    }
    if (!Number.isInteger(sides) || sides < 2 || sides > MAX_DICE_SIDES) {
      throw new Error(`骰子面数必须在 2~${MAX_DICE_SIDES} 之间`);
    }

    const rolls: number[] = [];
    for (let i = 0; i < count; i += 1) {
      rolls.push(Math.floor(rng() * sides) + 1);
    }

    const keepMode = match[4] as 'kh' | 'kl' | undefined;
    const keepCountRaw = match[5] ? Number.parseInt(match[5], 10) : count;
    if (keepMode && (!Number.isInteger(keepCountRaw) || keepCountRaw < 1 || keepCountRaw > count)) {
      throw new Error(`保留骰数 ${keepCountRaw} 必须介于 1~${count} 之间`);
    }

    let kept = [...rolls];
    let dropped: number[] = [];
    if (keepMode) {
      const indexed = rolls.map((val, idx) => ({ val, idx }));
      indexed.sort((a, b) => (keepMode === 'kh' ? b.val - a.val : a.val - b.val) || a.idx - b.idx);
      const keepIndices = new Set(indexed.slice(0, keepCountRaw).map((x) => x.idx));
      kept = [];
      dropped = [];
      rolls.forEach((val, idx) => {
        if (keepIndices.has(idx)) kept.push(val);
        else dropped.push(val);
      });
    }

    const subtotal = sign * kept.reduce((acc, n) => acc + n, 0);
    const notation = `${count}d${sides}${keepMode ? `${keepMode}${keepCountRaw}` : ''}`;
    groups.push({ notation, sign, count, sides, rolls, kept, dropped, subtotal });
  }

  if (consumedLength !== normalized.length || groups.length === 0) {
    throw new Error(`掷骰表达式格式无效：「${rawExpression}」（示例：1d20+5、4d6kh3）`);
  }

  const total = groups.reduce((acc, g) => acc + g.subtotal, 0) + modifier;
  const groupText = groups
    .map((g) => {
      const prefix = g.sign === -1 ? '-' : '';
      const dropPart = g.dropped.length > 0 ? `，舍去[${g.dropped.join(',')}]` : '';
      return `${prefix}${g.notation}[${g.kept.join(',')}${dropPart}]`;
    })
    .join(' + ');
  const modText =
    modifier === 0 ? '' : modifier > 0 ? ` + ${modifier}` : ` - ${Math.abs(modifier)}`;

  return {
    mode: 'dice',
    expression: cleaned,
    total,
    modifier,
    groups,
    seed,
    summary: `掷骰 ${cleaned} = ${total}（${groupText}${modText}，seed=${seed}）`,
  };
}

/** 确定性抽签（支持放回/不放回） */
export function drawFromItems(
  rawItems: readonly string[],
  options?: {
    readonly count?: number;
    readonly allowRepeat?: boolean;
    readonly seed?: string | number;
    readonly fallbackRng?: () => number;
  },
): DrawItemsResult {
  const items = rawItems
    .map((item) => item.trim())
    .filter((item) => item.length > 0)
    .slice(0, MAX_DRAW_ITEMS);
  if (items.length === 0) {
    throw new Error('抽签候选列表不能为空');
  }

  const allowRepeat = options?.allowRepeat === true;
  const requestedCount = Math.max(1, Math.floor(options?.count ?? 1));
  const count = allowRepeat ? Math.min(requestedCount, 50) : Math.min(requestedCount, items.length);

  const { seed, rng } = resolveSeedAndRng(options?.seed, undefined, options?.fallbackRng);

  const picked: string[] = [];
  let remaining: string[];

  if (allowRepeat) {
    for (let i = 0; i < count; i += 1) {
      const idx = Math.floor(rng() * items.length);
      picked.push(items[idx]!);
    }
    remaining = [...items];
  } else {
    const pool = [...items];
    for (let i = pool.length - 1; i > 0; i -= 1) {
      const j = Math.floor(rng() * (i + 1));
      const tmp = pool[i]!;
      pool[i] = pool[j]!;
      pool[j] = tmp;
    }
    picked.push(...pool.slice(0, count));
    remaining = pool.slice(count);
  }

  return {
    mode: 'draw',
    picked,
    remaining,
    count,
    allowRepeat,
    seed,
    summary: `抽签（${count}/${items.length}）：抽中「${picked.join('、')}」（seed=${seed}）`,
  };
}

/** 构造可供模型 Function Calling 调用的确定性掷骰/抽签工具 */
export function createDiceToolHandler(options?: {
  readonly defaultSeed?: string | number;
  readonly fallbackRng?: () => number;
}): RpToolHandler {
  return {
    name: 'roll_dice_or_draw',
    definition: {
      name: 'roll_dice_or_draw',
      description:
        '执行确定性 TRPG 掷骰或随机抽签。进行检定、伤害计算、随机事件判定时调用，严禁模型自己心算假随机数。',
      parameters: {
        type: 'object',
        properties: {
          mode: {
            type: 'string',
            enum: ['dice', 'draw'],
            description: '模式：dice 为骰子表达式掷骰，draw 为从候选列表抽签。默认 dice。',
          },
          expression: {
            type: 'string',
            description: 'mode=dice 时的骰子表达式，例如 1d20+5、2d6、4d6kh3、2d20kl1。',
          },
          items: {
            type: 'array',
            items: { type: 'string' },
            description: 'mode=draw 时的候选项列表。',
          },
          count: {
            type: 'integer',
            minimum: 1,
            maximum: 50,
            description: 'mode=draw 时抽取数量，默认 1。',
          },
          allowRepeat: {
            type: 'boolean',
            description: 'mode=draw 时是否允许放回重复抽取，默认 false。',
          },
          seed: {
            type: 'string',
            description: '可选确定性随机种子（传入相同 seed 可精确复现同一结果）。',
          },
          reason: {
            type: 'string',
            description: '本次检定或抽签的剧情原因说明。',
          },
        },
      },
    },
    async execute(args, ctx) {
      if (ctx.signal.aborted) {
        return { ok: false, error: '工具调用已取消', summary: '掷骰工具已取消' };
      }
      const mode = args['mode'] === 'draw' ? 'draw' : 'dice';
      const rawSeed = args['seed'];
      const explicitSeed =
        typeof rawSeed === 'string' && rawSeed.trim()
          ? rawSeed.trim()
          : typeof rawSeed === 'number' && Number.isFinite(rawSeed)
            ? rawSeed
            : options?.defaultSeed;
      const reason = typeof args['reason'] === 'string' ? args['reason'].trim() : '';

      try {
        if (mode === 'draw') {
          const items = Array.isArray(args['items'])
            ? args['items'].filter((x): x is string => typeof x === 'string')
            : [];
          const count = typeof args['count'] === 'number' ? args['count'] : 1;
          const allowRepeat = args['allowRepeat'] === true;
          const result = drawFromItems(items, {
            count,
            allowRepeat,
            ...(explicitSeed !== undefined ? { seed: explicitSeed } : {}),
            ...(options?.fallbackRng ? { fallbackRng: options.fallbackRng } : {}),
          });
          return {
            ok: true,
            data: { ...result, ...(reason ? { reason } : {}) },
            summary: reason ? `${reason}：${result.summary}` : result.summary,
          };
        }

        const expression =
          typeof args['expression'] === 'string' && args['expression'].trim()
            ? args['expression'].trim()
            : '1d20';
        const result = rollDiceExpression(expression, {
          ...(explicitSeed !== undefined ? { seed: explicitSeed } : {}),
          ...(options?.fallbackRng ? { fallbackRng: options.fallbackRng } : {}),
        });
        return {
          ok: true,
          data: { ...result, ...(reason ? { reason } : {}) },
          summary: reason ? `${reason}：${result.summary}` : result.summary,
        };
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        return { ok: false, error: msg, summary: `掷骰/抽签失败：${msg}` };
      }
    },
  };
}
