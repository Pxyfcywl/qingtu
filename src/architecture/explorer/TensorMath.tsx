import Formula from '../../components/Formula';
export default function TensorMath({latex,className='',label}:{latex:string;className?:string;label?:string}){
  return <span className={`tensor-math ${className}`} data-latex={latex} aria-label={label}><Formula latex={'\\displaystyle '+latex} inline/></span>;
}
