import type { GenerationParams, Provider } from '../types/provider.js';
import {
  encodeAnthropicPayload,
  encodeAnthropicToolChoice,
  encodeAnthropicTools,
  encodeGeminiPayload,
  encodeGeminiToolConfig,
  encodeGeminiTools,
  encodeOllamaMessages,
  encodeOpenAiMessages,
  encodeOpenAiToolChoice,
  encodeOpenAiTools,
} from './protocolTools.js';
import type {
  DegradableParamGroup,
  LlmMessage,
  LlmResponseFormat,
  LlmToolChoice,
  LlmToolDefinition,
} from './types.js';

export interface BuiltProtocolRequest {
  readonly url: string;
  readonly headers: Record<string, string>;
  readonly body: string;
  readonly streamFormat: 'sse' | 'ndjson';
  /** 本次请求实际携带的可降级参数组，供 400/422 按需剥离 */
  readonly includedGroups: ReadonlySet<DegradableParamGroup>;
}

function trimTrailingSlash(url: string): string {
  return url.replace(/\/+$/, '');
}

/** 按协议构造标准 HTTP 请求，并记录已携带的可降级参数组 */
export function buildProtocolRequest(options: {
  provider: Provider;
  modelId: string;
  messages: readonly LlmMessage[];
  params: GenerationParams;
  stream: boolean;
  responseFormat?: LlmResponseFormat;
  tools?: readonly LlmToolDefinition[];
  toolChoice?: LlmToolChoice;
  apiKey?: string;
  stripGroups: ReadonlySet<DegradableParamGroup>;
}): BuiltProtocolRequest {
  const {
    provider,
    modelId,
    messages,
    params,
    stream,
    responseFormat,
    tools,
    toolChoice,
    apiKey,
    stripGroups,
  } = options;
  const base = trimTrailingSlash(provider.baseUrl);
  const includedGroups = new Set<DegradableParamGroup>();
  const activeTools = !stripGroups.has('tools') && tools && tools.length > 0 ? tools : undefined;

  if (provider.protocol === 'openai_compatible') {
    const url = base.endsWith('/chat/completions') ? base : `${base}/chat/completions`;
    const headers: Record<string, string> = {
      ...provider.extraHeaders,
      'Content-Type': 'application/json',
    };
    if (apiKey) headers['Authorization'] = `Bearer ${apiKey}`;

    const bodyObj: Record<string, unknown> = {
      model: modelId,
      messages: encodeOpenAiMessages(messages),
      stream,
    };
    if (params.temperature !== undefined) bodyObj['temperature'] = params.temperature;
    if (params.maxTokens !== undefined) bodyObj['max_tokens'] = params.maxTokens;

    if (stream && !stripGroups.has('stream_options')) {
      bodyObj['stream_options'] = { include_usage: true };
      includedGroups.add('stream_options');
    }
    if (!stripGroups.has('sampling_advanced')) {
      let hasAdv = false;
      if (params.topP !== undefined) {
        bodyObj['top_p'] = params.topP;
        hasAdv = true;
      }
      if (params.presencePenalty !== undefined) {
        bodyObj['presence_penalty'] = params.presencePenalty;
        hasAdv = true;
      }
      if (params.frequencyPenalty !== undefined) {
        bodyObj['frequency_penalty'] = params.frequencyPenalty;
        hasAdv = true;
      }
      if (hasAdv) includedGroups.add('sampling_advanced');
    }
    if (
      !stripGroups.has('thinking') &&
      params.reasoningEffort !== undefined &&
      params.reasoningEffort !== 'none'
    ) {
      bodyObj['reasoning_effort'] = params.reasoningEffort;
      includedGroups.add('thinking');
    }
    if (!stripGroups.has('response_format') && responseFormat && responseFormat.type !== 'text') {
      bodyObj['response_format'] =
        responseFormat.type === 'json_object'
          ? { type: 'json_object' }
          : {
              type: 'json_schema',
              json_schema: { name: responseFormat.name, schema: responseFormat.schema },
            };
      includedGroups.add('response_format');
    }
    if (activeTools) {
      bodyObj['tools'] = encodeOpenAiTools(activeTools);
      if (toolChoice) bodyObj['tool_choice'] = encodeOpenAiToolChoice(toolChoice);
      includedGroups.add('tools');
    }

    return { url, headers, body: JSON.stringify(bodyObj), streamFormat: 'sse', includedGroups };
  }

  if (provider.protocol === 'anthropic') {
    const url = base.endsWith('/messages') ? base : `${base}/messages`;
    const headers: Record<string, string> = {
      ...provider.extraHeaders,
      'Content-Type': 'application/json',
      'anthropic-version': '2023-06-01',
    };
    if (apiKey) headers['x-api-key'] = apiKey;

    const { systemText, conversation } = encodeAnthropicPayload(messages);
    const bodyObj: Record<string, unknown> = {
      model: modelId,
      max_tokens: params.maxTokens ?? 4096,
      stream,
      messages: conversation,
    };
    if (systemText) bodyObj['system'] = systemText;
    if (params.temperature !== undefined) bodyObj['temperature'] = params.temperature;
    if (!stripGroups.has('sampling_advanced') && params.topP !== undefined) {
      bodyObj['top_p'] = params.topP;
      includedGroups.add('sampling_advanced');
    }
    if (!stripGroups.has('thinking') && params.thinkingBudget && params.thinkingBudget > 0) {
      bodyObj['thinking'] = { type: 'enabled', budget_tokens: params.thinkingBudget };
      includedGroups.add('thinking');
    }
    if (activeTools) {
      bodyObj['tools'] = encodeAnthropicTools(activeTools);
      if (toolChoice) bodyObj['tool_choice'] = encodeAnthropicToolChoice(toolChoice);
      includedGroups.add('tools');
    }

    return { url, headers, body: JSON.stringify(bodyObj), streamFormat: 'sse', includedGroups };
  }

  if (provider.protocol === 'gemini') {
    const action = stream ? 'streamGenerateContent?alt=sse' : 'generateContent';
    const url = `${base}/models/${encodeURIComponent(modelId)}:${action}`;
    // 始终通过 Header 传递密钥，禁止拼在 URL query 中导致代理或报错日志泄露
    const headers: Record<string, string> = {
      ...provider.extraHeaders,
      'Content-Type': 'application/json',
    };
    if (apiKey) headers['x-goog-api-key'] = apiKey;

    const { systemText, contents } = encodeGeminiPayload(messages);
    const generationConfig: Record<string, unknown> = {};
    if (params.temperature !== undefined) generationConfig['temperature'] = params.temperature;
    if (params.maxTokens !== undefined) generationConfig['maxOutputTokens'] = params.maxTokens;
    if (!stripGroups.has('sampling_advanced') && params.topP !== undefined) {
      generationConfig['topP'] = params.topP;
      includedGroups.add('sampling_advanced');
    }
    if (!stripGroups.has('thinking') && params.thinkingBudget !== undefined) {
      generationConfig['thinkingConfig'] = { thinkingBudget: params.thinkingBudget };
      includedGroups.add('thinking');
    }
    if (!stripGroups.has('response_format') && responseFormat && responseFormat.type !== 'text') {
      generationConfig['responseMimeType'] = 'application/json';
      if (responseFormat.type === 'json_schema') {
        generationConfig['responseSchema'] = responseFormat.schema;
      }
      includedGroups.add('response_format');
    }

    const bodyObj: Record<string, unknown> = {
      contents,
      ...(systemText ? { systemInstruction: { parts: [{ text: systemText }] } } : {}),
      ...(Object.keys(generationConfig).length > 0 ? { generationConfig } : {}),
    };
    if (activeTools) {
      bodyObj['tools'] = encodeGeminiTools(activeTools);
      if (toolChoice) bodyObj['toolConfig'] = encodeGeminiToolConfig(toolChoice);
      includedGroups.add('tools');
    }

    return { url, headers, body: JSON.stringify(bodyObj), streamFormat: 'sse', includedGroups };
  }

  // Ollama 原生 /api/chat 协议
  const url = base.endsWith('/api/chat') ? base : `${base}/api/chat`;
  const headers: Record<string, string> = {
    ...provider.extraHeaders,
    'Content-Type': 'application/json',
  };
  if (apiKey) headers['Authorization'] = `Bearer ${apiKey}`;

  const opts: Record<string, unknown> = {};
  if (params.temperature !== undefined) opts['temperature'] = params.temperature;
  if (params.maxTokens !== undefined) opts['num_predict'] = params.maxTokens;
  if (!stripGroups.has('sampling_advanced')) {
    let hasAdv = false;
    if (params.topP !== undefined) {
      opts['top_p'] = params.topP;
      hasAdv = true;
    }
    if (params.presencePenalty !== undefined) {
      opts['presence_penalty'] = params.presencePenalty;
      hasAdv = true;
    }
    if (params.frequencyPenalty !== undefined) {
      opts['frequency_penalty'] = params.frequencyPenalty;
      hasAdv = true;
    }
    if (hasAdv) includedGroups.add('sampling_advanced');
  }

  const bodyObj: Record<string, unknown> = {
    model: modelId,
    messages: encodeOllamaMessages(messages),
    stream,
    ...(Object.keys(opts).length > 0 ? { options: opts } : {}),
  };
  if (!stripGroups.has('response_format') && responseFormat && responseFormat.type !== 'text') {
    bodyObj['format'] = responseFormat.type === 'json_object' ? 'json' : responseFormat.schema;
    includedGroups.add('response_format');
  }
  if (activeTools) {
    bodyObj['tools'] = encodeOpenAiTools(activeTools);
    includedGroups.add('tools');
  }

  return { url, headers, body: JSON.stringify(bodyObj), streamFormat: 'ndjson', includedGroups };
}
