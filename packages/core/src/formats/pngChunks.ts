/**
 * 零依赖纯 TypeScript PNG Chunk 读写与 Base64/UTF-8 编解码工具。
 * 兼容 Web / Node / Capacitor / Tauri，不依赖 Node Buffer。
 */

const PNG_SIGNATURE = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]);

/** 合法的 1x1 全透明 PNG（用于在无自定义头像时导出标准 .png 角色卡） */
const MINIMAL_TRANSPARENT_PNG_BASE64 =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';

const CRC32_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) {
      c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[n] = c >>> 0;
  }
  return table;
})();

const BASE64_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
const BASE64_LOOKUP = (() => {
  const table = new Int16Array(128).fill(-1);
  for (let i = 0; i < BASE64_ALPHABET.length; i += 1) {
    table[BASE64_ALPHABET.charCodeAt(i)] = i;
  }
  return table;
})();

/** 纯 TypeScript RFC 3629 UTF-8 编码器（不依赖 DOM/Node TextEncoder，支持完整 Unicode 代理对） */
export function encodeUtf8(text: string): Uint8Array {
  const out: number[] = [];
  for (let i = 0; i < text.length; i += 1) {
    let codePoint = text.charCodeAt(i);
    if (codePoint >= 0xd800 && codePoint <= 0xdbff && i + 1 < text.length) {
      const low = text.charCodeAt(i + 1);
      if (low >= 0xdc00 && low <= 0xdfff) {
        codePoint = 0x10000 + ((codePoint - 0xd800) << 10) + (low - 0xdc00);
        i += 1;
      }
    }
    if (codePoint <= 0x7f) {
      out.push(codePoint);
    } else if (codePoint <= 0x7ff) {
      out.push(0xc0 | (codePoint >> 6), 0x80 | (codePoint & 0x3f));
    } else if (codePoint <= 0xffff) {
      out.push(
        0xe0 | (codePoint >> 12),
        0x80 | ((codePoint >> 6) & 0x3f),
        0x80 | (codePoint & 0x3f),
      );
    } else {
      out.push(
        0xf0 | (codePoint >> 18),
        0x80 | ((codePoint >> 12) & 0x3f),
        0x80 | ((codePoint >> 6) & 0x3f),
        0x80 | (codePoint & 0x3f),
      );
    }
  }
  return new Uint8Array(out);
}

/** 纯 TypeScript RFC 3629 UTF-8 解码器（遇到截断或非法字节序列用 U+FFFD 兜底） */
export function decodeUtf8(bytes: Uint8Array): string {
  let out = '';
  let i = 0;
  while (i < bytes.length) {
    const b0 = bytes[i] ?? 0;
    if (b0 < 0x80) {
      out += String.fromCharCode(b0);
      i += 1;
    } else if ((b0 & 0xe0) === 0xc0 && i + 1 < bytes.length) {
      const b1 = bytes[i + 1] ?? 0;
      if ((b1 & 0xc0) === 0x80) {
        const cp = ((b0 & 0x1f) << 6) | (b1 & 0x3f);
        out += cp >= 0x80 ? String.fromCharCode(cp) : '\ufffd';
        i += 2;
      } else {
        out += '\ufffd';
        i += 1;
      }
    } else if ((b0 & 0xf0) === 0xe0 && i + 2 < bytes.length) {
      const b1 = bytes[i + 1] ?? 0;
      const b2 = bytes[i + 2] ?? 0;
      if ((b1 & 0xc0) === 0x80 && (b2 & 0xc0) === 0x80) {
        const cp = ((b0 & 0x0f) << 12) | ((b1 & 0x3f) << 6) | (b2 & 0x3f);
        out += cp >= 0x800 ? String.fromCharCode(cp) : '\ufffd';
        i += 3;
      } else {
        out += '\ufffd';
        i += 1;
      }
    } else if ((b0 & 0xf8) === 0xf0 && i + 3 < bytes.length) {
      const b1 = bytes[i + 1] ?? 0;
      const b2 = bytes[i + 2] ?? 0;
      const b3 = bytes[i + 3] ?? 0;
      if ((b1 & 0xc0) === 0x80 && (b2 & 0xc0) === 0x80 && (b3 & 0xc0) === 0x80) {
        const cp = ((b0 & 0x07) << 18) | ((b1 & 0x3f) << 12) | ((b2 & 0x3f) << 6) | (b3 & 0x3f);
        if (cp >= 0x10000 && cp <= 0x10ffff) {
          out += String.fromCodePoint(cp);
        } else {
          out += '\ufffd';
        }
        i += 4;
      } else {
        out += '\ufffd';
        i += 1;
      }
    } else {
      out += '\ufffd';
      i += 1;
    }
  }
  return out;
}

