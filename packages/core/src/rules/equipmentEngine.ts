import type { EquipmentDef, EquipmentModifier, StatusAttrDef } from '../types/session.js';
import { clampAttrValue } from './statusSchema.js';

export type EquipmentStackMode = 'base_percent_then_flat' | 'flat_then_percent';

export interface EquippedItemInput {
  equipment: EquipmentDef;
  /** 是否已启用/通电（默认 true；false 时不产生属性加成） */
  enabled?: boolean;
  /** 激活的档位名（若命中 equipment.variants 中的键，哪怕该档位为空数组 [] 也会真实覆盖基础修正） */
  activeVariant?: string;
}

export interface ModifierContribution {
  equipmentId: string;
  equipmentName: string;
  variant?: string;
  unit: 'FLAT' | 'PERCENT';
  value: number;
}

export interface EquipmentStatBreakdown {
  attrKey: string;
  base: number;
  flatSum: number;
  percentSum: number;
  unclampedEffective: number;
  effective: number;
  clamped: boolean;
  contributions: ModifierContribution[];
}

export interface EquipmentComputeOptions {
  /** 可选属性 Schema：提供后可在计算末尾按 [min, max] 钳制，并为缺失基础值的属性提供 initial 基准 */
  attributes?: readonly StatusAttrDef[];
  /**
   * 固定值（FLAT）与百分比（PERCENT）叠算模式（两者均严格满足装备顺序无关性）：
   * - 'base_percent_then_flat'（默认）：base * (1 + percentSum / 100) + flatSum
   * - 'flat_then_percent'：(base + flatSum) * (1 + percentSum / 100)
   */
  stackMode?: EquipmentStackMode;
  /** 是否在提供 attributes 时对有效值执行 [min, max] 钳制（默认 true） */
  clampToSchema?: boolean;
}

export interface EquipmentComputeResult {
  values: Record<string, number>;
  breakdown: Record<string, EquipmentStatBreakdown>;
}

export interface SlotConflict {
  slot: string;
  limit: number;
  equipmentIds: string[];
}

function cleanFloat(value: number): number {
  const rounded = Math.round(value * 1e9) / 1e9;
  return Object.is(rounded, -0) ? 0 : rounded;
}

/**
 * 解析单件装备当前实际生效的修正项列表：
 * 修复旧版 `.takeIf { it.isNotEmpty() } ?: base` 导致空档位（[]）无法清空基础修正的 Bug。
 */
export function resolveEquipmentModifiers(
  equipment: EquipmentDef,
  activeVariant?: string,
): { modifiers: readonly EquipmentModifier[]; resolvedVariant?: string } {
  if (
    activeVariant !== undefined &&
    equipment.variants &&
    Object.prototype.hasOwnProperty.call(equipment.variants, activeVariant)
  ) {
    return {
      modifiers: equipment.variants[activeVariant]!,
      resolvedVariant: activeVariant,
    };
  }
  return { modifiers: equipment.modifiers };
}

/**
 * 确定性装备属性聚合引擎：
 * 1. 严格区分 FLAT（加减固定值）与 PERCENT（百分比倍率），彻底修复旧版忽略单位一律按加法算的 Bug；
 * 2. 先按属性归集全部 FLAT 与 PERCENT，再统一运算，保证结果严格与装备排列顺序无关（无先加后乘漂移、无 ×1.1×1.1=×1.21 复利污染）；
 * 3. 支持启用状态开关（enabled=false 跳过）与显式空档位覆盖；
 * 4. 传入属性 Schema 时默认在最后一步做 [min, max] 钳制，并完整输出贡献明细供调试器透视。
 */
export function computeEquipmentStats(
  baseValues: Readonly<Record<string, number>>,
  equippedItems: readonly EquippedItemInput[],
  options: EquipmentComputeOptions = {},
): EquipmentComputeResult {
  const stackMode: EquipmentStackMode = options.stackMode ?? 'base_percent_then_flat';
  const clampToSchema = options.clampToSchema ?? true;
  const attrMap = new Map<string, StatusAttrDef>();
  if (options.attributes) {
    for (const attr of options.attributes) {
      attrMap.set(attr.key, attr);
    }
  }

  const contribMap = new Map<string, ModifierContribution[]>();
  const flatMap = new Map<string, number>();
  const percentMap = new Map<string, number>();

  for (const item of equippedItems) {
    if (item.enabled === false) {
      continue;
    }
    const { modifiers, resolvedVariant } = resolveEquipmentModifiers(
      item.equipment,
      item.activeVariant,
    );
    for (const mod of modifiers) {
      if (!Number.isFinite(mod.value)) continue;
      const list = contribMap.get(mod.attrKey) ?? [];
      list.push({
        equipmentId: item.equipment.id,
        equipmentName: item.equipment.name,
        ...(resolvedVariant !== undefined ? { variant: resolvedVariant } : {}),
        unit: mod.unit,
        value: mod.value,
      });
      contribMap.set(mod.attrKey, list);

      if (mod.unit === 'FLAT') {
        flatMap.set(mod.attrKey, cleanFloat((flatMap.get(mod.attrKey) ?? 0) + mod.value));
      } else {
        percentMap.set(mod.attrKey, cleanFloat((percentMap.get(mod.attrKey) ?? 0) + mod.value));
      }
    }
  }

  const allKeys = new Set<string>([...Object.keys(baseValues), ...contribMap.keys()]);
  const values: Record<string, number> = {};
  const breakdown: Record<string, EquipmentStatBreakdown> = {};

  for (const attrKey of allKeys) {
    const attrDef = attrMap.get(attrKey);
    const rawBase = baseValues[attrKey];
    const base =
      typeof rawBase === 'number' && Number.isFinite(rawBase) ? rawBase : (attrDef?.initial ?? 0);
    const flatSum = flatMap.get(attrKey) ?? 0;
    const percentSum = percentMap.get(attrKey) ?? 0;

    const unclampedEffective = cleanFloat(
      stackMode === 'flat_then_percent'
        ? (base + flatSum) * (1 + percentSum / 100)
        : base * (1 + percentSum / 100) + flatSum,
    );

    const effective =
      clampToSchema && attrDef ? clampAttrValue(unclampedEffective, attrDef) : unclampedEffective;

    values[attrKey] = effective;
    breakdown[attrKey] = {
      attrKey,
      base,
      flatSum,
      percentSum,
      unclampedEffective,
      effective,
      clamped: effective !== unclampedEffective,
      contributions: contribMap.get(attrKey) ?? [],
    };
  }

  return { values, breakdown };
}

/** 校验当前启用装备是否存在同槽位超限冲突（如重复穿戴两件盔甲） */
export function validateEquippedSlots(
  equippedItems: readonly EquippedItemInput[],
  slotLimits: Readonly<Record<string, number>> = {},
): SlotConflict[] {
  const bySlot = new Map<string, string[]>();
  for (const item of equippedItems) {
    if (item.enabled === false) continue;
    const slot = item.equipment.slot.trim();
    const list = bySlot.get(slot) ?? [];
    list.push(item.equipment.id);
    bySlot.set(slot, list);
  }

  const conflicts: SlotConflict[] = [];
  for (const [slot, equipmentIds] of bySlot.entries()) {
    const limit = Math.max(1, Math.floor(slotLimits[slot] ?? 1));
    if (equipmentIds.length > limit) {
      conflicts.push({ slot, limit, equipmentIds });
    }
  }
  return conflicts;
}
