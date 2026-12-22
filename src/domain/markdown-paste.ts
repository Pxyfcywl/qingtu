import {Marked,type Token,type Tokens} from 'marked';
import type {RichNode} from './types';
import {convertMathContent} from './math-text';
import {normalizeCalloutKind} from './callout';

type ExtendedInline=Token&{markType?:string;tokens?:Token[]};
const text=(value:string):RichNode[]=>value?[{type:'text',text:value}]:[];

const pasteMarked=new Marked({gfm:true,extensions:[
  {name:'pasteHighlight',level:'inline',start:s=>s.indexOf('=='),tokenizer(s){
    const m=/^==(?=\S)([^=\n]*?\S)==/.exec(s)||/^==([^=\s\n])==/.exec(s);
    if(m)return {type:'pasteHighlight',raw:m[0],markType:'highlight',tokens:this.lexer.inlineTokens(m[1])};
  }},
  {name:'pasteUnderline',level:'inline',start:s=>s.indexOf('<u>'),tokenizer(s){
    const m=/^<u>([^\n]+?)<\/u>/.exec(s);
    if(m)return {type:'pasteUnderline',raw:m[0],markType:'underline',tokens:this.lexer.inlineTokens(m[1])};
  }},
  {name:'pasteSubscript',level:'inline',start:s=>{const i=s.search(/(?<!~)~(?!~)/);return i<0?undefined:i;},tokenizer(s){
    if(s.startsWith('~~'))return;
    const m=/^~([^~\s\n]+)~(?!~)/.exec(s);
    if(m)return {type:'pasteSubscript',raw:m[0],markType:'subscript',tokens:this.lexer.inlineTokens(m[1])};
  }},
  {name:'pasteSuperscript',level:'inline',start:s=>s.indexOf('^'),tokenizer(s){
    const m=/^\^([^^\s\n]+)\^(?!\^)/.exec(s);
    if(m)return {type:'pasteSuperscript',raw:m[0],markType:'superscript',tokens:this.lexer.inlineTokens(m[1])};
  }},
]});

function inline(tokens:Token[]):RichNode[]{
  return tokens.flatMap(token=>{
    const ext=token as ExtendedInline;
    if(ext.markType&&ext.tokens){
      return inline(ext.tokens).map(node=>({...node,marks:[...(node.marks??[]),{type:ext.markType!}]}));
    }
    switch(token.type){
      case 'strong':case 'em':case 'del':case 'link':{
        const item=token as Tokens.Strong|Tokens.Link;
        const mark={type:token.type==='strong'?'bold':token.type==='em'?'italic':token.type==='del'?'strike':'link',...(token.type==='link'?{attrs:{href:(token as Tokens.Link).href}}:{})};
        return inline(item.tokens??[]).map(node=>({...node,marks:[...(node.marks??[]),mark]}));
      }
      case 'codespan':return [{type:'text',text:(token as Tokens.Codespan).text,marks:[{type:'code'}]}];
      case 'br':return [{type:'hardBreak'}];
      default:return text('text' in token?String(token.text):token.raw);
    }
  });
}
function convertList(list:Tokens.List):RichNode[]{
  if(list.ordered){
    return [{type:'orderedList',attrs:{start:list.start||1},content:list.items.map(item=>({type:'listItem',content:blocks(item.tokens.filter(t=>t.type!=='checkbox'))}))}];
  }
  const groups:{task:boolean;items:Tokens.ListItem[]}[]=[];
  for(const item of list.items){
    const isTask=Boolean(item.task);
    const last=groups.at(-1);
    if(last&&last.task===isTask)last.items.push(item);
    else groups.push({task:isTask,items:[item]});
  }
  return groups.map(group=>group.task
    ?{type:'taskList',content:group.items.map(item=>{const inner=blocks(item.tokens.filter(t=>t.type!=='checkbox'));return {type:'taskItem',attrs:{checked:Boolean(item.checked)},content:inner.length?inner:[{type:'paragraph'}]};})}
    :{type:'bulletList',content:group.items.map(item=>({type:'listItem',content:blocks(item.tokens)}))}
  );
}
function blocks(tokens:Token[]):RichNode[]{
  return tokens.flatMap((token):RichNode[]=>{
    switch(token.type){
      case 'space':return [];
      case 'code':{const code=token as Tokens.Code;return [{type:'codeBlock',attrs:{language:code.lang?.split(/\s/)[0]??null},content:text(code.text)}];}
      case 'heading':{const h=token as Tokens.Heading;return [{type:'heading',attrs:{level:h.depth},content:inline(h.tokens)}];}
      case 'paragraph':case 'text':{const p=token as Tokens.Paragraph;return [{type:'paragraph',content:p.tokens?inline(p.tokens):text(p.text)}];}
      case 'list':return convertList(token as Tokens.List);
      case 'blockquote':{
        const bq=token as Tokens.Blockquote;
        const unquoted=bq.raw.split('\n').map(line=>line.replace(/^ {0,3}> ?/,'')).join('\n').trim();
        const header=/^\[!([a-zA-Z]+)\](?:[ \t]+([^\n]+))?(?:\n|$)/.exec(unquoted);
        const kind=header?normalizeCalloutKind(header[1]):null;
        if(header&&kind){
          const customTitle=header[2]?.trim()||null;
          const rest=unquoted.slice(header[0].length).trim();
          const inner=rest?blocks(pasteMarked.lexer(rest)):[];
          return [{type:'callout',attrs:{kind,...(customTitle?{title:customTitle}:{})},content:inner.length?inner:[{type:'paragraph'}]}];
        }
        return [{type:'blockquote',content:blocks(bq.tokens)}];
      }
      case 'hr':return [{type:'horizontalRule'}];
      case 'table':{
        const table=token as Tokens.Table;
        const row=(cells:Tokens.TableCell[],header:boolean):RichNode=>({type:'tableRow',content:cells.map((cell,i)=>({type:header?'tableHeader':'tableCell',attrs:{colspan:1,rowspan:1,colwidth:null,align:table.align[i]??null},content:[{type:'paragraph',content:inline(cell.tokens)}]}))});
        return [{type:'table',content:[row(table.header,true),...table.rows.map(cells=>row(cells,false))]}];
      }
      default:return [{type:'paragraph',content:text(token.raw)}];
    }
  });
}
export function markdownPaste(value:string):RichNode[]|null{
  const source=value.replace(/\r\n?/g,'\n');
  // Plain paragraphs and standalone formulas continue through the existing paste path.
  const tokens=pasteMarked.lexer(source);
  const hasRichInline=/==[^=\n]+==|<u>[^\n]+?<\/u>/.test(source);
  if(!hasRichInline&&!tokens.some(token=>['code','table','heading','list','blockquote','hr'].includes(token.type)))return null;
  return convertMathContent(blocks(tokens));
}
export function tabularPaste(value:string):RichNode[]|null{
  const rows=value.replace(/\r\n?/g,'\n').replace(/\n$/,'').split('\n').map(row=>row.split('\t'));
  if(rows.length<2||rows[0].length<2||!rows.every(row=>row.length===rows[0].length))return null;
  return [{type:'table',content:rows.map(row=>({type:'tableRow',content:row.map(cell=>({type:'tableCell',attrs:{colspan:1,rowspan:1,colwidth:null},content:[{type:'paragraph',content:text(cell)}]}))}))}];
}
