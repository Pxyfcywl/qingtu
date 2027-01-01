import type {TensorItem} from './model';
import {ropeMatrixDerivation,type MatrixWindow} from './matrix-rules';
import TensorMath from './TensorMath';
import {tensorSymbol,tint} from './math-rules';

export default function MatrixDerivation({item,view,select,expressions}:{item:TensorItem;view:MatrixWindow;select:(id:string)=>void;expressions:boolean}){
  const rule=ropeMatrixDerivation(item,view,expressions);if(!rule)return null;
  const target=(name:string)=>item.id.slice(0,item.id.lastIndexOf('/')+1)+({C:'cos',S:'sin','u′':'up','v′':'vp'}[name]??name);
  const block=(term:{name:string;latex:string},i:number)=><div className="tensor-equation-matrix" key={`${term.name}-${i}`}><button aria-label={`查看矩阵 ${term.name} 的来源`} onClick={()=>select(target(term.name))}><TensorMath latex={tensorSymbol(term.name)}/><small>↗</small></button><TensorMath latex={term.latex}/></div>;
  return <section className="tensor-matrix-derivation" aria-label="RoPE 矩阵运算展开">
    <h3>把输入矩阵代入公式</h3>
    <p>与下方切片共用行列轴与起点，预览最多 2 × 2 个元素。<b>⊙ 表示对应位置逐元素相乘。</b></p>
    <div className="tensor-equation-fixed">{rule.fixed.map(a=><TensorMath key={a.symbol} latex={`${tint(a.symbol,a.symbol)}=${tint(a.symbol,String(a.value))}`}/>)}<span>{expressions?'u、v 代入输入通道，C、S 代入位置与频率的生成公式。':rule.standard?'u、v 的下标省略这里固定的 batch / head。':''}{!rule.standard?'C、S 按词位置和维度对取值，沿 batch / head 广播。':''}</span></div>
    <div className="tensor-equation-scroll"><div className="tensor-matrix-equation" data-testid="matrix-operands">{rule.operands.map((term,i)=><div className="tensor-equation-term" key={i}>{i>0&&<TensorMath latex={i%2?'\\odot':rule.sign!}/>} {block(term,i)}</div>)}</div></div>
    <h4>逐格相乘</h4>
    <div className="tensor-equation-scroll"><div className="tensor-matrix-equation" data-testid="matrix-products"><TensorMath latex="="/>{rule.products.map((term,i)=><div className="tensor-equation-term" key={i}>{i>0&&<TensorMath latex={rule.sign!}/>} {block(term,i)}</div>)}</div></div>
    {rule.sign&&<><h4>{rule.sign==='-'?'相减':'相加'}得到输出矩阵</h4><div className="tensor-equation-scroll"><div className="tensor-matrix-equation" data-testid="matrix-result"><TensorMath latex="="/>{block(rule.result,4)}</div></div></>}
    <p className="tensor-slice-caption">每个输出格只使用同一位置的一对通道与对应的 C、S 系数；点击下方的格子可继续查看通道来源和系数生成公式。</p>
  </section>;
}
