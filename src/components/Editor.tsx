import { useEditor,EditorContent } from '@tiptap/react';
import { Node,mergeAttributes,type Editor } from '@tiptap/core';
import StarterKit from '@tiptap/starter-kit';
import CodeMark from '@tiptap/extension-code';
import { Bold,Italic,Underline as UnderlineIcon,Strikethrough,Highlighter,Code,List,ListOrdered,ListTodo,Quote,Info,Minus,Columns2,Sigma,ImagePlus,Film,Link,Check,Code2,Sparkles,Table2,Maximize,AlignLeft,AlignCenter,AlignRight } from 'lucide-react';
import { useEffect,useLayoutEffect,useRef,useState } from 'react';
import {TableKit} from '@tiptap/extension-table';
import {QingtuTable} from './flat-table';
import {DiagramCodeBlock} from './DiagramCodeBlock';
import {lowlight} from '../domain/code-highlight';
import {AlignedCell,AlignedHeader,BEFORE_DISCRETE_EDIT_EVENT,CODE_PLAIN_CLIPBOARD_MIME,FormattedPaste,insertClipboardTextIntoEditor,pasteClipboardPayloadIntoEditor} from './FormattedPaste';
import FloatingEditorTools from './FloatingEditorTools';
import {openImagePreview} from './Media';
import { assetUrl,chooseAsset,copyAssetImageToClipboard,desktop,pasteSystemClipboardImage,writeClipboardText } from '../bridge';
import { recordInternalCodeCopy } from '../domain/code-format';
import { addAsset,editDocument,getAssetById,patchState,redoCommand,showError,getState,subscribeState,undoCommand } from '../state';
import type { RichNode } from '../domain/types';
import { validateBody } from '../domain/body';
import { countRichBodyWords, decodeBodyTargetId, getNodeVariantBody, MAX_BRIEF_WORDS, setNodeVariantBody } from '../domain/network';
import type { Node as PMNode } from '@tiptap/pm/model';
import { Plugin } from '@tiptap/pm/state';
import { registerDraft,commitDrafts,takeBodyEditPoint,takePendingBodyNode,takePendingBodyPaste,openMarkdownCard } from '../editing';
import {startOperation} from '../operations';
import {importLocalMedia,importMediaFile,mediaFileKind} from '../media-import';
import {math,MathClipboard} from './MathExtension';
import {Video} from './VideoExtension';
import {AllSelection,NodeSelection,TextSelection} from '@tiptap/pm/state';
import '../styles-editor.css';
import {revealEditorCaret} from './editor-scroll';
import {ListNumbers,isSingleTextblockInlineEdit} from './ListNumbers';
import {registerMarkdownSelection} from './markdown-selection';
import {CalloutNode,HighlightMark,SubscriptMark,SuperscriptMark,TaskList,TyporaShortcuts,TyporaTaskItem} from './TyporaExtensions';
import {CommentMark,registerActiveBodyEditor} from './CommentExtension';
import {seedPmRichCache,serializePmDocIncremental,syncEditorBodyIncremental} from './editor-body-sync';
import {inspectEditorToolbarState,type EditorToolbarState} from './editor-toolbar-state';
import {resolveRestoredScrollTop} from '../domain/workspace-session';

export function getEditorScrollContainer(editor:Editor|null,fullPage:boolean):HTMLElement|null{
  if(!editor||editor.isDestroyed)return null;
  const dom=editor.view.dom;
  if(!fullPage)return dom.closest<HTMLElement>('.card-body,.network-card-scroll');
  const scroll=dom.closest<HTMLElement>('.markdown-editor-scroll');
  if(scroll)return scroll;
  const parent=dom.parentElement;
  return parent&&!parent.classList.contains('body-editor')?parent:dom;
}

function validateProseMirrorStructure(root:PMNode):void{
  const walk=(node:PMNode,depth:number,insideColumns:boolean)=>{
    if(depth>64)throw new Error('正文结构无效或层级过深');
    const isCols=node.type.name==='columns';
    if(isCols){
      if(insideColumns)throw new Error('双栏不支持嵌套');
      if(node.childCount!==2)throw new Error('双栏必须包含两栏');
      if(!['1:1','3:2'].includes(String(node.attrs?.ratio)))throw new Error('双栏比例无效');
    }
    if(node.isTextblock){
      if(depth+1>64&&node.childCount>0)throw new Error('正文结构无效或层级过深');
      return;
    }
    node.forEach(child=>walk(child,depth+1,insideColumns||isCols));
  };
  walk(root,0,false);
}
const Columns=Node.create({name:'columns',group:'block',content:'column{2}',isolating:true,
  addAttributes(){return {ratio:{default:'1:1'}};},
  parseHTML(){return [{tag:'div[data-columns]'}];},
  renderHTML({HTMLAttributes}){return ['div',mergeAttributes({'data-columns':'','class':'rich-columns','data-ratio':HTMLAttributes.ratio}),0];},
  addProseMirrorPlugins(){return [new Plugin({filterTransaction(transaction){if(!transaction.docChanged||isSingleTextblockInlineEdit(transaction))return true;try{validateProseMirrorStructure(transaction.doc);return true;}catch(error){queueMicrotask(()=>showError(error));return false;}}})];}});
