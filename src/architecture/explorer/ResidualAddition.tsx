import {useEffect,useState,type ReactNode} from 'react';
import {ArrowUpRight,ChevronLeft,ChevronRight} from 'lucide-react';
import type {AdditionView} from './addition-rules';
import {clampAdditionIndices} from './addition-rules';
import {indexed,shapeLatex,tensorSymbol,tint} from './math-rules';
import TensorMath from './TensorMath';
import './residual-addition.css';

type Props={view:AdditionView;select:(id:string)=>void;matrix:(indices:number[],onSelect:(indices:number[])=>void)=>ReactNode};
const colors={main:'#397ccc',residual:'#188b77',output:'#536c90'};
const sessions=new Map<string,{selection:number[];matrixOpen:boolean}>();

export default function ResidualAddition({view,select,matrix}:Props){
  const saved=sessions.get(view.output.id);
  const [selection,setSelection]=useState(saved?.selection??[0,1,2]),[matrixOpen,setMatrixOpen]=useState(saved?.matrixOpen??false);
  const {sizes,main,residual,output}=view,indices=clampAdditionIndices(selection,sizes),[b,t,i]=indices;
  useEffect(()=>{setSelection(before=>clampAdditionIndices(before,sizes));},[sizes.join(',')]);
  useEffect(()=>{sessions.set(output.id,{selection:indices,matrixOpen});},[output.id,indices.join(','),matrixOpen]);
  const choose=(next:number[])=>setSelection(clampAdditionIndices(next,sizes));
  const start=Math.floor(i/4)*4,channels=Array.from({length:Math.min(4,sizes[2]-start)},(_,n)=>start+n);
  const alias=(branch:keyof typeof colors,index:number)=>`{\\color{${colors[branch]}}{${branch==='main'?'a':branch==='residual'?'r':'y'}_{${index}}}}`;
  const vector=(branch:keyof typeof colors)=>{
    const source=branch==='main'?main.item:branch==='residual'?residual.item:output;
    const label=branch==='main'?main.label:branch==='residual'?residual.label:'相加输出';
    return <section className={`residual-vector residual-vector-${branch}`} data-residual-vector={branch} data-source={source.id} aria-label={label}>
      <header><span><i/>{label}</span><TensorMath latex={shapeLatex(source)}/></header>
      {branch!=='output'?<button className="residual-origin" onClick={()=>select(source.id)} aria-label={`查看${label}来源`}>{branch==='main'?main.origin:residual.origin}<ArrowUpRight size={12}/></button>:<span className="residual-origin">两路同一位置相加，得到新的向量</span>}
      <div className="residual-vector-binding"><TensorMath latex={`${branch==='main'?'a':branch==='residual'?'r':'y'}=${tensorSymbol(source.name)}[${tint('b',String(b))},${tint('t',String(t))},:]`}/></div>
      <div className="residual-channels" style={{gridTemplateColumns:`repeat(${channels.length},minmax(0,1fr))`}}>{channels.map(channel=><button key={channel} data-channel={channel} aria-label={`${label} 通道 ${channel}`} aria-pressed={channel===i} onClick={()=>choose([b,t,channel])}><span>通道 {channel}</span><TensorMath latex={alias(branch,channel)}/>{channel===i&&<small>{branch==='output'?'选中结果':'参与相加'}</small>}</button>)}</div>
    </section>;
  };
  return <section className="residual-addition" aria-label="残差相加过程">
    <div className="residual-intro"><h3>同一个 token 的两条向量，按通道对齐相加</h3><p>每个输出通道只取两路输入的对应位置；其他位置也遵循同一规则。</p></div>
    <div className="residual-controls"><label>序列 b<input aria-label="相加序列 b" type="number" min={0} max={sizes[0]-1} value={b} onChange={e=>choose([Number(e.target.value),t,i])}/><small>/ {sizes[0]-1}</small></label><label>词位置 t<input aria-label="相加词位置 t" type="number" min={0} max={sizes[1]-1} value={t} onChange={e=>choose([b,Number(e.target.value),i])}/><small>/ {sizes[1]-1}</small></label><label>通道 i<input aria-label="相加通道 i" type="number" min={0} max={sizes[2]-1} value={i} onChange={e=>choose([b,t,Number(e.target.value)])}/><small>/ {sizes[2]-1}</small></label></div>
    <div className="residual-window"><span>通道 {start}–{start+channels.length-1}<small> / 每条向量共 {sizes[2]} 个通道</small></span><div><button aria-label="前一组通道" disabled={start===0} onClick={()=>choose([b,t,Math.max(0,i-4)])}><ChevronLeft size={14}/></button><button aria-label="后一组通道" disabled={start+4>=sizes[2]} onClick={()=>choose([b,t,Math.min(sizes[2]-1,i+4)])}><ChevronRight size={14}/></button></div></div>
    <div className="residual-inputs">{vector('main')}{vector('residual')}</div>
    <div className="residual-bridge"><svg viewBox="0 0 1000 74" preserveAspectRatio="none" role="img" aria-label={`两路输入的通道 ${i} 对齐相加`}><path d="M250 0V16Q250 28 270 28H480" className="residual-wire-main"/><path d="M750 0V16Q750 28 730 28H520" className="residual-wire-bypass"/><path d="M500 43V68M494 61L500 68L506 61" className="residual-wire-output"/></svg><span aria-hidden="true">+</span></div>
    {vector('output')}
    <div className="residual-selected-rule" aria-live="polite" data-testid="residual-selected-rule" data-indices={indices.join(',')}><span>选中通道 {i} · 两路输入 → 一个输出</span><div className="residual-alias-equation"><TensorMath latex={`${alias('output',i)}=${alias('main',i)}+${alias('residual',i)}`}/></div><div className="residual-exact-equation"><TensorMath latex={`${indexed(output,indices)}=${indexed(main.item,indices)}+${indexed(residual.item,indices)}`}/></div></div>
    <p className="residual-change-summary"><b>变化：</b>两路值逐通道相加，形成新张量；<b>形状：</b>批次、词位置与通道数保持一致。</p>
    <p className="residual-symbol-note">a、r、y 分别表示上面三条向量；格内显示元素符号。颜色区分分支来源。</p>
    <details className="residual-matrix-details" onToggle={e=>setMatrixOpen(e.currentTarget.open)}><summary>完整矩阵切片</summary>{matrixOpen&&matrix(indices,choose)}</details>
  </section>;
}
