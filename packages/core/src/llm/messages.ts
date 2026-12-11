import type { LlmMessage, LlmMessageRole } from './types.js';

export interface PromptBlock {
  readonly id: string;
  readonly role: LlmMessageRole;
  readonly content: string;
  /** 数值越大优先级越高；裁剪时优先丢弃低优先级块 */
  readonly priority: number;
  /** 钉住的块（如输出协议/格式约束）永远不参与预算裁剪 */
  readonly pinned?: boolean;
}

export interface AssembleMessagesInput {
  /** 静态前缀块（系统提示、角色基础设定、常驻世界书），置于消息最前以最大化命中 Prompt Cache */
  readonly staticBlocks?: readonly PromptBlock[];
  /** 标准多轮历史楼层 */
  readonly history?: readonly LlmMessage[];
  /** 靠后的动态注入块（记忆、当前状态、深度世界书、输出格式硬约束） */
  readonly dynamicBlocks?: readonly PromptBlock[];
  /** 最大上下文 Token 预算（不传则不裁剪） */
  readonly maxContextTokens?: number;
  /** 是否合并相邻相同 user/assistant 角色（适配 Anthropic/Gemini 严格交替约束） */
  readonly normalizeAlternating?: boolean;
}

export interface AssembleMessagesResult {
  readonly messages: LlmMessage[];
  readonly estimatedTokens: number;
  readonly droppedBlockIds: string[];
  readonly droppedHistoryCount: number;
}

/**
 * 零依赖轻量中英文混合 Token 估算器（CJK 约 1.5 字/token，ASCII 约 4 字符/token）。
 * 仅用于预算裁剪与 UI 预览，真实计费以网关返回的 usage 为准。
 */
export function estimateTokens(text: string): number {
  if (!text) return 0;
  let cjkCount = 0;
  let otherCount = 0;
  for (let i = 0; i < text.length; i += 1) {
    const code = text.charCodeAt(i);
    if (
      (code >= 0x4e00 && code <= 0x9fff) ||
      (code >= 0x3040 && code <= 0x30ff) ||
      (code >= 0xac00 && code <= 0xd7af) ||
      (code >= 0x3000 && code <= 0x303f) ||
      (code >= 0xff00 && code <= 0xffef)
    ) {
      cjkCount += 1;
    } else {
      otherCount += 1;
    }
  }
  return Math.ceil(cjkCount / 1.5 + otherCount / 4);
}

function estimateMessageTokens(msg: LlmMessage): number {
  let extra = 0;
  if (msg.toolCalls && msg.toolCalls.length > 0) {
    for (const tc of msg.toolCalls) {
      extra += estimateTokens(tc.name) + estimateTokens(tc.argumentsJson) + 8;
    }
  }
  return estimateTokens(msg.content) + extra + 4;
}

function hasToolCalls(msg: LlmMessage): boolean {
  return Boolean(msg.toolCalls && msg.toolCalls.length > 0);
}

function mergeAdjacentMessages(messages: readonly LlmMessage[]): LlmMessage[] {
  const result: LlmMessage[] = [];
  for (const msg of messages) {
    const prev = result[result.length - 1];
    if (
      prev &&
      prev.role === msg.role &&
      (msg.role === 'user' || msg.role === 'assistant') &&
      prev.name === msg.name &&
      !hasToolCalls(prev) &&
      !hasToolCalls(msg)
    ) {
      result[result.length - 1] = {
        ...prev,
        content: `${prev.content}\n\n${msg.content}`,
      };
    } else {
      result.push(msg);
    }
  }
  return result;
}

/**
 * 标准多轮 messages[] 组装器：
 * 1. 静态块靠前稳定排列，优先命中服务端 Prompt Cache；
 * 2. 超出预算时严格按「非 pinned 动态块（低优先级先丢）→ 最早历史楼层 → 非 pinned 静态块」裁剪；
 * 3. pinned=true 的输出协议/硬约束块绝对不可裁剪，彻底根治旧版优先级倒挂问题。
 */
export function assembleMessages(input: AssembleMessagesInput): AssembleMessagesResult {
  const staticList = (input.staticBlocks ?? [])
    .filter((b) => b.content.trim().length > 0)
    .map((b, idx) => ({ ...b, _idx: idx, _kept: true }));
  const dynamicList = (input.dynamicBlocks ?? [])
    .filter((b) => b.content.trim().length > 0)
    .map((b, idx) => ({ ...b, _idx: idx, _kept: true }));
  const historyList = (input.history ?? []).filter(
    (m) => m.content.length > 0 || (m.toolCalls !== undefined && m.toolCalls.length > 0),
  );

  let historyStartIndex = 0;
  const droppedBlockIds: string[] = [];

  const totalTokens = (): number => {
    let sum = 0;
    for (const b of staticList) {
      if (b._kept) sum += estimateMessageTokens({ role: b.role, content: b.content });
    }
    for (let i = historyStartIndex; i < historyList.length; i += 1) {
      const item = historyList[i];
      if (item) sum += estimateMessageTokens(item);
    }
    for (const b of dynamicList) {
      if (b._kept) sum += estimateMessageTokens({ role: b.role, content: b.content });
    }
    return sum;
  };

  const budget = input.maxContextTokens;
  if (budget !== undefined && budget > 0 && totalTokens() > budget) {
    // 第 1 轮：按优先级升序裁剪非 pinned 动态块
    const droppableDynamic = dynamicList
      .filter((b) => !b.pinned)
      .sort((a, b) => a.priority - b.priority || a._idx - b._idx);
    for (const block of droppableDynamic) {
      if (totalTokens() <= budget) break;
      block._kept = false;
      droppedBlockIds.push(block.id);
    }

    // 第 2 轮：从最早历史楼层开始裁剪（尽量保留最近对话，且不留下孤立的 tool 响应消息）
    while (totalTokens() > budget && historyStartIndex < historyList.length) {
      historyStartIndex += 1;
    }
    while (
      historyStartIndex < historyList.length &&
      historyList[historyStartIndex]?.role === 'tool'
    ) {
      historyStartIndex += 1;
    }

    // 第 3 轮：按优先级升序裁剪非 pinned 静态块（绝不碰 pinned 块）
    const droppableStatic = staticList
      .filter((b) => !b.pinned)
      .sort((a, b) => a.priority - b.priority || a._idx - b._idx);
    for (const block of droppableStatic) {
      if (totalTokens() <= budget) break;
      block._kept = false;
      droppedBlockIds.push(block.id);
    }
  }

  const rawMessages: LlmMessage[] = [];
  for (const b of staticList) {
    if (b._kept) rawMessages.push({ role: b.role, content: b.content });
  }
  for (let i = historyStartIndex; i < historyList.length; i += 1) {
    const item = historyList[i];
    if (item) rawMessages.push(item);
  }
  for (const b of dynamicList) {
    if (b._kept) rawMessages.push({ role: b.role, content: b.content });
  }

  const messages = input.normalizeAlternating ? mergeAdjacentMessages(rawMessages) : rawMessages;
  const estimatedTokens = messages.reduce((acc, m) => acc + estimateMessageTokens(m), 0);

  return {
    messages,
    estimatedTokens,
    droppedBlockIds,
    droppedHistoryCount: historyStartIndex,
  };
}
