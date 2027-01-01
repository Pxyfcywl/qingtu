import {Marked,type Token,type Tokens} from 'marked';
import type {RichNode} from './types';
import {normalizeInlineMarks} from './body';
import {convertMathContent} from './math-text';
import {normalizeCalloutKind} from './callout';
import {canFormatStructuredCode,parseStandaloneLanguageHeader} from './code-format';
import {createCommentId,findCommentMarkdownStart,scanCommentMarkdownToken} from './comment';

type ExtendedInline=Token&{node?:RichNode;markType?:string;markAttrs?:Record<string,unknown>;tokens?:Token[]};
const text=(value:string):RichNode[]=>value?[{type:'text',text:value}]:[];

function findInlineMathStart(s:string):number|undefined{
  for(let i=0;i<s.length;i++){
    if(s[i]==='\\'){
      if(s[i+1]==='(')return i;
      i++;continue;
    }
    if(s[i]==='$'){
      if(s[i+1]==='$'){while(s[i+1]==='$')i++;continue;}
      return i;
    }
  }
  return undefined;
}

const pasteMarked=new Marked({gfm:true,extensions:[
  {name:'pasteFlatTable',level:'block',start:s=>s.indexOf(':::table flat'),tokenizer(s){
    const m=/^:::table flat\n([\s\S]*?)\n:::(?:\n|$)/.exec(s);
    if(!m)return;
    const inner=this.lexer.blockTokens(m[1].trim()).filter(tk=>tk.type!=='space');
    if(inner.length!==1||inner[0].type!=='table')return;
    const tableNode=blocks([inner[0]])[0];
    return {type:'pasteFlatTable',raw:m[0],node:{...tableNode,attrs:{...(tableNode.attrs??{}),flat:true}}};
  }},
  {name:'pasteMathBlock',level:'block',start:s=>{const a=s.indexOf('$$'),b=s.indexOf('\\[');return a<0?(b<0?undefined:b):b<0?a:Math.min(a,b);},tokenizer(s){
    const m=/^\$\$\s*\n([\s\S]*?)\n\s*\$\$(?:\n|$)/.exec(s)||/^\$\$([^\n$]+?)\$\$(?:\n|$)/.exec(s)||/^\\\[\s*\n?([\s\S]*?)\n?\s*\\\](?:\n|$)/.exec(s);
    if(m&&m[1].trim())return {type:'pasteMathBlock',raw:m[0],node:{type:'mathBlock',attrs:{latex:m[1].trim()}}};
  }},
  {name:'pasteMathInline',level:'inline',start:s=>findInlineMathStart(s),tokenizer(s){
    if(s.startsWith('$$'))return;
    const m=/^\$(?!\s)([^$\n]*?\S)\$(?!\$)/.exec(s)||/^\$([^$\s\n])\$(?!\$)/.exec(s)||/^\\\(([\s\S]+?)\\\)/.exec(s);
    if(m&&m[1].trim())return {type:'pasteMathInline',raw:m[0],node:{type:'mathInline',attrs:{latex:m[1].trim()}}};
  }},
  {name:'pasteComment',level:'inline',start:s=>findCommentMarkdownStart(s),tokenizer(s){
    const hit=scanCommentMarkdownToken(s);
    if(hit)return {type:'pasteComment',raw:hit.raw,markType:'comment',markAttrs:{id:createCommentId(),text:hit.text,color:hit.color},tokens:this.lexer.inlineTokens(hit.anchored)};
  }},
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

function withMark(node:RichNode,mark:{type:string;attrs?:Record<string,unknown>}):RichNode{
  if(node.type!=='text'&&node.type!=='mathInline')return node;
  const marks=normalizeInlineMarks([...(node.marks??[]),mark]);
  return {...node,...(marks?{marks}:{})};
}
function inline(tokens:Token[]):RichNode[]{
  return tokens.flatMap(token=>{
    const ext=token as ExtendedInline;
    if(ext.node)return [ext.node];
    if(ext.markType&&ext.tokens){
      const mark={type:ext.markType,...(ext.markAttrs?{attrs:ext.markAttrs}:{})};
      return inline(ext.tokens).map(node=>withMark(node,mark));
    }
    switch(token.type){
      case 'strong':case 'em':case 'del':case 'link':{
        const item=token as Tokens.Strong|Tokens.Link;
        const mark={type:token.type==='strong'?'bold':token.type==='em'?'italic':token.type==='del'?'strike':'link',...(token.type==='link'?{attrs:{href:(token as Tokens.Link).href}}:{})};
        return inline(item.tokens??[]).map(node=>withMark(node,mark));
      }
      case 'codespan':return [{type:'text',text:(token as Tokens.Codespan).text,marks:[{type:'code'}]}];
      case 'br':return [{type:'hardBreak'}];
      default:return text('text' in token?String(token.text):token.raw);
    }
  });
}
function ensureListItemBlocks(nodes:RichNode[]):RichNode[]{
  if(!nodes.length)return [{type:'paragraph'}];
  if(nodes[0].type!=='paragraph')return [{type:'paragraph'},...nodes];
  return nodes;
}
function convertList(list:Tokens.List):RichNode[]{
  if(list.ordered){
    return [{type:'orderedList',attrs:{start:list.start||1},content:list.items.map(item=>({type:'listItem',content:ensureListItemBlocks(blocks(item.tokens.filter(t=>t.type!=='checkbox')))}))}];
  }
  const groups:{task:boolean;items:Tokens.ListItem[]}[]=[];
  for(const item of list.items){
    const isTask=Boolean(item.task);
    const last=groups.at(-1);
    if(last&&last.task===isTask)last.items.push(item);
    else groups.push({task:isTask,items:[item]});
  }
  return groups.map(group=>group.task
    ?{type:'taskList',content:group.items.map(item=>{const inner=blocks(item.tokens.filter(t=>t.type!=='checkbox'));return {type:'taskItem',attrs:{checked:Boolean(item.checked)},content:ensureListItemBlocks(inner)};})}
    :{type:'bulletList',content:group.items.map(item=>({type:'listItem',content:ensureListItemBlocks(blocks(item.tokens))}))}
  );
}
function blocks(tokens:Token[]):RichNode[]{
  return tokens.flatMap((token):RichNode[]=>{
    if((token as ExtendedInline).node)return [(token as ExtendedInline).node!];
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
        const inner=blocks(bq.tokens);
        return [{type:'blockquote',content:inner.length?inner:[{type:'paragraph'}]}];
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
function deindentStandaloneFencedSource(source:string):string{
  const lines=source.split('\n');
  const firstNonEmpty=lines.find(l=>l.trim().length>0);
  if(!firstNonEmpty)return source;
  const openMatch=/^([ \t]{4,})(```+|~~~+)/.exec(firstNonEmpty);
  if(!openMatch)return source;
  const nonEmptyLines=lines.filter(l=>l.trim().length>0);
  const minIndent=Math.min(...nonEmptyLines.map(l=>/^[ \t]*/.exec(l)?.[0].length??0));
  if(minIndent<4)return source;
  return lines.map(l=>l.slice(Math.min(minIndent,l.length))).join('\n');
}

function tryParseWebpagePlainCodeCopy(source:string):RichNode[]|null{
  const trimmed=source.trim();
  const firstNewline=trimmed.indexOf('\n');
  if(firstNewline<0)return null;
  const firstLine=trimmed.slice(0,firstNewline).trim();
  const lang=parseStandaloneLanguageHeader(firstLine);
  if(!lang)return null;
  let rest=trimmed.slice(firstNewline+1);
  let hasExplicitCopyCue=/\b(?:copy(?:\s+code)?|copied!?)\b|(?:复制代码|已复制|复制|运行代码)/i.test(firstLine);
  const secondLineMatch=/^[ \t]*(?:copy(?:\s+code)?|copied!?|复制代码|已复制|复制|运行代码)[ \t]*(?:\n|$)/i.exec(rest);
  if(secondLineMatch){
    hasExplicitCopyCue=true;
    rest=rest.slice(secondLineMatch[0].length);
  }
  rest=rest.replace(/^\n+/,'').trimEnd();
  if(!rest)return null;
  const isCodePayload=
    hasExplicitCopyCue||
    canFormatStructuredCode(rest)||
    /^(?:def\s+\w+|class\s+\w+|import\s+\S+|from\s+\S+\s+import\s+|function\s+\w+|(?:const|let|var|export|async)\s+\w+|#include\s+[<"]|package\s+\w+|(?:pub\s+)?fn\s+\w+|SELECT\s+.+\s+FROM\s+|#!\/)/m.test(rest);
  if(!isCodePayload)return null;
  return [{type:'codeBlock',attrs:{language:lang},content:text(rest)}];
}

function reuniteDetachedIndentedLanguageTokens(tokens:Token[]):Token[]{
  const out:Token[]=[];
  for(let i=0;i<tokens.length;i++){
    const cur=tokens[i];
    if(cur.type==='code'){
      const codeTok=cur as Tokens.Code&{codeBlockStyle?:string};
      const isIndented=codeTok.codeBlockStyle==='indented'||!/^[ \t]*(?:```|~~~)/.test(codeTok.raw??'');
      const headerLang=isIndented&&!codeTok.lang?parseStandaloneLanguageHeader(codeTok.text):null;
      if(headerLang){
        let j=i+1;
        while(j<tokens.length&&tokens[j].type==='space')j++;
        const next=tokens[j];
        if(next?.type==='code'){
          const nextCode=next as Tokens.Code;
          out.push({...nextCode,lang:nextCode.lang||headerLang});
          i=j;
          continue;
        }
        if(next&&(next.type==='paragraph'||next.type==='text')){
          const bodyText=String(next.raw??('text' in next?next.text:'')).trimEnd();
          if(bodyText){
            out.push({
              type:'code',
              raw:`${cur.raw}${next.raw}`,
              lang:headerLang,
              text:bodyText,
            } as Tokens.Code);
            i=j;
            continue;
          }
        }
      }
    }
    out.push(cur);
  }
  return out;
}

export function markdownPaste(value:string):RichNode[]|null{
  const source=deindentStandaloneFencedSource(value.replace(/\r\n?/g,'\n'));
  const directWebCode=tryParseWebpagePlainCodeCopy(source);
  if(directWebCode)return directWebCode;
  // Plain paragraphs and standalone formulas continue through the existing paste path.
  const tokens=reuniteDetachedIndentedLanguageTokens(pasteMarked.lexer(source));
  const hasRichInline=/==[^=\n]+==|<u>[^\n]+?<\/u>|\]\{>>[^\n]+?<<\}|\*\*`[^`\n]+`\*\*|\*`[^`\n]+`\*|\[`[^`\n]+`\]\([^\n)]+\)|^:::table flat\n/m.test(source);
  if(!hasRichInline&&!tokens.some(token=>['code','table','heading','list','blockquote','hr'].includes(token.type)))return null;
  return convertMathContent(blocks(tokens));
}
export function tabularPaste(value:string):RichNode[]|null{
  const rows=value.replace(/\r\n?/g,'\n').replace(/\n$/,'').split('\n').map(row=>row.split('\t'));
  if(rows.length<2||rows[0].length<2||!rows.every(row=>row.length===rows[0].length))return null;
  return [{type:'table',content:rows.map(row=>({type:'tableRow',content:row.map(cell=>({type:'tableCell',attrs:{colspan:1,rowspan:1,colwidth:null},content:[{type:'paragraph',content:text(cell)}]}))}))}];
}
