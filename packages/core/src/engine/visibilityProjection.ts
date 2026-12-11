import type { PromptBlock } from '../llm/messages.js';
import type { LlmMessage } from '../llm/types.js';
import {
  buildQuickChatPrompt,
  type BuildQuickChatPromptInput,
  type BuildQuickChatPromptResult,
} from '../prompt/promptBuilder.js';
import type { Character, Memory, Message, MessageVisibility } from '../types/index.js';

export interface HistoryProjectionOptions {
  /** 当前观察者角色 ID（用于执行物理级私有事件过滤） */
  readonly viewerCharacterId: string;
  /** 参与会话的全部角色映射（用于为群聊发言标注发言者姓名） */
  readonly charactersById: ReadonlyMap<string, Character>;
  /** 是否开启物理级私有记忆与消息可见性隔离 */
  readonly enablePrivateMemory: boolean;
  /** 是否处于多角色群聊模式（开启时为其他角色消息加注发言者前缀） */
  readonly isGroup: boolean;
  /** 可选旁白称呼标签 */
  readonly narratorLabel?: string;
}

export interface ProjectCharacterPromptInput extends Omit<
  BuildQuickChatPromptInput,
  'character' | 'characters' | 'history' | 'memories'
> {
  /** 当前即将发言的目标角色 */
  readonly targetCharacter: Character;
  /** 会话全部参与角色（含目标角色） */
  readonly allCharacters: readonly Character[];
  /** 历史消息树主路径（不含本轮尚未落盘的 userInput，或由外部决定是否已包含） */
  readonly historyMessages: readonly Message[];
  /** 会话全部长期记忆（将按 ownerCharacterId 做物理级隔离） */
  readonly allMemories: readonly Memory[];
  /** 是否开启物理级私有记忆隔离 */
  readonly enablePrivateMemory: boolean;
  /** 是否为多角色群聊 */
  readonly isGroup: boolean;
  /** 本轮用户输入的可见性（若本轮是私密行动，不对外开放） */
  readonly userInputVisibility?: MessageVisibility;
  /** 本轮可选的舞台/导演提示（仅对目标角色生效） */
  readonly stageDirection?: string;
  /** 若调用方已完成分层记忆预处理，可直接传入静态记忆文本以跳过全量直注 */
  readonly overrideStaticMemories?: readonly string[];
}

/**
 * 物理级可见性判定：
 * - 公开消息对所有角色可见；
 * - 私有消息仅对 `visibleToCharacterIds` 白名单中的角色可见，绝不向无关角色泄露。
 */
export function isMessageVisibleToCharacter(
  message: Pick<Message, 'visibility'>,
  viewerCharacterId: string,
): boolean {
  if (message.visibility.mode === 'public') return true;
  return message.visibility.visibleToCharacterIds.includes(viewerCharacterId);
}

/**
 * 判断本轮新输入是否对目标角色可见（默认公开）。
 */
export function isVisibilityAllowedForCharacter(
  visibility: MessageVisibility | undefined,
  viewerCharacterId: string,
): boolean {
  if (!visibility || visibility.mode === 'public') return true;
  return visibility.visibleToCharacterIds.includes(viewerCharacterId);
}

/**
 * 物理级私有记忆过滤：
 * 仅保留公开记忆（`ownerCharacterId === null`）与当前角色自身私有记忆。
 * 当 `enablePrivateMemory === false` 时也同样绝不把其他角色的私有标记记忆泄露出去，
 * 但可通过参数显式控制是否屏蔽私有条目。
 */
export function filterMemoriesForCharacter(
  memories: readonly Memory[],
  viewerCharacterId: string,
  enablePrivateMemory = true,
): Memory[] {
  if (!enablePrivateMemory) {
    return memories.filter((m) => m.ownerCharacterId === null);
  }
  return memories.filter(
    (m) => m.ownerCharacterId === null || m.ownerCharacterId === viewerCharacterId,
  );
}

/** 从消息的当前激活 Swipe 读取正文文本 */
export function getMessageActiveContent(message: Message): string {
  return message.swipes[message.activeSwipeIndex]?.content ?? message.swipes[0]?.content ?? '';
}

/**
 * 为指定观察者角色投影出物理隔离后的历史对话消息列表：
 * - `enablePrivateMemory` 开启时，其他角色的私有消息将被彻底物理移除，不会进入 Prompt。
 * - 群聊中为其他角色或旁白消息附加清晰的 `【发言者】` 前缀，便于角色准确区分视角。
 */
