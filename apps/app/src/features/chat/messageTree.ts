import type { Message } from '@storyweave/core';

export interface SiblingBranchInfo {
  readonly siblings: Message[];
  readonly currentIndex: number;
}

export interface BranchSwitchPlan {
  readonly parentToUpdate?: { readonly id: string; readonly activeChildId: string };
  readonly newActiveLeafId: string;
}

/** 提取单条消息当前激活 Swipe 文本 */
export function getActiveSwipeContent(msg: Message): string {
  return msg.swipes[msg.activeSwipeIndex]?.content ?? msg.swipes[0]?.content ?? '';
}

/** 提取单条消息当前激活 Swipe 推理内容（若有） */
export function getActiveSwipeReasoning(msg: Message): string | undefined {
  return msg.swipes[msg.activeSwipeIndex]?.reasoning;
}

function sortByCreatedAsc(list: readonly Message[]): Message[] {
  return [...list].sort((a, b) => a.createdAt - b.createdAt || a.id.localeCompare(b.id));
}

/** 构建 parentId -> 子节点列表映射 */
export function buildChildrenMap(messages: readonly Message[]): Map<string | null, Message[]> {
  const map = new Map<string | null, Message[]>();
  for (const msg of messages) {
    const key = msg.parentId ?? null;
    const list = map.get(key) ?? [];
    list.push(msg);
    map.set(key, list);
  }
  for (const [k, list] of map.entries()) {
    map.set(k, sortByCreatedAsc(list));
  }
  return map;
}

/**
 * 解析当前活跃分支的线性消息路径：
 * 1. 若提供了有效的 activeLeafId，从该叶节点一路向上回溯到根节点（确保与会话指针 100% 一致）；
 * 2. 否则从根节点出发，沿每节点的 activeChildId（缺省取最新子节点）向下走到叶节点。
 */
export function resolveActivePath(
  messages: readonly Message[],
  activeLeafId?: string | null,
): Message[] {
  if (messages.length === 0) return [];
  const byId = new Map<string, Message>();
  for (const msg of messages) byId.set(msg.id, msg);

  if (activeLeafId && byId.has(activeLeafId)) {
    const reversed: Message[] = [];
    const visited = new Set<string>();
    let cursor: Message | undefined = byId.get(activeLeafId);
    while (cursor && !visited.has(cursor.id)) {
      visited.add(cursor.id);
      reversed.push(cursor);
      cursor = cursor.parentId ? byId.get(cursor.parentId) : undefined;
    }
    return reversed.reverse();
  }

  const childrenMap = buildChildrenMap(messages);
  const roots = childrenMap.get(null) ?? [];
  const start = roots[roots.length - 1];
  if (!start) return [];

  const path: Message[] = [];
  const visited = new Set<string>();
  let curr: Message | undefined = start;
  while (curr && !visited.has(curr.id)) {
    visited.add(curr.id);
    path.push(curr);
    const kids: Message[] = childrenMap.get(curr.id) ?? [];
    if (kids.length === 0) break;
    const preferred: Message | undefined = curr.activeChildId
      ? byId.get(curr.activeChildId)
      : undefined;
    curr = preferred && preferred.parentId === curr.id ? preferred : kids[kids.length - 1];
  }
  return path;
}

/** 查询指定消息的同父级兄弟分支列表及当前索引 */
export function getSiblingBranches(
  messages: readonly Message[],
  messageId: string,
): SiblingBranchInfo {
  const target = messages.find((m) => m.id === messageId);
  if (!target) return { siblings: [], currentIndex: -1 };
  const parentKey = target.parentId ?? null;
  const siblings = sortByCreatedAsc(messages.filter((m) => (m.parentId ?? null) === parentKey));
  const currentIndex = siblings.findIndex((m) => m.id === messageId);
  return { siblings, currentIndex };
}

/**
 * 切换到目标兄弟分支：
 * 更新其父节点 activeChildId，并沿目标分支子树向下定位最新活跃叶节点。
 */
export function planSwitchBranch(
  messages: readonly Message[],
  targetSiblingId: string,
): BranchSwitchPlan | null {
  const byId = new Map<string, Message>();
  for (const m of messages) byId.set(m.id, m);
  const target = byId.get(targetSiblingId);
  if (!target) return null;

  const childrenMap = buildChildrenMap(messages);
  const visited = new Set<string>();
  let leaf: Message = target;
  while (!visited.has(leaf.id)) {
    visited.add(leaf.id);
    const kids = childrenMap.get(leaf.id) ?? [];
    if (kids.length === 0) break;
    const next = leaf.activeChildId ? byId.get(leaf.activeChildId) : undefined;
    leaf = next && next.parentId === leaf.id ? next : kids[kids.length - 1]!;
  }

  return {
    ...(target.parentId
      ? { parentToUpdate: { id: target.parentId, activeChildId: target.id } }
      : {}),
    newActiveLeafId: leaf.id,
  };
}

/** 收集某节点及其全部后代 ID（用于安全删除整棵分支子树） */
export function collectSubtreeIds(messages: readonly Message[], rootId: string): string[] {
  const childrenMap = buildChildrenMap(messages);
  const result: string[] = [];
  const queue: string[] = [rootId];
  const seen = new Set<string>();

  while (queue.length > 0) {
    const id = queue.shift()!;
    if (seen.has(id)) continue;
    seen.add(id);
    result.push(id);
    const kids = childrenMap.get(id) ?? [];
    for (const kid of kids) queue.push(kid.id);
  }
  return result;
}
