import {Fragment} from 'react';
import TensorMath from './TensorMath';

export function mathTextParts(text:string){
  return text.split(/(\$\$[\s\S]+?\$\$|\$[^$\n]+?\$)/g).filter(Boolean).map(value=>{
    const delimiter=value.startsWith('$$')?2:value.startsWith('$')?1:0;
    return delimiter?{latex:value.slice(delimiter,-delimiter),text:''}:{latex:'',text:value};
  });
}

export default function TensorText({text}:{text:string}){
  return <>{mathTextParts(text).map((part,i)=><Fragment key={i}>{part.latex?<TensorMath latex={part.latex}/>:part.text}</Fragment>)}</>;
}
