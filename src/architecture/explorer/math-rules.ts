import type {TensorItem,TensorModel} from './model';
import type {Dimensions} from '../computation/types';
import {isInputReference} from './semantics';

export const axisColors={b:'#2674b8',h:'#0a8478',t:'#bd6712',s:'#a1732c',j:'#8551b6',i:'#b84f73',c:'#617995',neutral:'#60768c'};
export function axisColor(symbol:string){return axisColors[symbol as keyof typeof axisColors]??axisColors.neutral;}
export const tint=(symbol:string,latex:string)=>`{\\color{${axisColor(symbol)}}{${latex}}}`;
const txt=(value:string)=>value.replace(/[\\{}#$%&_~^]/g,c=>({'\\':'\\textbackslash{}','{':'\\{','}':'\\}','#':'\\#','$':'\\$','%':'\\%','&':'\\&','_':'\\_','~':'\\textasciitilde{}','^':'\\textasciicircum{}'}[c]!));
export function tensorSymbol(name:string){
  const numbered=name.match(/^([A-Za-z]+)_(\d+)$/);
  if(numbered)return `${numbered[1]}_{${numbered[2]}}`;
  if(/^W_[a-z]+ᵀ$/.test(name))return `W_{\\mathrm{${name.slice(2,-1)}}}^\\top`;
  const special:Record<string,string>={'θ':'\\theta','d_r':'d_r','ω':'\\omega','Φ':'\\Phi','ε':'\\varepsilon','γ':'\\gamma','X²':'X^2','u′':"u'",'v′':"v'",'W_Qᵀ':'W_Q^\\top','W_Kᵀ':'W_K^\\top','W_Vᵀ':'W_V^\\top','W_Oᵀ':'W_O^\\top','mean_square':'\\mu','mean_square + ε':'\\mu+\\varepsilon','SiLU(gate)':'\\operatorname{SiLU}(g)'};
  if(special[name])return special[name];
  if(/^[A-Za-z]+_[A-Za-z_]+$/.test(name)){const [first,...rest]=name.split('_');return `${first}_{\\mathrm{${rest.join('\\_')}}}`;}
  return /^[A-Za-z]$/.test(name)?name:`\\mathrm{${txt(name)}}`;
}
function numeric(value:number){const text=String(value),match=text.match(/^([\d.]+)e([+-]?\d+)$/i);return match?`${match[1]}\\times 10^{${Number(match[2])}}`:text;}
const dims=(...axes:string[])=>`[${axes.join(',\\,')}]`;
const change=(label:string)=>`\\xrightarrow{\\text{${label}}}`;
export function readLengthLatex(values:number[],axis:number,label:string){
  return `[${values.map((value,i)=>i===axis?`\\underbrace{\\boxed{${tint('t',String(value))}}}_{\\text{${label}}}`:String(value)).join(',\\,')}]`;
}
export function indexed(item:TensorItem,indices:number[],name=item.name){return `${tensorSymbol(name)}[${indices.map((n,i)=>tint(item.axes[i]?.symbol??'',String(n))).join(',\\,')}]`;}

export function shapeLatex(item:TensorItem){
  if(item.symbolicShape)return item.symbolicShape;
  return item.axes.length?`\\left[${item.axes.map(a=>tint(a.symbol,String(a.size))).join(',\\,')}\\right]`:item.shape==='标量'?'\\text{标量}':'\\varnothing';
}

export function ropeCoefficientLatex(d:Dimensions,kind:'omega'|'angles'|'cos'|'sin',t:number,j:number){
  const frequency=`\\frac{1}{${d.theta}^{2\\cdot ${tint('j',String(j))}/${tint('j',String(d.rotary))}}}`;
  if(kind==='omega')return frequency;
  const angle=`(${tint('t',String(d.P))}+${tint('t',String(t))})\\cdot ${frequency}`;
  return kind==='angles'?angle:`\\${kind}\\!\\left(${angle}\\right)`;
}

export function ropeInputLatex(item:TensorItem,indices:number[],channel:number){
  const ix=[indices[0]??0,indices[1]??0,indices[2]??0,channel],symbols=['b','h','t','i'];
  return `${tensorSymbol(item.context.branch+'_in')}[${ix.map((n,i)=>tint(symbols[i],String(n))).join(',\\,')}]`;
}

export function itemLatex(item:TensorItem):string[]|null{
  if(item.math?.length)return item.math;
  if(item.children)return null;
  const {kind,key,dims:d,branch}=item.context,B=tint('b','B'),T=tint('t','T'),H=tint('h','H'),R=tint('j','R'),dh=tint('i','d_h'),dr=tint('j','d_r'),t=tint('t','t'),j=tint('j','j');
  if(isInputReference(item))return [`${kind==='rope'&&key==='z'?'Z=':''}${tensorSymbol(item.name)}=${tensorSymbol(item.inputs![0].name)}`];
  if(kind==='architecture'&&key==='add'&&item.inputs?.length===2)return [`${tensorSymbol(item.name)}=${tensorSymbol(item.inputs[0].name)}+${tensorSymbol(item.inputs[1].name)}`];
  if(kind==='rope'){
    if(key==='tokenCount')return [readLengthLatex([d.B,branch==='Q'?d.Hq:d.Hkv,d.T,d.dh],2,'词位置轴长度'),`${T}=${tint('t',String(d.T))}`];
    if(key==='offset'&&item.inputs?.some(p=>p.id.endsWith('/Kpast')))return [readLengthLatex([d.B,d.Hkv,d.P,d.dh],2,'历史词位置长度'),`${tint('t','P')}=${tint('t',String(d.P))}`];
    if(key==='pair')return [d.rotary<d.dh?`\\text{取前 }${dr}\\text{ 个通道}`:`${dr}= ${dh}`,`${dims(B,H,T,dr)}${change('每两个通道成对')}${dims(B,H,T,R,'2')}`];
    if(key==='stack')return [`\\text{两路 }${dims(B,H,T,R)}`,`${change('新增长度为2的轴')}${dims(B,H,T,R,'2')}`];
    if(key==='merge')return [`${dims(B,H,T,R,'2')}${change('合并最后两轴')}${dims(B,H,T,dr)}`];
    const formulas:Record<string,string>={
      offset:`${tint('t','P')}=${tint('t',String(d.P))}`,
      tokenCount:`${T}=\\text{词位置轴长度}=${tint('t',String(d.T))}`,
      tokenIndex:`${t}=0,\\ldots,${T}-1`,
      theta:`\\theta=${d.theta}`,
      rotary:`${dr}=${tint('j',String(d.rotary))}`,
      pairCount:`${R}=\\frac{${dr}}{2}=${tint('j',String(d.rotary/2))}`,
      pairIndex:`${j}=0,\\ldots,${R}-1`,
      positions:`p_{${t}}=${tint('t','P')}+${t},\\quad 0\\le ${t}<${T}`,
      omega:`\\omega_{${j}}=\\frac{1}{\\theta^{2${j}/${dr}}}`,
      angles:`\\Phi_{${t},${j}}=p_{${t}}\\,\\omega_{${j}}`,
      cos:`C_{${t},${j}}=\\cos\\!\\left(\\Phi_{${t},${j}}\\right)`,
      sin:`S_{${t},${j}}=\\sin\\!\\left(\\Phi_{${t},${j}}\\right)`,
      bc:`${dims(T,R)}${change('增加批次与头的单例轴')}${dims('1','1',T,R)}`,bs:`${dims(T,R)}${change('增加批次与头的单例轴')}${dims('1','1',T,R)}`,
      z:`${branch}_{\\mathrm{in}}[b,h,${t},i]`,
      u:`u_{b,h,${t},${j}}=Z_{b,h,${t},2${j}}`,v:`v_{b,h,${t},${j}}=Z_{b,h,${t},2${j}+1}`,
      uC:'uC=u\\odot C',vS:'vS=v\\odot S',uS:'uS=u\\odot S',vC:'vC=v\\odot C',
      up:"u'=u\\odot C-v\\odot S",vp:"v'=u\\odot S+v\\odot C",
      tail:`Z_{\\mathrm{tail}}[b,h,${t},i]=Z[b,h,${t},${dr}+i]`,out:'Z_{\\mathrm{out}}=[Z_{\\mathrm{rot\,part}}\\mid Z_{\\mathrm{tail}}]_{\\text{通道轴}}',
    };
    return formulas[key]?[formulas[key]]:null;
  }
  if(kind==='attention'){
    if(/next$/.test(key))return [`${tensorSymbol(item.name)}=${key[0]}_{\\mathrm{cache}}`];
    if(key==='nextPosition')return [`P_{\\mathrm{next}}=P+T=${d.P}+${d.T}=${tint('t',String(d.P+d.T))}`];
    if(['Qp','Kp','Vp'].includes(key))return [`${key[0]}_0=XW_${key[0]}^\\top`];
    if(/heads$/.test(key)){const heads=tint('h',key[0]==='Q'?'H_q':'H_{kv}');return [dims(B,T,`${heads}${dh}`),`${change('拆分通道轴')}${dims(B,T,heads,dh)}`,`${change('交换词位置轴与头轴')}${dims(B,heads,T,dh)}`];}
    if(/past$/.test(key))return [`${key[0]}_{\\mathrm{past}}`];
    if(/cache$/.test(key))return [`${key[0]}_{\\mathrm{cache}}=[${key[0]}_{\\mathrm{past}}\\mid ${key[0]}_{\\mathrm{current}}]_{\\text{词位置轴}}`,`${tint('t','P')}+${T}\\text{ 个词位置}`];
    if(/align$/.test(key))return [`g=H_q/H_{kv}=${d.Hq/d.Hkv}`,`h_{kv}=\\left\\lfloor ${tint('h','h_q')}/g\\right\\rfloor`];
    if(key==='merge')return [dims(B,tint('h','H_q'),T,dh),`${change('交换头轴与词位置轴')}${dims(B,T,tint('h','H_q'),dh)}`,`${change('合并头与通道')}${dims(B,T,`${tint('h','H_q')}${dh}`)}`];
    const formulas:Record<string,string| string[]>={x:'X',Qw:'W_Q^\\top',Kw:'W_K^\\top',Vw:'W_V^\\top',wo:'W_O^\\top',scores:`L=\\frac{QK^\\top}{\\sqrt{${dh}}}`,mask:`M_{${t},${tint('s','s')}}=\\begin{cases}0 & s\\le P+t\\\\-\\infty & s>P+t\\end{cases}`,softmax:'A_{t,s}=\\frac{\\exp(L_{t,s}+M_{t,s})}{\\sum_k\\exp(L_{t,k}+M_{t,k})}',weighted:'O=AV',out:'Y=ZW_O^\\top'};
    const formula=formulas[key];return formula?Array.isArray(formula)?formula:[formula]:null;
  }
  if(kind==='norm'){
    const formulas:Record<string,string>={x:'X',square:'X^2=X\\odot X',mean:'\\mu=\\frac{1}{n}\\sum_{k=0}^{n-1}x_k^2',eps:`\\varepsilon=${numeric(Number(item.formula.split('=').at(-1)))}`,stable:'\\mu+\\varepsilon',rsqrt:'r=\\frac{1}{\\sqrt{\\mu+\\varepsilon}}',normalize:'\\widehat X=X\\odot r',gamma:'\\gamma=[\\gamma_0,\\ldots,\\gamma_{n-1}]',out:'Y=\\widehat X\\odot\\gamma'};
    return formulas[key]?[formulas[key]]:null;
  }
  if(kind==='ffn'){
    if(key.endsWith('Weight'))return [tensorSymbol(item.name)];
    const formulas:Record<string,string>={x:'X',gate:'g=XW_{\\mathrm{gate}}^\\top',up:'u=XW_{\\mathrm{up}}^\\top',silu:'\\operatorname{SiLU}(g)=\\frac{g}{1+\\exp(-g)}',mul:'h=\\operatorname{SiLU}(g)\\odot u',out:'Y=hW_{\\mathrm{down}}^\\top'};
    return formulas[key]?[formulas[key]]:null;
  }
  return null;
}

export function elementLatex(model:TensorModel,item:TensorItem,indices:number[]):string{
  if(item.element)return `${indexed(item,indices)}=${item.element(indices)}`;
  const {kind,key,dims:d,branch,hiddenNorm}=item.context,[b=0,h=0,t=0,i=0,c=0]=indices,lhs=indexed(item,indices),at=(name:string,ix:number[],symbols?:string[])=>`${tensorSymbol(name)}[${ix.map((n,a)=>tint(symbols?.[a]??item.axes[a]?.symbol??'',String(n))).join(',\\,')}]`;
  if(isInputReference(item))return `${lhs}=${at(item.inputs![0].name,indices)}`;
  if(kind==='rope'){
    if(['offset','tokenCount','theta','rotary','pairCount'].includes(key))return itemLatex(item)![0];
    if(key==='tokenIndex')return `${lhs}=${tint('t',String(b))}`;
    if(key==='pairIndex')return `${lhs}=${tint('j',String(h))}`;
    if(key==='positions')return `${lhs}=${tint('t',String(d.P))}+${tint('t',String(b))}`;
    if(key==='omega'||key==='angles'||key==='cos'||key==='sin')return `${lhs}=${ropeCoefficientLatex(d,key,b,h)}`;
    if(key==='bc'||key==='bs')return `${lhs}=${at(key==='bc'?'C':'S',[t,i],['t','j'])}`;
    const z=(channel:number)=>ropeInputLatex(item,[b,h,t,i],channel);
    if(key==='z')return z(i);
    if(key==='pair')return `${lhs}=${z(2*i+c)}`;
    if(key==='u'||key==='v')return `${lhs}=${z(2*i+(key==='v'?1:0))}`;
    const U=at('u',indices),V=at('v',indices),C=at('C',[t,i],['t','j']),S=at('S',[t,i],['t','j']);
    if(['uC','vS','uS','vC'].includes(key))return `${lhs}=${key[0]==='u'?U:V}\\cdot ${key[1]==='C'?C:S}`;
    if(key==='up'||key==='vp')return `${lhs}=${key==='up'?`${U}\\cdot ${C}-${V}\\cdot ${S}`:`${U}\\cdot ${S}+${V}\\cdot ${C}`}`;
    if(key==='stack')return `${lhs}=${at(c===0?'u′':'v′',[b,h,t,i],['b','h','t','j'])}`;
    if(key==='merge')return `${lhs}=${at('Z_rot_pairs',[b,h,t,Math.floor(i/2),i%2],['b','h','t','j','c'])}`;
    if(key==='tail')return `${lhs}=${z(d.rotary+i)}`;
    if(key==='out')return `${lhs}=${i<d.rotary?at(`${branch}_rot_part`,indices):at('Z_tail',[b,h,t,i-d.rotary])}`;
  }
  if(kind==='attention'){
    if(/next$/.test(key))return `${lhs}=${at(key[0]+'_cache',indices)}`;
    if(key==='nextPosition')return `P_{\\mathrm{next}}=${d.P}+${d.T}=${d.P+d.T}`;
    if(['Qp','Kp','Vp'].includes(key))return `${lhs}=\\sum_{k=0}^{${d.D-1}} X[${tint('b',String(b))},${tint('t',String(h))},k]\\,W_${key[0]}^\\top[k,${tint('i',String(t))}]`;
    if(/heads$/.test(key))return `${lhs}=${at(key[0]+'_proj',[b,t,h*d.dh+i],['b','t','i'])}`;
    if(/cache$/.test(key)){const current=model.links.find(e=>e.target===item.id&&e.port==='当前'),name=t<d.P?key[0]+'_past':current?model.items.get(current.source)!.name:key[0];return `${lhs}=${at(name,[b,h,t<d.P?t:t-d.P,i],['b','h','t','i'])}`;}
    if(/align$/.test(key))return `${lhs}=${at(key[0]+'_cache',[b,Math.floor(h/(d.Hq/d.Hkv)),t,i])}`;
    if(key==='scores')return `${lhs}=\\frac{1}{\\sqrt{${d.dh}}}\\sum_{k=0}^{${d.dh-1}} Q[${b},${h},${t},k]\\,K_{\\mathrm{shared}}[${b},${h},${i},k]`;
    if(key==='mask')return `${lhs}=${h<=d.P+b?'0':'-\\infty'}`;
    if(key==='softmax')return `${lhs}=\\frac{\\exp(L[${b},${h},${t},${i}]+M[${t},${i}])}{\\sum_{s=0}^{${d.P+d.T-1}}\\exp(L[${b},${h},${t},s]+M[${t},s])}`;
    if(key==='weighted')return `${lhs}=\\sum_{s=0}^{${d.P+d.T-1}} A[${b},${h},${t},s]\\,V_{\\mathrm{shared}}[${b},${h},s,${i}]`;
    if(key==='merge')return `${lhs}=${at('O_heads',[b,Math.floor(t/d.dh),h,t%d.dh],['b','h','t','i'])}`;
    if(key==='out')return `${lhs}=\\sum_{k=0}^{${d.Hq*d.dh-1}} O_{\\mathrm{merge}}[${b},${h},k]\\,W_O^\\top[k,${t}]`;
  }
  if(kind==='norm'){
    const prefix=hiddenNorm?indices.slice(0,2):indices.slice(0,3),channel=indices.at(-1)??0,n=hiddenNorm?d.D:d.dh,p=prefix.join(',');
    if(key==='square')return `${lhs}=X[${indices.join(',')}]^2`;
    if(key==='mean')return `${lhs}=\\frac{1}{${n}}\\sum_{k=0}^{${n-1}}X[${p},k]^2`;
    if(key==='stable')return `${lhs}=\\mu[${indices.join(',')}]+\\varepsilon`;
    if(key==='rsqrt')return `${lhs}=\\frac{1}{\\sqrt{\\mu[${indices.join(',')}]+\\varepsilon}}`;
    if(key==='normalize')return `${lhs}=X[${indices.join(',')}]\\,r[${p},0]`;
    if(key==='out')return `${lhs}=\\widehat X[${indices.join(',')}]\\,\\gamma[${channel}]`;
  }
  if(kind==='ffn'){
    if(key==='gate'||key==='up')return `${lhs}=\\sum_{k=0}^{${d.D-1}}X[${b},${h},k]\\,W_{\\mathrm{${key}}}^\\top[k,${t}]`;
    if(key==='silu')return `${lhs}=\\frac{g[${indices.join(',')}]}{1+\\exp(-g[${indices.join(',')}])}`;
    if(key==='mul')return `${lhs}=\\operatorname{SiLU}(g[${indices.join(',')}])\\,u[${indices.join(',')}]`;
    if(key==='out')return `${lhs}=\\sum_{k=0}^{${d.I-1}}h[${b},${h},k]\\,W_{\\mathrm{down}}^\\top[k,${t}]`;
  }
  const sources=model.links.filter(e=>e.target===item.id).map(e=>model.items.get(e.source)!);
  if(kind==='architecture'&&key==='add'&&sources.length===2)return `${lhs}=${indexed(sources[0],indices)}+${indexed(sources[1],indices)}`;
  return lhs;
}

// A cell already identifies its output through its row/column coordinates.
// Remove only its exact leading assignment; keep '=' inside sums or cases intact.
export function elementExpressionLatex(model:TensorModel,item:TensorItem,indices:number[]){
  const formula=elementLatex(model,item,indices),assignment=indexed(item,indices)+'=';
  return formula.startsWith(assignment)?formula.slice(assignment.length):formula;
}

export function elementMathSteps(item:TensorItem,indices:number[]):{label:string;latex:string}[]|null{
  const {kind,key,dims:d}=item.context,[t=0,j=0]=indices;
  if(kind!=='rope'||!['angles','cos','sin'].includes(key))return null;
  const ti=tint('t',String(t)),ji=tint('j',String(j)),pos=`p[${ti},0]`,freq=`\\omega[0,${ji}]`,angle=`\\Phi[${ti},${ji}]`;
  const steps=[{label:'位置',latex:`${pos}=${tint('t',String(d.P))}+${ti}`},{label:'频率',latex:`${freq}=\\frac{1}{${d.theta}^{2\\cdot ${ji}/${tint('j',String(d.rotary))}}}`},{label:'角度',latex:`${angle}=${pos}\\cdot ${freq}`}];
  if(key!=='angles')steps.push({label:key==='cos'?'余弦':'正弦',latex:`${key==='cos'?'C':'S'}[${ti},${ji}]=\\${key}(${angle})`});return steps;
}

export type DimensionBinding={symbol:string;latex:string;value:number;axis:string;meaning:string;origin:string};
export function dimensionBindings(item:TensorItem):DimensionBinding[]{
  const {dims:d,kind,key,branch}=item.context,used=item.detail&&['pair','merge','transpose','stack'].includes(item.detail)||kind==='architecture'&&key==='input';
  if(!used)return [];
  const bindings:DimensionBinding[]=[{symbol:'B',latex:'B',value:d.B,axis:'b',meaning:'批大小',origin:'来自输入第 0 轴：同时处理的序列条数；当前为运行时示例值。'},{symbol:'T',latex:'T',value:d.T,axis:'t',meaning:'当前序列长度',origin:'来自输入中的 token 数；当前为运行时示例值，不等同于汉字数。'}];
  if(kind==='attention'&&/heads$/.test(key)){const q=key[0]==='Q';bindings.push({symbol:q?'Hq':'Hkv',latex:q?'H_q':'H_{kv}',value:q?d.Hq:d.Hkv,axis:'h',meaning:q?'查询头数':'KV 头数',origin:'来自模型的注意力头数配置。'},{symbol:'dh',latex:'d_h',value:d.dh,axis:'i',meaning:'每头通道数',origin:'来自模型配置；分头前的投影通道数等于头数乘以每头通道数。'});}
  else if(kind==='rope')bindings.push({symbol:'H',latex:'H',value:branch==='Q'?d.Hq:d.Hkv,axis:'h',meaning:`${branch} 分支头数`,origin:'沿用上游分头结果。'},{symbol:'R',latex:'R',value:d.rotary/2,axis:'j',meaning:'旋转维度对数',origin:`旋转通道数 ${d.rotary} 除以每对 2 个分量。`});
  return bindings;
}
