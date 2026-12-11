/** 脱敏替换占位符 */
export const REDACTED_VALUE = '[REDACTED]';

const SENSITIVE_KEY_PATTERN = /(api[-_]?key|authorization|secret|token|password|credential)/i;

const SECRET_TEXT_PATTERNS: readonly RegExp[] = [
  /Bearer\s+[A-Za-z0-9._~+/=-]{6,}/gi,
  /\bsk-ant-[A-Za-z0-9_-]{8,}\b/g,
  /\bsk-[A-Za-z0-9_-]{8,}\b/g,
  /\bAIza[0-9A-Za-z_-]{16,}\b/g,
  /((?:api[-_]?key|x-api-key|x-goog-api-key|authorization)\s*[:=]\s*["']?)([^\s"',;{}]+)/gi,
];

function escapeRegExp(literal: string): string {
  return literal.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * 清洗任意文本中的 API Key、Bearer Token 与显式传入的已知密钥，
 * 确保报错、调试日志和 TurnTrace 绝不泄露凭证。
 */
export function sanitizeText(input: string, knownSecrets: readonly string[] = []): string {
  let output = input;

  // 先按长度降序精确遮蔽调用方已知的明文密钥，防止子串残留
  const orderedSecrets = [...new Set(knownSecrets.filter((s) => s.length >= 4))].sort(
    (a, b) => b.length - a.length,
  );
  for (const secret of orderedSecrets) {
    output = output.replace(new RegExp(escapeRegExp(secret), 'g'), REDACTED_VALUE);
  }

  for (const pattern of SECRET_TEXT_PATTERNS) {
    output = output.replace(pattern, (match, prefix?: string) => {
      if (typeof prefix === 'string' && prefix.length > 0) {
        return `${prefix}${REDACTED_VALUE}`;
      }
      if (/^bearer\s+/i.test(match)) {
        return `Bearer ${REDACTED_VALUE}`;
      }
      return REDACTED_VALUE;
    });
  }

  return output;
}

/** 深度克隆并脱敏任意结构化对象（防日志与导入导出泄露密钥） */
export function sanitizeValue<T>(value: T, knownSecrets: readonly string[] = []): T {
  const seen = new WeakSet<object>();

  function walk(node: unknown): unknown {
    if (typeof node === 'string') {
      return sanitizeText(node, knownSecrets);
    }
    if (node === null || typeof node !== 'object') {
      return node;
    }
    if (seen.has(node)) {
      return '[Circular]';
    }
    seen.add(node);

    if (Array.isArray(node)) {
      return node.map((item) => walk(item));
    }

    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(node as Record<string, unknown>)) {
      if (SENSITIVE_KEY_PATTERN.test(k) && typeof v === 'string' && v.length > 0) {
        out[k] = REDACTED_VALUE;
      } else {
        out[k] = walk(v);
      }
    }
    return out;
  }

  return walk(value) as T;
}
