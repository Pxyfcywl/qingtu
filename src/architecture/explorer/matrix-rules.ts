import type {TensorItem} from './model';
import {indexed,ropeCoefficientLatex,ropeInputLatex,tensorSymbol,tint} from './math-rules';

export type MatrixWindow={row:number;col:number;fixed:number[];rowStart:number;colStart:number};
export function ropeMatrixDerivation(item:TensorItem,view:MatrixWindow,expressions=true){
  const key=item.context.key;
  if(item.context.kind!=='rope'||!['up','vp','uC','vS','uS','vC'].includes(key))return null;
  const {row,col,fixed}=view,clamp=(axis:number,n:number)=>Math.max(0,Math.min(item.axes[axis].size-1,Math.floor(n)||0));
  const rs=clamp(row,view.rowStart),cs=clamp(col,view.colStart);
  const indices=Array.from({length:Math.min(2,item.axes[row].size-rs)},(_,r)=>Array.from({length:Math.min(2,item.axes[col].size-cs)},(_,c)=>item.axes.map((_,a)=>clamp(a,a===row?rs+r:a===col?cs+c:fixed[a]??0))));
  const standard=row===2&&col===3;
  // In the normal t/j plane batch and head are fixed and declared above the equation.
  // For any other plane retain all four indices, including repeated broadcast coefficients.
  const ref=(name:string,ix:number[])=>name==='C'||name==='S'?`${name}_{${tint('t',String(ix[2]))},${tint('j',String(ix[3]))}}`:standard?`${tensorSymbol(name)}_{${tint('t',String(ix[2]))},${tint('j',String(ix[3]))}}`:indexed(item,ix,name);
  const value=(name:string,ix:number[])=>!expressions?ref(name,ix):name==='C'||name==='S'?ropeCoefficientLatex(item.context.dims,name==='C'?'cos':'sin',ix[2],ix[3]):ropeInputLatex(item,ix,2*ix[3]+(name==='v'?1:0));
  const matrix=(entry:(ix:number[])=>string)=>`\\begin{bmatrix}${indices.map(line=>line.map(ix=>`\\displaystyle ${entry(ix)}`).join(' & ')).join(' \\\\ ')}\\end{bmatrix}`;
  const terms=key==='up'?['u','C','v','S']:key==='vp'?['u','S','v','C']:[key[0],key[1]];
  const sign=key==='up'?'-':key==='vp'?'+':null;
  const product=(ix:number[],i:number)=>`${value(terms[i*2],ix)}\\cdot ${value(terms[i*2+1],ix)}`;
  const products=Array.from({length:terms.length/2},(_,i)=>({name:terms[i*2]+terms[i*2+1],latex:matrix(ix=>product(ix,i))}));
  const expanded=matrix(ix=>terms.length===4?`${product(ix,0)}${sign}${product(ix,1)}`:product(ix,0));
  return {
    indices,sign,standard,
    fixed:item.axes.flatMap((a,i)=>i!==row&&i!==col?[{symbol:a.symbol,value:clamp(i,fixed[i]??0)}]:[]),
    operands:terms.map(name=>({name,latex:matrix(ix=>value(name,ix))})),products,
    result:{name:item.name,latex:expressions?expanded:matrix(ix=>ref(item.name,ix))},expanded,
  };
}
