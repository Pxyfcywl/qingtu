import type {Token,Tokens} from 'marked';
import type {RichNode} from './types';

export function markdownList(list:Tokens.List,blocks:(tokens:Token[])=>RichNode[]):RichNode {
  return {
    type:list.ordered?'orderedList':'bulletList',
    ...(list.ordered?{attrs:{start:list.start||1}}:{}),
    content:list.items.map(item=>{
      const [first]=item.tokens;
      // Marked requires text after the checkbox. Keep a bare marker editable too.
      const bare=(first?.type==='text'||first?.type==='paragraph')&&/^\[([ \txX])\][ \t]*\n?$/.exec(first.raw);
      const checked=item.task?item.checked===true:bare?/[xX]/.test(bare[1]):null;
      const content=blocks(!item.task&&bare?item.tokens.slice(1):item.tokens);
      if(!content.length||checked!==null&&content[0].type!=='paragraph')content.unshift({type:'paragraph'});
      return {type:'listItem',...(checked!==null?{attrs:{checked}}:{}),content};
    }),
  };
}
