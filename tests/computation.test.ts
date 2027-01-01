import {describe,it,expect} from 'vitest';
import {buildCalculation} from '../src/architecture/computation/graph';
import {teaching} from '../src/architecture/computation/types';
import {actualDimensions,validateDimensions} from '../src/architecture/computation/ComputationViewer';
import {makePart} from '../src/architecture/model';

describe('组件符号计算图',()=>{
  it('RoPE 四次乘法各接收值与系数，没有乘法串联',()=>{
    const g=buildCalculation('rope',teaching,new Set());
    for(const [id,inputs] of [['uC',['u','bc']],['vS',['v','bs']],['uS',['u','bs']],['vC',['v','bc']]] as const){expect(g.edges.filter(e=>e.target===id).map(e=>e.source).sort()).toEqual([...inputs].sort());}
    expect(g.edges.filter(e=>e.target==='up').map(e=>e.source).sort()).toEqual(['uC','vS']);
    expect(g.edges.filter(e=>e.target==='vp').map(e=>e.source).sort()).toEqual(['uS','vC']);
    expect(g.nodes.find(n=>n.id==='stack')!.data.shape).toBe('[2, 4, 3, 2, 2]');
    expect(g.nodes.find(n=>n.id==='merge')!.data.shape).toBe('[2, 4, 3, 4]');
    expect(g.nodes.find(n=>n.id==='cos')!.data.formula).toContain('cos(');
  });
  it('原位展开保留节点身份、外部边和端口，后续列自动让位',()=>{
    const a=buildCalculation('rope',teaching,new Set()),b=buildCalculation('rope',teaching,new Set(['stack','merge']));
    expect(b.edges).toEqual(a.edges);expect(b.nodes.map(n=>n.id)).toEqual(a.nodes.map(n=>n.id));
    expect(b.nodes.find(n=>n.id==='stack')!.data.inputs).toEqual(['u′','v′']);
    expect(b.nodes.find(n=>n.id==='merge')!.position.x).toBeGreaterThan(a.nodes.find(n=>n.id==='merge')!.position.x);
  });
  it('Attention 从 Softmax 权重和 V 计算输出，KV 缓存保留原头数',()=>{
    const g=buildCalculation('attention',teaching,new Set());
    expect(g.edges.filter(e=>e.target==='weighted').map(e=>e.source).sort()).toEqual(['Valign','softmax']);
    expect(g.nodes.find(n=>n.id==='Kcache')!.data.shape).toBe('[2, 2, 5, 4]');
    expect(g.nodes.find(n=>n.id==='scores')!.data.shape).toBe('[2, 4, 3, 5]');
    for(const e of g.edges){expect(g.nodes.some(n=>n.id===e.source)).toBe(true);expect(g.nodes.find(n=>n.id===e.target)!.data.inputs).toContain(e.targetHandle);}
    const minimal=buildCalculation('attention',teaching,new Set(),'Q',false,{norm:false,rope:false});
    expect(minimal.nodes.some(n=>n.data.drill)).toBe(false);expect(minimal.edges.some(e=>e.source==='Qheads'&&e.target==='scores')).toBe(true);
  });
  it('部分旋转保留未旋转尾部，Norm 统计量只收缩最后一轴',()=>{
    const g=buildCalculation('rope',{...teaching,dh:8},new Set());expect(g.nodes.find(n=>n.id==='tail')!.data.shape).toBe('[2, 4, 3, 4]');expect(g.nodes.find(n=>n.id==='out')!.data.shape).toBe('[2, 4, 3, 8]');
    const n=buildCalculation('norm',teaching,new Set());expect(n.nodes.find(n=>n.id==='mean')!.data.shape).toBe('[2, 4, 3, 1]');expect(n.edges.filter(e=>e.target==='normalize').map(e=>e.source).sort()).toEqual(['rsqrt','x']);
  });
  it('读取现有组件配置并拒绝不兼容的维度',()=>{
    const n=makePart('attention'),d=actualDimensions(n);expect(d.Hq).toBe(32);expect(d.Hkv).toBe(8);expect(d.dh).toBe(128);expect(validateDimensions(d)).toBe('');
    expect(validateDimensions({...teaching,Hq:3})).toContain('整数倍');expect(validateDimensions({...teaching,rotary:3})).toContain('偶数');
  });
});
