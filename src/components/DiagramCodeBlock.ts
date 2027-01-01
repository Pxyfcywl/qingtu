import CodeBlockLowlight from '@tiptap/extension-code-block-lowlight';
import type {Node as ProseMirrorNode} from '@tiptap/pm/model';
import {NodeSelection,Plugin,PluginKey,TextSelection} from '@tiptap/pm/state';
import {Decoration,DecorationSet} from '@tiptap/pm/view';
import {attachDiagram,openDiagram} from './diagram-runtime';
import {copyCode,isMermaid} from './code-controls';
import '../styles-diagrams.css';

const sourceVisibility=new PluginKey<DecorationSet>('codeSourceVisibility');
type SourceChange={position:number;open:boolean};

function isSourceOpen(node:ProseMirrorNode,override?:boolean) {
  return override??(!isMermaid(node.attrs.language)||node.content.size===0);
}

function button(label:string,action:()=>void) {
  const element=document.createElement('button');
  element.type='button';
  element.textContent=label;
  element.onclick=event=>{event.stopPropagation();action();};
  return element;
}

let sourceSequence=0;

export const DiagramCodeBlock=CodeBlockLowlight.extend({
  addProseMirrorPlugins(){
    return [...(this.parent?.()??[]),new Plugin<DecorationSet>({
      key:sourceVisibility,
      props:{decorations:state=>sourceVisibility.getState(state)},
      state:{
        init:()=>DecorationSet.empty,
        apply(transaction,decorations){
          const mapped=decorations.map(transaction.mapping,transaction.doc);
          const change=transaction.getMeta(sourceVisibility) as SourceChange|undefined;
          if(!change)return mapped;
          const node=transaction.doc.nodeAt(change.position);
          if(node?.type.name!=='codeBlock')return mapped;
          const end=change.position+node.nodeSize;
          const previous=mapped.find(change.position,end).filter(decoration=>decoration.from===change.position&&decoration.to===end);
          return mapped.remove(previous).add(transaction.doc,[Decoration.node(change.position,end,{}, {open:change.open})]);
        },
      },
      appendTransaction(_transactions,_oldState,state){
        const {$from,$to}=state.selection;
        if(!(state.selection instanceof TextSelection)||!$from.sameParent($to)||$from.parent.type.name!=='codeBlock')return null;
        const node=$from.parent,position=$from.before(),end=position+node.nodeSize;
        const override=sourceVisibility.getState(state)?.find(position,end).find(decoration=>decoration.from===position&&decoration.to===end);
        if(!isSourceOpen(node,override?.spec.open))return state.tr.setSelection(NodeSelection.create(state.doc,position));
        // A new empty Mermaid block needs a caret for its first line. Keep that
        // source visible while typing, then let the user close it like any other.
        if(!override&&isMermaid(node.attrs.language)&&node.content.size===0){
          return state.tr.setMeta(sourceVisibility,{position,open:true} satisfies SourceChange);
        }
        return null;
      },
    })];
  },
  addNodeView(){return ({node,decorations,getPos,view})=>{
    let current=node,sourceOpen=isSourceOpen(node,decorations.find(decoration=>typeof decoration.spec.open==='boolean')?.spec.open);
    let diagram:ReturnType<typeof attachDiagram>|undefined,timer:ReturnType<typeof setTimeout>|undefined,close:(()=>void)|undefined;
    let diagramSource:string|undefined;
    const dom=document.createElement('div');dom.className='editor-code-block';
    const frame=document.createElement('div');frame.className='code-block-frame';
    const pre=document.createElement('pre'),code=document.createElement('code');
    pre.id='editor-code-source-'+ ++sourceSequence;
    pre.append(code);
    const toggle=()=>{
      const position=getPos();
      if(position===undefined)return;
      const open=!sourceOpen;
      const transaction=view.state.tr.setMeta(sourceVisibility,{position,open} satisfies SourceChange);
      if(open)transaction.setSelection(TextSelection.create(transaction.doc,position+1));
      view.dispatch(transaction);
      if(open)view.focus();
    };
    const copy=()=>void copyCode(current.textContent);
    const plainTools=document.createElement('div');plainTools.className='code-block-tools';plainTools.contentEditable='false';
    const languageLabel=document.createElement('span');
    const plainToggle=button('收起代码',toggle);
    plainTools.append(languageLabel,button('复制代码',copy),plainToggle);
    frame.append(plainTools,pre);

    const preview=document.createElement('section');preview.className='diagram-block diagram-editor-preview';preview.contentEditable='false';
    const tools=document.createElement('div');tools.className='diagram-tools';
    const label=document.createElement('span');label.textContent='Mermaid 实时预览';
    const diagramCopy=button('复制代码',copy);
    const diagramToggle=button('显示代码',toggle);
    const zoom=button('放大图表',()=>{close?.();close=openDiagram(current.textContent);});
    tools.append(label,diagramCopy,diagramToggle,zoom);
    for(const controls of [plainTools,tools])controls.addEventListener('dblclick',event=>event.stopPropagation());
    for(const control of [plainToggle,diagramToggle])control.setAttribute('aria-controls',pre.id);
    const surface=document.createElement('div');surface.className='diagram-surface';
    preview.append(tools,surface);
    dom.append(preview,frame);

    const refresh=()=>{
      const language=String(current.attrs.language??'');pre.dataset.language=language;code.className=language?'language-'+language:'';
      const active=isMermaid(language);preview.hidden=!active;plainTools.hidden=active;dom.classList.toggle('has-diagram',active);
      languageLabel.textContent=language||'代码块';
      pre.hidden=!sourceOpen;
      plainToggle.textContent=sourceOpen?'收起代码':'展开代码';
      diagramToggle.textContent=sourceOpen?'关闭代码':'显示代码';
      diagramCopy.hidden=!sourceOpen;
      for(const control of [plainToggle,diagramToggle])control.setAttribute('aria-expanded',String(sourceOpen));
      if(!active){
        if(timer)clearTimeout(timer);
        diagram?.destroy();diagram=undefined;diagramSource=undefined;surface.replaceChildren();
      }else if(current.textContent!==diagramSource){
        const source=current.textContent;
        diagramSource=source;
        if(timer)clearTimeout(timer);
        if(!diagram)diagram=attachDiagram(surface,source);
        else timer=setTimeout(()=>diagram?.update(source),150);
      }
    };
    refresh();
    return {dom,contentDOM:code,
      update(next,nextDecorations){
        if(next.type!==current.type)return false;
        current=next;sourceOpen=isSourceOpen(next,nextDecorations.find(decoration=>typeof decoration.spec.open==='boolean')?.spec.open);refresh();return true;
      },
      stopEvent(event){const target=event.target as globalThis.Node;return preview.contains(target)||plainTools.contains(target);},
      ignoreMutation(mutation){return mutation.type!=='selection'&&!code.contains(mutation.target);},
      destroy(){if(timer)clearTimeout(timer);diagram?.destroy();close?.();},
    };
  };},
});