export class PngFormatError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'PngFormatError';
  }
}

export interface PngChunk {
  readonly type: string;
  readonly data: Uint8Array;
}

export interface PngTextEntry {
  readonly keyword: string;
  readonly text: string;
  readonly chunkType: 'tEXt' | 'iTXt';
}

export function crc32(bytes: Uint8Array): number {
  let crc = 0xffffffff;
  for (let i = 0; i < bytes.length; i += 1) {
    const byte = bytes[i] ?? 0;
    const entry = CRC32_TABLE[(crc ^ byte) & 0xff] ?? 0;
    crc = (crc >>> 8) ^ entry;
  }
  return (crc ^ 0xffffffff) >>> 0;
}

export function encodeBase64(bytes: Uint8Array): string {
  let out = '';
  const len = bytes.length;
  for (let i = 0; i < len; i += 3) {
    const b0 = bytes[i] ?? 0;
    const hasB1 = i + 1 < len;
    const hasB2 = i + 2 < len;
    const b1 = hasB1 ? (bytes[i + 1] ?? 0) : 0;
    const b2 = hasB2 ? (bytes[i + 2] ?? 0) : 0;
    const triple = (b0 << 16) | (b1 << 8) | b2;
    out += BASE64_ALPHABET[(triple >> 18) & 0x3f] ?? '';
    out += BASE64_ALPHABET[(triple >> 12) & 0x3f] ?? '';
    out += hasB1 ? (BASE64_ALPHABET[(triple >> 6) & 0x3f] ?? '') : '=';
    out += hasB2 ? (BASE64_ALPHABET[triple & 0x3f] ?? '') : '=';
  }
  return out;
}

export function decodeBase64(base64: string): Uint8Array {
  const cleaned = base64.replace(/\s+/g, '');
  if (cleaned.length === 0) return new Uint8Array(0);
  if (cleaned.length % 4 !== 0) {
    throw new PngFormatError('Base64 载荷长度非法');
  }

  let padding = 0;
  if (cleaned.endsWith('==')) padding = 2;
  else if (cleaned.endsWith('=')) padding = 1;

  const byteLen = (cleaned.length / 4) * 3 - padding;
  const result = new Uint8Array(byteLen);
  let outIndex = 0;

  for (let i = 0; i < cleaned.length; i += 4) {
    const c0 = cleaned.charCodeAt(i);
    const c1 = cleaned.charCodeAt(i + 1);
    const c2 = cleaned.charCodeAt(i + 2);
    const c3 = cleaned.charCodeAt(i + 3);

    const v0 = c0 < 128 ? (BASE64_LOOKUP[c0] ?? -1) : -1;
    const v1 = c1 < 128 ? (BASE64_LOOKUP[c1] ?? -1) : -1;
    const v2 = c2 === 61 ? 0 : c2 < 128 ? (BASE64_LOOKUP[c2] ?? -1) : -1;
    const v3 = c3 === 61 ? 0 : c3 < 128 ? (BASE64_LOOKUP[c3] ?? -1) : -1;

    if (v0 < 0 || v1 < 0 || v2 < 0 || v3 < 0) {
      throw new PngFormatError('Base64 载荷包含非法字符');
    }

    const triple = (v0 << 18) | (v1 << 12) | (v2 << 6) | v3;
    if (outIndex < byteLen) result[outIndex++] = (triple >> 16) & 0xff;
    if (outIndex < byteLen) result[outIndex++] = (triple >> 8) & 0xff;
    if (outIndex < byteLen) result[outIndex++] = triple & 0xff;
  }

  return result;
}

