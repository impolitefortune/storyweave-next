import {
  createStudioStarterAsset,
  LlmAbortedError,
  parseStudioDraft,
  serializeStudioAssetForEditor,
  STUDIO_ASSET_KINDS,
  STUDIO_ASSET_META,
  type StudioAssetKind,
  type StudioChatMessage,
  type StudioMaterializedAsset,
} from '@storyweave/core';
import { Download, Play, Sparkles, Wand2 } from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { createEntityId } from '../../services/runtime';
import { executeStudioGeneration, importStudioAssetAtomic } from '../../services/studioService';
import { useAppDataStore } from '../../stores/appDataStore';
import { useChatStore } from '../../stores/chatStore';
import { useNarrativeAssetStore } from '../../stores/narrativeAssetStore';
import { StudioChatPanel } from './StudioChatPanel';
import { StudioPreviewPanel } from './StudioPreviewPanel';

interface KindWorkspaceState {
  readonly messages: readonly StudioChatMessage[];
  readonly asset: StudioMaterializedAsset | null;
  readonly editorJson: string;
  readonly warnings: readonly string[];
  readonly error: string | null;
  readonly jsonError: string | null;
}

const EMPTY_WORKSPACE: KindWorkspaceState = {
  messages: [],
  asset: null,
  editorJson: '',
  warnings: [],
  error: null,
  jsonError: null,
};

function createInitialWorkspaces(): Record<StudioAssetKind, KindWorkspaceState> {
  return {
    character: { ...EMPTY_WORKSPACE },
    worldbook: { ...EMPTY_WORKSPACE },
    rule_pack: { ...EMPTY_WORKSPACE },
    ui_template: { ...EMPTY_WORKSPACE },
  };
}

const ASSET_DEST_PATH: Record<StudioAssetKind, { readonly path: string; readonly label: string }> =
  {
    character: { path: '/characters', label: '角色卡库' },
    worldbook: { path: '/worldbook', label: '世界书' },
    rule_pack: { path: '/rules', label: '规则与种族' },
    ui_template: { path: '/templates', label: '状态栏模板' },
  };

