import { exportCharacterToJson, exportCharacterToPng, type Character } from '@storyweave/core';
import {
  Check,
  Download,
  MessageSquarePlus,
  Plus,
  Sparkles,
  Trash2,
  Upload,
  Users,
} from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { triggerBrowserDownload } from '../../services/contentImporters';
import { createEntityId, getAppRuntime } from '../../services/runtime';
import { useAppDataStore } from '../../stores/appDataStore';
import { useChatStore } from '../../stores/chatStore';
import { CharacterRaceSelect } from './CharacterRaceSelect';
import { GroupComposerBar } from './GroupComposerBar';

export function CharactersPage() {
  const navigate = useNavigate();
  const {
    characters,
    worldbooks,
    worldbookEntries,
    regexRules,
    saveCharacter,
    deleteCharacter,
    importCharacterFile,
    createSessionForCharacter,
    createGroupSession,
    createDemoCharacterAndSession,
  } = useAppDataStore();
  const loadSession = useChatStore((s) => s.loadSession);

  const [avatarUrls, setAvatarUrls] = useState<Record<string, string>>({});
  const [creating, setCreating] = useState(false);
  const [groupMode, setGroupMode] = useState(false);
  const [selectedGroupIds, setSelectedGroupIds] = useState<string[]>([]);
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [scenario, setScenario] = useState('');
  const [firstMessage, setFirstMessage] = useState('');
  const [raceId, setRaceId] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    let cancelled = false;
    const createdUrls: string[] = [];
    const runtime = getAppRuntime();

    void (async () => {
      const next: Record<string, string> = {};
      for (const ch of characters) {
        if (!ch.avatarBlobId) continue;
        const blob = await runtime.files.getBlob(ch.avatarBlobId);
        if (!blob || cancelled) continue;
        const url = URL.createObjectURL(
          new Blob([new Uint8Array(blob.data)], { type: blob.mimeType }),
        );
        createdUrls.push(url);
        next[ch.id] = url;
      }
      if (!cancelled) setAvatarUrls(next);
    })();

    return () => {
      cancelled = true;
      for (const url of createdUrls) URL.revokeObjectURL(url);
    };
  }, [characters]);

  const handleImport = async (file: File) => {
    setNotice(null);
    try {
      const summary = await importCharacterFile(file);
      const extras: string[] = [];
      if (summary.worldbookEntriesCount > 0) {
        extras.push(`内嵌世界书 ${summary.worldbookEntriesCount} 词条`);
      }
      if (summary.regexRulesCount > 0) {
        extras.push(`内嵌正则 ${summary.regexRulesCount} 条`);
      }
      setNotice(
        `已导入「${summary.character.name}」（CharaCard ${summary.specVersion.toUpperCase()}）${
          extras.length > 0 ? `，同步导入 ${extras.join('、')}` : ''
        }`,
      );
    } catch (err) {
      setNotice(`导入失败：${err instanceof Error ? err.message : String(err)}`);
    }
  };

  const handleCreate = async () => {
    if (!name.trim()) return;
    const now = Date.now();
    const char: Character = {
      id: createEntityId('char'),
      name: name.trim(),
      description: description.trim(),
      personality: '',
      scenario: scenario.trim(),
      firstMessage: firstMessage.trim(),
      alternateGreetings: [],
      exampleDialogue: '',
      systemPrompt: '',
      postHistoryInstructions: '',
      creatorNotes: '',
      tags: ['原创'],
      avatarBlobId: null,
      raceId,
      initialRuleState: {},
      extensions: {},
      createdAt: now,
      updatedAt: now,
    };
    await saveCharacter(char);
    setName('');
    setDescription('');
    setScenario('');
    setFirstMessage('');
    setRaceId(null);
    setCreating(false);
    setNotice(`已创建角色「${char.name}」`);
  };

  const handleStartChat = async (charId: string) => {
    const sess = await createSessionForCharacter(charId);
    await loadSession(sess.id);
    navigate('/');
  };

  const handleExport = async (char: Character, fmt: 'json' | 'png') => {
    const boundWb = worldbooks.find((w) => w.scope === 'character' && w.boundTargetId === char.id);
    const boundEntries = boundWb
      ? worldbookEntries.filter((e) => e.worldbookId === boundWb.id)
      : [];
    const boundRegex = regexRules.filter(
      (r) => r.scope === 'character' && r.boundTargetId === char.id,
    );
    const opts = {
      spec: 'v3' as const,
      ...(boundWb ? { worldbook: { worldbook: boundWb, entries: boundEntries } } : {}),
      ...(boundRegex.length > 0 ? { regexRules: boundRegex } : {}),
    };

    if (fmt === 'json') {
      const json = JSON.stringify(exportCharacterToJson(char, opts), null, 2);
      triggerBrowserDownload(`${char.name}.json`, json, 'application/json');
      return;
    }

    let basePng: Uint8Array | undefined;
    if (char.avatarBlobId) {
      const blob = await getAppRuntime().files.getBlob(char.avatarBlobId);
      if (blob && blob.mimeType === 'image/png') {
        basePng = blob.data;
      }
    }
    const pngBytes = exportCharacterToPng(char, basePng, opts);
    triggerBrowserDownload(`${char.name}.png`, pngBytes, 'image/png');
  };

  return (
    <div className="flex flex-1 flex-col gap-4 pb-8">
      <section className="sw-card flex flex-wrap items-center justify-between gap-2 p-4">
        <div>
          <h1 className="text-base font-semibold">角色卡库（CharaV2 / V3 全兼容）</h1>
          <p className="text-xs" style={{ color: 'var(--sw-text-muted)' }}>
            支持导入社区 .png / .json 角色卡，自动提取内嵌世界书与正则规则。
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            onClick={() => fileRef.current?.click()}
            className="sw-control flex items-center gap-1.5 px-3 py-2 text-xs font-medium"
            style={{ backgroundColor: 'var(--sw-primary)', color: 'var(--sw-on-primary)' }}
          >
            <Upload className="h-3.5 w-3.5" />
            导入 PNG/JSON
          </button>
          <button
            type="button"
            onClick={() => {
              setGroupMode((v) => !v);
              setSelectedGroupIds([]);
            }}
            className="sw-control flex items-center gap-1.5 px-3 py-2 text-xs font-medium"
            style={{
              backgroundColor: groupMode ? 'var(--sw-primary-container)' : 'var(--sw-surface)',
              color: groupMode ? 'var(--sw-on-primary-container)' : 'var(--sw-text)',
              border: 'var(--sw-border-width) solid var(--sw-outline-variant)',
            }}
            data-testid="toggle-group-composer-btn"
          >
            <Users className="h-3.5 w-3.5" />
            {groupMode ? '取消编组' : '编组群聊'}
          </button>
          <button
            type="button"
            onClick={() => setCreating((v) => !v)}
            className="sw-control flex items-center gap-1.5 px-3 py-2 text-xs font-medium"
            style={{
              backgroundColor: 'var(--sw-surface)',
              border: 'var(--sw-border-width) solid var(--sw-outline-variant)',
            }}
          >
            <Plus className="h-3.5 w-3.5" />
            新建角色
          </button>
        </div>
        <input
          ref={fileRef}
          type="file"
          accept=".png,.json,image/png,application/json"
          className="hidden"
          onChange={(e) => {
            const f = e.target.files?.[0];
            if (f) void handleImport(f);
            e.target.value = '';
          }}
        />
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

      {groupMode && (
        <GroupComposerBar
          characters={characters}
          selectedIds={selectedGroupIds}
          onClear={() => {
            setGroupMode(false);
            setSelectedGroupIds([]);
          }}
          onCreateGroup={async (params) => {
            const sess = await createGroupSession({
              characterIds: params.characterIds,
              ...(params.title ? { title: params.title } : {}),
              mode: params.mode,
              rulePackId: params.rulePackId,
              uiTemplateId: params.uiTemplateId,
              narrativeConfig: {
                enableRuleEngine: Boolean(params.rulePackId),
                enablePrivateMemory: params.enablePrivateMemory,
                enableDirector: params.enableDirector,
                enableNarrator: params.enableNarrator,
              },
            });
            setGroupMode(false);
            setSelectedGroupIds([]);
            await loadSession(sess.id);
            navigate('/');
          }}
        />
      )}

      {creating && (
        <section className="sw-card space-y-2.5 p-4">
          <h2 className="text-sm font-semibold">新建原创角色卡</h2>
          <input
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="角色名称（必填）"
            className="sw-control w-full px-3 py-2 text-xs outline-none"
            style={{
              backgroundColor: 'var(--sw-surface)',
              border: 'var(--sw-border-width) solid var(--sw-outline-variant)',
            }}
          />
          <textarea
            rows={3}
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            placeholder="角色设定与性格描述（支持 {{user}} / {{char}} 宏）"
            className="sw-control w-full px-3 py-2 text-xs outline-none"
            style={{
              backgroundColor: 'var(--sw-surface)',
              border: 'var(--sw-border-width) solid var(--sw-outline-variant)',
            }}
          />
          <input
            value={scenario}
            onChange={(e) => setScenario(e.target.value)}
            placeholder="当前场景背景（可选）"
            className="sw-control w-full px-3 py-2 text-xs outline-none"
            style={{
              backgroundColor: 'var(--sw-surface)',
              border: 'var(--sw-border-width) solid var(--sw-outline-variant)',
            }}
          />
          <textarea
            rows={2}
            value={firstMessage}
            onChange={(e) => setFirstMessage(e.target.value)}
            placeholder="开场白（可选，开启新会话时自动作为首条消息）"
            className="sw-control w-full px-3 py-2 text-xs outline-none"
            style={{
              backgroundColor: 'var(--sw-surface)',
              border: 'var(--sw-border-width) solid var(--sw-outline-variant)',
            }}
          />
          <label className="flex flex-col gap-1 text-xs">
            <span style={{ color: 'var(--sw-text-muted)' }}>跑团规则种族绑定（可选）</span>
            <CharacterRaceSelect value={raceId} onChange={setRaceId} ariaLabel="新建角色种族绑定" />
          </label>
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setCreating(false)}
              className="sw-control px-3 py-1.5 text-xs"
            >
              取消
            </button>
            <button
              type="button"
              onClick={() => void handleCreate()}
              className="sw-control px-3 py-1.5 text-xs font-medium"
              style={{ backgroundColor: 'var(--sw-primary)', color: 'var(--sw-on-primary)' }}
            >
              保存角色
            </button>
          </div>
        </section>
      )}

      {characters.length === 0 ? (
        <section className="sw-card flex flex-col items-center gap-3 p-8 text-center">
          <Sparkles className="h-6 w-6" style={{ color: 'var(--sw-primary)' }} />
          <div className="text-sm font-medium">角色卡库为空</div>
          <p className="text-xs" style={{ color: 'var(--sw-text-muted)' }}>
            可直接导入社区 .png/.json 角色卡，或创建原创演示角色「沈墨」立刻体验。
          </p>
          <button
            type="button"
            onClick={async () => {
              const sess = await createDemoCharacterAndSession();
              await loadSession(sess.id);
              navigate('/');
            }}
            className="sw-control px-4 py-2 text-xs font-medium"
            style={{ backgroundColor: 'var(--sw-primary)', color: 'var(--sw-on-primary)' }}
          >
            创建示例角色并开聊
          </button>
        </section>
      ) : (
        <section className="grid gap-3 sm:grid-cols-2">
          {characters.map((ch) => {
            const isSelectedForGroup = selectedGroupIds.includes(ch.id);
            const toggleSelect = () =>
              setSelectedGroupIds((prev) =>
                prev.includes(ch.id) ? prev.filter((id) => id !== ch.id) : [...prev, ch.id],
              );
            return (
              <div
                key={ch.id}
                className="sw-card flex flex-col justify-between gap-3 p-4"
                style={
                  groupMode && isSelectedForGroup
                    ? {
                        borderColor: 'var(--sw-primary)',
                        backgroundColor: 'var(--sw-surface-high)',
                      }
                    : undefined
                }
              >
                <div className="flex gap-3">
                  {avatarUrls[ch.id] ? (
                    <img
                      src={avatarUrls[ch.id]}
                      alt={ch.name}
                      className="h-14 w-14 shrink-0 rounded-xl object-cover"
                    />
                  ) : (
                    <div
                      className="flex h-14 w-14 shrink-0 items-center justify-center rounded-xl text-base font-bold"
                      style={{
                        backgroundColor: 'var(--sw-primary-container)',
                        color: 'var(--sw-on-primary-container)',
                      }}
                    >
                      {ch.name.slice(0, 1)}
                    </div>
                  )}
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-sm font-semibold">{ch.name}</div>
                    <p
                      className="mt-1 line-clamp-2 text-xs"
                      style={{ color: 'var(--sw-text-muted)' }}
                    >
                      {ch.description || ch.scenario || '暂无角色设定简介'}
                    </p>
                  </div>
                </div>

                <div className="flex items-center gap-2 text-[11px]">
                  <span className="shrink-0" style={{ color: 'var(--sw-text-muted)' }}>
                    规则种族
                  </span>
                  <div className="min-w-0 flex-1">
                    <CharacterRaceSelect
                      compact
                      ariaLabel={`为角色 ${ch.name} 选择规则种族`}
                      value={ch.raceId}
                      onChange={(nextRaceId) => {
                        void saveCharacter({
                          ...ch,
                          raceId: nextRaceId,
                          updatedAt: Date.now(),
                        }).then(() => {
                          setNotice(
                            nextRaceId
                              ? `已为「${ch.name}」绑定种族（${nextRaceId}）`
                              : `已清除「${ch.name}」的种族绑定`,
                          );
                        });
                      }}
                    />
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-1.5">
                  {groupMode && (
                    <button
                      type="button"
                      onClick={toggleSelect}
                      className="sw-control flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium"
                      style={{
                        backgroundColor: isSelectedForGroup
                          ? 'var(--sw-primary)'
                          : 'var(--sw-surface)',
                        color: isSelectedForGroup ? 'var(--sw-on-primary)' : 'var(--sw-text)',
                      }}
                      data-testid={`select-group-char-${ch.id}`}
                    >
                      <Check className="h-3.5 w-3.5" />
                      {isSelectedForGroup ? '已入队' : '选入群聊'}
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => void handleStartChat(ch.id)}
                    className="sw-control flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium"
                    style={{ backgroundColor: 'var(--sw-primary)', color: 'var(--sw-on-primary)' }}
                  >
                    <MessageSquarePlus className="h-3.5 w-3.5" />
                    开聊
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleExport(ch, 'png')}
                    className="sw-control flex items-center gap-1 px-2 py-1.5 text-[11px]"
                    style={{ backgroundColor: 'var(--sw-surface)' }}
                  >
                    <Download className="h-3 w-3" />
                    PNG
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleExport(ch, 'json')}
                    className="sw-control flex items-center gap-1 px-2 py-1.5 text-[11px]"
                    style={{ backgroundColor: 'var(--sw-surface)' }}
                  >
                    <Download className="h-3 w-3" />
                    JSON
                  </button>
                  <button
                    type="button"
                    aria-label={`删除角色 ${ch.name}`}
                    onClick={() => void deleteCharacter(ch.id)}
                    className="sw-control ml-auto p-1.5"
                    style={{ color: 'var(--sw-error)' }}
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>
            );
          })}
        </section>
      )}
    </div>
  );
}
