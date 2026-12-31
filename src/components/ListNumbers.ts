import {Extension} from '@tiptap/core';
import type {Node as PMNode} from '@tiptap/pm/model';
import {Plugin,PluginKey,type Transaction} from '@tiptap/pm/state';
import {ReplaceStep} from '@tiptap/pm/transform';
import {Decoration,DecorationSet} from '@tiptap/pm/view';
import {orderedListLabelPad,orderedStart,widestOrderedNumber} from '../domain/list-numbers';

const key=new PluginKey<DecorationSet>('hierarchicalListNumbers');

// Walk ProseMirror container blocks directly without calling doc.toJSON(),
// skipping all textblocks (paragraphs, headings, 50KB+ codeBlocks) and atoms.
export function buildListNumberDecorations(doc:PMNode):DecorationSet{
  const items:Decoration[]=[];
  const walk=(node:PMNode,pos:number,parents:number[])=>{
    if(node.isTextblock||node.isAtom)return;
    if(node.type.name==='orderedList'){
      const start=orderedStart(node.attrs?.start);
      const widest=widestOrderedNumber(start,node.childCount);
      node.forEach((child,offset,index)=>{
        const childPos=pos+1+offset;
        const numbers=[...parents,start+index];
        if(child.type.name==='listItem'){
          const suffix=numbers.length===1?'.':'';
          const label=numbers.join('.')+suffix;
          const widestLabel=[...parents,widest].join('.')+suffix;
          const pad=orderedListLabelPad(widestLabel.length>=label.length?widestLabel:label);
          items.push(Decoration.node(childPos,childPos+child.nodeSize,{'data-list-number':label,style:`--li-pad:${pad}`}));
        }
        walk(child,childPos,numbers);
      });
      return;
    }
    node.forEach((child,offset)=>{
      if(!child.isTextblock&&!child.isAtom){
        walk(child,pos+1+offset,parents);
      }
    });
  };
  walk(doc,-1,[]);
  return items.length?DecorationSet.create(doc,items):DecorationSet.empty;
}

// Fast-path for normal typing inside a single paragraph, heading, or codeBlock:
// inline edits inside one textblock can never add, remove, or reorder list items.
export function isSingleTextblockInlineEdit(tr:Transaction):boolean{
  if(!tr.docChanged||tr.steps.length!==1)return false;
  const step=tr.steps[0];
  if(!(step instanceof ReplaceStep))return false;
  const {slice,from,to}=step;
  if(slice.openStart>0||slice.openEnd>0)return false;
  for(let i=0;i<slice.content.childCount;i++){
    if(!slice.content.child(i).isInline)return false;
  }
  const beforeDoc=tr.docs[0];
  if(!beforeDoc||from<0||to>beforeDoc.content.size)return false;
  const $from=beforeDoc.resolve(from),$to=beforeDoc.resolve(to);
  return $from.sameParent($to)&&$from.parent.isTextblock;
}

export const ListNumbers=Extension.create({name:'hierarchicalListNumbers',
  addProseMirrorPlugins(){return [new Plugin({
    key,
    state:{
      init:(_config,state)=>buildListNumberDecorations(state.doc),
      apply:(transaction,current)=>{
        if(!transaction.docChanged)return current;
        if(isSingleTextblockInlineEdit(transaction)){
          return current===DecorationSet.empty?DecorationSet.empty:current.map(transaction.mapping,transaction.doc);
        }
        return buildListNumberDecorations(transaction.doc);
      },
    },
    props:{decorations:state=>key.getState(state)},
  })];},
});
