import {lazy,Suspense,useEffect,useId,useRef,useState} from 'react';
import {ChevronDown,ChevronRight,FileText,Film,Folder,FolderOpen,Image,PanelLeftClose,PanelLeftOpen} from 'lucide-react';
import type {MindDocument,MindNode} from '../domain/types';
import {ImageAsset,VideoAsset} from './Media';
import '../styles-document-tree.css';

const MarkdownWorkspace=lazy(()=>import('./MarkdownWorkspace'));
const minWidth=190,maxWidth=480,defaultWidth=310;
const sidebarWidthKey='qingtu-directory-width';
const sidebarHiddenKey='qingtu-directory-hidden';

function readPreference(key:string) {
  try{return localStorage.getItem(key);}catch{return null;}
}

function writePreference(key:string,value:string) {
  try{localStorage.setItem(key,value);}catch{/* Layout still works without storage. */}
}

function clampWidth(width:number) {
  return Math.min(maxWidth,Math.max(minWidth,Math.round(width)));
}

function nodeTitle(node:MindNode) {
  return node.title.trim()||({text:'未命名分类',card:'未命名卡片',image:'图片',video:'视频'})[node.kind];
}

function nodePath(document:MindDocument,node:MindNode) {
  const path=[node];
  while(node.parentId){
    node=document.nodes[node.parentId];
    path.push(node);
  }
  return path.reverse();
}

interface DirectoryProps {
  document:MindDocument;
  selectedId:string|null;
  onSelect:(id:string)=>boolean;
  toolbarContainer:HTMLElement|null;
}

