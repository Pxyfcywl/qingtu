import { convertFileSrc, invoke, isTauri } from '@tauri-apps/api/core';
import { open, save } from '@tauri-apps/plugin-dialog';
import type { Asset, LibraryInfo, LibraryWorkspace, MindDocument,NodeKind } from './domain/types';

export const desktop = isTauri();
export async function savePng(path:string,bytes:ArrayBuffer):Promise<void> {
  if(!desktop)throw new Error('图片导出需要在桌面版中使用');
  const encodedPath=Array.from(new TextEncoder().encode(path),byte=>byte.toString(16).padStart(2,'0')).join('');
  await invoke('save_png',bytes,{headers:{'x-qingtu-path':encodedPath}});
}
type Preview = { docs: Record<string,MindDocument>; assets: Asset[]; workspace?:LibraryWorkspace; images?:Record<string,string>;posters?:Record<string,string>;defaultNodeKind?:NodeKind|null };
let preview: Preview = { docs: {},assets: [] };
const memoryBlobs = new Map<string, string>();
if (!desktop && import.meta.env.DEV) {
  try { preview = JSON.parse(localStorage.getItem('qingtu-preview') ?? JSON.stringify(preview)); } catch { /* isolate corrupt preview data */ }
}
function collectPreviewUsedAssets(docs: Record<string, MindDocument>): Set<string> {
  const used = new Set<string>();
  const walk = (value: unknown) => {
    if (!value || typeof value !== 'object') return;
    if (Array.isArray(value)) { value.forEach(walk); return; }
    const rec = value as Record<string, unknown>;
    if (typeof rec.assetId === 'string' && rec.assetId) used.add(rec.assetId);
    Object.values(rec).forEach(walk);
  };
  Object.values(docs).forEach(doc => walk(doc.nodes));
  return used;
}
function evictCachedAssetIds(ids: string[]) {
  for (const id of ids) {
    urls.delete(id + ':false');
    urls.delete(id + ':true');
    const mem = memoryBlobs.get(id);
    if (mem) { URL.revokeObjectURL(mem); memoryBlobs.delete(id); }
  }
}
export async function call<T>(command: string,args: Record<string,unknown> = {}): Promise<T> {
  if (desktop) {
    const result = await invoke<T>(command,args);
    if (command === 'purge_unused_assets' && result && typeof result === 'object' && 'purgedIds' in (result as Record<string, unknown>)) {
      evictCachedAssetIds(((result as unknown as { purgedIds: string[] }).purgedIds) ?? []);
    }
    return result;
  }
  if (!import.meta.env.DEV) throw new Error('请从桌面安装版打开轻图');
  if (command === 'unused_assets_summary') {
    const used = collectPreviewUsedAssets(preview.docs);
    let totalBytes = 0, unusedCount = 0, unusedBytes = 0;
    for (const a of preview.assets) {
      totalBytes += a.byteSize || 0;
      if (!used.has(a.id)) { unusedCount++; unusedBytes += a.byteSize || 0; }
    }
    return { unusedCount, unusedBytes, totalCount: preview.assets.length, totalBytes } as T;
  }
  if (command === 'purge_unused_assets') {
    const used = collectPreviewUsedAssets(preview.docs);
    const candidates = Array.isArray(args.candidateIds) ? new Set(args.candidateIds as string[]) : null;
    const removed = preview.assets.filter(a => !used.has(a.id) && (!candidates || candidates.has(a.id)));
    const purgedIds = removed.map(a => a.id);
    const freedBytes = removed.reduce((sum, a) => sum + (a.byteSize || 0), 0);
    if (purgedIds.length) {
      const next = structuredClone(preview);
      const drop = new Set(purgedIds);
      next.assets = next.assets.filter(a => !drop.has(a.id));
      for (const id of purgedIds) { delete next.images?.[id]; delete next.posters?.[id]; }
      try { localStorage.setItem('qingtu-preview', JSON.stringify(next)); } catch { /* ignore quota */ }
      preview = next;
      evictCachedAssetIds(purgedIds);
    }
    return { purgedIds, purgedCount: purgedIds.length, freedBytes } as T;
  }
  if(command==='set_library_workspace'){
    const next={...preview,workspace:args.workspace as LibraryWorkspace};localStorage.setItem('qingtu-preview',JSON.stringify(next));preview=next;return null as T;
  }
  if(command==='delete_document'){
    const next=structuredClone(preview),id=args.id as string;
    const deletedDoc=next.docs[id];delete next.docs[id];
    if(next.workspace){next.workspace.openIds=next.workspace.openIds.filter(value=>value!==id);delete next.workspace.documentFolders[id];}
    if(deletedDoc){
      const docAssets=collectPreviewUsedAssets({[id]:deletedDoc}),stillUsed=collectPreviewUsedAssets(next.docs);
      const drop=[...docAssets].filter(aid=>!stillUsed.has(aid));
      if(drop.length){const dropSet=new Set(drop);next.assets=next.assets.filter(a=>!dropSet.has(a.id));drop.forEach(aid=>{delete next.images?.[aid];delete next.posters?.[aid];});evictCachedAssetIds(drop);}
    }
    localStorage.setItem('qingtu-preview',JSON.stringify(next));preview=next;return null as T;
  }
  if(command==='set_default_node_kind'){
    const kind=args.kind as NodeKind|null;
    if(kind!==null&&!['text','card','image','video','pdf'].includes(kind))throw new Error('默认节点类型无效');
    const next={...preview,defaultNodeKind:kind};localStorage.setItem('qingtu-preview',JSON.stringify(next));preview=next;
    return {defaultNodeKind:kind} as T;
  }
  if (command === 'bootstrap') return { initialized: true,defaultNodeKind:preview.defaultNodeKind??null, storagePath: '开发预览 · 数据不属于桌面资料库',configPath:'',recentId:Object.keys(preview.docs).at(-1),assets:preview.assets,
    workspace:preview.workspace,documents:Object.values(preview.docs).map(d => ({id:d.id,title:d.title,updatedAt:d.updatedAt,nodeCount:Object.keys(d.nodes).length,docKind:d.docKind??'map'})) } as T;
  if (command === 'load_document') return structuredClone(preview.docs[args.id as string]) as T;
  if(command==='set_asset_metadata'){
    const asset=preview.assets.find(item=>item.id===args.id);if(!asset)throw new Error('素材不存在');
    const metadata=args.metadata as {width:number;height:number;duration?:number;pageCount?:number;posterBytes?:number[]};
    const updated={...asset,width:metadata.width,height:metadata.height,...(typeof metadata.duration==='number'?{duration:metadata.duration}:{}),...(typeof metadata.pageCount==='number'?{pageCount:metadata.pageCount}:{})};
    if(metadata.posterBytes){preview.posters??={};preview.posters[asset.id]=await blobData(new Blob([new Uint8Array(metadata.posterBytes)],{type:'image/png'}));updated.thumbnailPath=`thumbs/${asset.id}.png`;}
    const next={...preview,assets:preview.assets.map(item=>item.id===asset.id?updated:item)};localStorage.setItem('qingtu-preview',JSON.stringify(next));preview=next;return updated as T;
  }
  if (command === 'save_document') {
    const patch = args.patch as { document: MindDocument; upserts: MindDocument['nodes'][string][]; removedIds: string[]; baseRevision: number };
    const before = preview.docs[patch.document.id];
    const nodes = { ...before?.nodes };
    patch.upserts.forEach(n => nodes[n.id] = n);
    patch.removedIds.forEach(id => delete nodes[id]);
    preview.docs[patch.document.id] = { ...patch.document, nodes, revision: patch.baseRevision + 1 };
    localStorage.setItem('qingtu-preview',JSON.stringify(preview));
    return { revision: patch.baseRevision + 1 } as T;
  }
  if (command === 'ready' || command === 'pending_project') return null as T;
  throw new Error('此功能需要在桌面版中使用');
}
export const libraryInfo = () => call<LibraryInfo>('bootstrap');
const blobData=(blob:Blob)=>new Promise<string>((resolve,reject)=>{const reader=new FileReader();reader.onload=()=>resolve(String(reader.result));reader.onerror=()=>reject(reader.error);reader.readAsDataURL(blob);});
export async function storeClipboardPdf(file:File):Promise<Asset>{
  const bytes=await file.arrayBuffer();
  if(desktop){const name=Array.from(new TextEncoder().encode(file.name||'导入文档.pdf'),byte=>byte.toString(16).padStart(2,'0')).join('');return invoke<Asset>('import_clipboard_pdf',bytes,{headers:{'x-qingtu-pdf-name':name}});}
  if(!import.meta.env.DEV)throw new Error('请从桌面安装版打开轻图');
  const hash=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)),byte=>byte.toString(16).padStart(2,'0')).join('');
  const asset:Asset={id:hash,sha256:hash,mime:'application/pdf',byteSize:file.size,width:0,height:0,relativePath:`assets/${hash}.pdf`,name:file.name||'导入文档.pdf'};
  memoryBlobs.set(hash,URL.createObjectURL(new Blob([bytes],{type:'application/pdf'})));
  const next={...preview,assets:[...preview.assets.filter(item=>item.id!==hash),asset]};
  try{localStorage.setItem('qingtu-preview',JSON.stringify(next));}catch{/* Keep in-memory session when preview quota is full */}
  preview=next;return asset;
}
export async function storeClipboardVideo(file:File):Promise<Asset>{
  const bytes=await file.arrayBuffer();
  if(desktop){const name=Array.from(new TextEncoder().encode(file.name||'粘贴视频.mp4'),byte=>byte.toString(16).padStart(2,'0')).join('');return invoke<Asset>('import_clipboard_video',bytes,{headers:{'x-qingtu-video-name':name}});}
  if(!import.meta.env.DEV)throw new Error('请从桌面安装版打开轻图');
  const hash=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)),byte=>byte.toString(16).padStart(2,'0')).join('');
  const asset:Asset={id:hash,sha256:hash,mime:'video/mp4',byteSize:file.size,width:0,height:0,relativePath:`assets/${hash}.mp4`,name:file.name||'粘贴视频.mp4'};
  const next={...preview,assets:[...preview.assets.filter(item=>item.id!==hash),asset],images:{...preview.images,[hash]:await blobData(new Blob([bytes],{type:'video/mp4'}))}};
  localStorage.setItem('qingtu-preview',JSON.stringify(next));preview=next;return asset;
}
export async function storeClipboardImage(file:File):Promise<Asset> {
  const bytes=await file.arrayBuffer();
  if(desktop){
    const name=Array.from(new TextEncoder().encode(file.name||'粘贴图片'),byte=>byte.toString(16).padStart(2,'0')).join('');
    return invoke<Asset>('import_clipboard_image',bytes,{headers:{'x-qingtu-image-name':name}});
  }
  if(!import.meta.env.DEV)throw new Error('请从桌面安装版打开轻图');
  const hash=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)),byte=>byte.toString(16).padStart(2,'0')).join('');
  const data=await new Promise<string>((resolve,reject)=>{const reader=new FileReader();reader.onload=()=>resolve(String(reader.result));reader.onerror=()=>reject(reader.error);reader.readAsDataURL(file);});
  const image=await createImageBitmap(file);const {width,height}=image;image.close();
  const extension=file.type==='image/jpeg'?'jpg':file.type==='image/webp'?'webp':'png';
  const asset:Asset={id:hash,sha256:hash,mime:file.type,byteSize:file.size,width,height,relativePath:`assets/${hash}.${extension}`,name:file.name||'粘贴图片'};
  const next={...preview,assets:[...preview.assets.filter(item=>item.id!==hash),asset],images:{...preview.images,[hash]:data}};
  localStorage.setItem('qingtu-preview',JSON.stringify(next));preview=next;return asset;
}
export async function chooseDirectory(title: string): Promise<string | null> {
  if (!desktop) throw new Error('开发预览不能选择本地存储目录');
  const path = await open({ directory:true, multiple:false,title });
  return typeof path === 'string' ? path : null;
}
export async function chooseProject(): Promise<string | null> {
  const path = await open({ multiple:false,filters:[{name:'轻图项目',extensions:['qmap']}],title:'打开轻图项目' });
  return typeof path === 'string' ? path : null;
}
export async function chooseAsset(kind?: 'image' | 'video' | 'pdf'): Promise<string | null> {
  if (!desktop) throw new Error('请在桌面版中导入媒体');
  const filter = kind === 'pdf'
    ? { name: 'PDF 文档', extensions: ['pdf'] }
    : kind === 'video'
      ? { name: '视频', extensions: ['mp4'] }
      : kind === 'image'
        ? { name: '图片', extensions: ['png','jpg','jpeg','webp'] }
        : { name: '图片、视频和 PDF', extensions: ['png','jpg','jpeg','webp','mp4','pdf'] };
  const path = await open({ multiple:false, filters:[filter], title: kind === 'pdf' ? '选择本地 PDF 文档' : '添加本地媒体' });
  return typeof path === 'string' ? path : null;
}
export async function savePath(title: string,filename: string,extension: string) {
  return save({title,defaultPath:filename,filters:[{name:extension.toUpperCase(),extensions:[extension]}]});
}
const urls = new Map<string,Promise<string>>();
export function clearAssetUrls() { urls.clear(); }
export async function mountWidgetFrame(id: string, html: string): Promise<{ src?: string; srcDoc?: string }> {
  if (desktop) {
    await invoke('stage_widget_html', { id, html });
    return { src: `${convertFileSrc(id, 'qwidget')}?t=${Date.now()}` };
  }
  return { srcDoc: html };
}
export function unmountWidgetFrame(id: string): void {
  if (desktop) void invoke('release_widget_html', { id }).catch(() => {});
}
export async function writeClipboardText(text: string): Promise<void> {
  if (desktop) {
    await invoke('write_clipboard_text', { text });
    return;
  }
  await navigator.clipboard.writeText(text);
}
export async function readClipboardText(): Promise<string> {
  if (desktop) {
    return await invoke<string>('read_clipboard_text');
  }
  return await navigator.clipboard.readText();
}
export async function readClipboardHtml(): Promise<string> {
  if (desktop) {
    return await invoke<string>('read_clipboard_html').catch(() => '');
  }
  if (typeof navigator !== 'undefined' && navigator.clipboard?.read) {
    try {
      const items = await navigator.clipboard.read();
      for (const item of items) {
        if (item.types.includes('text/html')) {
          const blob = await item.getType('text/html');
          return await blob.text();
        }
      }
    } catch {
      // Ignore permission errors in headless/browser fallback
    }
  }
  return '';
}
let lastImageCopy = { id: '', at: 0 };
export async function copyAssetImageToClipboard(id: string): Promise<void> {
  if (!id) throw new Error('缺少图片标识');
  const now = Date.now();
  if (lastImageCopy.id === id && now - lastImageCopy.at < 150) return;
  lastImageCopy = { id, at: now };
  if (desktop) {
    await invoke('copy_image_to_clipboard', { id });
    return;
  }
  const url = await assetUrl(id, false);
  const res = await fetch(url);
  const blob = await res.blob();
  if (typeof ClipboardItem !== 'undefined' && navigator.clipboard?.write) {
    const pngBlob = blob.type === 'image/png' ? blob : await convertBlobToPng(blob);
    await navigator.clipboard.write([new ClipboardItem({ 'image/png': pngBlob })]);
    return;
  }
  throw new Error('当前环境不支持复制图片');
}
async function convertBlobToPng(blob: Blob): Promise<Blob> {
  const bitmap = await createImageBitmap(blob);
  const canvas = document.createElement('canvas');
  canvas.width = bitmap.width;
  canvas.height = bitmap.height;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('无法初始化画布');
  ctx.drawImage(bitmap, 0, 0);
  return await new Promise<Blob>((resolve, reject) => {
    canvas.toBlob(out => (out ? resolve(out) : reject(new Error('图片编码失败'))), 'image/png');
  });
}
export async function pasteSystemClipboardImage(): Promise<Asset | null> {
  if (desktop) {
    return await invoke<Asset | null>('paste_system_clipboard_image');
  }
  return null;
}
export async function getWindowFullscreen(): Promise<boolean> {
  if (desktop) {
    return await invoke<boolean>('get_window_fullscreen');
  }
  return typeof document !== 'undefined' && Boolean(document.fullscreenElement);
}
export async function setWindowFullscreen(fullscreen: boolean): Promise<boolean> {
  if (desktop) {
    if (typeof document !== 'undefined' && document.fullscreenElement) {
      await document.exitFullscreen().catch(() => {});
    }
    return await invoke<boolean>('set_window_fullscreen', { fullscreen });
  }
  if (typeof document === 'undefined') return false;
  if (fullscreen) {
    if (!document.fullscreenElement) {
      await document.documentElement.requestFullscreen();
    }
    return true;
  }
  if (document.fullscreenElement) {
    await document.exitFullscreen();
  }
  return false;
}
export function assetUrl(id: string,thumbnail = false): Promise<string> {
  if (id.startsWith('builtin:')) return Promise.resolve('/demo/'+id.slice(8)+(id==='builtin:lesson'?'.mp4':'.png'));
  if(!desktop&&import.meta.env.DEV&&thumbnail&&preview.posters?.[id])return Promise.resolve(preview.posters[id]);
  if(!desktop&&import.meta.env.DEV&&!thumbnail&&memoryBlobs.has(id))return Promise.resolve(memoryBlobs.get(id)!);
  if(!desktop&&import.meta.env.DEV&&preview.images?.[id])return Promise.resolve(preview.images[id]);
  const key=id+':'+thumbnail;
  if (!urls.has(key)) urls.set(key,call<string>('get_asset_path',{id,thumbnail}).then(path=>convertFileSrc(path)).catch(error=>{urls.delete(key);throw error;}));
  return urls.get(key)!;
}
