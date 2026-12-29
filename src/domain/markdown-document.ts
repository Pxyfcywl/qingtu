import {Marked,type Token,type Tokens} from 'marked';
import type {RichNode} from './types';
import {normalizeInlineMarks,validateBody} from './body';
import {normalizeCalloutKind} from './callout';
import {createCommentId,findCommentMarkdownStart,formatCommentMarkdownToken,normalizeCommentColor,scanCommentMarkdownToken} from './comment';

type ExtendedToken=Token&{node?:RichNode;columns?:Token[][];ratio?:string;markType?:string;markAttrs?:Record<string,unknown>;tokens?:Token[]};
const plain=(value:string):RichNode[]=>value?[{type:'text',text:value}]:[];
const empty=():RichNode=>({type:'paragraph'});
function attachInlineMark(node:RichNode,mark:{type:string;attrs?:Record<string,unknown>}):RichNode{
  if(node.type!=='text')return node;
  const marks=normalizeInlineMarks([...(node.marks??[]),mark]);
  return {...node,...(marks?{marks}:{})};
}
function inlines(tokens:Token[]):RichNode[]{
  return tokens.flatMap(token=>{
    const ext=token as ExtendedToken;
    if(ext.node)return [ext.node];
    if(ext.markType&&ext.tokens){
      const mark={type:ext.markType,...(ext.markAttrs?{attrs:ext.markAttrs}:{})};
      return inlines(ext.tokens).map(node=>attachInlineMark(node,mark));
    }
    switch(token.type){
      case 'strong':case 'em':case 'del':case 'link':{
        const t=token as Tokens.Strong|Tokens.Link,link=token as Tokens.Link;
        const mark={type:({strong:'bold',em:'italic',del:'strike',link:'link'} as Record<string,string>)[token.type],...(token.type==='link'?{attrs:{href:link.href,...(link.title?{title:link.title}:{})}}:{})};
        return inlines(t.tokens).map(node=>attachInlineMark(node,mark));
      }
      case 'codespan':return [{type:'text',text:(token as Tokens.Codespan).text,marks:[{type:'code'}]}];
      case 'br':return [{type:'hardBreak'}];
      case 'image':return plain(token.raw);
      default:return plain('text' in token?String(token.text):token.raw);
    }
  });
}
function convertListItems(t:Tokens.List):RichNode[]{
  if(t.ordered){
    return [{type:'orderedList',attrs:{start:t.start||1},content:t.items.map(item=>{
      const filtered=item.tokens.filter(tk=>tk.type!=='checkbox');
      const content=blocks(filtered);
      return {type:'listItem',content:content.length?content:[empty()]};
    })}];
  }
  const groups:{task:boolean;items:Tokens.ListItem[]}[]=[];
  for(const item of t.items){
    const isTask=Boolean(item.task);
    const last=groups.at(-1);
    if(last&&last.task===isTask)last.items.push(item);
    else groups.push({task:isTask,items:[item]});
  }
  return groups.map(group=>{
    if(group.task){
      return {type:'taskList',content:group.items.map(item=>{
        const filtered=item.tokens.filter(tk=>tk.type!=='checkbox');
        const content=blocks(filtered);
        return {type:'taskItem',attrs:{checked:Boolean(item.checked)},content:content.length?content:[empty()]};
      })};
    }
    return {type:'bulletList',content:group.items.map(item=>{
      const content=blocks(item.tokens);
      return {type:'listItem',content:content.length?content:[empty()]};
    })};
  });
}
function blocks(tokens:Token[]):RichNode[]{
  return tokens.flatMap((token):RichNode[]=>{
    if((token as ExtendedToken).columns)return [{type:'columns',attrs:{ratio:(token as ExtendedToken).ratio},content:(token as ExtendedToken).columns!.map(tokens=>{const content=blocks(tokens);return {type:'column',content:content.length?content:[empty()]};})}];
    if((token as ExtendedToken).node)return [(token as ExtendedToken).node!];
    switch(token.type){
      case 'space':return [];
      case 'code':{
        const t=token as Tokens.Code;
        if(t.lang==='qingtu-node-json'){
          let node:RichNode;try{node=JSON.parse(t.text);}catch{throw Error('保留内容块的 JSON 尚未完整，请补全后再保存');}
          if(!node||typeof node!=='object'||node.type==='doc'||node.type==='text')throw Error('保留内容块无效');
          return [node];
        }
        return [{type:'codeBlock',attrs:{language:t.lang?.split(/\s/)[0]??null},content:plain(t.text)}];
      }
      case 'heading':{const t=token as Tokens.Heading;return [{type:'heading',attrs:{level:t.depth},content:inlines(t.tokens)}];}
      case 'paragraph':case 'text':{const t=token as Tokens.Paragraph;return [{type:'paragraph',content:t.tokens?inlines(t.tokens):plain(t.text)}];}
      case 'blockquote':{
        const bq=token as Tokens.Blockquote;
        const unquoted=bq.raw.split('\n').map(line=>line.replace(/^ {0,3}> ?/,'')).join('\n').trim();
        const header=/^\[!([a-zA-Z]+)\](?:[ \t]+([^\n]+))?(?:\n|$)/.exec(unquoted);
        const kind=header?normalizeCalloutKind(header[1]):null;
        if(header&&kind){
          const customTitle=header[2]?.trim()||null;
          const rest=unquoted.slice(header[0].length).trim();
          const inner=rest?blocks(parser.lexer(rest)):[];
          return [{type:'callout',attrs:{kind,...(customTitle?{title:customTitle}:{})},content:inner.length?inner:[empty()]}];
        }
        const inner=blocks(bq.tokens);
        return [{type:'blockquote',content:inner.length?inner:[empty()]}];
      }
      case 'list':return convertListItems(token as Tokens.List);
      case 'hr':return [{type:'horizontalRule'}];
      case 'table':{
        const t=token as Tokens.Table&{flat?:boolean};
        const buildRow=(cells:Tokens.TableCell[],header:boolean):RichNode=>({type:'tableRow',content:cells.map((cell,index)=>({type:header?'tableHeader':'tableCell',attrs:{colspan:1,rowspan:1,colwidth:null,align:t.align[index]??null},content:[{type:'paragraph',content:inlines(cell.tokens)}]}))});
        return [{type:'table',...(t.flat?{attrs:{flat:true}}:{}),content:[buildRow(t.header,true),...t.rows.map(cells=>buildRow(cells,false))]}];
      }
      default:return [{type:'paragraph',content:plain(token.raw)}];
    }
  });
}
const parser=new Marked({gfm:true,extensions:[
  {name:'qingtuFlatTable',level:'block',start:source=>source.indexOf(':::table flat'),tokenizer(source){
    const match=/^:::table flat\n([\s\S]*?)\n:::(?:\n|$)/.exec(source);
    if(!match)return;
    const inner=this.lexer.blockTokens(match[1].trim()).filter(tk=>tk.type!=='space');
    if(inner.length!==1||inner[0].type!=='table')return;
    const tableNode=blocks([{...(inner[0] as Tokens.Table),flat:true} as Token])[0];
    return {type:'qingtuFlatTable',raw:match[0],node:tableNode};
  }},
  {name:'qingtuColumns',level:'block',start:source=>source.indexOf(':::columns'),tokenizer(source){
    if(!source.startsWith(':::columns'))return;
    const header=/^:::columns (1:1|3:2)\n/.exec(source);
    if(!header)throw Error('双栏开头应为 :::columns 1:1 或 :::columns 3:2');
    const lines=source.slice(header[0].length).split('\n'),parts:string[][]=[];let fence='',length=header[0].length;
    for(const line of lines){
      length+=line.length+1;
      const marker=/^ {0,3}(`{3,}|~{3,})/.exec(line)?.[1];
      if(marker){if(!fence)fence=marker;else if(marker[0]===fence[0]&&marker.length>=fence.length)fence='';}
      if(!fence&&line===':::'){
        if(parts.length!==2)throw Error('双栏需要两个 :::column 段落');
        const columns=parts.map(part=>this.lexer.blockTokens(part.join('\n')));
        return {type:'qingtuColumns',raw:source.slice(0,Math.min(length,source.length)),ratio:header[1],columns};
      }
      if(!fence&&line===':::column'){parts.push([]);continue;}
      if(!fence&&line.startsWith(':::columns'))throw Error('双栏不支持嵌套');
      if(parts.length)parts[parts.length-1].push(line);else if(line.trim())throw Error('双栏内请先写 :::column');
    }
    throw Error('双栏尚未结束，请在末尾补上单独一行 :::');
  }},
  {name:'qingtuMathBlock',level:'block',start:source=>source.indexOf('$$'),tokenizer(source){
    const match=/^\$\$\n([\s\S]*?)\n\$\$(?:\n|$)/.exec(source)||/^\$\$([^\n$]+?)\$\$(?:\n|$)/.exec(source);
    if(match)return {type:'qingtuMathBlock',raw:match[0],node:{type:'mathBlock',attrs:{latex:match[1].trim()===match[1]?match[1]:match[1]}}};
  }},
  {name:'qingtuMathInline',level:'inline',start:source=>source.indexOf('$'),tokenizer(source){
    const match=/^\$([^$\n]+)\$/.exec(source);
    if(match)return {type:'qingtuMathInline',raw:match[0],node:{type:'mathInline',attrs:{latex:match[1]}}};
  }},
  {name:'qingtuComment',level:'inline',start:source=>findCommentMarkdownStart(source),tokenizer(source){
    const hit=scanCommentMarkdownToken(source);
    if(!hit)return;
    return {type:'qingtuComment',raw:hit.raw,markType:'comment',markAttrs:{id:createCommentId(),text:hit.text,color:hit.color},tokens:this.lexer.inlineTokens(hit.anchored)};
  }},
  {name:'qingtuHighlight',level:'inline',start:source=>source.indexOf('=='),tokenizer(source){
    const match=/^==(?=\S)([^=\n]*?\S)==/.exec(source)||/^==([^=\s\n])==/.exec(source);
    if(match)return {type:'qingtuHighlight',raw:match[0],markType:'highlight',tokens:this.lexer.inlineTokens(match[1])};
  }},
  {name:'qingtuUnderline',level:'inline',start:source=>source.indexOf('<u>'),tokenizer(source){
    const match=/^<u>([^\n]+?)<\/u>/.exec(source);
    if(match)return {type:'qingtuUnderline',raw:match[0],markType:'underline',tokens:this.lexer.inlineTokens(match[1])};
  }},
  {name:'qingtuSubscript',level:'inline',start:source=>{const i=source.search(/(?<!~)~(?!~)/);return i<0?undefined:i;},tokenizer(source){
    if(source.startsWith('~~'))return;
    const match=/^~([^~\s\n]+)~(?!~)/.exec(source);
    if(match)return {type:'qingtuSubscript',raw:match[0],markType:'subscript',tokens:this.lexer.inlineTokens(match[1])};
  }},
  {name:'qingtuSuperscript',level:'inline',start:source=>source.indexOf('^'),tokenizer(source){
    const match=/^\^([^^\s\n]+)\^(?!\^)/.exec(source);
    if(match)return {type:'qingtuSuperscript',raw:match[0],markType:'superscript',tokens:this.lexer.inlineTokens(match[1])};
  }},
]});
export function parseMarkdownDocument(source:string):RichNode{
  if(source.length>50_000_000)throw Error('正文超过 50 MB 上限，请拆分为多个节点');
  const content=blocks(parser.lexer(source.replace(/\r\n?/g,'\n'))),body={type:'doc',content:content.length?content:[empty()]};
  validateBody(body);return body;
}

const escape=(text:string)=>text.replace(/([\\`*_[\]<>~$^#!|])/g,'\\$1').replace(/==/g,'\\=\\=').replace(/^(\s*\d+)([.)]) /gm,'$1\\$2 ').replace(/^(\s*)([-+>]) /gm,'$1\\$2 ').replace(/^(:{3})/gm,'\\$1');
const ticks=(text:string,min=1)=>'`'.repeat(Math.max(min,...Array.from(text.matchAll(/`+/g),match=>match[0].length+1)));
function preserved(node:RichNode){const value=JSON.stringify(node,null,2),fence=ticks(value,3);return `${fence}qingtu-node-json\n${value}\n${fence}`;}
function inline(node:RichNode):string{
  if(node.type==='hardBreak')return '  \n';
  if(node.type==='mathInline')return `$${node.attrs?.latex??''}$`;
  const marks=node.marks??[];
  const hasCode=marks.some(mark=>mark.type==='code');
  const text=node.text??'';
  let value=hasCode?(()=>{const fence=ticks(text);return fence+(/^`|`$|^ .* $/.test(text)?' '+text+' ':text)+fence;})():escape(text);
  for(const mark of [...marks.filter(m=>m.type!=='code')].reverse()){
    if(mark.type==='bold')value=`**${value}**`;
    else if(mark.type==='italic')value=`*${value}*`;
    else if(mark.type==='strike')value=`~~${value}~~`;
    else if(mark.type==='highlight')value=`==${value}==`;
    else if(mark.type==='underline')value=`<u>${value}</u>`;
    else if(mark.type==='subscript')value=`~${value}~`;
    else if(mark.type==='superscript')value=`^${value}^`;
    else if(mark.type==='link')value=`[${value}](<${String(mark.attrs?.href??'').replace(/>/g,'%3E')}>)`;
  }
  return value;
}
function commentIdentity(mark?:{type:string;attrs?:Record<string,unknown>}):string|null{
  if(!mark||mark.type!=='comment')return null;
  const id=mark.attrs?.id?String(mark.attrs.id):'';
  const text=String(mark.attrs?.text??'');
  const color=normalizeCommentColor(mark.attrs?.color,text);
  return id?`id:${id}:${color}:${text}`:`payload:${color}:${text}`;
}
function inlineWithoutComment(node:RichNode):string{
  if(!node.marks?.some(mark=>mark.type==='comment'))return inline(node);
  const remaining=node.marks.filter(mark=>mark.type!=='comment');
  return inline({...node,marks:remaining.length?remaining:undefined});
}
function children(node:RichNode):string{
  const items=node.content??[];
  let out='',i=0;
  while(i<items.length){
    const cm=items[i].marks?.find(mark=>mark.type==='comment');
    const key=commentIdentity(cm);
    if(!cm||!key){out+=inline(items[i]);i++;continue;}
    let j=i+1;
    while(j<items.length&&commentIdentity(items[j].marks?.find(mark=>mark.type==='comment'))===key)j++;
    const inner=items.slice(i,j).map(inlineWithoutComment).join('');
    const text=String(cm.attrs?.text??'');
    const color=normalizeCommentColor(cm.attrs?.color,text);
    out+=formatCommentMarkdownToken(inner,text,color);
    i=j;
  }
  return out;
}
const sequence=(nodes:RichNode[])=>nodes.map(serializeSafely).join('\n\n');
const allowedInlineMarks=new Set(['bold','italic','strike','code','link','highlight','underline','subscript','superscript','comment']);
function complexInline(node:RichNode):boolean{
  if(node.type==='mathInline'&&(node.marks?.length||/\$|\n/.test(String(node.attrs?.latex))))return true;
  if(node.type==='text'&&node.marks?.some(mark=>!allowedInlineMarks.has(mark.type)||mark.type==='link'&&mark.attrs?.title))return true;
  if(node.type==='text'&&node.marks?.length){
    const nonCommentMarks=node.marks.filter(mark=>mark.type!=='comment'&&mark.type!=='code');
    if(nonCommentMarks.length&&!node.marks.some(m=>m.type==='code')&&/^\s|\s$/.test(node.text??''))return true;
  }
  return node.content?.some(complexInline)??false;
}
function serialize(node:RichNode):string{
  if(complexInline(node))return preserved(node);
  switch(node.type){
    case 'paragraph':return children(node)||preserved(node);
    case 'heading':return '#'.repeat(Math.max(1,Math.min(6,Number(node.attrs?.level??1))))+' '+children(node);
    case 'horizontalRule':return '---';
    case 'codeBlock':{const value=node.content?.map(child=>child.text??'').join('')??'',fence=ticks(value,3),lang=String(node.attrs?.language??'');return lang==='qingtu-node-json'?preserved(node):`${fence}${lang}\n${value}\n${fence}`;}
    case 'mathBlock':return String(node.attrs?.latex??'').includes('$$')?preserved(node):`$$\n${node.attrs?.latex??''}\n$$`;
    case 'blockquote':return sequence(node.content??[]).split('\n').map(line=>line?'> '+line:'>').join('\n');
    case 'callout':{
      const tag=String(node.attrs?.kind??'note').toUpperCase();
      const title=node.attrs?.title?' '+String(node.attrs.title).trim():'';
      const bodyLines=sequence(node.content??[]).split('\n').map(line=>line?'> '+line:'>');
      return [`> [!${tag}]${title}`,'>',...bodyLines].join('\n');
    }
    case 'taskList':return (node.content??[]).map(item=>{
      const marker=item.attrs?.checked?'- [x] ':'- [ ] ';
      const childrenNodes=item.content??[];
      const parts=childrenNodes.map(serializeSafely);
      let body='';
      for(let i=0;i<parts.length;i++){
        if(i>0){
          const isList=['taskList','bulletList','orderedList'].includes(childrenNodes[i].type);
          body+=isList?'\n':'\n\n';
        }
        body+=parts[i];
      }
      return marker+body.split('\n').join('\n  ');
    }).join('\n');
    case 'bulletList':case 'orderedList':return (node.content??[]).map((item,index)=>{const marker=node.type==='orderedList'?`${Number(node.attrs?.start??1)+index}. `:'- ',body=sequence(item.content??[]);return marker+body.split('\n').join('\n'+' '.repeat(marker.length));}).join('\n');
    case 'columns':return `:::columns ${node.attrs?.ratio??'1:1'}\n:::column\n${sequence(node.content?.[0].content??[])}\n:::column\n${sequence(node.content?.[1].content??[])}\n:::`;
    case 'table':{
      const rows=node.content??[],cells=rows.flatMap(row=>row.content??[]);
      if(!rows.length||rows.some(row=>row.content?.length!==rows[0].content?.length)||rows[0].content?.some(cell=>cell.type!=='tableHeader')||rows.slice(1).some(row=>row.content?.some(cell=>cell.type!=='tableCell'))||cells.some(cell=>Number(cell.attrs?.colspan??1)!==1||Number(cell.attrs?.rowspan??1)!==1||cell.attrs?.colwidth||cell.content?.length!==1||cell.content[0].type!=='paragraph'||children(cell.content[0]).includes('\n')))return preserved(node);
      const row=(value:RichNode)=>'| '+value.content!.map(cell=>children(cell.content![0])).join(' | ')+' |';
      const gfm=[row(rows[0]),'| '+rows[0].content!.map(cell=>cell.attrs?.align==='center'?':---:':cell.attrs?.align==='right'?'---:':cell.attrs?.align==='left'?':---':'---').join(' | ')+' |',...rows.slice(1).map(row)].join('\n');
      return node.attrs?.flat?`:::table flat\n${gfm}\n:::`:gfm;
    }
    default:return preserved(node);
  }
}
const defaults:Record<string,Record<string,unknown>>={heading:{level:1},orderedList:{start:1,type:null},taskItem:{checked:false},callout:{kind:'note',title:null},codeBlock:{language:null},table:{flat:false},tableCell:{colspan:1,rowspan:1,colwidth:null,align:null},tableHeader:{colspan:1,rowspan:1,colwidth:null,align:null},link:{target:'_blank',rel:'noopener noreferrer nofollow',class:null,title:null}};
function ordered(value:unknown):unknown{if(Array.isArray(value))return value.map(ordered);if(value&&typeof value==='object')return Object.fromEntries(Object.entries(value).sort(([a],[b])=>a.localeCompare(b)).map(([key,item])=>[key,ordered(item)]));return value;}
function canonicalMark(mark:{type:string;attrs?:Record<string,unknown>}):RichNode{
  if(mark.type==='comment'){
    const text=String(mark.attrs?.text??'');
    const color=normalizeCommentColor(mark.attrs?.color,text);
    return {type:'comment',attrs:{color,text}};
  }
  return canonical(mark);
}
function canonical(node:RichNode):RichNode{
  const attrs=Object.fromEntries(Object.entries(node.attrs??{}).filter(([key,value])=>JSON.stringify(value)!==JSON.stringify(defaults[node.type]?.[key])));
  const content:RichNode[]=[];
  for(const child of node.content??[]){const next=canonical(child),previous=content.at(-1);if(next.type==='text'&&previous?.type==='text'&&JSON.stringify(next.marks)===JSON.stringify(previous.marks))previous.text=(previous.text??'')+(next.text??'');else content.push(next);}
  return {type:node.type,...(node.text!==undefined?{text:node.text}:{}),...(Object.keys(attrs).length?{attrs:ordered(attrs) as Record<string,unknown>}:{}),...(node.marks?.length?{marks:node.marks.map(canonicalMark).sort((a,b)=>a.type.localeCompare(b.type))}:{}),...(content.length?{content}:{})};
}
const serializedBlockCache=new WeakMap<RichNode,{source:string;attrs:RichNode['attrs'];content:RichNode['content'];marks:RichNode['marks'];text:RichNode['text'];result:string}>();
function serializeSafely(node:RichNode):string{
  const source=serialize(node);
  const cached=serializedBlockCache.get(node);
  if(
    cached&&
    cached.source===source&&
    cached.attrs===node.attrs&&
    cached.content===node.content&&
    cached.marks===node.marks&&
    cached.text===node.text
  ){
    return cached.result;
  }
  let result:string;
  try{
    const parsed=parseMarkdownDocument(source);
    result=parsed.content?.length===1&&JSON.stringify(canonical(node))===JSON.stringify(canonical(parsed.content[0]))?source:preserved(node);
  }catch{
    result=preserved(node);
  }
  serializedBlockCache.set(node,{source,attrs:node.attrs,content:node.content,marks:node.marks,text:node.text,result});
  return result;
}
export function serializeMarkdownDocument(body:RichNode):string{validateBody(body);if(body.content?.length===1&&body.content[0].type==='paragraph'&&!body.content[0].content?.length)return '';return sequence(body.content??[]);}
