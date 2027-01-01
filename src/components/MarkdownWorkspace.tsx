import {lazy,Suspense,useCallback,useEffect,useLayoutEffect,useMemo,useRef,useState} from 'react';
import {createPortal} from 'react-dom';
import {getSchema,type Editor} from '@tiptap/core';
import {ArrowLeft,ListTree,Columns2,Code2,BookOpen,Presentation} from 'lucide-react';
import BodyEditor,{bodyExtensions,getEditorScrollContainer,type EditorViewportSnapshot} from './Editor';
import {DockedMarkdownOutline,FloatingOutlineRail,useOutlinePreferences} from './MarkdownOutline';
import {RichContent,toggleBodyTaskAtPath,toggleBodyTableFlatAtPath} from './RichContent';
import type {CardBodyVariant,MindDocument,MindNode,RichNode} from '../domain/types';
import {encodeBodyTargetId,getNodeVariantBody,isNetworkDocument,setNodeVariantBody} from '../domain/network';
import {collectMarkdownHeadingOffsets,extractOutlineItems,findActiveHeadingIndexAtOffset,findMarkdownHeadingOffset} from '../domain/outline';
import {parseMarkdownDocument,serializeMarkdownDocument} from '../domain/markdown-document';
import {
  getMarkdownSession,
  makeNodeSessionKey,
  resolveRestoredScrollTop,
  saveMarkdownSession,
} from '../domain/workspace-session';
import { commitDrafts,registerDraft } from '../editing';
import { editDocument,getState,redoCommand,showError,subscribeState,undoCommand } from '../state';
import '../styles-markdown.css';

type Mode='rich'|'source'|'split';
const MarkdownPresentation=lazy(()=>import('./MarkdownPresentation'));

function sanitizePageTitle(raw:string):string{
  return raw.replace(/[\r\n]+/g,' ');
}

