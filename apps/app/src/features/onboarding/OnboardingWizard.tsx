import type { NarrativePerspective, Provider, ProviderProtocol } from '@storyweave/core';
import { CheckCircle2, Loader2, Sparkles, Upload, Wifi, X } from 'lucide-react';
import { useRef, useState } from 'react';
import { createEntityId } from '../../services/runtime';
import { useAppDataStore, type ConnectionTestResult } from '../../stores/appDataStore';
import { markOnboardingDismissed } from './onboardingState';

interface OnboardingWizardProps {
  readonly open: boolean;
  readonly onClose: () => void;
  readonly onSessionReady: (sessionId: string) => void;
}

const PROTOCOL_PLACEHOLDERS: Record<ProviderProtocol, { url: string; model: string }> = {
  openai_compatible: { url: 'https://api.example.com/v1', model: 'gpt-4o-mini' },
  anthropic: { url: 'https://api.anthropic.com', model: 'claude-3-5-sonnet-latest' },
  gemini: { url: 'https://generativelanguage.googleapis.com', model: 'gemini-2.5-flash' },
  ollama: { url: 'http://localhost:11434', model: 'qwen2.5:7b' },
};

export function OnboardingWizard({ open, onClose, onSessionReady }: OnboardingWizardProps) {
  const {
    savePersona,
    saveProvider,
    ensureDefaultChatSlot,
    testProviderConnection,
    createDemoCharacterAndSession,
    importCharacterFile,
    createSessionForCharacter,
  } = useAppDataStore();

  const [step, setStep] = useState<1 | 2 | 3>(1);
  const [userName, setUserName] = useState('旅人');
  const [perspective, setPerspective] = useState<NarrativePerspective>('second');
  const [personaDesc, setPersonaDesc] = useState('');

  const [providerName, setProviderName] = useState('我的主力模型');
  const [protocol, setProtocol] = useState<ProviderProtocol>('openai_compatible');
  const [baseUrl, setBaseUrl] = useState('');
  const [defaultModel, setDefaultModel] = useState('');
  const [apiKey, setApiKey] = useState('');

  const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] = useState<ConnectionTestResult | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  if (!open) return null;

  const buildDraftProvider = (): Provider => {
    const now = Date.now();
    return {
      id: createEntityId('prov'),
      name: providerName.trim() || '默认服务商',
      protocol,
      baseUrl: baseUrl.trim(),
      secretRefId: null,
      defaultModel: defaultModel.trim(),
      extraHeaders: {},
      enabled: true,
      createdAt: now,
      updatedAt: now,
    };
  };

  const handleStep1Next = async () => {
    setError(null);
    if (!userName.trim()) {
      setError('请输入你的称呼');
      return;
    }
    setBusy(true);
    try {
      const now = Date.now();
      await savePersona({
        id: createEntityId('persona'),
        name: userName.trim(),
        description: personaDesc.trim(),
        avatarBlobId: null,
        perspective,
        isDefault: true,
        createdAt: now,
        updatedAt: now,
      });
      setStep(2);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const handleTest = async () => {
    setError(null);
    setTestResult(null);
    if (!baseUrl.trim() || !defaultModel.trim()) {
      setError('请先填写接口地址与模型名称');
      return;
    }
    setTesting(true);
    try {
      const res = await testProviderConnection(buildDraftProvider(), apiKey);
      setTestResult(res);
    } finally {
      setTesting(false);
    }
  };

  const handleStep2Next = async (skipApi: boolean) => {
    setError(null);
    if (skipApi) {
      setStep(3);
      return;
    }
    if (!baseUrl.trim() || !defaultModel.trim()) {
      setError('请填写接口地址与模型名称，或点击「稍后配置」跳过');
      return;
    }
    setBusy(true);
    try {
      const draft = buildDraftProvider();
      await saveProvider(draft, apiKey);
      await ensureDefaultChatSlot(draft, 'chat_slot_1');
      setStep(3);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const handleStartDemo = async () => {
    setBusy(true);
    setError(null);
    try {
      const sess = await createDemoCharacterAndSession();
      markOnboardingDismissed();
      onSessionReady(sess.id);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const handleImportCard = async (file: File) => {
    setBusy(true);
    setError(null);
    try {
      const summary = await importCharacterFile(file);
      const sess = await createSessionForCharacter(summary.character.id);
      markOnboardingDismissed();
      onSessionReady(sess.id);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const placeholder = PROTOCOL_PLACEHOLDERS[protocol];

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
    >
      <div className="fixed inset-0 bg-black/60 backdrop-blur-xs" onClick={onClose} />
      <div
        className="sw-card relative z-10 flex w-full max-w-lg flex-col gap-4 p-5 shadow-2xl"
        style={{ backgroundColor: 'var(--sw-surface)' }}
      >
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Sparkles className="h-4 w-4" style={{ color: 'var(--sw-primary)' }} />
            <h2 className="text-base font-semibold">30 秒快速开始（{step}/3）</h2>
          </div>
          <button
            type="button"
            aria-label="关闭新手引导"
            onClick={() => {
              markOnboardingDismissed();
              onClose();
            }}
            className="sw-control flex h-8 w-8 items-center justify-center"
            style={{ backgroundColor: 'var(--sw-surface-high)' }}
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {step === 1 && (
          <div className="space-y-3">
            <p className="text-xs" style={{ color: 'var(--sw-text-muted)' }}>
              设定你在故事中的称呼与默认叙事视角，随时可在「系统设置」调整或新增多套人设。
            </p>
            <label className="block space-y-1 text-xs">
              <span>我的称呼</span>
              <input
                value={userName}
                onChange={(e) => setUserName(e.target.value)}
                placeholder="例如：阿青 / 旅人"
                className="sw-control w-full px-3 py-2 text-sm outline-none"
                style={{
                  backgroundColor: 'var(--sw-surface-high)',
                  border: 'var(--sw-border-width) solid var(--sw-outline-variant)',
                }}
              />
            </label>
            <div className="space-y-1 text-xs">
              <span>偏好叙事视角</span>
              <div className="grid grid-cols-3 gap-2">
                {(
                  [
                    ['second', '第二人称（你）'],
                    ['first', '第一人称（我）'],
                    ['third', '第三人称小说体'],
                  ] as const
                ).map(([val, label]) => (
                  <button
                    key={val}
                    type="button"
                    onClick={() => setPerspective(val)}
                    className="sw-control px-2 py-2 text-xs font-medium"
                    style={{
                      backgroundColor:
                        perspective === val ? 'var(--sw-primary)' : 'var(--sw-surface-high)',
                      color: perspective === val ? 'var(--sw-on-primary)' : 'var(--sw-text)',
                      border: 'var(--sw-border-width) solid var(--sw-outline-variant)',
                    }}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>
            <label className="block space-y-1 text-xs">
              <span>简短人设描述（可选）</span>
              <textarea
                rows={2}
                value={personaDesc}
                onChange={(e) => setPersonaDesc(e.target.value)}
                placeholder="外貌、身份或性格关键词（可留空）"
                className="sw-control w-full px-3 py-2 text-sm outline-none"
                style={{
                  backgroundColor: 'var(--sw-surface-high)',
                  border: 'var(--sw-border-width) solid var(--sw-outline-variant)',
                }}
              />
            </label>
            <button
              type="button"
              disabled={busy}
              onClick={handleStep1Next}
              className="sw-control w-full py-2.5 text-sm font-medium"
              style={{ backgroundColor: 'var(--sw-primary)', color: 'var(--sw-on-primary)' }}
            >
              下一步：连接模型服务
            </button>
          </div>
        )}

        {step === 2 && (
          <div className="space-y-3">
            <p className="text-xs" style={{ color: 'var(--sw-text-muted)' }}>
              密钥仅通过 WebCrypto AES-256-GCM 加密保存在本机保险箱，绝不上传至任何第三方服务器。
            </p>
            <div className="grid grid-cols-2 gap-2">
              <label className="block space-y-1 text-xs">
                <span>节点名称</span>
                <input
                  value={providerName}
                  onChange={(e) => setProviderName(e.target.value)}
                  className="sw-control w-full px-3 py-2 text-sm outline-none"
                  style={{
                    backgroundColor: 'var(--sw-surface-high)',
                    border: 'var(--sw-border-width) solid var(--sw-outline-variant)',
                  }}
                />
              </label>
              <label className="block space-y-1 text-xs">
                <span>接入协议</span>
                <select
                  value={protocol}
                  onChange={(e) => setProtocol(e.target.value as ProviderProtocol)}
                  className="sw-control w-full px-2.5 py-2 text-sm outline-none"
                  style={{
                    backgroundColor: 'var(--sw-surface-high)',
                    border: 'var(--sw-border-width) solid var(--sw-outline-variant)',
                  }}
                >
                  <option value="openai_compatible">OpenAI Compatible</option>
                  <option value="anthropic">Anthropic</option>
                  <option value="gemini">Gemini</option>
                  <option value="ollama">Ollama（本地）</option>
                </select>
              </label>
            </div>
            <label className="block space-y-1 text-xs">
              <span>API Base URL</span>
              <input
                value={baseUrl}
                onChange={(e) => setBaseUrl(e.target.value)}
                placeholder={placeholder.url}
                className="sw-control w-full px-3 py-2 text-sm outline-none"
                style={{
                  backgroundColor: 'var(--sw-surface-high)',
                  border: 'var(--sw-border-width) solid var(--sw-outline-variant)',
                }}
              />
            </label>
            <div className="grid grid-cols-2 gap-2">
              <label className="block space-y-1 text-xs">
                <span>默认模型 ID</span>
                <input
                  value={defaultModel}
                  onChange={(e) => setDefaultModel(e.target.value)}
                  placeholder={placeholder.model}
                  className="sw-control w-full px-3 py-2 text-sm outline-none"
                  style={{
                    backgroundColor: 'var(--sw-surface-high)',
                    border: 'var(--sw-border-width) solid var(--sw-outline-variant)',
                  }}
                />
              </label>
              <label className="block space-y-1 text-xs">
                <span>API Key（本地 Ollama 可留空）</span>
                <input
                  type="password"
                  value={apiKey}
                  onChange={(e) => setApiKey(e.target.value)}
                  placeholder="sk-..."
                  className="sw-control w-full px-3 py-2 text-sm outline-none"
                  style={{
                    backgroundColor: 'var(--sw-surface-high)',
                    border: 'var(--sw-border-width) solid var(--sw-outline-variant)',
                  }}
                />
              </label>
            </div>

            {testResult && (
              <div
                className="sw-control px-3 py-2 text-xs"
                style={{
                  backgroundColor: 'var(--sw-surface-low)',
                  color: testResult.ok ? '#10b981' : 'var(--sw-error)',
                  border: 'var(--sw-border-width) solid var(--sw-outline-variant)',
                }}
              >
                {testResult.ok ? '✓ ' : '✕ '}
                {testResult.detail}（{testResult.latencyMs}ms）
              </div>
            )}

            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                disabled={testing}
                onClick={handleTest}
                className="sw-control flex items-center gap-1.5 px-3 py-2 text-xs font-medium"
                style={{
                  backgroundColor: 'var(--sw-surface-high)',
                  border: 'var(--sw-border-width) solid var(--sw-outline-variant)',
                }}
              >
                {testing ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Wifi className="h-3.5 w-3.5" />
                )}
                一键连通测试
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() => handleStep2Next(true)}
                className="sw-control ml-auto px-3 py-2 text-xs"
                style={{ color: 'var(--sw-text-muted)' }}
              >
                稍后配置
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() => handleStep2Next(false)}
                className="sw-control px-4 py-2 text-xs font-medium"
                style={{ backgroundColor: 'var(--sw-primary)', color: 'var(--sw-on-primary)' }}
              >
                保存并继续
              </button>
            </div>
          </div>
        )}

        {step === 3 && (
          <div className="space-y-3">
            <div
              className="flex items-center gap-2 text-sm font-medium"
              style={{ color: '#10b981' }}
            >
              <CheckCircle2 className="h-4 w-4" />
              基础环境已就绪，选择你的第一张角色卡即可开聊
            </div>
            <div className="grid gap-2 sm:grid-cols-2">
              <button
                type="button"
                disabled={busy}
                onClick={handleStartDemo}
                className="sw-control flex flex-col items-start gap-1 p-3.5 text-left"
                style={{ backgroundColor: 'var(--sw-primary)', color: 'var(--sw-on-primary)' }}
              >
                <span className="text-sm font-semibold">体验原创示例角色</span>
                <span className="text-xs opacity-80">「沈墨 · 拾光斋旧书店」一键开聊</span>
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() => fileRef.current?.click()}
                className="sw-control flex flex-col items-start gap-1 p-3.5 text-left"
                style={{
                  backgroundColor: 'var(--sw-surface-high)',
                  border: 'var(--sw-border-width) solid var(--sw-outline-variant)',
                }}
              >
                <span className="flex items-center gap-1.5 text-sm font-semibold">
                  <Upload className="h-4 w-4" />
                  导入酒馆角色卡
                </span>
                <span className="text-xs" style={{ color: 'var(--sw-text-muted)' }}>
                  支持 CharaV2/V3 .png 与 .json
                </span>
              </button>
            </div>
            <input
              ref={fileRef}
              type="file"
              accept=".png,.json,image/png,application/json"
              className="hidden"
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) void handleImportCard(f);
                e.target.value = '';
              }}
            />
          </div>
        )}

        {error && (
          <p className="text-xs" style={{ color: 'var(--sw-error)' }}>
            {error}
          </p>
        )}
      </div>
    </div>
  );
}
