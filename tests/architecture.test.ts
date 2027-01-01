import {describe,it,expect} from 'vitest';
import {canConnect,initialLibrary,makePart,makeWire,preset} from '../src/architecture/model';
import {parseArchitecture,parseLibrary} from '../src/architecture/persistence';

describe('模型架构图',()=>{
  it('残差预设接到独立加法节点，且每个输入只有一条线',()=>{
    const doc=preset();expect(doc.nodes).toHaveLength(8);expect(doc.edges).toHaveLength(9);
    const residuals=doc.edges.filter(e=>e.data?.semantic==='residual');expect(residuals).toHaveLength(2);
    for(const edge of residuals){expect(doc.nodes.find(n=>n.id===edge.target)?.data.kind).toBe('add');expect(edge.targetHandle).toBe('b');}
    expect(parseArchitecture(doc).edges).toHaveLength(9);
  });
  it('拒绝重复占用输入、自连以及不存在的端口，允许输出分叉',()=>{
    const a=makePart('linear'),b=makePart('add'),c=makePart('norm'),edge=makeWire(a.id,b.id,'out','a'),nodes=[a,b,c];
    expect(canConnect(nodes,[edge],{source:c.id,target:b.id,sourceHandle:'out',targetHandle:'a'})).toBe(false);
    expect(canConnect(nodes,[edge],{source:a.id,target:b.id,sourceHandle:'out',targetHandle:'b'})).toBe(true);
    expect(canConnect(nodes,[],{source:a.id,target:a.id,sourceHandle:'out',targetHandle:'in'})).toBe(false);
    expect(canConnect(nodes,[],{source:a.id,target:b.id,sourceHandle:'missing',targetHandle:'a'})).toBe(false);
  });
  it('导入保留配置和端口，拒绝悬空或被删除的端口引用',()=>{
    const doc=preset('moe'),moe=doc.nodes.find(n=>n.data.kind==='moe')!;moe.data.params.专家总数='256';
    expect(parseArchitecture(JSON.parse(JSON.stringify(doc))).nodes.find(n=>n.id===moe.id)?.data.params.专家总数).toBe('256');
    doc.edges[0].targetHandle='missing';expect(()=>parseArchitecture(doc)).toThrow('端口');
  });
  it('空白图可保存，损坏数据与不支持的版本不会被静默覆盖',()=>{
    expect(parseArchitecture(preset('blank')).nodes).toHaveLength(0);
    expect(parseLibrary(initialLibrary()).documents).toHaveLength(1);
    expect(()=>parseLibrary({schemaVersion:2,documents:[]})).toThrow();
    const doc=preset();doc.nodes[0].position.x=Infinity;expect(()=>parseArchitecture(doc)).toThrow('位置');
  });
});