export function projectHistoryForCharacter(
  messages: readonly Message[],
  options: HistoryProjectionOptions,
): LlmMessage[] {
  const projected: LlmMessage[] = [];
  const narratorTag = options.narratorLabel ?? '旁白';

  for (const msg of messages) {
    if (msg.role !== 'user' && msg.role !== 'assistant') continue;
    if (
      options.enablePrivateMemory &&
      !isMessageVisibleToCharacter(msg, options.viewerCharacterId)
    ) {
      continue;
    }

    const rawContent = getMessageActiveContent(msg).trim();
    if (!rawContent) continue;

    if (msg.role === 'user') {
      const prefix =
        options.enablePrivateMemory && msg.visibility.mode === 'private' ? '【私密对话】' : '';
      projected.push({
        role: 'user',
        content: prefix ? `${prefix}${rawContent}` : rawContent,
      });
      continue;
    }

    // assistant 消息：区分本人、其他群聊角色与独立旁白
    if (!options.isGroup) {
      projected.push({ role: 'assistant', content: rawContent });
      continue;
    }

    if (msg.speakerCharacterId === options.viewerCharacterId) {
      projected.push({ role: 'assistant', content: rawContent });
      continue;
    }

    const speakerName = msg.speakerCharacterId
      ? (options.charactersById.get(msg.speakerCharacterId)?.name ?? '同伴')
      : narratorTag;
    projected.push({
      role: 'user',
      content: `【${speakerName}】\n${rawContent}`,
    });
  }

  return projected;
}

/**
 * 为单个角色构建经物理级视角隔离后的专属 Prompt。
 */
export function projectPromptForCharacter(
  input: ProjectCharacterPromptInput,
): BuildQuickChatPromptResult {
  const charactersById = new Map<string, Character>(input.allCharacters.map((c) => [c.id, c]));

  const projectedHistory = projectHistoryForCharacter(input.historyMessages, {
    viewerCharacterId: input.targetCharacter.id,
    charactersById,
    enablePrivateMemory: input.enablePrivateMemory,
    isGroup: input.isGroup,
  });

  const visibleMemories = input.overrideStaticMemories
    ? [...input.overrideStaticMemories]
    : filterMemoriesForCharacter(
        input.allMemories,
        input.targetCharacter.id,
        input.enablePrivateMemory,
      ).map((m) => (m.ownerCharacterId ? `[私有记忆] ${m.content}` : m.content));

  const extraDynamicBlocks: PromptBlock[] = [...(input.extraDynamicBlocks ?? [])];

  if (input.isGroup) {
    const companionNames = input.allCharacters
      .filter((c) => c.id !== input.targetCharacter.id)
      .map((c) => c.name);
    const companionHint =
      companionNames.length > 0 ? `同场其他角色：${companionNames.join('、')}。` : '';
    extraDynamicBlocks.push({
      id: `group_role_lock_${input.targetCharacter.id}`,
      role: 'system',
      content: [
        `【多角色视角锁定】你现在仅扮演「${input.targetCharacter.name}」。`,
        companionHint,
        '严禁替其他角色或用户代行发言、心理活动与行动；你只能基于自己亲眼所见和已知记忆作出反应。',
      ]
        .filter(Boolean)
        .join('\n'),
      priority: 970,
      pinned: true,
    });
  }

  if (input.stageDirection?.trim()) {
    extraDynamicBlocks.push({
      id: `stage_direction_${input.targetCharacter.id}`,
      role: 'system',
      content: `【本回合场景导演提示】\n${input.stageDirection.trim()}`,
      priority: 920,
    });
  }

  // 若本轮用户输入标记为私有且目标角色不在可见白名单中，绝不传入 userInput
  const canSeeCurrentInput =
    !input.enablePrivateMemory ||
    isVisibilityAllowedForCharacter(input.userInputVisibility, input.targetCharacter.id);

  return buildQuickChatPrompt({
    character: input.targetCharacter,
    ...(input.persona ? { persona: input.persona } : {}),
    ...(input.presetModules ? { presetModules: input.presetModules } : {}),
    ...(input.worldbooks ? { worldbooks: input.worldbooks } : {}),
    ...(input.worldbookEntries ? { worldbookEntries: input.worldbookEntries } : {}),
    ...(input.boundWorldbookIds ? { boundWorldbookIds: input.boundWorldbookIds } : {}),
    ...(input.regexRules ? { regexRules: input.regexRules } : {}),
    memories: visibleMemories,
    history: projectedHistory,
    ...(canSeeCurrentInput && input.userInput !== undefined ? { userInput: input.userInput } : {}),
    ...(input.sessionId ? { sessionId: input.sessionId } : {}),
    ...(input.scanDepth !== undefined ? { scanDepth: input.scanDepth } : {}),
    ...(input.maxContextTokens !== undefined ? { maxContextTokens: input.maxContextTokens } : {}),
    ...(input.normalizeAlternating !== undefined
      ? { normalizeAlternating: input.normalizeAlternating }
      : {}),
    ...(input.rng ? { rng: input.rng } : {}),
    ...(input.extraStaticBlocks ? { extraStaticBlocks: input.extraStaticBlocks } : {}),
    extraDynamicBlocks,
  });
}
