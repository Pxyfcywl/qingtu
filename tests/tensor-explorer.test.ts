import {describe,it,expect} from 'vitest';
import {preset} from '../src/architecture/model';
import {buildCalculation} from '../src/architecture/computation/graph';
import {teaching} from '../src/architecture/computation/types';
import {buildTensorModel,projectTensorModel,traceTensor,boundary} from '../src/architecture/explorer/model';
import {elementRule} from '../src/architecture/explorer/elements';

describe('连续张量浏览',()=>{
  const doc=preset(),attention=doc.nodes.find(n=>n.data.kind==='attention')!.id;
  it('收起保留原残差块的八个节点和九条连线，展开后端口都有实际来源',()=>{
    const model=buildTensorModel(doc,teaching),closed=projectTensorModel(model,new Set(),null);
    expect(closed.nodes).toHaveLength(8);expect(closed.edges).toHaveLength(9);
    const residuals=closed.edges.filter(e=>e.data?.lane!==undefined);expect(residuals).toHaveLength(2);
    for(const edge of residuals)expect(edge.data!.lane).toBeGreaterThan(Math.max(...closed.nodes.map(n=>n.position.x+n.data.width)));
    const open=projectTensorModel(model,new Set([attention,`${attention}/Qrope`]),null);
    expect(open.nodes.find(n=>n.id===attention)?.data.open).toBe(true);
    expect(open.nodes.find(n=>n.id===`${attention}/Qrope`)?.parentId).toBe(attention);
    for(const edge of open.edges){expect(open.nodes.find(n=>n.id===edge.source)?.data.outputs.some(p=>p.id===edge.sourceHandle)).toBe(true);expect(open.nodes.find(n=>n.id===edge.target)?.data.inputs.some(p=>p.id===edge.targetHandle)).toBe(true);}
  });
  it('cos 追溯到位置与频率，并沿旋转、注意力计算一直到块输出',()=>{
    const model=buildTensorModel(doc,teaching),cos=`${attention}/Qrope/cos`,trace=traceTensor(model,cos);
    expect(trace.upstream.has(`${attention}/Qrope/positions`)).toBe(true);
    expect(trace.upstream.has(`${attention}/Qrope/omega`)).toBe(true);
    expect(trace.downstream.has(`${attention}/Qrope/uC`)).toBe(true);
    expect(trace.downstream.has(`${attention}/Qrope/vC`)).toBe(true);
    expect(trace.downstream.has(doc.nodes.at(-1)!.id)).toBe(true);
    expect(trace.downstream.has(`${attention}/Krope/cos`)).toBe(false);
    const closed=projectTensorModel(model,new Set(),cos);
    expect(closed.visibleFor.get(cos)).toBe(attention);
    expect(closed.nodes.find(n=>n.id===attention)?.data.trace).toBe('selected');
    expect(closed.edges.some(e=>e.className==='tensor-edge-active')).toBe(true);
  });
  it('模块边界输出引用同一张量，展开不改变计算依赖',()=>{
    const model=buildTensorModel(doc,teaching),original=model.links.map(e=>e.id),outputs=boundary(model,attention).outgoing;
    projectTensorModel(model,new Set([attention]),outputs[0]);
    projectTensorModel(model,new Set(),outputs[0]);
    expect(model.links.map(e=>e.id)).toEqual(original);
    expect(outputs).toEqual([`${attention}/out`]);
  });
  it('RoPE 基础变量拥有真实来源，索引范围和频率计算可逐级追踪',()=>{
    const model=buildTensorModel(doc,teaching),prefix=`${attention}/Qrope/`;
    const dependencies=(key:string)=>model.links.filter(e=>e.target===prefix+key).map(e=>e.source.slice(prefix.length)).sort();
    expect(dependencies('positions')).toEqual(['offset','tokenIndex']);
    expect(dependencies('tokenCount')).toEqual(['z']);
    expect(dependencies('tokenIndex')).toEqual(['tokenCount']);
    expect(dependencies('omega')).toEqual(['pairIndex','rotary','theta']);
    expect(dependencies('pairCount')).toEqual(['rotary']);
    expect(dependencies('pairIndex')).toEqual(['pairCount']);
    const trace=traceTensor(model,prefix+'cos');
    for(const key of ['offset','tokenCount','tokenIndex','theta','rotary','pairCount','pairIndex'])expect(trace.upstream.has(prefix+key),key).toBe(true);
    expect(model.items.get(prefix+'pairIndex')!.note).toContain('不是行索引');
    expect(model.items.get(prefix+'tokenIndex')!.axes.map(a=>a.size)).toEqual([3,1]);
    expect(model.items.get(prefix+'pairIndex')!.axes.map(a=>a.size)).toEqual([1,2]);
    const changed=buildTensorModel(doc,{...teaching,T:5,rotary:2});
    expect(changed.items.get(prefix+'tokenIndex')!.axes.map(a=>a.size)).toEqual([5,1]);
    expect(changed.items.get(prefix+'pairIndex')!.axes.map(a=>a.size)).toEqual([1,1]);
    expect(elementRule(model,model.items.get(prefix+'tokenIndex')!,[2,0]).value).toBe(2);
    expect(elementRule(model,model.items.get(prefix+'pairIndex')!,[0,1]).value).toBe(1);
    // Moving the input outside the rotation stage keeps collapsed stages acyclic.
    const projected=projectTensorModel(model,new Set([attention,prefix.slice(0,-1)]),null),incoming=new Map(projected.nodes.map(n=>[n.id,0]));
    const edges=projected.edges.filter(e=>projected.nodes.find(n=>n.id===e.source)?.parentId===prefix.slice(0,-1)&&projected.nodes.find(n=>n.id===e.target)?.parentId===prefix.slice(0,-1));
    for(const e of edges)incoming.set(e.target,incoming.get(e.target)!+1);
    const queue=[...incoming.keys()].filter(id=>incoming.get(id)===0),visited=new Set<string>();
    while(queue.length){const id=queue.shift()!;visited.add(id);for(const e of edges.filter(e=>e.source===id)){incoming.set(e.target,incoming.get(e.target)!-1);if(incoming.get(e.target)===0)queue.push(e.target);}}
    expect(visited.size).toBe(projected.nodes.length);
  });
  it('实验维度传播到残差分支，兄弟节点和展开模块不重叠',()=>{
    const model=buildTensorModel(doc,teaching);
    expect(model.items.get(doc.nodes.find(n=>n.data.kind==='add')!.id)?.shape).toBe('[2, 3, 16]');
    const {nodes}=projectTensorModel(model,new Set([attention,`${attention}/Qrope`,`${attention}/Qrope/@rotation`]),null);
    for(let i=0;i<nodes.length;i++)for(let j=i+1;j<nodes.length;j++){
      const a=nodes[i],b=nodes[j];if(a.parentId!==b.parentId)continue;
      const intersects=a.position.x<b.position.x+b.data.width&&b.position.x<a.position.x+a.data.width&&a.position.y<b.position.y+b.data.height&&b.position.y<a.position.y+a.data.height;
      expect(intersects,`${a.id} overlaps ${b.id}`).toBe(false);
    }
  });
  it('只剩一行一对时，矩阵与配对示意不显示越界分量',()=>{
    const graph=buildCalculation('rope',{...teaching,T:1,rotary:2},new Set());
    expect(graph.nodes.find(n=>n.id==='angles')!.data.entries).toEqual([['Pω0']]);
    expect(graph.nodes.find(n=>n.id==='u')!.data.entries).toEqual([['z0']]);
    expect(graph.nodes.find(n=>n.id==='v')!.data.entries).toEqual([['z1']]);
    expect(graph.nodes.find(n=>n.id==='out')!.data.shape).toBe('[2, 4, 1, 4]');
  });
  it('矩阵格子的公式和图案由当前位置、底数和旋转维度计算',()=>{
    const model=buildTensorModel(doc,teaching),cos=model.items.get(`${attention}/Qrope/cos`)!;
    const rule=elementRule(model,cos,[1,1]);
    expect(rule.formula).toBe('C[1, 1] = cos((2 + 1) × 1 / 10000^(2 × 1 / 4))');
    expect(rule.value).toBeCloseTo(Math.cos(3*.01));
    const changed=buildTensorModel(doc,{...teaching,theta:100}),next=elementRule(changed,changed.items.get(cos.id)!,[1,1]);
    expect(next.value).toBeCloseTo(Math.cos(3*.1));expect(next.value).not.toBe(rule.value);
    expect(rule.sourceIds).toEqual([`${attention}/Qrope/angles`]);
  });
});
