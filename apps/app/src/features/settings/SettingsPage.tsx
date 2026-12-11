import type {
  ModelRouteSlot,
  NarrativePerspective,
  Persona,
  Provider,
  ProviderProtocol,
} from '@storyweave/core';
import { Check, KeyRound, Loader2, Plus, Sparkles, Trash2, Wifi } from 'lucide-react';
import { useState } from 'react';
import { createEntityId } from '../../services/runtime';
import { useAppDataStore, type ConnectionTestResult } from '../../stores/appDataStore';
import { ModelRoutesSection } from './ModelRoutesSection';

interface SettingsPageProps {
  readonly onOpenOnboarding: () => void;
}

export function SettingsPage({ onOpenOnboarding }: SettingsPageProps) {
  const {
    personas,
    providers,
    providerSecretPresent,
    modelRoutes,
    savePersona,
    deletePersona,
    saveProvider,
    deleteProvider,
    testProviderConnection,
    saveModelRoute,
    deleteModelRouteSlot,
  } = useAppDataStore();

  const [pName, setPName] = useState('');
  const [pPerspective, setPPerspective] = useState<NarrativePerspective>('second');
  const [pDesc, setPDesc] = useState('');

  const [provName, setProvName] = useState('');
  const [protocol, setProtocol] = useState<ProviderProtocol>('openai_compatible');
  const [baseUrl, setBaseUrl] = useState('');
  const [defaultModel, setDefaultModel] = useState('');
  const [apiKey, setApiKey] = useState('');
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [testingId, setTestingId] = useState<string | null>(null);
  const [testResults, setTestResults] = useState<Record<string, ConnectionTestResult>>({});

  const handleAddPersona = async () => {
    if (!pName.trim()) return;
    const now = Date.now();
    const item: Persona = {
      id: createEntityId('persona'),
      name: pName.trim(),
      description: pDesc.trim(),
      avatarBlobId: null,
      perspective: pPerspective,
      isDefault: personas.length === 0,
      createdAt: now,
      updatedAt: now,
    };
    await savePersona(item);
    setPName('');
    setPDesc('');
    setStatusMsg(`已保存人设「${item.name}」`);
  };

  const handleAddProvider = async () => {
    setStatusMsg(null);
    if (!provName.trim() || !baseUrl.trim() || !defaultModel.trim()) {
      setStatusMsg('请完整填写服务商名称、Base URL 与默认模型 ID');
      return;
    }
    const now = Date.now();
    const item: Provider = {
      id: createEntityId('prov'),
      name: provName.trim(),
      protocol,
      baseUrl: baseUrl.trim(),
      secretRefId: null,
      defaultModel: defaultModel.trim(),
      extraHeaders: {},
      enabled: true,
      createdAt: now,
      updatedAt: now,
    };
    try {
      await saveProvider(item, apiKey);
      if (modelRoutes.length === 0) {
        await saveModelRoute({
          id: 'route_chat_slot_1',
          slot: 'chat_slot_1',
          providerId: item.id,
          modelId: item.defaultModel,
          params: { temperature: 0.85, stream: true },
          updatedAt: now,
        });
      }
      setProvName('');
      setBaseUrl('');
      setDefaultModel('');
      setApiKey('');
      setStatusMsg(`已加密保存节点「${item.name}」`);
    } catch (err) {
      setStatusMsg(err instanceof Error ? err.message : String(err));
    }
  };

  const handleTest = async (prov: Provider) => {
    setTestingId(prov.id);
    try {
      const res = await testProviderConnection(prov);
      setTestResults((prev) => ({ ...prev, [prov.id]: res }));
    } finally {
      setTestingId(null);
    }
  };

  const handleBindSlot = async (slot: ModelRouteSlot, providerId: string, modelId: string) => {
    const existing = modelRoutes.find((r) => r.slot === slot);
    await saveModelRoute({
      id: existing?.id ?? `route_${slot}`,
      slot,
      providerId,
      modelId: modelId.trim() || 'default',
      params: existing?.params ?? { temperature: 0.85, stream: true },
      updatedAt: Date.now(),
    });
    setStatusMsg(`已更新 ${slot} 路由`);
  };

  const handleClearSlot = async (slot: ModelRouteSlot) => {
    await deleteModelRouteSlot(slot);
    setStatusMsg(`已将 ${slot} 重置为留空（跟随会话主模型）`);
  };

  return (
    <div className="flex flex-1 flex-col gap-5 pb-8">
      <section className="sw-card flex items-center justify-between p-4">
        <div>
          <h1 className="text-base font-semibold">系统设置与安全密钥库</h1>
          <p className="text-xs" style={{ color: 'var(--sw-text-muted)' }}>
            API Key 使用不可导出 AES-256-GCM 主密钥本地加密，不写入普通业务表。
          </p>
        </div>
        <button
          type="button"
          onClick={onOpenOnboarding}
          className="sw-control flex items-center gap-1.5 px-3 py-2 text-xs font-medium"
          style={{ backgroundColor: 'var(--sw-primary)', color: 'var(--sw-on-primary)' }}
        >
          <Sparkles className="h-3.5 w-3.5" />
          30 秒向导
        </button>
      </section>

      {statusMsg && (
        <div
          className="sw-control px-3 py-2 text-xs"
          style={{
            backgroundColor: 'var(--sw-surface-high)',
            border: 'var(--sw-border-width) solid var(--sw-outline-variant)',
          }}
        >
          {statusMsg}
        </div>
      )}

      {/* 1. 用户人设管理 */}
      <section className="sw-card space-y-3 p-4">
        <h2 className="text-sm font-semibold">用户人设（Personas）</h2>
        <div className="space-y-2">
          {personas.map((p) => (
            <div
              key={p.id}
              className="sw-control flex items-center justify-between p-2.5 text-xs"
              style={{
                backgroundColor: 'var(--sw-surface)',
                border: 'var(--sw-border-width) solid var(--sw-outline-variant)',
              }}
            >
              <div>
                <div className="font-medium">
                  {p.name}
                  {p.isDefault && (
                    <span
                      className="ml-2 rounded px-1.5 py-0.5 text-[10px]"
                      style={{ backgroundColor: 'var(--sw-primary-container)' }}
                    >
                      默认
                    </span>
                  )}
                </div>
                <div style={{ color: 'var(--sw-text-muted)' }}>
                  视角：{p.perspective} {p.description ? `· ${p.description}` : ''}
                </div>
              </div>
              <div className="flex items-center gap-1.5">
                {!p.isDefault && (
                  <button
                    type="button"
                    onClick={() =>
                      void savePersona({ ...p, isDefault: true, updatedAt: Date.now() })
                    }
                    className="sw-control px-2 py-1 text-[11px]"
                    style={{ backgroundColor: 'var(--sw-surface-high)' }}
                  >
                    设为默认
                  </button>
                )}
                <button
                  type="button"
                  aria-label={`删除人设 ${p.name}`}
                  onClick={() => void deletePersona(p.id)}
                  className="sw-control p-1.5"
                  style={{ color: 'var(--sw-error)' }}
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>
          ))}
        </div>

        <div className="grid gap-2 sm:grid-cols-3">
          <input
            value={pName}
            onChange={(e) => setPName(e.target.value)}
            placeholder="新称呼（如：阿青）"
            className="sw-control px-3 py-2 text-xs outline-none"
            style={{
              backgroundColor: 'var(--sw-surface)',
              border: 'var(--sw-border-width) solid var(--sw-outline-variant)',
            }}
          />
          <select
            value={pPerspective}
            onChange={(e) => setPPerspective(e.target.value as NarrativePerspective)}
            className="sw-control px-2.5 py-2 text-xs outline-none"
            style={{
              backgroundColor: 'var(--sw-surface)',
              border: 'var(--sw-border-width) solid var(--sw-outline-variant)',
            }}
          >
            <option value="second">第二人称（你）</option>
            <option value="first">第一人称（我）</option>
            <option value="third">第三人称</option>
          </select>
          <button
            type="button"
            onClick={() => void handleAddPersona()}
            className="sw-control flex items-center justify-center gap-1 px-3 py-2 text-xs font-medium"
            style={{ backgroundColor: 'var(--sw-primary)', color: 'var(--sw-on-primary)' }}
          >
            <Plus className="h-3.5 w-3.5" />
            添加人设
          </button>
        </div>
        <input
          value={pDesc}
          onChange={(e) => setPDesc(e.target.value)}
          placeholder="可选：人设外貌/背景描述"
          className="sw-control w-full px-3 py-2 text-xs outline-none"
          style={{
            backgroundColor: 'var(--sw-surface)',
            border: 'var(--sw-border-width) solid var(--sw-outline-variant)',
          }}
        />
      </section>

      {/* 2. 多模型服务商配置 */}
      <section className="sw-card space-y-3 p-4">
        <h2 className="text-sm font-semibold">模型服务商节点（Providers）</h2>
        <div className="space-y-2">
          {providers.map((prov) => {
            const tr = testResults[prov.id];
            return (
              <div
                key={prov.id}
                className="sw-control space-y-1.5 p-3 text-xs"
                style={{
                  backgroundColor: 'var(--sw-surface)',
                  border: 'var(--sw-border-width) solid var(--sw-outline-variant)',
                }}
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <span className="font-semibold">{prov.name}</span>
                    <span className="ml-2 text-[11px]" style={{ color: 'var(--sw-text-muted)' }}>
                      {prov.protocol} · {prov.defaultModel}
                    </span>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <span
                      className="flex items-center gap-1 text-[11px]"
                      style={{ color: 'var(--sw-text-muted)' }}
                    >
                      <KeyRound className="h-3 w-3" />
                      {providerSecretPresent[prov.id] ? '密钥已加密存储' : '免密钥'}
                    </span>
                    <button
                      type="button"
                      disabled={testingId === prov.id}
                      onClick={() => void handleTest(prov)}
                      className="sw-control flex items-center gap-1 px-2 py-1 text-[11px]"
                      style={{ backgroundColor: 'var(--sw-surface-high)' }}
                    >
                      {testingId === prov.id ? (
                        <Loader2 className="h-3 w-3 animate-spin" />
                      ) : (
                        <Wifi className="h-3 w-3" />
                      )}
                      测连通
                    </button>
                    <button
                      type="button"
                      aria-label={`删除节点 ${prov.name}`}
                      onClick={() => void deleteProvider(prov.id)}
                      className="sw-control p-1"
                      style={{ color: 'var(--sw-error)' }}
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>
                <div className="truncate text-[11px]" style={{ color: 'var(--sw-text-muted)' }}>
                  {prov.baseUrl}
                </div>
                {tr && (
                  <div style={{ color: tr.ok ? '#10b981' : 'var(--sw-error)' }}>
                    {tr.ok ? '✓ ' : '✕ '}
                    {tr.detail}（{tr.latencyMs}ms）
                  </div>
                )}
              </div>
            );
          })}
        </div>

        <div className="grid gap-2 sm:grid-cols-2">
          <input
            value={provName}
            onChange={(e) => setProvName(e.target.value)}
            placeholder="节点名称（如：DeepSeek 官方）"
            className="sw-control px-3 py-2 text-xs outline-none"
            style={{
              backgroundColor: 'var(--sw-surface)',
              border: 'var(--sw-border-width) solid var(--sw-outline-variant)',
            }}
          />
          <select
            value={protocol}
            onChange={(e) => setProtocol(e.target.value as ProviderProtocol)}
            className="sw-control px-2.5 py-2 text-xs outline-none"
            style={{
              backgroundColor: 'var(--sw-surface)',
              border: 'var(--sw-border-width) solid var(--sw-outline-variant)',
            }}
          >
            <option value="openai_compatible">OpenAI Compatible</option>
            <option value="anthropic">Anthropic</option>
            <option value="gemini">Gemini</option>
            <option value="ollama">Ollama（本地）</option>
          </select>
          <input
            value={baseUrl}
            onChange={(e) => setBaseUrl(e.target.value)}
            placeholder="Base URL（https://.../v1）"
            className="sw-control px-3 py-2 text-xs outline-none"
            style={{
              backgroundColor: 'var(--sw-surface)',
              border: 'var(--sw-border-width) solid var(--sw-outline-variant)',
            }}
          />
          <input
            value={defaultModel}
            onChange={(e) => setDefaultModel(e.target.value)}
            placeholder="默认模型 ID（如：deepseek-chat）"
            className="sw-control px-3 py-2 text-xs outline-none"
            style={{
              backgroundColor: 'var(--sw-surface)',
              border: 'var(--sw-border-width) solid var(--sw-outline-variant)',
            }}
          />
          <input
            type="password"
            value={apiKey}
            onChange={(e) => setApiKey(e.target.value)}
            placeholder="API Key（加密存储，Ollama 可留空）"
            className="sw-control px-3 py-2 text-xs outline-none"
            style={{
              backgroundColor: 'var(--sw-surface)',
              border: 'var(--sw-border-width) solid var(--sw-outline-variant)',
            }}
          />
          <button
            type="button"
            onClick={() => void handleAddProvider()}
            className="sw-control flex items-center justify-center gap-1 px-3 py-2 text-xs font-medium"
            style={{ backgroundColor: 'var(--sw-primary)', color: 'var(--sw-on-primary)' }}
          >
            <Check className="h-3.5 w-3.5" />
            保存服务商节点
          </button>
        </div>
      </section>

      {/* 3. 快捷聊天与专用 Agent 模型槽位绑定 */}
      <ModelRoutesSection
        providers={providers}
        modelRoutes={modelRoutes}
        onBindSlot={handleBindSlot}
        onClearSlot={handleClearSlot}
      />
    </div>
  );
}
