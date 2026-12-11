import type { Message } from '@storyweave/core';
import { describe, expect, it } from 'vitest';
import {
  collectSubtreeIds,
  getActiveSwipeContent,
  getSiblingBranches,
  planSwitchBranch,
  resolveActivePath,
} from './messageTree';

function makeMsg(
  id: string,
  parentId: string | null,
  activeChildId: string | null,
  content: string,
  createdAt: number,
): Message {
  return {
    id,
    sessionId: 'sess_1',
    parentId,
    activeChildId,
    role: parentId === null ? 'assistant' : 'user',
    speakerCharacterId: null,
    swipes: [{ content, createdAt }],
    activeSwipeIndex: 0,
    visibility: { mode: 'public' },
    statusSnapshot: null,
    debugTraceId: null,
    createdAt,
    updatedAt: createdAt,
  };
}

describe('多分支消息树算法 messageTree', () => {
  const tree: Message[] = [
    makeMsg('m0', null, 'm1b', '开场白', 100),
    makeMsg('m1a', 'm0', 'm2a', '分支A-玩家', 200),
    makeMsg('m2a', 'm1a', null, '分支A-回复', 300),
    makeMsg('m1b', 'm0', 'm2b', '分支B-玩家', 400),
    makeMsg('m2b', 'm1b', null, '分支B-回复', 500),
  ];

  it('应按 activeLeafId 与 activeChildId 准确解析活跃路径', () => {
    expect(resolveActivePath(tree, 'm2a').map((m) => m.id)).toEqual(['m0', 'm1a', 'm2a']);
    expect(resolveActivePath(tree, null).map((m) => m.id)).toEqual(['m0', 'm1b', 'm2b']);
  });

  it('应识别同父兄弟分支并在切换分支时自动落叶到该分支末尾', () => {
    const info = getSiblingBranches(tree, 'm1b');
    expect(info.siblings.map((m) => m.id)).toEqual(['m1a', 'm1b']);
    expect(info.currentIndex).toBe(1);

    const plan = planSwitchBranch(tree, 'm1a');
    expect(plan).toEqual({
      parentToUpdate: { id: 'm0', activeChildId: 'm1a' },
      newActiveLeafId: 'm2a',
    });
  });

  it('应准确收集整棵子树并读取活跃 Swipe 内容', () => {
    expect(collectSubtreeIds(tree, 'm1a')).toEqual(['m1a', 'm2a']);
    expect(collectSubtreeIds(tree, 'm0')).toEqual(['m0', 'm1a', 'm1b', 'm2a', 'm2b']);
    expect(getActiveSwipeContent(tree[0]!)).toBe('开场白');
  });
});
