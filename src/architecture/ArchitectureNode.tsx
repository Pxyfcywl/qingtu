import {memo,useEffect} from 'react';
import {Handle,Position,useUpdateNodeInternals,type NodeProps} from '@xyflow/react';
import type {PartNode,Port} from './model';

const sides={top:Position.Top,bottom:Position.Bottom,left:Position.Left,right:Position.Right};
export default memo(function ArchitectureNode({id,data,selected,isConnectable}:NodeProps<PartNode>){
  const update=useUpdateNodeInternals();
  useEffect(()=>{update(id);},[id,data.inputs,data.outputs,data.shape,update]);
  const handle=(p:Port,i:number,list:Port[],type:'source'|'target')=>{
    const peers=list.filter(q=>q.side===p.side),index=peers.findIndex(q=>q.id===p.id),offset=(index+1)/(peers.length+1)*100;
    return <Handle key={type+p.id} id={p.id} type={type} position={sides[p.side]} isConnectable={isConnectable} aria-label={`${data.label} ${type==='source'?'输出':'输入'} ${p.label}`} title={`${p.label} · ${type==='source'?'输出':'输入'}`} style={p.side==='top'||p.side==='bottom'?{left:`${offset}%`}:{top:`${offset}%`}} data-port-index={i}/>;
  };
  return <div className={`arch-node arch-${data.color} ${data.shape==='circle'?'arch-operator':''} ${selected?'arch-node-selected':''}`} data-part-id={id}>
    {data.inputs.map((p,i)=>handle(p,i,data.inputs,'target'))}
    <span className="arch-node-label">{data.shape==='circle'?data.symbol||'+':data.label}</span>
    {data.shape!=='circle'&&<small>{data.params.张量形状??(data.params.类型?`${data.params.类型} · `:'')+(data.params.维度??data.params.输出维度??data.params.中间维度??data.params.查询头数??'')}</small>}
    {data.outputs.map((p,i)=>handle(p,i,data.outputs,'source'))}
  </div>;
});
