import {Extension,Node,InputRule} from '@tiptap/core';
import {Plugin} from '@tiptap/pm/state';
import {Fragment,Slice} from '@tiptap/pm/model';
import {mathNodeView} from './math-node-view';
import 'katex/dist/katex.min.css';
import {
  isOrphanedKatexSpan,
  reconstructLatexFromKatexHtml,
  reconstructLatexFromMathML,
} from '../domain/katex-html-to-latex';
import {convertMathContent,mathTokens,plainMathContent} from '../domain/math-text';
import type {RichNode} from '../domain/types';

export const math=(name:string,inline:boolean)=>Node.create({
  name,group:inline?'inline':'block',inline,atom:true,
  addAttributes(){return {latex:{default:'',parseHTML:element=>element.getAttribute('data-latex')??element.getAttribute('latex')??element.textContent??''}};},
  parseHTML(){
    return inline
      ? [{tag:`span[data-${name}]`},{tag:'span[data-math-inline]'}]
      : [{tag:'div[data-math-block]'},{tag:`div[data-${name}]`},{tag:`span[data-${name}]`}];
  },
  renderHTML({node}){return [inline?'span':'div',{[`data-${name}`]:'','data-latex':node.attrs.latex,class:inline?'math-inline':'math-block'},String(node.attrs.latex)];},
  renderText({node}){return inline?`$${node.attrs.latex}$`:`$$\n${node.attrs.latex}\n$$`;},
  addInputRules(){return [new InputRule({
    find:inline?/(?<![\\$])(?:\$([^$\n]+)\$|\\\((.+?)\\\))$/:/(?:\$\$([^$]+)\$\$|\\\[(.+?)\\\])$/,
    handler:({range,match,chain})=>{chain().insertContentAt(range,{type:name,attrs:{latex:(match[1]??match[2]).trim()}}).run();},
  })];},
  addNodeView(){return mathNodeView(name,inline);},
});

function createMathPlaceholder(doc:Document,latex:string,block:boolean):HTMLElement{
  const trimmed=latex.trim();
  const replacement=doc.createElement(block?'div':'span');
  replacement.setAttribute(block?'data-math-block':'data-math-inline','');
  replacement.setAttribute(block?'data-mathBlock':'data-mathInline','');
  replacement.setAttribute('data-latex',trimmed);
  replacement.textContent=trimmed;
  return replacement;
}

function extractExplicitLatex(element:Element):string|null{
  const directAttr=
    element.getAttribute('data-latex')??
    element.getAttribute('data-math')??
    element.getAttribute('data-tex')??
    element.getAttribute('data-formula')??
    element.getAttribute('data-math-source')??
    element.getAttribute('data-original-latex');
  if(directAttr&&directAttr.trim())return directAttr.trim();

  if(element.tagName==='IMG'){
    const alt=element.getAttribute('alt')?.trim()??'';
    if(alt){
      const unwrapped=alt.replace(/^\{\\displaystyle\s*([\s\S]*?)\}$/,'$1').trim();
      if(unwrapped)return unwrapped;
    }
  }

  const annotation=
    element.querySelector('annotation[encoding*="tex" i],annotation[encoding*="latex" i]')??
    element.querySelector('semantics > annotation:last-of-type');
  if(annotation?.textContent?.trim())return annotation.textContent.trim();

  if(element.matches('script[type^="math/"]')&&element.textContent?.trim()){
    return element.textContent.trim();
  }
  return null;
}

function isDisplayMathElement(element:Element):boolean{
  if(
    element.matches(
      '.katex-display,.math-block,.MathJax_Display,[data-math-block],[data-mathblock]'
    )
  ){
    return true;
  }
  if(
    element.getAttribute('display')==='block'||
    element.getAttribute('display')==='true'||
    element.getAttribute('mode')==='display'||
    element.getAttribute('type')?.includes('mode=display')
  ){
    return true;
  }
  if(element.querySelector('.katex-display'))return true;
  if(element.tagName==='DIV'&&(element.hasAttribute('data-math')||element.hasAttribute('data-latex'))){
    return true;
  }
  return false;
}

