import {createContext,useContext} from 'react';
import {BaseEdge,EdgeLabelRenderer,getBezierPath,getSmoothStepPath,getStraightPath,Position,useReactFlow,type EdgeProps} from '@xyflow/react';
import type {Wire} from './model';

export const ArchitectureEdgeContext=createContext<{preview:boolean;changeLane:(id:string,x:number,phase:'start'|'move'|'end')=>void}>({preview:false,changeLane:()=>{}});
export default function ArchitectureEdge(props:EdgeProps<Wire>){
  const {id,sourceX:sx,sourceY:sy,targetX:tx,targetY:ty,data,selected,label,markerEnd}=props;
  const {preview,changeLane}=useContext(ArchitectureEdgeContext),flow=useReactFlow();
  const route=data?.path??'orthogonal';
  let [path,lx,ly]=route==='straight'?getStraightPath(props):route==='bezier'?getBezierPath(props):getSmoothStepPath({...props,borderRadius:8});
  if(route==='orthogonal'&&data?.lane!==undefined){
    const lane=data.lane,y=sy+24;
    path=props.targetPosition===Position.Right?`M ${sx} ${sy} V ${y} H ${lane} V ${ty} H ${tx}`:`M ${sx} ${sy} V ${y} H ${lane} V ${ty-24} H ${tx} V ${ty}`;
    lx=lane;ly=(y+ty)/2;
  }
  const color=selected&&!preview?'#377dff':data?.semantic==='residual'?'#5489bd':data?.semantic==='state'?'#8c6bb7':'#596878';
  return <>
    <BaseEdge id={id} path={path} markerEnd={data?.arrow?markerEnd:undefined} interactionWidth={22} style={{stroke:color,strokeWidth:selected&&!preview?2.5:1.7,strokeDasharray:data?.stroke==='dashed'?'7 5':data?.stroke==='dotted'?'2 5':undefined}}/>
    <EdgeLabelRenderer>
      {label&&<span className="arch-edge-label" style={{transform:`translate(${lx+12}px,${ly-26}px)`,color}}>{String(label)}</span>}
      {selected&&!preview&&route==='orthogonal'&&<button className="arch-bend nodrag nopan" aria-label="拖动连线拐点" title="左右拖动调整折线路径" style={{transform:`translate(-50%,-50%) translate(${lx}px,${ly}px)`}}
        onPointerDown={e=>{e.preventDefault();e.stopPropagation();e.currentTarget.setPointerCapture(e.pointerId);changeLane(id,flow.screenToFlowPosition({x:e.clientX,y:e.clientY}).x,'start');}}
        onPointerMove={e=>{if(!e.currentTarget.hasPointerCapture(e.pointerId))return;e.stopPropagation();changeLane(id,flow.screenToFlowPosition({x:e.clientX,y:e.clientY}).x,'move');}}
        onPointerUp={e=>{if(e.currentTarget.hasPointerCapture(e.pointerId)){e.stopPropagation();e.currentTarget.releasePointerCapture(e.pointerId);changeLane(id,flow.screenToFlowPosition({x:e.clientX,y:e.clientY}).x,'end');}}}
        onKeyDown={e=>{if(e.key==='ArrowLeft'||e.key==='ArrowRight'){e.preventDefault();changeLane(id,lx,'start');changeLane(id,lx+(e.key==='ArrowLeft'?-10:10),'end');}}}/>}</EdgeLabelRenderer>
  </>;
}
