/**
 * 零依赖中英文混合检索分词与匹配器：
 * - 英文/数字按词边界小写提取，剔除高频停用词；
 * - 中文/CJK 连续片段提取 2-gram 与短词（2~4 字），剔除常见虚词；
 * - 专供分层记忆相关性检索与历史原文关键词检索复用。
 */

const EN_STOPWORDS = new Set([
  'the',
  'and',
  'for',
  'that',
  'this',
  'with',
  'from',
  'have',
  'were',
  'they',
  'them',
  'what',
  'when',
  'where',
  'which',
  'your',
  'into',
  'about',
  'there',
  'their',
  'would',
  'could',
  'should',
  'just',
  'like',
  'then',
  'than',
  'been',
  'being',
  'here',
  'some',
  'only',
  'very',
  'more',
  'also',
  'does',
  'did',
  'not',
  'but',
  'are',
  'was',
  'you',
  'she',
  'his',
  'her',
  'its',
  'our',
  'out',
  'all',
  'can',
  'has',
  'had',
  'will',
]);

const CJK_STOP_CHARS = new Set([
  '的',
  '了',
  '在',
  '是',
  '我',
  '你',
  '他',
  '她',
  '它',
  '们',
  '吗',
  '呢',
  '吧',
  '啊',
  '呀',
  '哦',
  '嗯',
  '和',
  '与',
  '也',
  '就',
  '都',
  '而',
  '及',
  '把',
  '被',
  '让',
  '给',
  '这',
  '那',
  '个',
  '些',
  '着',
  '过',
  '到',
  '去',
  '来',
  '说',
  '问',
  '道',
  '看',
  '听',
  '想',
  '要',
  '会',
  '能',
  '可',
  '很',
  '太',
  '又',
  '再',
  '还',
  '不',
  '没',
  '无',
  '有',
  '一',
  '二',
  '三',
  '上',
  '下',
  '里',
  '中',
]);

const CJK_STOP_BIGRAMS = new Set([
  '什么',
  '怎么',
  '为什么',
  '可以',
  '已经',
  '现在',
  '时候',
  '这个',
  '那个',
  '我们',
  '你们',
  '他们',
  '自己',
  '一下',
  '一点',
  '一些',
  '还是',
  '或者',
  '因为',
  '所以',
  '但是',
  '如果',
  '没有',
  '不是',
  '知道',
  '觉得',
  '开始',
  '继续',
]);

const MAX_EXTRACTED_TERMS = 48;

function isAllStopCjk(segment: string): boolean {
  for (const ch of segment) {
    if (!CJK_STOP_CHARS.has(ch)) return false;
  }
  return true;
}

/** 从查询文本中提取去重后的中英文检索词（保序、限上限防退化） */
export function extractSearchTerms(text: string): string[] {
  const normalized = text.trim().toLowerCase();
  if (!normalized) return [];

  const seen = new Set<string>();
  const terms: string[] = [];
  const pushTerm = (term: string): void => {
    const clean = term.trim();
    if (!clean || seen.has(clean) || terms.length >= MAX_EXTRACTED_TERMS) return;
    seen.add(clean);
    terms.push(clean);
  };

  // 1. 英文单词与数字编号（长度 >= 2）
  const asciiMatches = normalized.match(/[a-z0-9_]{2,}/g) ?? [];
  for (const word of asciiMatches) {
    if (EN_STOPWORDS.has(word)) continue;
    pushTerm(word);
  }

  // 2. 中文/CJK 连续片段：先按虚词停用字切分成有意义的短语，再抽取完整短语与 2-gram
  const cjkRuns = normalized.match(/[\u4e00-\u9fff\u3040-\u30ff\uac00-\ud7af]+/g) ?? [];
  for (const run of cjkRuns) {
    const subParts: string[] = [];
    let current = '';
    for (const ch of run) {
      if (CJK_STOP_CHARS.has(ch)) {
        if (current) {
          subParts.push(current);
          current = '';
        }
      } else {
        current += ch;
      }
    }
    if (current) subParts.push(current);

    for (const part of subParts) {
      if (part.length === 1) {
        // 单字实词仅在原片段本身就是独立短词（如被标点分隔的单字地名/人名）且非停用字时保留
        if (run.length === 1 && !CJK_STOP_CHARS.has(part)) {
          pushTerm(part);
        }
        continue;
      }
      if (part.length <= 4 && !CJK_STOP_BIGRAMS.has(part)) {
        pushTerm(part);
      }
      for (let i = 0; i <= part.length - 2; i += 1) {
        const bg = part.slice(i, i + 2);
        if (CJK_STOP_BIGRAMS.has(bg) || isAllStopCjk(bg)) continue;
        pushTerm(bg);
      }
    }
  }

  return terms;
}

