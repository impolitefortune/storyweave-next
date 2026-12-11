import { z } from 'zod';
import { EntityIdSchema, TimestampSchema, UsageCategorySchema } from './common.js';

/** 支持的 LLM 接入协议 */
export const ProviderProtocolSchema = z.enum([
  'openai_compatible',
  'anthropic',
  'gemini',
  'ollama',
]);
export type ProviderProtocol = z.infer<typeof ProviderProtocolSchema>;

/** 禁止通过普通自定义请求头携带的敏感鉴权头名称 */
const FORBIDDEN_AUTH_HEADERS = new Set([
  'authorization',
  'x-api-key',
  'api-key',
  'x-goog-api-key',
  'proxy-authorization',
]);

const SafeHttpUrlSchema = z
  .string()
  .trim()
  .url()
  .refine((val) => val.startsWith('http://') || val.startsWith('https://'), {
    message: '节点地址必须使用 http:// 或 https:// 协议',
  });

const SafeExtraHeadersSchema = z
  .record(z.string().trim().min(1), z.string())
  .default({})
  .superRefine((headers, ctx) => {
    for (const key of Object.keys(headers)) {
      if (FORBIDDEN_AUTH_HEADERS.has(key.toLowerCase())) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: [key],
          message: `禁止在 extraHeaders 中硬编码敏感鉴权头 "${key}"，密钥必须走 ISecretStore`,
        });
      }
    }
  });

/**
 * 模型服务商元数据：
 * 严禁存储明文 apiKey（strict 模式拒绝未知密钥字段），仅存 secretRefId 引用安全密钥库。
 */
export const ProviderSchema = z
  .object({
    id: EntityIdSchema,
    name: z.string().trim().min(1).max(120),
    protocol: ProviderProtocolSchema,
    baseUrl: SafeHttpUrlSchema,
    /** 指向 ISecretStore 的密钥引用 ID；本地免鉴权 Ollama 可为 null */
    secretRefId: EntityIdSchema.nullable().default(null),
    defaultModel: z.string().trim().min(1).max(200),
    extraHeaders: SafeExtraHeadersSchema,
    enabled: z.boolean().default(true),
    createdAt: TimestampSchema,
    updatedAt: TimestampSchema,
  })
  .strict();
export type Provider = z.infer<typeof ProviderSchema>;

/** 任务级模型路由槽位（3 个快捷聊天槽位 + 专项子任务槽位） */
export const ModelRouteSlotSchema = z.enum([
  'chat_slot_1',
  'chat_slot_2',
  'chat_slot_3',
  'memory_summary',
  'rule_arbiter',
  'director',
  'narrator',
  'studio',
]);
export type ModelRouteSlot = z.infer<typeof ModelRouteSlotSchema>;

/** 推理模型思考强度档位 */
export const ReasoningEffortSchema = z.enum(['none', 'low', 'medium', 'high']);
export type ReasoningEffort = z.infer<typeof ReasoningEffortSchema>;

/** 单次生成采样与协议参数 */
export const GenerationParamsSchema = z.object({
  temperature: z.number().min(0).max(2).optional(),
  topP: z.number().min(0).max(1).optional(),
  maxTokens: z.number().int().positive().max(1_000_000).optional(),
  presencePenalty: z.number().min(-2).max(2).optional(),
  frequencyPenalty: z.number().min(-2).max(2).optional(),
  reasoningEffort: ReasoningEffortSchema.optional(),
  thinkingBudget: z.number().int().nonnegative().max(200_000).optional(),
  stream: z.boolean().default(true),
});
export type GenerationParams = z.infer<typeof GenerationParamsSchema>;

/** 槽位到具体 Provider 与模型的映射记录 */
export const ModelRouteSchema = z.object({
  id: EntityIdSchema,
  slot: ModelRouteSlotSchema,
  providerId: EntityIdSchema,
  modelId: z.string().trim().min(1).max(200),
  params: GenerationParamsSchema.default({ stream: true }),
  updatedAt: TimestampSchema,
});
export type ModelRoute = z.infer<typeof ModelRouteSchema>;

/** 分维度 Token 与延迟统计日志 */
export const UsageLogSchema = z.object({
  id: EntityIdSchema,
  sessionId: EntityIdSchema.nullable().default(null),
  providerId: EntityIdSchema,
  modelId: z.string().trim().min(1).max(200),
  category: UsageCategorySchema,
  inputTokens: z.number().int().nonnegative(),
  cachedTokens: z.number().int().nonnegative().default(0),
  outputTokens: z.number().int().nonnegative(),
  latencyMs: z.number().int().nonnegative(),
  createdAt: TimestampSchema,
});
export type UsageLog = z.infer<typeof UsageLogSchema>;
