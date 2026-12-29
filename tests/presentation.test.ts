import { describe, it, expect } from 'vitest';
import {
  MAX_PRESENTATION_CACHE_ENTRIES,
  PRESENTATION_CACHE_TTL_MS,
  buildPresentationCacheKey,
  clearPresentationCache,
  countSubtreeNodes,
  detectBentoLayout,
  detectSplitLayout,
  extractRichTitleSegments,
  extractSlideNotes,
  getCachedPresentationPages,
  getPresentationCacheSize,
  getSlideSize,
  inspectSlideBody,
  mergePresentationParts,
  mindmapPresentationSections,
  nodeText,
  paginatePresentation,
  presentationParts,
  presentationSections,
  setCachedPresentationPages,
  type MeasureLayoutHint,
} from '../src/domain/presentation';
import { computeProportionalFitScale } from '../src/components/presentation-fit';
import { addChild, newDocument } from '../src/domain/tree';
import { addParentConnection } from '../src/domain/graph';
import type { Asset, RichNode } from '../src/domain/types';

const text = (value: string): RichNode => ({
  type: 'paragraph',
  content: [{ type: 'text', text: value }],
});
const heading = (value: string, level = 2): RichNode => ({
  type: 'heading',
  attrs: { level },
  content: [{ type: 'text', text: value }],
});
const doc = (content: RichNode[]): RichNode => ({ type: 'doc', content });

describe('单卡片演示结构与分页', () => {
  it('按标题层级建立上下文，深层标题保留在正文', () => {
    const sections = presentationSections(
      doc([heading('项目', 1), heading('任务一'), heading('需求确认', 3), text('正文'), heading('任务二')]),
      '卡片'
    );
    expect(sections.map(section => section.title)).toEqual(['项目', '任务一', '任务二']);
    expect(sections[1].trail).toEqual(['项目']);
    expect(sections[1].blocks[0]).toEqual(heading('需求确认', 3));
  });

  it('普通自然段保持完整不腰斩，极端超长段落拆分后不丢 Unicode、公式及标记', () => {
    const normalPara = text('这是一段两百多字的完整技术论述，应当在幻灯片中作为完整语义块保留而不被强行腰斩。'.repeat(5));
    expect(presentationParts([normalPara])).toHaveLength(1);

    const node: RichNode = {
      type: 'paragraph',
      content: [
        { type: 'text', text: '说明 😀 '.repeat(120), marks: [{ type: 'bold' }] },
        { type: 'mathInline', attrs: { latex: 'x_1' } },
        { type: 'text', text: '\n结尾' },
      ],
    };
    const encoded = JSON.stringify(node);
    const parts = presentationParts([node]);
    const merged = mergePresentationParts(parts);
    expect(parts.length).toBeGreaterThan(1);
    expect(nodeText(merged)).toBe(nodeText(node));
    expect(JSON.stringify(node)).toBe(encoded);
    expect(merged.content?.[0].content?.some(n => n.type === 'mathInline')).toBe(true);
    expect(merged.content?.[0].content?.[0].marks).toEqual([{ type: 'bold' }]);
  });

  it('列表编号延续、表格重复表头，合并仍保留原始顺序', () => {
    const list: RichNode = {
      type: 'orderedList',
      attrs: { start: 7},
      content: ['甲', '乙', '丙'].map(value => ({ type: 'listItem', content: [text(value)] })),
    };
    const parts = presentationParts([list]);
    expect(parts[2].node.attrs?.start).toBe(9);
    expect(mergePresentationParts(parts).content?.[0]).toEqual(list);
    const row = (value: string, header = false): RichNode => ({
      type: 'tableRow',
      content: [{ type: header ? 'tableHeader' : 'tableCell', content: [text(value)] }],
    });
    const table: RichNode = { type: 'table', content: [row('列名', true), row('第一行'), row('第二行')] };
    const rows = presentationParts([table]);
    expect(rows).toHaveLength(2);
    expect(rows[1].node.content?.[0]).toEqual(table.content![0]);
    expect(mergePresentationParts(rows).content?.[0]).toEqual(table);
  });

  it('双栏和 Mermaid 保持完整，普通长代码切分后原文不变', () => {
    const columns: RichNode = {
      type: 'columns',
      attrs: { ratio: '3:2' },
      content: [
        { type: 'column', content: [text('左侧')] },
        { type: 'column', content: [text('右侧')] },
      ],
    };
    const code: RichNode = {
      type: 'codeBlock',
      attrs: { language: 'text' },
      content: [{ type: 'text', text: Array.from({ length: 50 }, (_, i) => '  line ' + i).join('\n') }],
    };
    const mermaid: RichNode = { ...code, attrs: { language: 'mermaid' } };
    expect(presentationParts([columns, mermaid])).toHaveLength(2);
    expect(presentationParts([code]).length).toBeGreaterThan(1);
    expect(nodeText(mergePresentationParts(presentationParts([code])))).toBe(nodeText(code));
  });

  it('测量高度后拆页并继承标题，手动分页不产生空页', async () => {
    const sections = presentationSections(
      doc([
        heading('主题', 1),
        heading('章节'),
        text('正文。'.repeat(600)),
        { type: 'horizontalRule' },
        { type: 'horizontalRule' },
        text('手动分页后'),
      ]),
      '卡片'
    );
    const pages = await paginatePresentation(sections, async body => Math.ceil(nodeText(body).length / 80) * 40);
    const chapter = pages.filter(page => page.title === '章节');
    expect(chapter.length).toBeGreaterThan(2);
    expect(chapter[1].continuation).toBe(1);
    expect(chapter.every(page => page.trail[0] === '主题')).toBe(true);
    expect(chapter.every(page => !!nodeText(page.body))).toBe(true);
    expect(chapter.map(page => nodeText(page.body)).join('')).toBe('正文。'.repeat(600) + '手动分页后');
  });

  it('超高完整块保留且可识别，子标题不会独自留在上一页', async () => {
    const pages = await paginatePresentation(
      [{ id: 0, title: '章节', trail: [], blocks: [text('开头'), heading('小节', 3), { type: 'columns', content: [] }] }],
      async body => (body.content?.some(node => node.type === 'columns') ? 900 : (body.content?.length ?? 0) * 250)
    );
    expect(pages).toHaveLength(2);
    expect(pages[1].oversize).toBe(true);
    expect(pages[1].body.content?.[0].type).toBe('heading');
    expect(pages[1].body.content?.[1].type).toBe('columns');
  });

  it('取消排版后停止，空正文仍能显示标题页', async () => {
    const controller = new AbortController();
    controller.abort();
    await expect(
      paginatePresentation(presentationSections(doc([]), '空文档'), async () => 0, controller.signal)
    ).rejects.toThrow();
    const pages = await paginatePresentation(presentationSections(doc([]), '空文档'), async () => 0);
    expect(pages).toHaveLength(1);
    expect(pages[0].title).toBe('空文档');
    expect(pages[0].variant).toBe('cover');
  });
});

