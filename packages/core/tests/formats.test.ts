import { describe, expect, it } from 'vitest';
import {
  createMinimalPng,
  decodeBase64ToUtf8,
  encodeUtf8,
  encodeUtf8ToBase64,
  exportCharacterToJson,
  exportCharacterToPng,
  exportRegexRulesNative,
  exportRegexRulesToSillyTavern,
  exportWorldbookNative,
  exportWorldbookToSillyTavern,
  importCharacterFromJson,
  importCharacterFromPng,
  importRegexRules,
  importWorldbook,
  parsePngChunks,
  PngFormatError,
  readPngTextEntries,
  serializePngChunks,
  writePngTextEntries,
} from '../src/formats/index.js';

describe('PNG Chunk 与 Base64/UTF-8 编解码', () => {
  it('应无损往返编解码中文与 Emoji UTF-8 Base64', () => {
    const sample = '星海旅人 · StoryWeave 🎲✨ "quotes" & <tags>';
    const encoded = encodeUtf8ToBase64(sample);
    expect(decodeBase64ToUtf8(encoded)).toBe(sample);
  });

  it('应正确写入、覆盖并读取 PNG tEXt chunk，且通过 CRC32 校验', () => {
    const base = createMinimalPng();
    const first = writePngTextEntries(base, [
      { keyword: 'chara', text: 'old-payload' },
      { keyword: 'author', text: 'storyweave' },
    ]);
    const second = writePngTextEntries(first, [{ keyword: 'chara', text: 'new-payload' }]);

    const chunks = parsePngChunks(second, true);
    expect(chunks[chunks.length - 1]?.type).toBe('IEND');

    const texts = readPngTextEntries(second);
    expect(texts.filter((t) => t.keyword === 'chara')).toHaveLength(1);
    expect(texts.find((t) => t.keyword === 'chara')?.text).toBe('new-payload');
    expect(texts.find((t) => t.keyword === 'author')?.text).toBe('storyweave');
  });

  it('应能读取未压缩 iTXt 文本块，并对受损 CRC 或非 PNG 文件抛错', () => {
    const baseChunks = parsePngChunks(createMinimalPng(), true);
    const iend = baseChunks.pop();
    // 构造合法未压缩 iTXt: keyword\0 + compFlag(0) + compMethod(0) + lang\0 + trans\0 + utf8text
    const kw = encodeUtf8('chara');
    const payload = encodeUtf8(encodeUtf8ToBase64('{"name":"夜莺"}'));
    const itxtData = new Uint8Array(kw.length + 5 + payload.length);
    itxtData.set(kw, 0);
    itxtData[kw.length] = 0; // keyword null
    itxtData[kw.length + 1] = 0; // compression flag = 0
    itxtData[kw.length + 2] = 0; // compression method = 0
    itxtData[kw.length + 3] = 0; // language tag null
    itxtData[kw.length + 4] = 0; // translated keyword null
    itxtData.set(payload, kw.length + 5);

    baseChunks.push({ type: 'iTXt', data: itxtData });
    if (iend) baseChunks.push(iend);

    const pngWithItxt = serializePngChunks(baseChunks);
    const entries = readPngTextEntries(pngWithItxt);
    expect(entries).toHaveLength(1);
    expect(entries[0]?.chunkType).toBe('iTXt');

    // 篡改载荷字节触发 CRC32 失败
    const corrupted = pngWithItxt.slice();
    corrupted[corrupted.length - 20] = (corrupted[corrupted.length - 20] ?? 0) ^ 0xff;
    expect(() => parsePngChunks(corrupted, true)).toThrow(PngFormatError);

    expect(() => parsePngChunks(new Uint8Array([1, 2, 3, 4]))).toThrow(PngFormatError);
  });
});

