import {patchState,showError} from '../state';

export const isMermaid=(language?:string|null)=>language?.trim().toLowerCase()==='mermaid';

export async function copyCode(code:string) {
  try {
    try {
      await navigator.clipboard.writeText(code);
    } catch {
      const copy=(event:ClipboardEvent)=>{
        if(!event.clipboardData)return;
        event.clipboardData.setData('text/plain',code);
        event.preventDefault();
      };
      document.addEventListener('copy',copy,true);
      try {
        if(!document.execCommand('copy'))throw Error('Clipboard unavailable');
      } finally {
        document.removeEventListener('copy',copy,true);
      }
    }
    patchState({notice:'代码已复制'});
  } catch {
    showError('无法复制代码，请展开代码后手动复制');
  }
}
