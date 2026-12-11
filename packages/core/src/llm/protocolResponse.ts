import type { ProviderProtocol } from '../types/provider.js';
import type { LlmToolCall, LlmToolCallDelta, LlmUsage } from './types.js';
import { LlmError } from './types.js';

export interface ParsedPayload {
  readonly text: string;
  readonly reasoning: string;
  readonly toolCalls?: readonly LlmToolCall[];
  readonly toolCallDeltas?: readonly LlmToolCallDelta[];
  readonly finishReason: string | null;
  readonly usage: Partial<LlmUsage>;
  readonly done: boolean;
}

const EMPTY_PAYLOAD: ParsedPayload = {
  text: '',
  reasoning: '',
  finishReason: null,
  usage: {},
  done: false,
};

function asRecord(val: unknown): Record<string, unknown> | null {
  return val !== null && typeof val === 'object' && !Array.isArray(val)
    ? (val as Record<string, unknown>)
    : null;
}

function asNumber(val: unknown): number | undefined {
  return typeof val === 'number' && Number.isFinite(val) ? val : undefined;
}

function asString(val: unknown): string | undefined {
  return typeof val === 'string' ? val : undefined;
}

function pickUsage(
  inputTokens?: number,
  cachedTokens?: number,
  outputTokens?: number,
): Partial<LlmUsage> {
  return {
    ...(inputTokens !== undefined ? { inputTokens } : {}),
    ...(cachedTokens !== undefined ? { cachedTokens } : {}),
    ...(outputTokens !== undefined ? { outputTokens } : {}),
  };
}

function extractOpenAiUsage(raw: Record<string, unknown> | null): Partial<LlmUsage> {
  if (!raw) return {};
  const details = asRecord(raw['prompt_tokens_details']);
  const cached = asNumber(details?.['cached_tokens']) ?? asNumber(raw['prompt_cache_hit_tokens']);
  return pickUsage(asNumber(raw['prompt_tokens']), cached, asNumber(raw['completion_tokens']));
}

function stringifyArguments(val: unknown): string {
  if (typeof val === 'string') return val;
  if (val !== undefined && val !== null) {
    try {
      return JSON.stringify(val);
    } catch {
      return '{}';
    }
  }
  return '{}';
}

function extractOpenAiStyleToolCalls(rawList: unknown, prefix: string): LlmToolCall[] {
  if (!Array.isArray(rawList)) return [];
  const calls: LlmToolCall[] = [];
  rawList.forEach((item, idx) => {
    const rec = asRecord(item);
    const fn = asRecord(rec?.['function']);
    const name = asString(fn?.['name']);
    if (!name) return;
    calls.push({
      id: asString(rec?.['id']) ?? `${prefix}_${idx}_${name}`,
      name,
      argumentsJson: stringifyArguments(fn?.['arguments']),
    });
  });
  return calls;
}

function extractOpenAiToolCallDeltas(rawList: unknown): LlmToolCallDelta[] {
  if (!Array.isArray(rawList)) return [];
  const deltas: LlmToolCallDelta[] = [];
  rawList.forEach((item, fallbackIdx) => {
    const rec = asRecord(item);
    if (!rec) return;
    const fn = asRecord(rec['function']);
    const index = asNumber(rec['index']) ?? fallbackIdx;
    const id = asString(rec['id']);
    const name = asString(fn?.['name']);
    const argumentsDelta = asString(fn?.['arguments']);
    if (id !== undefined || name !== undefined || argumentsDelta !== undefined) {
      deltas.push({
        index,
        ...(id !== undefined ? { id } : {}),
        ...(name !== undefined ? { name } : {}),
        ...(argumentsDelta !== undefined ? { argumentsDelta } : {}),
      });
    }
  });
  return deltas;
}

function extractGeminiParts(parts: unknown[]): {
  text: string;
  reasoning: string;
  toolCalls: LlmToolCall[];
} {
  let text = '';
  let reasoning = '';
  const toolCalls: LlmToolCall[] = [];
  parts.forEach((part, idx) => {
    const rec = asRecord(part);
    if (!rec) return;
    const fnCall = asRecord(rec['functionCall']);
    if (fnCall) {
      const name = asString(fnCall['name']);
      if (name) {
        toolCalls.push({
          id: asString(fnCall['id']) ?? `gemini_call_${idx}_${name}`,
          name,
          argumentsJson: stringifyArguments(fnCall['args']),
        });
      }
      return;
    }
    if (rec['thought'] === true) reasoning += asString(rec['text']) ?? '';
    else text += asString(rec['text']) ?? '';
  });
  return { text, reasoning, toolCalls };
}