export function encodeUtf8ToBase64(text: string): string {
  return encodeBase64(encodeUtf8(text));
}

export function decodeBase64ToUtf8(base64: string): string {
  return decodeUtf8(decodeBase64(base64));
}

export function createMinimalPng(): Uint8Array {
  return decodeBase64(MINIMAL_TRANSPARENT_PNG_BASE64);
}

export function isPngBytes(bytes: Uint8Array): boolean {
  if (bytes.length < PNG_SIGNATURE.length) return false;
  for (let i = 0; i < PNG_SIGNATURE.length; i += 1) {
    if (bytes[i] !== PNG_SIGNATURE[i]) return false;
  }
  return true;
}

function encodeLatin1(str: string): Uint8Array {
  const bytes = new Uint8Array(str.length);
  for (let i = 0; i < str.length; i += 1) {
    bytes[i] = str.charCodeAt(i) & 0xff;
  }
  return bytes;
}

function decodeLatin1(bytes: Uint8Array): string {
  let out = '';
  const step = 0x8000;
  for (let i = 0; i < bytes.length; i += step) {
    const slice = bytes.subarray(i, Math.min(i + step, bytes.length));
    out += String.fromCharCode(...slice);
  }
  return out;
}

function readUint32BE(bytes: Uint8Array, offset: number): number {
  const b0 = bytes[offset] ?? 0;
  const b1 = bytes[offset + 1] ?? 0;
  const b2 = bytes[offset + 2] ?? 0;
  const b3 = bytes[offset + 3] ?? 0;
  return ((b0 << 24) | (b1 << 16) | (b2 << 8) | b3) >>> 0;
}

function writeUint32BE(target: Uint8Array, offset: number, value: number): void {
  target[offset] = (value >>> 24) & 0xff;
  target[offset + 1] = (value >>> 16) & 0xff;
  target[offset + 2] = (value >>> 8) & 0xff;
  target[offset + 3] = value & 0xff;
}

/** 解析 PNG 二进制流中的所有 chunk（严格校验签名与长度边界） */
export function parsePngChunks(bytes: Uint8Array, verifyCrc = false): PngChunk[] {
  if (!isPngBytes(bytes)) {
    throw new PngFormatError('文件头不符合 PNG 魔数签名');
  }

  const chunks: PngChunk[] = [];
  let offset = PNG_SIGNATURE.length;

  while (offset < bytes.length) {
    if (offset + 12 > bytes.length) {
      throw new PngFormatError('PNG chunk 头部截断');
    }
    const length = readUint32BE(bytes, offset);
    const type = decodeLatin1(bytes.subarray(offset + 4, offset + 8));
    const dataStart = offset + 8;
    const dataEnd = dataStart + length;
    const crcEnd = dataEnd + 4;

    if (crcEnd > bytes.length) {
      throw new PngFormatError(`PNG chunk "${type}" 长度越界`);
    }

    if (verifyCrc) {
      const expectedCrc = readUint32BE(bytes, dataEnd);
      const actualCrc = crc32(bytes.subarray(offset + 4, dataEnd));
      if (expectedCrc !== actualCrc) {
        throw new PngFormatError(`PNG chunk "${type}" CRC32 校验失败`);
      }
    }

    chunks.push({
      type,
      data: bytes.slice(dataStart, dataEnd),
    });

    offset = crcEnd;
    if (type === 'IEND') break;
  }

  return chunks;
}

/** 将 chunk 数组重新封装为合法 PNG 二进制（自动计算 CRC32） */
export function serializePngChunks(chunks: readonly PngChunk[]): Uint8Array {
  let totalSize = PNG_SIGNATURE.length;
  for (const chunk of chunks) {
    if (chunk.type.length !== 4) {
      throw new PngFormatError(`非法 PNG chunk 类型: ${chunk.type}`);
    }
    totalSize += 12 + chunk.data.length;
  }

  const out = new Uint8Array(totalSize);
  out.set(PNG_SIGNATURE, 0);
  let offset = PNG_SIGNATURE.length;

  for (const chunk of chunks) {
    const typeBytes = encodeLatin1(chunk.type);
    writeUint32BE(out, offset, chunk.data.length);
    out.set(typeBytes, offset + 4);
    out.set(chunk.data, offset + 8);
    const crcValue = crc32(out.subarray(offset + 4, offset + 8 + chunk.data.length));
    writeUint32BE(out, offset + 8 + chunk.data.length, crcValue);
    offset += 12 + chunk.data.length;
  }

  return out;
}

