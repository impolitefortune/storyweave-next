import { exportPresetBundle, sortPresetModules } from '@storyweave/core';
import { ArrowDown, ArrowUp, Download, Pin, Upload } from 'lucide-react';
import { useRef, useState } from 'react';
import { triggerBrowserDownload } from '../../services/contentImporters';
import { useAppDataStore } from '../../stores/appDataStore';

export function PresetsPage() {
  const {
    presets,
    presetModules,
    togglePresetModuleEnabled,
    reorderPresetModuleList,
    savePresetModule,
    importPresetText,
  } = useAppDataStore();

  const [selectedPresetId, setSelectedPresetId] = useState<string>('');
  const [editingModId, setEditingModId] = useState<string | null>(null);
  const [draftContent, setDraftContent] = useState('');
  const [notice, setNotice] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  const activePreset = presets.find((p) => p.id === selectedPresetId) ?? presets[0] ?? null;
  const sortedModules = activePreset
    ? sortPresetModules(presetModules.filter((m) => m.presetId === activePreset.id))
    : [];

  const handleMove = async (index: number, delta: -1 | 1) => {
    if (!activePreset) return;
    const nextIdx = index + delta;
    if (nextIdx < 0 || nextIdx >= sortedModules.length) return;
    const ids = sortedModules.map((m) => m.id);
    const [moved] = ids.splice(index, 1);
    if (!moved) return;
    ids.splice(nextIdx, 0, moved);
    await reorderPresetModuleList(activePreset.id, ids);
  };

  return (
    <div className="flex flex-1 flex-col gap-4 pb-8">
      <section className="sw-card flex flex-wrap items-center justify-between gap-2 p-4">
        <div>
          <h1 className="text-base font-semibold">原创模块化预设</h1>
          <p className="text-xs" style={{ color: 'var(--sw-text-muted)' }}>
            勾选启停、上下重排模块或导入导出分享包；标注「钉住」的约束模块永不参与预算裁剪。
          </p>
        </div>
        <div className="flex gap-1.5">
          <button
            type="button"
            onClick={() => fileRef.current?.click()}
            className="sw-control flex items-center gap-1 px-3 py-1.5 text-xs"
            style={{ backgroundColor: 'var(--sw-surface)' }}
          >
            <Upload className="h-3.5 w-3.5" />
            导入预设
          </button>
          {activePreset && (
            <button
              type="button"
              onClick={() =>
                triggerBrowserDownload(
                  `${activePreset.name}.json`,
                  JSON.stringify(exportPresetBundle(activePreset, sortedModules), null, 2),
                  'application/json',
                )
              }
              className="sw-control flex items-center gap-1 px-3 py-1.5 text-xs"
              style={{ backgroundColor: 'var(--sw-surface)' }}
            >
              <Download className="h-3.5 w-3.5" />
              导出
            </button>
          )}
        </div>
        <input
          ref={fileRef}
          type="file"
          accept=".json,application/json"
          className="hidden"
          onChange={async (e) => {
            const f = e.target.files?.[0];
            if (f) {
              try {
                const imported = await importPresetText(await f.text());
                setSelectedPresetId(imported.id);
                setNotice(`已导入预设「${imported.name}」`);
              } catch (err) {
                setNotice(`导入失败：${err instanceof Error ? err.message : String(err)}`);
              }
            }
            e.target.value = '';
          }}
        />
      </section>

      {notice && (
        <div
          className="sw-control px-3 py-2 text-xs"
          style={{ backgroundColor: 'var(--sw-surface-high)' }}
        >
          {notice}
        </div>
      )}

      {presets.length > 1 && (
        <div className="flex flex-wrap gap-1.5">
          {presets.map((p) => (
            <button
              key={p.id}
              type="button"
              onClick={() => setSelectedPresetId(p.id)}
              className="sw-control px-3 py-1.5 text-xs"
              style={{
                backgroundColor:
                  activePreset?.id === p.id
                    ? 'var(--sw-primary-container)'
                    : 'var(--sw-surface-high)',
              }}
            >
              {p.name}
            </button>
          ))}
        </div>
      )}

      <section className="sw-card space-y-2 p-4">
        {sortedModules.map((mod, idx) => {
          const isStatic = mod.injectionKind === 'static';
          const isEditing = editingModId === mod.id;
          return (
            <div
              key={mod.id}
              className="sw-control space-y-2 p-3 text-xs"
              style={{
                backgroundColor: 'var(--sw-surface)',
                opacity: mod.enabled ? 1 : 0.55,
                border: 'var(--sw-border-width) solid var(--sw-outline-variant)',
              }}
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <label className="flex items-center gap-2 font-medium">
                  <input
                    type="checkbox"
                    checked={mod.enabled}
                    onChange={(e) => void togglePresetModuleEnabled(mod.id, e.target.checked)}
                  />
                  <span>{mod.name}</span>
                  <span
                    className="rounded px-1.5 py-0.5 text-[10px]"
                    style={{
                      backgroundColor: 'var(--sw-surface-high)',
                      color: 'var(--sw-text-muted)',
                    }}
                  >
                    {mod.injectionKind}
                  </span>
                  {mod.pinned && (
                    <span
                      className="flex items-center gap-0.5 text-[10px]"
                      style={{ color: 'var(--sw-primary)' }}
                    >
                      <Pin className="h-3 w-3" />
                      钉住
                    </span>
                  )}
                </label>

                <div className="flex items-center gap-1">
                  {isStatic && (
                    <button
                      type="button"
                      onClick={() => {
                        if (isEditing) {
                          setEditingModId(null);
                        } else {
                          setEditingModId(mod.id);
                          setDraftContent(mod.content);
                        }
                      }}
                      className="sw-control px-2 py-1 text-[11px]"
                      style={{ backgroundColor: 'var(--sw-surface-high)' }}
                    >
                      {isEditing ? '收起' : '编辑'}
                    </button>
                  )}
                  <button
                    type="button"
                    aria-label="上移模块"
                    disabled={idx === 0}
                    onClick={() => void handleMove(idx, -1)}
                    className="sw-control p-1 disabled:opacity-30"
                    style={{ backgroundColor: 'var(--sw-surface-high)' }}
                  >
                    <ArrowUp className="h-3.5 w-3.5" />
                  </button>
                  <button
                    type="button"
                    aria-label="下移模块"
                    disabled={idx === sortedModules.length - 1}
                    onClick={() => void handleMove(idx, 1)}
                    className="sw-control p-1 disabled:opacity-30"
                    style={{ backgroundColor: 'var(--sw-surface-high)' }}
                  >
                    <ArrowDown className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>

              {isStatic && !isEditing && (
                <p className="line-clamp-2 text-[11px]" style={{ color: 'var(--sw-text-muted)' }}>
                  {mod.content}
                </p>
              )}

              {isEditing && (
                <div className="space-y-2">
                  <textarea
                    rows={3}
                    value={draftContent}
                    onChange={(e) => setDraftContent(e.target.value)}
                    className="sw-control w-full px-2.5 py-1.5 text-xs outline-none"
                    style={{ backgroundColor: 'var(--sw-surface-low)' }}
                  />
                  <div className="flex items-center justify-between">
                    <label className="flex items-center gap-1.5 text-[11px]">
                      <input
                        type="checkbox"
                        checked={mod.pinned}
                        onChange={(e) =>
                          void savePresetModule({ ...mod, pinned: e.target.checked })
                        }
                      />
                      钉住（不参与预算裁剪）
                    </label>
                    <button
                      type="button"
                      onClick={async () => {
                        await savePresetModule({ ...mod, content: draftContent });
                        setEditingModId(null);
                      }}
                      className="sw-control px-3 py-1 text-xs font-medium"
                      style={{
                        backgroundColor: 'var(--sw-primary)',
                        color: 'var(--sw-on-primary)',
                      }}
                    >
                      保存模块
                    </button>
                  </div>
                </div>
              )}
            </div>
          );
        })}
      </section>
    </div>
  );
}
