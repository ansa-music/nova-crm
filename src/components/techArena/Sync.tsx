import {useEffect,useState} from "react";
import {SUPABASE_ANON_KEY,SUPABASE_URL} from "@/lib/supabase";
import {supabaseRows} from "@/lib/supabaseRows";
import script from "./sync.gs.txt?raw";
import {normalize,payrollId} from "./sources";

type Row=[string,number|null,...(number|null)[]];
export function useSnapshot(workspace:string,month:string){
 const [rows,setRows]=useState<Row[]>([]);
 useEffect(()=>{
   let live=true;
   const read=async()=>{
     try{
       const {data,error}=await supabaseRows.rpc("tech_arena_read",{p_workspace:workspace});
       if(live)setRows(!error&&data?.month===month&&Array.isArray(data.rows)?data.rows:[]);
     }catch{if(live)setRows([])}
   };
   void read();
   const timer=setInterval(()=>{if(!document.hidden)void read()},60000);
   return ()=>{live=false;clearInterval(timer)};
 },[workspace,month]);
 const result=new Map<string,Row|null>();
 for(const row of rows){
   const key=normalize(row[0]);
   result.set(key,result.has(key)?null:row);
 }
 return result;
}

export function Setup({workspace}:{workspace:string}){
 const [msg,status]=useState("");
 async function download(){
   if(!window.confirm("Выпустить ключ для скрипта? Прежний ключ 3D-профилей перестанет работать. Зарплаты и баллы после запуска будут видны участникам этого пространства."))return;
   try{
     const {data:key,error}=await supabaseRows.rpc("tech_arena_key",{p_workspace:workspace});
     if(error||!key)throw Error();
     const config={key,ws:workspace,book:payrollId,api:SUPABASE_ANON_KEY,url:SUPABASE_URL};
     const a=document.createElement("a");
     a.href=URL.createObjectURL(new Blob([script.replace("__CONFIG__",()=>JSON.stringify(config))],{type:"text/plain"}));
     a.download="NovaArena.gs.txt";a.click();
     setTimeout(()=>URL.revokeObjectURL(a.href),30000);
     status("Файл содержит ключ записи. Храните его только в закрытом проекте.");
   }catch{status("Не удалось выпустить ключ. Проверьте права владельца.")}
 }
 return <>
   <button type="button" onClick={download}>Скачать скрипт синхронизации</button>
   <p>{msg}</p>
   <p>Создайте закрытый проект Apps Script, вставьте код и запустите installArena. Обновление каждые 15 минут.</p>
   <a href="https://script.google.com/home/projects/create" target="_blank" rel="noreferrer">Создать проект ↗</a>
 </>;
}
