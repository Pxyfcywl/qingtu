import { lazy,Suspense,useCallback,useEffect,useState,useRef } from 'react';
import { ReactFlowProvider } from '@xyflow/react';
import { GitBranch,Undo2,Redo2,Plus,PanelTop,ImagePlus,Film,FileText,Settings,FolderOpen,Download,ChevronDown,Check,LoaderCircle,LayoutGrid,MousePointer2,Maximize,Keyboard,X,Folder,ArrowRight,FilePlus2,Trash2,Search,ChevronRight,AlertCircle,FileCode2,Presentation,Share2,Cpu,BookOpenCheck } from 'lucide-react';
import { Canvas,canvasAction } from './components/Canvas';
import { desktop,call,chooseDirectory,clearAssetUrls,copyAssetImageToClipboard,pasteSystemClipboardImage } from './bridge';
import { useApp,patchState,showError,refreshLibrary,activateDocument,flushSave,createDocument,createNetworkDocument,openDocument,showHome,closeDocumentTab,editDocument,undoCommand,redoCommand,getState,setDefaultNodeKind,prunePurgedAssetsFromState,addAsset } from './state';
import { addNode,deleteSelected,confirmNodeDeletion,formatBytes,type PendingNodeDeletion,replaceMedia,importProject,exportProject,exportPng,moveToParent,importFiles } from './actions';
import { addChild } from './domain/tree';
import { decodeBodyTargetId, encodeBodyTargetId, isNetworkDocument } from './domain/network';
import { saveNetworkViewSession } from './domain/workspace-session';
import {cleanAssetTitle,mediaFileKind} from './media-import';
import LibraryHome from './components/LibraryHome';
import type { CardBodyVariant,LibraryInfo,MindDocument,MindNode,NodeKind } from './domain/types';
import {kindLabels,planKindChange} from './domain/conversion';
import {resolveStorageDirectory} from './domain/platform';
import { registerDraft,commitDrafts,openMarkdownCard,openPdfNode } from './editing';
import {cancelOperations,hasOperation} from './operations';
import {version as appVersion} from '../package.json';
import DefaultNodeKind from './components/DefaultNodeKind';
import ParentsEditor from './components/ParentsEditor';
import ImageViewer from './components/ImageViewer';
import CommentOverlay from './components/CommentPopover';
import { tryHandleCommentEditorHistory } from './components/CommentExtension';
import MathPopover from './components/MathPopover';
import {installMarkdownSelection} from './components/markdown-selection';
import {installGlobalNoAutocorrectGuard} from './domain/input-hygiene';
const MarkdownWorkspace=lazy(()=>import('./components/MarkdownWorkspace'));
const PdfWorkspace=lazy(()=>import('./components/PdfWorkspace'));
const MarkdownPresentation=lazy(()=>import('./components/MarkdownPresentation'));
const KnowledgeNetwork=lazy(()=>import('./components/KnowledgeNetwork'));
const DsparkWorkspace=lazy(()=>import('./components/DsparkWorkspace'));
const AnkiReviewWorkspace=lazy(()=>import('./components/AnkiReviewWorkspace'));
type MarkdownTab={documentId:string;nodeId:string;variant?:CardBodyVariant;title:string};
type PdfTab={documentId:string;nodeId:string;title:string};

