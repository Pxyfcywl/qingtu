import type {RichNode} from './types';
export function orderedStart(value:unknown):number{
  return typeof value==='number'&&Number.isSafeInteger(value)?value:1;
}
export function widestOrderedNumber(start:number,count:number):number{
  if(count<=1)return start;
  const end=start+count-1;
  return String(end).length>=String(start).length?end:start;
}
export function orderedListLabelPad(label:string):string{
  let widthEm=0.46;
  for(let i=0;i<label.length;i++){
    const ch=label.charCodeAt(i);
    if(ch===46)widthEm+=0.26;
    else if(ch===45)widthEm+=0.36;
    else widthEm+=0.58;
  }
  const clamped=Math.max(1.48,Math.round(widthEm*100)/100);
  return `${clamped}em`;
}
const LEAF_OR_TEXTBLOCK_TYPES=new Set([
  'paragraph',
  'heading',
  'codeBlock',
  'text',
  'mathBlock',
  'mathInline',
  'assetImage',
  'video',
  'horizontalRule',
  'hardBreak',
]);

export interface OrderedListMeta{
  labels:Record<string,string>;
  pads:Record<string,string>;
}

export function orderedListMeta(body:RichNode):OrderedListMeta{
  const labels:Record<string,string>={};
  const pads:Record<string,string>={};
  const walk=(node:RichNode,key:string,parents:number[])=>{
    if(LEAF_OR_TEXTBLOCK_TYPES.has(node.type))return;
    if(node.type==='orderedList'){
      const start=orderedStart(node.attrs?.start);
      const count=node.content?.length??0;
      const widest=widestOrderedNumber(start,count);
      node.content?.forEach((item,index)=>{
        const numbers=[...parents,start+index],path=key+'.'+index;
        if(item.type==='listItem'){
          const suffix=numbers.length===1?'.':'';
          const label=numbers.join('.')+suffix;
          const widestLabel=[...parents,widest].join('.')+suffix;
          labels[path]=label;
          pads[path]=orderedListLabelPad(widestLabel.length>=label.length?widestLabel:label);
        }
        walk(item,path,numbers);
      });
    }else node.content?.forEach((child,index)=>{
      if(!LEAF_OR_TEXTBLOCK_TYPES.has(child.type))walk(child,key+'.'+index,parents);
    });
  };
  walk(body,'root',[]);
  return {labels,pads};
}

// Presentation only: keep list nesting and start values in the saved document,
// and derive labels again after indentation, undo or reopening.
export function orderedListNumbers(body:RichNode):Record<string,string>{
  return orderedListMeta(body).labels;
}
