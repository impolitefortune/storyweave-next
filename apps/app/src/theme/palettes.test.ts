import { describe, expect, it } from 'vitest';
import { blendHex, getPaletteById, resolveThemeTokens, THEME_PALETTES } from './palettes';

describe('主题调色板与混色 Token 计算', () => {
  it('正确线性混合两个 RGB Hex 色值并钳制异常比例', () => {
    expect(blendHex('#000000', '#FFFFFF', 0)).toBe('#000000');
    expect(blendHex('#000000', '#FFFFFF', 1)).toBe('#FFFFFF');
    expect(blendHex('#000000', '#FFFFFF', 0.5)).toBe('#808080');
    expect(blendHex('#102030', '#FFFFFF', -0.5)).toBe('#102030');
    expect(blendHex('#102030', '#FFFFFF', 1.8)).toBe('#FFFFFF');
  });

  it('未知调色板 ID 安全回退到默认黑白预设', () => {
    expect(getPaletteById('not-exists').id).toBe('mono');
    expect(getPaletteById(undefined).id).toBe('mono');
  });

  it('全部 6 套主题在亮暗模式下均生成合法 6 位 Hex 与合理骨架参数', () => {
    const hexPattern = /^#[0-9A-F]{6}$/;
    for (const p of THEME_PALETTES) {
      for (const dark of [false, true]) {
        const tokens = resolveThemeTokens(p.id, dark);
        expect(tokens.bg).toMatch(hexPattern);
        expect(tokens.surface).toMatch(hexPattern);
        expect(tokens.surfaceHigh).toMatch(hexPattern);
        expect(tokens.primary).toMatch(hexPattern);
        expect(tokens.outline).toMatch(hexPattern);
        expect(tokens.cardRadius).toBeGreaterThanOrEqual(8);
        expect(tokens.fontScale).toBeGreaterThan(0.8);
      }
    }
  });
});
