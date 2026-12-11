import {
  applyRegexPipeline,
  toSandboxStatusPayload,
  type EngineMode,
  type Message,
  type RegexRule,
  type UiTemplate,
} from '@storyweave/core';
import {
  Check,
  ChevronLeft,
  ChevronRight,
  Copy,
  GitBranch,
  Lock,
  Pencil,
  RefreshCw,
  Trash2,
  X,
} from 'lucide-react';
import { useMemo, useState } from 'react';
import Markdown from 'react-markdown';
import { StatusSandboxCard } from '../../components/StatusSandboxCard';
import {
  getActiveSwipeContent,
  getActiveSwipeReasoning,
  type SiblingBranchInfo,
} from './messageTree';

interface ChatMessageItemProps {
  readonly message: Message;
  readonly speakerName: string;
  readonly privateVisibleNames?: readonly string[];
  readonly statusTemplate?: UiTemplate | null;
  readonly sessionMode?: EngineMode;
  readonly siblingInfo: SiblingBranchInfo;
  readonly regexRules: readonly RegexRule[];
  readonly activeCharacterIds: readonly string[];
  readonly isStreamingThis: boolean;
  readonly streamingText: string;
  readonly streamingReasoning: string;
  readonly isAnyGenerating: boolean;
  readonly onSwitchBranch: (targetSiblingId: string) => void;
  readonly onSwitchSwipe: (messageId: string, index: number) => void;
  readonly onRegenerate: (messageId: string) => void;
  readonly onEdit: (messageId: string, content: string, forkNewBranch: boolean) => void;
  readonly onForkAfter: (messageId: string) => void;
  readonly onDelete: (messageId: string) => void;
  readonly onLayoutChange?: () => void;
}