const Column=Node.create({name:'column',content:'block+',isolating:true,
  parseHTML(){return [{tag:'div[data-column]'}];},renderHTML(){return ['div',{'data-column':'','class':'rich-column'},0];}});
const AssetImage=Node.create({name:'assetImage',group:'block',atom:true,selectable:true,draggable:false,
  addAttributes(){return {assetId:{default:'',parseHTML:element=>element.getAttribute('data-asset-id')},alt:{default:'',parseHTML:element=>element.getAttribute('data-alt')??''}};},
  parseHTML(){return [{tag:'div[data-asset-image]'}];},
  renderHTML({HTMLAttributes}){return ['div',{'data-asset-image':'','data-asset-id':HTMLAttributes.assetId,'data-alt':HTMLAttributes.alt,class:'editor-asset'},'图片'];},
  addNodeView(){return ({node,getPos,editor})=>{const dom=document.createElement('figure');dom.className='editor-asset';dom.contentEditable='false';
    const img=document.createElement('img');const assetId=String(node.attrs.assetId);dom.dataset.assetId=assetId;img.alt=String(node.attrs.alt);img.draggable=false;
    const meta=getAssetById(getState(),assetId);
    if(meta&&Number.isFinite(meta.width)&&Number.isFinite(meta.height)&&meta.width>0&&meta.height>0)img.style.aspectRatio=`${meta.width} / ${meta.height}`;
    dom.append(img);let live=true;
    img.title='单击选中（⌘C 复制 / Delete 删除） · 双击放大查看';
    const selectThisNode=()=>{
      const pos=typeof getPos==='function'?getPos():undefined;
      if(typeof pos==='number'&&!editor.isDestroyed){
        editor.view.dispatch(editor.state.tr.setSelection(NodeSelection.create(editor.state.doc,pos)));
        editor.view.focus();
      }
    };
    dom.onclick=event=>{
      event.preventDefault();event.stopPropagation();
      selectThisNode();
    };
    dom.oncontextmenu=()=>{selectThisNode();};
    dom.ondblclick=event=>{event.preventDefault();event.stopPropagation();openImagePreview(assetId);};
    assetUrl(assetId,false).then(src=>{if(live)img.src=src;}).catch(()=>{dom.textContent='图片暂不可用';});
    return {
      dom,
      selectNode(){dom.classList.add('ProseMirror-selectednode');},
      deselectNode(){dom.classList.remove('ProseMirror-selectednode');},
      stopEvent(event){return /^(mousedown|mouseup|click|dblclick|pointerdown|pointerup|dragstart)$/.test(event.type);},
      destroy(){live=false;},
    };};}});

const LOWLIGHT_LANGUAGES=lowlight.listLanguages();
const RichCodeMark=CodeMark.extend({excludes:'code'});
export const bodyExtensions=()=>[StarterKit.configure({undoRedo:false,codeBlock:false,code:false}),RichCodeMark,TaskList,TyporaTaskItem,HighlightMark,CommentMark,SubscriptMark,SuperscriptMark,CalloutNode,TyporaShortcuts,DiagramCodeBlock.configure({enableTabIndentation:true}),TableKit.configure({table:false,tableCell:false,tableHeader:false}),QingtuTable.configure({resizable:false}),AlignedCell,AlignedHeader,FormattedPaste,ListNumbers,Columns,Column,math('mathBlock',false),math('mathInline',true),MathClipboard,AssetImage,Video];

export function computeEditorCommitDelay(docContentSize:number):number{
  if(docContentSize<=16_000)return 90;
  if(docContentSize<=80_000)return 200;
  if(docContentSize<=250_000)return 320;
  return 450;
}

export interface EditorViewportSnapshot {
  scrollTop: number;
  scrollRatio: number;
  selectionFrom: number;
  selectionTo: number;
}