function Button({title,children,onClick,disabled=false,className=''}:{title:string;children:React.ReactNode;onClick:()=>void;disabled?:boolean;className?:string}) {
  return <button className={`tool-button ${className}`} title={title} aria-label={title} onClick={onClick} disabled={disabled}>{children}</button>;
}
export default function App() {
  const state=useApp();const {doc,library}=state;
  const [settings,setSettings]=useState(false);const [files,setFiles]=useState(false);const [exportMenu,setExportMenu]=useState(false);
  const [inspector,setInspector]=useState(false);const [help,setHelp]=useState(false);const [storage,setStorage]=useState('');
  const [onboarding,setOnboarding]=useState(false);const [search,setSearch]=useState('');
  const [starting,setStarting]=useState(true);
  const [markdownTabs,setMarkdownTabs]=useState<MarkdownTab[]>([]),[activeMarkdown,setActiveMarkdown]=useState<MarkdownTab|null>(null);
  const [pdfTabs,setPdfTabs]=useState<PdfTab[]>([]),[activePdf,setActivePdf]=useState<PdfTab|null>(null);
  const [markdownToolbarContainer,setMarkdownToolbarContainer]=useState<HTMLDivElement|null>(null);
  const [dsparkTabOpen,setDsparkTabOpen]=useState(false),[dsparkActive,setDsparkActive]=useState(false);
  const [reviewTabOpen,setReviewTabOpen]=useState(false),[reviewActive,setReviewActive]=useState(false);
  const specialStudioActive=dsparkActive||reviewActive;
  const dsparkActiveRef=useRef(false);dsparkActiveRef.current=specialStudioActive;
  const openDsparkStudio=useCallback(()=>{try{commitDrafts();setFiles(false);setInspector(false);setExportMenu(false);setReviewActive(false);setDsparkTabOpen(true);setDsparkActive(true);}catch(error){showError(error);}},[]);
  const openReviewStudio=useCallback(()=>{try{commitDrafts();setFiles(false);setInspector(false);setExportMenu(false);setDsparkActive(false);setReviewTabOpen(true);setReviewActive(true);}catch(error){showError(error);}},[]);
  const jumpFromReviewToNetworkNode=useCallback(async(docId:string,nodeId:string,openEditor:boolean)=>{
    try{
      commitDrafts();
      await flushSave();
      setReviewActive(false);
      setDsparkActive(false);
      const targetDoc=getState().doc?.id===docId?getState().doc:null;
      const pos=targetDoc?.nodes[nodeId]?.position;
      saveNetworkViewSession(docId,{focusId:nodeId,inspectedId:nodeId,...(pos?{camX:pos.x,camY:pos.y}:{})});
      if(getState().doc?.id!==docId){await openDocument(docId);}
      const loaded=getState().doc;
      if(loaded?.nodes[nodeId]){
        const p=loaded.nodes[nodeId].position;
        saveNetworkViewSession(docId,{focusId:nodeId,inspectedId:nodeId,camX:p.x,camY:p.y});
        patchState({selectedId:nodeId,editingId:null,titleEditing:null});
        if(openEditor){openMarkdownCard(nodeId);}else{setActiveMarkdown(null);setActivePdf(null);}
      }
    }catch(error){showError(error);}
  },[]);
  const [mapPresentation,setMapPresentation]=useState<{doc:MindDocument;startNodeId:string;initialScope:'branch'|'document'}|null>(null);
  const startMapPresentation=(targetNodeId?:string)=>{
    try{
      commitDrafts();
      const current=getState().doc;
      if(!current)return;
      const focusId=targetNodeId??getState().selectedId??current.rootId;
      const validId=current.nodes[focusId]?focusId:current.rootId;
      setMapPresentation({
        doc:structuredClone(current),
        startNodeId:validId,
        initialScope:validId!==current.rootId?'branch':'document',
      });
    }catch(error){showError(error);}
  };
  const markdownNode=activeMarkdown?.documentId===doc?.id?doc?.nodes[activeMarkdown!.nodeId]:undefined;
  const markdownActive=markdownNode?.kind==='card';
  const pdfNode=activePdf?.documentId===doc?.id?doc?.nodes[activePdf!.nodeId]:undefined;
  const pdfActive=pdfNode?.kind==='pdf'&&!!pdfNode.assetId;
  const subpageActive=markdownActive||pdfActive;
  useEffect(()=>installGlobalNoAutocorrectGuard(),[]);
  const returnToMap=()=>{try{commitDrafts();const focusId=markdownNode?.id??pdfNode?.id??getState().selectedId;setActiveMarkdown(null);setActivePdf(null);patchState({selectedId:focusId,editingId:null});}catch(error){showError(error);}};
  const switchMarkdownTab=async(tab:MarkdownTab)=>{try{await flushSave();setDsparkActive(false);setReviewActive(false);await openDocument(tab.documentId);if(getState().doc?.nodes[tab.nodeId]?.kind==='card'){setActivePdf(null);setActiveMarkdown(tab);}}catch(error){showError(error);}};
  const switchPdfTab=async(tab:PdfTab)=>{try{commitDrafts();await flushSave();setDsparkActive(false);setReviewActive(false);await openDocument(tab.documentId);const target=getState().doc?.nodes[tab.nodeId];if(target?.kind==='pdf'&&target.assetId){setActiveMarkdown(null);setActivePdf(tab);}}catch(error){showError(error);}};
  useEffect(()=>{
    const open=(event:Event)=>{try{commitDrafts();const current=getState().doc,raw=(event as CustomEvent<string>).detail,{nodeId:id,variant}=decodeBodyTargetId(raw);if(!current||current.nodes[id]?.kind!=='card')return;
      const tab:MarkdownTab={documentId:current.id,nodeId:id,variant,title:current.nodes[id].title};setMarkdownTabs(tabs=>tabs.some(item=>item.documentId===current.id&&item.nodeId===id&&(item.variant??'full')===variant)?tabs:[...tabs,tab]);setActivePdf(null);setActiveMarkdown(tab);setFiles(false);setInspector(false);patchState({selectedId:id,editingId:null,titleEditing:null});
    }catch(error){showError(error);}};
    const openPdf=(event:Event)=>{try{commitDrafts();const current=getState().doc,id=(event as CustomEvent<string>).detail,target=current?.nodes[id];if(!current||target?.kind!=='pdf')return;
      if(!target.assetId){void replaceMedia(id);return;}
      const label=target.title||(target.altText?cleanAssetTitle(target.altText,'PDF 文档'):'PDF 文档');
      const tab={documentId:current.id,nodeId:id,title:label};setPdfTabs(tabs=>tabs.some(item=>item.documentId===current.id&&item.nodeId===id)?tabs:[...tabs,tab]);setActiveMarkdown(null);setActivePdf(tab);setFiles(false);setInspector(false);patchState({selectedId:id,editingId:null,titleEditing:null});
    }catch(error){showError(error);}};
    window.addEventListener('qingtu-open-markdown',open);window.addEventListener('qingtu-open-pdf',openPdf);
    return()=>{window.removeEventListener('qingtu-open-markdown',open);window.removeEventListener('qingtu-open-pdf',openPdf);};
  },[]);
  useEffect(()=>{
    if(activeMarkdown&&(activeMarkdown.documentId!==doc?.id||!markdownActive))setActiveMarkdown(null);
    setMarkdownTabs(tabs=>{let changed=false;const next=tabs.filter(tab=>library?.workspace?.openIds.includes(tab.documentId)&&(tab.documentId!==doc?.id||doc.nodes[tab.nodeId]?.kind==='card')).map(tab=>{if(tab.documentId===doc?.id){const liveTitle=doc.nodes[tab.nodeId]?.title??'';if(liveTitle!==tab.title){changed=true;return {...tab,title:liveTitle};}}return tab;});return !changed&&next.length===tabs.length?tabs:next;});
    if(activePdf&&(activePdf.documentId!==doc?.id||!pdfActive))setActivePdf(null);
    setPdfTabs(tabs=>{const next=tabs.filter(tab=>library?.workspace?.openIds.includes(tab.documentId)&&(tab.documentId!==doc?.id||(doc.nodes[tab.nodeId]?.kind==='pdf'&&!!doc.nodes[tab.nodeId]?.assetId)));return next.length===tabs.length?tabs:next;});
  },[doc?.id,doc?.nodes,library?.workspace?.openIds,activeMarkdown,markdownActive,activePdf,pdfActive]);
  const [pendingConversion,setPendingConversion]=useState<{documentId:string;source:MindNode;plan:ReturnType<typeof planKindChange>}|null>(null);
  const conversionDialog=useRef<HTMLDialogElement>(null);
  useEffect(()=>{const dialog=conversionDialog.current;if(!pendingConversion||!dialog)return;dialog.showModal();dialog.querySelector<HTMLButtonElement>('.secondary-button')?.focus();return()=>{if(dialog.open)dialog.close();};},[pendingConversion]);
  const [pendingNodeDelete,setPendingNodeDelete]=useState<PendingNodeDeletion|null>(null),[nodeDeleting,setNodeDeleting]=useState(false);
  const nodeDeleteDialog=useRef<HTMLDialogElement>(null);
  useEffect(()=>{
    const onReq=(event:Event)=>{setPendingNodeDelete((event as CustomEvent<PendingNodeDeletion>).detail);};
    window.addEventListener('qingtu-request-delete-node',onReq);
    return()=>window.removeEventListener('qingtu-request-delete-node',onReq);
  },[]);
  useEffect(()=>{
    const dialog=nodeDeleteDialog.current;if(!pendingNodeDelete||!dialog)return;
    dialog.showModal();dialog.querySelector<HTMLButtonElement>('.delete-confirm-button')?.focus();
    return()=>{if(dialog.open)dialog.close();};
  },[pendingNodeDelete]);
  const executePendingNodeDelete=async()=>{
    if(!pendingNodeDelete||nodeDeleting)return;
    setNodeDeleting(true);
    try{await confirmNodeDeletion(pendingNodeDelete);setPendingNodeDelete(null);}catch(error){showError(error);}finally{setNodeDeleting(false);}
  };
  const [assetSummary,setAssetSummary]=useState<{unusedCount:number;unusedBytes:number;totalCount:number;totalBytes:number}|null>(null),[purgingAssets,setPurgingAssets]=useState(false);
  useEffect(()=>{
    if(!settings||!library?.initialized){setAssetSummary(null);return;}
    let live=true;
    void call<{unusedCount:number;unusedBytes:number;totalCount:number;totalBytes:number}>('unused_assets_summary').then(info=>{if(live)setAssetSummary(info);}).catch(()=>{});
    return()=>{live=false;};
  },[settings,library?.initialized,library?.assets.length]);
  const cleanAllUnusedAssets=async()=>{
    if(purgingAssets)return;
    setPurgingAssets(true);
    try{
      await flushSave();
      const res=await call<{purgedIds:string[];purgedCount:number;freedBytes:number}>('purge_unused_assets',{candidateIds:null});
      if(res.purgedIds.length)prunePurgedAssetsFromState(res.purgedIds);
      const updated=await call<{unusedCount:number;unusedBytes:number;totalCount:number;totalBytes:number}>('unused_assets_summary');
      setAssetSummary(updated);
      patchState({notice:res.purgedCount>0?`已清理 ${res.purgedCount} 个未引用资源，释放 ${formatBytes(res.freedBytes)}`:'资料库很干净，没有未引用的资源'});
    }catch(error){showError(error);}finally{setPurgingAssets(false);}
  };
  const compositionActive=useRef(false);
  useEffect(()=>installMarkdownSelection(()=>!!getState().busy||compositionActive.current),[]);
  useEffect(()=>registerDraft('window-input',{commit:()=>{},composing:()=>compositionActive.current}),[]);
  const onMedia=useCallback((id:string)=>void replaceMedia(id),[]);
  async function openInitial(info:LibraryInfo) {
    patchState({library:info});
    if(info.startupError)showError('无法连接原资料库：'+info.startupError+'。请选择原存储位置重新连接，或选择新位置。');
    if(!info.initialized){setOnboarding(true);setStarting(false);return;}
    setStarting(false);void call('ready').catch(showError);
    const pending=await call<string|null>('pending_project');if(pending)await importProject(pending);
  }
  useEffect(()=>{void call<LibraryInfo>('bootstrap').then(openInitial).catch(e=>{showError(e);setStarting(false);});},[]);
  useEffect(()=>{
    if(!desktop)return;
    let disposeProject:(()=>void)|undefined;
    let disposeHistory:(()=>void)|undefined;
    import('@tauri-apps/api/event').then(({listen})=>{
      void listen<string>('open-project',event=>void importProject(event.payload)).then(fn=>disposeProject=fn);
      void listen<'undo'|'redo'>('qingtu-history',event=>{
        if(compositionActive.current||getState().busy||document.querySelector('dialog[open]'))return;
        if(tryHandleCommentEditorHistory(event.payload))return;
        const active=document.activeElement;
        if(active instanceof HTMLInputElement||active instanceof HTMLTextAreaElement){
          if(active.closest('.comment-popover,.math-popover,.search-field,.network-finder-input,.pdf-workspace')||active.getAttribute('data-uncommitted-error')==='true'){
            document.execCommand(event.payload==='redo'?'redo':'undo');
            return;
          }
        }
        if(event.payload==='redo')redoCommand();
        else undoCommand();
      }).then(fn=>disposeHistory=fn);
    });
    return()=>{disposeProject?.();disposeHistory?.();};
  },[]);
  useEffect(()=>{
    if(!desktop)return;
    void import('@tauri-apps/api/window').then(({getCurrentWindow})=>getCurrentWindow().setTitle(reviewActive?'今日回顾 - 轻图':dsparkActive?'DSpark 架构图 - 轻图':doc?`${doc.title} - 轻图`:'轻图 - 首页'));
  },[doc?.title,dsparkActive,reviewActive]);
  useEffect(()=>{
    if(!desktop)return;let dispose:(()=>void)|undefined;let closing=false;
    import('@tauri-apps/api/window').then(({getCurrentWindow})=>getCurrentWindow().onCloseRequested(async event=>{
      if(closing)return;event.preventDefault();
      if(hasOperation('media-import')){patchState({error:'素材操作尚未完成，请等待完成或先取消导入，再关闭窗口'});return;}
      try{await flushSave();closing=true;await getCurrentWindow().destroy();}catch(error){closing=false;showError(error);}
    })).then(fn=>dispose=fn);return()=>dispose?.();
  },[]);
  useEffect(()=>{
    const copySelectedCanvasImage=():boolean=>{
      const s=getState();
      if(s.busy||s.editingId||s.titleEditing)return false;
      const sel=window.getSelection();
      if(sel&&!sel.isCollapsed&&sel.toString().trim().length>0)return false;
      const node=s.doc?.nodes[s.selectedId??''];
      if(node?.kind!=='image'||!node.assetId)return false;
      void copyAssetImageToClipboard(node.assetId).then(()=>patchState({notice:'图片已复制到剪贴板'})).catch(showError);
      return true;
    };
    const handle=(event:KeyboardEvent)=>{
      if(event.isComposing)return;
      if(document.querySelector('dialog[open]')){if((event.ctrlKey||event.metaKey)&&['s','z'].includes(event.key.toLowerCase()))event.preventDefault();return;}
      if(getState().busy){if(event.key==='Escape'&&(hasOperation('media-import')||hasOperation('png-export'))){cancelOperations();patchState({busy:'',error:'',notice:'操作已取消'});}event.preventDefault();return;}
      if(dsparkActiveRef.current)return;
      const interactive=(event.target as HTMLElement).closest('input,textarea,select,button,a,[contenteditable="true"],[role="button"],.markdown-workspace,.pdf-workspace,.dspark-workspace');
      if((event.ctrlKey||event.metaKey)&&event.key.toLowerCase()==='s'){event.preventDefault();void flushSave().catch(showError);return;}
      if((event.ctrlKey||event.metaKey)&&event.key.toLowerCase()==='z'){event.preventDefault();event.shiftKey?redoCommand():undoCommand();return;}
      if(!interactive&&(event.ctrlKey||event.metaKey)&&!event.shiftKey&&!event.altKey&&event.key.toLowerCase()==='c'){
        if(copySelectedCanvasImage()){event.preventDefault();return;}
      }
      if(!getState().doc)return;
      if(interactive||event.altKey||event.ctrlKey||event.metaKey)return;
      if(event.key==='Tab'&&!event.shiftKey){event.preventDefault();addNode();}
      if(event.key==='Enter'){event.preventDefault();addNode(undefined,undefined,true);}
      if(event.key==='Delete'||event.key==='Backspace'){event.preventDefault();deleteSelected();}
      if(event.key==='Escape'){try{commitDrafts();}catch(error){showError(error);return;}setSettings(false);setFiles(false);setHelp(false);patchState({editingId:null,titleEditing:null,notice:''});}
    };
    const onCopy=(event:ClipboardEvent)=>{
      if(dsparkActiveRef.current||document.querySelector('dialog[open],.modal-backdrop')||(event.target instanceof Element&&event.target.closest('input,textarea,[contenteditable="true"],.markdown-workspace,.pdf-workspace,.dspark-workspace')))return;
      if(copySelectedCanvasImage())event.preventDefault();
    };
    const onBeforeInput=(event:InputEvent)=>{
      if(event.defaultPrevented)return;
      if(event.inputType!=='historyUndo'&&event.inputType!=='historyRedo')return;
      const target=event.target;
      if(target instanceof Element&&target.closest('[contenteditable="true"]')){
        event.preventDefault();
        if(!compositionActive.current&&!getState().busy&&!document.querySelector('dialog[open]')){
          if(event.inputType==='historyRedo')redoCommand();
          else undoCommand();
        }
      }
    };
    const add=(event:Event)=>addNode(undefined,(event as CustomEvent).detail);
    window.addEventListener('beforeinput',onBeforeInput,true);window.addEventListener('keydown',handle);window.addEventListener('copy',onCopy);window.addEventListener('qingtu-add-child',add);
    return()=>{window.removeEventListener('beforeinput',onBeforeInput,true);window.removeEventListener('keydown',handle);window.removeEventListener('copy',onCopy);window.removeEventListener('qingtu-add-child',add);};
  },[]);
  useEffect(()=>{if(state.notice&&!state.notice.startsWith('image:')){const t=setTimeout(()=>patchState({notice:''}),4500);return()=>clearTimeout(t);}},[state.notice]);
  useEffect(()=>{const paste=(event:ClipboardEvent)=>{
    if(dsparkActiveRef.current||getState().busy||document.querySelector('dialog[open],.modal-backdrop')||(event.target instanceof Element&&event.target.closest('input,textarea,[contenteditable="true"]')))return;
    const directFiles=Array.from(event.clipboardData?.files??[]).filter(file=>mediaFileKind(file));
    const itemFiles=directFiles.length?[]:Array.from(event.clipboardData?.items??[]).filter(item=>item.kind==='file').map(item=>item.getAsFile()).filter((file):file is File=>!!file&&!!mediaFileKind(file));
    const files=directFiles.length?directFiles:itemFiles;
    if(files.length){event.preventDefault();void importFiles(files);return;}
    if(desktop&&getState().doc&&!(event.clipboardData?.getData('text/plain'))&&!(event.clipboardData?.getData('text/html'))){
      const origin=getState(),docId=origin.doc?.id,target=origin.selectedId??origin.doc?.rootId;
      if(!target)return;
      event.preventDefault();
      void pasteSystemClipboardImage().then(asset=>{
        if(!asset||getState().doc?.id!==docId||!getState().doc?.nodes[target])return;
        addAsset(asset);
        let nextSelected=target;
        editDocument(d=>{
          const node=d.nodes[target];
          if(node.kind==='card'){
            (node.body.content??=[]).push({type:'assetImage',attrs:{assetId:asset.id,alt:asset.name}});
            node.contentCollapsed=false;
          }else if(!isNetworkDocument(d)){
            const id=addChild(d,target,'image');
            d.nodes[id].assetId=asset.id;d.nodes[id].altText=asset.name;
            if(!d.nodes[id].title)d.nodes[id].title=cleanAssetTitle(asset.name,'图片');
            nextSelected=id;
          }
        });
        patchState({selectedId:nextSelected,editingId:null,titleEditing:null});
      }).catch(showError);
    }
  };window.addEventListener('paste',paste);return()=>window.removeEventListener('paste',paste);},[]);
  const initialize=async()=>{
    try{if(!storage){showError('请先选择资料库存储位置');return;}patchState({busy:'正在建立本地资料库…'});
      const info=await call<LibraryInfo>('initialize_storage',{directory:storage});setOnboarding(false);await openInitial(info);patchState({busy:''});
    }catch(error){showError(error);}
  };
  const selectStorage=async()=>{try{const directory=await chooseDirectory('选择存储位置或已有的轻图资料库');if(directory){const existing=await call<boolean>('storage_exists',{directory});setStorage(resolveStorageDirectory(directory,existing));}}catch(error){showError(error);}};
  const migrate=async()=>{
    try{const directory=await chooseDirectory('选择一个空文件夹作为新存储位置');if(!directory)return;cancelOperations();await flushSave();
      patchState({busy:'正在复制并校验资料库，请勿关闭…'});
      const info=await call<LibraryInfo>('migrate_storage',{directory});clearAssetUrls();patchState({library:info,busy:'',notice:'存储位置已更新；原目录保留，可手动备份'});
      if(doc)await activateDocument(await call<MindDocument>('load_document',{id:doc.id}));
    }catch(error){showError(error);}
  };
  const requestKindChange=(kind:NodeKind)=>{
    try{
      commitDrafts();const current=getState(),document=current.doc,node=document?.nodes[current.selectedId??''];
      if(!document||!node||node.kind===kind)return;
      const plan=planKindChange(node,kind);
      if(plan.affected.length)setPendingConversion({documentId:document.id,source:node,plan});
      else{editDocument(d=>{d.nodes[node.id]=plan.node;});patchState({editingId:null,titleEditing:null});}
    }catch(error){showError(error);}
  };
  const confirmKindChange=()=>{
    const pending=pendingConversion;if(!pending)return;
    const current=getState().doc;setPendingConversion(null);
    if(current?.id!==pending.documentId||current.nodes[pending.source.id]!==pending.source){showError('节点内容已经变化，请重新选择转换类型');return;}
    editDocument(d=>{d.nodes[pending.source.id]=pending.plan.node;});patchState({editingId:null,titleEditing:null});
  };
  const selected=doc?.nodes[state.selectedId??''];
  const isNetwork=isNetworkDocument(doc);
  const ready=useCallback(()=>{void call('ready').catch(showError);},[]);
  return <div className="app-shell" onCompositionStartCapture={()=>compositionActive.current=true} onCompositionEndCapture={()=>compositionActive.current=false}>
    <nav className="document-tabs" aria-label="已打开的思维导图" inert={!!state.busy}>
      <button className={`home-tab ${!doc&&!specialStudioActive?'active':''}`} onClick={()=>{setFiles(false);setDsparkActive(false);setReviewActive(false);void showHome().catch(showError);}}><FolderOpen size={16}/>首页</button>
      <div className="document-tab-list">{reviewTabOpen&&<div className={`document-tab review-tab ${reviewActive?'active':''}`}><button aria-label="切换到今日回顾" aria-current={reviewActive?'page':undefined} onClick={openReviewStudio}><BookOpenCheck size={15}/><span>今日回顾</span></button><button className="tab-close" aria-label="关闭今日回顾标签" onClick={()=>{setReviewActive(false);setReviewTabOpen(false);}}><X size={13}/></button></div>}{dsparkTabOpen&&<div className={`document-tab dspark-tab ${dsparkActive?'active':''}`}><button aria-label="切换到 DSpark 架构图" aria-current={dsparkActive?'page':undefined} onClick={openDsparkStudio}><Cpu size={15}/><span>DSpark 架构图</span></button><button className="tab-close" aria-label="关闭 DSpark 架构图标签" onClick={()=>{setDsparkActive(false);setDsparkTabOpen(false);}}><X size={13}/></button></div>}{(library?.workspace?.openIds??[]).map(id=>{const item=library?.documents.find(item=>item.id===id);if(!item&&doc?.id!==id)return null;const title=doc?.id===id?doc.title:item!.title;const tabIsNet=doc?.id===id?isNetwork:item?.docKind==='network';const isTabActive=!specialStudioActive&&doc?.id===id&&!subpageActive;return <div key={id} className={`document-tab ${isTabActive?'active':''}`}><button aria-label={`切换到 ${title}`} aria-current={isTabActive?'page':undefined} onClick={()=>{try{commitDrafts();setFiles(false);setDsparkActive(false);setReviewActive(false);setActiveMarkdown(null);setActivePdf(null);void openDocument(id).catch(showError);}catch(error){showError(error);}}}>{tabIsNet?<Share2 size={15}/>:<GitBranch size={15}/>}<span>{title}</span></button><button className="tab-close" aria-label={`关闭标签 ${title}`} title="关闭此标签（保留导图文件）" onClick={()=>void closeDocumentTab(id).catch(showError)}><X size={13}/></button></div>;})}
      {markdownTabs.map(tab=>{const title=tab.documentId===doc?.id?doc.nodes[tab.nodeId]?.title:tab.title;const v=tab.variant??'full';const active=!specialStudioActive&&markdownActive&&activeMarkdown?.documentId===tab.documentId&&activeMarkdown.nodeId===tab.nodeId&&(activeMarkdown.variant??'full')===v;const suffix=v==='brief'?'省流版':'Markdown';return <div key={'md:'+tab.documentId+':'+tab.nodeId+':'+v} className={`document-tab markdown-tab ${active?'active':''}`}><button aria-label={`切换 Markdown ${title||'卡片'}`} aria-current={active?'page':undefined} onClick={()=>void switchMarkdownTab(tab)}><FileCode2 size={15}/><span>{title||'卡片'} · {suffix}</span></button><button className="tab-close" aria-label={`关闭 Markdown ${title||'卡片'}`} onClick={()=>{try{commitDrafts();if(active)setActiveMarkdown(null);setMarkdownTabs(tabs=>tabs.filter(item=>item!==tab));}catch(error){showError(error);}}}><X size={13}/></button></div>;})}
      {pdfTabs.map(tab=>{const liveNode=tab.documentId===doc?.id?doc.nodes[tab.nodeId]:undefined;const title=liveNode?(liveNode.title||(liveNode.altText?cleanAssetTitle(liveNode.altText,'PDF 文档'):'PDF 文档')):tab.title;const active=!specialStudioActive&&pdfActive&&activePdf?.documentId===tab.documentId&&activePdf.nodeId===tab.nodeId;return <div key={'pdf:'+tab.documentId+':'+tab.nodeId} className={`document-tab pdf-tab ${active?'active':''}`}><button aria-label={`切换 PDF ${title||'PDF 文档'}`} aria-current={active?'page':undefined} onClick={()=>void switchPdfTab(tab)}><FileText size={15}/><span>{title||'PDF 文档'} · PDF</span></button><button className="tab-close" aria-label={`关闭 PDF ${title||'PDF 文档'}`} onClick={()=>{try{commitDrafts();if(active)setActivePdf(null);setPdfTabs(tabs=>tabs.filter(item=>item!==tab));}catch(error){showError(error);}}}><X size={13}/></button></div>;})}</div>
      <button className="new-map-tab" title="新建思维导图" aria-label="新建思维导图" onClick={()=>{setDsparkActive(false);setReviewActive(false);void createDocument().catch(showError);}}><Plus size={18}/></button>
    </nav>
    {!specialStudioActive&&<header className={`topbar ${subpageActive?'markdown-topbar':''}`}>
      <div className="brand">{isNetwork?<Share2 size={26}/>:<GitBranch size={28}/>}<strong>轻图</strong><span className="brand-divider"/></div>
      <button className="document-button" onClick={()=>{setFiles(!files);void refreshLibrary().catch(showError);}}><span>{doc?.title??'让思路自然展开'}</span><ChevronDown size={16}/></button>
      {doc&&<button className={`save-indicator save-${state.saving}`} onClick={()=>void flushSave().catch(showError)} title="Ctrl+S 保存">{state.saving==='saved'?<Check size={13}/>:state.saving==='error'?<AlertCircle size={14}/>:<LoaderCircle className={state.saving==='saving'?'spin':''} size={14}/>}<span>{({saved:'已保存',dirty:'未保存',saving:'保存中',error:'保存失败'})[state.saving]}</span></button>}
      {subpageActive?<div ref={setMarkdownToolbarContainer} className="markdown-topbar-controls" inert={!!state.busy}/>:<><div className="topbar-spacer"/>{!isNetwork&&<>{selected?.kind==='pdf'?<Button disabled={!selected.assetId} title="在标签页打开 PDF" onClick={()=>{try{openPdfNode(selected.id);}catch(error){showError(error);}}}><FileText size={18}/><span>打开 PDF</span></Button>:<Button disabled={!selected||selected.kind!=='card'} title="Markdown 全页编辑" onClick={()=>{if(selected)try{openMarkdownCard(encodeBodyTargetId(selected.id,'full'));}catch(error){showError(error);}}}><FileCode2 size={18}/><span>Markdown 编辑</span></Button>}<Button disabled={!doc} title={selected&&selected.id!==doc?.rootId?`从「${selected.title||'当前节点'}」开始分支串联演示`:'一键串联演示整张思维导图'} onClick={()=>startMapPresentation()}><Presentation size={18}/><span>{selected&&selected.id!==doc?.rootId?'演示分支':'导图演示'}</span></Button></>}</>}
      <Button title="撤销 Ctrl+Z" onClick={undoCommand} disabled={!doc||!state.canUndo}><Undo2 size={19}/></Button>
      <Button title="重做 Ctrl+Shift+Z" onClick={redoCommand} disabled={!doc||!state.canRedo}><Redo2 size={19}/></Button>
      <span className="toolbar-divider"/>
      {!subpageActive&&<Button disabled={!doc} title={isNetwork?'重置同心双环位置':'自动整理布局'} onClick={()=>canvasAction('layout')}><LayoutGrid size={18}/><span>布局</span></Button>}
      <div className="dropdown-wrap"><Button disabled={!doc} title="导出" onClick={()=>setExportMenu(!exportMenu)}><Download size={18}/><span>导出</span><ChevronDown size={13}/></Button>
        {exportMenu&&<div className="dropdown-menu"><button onClick={()=>{setExportMenu(false);void exportProject();}}><Folder size={17}/>完整项目 .qmap<span>含原始媒体</span></button><button disabled={subpageActive} onClick={()=>{setExportMenu(false);void exportPng();}}><ImagePlus size={17}/>{isNetwork?'知识网络图片 .png':'导图图片 .png'}<span>{subpageActive?'返回画布后导出':'当前可见结构'}</span></button></div>}
      </div>
      <Button title="设置" onClick={()=>setSettings(true)}><Settings size={18}/></Button>
    </header>}
    {!desktop&&!specialStudioActive&&<div className="preview-label">开发预览 · 正式功能请使用桌面安装版</div>}
    <main className="workspace" inert={!!state.busy}>
      {reviewActive?<Suspense fallback={<div className="startup">正在打开今日回顾…</div>}><AnkiReviewWorkspace onReturnHome={()=>{setReviewActive(false);void showHome().catch(showError);}} onOpenNetworkNode={(docId,nodeId,openEditor)=>void jumpFromReviewToNetworkNode(docId,nodeId,openEditor)}/></Suspense>:dsparkActive?<Suspense fallback={<div className="startup">正在展开 DSpark 架构图…</div>}><DsparkWorkspace onReturnHome={()=>{setDsparkActive(false);void showHome().catch(showError);}}/></Suspense>:markdownActive?<Suspense fallback={<div className="startup">正在打开 Markdown 编辑器…</div>}><MarkdownWorkspace key={doc!.id+':'+markdownNode.id+':'+(activeMarkdown?.variant??'full')} node={markdownNode} variant={activeMarkdown?.variant??'full'} onReturn={returnToMap} toolbarContainer={markdownToolbarContainer}/></Suspense>:pdfActive?<Suspense fallback={<div className="startup">正在打开 PDF 阅读器…</div>}><PdfWorkspace key={doc!.id+':'+pdfNode.id} documentId={doc!.id} node={pdfNode} onReturn={returnToMap} toolbarContainer={markdownToolbarContainer}/></Suspense>:isNetwork&&doc?<Suspense fallback={<div className="startup">正在展开知识网络…</div>}><KnowledgeNetwork key={doc.id} onPane={()=>{setExportMenu(false);}} onReady={ready}/></Suspense>:<ReactFlowProvider>{doc?<Canvas key={doc.id} onMedia={onMedia} onPane={()=>{setExportMenu(false);}} onReady={ready}/>:!starting&&<LibraryHome onOpenDspark={openDsparkStudio} onOpenReview={openReviewStudio}/>}</ReactFlowProvider>}
      {!specialStudioActive&&doc&&!subpageActive&&!isNetwork&&<>
        <nav className="canvas-toolbar" aria-label="节点工具栏">
          <Button title="选择和拖动" onClick={()=>patchState({editingId:null})} className="active"><MousePointer2 size={20}/></Button>
          <span className="rail-divider"/>
          <Button title={`添加${kindLabels[library?.defaultNodeKind??'text']}节点 Tab`} onClick={()=>addNode()}><Plus size={21}/></Button>
          <Button title="添加内容卡片" onClick={()=>addNode('card')}><PanelTop size={20}/></Button>
          <Button title="添加图片节点" onClick={()=>addNode('image')}><ImagePlus size={20}/></Button>
          <Button title="添加 PDF 节点" onClick={()=>addNode('pdf')}><FileText size={20}/></Button>
          <Button title="添加视频节点" onClick={()=>addNode('video')}><Film size={20}/></Button>
          <span className="rail-divider"/>
          <Button title="节点属性" onClick={()=>setInspector(!inspector)}><Settings size={19}/></Button>
          <Button title="打开项目" onClick={()=>void importProject()}><FolderOpen size={20}/></Button>
        </nav>
        <div className="canvas-hint"><span className="hint-dot"/>{doc.layoutMode==='auto'?'自动布局':'自由布局'}<span>·</span>双击编辑<span>·</span>空格拖动画布</div>
        <button className="help-button" title="快捷键" onClick={()=>setHelp(true)}><Keyboard size={18}/></button>
        <button className="fit-button" title="适应画布" onClick={()=>canvasAction('fit')}><Maximize size={17}/></button>
      </>}
      {starting&&<div className="startup"><GitBranch size={42}/><span>正在展开你的思路…</span></div>}
      {files&&<aside className="files-panel"><div className="panel-heading"><h2>我的项目</h2><Button title="关闭文档列表" onClick={()=>setFiles(false)}><X size={18}/></Button></div>
        <div className="file-actions"><button onClick={()=>{void createDocument().catch(showError);setFiles(false);}}><FilePlus2 size={17}/>新建导图</button><button onClick={()=>{void createNetworkDocument().catch(showError);setFiles(false);}}><Share2 size={17}/>新建知识网络</button><button onClick={()=>{setFiles(false);void importProject();}}><FolderOpen size={17}/>打开项目</button></div>
        <label className="search-field"><Search size={16}/><input spellCheck={false} autoCorrect="off" autoCapitalize="off" placeholder="搜索导图或知识网络" value={search} onChange={e=>setSearch(e.target.value)}/></label>
        <div className="document-list">{library?.documents.filter(d=>d.title.includes(search)).map(d=><button className={d.id===doc?.id?'selected':''} key={d.id} onClick={()=>{void openDocument(d.id).then(()=>setFiles(false)).catch(showError);}}><div className="file-icon">{d.docKind==='network'?<Share2 size={20}/>:<GitBranch size={20}/>}</div><div><strong>{d.title}</strong><small>{d.docKind==='network'?'知识网络':'思维导图'} · {d.nodeCount} 个节点 · {new Date(d.updatedAt).toLocaleDateString()}</small></div><ChevronRight size={15}/></button>)}</div>
      </aside>}
      {inspector&&selected&&!isNetwork&&<aside className="inspector"><div className="panel-heading"><h2>节点属性</h2><Button title="关闭节点属性" onClick={()=>setInspector(false)}><X size={18}/></Button></div>
        <label>节点名称<input spellCheck={false} autoCorrect="off" autoCapitalize="off" value={selected.title} onChange={e=>editDocument(d=>{d.nodes[selected.id].title=e.target.value;if(selected.id===d.rootId)d.title=e.target.value||'未命名思维导图';},{group:'title:'+selected.id})}/></label>
        <label>节点类型<select value={selected.kind} onChange={e=>requestKindChange(e.target.value as NodeKind)}><option value="text">文字</option><option value="card">内容卡片（Markdown）</option><option value="image">图片</option><option value="pdf">PDF 文档</option><option value="video">视频</option></select></label>
        <DefaultNodeKind value={library?.defaultNodeKind??null} saving={state.preferenceSaving} onChange={kind=>void setDefaultNodeKind(kind)}/>
        <ParentsEditor doc={doc!} node={selected}/>
        {selected.parentId===doc?.rootId&&<label>主分支方向<select value={selected.side} onChange={e=>{const side=e.target.value as 'left'|'right';editDocument(d=>{d.nodes[selected.id].side=side;});}}><option value="right">向右展开</option><option value="left">向左展开</option></select></label>}
        <label>主题颜色<div className="color-options">{['teal','blue','orange','rose','purple'].map(color=><button key={color} className={`swatch color-${color} ${selected.color===color?'chosen':''}`} aria-label={'颜色 '+color} onClick={()=>editDocument(d=>d.nodes[selected.id].color=color)}/>)}</div></label>
        {selected.kind!=='text'&&<label>节点宽度 {selected.preferredWidth??(selected.kind==='card'?432:280)} px<input type="range" min={selected.kind==='card'?240:160} max="640" value={selected.preferredWidth??(selected.kind==='card'?432:280)} onChange={e=>editDocument(d=>{d.nodes[selected.id].preferredWidth=Number(e.target.value);})}/></label>}
        {selected.parentId&&<label>移动到父节点<select value={selected.parentId} onChange={e=>moveToParent(e.target.value)}>{Object.values(doc!.nodes).filter(n=>n.id!==selected.id).map(n=><option value={n.id} key={n.id}>{n.title||'媒体节点'}</option>)}</select></label>}
        {selected.parentId&&<div className="file-actions"><button onClick={()=>editDocument(d=>{const list=d.nodes[selected.parentId!].childIds;const index=list.indexOf(selected.id);if(index>0)[list[index-1],list[index]]=[list[index],list[index-1]];})}>向前排序</button><button onClick={()=>editDocument(d=>{const list=d.nodes[selected.parentId!].childIds;const index=list.indexOf(selected.id);if(index<list.length-1)[list[index+1],list[index]]=[list[index],list[index+1]];})}>向后排序</button></div>}
        {(selected.kind==='image'||selected.kind==='video'||selected.kind==='pdf')&&<label>媒体说明<input spellCheck={false} autoCorrect="off" autoCapitalize="off" value={selected.altText??''} onChange={e=>editDocument(d=>{d.nodes[selected.id].altText=e.target.value;},{group:'alt:'+selected.id})}/></label>}
        {selected.kind==='pdf'&&selected.assetId&&<button className="secondary-button" onClick={()=>{try{openPdfNode(selected.id);}catch(error){showError(error);}}}>在标签页打开 PDF</button>}
        <button className="secondary-button" onClick={()=>startMapPresentation(selected.id)}>{selected.id===doc?.rootId?'一键演示整张导图':'从当前节点演示分支'}</button>
        {(selected.kind==='image'||selected.kind==='video'||selected.kind==='pdf')&&<button className="secondary-button" onClick={()=>void replaceMedia(selected.id)}>{selected.kind==='pdf'?'选择或替换 PDF':'选择或替换媒体'}</button>}
        {selected.parentId&&<button className="danger-button" onClick={deleteSelected}><Trash2 size={16}/>删除节点及后代</button>}
      </aside>}
    </main>
    {pendingConversion&&<dialog ref={conversionDialog} className="settings-modal kind-conversion" role="alertdialog" aria-labelledby="kind-change-title" aria-describedby="kind-change-description" onCancel={()=>setPendingConversion(null)}>
      <h1 id="kind-change-title">转换为{kindLabels[pendingConversion.plan.node.kind]}</h1>
      <p id="kind-change-description">确认后将从当前节点移除：{pendingConversion.plan.affected.join('、')}。转换后可通过撤销恢复。</p>
      <button className="primary-button" onClick={confirmKindChange}>确认转换</button>
      <button className="secondary-button" onClick={()=>setPendingConversion(null)}>保留原类型</button>
    </dialog>}
    {pendingNodeDelete&&<dialog ref={nodeDeleteDialog} className="settings-modal delete-node-dialog" role="alertdialog" aria-labelledby="delete-node-title" aria-describedby="delete-node-description" onCancel={event=>{if(nodeDeleting)event.preventDefault();else setPendingNodeDelete(null);}}>
      <div className="delete-node-symbol"><Trash2 size={26}/></div>
      <h1 id="delete-node-title">{pendingNodeDelete.assetIds.length>0?'删除节点及关联资源？':'删除节点？'}</h1>
      <p id="delete-node-description">
        确定删除「{pendingNodeDelete.title}」{pendingNodeDelete.childCount>0?`及其 ${pendingNodeDelete.childCount} 个子节点`:''}吗？
        {pendingNodeDelete.assetIds.length>0
          ?` 该范围内包含 ${pendingNodeDelete.assetIds.length} 个媒体资源（图片 / 视频 / PDF）${pendingNodeDelete.exclusiveAssetCount>0?`，其中约 ${formatBytes(pendingNodeDelete.exclusiveBytes)}（${pendingNodeDelete.exclusiveAssetCount} 个文件）将从本地资料库同步彻底删除，清理后无法通过撤销恢复`:'；这些资源仍被其他节点引用，删除节点后不会误删共用文件'}。`
          :' 删除后仍可通过撤销（Ctrl/Cmd + Z）恢复。'}
      </p>
      <div className="delete-node-actions">
        <button className="secondary-button" disabled={nodeDeleting} onClick={()=>setPendingNodeDelete(null)}>取消</button>
        <button className="danger-button delete-confirm-button" disabled={nodeDeleting} onClick={()=>void executePendingNodeDelete()}>{nodeDeleting?'正在删除并清理…':'确认删除'}</button>
      </div>
    </dialog>}
    {(onboarding||settings)&&<div className="modal-backdrop"><section className="settings-modal" role="dialog" aria-modal="true" aria-label={onboarding?'选择存储位置':'设置'}>
      {!onboarding&&<button className="modal-close" onClick={()=>setSettings(false)}><X size={20}/></button>}
      <div className="settings-symbol">{onboarding?<GitBranch size={30}/>:<Folder size={28}/>}</div>
      <h1>{onboarding?'欢迎使用轻图':'存储与偏好'}</h1>
      <p className="modal-subtitle">{onboarding?'从一个想法开始，让知识自然展开。':'你的导图与媒体，都在自己选择的位置。'}</p>
      {onboarding?<><label className="field-label">资料库存储位置</label><button className="directory-picker" onClick={()=>void selectStorage()}><FolderOpen size={20}/><span>{storage||'选择文件夹…'}</span><ChevronRight size={17}/></button>
        <p className="field-note">会在所选位置创建“轻图资料库”。文档、图片和视频都保存在这里，之后可在设置中迁移。</p>
        <button className="primary-button" onClick={()=>void initialize()} disabled={!storage||!!state.busy}>开始使用<ArrowRight size={17}/></button></>:
        <><label className="field-label">当前存储位置</label><div className="storage-path"><FolderOpen size={20}/><span>{library?.storagePath}</span></div>
          <button className="secondary-button" onClick={()=>void migrate()}>更改存储位置并迁移数据</button><p className="field-note">迁移会复制并逐个校验文件。原目录保留，完成后可自行备份或清理。目标请选择空文件夹。</p>
          <div className="asset-cleanup-box">
            <div className="asset-cleanup-info">
              <strong>本地媒体资源空间</strong>
              <span>{assetSummary?`共 ${assetSummary.totalCount} 个媒体文件（${formatBytes(assetSummary.totalBytes)}）· ${assetSummary.unusedCount>0?`可清理 ${assetSummary.unusedCount} 个未引用文件（${formatBytes(assetSummary.unusedBytes)}）`:'无未引用残留文件'}`:'正在统计资料库资源…'}</span>
            </div>
            <button className="secondary-button asset-cleanup-button" disabled={purgingAssets||!assetSummary||assetSummary.unusedCount===0} onClick={()=>void cleanAllUnusedAssets()}>{purgingAssets?'清理中…':'清理未引用资源'}</button>
          </div>
          <DefaultNodeKind value={library?.defaultNodeKind??null} saving={state.preferenceSaving} onChange={kind=>void setDefaultNodeKind(kind)}/>
          <div className="settings-separator"/><div className="preference"><strong>完全本地</strong><span>不需要账号，安装后可离线使用</span></div><div className="preference"><strong>轻图 {appVersion}</strong><span>安装位置和存储位置相互独立</span></div></>}
    </section></div>}
    {help&&<div className="modal-backdrop" onClick={()=>setHelp(false)}><section className="help-modal" onClick={e=>e.stopPropagation()}><h2>让操作更顺手</h2>{[['演示模式快捷键 F / L / O / N / T','逐条聚焦 / 激光笔 / 九宫格总览 / 批注提词 / 切换主题'],['选中文字右键 → 评论','为词句添加彩虹文字评论（右键含复制 / 粘贴 / 评论）'],['单击带虚线评论的文字','弹出原位气泡查看、修改或删除评论'],['Ctrl + Shift + L','从选中节点连接子节点'],['Ctrl + Shift + M','更换选中节点的父节点'],['连线时靠近画布边缘','自动平移以寻找屏幕外节点'],['点击连线，再按 Delete','断开此连接，保留节点'],['Esc','取消连线 / 关闭评论气泡'],['Tab','画布添加子节点；正文缩进列表'],['Shift + Tab','正文列表提升一级'],['Enter','画布添加同级节点；列表添加同级条目'],['Delete','删除节点和后代'],['Ctrl + Z','撤销'],['Ctrl + Shift + Z','重做'],['Ctrl + S','立即保存'],['Space + 拖动','平移画布'],['双击标题 / 卡片','编辑标题或正文'],['双击图片 / PDF','放大图片 / 顶部标签页阅读 PDF']].map(([key,value])=><div className="shortcut" key={key}><span>{value}</span><kbd>{key}</kbd></div>)}<button className="primary-button" onClick={()=>setHelp(false)}>知道了</button></section></div>}
    <CommentOverlay/>
    <MathPopover/>
    {mapPresentation&&<Suspense fallback={null}><MarkdownPresentation doc={mapPresentation.doc} startNodeId={mapPresentation.startNodeId} assets={library?.assets} initialScope={mapPresentation.initialScope} title={mapPresentation.doc.nodes[mapPresentation.startNodeId]?.title||mapPresentation.doc.title||'导图演示'} documentTitle={mapPresentation.doc.title||'未命名思维导图'} onClose={()=>setMapPresentation(null)}/></Suspense>}
    {state.error&&<div className="error-toast" role="alert"><AlertCircle size={19}/><span>{state.error}</span><button onClick={()=>patchState({error:''})}><X size={16}/></button></div>}
    {state.notice&&!state.notice.startsWith('image:')&&<div className="notice-toast"><Check size={17}/>{state.notice}</div>}
    {state.notice.startsWith('image:')&&<ImageViewer key={state.notice} url={state.notice.slice(6)} onClose={()=>patchState({notice:''})}/>}
    {state.busy&&<div className="busy-overlay" role="status"><div><LoaderCircle size={27} className="spin"/><span>{state.busy}</span>{(state.busy==='正在导入本地媒体…'||state.busy==='正在生成导图图片…')&&<button className="secondary-button" onClick={()=>{cancelOperations();patchState({busy:'',error:'',notice:'操作已取消，原文件保留'});}}>取消操作</button>}</div></div>}
  </div>;
}
