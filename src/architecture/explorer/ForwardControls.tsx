import type {Dimensions} from '../computation/types';
import {forwardPhase} from './forward-step';
import TensorMath from './TensorMath';

export default function ForwardControls({dims,step,active,enabled,start,next,reset,locate,multiLayer=false}:{dims:Dimensions;step:number;active:boolean;enabled:boolean;start:()=>void;next:()=>void;reset:()=>void;locate:()=>void;multiLayer?:boolean}){
  if(!enabled)return <div className="tensor-forward-controls"><p>此架构没有可展开的 Attention 缓存。</p></div>;
  return <section className="tensor-forward-controls" aria-label="连续前向推演">
    <h3>连续前向</h3><strong className="tensor-forward-phase">{forwardPhase(dims)}</strong>
    <p>{multiLayer?'查看各层独立缓存在连续输入时的衔接，定位按钮打开第 1 层作对照。':'查看单层残差块在连续输入时，缓存和位置怎样衔接。'}每次“下一步”按新输入 1 个词推演。</p>
    <dl><div><dt>历史词位置</dt><dd><TensorMath latex={`P=${dims.P}`}/></dd></div><div><dt>本次输入词数</dt><dd><TensorMath latex={`T=${dims.T}`}/></dd></div><div><dt>本步新缓存长度</dt><dd><TensorMath latex={`P+T=${dims.P+dims.T}`}/></dd></div></dl>
    <div className="tensor-forward-transition" role="status" aria-label="缓存步状态"><span>{active?`已切换 ${step} 步`:'当前运行时示例'}</span><TensorMath latex={`${dims.P}\\xrightarrow{+${dims.T}}${dims.P+dims.T}`}/><small>新缓存 → 下一步历史缓存</small></div>
    <button onClick={start}>从空缓存开始</button><button disabled={dims.P+dims.T>10000000} onClick={next}>查看下一步（输入 1 词）</button><button onClick={locate}>定位缓存交接</button><button onClick={reset} disabled={!active}>恢复本次配置</button>
    <p>切换步骤同步更新 Q/K/V 形状、RoPE 位置和因果掩码。模型权重保持不变。</p>
  </section>;
}
