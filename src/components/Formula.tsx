import {useMemo,useRef,useEffect} from 'react';
import {fitFormula} from './fit-formula';
import katex from 'katex';
import 'katex/dist/katex.min.css';

export default function Formula({latex,inline=false}:{latex:string;inline?:boolean}) {
  const host=useRef<HTMLSpanElement>(null),content=useRef<HTMLSpanElement>(null);
  useEffect(()=>{if(inline||!host.current||!content.current)return;const fitting=fitFormula(host.current,content.current);return()=>fitting.destroy();},[latex,inline]);
  // The module stays lazy. Once loaded, remounting a culled node commits the
  // complete formula immediately rather than measuring temporary plain text.
  const html=useMemo(()=>katex.renderToString(latex,{displayMode:!inline,throwOnError:false,trust:false,maxExpand:500,maxSize:20,strict:'warn'}),[latex,inline]);
  return <span ref={host} className={inline?'math-inline':'math-block'}><span ref={content} className="formula-content" dangerouslySetInnerHTML={{__html:html}}/></span>;
}
