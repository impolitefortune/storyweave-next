import type { ThemePaletteId } from '@storyweave/core';
import { resolveThemeTokens } from '../theme/palettes';

/** 将宿主主题调色板解析为可供沙箱 iframe 同步的 18 个 CSS 变量映射 */
export function buildThemeCssVarMap(
  paletteId: ThemePaletteId,
  dark: boolean,
): Record<string, string> {
  const tokens = resolveThemeTokens(paletteId, dark);
  return {
    '--sw-bg': tokens.bg,
    '--sw-surface': tokens.surface,
    '--sw-surface-low': tokens.surfaceLow,
    '--sw-surface-high': tokens.surfaceHigh,
    '--sw-surface-variant': tokens.surfaceVariant,
    '--sw-primary': tokens.primary,
    '--sw-on-primary': tokens.onPrimary,
    '--sw-primary-container': tokens.primaryContainer,
    '--sw-on-primary-container': tokens.onPrimaryContainer,
    '--sw-text': tokens.text,
    '--sw-text-muted': tokens.textMuted,
    '--sw-outline': tokens.outline,
    '--sw-outline-variant': tokens.outlineVariant,
    '--sw-error': tokens.error,
    '--sw-card-radius': `${tokens.cardRadius}px`,
    '--sw-control-radius': `${tokens.controlRadius}px`,
    '--sw-border-width': `${tokens.borderWidthPx}px`,
    '--sw-font-scale': String(tokens.fontScale),
  };
}

/** 防止模板 CSS/JS 内包含闭合标签逃逸容器 */
function escapeStyleContent(css: string): string {
  return css.replace(/<\/style/gi, '<\\/style');
}

function escapeScriptContent(js: string): string {
  return js.replace(/<\/script/gi, '<\\/script');
}

export interface BuildSandboxDocInput {
  readonly html: string;
  readonly css: string;
  readonly js: string;
  readonly themeCssVars: Readonly<Record<string, string>>;
  readonly dark: boolean;
  readonly nonce: string;
}

/**
 * 构造强隔离沙箱 iframe `srcdoc`：
 * - 配合 `sandbox="allow-scripts"`（禁止 allow-same-origin / allow-top-navigation / allow-forms）
 * - 内置严格 CSP：阻断一切外部网络请求、外链图片与外链脚本
 * - 通过只读冻结状态 + `postMessage` 双向 nonce 握手驱动渲染与高度自适应
 */
export function buildStatusSandboxSrcDoc(input: BuildSandboxDocInput): string {
  const cssVarLines = Object.entries(input.themeCssVars)
    .map(([k, v]) => `  ${k}: ${v};`)
    .join('\n');

  const safeCss = escapeStyleContent(input.css);
  const safeJs = escapeScriptContent(input.js);
  const nonceLiteral = JSON.stringify(input.nonce);
  const themeAttr = input.dark ? 'dark' : 'light';

  return `<!DOCTYPE html>
<html lang="zh-CN" data-theme="${themeAttr}">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width,initial-scale=1" />
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; img-src data: blob:;" />
<style>
:root {
${cssVarLines}
}
html, body {
  margin: 0;
  padding: 0;
  background: transparent;
  overflow: hidden;
}
</style>
<style>
${safeCss}
</style>
</head>
<body>
${input.html}
<script>
(function () {
  var NONCE = ${nonceLiteral};
  var lastState = null;

  function deepFreeze(obj) {
    if (!obj || typeof obj !== 'object') return obj;
    try { Object.freeze(obj); } catch (_) {}
    var keys = Object.keys(obj);
    for (var i = 0; i < keys.length; i++) {
      var val = obj[keys[i]];
      if (val && typeof val === 'object' && !Object.isFrozen(val)) {
        deepFreeze(val);
      }
    }
    return obj;
  }

  function postHeight() {
    try {
      var h = Math.ceil(Math.max(document.body.scrollHeight || 0, document.documentElement.scrollHeight || 0));
      window.parent.postMessage({ type: 'sw:resize', nonce: NONCE, height: h }, '*');
    } catch (_) {}
  }

  function applyTheme(vars, dark) {
    if (typeof dark === 'boolean') {
      document.documentElement.setAttribute('data-theme', dark ? 'dark' : 'light');
    }
    if (vars && typeof vars === 'object') {
      var root = document.documentElement.style;
      var entries = Object.entries(vars);
      for (var i = 0; i < entries.length; i++) {
        root.setProperty(entries[i][0], String(entries[i][1]));
      }
    }
  }

  function dispatchState(state) {
    var frozen = deepFreeze(state);
    lastState = frozen;
    try {
      if (typeof window.onStoryWeaveState === 'function') {
        window.onStoryWeaveState(frozen);
      }
    } catch (err) {
      var errEl = document.getElementById('__sw_sandbox_err');
      if (!errEl) {
        errEl = document.createElement('div');
        errEl.id = '__sw_sandbox_err';
        errEl.style.cssText = 'margin-top:6px;padding:6px 8px;border-radius:6px;font-size:11px;color:#f87171;background:rgba(239,68,68,.12);';
        document.body.appendChild(errEl);
      }
      errEl.textContent = '模板脚本异常：' + (err && err.message ? err.message : String(err));
    }
    try {
      window.dispatchEvent(new CustomEvent('storyweave:state', { detail: frozen }));
    } catch (_) {}
    requestAnimationFrame(postHeight);
  }

  window.addEventListener('message', function (ev) {
    var data = ev && ev.data;
    if (!data || data.nonce !== NONCE || data.type !== 'sw:state') return;
    applyTheme(data.themeCssVars, data.dark);
    if (data.payload) {
      dispatchState(data.payload);
    }
  });

  if (typeof ResizeObserver !== 'undefined') {
    var ro = new ResizeObserver(function () { postHeight(); });
    ro.observe(document.body);
  }

  window.__swBridgeReady = function () {
    if (lastState && typeof window.onStoryWeaveState === 'function') {
      dispatchState(lastState);
    }
    window.parent.postMessage({ type: 'sw:ready', nonce: NONCE }, '*');
    postHeight();
  };
})();
</script>
<script>
try {
${safeJs}
} catch (e) {
  console.warn('[sw-sandbox]', e);
}
if (typeof window.__swBridgeReady === 'function') {
  window.__swBridgeReady();
}
</script>
</body>
</html>`;
}
