import { z } from 'zod';
import type { BindingScope, RegexRule, RegexStage } from '../types/index.js';
import { RegexRuleSchema } from '../types/index.js';

export const STORYWEAVE_REGEX_FORMAT = 'storyweave.regex.v1' as const;

export interface RegexImportOptions {
  readonly idGenerator?: () => string;
  readonly now?: number;
  readonly scope?: BindingScope;
  readonly boundTargetId?: string | null;
}

export interface ImportedRegexBundle {
  readonly rules: RegexRule[];
  readonly sourceFormat: 'storyweave' | 'sillytavern';
}

export interface StoryWeaveRegexExport {
  readonly format: typeof STORYWEAVE_REGEX_FORMAT;
  readonly rules: RegexRule[];
}

export interface SillyTavernRegexScript {
  id: string;
  scriptName: string;
  findRegex: string;
  replaceString: string;
  trimStrings: string[];
  placement: number[];
  disabled: boolean;
  markdownOnly: boolean;
  promptOnly: boolean;
  runOnEdit: boolean;
  substituteRegex: number;
}

const NativeRegexBundleSchema = z.object({
  format: z.literal(STORYWEAVE_REGEX_FORMAT),
  rules: z.array(RegexRuleSchema),
});

let fallbackCounter = 0;
function defaultId(): string {
  fallbackCounter += 1;
  return `rx_${Date.now().toString(36)}_${fallbackCounter.toString(36)}`;
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

/**
 * 解析 SillyTavern 风格的 /pattern/flags 或纯 pattern 字符串，
 * 自动滤除非法标志位并去重，确保满足 RegexRuleSchema。
 */
export function parseRegexLiteral(raw: string): { pattern: string; flags: string } {
  const trimmed = raw.trim();
  if (trimmed.startsWith('/') && trimmed.length > 2) {
    const lastSlash = trimmed.lastIndexOf('/');
    if (lastSlash > 0) {
      const candidateFlags = trimmed.slice(lastSlash + 1);
      if (/^[a-zA-Z]*$/.test(candidateFlags)) {
        const pattern = trimmed.slice(1, lastSlash);
        const validFlags = Array.from(
          new Set(candidateFlags.split('').filter((ch) => 'gimsuy'.includes(ch))),
        ).join('');
        return { pattern: pattern || trimmed, flags: validFlags };
      }
    }
  }
  return { pattern: trimmed, flags: 'g' };
}

function mapStPlacementsToStages(rec: Record<string, unknown>): RegexStage[] {
  const markdownOnly = rec['markdownOnly'] === true;
  const promptOnly = rec['promptOnly'] === true;
  if (markdownOnly && !promptOnly) {
    return ['display'];
  }

  const rawPlacement = rec['placement'];
  const placements = Array.isArray(rawPlacement)
    ? rawPlacement.filter((p): p is number => typeof p === 'number')
    : [];

  const stages: RegexStage[] = [];
  if (placements.includes(1)) stages.push('input');
  if (placements.includes(2)) stages.push('output');
  if (stages.length === 0) stages.push('output');
  return stages;
}

/** 导入正则规则（支持 StoryWeave 原生包、SillyTavern 单对象或数组） */
export function importRegexRules(
  input: unknown,
  options: RegexImportOptions = {},
): ImportedRegexBundle {
  const raw = typeof input === 'string' ? (JSON.parse(input) as unknown) : input;
  const now = options.now ?? Date.now();
  const nextId = options.idGenerator ?? defaultId;

  const nativeParsed = NativeRegexBundleSchema.safeParse(raw);
  if (nativeParsed.success) {
    const rules = nativeParsed.data.rules.map((rule) =>
      RegexRuleSchema.parse({
        ...rule,
        id: nextId(),
        scope: options.scope ?? rule.scope,
        boundTargetId:
          options.boundTargetId !== undefined ? options.boundTargetId : rule.boundTargetId,
        updatedAt: now,
      }),
    );
    return { rules, sourceFormat: 'storyweave' };
  }

  const items = Array.isArray(raw) ? raw : asRecord(raw) ? [raw] : null;
  if (!items) {
    throw new Error('正则 JSON 必须为规则对象、规则数组或 StoryWeave 正则包');
  }

  const rules: RegexRule[] = [];
  items.forEach((item, index) => {
    const rec = asRecord(item);
    if (!rec) return;

    const rawPattern =
      typeof rec['findRegex'] === 'string'
        ? rec['findRegex']
        : typeof rec['pattern'] === 'string'
          ? rec['pattern']
          : '';
    if (!rawPattern.trim()) return;

    const { pattern, flags } =
      typeof rec['findRegex'] === 'string'
        ? parseRegexLiteral(rawPattern)
        : {
            pattern: rawPattern,
            flags:
              typeof rec['flags'] === 'string'
                ? Array.from(
                    new Set(rec['flags'].split('').filter((ch) => 'gimsuy'.includes(ch))),
                  ).join('')
                : 'g',
          };

    const baseName =
      (typeof rec['scriptName'] === 'string' && rec['scriptName'].trim()) ||
      (typeof rec['name'] === 'string' && rec['name'].trim()) ||
      `正则规则 ${index + 1}`;
    const replacement =
      typeof rec['replaceString'] === 'string'
        ? rec['replaceString']
        : typeof rec['replacement'] === 'string'
          ? rec['replacement']
          : '';
    const enabled = typeof rec['enabled'] === 'boolean' ? rec['enabled'] : rec['disabled'] !== true;

    const explicitStage = rec['stage'];
    const stages: RegexStage[] =
      explicitStage === 'input' || explicitStage === 'output' || explicitStage === 'display'
        ? [explicitStage]
        : mapStPlacementsToStages(rec);

    stages.forEach((stage, stageIdx) => {
      const name = stages.length > 1 ? `${baseName} (${stage})` : baseName;
      rules.push(
        RegexRuleSchema.parse({
          id: nextId(),
          name: name.slice(0, 160),
          pattern,
          replacement,
          flags,
          stage,
          scope: options.scope ?? 'global',
          boundTargetId: options.boundTargetId ?? null,
          order:
            typeof rec['order'] === 'number' && Number.isFinite(rec['order'])
              ? Math.round(rec['order'])
              : index * 10 + stageIdx,
          enabled,
          createdAt: now,
          updatedAt: now,
        }),
      );
    });
  });

  return { rules, sourceFormat: 'sillytavern' };
}

/** 导出为 StoryWeave 原生格式 */
export function exportRegexRulesNative(rules: readonly RegexRule[]): StoryWeaveRegexExport {
  return {
    format: STORYWEAVE_REGEX_FORMAT,
    rules: [...rules],
  };
}

/** 导出为 SillyTavern 兼容正则脚本数组 */
export function exportRegexRulesToSillyTavern(
  rules: readonly RegexRule[],
): SillyTavernRegexScript[] {
  return rules.map((rule) => ({
    id: rule.id,
    scriptName: rule.name,
    findRegex: `/${rule.pattern}/${rule.flags}`,
    replaceString: rule.replacement,
    trimStrings: [],
    placement: rule.stage === 'input' ? [1] : [2],
    disabled: !rule.enabled,
    markdownOnly: rule.stage === 'display',
    promptOnly: rule.stage !== 'display',
    runOnEdit: false,
    substituteRegex: 0,
  }));
}
