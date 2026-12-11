import {
  BUILTIN_RPG_RULE_PACK_ID,
  BUILTIN_RPG_STATUS_TEMPLATE_ID,
  type EngineMode,
  type NarrativeModulesConfig,
  type Session,
} from '@storyweave/core';
import { Cpu, LayoutTemplate, Shield, Users } from 'lucide-react';
import { useAppDataStore } from '../../stores/appDataStore';
import { useNarrativeAssetStore } from '../../stores/narrativeAssetStore';

interface SessionEngineSectionProps {
  readonly session: Session;
}

const STAGE_TOGGLES: ReadonlyArray<{
  readonly key: keyof NarrativeModulesConfig;
  readonly label: string;
  readonly desc: string;
}> = [
  { key: 'enableRuleEngine', label: '确定性规则结算', desc: '属性衰减/周期/公式/硬规则优先裁决' },
  { key: 'enablePrivateMemory', label: '物理级视角隔离', desc: '群聊中屏蔽其他角色私有事件与记忆' },
  { key: 'enableDirector', label: '导演选人调度', desc: '群聊按情境自动决定本回合出场角色' },
  { key: 'enableNarrator', label: '独立旁白收束', desc: '角色互动完成后由旁白收束镜头氛围' },
];

export function SessionEngineSection({ session }: SessionEngineSectionProps) {
  const { characters, updateSession } = useAppDataStore();
  const { uiTemplates, rulePacks } = useNarrativeAssetStore();

  const enabledTemplates = uiTemplates.filter((t) => t.enabled);

  const handleModeSwitch = async (nextMode: EngineMode) => {
    if (nextMode === session.mode) return;
    // 切换至叙事跑团模式时，若尚未绑定规则包与状态栏模板，自动贴心挂载内置示例以便开箱即用
    const autoRulePackId =
      nextMode === 'narrative' && !session.rulePackId
        ? (rulePacks.find((r) => r.id === BUILTIN_RPG_RULE_PACK_ID)?.id ?? rulePacks[0]?.id ?? null)
        : session.rulePackId;
    const autoTemplateId =
      nextMode === 'narrative' && !session.uiTemplateId
        ? (enabledTemplates.find((t) => t.id === BUILTIN_RPG_STATUS_TEMPLATE_ID)?.id ??
          enabledTemplates[0]?.id ??
          null)
        : session.uiTemplateId;

    await updateSession({
      ...session,
      mode: nextMode,
      rulePackId: autoRulePackId,
      uiTemplateId: autoTemplateId,
      updatedAt: Date.now(),
    });
  };

  const toggleStage = async (key: keyof NarrativeModulesConfig) => {
    await updateSession({
      ...session,
      narrativeConfig: {
        ...session.narrativeConfig,
        [key]: !session.narrativeConfig[key],
      },
      updatedAt: Date.now(),
    });
  };

  const memberNames = session.characterIds
    .map((id) => characters.find((c) => c.id === id)?.name)
    .filter((n): n is string => Boolean(n));

  return (
    <div
      className="space-y-2.5 border-t pt-3 text-xs"
      style={{ borderColor: 'var(--sw-outline-variant)' }}
      data-testid="session-engine-section"
    >
      {/* 双轨引擎模式切换 */}
      <div className="space-y-1.5">
        <div
          className="flex items-center gap-1 font-medium"
          style={{ color: 'var(--sw-text-muted)' }}
        >
          <Cpu className="h-3.5 w-3.5" />
          会话双轨引擎模式
        </div>
        <div className="grid grid-cols-2 gap-1.5">
          {(
            [
              ['quick', '轻聊模式', '单次流式直出 · 高缓存命中'],
              ['narrative', '叙事跑团模式', '确定性规则 + 多角色推演'],
            ] as const
          ).map(([mode, title, sub]) => {
            const active = session.mode === mode;
            return (
              <button
                key={mode}
                type="button"
                data-testid={`engine-mode-${mode}`}
                onClick={() => void handleModeSwitch(mode)}
                className="sw-control flex flex-col items-start px-2.5 py-2 text-left"
                style={{
                  backgroundColor: active ? 'var(--sw-primary)' : 'var(--sw-surface-high)',
                  color: active ? 'var(--sw-on-primary)' : 'var(--sw-text)',
                }}
              >
                <span className="font-semibold">{title}</span>
                <span className="text-[10px] opacity-80">{sub}</span>
              </button>
            );
          })}
        </div>
      </div>

      {/* 可插拔子阶段配置 */}
      {session.mode === 'narrative' && (
        <div className="space-y-1.5">
          <div className="flex items-center gap-1" style={{ color: 'var(--sw-text-muted)' }}>
            <Shield className="h-3.5 w-3.5" />
            叙事可插拔子阶段
          </div>
          <div className="grid grid-cols-2 gap-1.5">
            {STAGE_TOGGLES.map((item) => {
              const checked = session.narrativeConfig[item.key];
              return (
                <button
                  key={item.key}
                  type="button"
                  data-testid={`stage-toggle-${item.key}`}
                  onClick={() => void toggleStage(item.key)}
                  className="sw-control flex flex-col items-start p-2 text-left"
                  style={{
                    backgroundColor: checked
                      ? 'var(--sw-primary-container)'
                      : 'var(--sw-surface-high)',
                    color: checked ? 'var(--sw-on-primary-container)' : 'var(--sw-text)',
                  }}
                >
                  <div className="flex w-full items-center justify-between gap-1 font-medium">
                    <span>{item.label}</span>
                    <span className="text-[10px]">{checked ? '开' : '关'}</span>
                  </div>
                  <span className="mt-0.5 text-[10px] opacity-75">{item.desc}</span>
                </button>
              );
            })}
          </div>

          {/* 规则包绑定 */}
          <label className="block space-y-1 pt-0.5">
            <span style={{ color: 'var(--sw-text-muted)' }}>绑定确定性规则包</span>
            <select
              value={session.rulePackId ?? ''}
              onChange={(e) =>
                void updateSession({
                  ...session,
                  rulePackId: e.target.value || null,
                  updatedAt: Date.now(),
                })
              }
              className="sw-control w-full px-2.5 py-2 text-xs outline-none"
              style={{ backgroundColor: 'var(--sw-surface-high)' }}
              data-testid="session-rulepack-select"
            >
              <option value="">不绑定规则包</option>
              {rulePacks.map((rp) => (
                <option key={rp.id} value={rp.id}>
                  {rp.name} (v{rp.version})
                </option>
              ))}
            </select>
          </label>
        </div>
      )}

      {/* 双模式通用的沙箱状态栏模板绑定 */}
      <label className="block space-y-1">
        <span className="flex items-center gap-1" style={{ color: 'var(--sw-text-muted)' }}>
          <LayoutTemplate className="h-3.5 w-3.5" />
          沙箱动态状态栏模板（双模式通用）
        </span>
        <select
          value={session.uiTemplateId ?? ''}
          onChange={(e) =>
            void updateSession({
              ...session,
              uiTemplateId: e.target.value || null,
              updatedAt: Date.now(),
            })
          }
          className="sw-control w-full px-2.5 py-2 text-xs outline-none"
          style={{ backgroundColor: 'var(--sw-surface-high)' }}
          data-testid="session-uitemplate-select"
        >
          <option value="">关闭状态栏卡片</option>
          {enabledTemplates.map((tpl) => (
            <option key={tpl.id} value={tpl.id}>
              {tpl.name}
            </option>
          ))}
        </select>
      </label>

      {/* 群聊成员概览 */}
      {session.isGroup && memberNames.length > 0 && (
        <div
          className="sw-control flex items-center gap-1.5 px-2.5 py-1.5 text-[11px]"
          style={{ backgroundColor: 'var(--sw-surface-high)', color: 'var(--sw-text-muted)' }}
        >
          <Users className="h-3.5 w-3.5 shrink-0" />
          <span className="truncate">群聊成员：{memberNames.join(' · ')}</span>
        </div>
      )}
    </div>
  );
}