function parseTextChunk(chunk: PngChunk): PngTextEntry | null {
  if (chunk.type === 'tEXt') {
    const sep = chunk.data.indexOf(0);
    if (sep <= 0) return null;
    const keyword = decodeLatin1(chunk.data.subarray(0, sep));
    const text = decodeLatin1(chunk.data.subarray(sep + 1));
    return { keyword, text, chunkType: 'tEXt' };
  }

  if (chunk.type === 'iTXt') {
    const data = chunk.data;
    const kwEnd = data.indexOf(0);
    if (kwEnd <= 0 || kwEnd + 3 > data.length) return null;
    const keyword = decodeLatin1(data.subarray(0, kwEnd));
    const compressionFlag = data[kwEnd + 1] ?? 0;
    if (compressionFlag !== 0) {
      // shortcut: 未引入 zlib 解压依赖，压缩 iTXt 跳过；如遇社区压缩卡再接入 fflate
      return null;
    }
    // 跳过 compressionFlag(1) + compressionMethod(1) + languageTag\0 + translatedKeyword\0
    const langEnd = data.indexOf(0, kwEnd + 3);
    if (langEnd < 0) return null;
    const transEnd = data.indexOf(0, langEnd + 1);
    if (transEnd < 0) return null;
    const text = decodeUtf8(data.subarray(transEnd + 1));
    return { keyword, text, chunkType: 'iTXt' };
  }

  return null;
}

/** 读取 PNG 内全部 tEXt 与未压缩 iTXt 元数据条目 */
export function readPngTextEntries(bytes: Uint8Array): PngTextEntry[] {
  const chunks = parsePngChunks(bytes, false);
  const entries: PngTextEntry[] = [];
  for (const chunk of chunks) {
    const entry = parseTextChunk(chunk);
    if (entry) entries.push(entry);
  }
  return entries;
}

function buildTextChunk(keyword: string, text: string): PngChunk {
  const kwBytes = encodeLatin1(keyword);
  const textBytes = encodeLatin1(text);
  const data = new Uint8Array(kwBytes.length + 1 + textBytes.length);
  data.set(kwBytes, 0);
  data[kwBytes.length] = 0;
  data.set(textBytes, kwBytes.length + 1);
  return { type: 'tEXt', data };
}

/**
 * 写入或覆盖 PNG 的 tEXt chunk（同名 keyword 旧 tEXt/iTXt 会被替换），
 * 新 chunk 统一插在 IEND 之前，完整保留图像内容。
 */
export function writePngTextEntries(
  basePngBytes: Uint8Array,
  entries: ReadonlyArray<{ readonly keyword: string; readonly text: string }>,
): Uint8Array {
  const chunks = parsePngChunks(basePngBytes, false);
  const replacedKeywords = new Set(entries.map((e) => e.keyword.toLowerCase()));

  const filtered: PngChunk[] = [];
  let iendChunk: PngChunk | null = null;

  for (const chunk of chunks) {
    if (chunk.type === 'IEND') {
      iendChunk = chunk;
      continue;
    }
    if (chunk.type === 'tEXt' || chunk.type === 'iTXt') {
      const parsed = parseTextChunk(chunk);
      if (parsed && replacedKeywords.has(parsed.keyword.toLowerCase())) {
        continue;
      }
    }
    filtered.push(chunk);
  }

  for (const entry of entries) {
    filtered.push(buildTextChunk(entry.keyword, entry.text));
  }

  filtered.push(iendChunk ?? { type: 'IEND', data: new Uint8Array(0) });
  return serializePngChunks(filtered);
}
