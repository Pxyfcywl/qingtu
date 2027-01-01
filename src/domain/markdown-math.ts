import type {TokenizerExtension} from 'marked';
import {mathTokens} from './math-text';

// Tokenize before Markdown consumes TeX backslashes, underscores and norm bars.
export function markdownMathExtensions():TokenizerExtension[]{
  const match=(source:string,block:boolean)=>{
    const open=(block?['$$','\\[']:['\\(','$']).find(value=>source.startsWith(value));
    if(!open)return;
    const close=open==='\\['?'\\]':open==='\\('?'\\)':open;
    let end=open.length;
    while((end=source.indexOf(close,end))>=0){
      const raw=source.slice(0,end+close.length),nodes=mathTokens(raw);
      if(nodes.length===1&&nodes[0].type===(block?'mathBlock':'mathInline'))return {type:block?'qingtuMathBlock':'qingtuMathInline',raw,node:nodes[0]};
      end+=close.length;
    }
  };
  return [
    {name:'qingtuMathBlock',level:'block',start:source=>{const at=source.search(/\$\$|\\\[/);return at<0?undefined:at;},tokenizer(source){return match(source,true);}},
    {name:'qingtuMathInline',level:'inline',start:source=>{const at=source.search(/\$|\\\(/);return at<0?undefined:at;},tokenizer(source){return match(source,false)??match(source,true);}},
  ];
}
