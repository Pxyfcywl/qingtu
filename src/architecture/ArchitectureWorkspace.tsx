import {useCallback,useEffect,useMemo,useRef,useState} from 'react';
import {ReactFlow,ReactFlowProvider,Background,BackgroundVariant,Controls,MiniMap,MarkerType,applyNodeChanges,useReactFlow,useNodesInitialized,type Connection,type OnNodesChange} from '@xyflow/react';
import {ArrowLeft,Box,Check,Copy,Download,FilePlus2,GitBranch,Layers,Plus,Redo2,Search,Trash2,Undo2,Upload,X} from 'lucide-react';
import '@xyflow/react/dist/style.css';
import './architecture.css';
import ArchitectureNode from './ArchitectureNode';
import ArchitectureEdge,{ArchitectureEdgeContext} from './ArchitectureEdge';
import ArchitectureInspector from './ArchitectureInspector';
import {canConnect,id,makePart,makeWire,palette,type PartData,type PartNode,type Wire,type WireData} from './model';
import {exportArchitecture,flushArchitectures,parseArchitecture} from './persistence';
import {useArchitectureEditor} from './useArchitectureEditor';
import ComputationViewer from './computation/ComputationViewer';
import {type ComputationTab} from './computation/types';
import ArchitectureExplorer from './explorer/ArchitectureExplorer';
import {builtinDocument,builtinModel,isBuiltinModel} from './models/catalog';

