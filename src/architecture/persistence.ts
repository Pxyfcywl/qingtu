import {call,desktop,savePath} from '../bridge';
import {cleanDocument,id,type ArchitectureDocument,type ArchitectureLibrary,type PartNode,type Wire} from './model';

import {isMinimind} from './models/minimind-config';

const key='qingtu-architectures-v1';
const object=(v:unknown):v is Record<string,unknown>=>!!v&&typeof v==='object'&&!Array.isArray(v);
const finite=(v:unknown)=>typeof v==='number'&&Number.isFinite(v)&&Math.abs(v)<1e7;
export function parseArchitecture(value:unknown):ArchitectureDocument{
  if(!object(value)||typeof value.title!=='string'||!value.title.trim()||value.title.length>200||!Array.isArray(value.nodes)||!Array.isArray(value.edges)||value.nodes.length>5000||value.edges.length>15000)throw new Error('架构文档格式无效或内容过大');
  const seen=new Set<string>();
  const nodes=value.nodes.map((v:unknown)=>{
    if(!object(v)||typeof v.id!=='string'||!v.id||seen.has(v.id)||!object(v.position)||!finite(v.position.x)||!finite(v.position.y)||!object(v.data))throw new Error('组件 ID 或位置无效');
    seen.add(v.id);const d=v.data;
    if(typeof d.kind!=='string'||typeof d.label!=='string'||d.label.length>200||!['box','circle'].includes(String(d.shape))||!['blue','green','purple','gray'].includes(String(d.color))||typeof d.symbol!=='string'||!object(d.params)||Object.keys(d.params).length>100||Object.values(d.params).some(p=>typeof p!=='string'))throw new Error('组件属性无效');
    for(const list of [d.inputs,d.outputs]){const ports=new Set();if(!Array.isArray(list)||list.length>16)throw new Error('端口数量无效');for(const p of list){if(!object(p)||typeof p.id!=='string'||!p.id||ports.has(p.id)||typeof p.label!=='string'||!['top','bottom','left','right'].includes(String(p.side)))throw new Error('端口格式无效');ports.add(p.id);}}
    return {id:v.id,type:'part',position:v.position,data:d} as PartNode;
  });
  const wireIds=new Set<string>(),occupied=new Set<string>();
  const edges=value.edges.map((v:unknown)=>{
    if(!object(v)||typeof v.id!=='string'||wireIds.has(v.id)||typeof v.source!=='string'||typeof v.target!=='string'||v.source===v.target||!object(v.data))throw new Error('连线格式无效');
    const source=nodes.find(n=>n.id===v.source),target=nodes.find(n=>n.id===v.target),portKey=`${v.target}:${v.targetHandle}`;
    if(!source?.data.outputs.some(p=>p.id===v.sourceHandle)||!target?.data.inputs.some(p=>p.id===v.targetHandle)||occupied.has(portKey))throw new Error('连线端口不存在或输入端口重复占用');
    const d=v.data;if(!['tensor','residual','routing','state','annotation'].includes(String(d.semantic))||!['orthogonal','straight','bezier'].includes(String(d.path))||!['solid','dashed','dotted'].includes(String(d.stroke))||typeof d.arrow!=='boolean'||(d.lane!==undefined&&!finite(d.lane))||(v.label!==undefined&&typeof v.label!=='string'))throw new Error('连线属性无效');
    wireIds.add(v.id);occupied.add(portKey);return {id:v.id,type:'wire',source:v.source,target:v.target,sourceHandle:v.sourceHandle,targetHandle:v.targetHandle,label:v.label,data:d} as Wire;
  });
  const viewport=object(value.viewport)&&finite(value.viewport.x)&&finite(value.viewport.y)&&typeof value.viewport.zoom==='number'&&value.viewport.zoom>=.1&&value.viewport.zoom<=3?value.viewport as ArchitectureDocument['viewport']:undefined;
  const parsed:ArchitectureDocument={id:typeof value.id==='string'?value.id:id(),title:value.title,modelId:value.modelId==='minimind-v1'?'minimind-v1':undefined,nodes,edges,viewport,updatedAt:Date.now()};
  return isMinimind(parsed)?{...parsed,title:'minimind-v1',modelId:'minimind-v1'}:parsed;
}
export function parseLibrary(value:unknown):ArchitectureLibrary{
  if(!object(value)||value.schemaVersion!==1||!Array.isArray(value.documents)||value.documents.length>200)throw new Error('架构资料格式无效，请保留原数据后重试');
  const documents=value.documents.map(parseArchitecture),ids=documents.map(d=>d.id);
  if(new Set(ids).size!==ids.length)throw new Error('架构文档 ID 重复');
  return {schemaVersion:1,documents,activeId:typeof value.activeId==='string'&&ids.includes(value.activeId)?value.activeId:ids[0]??''};
}
export async function loadArchitectures():Promise<ArchitectureLibrary|null>{
  const value=desktop?await call<unknown>('load_architectures'):JSON.parse(localStorage.getItem(key)??'null');
  return value===null?null:parseLibrary(value);
}
let pending:Promise<void>=Promise.resolve();
export function saveArchitectures(library:ArchitectureLibrary){
  const snapshot={...library,documents:library.documents.map(cleanDocument)};
  const next=pending.catch(()=>{}).then(async()=>{if(desktop)await call('save_architectures',{library:snapshot});else localStorage.setItem(key,JSON.stringify(snapshot));});
  pending=next;return next;
}
export async function flushArchitectures(){await pending;}
export async function exportArchitecture(doc:ArchitectureDocument){
  const document=cleanDocument(doc);
  if(desktop){const path=await savePath('导出模型架构',doc.title+'.architecture.json','json');if(path)await call('export_architecture',{document,path});}
  else{const url=URL.createObjectURL(new Blob([JSON.stringify(document,null,2)],{type:'application/json'}));const a=window.document.createElement('a');a.href=url;a.download=doc.title+'.architecture.json';a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);}
}
