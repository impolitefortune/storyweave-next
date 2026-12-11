import {
  DEFAULT_WEB_SEARCH_ADAPTER_CONFIG,
  type WebSearchAdapterConfig,
  type WebSearchProviderKind,
} from '@storyweave/core';
import type { AppRuntime } from './runtime';

const STORAGE_KEY = 'storyweave.web_search_config.v1';
export const WEB_SEARCH_SECRET_REF_ID = 'tool:web_search:api_key';

function isValidProvider(val: unknown): val is WebSearchProviderKind {
  return val === 'none' || val === 'tavily' || val === 'custom';
}

/** 读取设备本地联网检索配置（绝不包含明文密钥，仅存元数据与 secretRefId） */
export function loadWebSearchConfig(): WebSearchAdapterConfig {
  try {
    if (typeof globalThis.localStorage === 'undefined') {
      return DEFAULT_WEB_SEARCH_ADAPTER_CONFIG;
    }
    const raw = globalThis.localStorage.getItem(STORAGE_KEY);
    if (!raw) return DEFAULT_WEB_SEARCH_ADAPTER_CONFIG;
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    const provider = isValidProvider(parsed['provider'])
      ? parsed['provider']
      : DEFAULT_WEB_SEARCH_ADAPTER_CONFIG.provider;
    const endpoint =
      typeof parsed['endpoint'] === 'string'
        ? parsed['endpoint'].trim()
        : DEFAULT_WEB_SEARCH_ADAPTER_CONFIG.endpoint;
    const customHeaderName =
      typeof parsed['customHeaderName'] === 'string' && parsed['customHeaderName'].trim()
        ? parsed['customHeaderName'].trim()
        : DEFAULT_WEB_SEARCH_ADAPTER_CONFIG.customHeaderName;
    const customHeaderBearer =
      typeof parsed['customHeaderBearer'] === 'boolean'
        ? parsed['customHeaderBearer']
        : DEFAULT_WEB_SEARCH_ADAPTER_CONFIG.customHeaderBearer;
    const maxResults =
      typeof parsed['maxResults'] === 'number' && Number.isFinite(parsed['maxResults'])
        ? Math.max(1, Math.min(10, Math.floor(parsed['maxResults'])))
        : DEFAULT_WEB_SEARCH_ADAPTER_CONFIG.maxResults;
    const timeoutMs =
      typeof parsed['timeoutMs'] === 'number' && Number.isFinite(parsed['timeoutMs'])
        ? Math.max(1000, Math.min(60000, Math.floor(parsed['timeoutMs'])))
        : DEFAULT_WEB_SEARCH_ADAPTER_CONFIG.timeoutMs;

    return {
      provider,
      endpoint,
      secretRefId: WEB_SEARCH_SECRET_REF_ID,
      customHeaderName,
      customHeaderBearer,
      maxResults,
      timeoutMs,
    };
  } catch {
    return DEFAULT_WEB_SEARCH_ADAPTER_CONFIG;
  }
}

/** 保存联网检索元数据（仅元数据落 localStorage，API Key 走 ISecretStore） */
export function saveWebSearchConfig(config: WebSearchAdapterConfig): WebSearchAdapterConfig {
  const sanitized: WebSearchAdapterConfig = {
    provider: isValidProvider(config.provider) ? config.provider : 'none',
    endpoint: config.endpoint.trim(),
    secretRefId: WEB_SEARCH_SECRET_REF_ID,
    customHeaderName: config.customHeaderName.trim() || 'Authorization',
    customHeaderBearer: Boolean(config.customHeaderBearer),
    maxResults: Math.max(1, Math.min(10, Math.floor(config.maxResults || 5))),
    timeoutMs: Math.max(1000, Math.min(60000, Math.floor(config.timeoutMs || 10_000))),
  };
  try {
    if (typeof globalThis.localStorage !== 'undefined') {
      globalThis.localStorage.setItem(STORAGE_KEY, JSON.stringify(sanitized));
    }
  } catch {
    // 忽略无痕模式或存储受限
  }
  return sanitized;
}

export async function saveWebSearchApiKey(runtime: AppRuntime, apiKey: string): Promise<void> {
  const trimmed = apiKey.trim();
  if (!trimmed) return;
  await runtime.secrets.setSecret(WEB_SEARCH_SECRET_REF_ID, trimmed);
}

export async function hasWebSearchApiKey(runtime: AppRuntime): Promise<boolean> {
  return runtime.secrets.hasSecret(WEB_SEARCH_SECRET_REF_ID);
}

export async function clearWebSearchApiKey(runtime: AppRuntime): Promise<void> {
  await runtime.secrets.deleteSecret(WEB_SEARCH_SECRET_REF_ID);
}