describe('CharaCard V1/V2/V3 角色卡编解码', () => {
  it('应兼容解析 V1 扁平 JSON 角色卡', () => {
    const bundle = importCharacterFromJson(
      {
        name: '林雾',
        description: '古董钟表修复师',
        personality: '沉稳细致',
        scenario: '雨夜钟表店',
        first_mes: '门铃响了，林雾从放大镜后抬起头。',
        mes_example: '<START>\n{{user}}: 你好\n{{char}}: 请坐。',
      },
      { now: 1000, idGenerator: () => 'char_v1' },
    );

    expect(bundle.specVersion).toBe('v1');
    expect(bundle.character.id).toBe('char_v1');
    expect(bundle.character.name).toBe('林雾');
    expect(bundle.character.firstMessage).toContain('门铃响了');
  });

  it('应完整解析含内嵌世界书与正则的 V2 PNG 角色卡，并支持 V3 PNG 无损往返', () => {
    let seq = 0;
    const nextId = () => `id_${++seq}`;

    const rawV2 = {
      spec: 'chara_card_v2',
      spec_version: '2.0',
      data: {
        name: '白鸦',
        description: '浮空港口的机械义肢医生。',
        personality: '嘴硬心软',
        scenario: '停电的诊所',
        first_mes: '“把胳膊伸出来，别乱动。”',
        alternate_greetings: ['备用开场白 A'],
        mes_example: '',
        creator_notes: '原创测试角色',
        system_prompt: '始终以医疗视角观察伤势。',
        post_history_instructions: '严禁跳出诊所背景。',
        tags: ['赛博朋克', '  ', '原创'],
        creator: 'tester',
        character_version: '2.1',
        character_book: {
          name: '浮空港设定',
          entries: [
            {
              keys: ['浮空港', '停电'],
              secondary_keys: ['能源'],
              comment: '能源管制令',
              content: '每晚十点后民用供电限流。',
              selective: true,
              insertion_order: 20,
              position: 'before_char',
              enabled: true,
              extensions: { position: 0, depth: 3, probability: 80, useProbability: true },
            },
          ],
        },
        extensions: {
          custom_flag: 'keep-me',
          regex_scripts: [
            {
              scriptName: '清理思考标签',
              findRegex: '/<think>[\\s\\S]*?<\\/think>/gi',
              replaceString: '',
              placement: [2],
              markdownOnly: true,
              promptOnly: false,
              disabled: false,
            },
          ],
        },
      },
    };

    const importedV2 = importCharacterFromJson(rawV2, { now: 2000, idGenerator: nextId });
    expect(importedV2.specVersion).toBe('v2');
    expect(importedV2.character.tags).toEqual(['赛博朋克', '原创']);
    expect(importedV2.embeddedWorldbook?.worldbook.scope).toBe('character');
    expect(importedV2.embeddedWorldbook?.worldbook.boundTargetId).toBe(importedV2.character.id);
    expect(importedV2.embeddedWorldbook?.entries[0]?.position).toBe('before_char');
    expect(importedV2.embeddedWorldbook?.entries[0]?.probability).toBe(80);
    expect(importedV2.embeddedRegexRules).toHaveLength(1);
    expect(importedV2.embeddedRegexRules[0]?.stage).toBe('display');

    // 导出为 V3 PNG（同时写入 ccv3 与 chara 块），再从 PNG 读回
    const pngBytes = exportCharacterToPng(importedV2.character, undefined, {
      spec: 'v3',
      worldbook: importedV2.embeddedWorldbook,
      regexRules: importedV2.embeddedRegexRules,
    });
    const textEntries = readPngTextEntries(pngBytes);
    expect(textEntries.some((e) => e.keyword === 'ccv3')).toBe(true);
    expect(textEntries.some((e) => e.keyword === 'chara')).toBe(true);

    const reimported = importCharacterFromPng(pngBytes, { now: 3000, idGenerator: nextId });
    expect(reimported.specVersion).toBe('v3');
    expect(reimported.character.name).toBe('白鸦');
    expect(reimported.character.postHistoryInstructions).toBe('严禁跳出诊所背景。');
    expect(reimported.character.extensions['custom_flag']).toBe('keep-me');
    expect(reimported.embeddedWorldbook?.entries[0]?.content).toBe('每晚十点后民用供电限流。');
    expect(reimported.embeddedRegexRules[0]?.stage).toBe('display');

    // 导出 V2 JSON 不应泄露内部 __charaMeta 键
    const v2Json = exportCharacterToJson(reimported.character, { spec: 'v2' });
    const dataObj = v2Json['data'] as Record<string, unknown>;
    expect(dataObj['creator']).toBe('tester');
    expect((dataObj['extensions'] as Record<string, unknown>)['__charaMeta']).toBeUndefined();
  });

  it('无角色元数据的普通 PNG 导入时应明确报错', () => {
    expect(() => importCharacterFromPng(createMinimalPng())).toThrow(/未找到角色卡元数据/);
  });
});