describe('二维智能母版（Bento 卡片矩阵 / 图文双栏 / 观点居中）与三档弹性自适应', () => {
  it('自动将同级 H3 小节或带粗体关键词的列表转化为多列 Bento 卡片矩阵', async () => {
    const h3Blocks: RichNode[] = [
      text('系统核心由三大支柱模块协同驱动：'),
      heading('跨模态打分', 3),
      text('定位与查询文本高度耦合的候选时空区域。'),
      heading('邻域密度聚类', 3),
      text('合并冗余背景块，完整保留前景细节边缘。'),
      heading('动态预算分配', 3),
      text('按层注意力熵自适应调节令牌保留比例。'),
    ];
    const h3Bento = detectBentoLayout(h3Blocks);
    expect(h3Bento).not.toBeNull();
    expect(h3Bento!.columns).toBe(3);
    expect(h3Bento!.cards.map(c => c.title)).toEqual(['跨模态打分', '邻域密度聚类', '动态预算分配']);
    expect(nodeText(h3Bento!.lead!)).toBe('系统核心由三大支柱模块协同驱动：');

    const boldItem = (key: string, desc: string): RichNode => ({
      type: 'listItem',
      content: [
        {
          type: 'paragraph',
          content: [
            { type: 'text', text: key, marks: [{ type: 'bold' }] },
            { type: 'text', text: '：' + desc },
          ],
        },
      ],
    });
    const listBlocks: RichNode[] = [
      {
        type: 'bulletList',
        content: [
          boldItem('显存墙瓶颈', 'KV Cache 随视频帧数线性膨胀'),
          boldItem('注意力稀释', '背景块干扰关键语义对齐'),
          boldItem('高首字延迟', '百帧输入下 TTFT 超过 12 秒'),
          boldItem('训练不稳定', '长序列梯度波动显著加剧'),
        ],
      },
    ];
    const listBento = detectBentoLayout(listBlocks);
    expect(listBento).not.toBeNull();
    expect(listBento!.columns).toBe(2);
    expect(listBento!.cards).toHaveLength(4);
    expect(listBento!.cards[0].title).toBe('显存墙瓶颈');
    expect(nodeText(listBento!.cards[0].body)).toBe('KV Cache 随视频帧数线性膨胀');
  });

  it('自动识别“说明文字 + 单图/Mermaid/代码”并生成左右双栏 Split 母版', () => {
    const blocks: RichNode[] = [
      text('推理阶段通过三步流水线完成毫秒级响应：'),
      {
        type: 'orderedList',
        content: ['特征提取', '稀疏筛选', '并行解码'].map(v => ({
          type: 'listItem',
          content: [text(v)],
        })),
      },
      {
        type: 'codeBlock',
        attrs: { language: 'mermaid' },
        content: [{ type: 'text', text: 'flowchart TD\n A-->B-->C' }],
      },
    ];
    const split = detectSplitLayout(blocks);
    expect(split).not.toBeNull();
    expect(split!.visualFirst).toBe(false);
    expect(split!.ratio).toBe('5:6');
    expect(split!.narrativeBody.content).toHaveLength(2);
    expect(split!.visualBody.content?.[0].type).toBe('codeBlock');
  });

  it('三档字号密度自适应消除零碎续页，少字结论页自动升级为居中核心观点母版', async () => {
    const sections = presentationSections(
      doc([
        heading('论文汇报', 1),
        text('CVPR 2026 · 视觉大模型动态压缩'),
        heading('轻微超长章节', 2),
        text('第一段详细推导内容，默认字号下略微超出单页一点点。'),
        text('第二段补充实验边界说明，通过降一档字号即可完整留在同一页。'),
        heading('核心实验结论', 2),
        { type: 'blockquote', content: [text('在保持 98.6% 原始精度的前提下，吞吐量提升 3.4 倍。')] },
      ]),
      '论文汇报'
    );

    // Mock 2-arg DOM measurer reflecting density scaling
    const densityScale: Record<string, number> = {
      spacious: 1.2,
      normal: 1.0,
      medium: 0.82,
      compact: 0.68,
    };
    const measureWithHint = async (body: RichNode, hint?: MeasureLayoutHint) => {
      const chars = nodeText(body).length;
      const base = chars > 45 ? 620 : 150;
      return Math.round(base * (densityScale[hint?.density ?? 'normal'] ?? 1));
    };

    const pages = await paginatePresentation(sections, measureWithHint);
    expect(pages).toHaveLength(3);
    // 第 1 页：标题 + 简短引言合并为真封面页
    expect(pages[0].variant).toBe('cover');
    expect(nodeText(pages[0].body)).toContain('CVPR 2026');
    // 第 2 页：normal 下 520px > 452px，自动降为 medium (426px <= 452px) 单页完整容纳，0 续页！
    expect(pages[1].title).toBe('轻微超长章节');
    expect(pages[1].continuation).toBe(0);
    expect(pages[1].density).toBe('medium');
    // 第 3 页：少字金句自动升级为 statement + spacious 居中放大
    expect(pages[2].variant).toBe('statement');
    expect(pages[2].density).toBe('spacious');
  });

  it('有界 LRU + TTL 排版缓存严格限制最大条目数并按超时自动淘汰', () => {
    clearPresentationCache();
    const bodies = Array.from({ length: MAX_PRESENTATION_CACHE_ENTRIES + 2 }, (_, i) =>
      doc([text(`卡片 ${i}`)])
    );
    const t0 = 1_000_000;

    for (let i = 0; i < MAX_PRESENTATION_CACHE_ENTRIES; i++) {
      const key = buildPresentationCacheKey({ scope: 'card', aspect: '16:9', title: `T${i}`, body: bodies[i] });
      setCachedPresentationPages(
        key,
        [{ section: 0, title: `T${i}`, trail: [], continuation: 0, body: bodies[i], oversize: false }],
        t0 + i
      );
    }
    expect(getPresentationCacheSize()).toBe(MAX_PRESENTATION_CACHE_ENTRIES);

    // 访问第 0 项刷新其 LRU 热度，随后插入 2 个新项应淘汰第 1、2 项而保留第 0 项
    const key0 = buildPresentationCacheKey({ scope: 'card', aspect: '16:9', title: 'T0', body: bodies[0] });
    const key1 = buildPresentationCacheKey({ scope: 'card', aspect: '16:9', title: 'T1', body: bodies[1] });
    expect(getCachedPresentationPages(key0, t0 + 100)).not.toBeNull();

    for (let i = MAX_PRESENTATION_CACHE_ENTRIES; i < bodies.length; i++) {
      const key = buildPresentationCacheKey({ scope: 'card', aspect: '16:9', title: `T${i}`, body: bodies[i] });
      setCachedPresentationPages(
        key,
        [{ section: 0, title: `T${i}`, trail: [], continuation: 0, body: bodies[i], oversize: false }],
        t0 + 200 + i
      );
    }
    expect(getPresentationCacheSize()).toBe(MAX_PRESENTATION_CACHE_ENTRIES);
    expect(getCachedPresentationPages(key0, t0 + 300)).not.toBeNull();
    expect(getCachedPresentationPages(key1, t0 + 300)).toBeNull();

    // 超过 5 分钟 TTL 后读取自动清空过期缓存，绝不无限驻留内存
    expect(getCachedPresentationPages(key0, t0 + 300 + PRESENTATION_CACHE_TTL_MS + 1)).toBeNull();
    expect(getPresentationCacheSize()).toBe(0);
  });
});

