import type { RegexRule, RegexStage } from '../types/index.js';
import type { MacroContext } from './macros.js';
import { expandMacros } from './macros.js';

export interface RegexPipelineOptions {
  readonly stage: RegexStage;
  readonly activeCharacterIds?: readonly string[];
  readonly sessionId?: string;
  readonly macroContext?: MacroContext;
}

export interface RegexPipelineResult {
  readonly text: string;
  readonly appliedRuleIds: string[];
  readonly diagnostics: string[];
}

function isRuleInScope(
  rule: RegexRule,
  stage: RegexStage,
  activeCharSet: ReadonlySet<string>,
  sessionId: string | undefined,
): boolean {
  if (!rule.enabled || rule.stage !== stage) return false;
  if (rule.scope === 'global') return true;
  if (rule.scope === 'character' && rule.boundTargetId && activeCharSet.has(rule.boundTargetId)) {
    return true;
  }
  if (
    rule.scope === 'session' &&
    rule.boundTargetId &&
    sessionId &&
    rule.boundTargetId === sessionId
  ) {
    return true;
  }
  return false;
}

/**
 * 三阶段正则替换管道（input / output / display）。
 * 严格按作用域过滤并按 order 升序执行；遇到非法正则表达式安全跳过并产出诊断，绝不中断会话。
 */
export function applyRegexPipeline(
  text: string,
  rules: readonly RegexRule[],
  options: RegexPipelineOptions,
): RegexPipelineResult {
  if (!text || rules.length === 0) {
    return { text, appliedRuleIds: [], diagnostics: [] };
  }

  const activeCharSet = new Set(options.activeCharacterIds ?? []);
  const eligible = rules
    .filter((r) => isRuleInScope(r, options.stage, activeCharSet, options.sessionId))
    .sort((a, b) => a.order - b.order || a.id.localeCompare(b.id));

  let current = text;
  const appliedRuleIds: string[] = [];
  const diagnostics: string[] = [];

  for (const rule of eligible) {
    const pattern = options.macroContext
      ? expandMacros(rule.pattern, options.macroContext)
      : rule.pattern;
    const replacement = options.macroContext
      ? expandMacros(rule.replacement, options.macroContext)
      : rule.replacement;

    let regex: RegExp;
    try {
      regex = new RegExp(pattern, rule.flags);
    } catch (err) {
      diagnostics.push(
        `正则规则 "${rule.name}" (${rule.stage}) 编译失败，已跳过: ${
          err instanceof Error ? err.message : String(err)
        }`,
      );
      continue;
    }

    try {
      const next = current.replace(regex, replacement);
      if (next !== current) {
        current = next;
        appliedRuleIds.push(rule.id);
      }
    } catch (err) {
      diagnostics.push(
        `正则规则 "${rule.name}" (${rule.stage}) 执行失败，已跳过: ${
          err instanceof Error ? err.message : String(err)
        }`,
      );
    }
  }

  return {
    text: current,
    appliedRuleIds,
    diagnostics,
  };
}
