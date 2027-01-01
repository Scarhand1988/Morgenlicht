/* Local, deterministic habit analysis. No app names, message content or network. */
(function(root,factory){
  const api=factory();
  if(typeof module==='object'&&module.exports) module.exports=api;
  else root.SunriseIntelligence=api;
})(typeof globalThis==='object'?globalThis:this,()=> {
  const day=d=>[d.getFullYear(),String(d.getMonth()+1).padStart(2,'0'),String(d.getDate()).padStart(2,'0')].join('-');
  const mins=d=>d.getHours()*60+d.getMinutes();
  const validMinute=n=>Number.isInteger(n)&&n>=0&&n<1440;
  const validWake=n=>validMinute(n)&&n>=240&&n<720;
  const validDate=d=>typeof d==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(d)&&day(new Date(d+'T12:00:00'))===d;
  const time=n=>validMinute(n)?String(Math.floor(n/60)).padStart(2,'0')+':'+String(n%60).padStart(2,'0'):'';
  // Only completed days, and only sustained unlocks, not screen-on events from Sunrise.
  function summarize(events,from,to) {
    if(!Number.isFinite(from)||!Number.isFinite(to)||from>=to)return [];
    const result={};let open=null;
    for(const e of [...events].sort((a,b)=>a.t-b.t)){
      if(!Number.isFinite(e.t)||e.t<from||e.t>=to)continue;
      if(e.kind==='unlock'){if(open===null)open=e.t;continue;}
      if(e.kind!=='lock' || open===null)continue;
      const start=open;open=null;
      const a=new Date(start),b=new Date(e.t);
      if(e.t-start<120000||e.t-start>6*3600000||day(a)!==day(b))continue;
      const key=day(a), m=mins(a);
      // Avoid drawing conclusions from a day whose beginning was not observed.
      const midnight=new Date(a);midnight.setHours(0,0,0,0);
      const next=new Date(midnight);next.setDate(next.getDate()+1);
      if(midnight.getTime()<from||next.getTime()>to)continue;
      const row=result[key]??={date:key,wake:null,evening:null,active:0};
      row.active+=Math.floor((e.t-start)/60000);
      if(m>=240&&m<720&&(row.wake===null||m<row.wake))row.wake=m;
      if(m>=1080&&(row.evening===null||mins(b)>row.evening))row.evening=mins(b);
    }
    return Object.values(result);
  }
  function merge(old, fresh, today=day(new Date())){
    const cutoff=new Date(today+'T12:00:00');cutoff.setDate(cutoff.getDate()-28);
    const map=new Map();
    for(const x of [...old,...fresh]){
      if(!x||!validDate(x.date)||x.date<day(cutoff)||x.date>=today)continue;
      if(x.wake!==null&&!validWake(x.wake)||x.evening!==null&&!validMinute(x.evening)||!Number.isInteger(x.active)||x.active<0||x.active>1440)continue;
      map.set(x.date,{date:x.date,wake:x.wake,evening:x.evening,active:x.active});
    }
    return [...map.values()].sort((a,b)=>a.date.localeCompare(b.date));
  }
  const median=values=>{
    const v=[...values].sort((a,b)=>a-b),mid=Math.floor(v.length/2);
    return v.length%2?v[mid]:Math.round((v[mid-1]+v[mid])/2);
  };
  function recommend(rows,target, vacation=false){
    const weekend=d=>[0,6].includes(new Date(d+'T12:00:00').getDay());
    if(!validDate(target))return {count:0,time:null};
    const same=[...new Map(rows.filter(r=>r&&validDate(r.date)&&r.date<target&&weekend(r.date)===(vacation||weekend(target))&&validWake(r.wake)).map(r=>[r.date,r])).values()];
    if(same.length<3)return {count:same.length,time:null};
    const m=median(same.map(r=>r.wake));
    return {count:same.length,time:time(Math.round(m/5)*5)};
  }
  // Existing one-time exceptions and fixed near-term alarms always take precedence.
  function mayApply({target,proposed,now,plannedEnd,plannedStart,expectedEnd,expectedStart,skip,pause,onceDate,holidays=[],enabledDay,lead=0,confirmed}){
    if(!enabledDay||!confirmed||!Number.isFinite(now)||!Number.isFinite(plannedEnd)||!Number.isFinite(plannedStart)||
        !Number.isFinite(expectedEnd)||!Number.isFinite(expectedStart)||plannedEnd!==expectedEnd||plannedStart!==expectedStart||
        plannedStart<=0||plannedEnd<plannedStart||!/^([01]\d|2[0-3]):[0-5]\d$/.test(proposed||'')||!validDate(target))return false;
    if((skip&&skip>=target)||(pause&&pause>=target)||(onceDate&&onceDate>=target)||holidays.includes(target))return false;
    const tomorrow=new Date(now);tomorrow.setDate(tomorrow.getDate()+1);
    if(day(tomorrow)!==target)return false;
    const d=new Date(target+'T'+proposed+':00');
    if(!Number.isFinite(+d)||time(mins(d))!==proposed||day(new Date(plannedEnd))!==target)return false;
    if(!Number.isFinite(lead)||lead<0||lead>30||+d-lead*60000-now<60*60000||plannedStart-now<60*60000)return false;
    return true;
  }
  return {day,time,summarize,merge,recommend,mayApply};
});
