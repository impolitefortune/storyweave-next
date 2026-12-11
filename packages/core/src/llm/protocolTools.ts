import type { LlmMessage, LlmToolChoice, LlmToolDefinition } from './types.js';

/** 安全解析工具参数 JSON 为对象（供 Anthropic/Gemini/Ollama 等要求对象参数的协议使用） */
export function parseToolArgsToObject(argumentsJson: string): Record<string, unknown> {
  const trimmed = argumentsJson.trim();
  if (!trimmed) return {};
  try {
    const parsed: unknown = JSON.parse(trimmed);
    if (parsed !== null && typeof parsed === 'object' && !Array.isArray(parsed)) {
      return parsed as Record<string, unknown>;
    }
    return { value: parsed };
  } catch {
    return { _raw: trimmed };
  }
}

/** Gemini functionResponse.response 必须是 JSON 对象，不能是裸字符串 */
function wrapGeminiResponseObject(content: string): Record<string, unknown> {
  const trimmed = content.trim();
  if (trimmed.startsWith('{') && trimmed.endsWith('}')) {
    try {
      const parsed: unknown = JSON.parse(trimmed);
      if (parsed !== null && typeof parsed === 'object' && !Array.isArray(parsed)) {
        return parsed as Record<string, unknown>;
      }
    } catch {
      // 回退为包装对象
    }
  }
  return { result: content };
}

/** OpenAI Compatible 消息编码（支持 assistant.tool_calls 与 role='tool'） */
export function encodeOpenAiMessages(
  messages: readonly LlmMessage[],
): Array<Record<string, unknown>> {
  return messages.map((m) => {
    if (m.role === 'tool') {
      return {
        role: 'tool',
        content: m.content,
        tool_call_id: m.toolCallId ?? '',
        ...(m.name ? { name: m.name } : {}),
      };
    }
    if (m.role === 'assistant' && m.toolCalls && m.toolCalls.length > 0) {
      return {
        role: 'assistant',
        content: m.content.length > 0 ? m.content : null,
        tool_calls: m.toolCalls.map((tc) => ({
          id: tc.id,
          type: 'function',
          function: {
            name: tc.name,
            arguments: tc.argumentsJson,
          },
        })),
      };
    }
    return {
      role: m.role,
      content: m.content,
      ...(m.name ? { name: m.name } : {}),
    };
  });
}

export function encodeOpenAiTools(
  tools: readonly LlmToolDefinition[],
): Array<Record<string, unknown>> {
  return tools.map((t) => ({
    type: 'function',
    function: {
      name: t.name,
      description: t.description,
      parameters: t.parameters,
    },
  }));
}

export function encodeOpenAiToolChoice(choice: LlmToolChoice): unknown {
  if (typeof choice === 'string') return choice;
  return { type: 'function', function: { name: choice.name } };
}

/** Anthropic 消息编码（结构化 content blocks：正确支持 tool_use 与合并连续 tool_result） */
export function encodeAnthropicPayload(messages: readonly LlmMessage[]): {
  systemText: string;
  conversation: Array<{
    role: 'user' | 'assistant';
    content: string | Array<Record<string, unknown>>;
  }>;
} {
  const sysParts: string[] = [];
  const rawTurns: Array<{
    role: 'user' | 'assistant';
    blocks: Array<Record<string, unknown>>;
    plainTextOnly: boolean;
  }> = [];

  for (const m of messages) {
    if (m.role === 'system') {
      if (m.content.trim()) sysParts.push(m.content);
      continue;
    }

    if (m.role === 'tool') {
      const block: Record<string, unknown> = {
        type: 'tool_result',
        tool_use_id: m.toolCallId ?? '',
        content: m.content,
      };
      const prev = rawTurns[rawTurns.length - 1];
      if (prev && prev.role === 'user') {
        prev.blocks.push(block);
        prev.plainTextOnly = false;
      } else {
        rawTurns.push({ role: 'user', blocks: [block], plainTextOnly: false });
      }
      continue;
    }

    if (m.role === 'assistant') {
      const blocks: Array<Record<string, unknown>> = [];
      if (m.content.length > 0) blocks.push({ type: 'text', text: m.content });
      const hasCalls = Boolean(m.toolCalls && m.toolCalls.length > 0);
      if (m.toolCalls) {
        for (const tc of m.toolCalls) {
          blocks.push({
            type: 'tool_use',
            id: tc.id,
            name: tc.name,
            input: parseToolArgsToObject(tc.argumentsJson),
          });
        }
      }
      if (blocks.length === 0) continue;
      const prev = rawTurns[rawTurns.length - 1];
      if (prev && prev.role === 'assistant') {
        prev.blocks.push(...blocks);
        if (hasCalls) prev.plainTextOnly = false;
      } else {
        rawTurns.push({ role: 'assistant', blocks, plainTextOnly: !hasCalls });
      }
      continue;
    }

    // user 消息
    const textBlock = { type: 'text', text: m.content };
    const prev = rawTurns[rawTurns.length - 1];
    if (prev && prev.role === 'user') {
      prev.blocks.push(textBlock);
    } else {
      rawTurns.push({ role: 'user', blocks: [textBlock], plainTextOnly: true });
    }
  }

  const conversation = rawTurns.map((turn) => {
    if (turn.plainTextOnly) {
      const joined = turn.blocks
        .map((b) => (typeof b['text'] === 'string' ? b['text'] : ''))
        .join('\n\n');
      return { role: turn.role, content: joined };
    }
    return { role: turn.role, content: turn.blocks };
  });

  return { systemText: sysParts.join('\n\n'), conversation };
}

