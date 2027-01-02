import { describe, expect, it, beforeEach } from 'vitest';
import {
  addQuestionNode,
  buildNetworkDirectoryTree,
  buildObstacleAvoidingEdgePath,
  computeConcentricNeighborhood,
  computeGlobalRadarLayout,
  computeSpotlightGraphState,
  connectNetworkNodes,
  countTextWords,
  disconnectNetworkEdge,
  findCenterFocusNodeAtViewport,
  migrateLegacyNetworkDocument,
  newNetworkDocument,
  removeNetworkNode,
  resolveNetworkNodeColor,
  resolvePreviousFocusTrail,
  segmentHitsCardBox,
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

describe('知识网络（同心双环 2-Hop + 目录树 + 上一题红线 + 历史双版本无损合并）', () => {
  beforeEach(() => {
    clearAllWorkspaceSessions();
  });

  it('支持核心事项起点、绿/橙/红/紫四色标记与自由环状连线，并拒绝自环', () => {
    const doc = newNetworkDocument('训练并评测 dspark 投机解码模型');
    const q1 = addQuestionNode(doc, doc.rootId, {
      title: 'BF16、FP8、INT8 的差异在哪，怎么影响推理与 Verify？',
      color: 'green',
      edgeLabel: '精度底座',
    });
    const q2 = addQuestionNode(doc, q1, {
      title: 'Verify 被 Reject 后为什么必须从 max(0, p-q) 重采样？',
      color: 'orange',
    });
    const q3 = addQuestionNode(doc, q2, {
      title: 'Verify 截断后怎么回滚 KV Cache 并衔接下一轮 Decode？',
      color: 'red',
    });
    doc.nodes[q3].color = 'purple';
    expect(resolveNetworkNodeColor(doc.nodes[q3])).toBe('purple');

    // 跨分支三角闭环（自由球网结构）
    const crossEdgeId = connectNetworkNodes(doc, q3, doc.rootId, '核心代码闭环');
    connectNetworkNodes(doc, q3, q1, '低精度影响临界拒绝');
    expect(() => validateDocument(doc)).not.toThrow();

    const sameId = connectNetworkNodes(doc, doc.rootId, q3, '更新后的关系词');
    expect(sameId).toBe(crossEdgeId);
    expect(() => connectNetworkNodes(doc, q1, q1)).toThrow(/自身/);
  });

  it('5+ 层深网单屏只展示 2 层，准确计算左上角无环生成目录树与「上一问题」红线回溯边', () => {
    const doc = newNetworkDocument('核心事项：dspark 源码阅读');
    const l1 = addQuestionNode(doc, doc.rootId, { title: '第 1 层：model 变量含义？', color: 'green' });
    const l2 = addQuestionNode(doc, l1, { title: '第 2 层：train 变量含义？', color: 'orange' });
    const l3 = addQuestionNode(doc, l2, { title: '第 3 层：python 训练器区别？', color: 'red' });
    const l4 = addQuestionNode(doc, l3, { title: '第 4 层：多步展开 Group？', color: 'purple' });

    // 加入环路验证目录树生成不会死循环
    connectNetworkNodes(doc, l3, l1);

    const tree = buildNetworkDirectoryTree(doc);
    expect(tree.itemsById[doc.rootId].depth).toBe(0);
    expect(tree.itemsById[l1].depth).toBe(1);
    expect(tree.itemsById[l4].depth).toBeGreaterThanOrEqual(2);

    // 从 l2 点击进入 l3：当前焦点为 l3，上一问题为 l2 -> 连接 l3 与 l2 的边应被标记为红线回溯边
    const viewAtL3 = computeConcentricNeighborhood(doc, l3, 2);
    const trailFromL2 = resolvePreviousFocusTrail(viewAtL3, l2);
    expect(trailFromL2.isPrevVisible).toBe(true);
    expect(trailFromL2.needsVirtualRedArc).toBe(false);
    expect(trailFromL2.redEdgeIds.size).toBe(1);

    // 若从 2 层远的 doc.rootId 跳到 l2：红线路径覆盖 root -> l1 -> l2 两段可见边
    const viewAtL2 = computeConcentricNeighborhood(doc, l2, 2);
    const trailFromRoot = resolvePreviousFocusTrail(viewAtL2, doc.rootId);
    expect(trailFromRoot.isPrevVisible).toBe(true);
    expect(trailFromRoot.redEdgeIds.size).toBe(2);

    const radar = computeGlobalRadarLayout(doc);
    expect(Object.keys(radar)).toHaveLength(5);
  });

  it('历史版本同时存在省流版与完整版时，自动无损将完整版拼接到省流版下方合并为单一正文', () => {
    const doc = newNetworkDocument('历史数据迁移验证');
    const qBoth = addQuestionNode(doc, doc.rootId, { title: '同时写了省流和完整的问题？' });
    const qOnlyBrief = addQuestionNode(doc, doc.rootId, { title: '只写了省流版的问题？' });
    const qOnlyFull = addQuestionNode(doc, doc.rootId, { title: '只写了完整版的问题？' });

    doc.nodes[qBoth].briefBody = paragraphDoc('第一部分：省流核心结论');
    doc.nodes[qBoth].body = paragraphDoc('第二部分：完整推导与表格');
    doc.nodes[qBoth].difficulty = 'deep';

    doc.nodes[qOnlyBrief].briefBody = paragraphDoc('仅省流版正文');
    doc.nodes[qOnlyFull].briefBody = paragraphDoc('');
    doc.nodes[qOnlyFull].body = paragraphDoc('仅完整版正文');

    const changed = migrateLegacyNetworkDocument(doc);
    expect(changed).toBe(true);

    // 同时存在：省流版在上 + 分隔线 + 完整版在下，且 briefBody 已清理
    expect(doc.nodes[qBoth].briefBody).toBeUndefined();
    expect(doc.nodes[qBoth].color).toBe('red'); // deep 自动映射为红色
    const bothBlocks = doc.nodes[qBoth].body.content!;
    expect(bothBlocks).toHaveLength(3);
    expect(bothBlocks[0].content?.[0].text).toBe('第一部分：省流核心结论');
    expect(bothBlocks[1].type).toBe('horizontalRule');
    expect(bothBlocks[2].content?.[0].text).toBe('第二部分：完整推导与表格');

    // 仅有省流版：直接提升为主正文，不插入多余分隔线
    expect(doc.nodes[qOnlyBrief].briefBody).toBeUndefined();
    expect(doc.nodes[qOnlyBrief].body.content?.[0].content?.[0].text).toBe('仅省流版正文');

    // 仅有完整版：原样保留
    expect(doc.nodes[qOnlyFull].briefBody).toBeUndefined();
    expect(doc.nodes[qOnlyFull].body.content?.[0].content?.[0].text).toBe('仅完整版正文');

    expect(() => validateDocument(doc)).not.toThrow();
    expect(mindmapPresentationSections(doc, doc.rootId).length).toBeGreaterThanOrEqual(3);
  });

  it('单节点删除保护邻居不误删，会话完整记忆上一问题 ID 与目录树折叠状态', () => {
    expect(countTextWords('模型精度 BF16, FP8 与 past_key_values')).toBe(8);
    const doc = newNetworkDocument('核心事项');
    const q1 = addQuestionNode(doc, doc.rootId, { title: '问题 1？' });
    const q2 = addQuestionNode(doc, q1, { title: '问题 2？' });
    connectNetworkNodes(doc, doc.rootId, q2);

    expect(() => removeNetworkNode(doc, doc.rootId)).toThrow(/核心事项起点不能删除/);
    removeNetworkNode(doc, q1);
    expect(doc.nodes[q1]).toBeUndefined();
    expect(doc.nodes[q2]).toBeDefined();

    updateNetworkEdgeLabel(doc, doc.networkEdges![0].id, '直连');
    disconnectNetworkEdge(doc, doc.networkEdges![0].id);
    expect(computeConcentricNeighborhood(doc, doc.rootId, 2).disconnectedIds).toEqual([q2]);

    saveNetworkViewSession(doc.id, {
      focusId: q2,
      prevFocusId: doc.rootId,
      treeOpen: false,
      collapsedTreeIds: [doc.rootId],
    });
    const session = getNetworkViewSession(doc.id)!;
    expect(session.focusId).toBe(q2);
    expect(session.prevFocusId).toBe(doc.rootId);
    expect(session.treeOpen).toBe(false);
    expect(session.collapsedTreeIds).toEqual([doc.rootId]);
  });

  it('探照灯蜂窝画布：1/2层清晰不变浅、3/4/5+层渐隐不可见、单击点亮、拖动吸附中心与连线模式全图可见', () => {
    const doc = newNetworkDocument('核心事项：探照灯验证');
    const h1 = addQuestionNode(doc, doc.rootId, { title: '1跳问题' });
    const h2 = addQuestionNode(doc, h1, { title: '2跳问题' });
    const h3 = addQuestionNode(doc, h2, { title: '3跳问题' });
    const h4 = addQuestionNode(doc, h3, { title: '4跳问题' });
    const h5 = addQuestionNode(doc, h4, { title: '5跳问题' });

    // 每个节点自动分配互不重叠的蜂窝固定坐标
    const coords = new Set(
      Object.values(doc.nodes).map(n => `${n.position.x},${n.position.y}`)
    );
    expect(coords.size).toBe(6);

    // 默认探照灯迷雾：0/1/2 不变浅 (opacity=1)，3 虚线变浅 (0.42)，4 微弱 (0.16)，5 隐藏 (0)
    const fog = computeSpotlightGraphState(doc, doc.rootId);
    expect(fog.nodes[doc.rootId].opacity).toBe(1);
    expect(fog.nodes[h1].opacity).toBe(1);
    expect(fog.nodes[h1].dashed).toBe(false);
    expect(fog.nodes[h2].opacity).toBe(1);
    expect(fog.nodes[h2].dashed).toBe(false);
    expect(fog.nodes[h3].tier).toBe('fade3');
    expect(fog.nodes[h3].opacity).toBeCloseTo(0.42, 2);
    expect(fog.nodes[h3].dashed).toBe(true);
    expect(fog.nodes[h4].tier).toBe('fade4');
    expect(fog.nodes[h4].opacity).toBeCloseTo(0.16, 2);
    expect(fog.nodes[h5].tier).toBe('hidden');
    expect(fog.nodes[h5].opacity).toBe(0);
    expect(fog.nodes[h5].visible).toBe(false);

    // 单击点亮 h3：中心仍为 rootId，但 h3 不再变浅
    const pinnedState = computeSpotlightGraphState(doc, doc.rootId, {
      pinnedIds: new Set([h3]),
    });
    expect(pinnedState.centerId).toBe(doc.rootId);
    expect(pinnedState.nodes[h3].tier).toBe('pinned');
    expect(pinnedState.nodes[h3].opacity).toBe(1);
    expect(pinnedState.nodes[h3].dashed).toBe(false);

    // 开启连线模式：包括 5 跳节点在内的全图所有节点 100% 可见
    const linkState = computeSpotlightGraphState(doc, doc.rootId, { linkMode: true });
    expect(linkState.visibleCount).toBe(6);
    expect(linkState.nodes[h5].visible).toBe(true);
    expect(linkState.nodes[h5].opacity).toBe(1);

    // 视野拖动到 h1 坐标附近时，自动将中心聚焦吸附到 h1（小偏移保持防抖）
    expect(findCenterFocusNodeAtViewport(doc, 5, -4, doc.rootId, fog.nodes)).toBe(doc.rootId);
    expect(
      findCenterFocusNodeAtViewport(
        doc,
        doc.nodes[h1].position.x,
        doc.nodes[h1].position.y,
        doc.rootId,
        fog.nodes
      )
    ).toBe(h1);
  });

  it('超过 6 个直连子问题时优先选择无遮挡交错槽位，且跨节点直连边自动弧线绕开中间卡片（避免伪造「0层—2层—1层」假象）', () => {
    // 1. 同一锚点连续延展 10 个直连子问题：前 6 个占满第 1 环后，第 7~10 个应优先选无遮挡错位通道，不直接压在第 1 环卡片正后方
    const doc = newNetworkDocument('问问题');
    const children: string[] = [];
    for (let i = 1; i <= 10; i++) {
      children.push(addQuestionNode(doc, doc.rootId, { title: `追问 ${i}` }));
    }
    const rootPos = doc.nodes[doc.rootId].position;
    for (let i = 6; i < 10; i++) {
      const childPos = doc.nodes[children[i]].position;
      const blockedBySibling = children.some((otherId, idx) => {
        if (idx === i) return false;
        const op = doc.nodes[otherId].position;
        return segmentHitsCardBox(rootPos.x, rootPos.y, childPos.x, childPos.y, op.x, op.y, 104, 47);
      });
      expect(blockedBySibling).toBe(false);
    }

    // 2. 即使在已有历史坐标或跨图手动连线中三点共线（verify[-464,0] — Model[-232,0] — 问问题[0,0]），
    //    直连边 verify <-> 问问题 也必须自动生成避障弧线绕过中间 2 层卡片 Model，绝不从卡片背后直穿
    const routed = buildObstacleAvoidingEdgePath(
      { x: -464, y: 0 },
      { x: 0, y: 0 },
      [
        { x: -232, y: 0 },
        { x: -348, y: -114 },
        { x: -116, y: -114 },
      ]
    );
    expect(routed.curved).toBe(true);
    expect(routed.path.startsWith('M -464 0 C ')).toBe(true);
    expect(Math.abs(routed.labelY)).toBeGreaterThan(48);

    // 相邻无遮挡连线继续保持简洁直线
    const direct = buildObstacleAvoidingEdgePath(
      { x: -232, y: 0 },
      { x: 0, y: 0 },
      [{ x: -464, y: 0 }]
    );
    expect(direct.curved).toBe(false);
    expect(direct.path).toBe('M -232 0 L 0 0');
  });
});
