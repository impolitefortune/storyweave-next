import {
  exportRegexRulesNative,
  exportWorldbookNative,
  exportWorldbookToSillyTavern,
  type WorldbookEntry,
  type WorldbookPosition,
} from '@storyweave/core';
import { Download, Plus, Trash2, Upload } from 'lucide-react';
import { useRef, useState } from 'react';
import { triggerBrowserDownload } from '../../services/contentImporters';
import { createEntityId } from '../../services/runtime';
import { useAppDataStore } from '../../stores/appDataStore';
import { RegexRulesPanel } from './RegexRulesPanel';

export function WorldbookPage() {
  const {
    worldbooks,
    worldbookEntries,
    regexRules,
    saveWorldbook,
    deleteWorldbook,
    saveWorldbookEntry,
    deleteWorldbookEntry,
    importWorldbookText,
    importRegexText,
  } = useAppDataStore();

  const [tab, setTab] = useState<'worldbook' | 'regex'>('worldbook');
  const [selectedWbId, setSelectedWbId] = useState<string>('');
  const [notice, setNotice] = useState<string | null>(null);

  const [wbName, setWbName] = useState('');
  const [entryTitle, setEntryTitle] = useState('');
  const [entryKeys, setEntryKeys] = useState('');
  const [entrySecondary, setEntrySecondary] = useState('');
  const [entryContent, setEntryContent] = useState('');
  const [entryPosition, setEntryPosition] = useState<WorldbookPosition>('after_char');
  const [entryDepth, setEntryDepth] = useState(4);
  const [entryProb, setEntryProb] = useState(100);
  const [entryConstant, setEntryConstant] = useState(false);
  const [entryUseRegex, setEntryUseRegex] = useState(false);

  const wbFileRef = useRef<HTMLInputElement>(null);
  const rxFileRef = useRef<HTMLInputElement>(null);

  const activeWb = worldbooks.find((w) => w.id === selectedWbId) ?? worldbooks[0] ?? null;
  const activeEntries = activeWb
    ? worldbookEntries
        .filter((e) => e.worldbookId === activeWb.id)
        .sort((a, b) => a.order - b.order)
    : [];

  const handleCreateWb = async () => {
    if (!wbName.trim()) return;
    const now = Date.now();
    const id = createEntityId('wb');
    await saveWorldbook({
      id,
      name: wbName.trim(),
      description: '',
      scope: 'global',
      boundTargetId: null,
      enabled: true,
      createdAt: now,
      updatedAt: now,
    });
    setSelectedWbId(id);
    setWbName('');
    setNotice('已创建世界书');
  };

  const handleAddEntry = async () => {
    if (!activeWb || !entryTitle.trim() || !entryContent.trim()) return;
    const now = Date.now();
    const keys = entryKeys
      .split(/[,，]/)
      .map((s) => s.trim())
      .filter(Boolean);
    const secondaryKeys = entrySecondary
      .split(/[,，]/)
      .map((s) => s.trim())
      .filter(Boolean);
    const item: WorldbookEntry = {
      id: createEntityId('wbe'),
      worldbookId: activeWb.id,
      title: entryTitle.trim(),
      keys,
      secondaryKeys,
      useRegex: entryUseRegex,
      caseSensitive: false,
      constant: entryConstant,
      selective: secondaryKeys.length > 0,
      content: entryContent.trim(),
      position: entryPosition,
      depth: entryDepth,
      order: (activeEntries.length + 1) * 10,
      probability: entryProb,
      enabled: true,
      createdAt: now,
      updatedAt: now,
    };
    await saveWorldbookEntry(item);
    setEntryTitle('');
    setEntryKeys('');
    setEntrySecondary('');
    setEntryContent('');
    setNotice(`已添加词条「${item.title}」`);
  };

  return (
    <div className="flex flex-1 flex-col gap-4 pb-8">
      <section className="sw-card flex flex-wrap items-center justify-between gap-2 p-4">
        <div className="flex gap-2">
          {(
            [
              ['worldbook', `世界书 (${worldbooks.length})`],
              ['regex', `三阶段正则 (${regexRules.length})`],
            ] as const
          ).map(([key, label]) => (
            <button
              key={key}
              type="button"
              onClick={() => setTab(key)}
              className="sw-control px-3 py-1.5 text-xs font-medium"
              style={{
                backgroundColor: tab === key ? 'var(--sw-primary)' : 'var(--sw-surface)',
                color: tab === key ? 'var(--sw-on-primary)' : 'var(--sw-text)',
              }}
            >
              {label}
            </button>
          ))}
        </div>

        {tab === 'worldbook' ? (
          <button
            type="button"
            onClick={() => wbFileRef.current?.click()}
            className="sw-control flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium"
            style={{
              backgroundColor: 'var(--sw-surface)',
              border: 'var(--sw-border-width) solid var(--sw-outline-variant)',
            }}
          >
            <Upload className="h-3.5 w-3.5" />
            导入世界书 JSON
          </button>
        ) : (
          <div className="flex gap-1.5">
            <button
              type="button"
              onClick={() => rxFileRef.current?.click()}
              className="sw-control flex items-center gap-1 px-3 py-1.5 text-xs"
              style={{ backgroundColor: 'var(--sw-surface)' }}
            >
              <Upload className="h-3.5 w-3.5" />
              导入正则
            </button>
            <button
              type="button"
              onClick={() =>
                triggerBrowserDownload(
                  'storyweave-regex.json',
                  JSON.stringify(exportRegexRulesNative(regexRules), null, 2),
                  'application/json',
                )
              }
              className="sw-control flex items-center gap-1 px-3 py-1.5 text-xs"
              style={{ backgroundColor: 'var(--sw-surface)' }}
            >
              <Download className="h-3.5 w-3.5" />
              导出
            </button>
          </div>
        )}
        <input
          ref={wbFileRef}
          type="file"
          accept=".json,application/json"
          className="hidden"
          onChange={async (e) => {
            const f = e.target.files?.[0];
            if (f) {
              try {
                const count = await importWorldbookText(
                  await f.text(),
                  f.name.replace(/\.json$/i, ''),
                );
                setNotice(`成功导入世界书（共 ${count} 条词条）`);
              } catch (err) {
                setNotice(`导入失败：${err instanceof Error ? err.message : String(err)}`);
              }
            }
            e.target.value = '';
          }}
        />
        <input
          ref={rxFileRef}
          type="file"
          accept=".json,application/json"
          className="hidden"
          onChange={async (e) => {
            const f = e.target.files?.[0];
            if (f) {
              try {
                const count = await importRegexText(await f.text());
                setNotice(`成功导入 ${count} 条正则规则`);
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

      {tab === 'worldbook' ? (
        <>
          <section className="sw-card space-y-3 p-4">
            <div className="flex flex-wrap gap-2">
              <input
                value={wbName}
                onChange={(e) => setWbName(e.target.value)}
                placeholder="新建世界书名称"
                className="sw-control flex-1 px-3 py-1.5 text-xs outline-none"
                style={{
                  backgroundColor: 'var(--sw-surface)',
                  border: 'var(--sw-border-width) solid var(--sw-outline-variant)',
                }}
              />
              <button
                type="button"
                onClick={() => void handleCreateWb()}
                className="sw-control flex items-center gap-1 px-3 py-1.5 text-xs font-medium"
                style={{ backgroundColor: 'var(--sw-primary)', color: 'var(--sw-on-primary)' }}
              >
                <Plus className="h-3.5 w-3.5" />
                新建
              </button>
            </div>

            {worldbooks.length > 0 && (
              <div className="flex flex-wrap gap-1.5">
                {worldbooks.map((wb) => (
                  <button
                    key={wb.id}
                    type="button"
                    onClick={() => setSelectedWbId(wb.id)}
                    className="sw-control px-2.5 py-1 text-xs"
                    style={{
                      backgroundColor:
                        activeWb?.id === wb.id
                          ? 'var(--sw-primary-container)'
                          : 'var(--sw-surface)',
                    }}
                  >
                    {wb.name} ({wb.scope})
                  </button>
                ))}
              </div>
            )}
          </section>

          {activeWb && (
            <section className="sw-card space-y-3 p-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="text-sm font-semibold">
                  {activeWb.name}（{activeEntries.length} 词条）
                </div>
                <div className="flex gap-1.5">
                  <button
                    type="button"
                    onClick={() =>
                      triggerBrowserDownload(
                        `${activeWb.name}.json`,
                        JSON.stringify(exportWorldbookNative(activeWb, activeEntries), null, 2),
                        'application/json',
                      )
                    }
                    className="sw-control px-2 py-1 text-[11px]"
                    style={{ backgroundColor: 'var(--sw-surface)' }}
                  >
                    导出原生
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      triggerBrowserDownload(
                        `${activeWb.name}-st.json`,
                        JSON.stringify(
                          exportWorldbookToSillyTavern(activeWb, activeEntries),
                          null,
                          2,
                        ),
                        'application/json',
                      )
                    }
                    className="sw-control px-2 py-1 text-[11px]"
                    style={{ backgroundColor: 'var(--sw-surface)' }}
                  >
                    导出酒馆格式
                  </button>
                  <button
                    type="button"
                    aria-label={`删除世界书 ${activeWb.name}`}
                    onClick={() => void deleteWorldbook(activeWb.id)}
                    className="sw-control p-1"
                    style={{ color: 'var(--sw-error)' }}
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>

              <div className="space-y-2">
                {activeEntries.map((entry) => (
                  <div
                    key={entry.id}
                    className="sw-control flex items-start justify-between gap-2 p-2.5 text-xs"
                    style={{ backgroundColor: 'var(--sw-surface)' }}
                  >
                    <div className="min-w-0 flex-1 space-y-0.5">
                      <div className="font-medium">
                        {entry.title}{' '}
                        <span className="text-[11px]" style={{ color: 'var(--sw-text-muted)' }}>
                          [{entry.position}
                          {entry.position === 'at_depth' ? `@${entry.depth}` : ''} · 概率
                          {entry.probability}%{entry.constant ? ' · 常驻' : ''}]
                        </span>
                      </div>
                      {!entry.constant && (
                        <div className="text-[11px]" style={{ color: 'var(--sw-text-muted)' }}>
                          关键词：{entry.keys.join(', ') || '(无)'}
                          {entry.secondaryKeys.length > 0
                            ? ` | 副键：${entry.secondaryKeys.join(', ')}`
                            : ''}
                        </div>
                      )}
                      <p className="line-clamp-2 opacity-85">{entry.content}</p>
                    </div>
                    <div className="flex items-center gap-1">
                      <input
                        type="checkbox"
                        checked={entry.enabled}
                        onChange={(e) =>
                          void saveWorldbookEntry({
                            ...entry,
                            enabled: e.target.checked,
                            updatedAt: Date.now(),
                          })
                        }
                      />
                      <button
                        type="button"
                        aria-label={`删除词条 ${entry.title}`}
                        onClick={() => void deleteWorldbookEntry(entry.id)}
                        className="p-1"
                        style={{ color: 'var(--sw-error)' }}
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>

              <div
                className="space-y-2 border-t pt-3"
                style={{ borderColor: 'var(--sw-outline-variant)' }}
              >
                <div className="text-xs font-medium">新增词条</div>
                <div className="grid gap-2 sm:grid-cols-2">
                  <input
                    value={entryTitle}
                    onChange={(e) => setEntryTitle(e.target.value)}
                    placeholder="词条标题"
                    className="sw-control px-2.5 py-1.5 text-xs outline-none"
                    style={{ backgroundColor: 'var(--sw-surface)' }}
                  />
                  <select
                    value={entryPosition}
                    onChange={(e) => setEntryPosition(e.target.value as WorldbookPosition)}
                    className="sw-control px-2.5 py-1.5 text-xs outline-none"
                    style={{ backgroundColor: 'var(--sw-surface)' }}
                  >
                    <option value="before_char">角色设定前 (before_char)</option>
                    <option value="after_char">角色设定后 (after_char)</option>
                    <option value="before_system">系统最前 (before_system)</option>
                    <option value="after_system">系统后 (after_system)</option>
                    <option value="at_depth">历史深度注入 (at_depth)</option>
                  </select>
                  <input
                    value={entryKeys}
                    onChange={(e) => setEntryKeys(e.target.value)}
                    placeholder="主关键词（逗号分隔）"
                    className="sw-control px-2.5 py-1.5 text-xs outline-none"
                    style={{ backgroundColor: 'var(--sw-surface)' }}
                  />
                  <input
                    value={entrySecondary}
                    onChange={(e) => setEntrySecondary(e.target.value)}
                    placeholder="副关键词（可选，AND_ANY）"
                    className="sw-control px-2.5 py-1.5 text-xs outline-none"
                    style={{ backgroundColor: 'var(--sw-surface)' }}
                  />
                </div>
                <div className="flex flex-wrap items-center gap-3 text-xs">
                  <label className="flex items-center gap-1">
                    <input
                      type="checkbox"
                      checked={entryConstant}
                      onChange={(e) => setEntryConstant(e.target.checked)}
                    />
                    常驻触发
                  </label>
                  <label className="flex items-center gap-1">
                    <input
                      type="checkbox"
                      checked={entryUseRegex}
                      onChange={(e) => setEntryUseRegex(e.target.checked)}
                    />
                    正则关键词
                  </label>
                  <label className="flex items-center gap-1">
                    深度
                    <input
                      type="number"
                      min={0}
                      max={100}
                      value={entryDepth}
                      onChange={(e) => setEntryDepth(Number(e.target.value))}
                      className="sw-control w-14 px-1.5 py-0.5 text-xs"
                      style={{ backgroundColor: 'var(--sw-surface)' }}
                    />
                  </label>
                  <label className="flex items-center gap-1">
                    概率%
                    <input
                      type="number"
                      min={0}
                      max={100}
                      value={entryProb}
                      onChange={(e) => setEntryProb(Number(e.target.value))}
                      className="sw-control w-14 px-1.5 py-0.5 text-xs"
                      style={{ backgroundColor: 'var(--sw-surface)' }}
                    />
                  </label>
                </div>
                <textarea
                  rows={2}
                  value={entryContent}
                  onChange={(e) => setEntryContent(e.target.value)}
                  placeholder="词条注入内容"
                  className="sw-control w-full px-2.5 py-1.5 text-xs outline-none"
                  style={{ backgroundColor: 'var(--sw-surface)' }}
                />
                <button
                  type="button"
                  onClick={() => void handleAddEntry()}
                  className="sw-control px-3 py-1.5 text-xs font-medium"
                  style={{ backgroundColor: 'var(--sw-primary)', color: 'var(--sw-on-primary)' }}
                >
                  添加词条
                </button>
              </div>
            </section>
          )}
        </>
      ) : (
        <RegexRulesPanel onNotice={setNotice} />
      )}
    </div>
  );
}
