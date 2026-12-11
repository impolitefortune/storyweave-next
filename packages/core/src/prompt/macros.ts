import type { NarrativePerspective } from '../types/index.js';

export interface MacroContext {
  readonly userName?: string;
  readonly charName?: string;
  readonly personaDescription?: string;
  readonly perspective?: NarrativePerspective;
}

const MACRO_PATTERN = /\{\{\s*(user|char|persona|perspective)\s*\}\}|<(USER|BOT)>/gi;

/** 将叙事人称枚举转换为清晰的中文写作指导描述 */
export function describePerspective(perspective: NarrativePerspective, userName = '用户'): string {
  switch (perspective) {
    case 'first':
      return `以角色第一人称“我”展开叙述与对白，称呼对方为“你”或“${userName}”。`;
    case 'second':
      return `以第二人称“你”指代${userName}的在场视角，同时自然描写角色自身的动作、神态与语言。`;
    case 'third':
      return `以第三人称全知/限知小说体叙述，使用角色姓名与“${userName}”展开镜头描写。`;
  }
}

/**
 * 单遍模板宏替换：一次性替换所有宏，避免用户或角色名称中自带宏字样导致二次注入。
 */
export function expandMacros(text: string, context: MacroContext = {}): string {
  if (!text) return text;

  const userName = context.userName?.trim() || '用户';
  const charName = context.charName?.trim() || '角色';
  const personaDescription = context.personaDescription?.trim() || '';
  const perspectiveDesc = describePerspective(context.perspective ?? 'second', userName);

  return text.replace(MACRO_PATTERN, (match, braceKey?: string, angleKey?: string) => {
    const key = (braceKey ?? angleKey ?? '').toLowerCase();
    switch (key) {
      case 'user':
        return userName;
      case 'char':
      case 'bot':
        return charName;
      case 'persona':
        return personaDescription;
      case 'perspective':
        return perspectiveDesc;
      default:
        return match;
    }
  });
}
