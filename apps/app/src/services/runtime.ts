import {
  BUILTIN_ZH_RP_PRESET_ID,
  createBuiltinChineseRpPreset,
  LlmGateway,
  ProviderRouter,
  SessionTurnLock,
  type Character,
  type ModelRoute,
  type Provider,
} from '@storyweave/core';
import { createWebPlatformRuntime, type PlatformRuntime } from '@storyweave/platform';
import { MemoryJobRunner } from './memoryJobRunner';

export interface AppRuntime extends PlatformRuntime {
  readonly turnLock: SessionTurnLock;
  readonly memoryRunner?: MemoryJobRunner;
}

let cachedRuntime: AppRuntime | null = null;
let idCounter = 0;

/** 生成高可读、低碰撞实体主键 */
export function createEntityId(prefix: string): string {
  idCounter += 1;
  const rand =
    typeof globalThis.crypto !== 'undefined' && typeof globalThis.crypto.randomUUID === 'function'
      ? globalThis.crypto.randomUUID().slice(0, 8)
      : Math.random().toString(36).slice(2, 10);
  return `${prefix}_${Date.now().toString(36)}_${idCounter.toString(36)}_${rand}`;
}

/** 获取跨端 Web 运行时单例（延迟初始化） */
export function getAppRuntime(): AppRuntime {
  if (!cachedRuntime) {
    const base = createWebPlatformRuntime();
    const rt: AppRuntime = {
      ...base,
      turnLock: new SessionTurnLock(),
    };
    const runner = new MemoryJobRunner(rt);
    cachedRuntime = {
      ...rt,
      memoryRunner: runner,
    };
  }
  return cachedRuntime;
}

/** 允许单元测试注入自定义运行时 */
export function setAppRuntimeForTest(runtime: AppRuntime | null): void {
  cachedRuntime = runtime;
}

/** 基于实时 Provider/Route 快照创建统一 LLM 网关 */
export function createAppLlmGateway(
  runtime: AppRuntime,
  getSnapshot: () => {
    readonly providers: readonly Provider[];
    readonly routes: readonly ModelRoute[];
  },
): LlmGateway {
  return new LlmGateway({
    transport: runtime.http,
    router: new ProviderRouter(getSnapshot),
    resolveSecret: (refId) => runtime.secrets.getSecret(refId),
  });
}

/** 幂等初始化内置原创中文模块化预设 */
export async function ensureBuiltinPreset(runtime: AppRuntime): Promise<void> {
  await runtime.storage.init();
  const existing = await runtime.storage.transaction(['presets'], 'readonly', (tx) =>
    tx.get('presets', BUILTIN_ZH_RP_PRESET_ID),
  );
  if (existing) return;

  const builtin = createBuiltinChineseRpPreset(Date.now());
  await runtime.storage.transaction(['presets', 'preset_modules'], 'readwrite', async (tx) => {
    await tx.put('presets', builtin.preset);
    for (const mod of builtin.modules) {
      await tx.put('preset_modules', mod);
    }
  });
}

/** 创建 100% 独立原创演示角色（供新手引导一键体验） */
export function createDemoCharacter(now = Date.now()): Character {
  return {
    id: createEntityId('char'),
    name: '沈墨',
    description:
      '旧书店“拾光斋”的掌柜，擅长修补古籍与倾听故事，对城市里尘封的旧事与物件有着惊人的记忆力。',
    personality: '温和克制、观察入微、言辞带一点旧派书卷气，但在意的人遇险时会变得格外果断。',
    scenario:
      '深秋微雨的傍晚，老巷尽头的旧书店亮起暖黄台灯。门上铜铃轻响，{{user}} 推门走进了飘着纸墨与焙茶香的小店。',
    firstMessage:
      '门楣上的铜铃轻响了两声。柜台后的沈墨从正在粘补的线装书页间抬起眼，顺手推过一杯刚沏好的焙茶。\n\n“外头雨势见大，快进来避一避吧。”他朝你温和地笑了笑，“今儿是想找哪本旧书，还是纯粹来讨杯热茶？”',
    alternateGreetings: [
      '雨点敲打着玻璃橱窗。沈墨合上手中的旧账本，指尖轻点柜台边缘：“你比我预想的来得早——坐吧，茶刚好温着。”',
    ],
    exampleDialogue: '',
    systemPrompt: '请保持旧书店安静温润的叙事质感，善用细微动作与环境声响推进互动。',
    postHistoryInstructions: '',
    creatorNotes: 'StoryWeave Next 独立原创演示角色卡',
    tags: ['原创示例', '现代', '温润'],
    avatarBlobId: null,
    raceId: null,
    initialRuleState: {},
    extensions: {},
    createdAt: now,
    updatedAt: now,
  };
}