/** 解析非流式 JSON 响应 */
export function parseNonStreamResponse(protocol: ProviderProtocol, rawText: string): ParsedPayload {
  let json: unknown;
  try {
    json = JSON.parse(rawText);
  } catch (err) {
    throw new LlmError('INVALID_RESPONSE', '模型返回的非流式响应不是合法 JSON', { cause: err });
  }
  const root = asRecord(json);
  if (!root) {
    throw new LlmError('INVALID_RESPONSE', '模型返回了非对象 JSON 结构');
  }

  if (protocol === 'openai_compatible') {
    const choices = Array.isArray(root['choices']) ? root['choices'] : [];
    const first = asRecord(choices[0]);
    const message = asRecord(first?.['message']);
    const toolCalls = extractOpenAiStyleToolCalls(message?.['tool_calls'], 'openai_call');
    return {
      text: asString(message?.['content']) ?? '',
      reasoning: asString(message?.['reasoning_content']) ?? asString(message?.['reasoning']) ?? '',
      ...(toolCalls.length > 0 ? { toolCalls } : {}),
      finishReason: asString(first?.['finish_reason']) ?? null,
      usage: extractOpenAiUsage(asRecord(root['usage'])),
      done: true,
    };
  }

  if (protocol === 'anthropic') {
    const blocks = Array.isArray(root['content']) ? root['content'] : [];
    let text = '';
    let reasoning = '';
    const toolCalls: LlmToolCall[] = [];
    blocks.forEach((block, idx) => {
      const rec = asRecord(block);
      if (rec?.['type'] === 'text') text += asString(rec['text']) ?? '';
      if (rec?.['type'] === 'thinking') reasoning += asString(rec['thinking']) ?? '';
      if (rec?.['type'] === 'tool_use') {
        const name = asString(rec['name']);
        if (name) {
          toolCalls.push({
            id: asString(rec['id']) ?? `anthropic_call_${idx}_${name}`,
            name,
            argumentsJson: stringifyArguments(rec['input']),
          });
        }
      }
    });
    const u = asRecord(root['usage']);
    return {
      text,
      reasoning,
      ...(toolCalls.length > 0 ? { toolCalls } : {}),
      finishReason: asString(root['stop_reason']) ?? null,
      usage: pickUsage(
        asNumber(u?.['input_tokens']),
        asNumber(u?.['cache_read_input_tokens']),
        asNumber(u?.['output_tokens']),
      ),
      done: true,
    };
  }

  if (protocol === 'gemini') {
    const candidates = Array.isArray(root['candidates']) ? root['candidates'] : [];
    const first = asRecord(candidates[0]);
    const content = asRecord(first?.['content']);
    const parts = Array.isArray(content?.['parts']) ? content['parts'] : [];
    const { text, reasoning, toolCalls } = extractGeminiParts(parts);
    const meta = asRecord(root['usageMetadata']);
    return {
      text,
      reasoning,
      ...(toolCalls.length > 0 ? { toolCalls } : {}),
      finishReason: asString(first?.['finishReason']) ?? null,
      usage: pickUsage(
        asNumber(meta?.['promptTokenCount']),
        asNumber(meta?.['cachedContentTokenCount']),
        asNumber(meta?.['candidatesTokenCount']),
      ),
      done: true,
    };
  }

  // Ollama
  const message = asRecord(root['message']);
  const toolCalls = extractOpenAiStyleToolCalls(message?.['tool_calls'], 'ollama_call');
  return {
    text: asString(message?.['content']) ?? '',
    reasoning: asString(message?.['thinking']) ?? '',
    ...(toolCalls.length > 0 ? { toolCalls } : {}),
    finishReason: asString(root['done_reason']) ?? (root['done'] === true ? 'stop' : null),
    usage: pickUsage(asNumber(root['prompt_eval_count']), undefined, asNumber(root['eval_count'])),
    done: root['done'] === true,
  };
}

