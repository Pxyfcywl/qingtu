import {Plus,Trash2,Copy,SlidersHorizontal} from 'lucide-react';
import {useState} from 'react';
import type {PartNode,PartData,Port,Wire,WireData} from './model';
type Props={node?:PartNode;edge?:Wire;nodes:PartNode[];patchNode:(patch:Partial<PartData>)=>void;patchEdge:(patch:Partial<WireData>,label?:string)=>void;removePort:(type:'inputs'|'outputs',id:string)=>void;duplicate:()=>void;remove:()=>void;onOpenCalculation:()=>void};
const names={tensor:'张量数据流',residual:'残差旁路',routing:'专家路由',state:'状态传递',annotation:'说明引线'};
export default function ArchitectureInspector({node,edge,nodes,patchNode,patchEdge,removePort,duplicate,remove,onOpenCalculation}:Props){
  const [parameterName,setParameterName]=useState('');
  const ports=(type:'inputs'|'outputs')=>{
    const list=node!.data[type];
    const edit=(index:number,patch:Partial<Port>)=>patchNode({[type]:list.map((p,i)=>i===index?{...p,...patch}:p)});
    return <section><h3>{type==='inputs'?'输入端口':'输出端口'}</h3>{list.map((p,i)=><div className="arch-port-row" key={p.id}>
      <input aria-label={`${type==='inputs'?'输入':'输出'}端口 ${i+1} 名称`} value={p.label} maxLength={40} onChange={e=>edit(i,{label:e.target.value})}/>
      <select aria-label={`端口 ${p.label} 方向`} value={p.side} onChange={e=>edit(i,{side:e.target.value as Port['side']})}><option value="top">上</option><option value="right">右</option><option value="bottom">下</option><option value="left">左</option></select>
      <button aria-label={`删除端口 ${p.label}`} title="删除端口及其连接" onClick={()=>removePort(type,p.id)}><Trash2 size={14}/></button>
    </div>)}<button className="arch-small-button" disabled={list.length>=16} onClick={()=>patchNode({[type]:[...list,{id:crypto.randomUUID(),label:`${type==='inputs'?'in':'out'} ${list.length+1}`,side:type==='inputs'?'left':'bottom'}]})}><Plus size={14}/>添加端口</button></section>;
  };
  return <aside className="arch-inspector" aria-label="架构属性面板"><header><strong>{node?'节点属性':edge?'连线属性':'属性面板'}</strong><SlidersHorizontal size={16}/></header>
    {!node&&!edge&&<div className="arch-inspector-empty"><SlidersHorizontal size={30}/><strong>选择一个组件或连线</strong><p>拖动端口建立连接。加法和乘法也是可以独立编辑的组件。</p></div>}
    {node&&<div className="arch-inspector-body"><div className="arch-selected-title"><span>{node.data.symbol||'◇'}</span><strong>{node.data.label}</strong><small>{node.data.kind}</small></div>
      <label>名称<input aria-label="组件名称" value={node.data.label} maxLength={200} onChange={e=>patchNode({label:e.target.value})}/></label>
      {['attention','rope','norm','ffn'].includes(node.data.kind)&&<button className="arch-calculation-button" onClick={onOpenCalculation}>打开内部计算图 ↗</button>}
      <section><h3>组件配置</h3>{Object.entries(node.data.params).map(([key,value])=><label key={key}>{key}<input aria-label={`配置 ${key}`} value={value} onChange={e=>patchNode({params:{...node.data.params,[key]:e.target.value}})}/></label>)}<div className="arch-port-row"><input aria-label="新配置项名称" placeholder="自定义参数名" value={parameterName} maxLength={40} onChange={e=>setParameterName(e.target.value)}/><button aria-label="添加配置项" disabled={!parameterName.trim()||Object.hasOwn(node.data.params,parameterName.trim())||Object.keys(node.data.params).length>=100} onClick={()=>{patchNode({params:{...node.data.params,[parameterName.trim()]:''}});setParameterName('');}}><Plus size={16}/></button></div></section>
      {ports('inputs')}{ports('outputs')}
      <section><h3>外观</h3><label>形状<select aria-label="组件形状" value={node.data.shape} onChange={e=>patchNode({shape:e.target.value as PartData['shape']})}><option value="box">圆角矩形</option><option value="circle">圆形算子</option></select></label>{node.data.shape==='circle'&&<label>符号<input aria-label="算子符号" value={node.data.symbol} maxLength={3} onChange={e=>patchNode({symbol:e.target.value})}/></label>}<label>颜色<select aria-label="组件颜色" value={node.data.color} onChange={e=>patchNode({color:e.target.value})}><option value="blue">浅蓝</option><option value="green">薄荷绿</option><option value="purple">浅紫</option><option value="gray">中性灰</option></select></label></section>
      <div className="arch-inspector-actions"><button onClick={duplicate}><Copy size={15}/>复制组件</button><button onClick={remove}><Trash2 size={15}/>删除组件</button></div>
    </div>}
    {edge&&<div className="arch-inspector-body"><div className="arch-selected-title"><span>↗</span><strong>{names[edge.data!.semantic]}</strong></div><label>标签<input aria-label="连线标签" value={String(edge.label??'')} onChange={e=>patchEdge({},e.target.value)}/></label>
      <label>语义<select aria-label="连线语义" value={edge.data!.semantic} onChange={e=>patchEdge({semantic:e.target.value as WireData['semantic']})}>{Object.entries(names).map(([v,s])=><option key={v} value={v}>{s}</option>)}</select></label>
      <label>路径<select aria-label="连线路径" value={edge.data!.path} onChange={e=>patchEdge({path:e.target.value as WireData['path']})}><option value="orthogonal">直角折线</option><option value="straight">直线</option><option value="bezier">曲线</option></select></label>
      <label>线型<select aria-label="连线线型" value={edge.data!.stroke} onChange={e=>patchEdge({stroke:e.target.value as WireData['stroke']})}><option value="solid">实线</option><option value="dashed">虚线</option><option value="dotted">点线</option></select></label>
      <label className="arch-check"><input type="checkbox" checked={edge.data!.arrow} onChange={e=>patchEdge({arrow:e.target.checked})}/>终点箭头</label>
      {edge.data!.path==='orthogonal'&&<label>折线横坐标<input type="number" aria-label="折线横坐标" value={edge.data!.lane??''} placeholder="自动" onChange={e=>patchEdge({lane:e.target.value===''?undefined:Number(e.target.value)})}/></label>}
      <section><h3>连接端点</h3><p className="arch-endpoint">{nodes.find(n=>n.id===edge.source)?.data.label} → {nodes.find(n=>n.id===edge.target)?.data.label}</p><p className="arch-subtle">端口：{edge.sourceHandle} → {edge.targetHandle}</p></section>
      <button className="arch-small-button arch-danger" onClick={remove}><Trash2 size={15}/>删除连线</button>
    </div>}
  </aside>;
}
