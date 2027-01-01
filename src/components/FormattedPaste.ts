import {Extension,type Editor} from '@tiptap/core';
import {Plugin} from '@tiptap/pm/state';
import {TableCell,TableHeader} from '@tiptap/extension-table';
import {
  canFormatStructuredCode,
  isRecentInternalCodeCopy,
  parseStandaloneLanguageHeader,
} from '../domain/code-format';
import {markdownPaste,tabularPaste} from '../domain/markdown-paste';
import {mathTokens,plainMathContent} from '../domain/math-text';
import {looksLikeStandaloneHtmlWidget} from '../domain/html-widget';
import {validateBody} from '../domain/body';
import {showError} from '../state';
import type {RichNode} from '../domain/types';

export const BEFORE_DISCRETE_EDIT_EVENT='qingtu-before-discrete-edit';
export const CODE_PLAIN_CLIPBOARD_MIME='application/x-qingtu-code-plain';

export function notifyBeforeDiscreteEdit(editor:Editor):void{
  if(!editor.isDestroyed&&editor.view?.dom){
    editor.view.dom.dispatchEvent(new CustomEvent(BEFORE_DISCRETE_EDIT_EVENT));
  }
}

export function insertPlainTextIntoEditor(editor:Editor,rawText:string):void{
  const normalized=rawText.replace(/\r\n?/g,'\n');
  if(!normalized||editor.isDestroyed)return;
  const {state,view}=editor;
  if(!normalized.includes('\n')){
    view.focus();
    view.dispatch(state.tr.insertText(normalized,state.selection.from,state.selection.to).scrollIntoView());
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

export function pasteClipboardPayloadIntoEditor(
  editor:Editor,
  rawText:string,
  rawHtml?:string,
):void{
  if((!rawText&&!rawHtml)||editor.isDestroyed)return;
  const inCode=
    editor.state.selection.$from.parent.type.spec.code||
    editor.state.selection.$from.marks().some(mark=>mark.type.name==='code');
  if(inCode||!rawHtml||!rawHtml.trim()||isRecentInternalCodeCopy(rawText)){
    insertClipboardTextIntoEditor(editor,rawText);
    return;
  }
  if(typeof DataTransfer!=='undefined'&&typeof ClipboardEvent!=='undefined'&&editor.view?.dom){
    editor.view.focus();
    const clipboardData=new DataTransfer();
    if(rawText)clipboardData.setData('text/plain',rawText);
    clipboardData.setData('text/html',rawHtml);
    const ev=new ClipboardEvent('paste',{clipboardData,bubbles:true,cancelable:true});
    editor.view.dom.dispatchEvent(ev);
    return;
  }
  insertClipboardTextIntoEditor(editor,rawText);
}

export function insertClipboardTextIntoEditor(
  editor:Editor,
  rawText:string,
  options?:{forcePlainText?:boolean},
):void{
  if(!rawText||editor.isDestroyed)return;
  notifyBeforeDiscreteEdit(editor);
  const {state,view}=editor;
  const inCode=state.selection.$from.parent.type.spec.code||state.selection.$from.marks().some(mark=>mark.type.name==='code');
  if(inCode){
    view.focus();
    view.dispatch(state.tr.insertText(rawText.replace(/\r\n?/g,'\n'),state.selection.from,state.selection.to));
    return;
  }
  if(options?.forcePlainText||isRecentInternalCodeCopy(rawText)){
    insertPlainTextIntoEditor(editor,rawText);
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
  insertPlainTextIntoEditor(editor,normalized);
}

const alignAttribute={default:null,parseHTML:(element:HTMLElement)=>['left','center','right'].includes(element.style.textAlign)?element.style.textAlign:null,renderHTML:(attrs:Record<string,unknown>)=>['left','center','right'].includes(String(attrs.align))?{style:`text-align:${attrs.align}`}:{}};
export const AlignedCell=TableCell.extend({addAttributes(){return {...this.parent?.(),align:alignAttribute};}});
export const AlignedHeader=TableHeader.extend({addAttributes(){return {...this.parent?.(),align:alignAttribute};}});

const MONOSPACE_FONT_RE=/monospace|consolas|courier|menlo|monaco|sf\s*mono|sfmono|google\s*sans\s*(?:code|mono)|jetbrains\s*mono|fira\s*(?:code|mono)|cascadia|source\s*code|roboto\s*mono|ubuntu\s*mono|dejavu\s*sans\s*mono|ibm\s*plex\s*mono|inconsolata|lucida\s*console|ui-monospace/i;
const PRE_WHITESPACE_RE=/^(?:pre|break-spaces)/i;

function extractLanguageClass(el:Element|null|undefined):string|null{
  if(!el)return null;
  const dataLang=el.getAttribute('data-language')||el.getAttribute('data-lang');
  if(dataLang&&/^[a-z0-9_+-]+$/i.test(dataLang.trim()))return dataLang.trim().toLowerCase();
  const match=/\b(?:language|lang)-([a-z0-9_+-]+)\b/i.exec(el.className||'');
  return match?match[1].toLowerCase():null;
}

function setCodeLanguageClass(code:HTMLElement,lang:string|null|undefined):void{
  if(!lang||!/^[a-z0-9_+-]+$/i.test(lang))return;
  if(!/\blanguage-[a-z0-9_+-]+\b/i.test(code.className)){
    code.classList.add(`language-${lang.toLowerCase()}`);
  }
}

function extractPreLines(root:Node):string{
  const walk=(node:Node):string=>{
    if(node.nodeType===Node.TEXT_NODE)return node.textContent??'';
    if(!(node instanceof Element))return '';
    const tag=node.tagName;
    if(tag==='BUTTON'||tag==='SELECT'||tag==='SVG'||tag==='STYLE'||tag==='SCRIPT')return '';
    if(tag==='BR')return '\n';
    const isLineBlock=
      tag==='DIV'||
      tag==='P'||
      tag==='LI'||
      tag==='TR'||
      node.classList.contains('cm-line')||
      node.classList.contains('view-line');
    if(isLineBlock&&node.childNodes.length===1&&node.firstChild instanceof Element&&node.firstChild.tagName==='BR'){
      return '\n';
    }
    const inner=Array.from(node.childNodes).map(walk).join('');
    if(isLineBlock&&!inner.endsWith('\n'))return inner+'\n';
    return inner;
  };
  return walk(root).replace(/\u00a0/g,' ').replace(/\n$/,'');
}

function looksLikeDetachedCodeBody(el:Element,text:string):boolean{
  if(canFormatStructuredCode(text))return true;
  if(el.matches('[class*="code"],[class*="cm-"],[class*="prism"],[class*="hljs"],[class*="shiki"],[class*="monaco"],[class*="syntax"]')){
    return true;
  }
  return /^(?:def\s+\w+|class\s+\w+|import\s+\S+|from\s+\S+\s+import\s+|function\s+\w+|(?:const|let|var|export|async)\s+\w+|#include\s+[<"]|package\s+\w+|(?:pub\s+)?fn\s+\w+|SELECT\s+.+\s+FROM\s+|#!\/)/m.test(text);
}

export function normalizeCodeHTML(html:string){
  const doc=new DOMParser().parseFromString(html,'text/html');
  const isPmSlice=Boolean(doc.querySelector('[data-pm-slice]'));

  // 1. Unwrap dedicated webpage code-block custom elements & wrappers (Gemini, ChatGPT, DeepSeek, etc.)
  for(const cb of doc.querySelectorAll('code-block,ms-code-block,[data-code-block],[data-testid="code-block"]')){
    if(!doc.body.contains(cb))continue;
    let lang=
      parseStandaloneLanguageHeader(
        cb.querySelector('.code-block-decoration,[data-test-id="code-block-language"],.code-block-header,[class*="code-header"]')?.textContent??'',
      )??extractLanguageClass(cb);
    for(const chrome of cb.querySelectorAll('button,[role="button"],.code-block-decoration,.code-block-header,.code-block-actions,[class*="copy-btn"],[class*="copy-code"],select,svg')){
      if(!lang){
        lang=parseStandaloneLanguageHeader(chrome.textContent??'');
      }
      chrome.remove();
    }
    const existingPre=cb.querySelector('pre');
    if(existingPre){
      if(!lang)lang=extractLanguageClass(existingPre)??extractLanguageClass(existingPre.querySelector('code'));
      let code=existingPre.querySelector('code');
      if(!code){
        code=doc.createElement('code');
        code.textContent=extractPreLines(existingPre);
        existingPre.replaceChildren(code);
      }
      setCodeLanguageClass(code,lang);
      cb.replaceWith(existingPre);
      continue;
    }
    const bodySource=cb.querySelector('.formatted-code-block-internal-container,.cm-content,.view-lines,code')??cb;
    const pre=doc.createElement('pre');
    const code=doc.createElement('code');
    setCodeLanguageClass(code,lang);
    code.textContent=extractPreLines(bodySource);
    pre.append(code);
    cb.replaceWith(pre);
  }

  // 2. Safely clean <pre> blocks without destroying sibling code or multi-line <code> children
  for(const pre of doc.querySelectorAll('pre')){
    let headerLang=extractLanguageClass(pre);
    for(const chrome of pre.querySelectorAll('button,[role="button"],.code-block-decoration,.code-block-header,.code-block-actions,[class*="copy-btn"],[class*="copy-code"],select,svg')){
      if(!headerLang){
        headerLang=parseStandaloneLanguageHeader(chrome.textContent??'');
      }
      chrome.remove();
    }
    const codes=Array.from(pre.querySelectorAll('code'));
    if(codes.length===1){
      const firstCode=codes[0];
      const codeLang=extractLanguageClass(firstCode)??headerLang;
      const badgeLang=!extractLanguageClass(firstCode)?parseStandaloneLanguageHeader(firstCode.textContent??''):null;
      const clone=pre.cloneNode(true) as HTMLElement;
      clone.querySelector('code')?.remove();
      const outsideText=extractPreLines(clone).trim();
      if(badgeLang&&outsideText){
        // firstCode was ONLY a language badge inside <pre>, while real code sat outside it!
        const cleanCode=doc.createElement('code');
        setCodeLanguageClass(cleanCode,badgeLang);
        cleanCode.textContent=outsideText;
        pre.replaceChildren(cleanCode);
      }else{
        setCodeLanguageClass(firstCode,codeLang);
        pre.replaceChildren(firstCode);
      }
    }else if(codes.length>1){
      const firstBadge=!extractLanguageClass(codes[0])?parseStandaloneLanguageHeader(codes[0].textContent??''):null;
      if(codes.length===2&&firstBadge&&(codes[1].textContent?.trim().length??0)>0&&!codes[0].closest('.line,.cm-line,.view-line')){
        const bodyCode=codes[1];
        setCodeLanguageClass(bodyCode,extractLanguageClass(bodyCode)??firstBadge);
        pre.replaceChildren(bodyCode);
      }else{
        const mergedLang=headerLang??codes.map(c=>extractLanguageClass(c)).find(Boolean)??null;
        const cleanCode=doc.createElement('code');
        setCodeLanguageClass(cleanCode,mergedLang);
        cleanCode.textContent=extractPreLines(pre);
        pre.replaceChildren(cleanCode);
      }
    }
  }

  // 3. Convert CodeMirror / Monaco / monospace pre-formatted DIV containers into <pre><code>
  for(const element of doc.querySelectorAll<HTMLElement>('.cm-content,.view-lines,.formatted-code-block-internal-container,div[style]')){
    if(!doc.body.contains(element)||element.closest('pre'))continue;
    const isKnownEditorClass=element.matches('.cm-content,.view-lines,.formatted-code-block-internal-container');
    if(!isKnownEditorClass){
      if(!PRE_WHITESPACE_RE.test(element.style.whiteSpace)||!MONOSPACE_FONT_RE.test(element.style.fontFamily)){
        continue;
      }
    }
    const pre=doc.createElement('pre');
    const code=doc.createElement('code');
    setCodeLanguageClass(code,extractLanguageClass(element));
    code.textContent=extractPreLines(element);
    pre.append(code);
    element.replaceWith(pre);
  }

  // 4. Reunite detached language-header bars with their adjacent code body
  if(!isPmSlice){
    // 4a. Non-<pre> header bar immediately above <pre> (e.g. <div><span>text</span><button>Copy</button></div><pre>...</pre>)
    for(const pre of Array.from(doc.querySelectorAll('pre'))){
      if(!doc.body.contains(pre))continue;
      const prev=pre.previousElementSibling;
      if(!prev||prev.tagName==='PRE')continue;
      const hasHeaderCue=
        Boolean(prev.querySelector('button,[role="button"],svg'))||
        /\b(?:copy|复制|header|decoration|toolbar|lang)\b/i.test(`${prev.className} ${prev.textContent??''}`);
      if(!hasHeaderCue)continue;
      const lang=parseStandaloneLanguageHeader(prev.textContent??'');
      if(!lang)continue;
      const code=pre.querySelector('code');
      if(code)setCodeLanguageClass(code,lang);
      prev.remove();
    }

    // 4b. Fake 1-word language <pre><code>text</code></pre> followed by the actual code block or payload div/p
    for(const pre of Array.from(doc.querySelectorAll('pre'))){
      if(!doc.body.contains(pre))continue;
      const codeEl=pre.querySelector('code');
      if(extractLanguageClass(pre)||extractLanguageClass(codeEl))continue;
      const lang=parseStandaloneLanguageHeader(pre.textContent??'');
      if(!lang)continue;
      const next=pre.nextElementSibling;
      if(!next)continue;
      if(next.tagName==='PRE'){
        let nextCode=next.querySelector('code');
        if(!nextCode){
          nextCode=doc.createElement('code');
          nextCode.textContent=extractPreLines(next);
          next.replaceChildren(nextCode);
        }
        setCodeLanguageClass(nextCode,lang);
        pre.remove();
      }else if(/^(?:DIV|P|SECTION)$/.test(next.tagName)){
        const nextText=extractPreLines(next).trim();
        if(nextText&&looksLikeDetachedCodeBody(next,nextText)){
          const mergedPre=doc.createElement('pre');
          const mergedCode=doc.createElement('code');
          setCodeLanguageClass(mergedCode,lang);
          mergedCode.textContent=nextText;
          mergedPre.append(mergedCode);
          next.replaceWith(mergedPre);
          pre.remove();
        }
      }
    }
  }

  return doc.body.innerHTML;
}

function hasUnrenderedMarkdownSyntax(text:string):boolean{
  return /(?:^|\n)\s*(?:#{1,6}\s+\S|```|~~~|>\s*\[![a-zA-Z]+\]|[-*+]\s+\[[ xX]\]\s|\|[^\n]+\|\n\s*\|[-:\s|]+\|)|\*\*[^*\n]+\*\*|==[^=\n]+==|\]\{>>[^\n]+?<<\}|\$\$[\s\S]+?\$\$/m.test(text);
}

function hasRichMathHTML(html:string):boolean{
  return /<(?:math|mjx-container|annotation)\b|data-(?:math|latex|tex|formula|math-source)\b|class="[^"]*(?:katex|math-block|math-inline|msupsub|mfrac|sqrt|vlist-t|mjx-|MathJax|mwe-math)|font-family:[^"']*KaTeX|eeimg=/i.test(
    html
  );
}

export const FormattedPaste=Extension.create({name:'formattedPaste',priority:1100,
  addProseMirrorPlugins(){const editor=this.editor;return [new Plugin({props:{transformPastedHTML:normalizeCodeHTML,handlePaste(view,event){
    if(view.state.selection.$from.parent.type.spec.code||view.state.selection.$from.marks().some(mark=>mark.type.name==='code'))return false;
    const clipboard=event.clipboardData,text=clipboard?.getData('text/plain')??'',html=clipboard?.getData('text/html')??'';
    if(!text)return false;
    // Text copied FROM inside a code block (via ⌘C / Ctrl+C or "复制" button) pastes as plain text!
    if(clipboard?.getData(CODE_PLAIN_CLIPBOARD_MIME)==='1'||(!html&&isRecentInternalCodeCopy(text))){
      try{
        event.preventDefault();
        insertPlainTextIntoEditor(editor,text);
        return true;
      }catch(error){event.preventDefault();showError(error);return true;}
    }
    if(looksLikeStandaloneHtmlWidget(text)&&!/data-pm-slice/i.test(html)){
      try{
        const widgetNode=[{type:'codeBlock',attrs:{language:'html-widget'},content:[{type:'text',text:text.trim()}]}];
        validateBody({type:'doc',content:widgetNode});event.preventDefault();editor.commands.insertContent(widgetNode);return true;
      }catch(error){event.preventDefault();showError(error);return true;}
    }
    if(/<(?:table|pre)\b|data-pm-slice/i.test(html))return false;
    if((/<(?:strong|b|em|i|code|a|mark|math)\b/i.test(html)||hasRichMathHTML(html))&&!hasUnrenderedMarkdownSyntax(text))return false;
    try{
      const content=markdownPaste(text)??(editor.isActive('table')?null:tabularPaste(text));if(!content)return false;
      validateBody({type:'doc',content});
      editor.schema.nodeFromJSON({type:'doc',content}).check();
      event.preventDefault();editor.commands.insertContent(content);return true;
    }catch(error){event.preventDefault();showError(error);return true;}
  }}})];},
});
