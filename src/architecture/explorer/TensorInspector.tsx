import {useEffect,useState} from 'react';
import {ArrowDownLeft,ArrowUpRight,SlidersHorizontal} from 'lucide-react';
import {boundary,type TensorItem,type TensorModel} from './model';
import {elementRule} from './elements';
import type {Dimensions} from '../computation/types';
import TensorMath from './TensorMath';
import RoutingExperiment from './RoutingExperiment';
import MatrixDerivation from './MatrixDerivation';
import ResidualAddition from './ResidualAddition';
import {additionView} from './addition-rules';
import TensorText from './TensorText';
import OperationExplanation,{describeOperation} from './OperationExplanation';
import {operationLabel} from './semantics';
import {axisColor,dimensionBindings,elementExpressionLatex,elementLatex,elementMathSteps,indexed,itemLatex,shapeLatex,tensorSymbol,tint} from './math-rules';

type Props={model:TensorModel;item?:TensorItem;select:(id:string)=>void;dims:Dimensions;actual:boolean;setDimension:(key:keyof Dimensions,value:number)=>void;startExperiment:()=>void;smallExample:()=>void;useActual:()=>void;parameterKeys?:(keyof Dimensions)[];error:string;onReturn:()=>void};
const labels:Record<keyof Dimensions,string>={B:'批大小 $B$',T:'序列长度 $T$',P:'历史长度 $P$',D:'隐藏维度 $D$',Hq:'查询头数 $H_q$',Hkv:'KV 头数 $H_{kv}$',dh:'每头通道数 $d_h$',rotary:'旋转通道数 $d_r$',theta:'频率底数 $\\theta$',I:'FFN 中间维度 $I$'};

function DimensionProvenance({model,item,select}:{model:TensorModel;item:TensorItem;select:(id:string)=>void}){
  const bindings=dimensionBindings(item);
  if(!bindings.length)return null;
  const inputs=[...new Set(model.links.filter(e=>e.target===item.id).map(e=>e.source))];
  const heads=item.context.kind==='attention'&&/heads$/.test(item.context.key);
  return <section className="tensor-dimension-origin" aria-label="维度含义与来源">
    <h3>这些维度从哪里来</h3>
    <p className="tensor-origin-summary"><TensorText text="$B$、$T$ 由输入批次和 token 数决定；拆轴和交换轴会沿用它们。此处使用运行时示例。"/></p>
    {inputs.map(id=>{const input=model.items.get(id)!;return <button className="tensor-origin-input" onClick={()=>select(id)} key={id}>输入 <b><TensorMath latex={tensorSymbol(input.name)}/></b><TensorMath latex={shapeLatex(input)}/><ArrowUpRight size={13}/></button>;})}
    <div className="tensor-dimension-bindings">{bindings.map(binding=><div key={binding.symbol} data-dimension={binding.symbol} style={{borderLeftColor:axisColor(binding.axis)}}><strong><TensorMath latex={`${tint(binding.axis,binding.latex)}=${tint(binding.axis,String(binding.value))}`}/><span>{binding.meaning}</span></strong><p><TensorText text={binding.origin}/></p></div>)}</div>
    {heads&&<div className="tensor-transpose-explanation"><strong>转置时交换了什么</strong><p><TensorText text="轴编号从 $0$ 开始：先得到 $[B,T,H,d_h]$，再交换编号 $1$、$2$ 的轴，成为 $[B,H,T,d_h]$。批次 $B$ 始终在第 $0$ 轴，词位置轴 $T$ 只改变位置。"/></p><p><TensorText text="大写 $B,T$ 表示轴长度，小写 $b,t$ 表示该轴上的元素索引。"/></p></div>}
  </section>;
}

