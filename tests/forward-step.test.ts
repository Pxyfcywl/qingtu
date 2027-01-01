import {describe,it,expect} from 'vitest';
import {preset} from '../src/architecture/model';
import {teaching} from '../src/architecture/computation/types';
import {buildTensorModel,projectTensorModel,traceTensor} from '../src/architecture/explorer/model';
import {nextForwardStep,forwardPhase} from '../src/architecture/explorer/forward-step';
import {elementRule} from '../src/architecture/explorer/elements';
import {itemLatex} from '../src/architecture/explorer/math-rules';

describe('连续前向与局部布局',()=>{
 const doc=preset(),attention=doc.nodes.find(n=>n.data.kind==='attention')!.id;
 it('预填充后的缓存增长，下一步只为新词计算，RoPE 与掩码使用同一起点',()=>{
  const start={...teaching,P:0},next=nextForwardStep(start),d={...start,...next},model=buildTensorModel(doc,d);
  const first=buildTensorModel(doc,start);expect(elementRule(first,first.items.get(attention+'/mask')!,[0,1]).value).toBe(-Infinity);
  expect(forwardPhase(start)).toBe('预填充');expect(next).toEqual({step:1,P:3,T:1});expect(forwardPhase(d)).toBe('逐词解码');
  expect(model.items.get(attention+'/Kpast')!.shape).toBe('[2, 2, 3, 4]');
  expect(model.items.get(attention+'/Kcache')!.shape).toBe('[2, 2, 4, 4]');
  expect(model.items.get(attention+'/Qheads')!.shape).toBe('[2, 4, 1, 4]');
  expect(elementRule(model,model.items.get(attention+'/Qrope/positions')!,[0,0]).value).toBe(3);
  expect(elementRule(model,model.items.get(attention+'/mask')!,[0,3]).value).toBe(0);
  expect(nextForwardStep(d,next.step)).toEqual({step:2,P:4,T:1});
 });
 it('缓存按 KV 头交接、P 来自历史长度，跨步交接不形成同一步循环',()=>{
  const model=buildTensorModel(doc,teaching);
  for(const name of ['K','V']){const next=model.items.get(`${attention}/${name}next`)!;expect(next.inputs?.[0].id).toBe(`${attention}/${name}cache`);expect(next.axes[1].size).toBe(teaching.Hkv);}
  expect(traceTensor(model,attention+'/Qrope/offset').upstream.has(attention+'/Kpast')).toBe(true);
  const incoming=new Map([...model.items].filter(([,v])=>!v.children).map(([id])=>[id,0]));
  for(const edge of model.links)incoming.set(edge.target,incoming.get(edge.target)!+1);
  const queue=[...incoming].filter(([,v])=>v===0).map(([id])=>id),seen=new Set<string>();
  while(queue.length){const id=queue.shift()!;seen.add(id);for(const edge of model.links.filter(e=>e.source===id)){incoming.set(edge.target,incoming.get(edge.target)!-1);if(incoming.get(edge.target)===0)queue.push(edge.target);}}
  expect(seen.size).toBe(incoming.size);
 });
 it('SwiGLU 三次投影均连接自己的权重矩阵',()=>{
  const model=buildTensorModel(doc,teaching),ffn=doc.nodes.find(n=>n.data.kind==='ffn')!.id;
  for(const [op,weight,shape] of [['gate','gateWeight',[16,32]],['up','upWeight',[16,32]],['out','downWeight',[32,16]]] as const){
   expect(model.items.get(`${ffn}/${op}`)!.inputs?.some(p=>p.id===`${ffn}/${weight}`)).toBe(true);
   expect(model.items.get(`${ffn}/${weight}`)!.axes.map(a=>a.size)).toEqual(shape);
  }
 });
 it('词数读取直接高亮输入形状中的长度，Q/K 使用各自的头数',()=>{
  const model=buildTensorModel(doc,teaching),q=itemLatex(model.items.get(attention+'/Qrope/tokenCount')!)!,k=itemLatex(model.items.get(attention+'/Krope/tokenCount')!)!;
  expect(q[0]).toContain('[2,\\,4,');expect(k[0]).toContain('[2,\\,2,');expect(q[0]).toContain('\\boxed');expect(q.join(' ')).not.toContain('编号');
 });
 it('FFN 残差线只绕过局部模块，展开 Attention 不把它推到全图最右侧',()=>{
  const model=buildTensorModel(doc,teaching),flow=projectTensorModel(model,new Set([attention,attention+'/@projection',attention+'/Qrope']),null);
  const residual=flow.edges.find(e=>e.label==='残差 h')!,source=flow.nodes.find(n=>n.id===residual.source)!;
  expect(residual.data!.lane!-source.position.x).toBeLessThan(220);
  const target=flow.nodes.find(n=>n.id===residual.target)!;const prior=flow.nodes.find(n=>n.id===doc.nodes.find(n=>n.data.kind==='ffn')!.id)!;
  expect(target.position.y-prior.position.y-prior.data.height).toBeGreaterThanOrEqual(50);
 });
});
