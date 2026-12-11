import type { RulePack } from '@storyweave/core';
import {
  AlertTriangle,
  Copy,
  Download,
  Plus,
  RotateCcw,
  Save,
  ShieldCheck,
  Trash2,
  Upload,
} from 'lucide-react';
import { useEffect, useMemo, useRef, useState, type ChangeEvent } from 'react';
import { NavLink, Outlet } from 'react-router-dom';
import { createEntityId } from '../../services/runtime';
import { useNarrativeAssetStore } from '../../stores/narrativeAssetStore';
import { ConflictOrderBar } from './ConflictOrderBar';
import {
  cloneRulePack,
  createBlankRulePack,
  isBuiltinRulePackId,
  parseImportedRulePack,
  validateRulePackDraft,
  type RulesOutletContext,
} from './rulesHelpers';

const SUB_TABS = [
  { path: 'attributes', label: '属性定义', countOf: (p: RulePack) => p.attributes.length },
  { path: 'races', label: '种族覆写', countOf: (p: RulePack) => p.races.length },
  { path: 'formulas', label: '公式与试算', countOf: (p: RulePack) => p.formulas.length },
  { path: 'cycles', label: '时间周期', countOf: (p: RulePack) => p.cycles.length },
  { path: 'equipments', label: '装备与档位', countOf: (p: RulePack) => p.equipments.length },
] as const;