describe('富文本公式标题、16:10 画幅与提词批注提取', () => {
  it('完整保留标题内的行内数学公式与代码片段', () => {
    const richHeading: RichNode = {
      type: 'heading',
      attrs: { level: 2 },
      content: [
        { type: 'text', text: '分布 ' },
        { type: 'mathInline', attrs: { latex: 'p(x|\\theta)' } },
        { type: 'text', text: ' 与 ' },
        { type: 'text', text: ' AdamW ', marks: [{ type: 'code' }] },
      ],
    };
    const extracted = extractRichTitleSegments(richHeading);
    expect(extracted.title).toBe('分布 p(x|\\theta) 与  AdamW ');
    expect(extracted.segments).toEqual([
      { kind: 'text', text: '分布 ' },
      { kind: 'math', latex: 'p(x|\\theta)' },
      { kind: 'text', text: ' 与 ' },
      { kind: 'code', text: ' AdamW ' },
    ]);

    const sections = presentationSections(doc([richHeading, text('推导内容')]), '卡片');
    expect(sections[0].title).toBe('卡片');
    expect(sections[1].titleSegments).toEqual(extracted.segments);
  });

  it('支持 16:9 与 16:10 画幅尺寸，识别封面页、章节过渡页、聚焦页与批注提词，并计算超长公式等比微缩系数', async () => {
    expect(getSlideSize('16:9')).toEqual({ width: 1280, height: 720, bodyWidth: 1168, bodyHeight: 554 });
    expect(getSlideSize('16:10')).toEqual({ width: 1280, height: 800, bodyWidth: 1168, bodyHeight: 634 });
    expect(computeProportionalFitScale(1168, 900)).toBe(1);
    expect(computeProportionalFitScale(1168, 1740)).toBeCloseTo((1168 - 4) / 1740, 4);

    const annotatedParagraph: RichNode = {
      type: 'paragraph',
      content: [
        { type: 'text', text: '关键实验指标：' },
        {
          type: 'text',
          text: '准确率提升 ',
          marks: [{ type: 'comment', attrs: { id: 'cm_1', color: 'yellow', text: '强调在零样本设定下测得' } }],
        },
        {
          type: 'text',
          text: '4.2%',
          marks: [
            { type: 'bold' },
            { type: 'comment', attrs: { id: 'cm_1', color: 'yellow', text: '强调在零样本设定下测得' } },
          ],
        },
      ],
    };
    const notes = extractSlideNotes(doc([annotatedParagraph]));
    expect(notes).toEqual([
      { id: 'cm_1', color: 'yellow', anchor: '准确率提升 4.2%', text: '强调在零样本设定下测得' },
    ]);

    const diagramOnly: RichNode = {
      type: 'codeBlock',
      attrs: { language: 'mermaid' },
      content: [{ type: 'text', text: 'flowchart LR\n A-->B' }],
    };
    const inspected = inspectSlideBody(doc([diagramOnly]));
    expect(inspected.isSingleFocusBlock).toBe(true);
    expect(inspected.badges).toContain('图表');

    const sections = presentationSections(
      doc([
        heading('总封面', 1),
        heading('第一部分', 1),
        heading('架构图', 2),
        diagramOnly,
        heading('实验结论', 2),
        annotatedParagraph,
      ]),
      '论文组会'
    );
    const pages = await paginatePresentation(sections, async () => 320, undefined, undefined, 532);
    expect(pages.map(p => p.variant)).toEqual(['cover', 'divider', 'focus', 'standard']);
    expect(pages[3].notes).toHaveLength(1);
    expect(pages[3].badges).toContain('批注');
  });
});

