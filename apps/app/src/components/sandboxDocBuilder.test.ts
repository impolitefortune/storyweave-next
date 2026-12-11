import { describe, expect, it } from 'vitest';
import { buildStatusSandboxSrcDoc, buildThemeCssVarMap } from './sandboxDocBuilder';

describe('sandboxDocBuilder', () => {
  it('生成带严格 CSP、完整宿主主题变量与防闭合转义的 srcdoc', () => {
    const vars = buildThemeCssVarMap('teal', true);
    expect(vars['--sw-primary']).toBeTruthy();
    expect(Object.keys(vars)).toHaveLength(18);

    const doc = buildStatusSandboxSrcDoc({
      html: '<div id="box">ok</div>',
      css: '.a { color: red; } </style><script>alert(1)</script>',
      js: 'const s = "</script>"; window.onStoryWeaveState = () => {};',
      themeCssVars: vars,
      dark: true,
      nonce: 'nonce_test_123',
    });

    expect(doc).toContain('Content-Security-Policy');
    expect(doc).toContain("default-src 'none'");
    expect(doc).toContain('<\\/style');
    expect(doc).toContain('<\\/script');
    expect(doc).toContain('nonce_test_123');
    expect(doc).toContain('--sw-primary:');
  });
});
