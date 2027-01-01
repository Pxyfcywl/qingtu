import {MarkerType} from '@xyflow/react';
import {shape,type CalculationData,type CalculationGraph,type ComputationKind,type Dimensions} from './types';

export function buildCalculation(kind:ComputationKind,d:Dimensions,expanded:Set<string>,branch:'Q'|'K'='Q',hiddenNorm=false,options={norm:true,rope:true}):CalculationGraph{
  const graph:CalculationGraph={nodes:[],edges:[],title:'',notes:[]};
  const specs:{id:string;col:number;row:number;data:CalculationData}[]=[];
  const {B,T,D,Hq,Hkv,dh,P,rotary}=d,H=branch==='Q'?Hq:Hkv,R=rotary/2;
  const full=shape(B,H,T,dh),half=shape(B,H,T,R),pair=shape(B,H,T,R,2),cs=shape(1,1,T,R);
  const add=(id:string,col:number,row:number,title:string,formula:string,s:string,color:CalculationData['color']='blue',extra:Partial<CalculationData>={})=>{
    specs.push({id,col,row,data:{title,formula,shape:s,color,expanded:expanded.has(id),width:expanded.has(id)?390:225,inputs:['in'],...extra}});return id;
  };
  const edge=(from:string,to:string,port='in',label?:string)=>graph.edges.push({id:from+'>'+to+':'+port,type:'smoothstep',source:from,target:to,sourceHandle:'out',targetHandle:port,label,markerEnd:{type:MarkerType.ArrowClosed,color:'#8193ab'},style:{stroke:'#8193ab',strokeWidth:1.5},pathOptions:{borderRadius:8,offset:30}});
  if(kind==='rope'){
    graph.title=`RoPE · ${branch} 分支符号计算图`;
    add('offset',0,-3,'起始位置 P',`P = ${P}`,'标量','blue',{inputs:[],note:'运行时位置偏移：本段输入前已处理的 token 数；不是额外的张量轴。'});
    add('tokenCount',0,-2,'当前词数 T',`输入形状 ${full} → T = ${T}`,'标量','blue',{note:'高亮的长度对应词位置轴；读取该长度得到 $T$，输入张量保持不变。'});
    add('tokenIndex',1,-2,'词索引 t','t = 0, …, T−1',shape(T,1),'blue',{note:'当前输入中的词索引，从 0 开始；是位置矩阵的行索引。'});
    add('theta',0,-1,'频率底数 θ',`θ = ${d.theta}`,'标量','purple',{inputs:[],note:'来自模型 RoPE 配置；控制不同通道对的旋转频率。'});
    add('rotary',0,0,'旋转通道数 dᵣ',`dᵣ = ${rotary}`,'标量','purple',{inputs:[],note:`来自模型配置；每头参与旋转的通道数 $d_r$ 为偶数，且满足 $d_r\\le d_h=${dh}$。`});
    add('pairCount',1,-1,'通道对数 R','R = dᵣ / 2','标量','purple',{note:'每 $2$ 个通道组成一对；$R$ 表示参与旋转的通道对总数。'});
    add('pairIndex',2,-1,'通道对索引 j','j = 0, …, R−1',shape(1,R),'purple',{note:'$j$ 是通道对索引，不是行索引；相邻配对时选择通道 $(2j,2j+1)$，对应系数矩阵的列。'});
    edge('z','tokenCount','in','读取词轴长度');edge('tokenCount','tokenIndex');edge('rotary','pairCount');edge('pairCount','pairIndex');
    add('positions',2,-2,'位置 p',`p = [${P}, …, ${P+T-1}]`,shape(T,1),'blue',{inputs:['P','t'],note:'将起始位置 $P$ 加到每个词索引 $t$ 上，得到绝对位置 $p_t$；形状为 $[T,1]$。'});
    edge('offset','positions','P');edge('tokenIndex','positions','t');
    add('omega',3,-1,'频率 ω','ωⱼ = 1 / θ^(2j/dᵣ)',shape(1,R),'purple',{inputs:['θ','j','dᵣ'],note:'每个通道对 $j$ 使用一个角频率；位置前进 $1$ 时，该对旋转 $\\omega_j$ 弧度。形状为 $[1,R]$。'});
    edge('theta','omega','θ');edge('pairIndex','omega','j');edge('rotary','omega','dᵣ');
    add('angles',4,0,'角度 Φ','Φₜⱼ = pₜ ωⱼ',shape(T,R),'purple',{inputs:['p','ω'],entries:Array.from({length:Math.min(T,2)},(_,t)=>Array.from({length:Math.min(R,2)},(_,j)=>`${t===0?'P':`(P+${t})`}ω${j}`)),note:'位置列向量 $[T,1]$ 与频率行向量 $[1,R]$ 做外积；每一格对应一个词、一个通道对的旋转角度。'});
    edge('positions','angles','p');edge('omega','angles','ω');
    add('cos',2,0,'余弦 C','Cₜⱼ = cos(Φₜⱼ)',shape(T,R),'purple',{note:'对旋转角度 $\\Phi_{t,j}$ 求余弦；$t$ 为词位置行，$j$ 为通道对列。不同批次和头共享这些系数。'});
    add('sin',2,1,'正弦 S','Sₜⱼ = sin(Φₜⱼ)',shape(T,R),'purple',{note:'对旋转角度 $\\Phi_{t,j}$ 求正弦；与余弦 $C$ 形状相同，按位置和通道对参与旋转。'});edge('angles','cos');edge('angles','sin');
    add('bc',3,0,'扩维并广播 C','[T,R] → 增加两个长度为1的轴 → [1,1,T,R]',cs,'purple',{detail:'broadcast',note:'增加批次轴与头轴；同一 $(t,j)$ 系数保持原值，供不同批次与头共享。'});
    add('bs',3,1,'扩维并广播 S','[T,R] → 增加两个长度为1的轴 → [1,1,T,R]',cs,'purple',{detail:'broadcast',note:'增加批次轴与头轴；同一 $(t,j)$ 系数保持原值，供不同批次与头共享。'});edge('cos','bc');edge('sin','bs');
    add('z',0,3,options.norm?'输入 Z（来自 Norm）':'输入 Z（分头后的 Q/K）','Z[b,h,t,:]',full);
    add('pair',1,3,'拆分通道为相邻对',`[B,H,T,${rotary}] → 每两个通道成对 → [B,H,T,${R},2]`,pair,'blue',{detail:'pair',note:'只组织已有元素；相邻通道 $(2j,2j+1)$ 归为一对，数值保持不变。'});edge('z','pair');
    add('u',2,3,'取每对第一分量 u','u[b,h,t,j] = Z[b,h,t,2j]',half,'blue',{detail:'split',note:'固定对内分量 $c=0$，取原通道 $2j$；直接沿用该元素的值。',entries:[Array.from({length:Math.min(R,2)},(_,j)=>`z${2*j}`)]});
    add('v',2,4,'取每对第二分量 v','v[b,h,t,j] = Z[b,h,t,2j+1]',half,'green',{detail:'split',note:'固定对内分量 $c=1$，取原通道 $2j+1$；直接沿用该元素的值。',entries:[Array.from({length:Math.min(R,2)},(_,j)=>`z${2*j+1}`)]});edge('pair','u');edge('pair','v');
    const products=[['uC','u','bc',3,3,'u ⊙ C'],['vS','v','bs',3,4,'v ⊙ S'],['uS','u','bs',3,5,'u ⊙ S'],['vC','v','bc',3,6,'v ⊙ C']] as const;
    for(const [id,a,b,col,row,formula] of products){add(id,col,row,'逐元素乘法',formula,half,'blue',{inputs:['值','系数'],note:'两路输入分别进入此乘法；四个乘法相互独立'});edge(a,id,'值',a);edge(b,id,'系数',b==='bc'?'C':'S');}
    add('up',4,3,'第一个旋转分量 u′','u′ = u⊙C − v⊙S',half,'green',{inputs:['被减数','减数']});edge('uC','up','被减数');edge('vS','up','减数');
    add('vp',4,5,'第二个旋转分量 v′','v′ = u⊙S + v⊙C',half,'green',{inputs:['加数1','加数2']});edge('uS','vp','加数1');edge('vC','vp','加数2');
    add('stack',5,4,'合并两路分量 · 新增末轴','两路 [B,H,T,R] → [B,H,T,R,2]',pair,'green',{detail:'stack',inputs:['u′','v′'],note:`新增对内分量轴 $c$，长度为 $2$；$c=0$ 放入 $u'$，$c=1$ 放入 $v'$。`});edge('up','stack','u′');edge('vp','stack','v′');
    add('merge',6,4,'合并通道对与分量轴',`[B,H,T,${R},2] → [B,H,T,${rotary}]`,shape(B,H,T,rotary),'green',{detail:'merge',note:'将最后两轴合为通道轴，$i=2j+c$；元素数值保持不变。'});edge('stack','merge');
    if(rotary<dh){add('tail',5,6,'取未旋转的尾部',`取第 ${rotary} 至 ${dh-1} 通道`,shape(B,H,T,dh-rotary));edge('z','tail');add('out',7,4,'旋转结果 Z_rot','旋转部分与尾部沿通道轴拼接',full,'green',{inputs:['旋转部分','尾部'],detail:'concat'});edge('merge','out','旋转部分');edge('tail','out','尾部');}
    graph.notes=['相邻配对：(z₀,z₁)、(z₂,z₃)…；计算保留 cos / sin 表达式。','所有乘法均为逐元素乘法；C / S 是独立输入，不是对 u / v 求三角函数。','先把两路分量放入新增末轴，再合并“通道对 × 对内分量”；V 不经过 RoPE。'];
  }else if(kind==='norm'){
    const inputShape=hiddenNorm?shape(B,T,D):full,stat=hiddenNorm?shape(B,T,1):shape(B,H,T,1),n=hiddenNorm?D:dh;
    graph.title='RMSNorm · 符号计算图';
    add('x',0,1,'输入 X','xᵢ 为最后一轴的元素',inputShape);
    add('square',1,1,'逐元素平方','X² = X ⊙ X',inputShape);edge('x','square');
    add('mean',2,1,'沿最后一轴求均值','m = (x₀² + … + xₙ₋₁²) / n',stat,'blue',{detail:'mean',note:`参与求均值的长度 $n=${n}$；保留最后一轴，并把长度变为 $1$。`});edge('square','mean');
    add('eps',2,0,'稳定项 ε','ε = '+(hiddenNorm?'配置值':'1e-6'),'标量','purple');
    add('stable',3,1,'加稳定项','m + ε',stat,'blue',{inputs:['m','ε']});edge('mean','stable','m');edge('eps','stable','ε');
    add('rsqrt',4,1,'倒数平方根','r = 1 / √(m + ε)',stat);edge('stable','rsqrt');
    add('normalize',5,1,'归一化','X̂ = X ⊙ r',inputShape,'green',{inputs:['原始 X','r']});edge('x','normalize','原始 X');edge('rsqrt','normalize','r');
    add('gamma',5,0,'可学习缩放 γ','γ = [γ₀,…,γₙ₋₁]',shape(n),'purple');
    add('out',6,1,'输出 Y','Y = X̂ ⊙ γ',inputShape,'green',{inputs:['X̂','γ']});edge('normalize','out','X̂');edge('gamma','out','γ');
    graph.notes=['RMSNorm 不减均值。每个最后一维向量独立计算统计量，γ 沿其他轴共享。','这里只演示 RMSNorm；其他归一化类型不自动套用此计算图。'];
  }else if(kind==='attention'){
    graph.title='Attention · 完整符号计算图';
    const outputs:Record<string,string>={};
    add('x',0,1,'输入 X','X',shape(B,T,D));
    for(const [i,name,heads] of [[0,'Q',Hq],[1,'K',Hkv],[2,'V',Hkv]] as const){
      add(name+'w',1,i*2,'投影权重 W_'+name,`W_${name}ᵀ`,shape(D,heads*dh),'purple');
      add(name+'p',2,i*2,name+' 线性投影',`${name}₀ = X W_${name}ᵀ`,shape(B,T,heads*dh),'blue',{inputs:['X','W'],detail:'matmul'});edge('x',name+'p','X');edge(name+'w',name+'p','W');
      add(name+'heads',3,i*2,'分头与轴交换',`[B,T,${heads*dh}] → 拆分通道轴 → [B,T,${heads},${dh}] → 交换词与头轴 → [B,${heads},T,${dh}]`,shape(B,heads,T,dh),'blue',{detail:'transpose'});edge(name+'p',name+'heads');
      outputs[name]=name+'heads';
      if(name!=='V'&&options.norm){
        add(name+'norm',4,i*2,name+' · QK-Norm','沿每个头的最后一轴归一化',shape(B,heads,T,dh),'green',{drill:'norm',branch:name});edge(name+'heads',name+'norm');
        outputs[name]=name+'norm';
      }
      if(name!=='V'&&options.rope){
        add(name+'rope',5,i*2,name+' · RoPE','成对旋转；输入输出形状相同',shape(B,heads,T,dh),'green',{drill:'rope',branch:name});edge(outputs[name],name+'rope');outputs[name]=name+'rope';
      }
    }
    for(const name of ['K','V']){
      add(name+'past',5,name==='K'?3:5,'历史 '+name+' 缓存',name+'_past',shape(B,Hkv,P,dh),'purple');
      add(name+'cache',6,name==='K'?2:4,'拼接 '+name+' 缓存',`历史 ${name} 与当前 ${name} 沿词位置轴拼接`,shape(B,Hkv,P+T,dh),'blue',{detail:'concat',inputs:['历史','当前']});edge(name+'past',name+'cache','历史');edge(outputs[name],name+'cache','当前');
      add(name+'align',7,name==='K'?2:4,'按组共享 '+name,`每 ${Hq/Hkv} 个查询头共享 1 个 KV 头`,shape(B,Hq,P+T,dh),'blue',{detail:'broadcast',note:`每 $g=H_q/H_{kv}=${Hq/Hkv}$ 个查询头共享一个 KV 头；按查询头编号 $h_q$ 寻找来源头。`});edge(name+'cache',name+'align');
      add(name+'next',7,name==='K'?6:7,'下一步历史 '+name,`${name}_past（下一步） = ${name}_cache`,shape(B,Hkv,P+T,dh),'green',{note:`本步拼接后的 ${name} 直接作为下一步历史缓存；保留 $H_{kv}$ 个头，不保存按查询头共享后的副本。`});edge(name+'cache',name+'next');
    }
    add('nextPosition',7,8,'下一步起始位置',`P_next = ${P} + ${T} = ${P+T}`,'标量','blue',{note:'从新缓存的词位置轴读取长度；下一次输入从这个绝对位置继续。'});edge('Knext','nextPosition');
    add('scores',8,1,'缩放点积','L = Q Kᵀ / √dh',shape(B,Hq,T,P+T),'blue',{inputs:['Q','K'],detail:'matmul'});edge(outputs.Q,'scores','Q');edge('Kalign','scores','K');
    add('mask',8,0,'因果掩码 M','Mₜₛ = 0 if s ≤ P+t else −∞',shape(T,P+T),'purple');
    add('softmax',9,1,'加掩码并 Softmax','Aₜₛ = exp(Lₜₛ+Mₜₛ) / Σⱼ exp(Lₜⱼ+Mₜⱼ)',shape(B,Hq,T,P+T),'blue',{inputs:['L','M']});edge('scores','softmax','L');edge('mask','softmax','M');
    add('weighted',10,2,'加权求和','O = A V',shape(B,Hq,T,dh),'green',{inputs:['A','V'],detail:'matmul'});edge('softmax','weighted','A');edge('Valign','weighted','V');
    add('merge',11,2,'合并多头','交换头轴与词位置轴，再合并头和每头通道',shape(B,T,Hq*dh),'green',{detail:'transpose'});edge('weighted','merge');
    add('wo',11,0,'输出权重 W_O','W_Oᵀ',shape(Hq*dh,D),'purple');
    add('out',12,2,'输出 Y','Y = Z W_Oᵀ',shape(B,T,D),'green',{inputs:['Z','W_O'],detail:'matmul'});edge('merge','out','Z');edge('wo','out','W_O');
    graph.notes=[`QK-Norm：${options.norm?'开':'关'}；RoPE：${options.rope?'开':'关'}；图示使用因果掩码及 KV Cache。`,'双击 RoPE / Norm 进入内部；双击单步操作原位展开；维度具体显示，数值保留公式。','KV 共享是逻辑对齐，缓存仍保留 Hkv 个头。'];
  }else{
    graph.title='SwiGLU · 符号计算图';
    add('x',0,1,'输入 X','X',shape(B,T,D));
    add('gateWeight',0,0,'门控投影权重','W_gateᵀ',shape(D,d.I),'purple',{inputs:[],note:'模型参数；供所有批次与词位置共享。'});
    add('upWeight',0,2,'上投影权重','W_upᵀ',shape(D,d.I),'purple',{inputs:[],note:'模型参数；与门控分支使用不同的权重。'});
    add('downWeight',2,2,'下投影权重','W_downᵀ',shape(d.I,D),'purple',{inputs:[],note:'模型参数；将中间通道投影回隐藏通道。'});
    add('gate',1,0,'门控投影','g = X W_gateᵀ',shape(B,T,d.I),'blue',{inputs:['X','W']});add('up',1,2,'上投影','u = X W_upᵀ',shape(B,T,d.I),'blue',{inputs:['X','W']});edge('x','gate','X');edge('x','up','X');edge('gateWeight','gate','W');edge('upWeight','up','W');
    add('silu',2,0,'SiLU','SiLU(g) = g / (1 + exp(−g))',shape(B,T,d.I));edge('gate','silu');
    add('mul',3,1,'门控乘法','h = SiLU(g) ⊙ u',shape(B,T,d.I),'green',{inputs:['激活','上投影']});edge('silu','mul','激活');edge('up','mul','上投影');
    add('out',4,1,'下投影','Y = h W_downᵀ',shape(B,T,D),'green',{inputs:['h','W']});edge('mul','out','h');edge('downWeight','out','W');graph.notes=['I 为当前组件配置的中间维度；SwiGLU 的两个输入分支在逐元素乘法处合并。'];
  }
  const widths=new Map<number,number>();for(const s of specs)widths.set(s.col,Math.max(widths.get(s.col)??225,s.data.width));
  const columns=[0];for(let i=0;i<Math.max(...specs.map(s=>s.col));i++)columns[i+1]=columns[i]+(widths.get(i)??225)+95;
  const expandedRows=new Set(specs.filter(s=>s.data.expanded).map(s=>s.row));
  graph.nodes=specs.map(s=>({id:s.id,type:'calculation',position:{x:columns[s.col],y:s.row*240+[...expandedRows].filter(row=>row<s.row).length*220},data:s.data,draggable:false}));
  return graph;
}
