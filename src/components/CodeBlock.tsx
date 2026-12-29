import { memo, useMemo, useState } from 'react';
import { Check, Copy, Play } from 'lucide-react';
import {codeTree} from '../domain/code-highlight';
import type {RootContent} from 'hast';
import DiagramBlock from './DiagramBlock';
import {isMermaid} from './diagram-runtime';
import HtmlWidgetBlock from './HtmlWidgetBlock';
import {isHtmlWidgetLanguage,isPreviewableHtmlBlock} from '../domain/html-widget';

function token(node:RootContent,index:number):React.ReactNode{
  if(node.type==='text')return node.value;
  if(node.type==='element')return <span key={index} className={Array.isArray(node.properties.className)?node.properties.className.join(' '):undefined}>{node.children.map(token)}</span>;
  return null;
}
export default memo(function CodeBlock({code,language}:{code:string;language?:string}){
  const [copied,setCopied]=useState(false);
  const [htmlPreview,setHtmlPreview]=useState(false);
  const isMermaidLang=isMermaid(language);
  const isWidgetLang=isHtmlWidgetLanguage(language);
  const highlighted=useMemo(()=>{
    if(isMermaidLang||isWidgetLang)return null;
    const tree=codeTree(code,language);
    const detected=language||tree.data?.language||undefined;
    return {detected,nodes:tree.children.map(token)};
  },[code,language,isMermaidLang,isWidgetLang]);
  if(isMermaidLang)return <DiagramBlock code={code}/>;
  if(isWidgetLang)return <HtmlWidgetBlock code={code}/>;
  const detected=highlighted?.detected;
  const canPreviewHtml=isPreviewableHtmlBlock(language||detected,code);
  if(htmlPreview&&canPreviewHtml)return <HtmlWidgetBlock code={code} onExitPreview={()=>setHtmlPreview(false)}/>;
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
      {canPreviewHtml&&<button type="button" className="code-copy-button" title="以交互式组件运行此 HTML" aria-label="交互预览" onClick={e=>{e.preventDefault();e.stopPropagation();setHtmlPreview(true);}} onDoubleClick={e=>e.stopPropagation()}>
        <Play size={11}/>交互预览
      </button>}
      <button type="button" className="code-copy-button" title="复制代码" aria-label="复制代码" onClick={copy} onDoubleClick={e=>e.stopPropagation()}>
        {copied?<><Check size={12}/>已复制</>:<><Copy size={12}/>复制</>}
      </button>
    </div>
    <pre data-language={detected}><code className={`hljs ${language?'language-'+language:''}`}>{highlighted?.nodes}</code></pre>
  </div>;
});
