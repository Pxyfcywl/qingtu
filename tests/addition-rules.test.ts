import {describe,it,expect} from 'vitest';
import katex from 'katex';
import {preset} from '../src/architecture/model';
import {teaching} from '../src/architecture/computation/types';
import {buildTensorModel} from '../src/architecture/explorer/model';
import {additionView,clampAdditionIndices} from '../src/architecture/explorer/addition-rules';
import {elementLatex} from '../src/architecture/explorer/math-rules';

describe('相加过程与实际依赖',()=>{
  it('从原架构边识别主分支和旁路，连线顺序改变仍保持来源身份',()=>{
    const doc=preset(),model=buildTensorModel(doc,teaching),adds=doc.nodes.filter(n=>n.data.kind==='add');
    model.links.reverse();
    const first=additionView(model,model.items.get(adds[0].id)!)!,second=additionView(model,model.items.get(adds[1].id)!)!;
    expect(first.main.label).toBe('Attention 分支');expect(first.residual.item.name).toBe('X');
    expect(second.main.label).toBe('FFN 分支');expect(second.main.origin).toBe('SwiGLU FFN');expect(second.main.item.name).toBe('Y_ffn');
    expect(second.residual.item.id).toBe(adds[0].id);expect(second.residual.origin).toBe('残差加法 1');
    expect(second.sizes).toEqual([2,3,16]);
    const latex=elementLatex(model,second.output,[1,2,15]);expect(latex).toContain('Y_{\\mathrm{ffn}}');
    expect(katex.renderToString(latex,{throwOnError:true,strict:'error'})).not.toContain('katex-error');
  });
  it('只对形状一致的两路三维相加启用过程视图，其他情况沿用原检视',()=>{
    const doc=preset(),model=buildTensorModel(doc,teaching),add=model.items.get(doc.nodes.find(n=>n.data.kind==='add')!.id)!;
    const unrelated=model.items.get(model.roots[0])!;expect(additionView(model,unrelated)).toBeNull();
    const source=model.items.get(model.links.find(e=>e.target===add.id)!.source)!;
    source.axes[2]={...source.axes[2],size:7};expect(additionView(model,add)).toBeNull();
  });
  it('维度改变或跳到窗口末尾时，选中位置始终落在有效轴范围',()=>{
    expect(clampAdditionIndices([1,2,4095],[1,1,3])).toEqual([0,0,2]);
    expect(clampAdditionIndices([-1,NaN,Infinity],[2,3,16])).toEqual([0,0,0]);
  });
});