function InlineEditorTools({children}:{id:string;children:React.ReactNode}){return <div className="editor-tools markdown-format-tools" aria-label="正文格式工具栏" onMouseDown={event=>{if(!(event.target instanceof HTMLSelectElement))event.preventDefault();}}>{children}</div>;}
export default function BodyEditor({id,body,scrollTop=0,initialScrollRatio=0,initialSelection=null,fullPage=false,inlineTools=false,headerSlot,onFocusHeader,onFinish,onEditorReady,onSessionChange,onWordCountChange}:{id:string;body:RichNode;scrollTop?:number;initialScrollRatio?:number;initialSelection?:{from:number;to:number}|null;fullPage?:boolean;inlineTools?:boolean;headerSlot?:React.ReactNode;onFocusHeader?:()=>void;onFinish?:()=>void;onEditorReady?:(editor:Editor|null)=>void;onSessionChange?:(snapshot:EditorViewportSnapshot)=>void;onWordCountChange?:(words:number)=>void}) {
  const focusHeaderRef=useRef(onFocusHeader);
  focusHeaderRef.current=onFocusHeader;
  const [entryPoint]=useState(()=>takeBodyEditPoint(id));const [,selectionTick]=useState(0);
  const [entryScroll]=useState(scrollTop);
  const [entryScrollRatio]=useState(initialScrollRatio);
  const [entrySelection]=useState(initialSelection);
  const sessionChangeRef=useRef(onSessionChange);
  sessionChangeRef.current=onSessionChange;
  const wordCountChangeRef=useRef(onWordCountChange);
  wordCountChangeRef.current=onWordCountChange;
  const viewportRestoredRef=useRef(false);
  const originDoc=useRef(getState().doc?.id);
  const lastPmDoc=useRef<PMNode|null>(null);
  const committedBodyRef=useRef<RichNode>(body);
  const dirty=useRef(false);
  const discretePending=useRef(false);
  const discreteSeq=useRef(0);
  const editorRef=useRef<Editor|null>(null);
  const finishRef=useRef(onFinish);finishRef.current=onFinish;
  const toolbarRef=useRef<EditorToolbarState|null>(null);
  const syncToolbar=(ed:Editor)=>{
    const next=inspectEditorToolbarState(ed.state);
    if(next.signature!==toolbarRef.current?.signature){
      toolbarRef.current=next;
      selectionTick(value=>value+1);
    }
  };
  const composing=useRef(false),compositionTimer=useRef<ReturnType<typeof setTimeout>|null>(null),commitTimer=useRef<ReturnType<typeof setTimeout>|null>(null);
  const commit=(current:Editor)=>{
    if(commitTimer.current){clearTimeout(commitTimer.current);commitTimer.current=null;}
    const {nodeId,variant}=decodeBodyTargetId(id);
    if(current.isDestroyed||!dirty.current||getState().doc?.id!==originDoc.current||!getState().doc?.nodes[nodeId])return;
    if(lastPmDoc.current&&current.state.doc.eq(lastPmDoc.current)){dirty.current=false;discretePending.current=false;return;}
    const value=serializePmDocIncremental(current.state.doc);
    validateBody(value);
    if(variant==='brief'){
      const words=countRichBodyWords(value);
      wordCountChangeRef.current?.(words);
      if(words>MAX_BRIEF_WORDS){
        throw new Error(`省流版最多支持 ${MAX_BRIEF_WORDS} 词（当前 ${words} 词），请精炼核心结论或将详细内容移入完整版`);
      }
    }
    lastPmDoc.current=current.state.doc;
    const isDiscrete=discretePending.current;
    discretePending.current=false;
    const group=isDiscrete?`body:${id}:discrete:${++discreteSeq.current}`:`body:${id}`;
    editDocument(doc=>{setNodeVariantBody(doc.nodes[nodeId],variant,value);},{history:true,group});
    const latestNode=getState().doc?.nodes[nodeId];
    committedBodyRef.current=latestNode?getNodeVariantBody(latestNode,variant):value;
    seedPmRichCache(current.state.doc,committedBodyRef.current);
    dirty.current=false;
  };
  const prepareDiscreteEdit=(current:Editor|null)=>{
    if(!current||current.isDestroyed)return;
    if(dirty.current&&!composing.current&&!current.view.composing){
      try{commit(current);}catch(error){showError(error);}
    }
    discretePending.current=true;
  };
  const scheduleCommit=(current:Editor)=>{
    if(commitTimer.current)clearTimeout(commitTimer.current);
    const delay=computeEditorCommitDelay(current.state.doc.content.size);
    commitTimer.current=setTimeout(()=>{
      commitTimer.current=null;
      if(!current.isDestroyed&&!composing.current&&!current.view.composing){
        try{commit(current);}catch(error){showError(error);}
      }
    },delay);
  };
  const finishEditing=()=>{const current=editorRef.current;if(!current)return;if(composing.current||current.view.composing){showError('请先确认输入法中的文字，再完成编辑');return;}try{commitDrafts();current.commands.blur();commit(current);if(finishRef.current)finishRef.current();else patchState({editingId:null});}catch(error){showError(error);}};
  const copySelectedImage=(current:Editor|null):boolean=>{
    if(!current||current.isDestroyed)return false;
    const sel=current.state.selection;
    if(!(sel instanceof NodeSelection)||sel.node.type.name!=='assetImage')return false;
    const assetId=String(sel.node.attrs.assetId??'');
    if(!assetId)return false;
    void copyAssetImageToClipboard(assetId).then(()=>patchState({notice:'图片已复制到剪贴板'})).catch(showError);
    return true;
  };
  const copySelectedCodeText=(current:Editor|null,event:ClipboardEvent,isCut:boolean):boolean=>{
    if(!current||current.isDestroyed)return false;
    const {state,view}=current;
    const sel=state.selection;
    if(sel.empty||!(sel instanceof TextSelection))return false;
    const {$from,$to}=sel;
    if($from.parent.type.name!=='codeBlock'||!$from.sameParent($to))return false;
    const selectedText=state.doc.textBetween(sel.from,sel.to,'\n','\n');
    if(!selectedText)return false;
    recordInternalCodeCopy(selectedText);
    if(event.clipboardData){
      event.clipboardData.clearData();
      event.clipboardData.setData('text/plain',selectedText);
      event.clipboardData.setData(CODE_PLAIN_CLIPBOARD_MIME,'1');
    }else{
      void writeClipboardText(selectedText);
    }
    if(isCut){
      prepareDiscreteEdit(current);
      view.dispatch(state.tr.deleteSelection().scrollIntoView());
    }
    return true;
  };
  const editor=useEditor({extensions:bodyExtensions(),
    content:body,autofocus:false,editorProps:{attributes:{class:'rich-doc editor-content nodrag nopan nowheel',spellcheck:'false',autocorrect:'off',autocapitalize:'off'},
      handleScrollToSelection(view){if(fullPage||inlineTools)return false;const rect=revealEditorCaret(view);window.dispatchEvent(new CustomEvent('qingtu-reveal-caret',{detail:{docId:originDoc.current,rect}}));return true;},
      handleKeyDown(_view,event){
        if(event.key==='Escape'&&!event.isComposing){finishEditing();return true;}
        const current=editorRef.current;
        if(fullPage&&focusHeaderRef.current&&event.key==='ArrowUp'&&!event.isComposing&&!event.shiftKey&&!event.altKey&&!event.metaKey&&!event.ctrlKey){
          if(current&&current.state.selection.empty&&current.state.selection.from<=1){
            event.preventDefault();
            focusHeaderRef.current();
            return true;
          }
        }
        if((event.metaKey||event.ctrlKey)&&!event.shiftKey&&!event.altKey&&event.key.toLowerCase()==='c'){
          if(copySelectedImage(current)){event.preventDefault();event.stopPropagation();return true;}
        }
        if(event.key!=='Tab'||event.isComposing||event.ctrlKey||event.metaKey||event.altKey||!current)return false;
        // Code blocks own indentation. Other Tab presses stay inside the editor,
        // including the first list item where there is no preceding parent yet.
        if(current.isActive('codeBlock'))return false;
        event.preventDefault();event.stopPropagation();
        if(current.isActive('table')){
          if(event.shiftKey)current.commands.goToPreviousCell();
          else if(!current.commands.goToNextCell())current.chain().addRowAfter().goToNextCell().run();
        }else if(current.isActive('taskItem')){
          if(event.shiftKey)current.commands.liftListItem('taskItem');else current.commands.sinkListItem('taskItem');
        }else if(current.isActive('listItem')){
          if(event.shiftKey)current.commands.liftListItem('listItem');else current.commands.sinkListItem('listItem');
        }else if(!event.shiftKey&&current.isActive('paragraph')){
          current.commands.toggleOrderedList();current.commands.sinkListItem('listItem');
        }
        return true;
      },
      handlePaste(_view,event){
        const directFiles=Array.from(event.clipboardData?.files??[]).filter(file=>mediaFileKind(file));
        const itemFiles=directFiles.length?[]:Array.from(event.clipboardData?.items??[]).filter(item=>item.kind==='file').map(item=>item.getAsFile()).filter((file):file is File=>!!file&&!!mediaFileKind(file));
        const files=directFiles.length?directFiles:itemFiles;
        if(files.length){event.preventDefault();event.stopPropagation();void insertFiles(files);return true;}
        if(desktop&&!(event.clipboardData?.getData('text/plain'))&&!(event.clipboardData?.getData('text/html'))){
          event.preventDefault();event.stopPropagation();void insertSystemClipboardImage();return true;
        }
        return false;
      },
      handleDrop(view,event,_slice,moved){
        if(moved)return false;const files=Array.from(event.dataTransfer?.files??[]).filter(file=>mediaFileKind(file));if(!files.length)return false;
        event.preventDefault();event.stopPropagation();const position=view.posAtCoords({left:event.clientX,top:event.clientY});
        if(position)view.dispatch(view.state.tr.setSelection(TextSelection.near(view.state.doc.resolve(position.pos))));
        void insertFiles(files);return true;
      },
      handleDOMEvents:{
        beforeinput(_view,event){
          const inputEvent=event as InputEvent;
          const inputType=inputEvent.inputType;
          if(inputType==='historyUndo'||inputType==='historyRedo'){
            // Always prevent WebKit/WKWebView native C++ contenteditable DOM undo/redo,
            // which otherwise mutates ProseMirror's live DOM directly and freezes long documents.
            event.preventDefault();
            if(!composing.current&&!editorRef.current?.view.composing){
              if(inputType==='historyRedo')redoCommand();
              else undoCommand();
            }
            return true;
          }
          if(inputType==='insertReplacementText'&&!inputEvent.isComposing&&!composing.current&&!editorRef.current?.view.composing){
            // Prevent macOS NSSpellChecker / WKWebView autocorrect replacements (e.g. dspark -> Spark).
            event.preventDefault();
            return true;
          }
          return false;
        },
        paste(){prepareDiscreteEdit(editorRef.current);return false;},
        drop(){prepareDiscreteEdit(editorRef.current);return false;},
        copy(_view,event){if(copySelectedImage(editorRef.current)||copySelectedCodeText(editorRef.current,event,false)){event.preventDefault();return true;}return false;},
        cut(_view,event){if(copySelectedCodeText(editorRef.current,event,true)){event.preventDefault();return true;}return false;},
        compositionstart(){composing.current=true;return false;},compositionend(){composing.current=false;if(compositionTimer.current)clearTimeout(compositionTimer.current);compositionTimer.current=setTimeout(()=>{const current=editorRef.current;if(current&&!current.isDestroyed)try{commit(current);}catch(error){showError(error);}},30);return false;}}},
    onCreate({editor:ed}){
      lastPmDoc.current=ed.state.doc;
      dirty.current=false;
      discretePending.current=false;
      if(commitTimer.current){clearTimeout(commitTimer.current);commitTimer.current=null;}
      seedPmRichCache(ed.state.doc,committedBodyRef.current);
    },
    onSelectionUpdate({editor:ed}){syncToolbar(ed);},
    onUpdate({editor:ed,transaction}) {if(transaction.getMeta('uiEvent')==='paste'||transaction.getMeta('uiEvent')==='drop')discretePending.current=true;dirty.current=true;syncToolbar(ed);if(wordCountChangeRef.current){wordCountChangeRef.current(countRichBodyWords(serializePmDocIncremental(ed.state.doc)));}if(!composing.current&&!ed.view.composing)scheduleCommit(ed);},
  },[id]);
  editorRef.current=editor;
  useEffect(()=>{
    if(!editor)return;
    const onDiscrete=()=>prepareDiscreteEdit(editor);
    const frame=requestAnimationFrame(()=>{
      if(!editor.isDestroyed)editor.view.dom.addEventListener(BEFORE_DISCRETE_EDIT_EVENT,onDiscrete);
    });
    return()=>{
      cancelAnimationFrame(frame);
      if(!editor.isDestroyed)editor.view.dom.removeEventListener(BEFORE_DISCRETE_EDIT_EVENT,onDiscrete);
    };
  },[editor]);
  useEffect(()=>{if(!editor)return;return registerActiveBodyEditor(id,editor);},[editor,id]);
  useEffect(()=>{onEditorReady?.(editor);return()=>onEditorReady?.(null);},[editor,onEditorReady]);
  useEffect(()=>{
    if(!editor)return;
    let remove:(()=>void)|undefined;
    // EditorContent mounts the view after render, including StrictMode remounts.
    const frame=requestAnimationFrame(()=>{if(editor.isDestroyed)return;
      remove=registerMarkdownSelection(editor.view.dom,code=>{
        if(editor.isDestroyed||editor.view.composing)return;
        const {doc,tr}=editor.state;
        if(code){
          const position=doc.resolve(editor.view.posAtDOM(code.querySelector('code')??code,0));
          for(let depth=position.depth;depth>0;depth--){
            if(position.node(depth).type.name!=='codeBlock')continue;
            editor.view.dispatch(tr.setSelection(TextSelection.create(doc,position.start(depth),position.end(depth))));
            editor.view.focus();return;
          }
          return;
        }
        editor.view.dispatch(tr.setSelection(new AllSelection(doc)));
        editor.view.focus();
      });
    });
    return()=>{cancelAnimationFrame(frame);remove?.();};
  },[editor]);
  useEffect(()=>{
    if(!editor)return;
    let settleFrame=0;
    const frame=requestAnimationFrame(()=>{
      if(editor.isDestroyed)return;
      const pane=getEditorScrollContainer(editor,fullPage);
      const docSize=editor.state.doc.content.size;
      if(fullPage){
        if(entrySelection&&typeof entrySelection.from==='number'){
          const from=Math.max(0,Math.min(docSize,entrySelection.from));
          const to=Math.max(0,Math.min(docSize,entrySelection.to??from));
          try{
            editor.view.dispatch(editor.state.tr.setSelection(TextSelection.between(editor.state.doc.resolve(from),editor.state.doc.resolve(to))));
          }catch{
            editor.view.dispatch(editor.state.tr.setSelection(TextSelection.near(editor.state.doc.resolve(from))));
          }
        }else{
          editor.view.dispatch(editor.state.tr.setSelection(TextSelection.near(editor.state.doc.resolve(0))));
        }
        editor.view.dom.focus({preventScroll:true});
      }else{
        const rawPos=entryPoint?editor.view.posAtCoords({left:entryPoint.x,top:entryPoint.y})?.pos:docSize;
        if(rawPos!==undefined){
          const clampedPos=Math.max(0,Math.min(docSize,rawPos));
          editor.view.dispatch(editor.state.tr.setSelection(TextSelection.near(editor.state.doc.resolve(clampedPos))));
        }
        editor.view.dom.focus({preventScroll:true});
      }
      const applyPaneScroll=()=>{
        if(!pane||editor.isDestroyed)return;
        const targetTop=resolveRestoredScrollTop(entryScroll,entryScrollRatio,pane.scrollHeight,pane.clientHeight);
        if(targetTop>0)pane.scrollTop=targetTop;
      };
      applyPaneScroll();
      if(entryScroll>0||entryScrollRatio>0){
        settleFrame=requestAnimationFrame(()=>{
          applyPaneScroll();
          viewportRestoredRef.current=true;
        });
      }else{
        viewportRestoredRef.current=true;
      }
      const pendingPaste=takePendingBodyPaste(id);
      if(pendingPaste){
        try{
          if(typeof pendingPaste==='string')insertClipboardTextIntoEditor(editor,pendingPaste);
          else pasteClipboardPayloadIntoEditor(editor,pendingPaste.text,pendingPaste.html);
        }catch(error){showError(error);}
      }
      const pendingNode=takePendingBodyNode(id);
      if(pendingNode){try{editor.chain().focus().insertContent(pendingNode).run();}catch(error){showError(error);}}
    });
    return()=>{cancelAnimationFrame(frame);if(settleFrame)cancelAnimationFrame(settleFrame);};
  },[editor,entryPoint,entryScroll,entryScrollRatio,entrySelection,fullPage]);
  useLayoutEffect(()=>{
    if(!editor||!fullPage)return;
    let scrollRaf=0;
    let attachRaf=0;
    let detachScroll:(()=>void)|undefined;
    const emitSnapshot=()=>{
      if(!viewportRestoredRef.current||editor.isDestroyed||!sessionChangeRef.current)return;
      const pane=getEditorScrollContainer(editor,true);
      if(!pane||pane.clientHeight<=0)return;
      const maxS=Math.max(1,pane.scrollHeight-pane.clientHeight);
      sessionChangeRef.current({
        scrollTop:pane.scrollTop,
        scrollRatio:Math.max(0,Math.min(1,pane.scrollTop/maxS)),
        selectionFrom:editor.state.selection.from,
        selectionTo:editor.state.selection.to,
      });
    };
    const scheduleEmit=()=>{
      if(scrollRaf)return;
      scrollRaf=requestAnimationFrame(()=>{scrollRaf=0;emitSnapshot();});
    };
    attachRaf=requestAnimationFrame(()=>{
      if(editor.isDestroyed)return;
      const pane=getEditorScrollContainer(editor,true);
      if(!pane)return;
      pane.addEventListener('scroll',scheduleEmit,{passive:true});
      detachScroll=()=>pane.removeEventListener('scroll',scheduleEmit);
    });
    editor.on('selectionUpdate',scheduleEmit);
    return()=>{
      emitSnapshot();
      cancelAnimationFrame(attachRaf);
      if(scrollRaf)cancelAnimationFrame(scrollRaf);
      detachScroll?.();
      editor.off('selectionUpdate',scheduleEmit);
    };
  },[editor,fullPage]);

  useEffect(()=>{
    if(!editor)return;
    const remove=registerDraft('body:'+id,{commit:()=>commit(editor),composing:()=>composing.current||(!editor.isDestroyed&&editor.view.composing)});
    return()=>{if(compositionTimer.current)clearTimeout(compositionTimer.current);if(commitTimer.current){clearTimeout(commitTimer.current);commitTimer.current=null;}if(!editor.isDestroyed&&!composing.current&&!editor.view.composing)try{commit(editor);}catch(error){showError(error);}remove();};
  },[editor,id]);
  useEffect(()=>{
    if(!editor)return;
    const syncFromStore=()=>{
      if(editor.isDestroyed)return;
      const {nodeId,variant}=decodeBodyTargetId(id);
      const latestNode=getState().doc?.nodes[nodeId];
      const current=latestNode?getNodeVariantBody(latestNode,variant):undefined;
      if(!current||current===committedBodyRef.current)return;
      committedBodyRef.current=current;
      dirty.current=false;
      discretePending.current=false;
      syncEditorBodyIncremental(editor,current);
      lastPmDoc.current=editor.state.doc;
      wordCountChangeRef.current?.(countRichBodyWords(current));
    };
    syncFromStore();
    return subscribeState(syncFromStore);
  },[editor,id]);
  if(!editor)return null;
  async function insertSystemClipboardImage() {
    const currentEditor=editorRef.current;
    if(!currentEditor||currentEditor.isDestroyed)return;
    try{
      const asset=await pasteSystemClipboardImage();
      if(!asset||currentEditor.isDestroyed||getState().doc?.id!==originDoc.current)return;
      addAsset(asset);
      prepareDiscreteEdit(currentEditor);
      currentEditor.chain().focus().insertContent({type:'assetImage',attrs:{assetId:asset.id,alt:asset.name}}).run();
    }catch(error){showError(error);}
  }
  async function insertFiles(files:File[]) {
    const editor=editorRef.current;
    if(!editor||editor.isDestroyed)return;
    try{commitDrafts();}catch(error){showError(error);return;}
    const operation=startOperation('media-import'),storage=getState().library?.storagePath;
    const current=()=>!operation.signal.aborted&&!editor.isDestroyed&&getState().doc?.id===originDoc.current&&getState().library?.storagePath===storage;
    const selection=editor.state.selection.getBookmark();
    try{
      patchState({busy:'正在导入本地媒体…'});
      const assets=[];
      for(const file of files){const asset=await importMediaFile(file,operation.signal);if(!current())return;assets.push(asset);}
      if(!current())return;
      assets.forEach(addAsset);
      prepareDiscreteEdit(editor);
      editor.view.dispatch(editor.state.tr.setSelection(selection.resolve(editor.state.doc)));
      editor.chain().focus().insertContent(assets.map(asset=>({type:asset.mime.startsWith('video/')?'video':'assetImage',attrs:{assetId:asset.id,alt:asset.name}}))).run();
    }catch(error){if(current())showError(error);}
    finally{if(operation.isCurrent()&&getState().busy==='正在导入本地媒体…')patchState({busy:''});operation.finish();}
  }
  async function insertMedia(kind:'image'|'video') {
    try{commitDrafts();}catch(error){showError(error);return;}
    const operation=startOperation('media-import'),storage=getState().library?.storagePath;
    const current=()=>!operation.signal.aborted&&!editor!.isDestroyed&&getState().doc?.id===originDoc.current&&getState().library?.storagePath===storage;
    try {const path=await chooseAsset(kind);if(!path||!current())return;patchState({busy:'正在导入本地媒体…'});
      const asset=await importLocalMedia(path,kind,operation.signal);if(!current())return;addAsset(asset);
      prepareDiscreteEdit(editor!);
      editor!.chain().focus().insertContent({type:kind==='image'?'assetImage':'video',attrs:{assetId:asset.id,alt:asset.name}}).run();
    }catch(error){if(current())showError(error);}
    finally{if(operation.isCurrent()&&getState().busy==='正在导入本地媒体…')patchState({busy:''});operation.finish();}
  }
  const tb=toolbarRef.current??inspectEditorToolbarState(editor.state);
  toolbarRef.current=tb;
  const button=(label:string,icon:React.ReactNode,action:()=>void,active=false)=><button type="button" title={label} aria-label={label} className={active?'active':''} onClick={action}>{icon}</button>;
  const Tools=fullPage||inlineTools?InlineEditorTools:FloatingEditorTools;
  return <div className="body-editor nodrag nopan nowheel" onKeyDown={e=>{if(!((e.ctrlKey||e.metaKey)&&['s','z','/'].includes(e.key.toLowerCase())))e.stopPropagation();}} onPointerDown={e=>e.stopPropagation()}>
    <Tools id={id}>
      <select aria-label="段落格式" value={tb.headingLevel} onChange={event=>{const level=Number(event.target.value);if(level)editor.chain().focus().setHeading({level:level as 1|2|3|4|5|6}).run();else editor.chain().focus().setParagraph().run();}}><option value="0">正文</option>{[1,2,3,4,5,6].map(level=><option key={level} value={level}>标题 {level}</option>)}</select>
      {button('粗体',<Bold size={15}/>,()=>editor.chain().focus().toggleBold().run(),tb.bold)}
      {button('斜体',<Italic size={15}/>,()=>editor.chain().focus().toggleItalic().run(),tb.italic)}
      {button('下划线',<UnderlineIcon size={15}/>,()=>editor.chain().focus().toggleUnderline().run(),tb.underline)}
      {button('删除线',<Strikethrough size={15}/>,()=>editor.chain().focus().toggleStrike().run(),tb.strike)}
      {button('荧光笔高亮 (==文字==)',<Highlighter size={15}/>,()=>editor.chain().focus().toggleHighlight().run(),tb.highlight)}
      {button('行内代码',<Code size={15}/>,()=>editor.chain().focus().toggleCode().run(),tb.code)}
      {button('无序列表',<List size={16}/>,()=>editor.chain().focus().toggleBulletList().run(),tb.bulletList)}
      {button('有序列表',<ListOrdered size={16}/>,()=>editor.chain().focus().toggleOrderedList().run(),tb.orderedList)}
      {button('待办任务列表 ([] 空格)',<ListTodo size={16}/>,()=>editor.chain().focus().toggleTaskList().run(),tb.taskList)}
      {button('引用 (> 空格)',<Quote size={15}/>,()=>editor.chain().focus().toggleBlockquote().run(),tb.blockquote)}
      {button('提示块 (> [!NOTE])',<Info size={15}/>,()=>editor.chain().focus().toggleCallout('note').run(),tb.callout)}
      {button('分隔线 (---)',<Minus size={15}/>,()=>editor.chain().focus().setHorizontalRule().run())}
      {button('代码块',<Code2 size={16}/>,()=>editor.chain().focus().toggleCodeBlock().run(),tb.inCodeBlock)}
      {button('插入交互式 HTML 组件 (```widget 回车)',<Sparkles size={15}/>,()=>{if(tb.inCodeBlock)editor.chain().focus().updateAttributes('codeBlock',{language:'html-widget'}).run();else editor.chain().focus().insertContent({type:'codeBlock',attrs:{language:'html-widget'}}).run();},tb.inCodeBlock&&['html-widget','widget','interactive','gemini'].includes(tb.codeLanguage.toLowerCase()))}
      {tb.inCodeBlock&&<select aria-label="代码语言" value={tb.codeLanguage} onChange={event=>editor.chain().focus().updateAttributes('codeBlock',{language:event.target.value||null}).run()}><option value="">自动识别语言</option><option value="mermaid">Mermaid 图表</option><option value="html-widget">HTML 交互组件 (Gemini)</option>{LOWLIGHT_LANGUAGES.map(language=><option key={language} value={language}>{language}</option>)}</select>}
      {button('插入表格',<Table2 size={16}/>,()=>editor.chain().focus().insertTable({rows:3,cols:3,withHeaderRow:true}).run())}
      {tb.inTable&&<><button type="button" className={tb.tableFlat?'active':''} title="切换表格扁平化（每栏单行 + 超宽等比微缩）" onClick={()=>editor.chain().focus().updateAttributes('table',{flat:!tb.tableFlat}).run()}>{tb.tableFlat?'已扁平化':'扁平化'}</button><button type="button" onClick={()=>editor.chain().focus().addRowAfter().run()}>加行</button><button type="button" onClick={()=>editor.chain().focus().deleteRow().run()}>删行</button><button type="button" onClick={()=>editor.chain().focus().addColumnAfter().run()}>加列</button><button type="button" onClick={()=>editor.chain().focus().deleteColumn().run()}>删列</button>{button('左对齐',<AlignLeft size={14}/>,()=>editor.chain().focus().setCellAttribute('align','left').run())}{button('居中对齐',<AlignCenter size={14}/>,()=>editor.chain().focus().setCellAttribute('align','center').run())}{button('右对齐',<AlignRight size={14}/>,()=>editor.chain().focus().setCellAttribute('align','right').run())}<button type="button" onClick={()=>editor.chain().focus().deleteTable().run()}>移除表格</button></>}
      {button('插入公式 ($$ 回车)',<Sigma size={16}/>,()=>editor.chain().focus().insertContent({type:'mathBlock',attrs:{latex:''}}).run())}
      {button('插入双栏',<Columns2 size={16}/>,()=>editor.chain().focus().insertContent({type:'columns',attrs:{ratio:'3:2'},content:[{type:'column',content:[{type:'paragraph'}]},{type:'column',content:[{type:'paragraph'}]}]}).run())}
      {button('切换双栏比例',<span className="ratio-label">1:1</span>,()=>{if(tb.inColumns)editor.chain().focus().updateAttributes('columns',{ratio:tb.columnsRatio==='1:1'?'3:2':'1:1'}).run();else showError('请先把光标放入双栏');})}
      {button('插入图片',<ImagePlus size={16}/>,()=>void insertMedia('image'))}
      {button('插入视频',<Film size={16}/>,()=>void insertMedia('video'))}
      {button('添加链接',<Link size={15}/>,()=>{const href=window.prompt('输入链接地址（https://）','https://');if(href&&/^https?:\/\//i.test(href))editor.chain().focus().setLink({href}).run();})}
      {!fullPage&&button('全页编辑卡片',<Maximize size={16}/>,()=>openMarkdownCard(id))}
      {button('完成编辑',<Check size={16}/>,finishEditing)}
    </Tools>
    {fullPage&&headerSlot?<div className="markdown-editor-scroll">{headerSlot}<EditorContent editor={editor}/></div>:<EditorContent editor={editor}/>}
    {!fullPage&&<div className="editor-hint">支持 Typora 语法：[] 待办 · ==高亮== · &gt; [!NOTE] 提示块 · $$ 回车公式 · ```mermaid 图表 · ```widget 交互组件 · |a|b| 建表 · Esc 完成</div>}
  </div>;
}