function MatrixSlice({model,item,select,selection,onSelect}:{model:TensorModel;item:TensorItem;select:(id:string)=>void;selection?:number[];onSelect?:(indices:number[])=>void}){
  const rank=item.axes.length;
  const [rowAxis,setRowAxis]=useState(Math.max(0,rank-2)),[colAxis,setColAxis]=useState(Math.max(0,rank-1));
  const [fixed,setFixed]=useState<number[]>([]),[rowStart,setRowStart]=useState(0),[colStart,setColStart]=useState(0),[cell,setCell]=useState<number[]>([]),[expressions,setExpressions]=useState(true);
  useEffect(()=>{setRowAxis(Math.max(0,rank-2));setColAxis(Math.max(0,rank-1));setFixed(Array(rank).fill(0));setCell(Array(rank).fill(0));setRowStart(0);setColStart(0);setExpressions(true);},[item.id,rank]);
  useEffect(()=>{if(!selection)return;setFixed([...selection]);setCell([...selection]);setRowStart(Math.floor((selection[rowAxis]??0)/4)*4);setColStart(Math.floor((selection[colAxis]??0)/4)*4);},[item.id,selection?.join(','),rowAxis,colAxis]);
  if(!rank)return <div className="tensor-scalar">{itemLatex(item)?.map((latex,i)=><TensorMath latex={latex} key={i}/>)??item.formula}</div>;
  if(item.axes.some(a=>a.size===0))return <section className="tensor-empty-cache" aria-label="空缓存"><TensorMath latex={shapeLatex(item)}/><p>词位置轴长度为 0，当前没有历史缓存元素。本步 K/V 将构成第一份缓存。</p></section>;
  const row=Math.min(rowAxis,rank-1),col=Math.min(colAxis,rank-1),rows=rank<2?1:item.axes[row].size,cols=item.axes[col].size,rs=Math.min(rowStart,rows-1),cs=Math.min(colStart,cols-1);
  const clamp=(axis:number,value:number)=>Math.max(0,Math.min(item.axes[axis].size-1,Number.isFinite(value)?Math.floor(value):0));
  const indices=(r:number,c:number)=>item.axes.map((_,axis)=>axis===col?c:rank>1&&axis===row?r:clamp(axis,fixed[axis]??0));
  const chosen=item.axes.map((_,axis)=>clamp(axis,cell[axis]??0)),rule=elementRule(model,item,chosen),pattern=['cos','sin'].includes(item.context.key)||!!item.valueAt&&/\/(cos|sin)$/.test(item.id),steps=elementMathSteps(item,chosen);
  return <section className="tensor-slice" aria-label="张量切片与元素来源">
    <h3>矩阵切片 <small>{rank} 条轴 · 每次查看两条轴</small></h3>
    <div className="tensor-axis-selectors">
      {rank>1&&<label style={{color:axisColor(item.axes[row].symbol)}}><i style={{background:axisColor(item.axes[row].symbol)}}/>行<select aria-label="切片行轴" style={{color:axisColor(item.axes[row].symbol)}} value={row} onChange={e=>{const next=Number(e.target.value);setRowAxis(next);if(next===col)setColAxis(row);setRowStart(0);setColStart(0);}}>{item.axes.map((a,i)=><option value={i} key={i}>{a.name} {a.symbol}</option>)}</select></label>}
      <label style={{color:axisColor(item.axes[col].symbol)}}><i style={{background:axisColor(item.axes[col].symbol)}}/>列<select aria-label="切片列轴" style={{color:axisColor(item.axes[col].symbol)}} value={col} onChange={e=>{const next=Number(e.target.value);setColAxis(next);if(next===row)setRowAxis(col);setRowStart(0);setColStart(0);}}>{item.axes.map((a,i)=><option value={i} key={i}>{a.name} {a.symbol}</option>)}</select></label>
    </div>
    <div className="tensor-axis-color-key">{item.axes.map((a,i)=><span key={i} data-axis-color={a.symbol} style={{color:axisColor(a.symbol)}}><i style={{background:axisColor(a.symbol)}}/>{a.name} <b>{a.symbol}</b></span>)}</div>
    {item.context.kind==='rope'&&['angles','cos','sin','omega'].includes(item.context.key)&&<div className="tensor-rotation-binding"><TensorMath latex={`${tint('j','d_r')}=${tint('j',String(item.context.dims.rotary))},\\quad ${tint('j','R')}=${tint('j',String(item.context.dims.rotary/2))}`}/><span>每 2 个旋转通道组成一对</span></div>}
    <div className="tensor-fixed-axes">{item.axes.map((a,axis)=>axis!==col&&(rank<2||axis!==row)&&<label key={axis} style={{color:axisColor(a.symbol)}}>{a.name} {a.symbol}<input aria-label={`固定轴 ${a.symbol}`} type="number" min={0} max={a.size-1} value={clamp(axis,fixed[axis]??0)} onChange={e=>setFixed(before=>{const next=[...before];next[axis]=clamp(axis,Number(e.target.value));return next;})}/><small>/ {a.size-1}</small></label>)}</div>
    <div className="tensor-slice-starts">{rank>1&&<label style={{color:axisColor(item.axes[row].symbol)}}>起始行<input aria-label="切片起始行" type="number" min={0} max={rows-1} value={rs} onChange={e=>setRowStart(clamp(row,Number(e.target.value)))}/></label>}<label style={{color:axisColor(item.axes[col].symbol)}}>起始列<input aria-label="切片起始列" type="number" min={0} max={cols-1} value={cs} onChange={e=>setColStart(clamp(col,Number(e.target.value)))}/></label></div>
    <div className="tensor-matrix-mode" aria-label="矩阵内容"><button aria-label="矩阵显示计算式" aria-pressed={expressions} onClick={()=>setExpressions(true)}>计算式</button><button aria-label="矩阵显示符号" aria-pressed={!expressions} onClick={()=>setExpressions(false)}>符号</button></div>
    <MatrixDerivation item={item} view={{row,col,fixed,rowStart:rs,colStart:cs}} select={select} expressions={expressions}/>
    <div className="tensor-matrix-wrap"><table className={`tensor-matrix ${expressions?'tensor-matrix-expressions':''}`} aria-label={`${item.name} 矩阵切片`}>
      <thead><tr><th>{rank>1?<><span style={{color:axisColor(item.axes[row].symbol)}}>{item.axes[row].symbol}</span> \ </>:null}<span style={{color:axisColor(item.axes[col].symbol)}}>{item.axes[col].symbol}</span></th>{Array.from({length:Math.min(4,cols-cs)},(_,c)=><th key={c} style={{color:axisColor(item.axes[col].symbol)}}>{cs+c}</th>)}</tr></thead>
      <tbody>{Array.from({length:Math.min(4,rows-rs)},(_,r)=><tr key={r}><th style={{color:rank>1?axisColor(item.axes[row].symbol):undefined}}>{rank>1?rs+r:'值'}</th>{Array.from({length:Math.min(4,cols-cs)},(_,c)=>{
        const ix=indices(rs+r,cs+c),entry=elementRule(model,item,ix),selected=ix.every((n,i)=>n===chosen[i]),value=entry.value;
        return <td key={c}><button aria-label={`查看元素 ${item.name}[${ix.join(',')}]`} aria-pressed={selected} data-element={ix.join(',')} title={entry.formula} style={pattern&&value!==undefined?{background:value>=0?`rgba(49,119,203,${.06+Math.abs(value)*.22})`:`rgba(203,119,49,${.06+Math.abs(value)*.22})`}:undefined} onClick={()=>{setCell(ix);onSelect?.(ix);}}><TensorMath latex={expressions?elementExpressionLatex(model,item,ix):indexed(item,ix)} label={entry.formula}/></button></td>;
      })}</tr>)}</tbody>
    </table></div>
    <p className="tensor-slice-caption">{expressions?'格内直接显示计算式，可横向滚动查看；点击一格查看推导。':'格内保留符号，点击查看计算关系。'}索引从 0 开始。{pattern?'背景蓝 / 橙表示值的正 / 负；公式颜色与上方轴标签对应。':''}</p>
    <div className="tensor-element-rule" aria-live="polite"><h4>这一格如何得到 <code>[{chosen.join(', ')}]</code></h4><div className="tensor-element-formula-scroll" data-testid="element-formula" data-formula={rule.formula}><TensorMath latex={elementLatex(model,item,chosen)} label={rule.formula}/></div>
      {steps?steps.map((step,i)=><div className="tensor-rule-step" key={i}><span>{step.label}</span><TensorMath latex={step.latex}/></div>):rule.steps.map((step,i)=><p key={i}><TensorText text={step}/></p>)}
    </div>
  </section>;
}