export default function DocumentTreeWorkspace({document,selectedId,onSelect,toolbarContainer}:DirectoryProps) {
  const selected=document.nodes[selectedId??'']??document.nodes[document.rootId];
  const [expanded,setExpanded]=useState(()=>new Set([document.rootId,...nodePath(document,selected).slice(0,-1).map(node=>node.id)]));
  const selectedButton=useRef<HTMLButtonElement>(null);
  const sidebarContentId=useId();
  const [sidebarHidden,setSidebarHidden]=useState(()=>readPreference(sidebarHiddenKey)==='true');
  const [sidebarWidth,setSidebarWidth]=useState(()=>{
    const saved=Number(readPreference(sidebarWidthKey));
    return Number.isFinite(saved)&&saved>0?clampWidth(saved):defaultWidth;
  });
  const [resizing,setResizing]=useState(false);
  const drag=useRef<{pointerId:number;x:number;width:number}|null>(null);

  useEffect(()=>{
    selectedButton.current?.scrollIntoView({block:'nearest',inline:'nearest'});
  },[selected.id,sidebarHidden]);

  function toggleSidebar() {
    const hidden=!sidebarHidden;
    setSidebarHidden(hidden);
    writePreference(sidebarHiddenKey,String(hidden));
  }

  function resizeSidebar(width:number,save=false) {
    const next=clampWidth(width);
    setSidebarWidth(next);
    if(save)writePreference(sidebarWidthKey,String(next));
  }

  function setBranch(id:string,open:boolean) {
    setExpanded(previous=>{
      if(previous.has(id)===open)return previous;
      const next=new Set(previous);
      if(open)next.add(id);
      else next.delete(id);
      return next;
    });
  }

  function select(node:MindNode) {
    if(onSelect(node.id)&&node.kind==='text'&&node.childIds.length)setBranch(node.id,true);
  }

  function entry(node:MindNode,depth:number) {
    const canExpand=node.childIds.length>0;
    const open=canExpand&&expanded.has(node.id);
    const current=selected.id===node.id;
    const Icon=node.kind==='card'?FileText:node.kind==='image'?Image:node.kind==='video'?Film:open?FolderOpen:Folder;
    return <li key={node.id}>
      <div className="directory-row" style={{paddingInlineStart:Math.min(depth,9)*14}} data-current={current||undefined}>
        {canExpand?<button className="directory-chevron" type="button" aria-expanded={open}
          aria-label={(open?'折叠 ':'展开 ')+nodeTitle(node)} onClick={()=>setBranch(node.id,!open)}>
          {open?<ChevronDown size={14}/>:<ChevronRight size={14}/>}
        </button>:<span className="directory-chevron" aria-hidden="true"/>}
        <button className="directory-entry" type="button" title={nodeTitle(node)} onClick={()=>select(node)}
          aria-current={current?'page':undefined} ref={current?selectedButton:undefined}>
          <Icon size={16} aria-hidden="true"/><span>{nodeTitle(node)}</span>
        </button>
      </div>
      {open&&<ul>{node.childIds.map(id=>entry(document.nodes[id],depth+1))}</ul>}
    </li>;
  }

  const toggleLabel=sidebarHidden?'显示目录树':'隐藏目录树';
  return <section className="document-tree-workspace" aria-label="目录树视图"
    style={{gridTemplateColumns:`${sidebarHidden?40:sidebarWidth}px minmax(0, 1fr)`}} data-resizing={resizing||undefined}>
    <nav className="directory-sidebar" aria-label="项目目录" data-collapsed={sidebarHidden||undefined}>
      <header className="directory-sidebar-header">
        <h2 hidden={sidebarHidden}>目录树</h2>
        <button className="directory-sidebar-toggle tool-button" type="button" aria-label={toggleLabel}
          title={toggleLabel} aria-controls={sidebarContentId} aria-expanded={!sidebarHidden} onClick={toggleSidebar}>
          {sidebarHidden?<PanelLeftOpen size={17}/>:<PanelLeftClose size={17}/>}
        </button>
      </header>
      <div id={sidebarContentId} className="directory-scroll" hidden={sidebarHidden}>
        <ul>{entry(document.nodes[document.rootId],0)}</ul>
      </div>
      {!sidebarHidden&&<div className="directory-resize" role="separator" tabIndex={0}
        aria-label="调整目录树宽度" aria-orientation="vertical" aria-controls={sidebarContentId}
        aria-valuemin={minWidth} aria-valuemax={maxWidth} aria-valuenow={sidebarWidth}
        onPointerDown={event=>{
          if(event.button!==0||drag.current)return;
          event.currentTarget.setPointerCapture(event.pointerId);
          drag.current={pointerId:event.pointerId,x:event.clientX,width:sidebarWidth};
          setResizing(true);
        }}
        onPointerMove={event=>{
          const start=drag.current;
          if(start?.pointerId===event.pointerId)resizeSidebar(start.width+event.clientX-start.x);
        }}
        onPointerUp={event=>{
          const start=drag.current;
          if(start?.pointerId===event.pointerId)resizeSidebar(start.width+event.clientX-start.x,true);
        }}
        onLostPointerCapture={event=>{
          if(drag.current?.pointerId!==event.pointerId)return;
          drag.current=null;
          setResizing(false);
        }}
        onKeyDown={event=>{
          let width:number;
          switch(event.key){
            case 'ArrowLeft':width=sidebarWidth-16;break;
            case 'ArrowRight':width=sidebarWidth+16;break;
            case 'Home':width=minWidth;break;
            case 'End':width=maxWidth;break;
            default:return;
          }
          event.preventDefault();
          resizeSidebar(width,true);
        }}/>}
    </nav>
    <section className="directory-detail" aria-label="所选节点">
      {selected.kind==='card'?<Suspense fallback={<p className="directory-placeholder">正在打开 Markdown…</p>}>
        <MarkdownWorkspace key={selected.id} node={selected} directory toolbarContainer={toolbarContainer}/>
      </Suspense>:<div className="directory-overview" key={selected.id}>
        {selected.kind==='text'?(selected.childIds.length?<ul className="directory-child-list">
          {selected.childIds.map(id=>{
            const child=document.nodes[id];
            const Icon=child.kind==='card'?FileText:child.kind==='image'?Image:child.kind==='video'?Film:Folder;
            return <li key={id}><button type="button" onClick={()=>{setBranch(selected.id,true);select(child);}}>
              <Icon size={16} aria-hidden="true"/>{nodeTitle(child)}
            </button></li>;
          })}
        </ul>:<p className="directory-placeholder">此分类暂无子项</p>):
          selected.assetId?(selected.kind==='image'?<ImageAsset id={selected.assetId} alt={selected.altText??nodeTitle(selected)}/>:
            <VideoAsset id={selected.assetId} editable/>):<p className="directory-placeholder">此节点暂无媒体</p>}
      </div>}
    </section>
  </section>;
}