describe('世界书与正则导入导出', () => {
  it('应支持 SillyTavern 对象字典格式世界书导入及原生/ST 双格式导出', () => {
    let seq = 0;
    const stWorldInfo = {
      name: '苍蓝大陆',
      description: '奇幻世界观',
      entries: {
        '0': {
          key: ['魔导石', '晶核'],
          keysecondary: ['高塔'],
          comment: '魔导石说明',
          content: '魔导石是浮空塔的动力源。',
          constant: false,
          selective: true,
          order: 50,
          position: 4,
          depth: 2,
          probability: 50,
          useProbability: false, // 关闭概率时应归一化为 100
          disable: false,
          useRegex: false,
          caseSensitive: true,
        },
        '1': {
          key: ['禁区'],
          comment: '已禁用词条',
          content: '不应触发',
          position: 5,
          disable: true,
        },
      },
    };

    const imported = importWorldbook(stWorldInfo, { now: 5000, idGenerator: () => `w_${++seq}` });
    expect(imported.sourceFormat).toBe('sillytavern');
    expect(imported.entries).toHaveLength(2);
    expect(imported.entries[0]?.position).toBe('at_depth');
    expect(imported.entries[0]?.depth).toBe(2);
    expect(imported.entries[0]?.probability).toBe(100);
    expect(imported.entries[0]?.caseSensitive).toBe(true);
    expect(imported.entries[1]?.position).toBe('before_system');
    expect(imported.entries[1]?.enabled).toBe(false);

    // 原生格式往返
    const native = exportWorldbookNative(imported.worldbook, imported.entries);
    const fromNative = importWorldbook(native, { now: 6000, idGenerator: () => `wn_${++seq}` });
    expect(fromNative.sourceFormat).toBe('storyweave');
    expect(fromNative.entries[0]?.title).toBe('魔导石说明');

    // ST 格式往返
    const stExport = exportWorldbookToSillyTavern(imported.worldbook, imported.entries);
    expect(stExport.entries['0']?.position).toBe(4);
    expect(stExport.entries['1']?.disable).toBe(true);
  });

  it('应支持 SillyTavern 正则导入（多阶段拆分、标志位清洗）与原生往返', () => {
    let seq = 0;
    const stScripts = [
      {
        scriptName: '双阶段清洗',
        findRegex: '/\\s+$/gmid', // 含不支持的 d 标志，需自动滤除
        replaceString: '',
        placement: [1, 2],
        markdownOnly: false,
        promptOnly: true,
        disabled: false,
      },
    ];

    const imported = importRegexRules(stScripts, { now: 1000, idGenerator: () => `r_${++seq}` });
    expect(imported.sourceFormat).toBe('sillytavern');
    expect(imported.rules).toHaveLength(2);
    expect(imported.rules.map((r) => r.stage)).toEqual(['input', 'output']);
    expect(imported.rules[0]?.flags).toBe('gmi');

    const native = exportRegexRulesNative(imported.rules);
    const roundtrip = importRegexRules(native, { now: 2000, idGenerator: () => `rn_${++seq}` });
    expect(roundtrip.sourceFormat).toBe('storyweave');
    expect(roundtrip.rules).toHaveLength(2);

    const stBack = exportRegexRulesToSillyTavern(roundtrip.rules);
    expect(stBack[0]?.placement).toEqual([1]);
    expect(stBack[1]?.placement).toEqual([2]);
  });
});
