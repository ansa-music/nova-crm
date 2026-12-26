import {useState} from 'react'
export const labels=['Качество','Скорость','Общение','Сроки','Стиль']
export type Values=(number|null)[]
export function average(a:Values) {
  return a.length===5&&a.every(v=>v!==null)?Math.round(a.reduce<number>((n,v)=>n+(v??0),0)/5):null
}
const xy=(i:number,r:number)=>[270+Math.sin(i*Math.PI*.4)*r,222-Math.cos(i*Math.PI*.4)*r]
const points=(arr:Values)=>arr.map((v,i)=>xy(i,(v??0)*1.42).join(',')).join(' ')
export function Radar({a,b,survey}:{a:Values;b?:Values;survey?:boolean}){
 const axes=survey?['Качество','Сервис','Общение','Сроки','Переделки']:labels;
 const [chosen,choose]=useState(0)
 return <div className="ta-radar">
  <svg viewBox="0 0 540 435" aria-label="Характеристики из ста баллов">
    <circle cx="270" cy="222" r="160" fill="none" stroke="#f6d39575" strokeDasharray="2 6"/>
    <circle cx="270" cy="222" r="153" fill="none" stroke="#f6d39555"/>
    {Array.from({length:10},(_,i)=><polygon key={i} points={points(Array(5).fill(10+i*10))} fill="none" stroke="#f6d39544"/>)}
    {labels.map((l,i)=><path key={l} d={'M270 222L'+xy(i,154).join(' ')} stroke="#f6d39555"/>)}
    {[a,b].map((vals,j)=>vals&&<g key={j} color={j?'#66efef':'#f6d395'}>
      {average(vals)!=null&&<polygon points={points(vals)} fill="currentColor" fillOpacity=".18" stroke="currentColor" strokeWidth="2.5"/>}
      {vals.map((n,i)=>n!=null&&<circle key={i} cx={xy(i,n*1.42)[0]} cy={xy(i,n*1.42)[1]} r="5" fill="currentColor"/>)}
    </g>)}
    {axes.map((l,i)=>{
      const [x,y]=[[270,19],[475,145],[403,392],[137,392],[65,145]][i]
      return <g key={l} textAnchor="middle" role="button" aria-label={l} tabIndex={0} onClick={()=>choose(i)}
         onKeyDown={e=>{if(e.key==='Enter'||e.key===' ')choose(i)}} style={{cursor:'pointer'}}>
        <circle cx={xy(i,154)[0]} cy={xy(i,154)[1]} r="7" stroke="#f6d395" fill={chosen===i?'#f6d395':'#142023'}/>
        <text x={x} y={y} fill={chosen===i?'#f6d395':'#fff'} fontSize="20" fontWeight="600">{l}</text>
        <text x={x} y={y+31} fill="#f6d395" fontSize="26" fontWeight="bold">{a[i]??'—'}{b&&<tspan fill="#66efef"> / {b[i]??'—'}</tspan>}</text>
      </g>
    })}
  </svg>
  <p>{axes[chosen]} · {a[chosen]===null?'Нет оценки':a[chosen]+' из 100'}{b&&<span> / {b[chosen]??'—'}</span>}</p>
 </div>
}
