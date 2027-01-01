import {useEffect,useRef,useState} from 'react';
import {id,initialLibrary,preset,type ArchitectureDocument,type ArchitectureLibrary} from './model';
import {loadArchitectures,saveArchitectures} from './persistence';

export function useArchitectureEditor(){
  const [library,setLibrary]=useState<ArchitectureLibrary|null>(null),[error,setError]=useState(''),[saving,setSaving]=useState('正在读取…');
  const current=useRef<ArchitectureLibrary|null>(null),version=useRef(0),past=useRef<ArchitectureDocument[]>([]),future=useRef<ArchitectureDocument[]>([]),gesture=useRef<ArchitectureDocument|null>(null);
  const [history,setHistory]=useState({undo:false,redo:false});
  const syncHistory=()=>setHistory({undo:past.current.length>0,redo:future.current.length>0});
  function persist(next:ArchitectureLibrary){const token=++version.current;setSaving('保存中…');void saveArchitectures(next).then(()=>{if(token===version.current)setSaving('已保存');}).catch(e=>{if(token===version.current){setSaving('保存失败');setError(String(e));}});}
  function publish(next:ArchitectureLibrary,save=true){current.current=next;setLibrary(next);if(save)persist(next);}
  function load(){setError('');void loadArchitectures().then(value=>{const next=value?.documents.length?value:initialLibrary();publish(next,!value);if(value)setSaving('已保存');}).catch(e=>{setError('架构资料读取失败：'+String(e));setSaving('读取失败');});}
  useEffect(()=>{load();},[]); // One library read per workspace mount.
  const document=library?.documents.find(d=>d.id===library.activeId);
  function replace(next:ArchitectureDocument,save=true){const lib=current.current;if(!lib)return;publish({...lib,documents:lib.documents.map(d=>d.id===next.id?next:d)},save);}
  function active(){return current.current?.documents.find(d=>d.id===current.current?.activeId);}
  function mutate(edit:(doc:ArchitectureDocument)=>ArchitectureDocument,record=true,save=true){const doc=active();if(!doc)return;if(record){past.current=[...past.current.slice(-59),structuredClone(doc)];future.current=[];syncHistory();}replace({...edit(doc),updatedAt:Date.now()},save);}
  function beginGesture(){const doc=active();if(doc&&!gesture.current)gesture.current=structuredClone(doc);}
  function endGesture(){
    const before=gesture.current,doc=active();gesture.current=null;
    if(!before||!doc)return;
    if(JSON.stringify(before.nodes)!==JSON.stringify(doc.nodes)||JSON.stringify(before.edges)!==JSON.stringify(doc.edges)){
      past.current=[...past.current.slice(-59),before];future.current=[];syncHistory();if(current.current)persist(current.current);
    }
  }
  function travel(redo=false){const from=redo?future:past,to=redo?past:future,doc=active(),next=from.current.pop();if(!doc||!next)return;to.current.push(structuredClone(doc));replace({...next,updatedAt:Date.now()});syncHistory();}
  function switchDocument(activeId:string){const lib=current.current;if(!lib)return;past.current=[];future.current=[];gesture.current=null;syncHistory();publish({...lib,activeId});}
  function addDocument(doc:ArchitectureDocument){const lib=current.current;if(!lib)return;if(lib.documents.length>=200){setError('最多保存 200 个架构，请先导出备份');return;}past.current=[];future.current=[];syncHistory();publish({...lib,activeId:doc.id,documents:[...lib.documents,{...doc,id:doc.id||id()}]});}
  return {library,document,error,setError,saving,history,load,mutate,beginGesture,endGesture,travel,switchDocument,addDocument,newDocument:(kind:Parameters<typeof preset>[0])=>addDocument(preset(kind)),retrySave:()=>{if(current.current)persist(current.current);}};
}
