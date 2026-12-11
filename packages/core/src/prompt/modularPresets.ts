import { z } from 'zod';
import type { Preset, PresetModule } from '../types/index.js';
import { PresetModuleSchema, PresetSchema } from '../types/index.js';

export const STORYWEAVE_PRESET_FORMAT = 'storyweave.preset.v1' as const;
export const BUILTIN_ZH_RP_PRESET_ID = 'preset_builtin_zh_rp';

export interface PresetBundle {
  readonly preset: Preset;
  readonly modules: PresetModule[];
}

export interface StoryWeavePresetExport {
  readonly format: typeof STORYWEAVE_PRESET_FORMAT;
  readonly preset: Preset;
  readonly modules: PresetModule[];
}

export interface PresetImportOptions {
  readonly idGenerator?: () => string;
  readonly now?: number;
}

const PresetExportSchema = z.object({
  format: z.literal(STORYWEAVE_PRESET_FORMAT),
  preset: PresetSchema,
  modules: z.array(PresetModuleSchema),
});

let fallbackCounter = 0;
function defaultId(prefix: string): string {
  fallbackCounter += 1;
  return `${prefix}_${Date.now().toString(36)}_${fallbackCounter.toString(36)}`;
}

/**
 * 创建 100% 独立原创的默认中文角色扮演模块化预设。
 * 遵循 Clean-Room 原则，覆盖人设锚定、叙事视角、防代演约束、自然中文文风与标准占位注入位。
 */
export function createBuiltinChineseRpPreset(now = 0): PresetBundle {
  const preset = PresetSchema.parse({
    id: BUILTIN_ZH_RP_PRESET_ID,
    name: '中文沉浸式基础预设（原创默认）',
    description: '适用于绝大多数中文角色扮演与互动叙事场景，结构清晰且优先保障服务端缓存命中。',
    isBuiltin: true,
    createdAt: now,
    updatedAt: now,
  });

  const rawModules: Array<Omit<PresetModule, 'presetId'>> = [
    {
      id: 'mod_builtin_identity',
      identifier: 'core_identity',
      name: '角色沉浸与扮演准则',
      role: 'system',
      content:
        '你正在与 {{user}} 进行连贯的互动角色扮演。请始终立足于 {{char}} 的性格、经历、立场与当前情境做出自然反应，保持角色言行与内心动机的一致性，避免跳出剧情发表元评论。',
      injectionKind: 'static',
      pinned: false,
      enabled: true,
      order: 10,
    },
    {
      id: 'mod_builtin_perspective',
      identifier: 'narrative_perspective',
      name: '叙事人称与镜头视角',
      role: 'system',
      content: '【叙事视角】{{perspective}}',
      injectionKind: 'static',
      pinned: false,
      enabled: true,
      order: 20,
    },
    {
      id: 'mod_builtin_anti_godmode',
      identifier: 'anti_godmoding',
      name: '防代演与主体边界',
      role: 'system',
      content:
        '【交互边界】严禁替 {{user}} 编写对白、决定行动或擅自替 {{user}} 得出内心结论；你的描写应聚焦于 {{char}}、环境变化与场景中其他非玩家角色，把行动选择权留给 {{user}}。',
      injectionKind: 'static',
      pinned: true,
      enabled: true,
      order: 30,
    },
    {
      id: 'mod_builtin_style',
      identifier: 'style_guidelines',
      name: '中文自然文风约束',
      role: 'system',
      content:
        '【文风建议】使用自然流畅的现代中文叙事，兼顾神态、动作、感官细节与口语化对白；根据当下剧情节奏调节篇幅，避免重复上一回合的句式，不在结尾强行总结升华或替玩家列选项清单。',
      injectionKind: 'static',
      pinned: false,
      enabled: true,
      order: 40,
    },
    {
      id: 'mod_builtin_wb_before',
      identifier: 'worldbook_before_char',
      name: '世界书注入位（角色设定前）',
      role: 'system',
      content: '',
      injectionKind: 'placeholder_worldbook',
      pinned: false,
      enabled: true,
      order: 50,
    },
    {
      id: 'mod_builtin_char',
      identifier: 'character_card',
      name: '角色卡核心设定',
      role: 'system',
      content: '',
      injectionKind: 'placeholder_char',
      pinned: false,
      enabled: true,
      order: 60,
    },
    {
      id: 'mod_builtin_persona',
      identifier: 'user_persona',
      name: '用户人设信息',
      role: 'system',
      content: '',
      injectionKind: 'placeholder_persona',
      pinned: false,
      enabled: true,
      order: 70,
    },
    {
      id: 'mod_builtin_wb_after',
      identifier: 'worldbook_after_char',
      name: '世界书注入位（角色设定后）',
      role: 'system',
      content: '',
      injectionKind: 'placeholder_worldbook',
      pinned: false,
      enabled: true,
      order: 80,
    },
    {
      id: 'mod_builtin_memory',
      identifier: 'long_term_memory',
      name: '长期记忆与阶段摘要',
      role: 'system',
      content: '',
      injectionKind: 'placeholder_memory',
      pinned: false,
      enabled: true,
      order: 90,
    },
    {
      id: 'mod_builtin_history',
      identifier: 'chat_history',
      name: '对话历史楼层',
      role: 'system',
      content: '',
      injectionKind: 'placeholder_history',
      pinned: false,
      enabled: true,
      order: 100,
    },
    {
      id: 'mod_builtin_post_anchor',
      identifier: 'post_history_anchor',
      name: '楼层后沉浸锚点',
      role: 'system',
      content:
        '请紧接上方最新剧情直接续写 {{char}} 的下一段反应，保持当前场景时间与空间连贯，不要复述系统说明。',
      injectionKind: 'static',
      pinned: true,
      enabled: true,
      order: 110,
    },
  ];

  const modules = rawModules.map((mod) =>
    PresetModuleSchema.parse({
      ...mod,
      presetId: preset.id,
    }),
  );

  return { preset, modules };
}

