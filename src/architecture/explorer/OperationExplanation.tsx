import type {TensorItem} from './model';
import {isInputReference,operationLabel} from './semantics';
import {tensorSymbol,readLengthLatex} from './math-rules';
import TensorMath from './TensorMath';
import TensorText from './TensorText';

export type OperationDescription={summary:string;steps:{label:string;latex:string}[]};
const s=(...values:number[])=>`[${values.join(',\\,')}]`;
const arrow='\\longrightarrow';

export function describeOperation(item:TensorItem):OperationDescription|null{
  if(item.explanation)return item.explanation;
  if(item.children)return null;
  const {kind,key,dims:d,branch,hiddenNorm}=item.context,H=branch==='Q'?d.Hq:d.Hkv,R=d.rotary/2,full=s(d.B,H,d.T,d.dh),half=s(d.B,H,d.T,R),paired=s(d.B,H,d.T,R,2);
  const steps:OperationDescription['steps']=[];
  const step=(label:string,latex:string)=>steps.push({label,latex});
  const done=(summary:string)=>({summary,steps});
  if(isInputReference(item)){
    step('同一张量',`${tensorSymbol(item.name)}=${tensorSymbol(item.inputs![0].name)}`);
    step('形状保持',`${s(...item.axes.map(a=>a.size))}${arrow}${s(...item.axes.map(a=>a.size))}`);
    return done('这里只是在模块边界给上游张量一个输入名称；没有重新计算，元素与排列顺序均保持不变。');
  }
  if(kind==='attention'&&/heads$/.test(key)){
    const heads=key[0]==='Q'?d.Hq:d.Hkv;
    step('原投影',s(d.B,d.T,heads*d.dh));
    step('拆分通道轴',`${s(d.B,d.T,heads*d.dh)}${arrow}${s(d.B,d.T,heads,d.dh)}`);
    step('交换词与头轴',`${s(d.B,d.T,heads,d.dh)}${arrow}${s(d.B,heads,d.T,d.dh)}`);
    step('对应原通道',`i_{\\mathrm{proj}}=h\\cdot ${d.dh}+i`);
    return done('先把投影通道拆成“头 × 每头通道”，再交换词位置轴与头轴；每个元素的数值保持不变。');
  }
  if(kind==='attention'&&key==='merge'){
    step('交换头与词轴',`${s(d.B,d.Hq,d.T,d.dh)}${arrow}${s(d.B,d.T,d.Hq,d.dh)}`);
    step('合并最后两轴',`${s(d.B,d.T,d.Hq,d.dh)}${arrow}${s(d.B,d.T,d.Hq*d.dh)}`);
    step('新通道索引',`i_{\\mathrm{merged}}=h\\cdot ${d.dh}+i`);
    return done('调整轴的顺序，再把各头的通道依次放到同一条通道轴；不进行元素之间的乘加。');
  }
  if(kind==='attention'&&/align$/.test(key)){
    const g=d.Hq/d.Hkv,query=Math.min(d.Hq-1,g);
    step('每组查询头数',`g=H_q/H_{kv}=${d.Hq}/${d.Hkv}=${g}`);
    step('来源头编号',`h_{kv}=\\lfloor h_q/g\\rfloor`);
    step('编号示例',`h_q=${query}\\quad\\Longrightarrow\\quad h_{kv}=\\lfloor ${query}/${g}\\rfloor=${Math.floor(query/g)}`);
    step('形状对齐',`${s(d.B,d.Hkv,d.P+d.T,d.dh)}${arrow}${s(d.B,d.Hq,d.P+d.T,d.dh)}`);
    return done('每个 KV 头供一组查询头共享。除法作用于查询头编号 $h_q$，用于寻找来源头；缓存仍保留 $H_{kv}$ 个头。');
  }
  if(kind==='attention'&&/cache$/.test(key)){
    step('历史与当前',`${key[0]}_{\\mathrm{cache}}=[${key[0]}_{\\mathrm{past}}\\mid ${key[0]}_{\\mathrm{current}}]_{\\text{词位置轴}}`);
    step('位置长度',`P+T=${d.P}+${d.T}=${d.P+d.T}`);
    step('输出形状',s(d.B,d.Hkv,d.P+d.T,d.dh));
    return done('将历史位置接在前面，当前位置接在后面；只延长词位置轴，输入元素的数值保持不变。');
  }
  if(kind==='attention'&&/next$/.test(key)){
    step('本步新缓存',`${tensorSymbol(item.name)}=${key[0]}_{\\mathrm{cache}}`);
    step('下一步输入',`${key[0]}_{\\mathrm{past}}^{\\mathrm{next}}=${tensorSymbol(item.name)}`);
    step('保持 KV 头数',s(d.B,d.Hkv,d.P+d.T,d.dh));
    return done('将本步新缓存交给下一次前向计算。沿用已有 K/V 数值，不更新模型权重；下一次只需计算新输入的 Q/K/V。');
  }
  if(kind==='attention'&&key==='nextPosition'){
    step('新缓存形状',readLengthLatex([d.B,d.Hkv,d.P+d.T,d.dh],2,'历史词位置长度'));
    step('下一起点',`P_{\\mathrm{next}}=P+T=${d.P}+${d.T}=${d.P+d.T}`);
    return done('新缓存包含历史和本步的全部位置。下一次 RoPE 与因果掩码使用这个长度作为位置起点。');
  }
  if(kind==='rope'){
    if(key==='tokenCount'){
      step('输入形状',readLengthLatex([d.B,H,d.T,d.dh],2,'词位置轴长度'));step('读取长度',`T=${d.T}`);
      return done('高亮部分是输入形状中的词位置轴长度；把这个长度记为 $T$。输入张量保持不变。');
    }
    if(key==='offset'&&item.inputs?.some(p=>p.id.endsWith('/Kpast'))){
      step('历史缓存形状',readLengthLatex([d.B,d.Hkv,d.P,d.dh],2,'历史词位置长度'));step('本步起点',`P=${d.P}`);
      return done('历史缓存记录了此前的位置。本步从历史长度 $P$ 开始编号；首次输入时缓存为空，$P=0$。');
    }
    if(key==='pair'){
      if(d.rotary<d.dh)step('取旋转区间',`${full}${arrow}${s(d.B,H,d.T,d.rotary)}`);
      step('拆分最后一轴',`${s(d.B,H,d.T,d.rotary)}${arrow}${paired}`);
      step('通道对应','i=2j+c,\\qquad c=0\\text{ 或 }1');
      return done('按当前模板的相邻配对，把通道 $(2j,2j+1)$ 归为一对。最后一轴拆成“通道对 $j$、对内分量 $c$”；数值和元素顺序保持不变。');
    }
    if(key==='u'||key==='v'){
      const second=key==='v';
      step('固定对内分量',`c=${second?1:0}`);step('取值对应',`${key}_{b,h,t,j}=Z_{b,h,t,2j${second?'+1':''}}`);
      step('移除固定轴',`${paired}${arrow}${half}`);
      return done(`取每对的第 ${second?'2':'1'} 个分量。被选中的元素直接沿用原值；固定了 $c$ 轴后，结果只保留 $[B,H,T,R]$ 四条轴。`);
    }
    if(key==='bc'||key==='bs'){
      const name=key==='bc'?'C':'S';step('扩维',`${s(d.T,R)}${arrow}${s(1,1,d.T,R)}`);
      step('共享同一系数',`${name}^{\\mathrm{broadcast}}_{b,h,t,j}=${name}_{t,j}`);
      return done('增加批次与头两个长度为 $1$ 的轴，便于后续按轴广播对齐。同一 $(t,j)$ 系数供不同批次、不同头使用，系数本身不变。');
    }
    if(key==='stack'){
      step('新增长度2的轴',`${half}\\;\\text{两路}${arrow}${paired}`);
      step('第一个分量',"Z'_{b,h,t,j,0}=u'_{b,h,t,j}");step('第二个分量',"Z'_{b,h,t,j,1}=v'_{b,h,t,j}");
      return done("把同一位置的 $u'$、$v'$ 放在一起，新增对内分量轴 $c$，长度为 $2$。这里组织已有结果，不再计算新的乘积。");
    }
    if(key==='merge'){
      step('合并最后两轴',`${paired}${arrow}${s(d.B,H,d.T,d.rotary)}`);step('通道长度',`d_r=R\\cdot 2=${R}\\cdot 2=${d.rotary}`);step('索引对应','i=2j+c');
      return done('把通道对轴 $j$ 和对内分量轴 $c$ 合并，恢复交错的通道顺序。保持刚算出的分量数值不变。');
    }
    if(key==='out'){
      step('接回尾部','Z_{\\mathrm{out}}=[Z_{\\mathrm{rot\,part}}\\mid Z_{\\mathrm{tail}}]_{\\text{通道轴}}');step('完整通道数',`d_r+(d_h-d_r)=${d.rotary}+${d.dh-d.rotary}=${d.dh}`);step('输出形状',full);
      return done('旋转部分接在前面，未参与旋转的尾部接在后面，恢复完整的每头通道数。');
    }
  }
  if(kind==='norm'&&key==='mean'){
    const n=hiddenNorm?d.D:d.dh;step('参与求均值的长度',`n=${n}`);step('最后一轴保留为1',`${hiddenNorm?s(d.B,d.T,n):full}${arrow}${hiddenNorm?s(d.B,d.T,1):s(d.B,H,d.T,1)}`);
    return done('只沿最后一轴求均值；保留该轴的位置，并把长度变为 $1$，便于后续与原输入逐位置对齐。');
  }
  return null;
}

export default function OperationExplanation({item,select}:{item:TensorItem;select:(id:string)=>void}){
  const description=describeOperation(item);if(!description)return null;
  return <section className="tensor-operation-explanation" aria-label="操作含义与维度变化"><h3>这一步做了什么 <span>{operationLabel(item)}</span></h3><p><TensorText text={description.summary}/></p><div className="tensor-operation-steps">{description.steps.map((step,i)=><div key={i}><span>{step.label}</span><TensorMath latex={step.latex}/></div>)}</div>{isInputReference(item)&&<button className="tensor-reference-source" onClick={()=>select(item.inputs![0].id)}>查看同一张量的上游来源 <TensorMath latex={tensorSymbol(item.inputs![0].name)}/> ↗</button>}</section>;
}
