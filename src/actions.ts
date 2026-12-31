import { call,chooseAsset,chooseProject,savePath } from './bridge';
import { getState,editDocument,patchState,showError,addAsset,flushSave,activateDocument,refreshLibrary,collectValueAssetIds,prunePurgedAssetsFromState } from './state';
import { addChild,removeNode,reparent } from './domain/tree';
import { addQuestionNode, buildNetworkAdjacency, isNetworkDocument, removeNetworkNode } from './domain/network';
import type { NodeKind,MindDocument,Asset } from './domain/types';
import { commitDrafts } from './editing';
import {startOperation} from './operations';
import {cleanAssetTitle,importLocalMedia,importMediaFile} from './media-import';

export function addNode(requestedKind?:NodeKind,parentId?:string,sibling=false) {
  try{commitDrafts();}catch(error){showError(error);return;}
  const current=getState();if(!current.doc)return;
  if(isNetworkDocument(current.doc)){
    const anchor=parentId??current.selectedId??current.doc.rootId;
    let created='';
    editDocument(doc=>{created=addQuestionNode(doc,anchor);});
    if(created)patchState({selectedId:created,titleEditing:created,editingId:null});
    return;
  }
  const kind=requestedKind??current.library?.defaultNodeKind??'text';
  let id=parentId??current.selectedId??current.doc.rootId;
  if(sibling)id=current.doc.nodes[id].parentId??current.doc.rootId;
  let created='';
  editDocument(doc=>{created=addChild(doc,id,kind);});
  if(created){patchState({selectedId:created,titleEditing:kind==='text'||kind==='card'?created:null,editingId:null});
    if(kind==='image'||kind==='video'||kind==='pdf')void replaceMedia(created);}
}
export type PendingNodeDeletion = {
  documentId: string;
  nodeId: string;
  title: string;
  childCount: number;
  assetIds: string[];
  exclusiveAssetCount: number;
  exclusiveBytes: number;
};
export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}
export function planSelectedNodeDeletion(): PendingNodeDeletion | null {
  commitDrafts();
  const s = getState();
  if (!s.doc || !s.selectedId) return null;
  if (s.selectedId === s.doc.rootId) {
    showError(isNetworkDocument(s.doc) ? '核心事项起点不能删除，可直接修改内容' : '根节点不能删除');
    return null;
  }
  const target = s.doc.nodes[s.selectedId];
  if (!target) return null;
  const simulated = structuredClone(s.doc);
  if (isNetworkDocument(simulated)) removeNetworkNode(simulated, s.selectedId);
  else removeNode(simulated, s.selectedId);
  const removedIds = Object.keys(s.doc.nodes).filter(id => !simulated.nodes[id]);
  const removedAssets = new Set<string>();
  for (const id of removedIds) collectValueAssetIds(s.doc.nodes[id], removedAssets);
  const survivingAssets = collectValueAssetIds(simulated.nodes);
  const exclusiveIds = [...removedAssets].filter(id => !survivingAssets.has(id));
  const assetMap = new Map((s.library?.assets ?? []).map(a => [a.id, a]));
  const exclusiveBytes = exclusiveIds.reduce((sum, id) => sum + (assetMap.get(id)?.byteSize ?? 0), 0);
  const rawTitle = target.title.trim() || (target.altText ? cleanAssetTitle(target.altText, '未命名节点') : '未命名节点');
  return {
    documentId: s.doc.id,
    nodeId: s.selectedId,
    title: rawTitle,
    childCount: Math.max(0, removedIds.length - 1),
    assetIds: [...removedAssets],
    exclusiveAssetCount: exclusiveIds.length,
    exclusiveBytes,
  };
}
export function requestDeleteSelected() {
  try {
    const plan = planSelectedNodeDeletion();
    if (plan) window.dispatchEvent(new CustomEvent('qingtu-request-delete-node', { detail: plan }));
  } catch (error) {
    showError(error);
  }
}
export async function confirmNodeDeletion(plan: PendingNodeDeletion): Promise<void> {
  commitDrafts();
  const s = getState();
  if (!s.doc || s.doc.id !== plan.documentId || !s.doc.nodes[plan.nodeId]) return;
  if (isNetworkDocument(s.doc)) {
    const adj = buildNetworkAdjacency(s.doc);
    const fallbackFocus = adj[plan.nodeId]?.[0]?.neighborId ?? s.doc.rootId;
    editDocument(d => removeNetworkNode(d, plan.nodeId));
    patchState({ selectedId: fallbackFocus, editingId: null, titleEditing: null });
  } else {
    const parent = s.doc.nodes[plan.nodeId]?.parentId;
    editDocument(d => removeNode(d, plan.nodeId));
    if (parent) patchState({ selectedId: parent, editingId: null, titleEditing: null });
  }
  if (plan.assetIds.length > 0) {
    await flushSave();
    const res = await call<{ purgedIds: string[]; purgedCount: number; freedBytes: number }>('purge_unused_assets', {
      candidateIds: plan.assetIds,
    });
    if (res?.purgedIds?.length) {
      prunePurgedAssetsFromState(res.purgedIds);
      patchState({
        notice: `已删除节点，并从资料库清理 ${res.purgedCount} 个资源文件（释放 ${formatBytes(res.freedBytes)}）`,
      });
    } else {
      patchState({ notice: '已删除节点（关联媒体仍被其他节点或导图引用，已保留）' });
    }
  }
}
export function deleteSelected() {
  requestDeleteSelected();
}
export async function importFiles(files:File[],targetId?:string,drop?:{position:{x:number;y:number};positions:Record<string,{x:number;y:number}>}){
  try{commitDrafts();}catch(error){showError(error);return;}
  const origin=getState(),docId=origin.doc?.id,storage=origin.library?.storagePath,target=targetId??origin.selectedId??origin.doc?.rootId;
  if(!origin.doc||!target)return;
  const operation=startOperation('media-import');const current=()=>!operation.signal.aborted&&getState().doc?.id===docId&&getState().library?.storagePath===storage&&!!getState().doc?.nodes[target];
  try{patchState({busy:'正在导入本地媒体…'});const assets:Asset[]=[];
    for(const file of files){const asset=await importMediaFile(file,operation.signal);if(!current())return;assets.push(asset);}
    if(!current())return;assets.forEach(addAsset);let selected=target;
    editDocument(doc=>{const node=doc.nodes[target],intoCard=node.kind==='card'&&!drop;if(drop){doc.layoutMode='free';for(const [id,position] of Object.entries(drop.positions))if(doc.nodes[id])doc.nodes[id].position=position;}
      for(const [index,asset] of assets.entries()){
      const kind:NodeKind=asset.mime==='application/pdf'?'pdf':asset.mime.startsWith('video/')?'video':'image';
      if(isNetworkDocument(doc)&&kind==='pdf')throw new Error('知识网络卡片支持内嵌图片与视频；PDF 文献请在思维导图中作为文献节点打开');
      if((intoCard||isNetworkDocument(doc))&&kind!=='pdf')(node.body.content??=[]).push({type:kind==='video'?'video':'assetImage',attrs:{assetId:asset.id,alt:asset.name}});
      else{const id=addChild(doc,target,kind);doc.nodes[id].assetId=asset.id;doc.nodes[id].altText=asset.name;if(!doc.nodes[id].title&&(kind==='image'||kind==='pdf'))doc.nodes[id].title=cleanAssetTitle(asset.name,kind==='pdf'?'PDF 文档':'图片');if(drop)doc.nodes[id].position={x:drop.position.x+index*35,y:drop.position.y+index*35};selected=id;}
    }if(intoCard&&assets.some(a=>a.mime!=='application/pdf'))node.contentCollapsed=false;});patchState({selectedId:selected,editingId:null,titleEditing:null});
  }catch(error){if(current())showError(error);}
  finally{if(operation.isCurrent()&&getState().busy==='正在导入本地媒体…')patchState({busy:''});operation.finish();}
}
export function moveToParent(target:string) {
  try{commitDrafts();}catch(error){showError(error);return;}
  const s=getState();if(!s.selectedId)return;
  editDocument(d=>reparent(d,s.selectedId!,target));
}
export async function replaceMedia(id:string) {
  try{commitDrafts();}catch(error){showError(error);return;}
  const origin=getState(),docId=origin.doc?.id,storage=origin.library?.storagePath;
  const kind=origin.doc?.nodes[id]?.kind;if(kind!=='image'&&kind!=='video'&&kind!=='pdf')return;
  const operation=startOperation('media-import');
  const current=()=>!operation.signal.aborted&&getState().doc?.id===docId&&getState().library?.storagePath===storage&&getState().doc?.nodes[id]?.kind===kind;
  try {
    const path=await chooseAsset(kind);if(!path||!current())return;
    patchState({busy:'正在导入本地媒体…'});
    const asset=await importLocalMedia(path,kind,operation.signal);if(!current())return;
    addAsset(asset);editDocument(d=>{if(d.nodes[id]){d.nodes[id].assetId=asset.id;d.nodes[id].altText=asset.name;if(!d.nodes[id].title.trim()&&(kind==='image'||kind==='pdf'))d.nodes[id].title=cleanAssetTitle(asset.name,kind==='pdf'?'PDF 文档':'图片');}});
  }catch(error){if(current())showError(error);}
  finally{if(operation.isCurrent()&&getState().busy==='正在导入本地媒体…')patchState({busy:''});operation.finish();}
}
export async function importProject(path?:string) {
  try {
    const filename=path??await chooseProject();if(!filename)return;
    await flushSave();patchState({busy:'正在校验并打开项目…'});
    const doc=await call<MindDocument>('import_project',{path:filename});
    await refreshLibrary();await activateDocument(doc);patchState({busy:'',notice:'项目已作为新文档导入，原文件保持不变'});
  }catch(error){showError(error);}
}
export async function exportProject() {
  try {
    commitDrafts();
    const initial=getState().doc;if(!initial)return;
    const path=await savePath('导出完整项目',initial.title+'.qmap','qmap');if(!path)return;
    const doc=getState().doc;if(!doc||doc.id!==initial.id)throw new Error('当前文档已切换，请重新导出');
    patchState({busy:'正在导出完整项目…'});await call('export_snapshot',{document:doc,path});
    patchState({busy:'',notice:getState().saving==='saved'?'项目已导出，包含全部内容和原始媒体':'当前内容已导出；资料库仍有未保存内容，请保留备份'});
  }catch(error){showError(error);}
}
export async function exportPng() {
  try {
    commitDrafts();
    const doc=getState().doc;if(!doc)return;patchState({editingId:null,titleEditing:null});
    const path=await savePath('导出可见导图',doc.title+'.png','png');if(!path)return;
    if(getState().doc?.id!==doc.id)throw new Error('当前文档已切换，请重新导出');
    patchState({busy:'正在生成导图图片…'});
    window.dispatchEvent(new CustomEvent('qingtu-export-png',{detail:path}));
  }catch(error){showError(error);}
}