/** 按 order 升序（相同 order 按 id 稳定排序）返回新数组 */
export function sortPresetModules(modules: readonly PresetModule[]): PresetModule[] {
  return [...modules].sort((a, b) => a.order - b.order || a.id.localeCompare(b.id));
}

/** 切换单个预设模块的启用状态（不可变返回） */
export function togglePresetModule(
  modules: readonly PresetModule[],
  moduleId: string,
  enabled: boolean,
): PresetModule[] {
  return modules.map((mod) => (mod.id === moduleId ? { ...mod, enabled } : mod));
}

/** 按目标 ID 列表重新排列模块顺序，未包含的旧模块顺延排在末尾 */
export function reorderPresetModules(
  modules: readonly PresetModule[],
  orderedIds: readonly string[],
): PresetModule[] {
  const rank = new Map<string, number>();
  orderedIds.forEach((id, idx) => rank.set(id, idx));

  const sorted = [...modules].sort((a, b) => {
    const ra = rank.get(a.id);
    const rb = rank.get(b.id);
    if (ra !== undefined && rb !== undefined) return ra - rb;
    if (ra !== undefined) return -1;
    if (rb !== undefined) return 1;
    return a.order - b.order || a.id.localeCompare(b.id);
  });

  return sorted.map((mod, idx) => ({
    ...mod,
    order: (idx + 1) * 10,
  }));
}

/** 导出预设及其全部模块为 JSON 对象 */
export function exportPresetBundle(
  preset: Preset,
  modules: readonly PresetModule[],
): StoryWeavePresetExport {
  return {
    format: STORYWEAVE_PRESET_FORMAT,
    preset,
    modules: sortPresetModules(modules),
  };
}

/** 导入 StoryWeave 模块化预设 JSON（自动分配新 ID 且将 isBuiltin 置为 false） */
export function importPresetBundle(
  input: string | Record<string, unknown>,
  options: PresetImportOptions = {},
): PresetBundle {
  const raw: unknown = typeof input === 'string' ? JSON.parse(input) : input;
  const parsed = PresetExportSchema.parse(raw);

  const now = options.now ?? Date.now();
  const nextId = options.idGenerator ?? (() => defaultId('pre'));
  const presetId = nextId();

  const preset = PresetSchema.parse({
    ...parsed.preset,
    id: presetId,
    isBuiltin: false,
    createdAt: now,
    updatedAt: now,
  });

  const modules = sortPresetModules(parsed.modules).map((mod, idx) =>
    PresetModuleSchema.parse({
      ...mod,
      id: nextId(),
      presetId,
      order: mod.order || (idx + 1) * 10,
    }),
  );

  return { preset, modules };
}
