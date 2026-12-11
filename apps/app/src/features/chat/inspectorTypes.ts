export interface SettlementStatRow {
  readonly key: string;
  readonly base?: number;
  readonly effective?: number;
}

export interface SettlementDecayItem {
  readonly key: string;
  readonly label: string;
  readonly previous: number;
  readonly next: number;
  readonly delta: number;
  readonly clamped: boolean;
  readonly thresholdCrossed: boolean;
  readonly thresholdLabel?: string;
}

export interface SettlementCycleItem {
  readonly cycleId: string;
  readonly cycleName: string;
  readonly phaseName: string;
  readonly remainingInPhase: number;
  readonly totalPeriod: number;
  readonly cycleNumber: number;
}

export interface SettlementAcceptedChange {
  readonly targetKey: string;
  readonly source: string;
  readonly value: string;
  readonly clamped: boolean;
  readonly reason: string;
}

export interface SettlementRejectedChange {
  readonly targetKey: string;
  readonly source: string;
  readonly code: string;
  readonly message: string;
}

export interface SettlementFormulaTrace {
  readonly key: string;
  readonly targetKey: string;
  readonly expression: string;
  readonly ok: boolean;
  readonly value?: number;
  readonly code?: string;
  readonly error?: string;
  readonly warnings: readonly string[];
}

export interface SettlementActionVerdict {
  readonly allowed: boolean;
  readonly kind: string;
  readonly message: string;
  readonly matchedRuleId?: string;
}

export interface SettlementActionIntent {
  readonly type: string;
  readonly summary: string;
}

export interface SettlementIssue {
  readonly severity: string;
  readonly key: string;
  readonly message: string;
}

export interface ParsedRuleSettlement {
  readonly turn: number;
  readonly statRows: readonly SettlementStatRow[];
  readonly decayChanges: readonly SettlementDecayItem[];
  readonly cycles: readonly SettlementCycleItem[];
  readonly conflictOrder: readonly string[];
  readonly acceptedChanges: readonly SettlementAcceptedChange[];
  readonly rejectedChanges: readonly SettlementRejectedChange[];
  readonly formulaTraces: readonly SettlementFormulaTrace[];
  readonly actionIntent?: SettlementActionIntent;
  readonly actionVerdict?: SettlementActionVerdict;
  readonly issues: readonly SettlementIssue[];
}

function asRecord(v: unknown): Record<string, unknown> | null {
  return v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
}

function asNumberRecord(v: unknown): Record<string, number> {
  const rec = asRecord(v);
  if (!rec) return {};
  const out: Record<string, number> = {};
  for (const [k, val] of Object.entries(rec)) {
    if (typeof val === 'number' && Number.isFinite(val)) out[k] = val;
  }
  return out;
}

