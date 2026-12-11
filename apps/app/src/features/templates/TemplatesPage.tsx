import {
  BUILTIN_QUICK_STATUS_TEMPLATE_ID,
  BUILTIN_RPG_STATUS_TEMPLATE_ID,
  type BindingScope,
  type SandboxStatusPayload,
  type UiTemplate,
} from '@storyweave/core';
import { Copy, Eye, Plus, RotateCcw, Save, Trash2 } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { StatusSandboxCard } from '../../components/StatusSandboxCard';
import { createEntityId } from '../../services/runtime';
import { useNarrativeAssetStore } from '../../stores/narrativeAssetStore';

type CodeTab = 'html' | 'css' | 'js' | 'schema';
type SampleKind = 'rpg' | 'quick' | 'blocked';

const SAMPLE_PAYLOADS: Record<SampleKind, SandboxStatusPayload> = {
  rpg: {
    mode: 'narrative',
    source: 'rule_engine',
    turn: 4,
    values: { hp: 82, stamina: 65, focus: 92, morale: 78, readiness: 79 },
    meta: {
      cycles: [{ cycleId: 'day_night', name: '昼夜节律', phaseName: '黄昏', remainingInPhase: 1 }],
      attributeDefs: [
        { key: 'hp', label: '生命', min: 0, max: 100, unit: '' },
        { key: 'stamina', label: '体力', min: 0, max: 100, unit: '' },
        { key: 'focus', label: '专注', min: 0, max: 100, unit: '' },
        { key: 'morale', label: '士气', min: 0, max: 100, unit: '' },
      ],
      updatedAt: Date.now(),
    },
  },
  quick: {
    mode: 'quick',
    source: 'quick_extract',
    turn: 3,
    values: {
      location: '拾光斋 · 二楼古籍阁',
      time: '深秋微雨 · 21:15',
      mood: '温润克制、微带好奇',
      relation: '逐渐建立信任的旧识',
    },
    meta: { cycles: [], attributeDefs: [], updatedAt: Date.now() },
  },
  blocked: {
    mode: 'narrative',
    source: 'rule_engine',
    turn: 5,
    values: { hp: 60, stamina: 18, focus: 88, morale: 62, readiness: 52 },
    meta: {
      cycles: [{ cycleId: 'day_night', name: '昼夜节律', phaseName: '深夜', remainingInPhase: 2 }],
      attributeDefs: [
        { key: 'hp', label: '生命', min: 0, max: 100, unit: '' },
        { key: 'stamina', label: '体力', min: 0, max: 100, unit: '' },
        { key: 'focus', label: '专注', min: 0, max: 100, unit: '' },
        { key: 'morale', label: '士气', min: 0, max: 100, unit: '' },
      ],
      blockedReason: '北翼禁室已被铁锁封禁，当前无法直接进入',
      updatedAt: Date.now(),
    },
  },
};

function isBuiltinId(id: string): boolean {
  return id === BUILTIN_QUICK_STATUS_TEMPLATE_ID || id === BUILTIN_RPG_STATUS_TEMPLATE_ID;
}

