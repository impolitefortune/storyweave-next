import { applyRegexPipeline, type RegexRule, type RegexStage } from '@storyweave/core';
import { Trash2 } from 'lucide-react';
import { useState } from 'react';
import { createEntityId } from '../../services/runtime';
import { useAppDataStore } from '../../stores/appDataStore';

interface RegexRulesPanelProps {
  readonly onNotice: (msg: string) => void;
}

export function RegexRulesPanel({ onNotice }: RegexRulesPanelProps) {
  const { regexRules, saveRegexRule, deleteRegexRule } = useAppDataStore();
  const [rxName, setRxName] = useState('');
  const [rxPattern, setRxPattern] = useState('');
  const [rxReplacement, setRxReplacement] = useState('');
  const [rxStage, setRxStage] = useState<RegexStage>('display');
  const [rxSample, setRxSample] = useState('<think>草稿</think>你好！');

  const handleAddRegex = async () => {
    if (!rxName.trim() || !rxPattern.trim()) return;
    const now = Date.now();
    const rule: RegexRule = {
      id: createEntityId('rx'),
      name: rxName.trim(),
      pattern: rxPattern,
      replacement: rxReplacement,
      flags: 'g',
      stage: rxStage,
      scope: 'global',
      boundTargetId: null,
      order: (regexRules.length + 1) * 10,
      enabled: true,
      createdAt: now,
      updatedAt: now,
    };
    await saveRegexRule(rule);
    setRxName('');
    setRxPattern('');
    setRxReplacement('');
    onNotice(`已添加正则「${rule.name}」`);
  };

  const regexPreview = applyRegexPipeline(rxSample, regexRules, { stage: rxStage });

  return (
    <section className="sw-card space-y-3 p-4">
      <div className="space-y-2">
        {regexRules.map((rule) => (
          <div
            key={rule.id}
            className="sw-control flex items-center justify-between gap-2 p-2.5 text-xs"
            style={{ backgroundColor: 'var(--sw-surface)' }}
          >
            <div className="min-w-0 flex-1">
              <div className="font-medium">
                {rule.name}{' '}
                <span className="text-[11px]" style={{ color: 'var(--sw-text-muted)' }}>
                  [{rule.stage} · {rule.scope}]
                </span>
              </div>
              <div
                className="truncate font-mono text-[11px]"
                style={{ color: 'var(--sw-text-muted)' }}
              >
                /{rule.pattern}/{rule.flags} → &quot;{rule.replacement}&quot;
              </div>
            </div>
            <div className="flex items-center gap-1.5">
              <input
                type="checkbox"
                checked={rule.enabled}
                onChange={(e) =>
                  void saveRegexRule({ ...rule, enabled: e.target.checked, updatedAt: Date.now() })
                }
              />
              <button
                type="button"
                aria-label={`删除正则 ${rule.name}`}
                onClick={() => void deleteRegexRule(rule.id)}
                className="p-1"
                style={{ color: 'var(--sw-error)' }}
              >
                <Trash2 className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>
        ))}
      </div>

      <div className="grid gap-2 sm:grid-cols-4">
        <input
          value={rxName}
          onChange={(e) => setRxName(e.target.value)}
          placeholder="规则名称"
          className="sw-control px-2.5 py-1.5 text-xs outline-none"
          style={{ backgroundColor: 'var(--sw-surface)' }}
        />
        <select
          value={rxStage}
          onChange={(e) => setRxStage(e.target.value as RegexStage)}
          className="sw-control px-2.5 py-1.5 text-xs outline-none"
          style={{ backgroundColor: 'var(--sw-surface)' }}
        >
          <option value="input">input（发送前）</option>
          <option value="output">output（落库前）</option>
          <option value="display">display（展示前）</option>
        </select>
        <input
          value={rxPattern}
          onChange={(e) => setRxPattern(e.target.value)}
          placeholder="正则 Pattern"
          className="sw-control px-2.5 py-1.5 font-mono text-xs outline-none"
          style={{ backgroundColor: 'var(--sw-surface)' }}
        />
        <input
          value={rxReplacement}
          onChange={(e) => setRxReplacement(e.target.value)}
          placeholder="替换为（留空即删除）"
          className="sw-control px-2.5 py-1.5 font-mono text-xs outline-none"
          style={{ backgroundColor: 'var(--sw-surface)' }}
        />
      </div>
      <button
        type="button"
        onClick={() => void handleAddRegex()}
        className="sw-control px-3 py-1.5 text-xs font-medium"
        style={{ backgroundColor: 'var(--sw-primary)', color: 'var(--sw-on-primary)' }}
      >
        添加正则规则
      </button>

      <div
        className="space-y-1.5 border-t pt-3 text-xs"
        style={{ borderColor: 'var(--sw-outline-variant)' }}
      >
        <div className="font-medium">实时匹配测试（按当前所选阶段 {rxStage}）</div>
        <input
          value={rxSample}
          onChange={(e) => setRxSample(e.target.value)}
          className="sw-control w-full px-2.5 py-1.5 text-xs outline-none"
          style={{ backgroundColor: 'var(--sw-surface)' }}
        />
        <div
          className="sw-control p-2 font-mono text-[11px]"
          style={{ backgroundColor: 'var(--sw-surface-low)' }}
        >
          结果：{regexPreview.text}
        </div>
      </div>
    </section>
  );
}
