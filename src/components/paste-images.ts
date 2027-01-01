import type {Asset} from '../domain/types';
import {normalizeMathHTML} from './MathExtension';

// Resolve each image in place, preserving its position between text and math.
export async function localizePastedImages(html:string,files:File[],importFile:(file:File)=>Promise<Asset>,signal:AbortSignal){
  const doc=new DOMParser().parseFromString(normalizeMathHTML(html),'text/html');
  let index=0;
  for(const img of doc.querySelectorAll('img')){
    signal.throwIfAborted();
    const src=img.getAttribute('src')??'',alt=img.getAttribute('alt')??'粘贴图片';
    let file:File|undefined;
    if(/^data:image\/(png|jpeg|webp);base64,/i.test(src)){
      if(src.length>14*1024*1024)throw Error('粘贴图片不能超过 10 MiB');
      const comma=src.indexOf(','),mime=src.slice(5,src.indexOf(';'));
      const bytes=Uint8Array.from(atob(src.slice(comma+1)),char=>char.charCodeAt(0));
      file=new File([bytes],alt,{type:mime});
    }else file=files[index++];
    if(!file){
      // Retain enough information to recover a web image instead of silently dropping it.
      const fallback=doc.createElement('p');fallback.textContent=`[图片：${alt}${src?' · '+src:''}；请复制图片本身后粘贴]`;img.replaceWith(fallback);continue;
    }
    const asset=await importFile(file),replacement=doc.createElement('div');
    replacement.setAttribute('data-asset-image','');replacement.setAttribute('data-asset-id',asset.id);replacement.setAttribute('data-alt',alt);
    img.replaceWith(replacement);
  }
  return doc.body.innerHTML;
}
