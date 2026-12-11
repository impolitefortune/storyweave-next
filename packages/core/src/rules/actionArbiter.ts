import { compareNumber, type ChanceComparator } from './chanceEngine.js';

export type RuleConditionSpec =
  | { type: 'always' }
  | { type: 'location'; locationId?: string; locationName?: string }
  | { type: 'layer'; layer: string }
  | { type: 'time'; period: 'day' | 'night' }
  | { type: 'danger'; minDanger: number }
  | { type: 'attr'; attrKey: string; comparator: ChanceComparator; value: number }
  | { type: 'tag'; tag: string }
  | { type: 'all'; conditions: readonly RuleConditionSpec[] }
  | { type: 'any'; conditions: readonly RuleConditionSpec[] }
  | { type: 'not'; condition: RuleConditionSpec };

export interface RuleConditionContext {
  locationId?: string;
  locationName?: string;
  layer?: string;
  worldTimeMinutes?: number;
  danger?: number;
  tags?: readonly string[];
  attrs?: Readonly<Record<string, number>>;
}

export interface LocationNode {
  id: string;
  name: string;
  layer?: string;
  danger?: number;
  tags?: readonly string[];
  neighborIds: readonly string[];
  /** 结构化禁入开关或禁入条件（统一作用于玩家与 NPC，根治旧版 NPC 绕过禁入闸门漏洞） */
  entryBlocked?: boolean;
  entryBlockedReason?: string;
  entryAllowCondition?: RuleConditionSpec;
}

export interface KeywordMatchOptions {
  /** 是否开启否定语境检测（如 "不要杀人" 不视作触发 "杀" 违规，默认 true） */
  negationAware?: boolean;
  /** 显式排除的复合词白名单（如 "杀" 排除 ["刹车", "杀青"]） */
  excludeTerms?: readonly string[];
  caseSensitive?: boolean;
}

export interface WorldHardRule {
  id: string;
  name: string;
  effect: 'block' | 'allow';
  priority: number;
  condition: RuleConditionSpec;
  /** 优先匹配的结构化动作标签（精确匹配，零误杀） */
  actionTags?: readonly string[];
  /** 仅在文本意图模式下作为兜底的词边界/排除词/否定感知关键词 */
  keywords?: readonly string[];
  excludeTerms?: readonly string[];
  message: string;
}

export type ActionIntent =
  | { type: 'move'; targetLocationId: string; actorId?: string }
  | { type: 'act'; actionTags: readonly string[]; text?: string; actorId?: string };

export interface ActionArbitrationContext extends RuleConditionContext {
  currentLocationId?: string;
  locations?: readonly LocationNode[];
  rules?: readonly WorldHardRule[];
}

export interface ActionVerdict {
  allowed: boolean;
  kind: 'ACT' | 'MOVE' | 'BLOCKED_RULE' | 'BLOCKED_MOVE';
  message: string;
  matchedRuleId?: string;
  targetLocationId?: string;
}

const ASCII_WORD_CHAR_RE = /^[A-Za-z0-9_]$/;
const NEGATION_ZH_RE =
  /(?:不要|不想|不愿|不去|别去|别|禁止|不能|不可|勿|莫|并非|不是|从未|绝不|决不|没有|无意|拒绝|不)\s*$/;
const NEGATION_EN_RE = /\b(?:don't|do not|cannot|can't|never|not|avoid|refuse to)\s+$/i;
const CLAUSE_BREAK_RE = /[。！？!?;；,，\n]/;

/** 多字明确移动动词（避免单字 "去" 对 "看上去"/"过去" 的误杀） */
const MOVE_PHRASES = [
  '前往',
  '走到',
  '走向',
  '进入',
  '回到',
  '赶到',
  '移动到',
  '返回',
  '溜进',
  '去往',
];
const NON_MOVE_QU_PREFIX = new Set([
  '看',
  '过',
  '上',
  '下',
  '进',
  '出',
  '回',
  '失',
  '逝',
  '死',
  '来',
  '离',
]);

function hasNegationBefore(text: string, index: number): boolean {
  const rawPrefix = text.slice(Math.max(0, index - 18), index);
  const clausePrefix = rawPrefix.split(CLAUSE_BREAK_RE).pop() ?? rawPrefix;
  return NEGATION_ZH_RE.test(clausePrefix) || NEGATION_EN_RE.test(clausePrefix);
}

/** 正模时间判断夜晚（19:00 ~ 05:59），彻底修复负数分钟取模恒判夜晚的 Bug */
export function isNightTime(worldTimeMinutes: number): boolean {
  if (!Number.isFinite(worldTimeMinutes)) return false;
  const normalized = ((Math.floor(worldTimeMinutes) % 1440) + 1440) % 1440;
  const hour = Math.floor(normalized / 60);
  return hour >= 19 || hour < 6;
}

