import {Extension,type Editor} from '@tiptap/core';
import {Plugin} from '@tiptap/pm/state';
import {TableCell,TableHeader} from '@tiptap/extension-table';
import {markdownPaste,tabularPaste} from '../domain/markdown-paste';
import {mathTokens,plainMathContent} from '../domain/math-text';
import {looksLikeStandaloneHtmlWidget} from '../domain/html-widget';
import {validateBody} from '../domain/body';
import {showError} from '../state';
import type {RichNode} from '../domain/types';

export const BEFORE_DISCRETE_EDIT_EVENT='qingtu-before-discrete-edit';

export function notifyBeforeDiscreteEdit(editor:Editor):void{
  if(!editor.isDestroyed&&editor.view?.dom){
    editor.view.dom.dispatchEvent(new CustomEvent(BEFORE_DISCRETE_EDIT_EVENT));
  }
}

export function insertClipboardTextIntoEditor(editor:Editor,rawText:string):void{
  if(!rawText||editor.isDestroyed)return;
  notifyBeforeDiscreteEdit(editor);
  const {state,view}=editor;
  const inCode=state.selection.$from.parent.type.spec.code||state.selection.$from.marks().some(mark=>mark.type.name==='code');
  if(inCode){
    view.focus();
    view.dispatch(state.tr.insertText(rawText.replace(/\r\n?/g,'\n'),state.selection.from,state.selection.to));
    return;
  }
  if(looksLikeStandaloneHtmlWidget(rawText)){
    const widgetNode:RichNode[]=[{type:'codeBlock',attrs:{language:'html-widget'},content:[{type:'text',text:rawText.trim()}]}];
    validateBody({type:'doc',content:widgetNode});
    editor.chain().focus().insertContent(widgetNode).run();
    return;
  }
  const rich=markdownPaste(rawText)??(editor.isActive('table')?null:tabularPaste(rawText));
  if(rich){
    validateBody({type:'doc',content:rich});
    editor.schema.nodeFromJSON({type:'doc',content:rich}).check();
    editor.chain().focus().insertContent(rich).run();
    return;
  }
  const normalized=rawText.replace(/\r\n?/g,'\n');
  if(mathTokens(normalized).some(n=>n.type==='mathInline'||n.type==='mathBlock')){
    const mathNodes=plainMathContent(normalized);
    validateBody({type:'doc',content:mathNodes});
    editor.schema.nodeFromJSON({type:'doc',content:mathNodes}).check();
    editor.chain().focus().insertContent(mathNodes).run();
    return;
  }
  if(!normalized.includes('\n')){
    view.focus();
    view.dispatch(state.tr.insertText(normalized,state.selection.from,state.selection.to));
    return;
  }
  const paragraphs:RichNode[]=normalized.split(/\n{2,}/).map(block=>({
    type:'paragraph',
    content:block.split('\n').flatMap((line,idx):RichNode[]=>[
      ...(idx>0?[{type:'hardBreak'}]:[]),
      ...(line?[{type:'text',text:line}]:[]),
    ]),
  }));
  validateBody({type:'doc',content:paragraphs});
  editor.chain().focus().insertContent(paragraphs).run();
}
const alignAttribute={default:null,parseHTML:(element:HTMLElement)=>['left','center','right'].includes(element.style.textAlign)?element.style.textAlign:null,renderHTML:(attrs:Record<string,unknown>)=>['left','center','right'].includes(String(attrs.align))?{style:`text-align:${attrs.align}`}:{}};
export const AlignedCell=TableCell.extend({addAttributes(){return {...this.parent?.(),align:alignAttribute};}});
export const AlignedHeader=TableHeader.extend({addAttributes(){return {...this.parent?.(),align:alignAttribute};}});
export function normalizeCodeHTML(html:string){
  const doc=new DOMParser().parseFromString(html,'text/html');
  for(const cb of doc.querySelectorAll('code-block')){
    const pre=cb.querySelector('pre');if(!pre)continue;
    const lang=cb.querySelector('.code-block-decoration span,[data-test-id="code-block-language"]')?.textContent?.trim().toLowerCase();
    const code=pre.querySelector('code');
    if(code&&lang&&/^[a-z0-9_+-]+$/.test(lang)&&!/\blanguage-/.test(code.className))code.classList.add(`language-${lang}`);
    cb.replaceWith(pre);
  }
  for(const pre of doc.querySelectorAll('pre')){const code=pre.querySelector('code');if(code)pre.replaceChildren(code);}
  for(const element of doc.querySelectorAll<HTMLElement>('div[style]')){
    if(!doc.body.contains(element)||element.closest('pre')||!element.style.whiteSpace.startsWith('pre')||!/monospace|consolas|courier/i.test(element.style.fontFamily))continue;
    const lines=(node:Node):string=>node.nodeType===Node.TEXT_NODE?node.textContent??'':node instanceof Element&&node.tagName==='BR'?'\n':Array.from(node.childNodes).map(lines).join('')+(node instanceof Element&&node.tagName==='DIV'?'\n':'');
    const pre=doc.createElement('pre'),code=doc.createElement('code');code.textContent=lines(element).replace(/\n$/,'');pre.append(code);element.replaceWith(pre);
  }
  return doc.body.innerHTML;
}
function hasUnrenderedMarkdownSyntax(text:string):boolean{
  return /(?:^|\n)\s*(?:#{1,6}\s+\S|```|~~~|>\s*\[![a-zA-Z]+\]|[-*+]\s+\[[ xX]\]\s|\|[^\n]+\|\n\s*\|[-:\s|]+\|)|\*\*[^*\n]+\*\*|==[^=\n]+==|\]\{>>[^\n]+?<<\}|\$\$[\s\S]+?\$\$/m.test(text);
}
export const FormattedPaste=Extension.create({name:'formattedPaste',priority:1100,
  addProseMirrorPlugins(){const editor=this.editor;return [new Plugin({props:{transformPastedHTML:normalizeCodeHTML,handlePaste(view,event){
    if(view.state.selection.$from.parent.type.spec.code||view.state.selection.$from.marks().some(mark=>mark.type.name==='code'))return false;
    const clipboard=event.clipboardData,text=clipboard?.getData('text/plain')??'',html=clipboard?.getData('text/html')??'';
    if(!text)return false;
    if(looksLikeStandaloneHtmlWidget(text)&&!/data-pm-slice/i.test(html)){
      try{
        const widgetNode=[{type:'codeBlock',attrs:{language:'html-widget'},content:[{type:'text',text:text.trim()}]}];
        validateBody({type:'doc',content:widgetNode});event.preventDefault();editor.commands.insertContent(widgetNode);return true;
      }catch(error){event.preventDefault();showError(error);return true;}
    }
    if(/<(?:table|pre)\b|data-pm-slice/i.test(html))return false;
    if(/<(?:strong|b|em|i|code|a|mark|math)\b|class="[^"]*katex/i.test(html)&&!hasUnrenderedMarkdownSyntax(text))return false;
    try{
      const content=markdownPaste(text)??(editor.isActive('table')?null:tabularPaste(text));if(!content)return false;
      validateBody({type:'doc',content});
      editor.schema.nodeFromJSON({type:'doc',content}).check();
      event.preventDefault();editor.commands.insertContent(content);return true;
    }catch(error){event.preventDefault();showError(error);return true;}
  }}})];},
});
