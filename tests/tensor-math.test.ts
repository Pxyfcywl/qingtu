import {describe,it,expect} from 'vitest';
import katex from 'katex';
import {preset} from '../src/architecture/model';
import {teaching} from '../src/architecture/computation/types';
import {buildTensorModel} from '../src/architecture/explorer/model';
import {axisColor,dimensionBindings,elementExpressionLatex,elementLatex,elementMathSteps,itemLatex,shapeLatex} from '../src/architecture/explorer/math-rules';
import {mathTextParts} from '../src/architecture/explorer/TensorText';
import {describeOperation} from '../src/architecture/explorer/OperationExplanation';
import {operationLabel} from '../src/architecture/explorer/semantics';

describe('维度来源和行内数学表达',()=>{
  const doc=preset(),attention=doc.nodes.find(n=>n.data.kind==='attention')!.id;
  it('所有内置计算节点和切片公式均可用严格 KaTeX 渲染',()=>{
    for(const dims of [teaching,{...teaching,T:1,rotary:2},{...teaching,D:4096,Hq:32,Hkv:8,dh:128,rotary:128,theta:500000}]){
      const model=buildTensorModel(doc,dims);
      for(const item of model.items.values()){
        if(item.children)continue;
        const indices=item.axes.map(a=>Math.min(1,a.size-1)),description=describeOperation(item),expressions=[shapeLatex(item),...(itemLatex(item)??[]),elementLatex(model,item,indices),elementExpressionLatex(model,item,indices),...(elementMathSteps(item,indices)?.map(s=>s.latex)??[]),...(description?.steps.map(s=>s.latex)??[]),...mathTextParts((item.note??'')+(description?.summary??'')).map(p=>p.latex).filter(Boolean)];
        for(const latex of expressions){
          const html=katex.renderToString(latex,{displayMode:false,throwOnError:true,strict:'error'});
          expect(html,item.id+' '+latex).not.toContain('katex-error');expect(html).not.toContain('katex-display');expect(latex).not.toContain('$');expect(latex).not.toContain('^{-\\frac');
        }
      }
    }
  });
  it('B 和 T 的长度来自当前输入，头数来自各分支模型配置',()=>{
    const model=buildTensorModel(doc,teaching),q=model.items.get(`${attention}/Qheads`)!,k=model.items.get(`${attention}/Kheads`)!;
    expect(dimensionBindings(q).map(b=>[b.symbol,b.value])).toEqual([['B',2],['T',3],['Hq',4],['dh',4]]);
    expect(dimensionBindings(k).find(b=>b.symbol==='Hkv')?.value).toBe(2);
    expect(dimensionBindings(q).find(b=>b.symbol==='B')?.origin).toContain('输入第 0 轴');
    expect(dimensionBindings(q).find(b=>b.symbol==='T')?.origin).toContain('token');
    expect(model.links.find(e=>e.target===q.id)?.source).toBe(`${attention}/Qp`);
  });
  it('位置和旋转维度颜色贯穿代入值、索引和逐步推导',()=>{
    const model=buildTensorModel(doc,teaching),angle=model.items.get(`${attention}/Qrope/angles`)!;
    const latex=elementLatex(model,angle,[1,0]);
    expect(axisColor('t')).not.toBe(axisColor('j'));
    expect(latex).toContain(`\\color{${axisColor('t')}}{1}`);
    expect(latex).toContain(`\\color{${axisColor('j')}}{0}`);
    expect(latex).toContain('\\frac{1}{10000^{2\\cdot');
    const changed=buildTensorModel(doc,{...teaching,theta:100,rotary:2}),next=elementLatex(changed,changed.items.get(angle.id)!,[1,0]);
    expect(next).toContain('\\frac{1}{100^{2\\cdot');expect(next).toContain(`\\color{${axisColor('j')}}{2}`);
  });
  it('格内去掉自身赋值前缀，保留求和内部的等号及格外完整等式',()=>{
    const model=buildTensorModel(doc,teaching),sin=model.items.get(`${attention}/Qrope/sin`)!,projection=model.items.get(`${attention}/Qp`)!;
    const cell=elementExpressionLatex(model,sin,[1,1]);
    expect(cell.startsWith('\\sin')).toBe(true);expect(cell).not.toContain('=');expect(cell).not.toContain('S[');
    expect(elementLatex(model,sin,[1,1])).toContain(']=\\sin');
    const dotProduct=elementExpressionLatex(model,projection,[0,0,0]);expect(dotProduct.startsWith('\\sum_{k=0}')).toBe(true);
  });
  it('模块输入引用直接关联实际上游，轴变换和取值不误标为数值计算',()=>{
    const model=buildTensorModel(doc,teaching),get=(key:string)=>model.items.get(`${attention}/${key}`)!;
    const z=get('Qrope/z');expect(z.inputs?.[0].id).toBe(get('Qheads').id);expect(operationLabel(z)).toBe('输入引用');
    expect(itemLatex(z)?.[0]).toBe('Z=Q_{\\mathrm{in}}=Q_{\\mathrm{heads}}');
    expect(elementLatex(model,z,[1,2,1,3])).toContain('Q_{\\mathrm{heads}}[');
    expect(operationLabel(get('Qheads'))).toBe('轴变换');expect(operationLabel(get('Qrope/u'))).toBe('取值');expect(operationLabel(get('Qrope/stack'))).toBe('新增轴');
    expect(describeOperation(z)?.summary).toContain('没有重新计算');
    for(const item of model.items.values())for(const formula of itemLatex(item)??[])expect(formula).not.toMatch(/(?:shape|reshape|transpose|stack|concat)\s*[({]|None|keepdim/);
    expect(get('Kalign').axes[1].name).toBe('对齐后的查询头');
  });
  it('变量说明同时支持中文和行内数学，不把美元符号展示给用户',()=>{
    const model=buildTensorModel(doc,teaching),j=model.items.get(`${attention}/Qrope/pairIndex`)!,omega=model.items.get(`${attention}/Qrope/omega`)!;
    expect(mathTextParts(j.note!).filter(p=>p.latex).map(p=>p.latex)).toContain('(2j,2j+1)');
    expect(mathTextParts(omega.note!).filter(p=>p.latex).map(p=>p.latex)).toContain('\\omega_j');
    expect(mathTextParts('取 $j$，再取 $$2j+1$$。').map(p=>p.latex).filter(Boolean)).toEqual(['j','2j+1']);
  });
});