export function RulesLayoutPage() {
  const { rulePacks, saveRulePack, deleteRulePack, resetBuiltinRulePack } =
    useNarrativeAssetStore();

  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [draft, setDraft] = useState<RulePack | null>(null);
  const [dirty, setDirty] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const activeSaved = useMemo(
    () => rulePacks.find((p) => p.id === selectedId) ?? rulePacks[0] ?? null,
    [rulePacks, selectedId],
  );

  useEffect(() => {
    if (!activeSaved) {
      setDraft(null);
      return;
    }
    setSelectedId(activeSaved.id);
    setDraft(structuredClone(activeSaved));
    setDirty(false);
  }, [activeSaved]);

  const validationErrors = useMemo(() => (draft ? validateRulePackDraft(draft) : []), [draft]);

  const updatePack = (updater: (prev: RulePack) => RulePack) => {
    setDraft((prev) => {
      if (!prev) return prev;
      return updater(prev);
    });
    setDirty(true);
    setNotice(null);
  };

  const handleSave = async () => {
    if (!draft) return;
    const errs = validateRulePackDraft(draft);
    if (errs.length > 0) {
      setNotice(`无法保存：发现 ${errs.length} 项校验错误，请先修正下方标红项。`);
      return;
    }
    await saveRulePack({ ...draft, updatedAt: Date.now() });
    setDirty(false);
    setNotice(`已保存规则包「${draft.name}」`);
  };

  const handleCreate = async (cloneFrom?: RulePack) => {
    const id = createEntityId('rp');
    const created = cloneFrom ? cloneRulePack(cloneFrom, id) : createBlankRulePack(id);
    await saveRulePack(created);
    setSelectedId(created.id);
    setNotice(`已创建规则包「${created.name}」`);
  };

  const handleDelete = async () => {
    if (!draft || isBuiltinRulePackId(draft.id)) return;
    const deletedName = draft.name;
    await deleteRulePack(draft.id);
    setSelectedId(null);
    setNotice(`已删除规则包「${deletedName}」`);
  };

  const handleResetBuiltin = async () => {
    await resetBuiltinRulePack();
    setNotice('已将内置「星尘旅团 · 基础冒险规则包」恢复为默认配置');
  };

  const handleExportJson = () => {
    if (!draft) return;
    const blob = new Blob([JSON.stringify(draft, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `${draft.name.replace(/[^\p{L}\p{N}_-]+/gu, '_') || draft.id}.rulepack.json`;
    link.click();
    URL.revokeObjectURL(url);
    setNotice(`已导出「${draft.name}」JSON 文件`);
  };

  const handleImportFile = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    const text = await file.text();
    const res = parseImportedRulePack(text, createEntityId('rp'));
    if (!res.ok) {
      setNotice(res.error);
      return;
    }
    await saveRulePack(res.pack);
    setSelectedId(res.pack.id);
    setNotice(`已导入规则包「${res.pack.name}」`);
  };

  if (!draft) {
    return (
      <div className="sw-card flex flex-col items-center gap-3 p-8 text-center">
        <p className="text-sm" style={{ color: 'var(--sw-text-muted)' }}>
          暂无可用跑团规则包，点击下方按钮新建或恢复内置示例规则包。
        </p>
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            onClick={() => void handleCreate()}
            className="sw-control flex items-center gap-1.5 px-3 py-2 text-xs font-medium"
            style={{ backgroundColor: 'var(--sw-primary)', color: 'var(--sw-on-primary)' }}
          >
            <Plus className="h-3.5 w-3.5" />
            新建规则包
          </button>
          <button
            type="button"
            onClick={() => void handleResetBuiltin()}
            className="sw-control flex items-center gap-1.5 px-3 py-2 text-xs"
            style={{ backgroundColor: 'var(--sw-surface-high)' }}
          >
            <RotateCcw className="h-3.5 w-3.5" />
            恢复内置规则包
          </button>
        </div>
      </div>
    );
  }

  const isBuiltin = isBuiltinRulePackId(draft.id);
  const outletCtx: RulesOutletContext = { pack: draft, isBuiltin, updatePack };

  return (
    <div className="flex flex-1 flex-col gap-4 pb-8" data-testid="rules-page">
      {/* 顶栏：规则包选择与全局操作 */}
      <section className="sw-card flex flex-col gap-3 p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2">
            <ShieldCheck className="h-4 w-4" style={{ color: 'var(--sw-primary)' }} />
            <h1 className="text-base font-semibold">跑团规则包工坊</h1>
            {dirty && (
              <span
                className="rounded-full px-2 py-0.5 text-[11px] font-medium"
                style={{
                  backgroundColor: 'var(--sw-primary-container)',
                  color: 'var(--sw-on-primary-container)',
                }}
              >
                未保存修改
              </span>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-1.5 text-xs">
            <select
              aria-label="选择规则包"
              value={draft.id}
              onChange={(e) => setSelectedId(e.target.value)}
              className="sw-control max-w-[14rem] px-2.5 py-1.5 text-xs"
              style={{
                backgroundColor: 'var(--sw-surface-high)',
                border: 'var(--sw-border-width) solid var(--sw-outline-variant)',
              }}
            >
              {rulePacks.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name} ({p.version})
                </option>
              ))}
            </select>

            <button
              type="button"
              onClick={() => void handleCreate()}
              className="sw-control flex items-center gap-1 px-2.5 py-1.5"
              style={{ backgroundColor: 'var(--sw-surface-high)' }}
            >
              <Plus className="h-3.5 w-3.5" />
              新建
            </button>
            <button
              type="button"
              onClick={() => void handleCreate(draft)}
              className="sw-control flex items-center gap-1 px-2.5 py-1.5"
              style={{ backgroundColor: 'var(--sw-surface-high)' }}
            >
              <Copy className="h-3.5 w-3.5" />
              复制
            </button>
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className="sw-control flex items-center gap-1 px-2.5 py-1.5"
              style={{ backgroundColor: 'var(--sw-surface-high)' }}
            >
              <Upload className="h-3.5 w-3.5" />
              导入
            </button>
            <input
              ref={fileInputRef}
              type="file"
              accept="application/json,.json"
              className="hidden"
              onChange={(e) => void handleImportFile(e)}
            />
            <button
              type="button"
              onClick={handleExportJson}
              className="sw-control flex items-center gap-1 px-2.5 py-1.5"
              style={{ backgroundColor: 'var(--sw-surface-high)' }}
            >
              <Download className="h-3.5 w-3.5" />
              导出
            </button>
            {isBuiltin ? (
              <button
                type="button"
                onClick={() => void handleResetBuiltin()}
                className="sw-control flex items-center gap-1 px-2.5 py-1.5"
                style={{ backgroundColor: 'var(--sw-surface-high)' }}
              >
                <RotateCcw className="h-3.5 w-3.5" />
                重置内置
              </button>
            ) : (
              <button
                type="button"
                onClick={() => void handleDelete()}
                className="sw-control flex items-center gap-1 px-2.5 py-1.5"
                style={{ backgroundColor: 'var(--sw-surface-high)', color: 'var(--sw-error)' }}
              >
                <Trash2 className="h-3.5 w-3.5" />
                删除
              </button>
            )}
            <button
              type="button"
              onClick={() => void handleSave()}
              disabled={validationErrors.length > 0}
              className="sw-control flex items-center gap-1 px-3 py-1.5 font-medium disabled:opacity-45"
              style={{ backgroundColor: 'var(--sw-primary)', color: 'var(--sw-on-primary)' }}
            >
              <Save className="h-3.5 w-3.5" />
              保存
            </button>
          </div>
        </div>

        {/* 规则包元信息与冲突裁决顺序 */}
        <div className="grid gap-2 sm:grid-cols-[1fr_7rem_1.4fr]">
          <input
            aria-label="规则包名称"
            value={draft.name}
            onChange={(e) => updatePack((p) => ({ ...p, name: e.target.value }))}
            placeholder="规则包名称"
            className="sw-control px-2.5 py-1.5 text-xs"
            style={{
              backgroundColor: 'var(--sw-surface-low)',
              border: 'var(--sw-border-width) solid var(--sw-outline-variant)',
            }}
          />
          <input
            aria-label="规则包版本号"
            value={draft.version}
            onChange={(e) => updatePack((p) => ({ ...p, version: e.target.value }))}
            placeholder="1.0.0"
            className="sw-control px-2.5 py-1.5 font-mono text-xs"
            style={{
              backgroundColor: 'var(--sw-surface-low)',
              border: 'var(--sw-border-width) solid var(--sw-outline-variant)',
            }}
          />
          <input
            aria-label="规则包说明"
            value={draft.description}
            onChange={(e) => updatePack((p) => ({ ...p, description: e.target.value }))}
            placeholder="简述该规则包适用的世界观与判定特点"
            className="sw-control px-2.5 py-1.5 text-xs"
            style={{
              backgroundColor: 'var(--sw-surface-low)',
              border: 'var(--sw-border-width) solid var(--sw-outline-variant)',
            }}
          />
        </div>

        <ConflictOrderBar
          conflictOrder={draft.conflictOrder}
          onChange={(nextOrder) => updatePack((p) => ({ ...p, conflictOrder: nextOrder }))}
        />

        {notice && (
          <div
            className="sw-control px-3 py-1.5 text-xs"
            style={{
              backgroundColor: 'var(--sw-primary-container)',
              color: 'var(--sw-on-primary-container)',
            }}
          >
            {notice}
          </div>
        )}

        {validationErrors.length > 0 && (
          <div
            className="sw-control space-y-1 p-2.5 text-xs"
            style={{
              backgroundColor: 'color-mix(in srgb, var(--sw-error) 12%, transparent)',
              border: 'var(--sw-border-width) solid var(--sw-error)',
              color: 'var(--sw-error)',
            }}
          >
            <div className="flex items-center gap-1 font-semibold">
              <AlertTriangle className="h-3.5 w-3.5" />
              检测到 {validationErrors.length} 项配置问题（修正后可保存）：
            </div>
            <ul className="list-disc space-y-0.5 pl-4">
              {validationErrors.slice(0, 5).map((err) => (
                <li key={err}>{err}</li>
              ))}
            </ul>
          </div>
        )}
      </section>

      {/* 5 大独立子路由导航栏 */}
      <nav aria-label="规则包模块导航" className="flex flex-wrap gap-1.5">
        {SUB_TABS.map((tab) => (
          <NavLink
            key={tab.path}
            to={`/rules/${tab.path}`}
            className="sw-control flex items-center gap-1.5 px-3 py-2 text-xs font-medium transition-colors"
            style={({ isActive }) => ({
              backgroundColor: isActive ? 'var(--sw-primary)' : 'var(--sw-surface)',
              color: isActive ? 'var(--sw-on-primary)' : 'var(--sw-text)',
              border: 'var(--sw-border-width) solid var(--sw-outline-variant)',
            })}
          >
            <span>{tab.label}</span>
            <span className="rounded-full bg-black/15 px-1.5 py-0.2 font-mono text-[10px]">
              {tab.countOf(draft)}
            </span>
          </NavLink>
        ))}
      </nav>

      {/* 子路由视图区域 */}
      <Outlet context={outletCtx} />
    </div>
  );
}
