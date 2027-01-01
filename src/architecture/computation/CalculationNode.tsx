import {createContext,memo,useContext,useEffect} from 'react';
import {Handle,Position,useUpdateNodeInternals,type NodeProps} from '@xyflow/react';
import type {CalculationNode,DetailKind} from './types';
import TensorText from '../explorer/TensorText';
export const CalculationInteraction=createContext<{select:(id:string)=>void;activate:(id:string)=>void}>({select:()=>{},activate:()=>{}});

export function OperationDetail({kind,pairs=2}:{kind:DetailKind;pairs?:number}){
  const count=Math.min(Math.max(pairs,1),2),elements=Array.from({length:count},(_,j)=>[<span className="from-u" key={`u${j}`}>u{j}′</span>,<span className="from-v" key={`v${j}`}>v{j}′</span>]).flat();
  if(kind==='stack'||kind==='merge')return <div className="calculation-detail">
    <p>{kind==='stack'?'新增最后一轴：相同位置的 u′、v′ 放到一起。':'保持元素顺序，将最后两轴合并。'}</p>
    <div className="calc-element-grid">{elements}</div>
    {kind==='stack'?<><p><TensorText text={"$Z_{b,h,t,j,0}=u'_{b,h,t,j}$"}/></p><p><TensorText text={"$Z_{b,h,t,j,1}=v'_{b,h,t,j}$"}/></p><p>最后两轴：通道对数 × 每对两个分量</p></>:<><div className="calc-element-row" style={{gridTemplateColumns:`repeat(${count*2},1fr)`}}>{elements}</div><p><TensorText text={"$Z_{b,h,t,2j}=u'_{b,h,t,j}$"}/></p><p><TensorText text={"$Z_{b,h,t,2j+1}=v'_{b,h,t,j}$"}/></p></>}
    <small>示意前 {count} 对；其余维度遵循同一排列规则。</small>
  </div>;
  const content:Record<Exclude<DetailKind,'stack'|'merge'>,string[]>={
    pair:[`[${Array.from({length:count*2},(_,i)=>`z${i}`).join(',')}] → [${Array.from({length:count},(_,j)=>`[z${2*j},z${2*j+1}]`).join(',')}]`,'保留元素顺序，把旋转部分的最后一轴拆成 [对数,2]。'],
    split:['$u_j=Z_{2j}$；$v_j=Z_{2j+1}$',`第一分量 $u=[${Array.from({length:count},(_,j)=>`z_{${2*j}}`).join(',')}]$；第二分量 $v=[${Array.from({length:count},(_,j)=>`z_{${2*j+1}}`).join(',')}]$。`],
    transpose:['$[B,T,H,d_h]$ → 交换词与头轴 → $[B,H,T,d_h]$','$X_{out}[b,h,t,i]=X_{in}[b,t,h,i]$','元素数值不变；轴的位置和对应索引改变。'],
    broadcast:['$[T,R]$ → 增加两个长度为 $1$ 的轴 → $[1,1,T,R]$','同一个位置、通道对的 $C/S$ 供所有批次和头共享。','KV 头按组共享：$h_{kv}=\\lfloor h_q/g\\rfloor$。'],
    mean:['$m=(x_0^2+x_1^2+\\cdots+x_{n-1}^2)/n$','沿最后一轴求均值；保留该轴的位置，将长度变为 $1$。'],
    matmul:['Y[...,i,j] = Σₖ A[...,i,k] B[...,k,j]','收缩 A 的最后一轴与 B 的倒数第二轴；前面的 batch 轴按规则广播。'],
    concat:['沿指定的已有轴依次放入两个输入。','缓存：[past₀,…,pastₚ₋₁,current₀,…,currentₜ₋₁]','序列长度由 P 与 T 合为 P+T；其他轴不变。'],
  };
  return <div className="calculation-detail">{content[kind].map((line,i)=><p key={i}><TensorText text={line}/></p>)}</div>;
}

export default memo(function CalculationNodeView({id,data}:NodeProps<CalculationNode>){
  const axes=(data.shape.match(/\d+/g)??[]).map(Number),pairs=data.detail==='merge'?(axes.at(-1)??4)/2:axes.length===5?axes.at(-2)??2:axes.at(-1)??2;
  const update=useUpdateNodeInternals();
  const interaction=useContext(CalculationInteraction);
  useEffect(()=>{update(id);},[id,data.expanded,data.width,update]);
  return <div className={`calculation-node nopan calc-${data.color} ${data.expanded?'calc-expanded':''}`} style={{width:data.width}} data-calculation-id={id} onClickCapture={e=>{e.stopPropagation();interaction.select(id);}} onDoubleClickCapture={e=>{e.stopPropagation();interaction.activate(id);}}>
    {data.inputs.map((name,i)=><Handle key={name} type="target" position={Position.Left} id={name} isConnectable={false} style={{top:((i+1)/(data.inputs.length+1)*100)+'%'}} title={name}/>)}
    <div className="calc-node-heading"><strong>{data.title}</strong>{data.drill&&<span>↗</span>}{data.detail&&<span>{data.expanded?'−':'+'}</span>}</div>
    <div className="calc-formula">{data.formula}</div>
    {data.entries&&<div className="calc-symbol-matrix">{data.entries.map((row,i)=><div key={i}>{row.map((cell,j)=><span key={j}>{cell}</span>)}</div>)}</div>}
    <div className="calc-tensor-mark" aria-hidden="true"><i/><i/><i/></div><code className="calc-shape">{data.shape}</code>
    {data.note&&<small><TensorText text={data.note}/></small>}
    {data.expanded&&data.detail&&<OperationDetail kind={data.detail} pairs={pairs}/>}
    {(data.detail||data.drill)&&<small className="calc-node-hint">{data.drill?'双击或选中后按 Enter 进入内部计算':data.expanded?'双击收起操作':'双击展开具体操作'}</small>}
    <Handle type="source" position={Position.Right} id="out" isConnectable={false}/>
  </div>;
});
