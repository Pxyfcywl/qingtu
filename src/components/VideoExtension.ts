import {Node} from '@tiptap/core';
import {NodeSelection} from '@tiptap/pm/state';
import {assetUrl} from '../bridge';
import {getState} from '../state';
import {claimPlayback,releasePlayback} from '../domain/playback-session';

export const Video=Node.create({name:'video',group:'block',atom:true,selectable:true,draggable:false,
  addAttributes(){return {assetId:{default:'',parseHTML:element=>element.getAttribute('data-asset-id')}};},
  parseHTML(){return [{tag:'div[data-video]'}];},
  renderHTML({node}){return ['div',{'data-video':'','data-asset-id':node.attrs.assetId,class:'editor-video'},'▶ 本地视频'];},
  addNodeView(){return ({node,getPos,editor})=>{
    const id=String(node.attrs.assetId),dom=document.createElement('div'),video=document.createElement('video'),
      shield=document.createElement('div'),collapseBtn=document.createElement('button'),error=document.createElement('span'),owner={};
    let live=true,expanded=false;
    dom.className='editor-video';dom.dataset.expanded='false';dom.contentEditable='false';
    video.controls=false;video.preload='metadata';video.className='asset-video';video.setAttribute('aria-label','正文视频播放器');
    shield.className='editor-video-shield';
    shield.title='单击选中（按 Delete / Backspace 删除） · 双击展开播放';
    shield.innerHTML='<span class="editor-video-play" aria-hidden="true">▶</span><span class="editor-video-hint">单击选中 · 双击播放</span>';
    collapseBtn.type='button';collapseBtn.className='editor-video-collapse';collapseBtn.textContent='收起播放';collapseBtn.hidden=true;
    const stop=()=>{video.pause();releasePlayback(owner);};
    const setExpanded=(next:boolean)=>{
      expanded=next;
      dom.dataset.expanded=String(next);
      video.controls=next;
      shield.hidden=next;
      collapseBtn.hidden=!next;
      if(!next)stop();
    };
    const selectThis=()=>{
      const pos=typeof getPos==='function'?getPos():undefined;
      if(typeof pos==='number'&&!editor.isDestroyed){
        editor.view.dispatch(editor.state.tr.setSelection(NodeSelection.create(editor.state.doc,pos)));
        editor.view.focus();
      }
    };
    shield.onclick=event=>{event.preventDefault();event.stopPropagation();selectThis();};
    shield.ondblclick=event=>{
      event.preventDefault();event.stopPropagation();
      setExpanded(true);
      void video.play().catch(()=>{});
    };
    collapseBtn.onclick=event=>{
      event.preventDefault();event.stopPropagation();
      setExpanded(false);
      selectThis();
    };
    video.onplay=()=>claimPlayback(owner,stop);
    error.className='editor-video-error';error.hidden=true;error.textContent='此视频无法播放，请使用 H.264 编码的 MP4';
    video.onerror=()=>{if(live&&video.getAttribute('src')){error.hidden=false;setExpanded(false);}};
    dom.append(video,shield,collapseBtn,error);
    assetUrl(id).then(src=>{if(live)video.src=src;}).catch(()=>{if(live)error.hidden=false;});
    if(getState().library?.assets.find(asset=>asset.id===id)?.thumbnailPath)assetUrl(id,true).then(src=>{if(live)video.poster=src;}).catch(()=>{});
    return {
      dom,
      selectNode(){dom.classList.add('ProseMirror-selectednode');},
      deselectNode(){dom.classList.remove('ProseMirror-selectednode');if(expanded)setExpanded(false);},
      stopEvent(event){
        if(expanded){
          if(event.type==='keydown'&&(event as KeyboardEvent).key==='Escape'){setExpanded(false);selectThis();return true;}
          return !event.type.startsWith('key');
        }
        return /^(mousedown|mouseup|click|dblclick|pointerdown|pointerup|dragstart)$/.test(event.type);
      },
      ignoreMutation:()=>true,
      update:next=>next.type.name==='video'&&next.attrs.assetId===id,
      destroy(){live=false;stop();video.onplay=null;video.onerror=null;video.removeAttribute('src');video.load();},
    };
  };},
});
