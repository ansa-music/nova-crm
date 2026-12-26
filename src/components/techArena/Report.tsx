import {useEffect,useState} from "react";
import {supabaseRows} from "@/lib/supabaseRows";
import {normalize,parsePay} from "./sources";
import type {Values} from "./Radar";

type Entry=[string,number,...Values];
type Report={scores:Entry[]|null;saved:string|null;checked:string|null;pay:{name:string;pairs:[string,string][]|null}[]|null};

export function stamp(value:string|number|null|undefined){
 return value?new Date(value).toLocaleString("ru-RU",{day:"numeric",month:"short",hour:"2-digit",minute:"2-digit"}):"";
}
export function useReport(workspace:string,month:string){
 const [data,set]=useState<Report>();
 const [revision,bump]=useState(0);
 const [failed,fail]=useState(false);
 useEffect(()=>{
   let live=true;
   const load=async()=>{
     try{
       const res=await supabaseRows.rpc("tech_arena_report",{p_workspace:workspace,p_period:month});
       if(res.error)throw res.error;
       if(live){set(res.data);fail(false)}
     }catch{if(live){set(undefined);fail(true)}}
   };
   void load();
   const timer=setInterval(()=>{if(!document.hidden)void load()},60000);
   return ()=>{live=false;clearInterval(timer)};
 },[workspace,month,revision]);
 const scores=new Map<string,Entry>();
 for(const r of data?.scores??[])scores.set(normalize(r[0]),r);
 const tabs=(data?.pay??[]).map(t=>parsePay({name:t.name,rows:[
   ["","Имя МОП",...Array(9).fill(""),"Заработано"],
   ...(t.pairs??[]).map(([name,pay])=>["",name,...Array(9).fill(""),pay])
 ]},month)).filter(t=>t.size);
 return {scores,saved:data?.saved,checked:data?.checked,pay:tabs.length===1?tabs[0]:null,failed,reload:()=>bump(v=>v+1)};
}

export function ImportScores({workspace,month,reload}:{workspace:string;month:string;reload:()=>void}){
 const [input,edit]=useState("");
 const [msg,status]=useState("");
 const [busy,block]=useState(false);
 let entries:Entry[]=[];
 try{
   const rows=JSON.parse(input);
   if(Array.isArray(rows)&&rows.every(r=>Array.isArray(r)&&r.length===7&&typeof r[0]==="string"&&Number.isInteger(r[1])&&r.slice(2).every((x:unknown)=>x===null||typeof x==="number"&&x>=0&&x<=100)))entries=rows;
 }catch{/* unfinished paste */}
 async function save(){
   block(true);
   try{
     const {error}=await supabaseRows.rpc("tech_arena_report_save",{p_workspace:workspace,p_period:month,p_scores:entries});
     if(error)throw error;
     edit("");status("Итоги сохранены");reload();
   }catch{status("Не удалось сохранить. Проверьте формат, имена и права владельца.")}
   finally{block(false)}
 }
 return <section className="ta-import">
   <strong>Итоги анкеты · {month}</strong>
   <p>JSON со строками [имя, число ответов, качество, сервис, общение, сроки, переделки]. Баллы от 0 до 100, пропуск — null.</p>
   <textarea aria-label="Итоги анкеты" placeholder="Вставить сводку" value={input} onChange={e=>{edit(e.target.value);status("")}}/>
   {input&&<p>{entries.length?"Заменить итоги месяца для команды. Строк — "+entries.length:"Проверьте формат сводки"}</p>}
   <button disabled={busy||!entries.length} onClick={save}>Сохранить итоги</button>
   <p role="status">{msg}</p>
 </section>;
}
