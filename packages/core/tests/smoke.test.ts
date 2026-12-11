import { describe, expect, it } from 'vitest';
import { CORE_VERSION, EngineModeSchema, ThemePaletteIdSchema } from '@storyweave/core';

describe('@storyweave/core 基础契约', () => {
  it('导出有效版本号与双轨引擎模式枚举', () => {
    expect(CORE_VERSION).toMatch(/^\d+\.\d+\.\d+$/);
    expect(EngineModeSchema.parse('quick')).toBe('quick');
    expect(EngineModeSchema.parse('narrative')).toBe('narrative');
    expect(() => EngineModeSchema.parse('invalid')).toThrow();
  });

  it('包含全部 6 套主题色板标识', () => {
    expect(ThemePaletteIdSchema.options).toEqual([
      'mono',
      'teal',
      'sky',
      'gold',
      'magenta',
      'midnight',
    ]);
  });
});
