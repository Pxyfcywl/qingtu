import {useEffect,useMemo,useState} from 'react';
import {Background,BackgroundVariant,Controls,ReactFlow,ReactFlowProvider,useReactFlow,type Node,type NodeChange} from '@xyflow/react';
import {ArrowLeft,Maximize2,RotateCcw} from 'lucide-react';
import type {ArchitectureDocument,PartNode} from '../model';
import {buildCalculation} from './graph';
import {computationId,teaching,type CalculationData,type ComputationTab,type Dimensions,type CalculationNode} from './types';
import CalculationNodeView,{CalculationInteraction} from './CalculationNode';
import './computation.css';
import {flushArchitectures} from '../persistence';

type Props={tab:ComputationTab;document:ArchitectureDocument;node:PartNode;onOpen:(tab:ComputationTab)=>void;onReturn:()=>void};
const nodeTypes={calculation:CalculationNodeView};
type ViewState={expanded:string[];dims:Dimensions;mode:'teaching'|'actual';norm?:boolean;rope?:boolean};
const states=new Map<string,ViewState>();
export function actualDimensions(node:PartNode):Dimensions{
  const read=(keys:string[],fallback:number)=>{const text=keys.map(k=>node.data.params[k]).find(Boolean),n=Number(text);return text===undefined?fallback:n;};
  const dh=read(['Head维度'],128),Hq=read(['查询头数'],32),Hkv=node.data.params.类型==='MHA'?Hq:node.data.params.类型==='MQA'?1:read(['KV头数'],8);
  return {...teaching,D:read(['输入维度','维度'],Hq*dh),Hq,Hkv,dh,rotary:read(['旋转维度'],dh),theta:read(['Theta'],500000),I:read(['中间维度'],14336)};
}
export function validateDimensions(d:Dimensions){
  for(const [key,n] of Object.entries(d))if(!Number.isInteger(n)||!Number.isFinite(n)||(key==='P'?n<0:n<=0)||n>10000000)return `${key} 必须是有效整数`;
  if(d.Hq%d.Hkv!==0)return '查询头数 Hq 必须是 KV 头数 Hkv 的整数倍';
  if(d.rotary%2||d.rotary>d.dh)return '旋转维度必须为偶数，且不大于每头维度 dh';
  return '';
}
export default function ComputationViewer(props:Props){return <ReactFlowProvider><Viewer key={props.tab.id} {...props}/></ReactFlowProvider>;}
function Viewer({tab,document:doc,node,onOpen,onReturn}:Props){
  const initial=states.get(tab.id),[mode,setMode]=useState<'teaching'|'actual'>(initial?.mode??'teaching'),[dims,setDims]=useState<Dimensions>(initial?.dims??{...teaching}),[expanded,setExpanded]=useState(new Set(initial?.expanded??[]));
  const [norm,setNorm]=useState(initial?.norm??true),[rope,setRope]=useState(initial?.rope??true);
  const [selected,setSelected]=useState<string|null>(null),flow=useReactFlow<CalculationNode>();
  const [measurements,setMeasurements]=useState<Record<string,{width:number;height:number}>>({});
  const measure=(changes:NodeChange<CalculationNode>[])=>{const sizes=changes.filter(c=>c.type==='dimensions');if(sizes.length)setMeasurements(before=>{const next={...before};let changed=false;for(const c of sizes){if(c.type==='dimensions'&&c.dimensions&&(before[c.id]?.width!==c.dimensions.width||before[c.id]?.height!==c.dimensions.height)){next[c.id]=c.dimensions;changed=true;}}return changed?next:before;});};
  const actual=useMemo(()=>actualDimensions(node),[node.data.params]);
  const effective=mode==='actual'?actual:dims,error=validateDimensions(effective);
  const options=mode==='actual'?{norm:node.data.params['QK-Norm']==='true',rope:node.data.params.位置编码==='RoPE'}:{norm,rope};
  const graph=useMemo(()=>buildCalculation(tab.kind,error?teaching:effective,expanded,tab.branch,node.data.kind==='norm',options),[tab.kind,tab.branch,node.data.kind,effective,expanded,error,options.norm,options.rope]);
  useEffect(()=>{states.set(tab.id,{expanded:[...expanded],dims,mode,norm,rope});},[tab.id,expanded,dims,mode,norm,rope]);
  useEffect(()=>{
    let timer:ReturnType<typeof setTimeout>,attempt=0,cancelled=false;
    const fit=async()=>{if(cancelled)return;const fitted=await flow.fitView({padding:.12,maxZoom:1});if(!cancelled&&!fitted&&attempt++<40)timer=setTimeout(fit,50);};
    timer=setTimeout(()=>void fit(),150);return()=>{cancelled=true;clearTimeout(timer);};
  },[tab.id,graph.nodes.length,!!error]);
  function openNode(n:Node<CalculationData>){
    if(n.data.drill){const kind=n.data.drill,branch=n.data.branch??tab.branch;const childId=computationId(doc.id,node.id,kind,branch);if(!states.has(childId))states.set(childId,{expanded:[],dims:{...dims},mode,norm,rope});onOpen({id:computationId(doc.id,node.id,kind,branch),documentId:doc.id,nodeId:node.id,kind,branch,title:`${kind==='rope'?'RoPE':kind==='norm'?'QK-Norm':kind} · ${branch??''} 内部计算`});}
    else if(n.data.detail)setExpanded(before=>{const next=new Set(before);if(next.has(n.id))next.delete(n.id);else next.add(n.id);return next;});
  }
  function returnParent(){if(tab.kind==='attention'||node.data.kind!=='attention')onReturn();else onOpen({id:computationId(doc.id,node.id,'attention'),documentId:doc.id,nodeId:node.id,kind:'attention',title:node.data.label+' · 内部计算'});}
  return <section className="computation-viewer" aria-label="组件符号计算图" onKeyDownCapture={e=>{if((e.ctrlKey||e.metaKey)&&e.key.toLowerCase()==='s'){e.preventDefault();void flushArchitectures().catch(()=>{});}}}>
    <header className="computation-toolbar"><div className="computation-crumb"><button onClick={onReturn}>{doc.title}</button><span>/</span><button onClick={returnParent}>{node.data.label}</button>{tab.branch&&<><span>/</span><span>{tab.branch} 分支</span></>}<span>/</span><strong>{tab.kind==='attention'?'内部计算':tab.kind==='rope'?'RoPE':tab.kind==='norm'?'Norm':'SwiGLU'}</strong></div>
      <button className="computation-return" onClick={returnParent}><ArrowLeft size={15}/>{tab.kind==='attention'||node.data.kind!=='attention'?'返回架构图':'返回 Attention'}</button>
      <div className="computation-mode"><button aria-pressed={mode==='actual'} onClick={()=>setMode('actual')}>配置维度</button><button aria-pressed={mode==='teaching'} onClick={()=>setMode('teaching')}>符号示例</button></div><button title="重置本页示例与展开状态" onClick={()=>{setDims({...teaching});setMode('teaching');setExpanded(new Set());}}><RotateCcw size={15}/></button>
    </header>
    <div className="computation-body"><aside className="computation-variables"><h2>变量与参数</h2><p>{mode==='actual'?'读取当前架构节点配置':'小维度示例，数值保持公式'}</p>
      {Object.entries(effective).map(([key,value])=><label key={key}><span>{({B:'B · 批大小',T:'T · 序列长度',D:'D · 隐藏维度',Hq:'Hq · 查询头',Hkv:'Hkv · KV 头',dh:'dh · 每头维度',P:'P · 历史长度',rotary:'旋转维度',theta:'θ · 频率底数',I:'I · FFN 中间维度'} as Record<string,string>)[key]}</span><input type="number" aria-label={`计算参数 ${key}`} value={value} disabled={mode==='actual'} onChange={e=>setDims(d=>({...d,[key]:Number(e.target.value)}))}/></label>)}
      {tab.kind==='attention'&&<><label><span>QK-Norm</span><input type="checkbox" aria-label="启用 QK-Norm" checked={options.norm} disabled={mode==='actual'} onChange={e=>setNorm(e.target.checked)}/></label><label><span>RoPE</span><input type="checkbox" aria-label="启用 RoPE" checked={options.rope} disabled={mode==='actual'} onChange={e=>setRope(e.target.checked)}/></label></>}<div className="computation-help">单击选中；双击或按 Enter 展开 / 进入。<br/>从左到右查看；拖动画布平移，滚轮缩放。</div>
      <h3>当前说明</h3>{graph.notes.map(s=><p className="computation-note" key={s}>{s}</p>)}
    </aside><div className="computation-stage" onKeyDownCapture={event=>{if(event.key==='Enter'&&selected&&!(event.target as HTMLElement).closest('button,input,select')){const n=graph.nodes.find(n=>n.id===selected);if(n){event.preventDefault();event.stopPropagation();openNode(n);}}}}><div className="computation-heading"><h1>{graph.title}</h1><span>公式 · 元素排列 · 形状变化</span><button onClick={()=>void flow.fitView({padding:.1,maxZoom:1})}><Maximize2 size={15}/>一图总览</button><button onClick={()=>{if(selected)void flow.fitView({nodes:[{id:selected}],minZoom:.75,maxZoom:1,padding:.5});else void flow.zoomTo(.85);}}>阅读大小</button></div>
      {error?<div className="computation-invalid" role="alert">{error}。请修改左侧参数后查看计算图。</div>:<CalculationInteraction.Provider value={{select:setSelected,activate:id=>{const n=graph.nodes.find(n=>n.id===id);if(n)openNode(n);}}}><ReactFlow<CalculationNode> key={tab.id} nodes={graph.nodes.map(n=>({...n,selected:n.id===selected,measured:measurements[n.id]}))} onNodesChange={measure} edges={graph.edges} nodeTypes={nodeTypes} nodesDraggable={false} nodesConnectable={false} edgesReconnectable={false} deleteKeyCode={null} autoPanOnNodeFocus={false} zoomOnDoubleClick={false} minZoom={.12} maxZoom={2} fitView fitViewOptions={{padding:.12,maxZoom:1}}
        onNodeClick={(_,n)=>setSelected(n.id)} onNodeDoubleClick={(_,n)=>openNode(n)} onPaneClick={()=>setSelected(null)} proOptions={{hideAttribution:true}}>
        <Background variant={BackgroundVariant.Dots} gap={22} size={1} color="#dbe4ee"/><Controls showInteractive={false}/>
      </ReactFlow></CalculationInteraction.Provider>}
      {selected&&!error&&<div className="computation-selected"><strong>{graph.nodes.find(n=>n.id===selected)?.data.title}</strong><button onClick={()=>{const n=graph.nodes.find(n=>n.id===selected);if(n)openNode(n);}}>{graph.nodes.find(n=>n.id===selected)?.data.drill?'进入内部计算':'展开 / 收起'}</button><code>{graph.nodes.find(n=>n.id===selected)?.data.shape}</code></div>}
    </div></div><footer className="computation-footer"><span>符号推导 · 不计算小数结果</span><span>{graph.nodes.length} 个节点 · {graph.edges.length} 条连接</span><span>来自 {node.data.label}</span></footer>
  </section>;
}
