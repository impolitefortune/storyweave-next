import { Eye, Menu, Minimize2, Moon, SlidersHorizontal, Sparkles, Sun, X } from 'lucide-react';
import { useEffect, useState, type ReactNode } from 'react';
import { NavLink, useLocation } from 'react-router-dom';
import { NAV_GROUP_LABELS, NAV_ITEMS, type NavGroup } from '../routes/navigation';
import { useChatStore } from '../stores/chatStore';
import { useThemeStore } from '../stores/themeStore';
import { THEME_PALETTES } from '../theme/palettes';

const GROUPS: readonly NavGroup[] = ['core', 'narrative', 'advanced'];

interface AppShellProps {
  readonly children: ReactNode;
}

export function AppShell({ children }: AppShellProps) {
  const [drawerOpen, setDrawerOpen] = useState(false);
  const location = useLocation();
  const { dark, paletteId, toggleDark, setPalette } = useThemeStore();
  const { immersiveMode, setImmersiveMode, setQuickPanelOpen, setInspectorOpen, activeSessionId } =
    useChatStore();

  const isChatRoute = location.pathname === '/';
  const isWideWorkspace =
    location.pathname === '/templates' ||
    location.pathname === '/studio' ||
    location.pathname === '/analytics' ||
    location.pathname === '/memory' ||
    location.pathname === '/tools' ||
    location.pathname === '/rules' ||
    location.pathname.startsWith('/rules/');
  const currentNav =
    NAV_ITEMS.find((item) =>
      item.path === '/'
        ? location.pathname === '/'
        : location.pathname === item.path || location.pathname.startsWith(`${item.path}/`),
    ) ?? NAV_ITEMS[0]!;

  useEffect(() => {
    setDrawerOpen(false);
  }, [location.pathname]);

  useEffect(() => {
    if (!drawerOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setDrawerOpen(false);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [drawerOpen]);

  // 聊天路由使用 h-dvh 锁定视口高度，配合 interactive-widget=resizes-content 保障软键盘弹出时不顶飞顶栏
  const shellHeightClass = isChatRoute ? 'h-dvh overflow-hidden' : 'min-h-dvh';

  return (
    <div
      className={`flex flex-col ${shellHeightClass}`}
      style={{ backgroundColor: 'var(--sw-bg)' }}
    >
      {!(isChatRoute && immersiveMode) ? (
        <header
          className="sticky top-0 z-20 flex h-14 shrink-0 items-center justify-between px-3 backdrop-blur-md"
          style={{
            backgroundColor: 'color-mix(in srgb, var(--sw-surface) 88%, transparent)',
            borderBottom: 'var(--sw-border-width) solid var(--sw-outline-variant)',
          }}
        >
          <div className="flex items-center gap-2.5">
            <button
              type="button"
              aria-label="打开应用导航"
              onClick={() => setDrawerOpen(true)}
              className="sw-control flex h-9 w-9 items-center justify-center transition-opacity hover:opacity-80"
              style={{
                backgroundColor: 'var(--sw-surface-high)',
                border: 'var(--sw-border-width) solid var(--sw-outline-variant)',
              }}
            >
              <Menu className="h-4 w-4" />
            </button>
            <span className="text-sm font-semibold tracking-tight">{currentNav.label}</span>
          </div>

          <div className="flex items-center gap-1.5">
            {isChatRoute && activeSessionId && (
              <>
                <button
                  type="button"
                  aria-label="打开上下文查看器"
                  title="上下文查看器"
                  onClick={() => setInspectorOpen(true)}
                  className="sw-control flex h-9 w-9 items-center justify-center transition-opacity hover:opacity-80"
                  style={{
                    backgroundColor: 'var(--sw-surface-high)',
                    border: 'var(--sw-border-width) solid var(--sw-outline-variant)',
                  }}
                >
                  <Eye className="h-4 w-4" />
                </button>
                <button
                  type="button"
                  aria-label="打开快捷参数面板"
                  title="快捷参数面板"
                  onClick={() => setQuickPanelOpen(true)}
                  className="sw-control flex h-9 w-9 items-center justify-center transition-opacity hover:opacity-80"
                  style={{
                    backgroundColor: 'var(--sw-surface-high)',
                    border: 'var(--sw-border-width) solid var(--sw-outline-variant)',
                  }}
                >
                  <SlidersHorizontal className="h-4 w-4" />
                </button>
              </>
            )}
            <button
              type="button"
              aria-label={dark ? '切换浅色模式' : '切换深色模式'}
              onClick={toggleDark}
              className="sw-control flex h-9 w-9 items-center justify-center transition-opacity hover:opacity-80"
              style={{
                backgroundColor: 'var(--sw-surface-high)',
                border: 'var(--sw-border-width) solid var(--sw-outline-variant)',
              }}
            >
              {dark ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
            </button>
          </div>
        </header>
      ) : (
        <div className="fixed top-2.5 right-3 z-30 flex items-center gap-1.5">
          <button
            type="button"
            aria-label="退出沉浸模式"
            onClick={() => setImmersiveMode(false)}
            className="sw-control flex h-8 items-center gap-1 px-2.5 text-xs shadow-md backdrop-blur-md"
            style={{
              backgroundColor: 'color-mix(in srgb, var(--sw-surface-high) 85%, transparent)',
              border: 'var(--sw-border-width) solid var(--sw-outline-variant)',
            }}
          >
            <Minimize2 className="h-3.5 w-3.5" />
            退出沉浸
          </button>
        </div>
      )}

      <main
        className={
          isChatRoute
            ? 'mx-auto flex min-h-0 w-full max-w-3xl flex-1 flex-col overflow-hidden px-3 pt-2 pb-2'
            : isWideWorkspace
              ? 'mx-auto flex w-full max-w-5xl flex-1 flex-col px-4 py-5'
              : 'mx-auto flex w-full max-w-3xl flex-1 flex-col px-4 py-5'
        }
      >
        {children}
      </main>

      {drawerOpen && (
        <div className="fixed inset-0 z-40 flex p-3" role="dialog" aria-modal="true">
          <div
            className="fixed inset-0 bg-black/50 backdrop-blur-[2px]"
            onClick={() => setDrawerOpen(false)}
          />
          <aside
            className="sw-card relative z-10 flex h-full w-[min(20rem,calc(100vw-1.5rem))] flex-col overflow-hidden shadow-2xl"
            style={{ backgroundColor: 'var(--sw-surface)' }}
          >
            <div
              className="flex items-center justify-between px-4 py-3.5"
              style={{ borderBottom: 'var(--sw-border-width) solid var(--sw-outline-variant)' }}
            >
              <div className="flex items-center gap-2">
                <Sparkles className="h-4 w-4" style={{ color: 'var(--sw-primary)' }} />
                <span className="text-sm font-semibold">StoryWeave Next</span>
              </div>
              <button
                type="button"
                aria-label="关闭导航"
                onClick={() => setDrawerOpen(false)}
                className="sw-control flex h-8 w-8 items-center justify-center"
                style={{ backgroundColor: 'var(--sw-surface-high)' }}
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <nav className="flex-1 space-y-4 overflow-y-auto px-3 py-3">
              {GROUPS.map((group) => (
                <div key={group} className="space-y-1">
                  <div
                    className="px-2.5 text-xs font-medium"
                    style={{ color: 'var(--sw-text-muted)' }}
                  >
                    {NAV_GROUP_LABELS[group]}
                  </div>
                  {NAV_ITEMS.filter((item) => item.group === group).map((item) => (
                    <NavLink
                      key={item.path}
                      to={item.path}
                      end={item.path === '/'}
                      className="sw-control flex items-center justify-between px-3 py-2 text-sm transition-colors"
                      style={({ isActive }) => ({
                        backgroundColor: isActive ? 'var(--sw-primary-container)' : 'transparent',
                        color: isActive ? 'var(--sw-on-primary-container)' : 'var(--sw-text)',
                        fontWeight: isActive ? 600 : 400,
                      })}
                    >
                      <span>{item.label}</span>
                    </NavLink>
                  ))}
                </div>
              ))}
            </nav>

            <div
              className="space-y-2.5 px-4 py-3"
              style={{
                backgroundColor: 'var(--sw-surface-low)',
                borderTop: 'var(--sw-border-width) solid var(--sw-outline-variant)',
              }}
            >
              <div className="flex items-center justify-between">
                <span className="text-xs" style={{ color: 'var(--sw-text-muted)' }}>
                  主题调色板
                </span>
                <button
                  type="button"
                  onClick={toggleDark}
                  className="text-xs font-medium"
                  style={{ color: 'var(--sw-primary)' }}
                >
                  {dark ? '夜间模式' : '日间模式'}
                </button>
              </div>
              <div className="flex items-center gap-2">
                {THEME_PALETTES.map((p) => {
                  const selected = p.id === paletteId;
                  return (
                    <button
                      key={p.id}
                      type="button"
                      title={p.label}
                      aria-label={`切换主题：${p.label}`}
                      onClick={() => setPalette(p.id)}
                      className="h-6 w-6 rounded-full transition-transform hover:scale-110"
                      style={{
                        backgroundColor: dark ? p.darkPrimary : p.lightPrimary,
                        outline: selected ? '2px solid var(--sw-text)' : 'none',
                        outlineOffset: '2px',
                      }}
                    />
                  );
                })}
              </div>
            </div>
          </aside>
        </div>
      )}
    </div>
  );
}
