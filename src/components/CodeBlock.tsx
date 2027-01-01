import {useId,useMemo,useState} from 'react';
import {codeTree} from '../domain/code-highlight';
import type {RootContent} from 'hast';
import DiagramBlock from './DiagramBlock';
import {copyCode,isMermaid} from './code-controls';

function token(node:RootContent,index:number):React.ReactNode{
  if(node.type==='text')return node.value;
  if(node.type==='element')return <span key={index} className={Array.isArray(node.properties.className)?node.properties.className.join(' '):undefined}>{node.children.map(token)}</span>;
  return null;
}

function PlainCode({code,language}:{code:string;language?:string}){
  const [expanded,setExpanded]=useState(true);
  const sourceId=useId();
  const tree=useMemo(()=>codeTree(code,language),[code,language]);
  return <div className="code-block-frame">
    <div className="code-block-tools nodrag nopan" onClick={event=>event.stopPropagation()} onDoubleClick={event=>event.stopPropagation()}>
      <span>{language||'代码块'}</span>
      <button type="button" onClick={()=>void copyCode(code)}>复制代码</button>
      <button type="button" aria-controls={sourceId} aria-expanded={expanded} onClick={()=>setExpanded(!expanded)}>
        {expanded?'收起代码':'展开代码'}
      </button>
    </div>
    <pre id={sourceId} hidden={!expanded} data-language={language||tree.data?.language||undefined}>
      <code className={`hljs ${language?'language-'+language:''}`}>{tree.children.map(token)}</code>
    </pre>
  </div>;
}

export default function CodeBlock({code,language}:{code:string;language?:string}){
  return isMermaid(language)?<DiagramBlock code={code}/>:<PlainCode code={code} language={language}/>;
}
