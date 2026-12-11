import type { AbortSignalLike } from '../types/common.js';
import { LlmAbortedError } from './types.js';

export interface SseEvent {
  readonly event: string;
  readonly data: string;
  readonly id?: string;
}

/**
 * 零依赖、跨运行时增量 UTF-8 解码器：
 * 正确缓存跨 chunk 截断的 2/3/4 字节序列（中文、Emoji），不依赖 DOM TextDecoder。
 */
export class Utf8StreamDecoder {
  private pending: number[] = [];

  decode(chunk: Uint8Array, flush = false): string {
    const bytes = this.pending.length > 0 ? concatBytes(this.pending, chunk) : chunk;
    this.pending = [];

    const codePoints: number[] = [];
    let i = 0;
    while (i < bytes.length) {
      const b0 = bytes[i]!;
      if (b0 < 0x80) {
        codePoints.push(b0);
        i += 1;
        continue;
      }

      let seqLen = 0;
      let cp = 0;
      if ((b0 & 0xe0) === 0xc0) {
        seqLen = 2;
        cp = b0 & 0x1f;
      } else if ((b0 & 0xf0) === 0xe0) {
        seqLen = 3;
        cp = b0 & 0x0f;
      } else if ((b0 & 0xf8) === 0xf0) {
        seqLen = 4;
        cp = b0 & 0x07;
      } else {
        codePoints.push(0xfffd);
        i += 1;
        continue;
      }

      if (i + seqLen > bytes.length) {
        if (!flush) {
          for (let j = i; j < bytes.length; j += 1) {
            this.pending.push(bytes[j]!);
          }
          break;
        }
        codePoints.push(0xfffd);
        break;
      }

      let valid = true;
      for (let k = 1; k < seqLen; k += 1) {
        const bk = bytes[i + k]!;
        if ((bk & 0xc0) !== 0x80) {
          valid = false;
          break;
        }
        cp = (cp << 6) | (bk & 0x3f);
      }

      if (!valid || cp > 0x10ffff || (cp >= 0xd800 && cp <= 0xdfff)) {
        codePoints.push(0xfffd);
        i += 1;
      } else {
        codePoints.push(cp);
        i += seqLen;
      }
    }

    return codePointsToString(codePoints);
  }
}

function concatBytes(prefix: readonly number[], chunk: Uint8Array): Uint8Array {
  const merged = new Uint8Array(prefix.length + chunk.length);
  for (let i = 0; i < prefix.length; i += 1) {
    merged[i] = prefix[i]!;
  }
  merged.set(chunk, prefix.length);
  return merged;
}

function codePointsToString(points: readonly number[]): string {
  if (points.length === 0) return '';
  // 分批调用避免超长块触发函数参数栈上限
  const CHUNK_SIZE = 4096;
  let result = '';
  for (let i = 0; i < points.length; i += CHUNK_SIZE) {
    result += String.fromCodePoint(...points.slice(i, i + CHUNK_SIZE));
  }
  return result;
}

/**
 * 严格增量 SSE 解析器：
 * 兼容 \r\n / \n、多行 data:、心跳注释、跨 chunk 截断中文与 AbortSignal 立即中断。
 */
export async function* parseSseStream(
  chunks: AsyncIterable<Uint8Array | string>,
  signal?: AbortSignalLike,
): AsyncGenerator<SseEvent> {
  const decoder = new Utf8StreamDecoder();
  let lineBuffer = '';
  let eventName = 'message';
  let dataLines: string[] = [];
  let eventId: string | undefined;

  const emitPending = (): SseEvent | null => {
    if (dataLines.length === 0) {
      eventName = 'message';
      eventId = undefined;
      return null;
    }
    const evt: SseEvent = {
      event: eventName || 'message',
      data: dataLines.join('\n'),
      ...(eventId !== undefined ? { id: eventId } : {}),
    };
    eventName = 'message';
    dataLines = [];
    eventId = undefined;
    return evt;
  };

  const processLine = (rawLine: string): SseEvent | null => {
    const line = rawLine.endsWith('\r') ? rawLine.slice(0, -1) : rawLine;
    if (line === '') {
      return emitPending();
    }
    if (line.startsWith(':')) {
      return null;
    }
    const colonIdx = line.indexOf(':');
    const field = colonIdx === -1 ? line : line.slice(0, colonIdx);
    let value = colonIdx === -1 ? '' : line.slice(colonIdx + 1);
    if (value.startsWith(' ')) {
      value = value.slice(1);
    }

    if (field === 'event') {
      eventName = value;
    } else if (field === 'data') {
      dataLines.push(value);
    } else if (field === 'id') {
      eventId = value;
    }
    return null;
  };

  for await (const chunk of chunks) {
    if (signal?.aborted) {
      throw new LlmAbortedError();
    }
    const text = typeof chunk === 'string' ? chunk : decoder.decode(chunk, false);
    lineBuffer += text;

    let newlineIdx = lineBuffer.indexOf('\n');
    while (newlineIdx !== -1) {
      const line = lineBuffer.slice(0, newlineIdx);
      lineBuffer = lineBuffer.slice(newlineIdx + 1);
      const evt = processLine(line);
      if (evt) yield evt;
      newlineIdx = lineBuffer.indexOf('\n');
    }
  }

  if (signal?.aborted) {
    throw new LlmAbortedError();
  }

  const tail = decoder.decode(new Uint8Array(0), true);
  if (tail) lineBuffer += tail;
  if (lineBuffer.length > 0) {
    const evt = processLine(lineBuffer);
    if (evt) yield evt;
  }
  const finalEvt = emitPending();
  if (finalEvt) yield finalEvt;
}

/** 增量 NDJSON 行解析器（兼容 Ollama /api/chat 原生流式输出） */
export async function* parseNdjsonStream(
  chunks: AsyncIterable<Uint8Array | string>,
  signal?: AbortSignalLike,
): AsyncGenerator<string> {
  const decoder = new Utf8StreamDecoder();
  let buffer = '';

  for await (const chunk of chunks) {
    if (signal?.aborted) {
      throw new LlmAbortedError();
    }
    buffer += typeof chunk === 'string' ? chunk : decoder.decode(chunk, false);
    let newlineIdx = buffer.indexOf('\n');
    while (newlineIdx !== -1) {
      const line = buffer.slice(0, newlineIdx).trim();
      buffer = buffer.slice(newlineIdx + 1);
      if (line.length > 0) yield line;
      newlineIdx = buffer.indexOf('\n');
    }
  }

  if (signal?.aborted) {
    throw new LlmAbortedError();
  }

  const tail = (buffer + decoder.decode(new Uint8Array(0), true)).trim();
  if (tail.length > 0) yield tail;
}
