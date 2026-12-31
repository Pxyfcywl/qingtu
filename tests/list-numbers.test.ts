import {it,expect} from 'vitest';
import {getSchema} from '@tiptap/core';
import {orderedListLabelPad,orderedListMeta,orderedListNumbers,orderedStart} from '../src/domain/list-numbers';
import {buildListNumberDecorations,isSingleTextblockInlineEdit} from '../src/components/ListNumbers';
import {bodyExtensions} from '../src/components/Editor';
import {EditorState} from '@tiptap/pm/state';
import type {RichNode} from '../src/domain/types';
const paragraph:RichNode={type:'paragraph',content:[{type:'text',text:'条目'}]},item=(...content:RichNode[]):RichNode=>({type:'listItem',content:[paragraph,...content]}),list=(...content:RichNode[]):RichNode=>({type:'orderedList',content});
it('三级列表按父项编号生成，序号随真实层级和同级条目变化',()=>{
 const body={type:'doc',content:[list(item(list(item(list(item(),item())),item())),item())]};
 expect(Object.values(orderedListNumbers(body))).toEqual(['1.','1.1','1.1.1','1.1.2','1.2','2.']);
});
it('保留非默认起始编号，分开的有序列表从各自起点编号',()=>{
 const first={...list(item(list(item())),item()),attrs:{start:3}},second={...list(item()),attrs:{start:8}};
 expect(Object.values(orderedListNumbers({type:'doc',content:[first,paragraph,second]}))).toEqual(['3.','3.1','4.','8.']);
 expect(orderedStart(0)).toBe(0);expect(orderedStart(-2)).toBe(-2);expect(orderedStart('3')).toBe(1);expect(orderedStart(Number.NaN)).toBe(1);
});
it('无序列表自身不产生编号，计算不会改写保存的正文',()=>{
 const body={type:'doc',content:[{type:'bulletList',content:[item(list(item()))]},list(item())]},before=structuredClone(body);
 expect(Object.values(orderedListNumbers(body))).toEqual(['1.','1.']);expect(body).toEqual(before);
});
it('零 toJSON() 的 ProseMirror 节点编号装饰与 JSON 编号完全一致，且单段落打字走 O(1)/O(logN) 快速通道',()=>{
 const schema=getSchema(bodyExtensions());
 const body:RichNode={
  type:'doc',
  content:[
   {...list(item(list(item(),item())),item()),attrs:{start:2}},
   {type:'callout',attrs:{kind:'note'},content:[list(item(list(item())))]},
   paragraph,
  ],
 };
 const pmDoc=schema.nodeFromJSON(body);
 const decoSet=buildListNumberDecorations(pmDoc);
 const sortedDecos=[...decoSet.find()].sort((a,b)=>a.from-b.from);
 expect(sortedDecos.every(d=>pmDoc.nodeAt(d.from)?.type.name==='listItem')).toBe(true);
 const decoLabels=sortedDecos.map(d=>(d as unknown as {type:{attrs:{'data-list-number':string}}}).type.attrs['data-list-number']);
 expect(decoLabels).toEqual(Object.values(orderedListNumbers(body)));

 const state=EditorState.create({doc:pmDoc});
 const inlineTr=state.tr.insertText('新增文字',state.doc.content.size-2);
 expect(isSingleTextblockInlineEdit(inlineTr)).toBe(true);
});
it('紧凑有序列表自适应序号留白：单数位紧凑贴边，双数位同级自动对齐不挤压文字',()=>{
 const nestedBody:RichNode={type:'doc',content:[list(item(list(item(list(item())))))]};
 const nestedMeta=orderedListMeta(nestedBody);
 expect(Object.values(nestedMeta.labels)).toEqual(['1.','1.1','1.1.1']);
 expect(Object.values(nestedMeta.pads)).toEqual(['1.48em','1.88em','2.72em']);

 const twelveItems=Array.from({length:12},()=>item());
 const twelveMeta=orderedListMeta({type:'doc',content:[list(...twelveItems)]});
 expect(twelveMeta.labels['root.0.0']).toBe('1.');
 expect(twelveMeta.labels['root.0.11']).toBe('12.');
 // All 12 siblings align to the 2-digit '12.' width so item 9 and item 10 align cleanly
 expect(twelveMeta.pads['root.0.0']).toBe(orderedListLabelPad('12.'));
 expect(twelveMeta.pads['root.0.11']).toBe(orderedListLabelPad('12.'));

 const schema=getSchema(bodyExtensions());
 const pmDoc=schema.nodeFromJSON(nestedBody);
 const decos=[...buildListNumberDecorations(pmDoc).find()].sort((a,b)=>a.from-b.from);
 const styles=decos.map(d=>(d as unknown as {type:{attrs:{style:string}}}).type.attrs.style);
 expect(styles).toEqual(['--li-pad:1.48em','--li-pad:1.88em','--li-pad:2.72em']);
});