function MarkdownPageTitle({
  node,
  variantStyle='page',
  inputRef,
  onEnterBody,
  onEscape,
}:{
  node:MindNode;
  variantStyle?:'page'|'source'|'preview';
  inputRef?:React.RefObject<HTMLTextAreaElement|null>;
  onEnterBody?:()=>void;
  onEscape?:()=>void;
}){
  const [value,setValue]=useState(node.title);
  const draftRef=useRef(node.title);
  const composingRef=useRef(false);
  const localRef=useRef<HTMLTextAreaElement|null>(null);
  const setFieldRef=useCallback((el:HTMLTextAreaElement|null)=>{
    localRef.current=el;
    if(inputRef)(inputRef as React.MutableRefObject<HTMLTextAreaElement|null>).current=el;
  },[inputRef]);

  useEffect(()=>{
    const syncTitle=()=>{
      if(composingRef.current)return;
      const live=getState().doc?.nodes[node.id]?.title;
      if(typeof live==='string'&&live!==draftRef.current){
        draftRef.current=live;
        setValue(live);
      }
    };
    syncTitle();
    return subscribeState(syncTitle);
  },[node.id]);

  const syncHeight=useCallback(()=>{
    const el=localRef.current;
    if(!el)return;
    el.style.height='0px';
    el.style.height=`${Math.max(38,el.scrollHeight)}px`;
  },[]);

  useLayoutEffect(()=>{syncHeight();},[value,variantStyle,syncHeight]);
  useEffect(()=>{
    const el=localRef.current;
    if(!el||typeof ResizeObserver==='undefined')return;
    const ro=new ResizeObserver(()=>syncHeight());
    ro.observe(el);
    return()=>ro.disconnect();
  },[syncHeight]);

  const persistTitle=useCallback((raw:string)=>{
    const clean=sanitizePageTitle(raw);
    editDocument(doc=>{
      const target=doc.nodes[node.id];
      if(!target||target.title===clean)return;
      target.title=clean;
      if(node.id===doc.rootId){
        doc.title=clean.trim()||(isNetworkDocument(doc)?'未命名知识网络':'未命名思维导图');
      }
    },{group:'title:'+node.id});
  },[node.id]);

  useEffect(()=>{
    return registerDraft('markdown-page-title:'+node.id,{
      commit:()=>persistTitle(draftRef.current),
      composing:()=>composingRef.current,
    });
  },[node.id,persistTitle]);

  const doc=getState().doc;
  const isNet=isNetworkDocument(doc);
  const placeholder=isNet?(node.id===doc?.rootId?'输入核心事项标题…':'输入问题标题…'):'输入标题…';

  return <div className={`markdown-page-title-shell is-${variantStyle}`}>
    <div className="markdown-page-title-inner">
      <textarea
        ref={setFieldRef}
        rows={1}
        spellCheck={false}
        autoCorrect="off"
        autoCapitalize="off"
        className="markdown-page-title-input"
        aria-label="标题一"
        placeholder={placeholder}
        value={value}
        onChange={event=>{
          const next=sanitizePageTitle(event.currentTarget.value);
          draftRef.current=next;
          setValue(next);
          if(!composingRef.current)persistTitle(next);
        }}
        onCompositionStart={()=>{composingRef.current=true;}}
        onCompositionEnd={event=>{
          composingRef.current=false;
          const next=sanitizePageTitle(event.currentTarget.value);
          draftRef.current=next;
          setValue(next);
          persistTitle(next);
        }}
        onFocus={()=>{try{commitDrafts();}catch{/* ignore */}}}
        onBlur={()=>{if(!composingRef.current)persistTitle(draftRef.current);}}
        onKeyDown={event=>{
          if(event.nativeEvent.isComposing||composingRef.current)return;
          if((event.metaKey||event.ctrlKey)&&event.key.toLowerCase()==='z'){
            event.preventDefault();
            event.stopPropagation();
            if(event.shiftKey)redoCommand();
            else undoCommand();
            return;
          }
          if(event.key==='Enter'){
            event.preventDefault();
            persistTitle(draftRef.current);
            onEnterBody?.();
            return;
          }
          if(event.key==='ArrowDown'){
            const el=event.currentTarget;
            if(el.selectionStart===el.value.length&&el.selectionEnd===el.value.length){
              event.preventDefault();
              onEnterBody?.();
            }
            return;
          }
          if(event.key==='Escape'){
            event.preventDefault();
            event.stopPropagation();
            persistTitle(draftRef.current);
            onEscape?.();
          }
        }}
      />
    </div>
  </div>;
}
export default function MarkdownWorkspace({node,variant='full',onReturn,toolbarContainer}:{node:MindNode;variant?:CardBodyVariant;onReturn:()=>void;toolbarContainer:HTMLElement|null}){
  const targetBodyId=useMemo(()=>encodeBodyTargetId(node.id,variant),[node.id,variant]);
  const activeBody=useMemo(()=>getNodeVariantBody(node,variant),[node,variant]);
  const sessionKey=useMemo(()=>makeNodeSessionKey(getState().doc?.id,targetBodyId),[targetBodyId]);
  const initialSessionRef=useRef(getMarkdownSession(sessionKey));
  const [mode,setMode]=useState<Mode>(()=>initialSessionRef.current?.mode??'rich');
  const [source,setSource]=useState(()=>initialSessionRef.current?.mode&&initialSessionRef.current.mode!=='rich'?serializeMarkdownDocument(activeBody):'');
  const [error,setError]=useState('');
  const [outlineVisible,setOutlineVisible]=useState(()=>initialSessionRef.current?.outlineVisible??true);
  const [activeHeadingIndex,setActiveHeadingIndex]=useState(()=>initialSessionRef.current?.activeHeadingIndex??0);
  const [readingProgress,setReadingProgress]=useState(()=>initialSessionRef.current?.readingProgress??0);
  const {width:outlineWidth,updateWidth:setOutlineWidth,resetWidth:resetOutlineWidth,numbered:outlineNumbered,toggleNumbered:toggleOutlineNumbered}=useOutlinePreferences();
  const [presentation,setPresentation]=useState<{body:RichNode;doc?:MindDocument}|null>(null);
  const sourceRef=useRef(source),dirty=useRef(false),composing=useRef(false),lastSyncedBody=useRef<RichNode>(activeBody),docId=useRef(getState().doc!.id);
  const sourceCommitTimer=useRef<ReturnType<typeof setTimeout>|null>(null);
  const sourceHeadingOffsetsCache=useRef<{text:string;offsets:number[]}>({text:'',offsets:[]});
  const sourceField=useRef<HTMLTextAreaElement>(null),preview=useRef<HTMLDivElement>(null),editorRef=useRef<Editor|null>(null);
  const richTitleRef=useRef<HTMLTextAreaElement|null>(null),sourceTitleRef=useRef<HTMLTextAreaElement|null>(null);
  const focusRichBodyStart=useCallback(()=>{
    const ed=editorRef.current;
    if(ed&&!ed.isDestroyed){ed.commands.focus('start');}
  },[]);
  const focusRichTitleEnd=useCallback(()=>{
    const el=richTitleRef.current;
    if(!el)return;
    el.focus();
    const len=el.value.length;
    try{el.setSelectionRange(len,len);}catch{/* ignore */}
  },[]);
  const focusSourceBodyStart=useCallback(()=>{
    const field=sourceField.current;
    if(!field)return;
    field.focus();
    try{field.setSelectionRange(0,0);}catch{/* ignore */}
  },[]);
  const schema=useMemo(()=>getSchema(bodyExtensions()),[]);
  const commitSource=()=>{
    if(sourceCommitTimer.current){clearTimeout(sourceCommitTimer.current);sourceCommitTimer.current=null;}
    if(!dirty.current)return;
    if(composing.current)throw Error('请先确认输入法中的文字');
    const body=parseMarkdownDocument(sourceRef.current);schema.nodeFromJSON(body).check();
    const current=getState();
    if(current.doc?.id!==docId.current||current.doc.nodes[node.id]?.kind!=='card')throw Error('原卡片已变化，请返回后重新打开');
    const assets=new Set(current.library?.assets.map(asset=>asset.id));
    const collectAssets=(value:RichNode)=>{if(value.type==='assetImage'||value.type==='video')assets.add(String(value.attrs?.assetId));value.content?.forEach(collectAssets);};
    collectAssets(getNodeVariantBody(current.doc.nodes[node.id],variant));
    const verifyAssets=(value:RichNode)=>{if(value.type==='assetImage'||value.type==='video'){if(!assets.has(String(value.attrs?.assetId)))throw Error('正文引用了不存在的本地素材，请保留原素材标识');}value.content?.forEach(verifyAssets);};
    verifyAssets(body);
    const previous=lastSyncedBody.current;
    editDocument(doc=>{setNodeVariantBody(doc.nodes[node.id],variant,body);},{group:'markdown-source:'+targetBodyId});
    const latestNode=getState().doc?.nodes[node.id];
    const updated=latestNode?getNodeVariantBody(latestNode,variant):undefined;
    if(!updated||updated===previous&&getState().error){lastSyncedBody.current=previous;throw Error(getState().error||'正文未能更新，请检查内容');}
    lastSyncedBody.current=updated;
    dirty.current=false;setError('');
  };
  const commitRef=useRef(commitSource);commitRef.current=commitSource;
  useEffect(()=>{
    const remove=registerDraft('markdown-source:'+targetBodyId,{commit:()=>commitRef.current(),composing:()=>composing.current});
    return()=>{if(sourceCommitTimer.current){clearTimeout(sourceCommitTimer.current);sourceCommitTimer.current=null;}remove();};
  },[targetBodyId]);
  useEffect(()=>{
    if(activeBody===lastSyncedBody.current)return;
    if(sourceCommitTimer.current){clearTimeout(sourceCommitTimer.current);sourceCommitTimer.current=null;}
    lastSyncedBody.current=activeBody;dirty.current=false;setError('');
    if(mode!=='rich'){sourceRef.current=serializeMarkdownDocument(activeBody);setSource(sourceRef.current);}
  },[activeBody,mode]);
  const changeSource=(value:string)=>{
    sourceRef.current=value;dirty.current=true;setSource(value);
    if(sourceCommitTimer.current){clearTimeout(sourceCommitTimer.current);sourceCommitTimer.current=null;}
    if(composing.current)return;
    if(value.length>24_000){
      sourceCommitTimer.current=setTimeout(()=>{
        sourceCommitTimer.current=null;
        if(!composing.current&&dirty.current){
          try{commitRef.current();}catch(reason){setError(String(reason).replace(/^Error:\s*/,''));}
        }
      },180);
      return;
    }
    try{commitSource();}catch(reason){setError(String(reason).replace(/^Error:\s*/,''));}
  };
  const switchMode=(next:Mode)=>{
    try{
      // Snapshot current scroll & selection before leaving the active view mode
      if(mode==='rich'){
        const ed=editorRef.current;
        const pane=getEditorScrollContainer(ed,true);
        if(ed&&!ed.isDestroyed&&pane&&pane.clientHeight>0){
          const maxS=Math.max(1,pane.scrollHeight-pane.clientHeight);
          saveMarkdownSession(sessionKey,{
            richScrollTop:pane.scrollTop,
            richScrollRatio:Math.max(0,Math.min(1,pane.scrollTop/maxS)),
            richSelectionFrom:ed.state.selection.from,
            richSelectionTo:ed.state.selection.to,
          });
        }
      }else{
        const field=sourceField.current;
        if(field&&field.clientHeight>0){
          const maxS=Math.max(1,field.scrollHeight-field.clientHeight);
          saveMarkdownSession(sessionKey,{
            sourceScrollTop:field.scrollTop,
            sourceScrollRatio:Math.max(0,Math.min(1,field.scrollTop/maxS)),
            sourceSelectionStart:field.selectionStart??0,
            sourceSelectionEnd:field.selectionEnd??0,
          });
        }
        const pv=preview.current;
        if(mode==='split'&&pv&&pv.clientHeight>0){
          const maxP=Math.max(1,pv.scrollHeight-pv.clientHeight);
          saveMarkdownSession(sessionKey,{
            splitPreviewScrollTop:pv.scrollTop,
            splitPreviewScrollRatio:Math.max(0,Math.min(1,pv.scrollTop/maxP)),
          });
        }
      }
      commitDrafts();
      if(next!=='rich'&&mode==='rich'){
        const curNode=getState().doc?.nodes[node.id];
        const body=curNode?getNodeVariantBody(curNode,variant):undefined;
        if(body){lastSyncedBody.current=body;sourceRef.current=serializeMarkdownDocument(body);setSource(sourceRef.current);}
      }
      saveMarkdownSession(sessionKey,{mode:next});
      setMode(next);
    }catch(reason){showError(reason);}
  };
  const editorReady=useCallback((editor:Editor|null)=>{editorRef.current=editor;},[]);
  const outline=useMemo(()=>extractOutlineItems(activeBody),[activeBody]);

  useEffect(()=>{
    saveMarkdownSession(sessionKey,{mode,outlineVisible,activeHeadingIndex,readingProgress});
  },[sessionKey,mode,outlineVisible,activeHeadingIndex,readingProgress]);

  const handleRichSessionChange=useCallback((snap:EditorViewportSnapshot)=>{
    saveMarkdownSession(sessionKey,{
      richScrollTop:snap.scrollTop,
      richScrollRatio:snap.scrollRatio,
      richSelectionFrom:snap.selectionFrom,
      richSelectionTo:snap.selectionTo,
    });
  },[sessionKey]);

  // Restore & persist source / split preview scroll & selection across tab switches
  useLayoutEffect(()=>{
    if(mode==='rich')return;
    const saved=getMarkdownSession(sessionKey);
    const field=sourceField.current;
    const pv=preview.current;
    let restored=false;
    let settleRaf=0;
    let scrollRaf=0;

    const applySourceAndSplitRestore=()=>{
      if(field&&saved){
        const fallbackRatio=saved.sourceScrollTop===0&&saved.sourceScrollRatio===0?saved.richScrollRatio:saved.sourceScrollRatio;
        const targetTop=resolveRestoredScrollTop(saved.sourceScrollTop,fallbackRatio,field.scrollHeight,field.clientHeight);
        if(targetTop>0)field.scrollTop=targetTop;
        const len=field.value.length;
        const sStart=Math.max(0,Math.min(len,saved.sourceSelectionStart));
        const sEnd=Math.max(0,Math.min(len,saved.sourceSelectionEnd));
        if(sStart>0||sEnd>0){
          try{field.setSelectionRange(sStart,sEnd);}catch{/* ignore */}
        }
      }
      if(mode==='split'&&pv&&saved){
        const pvRatio=saved.splitPreviewScrollTop===0&&saved.splitPreviewScrollRatio===0?saved.richScrollRatio:saved.splitPreviewScrollRatio;
        const pvTop=resolveRestoredScrollTop(saved.splitPreviewScrollTop,pvRatio,pv.scrollHeight,pv.clientHeight);
        if(pvTop>0)pv.scrollTop=pvTop;
      }
    };

    applySourceAndSplitRestore();
    settleRaf=requestAnimationFrame(()=>{
      applySourceAndSplitRestore();
      restored=true;
    });

    const captureSourceAndSplit=()=>{
      if(!restored)return;
      const patch:Parameters<typeof saveMarkdownSession>[1]={};
      if(field&&field.clientHeight>0){
        const maxS=Math.max(1,field.scrollHeight-field.clientHeight);
        patch.sourceScrollTop=field.scrollTop;
        patch.sourceScrollRatio=Math.max(0,Math.min(1,field.scrollTop/maxS));
        patch.sourceSelectionStart=field.selectionStart??0;
        patch.sourceSelectionEnd=field.selectionEnd??0;
      }
      if(mode==='split'&&pv&&pv.clientHeight>0){
        const maxP=Math.max(1,pv.scrollHeight-pv.clientHeight);
        patch.splitPreviewScrollTop=pv.scrollTop;
        patch.splitPreviewScrollRatio=Math.max(0,Math.min(1,pv.scrollTop/maxP));
      }
      saveMarkdownSession(sessionKey,patch);
    };

    const scheduleCapture=()=>{
      if(scrollRaf)return;
      scrollRaf=requestAnimationFrame(()=>{scrollRaf=0;captureSourceAndSplit();});
    };

    field?.addEventListener('scroll',scheduleCapture,{passive:true});
    field?.addEventListener('select',scheduleCapture);
    field?.addEventListener('click',scheduleCapture);
    field?.addEventListener('keyup',scheduleCapture);
    pv?.addEventListener('scroll',scheduleCapture,{passive:true});

    return()=>{
      captureSourceAndSplit();
      cancelAnimationFrame(settleRaf);
      if(scrollRaf)cancelAnimationFrame(scrollRaf);
      field?.removeEventListener('scroll',scheduleCapture);
      field?.removeEventListener('select',scheduleCapture);
      field?.removeEventListener('click',scheduleCapture);
      field?.removeEventListener('keyup',scheduleCapture);
      pv?.removeEventListener('scroll',scheduleCapture);
    };
  },[mode,sessionKey]);
  useEffect(()=>{
    if(!outline.length){setActiveHeadingIndex(-1);setReadingProgress(0);return;}
    if(activeHeadingIndex<0||activeHeadingIndex>=outline.length)setActiveHeadingIndex(0);
  },[outline.length,activeHeadingIndex]);

  // Lightweight RAF-throttled Scroll-Spy & Caret-Spy across rich / split / source modes
  useEffect(()=>{
    if(!outline.length)return;
    let raf=0;
    const computeProgress=(el:HTMLElement)=>{
      const maxScroll=el.scrollHeight-el.clientHeight;
      if(maxScroll<=24)return 0;
      return Math.max(0,Math.min(100,Math.round((el.scrollTop/maxScroll)*100)));
    };
    const measureHeadingsInContainer=(scrollPane:HTMLElement,contentRoot:HTMLElement)=>{
      const paneTop=scrollPane.getBoundingClientRect().top;
      const headings=contentRoot.querySelectorAll<HTMLElement>('h1,h2,h3,h4,h5,h6');
      let best=0;
      for(let i=0;i<headings.length;i++){
        if(headings[i].getBoundingClientRect().top<=paneTop+96)best=i;
        else break;
      }
      setActiveHeadingIndex(prev=>prev===best?prev:best);
      const prog=computeProgress(scrollPane);
      setReadingProgress(prev=>prev===prog?prev:prog);
    };

    if(mode==='rich'){
      let selRaf=0;
      let cleanupScroll:(()=>void)|undefined;
      let cleanupSel:(()=>void)|undefined;
      const attachFrame=requestAnimationFrame(()=>{
        const editor=editorRef.current;
        if(!editor||editor.isDestroyed)return;
        const dom=editor.view.dom;
        const scrollPane=getEditorScrollContainer(editor,true)??dom;
        const onScroll=()=>{
          if(raf)return;
          raf=requestAnimationFrame(()=>{
            raf=0;
            if(!editor.isDestroyed)measureHeadingsInContainer(scrollPane,dom);
          });
        };
        const onSelection=()=>{
          if(selRaf||editor.isDestroyed)return;
          selRaf=requestAnimationFrame(()=>{
            selRaf=0;
            if(editor.isDestroyed)return;
            const caret=editor.state.selection.from;
            let idx=-1,best=0;
            const scan=(n:typeof editor.state.doc,offset:number)=>{
              n.forEach((child,childOffset)=>{
                const pos=offset+childOffset;
                if(child.type.name==='heading'){
                  idx++;
                  if(pos<=caret)best=idx;
                }else if(!child.isTextblock&&!child.isAtom){
                  scan(child,pos+1);
                }
              });
            };
            scan(editor.state.doc,0);
            if(idx>=0)setActiveHeadingIndex(prev=>prev===best?prev:best);
          });
        };
        scrollPane.addEventListener('scroll',onScroll,{passive:true});
        editor.on('selectionUpdate',onSelection);
        measureHeadingsInContainer(scrollPane,dom);
        cleanupScroll=()=>scrollPane.removeEventListener('scroll',onScroll);
        cleanupSel=()=>editor.off('selectionUpdate',onSelection);
      });
      return()=>{cancelAnimationFrame(attachFrame);if(raf)cancelAnimationFrame(raf);if(selRaf)cancelAnimationFrame(selRaf);cleanupScroll?.();cleanupSel?.();};
    }

    if(mode==='split'&&preview.current){
      const pane=preview.current;
      const onScroll=()=>{
        if(raf)return;
        raf=requestAnimationFrame(()=>{raf=0;measureHeadingsInContainer(pane,pane);});
      };
      pane.addEventListener('scroll',onScroll,{passive:true});
      measureHeadingsInContainer(pane,pane);
      return()=>{if(raf)cancelAnimationFrame(raf);pane.removeEventListener('scroll',onScroll);};
    }

    if(mode==='source'&&sourceField.current){
      const field=sourceField.current;
      const getHeadingOffsets=(raw:string)=>{
        if(sourceHeadingOffsetsCache.current.text!==raw){
          sourceHeadingOffsetsCache.current={text:raw,offsets:collectMarkdownHeadingOffsets(raw)};
        }
        return sourceHeadingOffsetsCache.current.offsets;
      };
      const syncSourceSpy=()=>{
        const caret=field.selectionStart??0;
        const offsets=getHeadingOffsets(sourceRef.current);
        const best=Math.min(Math.max(0,outline.length-1),findActiveHeadingIndexAtOffset(offsets,caret));
        setActiveHeadingIndex(prev=>prev===best?prev:best);
        const prog=computeProgress(field);
        setReadingProgress(prev=>prev===prog?prev:prog);
      };
      const onEvent=()=>{if(raf)return;raf=requestAnimationFrame(()=>{raf=0;syncSourceSpy();});};
      field.addEventListener('scroll',onEvent,{passive:true});
      field.addEventListener('click',onEvent);
      field.addEventListener('keyup',onEvent);
      syncSourceSpy();
      return()=>{if(raf)cancelAnimationFrame(raf);field.removeEventListener('scroll',onEvent);field.removeEventListener('click',onEvent);field.removeEventListener('keyup',onEvent);};
    }
  },[mode,outline.length]);

  const jump=(index:number)=>{
    setActiveHeadingIndex(index);
    if(mode==='rich'){
      const editor=editorRef.current;if(!editor)return;
      let current=0,targetPos=-1;
      const findPos=(n:typeof editor.state.doc,offset:number)=>{
        n.forEach((child,childOffset)=>{
          if(targetPos>=0)return;
          const pos=offset+childOffset;
          if(child.type.name==='heading'){
            if(current++===index)targetPos=pos;
          }else if(!child.isTextblock&&!child.isAtom){
            findPos(child,pos+1);
          }
        });
      };
      findPos(editor.state.doc,0);
      if(targetPos>=0){
        editor.chain().focus().setTextSelection(targetPos+1).scrollIntoView().run();
        const headingEl=editor.view.dom.querySelectorAll<HTMLElement>('h1,h2,h3,h4,h5,h6')[index];
        headingEl?.scrollIntoView({block:'start'});
      }
    }else if(mode==='source'){
      const field=sourceField.current;if(!field)return;
      if(sourceHeadingOffsetsCache.current.text!==source){
        sourceHeadingOffsetsCache.current={text:source,offsets:collectMarkdownHeadingOffsets(source)};
      }
      const cachedOffsets=sourceHeadingOffsetsCache.current.offsets;
      const at=index>=0&&index<cachedOffsets.length?cachedOffsets[index]:findMarkdownHeadingOffset(source,index);
      field.focus();
      if(at>=0){
        field.setSelectionRange(at,at);
        const linesBefore=source.slice(0,at).split('\n').length-1;
        const lineHeight=parseFloat(getComputedStyle(field).lineHeight)||26;
        field.scrollTop=Math.max(0,linesBefore*lineHeight-36);
      }
    }else preview.current?.querySelectorAll('h1,h2,h3,h4,h5,h6')[index]?.scrollIntoView({block:'start',behavior:'smooth'});
  };
  const insertColumns=()=>{
    const field=sourceField.current;if(!field)return;
    const start=field.selectionStart,end=field.selectionEnd,insert='\n\n:::columns 3:2\n:::column\n左栏内容\n:::column\n右栏内容\n:::\n\n';
    changeSource(source.slice(0,start)+insert+source.slice(end));requestAnimationFrame(()=>{field.focus();field.setSelectionRange(start+insert.length,start+insert.length);});
  };
  const returnLabel=isNetworkDocument(getState().doc)?'返回知识网络':'返回导图';
  const present=()=>{try{commitDrafts();const currentDoc=getState().doc,curNode=currentDoc?.nodes[node.id],body=curNode?getNodeVariantBody(curNode,variant):undefined;if(body)setPresentation({body:structuredClone(body),doc:currentDoc?structuredClone(currentDoc):undefined});}catch(reason){showError(reason);}};
  return <section className="markdown-workspace" data-comment-node-id={targetBodyId} aria-label="Markdown 全页编辑" onKeyDown={event=>{
    if(event.nativeEvent.isComposing)return;
    if((event.ctrlKey||event.metaKey)&&event.key==='/'){event.preventDefault();switchMode(mode==='rich'?'source':'rich');}
    if((event.ctrlKey||event.metaKey)&&event.key.toLowerCase()==='z'&&dirty.current&&Boolean(error)){event.stopPropagation();}
    if(event.key==='Escape'){event.stopPropagation();onReturn();}
  }}>
    {toolbarContainer&&createPortal(<div className="markdown-navigation-controls" aria-label="Markdown 编辑导航">
      <div className="markdown-view-modes" aria-label="编辑视图">{([{id:'rich',label:'即时编辑',icon:BookOpen},{id:'source',label:'源码',icon:Code2},{id:'split',label:'分屏',icon:Columns2}] as const).map(({id,label,icon:Icon})=><button key={id} aria-pressed={mode===id} onClick={()=>switchMode(id)}><Icon size={15}/>{label}</button>)}</div>
      <div className="markdown-view-actions"><button aria-label="播放当前 Markdown" title="播放当前 Markdown" onClick={present}><Presentation size={17}/><span>演示</span></button><button aria-label="切换本文大纲" title="切换本文大纲" aria-pressed={outlineVisible} onClick={()=>setOutlineVisible(!outlineVisible)}><ListTree size={17}/></button><button aria-label={returnLabel} title={returnLabel} onClick={onReturn}><ArrowLeft size={16}/><span>{returnLabel}</span></button></div>
    </div>,toolbarContainer)}
    <div className={`markdown-workspace-layout ${outlineVisible?'':'without-outline'}`} style={{'--outline-width':`${outlineWidth}px`} as React.CSSProperties}>
      {outlineVisible&&<DockedMarkdownOutline items={outline} activeIndex={activeHeadingIndex} progress={readingProgress} numbered={outlineNumbered} onToggleNumbered={toggleOutlineNumbered} onCollapseToRail={()=>setOutlineVisible(false)} onJump={jump} onResizeWidth={setOutlineWidth} onResetWidth={resetOutlineWidth}/>}
      <div className="markdown-workspace-document">
        {!outlineVisible&&<FloatingOutlineRail items={outline} activeIndex={activeHeadingIndex} progress={readingProgress} numbered={outlineNumbered} onToggleNumbered={toggleOutlineNumbered} onPinSidebar={()=>setOutlineVisible(true)} onJump={jump}/>}
        {mode==='rich'?(()=>{const saved=getMarkdownSession(sessionKey);return <BodyEditor id={targetBodyId} body={activeBody} fullPage headerSlot={<MarkdownPageTitle node={node} variantStyle="page" inputRef={richTitleRef} onEnterBody={focusRichBodyStart} onEscape={onReturn}/>} onFocusHeader={focusRichTitleEnd} scrollTop={saved?.richScrollTop??0} initialScrollRatio={saved?.richScrollRatio??0} initialSelection={saved?.richSelectionFrom!==null&&saved?.richSelectionFrom!==undefined?{from:saved.richSelectionFrom,to:saved.richSelectionTo??saved.richSelectionFrom}:null} onFinish={onReturn} onEditorReady={editorReady} onSessionChange={handleRichSessionChange}/>;})():<>
          <div className="markdown-source-tools"><button onClick={insertColumns}><Columns2 size={15}/>插入双栏</button><details><summary>扩展语法说明</summary><div>支持 Typora / GFM 常用语法：<code>- [ ]</code> 待办列表、<code>==高亮==</code>、<code>[文字]&#123;&gt;&gt;批注&lt;&lt;&#125;</code> 彩虹文字批注、<code>:::table flat</code> 扁平化单行表格、<code>&lt;u&gt;下划线&lt;/u&gt;</code>、<code>~下标~</code> / <code>^上标^</code>、<code>&gt; [!NOTE]</code>（及 TIP / IMPORTANT / WARNING / CAUTION）提示块、<code>$$</code> 公式块、<code>```mermaid</code> 图表与 <code>```html-widget</code>（或 <code>```widget</code>）Gemini 交互式 HTML 组件。双栏使用 <code>:::columns 3:2</code> 与两个 <code>:::column</code> 分隔，末尾 <code>:::</code> 结束。</div></details></div>
          {error&&<div className="markdown-source-error" role="status">{error}。草稿保留在当前页，补全后自动同步。</div>}
          <div className={`markdown-source-layout ${mode==='split'?'is-split':''}`}>
            <div className="markdown-source-pane">
              {mode==='source'&&<MarkdownPageTitle node={node} variantStyle="source" inputRef={sourceTitleRef} onEnterBody={focusSourceBodyStart} onEscape={onReturn}/>}
              <textarea ref={sourceField} aria-label="Markdown 源码" data-uncommitted-error={Boolean(error)?'true':undefined} spellCheck={false} autoCorrect="off" autoCapitalize="off" value={source} onChange={event=>changeSource(event.target.value)} onCompositionStart={()=>composing.current=true} onCompositionEnd={event=>{composing.current=false;changeSource(event.currentTarget.value);}} onKeyDown={event=>{if(event.key==='ArrowUp'&&mode==='source'&&!event.ctrlKey&&!event.metaKey&&!event.altKey&&!event.shiftKey&&!event.nativeEvent.isComposing&&event.currentTarget.selectionStart===0&&event.currentTarget.selectionEnd===0&&sourceTitleRef.current){event.preventDefault();const t=sourceTitleRef.current;t.focus();try{t.setSelectionRange(t.value.length,t.value.length);}catch{/* ignore */}return;}if(event.key==='Tab'&&!event.ctrlKey&&!event.metaKey&&!event.altKey&&!event.nativeEvent.isComposing){event.preventDefault();const field=event.currentTarget,start=field.selectionStart,end=field.selectionEnd;changeSource(source.slice(0,start)+'  '+source.slice(end));requestAnimationFrame(()=>field.setSelectionRange(start+2,start+2));}}}/>
            </div>
            {mode==='split'&&<div ref={preview} className="markdown-preview" aria-label="Markdown 排版预览"><MarkdownPageTitle node={node} variantStyle="preview" onEnterBody={focusSourceBodyStart} onEscape={onReturn}/><RichContent body={activeBody} onToggleTask={(path,checked)=>editDocument(doc=>{if(doc.nodes[node.id]){const next=structuredClone(getNodeVariantBody(doc.nodes[node.id],variant));toggleBodyTaskAtPath(next,path,checked);setNodeVariantBody(doc.nodes[node.id],variant,next);}})} onToggleTableFlat={(path,flat)=>editDocument(doc=>{if(doc.nodes[node.id]){const next=structuredClone(getNodeVariantBody(doc.nodes[node.id],variant));toggleBodyTableFlatAtPath(next,path,flat);setNodeVariantBody(doc.nodes[node.id],variant,next);}})}/></div>}
          </div>
        </>}
      </div>
    </div>
    {presentation&&<Suspense fallback={null}><MarkdownPresentation body={presentation.body} doc={presentation.doc} startNodeId={node.id} assets={getState().library?.assets} initialScope="card" title={node.title||'未命名卡片'} documentTitle={presentation.doc?.title??getState().doc?.title??''} onClose={()=>setPresentation(null)}/></Suspense>}
  </section>;
}
