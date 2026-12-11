export type NavGroup = 'core' | 'narrative' | 'advanced';

export interface NavItem {
  readonly path: string;
  readonly label: string;
  readonly group: NavGroup;
  readonly plannedPhase: string;
  readonly summary: string;
}

export const NAV_GROUP_LABELS: Record<NavGroup, string> = {
  core: '常用',
  narrative: '叙事与规则内核',
  advanced: '生态与设置',
};

export const NAV_ITEMS: readonly NavItem[] = [
  {
    path: '/',
    label: '对话大厅',
    group: 'core',
    plannedPhase: 'Phase 0 / Phase 2',
    summary: '多分支流式对话、快捷参数浮层与上下文透视器',
  },
  {
    path: '/characters',
    label: '角色卡库',
    group: 'core',
    plannedPhase: 'Phase 2',
    summary: '兼容 CharaV2/V3 PNG 与 JSON 导入导出，支持群聊编组',
  },
  {
    path: '/memory',
    label: '记忆系统',
    group: 'core',
    plannedPhase: 'Phase 5',
    summary: '滑动窗口、增量摘要任务队列与公开/私有记忆检索',
  },
  {
    path: '/rules',
    label: '规则与种族',
    group: 'narrative',
    plannedPhase: 'Phase 3 / Phase 4',
    summary: '确定性公式、属性 Schema、种族覆写、周期与冲突裁决',
  },
  {
    path: '/templates',
    label: '状态栏模板',
    group: 'narrative',
    plannedPhase: 'Phase 4',
    summary: '沙箱 HTML + JSON 状态栏，支持规则引擎真源实时驱动',
  },
  {
    path: '/studio',
    label: 'AI 创作工坊',
    group: 'narrative',
    plannedPhase: 'Phase 5',
    summary: '对话式生成角色卡、世界书、跑团规则包与状态栏，实时预览一键开玩',
  },
  {
    path: '/worldbook',
    label: '世界书',
    group: 'advanced',
    plannedPhase: 'Phase 2',
    summary: '关键词/正则扫描、深度控制、概率触发与作用范围管理',
  },
  {
    path: '/presets',
    label: '模块化预设',
    group: 'advanced',
    plannedPhase: 'Phase 2',
    summary: '原创独立中文提示词模块，支持自由开关、排序与分享',
  },
  {
    path: '/tools',
    label: '工具扩展',
    group: 'advanced',
    plannedPhase: 'Phase 5',
    summary: '原文关键词检索、确定性抽签掷骰与可选联网搜索',
  },
  {
    path: '/analytics',
    label: '用量统计',
    group: 'advanced',
    plannedPhase: 'Phase 2 / Phase 5',
    summary: '分维度统计 Input / Cached / Output Token 消耗与缓存命中率',
  },
  {
    path: '/settings',
    label: '系统设置',
    group: 'advanced',
    plannedPhase: 'Phase 1 / Phase 6',
    summary: '人设管理、安全密钥库、多 Provider 路由与加密备份同步',
  },
];
