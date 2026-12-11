import { describe, expect, it } from 'vitest';
import { detectPlatform, getPlatformCapabilities } from '@storyweave/platform';

describe('@storyweave/platform 平台探测', () => {
  it('默认探测为 web 平台且不宣称具备原生能力', () => {
    expect(detectPlatform({})).toBe('web');
    expect(getPlatformCapabilities('web')).toEqual({
      kind: 'web',
      nativeHttp: false,
      nativeSecretStore: false,
      nativeSqlite: false,
    });
  });

  it('可正确识别 Capacitor Android/iOS 与 Tauri 桌面宿主', () => {
    expect(detectPlatform({ __TAURI_INTERNALS__: {} })).toBe('desktop');
    expect(
      detectPlatform({
        Capacitor: { isNativePlatform: () => true, getPlatform: () => 'android' },
      }),
    ).toBe('android');
    expect(
      detectPlatform({
        Capacitor: { isNativePlatform: () => true, getPlatform: () => 'ios' },
      }),
    ).toBe('ios');
    expect(getPlatformCapabilities('android').nativeHttp).toBe(true);
  });
});