/** 安全将 TurnTrace.ruleSettlement 的宽类型 JSON 解析为强类型可视化视图 */
export function parseRuleSettlementView(
  raw: Record<string, unknown> | null | undefined,
): ParsedRuleSettlement | null {
  const rec = asRecord(raw);
  if (!rec) return null;

  const turn = typeof rec.turn === 'number' && Number.isFinite(rec.turn) ? rec.turn : 0;
  const baseValues = asNumberRecord(rec.baseValues);
  const effectiveValues = asNumberRecord(rec.effectiveValues);

  const statKeys = Array.from(
    new Set([...Object.keys(baseValues), ...Object.keys(effectiveValues)]),
  );
  const statRows: SettlementStatRow[] = statKeys.map((key) => ({
    key,
    ...(baseValues[key] !== undefined ? { base: baseValues[key] } : {}),
    ...(effectiveValues[key] !== undefined ? { effective: effectiveValues[key] } : {}),
  }));

  const decayChanges: SettlementDecayItem[] = Array.isArray(rec.decayChanges)
    ? rec.decayChanges
        .map((item): SettlementDecayItem | null => {
          const d = asRecord(item);
          if (!d || typeof d.key !== 'string') return null;
          return {
            key: d.key,
            label: typeof d.label === 'string' ? d.label : d.key,
            previous: typeof d.previous === 'number' ? d.previous : 0,
            next: typeof d.next === 'number' ? d.next : 0,
            delta: typeof d.delta === 'number' ? d.delta : 0,
            clamped: d.clamped === true,
            thresholdCrossed: d.thresholdCrossed === true,
            ...(typeof d.thresholdLabel === 'string' ? { thresholdLabel: d.thresholdLabel } : {}),
          };
        })
        .filter((x): x is SettlementDecayItem => x !== null)
    : [];

  const cycles: SettlementCycleItem[] = Array.isArray(rec.cycles)
    ? rec.cycles
        .map((item): SettlementCycleItem | null => {
          const c = asRecord(item);
          if (!c || typeof c.phaseName !== 'string') return null;
          return {
            cycleId: typeof c.cycleId === 'string' ? c.cycleId : 'cycle',
            cycleName: typeof c.cycleName === 'string' ? c.cycleName : String(c.cycleId ?? '周期'),
            phaseName: c.phaseName,
            remainingInPhase: typeof c.remainingInPhase === 'number' ? c.remainingInPhase : 0,
            totalPeriod: typeof c.totalPeriod === 'number' ? c.totalPeriod : 0,
            cycleNumber: typeof c.cycleNumber === 'number' ? c.cycleNumber : 1,
          };
        })
        .filter((x): x is SettlementCycleItem => x !== null)
    : [];

  const conflictRec = asRecord(rec.conflictResolution);
  const conflictOrder = Array.isArray(conflictRec?.conflictOrder)
    ? conflictRec.conflictOrder.filter((s): s is string => typeof s === 'string')
    : [];

  const acceptedRec = asRecord(conflictRec?.accepted);
  const acceptedChanges: SettlementAcceptedChange[] = acceptedRec
    ? Object.values(acceptedRec)
        .map((item): SettlementAcceptedChange | null => {
          const a = asRecord(item);
          if (!a || typeof a.targetKey !== 'string') return null;
          return {
            targetKey: a.targetKey,
            source: typeof a.source === 'string' ? a.source : 'unknown',
            value: String(a.value ?? ''),
            clamped: a.clamped === true,
            reason: typeof a.reason === 'string' ? a.reason : '',
          };
        })
        .filter((x): x is SettlementAcceptedChange => x !== null)
    : [];

  const rejectedChanges: SettlementRejectedChange[] = Array.isArray(conflictRec?.rejected)
    ? conflictRec.rejected
        .map((item): SettlementRejectedChange | null => {
          const r = asRecord(item);
          if (!r || typeof r.targetKey !== 'string') return null;
          return {
            targetKey: r.targetKey,
            source: typeof r.source === 'string' ? r.source : 'unknown',
            code: typeof r.code === 'string' ? r.code : 'REJECTED',
            message: typeof r.message === 'string' ? r.message : '',
          };
        })
        .filter((x): x is SettlementRejectedChange => x !== null)
    : [];

  const formulaTraces: SettlementFormulaTrace[] = Array.isArray(rec.formulaTraces)
    ? rec.formulaTraces
        .map((item): SettlementFormulaTrace | null => {
          const f = asRecord(item);
          if (!f || typeof f.key !== 'string') return null;
          return {
            key: f.key,
            targetKey: typeof f.targetKey === 'string' ? f.targetKey : f.key,
            expression: typeof f.expression === 'string' ? f.expression : '',
            ok: f.ok === true,
            ...(typeof f.value === 'number' ? { value: f.value } : {}),
            ...(typeof f.code === 'string' ? { code: f.code } : {}),
            ...(typeof f.error === 'string' ? { error: f.error } : {}),
            warnings: Array.isArray(f.warnings)
              ? f.warnings.filter((w): w is string => typeof w === 'string')
              : [],
          };
        })
        .filter((x): x is SettlementFormulaTrace => x !== null)
    : [];

  const intentRec = asRecord(rec.actionIntent);
  let actionIntent: SettlementActionIntent | undefined;
  if (intentRec && typeof intentRec.type === 'string') {
    if (intentRec.type === 'move' && typeof intentRec.targetLocationId === 'string') {
      actionIntent = { type: 'move', summary: `移动至 ${intentRec.targetLocationId}` };
    } else {
      const tags = Array.isArray(intentRec.actionTags)
        ? intentRec.actionTags.filter((t): t is string => typeof t === 'string')
        : [];
      actionIntent = {
        type: intentRec.type,
        summary:
          tags.length > 0 ? `标签: ${tags.join(', ')}` : String(intentRec.text ?? '普通行动'),
      };
    }
  }

  const verdictRec = asRecord(rec.actionVerdict);
  const actionVerdict: SettlementActionVerdict | undefined =
    verdictRec && typeof verdictRec.allowed === 'boolean'
      ? {
          allowed: verdictRec.allowed,
          kind: typeof verdictRec.kind === 'string' ? verdictRec.kind : 'ACT',
          message: typeof verdictRec.message === 'string' ? verdictRec.message : '',
          ...(typeof verdictRec.matchedRuleId === 'string'
            ? { matchedRuleId: verdictRec.matchedRuleId }
            : {}),
        }
      : undefined;

  const issues: SettlementIssue[] = Array.isArray(rec.issues)
    ? rec.issues
        .map((item): SettlementIssue | null => {
          const iss = asRecord(item);
          if (!iss || typeof iss.message !== 'string') return null;
          return {
            severity: typeof iss.severity === 'string' ? iss.severity : 'warning',
            key:
              typeof iss.path === 'string'
                ? iss.path
                : typeof iss.key === 'string'
                  ? iss.key
                  : 'rule',
            message: iss.message,
          };
        })
        .filter((x): x is SettlementIssue => x !== null)
    : [];

  return {
    turn,
    statRows,
    decayChanges,
    cycles,
    conflictOrder,
    acceptedChanges,
    rejectedChanges,
    formulaTraces,
    ...(actionIntent ? { actionIntent } : {}),
    ...(actionVerdict ? { actionVerdict } : {}),
    issues,
  };
}

export function describeAgentRole(agent: string): {
  readonly label: string;
  readonly stage: string;
} {
  if (agent === 'rule_arbiter') return { label: '规则裁决代理', stage: '规则阶段' };
  if (agent === 'director') return { label: '导演选人代理', stage: '导演阶段' };
  if (agent === 'narrator') return { label: '独立旁白代理', stage: '旁白收束' };
  if (agent.startsWith('character:')) {
    return { label: `角色 · ${agent.slice('character:'.length)}`, stage: '角色推演' };
  }
  if (agent.startsWith('tool:')) {
    return { label: `工具 · ${agent.slice('tool:'.length)}`, stage: '工具调用' };
  }
  return { label: agent, stage: '执行代理' };
}

export function formatConflictSource(source: string): string {
  if (source === 'manual') return '人工设定';
  if (source === 'hard_rule') return '硬规则';
  if (source === 'ai_proposal') return 'AI 提案';
  return source;
}
