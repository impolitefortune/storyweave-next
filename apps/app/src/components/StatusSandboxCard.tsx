import type { SandboxStatusPayload, UiTemplate } from '@storyweave/core';
import { ChevronDown, ChevronUp, ShieldCheck, Sparkles } from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useThemeStore } from '../stores/themeStore';
import { buildStatusSandboxSrcDoc, buildThemeCssVarMap } from './sandboxDocBuilder';

interface StatusSandboxCardProps {
  readonly template: UiTemplate;
  readonly payload: SandboxStatusPayload;
  readonly defaultCollapsed?: boolean;
  readonly onHeightChange?: () => void;
}

const MIN_IFRAME_HEIGHT = 64;
const MAX_IFRAME_HEIGHT = 560;

/**
 * 强隔离动态 UI 状态栏沙箱卡片：
 * - `sandbox="allow-scripts"`（严禁 allow-same-origin / allow-top-navigation / allow-forms）
 * - 宿主仅通过 `postMessage` 单向推送只读状态与 `--sw-*` 主题变量
 * - 高度经由带 `nonce` 校验的 ResizeObserver 自动贴合内容
 */
export function StatusSandboxCard({
  template,
  payload,
  defaultCollapsed = false,
  onHeightChange,
}: StatusSandboxCardProps) {
  const paletteId = useThemeStore((s) => s.paletteId);
  const dark = useThemeStore((s) => s.dark);

  const iframeRef = useRef<HTMLIFrameElement>(null);
  const nonceRef = useRef<string>(
    `sw_${Math.random().toString(36).slice(2, 10)}_${Date.now().toString(36)}`,
  );

  const [collapsed, setCollapsed] = useState(defaultCollapsed);
  const [height, setHeight] = useState(116);

  const themeCssVars = useMemo(() => buildThemeCssVarMap(paletteId, dark), [paletteId, dark]);

  // 仅当模板代码改变时重建 srcdoc；状态数据与主题变化通过 postMessage 热更新
  const initialVarsRef = useRef(themeCssVars);
  const initialDarkRef = useRef(dark);
  const srcDoc = useMemo(
    () =>
      buildStatusSandboxSrcDoc({
        html: template.html,
        css: template.css,
        js: template.js,
        themeCssVars: initialVarsRef.current,
        dark: initialDarkRef.current,
        nonce: nonceRef.current,
      }),
    [template.html, template.css, template.js],
  );

  const pushStateToIframe = useCallback(() => {
    const win = iframeRef.current?.contentWindow;
    if (!win) return;
    win.postMessage(
      {
        type: 'sw:state',
        nonce: nonceRef.current,
        payload,
        themeCssVars,
        dark,
      },
      '*',
    );
  }, [payload, themeCssVars, dark]);

  // 监听来自该沙箱实例的 ready / resize 消息
  useEffect(() => {
    const handleMessage = (event: MessageEvent) => {
      const iframeWin = iframeRef.current?.contentWindow;
      if (!iframeWin || event.source !== iframeWin) return;
      const data = event.data as Record<string, unknown> | null;
      if (!data || data['nonce'] !== nonceRef.current) return;

      if (data['type'] === 'sw:ready') {
        pushStateToIframe();
        return;
      }

      if (data['type'] === 'sw:resize' && typeof data['height'] === 'number') {
        const clamped = Math.max(
          MIN_IFRAME_HEIGHT,
          Math.min(MAX_IFRAME_HEIGHT, Math.ceil(data['height']) + 4),
        );
        setHeight((prev) => {
          if (Math.abs(prev - clamped) >= 2) {
            onHeightChange?.();
            return clamped;
          }
          return prev;
        });
      }
    };

    window.addEventListener('message', handleMessage);
    return () => window.removeEventListener('message', handleMessage);
  }, [pushStateToIframe, onHeightChange]);

  // 当状态快照或主题切换时，直接通过 postMessage 热刷新沙箱
  useEffect(() => {
    if (!collapsed) {
      pushStateToIframe();
    }
  }, [collapsed, pushStateToIframe]);

  const isRuleSource = payload.source === 'rule_engine';

  return (
    <div
      className="mt-1.5 w-full max-w-[92%] overflow-hidden rounded-xl sm:max-w-[85%]"
      style={{
        backgroundColor: 'var(--sw-surface)',
        border: 'var(--sw-border-width) solid var(--sw-outline-variant)',
      }}
      data-testid="status-sandbox-card"
      data-status-source={payload.source}
    >
      <div
        className="flex items-center justify-between px-2.5 py-1.5 text-[11px]"
        style={{
          backgroundColor: 'var(--sw-surface-low)',
          borderBottom: collapsed ? 'none' : '1px solid var(--sw-outline-variant)',
        }}
      >
        <div className="flex min-w-0 items-center gap-1.5">
          {isRuleSource ? (
            <ShieldCheck className="h-3.5 w-3.5 shrink-0" style={{ color: 'var(--sw-primary)' }} />
          ) : (
            <Sparkles className="h-3.5 w-3.5 shrink-0" style={{ color: 'var(--sw-primary)' }} />
          )}
          <span className="truncate font-medium">{template.name}</span>
          <span
            className="shrink-0 rounded-full px-1.5 py-0.5 text-[10px]"
            style={{
              backgroundColor: 'var(--sw-primary-container)',
              color: 'var(--sw-on-primary-container)',
            }}
          >
            {isRuleSource ? '规则真源' : '轻聊提取'}
            {payload.turn > 0 ? ` · T${payload.turn}` : ''}
          </span>
        </div>
        <button
          type="button"
          aria-label={collapsed ? '展开状态栏' : '折叠状态栏'}
          onClick={() => {
            setCollapsed((v) => !v);
            onHeightChange?.();
          }}
          className="rounded p-0.5 hover:opacity-80"
          style={{ color: 'var(--sw-text-muted)' }}
        >
          {collapsed ? (
            <ChevronDown className="h-3.5 w-3.5" />
          ) : (
            <ChevronUp className="h-3.5 w-3.5" />
          )}
        </button>
      </div>

      {!collapsed && (
        <iframe
          ref={iframeRef}
          title={`状态栏：${template.name}`}
          sandbox="allow-scripts"
          referrerPolicy="no-referrer"
          scrolling="no"
          srcDoc={srcDoc}
          onLoad={pushStateToIframe}
          className="block w-full border-0 bg-transparent transition-[height] duration-150"
          style={{ height: `${height}px` }}
          data-testid="status-sandbox-iframe"
        />
      )}
    </div>
  );
}
