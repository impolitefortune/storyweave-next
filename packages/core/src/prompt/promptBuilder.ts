import type { AssembleMessagesResult, PromptBlock } from '../llm/messages.js';
import { assembleMessages } from '../llm/messages.js';
import type { LlmMessage } from '../llm/types.js';
import type {
  Character,
  Persona,
  PresetModule,
  RegexRule,
  Worldbook,
  WorldbookEntry,
} from '../types/index.js';
import type { MacroContext } from './macros.js';
import { expandMacros } from './macros.js';
import { createBuiltinChineseRpPreset, sortPresetModules } from './modularPresets.js';
import { applyRegexPipeline } from './regexPipeline.js';
import type { WorldbookHit } from './worldbookScanner.js';
import { scanWorldbooks } from './worldbookScanner.js';

export interface BuildQuickChatPromptInput {
  readonly character?: Character;
  readonly characters?: readonly Character[];
  readonly persona?: Persona;
  readonly presetModules?: readonly PresetModule[];
  readonly worldbooks?: readonly Worldbook[];
  readonly worldbookEntries?: readonly WorldbookEntry[];
  readonly boundWorldbookIds?: readonly string[];
  readonly regexRules?: readonly RegexRule[];
  readonly memories?: readonly string[];
  readonly history: readonly LlmMessage[];
  /** 本轮用户新输入（可选；重生成/续写时可不传） */
  readonly userInput?: string;
  readonly sessionId?: string;
  readonly scanDepth?: number;
  readonly maxContextTokens?: number;
  readonly normalizeAlternating?: boolean;
  readonly rng?: () => number;
  /** 可选附加静态块（置于历史之前，利于 Prompt Cache 命中） */
  readonly extraStaticBlocks?: readonly PromptBlock[];
  /** 可选附加动态块（置于历史之后，如确定性规则真源、状态变量提取协议或视角约束） */
  readonly extraDynamicBlocks?: readonly PromptBlock[];
}

export interface BuildQuickChatPromptResult extends AssembleMessagesResult {
  readonly processedUserInput?: string;
  readonly worldbookHits: WorldbookHit[];
  readonly appliedInputRegexIds: string[];
  readonly diagnostics: string[];
}

function formatCharacterBlock(character: Character, macroContext: MacroContext): string {
  const sections: string[] = [];
  if (character.systemPrompt.trim()) {
    sections.push(expandMacros(character.systemPrompt.trim(), macroContext));
  }
  sections.push(`【角色名】${character.name}`);
  if (character.description.trim()) {
    sections.push(`【角色设定】\n${expandMacros(character.description.trim(), macroContext)}`);
  }
  if (character.personality.trim()) {
    sections.push(`【性格特征】\n${expandMacros(character.personality.trim(), macroContext)}`);
  }
  if (character.scenario.trim()) {
    sections.push(`【当前场景】\n${expandMacros(character.scenario.trim(), macroContext)}`);
  }
  if (character.exampleDialogue.trim()) {
    sections.push(`【示例对白】\n${expandMacros(character.exampleDialogue.trim(), macroContext)}`);
  }
  return sections.join('\n\n');
}

function formatPersonaBlock(persona: Persona | undefined, macroContext: MacroContext): string {
  if (!persona) return '';
  const parts = [`【用户称呼】${persona.name}`];
  if (persona.description.trim()) {
    parts.push(`【用户人设】\n${expandMacros(persona.description.trim(), macroContext)}`);
  }
  return parts.join('\n');
}

function entriesToBlocks(entries: readonly WorldbookEntry[], basePriority: number): PromptBlock[] {
  return entries.map((entry, idx) => ({
    id: `wb_${entry.id}`,
    role: 'system',
    content: entry.content,
    priority: basePriority + (entries.length - idx),
  }));
}

/**
 * 将 depth > 0 的世界书词条注入到距离历史末尾倒数 depth 条消息之前；
 * depth === 0 的词条返回给调用方放入历史末尾动态块。
 */
function injectAtDepthEntries(
  history: readonly LlmMessage[],
  atDepthEntries: readonly WorldbookEntry[],
): { mergedHistory: LlmMessage[]; zeroDepthBlocks: PromptBlock[] } {
  const zeroDepthBlocks: PromptBlock[] = [];
  const buckets = new Map<number, WorldbookEntry[]>();

  for (const entry of atDepthEntries) {
    if (entry.depth <= 0) {
      zeroDepthBlocks.push({
        id: `wb_${entry.id}`,
        role: 'system',
        content: entry.content,
        priority: 700,
      });
      continue;
    }
    const insertIdx = Math.max(0, history.length - entry.depth);
    const list = buckets.get(insertIdx) ?? [];
    list.push(entry);
    buckets.set(insertIdx, list);
  }

  if (buckets.size === 0) {
    return { mergedHistory: [...history], zeroDepthBlocks };
  }

  const mergedHistory: LlmMessage[] = [];
  for (let i = 0; i <= history.length; i += 1) {
    const entriesHere = buckets.get(i);
    if (entriesHere) {
      for (const entry of entriesHere) {
        mergedHistory.push({ role: 'system', content: entry.content });
      }
    }
    const msg = history[i];
    if (msg) mergedHistory.push(msg);
  }

  return { mergedHistory, zeroDepthBlocks };
}

