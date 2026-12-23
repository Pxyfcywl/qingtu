import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { addChild, newDocument } from '../src/domain/tree';
import { estimateSize, layoutTree, reorderByVisualPosition, type VisualRect } from '../src/domain/layout';

function rectsFromPositions(doc: ReturnType<typeof newDocument>): Record<string, VisualRect> {
  const out: Record<string, VisualRect> = {};
  for (const node of Object.values(doc.nodes)) {
    const size = estimateSize(node, node.id === doc.rootId);
    out[node.id] = { x: node.position.x, y: node.position.y, width: size.width, height: size.height };
  }
  return out;
}

describe('按人眼可视位置自动整理布局与消除 macOS 拖动拖尾', () => {
  it('将后创建的 CUA 拖到 RUA 上方后点击自动布局，CUA 及其子树保持在 RUA 上方', () => {
    const doc = newDocument('Agent 研究');
    const skydive = addChild(doc, doc.rootId, 'text');
    doc.nodes[skydive].title = 'skydive';

    // RUA created first, CUA created second -> initial childIds is [rua, cua]
    const rua = addChild(doc, skydive, 'card');
    doc.nodes[rua].title = 'RUA';
    const cua = addChild(doc, skydive, 'card');
    doc.nodes[cua].title = 'CUA';
    const openSkydive = addChild(doc, cua, 'card');
    doc.nodes[openSkydive].title = 'openskydive';

    expect(doc.nodes[skydive].childIds).toEqual([rua, cua]);

    // User visually drags CUA above RUA in free mode
    doc.layoutMode = 'free';
    doc.nodes[doc.rootId].position = { x: 0, y: 300 };
    doc.nodes[skydive].position = { x: 260, y: 300 };
    doc.nodes[cua].position = { x: 460, y: 110 };
    doc.nodes[rua].position = { x: 460, y: 320 };
    doc.nodes[openSkydive].position = { x: 960, y: 420 };

    const changed = reorderByVisualPosition(doc, rectsFromPositions(doc));
    expect(changed).toBe(true);
    expect(doc.nodes[skydive].childIds).toEqual([cua, rua]);

    doc.layoutMode = 'auto';
    const laidOut = layoutTree(doc);
    expect(laidOut[cua].y).toBeLessThan(laidOut[rua].y);
    expect(laidOut[openSkydive].y).toBeLessThan(laidOut[rua].y);
  });

  it('高卡片顶栏位于短节点上方时，仍按人眼顶栏顺序将高卡片排在上方', () => {
    const doc = newDocument('高度差异排序');
    const shortNode = addChild(doc, doc.rootId, 'text');
    const tallCard = addChild(doc, doc.rootId, 'card');

    const rects: Record<string, VisualRect> = {
      [doc.rootId]: { x: 0, y: 200, width: 220, height: 68 },
      [tallCard]: { x: 320, y: 80, width: 432, height: 460 },   // top=80, center=310
      [shortNode]: { x: 320, y: 160, width: 140, height: 48 },  // top=160, center=184
    };

    reorderByVisualPosition(doc, rects);
    expect(doc.nodes[doc.rootId].childIds).toEqual([tallCard, shortNode]);
  });

  it('将根节点右侧分支拖到根节点左侧后自动布局，自动切换为左侧分支并同步后代方向', () => {
    const doc = newDocument('跨侧整理');
    const rightKeep = addChild(doc, doc.rootId, 'text');
    const movedLeft = addChild(doc, doc.rootId, 'text');
    const subChild = addChild(doc, movedLeft, 'card');

    expect(doc.nodes[movedLeft].side).toBe('right');
    const rects: Record<string, VisualRect> = {
      [doc.rootId]: { x: 0, y: 0, width: 200, height: 68 },
      [rightKeep]: { x: 300, y: 0, width: 120, height: 48 },
      [movedLeft]: { x: -260, y: 0, width: 120, height: 48 },
      [subChild]: { x: -720, y: 0, width: 432, height: 150 },
    };

    reorderByVisualPosition(doc, rects);
    expect(doc.nodes[movedLeft].side).toBe('left');
    expect(doc.nodes[subChild].side).toBe('left');

    const laidOut = layoutTree(doc);
    expect(laidOut[movedLeft].x).toBeLessThan(laidOut[doc.rootId].x);
    expect(laidOut[rightKeep].x).toBeGreaterThan(laidOut[doc.rootId].x);
  });

  it('折叠中的子分支保持原有内部顺序不变', () => {
    const doc = newDocument('折叠保护');
    const folder = addChild(doc, doc.rootId, 'text');
    const a = addChild(doc, folder, 'text');
    const b = addChild(doc, folder, 'text');
    doc.nodes[folder].childrenCollapsed = true;
    doc.nodes[a].position = { x: 500, y: 400 };
    doc.nodes[b].position = { x: 500, y: 100 };

    reorderByVisualPosition(doc, rectsFromPositions(doc));
    expect(doc.nodes[folder].childIds).toEqual([a, b]);
  });

  it('节点样式移除 WebKit 拖尾触发源 filter:drop-shadow 与正值 outline-offset，并启用拖拽 GPU 合成层', () => {
    const root = resolve(__dirname, '..');
    const nodesCss = readFileSync(resolve(root, 'src/styles-nodes.css'), 'utf8');
    const connectionsCss = readFileSync(resolve(root, 'src/styles-connections.css'), 'utf8');

    expect(nodesCss).not.toContain('filter:drop-shadow');
    expect(nodesCss).not.toMatch(/\.mind-node\.is-selected\{[^}]*outline-offset/);
    expect(nodesCss).toContain('.react-flow__node{backface-visibility:hidden;-webkit-backface-visibility:hidden}');
    expect(nodesCss).toContain('.react-flow__node.selected,.react-flow__node.dragging{will-change:transform');
    expect(connectionsCss).not.toContain('outline-offset:5px');
  });
});
