// Measure in CSS pixels so canvas zoom does not affect the fitted size.
export function fitFormula(host:HTMLElement,content:HTMLElement){
  let frame=0,live=true;
  const fit=()=>{
    frame=0;if(!live||!host.isConnected)return;
    content.style.fontSize='';
    const available=host.clientWidth,width=content.scrollWidth;
    if(available>0&&width>available+1)content.style.fontSize=`${Math.floor(available/width*1000)/10}%`;
  };
  const schedule=()=>{if(!frame&&live)frame=requestAnimationFrame(fit);};
  const observer=new ResizeObserver(schedule);observer.observe(host);
  document.fonts.ready.then(schedule);schedule();
  return {refresh:schedule,destroy(){live=false;observer.disconnect();cancelAnimationFrame(frame);}};
}
