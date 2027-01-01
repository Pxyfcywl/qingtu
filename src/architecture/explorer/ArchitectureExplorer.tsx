import {useEffect,useMemo,useRef,useState,type ReactNode} from 'react';
import {Background,BackgroundVariant,Controls,ReactFlow,ReactFlowProvider,useReactFlow} from '@xyflow/react';
import {ChevronDown,ChevronRight,Focus,Maximize2,RotateCcw,LayoutGrid} from 'lucide-react';
import type {ArchitectureDocument} from '../model';
import {actualDimensions,validateDimensions} from '../computation/ComputationViewer';
import {teaching,type Dimensions} from '../computation/types';
import {buildTensorModel,projectTensorModel,descendants,type ExplorerFlowNode,type ExplorerFlowEdge,type TensorItem} from './model';
import TensorNode,{TensorInteraction} from './TensorNode';
import TensorInspector from './TensorInspector';
import TensorEdge from './TensorEdge';
import ForwardControls from './ForwardControls';
import {nextForwardStep,type ForwardStep} from './forward-step';
import './explorer.css';
import {r1Dimensions} from '../models/r1-config';
import DeepSeekSettings from './DeepSeekSettings';
import {deepseekProfile,deepseekDimensions} from '../models/deepseek-config';
import {imagePlan} from '../mechanisms/deepseek-vision';
import {isBuiltinModel} from '../models/catalog';
import {glmProfile,glmDimensions} from '../models/glm-config';
import {glmMediaPlan,type GlmMedia} from '../mechanisms/glm-vision';
import ModelSelector from './ModelSelector';
import GlmSettings from './GlmSettings';
import KimiSettings from './KimiSettings';
import {kimiProfile,kimiDimensions} from '../models/kimi-config';
import {kimiMediaPlan,type KimiMedia} from '../mechanisms/kimi-vision';
import QwenSettings from './QwenSettings';
import {qwenProfile,qwenDimensions} from '../models/qwen-config';
import {qwenMediaPlan,type QwenMedia} from '../mechanisms/qwen-vision';
import {vlaProfile,vlaDimensions} from '../models/vla-config';
import VlaSettings from './VlaSettings';
import VlaForwardControls from './VlaForwardControls';
import type {MlaPath} from '../mechanisms/mla';