export function TemplatesPage() {
  const { uiTemplates, saveUiTemplate, deleteUiTemplate, resetBuiltinUiTemplates } =
    useNarrativeAssetStore();

  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [scope, setScope] = useState<BindingScope>('global');
  const [enabled, setEnabled] = useState(true);
  const [html, setHtml] = useState('');
  const [css, setCss] = useState('');
  const [js, setJs] = useState('');
  const [schemaText, setSchemaText] = useState('{}');
  const [activeTab, setActiveTab] = useState<CodeTab>('html');
  const [sampleKind, setSampleKind] = useState<SampleKind>('rpg');
  const [notice, setNotice] = useState<string | null>(null);

  const selectedTemplate = useMemo(
    () => uiTemplates.find((t) => t.id === selectedId) ?? uiTemplates[0] ?? null,
    [uiTemplates, selectedId],
  );

  useEffect(() => {
    if (!selectedTemplate) return;
    setSelectedId(selectedTemplate.id);
    setName(selectedTemplate.name);
    setDescription(selectedTemplate.description);
    setScope(selectedTemplate.scope);
    setEnabled(selectedTemplate.enabled);
    setHtml(selectedTemplate.html);
    setCss(selectedTemplate.css);
    setJs(selectedTemplate.js);
    setSchemaText(JSON.stringify(selectedTemplate.variableSchema, null, 2));
    setSampleKind(selectedTemplate.id === BUILTIN_QUICK_STATUS_TEMPLATE_ID ? 'quick' : 'rpg');
  }, [selectedTemplate]);

  const previewTemplate: UiTemplate = useMemo(
    () => ({
      id: selectedTemplate?.id ?? 'tpl_preview',
      name: name.trim() || '未命名状态栏模板',
      description,
      scope,
      boundTargetId: selectedTemplate?.boundTargetId ?? null,
      html,
      css,
      js,
      variableSchema: {},
      enabled: true,
      createdAt: selectedTemplate?.createdAt ?? Date.now(),
      updatedAt: Date.now(),
    }),
    [selectedTemplate, name, description, scope, html, css, js],
  );

  const handleSave = async () => {
    if (!selectedTemplate || !name.trim()) return;
    let parsedSchema: Record<string, unknown>;
    try {
      const obj: unknown = JSON.parse(schemaText || '{}');
      if (!obj || typeof obj !== 'object' || Array.isArray(obj)) {
        setNotice('变量 Schema 必须是 JSON 对象（例如 {"hp": "生命值"}）');
        return;
      }
      parsedSchema = obj as Record<string, unknown>;
    } catch {
      setNotice('变量 Schema JSON 语法有误，请检查括号与引号。');
      return;
    }

    await saveUiTemplate({
      ...selectedTemplate,
      name: name.trim(),
      description: description.trim(),
      scope,
      enabled,
      html,
      css,
      js,
      variableSchema: parsedSchema,
      updatedAt: Date.now(),
    });
    setNotice(`已保存模板「${name.trim()}」`);
  };

  const handleCreateNew = async (cloneFrom?: UiTemplate) => {
    const now = Date.now();
    const created: UiTemplate = {
      id: createEntityId('tpl'),
      name: cloneFrom ? `${cloneFrom.name}（副本）` : '自定义状态栏模板',
      description: cloneFrom?.description ?? '支持读取 window.onStoryWeaveState(state) 渲染状态。',
      scope: 'global',
      boundTargetId: null,
      html:
        cloneFrom?.html ??
        '<div class="card"><div id="title">自定义状态栏</div><pre id="out"></pre></div>',
      css:
        cloneFrom?.css ??
        '.card{padding:10px;border-radius:10px;background:var(--sw-surface-low);color:var(--sw-text);font-size:12px;}',
      js:
        cloneFrom?.js ??
        'window.onStoryWeaveState = (s) => { document.getElementById("out").textContent = JSON.stringify(s.values, null, 2); };',
      variableSchema: cloneFrom?.variableSchema ?? { location: '地点', mood: '情绪' },
      enabled: true,
      createdAt: now,
      updatedAt: now,
    };
    await saveUiTemplate(created);
    setSelectedId(created.id);
    setNotice(`已创建模板「${created.name}」`);
  };

  const handleDelete = async () => {
    if (!selectedTemplate) return;
    await deleteUiTemplate(selectedTemplate.id);
    setSelectedId(null);
    setNotice(`已删除模板「${selectedTemplate.name}」`);
  };

  const currentCodeValue =
    activeTab === 'html' ? html : activeTab === 'css' ? css : activeTab === 'js' ? js : schemaText;

  const setCurrentCodeValue = (val: string) => {
    if (activeTab === 'html') setHtml(val);
    else if (activeTab === 'css') setCss(val);
    else if (activeTab === 'js') setJs(val);
    else setSchemaText(val);
  };

  return (
    <div className="flex flex-1 flex-col gap-4 pb-8" data-testid="templates-page">
      <section className="sw-card flex flex-wrap items-center justify-between gap-2 p-4">
        <div>
          <h1 className="text-base font-semibold">动态 UI 状态栏沙箱模板</h1>
          <p className="text-xs" style={{ color: 'var(--sw-text-muted)' }}>
            采用强隔离 iframe srcdoc + sandbox=&quot;allow-scripts&quot; + postMessage 只读注入，
            同步适配 6 套混色主题与轻聊/跑团双模式数据。
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            onClick={() => void handleCreateNew()}
            className="sw-control flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium"
            style={{ backgroundColor: 'var(--sw-primary)', color: 'var(--sw-on-primary)' }}
          >
            <Plus className="h-3.5 w-3.5" />
            新建模板
          </button>
          {selectedTemplate && (
            <button
              type="button"
              onClick={() => void handleCreateNew(selectedTemplate)}
              className="sw-control flex items-center gap-1.5 px-3 py-1.5 text-xs"
              style={{
                backgroundColor: 'var(--sw-surface)',
                border: 'var(--sw-border-width) solid var(--sw-outline-variant)',
              }}
            >
              <Copy className="h-3.5 w-3.5" />
              复制
            </button>
          )}
          <button
            type="button"
            onClick={async () => {
              await resetBuiltinUiTemplates();
              setNotice('已重置内置原创模板为最新版本');
            }}
            className="sw-control flex items-center gap-1.5 px-3 py-1.5 text-xs"
            style={{
              backgroundColor: 'var(--sw-surface)',
              border: 'var(--sw-border-width) solid var(--sw-outline-variant)',
            }}
          >
            <RotateCcw className="h-3.5 w-3.5" />
            重置内置
          </button>
        </div>
      </section>

      {notice && (
        <div
          className="sw-control px-3 py-2 text-xs"
          style={{
            backgroundColor: 'var(--sw-surface-high)',
            border: 'var(--sw-border-width) solid var(--sw-outline-variant)',
          }}
        >
          {notice}
        </div>
      )}

      {/* 模板列表切换条 */}
      <section className="flex flex-wrap gap-2">
        {uiTemplates.map((tpl) => {
          const active = selectedTemplate?.id === tpl.id;
          return (
            <button
              key={tpl.id}
              type="button"
              onClick={() => setSelectedId(tpl.id)}
              className="sw-control flex items-center gap-1.5 px-3 py-2 text-xs font-medium"
              style={{
                backgroundColor: active ? 'var(--sw-primary-container)' : 'var(--sw-surface-high)',
                color: active ? 'var(--sw-on-primary-container)' : 'var(--sw-text)',
                border: active
                  ? 'var(--sw-border-width) solid var(--sw-primary)'
                  : 'var(--sw-border-width) solid var(--sw-outline-variant)',
              }}
            >
              <span>{tpl.name}</span>
              {isBuiltinId(tpl.id) && <span className="text-[10px] opacity-75">内置</span>}
            </button>
          );
        })}
      </section>

      {selectedTemplate && (
        <div className="grid gap-4 lg:grid-cols-12">
          {/* 左侧：元数据与代码编辑器 */}
          <section className="sw-card flex flex-col gap-3 p-4 lg:col-span-7">
            <div className="grid gap-2 sm:grid-cols-2">
              <label className="space-y-1 text-xs">
                <span style={{ color: 'var(--sw-text-muted)' }}>模板名称</span>
                <input
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  className="sw-control w-full px-2.5 py-1.5 text-xs outline-none"
                  style={{
                    backgroundColor: 'var(--sw-surface)',
                    border: 'var(--sw-border-width) solid var(--sw-outline-variant)',
                  }}
                />
              </label>
              <div className="flex items-end gap-2">
                <label className="flex-1 space-y-1 text-xs">
                  <span style={{ color: 'var(--sw-text-muted)' }}>作用域</span>
                  <select
                    value={scope}
                    onChange={(e) => setScope(e.target.value as BindingScope)}
                    className="sw-control w-full px-2.5 py-1.5 text-xs outline-none"
                    style={{
                      backgroundColor: 'var(--sw-surface)',
                      border: 'var(--sw-border-width) solid var(--sw-outline-variant)',
                    }}
                  >
                    <option value="global">全局可用</option>
                    <option value="session">会话专用</option>
                    <option value="character">角色专用</option>
                  </select>
                </label>
                <label className="flex items-center gap-1.5 pb-1.5 text-xs">
                  <input
                    type="checkbox"
                    checked={enabled}
                    onChange={(e) => setEnabled(e.target.checked)}
                  />
                  启用
                </label>
              </div>
            </div>

            <input
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="模板用途简介"
              className="sw-control w-full px-2.5 py-1.5 text-xs outline-none"
              style={{
                backgroundColor: 'var(--sw-surface)',
                border: 'var(--sw-border-width) solid var(--sw-outline-variant)',
              }}
            />

            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex gap-1">
                {(
                  [
                    ['html', 'HTML'],
                    ['css', 'CSS'],
                    ['js', 'JS 脚本'],
                    ['schema', '变量 Schema'],
                  ] as const
                ).map(([tab, label]) => (
                  <button
                    key={tab}
                    type="button"
                    onClick={() => setActiveTab(tab)}
                    className="sw-control px-2.5 py-1 text-xs font-medium"
                    style={{
                      backgroundColor:
                        activeTab === tab ? 'var(--sw-primary)' : 'var(--sw-surface)',
                      color: activeTab === tab ? 'var(--sw-on-primary)' : 'var(--sw-text)',
                    }}
                  >
                    {label}
                  </button>
                ))}
              </div>
              <div className="flex gap-1.5">
                {!isBuiltinId(selectedTemplate.id) && (
                  <button
                    type="button"
                    onClick={() => void handleDelete()}
                    className="sw-control flex items-center gap-1 px-2.5 py-1 text-xs"
                    style={{ color: 'var(--sw-error)', backgroundColor: 'var(--sw-surface)' }}
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                    删除
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => void handleSave()}
                  className="sw-control flex items-center gap-1 px-3 py-1 text-xs font-medium"
                  style={{ backgroundColor: 'var(--sw-primary)', color: 'var(--sw-on-primary)' }}
                >
                  <Save className="h-3.5 w-3.5" />
                  保存模板
                </button>
              </div>
            </div>

            <textarea
              rows={13}
              spellCheck={false}
              value={currentCodeValue}
              onChange={(e) => setCurrentCodeValue(e.target.value)}
              className="sw-control w-full font-mono text-xs leading-relaxed outline-none"
              style={{
                padding: '10px',
                backgroundColor: 'var(--sw-surface)',
                border: 'var(--sw-border-width) solid var(--sw-outline-variant)',
              }}
            />
          </section>

          {/* 右侧：实时沙箱预览 */}
          <section className="sw-card flex flex-col gap-3 p-4 lg:col-span-5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-1.5 text-sm font-semibold">
                <Eye className="h-4 w-4" style={{ color: 'var(--sw-primary)' }} />
                实时沙箱预览
              </div>
              <div className="flex gap-1 text-[11px]">
                {(
                  [
                    ['rpg', '跑团真源'],
                    ['quick', '轻聊提取'],
                    ['blocked', '规则拦截'],
                  ] as const
                ).map(([kind, label]) => (
                  <button
                    key={kind}
                    type="button"
                    onClick={() => setSampleKind(kind)}
                    className="sw-control px-2 py-1"
                    style={{
                      backgroundColor:
                        sampleKind === kind ? 'var(--sw-primary-container)' : 'var(--sw-surface)',
                      color:
                        sampleKind === kind ? 'var(--sw-on-primary-container)' : 'var(--sw-text)',
                    }}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>

            <div className="w-full" data-testid="template-live-preview">
              <StatusSandboxCard template={previewTemplate} payload={SAMPLE_PAYLOADS[sampleKind]} />
            </div>

            <div
              className="sw-control space-y-1 p-2.5 text-[11px]"
              style={{ backgroundColor: 'var(--sw-surface)', color: 'var(--sw-text-muted)' }}
            >
              <div className="font-semibold" style={{ color: 'var(--sw-text)' }}>
                沙箱注入协议速查
              </div>
              <div>
                • 模板 JS 实现 <code>window.onStoryWeaveState = (state) =&gt; ...</code>{' '}
                接收只读冻结状态。
              </div>
              <div>
                • 样式可直接引用 <code>var(--sw-primary)</code>、<code>var(--sw-surface)</code> 等
                18 个宿主混色变量。
              </div>
              <div>• 轻聊模式下将根据「变量 Schema」自动引导模型输出并剥离状态块。</div>
            </div>
          </section>
        </div>
      )}
    </div>
  );
}
