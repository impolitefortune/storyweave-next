import { STUDIO_ASSET_META, type StudioAssetKind, type StudioChatMessage } from '@storyweave/core';
import { RotateCcw, Send, Sparkles, Square } from 'lucide-react';
import { useState } from 'react';
import { Link } from 'react-router-dom';

interface StudioChatPanelProps {
  readonly kind: StudioAssetKind;
  readonly messages: readonly StudioChatMessage[];
  readonly streamingText: string;
  readonly isGenerating: boolean;
  readonly hasProvider: boolean;
  readonly error: string | null;
  readonly onSend: (prompt: string) => void;
  readonly onStop: () => void;
  readonly onReset: () => void;
  readonly onLoadStarter: () => void;
}

export function StudioChatPanel({
  kind,
  messages,
  streamingText,
  isGenerating,
  hasProvider,
  error,
  onSend,
  onStop,
  onReset,
  onLoadStarter,
}: StudioChatPanelProps) {
  const [input, setInput] = useState('');
  const meta = STUDIO_ASSET_META[kind];

  const handleSubmit = () => {
    const trimmed = input.trim();
    if (!trimmed || isGenerating) return;
    setInput('');
    onSend(trimmed);
  };

  return (
    <section
      className="sw-card flex min-h-[26rem] flex-col overflow-hidden"
      data-testid="studio-chat-panel"
    >
      <div
        className="flex items-center justify-between gap-2 px-4 py-3"
        style={{ borderBottom: 'var(--sw-border-width) solid var(--sw-outline-variant)' }}
      >
        <div className="min-w-0">
          <div className="flex items-center gap-1.5 text-sm font-semibold">
            <Sparkles className="h-4 w-4 shrink-0" style={{ color: 'var(--sw-primary)' }} />
            <span className="truncate">对话式打磨 · {meta.label}</span>
          </div>
          <p className="mt-0.5 text-[11px]" style={{ color: 'var(--sw-text-muted)' }}>
            {meta.description}
          </p>
        </div>
        {messages.length > 0 && (
          <button
            type="button"
            disabled={isGenerating}
            onClick={onReset}
            title="清空本类对话与草案"
            className="sw-control flex shrink-0 items-center gap-1 px-2.5 py-1.5 text-xs disabled:opacity-50"
            style={{ backgroundColor: 'var(--sw-surface)' }}
          >
            <RotateCcw className="h-3.5 w-3.5" />
            重置
          </button>
        )}
      </div>

      {!hasProvider && (
        <div
          className="mx-3 mt-3 rounded-xl px-3 py-2 text-xs"
          style={{
            backgroundColor: 'var(--sw-surface)',
            border: 'var(--sw-border-width) solid var(--sw-outline-variant)',
          }}
        >
          当前尚未配置可用模型服务商。可前往{' '}
          <Link to="/settings" className="underline" style={{ color: 'var(--sw-primary)' }}>
            系统设置
          </Link>{' '}
          配置 API，或先点击下方「加载原创范本」离线体验预览、JSON 微调与一键开玩。
        </div>
      )}

      <div className="flex-1 space-y-2.5 overflow-y-auto p-3.5">
        {messages.length === 0 && !isGenerating ? (
          <div className="space-y-3 py-2">
            <p className="text-xs" style={{ color: 'var(--sw-text-muted)' }}>
              直接描述你想要的{meta.label}，或点击下方灵感模板开始多轮打磨：
            </p>
            <div className="flex flex-col gap-2">
              {meta.quickPrompts.map((prompt) => (
                <button
                  key={prompt}
                  type="button"
                  onClick={() => setInput(prompt)}
                  className="sw-control px-3 py-2 text-left text-xs transition-opacity hover:opacity-85"
                  style={{
                    backgroundColor: 'var(--sw-surface)',
                    border: 'var(--sw-border-width) solid var(--sw-outline-variant)',
                  }}
                >
                  “{prompt}”
                </button>
              ))}
            </div>
            <div className="pt-1">
              <button
                type="button"
                data-testid="studio-load-starter-inline"
                onClick={onLoadStarter}
                className="sw-control px-3 py-1.5 text-xs font-medium"
                style={{
                  backgroundColor: 'var(--sw-primary-container)',
                  color: 'var(--sw-on-primary-container)',
                }}
              >
                加载原创「{meta.label}」范本快速体验
              </button>
            </div>
          </div>
        ) : (
          <>
            {messages.map((msg) => {
              const isUser = msg.role === 'user';
              return (
                <div key={msg.id} className={`flex ${isUser ? 'justify-end' : 'justify-start'}`}>
                  <div
                    className="max-w-[90%] rounded-2xl px-3.5 py-2.5 text-xs leading-relaxed whitespace-pre-wrap"
                    style={
                      isUser
                        ? {
                            backgroundColor: 'var(--sw-primary)',
                            color: 'var(--sw-on-primary)',
                          }
                        : {
                            backgroundColor: 'var(--sw-surface)',
                            border: 'var(--sw-border-width) solid var(--sw-outline-variant)',
                          }
                    }
                  >
                    {msg.content}
                  </div>
                </div>
              );
            })}

            {isGenerating && (
              <div className="flex justify-start">
                <div
                  className="max-w-[92%] rounded-2xl px-3.5 py-2.5 text-xs leading-relaxed"
                  style={{
                    backgroundColor: 'var(--sw-surface)',
                    border: 'var(--sw-border-width) solid var(--sw-outline-variant)',
                  }}
                >
                  <div
                    className="mb-1 text-[11px] font-medium"
                    style={{ color: 'var(--sw-primary)' }}
                  >
                    正在生成结构化{meta.label}草案…
                  </div>
                  {streamingText ? (
                    <pre className="max-h-36 overflow-auto font-mono text-[11px] whitespace-pre-wrap opacity-85">
                      {streamingText.slice(-800)}
                    </pre>
                  ) : (
                    <span style={{ color: 'var(--sw-text-muted)' }}>等待模型首包返回…</span>
                  )}
                </div>
              </div>
            )}
          </>
        )}

        {error && (
          <div
            className="rounded-xl px-3 py-2 text-xs whitespace-pre-wrap"
            style={{
              backgroundColor: 'color-mix(in srgb, var(--sw-error) 12%, var(--sw-surface))',
              color: 'var(--sw-error)',
            }}
          >
            {error}
          </div>
        )}
      </div>

      <div
        className="space-y-2 p-3"
        style={{
          backgroundColor: 'var(--sw-surface-low)',
          borderTop: 'var(--sw-border-width) solid var(--sw-outline-variant)',
        }}
      >
        <textarea
          aria-label={`输入${meta.label}创作或修改需求`}
          rows={3}
          value={input}
          onChange={(e) => setInput(e.target.value)}
          onKeyDown={(e) => {
            if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
              e.preventDefault();
              handleSubmit();
            }
          }}
          placeholder={`描述你想生成的${meta.label}，或对右侧已有草案提修改要求（Ctrl+Enter 发送）…`}
          className="sw-control w-full resize-none px-3 py-2 text-xs outline-none"
          style={{
            backgroundColor: 'var(--sw-surface)',
            border: 'var(--sw-border-width) solid var(--sw-outline-variant)',
          }}
        />
        <div className="flex items-center justify-between gap-2">
          <span className="text-[11px]" style={{ color: 'var(--sw-text-muted)' }}>
            支持多轮迭代微调，消耗计入 studio 维度
          </span>
          {isGenerating ? (
            <button
              type="button"
              onClick={onStop}
              data-testid="studio-stop-btn"
              className="sw-control flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium"
              style={{ backgroundColor: 'var(--sw-error)', color: '#fff' }}
            >
              <Square className="h-3.5 w-3.5" />
              停止生成
            </button>
          ) : (
            <button
              type="button"
              disabled={!input.trim() || !hasProvider}
              onClick={handleSubmit}
              data-testid="studio-send-btn"
              className="sw-control flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium disabled:opacity-45"
              style={{ backgroundColor: 'var(--sw-primary)', color: 'var(--sw-on-primary)' }}
            >
              <Send className="h-3.5 w-3.5" />
              生成 / 精修
            </button>
          )}
        </div>
      </div>
    </section>
  );
}