type Props={document:ArchitectureDocument;initialExpanded?:string;detailId?:string;onOpenDetails:(item:TensorItem)=>void;onReturn:()=>void;onOpenR1:()=>void;onOpenModel:(kind:string)=>void;viewControls:ReactNode};
type Session={expanded:string[];selected:string|null;dims:Dimensions;actual:boolean;runtime?:ForwardStep|null;mlaPath?:MlaPath;yarnFactor?:number;expertIndex?:number;layers?:Record<string,number>;includeImage?:boolean;imageWidth?:number;imageHeight?:number;glmMedia?:GlmMedia;kimiMedia?:KimiMedia;qwenMedia?:QwenMedia};
const sessions=new Map<string,Session>(),nodeTypes={tensorItem:TensorNode},edgeTypes={tensorLink:TensorEdge};
export default function ArchitectureExplorer(props:Props){return <ReactFlowProvider><Explorer key={props.document.id} {...props}/></ReactFlowProvider>;}
function Explorer({document:doc,initialExpanded,detailId,onOpenDetails,onReturn,onOpenR1,onOpenModel,viewControls}:Props){
  const isR1=doc.nodes.some(n=>n.data.kind==='deepseek-r1'),profile=deepseekProfile(doc),glm=glmProfile(doc),kimi=kimiProfile(doc),qwen=qwenProfile(doc),vla=vlaProfile(doc),builtin=isBuiltinModel(doc),modern=!!profile&&['v4','v41'].includes(profile.family);
  const source=doc.nodes.find(n=>n.data.kind==='attention')??doc.nodes.find(n=>['rope','norm','ffn'].includes(n.data.kind));
  const actualDims=useMemo(()=>vla?vlaDimensions(vla):qwen?qwenDimensions(qwen):kimi?kimiDimensions(kimi):glm?glmDimensions(glm):profile?{...deepseekDimensions(profile),P:0}:isR1?r1Dimensions():source?actualDimensions(source):{...teaching},[isR1,profile,glm,kimi,qwen,vla,source?.data.params]);
  const saved=sessions.get(doc.id),[expanded,setExpanded]=useState(new Set(saved?.expanded??(initialExpanded?[initialExpanded]:[]))),[selected,setSelected]=useState<string|null>(initialExpanded??saved?.selected??null),[dims,setDims]=useState<Dimensions>(saved?.dims??actualDims),[actual,setActual]=useState(saved?.actual??true),[direction,setDirection]=useState<'both'|'upstream'|'downstream'>('both'),[focus,setFocus]=useState(initialExpanded??'');
  const [runtime,setRuntime]=useState<ForwardStep|null>(saved?.runtime??null),base=actual?actualDims:dims;
  const [includeImage,setIncludeImage]=useState(saved?.includeImage??false),[imageWidth,setImageWidth]=useState(saved?.imageWidth??560),[imageHeight,setImageHeight]=useState(saved?.imageHeight??560);
  const [glmMedia,setGlmMedia]=useState<GlmMedia>(saved?.glmMedia??'text');
  const [kimiMedia,setKimiMedia]=useState<KimiMedia>(saved?.kimiMedia??'text');
  const [qwenMedia,setQwenMedia]=useState<QwenMedia>(saved?.qwenMedia??'text');
  const effective=useMemo(()=>{const current=runtime?{...base,P:runtime.P,T:runtime.T}:base;if(qwen?.vision&&qwenMedia!=='text'&&current.P===0)return {...current,T:current.T+qwenMediaPlan(qwenMedia).spanTokens};if(kimi&&kimiMedia!=='text'&&current.P===0)return {...current,T:current.T+kimiMediaPlan(kimi,kimiMedia).spanTokens};if(glm?.style==='hybrid'&&glmMedia!=='text'&&current.P===0)return {...current,T:current.T+glmMediaPlan(glmMedia).spanTokens};return profile?.family==='v41'&&includeImage&&current.P===0?{...current,T:current.T+imagePlan(imageWidth,imageHeight).spanTokens}:current;},[base,runtime,includeImage,imageWidth,imageHeight,glm,glmMedia,kimi,kimiMedia,qwen,qwenMedia]),error=isR1&&effective.theta<=1?'YaRN 频率底数必须大于 1':validateDimensions(effective),lastValid=useRef(actualDims);
  if(!error)lastValid.current=effective;
  const [mlaPath,setMlaPath]=useState<MlaPath>(saved?.mlaPath??'absorbed'),[yarnFactor,setYarnFactor]=useState(saved?.yarnFactor??profile?.factor??40),[expertIndex,setExpertIndex]=useState(saved?.expertIndex??0);
  const [layers,setLayers]=useState<Record<string,number>>(saved?.layers??{flow:1,decode:2,expertLayers:1,decodeLayers:1,layers:1,siglip:1,dino:1,dense:1,moe:kimi?kimi.dense+1:glm?glm.dense+1:4,hash:1,main:qwen?1:4,encoder:1,decoder:21});
  const [navigationTarget,setNavigationTarget]=useState<string|null>(null);
  const detailLayer=detailId?.match(/^(?:(?:r1|ds|glm|kimi|qwen)\/|qwen\/vision\/)([^/]+)\/layer(\d+)/);
  const vlaDetailLayers=vla&&detailId?Object.fromEntries([...detailId.matchAll(/\/(siglip|dino|layers|expertLayers|decodeLayers|flow|decode)\/layer(\d+)/g)].map(match=>[match[1],Number(match[2])])):{};
  const selectedLayers=detailLayer?{...layers,[detailLayer[1]]:Number(detailLayer[2])}:layers;
  const activeLayers={...selectedLayers,...vlaDetailLayers};
  useEffect(()=>{if(vla&&detailId){setLayers(before=>({...before,...vlaDetailLayers}));setNavigationTarget(detailId);}},[detailId]);
  const model=useMemo(()=>buildTensorModel(doc,lastValid.current,{requested:new Set([...expanded,...(detailId?[detailId]:[]),...(navigationTarget?[navigationTarget]:[])]),mlaPath,yarnFactor,includeImage,imageWidth,imageHeight,glmMedia,kimiMedia,qwenMedia,qwenTextTokens:base.T,vlaStep:runtime?.step??0,layers:activeLayers,expertIndex:detailId?.match(/\/experts\/e(\d+)/)?Number(detailId.match(/\/experts\/e(\d+)/)![1]):expertIndex}),[doc.nodes,doc.edges,effective,error,builtin?expanded:null,detailId,navigationTarget,mlaPath,yarnFactor,expertIndex,layers,includeImage,imageWidth,imageHeight,glmMedia,kimiMedia,qwenMedia,base.T,runtime?.step]);
  const [layoutRevision,setLayoutRevision]=useState(0);
  const projected=useMemo(()=>projectTensorModel(model,expanded,selected,direction),[model,expanded,selected,direction,layoutRevision]),flow=useReactFlow<ExplorerFlowNode,ExplorerFlowEdge>();
  const stageRef=useRef<HTMLElement>(null),firstFit=useRef(false),[sidebar,setSidebar]=useState<'structure'|'view'|'forward'>('structure');
  const item=selected?model.items.get(selected):undefined;
  useEffect(()=>{if(detailId)setSelected(detailId);},[detailId]);
  useEffect(()=>{sessions.set(doc.id,{expanded:[...expanded],selected,dims,actual,runtime,mlaPath,yarnFactor,expertIndex,layers,includeImage,imageWidth,imageHeight,glmMedia,kimiMedia,qwenMedia});},[doc.id,expanded,selected,dims,actual,runtime,mlaPath,yarnFactor,expertIndex,layers,includeImage,imageWidth,imageHeight,glmMedia,kimiMedia,qwenMedia,base.T,runtime?.step]);
  useEffect(()=>{if(initialExpanded){setExpanded(before=>new Set([...before,initialExpanded]));setFocus(initialExpanded);}},[initialExpanded]);
  useEffect(()=>{
    if(!navigationTarget)return;
    const target=model.items.get(navigationTarget);
    if(!target)return;
    const parents:string[]=[];
    let parent=target.parent;
    while(parent){parents.push(parent);parent=model.items.get(parent)?.parent;}
    setExpanded(before=>new Set([...before,...parents]));
    setNavigationTarget(null);
  },[model,navigationTarget]);
  function fitNodes(ids:string[],minZoom=.1,maxZoom=1){
    const pane=stageRef.current?.querySelector('.react-flow') as HTMLElement|null;if(!pane)return;
    const lookup=new Map(projected.nodes.map(n=>[n.id,n]));
    const absolute=(id:string):{x:number;y:number}=>{const n=lookup.get(id)!;if(!n.parentId)return n.position;const p=absolute(n.parentId);return {x:p.x+n.position.x,y:p.y+n.position.y};};
    const boxes=ids.map(id=>lookup.get(id)).filter((n):n is ExplorerFlowNode=>!!n).map(n=>({...absolute(n.id),width:n.data.width,height:n.data.height}));if(!boxes.length)return;
    const x=Math.min(...boxes.map(b=>b.x)),y=Math.min(...boxes.map(b=>b.y)),width=Math.max(...boxes.map(b=>b.x+b.width))-x,height=Math.max(...boxes.map(b=>b.y+b.height))-y;
    const zoom=Math.max(minZoom,Math.min(maxZoom,pane.clientWidth/(width*1.15),pane.clientHeight/(height*1.15)));
    void flow.setViewport({x:pane.clientWidth/2-(x+width/2)*zoom,y:pane.clientHeight/2-(y+height/2)*zoom,zoom},{duration:200});
  }
  useEffect(()=>{if(firstFit.current)return;const timer=setTimeout(()=>{fitNodes(model.roots);firstFit.current=true;},100);return()=>clearTimeout(timer);},[]);
  useEffect(()=>{if(!focus)return;const timer=setTimeout(()=>{if(focus==='@all')fitNodes(model.roots);else fitNodes([projected.visibleFor.get(focus)??focus],.62,.9);setFocus('');},80);return()=>clearTimeout(timer);},[focus,projected.visibleFor,flow]);
  const select=(id:string)=>setSelected(id);
  const details=(id:string)=>{let target=model.items.get(id);const expert=id.match(/^(.*\/experts)\/e(\d+)$/);if(!target&&expert){const bank=model.items.get(expert[1]);if(bank){setExpertIndex(Number(expert[2]));target={...bank,id,title:`专家 ${expert[2]} · SwiGLU`};}}if(target){setSelected(id);onOpenDetails(target);}};
  function iteration(id:string,layer:number,fromDetails=false){
    const view=model.items.get(id)?.layerView;
    if(view&&!fromDetails){
      const oldStart=view.start+Math.floor((view.selected-view.start)/view.step)*view.step;
      const nextStart=view.start+Math.floor((layer-view.start)/view.step)*view.step;
      const nextLayer=view.step>1?Math.min(view.end,nextStart+view.selected-oldStart):layer;
      const remap=(path:string)=>path.replace(/^(ds|glm|kimi)\/([^/]+)\/layer(\d+)(?=\/|$)/,(prefix,family,key,number)=>{
        const current=Number(number);
        if(current<oldStart||current>=oldStart+view.step)return prefix;
        const target=nextStart+current-oldStart;
        const nextKey=family==='kimi'?(target<=kimi!.dense?'dense':'moe'):key;
        return `${family}/${nextKey}/layer${target}`;
      });
      setLayers(before=>({...before,[view.key]:nextLayer}));
      setExpanded(before=>new Set([...before].map(remap)));
      if(selected)setSelected(remap(selected));
      const family=id.split('/')[0];
      const key=family==='kimi'?(nextLayer<=kimi!.dense?'dense':'moe'):view.key;
      setNavigationTarget(`${family}/${key}/layer${nextLayer}`);
      setFocus(id);
      return;
    }
    if(qwen?.hybrid&&id==='qwen/main'){
      const previousLayer=layers.main??1,previousGroup=Math.floor((previousLayer-1)/4),nextGroup=Math.floor((layer-1)/4);
      const remap=(path:string)=>path.replace(/^qwen\/main\/layer(\d+)(?=\/|$)/,(prefix,n)=>{
        const current=Number(n);
        if(Math.floor((current-1)/4)!==previousGroup)return prefix;
        const offset=(current-1)%4;
        const target=previousGroup===nextGroup?(offset<3?Math.min(layer,nextGroup*4+3):current):nextGroup*4+offset+1;
        return `qwen/main/layer${target}`;
      });
      const nextLayer=!fromDetails&&previousGroup!==nextGroup?nextGroup*4+(previousLayer-1)%4+1:layer;
      setLayers(before=>({...before,main:nextLayer}));
      setExpanded(before=>new Set([...before].map(remap)));
      if(!fromDetails){if(selected)setSelected(remap(selected));setFocus(id);}
      return;
    }
    const key=id.split('/').at(-1)!;
    const prefix=`${id}/layer`,oldPrefix=`${prefix}${layers[key]}`,nextPrefix=`${prefix}${layer}`;
    if(view&&fromDetails)setNavigationTarget(nextPrefix);
    setLayers(before=>({...before,[key]:layer}));
    setExpanded(before=>new Set([...before].map(path=>path===oldPrefix||path.startsWith(oldPrefix+'/')?nextPrefix+path.slice(oldPrefix.length):path)));
    if(!fromDetails){if(selected===oldPrefix||selected?.startsWith(oldPrefix+'/'))setSelected(nextPrefix+selected.slice(oldPrefix.length));setFocus(id);}
  }
  useEffect(()=>{
    const match=detailId?.match(/^(?:(?:r1|ds|glm|kimi|qwen)\/|qwen\/vision\/)([^/]+)\/layer(\d+)/);
    if(match&&layers[match[1]]!==Number(match[2]))iteration((detailId?.startsWith('qwen/vision/')?'qwen/vision/':qwen?'qwen/':kimi?'kimi/':glm?'glm/':modern?'ds/':'r1/')+match[1],Number(match[2]),true);
  },[detailId]);
  const toggle=(id:string)=>{setExpanded(before=>{const next=new Set(before);if(next.has(id))next.delete(id);else next.add(id);return next;});if(!selected||!descendants(model,id).has(selected))setSelected(id);setFocus(id);};
  function locate(){if(!selected)return;const parents:string[]=[];let next=model.items.get(selected)?.parent;while(next){parents.push(next);next=model.items.get(next)?.parent;}setExpanded(before=>new Set([...before,...parents]));setFocus(selected);}
  function locateCache(){if(vla){const group=vla.method==='flow'?'vla/flow':vla.method==='regression'?'vla/actionHead':'vla/decode';setExpanded(before=>new Set([...before,group]));setSelected(group);setFocus(group);return;}if(qwen){const layer=`qwen/main/layer${layers.main}`,group=layer+'/attention';setExpanded(before=>new Set([...before,'qwen/main',...(qwen.hybrid && (layers.main-1)%4<3?['qwen/main/delta']:[]),layer,group]));setSelected(group);setFocus(group);return;}if(kimi){setLayers(before=>({...before,dense:1}));const layer='kimi/dense/layer1',group=layer+'/attention';setNavigationTarget(group);setExpanded(before=>new Set([...before,'kimi/dense',layer,group]));setSelected(group);setFocus(group);return;}if(glm){setLayers(before=>({...before,dense:1}));const layer='glm/dense/layer1',attention=layer+'/attention',group=glm.style==='hybrid'?attention+'/core':attention;setNavigationTarget(group);setExpanded(before=>new Set([...before,'glm/dense',layer,attention,group]));setSelected(group);setFocus(group);return;}if(modern){const key=profile?.family==='v41'?'encoder':'hash',layer=`ds/${key}/layer${layers[key]}`,group=layer+'/attention/core';setNavigationTarget(group);setExpanded(before=>new Set([...before,'ds/'+key,layer,layer+'/attention',group]));setSelected(group);setFocus(group);return;}if(builtin){setLayers(before=>({...before,dense:1}));const layer='r1/dense/layer1',group=layer+'/mla/@cache';setExpanded(before=>new Set([...before,'r1/dense',layer,layer+'/mla',group]));setSelected(group);setFocus(group);return;}const attention=doc.nodes.find(n=>n.data.kind==='attention');if(!attention)return;const group=attention.id+'/@next';setExpanded(before=>new Set([...before,attention.id,group]));setSelected(group);setFocus(group);}
  const crumb:string[]=[];let parent=item?.parent;while(parent){crumb.unshift(parent);parent=model.items.get(parent)?.parent;}
  function outline(ids:string[],level=0){return ids.map(id=>{const n=model.items.get(id)!;return <div key={id}><div className={`tensor-outline-row ${selected===id?'is-selected':''}`} style={{paddingLeft:12+level*12}}><button aria-label={n.children?`${expanded.has(id)?'收起':'展开'}目录 ${n.title}`:`定位 ${n.title}`} onClick={()=>n.children?toggle(id):(select(id),setFocus(projected.visibleFor.get(id)??id))}>{n.children?expanded.has(id)?<ChevronDown size={13}/>:<ChevronRight size={13}/>:<span className="tensor-outline-dot"/>}</button><button title={n.title} onClick={()=>{select(id);setFocus(projected.visibleFor.get(id)??id);}}>{n.title}</button></div>{n.children&&expanded.has(id)&&outline(n.children,level+1)}</div>;});}
  return <div className={`architecture-explorer ${detailId?'tensor-show-detail':''}`} aria-label="模型数据流浏览器">
    <aside className="tensor-outline" aria-label="模型结构目录" hidden={!!detailId}><div className="tensor-sidebar-tabs" role="tablist" aria-label="浏览侧栏"><button role="tab" aria-selected={sidebar==='structure'} onClick={()=>setSidebar('structure')}>结构</button><button role="tab" aria-selected={sidebar==='view'} onClick={()=>setSidebar('view')}>视图</button><button role="tab" aria-selected={sidebar==='forward'} onClick={()=>setSidebar('forward')}>推理</button></div>
      {sidebar==='structure'?<><div className="tensor-outline-heading"><strong title={doc.title}>{doc.title}</strong><small>箭头展开 · 双击张量打开计算页</small>{!builtin&&<button className="tensor-r1-entry" onClick={onOpenR1}>DeepSeek-R1 ↗</button>}</div><ModelSelector document={doc} onOpen={onOpenModel}/>{outline(model.roots)}<div className="tensor-outline-help">单击查看依赖高亮<br/>双击张量查看矩阵与公式<br/>滚轮缩放，拖动画布平移</div></>:sidebar==='forward'?vla?<VlaForwardControls profile={vla} step={runtime?.step??0} next={()=>setRuntime({step:(runtime?.step??0)+1,P:0,T:base.T})} reset={()=>setRuntime(null)} locate={locateCache}/>:<ForwardControls multiLayer={builtin} dims={effective} step={runtime?.step??0} active={!!runtime} enabled={builtin||doc.nodes.some(n=>n.data.kind==='attention')} start={()=>setRuntime({step:0,P:0,T:base.T})} next={()=>setRuntime(nextForwardStep(effective,runtime?.step??0))} reset={()=>setRuntime(null)} locate={locateCache}/>:<div className="tensor-view-settings">{viewControls}{vla?<VlaSettings profile={vla}/>:qwen?<QwenSettings profile={qwen} media={qwenMedia} setMedia={value=>{setRuntime(null);setQwenMedia(value);}}/>:kimi?<KimiSettings profile={kimi} path={mlaPath} setPath={setMlaPath} media={kimiMedia} setMedia={value=>{setRuntime(null);setKimiMedia(value);}}/>:glm?<GlmSettings profile={glm} media={glmMedia} setMedia={value=>{setRuntime(null);setGlmMedia(value);}} path={mlaPath} setPath={setMlaPath}/>:builtin&&<DeepSeekSettings profile={profile} includeImage={includeImage} imageWidth={imageWidth} imageHeight={imageHeight} setIncludeImage={value=>{setRuntime(null);setIncludeImage(value);}} setImageWidth={value=>{setRuntime(null);setImageWidth(value);}} setImageHeight={value=>{setRuntime(null);setImageHeight(value);}} path={mlaPath} factor={yarnFactor} expert={expertIndex} setPath={setMlaPath} setFactor={setYarnFactor} setExpert={setExpertIndex}/>}<h3>维度模式</h3><div className="tensor-view-mode"><button aria-pressed={actual} onClick={()=>setActual(true)}>模型配置</button><button aria-pressed={!actual} onClick={()=>{setDims({...base});setActual(false);}}>参数实验</button></div><p>在计算页中调整参数和查看矩阵。</p><h3>高亮范围</h3><div className="tensor-trace-controls" aria-label="高亮范围">{([['both','来源与去向'],['upstream','只看来源'],['downstream','只看去向']] as const).map(([value,label])=><button key={value} aria-pressed={direction===value} onClick={()=>setDirection(value)}>{label}</button>)}</div><button className="tensor-clear-selection" onClick={()=>setSelected(null)}>清除选中</button></div>}
    </aside>
    <main className="tensor-stage" ref={stageRef} hidden={!!detailId}><header className="tensor-stage-toolbar"><span className="tensor-graph-breadcrumb" title={crumb.map(id=>model.items.get(id)!.title).join(' / ')}>{item?.title??'模型数据流'}<small>{actual?'模型配置':'参数实验'}</small></span>{selected&&<button className="tensor-open-details" onClick={()=>details(selected)}>打开计算页 ↗</button>}<div className="tensor-stage-actions"><button title="按当前展开结构重新整理并适应画布" onClick={()=>{setLayoutRevision(v=>v+1);setFocus('@all');}}><LayoutGrid size={14}/>布局</button><button onClick={()=>fitNodes(model.roots)}><Maximize2 size={14}/>总览</button><button disabled={!selected} onClick={locate}><Focus size={14}/>定位选中</button><button aria-label="收起全部模块" title="收起全部模块" onClick={()=>{setExpanded(new Set());setSelected(null);setFocus('@all');}}><RotateCcw size={14}/></button></div></header>
      {error&&<div className="tensor-explorer-error" role="alert">{error}。画布保留上一次有效的计算结构。</div>}
      <TensorInteraction.Provider value={{select,toggle,details,iteration}}><ReactFlow<ExplorerFlowNode,ExplorerFlowEdge> nodes={projected.nodes} edges={projected.edges} nodeTypes={nodeTypes} edgeTypes={edgeTypes} nodesDraggable={false} nodesConnectable={false} elementsSelectable={false} edgesReconnectable={false} deleteKeyCode={null} zoomOnDoubleClick={false} autoPanOnNodeFocus={false} minZoom={.1} maxZoom={1.6}
        onNodeClick={(_,n)=>select(n.id)} onPaneClick={()=>setSelected(null)} onEdgeClick={(_,e)=>{if(e.data)select(e.data.tensorId);}} proOptions={{hideAttribution:true}}>
        <Background variant={BackgroundVariant.Dots} gap={22} size={1} color="#d9e3ed"/><Controls showInteractive={false}/>
      </ReactFlow></TensorInteraction.Provider>
      <footer className="tensor-stage-footer"><span><i className="trace-up"/>来源 <i className="trace-down"/>去向</span><span>{vla?`观察轮次=${runtime?.step??0} · B=${effective.B} · 动作块=${vla.horizon}×${vla.actionDim}`:<>{actual?'配置维度':'实验维度'} · B={effective.B} / T={effective.T} / 历史={effective.P}</>}</span><span>符号计算关系</span></footer>
    </main>
    {detailId&&<TensorInspector key={detailId} model={model} item={model.items.get(detailId)} select={details} dims={(profile?.family==='v41'&&includeImage)||(glm?.style==='hybrid'&&glmMedia!=='text')||(kimi&&kimiMedia!=='text')||(qwen?.vision&&qwenMedia!=='text')?base:effective} actual={actual} setDimension={(key,value)=>{setRuntime(null);setDims(before=>({...before,[key]:value}));}} startExperiment={()=>{setRuntime(null);setDims({...base});setActual(false);}} smallExample={()=>{setRuntime(null);setDims({...teaching});setActual(false);}} useActual={()=>{setRuntime(null);setActual(true);}} parameterKeys={vla?['B','T']:modern||glm||kimi||qwen?['B','T','P']:builtin?['B','T','P','theta']:undefined} error={error} onReturn={onReturn}/>}
  </div>;
}
