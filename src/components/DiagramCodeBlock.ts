import CodeBlockLowlight from '@tiptap/extension-code-block-lowlight';
import {attachDiagram,isMermaid,openDiagram} from './diagram-runtime';
import {attachWidget,isHtmlWidgetLanguage,openWidgetFullscreen} from './widget-runtime';
import '../styles-diagrams.css';
import '../styles-widgets.css';

// Preserve the existing codeBlock schema, clipboard semantics and Lowlight marks,
// while providing live inline preview for both Mermaid diagrams and HTML interactive widgets.
export const DiagramCodeBlock=CodeBlockLowlight.extend({
  addNodeView(){return ({node})=>{
    let current=node;
    let diagram:ReturnType<typeof attachDiagram>|undefined;
    let widget:ReturnType<typeof attachWidget>|undefined;
    let timer:ReturnType<typeof setTimeout>|undefined;
    let closeModal:(()=>void)|undefined;
    let sourceCollapsed=isHtmlWidgetLanguage(String(node.attrs.language??''))&&node.textContent.trim().length>360;
    let userToggledCollapse=false;

    const dom=document.createElement('div');dom.className='editor-code-block';
    const pre=document.createElement('pre'),code=document.createElement('code');pre.append(code);

    const preview=document.createElement('section');preview.contentEditable='false';
    const tools=document.createElement('div');
    const label=document.createElement('span');
    const actions=document.createElement('div');actions.className='widget-actions';

    const toggleSourceBtn=document.createElement('button');
    toggleSourceBtn.type='button';
    const syncCollapseUi=()=>{
      const isWidget=isHtmlWidgetLanguage(String(current.attrs.language??''));
      dom.classList.toggle('is-source-collapsed',isWidget&&sourceCollapsed);
      toggleSourceBtn.hidden=!isWidget;
      toggleSourceBtn.textContent=sourceCollapsed?'展开 HTML 源码':'收起 HTML 源码';
    };
    toggleSourceBtn.onclick=event=>{
      event.preventDefault();event.stopPropagation();
      userToggledCollapse=true;
      sourceCollapsed=!sourceCollapsed;
      syncCollapseUi();
    };

    const expandBtn=document.createElement('button');
    expandBtn.type='button';
    expandBtn.onclick=event=>{
      event.preventDefault();event.stopPropagation();
      closeModal?.();
      const language=String(current.attrs.language??'');
      if(isMermaid(language))closeModal=openDiagram(current.textContent);
      else if(isHtmlWidgetLanguage(language))closeModal=openWidgetFullscreen(current.textContent);
    };

    actions.append(toggleSourceBtn,expandBtn);
    tools.append(label,actions);
    const surface=document.createElement('div');
    preview.append(tools,surface);
    dom.append(pre,preview);

    const refresh=()=>{
      const language=String(current.attrs.language??'');
      pre.dataset.language=language;code.className=language?'language-'+language:'';
      const mermaidActive=isMermaid(language);
      const widgetActive=isHtmlWidgetLanguage(language);
      const active=mermaidActive||widgetActive;

      preview.hidden=!active;
      dom.classList.toggle('has-diagram',mermaidActive);
      dom.classList.toggle('has-widget',widgetActive);
      if(widgetActive&&!userToggledCollapse&&current.textContent.trim().length>360){
        sourceCollapsed=true;
      }
      if(!widgetActive){
        sourceCollapsed=false;
      }
      syncCollapseUi();

      if(timer)clearTimeout(timer);
      if(!active){
        diagram?.destroy();diagram=undefined;
        widget?.destroy();widget=undefined;
        surface.replaceChildren();
        return;
      }
      if(mermaidActive){
        widget?.destroy();widget=undefined;
        preview.className='diagram-block diagram-editor-preview';
        tools.className='diagram-tools';
        surface.className='diagram-surface';
        label.textContent='Mermaid 实时预览';
        expandBtn.textContent='放大图表';
        if(!diagram)diagram=attachDiagram(surface,current.textContent);
        else timer=setTimeout(()=>diagram?.update(current.textContent),150);
      }else{
        diagram?.destroy();diagram=undefined;
        preview.className='widget-block widget-editor-preview';
        tools.className='widget-tools';
        surface.className='widget-surface';
        label.textContent='✦ 交互式组件实时预览';
        label.className='widget-badge';
        expandBtn.textContent='全屏交互';
        expandBtn.className='widget-primary-btn';
        if(!widget)widget=attachWidget(surface,current.textContent);
        else timer=setTimeout(()=>widget?.update(current.textContent),320);
      }
    };
    refresh();
    return {
      dom,
      contentDOM:code,
      update(next){if(next.type!==current.type)return false;current=next;refresh();return true;},
      stopEvent(event){return preview.contains(event.target as globalThis.Node);},
      ignoreMutation(mutation){return mutation.type!=='selection'&&!code.contains(mutation.target);},
      destroy(){if(timer)clearTimeout(timer);diagram?.destroy();widget?.destroy();closeModal?.();},
    };
  };},
});
