import {useState} from "react";
import {Link, useLocation} from "react-router";
import type {WorkspaceMember,WorkspacePage} from "@/types";
import {MemberAvatar} from "@/components/common/MemberAvatar";
import {useAmountsHidden} from "@/hooks/useAmountsHidden";
import {useUrlState} from "@/hooks/useUrlState";
import {useNavModel} from "@/hooks/useNavModel";
import {DESKS_ITEM_KEY} from "@/config/nav";
import {useAbsSheet} from "@/services/absSheetService";
import {currentMonthSubPageId} from "@/services/monthTabService";
import {formatCurrency} from "@/utils/format";
import {personLabel} from "@/utils/peopleDesks";
import {deskFromLocation,deskHref,deskNavState} from "@/utils/deskLinks";
import {monthOfPeriod} from "@/utils/periods";
import {Portrait} from "./Portrait";
import {Radar} from "./Radar";
import {average,rating,scoreLabel,type Values} from "./ranking";
import {payroll,lookup,payrollUrl,ratingsApp,readRatings,payName} from "./sources";
import "./arena.css";
import {Setup,useSnapshot} from "./Sync";
import {useReport,stamp,ImportScores,QualityEditor} from "./Report";
import {ChevronLeft,ChevronRight,Search,Wallet,Activity,CheckCircle2,Layers3} from "lucide-react";

