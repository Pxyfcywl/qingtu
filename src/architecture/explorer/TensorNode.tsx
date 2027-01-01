import {createContext,memo,useContext,useEffect,useRef} from 'react';
import {Handle,Position,useUpdateNodeInternals,type NodeProps} from '@xyflow/react';
import {ChevronDown,ChevronRight} from 'lucide-react';
import type {ExplorerFlowNode} from './model';
import TensorMath from './TensorMath';
import TensorText from './TensorText';
import RepeatGuide from './RepeatGuide';
import LayerGuide from './LayerGuide';
import EndpointPreview from './EndpointPreview';
import './tensor-boundaries.css';
import {operationLabel} from './semantics';
import {axisColor,dimensionBindings,itemLatex,shapeLatex,tensorSymbol,tint} from './math-rules';

export const TensorInteraction=createContext<{select:(id:string)=>void;toggle:(id:string)=>void;details:(id:string)=>void;iteration:(id:string,layer:number)=>void}>({select:()=>{},toggle:()=>{},details:()=>{},iteration:()=>{}});
export default memo(function TensorNode({id,data}:NodeProps<ExplorerFlowNode>){
  const {item,group,open,inputs,outputs,trace}=data,actions=useContext(TensorInteraction),update=useUpdateNodeInternals();
  const portSignature=[...inputs,...outputs].map(port=>port.id+Boolean(port.side)).join(';');
  useEffect(()=>{update(id);},[id,data.width,data.height,open,portSignature,update]);
  const operator=!item.parent&&item.context.key==='add';
  const role=item.endpoint==='tokens'?'模型输入':item.endpoint==='logits'?'模型输出':item.endpoint==='actions'?'动作输出':operationLabel(item);
  const formulas=itemLatex(item),bindings=dimensionBindings(item);
  const primaryInputs=inputs.filter(p=>!p.side),sideInputs=inputs.filter(p=>p.side);
  const primaryOutputs=outputs.filter(p=>!p.side),sideOutputs=outputs.filter(p=>p.side);
  const portClick=useRef<ReturnType<typeof setTimeout>|undefined>(undefined);
  useEffect(()=>()=>clearTimeout(portClick.current),[]);
  function selectPort(tensorId:string){
    clearTimeout(portClick.current);
    portClick.current=setTimeout(()=>actions.select(tensorId),180);
  }
  function openPort(tensorId:string){
    clearTimeout(portClick.current);
    actions.details(tensorId);
  }
  return <div className={`tensor-node tensor-${item.color} tensor-trace-${trace} ${open?'tensor-container':''} ${!item.parent?'tensor-root-node':''} ${operator?'tensor-root-add':''} ${item.repeat?'tensor-repeat-node':''} ${item.repeat?.leftLoop?'tensor-left-loop':''} ${sideInputs.some(port=>port.shared)||sideOutputs.length?'tensor-has-states':''} ${item.endpoint?'tensor-endpoint tensor-endpoint-'+item.endpoint:''} ${item.phase?'tensor-phase-'+item.phase:''}`} data-tensor-node={id} data-module={group?'true':'false'} data-expanded={open?'true':'false'} style={{width:data.width,height:data.height}} onClick={e=>{e.stopPropagation();actions.select(id);}} onDoubleClick={e=>{e.stopPropagation();if(group)actions.toggle(id);else actions.details(id);}}>
    {!open&&primaryInputs.map((p,i)=><Handle key={p.id} type="target" id={p.id} position={Position.Top} isConnectable={false} style={{left:((i+1)/(primaryInputs.length+1)*100)+'%'}} title={p.name}/>)}
    {sideInputs.map((p,i)=><Handle key={p.id} type="target" id={p.id} position={Position.Right} isConnectable={false} style={{top:((i+1)/(sideInputs.length+sideOutputs.length+1)*100)+'%'}} title={p.name}/>)}
    {sideOutputs.map((p,i)=><Handle key={p.id} type="source" id={p.id} position={Position.Right} isConnectable={false} style={{top:((sideInputs.length+i+1)/(sideInputs.length+sideOutputs.length+1)*100)+'%'}} title={p.name}/>)}
    {sideInputs.map((p,i)=>p.shared?<button key={p.id} className="tensor-state-port nodrag nopan" onPointerDown={event=>event.stopPropagation()} style={{top:((i+1)/(sideInputs.length+sideOutputs.length+1)*100)+'%'}} title={`查看侧输入 ${p.name}`} onClick={event=>{event.stopPropagation();selectPort(p.tensorId);}} onDoubleClick={event=>{event.stopPropagation();openPort(p.tensorId);}}>{p.name}</button>:null)}
    {sideOutputs.map((p,i)=><button key={p.id} className="tensor-state-port nodrag nopan" onPointerDown={event=>event.stopPropagation()} style={{top:((sideInputs.length+i+1)/(sideInputs.length+sideOutputs.length+1)*100)+'%'}} title={`查看跨层状态 ${p.name}`} onClick={event=>{event.stopPropagation();selectPort(p.tensorId);}} onDoubleClick={event=>{event.stopPropagation();openPort(p.tensorId);}}>{p.name}</button>)}
    {operator?<span className="tensor-operator-symbol" title={item.title}>+</span>:<><div className="tensor-card-header"><span className="tensor-kind">{role}</span><strong>{item.title}</strong>{group&&<button className="nodrag nopan" aria-label={`${open?'收起':'展开'} ${item.title}`} title={open?'收起模块':'在当前画布展开模块'} onClick={e=>{e.stopPropagation();actions.toggle(id);}}>{open?<ChevronDown size={16}/>:<ChevronRight size={16}/>}</button>}</div>
    {open?<><div className="tensor-container-caption">{item.formula}<span>{item.repeat?`${(item.repeat.end-item.repeat.start+1)/(item.repeat.step??1)} 次重复`:`${item.children!.length} 个内部节点`}</span></div>{item.repeat&&<RepeatGuide id={id} repeat={item.repeat} path={data.loopPath} frame={data.loopFrame} label={item.layerView?.label} header={!!item.layerView} onChange={actions.iteration}/>} {!item.repeat&&item.layerView&&<LayerGuide id={id} item={item} onChange={actions.iteration}/>}</>:<>
      {item.endpoint&&<EndpointPreview item={item}/>}
      {item.repeat&&<div className="tensor-repeat-summary"><span>↻ {item.repeat.bounded?"≤":"×"} {(item.repeat.end-item.repeat.start+1)/(item.repeat.step??1)}</span><small>{item.repeat.step ? `每组 ${item.repeat.step} 层 · 各层独立权重` : item.repeat.footnote??'每层独立权重'}</small></div>}
      {!!item.parent&&!item.endpoint&&<button className="tensor-card-formula nodrag nopan" aria-label={`查看公式说明 ${item.title}`} title="单击高亮流向；双击查看公式说明" onClick={e=>{e.stopPropagation();actions.select(id);}} onDoubleClick={e=>{e.stopPropagation();if(group)actions.toggle(id);else actions.details(id);}} onKeyDown={e=>{if(e.key==='Enter'){e.preventDefault();actions.details(id);}}}>{formulas?formulas.map((latex,i)=><span className="tensor-formula-line" key={i}><TensorMath latex={latex}/></span>):item.formula}</button>}
      {!!item.parent&&item.note&&item.note!==item.formula&&<p className="tensor-card-note"><TensorText text={item.note}/></p>}
      {!!item.parent&&!!bindings.length&&<div className="tensor-card-bindings" aria-label="本次维度取值">{bindings.map(binding=><span key={binding.symbol} style={{color:axisColor(binding.axis)}}><TensorMath latex={`${tint(binding.axis,binding.latex)}=${tint(binding.axis,String(binding.value))}`}/><small>{binding.meaning}</small></span>)}<p><TensorMath latex="B,T"/> 沿用输入{inputs.map((p,i)=><span key={p.id}>{i?'、':' '}<TensorMath latex={tensorSymbol(p.name)}/></span>)}</p></div>}
      <div className="tensor-output-tags" data-output-count={outputs.length}>{primaryOutputs.map((p,i)=><button className="tensor-output-label nodrag nopan" key={p.id} data-tensor-tag={p.tensorId} style={{left:((i+1)/(primaryOutputs.length+1)*100)+'%',maxWidth:(primaryOutputs.length===1?90:90/(primaryOutputs.length+1))+'%'}} onClick={e=>{e.stopPropagation();actions.select(p.tensorId);}} title={`查看张量 ${p.name}`}><b>{p.name}</b></button>)}<span className="tensor-shape" aria-label={`张量形状 ${item.shape}`}>{group&&primaryOutputs.length>1?`${primaryOutputs.length} 路输出`:item.symbolicShape||item.axes.length||item.shape==='标量'?<TensorMath latex={shapeLatex(item)}/>:null}</span></div>
    </>}</>}
    {!open&&!item.continuation&&primaryOutputs.map((p,i)=><Handle key={p.id} type="source" id={p.id} position={Position.Bottom} isConnectable={false} style={{left:((i+1)/(primaryOutputs.length+1)*100)+'%'}} title={p.name}/>)}
  </div>;
});