/**
 * 轻聊模式（Quick Chat）端到端提示词装配管线：
 * 输入正则 → 世界书扫描 → 模块化预设展开（静态前置保缓存） → @depth 注入 → 预算组装。
 */
export function buildQuickChatPrompt(input: BuildQuickChatPromptInput): BuildQuickChatPromptResult {
  const activeCharacters: Character[] = input.characters
    ? [...input.characters]
    : input.character
      ? [input.character]
      : [];
  const primaryChar = input.character ?? activeCharacters[0];
  const activeCharacterIds = activeCharacters.map((c) => c.id);

  const macroContext: MacroContext = {
    userName: input.persona?.name ?? '用户',
    charName: primaryChar?.name ?? '角色',
    personaDescription: input.persona?.description ?? '',
    perspective: input.persona?.perspective ?? 'second',
  };

  const diagnostics: string[] = [];
  const regexRules = input.regexRules ?? [];

  // 1. 输入阶段正则
  let processedUserInput: string | undefined;
  let appliedInputRegexIds: string[] = [];
  const effectiveHistory: LlmMessage[] = [...input.history];

  if (input.userInput !== undefined) {
    const regexResult = applyRegexPipeline(input.userInput, regexRules, {
      stage: 'input',
      activeCharacterIds,
      sessionId: input.sessionId,
      macroContext,
    });
    processedUserInput = regexResult.text;
    appliedInputRegexIds = regexResult.appliedRuleIds;
    diagnostics.push(...regexResult.diagnostics);
    if (processedUserInput.length > 0) {
      effectiveHistory.push({ role: 'user', content: processedUserInput });
    }
  }

  // 2. 世界书扫描
  const scanResult = scanWorldbooks({
    worldbooks: input.worldbooks ?? [],
    entries: input.worldbookEntries ?? [],
    recentTexts: effectiveHistory.map((m) => m.content),
    activeCharacterIds,
    sessionId: input.sessionId,
    boundWorldbookIds: input.boundWorldbookIds,
    scanDepth: input.scanDepth,
    macroContext,
    rng: input.rng,
  });
  diagnostics.push(...scanResult.diagnostics);

  // 3. 准备启用的预设模块（默认回退内置原创预设）
  const rawModules = input.presetModules ?? createBuiltinChineseRpPreset().modules;
  const enabledModules = sortPresetModules(rawModules).filter((m) => m.enabled);
  const historyModIndex = enabledModules.findIndex(
    (m) => m.injectionKind === 'placeholder_history',
  );
  const charModIndex = enabledModules.findIndex((m) => m.injectionKind === 'placeholder_char');
  const wbPlaceholders = enabledModules.filter((m) => m.injectionKind === 'placeholder_worldbook');
  const singleWbPlaceholder = wbPlaceholders.length === 1;

  const staticBlocks: PromptBlock[] = [];
  const dynamicBlocks: PromptBlock[] = [];

  // before_system 世界书置于所有静态系统提示最前
  staticBlocks.push(...entriesToBlocks(scanResult.byPosition.before_system, 520));
  let afterSystemInserted = false;
  let beforeCharWbInserted = false;
  let afterCharWbInserted = false;
  let memoryPlaceholderInserted = false;

  const expandModule = (mod: PresetModule, modIdx: number, target: PromptBlock[]): void => {
    switch (mod.injectionKind) {
      case 'static': {
        const content = expandMacros(mod.content, macroContext).trim();
        if (content) {
          target.push({
            id: `mod_${mod.id}`,
            role: mod.role,
            content,
            priority: mod.pinned ? 1000 : 600,
            pinned: mod.pinned,
          });
        }
        break;
      }
      case 'placeholder_char': {
        for (const ch of activeCharacters) {
          const formatted = formatCharacterBlock(ch, macroContext);
          if (formatted) {
            target.push({
              id: `char_${ch.id}`,
              role: 'system',
              content: formatted,
              priority: 850,
            });
          }
        }
        break;
      }
      case 'placeholder_persona': {
        const formatted = formatPersonaBlock(input.persona, macroContext);
        if (formatted) {
          target.push({
            id: 'user_persona',
            role: 'system',
            content: formatted,
            priority: 750,
          });
        }
        break;
      }
      case 'placeholder_worldbook': {
        if (singleWbPlaceholder) {
          target.push(...entriesToBlocks(scanResult.byPosition.before_char, 500));
          target.push(...entriesToBlocks(scanResult.byPosition.after_char, 480));
          beforeCharWbInserted = true;
          afterCharWbInserted = true;
        } else {
          const isBeforeChar =
            mod.identifier.includes('before') || (charModIndex >= 0 && modIdx < charModIndex);
          if (isBeforeChar && !beforeCharWbInserted) {
            target.push(...entriesToBlocks(scanResult.byPosition.before_char, 500));
            beforeCharWbInserted = true;
          } else if (!afterCharWbInserted) {
            target.push(...entriesToBlocks(scanResult.byPosition.after_char, 480));
            afterCharWbInserted = true;
          }
        }
        break;
      }
      case 'placeholder_memory': {
        memoryPlaceholderInserted = true;
        const memories = (input.memories ?? []).map((m) => m.trim()).filter((m) => m.length > 0);
        if (memories.length > 0) {
          target.push({
            id: 'long_term_memory',
            role: 'system',
            content: `【长期记忆】\n${memories.join('\n')}`,
            priority: 400,
          });
        }
        break;
      }
      case 'placeholder_history':
        break;
    }
  };

  enabledModules.forEach((mod, idx) => {
    if (mod.injectionKind === 'placeholder_history') return;
    const isBeforeHistory = historyModIndex < 0 || idx < historyModIndex;
    const target = isBeforeHistory ? staticBlocks : dynamicBlocks;

    // after_system 世界书放在进入角色/世界书占位块之前
    if (
      isBeforeHistory &&
      !afterSystemInserted &&
      mod.injectionKind !== 'static' &&
      scanResult.byPosition.after_system.length > 0
    ) {
      staticBlocks.push(...entriesToBlocks(scanResult.byPosition.after_system, 510));
      afterSystemInserted = true;
    }

    expandModule(mod, idx, target);
  });

  // 兜底：若预设移除了某些占位符，未插入的命中世界书依然落入静态区避免静默丢失
  if (!afterSystemInserted && scanResult.byPosition.after_system.length > 0) {
    staticBlocks.push(...entriesToBlocks(scanResult.byPosition.after_system, 510));
  }
  if (!beforeCharWbInserted && scanResult.byPosition.before_char.length > 0) {
    staticBlocks.push(...entriesToBlocks(scanResult.byPosition.before_char, 500));
  }
  if (!afterCharWbInserted && scanResult.byPosition.after_char.length > 0) {
    staticBlocks.push(...entriesToBlocks(scanResult.byPosition.after_char, 480));
  }
  if (!memoryPlaceholderInserted) {
    const fallbackMemories = (input.memories ?? [])
      .map((m) => m.trim())
      .filter((m) => m.length > 0);
    if (fallbackMemories.length > 0) {
      staticBlocks.push({
        id: 'long_term_memory',
        role: 'system',
        content: `【长期记忆】\n${fallbackMemories.join('\n')}`,
        priority: 400,
      });
    }
  }

  // 4. 处理 at_depth 世界书与角色卡楼层后指令（postHistoryInstructions）
  const { mergedHistory, zeroDepthBlocks } = injectAtDepthEntries(
    effectiveHistory,
    scanResult.byPosition.at_depth,
  );
  dynamicBlocks.unshift(...zeroDepthBlocks);

  for (const ch of activeCharacters) {
    const postInstr = expandMacros(ch.postHistoryInstructions, macroContext).trim();
    if (postInstr) {
      dynamicBlocks.push({
        id: `char_post_${ch.id}`,
        role: 'system',
        content: postInstr,
        priority: 950,
        pinned: true,
      });
    }
  }

  if (input.extraStaticBlocks && input.extraStaticBlocks.length > 0) {
    staticBlocks.push(...input.extraStaticBlocks);
  }
  if (input.extraDynamicBlocks && input.extraDynamicBlocks.length > 0) {
    dynamicBlocks.push(...input.extraDynamicBlocks);
  }

  // 5. 交给 Phase 1 组装器执行严格预算裁剪与相邻角色合并
  const assembled = assembleMessages({
    staticBlocks,
    history: mergedHistory,
    dynamicBlocks,
    maxContextTokens: input.maxContextTokens,
    normalizeAlternating: input.normalizeAlternating,
  });

  return {
    ...assembled,
    ...(processedUserInput !== undefined ? { processedUserInput } : {}),
    worldbookHits: scanResult.hits,
    appliedInputRegexIds,
    diagnostics,
  };
}
