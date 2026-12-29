import {it,expect} from 'vitest';
import {validateBody} from '../src/domain/body';
import {demoDocument} from '../src/seed';
import type {RichNode} from '../src/domain/types';

it('真实双栏示例保持有效，拒绝嵌套和未知块',()=>{
  const doc=demoDocument();const body=Object.values(doc.nodes).find(n=>n.title==='勾股定理')!.body;
  expect(()=>validateBody(body)).not.toThrow();
  const nested=structuredClone(body);nested.content![0].content![0].content=[structuredClone(body.content![0])];
  expect(()=>validateBody(nested)).toThrow('嵌套');
  expect(()=>validateBody({type:'doc',content:[{type:'script'}]})).toThrow();
});
it('单张长论文笔记卡片支持超过 1000 个块与 50 万字符而无需拆分卡片',()=>{
  const paragraphs:RichNode[]=Array.from({length:1200},(_,idx)=>({
    type:'paragraph',
    content:[{type:'text',text:`第 ${idx} 段推导与对比分析 `+'MTP'.repeat(160)}],
  }));
  const largeBody:RichNode={
    type:'doc',
    content:[
      ...paragraphs,
      {type:'codeBlock',attrs:{language:'html-widget'},content:[{type:'text',text:'<div>'+'组件内容'.repeat(40000)+'</div>'}]},
    ],
  };
  expect(()=>validateBody(largeBody)).not.toThrow();
});
