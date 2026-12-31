import { lazy,memo,Suspense,useCallback,useEffect,useRef,type CSSProperties,type ReactNode } from 'react';
import { AlertOctagon,AlertTriangle,Flame,Info,Lightbulb } from 'lucide-react';
import { ImageAsset,VideoAsset } from './Media';
import type { RichNode } from '../domain/types';
import {orderedListMeta,orderedStart,type OrderedListMeta} from '../domain/list-numbers';
import {CALLOUT_META,normalizeCalloutKind,type CalloutKind} from './TyporaExtensions';
import {normalizeCommentColor} from '../domain/comment';
import {installFlatTableAutoScaler} from './flat-table';

const TypesetFormula=lazy(()=>import('./Formula'));
const CodeBlock=lazy(()=>import('./CodeBlock'));
export function Formula({latex,inline=false}:{latex:string;inline?:boolean}) {
  return <Suspense fallback={<span className={inline?'math-inline':'math-block'}>{latex}</span>}><TypesetFormula latex={latex} inline={inline}/></Suspense>;
}
function safeLink(href: string) {try{const url=new URL(href);return ['http:','https:','mailto:'].includes(url.protocol)?href:undefined;}catch{return undefined;}}
const calloutIcons:Record<CalloutKind,ReactNode>={
  note:<Info size={16}/>,
  tip:<Lightbulb size={16}/>,
  important:<Flame size={16}/>,
  warning:<AlertTriangle size={16}/>,
  caution:<AlertOctagon size={16}/>,
};
export function toggleBodyTaskAtPath(body: RichNode, path: number[], checked: boolean): void {
  let cursor: RichNode | undefined = body;
  for (const idx of path) cursor = cursor?.content?.[idx];
  if (cursor && cursor.type === 'taskItem') {
    cursor.attrs = { ...(cursor.attrs ?? {}), checked };
  }
}
export function toggleBodyTableFlatAtPath(body: RichNode, path: number[], flat: boolean): void {
  let cursor: RichNode | undefined = body;
  for (const idx of path) cursor = cursor?.content?.[idx];
  if (cursor && cursor.type === 'table') {
    cursor.attrs = { ...(cursor.attrs ?? {}), flat };
  }
}
function RichTable({tableNode,flat,children,onToggle}:{tableNode:RichNode;flat:boolean;children:ReactNode;onToggle?:()=>void}) {
  const wrapperRef=useRef<HTMLDivElement>(null),stageRef=useRef<HTMLDivElement>(null),tableRef=useRef<HTMLTableElement>(null);
  useEffect(()=>{
    if(!wrapperRef.current||!stageRef.current||!tableRef.current)return;
    return installFlatTableAutoScaler(wrapperRef.current,stageRef.current,tableRef.current,()=>flat);
  },[flat,tableNode]);
  return <div className="table-shell" data-flat={String(flat)}>
    {onToggle&&<div className="table-floating-tools nodrag" onClick={e=>e.stopPropagation()} onDoubleClick={e=>e.stopPropagation()}>
      <button type="button" className={`table-flat-toggle ${flat?'is-active':''}`} aria-pressed={flat}
        title={flat?'当前：单栏一行紧凑展示（超宽自动等比微缩）· 点击恢复常规换行':'点击开启扁平化：每栏一行写完（保留手动换行）并自动适配一屏宽度'}
        onClick={e=>{e.preventDefault();e.stopPropagation();onToggle();}}>
        {flat?'✓ 已扁平化':'⇄ 扁平化'}
      </button>
    </div>}
    <div ref={wrapperRef} className="tableWrapper nodrag nowheel">
      <div ref={stageRef} className="table-scale-stage">
        <table ref={tableRef} data-flat={flat?'true':undefined}><tbody>{children}</tbody></table>
      </div>
    </div>
  </div>;
}
function render(node: RichNode,key: string,path: number[],listMeta:OrderedListMeta,onToggleTask?:(path:number[],checked:boolean)=>void,onToggleTableFlat?:(path:number[],flat:boolean)=>void): ReactNode {
  const children=node.content?.map((x,i)=>render(x,key+'.'+i,[...path,i],listMeta,onToggleTask,onToggleTableFlat));
  switch(node.type) {
    case 'doc':return <div key={key} className="rich-doc">{children}</div>;
    case 'text': {
      let text:ReactNode=node.text??'';
      let commentMark:{id:string;text:string;color:string}|null=null;
      for(const mark of node.marks??[]) {
        if(mark.type==='bold')text=<strong>{text}</strong>;
        if(mark.type==='italic')text=<em>{text}</em>;
        if(mark.type==='underline')text=<u>{text}</u>;
        if(mark.type==='strike')text=<s>{text}</s>;
        if(mark.type==='highlight')text=<mark className="rich-highlight">{text}</mark>;
        if(mark.type==='subscript')text=<sub>{text}</sub>;
        if(mark.type==='superscript')text=<sup>{text}</sup>;
        if(mark.type==='code')text=<code>{text}</code>;
        if(mark.type==='link') {const href=safeLink(String(mark.attrs?.href??''));text=href?<a href={href} onClick={event=>{event.preventDefault();void import('@tauri-apps/plugin-opener').then(m=>m.openUrl(href));}}>{text}</a>:text;}
        if(mark.type==='comment') {
          const note=String(mark.attrs?.text??'');
          if(note.trim()){
            const color=normalizeCommentColor(mark.attrs?.color,note);
            const id=String(mark.attrs?.id||`legacy_${color}_${note.slice(0,24)}`);
            commentMark={id,text:note,color};
          }
        }
      }
      if(commentMark){
        return <span key={key} data-rich-path={path.join('.')} className={`rich-comment comment-color-${commentMark.color}`} data-comment-id={commentMark.id} data-comment-color={commentMark.color} data-comment-text={commentMark.text}>{text}</span>;
      }
      return <span key={key} data-rich-path={path.join('.')}>{text}</span>;
    }
    case 'paragraph':return <p key={key}>{children??<br/>}</p>;
    case 'heading':{const Tag=(`h${Math.max(1,Math.min(6,Number(node.attrs?.level??1)))}`) as 'h1'|'h2'|'h3'|'h4'|'h5'|'h6';return <Tag key={key}>{children}</Tag>;}
    case 'bulletList':return <ul key={key}>{children}</ul>;
    case 'orderedList':return <ol key={key} start={orderedStart(node.attrs?.start)}>{children}</ol>;
    case 'listItem':{
      const num=listMeta.labels[key],pad=listMeta.pads[key];
      return <li key={key} data-list-number={num} style={pad?{'--li-pad':pad} as CSSProperties:undefined}>{children}</li>;
    }
    case 'taskList':return <ul key={key} className="task-list" data-type="taskList">{children}</ul>;
    case 'taskItem':{
      const checked=Boolean(node.attrs?.checked);
      return <li key={key} className="task-item" data-type="taskItem" data-checked={String(checked)}>
        <label className="nodrag" onClick={e=>e.stopPropagation()} onDoubleClick={e=>e.stopPropagation()}>
          <input
            type="checkbox"
            checked={checked}
            disabled={!onToggleTask}
            aria-label="切换待办完成状态"
            onChange={e=>{e.stopPropagation();onToggleTask?.(path,e.currentTarget.checked);}}
          />
        </label>
        <div>{children}</div>
      </li>;
    }
    case 'callout':{
      const kind=(normalizeCalloutKind(String(node.attrs?.kind??'note'))??'note') as CalloutKind;
      const meta=CALLOUT_META[kind];
      const customTitle=node.attrs?.title?String(node.attrs.title):'';
      return <aside key={key} className={`rich-callout callout-${kind}`} data-callout={kind}>
        <div className="callout-header">{calloutIcons[kind]}<strong>{customTitle||meta.label}</strong></div>
        <div className="callout-content">{children}</div>
      </aside>;
    }
    case 'blockquote':return <blockquote key={key}>{children}</blockquote>;
    case 'codeBlock':{const code=node.content?.map(n=>n.text??'').join('')??'';return <Suspense key={key} fallback={<pre data-content-loading="true"><code>{code}</code></pre>}><CodeBlock code={code} language={typeof node.attrs?.language==='string'?node.attrs.language:undefined}/></Suspense>;}
    case 'table':{const flat=Boolean(node.attrs?.flat);return <RichTable key={key} tableNode={node} flat={flat} onToggle={onToggleTableFlat?()=>onToggleTableFlat(path,!flat):undefined}>{children}</RichTable>;}
    case 'tableRow':return <tr key={key}>{children}</tr>;
    case 'tableCell':case 'tableHeader':{const Tag=node.type==='tableHeader'?'th':'td';const align=node.attrs?.align;return <Tag key={key} colSpan={Number(node.attrs?.colspan??1)} rowSpan={Number(node.attrs?.rowspan??1)} style={{textAlign:['left','center','right'].includes(String(align))?align as 'left'|'center'|'right':undefined}}>{children}</Tag>;}
    case 'hardBreak':return <br key={key}/>;
    case 'horizontalRule':return <hr key={key}/>;
    case 'columns':return <div key={key} className="rich-columns" data-ratio={String(node.attrs?.ratio??'1:1')}>{children}</div>;
    case 'column':return <div key={key} className="rich-column">{children}</div>;
    case 'mathBlock':case 'mathInline':return <Formula key={key} latex={String(node.attrs?.latex??'')} inline={node.type==='mathInline'}/>;
    case 'assetImage':return <ImageAsset key={key} id={String(node.attrs?.assetId??'')} alt={String(node.attrs?.alt??'')}/>;
    case 'video':return <VideoAsset key={key} id={String(node.attrs?.assetId??'')}/>;
    default:return <span key={key}>{children}</span>;
  }
}
const MemoRichTopBlock=memo(function MemoRichTopBlock({
  node,
  index,
  hasTaskHandler,
  hasTableFlatHandler,
  onToggleTask,
  onToggleTableFlat,
}:{
  node:RichNode;
  index:number;
  hasTaskHandler:boolean;
  hasTableFlatHandler:boolean;
  onToggleTask:(path:number[],checked:boolean)=>void;
  onToggleTableFlat:(path:number[],flat:boolean)=>void;
}){
  const blockKey='root.'+index;
  // Compute orderedListMeta locally for this top-level subtree so untouched
  // sibling blocks never invalidate when another block changes.
  const localMeta=orderedListMeta({type:'doc',content:[node]});
  const remappedLabels:Record<string,string>={};
  const remappedPads:Record<string,string>={};
  for(const [k,v] of Object.entries(localMeta.labels)){
    remappedLabels[k.replace(/^root\.0/,blockKey)]=v;
  }
  for(const [k,v] of Object.entries(localMeta.pads)){
    remappedPads[k.replace(/^root\.0/,blockKey)]=v;
  }
  return <>{render(
    node,
    blockKey,
    [index],
    {labels:remappedLabels,pads:remappedPads},
    hasTaskHandler?onToggleTask:undefined,
    hasTableFlatHandler?onToggleTableFlat:undefined
  )}</>;
});

export const RichContent=memo(function RichContent({body,onToggleTask,onToggleTableFlat}:{body:RichNode;onToggleTask?:(path:number[],checked:boolean)=>void;onToggleTableFlat?:(path:number[],flat:boolean)=>void}) {
  const taskRef=useRef(onToggleTask);
  taskRef.current=onToggleTask;
  const flatRef=useRef(onToggleTableFlat);
  flatRef.current=onToggleTableFlat;
  const stableToggleTask=useCallback((path:number[],checked:boolean)=>{taskRef.current?.(path,checked);},[]);
  const stableToggleFlat=useCallback((path:number[],flat:boolean)=>{flatRef.current?.(path,flat);},[]);
  if(body.type!=='doc'){
    return <>{render(body,'root',[],orderedListMeta(body),onToggleTask,onToggleTableFlat)}</>;
  }
  return <div className="rich-doc">
    {body.content?.map((child,i)=><MemoRichTopBlock
      key={'root.'+i}
      node={child}
      index={i}
      hasTaskHandler={Boolean(onToggleTask)}
      hasTableFlatHandler={Boolean(onToggleTableFlat)}
      onToggleTask={stableToggleTask}
      onToggleTableFlat={stableToggleFlat}
    />)}
  </div>;
});
