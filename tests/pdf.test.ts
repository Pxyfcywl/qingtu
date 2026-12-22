import { describe, expect, it } from 'vitest';
import { planKindChange } from '../src/domain/conversion';
import { estimateSize } from '../src/domain/layout';
import { addChild, newDocument, validateDocument } from '../src/domain/tree';
import { cleanAssetTitle, mediaFileKind } from '../src/media-import';

describe('PDF 节点与带顶栏图片节点领域模型', () => {
  it('支持创建、折叠、布局测量与校验 PDF 节点和图片节点', () => {
    const doc = newDocument('论文阅读导图');
    const pdfId = addChild(doc, doc.rootId, 'pdf');
    const imgId = addChild(doc, doc.rootId, 'image');
    doc.nodes[pdfId].title = 'Attention Is All You Need';
    doc.nodes[pdfId].assetId = 'a'.repeat(64);
    validateDocument(doc);

    const expandedPdf = estimateSize(doc.nodes[pdfId]);
    doc.nodes[pdfId].contentCollapsed = true;
    const collapsedPdf = estimateSize(doc.nodes[pdfId]);
    expect(collapsedPdf.height).toBe(56);
    expect(expandedPdf.height).toBeGreaterThan(collapsedPdf.height);

    const expandedImg = estimateSize(doc.nodes[imgId]);
    doc.nodes[imgId].contentCollapsed = true;
    const collapsedImg = estimateSize(doc.nodes[imgId]);
    expect(collapsedImg.height).toBe(56);
    expect(expandedImg.height).toBeGreaterThan(collapsedImg.height);
  });

  it('PDF 节点类型转换时保护已关联的 PDF 文档提示', () => {
    const doc = newDocument();
    const pdfId = addChild(doc, doc.rootId, 'pdf');
    doc.nodes[pdfId].title = 'DeepSeek-R1';
    doc.nodes[pdfId].assetId = 'b'.repeat(64);
    doc.nodes[pdfId].altText = 'DeepSeek-R1.pdf';

    const toText = planKindChange(doc.nodes[pdfId], 'text');
    expect(toText.affected).toEqual(['PDF 文档']);
    expect(toText.node.assetId).toBeUndefined();

    const toCard = planKindChange(doc.nodes[pdfId], 'card');
    expect(toCard.affected).toEqual(['PDF 文档']);
    expect(toCard.node.assetId).toBeUndefined();
  });

  it('识别 PDF 文件并自动提取干净的默认节点标题', () => {
    expect(mediaFileKind({ name: 'paper.PDF', type: '' } as File)).toBe('pdf');
    expect(mediaFileKind({ name: 'paper', type: 'application/pdf' } as File)).toBe('pdf');
    expect(cleanAssetTitle('/Users/demo/Papers/Attention_Is_All_You_Need.pdf')).toBe('Attention_Is_All_You_Need');
    expect(cleanAssetTitle('C:\\Papers\\Figure-1.PNG')).toBe('Figure-1');
  });
});
