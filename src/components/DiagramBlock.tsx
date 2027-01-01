import {useEffect,useId,useRef,useState} from 'react';
import {attachDiagram,openDiagram} from './diagram-runtime';
import {copyCode} from './code-controls';
import '../styles-diagrams.css';

export default function DiagramBlock({code}:{code:string}){
  const ref=useRef<HTMLDivElement>(null),close=useRef<(()=>void)|undefined>(undefined);
  const [showSource,setShowSource]=useState(false);
  const sourceId=useId();
  useEffect(()=>{const diagram=attachDiagram(ref.current!,code);return()=>diagram.destroy();},[code]);
  useEffect(()=>()=>close.current?.(),[]);
  return <figure className="diagram-block nodrag nopan nowheel">
    <figcaption className="diagram-tools" onClick={event=>event.stopPropagation()} onDoubleClick={event=>event.stopPropagation()}>
      <span>Mermaid 图表</span>
      {showSource&&<button type="button" onClick={()=>void copyCode(code)}>复制代码</button>}
      <button type="button" aria-controls={sourceId} aria-expanded={showSource} onClick={()=>setShowSource(!showSource)}>
        {showSource?'关闭代码':'显示代码'}
      </button>
      <button type="button" onClick={()=>{close.current?.();close.current=openDiagram(code);}}>放大图表</button>
    </figcaption>
    <div ref={ref} className="diagram-surface" data-content-loading="true"/>
    <div id={sourceId} className="diagram-source" hidden={!showSource}>
      {showSource&&<pre data-language="mermaid"><code>{code}</code></pre>}
    </div>
  </figure>;
}
