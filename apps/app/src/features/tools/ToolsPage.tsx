import {
  resolveToolConfig,
  type SessionToolConfig,
  type WebSearchAdapterConfig,
  type WebSearchProviderKind,
} from '@storyweave/core';
import { Check, Dices, Globe, History, KeyRound, ShieldCheck, Trash2, Wrench } from 'lucide-react';
import { useEffect, useState } from 'react';
import { getAppRuntime } from '../../services/runtime';
import {
  clearWebSearchApiKey,
  hasWebSearchApiKey,
  loadWebSearchConfig,
  saveWebSearchApiKey,
  saveWebSearchConfig,
} from '../../services/webSearchConfig';
import { useAppDataStore } from '../../stores/appDataStore';
import { useChatStore } from '../../stores/chatStore';
import { ToolSandboxPanel } from './ToolSandboxPanel';

export function ToolsPage() {
  const { sessions, characters, updateSession } = useAppDataStore();
  const activeSessionId = useChatStore((s) => s.activeSessionId);

  const [selectedSessionId, setSelectedSessionId] = useState<string>(
    activeSessionId ?? sessions[0]?.id ?? '',
  );
  const [webCfg, setWebCfg] = useState<WebSearchAdapterConfig>(() => loadWebSearchConfig());
  const [apiKeyDraft, setApiKeyDraft] = useState('');
  const [keyStored, setKeyStored] = useState(false);
  const [savedTip, setSavedTip] = useState<string | null>(null);

  const effectiveSessionId = sessions.some((s) => s.id === selectedSessionId)
    ? selectedSessionId
    : (activeSessionId ?? sessions[0]?.id ?? '');
  const session = sessions.find((s) => s.id === effectiveSessionId) ?? null;
  const toolCfg = resolveToolConfig(session?.toolConfig);

  useEffect(() => {
    void hasWebSearchApiKey(getAppRuntime()).then(setKeyStored);
  }, []);

  const patchSessionToolConfig = async (patch: Partial<SessionToolConfig>) => {
    if (!session) return;
    await updateSession({
      ...session,
      toolConfig: { ...toolCfg, ...patch },
      updatedAt: Date.now(),
    });
  };

  const handleSaveWebConfig = async () => {
    const saved = saveWebSearchConfig(webCfg);
    setWebCfg(saved);
    const runtime = getAppRuntime();
    if (apiKeyDraft.trim()) {
      await saveWebSearchApiKey(runtime, apiKeyDraft);
      setApiKeyDraft('');
      setKeyStored(true);
    }
    setSavedTip('联网检索配置已保存（API Key 已加密存入本地安全保险箱）。');
    setTimeout(() => setSavedTip(null), 2500);
  };

  const handleClearKey = async () => {
    await clearWebSearchApiKey(getAppRuntime());
    setKeyStored(false);
    setSavedTip('已清除本地加密保存的联网搜索密钥。');
    setTimeout(() => setSavedTip(null), 2000);
  };

  return (
    <div className="space-y-4" data-testid="tools-page">
      <section className="sw-card space-y-2 p-4" style={{ backgroundColor: 'var(--sw-surface)' }}>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Wrench className="h-5 w-5" style={{ color: 'var(--sw-primary)' }} />
            <div>
              <h1 className="text-base font-semibold">RP 专用 Function Calling 工具集</h1>
              <p className="text-xs" style={{ color: 'var(--sw-text-muted)' }}>
                所有工具全链路受单轮上限、单工具超时与 AbortSignal 强取消保护；不支持 FC
                的模型自动平滑降级。
              </p>
            </div>
          </div>

          {sessions.length > 0 && (
            <select
              value={effectiveSessionId}
              onChange={(e) => setSelectedSessionId(e.target.value)}
              className="sw-control px-2.5 py-1.5 text-xs outline-none"
              style={{ backgroundColor: 'var(--sw-surface-high)' }}
              data-testid="tools-session-select"
            >
              {sessions.map((s) => (
                <option key={s.id} value={s.id}>
                  会话：{s.title}
                </option>
              ))}
            </select>
          )}
        </div>
      </section>

      <div className="grid gap-4 lg:grid-cols-12">
        <div className="space-y-4 lg:col-span-6">
          {/* 当前会话工具开关 */}
          <section
            className="sw-card space-y-3 p-4 text-xs"
            style={{ backgroundColor: 'var(--sw-surface)' }}
          >
            <div className="flex items-center justify-between">
              <div className="text-sm font-semibold">当前会话工具策略</div>
              {session && (
                <label className="flex cursor-pointer items-center gap-1.5 font-medium">
                  <input
                    type="checkbox"
                    checked={toolCfg.enabled}
                    onChange={(e) => void patchSessionToolConfig({ enabled: e.target.checked })}
                    data-testid="tools-master-toggle"
                  />
                  启用工具调用
                </label>
              )}
            </div>

            {!session ? (
              <div style={{ color: 'var(--sw-text-muted)' }}>
                暂无会话；创建会话后可为每个故事单独控制工具开关与超时保护。
              </div>
            ) : (
              <div className="space-y-2.5">
                {[
                  {
                    key: 'enableHistorySearch' as const,
                    icon: History,
                    title: '历史原文关键词检索 (search_story_history)',
                    desc: '按关键词回查已滑出近期窗口的早期原文，严格遵守多角色物理私有隔离。',
                  },
                  {
                    key: 'enableDiceRoll' as const,
                    icon: Dices,
                    title: '确定性掷骰与抽签 (roll_dice_or_draw)',
                    desc: '支持 1d20+5 / 4d6kh3 / 抽签与可复现 seed，杜绝模型心算假随机数。',
                  },
                  {
                    key: 'enableWebSearch' as const,
                    icon: Globe,
                    title: '联网检索适配器 (web_search)',
                    desc: '需在下方自配 Tavily 或自定义 HTTP 端点，默认关闭，零私有后端绑定。',
                  },
                ].map((item) => {
                  const Icon = item.icon;
                  return (
                    <label
                      key={item.key}
                      className="sw-control flex cursor-pointer items-start gap-2.5 p-2.5"
                      style={{
                        backgroundColor: 'var(--sw-surface-high)',
                        opacity: toolCfg.enabled ? 1 : 0.55,
                      }}
                    >
                      <input
                        type="checkbox"
                        className="mt-0.5"
                        disabled={!toolCfg.enabled}
                        checked={toolCfg[item.key]}
                        onChange={(e) =>
                          void patchSessionToolConfig({ [item.key]: e.target.checked })
                        }
                        data-testid={`tool-toggle-${item.key}`}
                      />
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-1.5 font-semibold">
                          <Icon className="h-3.5 w-3.5" style={{ color: 'var(--sw-primary)' }} />
                          {item.title}
                        </div>
                        <p className="mt-0.5" style={{ color: 'var(--sw-text-muted)' }}>
                          {item.desc}
                        </p>
                      </div>
                    </label>
                  );
                })}

                <div className="grid grid-cols-2 gap-2 pt-1">
                  <label className="space-y-1">
                    <span style={{ color: 'var(--sw-text-muted)' }}>单回合最大工具轮次 (1~8)</span>
                    <input
                      type="number"
                      min={1}
                      max={8}
                      value={toolCfg.maxRounds}
                      onChange={(e) =>
                        void patchSessionToolConfig({
                          maxRounds: Math.max(1, Math.min(8, Number(e.target.value) || 4)),
                        })
                      }
                      className="sw-control w-full px-2.5 py-1.5 text-xs outline-none"
                      style={{ backgroundColor: 'var(--sw-surface-high)' }}
                    />
                  </label>

                  <label className="space-y-1">
                    <span style={{ color: 'var(--sw-text-muted)' }}>单工具超时保护 (ms)</span>
                    <input
                      type="number"
                      min={1000}
                      max={60000}
                      step={1000}
                      value={toolCfg.toolTimeoutMs}
                      onChange={(e) =>
                        void patchSessionToolConfig({
                          toolTimeoutMs: Math.max(
                            1000,
                            Math.min(60000, Number(e.target.value) || 12000),
                          ),
                        })
                      }
                      className="sw-control w-full px-2.5 py-1.5 text-xs outline-none"
                      style={{ backgroundColor: 'var(--sw-surface-high)' }}
                    />
                  </label>
                </div>
              </div>
            )}
          </section>

          {/* 可选用户自配联网检索适配器 */}
          <section
            className="sw-card space-y-3 p-4 text-xs"
            style={{ backgroundColor: 'var(--sw-surface)' }}
            data-testid="web-search-config-card"
          >
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-1.5 text-sm font-semibold">
                <Globe className="h-4 w-4" style={{ color: 'var(--sw-primary)' }} />
                可选联网检索适配器（设备级）
              </div>
              <span
                className="inline-flex items-center gap-1 rounded px-2 py-0.5 text-[11px]"
                style={{
                  backgroundColor: keyStored
                    ? 'rgba(16, 185, 129, 0.16)'
                    : 'var(--sw-surface-high)',
                  color: keyStored ? '#10b981' : 'var(--sw-text-muted)',
                }}
              >
                <ShieldCheck className="h-3 w-3" />
                {keyStored ? '密钥已加密存储' : '未存密钥'}
              </span>
            </div>

            <label className="block space-y-1">
              <span style={{ color: 'var(--sw-text-muted)' }}>检索后端类型</span>
              <select
                value={webCfg.provider}
                onChange={(e) =>
                  setWebCfg({ ...webCfg, provider: e.target.value as WebSearchProviderKind })
                }
                className="sw-control w-full px-2.5 py-2 text-xs outline-none"
                style={{ backgroundColor: 'var(--sw-surface-high)' }}
                data-testid="web-search-provider"
              >
                <option value="none">关闭（默认，零外部依赖）</option>
                <option value="tavily">Tavily Search API（官方标准接口）</option>
                <option value="custom">自定义 JSON HTTP 端点</option>
              </select>
            </label>

            {webCfg.provider !== 'none' && (
              <>
                <label className="block space-y-1">
                  <span style={{ color: 'var(--sw-text-muted)' }}>
                    端点 URL（Tavily 留空走官方 https://api.tavily.com/search）
                  </span>
                  <input
                    value={webCfg.endpoint}
                    onChange={(e) => setWebCfg({ ...webCfg, endpoint: e.target.value })}
                    placeholder={
                      webCfg.provider === 'tavily'
                        ? 'https://api.tavily.com/search'
                        : 'https://your-search-endpoint.example/search'
                    }
                    className="sw-control w-full px-2.5 py-2 font-mono text-xs outline-none"
                    style={{ backgroundColor: 'var(--sw-surface-high)' }}
                  />
                </label>

                <label className="block space-y-1">
                  <span
                    className="flex items-center gap-1"
                    style={{ color: 'var(--sw-text-muted)' }}
                  >
                    <KeyRound className="h-3 w-3" />
                    API Key（写入 AES-256-GCM 密钥库，留空保持不变）
                  </span>
                  <div className="flex gap-1.5">
                    <input
                      type="password"
                      value={apiKeyDraft}
                      onChange={(e) => setApiKeyDraft(e.target.value)}
                      placeholder={keyStored ? '已安全保存，输入新密钥可覆盖…' : '输入 API Key…'}
                      className="sw-control min-w-0 flex-1 px-2.5 py-2 text-xs outline-none"
                      style={{ backgroundColor: 'var(--sw-surface-high)' }}
                    />
                    {keyStored && (
                      <button
                        type="button"
                        onClick={() => void handleClearKey()}
                        title="清除已保存密钥"
                        className="sw-control px-2.5 py-1.5"
                        style={{
                          backgroundColor: 'var(--sw-surface-high)',
                          color: 'var(--sw-error)',
                        }}
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    )}
                  </div>
                </label>

                {webCfg.provider === 'custom' && (
                  <div className="grid grid-cols-2 gap-2">
                    <label className="space-y-1">
                      <span style={{ color: 'var(--sw-text-muted)' }}>鉴权请求头名称</span>
                      <input
                        value={webCfg.customHeaderName}
                        onChange={(e) => setWebCfg({ ...webCfg, customHeaderName: e.target.value })}
                        className="sw-control w-full px-2.5 py-1.5 font-mono text-xs outline-none"
                        style={{ backgroundColor: 'var(--sw-surface-high)' }}
                      />
                    </label>
                    <label className="flex cursor-pointer items-center gap-1.5 pt-5">
                      <input
                        type="checkbox"
                        checked={webCfg.customHeaderBearer}
                        onChange={(e) =>
                          setWebCfg({ ...webCfg, customHeaderBearer: e.target.checked })
                        }
                      />
                      自动附加 Bearer 前缀
                    </label>
                  </div>
                )}

                <div className="grid grid-cols-2 gap-2">
                  <label className="space-y-1">
                    <span style={{ color: 'var(--sw-text-muted)' }}>最大结果条数 (1~10)</span>
                    <input
                      type="number"
                      min={1}
                      max={10}
                      value={webCfg.maxResults}
                      onChange={(e) =>
                        setWebCfg({ ...webCfg, maxResults: Number(e.target.value) || 5 })
                      }
                      className="sw-control w-full px-2.5 py-1.5 text-xs outline-none"
                      style={{ backgroundColor: 'var(--sw-surface-high)' }}
                    />
                  </label>
                  <label className="space-y-1">
                    <span style={{ color: 'var(--sw-text-muted)' }}>单次请求超时 (ms)</span>
                    <input
                      type="number"
                      min={1000}
                      max={60000}
                      step={1000}
                      value={webCfg.timeoutMs}
                      onChange={(e) =>
                        setWebCfg({ ...webCfg, timeoutMs: Number(e.target.value) || 10000 })
                      }
                      className="sw-control w-full px-2.5 py-1.5 text-xs outline-none"
                      style={{ backgroundColor: 'var(--sw-surface-high)' }}
                    />
                  </label>
                </div>
              </>
            )}

            <button
              type="button"
              onClick={() => void handleSaveWebConfig()}
              className="sw-control flex w-full items-center justify-center gap-1.5 py-2 font-medium"
              style={{ backgroundColor: 'var(--sw-primary)', color: 'var(--sw-on-primary)' }}
              data-testid="web-search-save-btn"
            >
              <Check className="h-3.5 w-3.5" />
              保存联网适配器配置
            </button>

            {savedTip && (
              <div className="text-[11px]" style={{ color: 'var(--sw-primary)' }}>
                {savedTip}
              </div>
            )}
          </section>
        </div>

        <div className="lg:col-span-6">
          <ToolSandboxPanel session={session} characters={characters} webSearchConfig={webCfg} />
        </div>
      </div>
    </div>
  );
}
