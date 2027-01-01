import {Extension,type Editor} from '@tiptap/core';
import type {Node,ResolvedPos} from '@tiptap/pm/model';
import {Plugin,PluginKey} from '@tiptap/pm/state';
import {Decoration,DecorationSet} from '@tiptap/pm/view';

const key=new PluginKey<DecorationSet>('taskItems');
function itemDepth(position:ResolvedPos):number {
  for(let depth=position.depth;depth>0;depth--){
    if(position.node(depth).type.name==='listItem')return depth;
  }
  return 0;
}

export function setEditorTask(editor:Editor,checked?:boolean,removePrefix=0):boolean {
  const {selection}=editor.state;
  if(!selection.$from.sameParent(selection.$to)||!selection.$from.parent.isTextblock||selection.$from.parent.type.spec.code)return false;
  const depth=itemDepth(selection.$from);
  if(!depth&&!editor.can().toggleBulletList())return false;
  const chain=editor.chain();
  if(removePrefix)chain.deleteRange({from:selection.from-removePrefix,to:selection.from});
  if(!depth)chain.toggleBulletList();
  return chain.command(({tr})=>{
    const {$from}=tr.selection;
    const depth=itemDepth($from);
    if(!depth)return false;
    const attrs=$from.node(depth).attrs;
    tr.setNodeMarkup($from.before(depth),undefined,{...attrs,checked:checked??(typeof attrs.checked==='boolean'?null:false)});
    return true;
  }).focus().run();
}

export function handleTaskShortcut(editor:Editor,event:KeyboardEvent):boolean {
  if(event.isComposing||editor.view.composing||event.shiftKey||event.ctrlKey||event.metaKey||event.altKey)return false;
  if(event.key!=='Enter'&&event.key!==' ')return false;
  const {empty,$from}=editor.state.selection;
  const isListParagraph=$from.depth>1&&$from.node(-1).type.name==='listItem'&&$from.index(-1)===0;
  if(empty&&$from.parent.type.name==='paragraph'&&$from.parentOffset===$from.parent.content.size){
    const value=$from.parent.textContent;
    if(value==='/todo')return setEditorTask(editor,false,value.length);
    if(isListParagraph&&/^\[[ xX]\]$/.test(value))return setEditorTask(editor,/[xX]/.test(value),value.length);
  }
  return event.key==='Enter'&&isListParagraph&&typeof $from.node(-1).attrs.checked==='boolean'
    &&editor.commands.splitListItem('listItem',{checked:false});
}

function taskWidgets(doc:Node):DecorationSet {
  const widgets:Decoration[]=[];
  doc.descendants((node,pos)=>{
    if(node.type.name!=='listItem'||typeof node.attrs.checked!=='boolean')return;
    const checked=node.attrs.checked;
    const label=node.firstChild?.textContent||'空白待办';
    widgets.push(Decoration.widget(pos+1,(view,getPos)=>{
      const checkbox=document.createElement('input');
      checkbox.type='checkbox';
      checkbox.className='task-checkbox nodrag';
      checkbox.checked=checked;
      checkbox.setAttribute('aria-label',label);
      checkbox.onmousedown=event=>event.preventDefault();
      checkbox.onchange=()=>{
        const position=getPos();
        if(position===undefined)return;
        const item=view.state.doc.resolve(position);
        if(item.parent.type.name!=='listItem')return;
        view.dispatch(view.state.tr.setNodeMarkup(item.before(),undefined,{...item.parent.attrs,checked:checkbox.checked}));
        const saved=view.state.doc.nodeAt(item.before())?.attrs.checked;
        checkbox.checked=saved===true;
      };
      return checkbox;
    },{side:-1,stopEvent:()=>true,ignoreSelection:true}));
  });
  return DecorationSet.create(doc,widgets);
}

export const TaskItems=Extension.create({
  name:'taskItems',
  addGlobalAttributes(){
    return [{types:['listItem'],attributes:{checked:{
      default:null,
      parseHTML:element=>{
        const value=element.getAttribute('data-task-checked');
        return value==='true'?true:value==='false'?false:null;
      },
      renderHTML:attrs=>typeof attrs.checked==='boolean'?{'data-task-checked':String(attrs.checked)}:{},
    }}}];
  },
  addProseMirrorPlugins(){
    return [new Plugin({key,state:{
      init:(_config,state)=>taskWidgets(state.doc),
      apply:(transaction,current)=>transaction.docChanged?taskWidgets(transaction.doc):current,
    },props:{decorations:state=>key.getState(state)}})];
  },
});
