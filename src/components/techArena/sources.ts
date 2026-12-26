import type { AbsSheet, SheetTab } from "@/utils/absSheet";
export const payrollId = "1EyyhVfVPtDC9rv45ZvmoRp5R-tnoTXaEvwOUjpZdYgs";
export const ratingsApp = "https://script.google.com/macros/s/AKfycbyMV1SpFM4igWUsUOSQHPSKJWfH2lkHphbofM9Bxm05H6eMz39_Of8hMbqysUgn0rwA/exec";
export const payrollUrl = "https://docs.google.com/spreadsheets/d/"+payrollId+"/edit#gid=0";
export const normalize = (s:string)=>s.normalize("NFKC").trim().replace(/\s+/g," ").toLowerCase().replace(/ё/g,"е");
export const months = ["январь","февраль","март","апрель","май","июнь","июль","август","сентябрь","октябрь","ноябрь","декабрь"];

export function parsePay(tab:Pick<SheetTab,'rows'|'name'>,month:string){
 const data=new Map<string,number|null>();
 const title=normalize(tab.name);
 const [year,mm]=month.split("-");
 const tabMonth=months[+mm-1];
 if(!tabMonth||!title.includes(tabMonth)||!title.includes("output")||!title.includes("тех"))return data;
 const y=title.match(/20\d\d/)?.[0];
 if((y??"2026")!==year)return data;
 const head=tab.rows.findIndex(row=>normalize(row[11]??"")==="заработано"&&/имя|технар/.test(normalize(row[1]??"")));
 if(head<0)return data;
 for(const row of tab.rows.slice(head+1)){
   const key=normalize(row[1]??"");
   const val=(row[11]??"").replace(/[\s₸]/g,"").replace(",",".");
   if(!key||!/^[-+]?\d+(\.\d+)?$/.test(val))continue;
   const n=Number(val);
   data.set(key,data.has(key)||!Number.isFinite(n)?null:n);
 }
 return data;
}
export function payroll(sheet:AbsSheet|null,month:string){
 const tabs=sheet?.id===payrollId?sheet.tabs:[];
 const matches=tabs.map(t=>parsePay(t,month)).filter(m=>m.size);
 return matches.length===1?matches[0]:new Map<string,number|null>();
}
export function lookup<T>(map:Map<string,T>,nick:string,team:string[]){
 const name=normalize(nick);
 if(!name||team.filter(x=>normalize(x)===name).length!==1)return null;
 return map.get(name)??null;
}

// Ники CRM и имена в отчёте. При коллизии lookup скрывает сумму.
export function payName(name:string){
 const key=normalize(name);
 const aliases=new Map([["темирлан","тима"],["альбина","альбина и"],["нурба","нурбакыт"],
   ["ника","вероника"],["умишка","уми"],["dishka","дильшат"],["sanzhar","санжар"]]);
 return aliases.get(key)??key;
}

// Только явно подписанные итоги, никакой экстраполяции из общего рейтинга.
export function readRatings(sheet:AbsSheet|null, month:string){
 const values = new Map<string,(number|null)[]>();
 if(sheet?.id!==payrollId)return values;
 const titles=["качество","скорость","общение","сроки","стиль"];
 for(const tab of sheet.tabs){
   if(normalize(tab.name)!=="оценка технарей "+month)continue;
   const [head,...rows]=tab.rows;
   if(!head)continue;
   const keys=head.map(normalize);
   const ix=keys.indexOf("технарь");
   const cols=titles.map(t=>keys.indexOf(t));
   if(ix<0||cols.some(c=>c<0))continue;
   const duplicates=new Set<string>();
   for(const row of rows){
     const name=normalize(row[ix]??"");
     if(!name)continue;
     if(values.has(name))duplicates.add(name);
     values.set(name,cols.map(c=>{
       const cell=row[c]?.trim().replace(",",".");
       return cell&&/^\d+(\.\d+)?$/.test(cell)&&Number(cell)<=100?Number(cell):null;
     }));
   }
   duplicates.forEach(key=>values.delete(key));
 }
 return values;
}