/** 强类型规则条件求值（修复旧版大小写/非数字/负时间/绕过条件全部缺陷） */
export function evaluateRuleCondition(
  condition: RuleConditionSpec,
  ctx: RuleConditionContext,
): boolean {
  switch (condition.type) {
    case 'always':
      return true;
    case 'location':
      if (condition.locationId !== undefined && ctx.locationId !== condition.locationId) {
        return false;
      }
      if (condition.locationName !== undefined && ctx.locationName !== condition.locationName) {
        return false;
      }
      return condition.locationId !== undefined || condition.locationName !== undefined;
    case 'layer':
      return ctx.layer !== undefined && ctx.layer === condition.layer;
    case 'time': {
      if (ctx.worldTimeMinutes === undefined || !Number.isFinite(ctx.worldTimeMinutes)) {
        return false;
      }
      const night = isNightTime(ctx.worldTimeMinutes);
      return condition.period === 'night' ? night : !night;
    }
    case 'danger':
      return (
        Number.isFinite(condition.minDanger) &&
        ctx.danger !== undefined &&
        Number.isFinite(ctx.danger) &&
        ctx.danger >= condition.minDanger
      );
    case 'attr': {
      const actual = ctx.attrs?.[condition.attrKey];
      return actual !== undefined && compareNumber(actual, condition.comparator, condition.value);
    }
    case 'tag':
      return (ctx.tags ?? []).includes(condition.tag);
    case 'all':
      return condition.conditions.every((c) => evaluateRuleCondition(c, ctx));
    case 'any':
      return condition.conditions.some((c) => evaluateRuleCondition(c, ctx));
    case 'not':
      return !evaluateRuleCondition(condition.condition, ctx);
  }
}

/**
 * 淘汰脆弱 `.includes()` 误杀的安全关键词匹配：
 * - ASCII 词强制词边界（"kill" 不误杀 "skill"）
 * - 支持复合词白名单排除（"杀" 不误杀 "刹车"）
 * - 支持前缀否定语境识别（"不要杀人" 不视作正向触发）
 */
export function matchKeywordSafely(
  text: string,
  keyword: string,
  options: KeywordMatchOptions = {},
): boolean {
  const kw = keyword.trim();
  if (!kw || !text) return false;
  const caseSensitive = options.caseSensitive ?? false;
  const negationAware = options.negationAware ?? true;
  const hay = caseSensitive ? text : text.toLowerCase();
  const needle = caseSensitive ? kw : kw.toLowerCase();
  const excludes = (options.excludeTerms ?? [])
    .map((e) => (caseSensitive ? e : e.toLowerCase()))
    .filter((e) => e.length > 0);

  const excludeSpans: Array<[number, number]> = [];
  for (const ex of excludes) {
    let pos = hay.indexOf(ex);
    while (pos !== -1) {
      excludeSpans.push([pos, pos + ex.length]);
      pos = hay.indexOf(ex, pos + 1);
    }
  }

  const startsAscii = ASCII_WORD_CHAR_RE.test(needle[0]!);
  const endsAscii = ASCII_WORD_CHAR_RE.test(needle[needle.length - 1]!);

  let from = 0;
  while (from <= hay.length - needle.length) {
    const idx = hay.indexOf(needle, from);
    if (idx === -1) return false;
    const end = idx + needle.length;
    from = idx + 1;

    if (startsAscii && idx > 0 && ASCII_WORD_CHAR_RE.test(hay[idx - 1]!)) continue;
    if (endsAscii && end < hay.length && ASCII_WORD_CHAR_RE.test(hay[end]!)) continue;
    if (excludeSpans.some(([s, e]) => idx >= s && end <= e)) continue;
    if (negationAware && hasNegationBefore(text, idx)) continue;
    return true;
  }
  return false;
}

/** 统一地点移动裁决（玩家与 NPC 均必须经过邻接校验与禁入闸门） */
export function arbitrateMove(
  targetLocationId: string,
  ctx: ActionArbitrationContext,
): ActionVerdict {
  const locations = ctx.locations ?? [];
  const target = locations.find((l) => l.id === targetLocationId);
  if (!target) {
    return {
      allowed: false,
      kind: 'BLOCKED_MOVE',
      message: `目标地点 "${targetLocationId}" 不存在`,
      targetLocationId,
    };
  }

  if (ctx.currentLocationId && ctx.currentLocationId !== target.id) {
    const current = locations.find((l) => l.id === ctx.currentLocationId);
    if (current && !current.neighborIds.includes(target.id)) {
      return {
        allowed: false,
        kind: 'BLOCKED_MOVE',
        message: `无法从 "${current.name}" 直接移动到 "${target.name}"（不相邻）`,
        targetLocationId: target.id,
      };
    }
  }

  if (target.entryBlocked) {
    const permit =
      target.entryAllowCondition !== undefined &&
      evaluateRuleCondition(target.entryAllowCondition, ctx);
    if (!permit) {
      return {
        allowed: false,
        kind: 'BLOCKED_MOVE',
        message: target.entryBlockedReason ?? `地点 "${target.name}" 禁止进入`,
        targetLocationId: target.id,
      };
    }
  }

  return {
    allowed: true,
    kind: 'MOVE',
    message: `允许移动至 "${target.name}"`,
    targetLocationId: target.id,
  };
}

