import {describe,it,expect} from 'vitest';
import katex from 'katex';
import {preset} from '../src/architecture/model';
import {teaching} from '../src/architecture/computation/types';
import {buildTensorModel} from '../src/architecture/explorer/model';
import {ropeMatrixDerivation} from '../src/architecture/explorer/matrix-rules';
import {elementExpressionLatex,tint} from '../src/architecture/explorer/math-rules';

describe('RoPE 矩阵展开与切片对齐',()=>{
  const doc=preset(),root=doc.nodes.find(n=>n.data.kind==='attention')!.id,model=buildTensorModel(doc,teaching);
  const get=(key:string)=>model.items.get(`${root}/Qrope/${key}`)!;
  const view={row:2,col:3,fixed:[1,2,0,0],rowStart:1,colStart:0};
  it('两路旋转分别使用四个正确输入和减号/加号',()=>{
    const up=ropeMatrixDerivation(get('up'),view)!,vp=ropeMatrixDerivation(get('vp'),view)!;
    expect(up.operands.map(m=>m.name)).toEqual(['u','C','v','S']);expect(up.sign).toBe('-');
    expect(vp.operands.map(m=>m.name)).toEqual(['u','S','v','C']);expect(vp.sign).toBe('+');
    expect(up.products.map(m=>m.name)).toEqual(['uC','vS']);expect(vp.products.map(m=>m.name)).toEqual(['uS','vC']);
    expect(up.fixed).toEqual([{symbol:'b',value:1},{symbol:'h',value:2}]);
    expect(up.indices).toEqual([[[1,2,1,0],[1,2,1,1]],[[1,2,2,0],[1,2,2,1]]]);
    expect(up.expanded).toContain('\\cos');expect(up.expanded).toContain('\\sin');expect(up.expanded).toContain('-Q_');
    expect(vp.expanded).toContain('+Q_');
    const u=up.operands[0].latex,v=up.operands[2].latex;
    expect(u).toContain(`Q_{\\mathrm{in}}[${tint('b','1')},\\,${tint('h','2')},\\,${tint('t','1')},\\,${tint('i','0')}]`);
    expect(u).toContain(tint('i','2'));expect(v).toContain(tint('i','1'));expect(v).toContain(tint('i','3'));
    expect(up.operands[1].latex).toContain(elementExpressionLatex(model,get('cos'),[1,0]));
    expect(up.operands[3].latex).toContain(elementExpressionLatex(model,get('sin'),[1,0]));
  });
  it('交换观察轴仍保留准确索引，广播系数不受 batch/head 改变',()=>{
    const a=ropeMatrixDerivation(get('up'),{...view,row:0,col:1,fixed:[0,0,2,1],rowStart:0})!;
    expect(a.standard).toBe(false);expect(a.fixed).toEqual([{symbol:'t',value:2},{symbol:'j',value:1}]);
    expect(a.indices[1][1]).toEqual([1,1,2,1]);expect(a.operands[0].latex).toContain('Q_{\\mathrm{in}}[');
    const c=a.operands[1].latex.replace('\\begin{bmatrix}','').replace('\\end{bmatrix}','').split(' \\\\ ').flatMap(row=>row.split(' & '));
    expect(new Set(c).size).toBe(1);
    const symbolic=ropeMatrixDerivation(get('up'),{...view,row:0,col:1,fixed:[0,0,2,1],rowStart:0},false)!;
    expect(symbolic.operands[0].latex).toContain('u[');expect(symbolic.operands[1].latex).toContain('C_');
  });
  it('末端切片不越界且所有矩阵公式可严格渲染',()=>{
    const last=ropeMatrixDerivation(get('up'),{...view,rowStart:2,colStart:1})!;
    expect(last.indices).toEqual([[[1,2,2,1]]]);
    for(const key of ['up','vp','uC','vS','uS','vC']){
      for(const expressions of [true,false]){const rule=ropeMatrixDerivation(get(key),view,expressions)!;
      for(const latex of [...rule.operands,...rule.products,rule.result,{latex:rule.expanded}].map(m=>m.latex))expect(katex.renderToString(latex,{throwOnError:true,strict:'error'})).not.toContain('katex-error');
      }
    }
    expect(ropeMatrixDerivation(get('cos'),view)).toBeNull();
  });
  it('四矩阵的生成式随位置、频率底数与旋转维度一起更新',()=>{
    const dims={...teaching,P:7,theta:100,rotary:2},next=buildTensorModel(doc,dims),item=next.items.get(get('up').id)!;
    const rule=ropeMatrixDerivation(item,{...view,rowStart:2,colStart:0})!;
    expect(rule.indices).toEqual([[[1,2,2,0]]]);
    const c=rule.operands[1].latex;
    expect(c).toContain(`${tint('t','7')}+${tint('t','2')}`);expect(c).toContain('100^{');expect(c).toContain(tint('j','2'));expect(c).not.toContain('10000');
    for(const term of [...rule.operands,...rule.products,rule.result])expect(term.latex).not.toContain('=');
    expect(rule.result.latex).toContain('\\cos');expect(rule.result.latex).toContain('\\sin');
  });
});