/** 解析单条流式事件载荷，明确返回是否收到协议级正常终止信号 done */
export function parseStreamPayload(
  protocol: ProviderProtocol,
  eventName: string,
  dataStr: string,
): ParsedPayload {
  const trimmed = dataStr.trim();
  if (protocol === 'openai_compatible' && trimmed === '[DONE]') {
    return { ...EMPTY_PAYLOAD, done: true };
  }
  if (protocol === 'anthropic' && eventName === 'message_stop') {
    return { ...EMPTY_PAYLOAD, done: true };
  }

  let json: unknown;
  try {
    json = JSON.parse(trimmed);
  } catch {
    return EMPTY_PAYLOAD;
  }
  const root = asRecord(json);
  if (!root) return EMPTY_PAYLOAD;

  if (protocol === 'openai_compatible') {
    const choices = Array.isArray(root['choices']) ? root['choices'] : [];
    const first = asRecord(choices[0]);
    const delta = asRecord(first?.['delta']);
    const finishReason = asString(first?.['finish_reason']) ?? null;
    const toolCallDeltas = extractOpenAiToolCallDeltas(delta?.['tool_calls']);
    return {
      text: asString(delta?.['content']) ?? '',
      reasoning: asString(delta?.['reasoning_content']) ?? asString(delta?.['reasoning']) ?? '',
      ...(toolCallDeltas.length > 0 ? { toolCallDeltas } : {}),
      finishReason,
      usage: extractOpenAiUsage(asRecord(root['usage'])),
      done: finishReason !== null && finishReason.length > 0,
    };
  }

  if (protocol === 'anthropic') {
    const evtType = asString(root['type']) ?? eventName;
    if (evtType === 'message_start') {
      const msg = asRecord(root['message']);
      const u = asRecord(msg?.['usage']);
      return {
        ...EMPTY_PAYLOAD,
        usage: pickUsage(
          asNumber(u?.['input_tokens']),
          asNumber(u?.['cache_read_input_tokens']),
          undefined,
        ),
      };
    }
    if (evtType === 'content_block_start') {
      const block = asRecord(root['content_block']);
      if (block?.['type'] === 'tool_use') {
        const index = asNumber(root['index']) ?? 0;
        const id = asString(block['id']);
        const name = asString(block['name']);
        if (id || name) {
          return {
            ...EMPTY_PAYLOAD,
            toolCallDeltas: [
              {
                index,
                ...(id ? { id } : {}),
                ...(name ? { name } : {}),
              },
            ],
          };
        }
      }
      return EMPTY_PAYLOAD;
    }
    if (evtType === 'content_block_delta') {
      const delta = asRecord(root['delta']);
      const deltaType = asString(delta?.['type']);
      if (deltaType === 'input_json_delta') {
        const partial = asString(delta?.['partial_json']) ?? '';
        const index = asNumber(root['index']) ?? 0;
        return {
          ...EMPTY_PAYLOAD,
          ...(partial ? { toolCallDeltas: [{ index, argumentsDelta: partial }] } : {}),
        };
      }
      return {
        ...EMPTY_PAYLOAD,
        text: deltaType === 'text_delta' ? (asString(delta?.['text']) ?? '') : '',
        reasoning: deltaType === 'thinking_delta' ? (asString(delta?.['thinking']) ?? '') : '',
      };
    }
    if (evtType === 'message_delta') {
      const delta = asRecord(root['delta']);
      const u = asRecord(root['usage']);
      return {
        ...EMPTY_PAYLOAD,
        finishReason: asString(delta?.['stop_reason']) ?? null,
        usage: pickUsage(undefined, undefined, asNumber(u?.['output_tokens'])),
      };
    }
    return { ...EMPTY_PAYLOAD, done: evtType === 'message_stop' };
  }

  if (protocol === 'gemini') {
    const candidates = Array.isArray(root['candidates']) ? root['candidates'] : [];
    const first = asRecord(candidates[0]);
    const content = asRecord(first?.['content']);
    const parts = Array.isArray(content?.['parts']) ? content['parts'] : [];
    const { text, reasoning, toolCalls } = extractGeminiParts(parts);
    const finishReason = asString(first?.['finishReason']) ?? null;
    const meta = asRecord(root['usageMetadata']);
    return {
      text,
      reasoning,
      ...(toolCalls.length > 0 ? { toolCalls } : {}),
      finishReason,
      usage: pickUsage(
        asNumber(meta?.['promptTokenCount']),
        asNumber(meta?.['cachedContentTokenCount']),
        asNumber(meta?.['candidatesTokenCount']),
      ),
      done: finishReason !== null && finishReason.length > 0,
    };
  }

  // Ollama NDJSON
  const message = asRecord(root['message']);
  const isDone = root['done'] === true;
  const toolCalls = extractOpenAiStyleToolCalls(message?.['tool_calls'], 'ollama_call');
  return {
    text: asString(message?.['content']) ?? '',
    reasoning: asString(message?.['thinking']) ?? '',
    ...(toolCalls.length > 0 ? { toolCalls } : {}),
    finishReason: asString(root['done_reason']) ?? (isDone ? 'stop' : null),
    usage: pickUsage(asNumber(root['prompt_eval_count']), undefined, asNumber(root['eval_count'])),
    done: isDone,
  };
}
