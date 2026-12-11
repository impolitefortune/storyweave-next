import { sanitizeText } from '../llm/sanitize.js';
import type { LlmHttpTransport, SecretResolver } from '../llm/types.js';
import type { RpToolHandler, WebSearchAdapterConfig } from './toolTypes.js';

const DEFAULT_TAVILY_ENDPOINT = 'https://api.tavily.com/search';
const MAX_SNIPPET_LENGTH = 260;

export interface WebSearchResultItem {
  readonly title: string;
  readonly url: string;
  readonly snippet: string;
}

export interface WebSearchOutput {
  readonly provider: WebSearchAdapterConfig['provider'];
  readonly query: string;
  readonly results: WebSearchResultItem[];
}

function asRecord(val: unknown): Record<string, unknown> | null {
  return val !== null && typeof val === 'object' && !Array.isArray(val)
    ? (val as Record<string, unknown>)
    : null;
}

function asString(val: unknown): string {
  return typeof val === 'string' ? val.trim() : '';
}

function normalizeSearchItems(rawJson: unknown, maxResults: number): WebSearchResultItem[] {
  const root = asRecord(rawJson);
  const candidates = Array.isArray(rawJson)
    ? rawJson
    : Array.isArray(root?.['results'])
      ? root['results']
      : Array.isArray(root?.['data'])
        ? root['data']
        : Array.isArray(root?.['items'])
          ? root['items']
          : [];

  const items: WebSearchResultItem[] = [];
  for (const entry of candidates) {
    if (items.length >= maxResults) break;
    const rec = asRecord(entry);
    if (!rec) continue;
    const title = asString(rec['title']) || asString(rec['name']) || '未命名结果';
    const url = asString(rec['url']) || asString(rec['link']);
    const rawSnippet =
      asString(rec['content']) || asString(rec['snippet']) || asString(rec['description']);
    const snippet =
      rawSnippet.length > MAX_SNIPPET_LENGTH
        ? `${rawSnippet.slice(0, MAX_SNIPPET_LENGTH)}…`
        : rawSnippet;
    if (!title && !snippet) continue;
    items.push({ title, url, snippet });
  }
  return items;
}

/**
 * 执行一次用户自配的联网检索请求（零私有后端绑定，全链路脱敏与 AbortSignal 联动）。
 */
export async function executeWebSearch(input: {
  readonly query: string;
  readonly maxResults?: number;
  readonly config: WebSearchAdapterConfig;
  readonly transport: LlmHttpTransport;
  readonly resolveSecret: SecretResolver;
  readonly signal: import('../types/common.js').AbortSignalLike;
}): Promise<WebSearchOutput> {
  const { config, transport, resolveSecret, signal } = input;
  const query = input.query.trim();
  if (!query) {
    throw new Error('联网检索关键词不能为空');
  }
  if (config.provider === 'none') {
    throw new Error('联网检索适配器未启用，请先在「工具集」页面配置 Tavily 或自定义端点');
  }
  if (signal.aborted) {
    throw new Error('联网检索已取消');
  }

  const maxResults = Math.max(
    1,
    Math.min(10, Math.floor(input.maxResults ?? config.maxResults ?? 5)),
  );
  const apiKey = config.secretRefId ? await resolveSecret(config.secretRefId) : undefined;
  const knownSecrets = apiKey ? [apiKey] : [];

  if (config.provider === 'tavily') {
    if (!apiKey) {
      throw new Error('尚未配置 Tavily API Key，请先在「工具集」页面的密钥保险箱中保存密钥');
    }
    const url = config.endpoint.trim() || DEFAULT_TAVILY_ENDPOINT;
    try {
      const resp = await transport.request({
        url,
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${apiKey}`,
        },
        body: JSON.stringify({
          query,
          max_results: maxResults,
          search_depth: 'basic',
          include_answer: false,
        }),
        signal,
        timeoutMs: config.timeoutMs,
      });
      const text = await resp.text();
      if (resp.status < 200 || resp.status >= 300) {
        const safe = sanitizeText(text, knownSecrets).slice(0, 200);
        throw new Error(`Tavily 请求失败 (HTTP ${resp.status})${safe ? `: ${safe}` : ''}`);
      }
      const parsed: unknown = JSON.parse(text);
      return {
        provider: 'tavily',
        query,
        results: normalizeSearchItems(parsed, maxResults),
      };
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      throw new Error(sanitizeText(msg, knownSecrets));
    }
  }

  // custom 用户自定义端点
  const customUrl = config.endpoint.trim();
  if (!customUrl) {
    throw new Error('自定义联网检索端点 URL 不能为空');
  }
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
  };
  if (apiKey) {
    const headerName = config.customHeaderName.trim() || 'Authorization';
    headers[headerName] = config.customHeaderBearer ? `Bearer ${apiKey}` : apiKey;
  }

  try {
    const resp = await transport.request({
      url: customUrl,
      method: 'POST',
      headers,
      body: JSON.stringify({ query, max_results: maxResults }),
      signal,
      timeoutMs: config.timeoutMs,
    });
    const text = await resp.text();
    if (resp.status < 200 || resp.status >= 300) {
      const safe = sanitizeText(text, knownSecrets).slice(0, 200);
      throw new Error(`自定义搜索端点失败 (HTTP ${resp.status})${safe ? `: ${safe}` : ''}`);
    }
    const parsed: unknown = JSON.parse(text);
    return {
      provider: 'custom',
      query,
      results: normalizeSearchItems(parsed, maxResults),
    };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    throw new Error(sanitizeText(msg, knownSecrets));
  }
}

/** 构造可供模型调用的可选联网检索工具 */
export function createWebSearchToolHandler(options: {
  readonly config: WebSearchAdapterConfig;
  readonly transport: LlmHttpTransport;
  readonly resolveSecret: SecretResolver;
}): RpToolHandler {
  return {
    name: 'web_search',
    definition: {
      name: 'web_search',
      description:
        '通过用户自配的联网检索适配器查询现实世界公开资料、历史典故或百科事实（仅在确实需要外部实时/现实资料时调用）。',
      parameters: {
        type: 'object',
        properties: {
          query: {
            type: 'string',
            description: '简洁明确的检索词。',
          },
          maxResults: {
            type: 'integer',
            minimum: 1,
            maximum: 8,
            description: '期望返回条数，默认沿用适配器配置。',
          },
        },
        required: ['query'],
      },
    },
    async execute(args, ctx) {
      if (ctx.signal.aborted) {
        return { ok: false, error: '联网检索已取消', summary: '联网检索已取消' };
      }
      const query = typeof args['query'] === 'string' ? args['query'].trim() : '';
      if (!query) {
        return { ok: false, error: '请提供非空的检索关键词 query', summary: '联网检索缺少 query' };
      }
      const maxResults = typeof args['maxResults'] === 'number' ? args['maxResults'] : undefined;
      try {
        const res = await executeWebSearch({
          query,
          ...(maxResults !== undefined ? { maxResults } : {}),
          config: options.config,
          transport: options.transport,
          resolveSecret: options.resolveSecret,
          signal: ctx.signal,
        });
        return {
          ok: true,
          data: {
            provider: res.provider,
            query: res.query,
            count: res.results.length,
            results: res.results,
          },
          summary: `联网检索「${query}」返回 ${res.results.length} 条结果`,
        };
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        return { ok: false, error: msg, summary: `联网检索失败：${msg}` };
      }
    },
  };
}
