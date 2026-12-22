import { useState } from 'react';
import { Check, Copy } from 'lucide-react';
import {codeTree} from '../domain/code-highlight';
import type {RootContent} from 'hast';
import DiagramBlock from './DiagramBlock';
import {isMermaid} from './diagram-runtime';

function token(node:RootContent,index:number):React.ReactNode{
  if(node.type==='text')return node.value;
  if(node.type==='element')return <span key={index} className={Array.isArray(node.properties.className)?node.properties.className.join(' '):undefined}>{node.children.map(token)}</span>;
  return null;
}
export default function CodeBlock({code,language}:{code:string;language?:string}){
  const [copied,setCopied]=useState(false);
  if(isMermaid(language))return <DiagramBlock code={code}/>;
  const tree=codeTree(code,language);
  const detected=language||tree.data?.language||undefined;
  const copy=(event:React.MouseEvent)=>{
    event.preventDefault();
    event.stopPropagation();
    void navigator.clipboard?.writeText(code).then(()=>{
      setCopied(true);
      setTimeout(()=>setCopied(false),1600);
    }).catch(()=>{});
  };
  return <div className="code-block-shell">
    <div className="code-block-bar nodrag" aria-hidden="true">
      {detected&&<span className="code-lang-badge">{detected}</span>}
      <button type="button" className="code-copy-button" title="复制代码" aria-label="复制代码" onClick={copy} onDoubleClick={e=>e.stopPropagation()}>
        {copied?<><Check size={12}/>已复制</>:<><Copy size={12}/>复制</>}
      </button>
    </div>
    <pre data-language={detected}><code className={`hljs ${language?'language-'+language:''}`}>{tree.children.map(token)}</code></pre>
  </div>;
}
