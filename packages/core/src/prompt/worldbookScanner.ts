import { estimateTokens } from '../llm/messages.js';
import type { Worldbook, WorldbookEntry, WorldbookPosition } from '../types/index.js';
import { parseRegexLiteral } from '../formats/regexFormat.js';
import type { MacroContext } from './macros.js';
import { expandMacros } from './macros.js';

export interface WorldbookHit {
  readonly entryId: string;
  readonly worldbookId: string;
  readonly worldbookName: string;
  readonly title: string;
  readonly position: WorldbookPosition;
  readonly depth: number;
  readonly order: number;
  readonly isConstant: boolean;
  readonly matchedKeys: string[];
  readonly estimatedTokens: number;
}

export interface WorldbookScanInput {
  readonly worldbooks: readonly Worldbook[];
  readonly entries: readonly WorldbookEntry[];
  /** 按时间升序排列的近期对话文本 */
  readonly recentTexts: readonly string[];
  readonly activeCharacterIds?: readonly string[];
  readonly sessionId?: string;
  readonly boundWorldbookIds?: readonly string[];
  /** 默认扫描最近多少条文本（默认 4） */
  readonly scanDepth?: number;
  readonly macroContext?: MacroContext;
  /** 确定性随机数注入（测试用，默认 Math.random） */
  readonly rng?: () => number;
  /** 可选最大命中条目数限制 */
  readonly maxEntries?: number;
}

export interface WorldbookScanResult {
  readonly hits: WorldbookHit[];
  readonly byPosition: Record<WorldbookPosition, WorldbookEntry[]>;
  readonly diagnostics: string[];
}

function isWorldbookActive(
  wb: Worldbook,
  activeCharSet: ReadonlySet<string>,
  sessionId: string | undefined,
  boundSet: ReadonlySet<string>,
): boolean {
  if (!wb.enabled) return false;
  if (boundSet.has(wb.id)) return true;
  if (wb.scope === 'global') return true;
  if (wb.scope === 'character' && wb.boundTargetId && activeCharSet.has(wb.boundTargetId)) {
    return true;
  }
  if (wb.scope === 'session' && wb.boundTargetId && sessionId && wb.boundTargetId === sessionId) {
    return true;
  }
  return false;
}

function matchSingleKeyword(
  rawKey: string,
  corpus: string,
  corpusLower: string,
  entry: WorldbookEntry,
  macroContext: MacroContext | undefined,
  diagnostics: string[],
): boolean {
  const expanded = expandMacros(rawKey, macroContext).trim();
  if (!expanded) return false;

  const looksLikeRegexLiteral =
    expanded.startsWith('/') && expanded.length > 2 && expanded.lastIndexOf('/') > 0;

  if (entry.useRegex || looksLikeRegexLiteral) {
    const parsed = looksLikeRegexLiteral
      ? parseRegexLiteral(expanded)
      : { pattern: expanded, flags: '' };
    let flags = parsed.flags.replace(/g/g, '');
    if (!entry.caseSensitive && !flags.includes('i')) {
      flags += 'i';
    }
    try {
      const regex = new RegExp(parsed.pattern, flags);
      return regex.test(corpus);
    } catch (err) {
      diagnostics.push(
        `世界书词条 "${entry.title}" 正则关键词 "${expanded}" 非法，已跳过: ${
          err instanceof Error ? err.message : String(err)
        }`,
      );
      return false;
    }
  }

  return entry.caseSensitive
    ? corpus.includes(expanded)
    : corpusLower.includes(expanded.toLowerCase());
}

function findMatchedKeys(
  keys: readonly string[],
  corpus: string,
  corpusLower: string,
  entry: WorldbookEntry,
  macroContext: MacroContext | undefined,
  diagnostics: string[],
): string[] {
  const matched: string[] = [];
  for (const key of keys) {
    if (matchSingleKeyword(key, corpus, corpusLower, entry, macroContext, diagnostics)) {
      matched.push(key);
    }
  }
  return matched;
}

function passesProbability(probability: number, rng: () => number): boolean {
  if (probability <= 0) return false;
  if (probability >= 100) return true;
  return rng() * 100 < probability;
}

/**
 * 世界书扫描引擎：
 * 支持作用域过滤、常驻词条、主/副关键词 AND_ANY 逻辑、正则关键词、大小写敏感、扫描深度与触发概率。
 */
export function scanWorldbooks(input: WorldbookScanInput): WorldbookScanResult {
  const activeCharSet = new Set(input.activeCharacterIds ?? []);
  const boundSet = new Set(input.boundWorldbookIds ?? []);
  const rng = input.rng ?? Math.random;
  const scanDepth = Math.max(0, Math.floor(input.scanDepth ?? 4));
  const diagnostics: string[] = [];

  const activeWbMap = new Map<string, Worldbook>();
  for (const wb of input.worldbooks) {
    if (isWorldbookActive(wb, activeCharSet, input.sessionId, boundSet)) {
      activeWbMap.set(wb.id, wb);
    }
  }

  const windowTexts =
    scanDepth === 0
      ? []
      : input.recentTexts.slice(Math.max(0, input.recentTexts.length - scanDepth));
  const corpus = windowTexts.join('\n');
  const corpusLower = corpus.toLowerCase();

  // 先按 order 升序稳定排列候选词条，确保 maxEntries 截断与 RNG 调用次序完全可预测
  const sortedCandidates = input.entries
    .filter((e) => e.enabled && e.content.trim().length > 0 && activeWbMap.has(e.worldbookId))
    .sort((a, b) => a.order - b.order || a.id.localeCompare(b.id));

  const byPosition: Record<WorldbookPosition, WorldbookEntry[]> = {
    before_system: [],
    after_system: [],
    before_char: [],
    after_char: [],
    at_depth: [],
  };
  const hits: WorldbookHit[] = [];

  for (const entry of sortedCandidates) {
    if (input.maxEntries !== undefined && hits.length >= input.maxEntries) {
      break;
    }

    let matchedKeys: string[] = [];
    if (!entry.constant) {
      if (corpus.length === 0) continue;
      const primaryMatches = findMatchedKeys(
        entry.keys,
        corpus,
        corpusLower,
        entry,
        input.macroContext,
        diagnostics,
      );
      if (primaryMatches.length === 0) continue;

      matchedKeys = primaryMatches;

      const nonEmptySecondary = entry.secondaryKeys.filter((k) => k.trim().length > 0);
      if (entry.selective && nonEmptySecondary.length > 0) {
        const secondaryMatches = findMatchedKeys(
          nonEmptySecondary,
          corpus,
          corpusLower,
          entry,
          input.macroContext,
          diagnostics,
        );
        if (secondaryMatches.length === 0) continue;
        matchedKeys = [...primaryMatches, ...secondaryMatches];
      }
    }

    if (!passesProbability(entry.probability, rng)) {
      continue;
    }

    const wb = activeWbMap.get(entry.worldbookId);
    const expandedContent = expandMacros(entry.content, input.macroContext);
    const resolvedEntry: WorldbookEntry = {
      ...entry,
      content: expandedContent,
    };

    byPosition[entry.position].push(resolvedEntry);
    hits.push({
      entryId: entry.id,
      worldbookId: entry.worldbookId,
      worldbookName: wb?.name ?? '',
      title: entry.title,
      position: entry.position,
      depth: entry.depth,
      order: entry.order,
      isConstant: entry.constant,
      matchedKeys,
      estimatedTokens: estimateTokens(expandedContent),
    });
  }

  return { hits, byPosition, diagnostics };
}