const nodeTypes={part:ArchitectureNode},edgeTypes={wire:ArchitectureEdge};
type Selection={kind:'node'|'edge';id:string}|null;
type WorkspaceProps={onClose:()=>void;activeComputation?:ComputationTab;onOpenComputation:(tab:ComputationTab)=>void;onReturnArchitecture:()=>void};
export default function ArchitectureWorkspace(props:WorkspaceProps){return <ReactFlowProvider><Editor {...props}/></ReactFlowProvider>;}
function Editor({onClose,activeComputation,onOpenComputation,onReturnArchitecture}:WorkspaceProps){
  const editor=useArchitectureEditor(),{document:doc}=editor,flow=useReactFlow<PartNode,Wire>();
  const [selection,setSelection]=useState<Selection>(null),[preview,setPreview]=useState(false),[browsing,setBrowsing]=useState(true),[initialExpanded,setInitialExpanded]=useState<string>(),[search,setSearch]=useState(''),[template,setTemplate]=useState('residual'),[wireKind,setWireKind]=useState<WireData['semantic']>('tensor');
  const canvas=useRef<HTMLDivElement>(null),importInput=useRef<HTMLInputElement>(null),activeDoc=useRef(''),previewRef=useRef(preview);previewRef.current=preview||browsing;
  const initialized=useNodesInitialized();
  useEffect(()=>{if(activeComputation?.tensorId){setBrowsing(true);setPreview(false);}},[activeComputation?.tensorId]);
  useEffect(()=>{if(activeComputation&&editor.library&&editor.library.activeId!==activeComputation.documentId&&editor.library.documents.some(d=>d.id===activeComputation.documentId))editor.switchDocument(activeComputation.documentId);},[activeComputation?.id,editor.library?.activeId]);
  useEffect(()=>{if(!doc||!initialized||activeDoc.current===doc.id)return;activeDoc.current=doc.id;setSelection(null);if(doc.viewport)void flow.setViewport(doc.viewport);else void flow.fitView({padding:.1,maxZoom:1});},[doc?.id,initialized,flow]);
  const selectedNode=selection?.kind==='node'?doc?.nodes.find(n=>n.id===selection.id):undefined,selectedEdge=selection?.kind==='edge'?doc?.edges.find(e=>e.id===selection.id):undefined;
  function addPart(kind:string,position?:{x:number;y:number}){if(preview||!doc)return;const r=canvas.current?.getBoundingClientRect(),p=position??flow.screenToFlowPosition({x:(r?.left??0)+(r?.width??800)/2,y:(r?.top??0)+(r?.height??700)/2});const node=makePart(kind,p);editor.mutate(d=>({...d,nodes:[...d.nodes,node]}));setSelection({kind:'node',id:node.id});}
  function remove(){if(preview||!selection)return;editor.mutate(d=>selection.kind==='node'?{...d,nodes:d.nodes.filter(n=>n.id!==selection.id),edges:d.edges.filter(e=>e.source!==selection.id&&e.target!==selection.id)}:{...d,edges:d.edges.filter(e=>e.id!==selection.id)});setSelection(null);}
  function duplicate(){if(preview||!selectedNode)return;const node=structuredClone(selectedNode);node.id=id();node.position={x:node.position.x+55,y:node.position.y+55};node.data.label+=' 副本';editor.mutate(d=>({...d,nodes:[...d.nodes,node]}));setSelection({kind:'node',id:node.id});}
  function patchNode(patch:Partial<PartData>){if(!selectedNode)return;editor.mutate(d=>({...d,nodes:d.nodes.map(n=>n.id===selectedNode.id?{...n,data:{...n.data,...patch}}:n)}));}
  function patchEdge(patch:Partial<WireData>,label?:string){if(!selectedEdge)return;editor.mutate(d=>({...d,edges:d.edges.map(e=>e.id===selectedEdge.id?{...e,label:label??e.label,data:{...e.data!,...patch}}:e)}));}
  function removePort(type:'inputs'|'outputs',port:string){if(!selectedNode)return;editor.mutate(d=>({...d,nodes:d.nodes.map(n=>n.id===selectedNode.id?{...n,data:{...n.data,[type]:n.data[type].filter(p=>p.id!==port)}}:n),edges:d.edges.filter(e=>type==='inputs'?!(e.target===selectedNode.id&&e.targetHandle===port):!(e.source===selectedNode.id&&e.sourceHandle===port))}));}
  const changeNodes:OnNodesChange<PartNode>=useCallback(changes=>{
    const relevant=changes.filter(c=>c.type==='position'||c.type==='dimensions');if(relevant.length)editor.mutate(d=>({...d,nodes:applyNodeChanges(relevant,d.nodes)}),false,false);
  },[editor.mutate]);
  function connect(c:Connection){if(preview||!doc||!canConnect(doc.nodes,doc.edges,c))return;const edge=makeWire(c.source,c.target,c.sourceHandle!,c.targetHandle!,wireKind);if(wireKind==='residual'){const source=doc.nodes.find(n=>n.id===c.source)!;edge.data!.lane=source.position.x+320;edge.label='残差';}editor.mutate(d=>({...d,edges:[...d.edges,edge]}));setSelection({kind:'edge',id:edge.id});}
  const actionsRef=useRef({remove,duplicate,travel:editor.travel});actionsRef.current={remove,duplicate,travel:editor.travel};
  useEffect(()=>{const handle=(e:KeyboardEvent)=>{
    if(e.isComposing||document.querySelector('dialog[open]'))return;
    if(document.querySelector('.computation-viewer,.architecture-explorer'))return;
    const target=e.target as HTMLElement;if(target.closest('input,select,textarea,[contenteditable="true"]'))return;
    const mod=e.ctrlKey||e.metaKey;
    if(mod&&e.key.toLowerCase()==='s'){e.preventDefault();void flushArchitectures().catch(()=>{});return;}
    if(previewRef.current)return;
    if(mod&&e.key.toLowerCase()==='z'){e.preventDefault();actionsRef.current.travel(e.shiftKey);}
    else if(mod&&e.key.toLowerCase()==='d'){e.preventDefault();actionsRef.current.duplicate();}
    else if(e.key==='Delete'||e.key==='Backspace'){e.preventDefault();actionsRef.current.remove();}
    else if(e.key==='Escape')setSelection(null);
  };window.addEventListener('keydown',handle);return()=>window.removeEventListener('keydown',handle);},[]);
  const shownNodes=useMemo(()=>doc?.nodes.map(n=>({...n,selected:!preview&&selection?.kind==='node'&&selection.id===n.id}))??[],[doc?.nodes,preview,selection]);
  const shownEdges=useMemo(()=>doc?.edges.map(e=>({...e,selected:!preview&&selection?.kind==='edge'&&selection.id===e.id,markerEnd:{type:MarkerType.ArrowClosed,color:selection?.id===e.id&&!preview?'#377dff':'#596878'}}))??[],[doc?.edges,selection,preview]);
  const close=async()=>{try{await flushArchitectures();onClose();}catch(e){editor.setError('保存失败，请重试保存后再返回：'+String(e));}};
  function openCalculation(n:PartNode){
    if(!doc||!['attention','rope','norm','ffn'].includes(n.data.kind))return;
    setInitialExpanded(n.id);setBrowsing(true);setPreview(false);
  }
  function openModel(kind:string){
    const existing=editor.library?.documents.find(d=>builtinModel(d)?.id===kind);
    setInitialExpanded(undefined);onReturnArchitecture();
    if(existing)editor.switchDocument(existing.id);
    else {const document=builtinDocument(kind);if(document)editor.addDocument(document);}
  }
  function openR1(){openModel('deepseek-r1');}
  if(doc&&activeComputation&&!activeComputation.tensorId){
    const source=doc.nodes.find(n=>n.id===activeComputation.nodeId);
    if(source&&doc.id===activeComputation.documentId)return <ComputationViewer tab={activeComputation} document={doc} node={source} onOpen={onOpenComputation} onReturn={onReturnArchitecture}/>;
    if(doc.id===activeComputation.documentId)return <div className="arch-loading">原组件已移除。<button onClick={onReturnArchitecture}>返回架构图</button></div>;
  }
  return <div className={`architecture-workspace ${preview?'arch-preview':''} ${browsing?'arch-browsing':''}`}>
    {!browsing&&<><header className="arch-topbar"><button className="arch-back" onClick={()=>void close()} aria-label="返回思维导图首页"><ArrowLeft size={18}/><span>首页</span></button><span className="arch-brand"><GitBranch size={21}/><strong>架构编辑器</strong></span>
      {doc&&<input className="arch-document-title" aria-label="架构名称" value={doc.title} maxLength={200} disabled={preview||browsing} onChange={e=>editor.mutate(d=>({...d,title:e.target.value||'未命名架构'}))}/>}
      <div className="arch-mode" aria-label="架构模式"><button aria-pressed={browsing} onClick={()=>{setBrowsing(true);setPreview(false);}}>浏览</button><button aria-pressed={!preview&&!browsing} onClick={()=>{setBrowsing(false);setPreview(false);}}>编辑</button><button aria-pressed={preview} onClick={()=>{setBrowsing(false);setPreview(true);}}>预览</button></div>
      <div className="arch-top-actions"><button title="撤销 Ctrl+Z" aria-label="撤销架构编辑" disabled={preview||browsing||!editor.history.undo} onClick={()=>editor.travel()}><Undo2 size={18}/></button><button title="重做 Ctrl+Shift+Z" aria-label="重做架构编辑" disabled={preview||browsing||!editor.history.redo} onClick={()=>editor.travel(true)}><Redo2 size={18}/></button><i/>
        <button disabled={!doc} onClick={()=>importInput.current?.click()} title="导入架构 JSON"><Upload size={17}/><span>导入</span></button><button className="arch-primary" disabled={!doc} onClick={()=>{if(doc)void exportArchitecture(doc).catch(e=>editor.setError(String(e)));}}><Download size={17}/><span>导出 JSON</span></button></div>
    </header>
    <div className="arch-document-bar"><label>我的架构<select aria-label="切换模型架构" value={doc?.id??''} disabled={!doc} onChange={e=>editor.switchDocument(e.target.value)}>{editor.library?.documents.map(d=><option key={d.id} value={d.id}>{d.title}</option>)}</select></label><span className="arch-bar-separator"/>
      {!browsing&&<><select aria-label="新建架构模板" value={template} onChange={e=>setTemplate(e.target.value)}><option value="residual">Transformer 残差块</option><option value="moe">MoE 残差块</option><option value="swiglu">SwiGLU 门控前馈</option><option value="blank">空白架构</option></select><button disabled={!doc||preview} onClick={()=>editor.newDocument(template as 'residual'|'moe'|'swiglu'|'blank')}><FilePlus2 size={15}/>新建架构</button></>}
      <span className="arch-toolbar-spacer"/><span className="arch-subtle">{browsing?'展开模块 · 追踪张量 · 查看元素来源':preview?'预览模式 · 可平移和缩放':'拖入组件 · 拖动端口连线'}</span>
    </div></>}
    {editor.error&&<div className="arch-error" role="alert"><span>{editor.error}</span><button onClick={()=>doc?editor.retrySave():editor.load()}>{doc?'重试保存':'重新读取'}</button>{doc&&<button aria-label="关闭架构错误提示" onClick={()=>editor.setError('')}><X size={15}/></button>}</div>}
    <div className="arch-body">
      {browsing&&doc?<ArchitectureExplorer key={doc.id} document={doc} initialExpanded={initialExpanded} detailId={activeComputation?.tensorId} onReturn={onReturnArchitecture} onOpenR1={openR1} onOpenModel={openModel} onOpenDetails={item=>onOpenComputation({id:`${doc.id}:tensor:${item.id}`,documentId:doc.id,nodeId:item.context.sourceId,tensorId:item.id,kind:item.context.kind==='architecture'?'attention':item.context.kind,branch:item.context.branch,title:item.title})} viewControls={<>
        <div className="tensor-model-choice">我的架构<output className="tensor-current-model" aria-label="当前模型">{doc.title}</output></div>
        <div className="tensor-workspace-actions">{isBuiltinModel(doc)?<span>内置模型 · 浏览与参数实验</span>:<><button onClick={()=>{setBrowsing(false);setPreview(false);}}>编辑</button><button onClick={()=>{setBrowsing(false);setPreview(true);}}>预览</button></>}<button onClick={()=>importInput.current?.click()}>导入 JSON</button><button onClick={()=>void exportArchitecture(doc).catch(e=>editor.setError(String(e)))}>导出 JSON</button><button onClick={()=>void close()} aria-label="返回思维导图首页">返回首页</button></div>
      </>}/>:<>
      {!preview&&<aside className="arch-palette" aria-label="架构组件库"><h2>组件库 <Layers size={17}/></h2><label className="arch-search"><Search size={16}/><input placeholder="搜索组件" aria-label="搜索架构组件" value={search} onChange={e=>setSearch(e.target.value)}/></label>
        {['基础组件','组合模块','状态与输出'].map(group=><section key={group}><h3>{group}</h3><div className="arch-parts-grid">{palette.filter(p=>p.group===group&&(p.label.toLowerCase().includes(search.toLowerCase())||p.kind.includes(search.toLowerCase()))).map(p=><button className={`arch-palette-item arch-${p.color}`} key={p.kind} draggable onDragStart={e=>{e.dataTransfer.setData('application/qingtu-architecture',p.kind);e.dataTransfer.effectAllowed='copy';}} onClick={()=>addPart(p.kind)} title={`拖到画布或点击添加 ${p.label}`}><span>{p.symbol||<Box size={17}/>}</span>{p.label}<Plus size={13}/></button>)}</div></section>)}
        <section className="arch-wiring"><h3>新连线</h3><select aria-label="新连线语义" value={wireKind} onChange={e=>setWireKind(e.target.value as WireData['semantic'])}><option value="tensor">→ 张量数据流</option><option value="residual">↳ 残差旁路</option><option value="routing">↗ 专家路由</option><option value="state">⇢ 状态传递</option><option value="annotation">⋯ 说明引线</option></select></section>
        <p className="arch-palette-tip">点击添加到画布中央，或拖到指定位置。选择后在右侧配置。</p>
      </aside>}
      <div className="arch-canvas" ref={canvas} onDragOver={e=>{if(!preview){e.preventDefault();e.dataTransfer.dropEffect='copy';}}} onDrop={e=>{e.preventDefault();const kind=e.dataTransfer.getData('application/qingtu-architecture');if(palette.some(p=>p.kind===kind))addPart(kind,flow.screenToFlowPosition({x:e.clientX,y:e.clientY}));}}>
        {!doc?<div className="arch-loading">{editor.error?'架构资料尚未载入':editor.saving}</div>:<ArchitectureEdgeContext.Provider value={{preview,changeLane:(wireId,x,phase)=>{if(phase==='start')editor.beginGesture();else editor.mutate(d=>({...d,edges:d.edges.map(e=>e.id===wireId?{...e,data:{...e.data!,lane:Math.round(x)}}:e)}),false,false);if(phase==='end')editor.endGesture();}}}>
          <ReactFlow<PartNode,Wire> nodes={shownNodes} edges={shownEdges} nodeTypes={nodeTypes} edgeTypes={edgeTypes} onNodesChange={changeNodes} onConnect={connect}
            isValidConnection={c=>canConnect(doc.nodes,doc.edges,c)} nodesDraggable={!preview} nodesConnectable={!preview} elementsSelectable={!preview} edgesReconnectable={false} deleteKeyCode={null} autoPanOnNodeFocus={false} minZoom={.1} maxZoom={3} fitView fitViewOptions={{padding:.1,maxZoom:1}}
            onNodeClick={(_,n)=>!preview&&setSelection({kind:'node',id:n.id})} onNodeDoubleClick={(_,n)=>openCalculation(n)} zoomOnDoubleClick={false} onEdgeClick={(_,e)=>!preview&&setSelection({kind:'edge',id:e.id})} onPaneClick={()=>setSelection(null)}
            onNodeDragStart={()=>editor.beginGesture()} onNodeDragStop={()=>editor.endGesture()} onMoveEnd={(event,viewport)=>{if(event)editor.mutate(d=>({...d,viewport}),false);}} proOptions={{hideAttribution:true}}>
            <Background variant={BackgroundVariant.Dots} gap={18} size={1} color="#d8e1e9"/><MiniMap pannable zoomable nodeStrokeWidth={2}/><Controls showInteractive={false}/>
          </ReactFlow>
        </ArchitectureEdgeContext.Provider>}
        {!preview&&selectedNode&&<div className="arch-selection-tools"><strong>{selectedNode.data.label}</strong><button title="复制组件 Ctrl+D" aria-label="复制选中组件" onClick={duplicate}><Copy size={15}/></button><button title="删除组件 Delete" aria-label="删除选中组件" onClick={remove}><Trash2 size={15}/></button></div>}
      </div>
      {!preview&&<ArchitectureInspector node={selectedNode} edge={selectedEdge} nodes={doc?.nodes??[]} patchNode={patchNode} patchEdge={patchEdge} removePort={removePort} duplicate={duplicate} remove={remove} onOpenCalculation={()=>{if(selectedNode)openCalculation(selectedNode);}}/>}
      </>}
    </div>
    {!browsing&&<footer className="arch-status"><button onClick={editor.retrySave} disabled={!doc}><Check size={14}/>{editor.saving}</button><span>架构节点 {doc?.nodes.length??0} <b>·</b> 连线 {doc?.edges.length??0}</span><span>结构编辑预览 · 不执行模型计算</span></footer>}
    <input ref={importInput} hidden type="file" accept=".json,application/json" aria-label="导入架构文件" onChange={async e=>{const file=e.target.files?.[0];e.target.value='';if(!file)return;try{if(file.size>8*1024*1024)throw new Error('架构文件不能超过 8 MiB');const imported=parseArchitecture(JSON.parse(await file.text()));editor.addDocument({...imported,id:id()});}catch(error){editor.setError('导入失败，当前架构已保留：'+String(error));}}}/>
  </div>;
}
