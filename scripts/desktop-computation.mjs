import {spawn} from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';
import {NativeSession,sleep} from './lib/native.mjs';

const root=path.resolve('.tooling/architecture-native-0.1.28',String(Date.now()));
await fs.mkdir(root,{recursive:true});
const app=path.resolve('.tooling/target/release/qingtu.exe');
const driver=spawn(path.resolve('.tooling/webdriver/bin/tauri-driver.exe'),['--port','4486','--native-port','9586','--native-driver',path.resolve('.tooling/edgedriver/msedgedriver.exe')],{env:{...process.env,QINGTU_CONFIG_DIR:path.join(root,'config')},windowsHide:true,stdio:'ignore'});
const session=new NativeSession('http://127.0.0.1:4486'),checks=[];
const check=(ok,label)=>{if(!ok)throw Error(label);checks.push(label);};
async function doubleClick(selector){
  const el=await session.request('POST',`/session/${session.id}/element`,{using:'css selector',value:selector});
  await session.request('POST',`/session/${session.id}/actions`,{actions:[{type:'pointer',id:'computation-mouse',parameters:{pointerType:'mouse'},actions:[{type:'pointerMove',duration:0,origin:el,x:0,y:0},{type:'pointerDown',button:0},{type:'pointerUp',button:0},{type:'pause',duration:60},{type:'pointerDown',button:0},{type:'pointerUp',button:0}]}]});
}
try{
  await sleep(1200);await session.open(app);
  check(!(await session.native('bootstrap')).initialized,'桌面验证使用隔离配置');
  await session.native('initialize_storage',{directory:path.join(root,'library')});await session.refresh();
  await session.waitFor('return !!document.querySelector(".create-architecture-card");');await session.click('.create-architecture-card');
  await session.waitFor('return document.querySelectorAll(".arch-node").length===8;');
  const selector=await session.execute('return Array.from(document.querySelectorAll(".arch-node")).find(e=>e.textContent.includes("GQA Attention")).parentElement.getAttribute("data-id");');
  await doubleClick(`.react-flow__node[data-id="${selector}"]`);await session.waitFor('return !!document.querySelector("[data-calculation-id=Qrope]");');await sleep(350);
  await doubleClick('[data-calculation-id=Qrope]');await session.waitFor('return !!document.querySelector("[data-calculation-id=stack]");');await sleep(350);
  await doubleClick('[data-calculation-id=stack]');await session.waitFor('return !!document.querySelector("[data-calculation-id=stack] .calculation-detail");');
  check(await session.execute('return document.querySelector("[data-calculation-id=stack] .calc-shape").textContent==="[2, 4, 3, 2, 2]";'),'桌面 stack 展开与五维形状');
  const count=await session.execute('return document.querySelectorAll(".computation-viewer .react-flow__edge").length;');
  await doubleClick('[data-calculation-id=merge]');await session.waitFor('return !!document.querySelector("[data-calculation-id=merge] .calc-element-row");');
  check(await session.execute('return document.querySelectorAll(".computation-viewer .react-flow__edge").length;')===count,'展开后外部连线保留');
  await session.execute('document.querySelector("[data-calculation-id=stack]").click();Array.from(document.querySelectorAll("button")).find(e=>e.textContent==="阅读大小").click();');await sleep(200);
  const png=await session.request('GET',`/session/${session.id}/screenshot`);await fs.writeFile(path.join(root,'desktop-computation.png'),Buffer.from(png,'base64'));
  const library=await session.native('load_architectures');check(library.documents.length===1&&library.documents[0].nodes.length===8,'符号计算未改动原架构');
  await fs.writeFile(path.join(root,'result.json'),JSON.stringify({status:'passed',checks},null,2));console.log(JSON.stringify({root,checks}));
}catch(error){await fs.writeFile(path.join(root,'result.json'),JSON.stringify({status:'failed',checks,error:String(error)},null,2));throw error;}
finally{await session.close();driver.kill();}
