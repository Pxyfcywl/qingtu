import { beforeEach, describe, expect, it, vi } from 'vitest';
vi.mock('../src/bridge', () => ({
  call: vi.fn(),
  libraryInfo: vi.fn(),
  chooseAsset: vi.fn(),
  chooseProject: vi.fn(),
  assetUrl: vi.fn(),
  savePath: vi.fn(),
}));
import { call } from '../src/bridge';
import { confirmNodeDeletion, planSelectedNodeDeletion } from '../src/actions';
import { activateDocument, editDocument, getState, patchState, undoCommand } from '../src/state';
import { addChild, newDocument } from '../src/domain/tree';
import type { Asset } from '../src/domain/types';

const makeAsset = (id: string, byteSize: number): Asset => ({
  id,
  sha256: id,
  mime: 'image/png',
  byteSize,
  width: 100,
  height: 100,
  relativePath: `assets/${id}.png`,
  thumbnailPath: `thumbs/${id}.png`,
  name: `${id.slice(0, 6)}.png`,
});

describe('节点删除二次确认计划与磁盘资源清理', () => {
  const id1 = '1'.repeat(64);
  const id2 = '2'.repeat(64);
  const idShared = '3'.repeat(64);

  beforeEach(async () => {
    vi.mocked(call).mockReset();
    vi.mocked(call).mockImplementation(async (command, args) => {
      if (command === 'save_document') {
        return { revision: ((args?.patch as { baseRevision: number })?.baseRevision ?? 0) + 1 } as never;
      }
      if (command === 'purge_unused_assets') {
        return { purgedIds: [id1, id2], purgedCount: 2, freedBytes: 3072 } as never;
      }
      return undefined as never;
    });
    const doc = newDocument('资源清理测试');
    await activateDocument(doc);
    patchState({
      library: {
        initialized: true,
        storagePath: '/tmp/library',
        configPath: '/tmp/settings.json',
        recentId: doc.id,
        documents: [],
        assets: [makeAsset(id1, 1024), makeAsset(id2, 2048), makeAsset(idShared, 4096)],
      },
    });
  });

  it('卡片含多张图片时准确识别独占资源与共享资源，确认删除后清理并修剪失效撤销历史', async () => {
    let cardId = '';
    let otherId = '';
    editDocument(doc => {
      cardId = addChild(doc, doc.rootId, 'card');
      doc.nodes[cardId].title = '多图笔记卡片';
      doc.nodes[cardId].body = {
        type: 'doc',
        content: [
          { type: 'assetImage', attrs: { assetId: id1, alt: '图1' } },
          { type: 'assetImage', attrs: { assetId: id2, alt: '图2' } },
          { type: 'assetImage', attrs: { assetId: idShared, alt: '共用图' } },
        ],
      };
      addChild(doc, cardId, 'text');
      otherId = addChild(doc, doc.rootId, 'image');
      doc.nodes[otherId].assetId = idShared;
    });
    patchState({ selectedId: cardId });

    const plan = planSelectedNodeDeletion();
    expect(plan).not.toBeNull();
    expect(plan!.title).toBe('多图笔记卡片');
    expect(plan!.childCount).toBe(1);
    expect(plan!.assetIds.sort()).toEqual([id1, id2, idShared].sort());
    expect(plan!.exclusiveAssetCount).toBe(2);
    expect(plan!.exclusiveBytes).toBe(3072);

    await confirmNodeDeletion(plan!);
    expect(getState().doc!.nodes[cardId]).toBeUndefined();
    expect(call).toHaveBeenCalledWith('purge_unused_assets', { candidateIds: expect.arrayContaining([id1, id2, idShared]) });
    expect(getState().library!.assets.map(a => a.id)).toEqual([idShared]);
    // Undo history referencing purged id1/id2 must be pruned so Cmd+Z never restores deleted disk files
    undoCommand();
    expect(getState().doc!.nodes[cardId]).toBeUndefined();
  });

  it('纯文字节点确认删除时不触发磁盘清理，仍可正常 Cmd+Z 撤销恢复', async () => {
    let textId = '';
    editDocument(doc => {
      textId = addChild(doc, doc.rootId, 'text');
      doc.nodes[textId].title = '普通想法';
    });
    patchState({ selectedId: textId });
    const plan = planSelectedNodeDeletion()!;
    expect(plan.assetIds).toEqual([]);
    await confirmNodeDeletion(plan);
    expect(getState().doc!.nodes[textId]).toBeUndefined();
    expect(call).not.toHaveBeenCalledWith('purge_unused_assets', expect.anything());
    undoCommand();
    expect(getState().doc!.nodes[textId]?.title).toBe('普通想法');
  });
});
