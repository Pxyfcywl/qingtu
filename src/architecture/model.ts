import type {Edge,Node,Viewport} from '@xyflow/react';

export type Port={id:string;label:string;side:'top'|'right'|'bottom'|'left'};
export type PartData={kind:string;label:string;shape:'box'|'circle';symbol:string;color:string;inputs:Port[];outputs:Port[];params:Record<string,string>};
export type PartNode=Node<PartData,'part'>;
export type WireData={semantic:'tensor'|'residual'|'routing'|'state'|'annotation';path:'orthogonal'|'straight'|'bezier';stroke:'solid'|'dashed'|'dotted';arrow:boolean;lane?:number};
export type Wire=Edge<WireData,'wire'>;
export type ArchitectureDocument={id:string;title:string;modelId?:string;nodes:PartNode[];edges:Wire[];viewport?:Viewport;updatedAt:number};
export type ArchitectureLibrary={schemaVersion:1;activeId:string;documents:ArchitectureDocument[]};
export type PartDefinition={kind:string;label:string;group:string;shape?:'circle';symbol?:string;color:string;params:Record<string,string>;inputs?:Port[];outputs?:Port[]};
export const id=()=>crypto.randomUUID();
export const top:Port={id:'in',label:'输入',side:'top'},bottom:Port={id:'out',label:'输出',side:'bottom'};
export const palette:PartDefinition[]=[
  {kind:'linear',label:'Linear',group:'基础组件',color:'blue',params:{输入维度:'4096',输出维度:'4096',Bias:'false'}},
  {kind:'norm',label:'RMSNorm',group:'基础组件',color:'green',params:{类型:'RMSNorm',维度:'4096',Epsilon:'1e-6'}},
  {kind:'activation',label:'SiLU',group:'基础组件',color:'purple',params:{激活函数:'SiLU'}},
  {kind:'add',label:'加法',group:'基础组件',shape:'circle',symbol:'+',color:'blue',params:{运算:'逐元素相加',张量形状:'[B, T, 4096]'},inputs:[{...top,id:'a',label:'a'},{id:'b',label:'b',side:'right'}]},
  {kind:'multiply',label:'乘法',group:'基础组件',shape:'circle',symbol:'×',color:'purple',params:{运算:'逐元素相乘'},inputs:[{...top,id:'a',label:'a'},{id:'b',label:'b',side:'right'}]},
  {kind:'split',label:'Split',group:'基础组件',color:'gray',params:{维度:'-1'},outputs:[{id:'out1',label:'分支 1',side:'bottom'},{id:'out2',label:'分支 2',side:'right'}]},
  {kind:'embedding',label:'Embedding',group:'基础组件',color:'blue',params:{词表大小:'128000',嵌入维度:'4096'}},
  {kind:'rope',label:'RoPE',group:'基础组件',color:'gray',params:{旋转维度:'128',Theta:'500000'}},
  {kind:'attention',label:'Attention',group:'组合模块',color:'purple',params:{类型:'GQA',查询头数:'32',KV头数:'8',Head维度:'128',位置编码:'RoPE',窗口:'全局'}},
  {kind:'ffn',label:'SwiGLU',group:'组合模块',color:'green',params:{类型:'SwiGLU',中间维度:'14336',输入维度:'4096'}},
  {kind:'moe',label:'MoE',group:'组合模块',color:'purple',params:{专家总数:'128',激活专家:'8',共享专家:'0',路由函数:'Softmax'}},
  {kind:'router',label:'Router',group:'组合模块',color:'blue',params:{TopK:'8',专家总数:'128'}},
  {kind:'delta',label:'Gated DeltaNet',group:'状态与输出',color:'green',params:{状态维度:'128',卷积核:'4'}},
  {kind:'mamba',label:'Mamba-2',group:'状态与输出',color:'green',params:{状态维度:'128'}},
  {kind:'cache',label:'KV Cache',group:'状态与输出',color:'gray',params:{张量形状:'[B, Hkv, T, D]'}},
  {kind:'output',label:'LM Head',group:'状态与输出',color:'blue',params:{词表大小:'128000'}},
  {kind:'custom',label:'自定义组件',group:'状态与输出',color:'gray',params:{说明:''}},
];
export function makePart(kind:string,position={x:320,y:200}):PartNode{
  const def=palette.find(p=>p.kind===kind)??palette.at(-1)!;
  return {id:id(),type:'part',position,data:{kind:def.kind,label:def.label,shape:def.shape??'box',symbol:def.symbol??'',color:def.color,inputs:structuredClone(def.inputs??[top]),outputs:structuredClone(def.outputs??[bottom]),params:{...def.params}}};
}
export function makeWire(source:string,target:string,sourceHandle='out',targetHandle='in',semantic:WireData['semantic']='tensor'):Wire{
  return {id:id(),type:'wire',source,target,sourceHandle,targetHandle,data:{semantic,path:'orthogonal',stroke:semantic==='annotation'?'dotted':'solid',arrow:semantic!=='annotation'}};
}
export function preset(kind:'residual'|'moe'|'blank'|'swiglu'='residual'):ArchitectureDocument{
  const nodes:PartNode[]=[],edges:Wire[]=[];
  const add=(part:string,x:number,y:number,label?:string)=>{const n=makePart(part,{x,y});if(label)n.data.label=label;nodes.push(n);return n;};
  if(kind==='residual'||kind==='moe'){
    const input=add('embedding',340,10,'输入 x'),norm=add('norm',340,130,'RMSNorm 1'),attn=add('attention',340,250,'GQA Attention'),sum=add('add',409,370,'残差加法 1'),norm2=add('norm',340,490,'RMSNorm 2'),ffn=add(kind==='moe'?'moe':'ffn',340,610,kind==='moe'?'MoE':'SwiGLU FFN'),sum2=add('add',409,730,'残差加法 2'),output=add('output',340,850,'输出 y');
    const seq=[input,norm,attn,sum,norm2,ffn,sum2,output];
    for(let i=0;i<seq.length-1;i++)edges.push(makeWire(seq[i].id,seq[i+1].id,'out',seq[i+1].data.inputs[0].id));
    for(const [a,b,label] of [[input,sum,'残差 x'],[sum,sum2,'残差 h']] as const){const e=makeWire(a.id,b.id,'out','b','residual');e.label=label;e.data!.lane=690;edges.push(e);}
  }else if(kind==='swiglu'){
    const input=add('custom',340,20,'输入 x'),gate=add('linear',180,170,'Linear · gate'),up=add('linear',520,170,'Linear · up'),silu=add('activation',180,320),mul=add('multiply',409,470),down=add('linear',340,620,'Linear · down');
    edges.push(makeWire(input.id,gate.id),makeWire(input.id,up.id),makeWire(gate.id,silu.id),makeWire(silu.id,mul.id,'out','a'),makeWire(up.id,mul.id,'out','b'),makeWire(mul.id,down.id));
  }
  return {id:id(),modelId:kind==='residual'?'minimind-v1':undefined,title:kind==='blank'?'空白模型架构':kind==='swiglu'?'SwiGLU 门控前馈':kind==='moe'?'MoE 残差块':'minimind-v1',nodes,edges,updatedAt:Date.now()};
}
export function initialLibrary():ArchitectureLibrary{const doc=preset();return {schemaVersion:1,activeId:doc.id,documents:[doc]};}
export function canConnect(nodes:PartNode[],edges:Wire[],c:{source:string|null;target:string|null;sourceHandle?:string|null;targetHandle?:string|null},ignoreId?:string){
  if(!c.source||!c.target||c.source===c.target)return false;
  const a=nodes.find(n=>n.id===c.source),b=nodes.find(n=>n.id===c.target);
  return !!a?.data.outputs.some(p=>p.id===c.sourceHandle)&&!!b?.data.inputs.some(p=>p.id===c.targetHandle)&&!edges.some(e=>e.id!==ignoreId&&e.target===c.target&&e.targetHandle===c.targetHandle);
}
export function cleanDocument(doc:ArchitectureDocument):ArchitectureDocument{
  return {...doc,nodes:doc.nodes.map(({selected,dragging,...n})=>{void selected;void dragging;return n;}),edges:doc.edges.map(({selected,...e})=>{void selected;return e;})};
}