describe('思维导图多节点串联路演引擎', () => {
  it('生成总纲路线图、聚合纯文字叶子为要点列表、展开卡片与媒体节点并安全处理多父连接', async () => {
    const map = newDocument('视觉大模型组会汇报');
    const rootId = map.rootId;

    const b1 = addChild(map, rootId, 'text');
    map.nodes[b1].title = '研究背景';
    const b1c1 = addChild(map, b1, 'text');
    map.nodes[b1c1].title = '高分辨率视觉编码开销巨大';
    const b1c2 = addChild(map, b1, 'text');
    map.nodes[b1c2].title = '长视频多帧上下文显著退化';

    const b2 = addChild(map, rootId, 'card');
    map.nodes[b2].title = '核心方法';
    map.nodes[b2].body = doc([
      {
        type: 'heading',
        attrs: { level: 2 },
        content: [
          { type: 'text', text: '稀疏注意力 ' },
          { type: 'mathInline', attrs: { latex: '\\mathcal{O}(N)' } },
        ],
      },
      text('通过动态令牌压缩降低复杂度。'),
    ]);

    const b3 = addChild(map, rootId, 'text');
    map.nodes[b3].title = '实验与文献';
    const imgId = addChild(map, b3, 'image');
    map.nodes[imgId].title = '消融实验架构图';
    map.nodes[imgId].assetId = 'asset-img-1';
    map.nodes[imgId].altText = '图 1：多尺度特征融合';

    const pdfId = addChild(map, b3, 'pdf');
    map.nodes[pdfId].title = '';
    map.nodes[pdfId].assetId = 'asset-pdf-1';
    const pdfNote = addChild(map, pdfId, 'text');
    map.nodes[pdfNote].title = '重点对照 Table 3 消融数据';

    addParentConnection(map, b2, imgId);

    const assets: Asset[] = [
      {
        id: 'asset-img-1',
        mime: 'image/png',
        byteSize: 1024,
        sha256: 'abc',
        width: 1200,
        height: 800,
        relativePath: 'assets/a.png',
        name: 'arch.png',
      },
      {
        id: 'asset-pdf-1',
        mime: 'application/pdf',
        byteSize: 4096,
        sha256: 'def',
        width: 0,
        height: 0,
        relativePath: 'assets/paper.pdf',
        pageCount: 14,
        name: 'CVPR2026_SparseVLM.pdf',
      },
    ];

    expect(countSubtreeNodes(map, rootId)).toBe(9);
    expect(countSubtreeNodes(map, b3)).toBe(4);

    const sections = mindmapPresentationSections(map, rootId, assets);
    const pages = await paginatePresentation(sections, async () => 260);

    expect(pages[0].variant).toBe('roadmap');
    expect(pages[0].title).toBe('视觉大模型组会汇报');
    expect(pages[0].roadmapItems?.map(r => r.title)).toEqual(['研究背景', '核心方法', '实验与文献']);

    const bgPages = pages.filter(p => p.title === '研究背景');
    expect(bgPages).toHaveLength(1);
    expect(nodeText(bgPages[0].body)).toContain('高分辨率视觉编码开销巨大');
    expect(nodeText(bgPages[0].body)).toContain('长视频多帧上下文显著退化');

    const imgPages = pages.filter(p => p.title === '消融实验架构图');
    expect(imgPages).toHaveLength(1);
    expect(imgPages[0].badges).toContain('图片');

    const pdfPages = pages.filter(p => p.title === 'CVPR2026_SparseVLM');
    expect(pdfPages).toHaveLength(1);
    expect(nodeText(pdfPages[0].body)).toContain('共 14 页');
    expect(nodeText(pdfPages[0].body)).toContain('重点对照 Table 3 消融数据');

    const branchSections = mindmapPresentationSections(map, b3, assets);
    expect(branchSections[0].title).toBe('实验与文献');
    expect(branchSections[0].trail).toEqual(['视觉大模型组会汇报']);
  });
});
