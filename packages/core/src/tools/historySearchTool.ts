import {
  getMessageActiveContent,
  isMessageVisibleToCharacter,
} from '../engine/visibilityProjection.js';
import {
  buildMatchedExcerpt,
  extractSearchTerms,
  scoreTextMatch,
} from '../memory/memoryTokenizer.js';
import type { Character, Message } from '../types/index.js';
import type { RpToolHandler } from './toolTypes.js';

export interface HistorySearchHit {
  readonly messageId: string;
  readonly floor: number;
  readonly role: 'user' | 'assistant';
  readonly speakerName: string;
  readonly score: number;
  readonly matchedTerms: string[];
  readonly excerpt: string;
  readonly createdAt: number;
}

export interface SearchStoryHistoryInput {
  readonly historyMessages: readonly Message[];
  readonly query: string;
  readonly limit?: number;
  readonly speakerFilter?: string;
  readonly charactersById?: ReadonlyMap<string, Character>;
  readonly userName?: string;
  /** 物理隔离观察者角色 ID；若启用私有隔离，绝不返回该角色不可见的私密消息 */
  readonly viewerCharacterId?: string | null;
  readonly enablePrivateMemory?: boolean;
}

export interface SearchStoryHistoryResult {
  readonly query: string;
  readonly queryTerms: string[];
  readonly hits: HistorySearchHit[];
  readonly searchedVisibleFloors: number;
}

/**
 * 历史原文关键词检索（物理隔离 + 严格零命中不凑数）：
 * - 在群聊开启私有记忆隔离时，先做物理可见性白名单过滤，杜绝通过工具反查他者私密剧情；
 * - 零关键词命中返回空列表，绝不胡乱填充无关楼层。
 */
export function searchStoryHistory(input: SearchStoryHistoryInput): SearchStoryHistoryResult {
  const query = input.query.trim();
  const limit = Math.max(1, Math.min(12, Math.floor(input.limit ?? 5)));
  const speakerFilterLower = input.speakerFilter?.trim().toLowerCase() ?? '';
  const userLabel = input.userName?.trim() || '玩家';
  const queryTerms = extractSearchTerms(query);

  const visibleDialogue: Array<{ floor: number; message: Message; speakerName: string }> = [];
  let floor = 0;
  for (const msg of input.historyMessages) {
    if (msg.role !== 'user' && msg.role !== 'assistant') continue;
    floor += 1;

    // 物理隔离：开启私有记忆且存在观察者角色时，拒绝其他角色私密消息；无观察者时拒绝所有私有消息
    if (input.enablePrivateMemory) {
      if (input.viewerCharacterId) {
        if (!isMessageVisibleToCharacter(msg, input.viewerCharacterId)) continue;
      } else if (msg.visibility.mode === 'private') {
        continue;
      }
    }

    const speakerName =
      msg.role === 'user'
        ? userLabel
        : msg.speakerCharacterId
          ? (input.charactersById?.get(msg.speakerCharacterId)?.name ?? '角色')
          : '旁白';

    if (speakerFilterLower && !speakerName.toLowerCase().includes(speakerFilterLower)) {
      continue;
    }

    visibleDialogue.push({ floor, message: msg, speakerName });
  }

  if (queryTerms.length === 0) {
    return {
      query,
      queryTerms: [],
      hits: [],
      searchedVisibleFloors: visibleDialogue.length,
    };
  }

  const scored: HistorySearchHit[] = [];
  for (const entry of visibleDialogue) {
    const text = getMessageActiveContent(entry.message).trim();
    if (!text) continue;
    const match = scoreTextMatch(queryTerms, text, [entry.speakerName]);
    if (match.lexicalScore <= 0 || match.matchedTerms.length === 0) continue;

    scored.push({
      messageId: entry.message.id,
      floor: entry.floor,
      role: entry.message.role as 'user' | 'assistant',
      speakerName: entry.speakerName,
      score: match.lexicalScore,
      matchedTerms: match.matchedTerms,
      excerpt: buildMatchedExcerpt(text, match.matchedTerms, 180),
      createdAt: entry.message.createdAt,
    });
  }

  scored.sort((a, b) => b.score - a.score || b.floor - a.floor);

  return {
    query,
    queryTerms,
    hits: scored.slice(0, limit),
    searchedVisibleFloors: visibleDialogue.length,
  };
}

/** 构造可供模型调用的历史原文关键词检索工具（绑定当前观察者物理可见域） */
export function createHistorySearchToolHandler(scope: {
  readonly historyMessages: readonly Message[];
  readonly characters: readonly Character[];
  readonly userName?: string;
  readonly viewerCharacterId?: string | null;
  readonly enablePrivateMemory: boolean;
}): RpToolHandler {
  const charactersById = new Map(scope.characters.map((c) => [c.id, c]));

  return {
    name: 'search_story_history',
    definition: {
      name: 'search_story_history',
      description:
        '按关键词检索当前故事中已经发生且你可见的早期历史原文片段（用于查证旧台词、伏笔、约定、物品细节）。',
      parameters: {
        type: 'object',
        properties: {
          query: {
            type: 'string',
            description: '要检索的关键词或短语（支持中文与英文）。',
          },
          limit: {
            type: 'integer',
            minimum: 1,
            maximum: 12,
            description: '最多返回的原文命中条数，默认 5。',
          },
          speaker: {
            type: 'string',
            description: '可选，按发言者名称过滤。',
          },
        },
        required: ['query'],
      },
    },
    async execute(args, ctx) {
      if (ctx.signal.aborted) {
        return { ok: false, error: '历史检索已取消', summary: '历史检索已取消' };
      }
      const query = typeof args['query'] === 'string' ? args['query'].trim() : '';
      if (!query) {
        return {
          ok: false,
          error: '请提供非空的检索关键词 query',
          summary: '历史检索缺少 query',
        };
      }
      const limit = typeof args['limit'] === 'number' ? args['limit'] : 5;
      const speakerFilter =
        typeof args['speaker'] === 'string' ? args['speaker'].trim() : undefined;

      const res = searchStoryHistory({
        historyMessages: scope.historyMessages,
        query,
        limit,
        ...(speakerFilter ? { speakerFilter } : {}),
        charactersById,
        ...(scope.userName ? { userName: scope.userName } : {}),
        viewerCharacterId: scope.viewerCharacterId,
        enablePrivateMemory: scope.enablePrivateMemory,
      });

      return {
        ok: true,
        data: {
          query: res.query,
          matchedCount: res.hits.length,
          searchedVisibleFloors: res.searchedVisibleFloors,
          hits: res.hits.map((h) => ({
            floor: h.floor,
            speaker: h.speakerName,
            score: h.score,
            matchedTerms: h.matchedTerms,
            excerpt: h.excerpt,
          })),
        },
        summary:
          res.hits.length > 0
            ? `检索「${query}」命中 ${res.hits.length} 条历史原文（扫描 ${res.searchedVisibleFloors} 楼）`
            : `检索「${query}」零命中（扫描 ${res.searchedVisibleFloors} 楼）`,
      };
    },
  };
}
