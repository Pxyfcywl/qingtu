import { describe, expect, it, beforeEach } from 'vitest';
import {
  MAX_BRIEF_WORDS,
  addQuestionNode,
  computeConcentricNeighborhood,
  computeGlobalRadarLayout,
  connectNetworkNodes,
  countRichBodyWords,
  countTextWords,
  decodeBodyTargetId,
  disconnectNetworkEdge,
  encodeBodyTargetId,
  getNodeVariantBody,
  newNetworkDocument,
  removeNetworkNode,
  setNodeVariantBody,
  updateNetworkEdgeLabel,
} from '../src/domain/network';
import { validateDocument } from '../src/domain/tree';
import { mindmapPresentationSections } from '../src/domain/presentation';
import {
  clearAllWorkspaceSessions,
  getNetworkViewSession,
  saveNetworkViewSession,
} from '../src/domain/workspace-session';
import type { RichNode } from '../src/domain/types';

function paragraphDoc(text: string): RichNode {
  return {
    type: 'doc',
    content: [{ type: 'paragraph', content: text ? [{ type: 'text', text }] : [] }],
  };
}

describe('知识网络（同心双环 2-Hop 图谱 + 省流版/完整版双卡片）', () => {
  beforeEach(() => {
    clearAllWorkspaceSessions();
  });

  it('支持核心事项起点 + 自由环状/球网状连线，并拒绝自环与重复连线', () => {
    const doc = newNetworkDocument('训练并评测 dspark 投机解码模型');
    const q1 = addQuestionNode(doc, doc.rootId, {
      title: 'BF16、FP8、INT8 的差异在哪，怎么影响推理与 Verify？',
      difficulty: 'basic',
      edgeLabel: '精度底座',
    });
    const q2 = addQuestionNode(doc, q1, {
      title: 'Verify 被 Reject 后为什么必须从 max(0, p-q) 重采样？',
      difficulty: 'medium',
    });
    const q3 = addQuestionNode(doc, q2, {
      title: 'Verify 截断后怎么回滚 KV Cache 并衔接下一轮 Decode？',
      difficulty: 'deep',
    });

    // 构建跨分支三角闭环（球网结构，不同于传统思维导图有向无环树）
    const crossEdgeId = connectNetworkNodes(doc, q3, doc.rootId, '核心代码闭环');
    connectNetworkNodes(doc, q3, q1, '低精度影响临界拒绝');
    expect(() => validateDocument(doc)).not.toThrow();

    // 反向连接同一对节点应幂等复用原连线而非产生重复边
    const edgeCountBefore = doc.networkEdges!.length;
    const sameId = connectNetworkNodes(doc, doc.rootId, q3, '更新后的关系词');
    expect(sameId).toBe(crossEdgeId);
    expect(doc.networkEdges!.length).toBe(edgeCountBefore);
    expect(doc.networkEdges!.find(e => e.id === crossEdgeId)?.label).toBe('更新后的关系词');

    // 拒绝自环
    expect(() => connectNetworkNodes(doc, q1, q1)).toThrow(/自身/);
  });

  it('全图无限扩展至 5+ 层时，单次同心双环视野严格只展示最多 2 层并标注 +N 隐藏深层连接', () => {
    const doc = newNetworkDocument('核心事项：dspark 微调与推理评测');
    const l1 = addQuestionNode(doc, doc.rootId, { title: '第 1 层问题：训练看哪些指标？' });
    const l2 = addQuestionNode(doc, l1, { title: '第 2 层问题：特征损失维度是什么？' });
    const l3 = addQuestionNode(doc, l2, { title: '第 3 层问题：为什么出现多步暴露偏差？' });
    const l4 = addQuestionNode(doc, l3, { title: '第 4 层问题：多步展开 Group 设多少？' });
    const l5 = addQuestionNode(doc, l4, { title: '第 5 层问题：显存开销如何随步数增长？' });

    // 聚焦核心事项（0 层）：只展示 root(0)、l1(1)、l2(2)，折叠 l3/l4/l5
    const viewFromRoot = computeConcentricNeighborhood(doc, doc.rootId, 2);
    expect(viewFromRoot.placements.map(p => p.id)).toEqual([doc.rootId, l1, l2]);
    expect(viewFromRoot.hiddenTotalCount).toBe(3);
    expect(viewFromRoot.placementById[l2].hop).toBe(2);
    expect(viewFromRoot.placementById[l2].hiddenDeeperCount).toBe(1);

    // 点击第 2 层节点 l2 滑入中心后：l2 成为 0 层，l1 与 l3 成为 1 层，root 与 l4 成为 2 层，l5 仍被折叠为 +1
    const viewFromL2 = computeConcentricNeighborhood(doc, l2, 2);
    expect(viewFromL2.placementById[l2].hop).toBe(0);
    expect(viewFromL2.placementById[l2].x).toBe(0);
    expect(viewFromL2.placementById[l2].y).toBe(0);
    expect(viewFromL2.placementById[l1].hop).toBe(1);
    expect(viewFromL2.placementById[l3].hop).toBe(1);
    expect(viewFromL2.placementById[doc.rootId].hop).toBe(2);
    expect(viewFromL2.placementById[l4].hop).toBe(2);
    expect(viewFromL2.placementById[l4].hiddenDeeperCount).toBe(1);
    expect(viewFromL2.placementById[l5]).toBeUndefined();

    // 全局网络雷达包含全部 6 个节点的归一化坐标
    const radar = computeGlobalRadarLayout(doc);
    expect(Object.keys(radar)).toHaveLength(6);
  });

  it('删除单个问题节点仅移除该节点及关联边，绝不级联误删网状相连的其它问题，且保护核心事项起点', () => {
    const doc = newNetworkDocument('核心事项');
    const q1 = addQuestionNode(doc, doc.rootId, { title: '问题 1？' });
    const q2 = addQuestionNode(doc, q1, { title: '问题 2？' });
    connectNetworkNodes(doc, doc.rootId, q2);

    expect(() => removeNetworkNode(doc, doc.rootId)).toThrow(/核心事项起点不能删除/);

    removeNetworkNode(doc, q1);
    expect(doc.nodes[q1]).toBeUndefined();
    expect(doc.nodes[q2]).toBeDefined();
    expect(doc.networkEdges).toHaveLength(1);

    // 断开剩余边后 q2 成为暂未连线节点，视野计算能安全识别到 orphan 托盘
    updateNetworkEdgeLabel(doc, doc.networkEdges![0].id, '直连');
    disconnectNetworkEdge(doc, doc.networkEdges![0].id);
    const view = computeConcentricNeighborhood(doc, doc.rootId, 2);
    expect(view.disconnectedIds).toEqual([q2]);
  });

  it('省流版严格执行 <= 1000 词门禁（中英数与公式一致计量、交互组件豁免源码膨胀），完整版无词数上限', () => {
    // 4 个汉字 + 3 个英文/数字标识 = 7 词
    expect(countTextWords('模型精度 BF16, FP8 与 past_key_values')).toBe(8);

    const doc = newNetworkDocument('dspark 核心事项');
    const qId = addQuestionNode(doc, doc.rootId, { title: '指标含义与公式是什么？' });
    const node = doc.nodes[qId];

    // 恰好 1000 词（998 个汉字 + 1 个公式词 + 1 个 html-widget 块）合法通过
    const exact1000: RichNode = {
      type: 'doc',
      content: [
        {
          type: 'paragraph',
          content: [
            { type: 'text', text: '词'.repeat(998) },
            { type: 'mathInline', attrs: { latex: 'alpha_1' } },
          ],
        },
        {
          type: 'codeBlock',
          attrs: { language: 'html-widget' },
          content: [{ type: 'text', text: '<div>' + 'long widget source '.repeat(400) + '</div>' }],
        },
      ],
    };
    expect(countRichBodyWords(exact1000)).toBe(MAX_BRIEF_WORDS);
    expect(() => setNodeVariantBody(node, 'brief', exact1000)).not.toThrow();
    expect(() => validateDocument(doc)).not.toThrow();

    // 1001 词省流版立即触发硬上限拦截
    const over1001 = paragraphDoc('词'.repeat(1001));
    expect(countRichBodyWords(over1001)).toBe(1001);
    expect(() => setNodeVariantBody(node, 'brief', over1001)).toThrow(/1000 词/);

    // 完整版写入 5000 词完全无限制
    const longFull = paragraphDoc('详'.repeat(5000));
    expect(() => setNodeVariantBody(node, 'full', longFull)).not.toThrow();
    expect(countRichBodyWords(getNodeVariantBody(node, 'full'))).toBe(5000);
    expect(() => validateDocument(doc)).not.toThrow();

    // Target ID 编解码与跨标签会话保持
    const encoded = encodeBodyTargetId(qId, 'brief');
    expect(decodeBodyTargetId(encoded)).toEqual({ nodeId: qId, variant: 'brief' });
    expect(decodeBodyTargetId(qId)).toEqual({ nodeId: qId, variant: 'full' });

    saveNetworkViewSession(doc.id, {
      focusId: qId,
      history: [doc.rootId, qId],
      cardVariant: 'full',
      drawerWidth: 600,
    });
    expect(getNetworkViewSession(doc.id)?.focusId).toBe(qId);
    expect(getNetworkViewSession(doc.id)?.cardVariant).toBe('full');
    expect(getNetworkViewSession(doc.id)?.drawerWidth).toBe(600);

    // 串联演示在环状知识网络下不死循环，且优先采用省流版内容生成幻灯片
    const sections = mindmapPresentationSections(doc, doc.rootId);
    expect(sections.length).toBeGreaterThanOrEqual(2);
  });
});