// Browsers often copy rendered KaTeX `.katex-html` spans WITHOUT `<annotation>` when a user
// manually drag-selects a formula on Gemini / ChatGPT / DeepSeek (or when Gemini uses `output: "html"`).
// Reconstruct clean LaTeX from explicit annotations, MathML, or KaTeX `.katex-html` AST!
export function normalizeMathHTML(html:string):string {
  const doc=new DOMParser().parseFromString(html,'text/html');

  // 1. Standard & web-chat formula containers (Gemini, ChatGPT, DeepSeek, MathJax, Wikipedia/Zhihu math img)
  const candidates=doc.querySelectorAll(
    '.katex-display,.math-block,.math-inline,.katex,.katex-html,mjx-container,math,[data-math],[data-latex],[data-tex],[data-formula],[data-math-source],script[type^="math/"],img.mwe-math-fallback-image-inline,img.mwe-math-fallback-image-display,img[eeimg],img[data-latex]'
  );
  for(const element of candidates){
    if(!doc.body.contains(element))continue;
    let latex=extractExplicitLatex(element);
    if(!latex){
      const mathEl=element.matches('math')?element:element.querySelector('math');
      if(mathEl)latex=reconstructLatexFromMathML(mathEl);
    }
    if(!latex&&(element.matches('.katex-display,.katex,.katex-html,.math-block,.math-inline')||element.querySelector('.katex-html,.base,.msupsub,.mfrac,.sqrt'))){
      latex=reconstructLatexFromKatexHtml(element);
    }
    if(!latex)continue;
    const block=isDisplayMathElement(element)||element.matches('img.mwe-math-fallback-image-display');
    element.replaceWith(createMathPlaceholder(doc,latex,block));
  }

  // 2. Partial or inner manual drag-selection directly inside `.katex-html` (bare `span.base` / `.mord` siblings without outer `.katex`)
  const parentsToScan=new Set<Element>([doc.body,...Array.from(doc.body.querySelectorAll('div,p,span,li,td,th'))]);
  for(const parent of parentsToScan){
    if(!doc.body.contains(parent))continue;
    if(parent.closest('[data-math-block],[data-math-inline],[data-mathblock],[data-mathinline],pre,code'))continue;
    const children=Array.from(parent.childNodes);
    let i=0;
    while(i<children.length){
      const node=children[i];
      if(!(node instanceof Element)||!isOrphanedKatexSpan(node)){
        i++;
        continue;
      }
      const run:ChildNode[]=[node];
      let j=i+1;
      while(j<children.length){
        const next=children[j];
        if(next instanceof Element&&isOrphanedKatexSpan(next)){
          run.push(next);
          j++;
        }else if(next.nodeType===3&&!(next.textContent??'').trim()){
          run.push(next);
          j++;
        }else{
          break;
        }
      }
      const tempWrap=doc.createElement('span');
      for(const item of run)tempWrap.append(item.cloneNode(true));
      const latex=reconstructLatexFromKatexHtml(tempWrap);
      if(latex){
        const firstEl=run[0] as Element;
        const onlyContentInBlock=
          (parent.tagName==='DIV'||parent.tagName==='P'||parent===doc.body)&&
          children.every(c=>run.includes(c)||(c.nodeType===3&&!(c.textContent??'').trim()));
        const isStandaloneDisplay=onlyContentInBlock&&run.some(r=>r instanceof Element&&Boolean(r.querySelector('.mfrac,.sqrt,.op-limits,.mtable,.delimsizing')));
        const placeholder=createMathPlaceholder(doc,latex,isStandaloneDisplay);
        firstEl.replaceWith(placeholder);
        for(let k=1;k<run.length;k++)run[k].parentNode?.removeChild(run[k]);
      }
      i=j;
    }
  }

  // 3. Unwrap `<p>` wrappers around standalone block formulas (`<p><div data-math-block>...</div></p>`)
  for(const blockMath of Array.from(doc.querySelectorAll('p > div[data-math-block]'))){
    const p=blockMath.parentElement;
    if(!p)continue;
    const hasOtherContent=Array.from(p.childNodes).some(
      n=>n!==blockMath&&!(n.nodeType===3&&!(n.textContent??'').trim())
    );
    if(!hasOtherContent){
      p.replaceWith(blockMath);
    }
  }

  return doc.body.innerHTML;
}

export const MathClipboard=Extension.create({name:'mathClipboard',
  addProseMirrorPlugins(){const editor=this.editor;return [new Plugin({props:{
    transformPastedHTML:normalizeMathHTML,
    transformPasted(slice,view){
      if(view.state.selection.$from.parent.type.spec.code)return slice;
      const content=convertMathContent((slice.content.toJSON()??[]) as RichNode[]);
      const fragment=Fragment.fromJSON(editor.schema,content),open=Slice.maxOpen(fragment);
      return new Slice(fragment,Math.min(slice.openStart,open.openStart),Math.min(slice.openEnd,open.openEnd));
    },
    handlePaste(view,event){
      const text=event.clipboardData?.getData('text/plain')??'';
      if(event.clipboardData?.getData('text/html')||view.state.selection.$from.parent.type.spec.code||view.state.selection.$from.marks().some(mark=>mark.type.name==='code'))return false;
      if(!mathTokens(text).some(node=>node.type==='mathInline'||node.type==='mathBlock'))return false;
      editor.commands.insertContent(plainMathContent(text));return true;
    },
  }})];},
});
