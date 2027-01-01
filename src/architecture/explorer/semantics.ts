import type {TensorItem} from './model';

export function isInputReference(item:TensorItem){
  return item.context.kind!=='architecture'&&['x','z'].includes(item.context.key)&&item.inputs?.length===1;
}

export function operationLabel(item:TensorItem):string{
  if(item.continuation)return item.continuation;
  if(item.role)return item.role;
  if(item.children)return '模块';
  if(isInputReference(item))return '输入引用';
  const {kind,key}=item.context;
  if(kind==='architecture')return key==='input'?'输入':key==='output'?'输出':'计算';
  if(key==='x'||kind==='rope'&&key==='z')return '输入';
  if(kind==='rope'){
    if(['theta','rotary'].includes(key))return '配置';
    if(key==='offset')return item.inputs?.some(p=>p.id.endsWith('/Kpast'))?'读维度':'运行时';
    if(key==='tokenCount')return '读维度';
    if(['tokenIndex','pairIndex'].includes(key))return '索引';
    if(['u','v','tail'].includes(key))return '取值';
    if(['bc','bs'].includes(key))return '扩维';
    if(['pair','merge'].includes(key))return '轴变换';
    if(key==='stack')return '新增轴';
    if(key==='out')return '拼接';
  }
  if(kind==='attention'){
    if(['Qw','Kw','Vw','wo'].includes(key))return '权重';
    if(/past$/.test(key))return '历史输入';
    if(/next$/.test(key))return '状态交接';
    if(key==='nextPosition')return '读维度';
    if(/heads$/.test(key)||key==='merge')return '轴变换';
    if(/cache$/.test(key))return '拼接';
    if(/align$/.test(key))return '头共享';
  }
  if(kind==='norm'&&['eps','gamma'].includes(key))return key==='eps'?'常量':'参数';
  if(kind==='ffn'&&key.endsWith('Weight'))return '权重';
  return '计算';
}
