import type { RichNode } from './domain/types';

type Draft={commit:()=>void;composing:()=>boolean};
const drafts=new Map<string,Draft>();
const bodyPoints=new Map<string,{x:number;y:number}>();
export type PendingBodyPaste=string|{text:string;html?:string};
const pendingPastes=new Map<string,PendingBodyPaste>();
const pendingNodes=new Map<string,RichNode>();
export function recordBodyEditPoint(id:string,point:{x:number;y:number}){bodyPoints.set(id,point);}
export function takeBodyEditPoint(id:string){const point=bodyPoints.get(id);bodyPoints.delete(id);return point;}
export function queuePendingBodyPaste(id:string,payload:PendingBodyPaste){pendingPastes.set(id,payload);}
export function takePendingBodyPaste(id:string){const payload=pendingPastes.get(id);pendingPastes.delete(id);return payload;}
export function queuePendingBodyNode(id:string,node:RichNode){pendingNodes.set(id,node);}
export function takePendingBodyNode(id:string){const node=pendingNodes.get(id);pendingNodes.delete(id);return node;}
export function openMarkdownCard(id:string){commitDrafts();window.dispatchEvent(new CustomEvent('qingtu-open-markdown',{detail:id}));}
export function openPdfNode(id:string){commitDrafts();window.dispatchEvent(new CustomEvent('qingtu-open-pdf',{detail:id}));}
export function registerDraft(id:string,draft:Draft){drafts.set(id,draft);return()=>{if(drafts.get(id)===draft)drafts.delete(id);};}
export function hasComposingDraft(){return [...drafts.values()].some(draft=>draft.composing());}
export function commitDrafts(){
  if(hasComposingDraft())throw new Error('请先确认输入法中的文字，再保存、切换或关闭窗口');
  for(const draft of [...drafts.values()])draft.commit();
}
