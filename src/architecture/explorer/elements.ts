import type {TensorItem,TensorModel} from './model';
import {isInputReference} from './semantics';

export type ElementRule={formula:string;steps:string[];value?:number;sourceIds:string[]};
const sub=(values:number[])=>'['+values.join(', ')+']';
export function elementRule(model:TensorModel,item:TensorItem,indices:number[]):ElementRule{
  if(item.element)return {formula:`${item.name}[${indices.join(', ')}] = ${item.element(indices)}`,steps:item.explanation?[item.explanation.summary]:[],value:item.valueAt?.(indices),sourceIds:item.inputs?.map(p=>p.id)??[]};
  const {kind,key,dims:d,branch,hiddenNorm}=item.context;
  const sources=model.links.filter(e=>e.target===item.id).map(e=>e.source);
  const result=(formula:string,steps:string[]=[],value?:number):ElementRule=>({formula,steps,value,sourceIds:sources});
  const [b=0,h=0,t=0,i=0,c=0]=indices;
  if(kind==='attention'&&key==='nextPosition')return result(`P_next = ${d.P} + ${d.T} = ${d.P+d.T}`,['下一步的历史长度等于本步拼接后的缓存长度。'],d.P+d.T);
  if(kind==='attention'&&/next$/.test(key))return result(`${item.name}${sub(indices)} = ${key[0]}_cache${sub(indices)}`,['同一份缓存供下一步继续使用，保留原 KV 头数。']);
  if(isInputReference(item))return result(`${item.name}${sub(indices)} = ${item.inputs![0].name}${sub(indices)}`,['这是同一上游张量在模块入口处的引用；元素、顺序与形状均保持不变。']);
  if(kind==='rope'){
    const R=d.rotary/2;
    if(key==='tokenIndex')return result(`t[${b}, 0] = ${b}`,['t 是当前输入中的词索引，从 0 开始；对应系数矩阵的行。'],b);
    if(key==='pairIndex')return result(`j[0, ${h}] = ${h}`,[`j 是通道对索引，对应系数矩阵的列；此处选择输入通道 (${2*h}, ${2*h+1})。`],h);
    const atomic:Record<string,number>={offset:d.P,tokenCount:d.T,theta:d.theta,rotary:d.rotary,pairCount:R};
    if(key in atomic)return result(item.formula,item.note?[item.note]:[],atomic[key]);
    if(key==='positions')return result(`p[${b}, 0] = P + ${b} = ${d.P} + ${b}`,[`第 ${b} 个当前词的位置；历史长度 P = ${d.P}`],d.P+b);
    if(key==='omega')return result(`ω[0, ${h}] = 1 / θ^(2 × ${h} / dᵣ)`,[`θ = ${d.theta}；dᵣ = ${d.rotary}`,`ω[0, ${h}] = 1 / ${d.theta}^(2 × ${h} / ${d.rotary})`],1/d.theta**(2*h/d.rotary));
    if(['angles','cos','sin'].includes(key)){
      const p=d.P+b,w=1/d.theta**(2*h/d.rotary),angle=p*w,inner=`(${d.P} + ${b}) × 1 / ${d.theta}^(2 × ${h} / ${d.rotary})`;
      const steps=[`位置：p[${b}, 0] = P + ${b} = ${d.P} + ${b}`,`频率：ω[0, ${h}] = 1 / θ^(2 × ${h} / dᵣ)`,`角度：Φ[${b}, ${h}] = p[${b}, 0] × ω[0, ${h}]`];
      return key==='angles'?result(`Φ[${b}, ${h}] = ${inner}`,steps,angle):result(`${key==='cos'?'C':'S'}[${b}, ${h}] = ${key}(${inner})`,[...steps,`${key==='cos'?'C':'S'}[${b}, ${h}] = ${key}(Φ[${b}, ${h}])`],key==='cos'?Math.cos(angle):Math.sin(angle));
    }
    if(['bc','bs'].includes(key))return result(`${key==='bc'?'C':'S'}_broadcast${sub(indices)} = ${key==='bc'?'C':'S'}[${t}, ${i}]`,['只增加长度为 1 的 batch/head 轴；后续逐元素运算按位置和维度对广播，不需要复制系数。']);
    const z=(channel:number)=>`${branch}_in[${b}, ${h}, ${t}, ${channel}]`;
    if(key==='z')return result(z(i),['这是模块边界传入的同一个张量；展开不会重新计算输入值。']);
    if(key==='pair')return result(`Z_pairs${sub(indices)} = ${z(2*i+c)}`,[`原通道索引 $2j+c=2\\cdot ${i}+${c}=${2*i+c}$。`,`旋转区间有 $R=${R}$ 对，每对 $2$ 个分量；拆轴保持元素顺序。`]);
    if(key==='u'||key==='v')return result(`${key}${sub(indices)} = ${z(2*i+(key==='v'?1:0))}`,[`通道对 $j=${i}$，取原通道 $2j${key==='v'?'+1':''}=${2*i+(key==='v'?1:0)}$。`]);
    const U=`u${sub(indices)}`,V=`v${sub(indices)}`,C=`C[${t}, ${i}]`,S=`S[${t}, ${i}]`;
    if(['uC','vS','uS','vC'].includes(key))return result(`${item.name}${sub(indices)} = ${key[0]==='u'?U:V} × ${key[1]==='C'?C:S}`,[`输入通道来自 ${z(2*i+(key[0]==='v'?1:0))}`,`系数取词位置 t=${t}、维度对 j=${i}；batch/head 轴共享同一个系数。`]);
    if(key==='up'||key==='vp')return result(key==='up'?`u′${sub(indices)} = ${U} × ${C} − ${V} × ${S}`:`v′${sub(indices)} = ${U} × ${S} + ${V} × ${C}`,[`u 来自 ${z(2*i)}`,`v 来自 ${z(2*i+1)}`,'这两个输出分量属于同一个通道对，使用相同位置和频率。']);
    if(key==='stack')return result(`Z_rot_pairs${sub(indices)} = ${c===0?'u′':'v′'}[${b}, ${h}, ${t}, ${i}]`,[`最后一轴 $c=${c}$ 选择${c===0?'第一个':'第二个'}旋转分量；只把两路结果放到新增末轴，不再做乘加。`]);
    if(key==='merge')return result(`${item.name}${sub(indices)} = Z_rot_pairs[${b}, ${h}, ${t}, ${Math.floor(i/2)}, ${i%2}]`,[`把 [维度对 j, 对内分量 c] 合并为通道 i = 2j+c；此处 i=${i}。`]);
    if(key==='tail')return result(`Z_tail${sub(indices)} = ${z(d.rotary+i)}`,['未旋转的通道直接保留。']);
    if(key==='out')return result(i<d.rotary?`${branch}_rot${sub(indices)} = ${branch}_rot_part${sub(indices)}`:`${branch}_rot${sub(indices)} = Z_tail[${b}, ${h}, ${t}, ${i-d.rotary}]`,[`通道 ${i} ${i<d.rotary?'落在旋转区间内':'属于未旋转尾部'}；concat 恢复原始通道长度。`]);
  }
  if(kind==='attention'){
    if(key==='x')return result(`X${sub(indices)}`,['来自上游模块的输入隐藏状态。']);
    if(['Qw','Kw','Vw','wo'].includes(key))return result(`${item.name}${sub(indices)}`,['模型的权重参数；此视图展示索引关系，不填入未加载的真实权重数值。']);
    if(['Qp','Kp','Vp'].includes(key))return result(`${item.name}${sub(indices)} = Σ(k=0…${d.D-1}) X[${b}, ${h}, k] × W_${key[0]}ᵀ[k, ${t}]`,['沿隐藏通道 k 做点积，保留 batch 和词位置。']);
    if(/heads$/.test(key))return result(`${item.name}${sub(indices)} = ${key[0]}_proj[${b}, ${t}, ${h*d.dh+i}]`,[`先将投影通道拆成 [头, 每头通道]，再交换头轴和词位置轴。`,`投影通道 = h × dh + i = ${h} × ${d.dh} + ${i}`]);
    if(/past$/.test(key))return result(`${item.name}${sub(indices)}`,['来自先前时间步的 KV 缓存。']);
    if(/cache$/.test(key))return result(`${item.name}${sub(indices)} = ${key[0]}${t<d.P?'_past':''}[${b}, ${h}, ${t<d.P?t:t-d.P}, ${i}]`,[`沿词位置轴拼接；位置 ${t} 来自${t<d.P?'历史缓存':'当前输入'}。`]);
    if(/align$/.test(key))return result(`${item.name}${sub(indices)} = ${key[0]}_cache[${b}, ${Math.floor(h/(d.Hq/d.Hkv))}, ${t}, ${i}]`,[`查询头 ${h} 对应 KV 头 floor(${h} / ${d.Hq/d.Hkv})；缓存仍只有 ${d.Hkv} 个 KV 头。`]);
    if(key==='scores')return result(`L${sub(indices)} = Σ(k=0…${d.dh-1}) Q[${b}, ${h}, ${t}, k] × K_shared[${b}, ${h}, ${i}, k] / √${d.dh}`,['收缩每头通道轴，得到每个查询位置与键位置之间的分数。']);
    if(key==='mask')return result(`M[${b}, ${h}] = ${h<=d.P+b?'0':'−∞'}`,[`允许键位置 s ≤ P+t；此处 ${h} ${h<=d.P+b?'≤':'>'} ${d.P}+${b}。`],h<=d.P+b?0:-Infinity);
    if(key==='softmax')return result(`A${sub(indices)} = exp(L[${b}, ${h}, ${t}, ${i}] + M[${t}, ${i}]) / Σ(s=0…${d.P+d.T-1}) exp(L[${b}, ${h}, ${t}, s] + M[${t}, s])`,['沿键位置 s 归一化；分母依赖同一行的全部允许位置。']);
    if(key==='weighted')return result(`O_heads${sub(indices)} = Σ(s=0…${d.P+d.T-1}) A[${b}, ${h}, ${t}, s] × V_shared[${b}, ${h}, s, ${i}]`,['对键位置求和，保留当前查询的词位置和每头通道。']);
    if(key==='merge')return result(`O_merge${sub(indices)} = O_heads[${b}, ${Math.floor(t/d.dh)}, ${h}, ${t%d.dh}]`,['将头轴和每头通道合并为一个通道轴。']);
    if(key==='out')return result(`Y_attn${sub(indices)} = Σ(k=0…${d.Hq*d.dh-1}) O_merge[${b}, ${h}, k] × W_Oᵀ[k, ${t}]`,['输出投影恢复隐藏维度 D。']);
  }
  if(kind==='norm'){
    const prefix=hiddenNorm?indices.slice(0,2):indices.slice(0,3),channel=indices.at(-1)??0,n=hiddenNorm?d.D:d.dh,prefixText=prefix.join(', ');
    if(key==='mean')return result(`mean_square${sub(indices)} = Σ(k=0…${n-1}) X[${prefixText}, k]² / ${n}`,['仅最后一轴参与归约，其他轴逐项独立；最后一轴的位置保留，长度变为 $1$。']);
    if(key==='square')return result(`X²${sub(indices)} = X${sub(indices)} × X${sub(indices)}`);
    if(key==='rsqrt')return result(`r${sub(indices)} = 1 / √(mean_square${sub(indices)} + ε)`);
    if(key==='normalize')return result(`X_norm${sub(indices)} = X${sub(indices)} × r[${prefixText}, 0]`);
    if(key==='out')return result(`${item.name}${sub(indices)} = X_norm${sub(indices)} × γ[${channel}]`,['同一个通道的缩放参数在其他轴上共享。']);
  }
  if(kind==='architecture'&&key==='add'&&sources.length===2)return result(`${item.name}${sub(indices)} = ${model.items.get(sources[0])!.name}${sub(indices)} + ${model.items.get(sources[1])!.name}${sub(indices)}`,['两路输入按相同索引逐元素相加。']);
  return result(`${item.name}${sub(indices)}`,item.formula===item.name?[]:[item.formula]);
}