export interface KeywordMatchScore {
  readonly lexicalScore: number;
  readonly matchedTerms: string[];
}

function escapeRegExp(str: string): string {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function containsTerm(haystackLower: string, term: string): boolean {
  if (/^[a-z0-9_]+$/.test(term)) {
    return new RegExp(`(?:^|[^a-z0-9_])${escapeRegExp(term)}(?:$|[^a-z0-9_])`).test(haystackLower);
  }
  return haystackLower.includes(term);
}

/**
 * 计算查询词集合与目标文本/关键词标签之间的真实词面重合度。
 * 重要不变量：无任何真实词命中时，lexicalScore 严格返回 0 且 matchedTerms 为空数组。
 */
export function scoreTextMatch(
  queryTerms: readonly string[],
  content: string,
  keywords: readonly string[] = [],
): KeywordMatchScore {
  if (queryTerms.length === 0) {
    return { lexicalScore: 0, matchedTerms: [] };
  }
  const contentLower = content.toLowerCase();
  const normalizedKeywords = keywords
    .map((k) => k.trim().toLowerCase())
    .filter((k) => k.length > 0);

  let lexicalScore = 0;
  const matchedSet = new Set<string>();

  for (const term of queryTerms) {
    let hitKeyword = false;
    for (const kw of normalizedKeywords) {
      if (kw === term) {
        lexicalScore += 3.5;
        hitKeyword = true;
        matchedSet.add(term);
        break;
      }
      if (kw.includes(term) || (kw.length >= 2 && term.includes(kw))) {
        lexicalScore += 2.2;
        hitKeyword = true;
        matchedSet.add(term);
        break;
      }
    }
    if (containsTerm(contentLower, term)) {
      lexicalScore += hitKeyword ? 0.8 : 1.5;
      matchedSet.add(term);
    }
  }

  return {
    lexicalScore: Math.round(lexicalScore * 1000) / 1000,
    matchedTerms: [...matchedSet],
  };
}

/** 围绕首个命中词截取简短摘要片段，避免超长文本撑爆调试面板或工具返回 */
export function buildMatchedExcerpt(
  text: string,
  matchedTerms: readonly string[],
  maxLength = 140,
): string {
  const clean = text.replace(/\s+/g, ' ').trim();
  if (clean.length <= maxLength) return clean;
  const lower = clean.toLowerCase();
  let firstPos = -1;
  for (const term of matchedTerms) {
    const idx = lower.indexOf(term.toLowerCase());
    if (idx >= 0 && (firstPos < 0 || idx < firstPos)) {
      firstPos = idx;
    }
  }
  if (firstPos < 0) {
    return `${clean.slice(0, maxLength)}…`;
  }
  const start = Math.max(0, firstPos - Math.floor(maxLength * 0.35));
  const end = Math.min(clean.length, start + maxLength);
  const prefix = start > 0 ? '…' : '';
  const suffix = end < clean.length ? '…' : '';
  return `${prefix}${clean.slice(start, end)}${suffix}`;
}