export function ChatMessageItem({
  message,
  speakerName,
  privateVisibleNames,
  statusTemplate,
  sessionMode = 'quick',
  siblingInfo,
  regexRules,
  activeCharacterIds,
  isStreamingThis,
  streamingText,
  streamingReasoning,
  isAnyGenerating,
  onSwitchBranch,
  onSwitchSwipe,
  onRegenerate,
  onEdit,
  onForkAfter,
  onDelete,
  onLayoutChange,
}: ChatMessageItemProps) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState('');
  const [copied, setCopied] = useState(false);

  const isUser = message.role === 'user';
  const rawContent = isStreamingThis ? streamingText : getActiveSwipeContent(message);
  const reasoning = isStreamingThis ? streamingReasoning : getActiveSwipeReasoning(message);

  const displayContent = applyRegexPipeline(rawContent, regexRules, {
    stage: 'display',
    activeCharacterIds,
    sessionId: message.sessionId,
  }).text;

  const hasBranches = siblingInfo.siblings.length > 1;
  const hasSwipes = message.swipes.length > 1;
  const isPrivateMsg = message.visibility.mode === 'private';

  const statusPayload = useMemo(
    () =>
      message.statusSnapshot && statusTemplate
        ? toSandboxStatusPayload(message.statusSnapshot, sessionMode)
        : null,
    [message.statusSnapshot, statusTemplate, sessionMode],
  );

  const startEdit = () => {
    setDraft(getActiveSwipeContent(message));
    setEditing(true);
  };

  const handleCopy = () => {
    void navigator.clipboard?.writeText(displayContent);
    setCopied(true);
    setTimeout(() => setCopied(false), 1200);
  };

  return (
    <article
      className={`flex flex-col gap-1.5 py-2 ${isUser ? 'items-end' : 'items-start'}`}
      data-message-id={message.id}
      data-message-role={message.role}
    >
      <div
        className="flex items-center gap-2 px-1 text-[11px]"
        style={{ color: 'var(--sw-text-muted)' }}
      >
        <span className="font-medium">{speakerName}</span>
        {isPrivateMsg && (
          <span
            className="inline-flex items-center gap-0.5 rounded-md px-1.5 py-0.5 text-[10px]"
            style={{ backgroundColor: 'rgba(217, 119, 6, 0.2)', color: '#f59e0b' }}
            data-testid="private-message-badge"
          >
            <Lock className="h-2.5 w-2.5" />仅
            {privateVisibleNames && privateVisibleNames.length > 0
              ? privateVisibleNames.join('、')
              : '指定角色'}
            可见
          </span>
        )}
        {hasBranches && (
          <span
            className="inline-flex items-center gap-0.5 rounded-md px-1.5 py-0.5"
            style={{ backgroundColor: 'var(--sw-surface-high)' }}
            data-testid="branch-switcher"
          >
            <GitBranch className="h-3 w-3" />
            <button
              type="button"
              aria-label="上一分支"
              disabled={siblingInfo.currentIndex <= 0 || isAnyGenerating}
              onClick={() => {
                const prev = siblingInfo.siblings[siblingInfo.currentIndex - 1];
                if (prev) onSwitchBranch(prev.id);
              }}
              className="disabled:opacity-30"
            >
              <ChevronLeft className="h-3 w-3" />
            </button>
            <span>
              {siblingInfo.currentIndex + 1}/{siblingInfo.siblings.length}
            </span>
            <button
              type="button"
              aria-label="下一分支"
              disabled={
                siblingInfo.currentIndex >= siblingInfo.siblings.length - 1 || isAnyGenerating
              }
              onClick={() => {
                const next = siblingInfo.siblings[siblingInfo.currentIndex + 1];
                if (next) onSwitchBranch(next.id);
              }}
              className="disabled:opacity-30"
            >
              <ChevronRight className="h-3 w-3" />
            </button>
          </span>
        )}
      </div>

      <div
        className="sw-card max-w-[92%] px-4 py-3 text-sm sm:max-w-[85%]"
        style={{
          backgroundColor: isUser ? 'var(--sw-primary-container)' : 'var(--sw-surface-high)',
          color: isUser ? 'var(--sw-on-primary-container)' : 'var(--sw-text)',
        }}
      >
        {reasoning && (
          <details
            className="sw-control mb-2.5 p-2 text-xs"
            style={{
              backgroundColor: 'var(--sw-surface-low)',
              color: 'var(--sw-text-muted)',
              border: 'var(--sw-border-width) solid var(--sw-outline-variant)',
            }}
          >
            <summary className="cursor-pointer select-none font-medium">深度思考过程</summary>
            <div className="mt-1.5 whitespace-pre-wrap">{reasoning}</div>
          </details>
        )}

        {editing ? (
          <div className="space-y-2">
            <textarea
              rows={4}
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              className="sw-control w-full min-w-[16rem] px-2.5 py-2 text-sm outline-none"
              style={{
                backgroundColor: 'var(--sw-surface)',
                color: 'var(--sw-text)',
                border: 'var(--sw-border-width) solid var(--sw-outline-variant)',
              }}
            />
            <div className="flex flex-wrap justify-end gap-1.5">
              <button
                type="button"
                onClick={() => setEditing(false)}
                className="sw-control flex items-center gap-1 px-2.5 py-1 text-xs"
                style={{ backgroundColor: 'var(--sw-surface)' }}
              >
                <X className="h-3 w-3" />
                取消
              </button>
              <button
                type="button"
                onClick={() => {
                  onEdit(message.id, draft, false);
                  setEditing(false);
                }}
                className="sw-control flex items-center gap-1 px-2.5 py-1 text-xs font-medium"
                style={{ backgroundColor: 'var(--sw-primary)', color: 'var(--sw-on-primary)' }}
              >
                <Check className="h-3 w-3" />
                保存修改
              </button>
              {isUser && (
                <button
                  type="button"
                  onClick={() => {
                    onEdit(message.id, draft, true);
                    setEditing(false);
                  }}
                  className="sw-control flex items-center gap-1 px-2.5 py-1 text-xs font-medium"
                  style={{
                    backgroundColor: 'var(--sw-surface)',
                    border: 'var(--sw-border-width) solid var(--sw-primary)',
                  }}
                >
                  <GitBranch className="h-3 w-3" />
                  存为新分支并重新回复
                </button>
              )}
            </div>
          </div>
        ) : (
          <div className="sw-markdown space-y-2 break-words">
            <Markdown>{displayContent || (isStreamingThis ? '…' : '')}</Markdown>
          </div>
        )}
      </div>

      {!isStreamingThis && statusTemplate && statusPayload && (
        <StatusSandboxCard
          template={statusTemplate}
          payload={statusPayload}
          {...(onLayoutChange ? { onHeightChange: onLayoutChange } : {})}
        />
      )}

      {!editing && !isStreamingThis && (
        <div
          className="flex flex-wrap items-center gap-1 px-1 text-[11px]"
          style={{ color: 'var(--sw-text-muted)' }}
        >
          {!isUser && (hasSwipes || !isAnyGenerating) && (
            <span
              className="inline-flex items-center gap-0.5 rounded px-1 py-0.5"
              style={{ backgroundColor: 'var(--sw-surface)' }}
              data-testid="swipe-controls"
            >
              {hasSwipes && (
                <>
                  <button
                    type="button"
                    aria-label="上一候选回复"
                    disabled={message.activeSwipeIndex <= 0 || isAnyGenerating}
                    onClick={() => onSwitchSwipe(message.id, message.activeSwipeIndex - 1)}
                    className="p-0.5 disabled:opacity-30"
                  >
                    <ChevronLeft className="h-3.5 w-3.5" />
                  </button>
                  <span className="px-0.5">
                    {message.activeSwipeIndex + 1}/{message.swipes.length}
                  </span>
                  <button
                    type="button"
                    aria-label="下一候选回复"
                    disabled={
                      message.activeSwipeIndex >= message.swipes.length - 1 || isAnyGenerating
                    }
                    onClick={() => onSwitchSwipe(message.id, message.activeSwipeIndex + 1)}
                    className="p-0.5 disabled:opacity-30"
                  >
                    <ChevronRight className="h-3.5 w-3.5" />
                  </button>
                </>
              )}
              <button
                type="button"
                aria-label="重新生成候选回复"
                title="重生成新候选 (Swipe)"
                disabled={isAnyGenerating}
                onClick={() => onRegenerate(message.id)}
                className="p-1 hover:opacity-80 disabled:opacity-30"
              >
                <RefreshCw className="h-3 w-3" />
              </button>
            </span>
          )}
          <button
            type="button"
            aria-label="复制内容"
            title="复制"
            onClick={handleCopy}
            className="rounded p-1 hover:opacity-80"
          >
            {copied ? <Check className="h-3 w-3" /> : <Copy className="h-3 w-3" />}
          </button>
          <button
            type="button"
            aria-label="编辑消息"
            title="编辑"
            disabled={isAnyGenerating}
            onClick={startEdit}
            className="rounded p-1 hover:opacity-80 disabled:opacity-30"
          >
            <Pencil className="h-3 w-3" />
          </button>
          <button
            type="button"
            aria-label="从此楼创建分支"
            title="从此楼创建新分支"
            disabled={isAnyGenerating}
            onClick={() => onForkAfter(message.id)}
            className="rounded p-1 hover:opacity-80 disabled:opacity-30"
          >
            <GitBranch className="h-3 w-3" />
          </button>
          <button
            type="button"
            aria-label="删除消息"
            title="删除消息及后续分支"
            disabled={isAnyGenerating}
            onClick={() => onDelete(message.id)}
            className="rounded p-1 hover:opacity-80 disabled:opacity-30"
            style={{ color: 'var(--sw-error)' }}
          >
            <Trash2 className="h-3 w-3" />
          </button>
        </div>
      )}
    </article>
  );
}
