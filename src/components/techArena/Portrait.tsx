import { useEffect, useRef, useState } from 'react'
import { RotateCcw, RotateCw, ZoomIn } from 'lucide-react'
import type { Hero } from './hero.js'

const modes = ['3D', 'Фото', 'Медальон'] as const
type Mode = typeof modes[number]

export function Portrait({ id, photo, name }: { id:string; photo?:string|null; name:string }) {
  const key = 'nova:arena:portrait:' + id
  const [mode, setMode] = useState<Mode>(() => {
    try { return modes.find(m=>m===localStorage.getItem(key)) ?? '3D' } catch { return '3D' }
  })
  const [error, fail] = useState(false)
  const host = useRef<HTMLDivElement>(null)
  const hero = useRef<Hero|null>(null)
  const selected = photo ? mode : '3D'
  useEffect(()=>{
    if(selected==='Фото')return
    let mounted=true
    const hash=Array.from(id).reduce((h,c)=>(h*31+c.charCodeAt(0))>>>0,0)
    import('./hero.js').then(({mountHero})=>{
      if(!mounted || !host.current)return
      hero.current=mountHero(host.current,[0x53f3ed,0xff995f,0xff77aa,0x83abff,0xffd464][hash%5],
        selected==='Медальон'?photo??null:null,()=>{if(mounted)fail(true)})
    }).catch(()=>{if(mounted)fail(true)})
    return ()=>{mounted=false;hero.current?.dispose();hero.current=null}
  },[id,photo,selected])
  return <div className="ta-portrait">
    <div className="ta-modes">{modes.map(m=><button key={m} type="button" aria-pressed={selected===m}
      disabled={!photo&&m!=='3D'} title={!photo&&m!=='3D'?'Добавьте аватар в профиле CRM':m}
      onClick={()=>{fail(false);setMode(m);try{localStorage.setItem(key,m)}catch{/* optional preference */}}}>{m}</button>)}</div>
    <div ref={host} className="ta-canvas" role="img" aria-label={name}>
      {selected==='Фото'&&photo&&<img src={photo} alt={name} onError={()=>fail(true)}/>}
    </div>
    {error&&<span className="ta-fallback">Изображение недоступно. Выберите другой вид.</span>}
    {selected!=='Фото'&&!error&&<div className="ta-turn">
      <button title="Повернуть влево" onClick={()=>hero.current?.turn(-.55)}><RotateCcw size={17}/></button>
      <button title="Изменить масштаб" onClick={()=>hero.current?.zoom()}><ZoomIn size={17}/></button>
      <button title="Повернуть вправо" onClick={()=>hero.current?.turn(.55)}><RotateCw size={17}/></button>
    </div>}
  </div>
}