type Props = {
 team:{member:WorkspaceMember;desks:WorkspacePage[];summary:{total:number;done:number;busy:number}|null}[];
 workspace:string;period:string;uid:string;owner:boolean;showOrders:boolean;
};
export default function TechArena({team,workspace,period,uid,owner,showOrders}:Props){
 const location=useLocation();
 const hasDesks=useNavModel().items.some(item=>item.key===DESKS_ITEM_KEY);
 const [selected,select]=useUrlState<string>("tech","",{replace:true});
 const [other,compare]=useState("");
 const [query,search]=useState("");
 const [mode,changeMode]=useState<"rating"|"survey"|"skills">("rating");
 const [sort,order]=useState("score");
 const hidden=useAmountsHidden();
 const abs=useAbsSheet(workspace,!hidden,true);
 const month=monthOfPeriod(period);
 const monthly=payroll(abs.allowed&&!hidden?abs.sheet:null,month);
 const names=team.map(t=>personLabel(t.member));
 const scores=readRatings(abs.allowed?abs.sheet:null,month);
 const payNames=names.map(payName);
 const sync=useSnapshot(workspace,month);
 const report=useReport(workspace,month);
 const survey=mode!=="skills"&&report.scores.size>0;
 const ranked=survey&&mode==="rating";
 const mostAnswers=Math.max(0,...Array.from(report.scores.values(),entry=>entry[1]));
 const payTable=monthly.size?monthly:report.pay;
 const checked=monthly.size?abs.seenAt:report.checked;
 const profiles=team.map(({member,desks,summary},i)=>{
   const name=names[i],id=member.uid;
   const row=lookup(sync,payNames[i],payNames);
   const entry=lookup(report.scores,payNames[i],payNames);
   const feedback=entry?.slice(2).map(x=>typeof x==="number"?x:null);
   const skills=row?.slice(2).map(x=>typeof x==="number"?x:null)??lookup(scores,name,names);
   const quality=report.quality.get(id);
   const values:Values=survey?feedback??[null,null,null,null,null]:skills??[feedback?.[0]??null,null,feedback?.[2]??null,feedback?.[3]??null,null];
   if(mode!=="survey"&&quality!=null)values[0]=quality;
   const count=entry?.[1]??0;
   const score=ranked?rating(values,count,mostAnswers):average(values);
   const pay=payTable?lookup(payTable,payNames[i],payNames):row?.[1];
   return {id,name,photo:member.photoURL,desks,summary,values,quality,count,score,pay:hidden?null:pay};
 }).sort((a,b)=>(b.score??-1)-(a.score??-1)||a.name.localeCompare(b.name,"ru"));
 const active=profiles.find(p=>p.id===selected)??profiles.find(p=>p.id===uid)??profiles[0];
 const second=profiles.find(p=>p.id===other&&p!==active);
 const back=deskNavState({...deskFromLocation(location),label:"Технари · 3D"});
 const date=new Date(month+"-15T12:00:00").toLocaleDateString("ru-RU",{month:"long",year:"numeric"});
 const missing=abs.status==="loading"?"Загрузка…":payTable?"Нет совпадения":"Нет данных";
 const visible=profiles.filter(p=>p.name.toLowerCase().includes(query.trim().toLowerCase()));
 if(sort==="name")visible.sort((a,b)=>a.name.localeCompare(b.name,"ru"));
 if(sort==="pay"&&!hidden)visible.sort((a,b)=>(b.pay??-Infinity)-(a.pay??-Infinity));
 const pick=(id:string)=>{select(id);if(id===second?.id)compare(active.id)};
 const step=(n:number)=>pick(profiles[(profiles.indexOf(active)+n+profiles.length)%profiles.length].id);
 return <div className="ta-wrap">
  <div className="ta-top">
   <h1>Технари</h1>
   {hasDesks&&<Link to="/desks?v=directory">Список столов</Link>}
   <Link to="/technicians?v=techs">Карточки</Link>
   {showOrders&&<Link to="/technicians?v=orders">Мои заказы</Link>}
   <span>{date}</span>
   {owner&&<details><summary>Источники</summary><div>
    <a href={payrollUrl} target="_blank" rel="noreferrer">Зарплаты · Google Sheets</a>
    <a href={ratingsApp} target="_blank" rel="noreferrer">Оценка технарей</a>
    <p>{monthly.size?"Заработано · ABS":sync.size?"Синхронизация подключена":"Зарплаты ещё не подключены"}</p>
    {payTable&&!hidden&&<p>Сопоставлено {profiles.filter(p=>p.pay!=null).length} из {payTable.size} строк</p>}
    {active&&report.scores.size>0&&<QualityEditor key={active.id} workspace={workspace} month={month}
      uid={active.id} name={active.name} quality={active.quality} reload={report.reload}/>}
    <ImportScores workspace={workspace} month={month} reload={report.reload}/>
    {!monthly.size&&!sync.size&&<Setup workspace={workspace}/>}
    </div></details>}
  </div>
  {!active?<p className="ta-empty">В команде пока нет технарей</p>:<>
   <div className="ta-pick">
    <button aria-label="Предыдущий технарь" onClick={()=>step(-1)}><ChevronLeft/></button>
    <select aria-label="Выбрать технаря" value={active.id} onChange={e=>pick(e.target.value)}>
     {profiles.map(p=><option value={p.id} key={p.id}>{p.name}</option>)}
    </select>
    <button aria-label="Следующий технарь" onClick={()=>step(1)}><ChevronRight/></button>
    {report.scores.size>0&&<div className="ta-tabs">
      <button aria-pressed={ranked} onClick={()=>changeMode("rating")}>Рейтинг</button>
      <button aria-pressed={mode==="survey"} onClick={()=>changeMode("survey")}>Анкета</button>
      <button aria-pressed={!survey} onClick={()=>changeMode("skills")}>Навыки</button>
    </div>}
   </div>
   <div className="ta-grid">
    <div className="ta-hero">
     <Portrait key={active.id} name={active.name} photo={active.photo} id={workspace+":"+active.id}/>
     <div className="ta-score">{scoreLabel(active.score)}<small>{ranked?"РЕЙТИНГ":"СРЕДНИЙ БАЛЛ"}</small></div>
     <div className="ta-info">
      <h2>{active.name}</h2>
      <p>{active.score!=null?(profiles.findIndex(p=>p.score===active.score)+1)+" место "+(ranked?"в команде":survey?"по анкете":"по навыкам"):"Без места в рейтинге"}</p>
      <div>{active.desks.length?active.desks.map(d=><Link key={d.id} state={back}
       to={deskHref(d.id,currentMonthSubPageId(d,period)??undefined)}>
        {active.desks.length===1?"Открыть стол":d.name}</Link>):<span>Нет доступного стола</span>}</div>
     </div>
    </div>
    <div className="ta-data">
     <Radar a={active.values} b={second?.values} survey={survey}/>
     {second&&<div className="ta-legend"><b>{active.name}</b> · <b>{second.name}</b></div>}
     {mode!=="survey"&&[active,second].map(p=>p&&p.quality!=null&&<p key={p.id} className="ta-quality">
       {second?p.name+" · ":""}Качество {p.quality} · оценка руководителя
     </p>)}
     {survey&&<p>Ответов · {active.count??0}　 Сводка от {stamp(report.saved)}</p>}
     {ranked&&<p className="ta-formula">95% — средний балл по пяти критериям. Ещё до 5 баллов — за число ответов относительно максимума в команде ({mostAnswers}).</p>}
     {active.score==null&&<p>{survey?"Пока нет пяти оценок":"Скорость и стиль в текущей анкете не оцениваются"}</p>}
     {report.failed&&<p>Сводка временно недоступна</p>}
    </div>
   </div>
   <section className="ta-stats" aria-label="Результаты за период">
    <div><Wallet/><span>Зарплата · {date}</span><strong>{hidden?"•••":active.pay==null?missing:formatCurrency(active.pay,"KZT")}</strong>
    {!hidden&&checked&&<small>ABS · проверено {stamp(checked)}</small>}</div>
    <div><Layers3/><span>Всего заказов</span><strong>{active.summary?.total??"—"}</strong></div>
    <div><CheckCircle2/><span>Готово</span><strong>{active.summary?.done??"—"}</strong></div>
    <div><Activity/><span>В работе</span><strong>{active.summary?.busy??"—"}</strong></div>
   </section>
   <div className="ta-bottom"><h2>Команда · {profiles.length}</h2>
    <label><Search size={16}/><input type="search" placeholder="Поиск по имени" aria-label="Поиск по имени" value={query} onChange={e=>search(e.target.value)}/></label>
    <select aria-label="Сортировка" value={sort} onChange={e=>order(e.target.value)}>
     <option value="score">По рейтингу</option><option value="name">По имени</option>{!hidden&&<option value="pay">По зарплате</option>}
    </select>
    <select aria-label="Сравнить с технарём" value={second?.id??""} onChange={e=>compare(e.target.value)}>
     <option value="">{second?"Завершить сравнение":"Сравнить с…"}</option>
     {profiles.filter(p=>p!==active).map(p=><option key={p.id} value={p.id}>{p.name}</option>)}
    </select>
   </div>
   {!visible.length&&<p className="ta-empty">Никого не нашлось. <button onClick={()=>search("")}>Сбросить поиск</button></p>}
   <div className="ta-list">{visible.map(p=><button key={p.id} aria-pressed={p===active} data-second={p===second}
     onClick={()=>{pick(p.id);document.querySelector(".ta-pick")?.scrollIntoView({block:"nearest"})}}>
     <small>{p.score==null?"—":profiles.findIndex(x=>x.score===p.score)+1}</small><MemberAvatar id={p.id} name={p.name} photoURL={p.photo}/>
     <span>{p.name}{!hidden&&p.pay!=null&&<em>{formatCurrency(p.pay,"KZT")}</em>}</span><b>{scoreLabel(p.score)}</b>
   </button>)}</div>
  </>}
 </div>
}
