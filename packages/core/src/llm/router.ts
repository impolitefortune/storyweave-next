import type { GenerationParams, ModelRoute, ModelRouteSlot, Provider } from '../types/provider.js';
import type { LlmRequest, SecretResolver } from './types.js';
import { LlmError, LlmRouteNotFoundError } from './types.js';

export interface ResolvedLlmTarget {
  readonly provider: Provider;
  readonly modelId: string;
  readonly params: GenerationParams;
  readonly apiKey?: string;
}

export interface ProviderRegistrySnapshot {
  readonly providers: readonly Provider[];
  readonly routes: readonly ModelRoute[];
}

/**
 * 统一任务级路由器：
 * complete() 与 stream() 共享唯一解析入口，彻底杜绝旧版流式漏路由缺陷。
 */
export class ProviderRouter {
  private readonly getSnapshot: () => ProviderRegistrySnapshot | Promise<ProviderRegistrySnapshot>;

  constructor(
    snapshotOrProvider:
      | ProviderRegistrySnapshot
      | (() => ProviderRegistrySnapshot | Promise<ProviderRegistrySnapshot>),
  ) {
    this.getSnapshot =
      typeof snapshotOrProvider === 'function' ? snapshotOrProvider : () => snapshotOrProvider;
  }

  async resolve(request: LlmRequest, resolveSecret: SecretResolver): Promise<ResolvedLlmTarget> {
    let provider: Provider | undefined = request.provider;
    let modelId: string | undefined = request.modelId;
    let routeParams: Partial<GenerationParams> = {};

    if (!provider) {
      const slot: ModelRouteSlot = request.slot ?? 'chat_slot_1';
      const { providers, routes } = await this.getSnapshot();
      const route = routes.find((r) => r.slot === slot);
      if (!route) {
        throw new LlmRouteNotFoundError(`未配置模型路由槽位: ${slot}`);
      }
      provider = providers.find((p) => p.id === route.providerId);
      if (!provider) {
        throw new LlmRouteNotFoundError(`路由槽位 ${slot} 指向的服务商不存在: ${route.providerId}`);
      }
      modelId = modelId ?? route.modelId;
      routeParams = route.params;
    }

    if (!provider.enabled) {
      throw new LlmRouteNotFoundError(`目标服务商已停用: ${provider.name}`);
    }

    let apiKey: string | undefined;
    if (provider.secretRefId) {
      apiKey = await resolveSecret(provider.secretRefId);
      if (!apiKey) {
        throw new LlmError('SECRET_MISSING', `服务商 "${provider.name}" 的密钥未配置或已丢失`, {
          retryable: false,
        });
      }
    }

    const mergedParams: GenerationParams = {
      stream: true,
      ...routeParams,
      ...request.params,
    };

    return {
      provider,
      modelId: modelId ?? provider.defaultModel,
      params: mergedParams,
      ...(apiKey !== undefined ? { apiKey } : {}),
    };
  }
}
