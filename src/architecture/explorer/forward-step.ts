import type {Dimensions} from '../computation/types';

export type ForwardStep={step:number;P:number;T:number};
export function nextForwardStep(d:Pick<Dimensions,'P'|'T'>,step=0):ForwardStep{
  return {step:step+1,P:d.P+d.T,T:1};
}
export const forwardPhase=(d:Pick<Dimensions,'P'|'T'>)=>d.P===0?'预填充':d.T===1?'逐词解码':'带缓存的分段前向';
