import {
  createAbortController,
  drawFromItems,
  executeWebSearch,
  rollDiceExpression,
  searchStoryHistory,
  type Character,
  type Message,
  type Session,
  type WebSearchAdapterConfig,
} from '@storyweave/core';
import { Dices, Globe, History, Play } from 'lucide-react';
import { useEffect, useState } from 'react';
import { getAppRuntime } from '../../services/runtime';
import { resolveActivePath } from '../chat/messageTree';

type SandboxTab = 'dice' | 'history' | 'web';

interface ToolSandboxPanelProps {
  readonly session: Session | null;
  readonly characters: readonly Character[];
  readonly webSearchConfig: WebSearchAdapterConfig;
}

export function ToolSandboxPanel({ session, characters, webSearchConfig }: ToolSandboxPanelProps) {
  const [tab, setTab] = useState<SandboxTab>('dice');

  // 掷骰/抽签状态
  const [diceMode, setDiceMode] = useState<'dice' | 'draw'>('dice');
  const [expression, setExpression] = useState('4d6kh3+2');
  const [drawItemsText, setDrawItemsText] = useState('旧怀表, 铜钥匙, 沾雨信封, 银色书签');
  const [drawCount, setDrawCount] = useState(2);
  const [seed, setSeed] = useState('storyweave-demo');

  // 历史原文检索状态
  const [historyQuery, setHistoryQuery] = useState('');
  const [viewerId, setViewerId] = useState('public');
  const [sessionMessages, setSessionMessages] = useState<Message[]>([]);

  // 联网检索状态
  const [webQuery, setWebQuery] = useState('');
  const [running, setRunning] = useState(false);
  const [outputJson, setOutputJson] = useState<string>('');
  const [summaryText, setSummaryText] = useState<string>('');

  useEffect(() => {
    if (!session) {
      setSessionMessages([]);
      return;
    }
    let cancelled = false;
    void getAppRuntime()
      .storage.transaction(['messages'], 'readonly', (tx) =>
        tx.query('messages', (m) => m.sessionId === session.id),
      )
      .then((rows) => {
        if (!cancelled) setSessionMessages(rows);
      });
    return () => {
      cancelled = true;
    };
  }, [session]);

  const sessionCharacters = session
    ? session.characterIds
        .map((id) => characters.find((c) => c.id === id))
        .filter((c): c is Character => c !== undefined)
    : [];

  const handleRunDice = () => {
    try {
      const seedOpt = seed.trim() ? { seed: seed.trim() } : {};
      if (diceMode === 'dice') {
        const res = rollDiceExpression(expression, seedOpt);
        setSummaryText(res.summary);
        setOutputJson(JSON.stringify(res, null, 2));
      } else {
        const items = drawItemsText
          .split(/[,，\n]+/)
          .map((s) => s.trim())
          .filter(Boolean);
        const res = drawFromItems(items, { count: drawCount, ...seedOpt });
        setSummaryText(res.summary);
        setOutputJson(JSON.stringify(res, null, 2));
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setSummaryText(`执行失败：${msg}`);
      setOutputJson(JSON.stringify({ ok: false, error: msg }, null, 2));
    }
  };

  const handleRunHistory = () => {
    if (!session) {
      setSummaryText('尚未选中会话');
      setOutputJson(JSON.stringify({ ok: false, error: '当前无活动会话' }, null, 2));
      return;
    }
    const activePath = resolveActivePath(sessionMessages, session.activeLeafMessageId);
    const charMap = new Map(characters.map((c) => [c.id, c]));
    const res = searchStoryHistory({
      historyMessages: activePath,
      query: historyQuery,
      limit: 6,
      charactersById: charMap,
      viewerCharacterId: viewerId === 'public' ? null : viewerId,
      enablePrivateMemory: true,
    });
    setSummaryText(
      res.hits.length > 0
        ? `命中 ${res.hits.length} 条原文（扫描可见 ${res.searchedVisibleFloors} 楼）`
        : `零命中（扫描可见 ${res.searchedVisibleFloors} 楼，未凑数）`,
    );
    setOutputJson(JSON.stringify(res, null, 2));
  };

  const handleRunWebSearch = async () => {
    const query = webQuery.trim();
    if (!query) return;
    setRunning(true);
    setSummaryText('正在调用联网检索适配器…');
    try {
      const runtime = getAppRuntime();
      const ctrl = createAbortController();
      const res = await executeWebSearch({
        query,
        config: webSearchConfig,
        transport: runtime.http,
        resolveSecret: (refId) => runtime.secrets.getSecret(refId),
        signal: ctrl.signal,
      });
      setSummaryText(`返回 ${res.results.length} 条结果（provider=${res.provider}）`);
      setOutputJson(JSON.stringify(res, null, 2));
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setSummaryText(`联网检索失败：${msg}`);
      setOutputJson(JSON.stringify({ ok: false, error: msg }, null, 2));
    } finally {
      setRunning(false);
    }
  };

  return (
    <section
      className="sw-card space-y-3 p-4 text-xs"
      style={{ backgroundColor: 'var(--sw-surface)' }}
      data-testid="tool-sandbox-panel"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="text-sm font-semibold">工具沙箱试跑台</div>
        <div className="flex gap-1">
          {(
            [
              ['dice', '掷骰/抽签', Dices],
              ['history', '历史检索', History],
              ['web', '联网检索', Globe],
            ] as const
          ).map(([key, label, Icon]) => (
            <button
              key={key}
              type="button"
              onClick={() => setTab(key)}
              className="sw-control flex items-center gap-1 px-2.5 py-1 font-medium"
              style={{
                backgroundColor: tab === key ? 'var(--sw-primary)' : 'var(--sw-surface-high)',
                color: tab === key ? 'var(--sw-on-primary)' : 'var(--sw-text)',
              }}
              data-testid={`sandbox-tab-${key}`}
            >
              <Icon className="h-3.5 w-3.5" />
              {label}
            </button>
          ))}
        </div>
      </div>

      {tab === 'dice' && (
        <div className="space-y-2.5">
          <div className="flex gap-1.5">
            <button
              type="button"
              onClick={() => setDiceMode('dice')}
              className="sw-control px-2.5 py-1"
              style={{
                backgroundColor:
                  diceMode === 'dice' ? 'var(--sw-primary-container)' : 'var(--sw-surface-high)',
              }}
            >
              骰子表达式
            </button>
            <button
              type="button"
              onClick={() => setDiceMode('draw')}
              className="sw-control px-2.5 py-1"
              style={{
                backgroundColor:
                  diceMode === 'draw' ? 'var(--sw-primary-container)' : 'var(--sw-surface-high)',
              }}
            >
              候选列表抽签
            </button>
          </div>

          {diceMode === 'dice' ? (
            <label className="block space-y-1">
              <span style={{ color: 'var(--sw-text-muted)' }}>
                表达式（支持 NdM、kh/kl 优势劣势、加减修正）
              </span>
              <input
                value={expression}
                onChange={(e) => setExpression(e.target.value)}
                className="sw-control w-full px-2.5 py-2 font-mono text-xs outline-none"
                style={{ backgroundColor: 'var(--sw-surface-high)' }}
                data-testid="sandbox-dice-expr"
              />
            </label>
          ) : (
            <div className="space-y-2">
              <textarea
                rows={2}
                value={drawItemsText}
                onChange={(e) => setDrawItemsText(e.target.value)}
                className="sw-control w-full resize-none px-2.5 py-2 text-xs outline-none"
                style={{ backgroundColor: 'var(--sw-surface-high)' }}
              />
              <label className="flex items-center gap-2">
                <span style={{ color: 'var(--sw-text-muted)' }}>抽取数量</span>
                <input
                  type="number"
                  min={1}
                  max={20}
                  value={drawCount}
                  onChange={(e) => setDrawCount(Number(e.target.value) || 1)}
                  className="sw-control w-20 px-2 py-1 text-xs outline-none"
                  style={{ backgroundColor: 'var(--sw-surface-high)' }}
                />
              </label>
            </div>
          )}

          <label className="block space-y-1">
            <span style={{ color: 'var(--sw-text-muted)' }}>确定性随机种子（留空则随机生成）</span>
            <input
              value={seed}
              onChange={(e) => setSeed(e.target.value)}
              className="sw-control w-full px-2.5 py-1.5 font-mono text-xs outline-none"
              style={{ backgroundColor: 'var(--sw-surface-high)' }}
              data-testid="sandbox-dice-seed"
            />
          </label>

          <button
            type="button"
            onClick={handleRunDice}
            className="sw-control flex w-full items-center justify-center gap-1.5 py-2 font-medium"
            style={{ backgroundColor: 'var(--sw-primary)', color: 'var(--sw-on-primary)' }}
            data-testid="sandbox-dice-run"
          >
            <Play className="h-3.5 w-3.5" />
            试跑掷骰/抽签
          </button>
        </div>
      )}

      {tab === 'history' && (
        <div className="space-y-2.5">
          <div style={{ color: 'var(--sw-text-muted)' }}>
            当前会话：{session ? session.title : '暂无会话'}（共 {sessionMessages.length} 条记录）
          </div>
          <select
            value={viewerId}
            onChange={(e) => setViewerId(e.target.value)}
            className="sw-control w-full px-2.5 py-2 text-xs outline-none"
            style={{ backgroundColor: 'var(--sw-surface-high)' }}
          >
            <option value="public">仅公开历史（物理屏蔽私有楼层）</option>
            {sessionCharacters.map((c) => (
              <option key={c.id} value={c.id}>
                角色视角：{c.name}
              </option>
            ))}
          </select>
          <input
            value={historyQuery}
            onChange={(e) => setHistoryQuery(e.target.value)}
            placeholder="输入要查证的旧台词或线索关键词…"
            className="sw-control w-full px-2.5 py-2 text-xs outline-none"
            style={{ backgroundColor: 'var(--sw-surface-high)' }}
            data-testid="sandbox-history-query"
          />
          <button
            type="button"
            onClick={handleRunHistory}
            className="sw-control flex w-full items-center justify-center gap-1.5 py-2 font-medium"
            style={{ backgroundColor: 'var(--sw-primary)', color: 'var(--sw-on-primary)' }}
            data-testid="sandbox-history-run"
          >
            <Play className="h-3.5 w-3.5" />
            试跑历史原文检索
          </button>
        </div>
      )}

      {tab === 'web' && (
        <div className="space-y-2.5">
          <input
            value={webQuery}
            onChange={(e) => setWebQuery(e.target.value)}
            placeholder="输入联网检索测试关键词（需先在左侧启用 Tavily 或自定义端点）…"
            className="sw-control w-full px-2.5 py-2 text-xs outline-none"
            style={{ backgroundColor: 'var(--sw-surface-high)' }}
          />
          <button
            type="button"
            disabled={running || !webQuery.trim()}
            onClick={() => void handleRunWebSearch()}
            className="sw-control flex w-full items-center justify-center gap-1.5 py-2 font-medium disabled:opacity-50"
            style={{ backgroundColor: 'var(--sw-primary)', color: 'var(--sw-on-primary)' }}
          >
            <Play className="h-3.5 w-3.5" />
            {running ? '检索中…' : '测试联网检索适配器'}
          </button>
        </div>
      )}

      {(summaryText || outputJson) && (
        <div
          className="sw-control space-y-1.5 p-3"
          style={{ backgroundColor: 'var(--sw-surface-low)' }}
          data-testid="sandbox-output"
        >
          <div className="font-semibold">{summaryText}</div>
          {outputJson && (
            <pre className="max-h-64 overflow-auto font-mono text-[11px] whitespace-pre-wrap break-words">
              {outputJson}
            </pre>
          )}
        </div>
      )}
    </section>
  );
}