export function StudioPage() {
  const navigate = useNavigate();
  const { providers, modelRoutes, characters, personas, presets, hydrate } = useAppDataStore();
  const { rulePacks, uiTemplates, hydrateAssets } = useNarrativeAssetStore();
  const loadSession = useChatStore((s) => s.loadSession);

  const [activeKind, setActiveKind] = useState<StudioAssetKind>('character');
  const [workspaces, setWorkspaces] =
    useState<Record<StudioAssetKind, KindWorkspaceState>>(createInitialWorkspaces);
  const [isGenerating, setIsGenerating] = useState(false);
  const [streamingText, setStreamingText] = useState('');
  const [importing, setImporting] = useState(false);
  const [notice, setNotice] = useState<{
    readonly text: string;
    readonly linkTo?: string;
    readonly linkLabel?: string;
  } | null>(null);

  const abortRef = useRef<AbortController | null>(null);
  const current = workspaces[activeKind];

  useEffect(() => {
    return () => {
      abortRef.current?.abort();
    };
  }, []);

  const enabledProviders = useMemo(() => providers.filter((p) => p.enabled), [providers]);
  const studioRouteHint = useMemo(() => {
    const dedicated = modelRoutes.find((r) => r.slot === 'studio');
    if (dedicated) return `专用工坊槽位：${dedicated.modelId}`;
    const main = modelRoutes.find((r) => r.slot === 'chat_slot_1');
    if (main) return `沿用主对话槽位：${main.modelId}`;
    if (enabledProviders[0]) return `默认服务商：${enabledProviders[0].defaultModel}`;
    return '未配置服务商（支持加载原创范本离线体验）';
  }, [modelRoutes, enabledProviders]);

  const updateCurrent = useCallback(
    (
      updater: (prev: KindWorkspaceState) => KindWorkspaceState,
      kind: StudioAssetKind = activeKind,
    ) => {
      setWorkspaces((all) => ({ ...all, [kind]: updater(all[kind]) }));
    },
    [activeKind],
  );

  const handleLoadStarter = useCallback(() => {
    const starter = createStudioStarterAsset(activeKind, { idFactory: createEntityId });
    const json = serializeStudioAssetForEditor(starter);
    const meta = STUDIO_ASSET_META[activeKind];
    setNotice(null);
    updateCurrent((prev) => ({
      ...prev,
      asset: starter,
      editorJson: json,
      warnings: [],
      error: null,
      jsonError: null,
      messages: [
        ...prev.messages,
        {
          id: createEntityId('stmsg'),
          role: 'assistant',
          content: `已载入原创「${meta.label}」范本。你可以在右侧直接预览或微调 JSON，也可以在左侧继续提修改意见，或者直接「一键导入并开玩」。`,
          createdAt: Date.now(),
        },
      ],
    }));
  }, [activeKind, updateCurrent]);

  const handleSend = useCallback(
    async (userInput: string) => {
      if (isGenerating) return;
      const targetKind = activeKind;
      const snapshot = workspaces[targetKind];
      const userMsg: StudioChatMessage = {
        id: createEntityId('stmsg'),
        role: 'user',
        content: userInput,
        createdAt: Date.now(),
      };

      updateCurrent(
        (prev) => ({ ...prev, messages: [...prev.messages, userMsg], error: null }),
        targetKind,
      );
      setNotice(null);
      setIsGenerating(true);
      setStreamingText('');

      const controller = new AbortController();
      abortRef.current = controller;

      try {
        const res = await executeStudioGeneration({
          kind: targetKind,
          history: snapshot.messages,
          userInput,
          currentAssetJson: snapshot.editorJson || null,
          providers,
          routes: modelRoutes,
          signal: controller.signal,
          onDelta: (delta) => {
            if (delta.text) setStreamingText((prev) => prev + delta.text);
          },
        });

        await hydrate();

        if (res.parsed.ok) {
          const parsedOk = res.parsed;
          updateCurrent(
            (prev) => ({
              ...prev,
              asset: parsedOk.asset,
              editorJson: parsedOk.rawJson,
              warnings: parsedOk.warnings,
              error: null,
              jsonError: null,
              messages: [
                ...prev.messages,
                {
                  id: createEntityId('stmsg'),
                  role: 'assistant',
                  content: parsedOk.reply,
                  createdAt: Date.now(),
                },
              ],
            }),
            targetKind,
          );
        } else {
          const parsedError = res.parsed.error;
          updateCurrent(
            (prev) => ({
              ...prev,
              error: `模型已完成响应（消耗已记入统计），但结构化校验未通过：${parsedError}`,
              messages: [
                ...prev.messages,
                {
                  id: createEntityId('stmsg'),
                  role: 'assistant',
                  content: res.llmResult.text.slice(0, 600) || '（模型返回空文本）',
                  createdAt: Date.now(),
                },
              ],
            }),
            targetKind,
          );
        }
      } catch (err) {
        if (err instanceof LlmAbortedError) {
          updateCurrent((prev) => ({ ...prev, error: '已手动停止本轮生成。' }), targetKind);
        } else {
          updateCurrent(
            (prev) => ({
              ...prev,
              error: err instanceof Error ? err.message : String(err),
            }),
            targetKind,
          );
        }
      } finally {
        if (abortRef.current === controller) abortRef.current = null;
        setIsGenerating(false);
        setStreamingText('');
      }
    },
    [activeKind, hydrate, isGenerating, modelRoutes, providers, updateCurrent, workspaces],
  );

  const handleApplyJson = useCallback(() => {
    const parsed = parseStudioDraft(activeKind, current.editorJson, { idFactory: createEntityId });
    if (!parsed.ok) {
      updateCurrent((prev) => ({ ...prev, jsonError: parsed.error }));
      return;
    }
    updateCurrent((prev) => ({
      ...prev,
      asset: parsed.asset,
      editorJson: parsed.rawJson,
      warnings: parsed.warnings,
      jsonError: null,
      error: null,
    }));
    setNotice({ text: 'JSON 校验通过，右侧预览已同步更新。' });
  }, [activeKind, current.editorJson, updateCurrent]);

  const handleImport = useCallback(
    async (openChat: boolean) => {
      if (!current.asset || importing) return;
      setImporting(true);
      setNotice(null);
      try {
        const result = await importStudioAssetAtomic(
          current.asset,
          { characters, personas, presets, rulePacks, uiTemplates },
          { openChat },
        );
        await Promise.all([hydrate(), hydrateAssets()]);
        if (openChat && result.sessionId) {
          await loadSession(result.sessionId);
          navigate('/');
          return;
        }
        const dest = ASSET_DEST_PATH[result.kind];
        setNotice({
          text: `已将「${result.importedName}」原子写入${dest.label}。`,
          linkTo: dest.path,
          linkLabel: `前往${dest.label}查看`,
        });
      } catch (err) {
        updateCurrent((prev) => ({
          ...prev,
          error: `导入失败（已自动回滚）：${err instanceof Error ? err.message : String(err)}`,
        }));
      } finally {
        setImporting(false);
      }
    },
    [
      characters,
      current.asset,
      hydrate,
      hydrateAssets,
      importing,
      loadSession,
      navigate,
      personas,
      presets,
      rulePacks,
      uiTemplates,
      updateCurrent,
    ],
  );

  return (
    <div className="flex flex-1 flex-col gap-4 pb-8" data-testid="studio-page">
      <section className="sw-card space-y-3 p-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="flex items-start gap-2.5">
            <Wand2 className="mt-0.5 h-5 w-5 shrink-0" style={{ color: 'var(--sw-primary)' }} />
            <div>
              <h1 className="text-base font-semibold">AI 创作工坊</h1>
              <p className="text-xs" style={{ color: 'var(--sw-text-muted)' }}>
                对话式辅助创作角色卡、世界书、跑团规则包与沙箱状态栏，实时预览并一键导入开玩。
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <Link
              to="/settings"
              className="sw-control px-2.5 py-1.5 text-[11px]"
              style={{
                backgroundColor: 'var(--sw-surface)',
                color: 'var(--sw-text-muted)',
                border: 'var(--sw-border-width) solid var(--sw-outline-variant)',
              }}
            >
              {studioRouteHint}
            </Link>
            <button
              type="button"
              data-testid="studio-load-starter-btn"
              onClick={handleLoadStarter}
              className="sw-control flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium"
              style={{
                backgroundColor: 'var(--sw-surface)',
                border: 'var(--sw-border-width) solid var(--sw-outline-variant)',
              }}
            >
              <Sparkles className="h-3.5 w-3.5" style={{ color: 'var(--sw-primary)' }} />
              加载原创范本
            </button>
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap gap-1.5" role="tablist" aria-label="工坊创作类型">
            {STUDIO_ASSET_KINDS.map((kind) => {
              const selected = kind === activeKind;
              const hasDraft = workspaces[kind].asset !== null;
              return (
                <button
                  key={kind}
                  type="button"
                  role="tab"
                  aria-selected={selected}
                  data-testid={`studio-kind-${kind}`}
                  disabled={isGenerating}
                  onClick={() => {
                    setActiveKind(kind);
                    setNotice(null);
                  }}
                  className="sw-control flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium transition-opacity disabled:opacity-50"
                  style={
                    selected
                      ? { backgroundColor: 'var(--sw-primary)', color: 'var(--sw-on-primary)' }
                      : {
                          backgroundColor: 'var(--sw-surface)',
                          border: 'var(--sw-border-width) solid var(--sw-outline-variant)',
                        }
                  }
                >
                  <span>{STUDIO_ASSET_META[kind].label}</span>
                  {hasDraft && <span className="h-1.5 w-1.5 rounded-full bg-current opacity-80" />}
                </button>
              );
            })}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              data-testid="studio-import-only-btn"
              disabled={!current.asset || importing || isGenerating}
              onClick={() => void handleImport(false)}
              className="sw-control flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium disabled:opacity-45"
              style={{
                backgroundColor: 'var(--sw-surface)',
                border: 'var(--sw-border-width) solid var(--sw-outline-variant)',
              }}
            >
              <Download className="h-3.5 w-3.5" />
              仅导入资产库
            </button>
            <button
              type="button"
              data-testid="studio-import-play-btn"
              disabled={!current.asset || importing || isGenerating}
              onClick={() => void handleImport(true)}
              className="sw-control flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium disabled:opacity-45"
              style={{ backgroundColor: 'var(--sw-primary)', color: 'var(--sw-on-primary)' }}
            >
              <Play className="h-3.5 w-3.5" />
              一键导入并开玩
            </button>
          </div>
        </div>

        {notice && (
          <div
            data-testid="studio-notice"
            className="sw-control flex flex-wrap items-center justify-between gap-2 px-3 py-2 text-xs"
            style={{
              backgroundColor: 'var(--sw-primary-container)',
              color: 'var(--sw-on-primary-container)',
            }}
          >
            <span>{notice.text}</span>
            {notice.linkTo && notice.linkLabel && (
              <Link to={notice.linkTo} className="font-semibold underline">
                {notice.linkLabel}
              </Link>
            )}
          </div>
        )}
      </section>

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.15fr)]">
        <StudioChatPanel
          kind={activeKind}
          messages={current.messages}
          streamingText={streamingText}
          isGenerating={isGenerating}
          hasProvider={enabledProviders.length > 0}
          error={current.error}
          onSend={(prompt) => void handleSend(prompt)}
          onStop={() => abortRef.current?.abort()}
          onReset={() => updateCurrent(() => ({ ...EMPTY_WORKSPACE }))}
          onLoadStarter={handleLoadStarter}
        />

        <StudioPreviewPanel
          kind={activeKind}
          asset={current.asset}
          editorJson={current.editorJson}
          warnings={current.warnings}
          jsonError={current.jsonError}
          onEditorJsonChange={(next) =>
            updateCurrent((prev) => ({ ...prev, editorJson: next, jsonError: null }))
          }
          onApplyJson={handleApplyJson}
        />
      </div>
    </div>
  );
}
