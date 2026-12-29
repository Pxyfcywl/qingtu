import { useCallback,useEffect,useRef,useState,useLayoutEffect } from 'react';
import { Play, ImageOff, Film, ImagePlus, FileText } from 'lucide-react';
import { assetUrl } from '../bridge';
import { useAppValue,getState,patchState,addAsset } from '../state';
import { enrichPdf } from '../media-import';
import { createTaskPool } from '../domain/task-pool';
import {createThumbnailCache,readThumbnail} from '../domain/thumbnail-resource';
import {claimPlayback,ownsPlayback,releasePlayback} from '../domain/playback-session';

const releasedVideos=new WeakSet<HTMLVideoElement>();
function releaseVideo(video:HTMLVideoElement){
  if(!releasedVideos.has(video)){releasedVideos.add(video);video.addEventListener('play',()=>video.pause());}
  video.autoplay=false;video.pause();video.removeAttribute('src');video.load();video.pause();
}
const loadImage=createTaskPool(2);
const thumbnails=createThumbnailCache(async(id,signal)=>{
 const url=await assetUrl(id,true);signal.throwIfAborted();
 return readThumbnail(await fetch(url,{signal,cache:'no-store'}),signal);
});
const originalImages=createThumbnailCache(async(id,signal)=>{
 const url=await assetUrl(id,false);signal.throwIfAborted();
 return readThumbnail(await fetch(url,{signal,cache:'no-store'}),signal);
});
function useImageResource(id?:string,thumbnail=false){
  const storagePath=useAppValue(s=>s.library?.storagePath);
  const [state,setState]=useState({src:'',failed:false});
  useEffect(()=>{
    const cache=thumbnail?thumbnails:originalImages;
    const controller=new AbortController(),signal=controller.signal;let lease:ReturnType<typeof cache.acquire>|undefined;setState({src:'',failed:false});
    if(id)void loadImage(async()=>{
      lease=cache.acquire((storagePath??'')+'\0'+id,id);const url=await lease.promise;signal.throwIfAborted();
      await new Promise<void>((resolve,reject)=>{
        const image=new Image();
        const cleanup=()=>{clearTimeout(timeout);signal.removeEventListener('abort',abort);image.onload=null;image.onerror=null;};
        const abort=()=>{cleanup();image.removeAttribute('src');reject(signal.reason);};
        const timeout=setTimeout(()=>{cleanup();image.removeAttribute('src');reject(new Error('图片读取超时'));},10000);
        image.onload=()=>{cleanup();image.removeAttribute('src');resolve();};image.onerror=()=>{cleanup();image.removeAttribute('src');reject(new Error('图片读取失败'));};
        signal.addEventListener('abort',abort,{once:true});image.src=url;
      });return url;
    },signal).then(src=>{if(!signal.aborted)setState({src,failed:false});}).catch(()=>{lease?.release();lease=undefined;if(!signal.aborted)setState({src:'',failed:true});});
    return()=>{controller.abort();lease?.release();lease=undefined;};
  },[id,storagePath,thumbnail]);
  return {...state,loading:!!id&&!state.src&&!state.failed};
}
function useThumbnail(id?:string){return useImageResource(id,true);}
let activePreviewAssetId='';
export function getActivePreviewAssetId(){return activePreviewAssetId;}
export function ImageAsset({id,alt = '',onOpen,openOnSingleClick=false}:{id:string;alt?:string;onOpen?:(url:string)=>void;openOnSingleClick?:boolean}) {
  const asset=useAppValue(s=>s.library?.assets.find(a=>a.id===id));
  const aspectRatio=asset&&Number.isFinite(asset.width)&&Number.isFinite(asset.height)&&asset.width>0&&asset.height>0?`${asset.width} / ${asset.height}`:undefined;
  const {src,failed:loadFailed}=useImageResource(id,false);const [failed,setFailed]=useState(false);
  useEffect(()=>setFailed(false),[id,src]);
  if(failed||loadFailed) return <span className="media-error"><ImageOff size={24}/> 图片暂时无法读取</span>;
  const selectEnclosingNode=(target:EventTarget&HTMLElement)=>{const nodeId=target.closest('[data-node-id]')?.getAttribute('data-node-id');if(nodeId)patchState({selectedId:nodeId});};
  const preview=(event:React.MouseEvent)=>{event.stopPropagation();selectEnclosingNode(event.currentTarget as HTMLElement);const origin=getState();assetUrl(id).then(url=>{const current=getState();if(current.doc?.id===origin.doc?.id&&current.library?.storagePath===origin.library?.storagePath){activePreviewAssetId=id;if(onOpen)onOpen(url);else patchState({notice:'image:'+url});}}).catch(()=>setFailed(true));};
  const handleClick=(event:React.MouseEvent)=>{if(openOnSingleClick){preview(event);return;}selectEnclosingNode(event.currentTarget as HTMLElement);};
  const hint=openOnSingleClick?'点击放大 · 滚轮缩放 · 左键拖动':'单击选中 · 右键可复制图片 · 双击放大查看';
  return src ? <img className="asset-image" data-asset-id={id} src={src} alt={alt} draggable={false} title={hint} style={{aspectRatio}} onError={()=>setFailed(true)} onClick={handleClick} onDoubleClick={preview}/> : <span className="media-placeholder" style={aspectRatio?{aspectRatio,minHeight:0}:undefined}/>;
}
export function openImagePreview(id:string){
  const origin=getState();
  void assetUrl(id).then(url=>{const current=getState();if(current.doc?.id===origin.doc?.id&&current.library?.storagePath===origin.library?.storagePath){activePreviewAssetId=id;patchState({notice:'image:'+url});}}).catch(error=>patchState({error:String(error)}));
}
export function VideoAsset({id,poster,editable,onAdd}:{id?:string;poster?:string;editable?:boolean;onAdd?:()=>void}) {
  const storagePath=useAppValue(s=>s.library?.storagePath);
  const docId=useAppValue(s=>s.doc?.id);
  const exporting=useAppValue(s=>s.busy==='正在生成导图图片…');
  const thumbnail=useAppValue(s=>s.library?.assets.find(a=>a.id===id)?.thumbnailPath);
  const coverImage=useThumbnail(id&&thumbnail&&!poster?id:undefined);const cover=poster??coverImage.src;
  const [src,setSrc]=useState('');const [failed,setFailed]=useState(false);const ref=useRef<HTMLVideoElement>(null);
  const owner=useRef({}),requests=useRef(0),playback=useRef({time:0,volume:1,muted:false,rate:1});
  const stopPlayback=useCallback((render=true)=>{
    ++requests.current;const video=ref.current;
    if(video&&!releasedVideos.has(video)){playback.current={time:!video.ended&&Number.isFinite(video.currentTime)?video.currentTime:0,volume:video.volume,muted:video.muted,rate:video.playbackRate};releaseVideo(video);}
    releasePlayback(owner.current);if(render)setSrc('');
  },[]);
  useLayoutEffect(()=>{stopPlayback(false);playback.current={time:0,volume:1,muted:false,rate:1};setSrc('');setFailed(false);return()=>stopPlayback(false);},[id,storagePath,docId,stopPlayback]);
  const previous=useRef<HTMLVideoElement|null>(null);
  const bindVideo=useCallback((video:HTMLVideoElement|null)=>{
    if(previous.current&&previous.current!==video)releaseVideo(previous.current);
    if(video){video.volume=playback.current.volume;video.muted=playback.current.muted;video.playbackRate=playback.current.rate;}
    previous.current=video;ref.current=video;
  },[]);
  useEffect(()=>{if(exporting)stopPlayback();},[exporting,stopPlayback]);
  const beginPlayback=()=>{
    if(!id)return;
    const origin=getState(),request=++requests.current;claimPlayback(owner.current,stopPlayback);
    assetUrl(id).then(url=>{
      const current=getState();
      if(request===requests.current&&ownsPlayback(owner.current)&&current.doc?.id===origin.doc?.id&&current.library?.storagePath===origin.library?.storagePath){setFailed(false);setSrc(url);}
    }).catch(()=>{if(request===requests.current&&ownsPlayback(owner.current)){releasePlayback(owner.current);setFailed(true);}});
  };
  const selectEnclosingNode=(event:React.MouseEvent)=>{
    const nodeId=(event.currentTarget as HTMLElement).closest('[data-node-id]')?.getAttribute('data-node-id');
    if(nodeId)patchState({selectedId:nodeId});
  };
  if(!id) return <button className="video-empty nodrag" onClick={onAdd} aria-label="添加本地视频"><Film size={30}/><span className="play-circle"><Play size={24} fill="currentColor"/></span><strong>视频节点</strong><span>添加本地 MP4 视频</span></button>;
  if(!src||exporting) return <div className="video-cover" data-media-loading={coverImage.loading||undefined} aria-label="播放视频" title="单击选中 · 双击展开播放"
    onClick={selectEnclosingNode} onDoubleClick={event=>{event.stopPropagation();selectEnclosingNode(event);beginPlayback();}}>
    {cover?<img src={cover} alt="视频封面" draggable={false}/>:<div className="video-art"><span>a² + b² = c²</span><Film size={64}/></div>}
    <span className="play-circle"><Play size={24} fill="currentColor"/></span><span className="video-caption">{failed?'无法播放，请使用 H.264 MP4 或重新选择文件':playback.current.time>0?'单击选中 · 双击继续播放':'单击选中 · 双击播放'}</span>
  </div>;
  return <div className="video-player-shell">
    <button type="button" className="video-collapse-button nodrag" onClick={event=>{event.stopPropagation();stopPlayback();}}>收起播放</button>
    <video ref={bindVideo} className="asset-video nodrag nowheel" src={src} crossOrigin="anonymous" controls autoPlay preload="none"
      onLoadedMetadata={event=>{const video=event.currentTarget;if(!ownsPlayback(owner.current)){stopPlayback();return;}if(playback.current.time>0&&Number.isFinite(video.duration)&&playback.current.time<video.duration-.05)video.currentTime=playback.current.time;playback.current.time=0;}}
      onPlay={event=>{if(releasedVideos.has(event.currentTarget)){event.currentTarget.pause();return;}if(!ownsPlayback(owner.current))stopPlayback();}}
      onError={event=>{if(event.currentTarget.getAttribute('src')){setFailed(true);stopPlayback();}}} onDoubleClick={event=>event.stopPropagation()} aria-label="本地视频播放器" tabIndex={editable?0:-1}/>
  </div>;
}
export function EmptyImage({onAdd}:{onAdd:()=>void}) {return <button className="image-empty nodrag" onClick={onAdd}><ImagePlus size={30}/><span>添加本地图片</span></button>;}
export function PdfAsset({id,onOpen,onAdd}:{id?:string;onOpen:()=>void;onAdd:()=>void}) {
  const asset=useAppValue(s=>id?s.library?.assets.find(a=>a.id===id):undefined);
  const hasThumb=!!asset?.thumbnailPath;
  const cover=useThumbnail(id&&hasThumb?id:undefined);
  const [enriching,setEnriching]=useState(false);
  const attempted=useRef<string>('');
  useEffect(()=>{
    if(!id||!asset||hasThumb||attempted.current===id)return;
    attempted.current=id;
    const controller=new AbortController();
    setEnriching(true);
    void enrichPdf(asset,controller.signal).then(updated=>{if(!controller.signal.aborted)addAsset(updated);}).catch(()=>{}).finally(()=>{if(!controller.signal.aborted)setEnriching(false);});
    return()=>controller.abort();
  },[id,asset,hasThumb]);
  if(!id) return <button className="pdf-empty nodrag" onClick={onAdd} aria-label="添加本地 PDF"><FileText size={30}/><strong>PDF 论文 / 文档</strong><span>选择或拖入本地 PDF</span></button>;
  const aspectRatio=asset&&Number.isFinite(asset.width)&&Number.isFinite(asset.height)&&asset.width>0&&asset.height>0?`${asset.width} / ${asset.height}`:'1 / 1.38';
  return <div className="pdf-card-preview" title="单击选中 · 双击在顶部导航栏打开 PDF 阅读" onDoubleClick={event=>{event.stopPropagation();onOpen();}}>
    {cover.src?<img className="pdf-cover-image" src={cover.src} alt={asset?.name??'PDF 首页预览'} draggable={false} style={{aspectRatio}}/>:
      <div className="pdf-cover-fallback" style={{aspectRatio}} data-media-loading={(cover.loading||enriching)||undefined}><FileText size={38}/><span>{asset?.name??'PDF 文档'}</span></div>}
    <div className="pdf-card-badge"><span><FileText size={13}/>PDF{asset?.pageCount?` · ${asset.pageCount} 页`:''}</span><small>双击打开阅读</small></div>
  </div>;
}
