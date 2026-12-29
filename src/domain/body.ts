import type { RichNode } from './types';
const allowed=new Set(['doc','paragraph','text','heading','bulletList','orderedList','listItem','taskList','taskItem','callout','blockquote','codeBlock','hardBreak','horizontalRule','columns','column','mathBlock','mathInline','assetImage','video','table','tableRow','tableCell','tableHeader']);
const commentColors=new Set(['red','orange','yellow','green','cyan','blue','purple']);

export function normalizeInlineMarks(
  marks?: { type: string; attrs?: Record<string, unknown> }[]
): { type: string; attrs?: Record<string, unknown> }[] | undefined {
  if (!marks?.length) return undefined;
  const byType = new Map<string, { type: string; attrs?: Record<string, unknown> }>();
  for (const mark of marks) {
    if (!mark?.type) continue;
    if (mark.type === 'subscript') byType.delete('superscript');
    else if (mark.type === 'superscript') byType.delete('subscript');
    if (!byType.has(mark.type)) {
      byType.set(mark.type, mark);
    }
  }
  return byType.size ? [...byType.values()] : undefined;
}

export function validateBody(root:RichNode) {
  let blocks=0,characters=0;
  const walk=(node:RichNode,depth:number,insideColumns:boolean)=>{
    if(depth>24||!allowed.has(node.type))throw new Error('正文结构无效或层级过深');
    if(node.type!=='text')blocks++;
    characters+=(node.text??'').length+String(node.attrs?.latex??'').length;
    if(blocks>500||characters>200000)throw new Error('正文超过 500 个块或 200000 字符，请拆分卡片');
    if(node.marks?.length){
      for(const mark of node.marks){
        if(mark.type==='comment'){
          const text=mark.attrs?.text,color=mark.attrs?.color,id=mark.attrs?.id;
          if(typeof text!=='string'||!text.trim()||text.length>10000)throw new Error('批注内容无效或超过 10000 字符');
          if(color!==undefined&&color!==null&&(typeof color!=='string'||!commentColors.has(color)))throw new Error('批注颜色无效');
          if(id!==undefined&&id!==null&&(typeof id!=='string'||!id||id.length>64))throw new Error('批注标识无效');
        }
      }
    }
    if(node.type==='taskList'&&(!node.content?.length||node.content.some(n=>n.type!=='taskItem')))throw new Error('待办列表项结构无效');
    if(node.type==='taskItem'&&node.attrs?.checked!==undefined&&typeof node.attrs.checked!=='boolean')throw new Error('待办勾选状态无效');
    if(node.type==='callout'){
      if(!['note','tip','important','warning','caution'].includes(String(node.attrs?.kind)))throw new Error('提示块类型无效');
      if(!node.content?.length)throw new Error('提示块内容无效');
    }
    if(node.type==='columns') {
      if(insideColumns)throw new Error('双栏不支持嵌套');
      if(node.content?.length!==2||node.content.some(n=>n.type!=='column'))throw new Error('双栏必须包含两栏');
      if(!['1:1','3:2'].includes(String(node.attrs?.ratio)))throw new Error('双栏比例无效');
    }
    if(node.type==='table'){
      if(!node.content?.length||node.content.some(row=>row.type!=='tableRow'))throw new Error('表格行结构无效');
      if(node.attrs?.flat!==undefined&&node.attrs?.flat!==null&&typeof node.attrs.flat!=='boolean')throw new Error('表格扁平化属性无效');
    }
    if(node.type==='tableRow'&&(!node.content?.length||node.content.some(cell=>!['tableCell','tableHeader'].includes(cell.type))))throw new Error('表格单元格结构无效');
    if(node.type==='tableCell'||node.type==='tableHeader'){
      for(const attr of ['rowspan','colspan']){const value=node.attrs?.[attr]??1;if(!Number.isInteger(value)||Number(value)<1||Number(value)>100)throw new Error('表格合并范围无效');}
      if(!node.content?.length||node.content.some(child=>['text','tableRow','tableCell','tableHeader'].includes(child.type)))throw new Error('表格单元格内容无效');
    }
    for(const child of node.content??[])walk(child,depth+1,insideColumns||node.type==='columns');
  };
  if(root.type!=='doc')throw new Error('正文根节点无效');
  walk(root,0,false);
}
