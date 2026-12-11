import type { Character, MessageVisibility, Session } from '@storyweave/core';
import { BookmarkPlus, Cpu, Eye, Lock, Pin, Trash2, Users } from 'lucide-react';
import { useState } from 'react';
import { Link } from 'react-router-dom';
import { createEntityId } from '../../services/runtime';
import { useNarrativeAssetStore } from '../../stores/narrativeAssetStore';

interface GroupTurnToolbarProps {
  readonly session: Session;
  readonly members: readonly Character[];
  readonly visibility: MessageVisibility;
  readonly onChangeVisibility: (next: MessageVisibility) => void;
  readonly onOpenQuickPanel: () => void;
}

export function GroupTurnToolbar({
  session,
  members,
  visibility,
  onChangeVisibility,
  onOpenQuickPanel,
}: GroupTurnToolbarProps) {
  const { memories, saveMemory, deleteMemory } = useNarrativeAssetStore();
  const [memoryOpen, setMemoryOpen] = useState(false);
  const [memOwner, setMemOwner] = useState<string>('public');
  const [memText, setMemText] = useState('');
  const [memPinned, setMemPinned] = useState(true);

  const sessionMemories = memories.filter((m) => m.sessionId === session.id);
  const isPrivate = visibility.mode === 'private';
  const visibleIds = visibility.mode === 'private' ? visibility.visibleToCharacterIds : [];

  const toggleTargetChar = (charId: string) => {
    if (visibility.mode === 'public') {
      onChangeVisibility({ mode: 'private', visibleToCharacterIds: [charId] });
      return;
    }
    const exists = visibility.visibleToCharacterIds.includes(charId);
    const next = exists
      ? visibility.visibleToCharacterIds.filter((id) => id !== charId)
      : [...visibility.visibleToCharacterIds, charId];
    if (next.length === 0) {
      onChangeVisibility({ mode: 'public' });
    } else {
      onChangeVisibility({ mode: 'private', visibleToCharacterIds: next });
    }
  };

  const handleAddMemory = async () => {
    const content = memText.trim();
    if (!content) return;
    const now = Date.now();
    await saveMemory({
      id: createEntityId('mem'),
      sessionId: session.id,
      ownerCharacterId: memOwner === 'public' ? null : memOwner,
      kind: 'fact',
      content,
      keywords: [],
      sourceMessageIds: [],
      importance: 7,
      pinned: memPinned,
      createdAt: now,
      updatedAt: now,
    });
    setMemText('');
  };

  const activeStageLabels: string[] = [];
  if (session.mode === 'narrative') {
    if (session.narrativeConfig.enableRuleEngine && session.rulePackId)
      activeStageLabels.push('规则');
    if (session.narrativeConfig.enablePrivateMemory) activeStageLabels.push('隔离');
    if (session.narrativeConfig.enableDirector) activeStageLabels.push('导演');
    if (session.narrativeConfig.enableNarrator) activeStageLabels.push('旁白');
  }

  return (
    <div className="space-y-1.5 text-[11px]" data-testid="group-turn-toolbar">
      <div className="flex flex-wrap items-center gap-1.5">
        {/* 当前模式胶囊，点击打开快捷面板切换 */}
        <button
          type="button"
          onClick={onOpenQuickPanel}
          className="sw-control flex items-center gap-1 px-2 py-1 font-medium"
          style={{
            backgroundColor:
              session.mode === 'narrative'
                ? 'var(--sw-primary-container)'
                : 'var(--sw-surface-high)',
            color:
              session.mode === 'narrative' ? 'var(--sw-on-primary-container)' : 'var(--sw-text)',
          }}
          data-testid="chat-engine-badge"
        >
          <Cpu className="h-3 w-3" />
          {session.mode === 'narrative' ? '叙事跑团' : '轻聊模式'}
          {activeStageLabels.length > 0 && (
            <span className="opacity-80">· {activeStageLabels.join('/')}</span>
          )}
        </button>

        {/* 群聊私密可见性选择 */}
        {session.isGroup && members.length > 1 && (
          <div className="flex flex-wrap items-center gap-1">
            <button
              type="button"
              onClick={() => onChangeVisibility({ mode: 'public' })}
              className="sw-control flex items-center gap-1 px-2 py-1"
              style={{
                backgroundColor: !isPrivate ? 'var(--sw-primary)' : 'var(--sw-surface-high)',
                color: !isPrivate ? 'var(--sw-on-primary)' : 'var(--sw-text-muted)',
              }}
              data-testid="visibility-public-btn"
            >
              <Eye className="h-3 w-3" />
              全员公开
            </button>
            {members.map((m) => {
              const chosen = isPrivate && visibleIds.includes(m.id);
              return (
                <button
                  key={m.id}
                  type="button"
                  onClick={() => toggleTargetChar(m.id)}
                  className="sw-control flex items-center gap-1 px-2 py-1"
                  style={{
                    backgroundColor: chosen ? '#d97706' : 'var(--sw-surface-high)',
                    color: chosen ? '#fff' : 'var(--sw-text-muted)',
                  }}
                  data-testid={`visibility-char-${m.id}`}
                >
                  <Lock className="h-2.5 w-2.5" />仅{m.name}
                </button>
              );
            })}
          </div>
        )}

        {/* 角色私有/公开记忆速记入口 */}
        <button
          type="button"
          onClick={() => setMemoryOpen((v) => !v)}
          className="sw-control ml-auto flex items-center gap-1 px-2 py-1"
          style={{
            backgroundColor: memoryOpen ? 'var(--sw-primary-container)' : 'var(--sw-surface-high)',
            color: memoryOpen ? 'var(--sw-on-primary-container)' : 'var(--sw-text-muted)',
          }}
          data-testid="toggle-private-memory-btn"
        >
          <BookmarkPlus className="h-3 w-3" />
          记忆 ({sessionMemories.length})
        </button>
      </div>

      {memoryOpen && (
        <div
          className="sw-card space-y-2 p-2.5"
          style={{ backgroundColor: 'var(--sw-surface-high)' }}
          data-testid="private-memory-panel"
        >
          <div className="flex flex-wrap gap-1.5">
            <select
              value={memOwner}
              onChange={(e) => setMemOwner(e.target.value)}
              className="sw-control px-2 py-1 text-[11px] outline-none"
              style={{ backgroundColor: 'var(--sw-surface)' }}
            >
              <option value="public">公开记忆（全员可见）</option>
              {members.map((m) => (
                <option key={m.id} value={m.id}>
                  仅 {m.name} 知晓（私有记忆）
                </option>
              ))}
            </select>
            <input
              value={memText}
              onChange={(e) => setMemText(e.target.value)}
              placeholder="录入一条事实或某角色的私密情报…"
              className="sw-control min-w-0 flex-1 px-2 py-1 text-[11px] outline-none"
              style={{ backgroundColor: 'var(--sw-surface)' }}
            />
            <button
              type="button"
              onClick={() => void handleAddMemory()}
              className="sw-control px-2.5 py-1 text-[11px] font-medium"
              style={{ backgroundColor: 'var(--sw-primary)', color: 'var(--sw-on-primary)' }}
            >
              添加
            </button>
          </div>
          <div className="flex flex-wrap items-center justify-between gap-2 text-[10px]">
            <label className="flex cursor-pointer items-center gap-1">
              <input
                type="checkbox"
                checked={memPinned}
                onChange={(e) => setMemPinned(e.target.checked)}
              />
              <Pin className="h-2.5 w-2.5" />
              <span style={{ color: 'var(--sw-text-muted)' }}>
                常驻静态前缀（取消后按关键词相关性召回）
              </span>
            </label>
            <Link to="/memory" className="underline" style={{ color: 'var(--sw-primary)' }}>
              进入记忆中心 →
            </Link>
          </div>
          {sessionMemories.length > 0 && (
            <div className="max-h-24 space-y-1 overflow-y-auto">
              {sessionMemories.map((mem) => {
                const ownerName = mem.ownerCharacterId
                  ? (members.find((m) => m.id === mem.ownerCharacterId)?.name ?? '私有')
                  : '公开';
                return (
                  <div
                    key={mem.id}
                    className="flex items-center justify-between gap-2 rounded px-2 py-1"
                    style={{ backgroundColor: 'var(--sw-surface)' }}
                  >
                    <span className="min-w-0 truncate">
                      <span
                        className="mr-1.5 inline-flex items-center gap-0.5 rounded px-1 py-0.2 text-[10px]"
                        style={{
                          backgroundColor: mem.ownerCharacterId
                            ? 'rgba(217, 119, 6, 0.2)'
                            : 'var(--sw-primary-container)',
                        }}
                      >
                        {mem.ownerCharacterId ? (
                          <Lock className="h-2.5 w-2.5" />
                        ) : (
                          <Users className="h-2.5 w-2.5" />
                        )}
                        {ownerName}
                      </span>
                      {mem.content}
                    </span>
                    <button
                      type="button"
                      aria-label="删除记忆"
                      onClick={() => void deleteMemory(mem.id)}
                      style={{ color: 'var(--sw-error)' }}
                    >
                      <Trash2 className="h-3 w-3" />
                    </button>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