export function encodeAnthropicTools(
  tools: readonly LlmToolDefinition[],
): Array<Record<string, unknown>> {
  return tools.map((t) => ({
    name: t.name,
    description: t.description,
    input_schema: t.parameters,
  }));
}

export function encodeAnthropicToolChoice(choice: LlmToolChoice): Record<string, unknown> {
  if (choice === 'auto') return { type: 'auto' };
  if (choice === 'required') return { type: 'any' };
  if (choice === 'none') return { type: 'none' };
  return { type: 'tool', name: choice.name };
}

/** Gemini 消息编码（结构化 parts：正确支持 functionCall 与 functionResponse） */
export function encodeGeminiPayload(messages: readonly LlmMessage[]): {
  systemText: string;
  contents: Array<{ role: 'user' | 'model'; parts: Array<Record<string, unknown>> }>;
} {
  const sysParts: string[] = [];
  const contents: Array<{ role: 'user' | 'model'; parts: Array<Record<string, unknown>> }> = [];

  const appendTurn = (role: 'user' | 'model', parts: Array<Record<string, unknown>>): void => {
    if (parts.length === 0) return;
    const prev = contents[contents.length - 1];
    if (prev && prev.role === role) {
      prev.parts.push(...parts);
    } else {
      contents.push({ role, parts });
    }
  };

  for (const m of messages) {
    if (m.role === 'system') {
      if (m.content.trim()) sysParts.push(m.content);
      continue;
    }
    if (m.role === 'tool') {
      appendTurn('user', [
        {
          functionResponse: {
            name: m.name || 'tool',
            response: wrapGeminiResponseObject(m.content),
          },
        },
      ]);
      continue;
    }
    if (m.role === 'assistant') {
      const parts: Array<Record<string, unknown>> = [];
      if (m.content.length > 0) parts.push({ text: m.content });
      if (m.toolCalls) {
        for (const tc of m.toolCalls) {
          parts.push({
            functionCall: {
              name: tc.name,
              args: parseToolArgsToObject(tc.argumentsJson),
            },
          });
        }
      }
      appendTurn('model', parts);
      continue;
    }
    appendTurn('user', [{ text: m.content }]);
  }

  return { systemText: sysParts.join('\n\n'), contents };
}

export function encodeGeminiTools(
  tools: readonly LlmToolDefinition[],
): Array<Record<string, unknown>> {
  return [
    {
      functionDeclarations: tools.map((t) => ({
        name: t.name,
        description: t.description,
        parameters: t.parameters,
      })),
    },
  ];
}

export function encodeGeminiToolConfig(choice: LlmToolChoice): Record<string, unknown> {
  if (choice === 'auto') return { functionCallingConfig: { mode: 'AUTO' } };
  if (choice === 'none') return { functionCallingConfig: { mode: 'NONE' } };
  if (choice === 'required') return { functionCallingConfig: { mode: 'ANY' } };
  return {
    functionCallingConfig: {
      mode: 'ANY',
      allowedFunctionNames: [choice.name],
    },
  };
}

/** Ollama 原生 /api/chat 消息编码（arguments 必须为对象而非字符串） */
export function encodeOllamaMessages(
  messages: readonly LlmMessage[],
): Array<Record<string, unknown>> {
  return messages.map((m) => {
    if (m.role === 'assistant' && m.toolCalls && m.toolCalls.length > 0) {
      return {
        role: 'assistant',
        content: m.content,
        tool_calls: m.toolCalls.map((tc) => ({
          function: {
            name: tc.name,
            arguments: parseToolArgsToObject(tc.argumentsJson),
          },
        })),
      };
    }
    if (m.role === 'tool') {
      return {
        role: 'tool',
        content: m.content,
        ...(m.name ? { tool_name: m.name } : {}),
      };
    }
    return { role: m.role, content: m.content };
  });
}