/**
 * 从自然语言文本中安全解析目标移动地点：
 * 1. 排除 "看上去"/"过去" 等非移动复合词及否定句（如 "绝不前往禁地"）；
 * 2. 优先匹配移动动词之后紧跟的目标地名，按地名长度降序匹配，
 *    彻底修复 "从集市前往森林" 先命中出发地导致跳过移动及短地名抢占长地名的 Bug。
 */
export function extractMoveTargetFromText(
  text: string,
  locations: readonly LocationNode[],
  currentLocationId?: string,
): LocationNode | null {
  if (!text.trim() || locations.length === 0) return null;

  let verbEnd = -1;
  for (const phrase of MOVE_PHRASES) {
    let searchFrom = 0;
    while (searchFrom < text.length) {
      const idx = text.indexOf(phrase, searchFrom);
      if (idx === -1) break;
      searchFrom = idx + phrase.length;
      if (hasNegationBefore(text, idx)) continue;
      if (searchFrom > verbEnd) verbEnd = searchFrom;
    }
  }

  if (verbEnd === -1) {
    for (let i = 0; i < text.length; i += 1) {
      if (text[i] !== '去') continue;
      const prev = i > 0 ? text[i - 1]! : '';
      if (NON_MOVE_QU_PREFIX.has(prev) || hasNegationBefore(text, i)) continue;
      verbEnd = i + 1;
    }
  }

  if (verbEnd === -1) return null;

  const afterVerb = text.slice(verbEnd);
  const byLengthDesc = [...locations].sort((a, b) => b.name.length - a.name.length);
  for (const loc of byLengthDesc) {
    if (loc.id === currentLocationId) continue;
    if (afterVerb.includes(loc.name)) {
      return loc;
    }
  }
  return null;
}

/**
 * 世界硬规则与动作裁决入口：
 * - 所有规则强制先通过 evaluateRuleCondition 校验（修复旧版 BLOCK 绕过条件变全局封禁的 P0 Bug）
 * - 按 priority 降序裁决，支持 allow 显式放行覆盖低优先级 block
 * - 优先走结构化 ActionIntent，避免脆弱子串误杀
 */
export function arbitrateAction(
  input: ActionIntent | string,
  ctx: ActionArbitrationContext,
): ActionVerdict {
  const intent: ActionIntent =
    typeof input === 'string'
      ? (() => {
          const moveTarget = extractMoveTargetFromText(
            input,
            ctx.locations ?? [],
            ctx.currentLocationId,
          );
          return moveTarget
            ? { type: 'move', targetLocationId: moveTarget.id }
            : { type: 'act', actionTags: [], text: input };
        })()
      : input;

  const currentLoc = ctx.locations?.find((l) => l.id === ctx.currentLocationId);
  const condCtx: RuleConditionContext = {
    locationId: ctx.locationId ?? currentLoc?.id,
    locationName: ctx.locationName ?? currentLoc?.name,
    layer: ctx.layer ?? currentLoc?.layer,
    worldTimeMinutes: ctx.worldTimeMinutes,
    danger: ctx.danger ?? currentLoc?.danger,
    tags: ctx.tags ?? currentLoc?.tags,
    attrs: ctx.attrs,
  };

  const sortedRules = [...(ctx.rules ?? [])].sort((a, b) => b.priority - a.priority);
  const intentTags =
    intent.type === 'move' ? ['move', `move:${intent.targetLocationId}`] : [...intent.actionTags];
  const textToCheck = intent.type === 'act' ? (intent.text ?? '') : '';

  for (const rule of sortedRules) {
    if (!evaluateRuleCondition(rule.condition, condCtx)) continue;

    const tagMatched = (rule.actionTags ?? []).some((t) => intentTags.includes(t));
    const keywordMatched =
      !tagMatched &&
      textToCheck.length > 0 &&
      (rule.keywords ?? []).some((kw) =>
        matchKeywordSafely(textToCheck, kw, {
          negationAware: true,
          excludeTerms: rule.excludeTerms,
        }),
      );

    if (!tagMatched && !keywordMatched) continue;
    if (rule.effect === 'allow') break;

    return {
      allowed: false,
      kind: 'BLOCKED_RULE',
      message: rule.message,
      matchedRuleId: rule.id,
    };
  }

  if (intent.type === 'move') {
    return arbitrateMove(intent.targetLocationId, { ...ctx, ...condCtx });
  }

  return { allowed: true, kind: 'ACT', message: '允许执行动作' };
}