export default function TensorInspector({model,item,select,dims,actual,setDimension,startExperiment,smallExample,useActual,parameterKeys,error,onReturn}:Props){
  const [parameterOpen,setParameterOpen]=useState(false),kind=item?.context.kind;
  const moePrefix=item?.id.match(/^(.*\/moe)(?:\/|$)/)?.[1];
  const routing=moePrefix?model.items.get(moePrefix)?.routing:undefined;
  const addition=item?additionView(model,item):null;
  const keys:(keyof Dimensions)[]=addition?['B','T','D']:kind==='rope'?['P','T','rotary','theta','dh']:kind==='ffn'?['B','T','D','I']:kind==='norm'?['B','T',item?.context.hiddenNorm?'D':'dh']:['B','T','P','D','Hq','Hkv','dh','rotary','theta'];
  const incoming=item?(item.children?boundary(model,item.id).incoming:model.links.filter(e=>e.target===item.id).map(e=>e.source)):[];
  const outgoing=item?(item.children?boundary(model,item.id).outgoing:model.links.filter(e=>e.source===item.id).map(e=>e.target)):[];
  const formulas=item?itemLatex(item):null;
  const list=(ids:string[],label:string)=><div className="tensor-relationship"><h3>{label}</h3>{[...new Set(ids)].map(id=>{const t=model.items.get(id)!;return <button key={id} onClick={()=>select(id)}><span><TensorMath latex={tensorSymbol(t.name)}/></span><small><TensorMath latex={shapeLatex(t)}/></small><ArrowUpRight size={13}/></button>;})}{!ids.length&&<p>当前边界没有{label.includes('输入')?'外部输入':'后续输出'}</p>}</div>;
  return <section className="tensor-inspector tensor-detail-page" aria-label="张量计算页"><header><button className="tensor-return-graph" onClick={onReturn}>← 返回架构图</button><strong>{item?.children?'模块说明':item&&operationLabel(item)==='计算'?'张量计算':'张量说明'} / {item?.title}</strong><span>{actual?'模型配置':'参数实验'}</span></header><div className="tensor-inspector-scroll"><div className="tensor-detail-content">
    {item?<>
      <div className="tensor-inspector-title"><span className="tensor-eyebrow">{item.children?'展开保持外部输入输出关联':'沿计算关系追踪张量'}</span><h2>{item.title}</h2><code>{item.name}</code></div>
      <div className="tensor-inspector-formula">{formulas?formulas.map((latex,i)=><span className="tensor-formula-line" key={i}><TensorMath latex={latex}/></span>):item.formula}</div>
      {item.note&&<p className="tensor-variable-explanation"><TensorText text={item.note}/></p>}
      {!addition&&<div className="tensor-axis-chips">{item.axes.map((axis,i)=><span key={i} style={{color:axisColor(axis.symbol),borderColor:axisColor(axis.symbol)+'44'}}><b style={{color:axisColor(axis.symbol)}}>{axis.symbol}</b> {axis.name}<em style={{color:axisColor(axis.symbol)}}>{axis.size}</em></span>)}</div>}
      <OperationExplanation item={item} select={select}/>{moePrefix&&routing&&!routing.hash&&<RoutingExperiment key={moePrefix} config={routing} prefix={moePrefix} tokens={dims.T} inspect={select}/>}
      <DimensionProvenance model={model} item={item} select={select}/>
      {addition?<><p className="tensor-addition-simple">两路张量在同一批次、词位置和通道处相加，输出形状保持 <TensorMath latex={shapeLatex(item)}/>。</p><details className="tensor-optional-explanation"><summary>展开两路向量示例</summary><ResidualAddition key={item.id} view={addition} select={select} matrix={(selection,onSelect)=><MatrixSlice model={model} item={item} select={select} selection={selection} onSelect={onSelect}/>}/></details></>:!item.children&&(describeOperation(item)?<details className="tensor-optional-explanation"><summary>完整矩阵切片与元素对应</summary><MatrixSlice model={model} item={item} select={select}/></details>:<MatrixSlice model={model} item={item} select={select}/>)}
      {item.children&&<p className="tensor-inspector-note">这个模块可以在主图中展开。下面的张量引用与内部计算共用同一条依赖路径。</p>}
      <div className="tensor-detail-relationships">{list(incoming,'输入来源')}{list(outgoing,item.children?'边界输出':'后续使用')}</div>
    </>:<div className="tensor-inspector-welcome"><ArrowDownLeft size={24}/><h2>沿着一个张量看计算</h2><p>点击节点或张量标签，查看它的输入、形状和去向。</p><p>点击模块上的箭头，直接在当前画布展开内部结构。</p></div>}
    </div><section className="tensor-parameter-panel"><div className="tensor-view-mode"><button aria-pressed={actual} onClick={useActual}>模型配置</button><button aria-pressed={!actual} onClick={startExperiment}>参数实验</button></div><button className="tensor-parameter-heading" aria-label="参数与实验" aria-expanded={parameterOpen} onClick={()=>setParameterOpen(v=>!v)}><SlidersHorizontal size={16}/>参数与实验<span>{parameterOpen?'−':'+'}</span></button>{parameterOpen&&<>
      <p>{actual?'当前读取原架构配置；可以基于这些值开始参数实验。':'修改参数后，图中形状、切片与元素公式会一起更新。'}</p>{actual?<button className="tensor-experiment-button" onClick={startExperiment}>开始参数实验</button>:<button className="tensor-small-example" onClick={smallExample}>切换到小尺寸示例</button>}
      {(parameterKeys??keys).map(key=><label className="tensor-parameter-row" key={key}><span><TensorText text={labels[key]}/></span><input aria-label={`浏览参数 ${key}`} type="number" min={key==='P'?0:1} value={dims[key]} disabled={actual} onChange={e=>setDimension(key,Number(e.target.value))}/></label>)}
      {error&&<p role="alert" className="tensor-parameter-error">{error}</p>}<small className="tensor-parameter-footnote">B、T、P 是运行时示例。实验参数与原架构配置分别保留。</small>
    </>}</section>
  </div></section>;
}
