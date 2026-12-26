import {useState} from "react";
import {Link, useLocation} from "react-router";
import type {WorkspaceMember,WorkspacePage} from "@/types";
import {MemberAvatar} from "@/components/common/MemberAvatar";
import {useAmountsHidden} from "@/hooks/useAmountsHidden";
import {useUrlState} from "@/hooks/useUrlState";
import {useAbsSheet} from "@/services/absSheetService";
import {currentMonthSubPageId} from "@/services/monthTabService";
import {formatCurrency} from "@/utils/format";
import {personLabel} from "@/utils/peopleDesks";
import {deskFromLocation,deskHref,deskNavState} from "@/utils/deskLinks";
import {monthOfPeriod} from "@/utils/periods";
import {Portrait} from "./Portrait";
import {Radar, average, type Values} from "./Radar";
import {payroll,lookup,payrollUrl,ratingsApp,readRatings,payName} from "./sources";
import "./arena.css";
import {Setup,useSnapshot} from "./Sync";

type Props = {
 team:{member:WorkspaceMember;desks:WorkspacePage[]}[];
 workspace:string;period:string;uid:string;owner:boolean;
};
export default function TechArena({team,workspace,period,uid,owner}:Props){
 const location=useLocation();
 const [selected,select]=useUrlState<string>("tech","",{replace:true});
 const [other,compare]=useState("");
 const hidden=useAmountsHidden();
 const abs=useAbsSheet(workspace,!hidden,true);
 const month=monthOfPeriod(period);
 const monthly=payroll(abs.allowed&&!hidden?abs.sheet:null,month);
 const names=team.map(t=>personLabel(t.member));
 const scores=readRatings(abs.allowed?abs.sheet:null,month);
 const payNames=names.map(payName);
 const sync=useSnapshot(workspace,month);
 const profiles=team.map(({member,desks},i)=>{
   const name=names[i],id=member.uid;
   const row=lookup(sync,payNames[i],payNames);
   const values:Values=row?.slice(2).map(x=>typeof x==="number"?x:null)??lookup(scores,name,names)??[null,null,null,null,null];
   return {id,name,photo:member.photoURL,desks,values,score:average(values),pay:hidden?null:row?.[1]??lookup(monthly,payNames[i],payNames)};
 }).sort((a,b)=>(b.score??-1)-(a.score??-1)||a.name.localeCompare(b.name,"ru"));
 const active=profiles.find(p=>p.id===selected)??profiles.find(p=>p.id===uid)??profiles[0];
 const second=profiles.find(p=>p.id===other&&p!==active);
 const back=deskNavState({...deskFromLocation(location),label:"Технари · 3D"});
 const date=new Date(month+"-15T12:00:00").toLocaleDateString("ru-RU",{month:"long",year:"numeric"});
 const missing=abs.status==="loading"?"Загрузка…":"Нет данных";
 return <div className="ta-wrap">
  <div className="ta-top">
   <Link to="/technicians">К списку</Link>
   <h1>Технари</h1><span>{date}</span>
   {owner&&<details><summary>Источники</summary><div>
    <a href={payrollUrl} target="_blank" rel="noreferrer">Зарплаты · Google Sheets</a>
    <a href={ratingsApp} target="_blank" rel="noreferrer">Оценка технарей</a>
    <p>{sync.size?"Синхронизация подключена":monthly.size?"Заработано · ABS":"Зарплаты ещё не подключены"}</p>
    <Setup workspace={workspace}/>
    </div></details>}
  </div>
  {!active?<p className="ta-empty">В команде пока нет технарей</p>:<>
   <div className="ta-grid">
    <div className="ta-hero">
     <Portrait key={active.id} name={active.name} photo={active.photo} id={workspace+":"+active.id}/>
     <div className="ta-score">{active.score??"—"}<small>ОБЩИЙ БАЛЛ</small></div>
     <div className="ta-info">
      <h2>{active.name}</h2>
      <p>ЗП за {date} <b>{hidden?"•••":active.pay==null?missing:formatCurrency(active.pay,"KZT")}</b></p>
      <div>{active.desks.length?active.desks.map(d=><Link key={d.id} state={back}
       to={deskHref(d.id,currentMonthSubPageId(d,period)??undefined)}>
        {active.desks.length===1?"Открыть стол":d.name}</Link>):<span>Нет доступного стола</span>}</div>
     </div>
    </div>
    <div className="ta-data">
     <Radar a={active.values} b={second?.values}/>
     {second&&<div className="ta-legend"><b>{active.name}</b> · <b>{second.name}</b></div>}
     {active.score==null&&<p>Рейтинг появится после получения всех пяти оценок.</p>}
    </div>
   </div>
   <div className="ta-bottom"><h2>Рейтинг команды</h2>
    <select aria-label="Сравнить с технарём" value={second?.id??""} onChange={e=>compare(e.target.value)}>
     <option value="">{second?"Завершить сравнение":"Сравнить с…"}</option>
     {profiles.filter(p=>p!==active).map(p=><option key={p.id} value={p.id}>{p.name}</option>)}
    </select>
   </div>
   <div className="ta-list">{profiles.map((p,i)=><button key={p.id} aria-pressed={p===active} data-second={p===second}
     onClick={()=>{select(p.id);if(p===second)compare(active.id)}}>
     <small>{p.score==null?"—":i+1}</small><MemberAvatar id={p.id} name={p.name} photoURL={p.photo}/>
     <span>{p.name}</span><b>{p.score??"—"}</b>
   </button>)}</div>
  </>}
 </div>
}
