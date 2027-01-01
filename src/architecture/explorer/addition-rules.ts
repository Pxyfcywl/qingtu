import type {TensorItem,TensorModel} from './model';

export type AdditionBranch={item:TensorItem;label:string;origin:string};
export type AdditionView={main:AdditionBranch;residual:AdditionBranch;output:TensorItem;sizes:number[]};

export function additionView(model:TensorModel,item:TensorItem):AdditionView|null{
  if(item.context.kind!=='architecture'||item.context.key!=='add'||item.axes.length!==3)return null;
  const links=model.links.filter(e=>e.target===item.id),sources=links.map(e=>model.items.get(e.source));
  if(sources.length!==2||sources.some(source=>!source||source.axes.length!==3||source.axes.some((axis,i)=>axis.size!==item.axes[i].size||axis.symbol!==item.axes[i].symbol)))return null;
  const residualIndex=links.findIndex(e=>e.label?.startsWith('残差'));
  const mainIndex=residualIndex<0?0:1-residualIndex,bypassIndex=residualIndex<0?1:residualIndex;
  const origin=(source:TensorItem)=>{let current=source;while(current.parent&&model.items.has(current.parent))current=model.items.get(current.parent)!;return current.title;};
  const main=sources[mainIndex]!,residual=sources[bypassIndex]!;
  return {
    main:{item:main,label:main.context.kind==='ffn'?'FFN 分支':main.context.kind==='attention'?'Attention 分支':'输入分支 A',origin:origin(main)},
    residual:{item:residual,label:residualIndex<0?'输入分支 B':'残差旁路',origin:origin(residual)},
    output:item,sizes:item.axes.map(a=>a.size),
  };
}

export function clampAdditionIndices(indices:number[],sizes:number[]){
  return sizes.map((size,i)=>Math.max(0,Math.min(size-1,Number.isFinite(indices[i])?Math.floor(indices[i]):0)));
}
