/* Lokale, nachvollziehbare Gewohnheitsanalyse. Keine App-Namen, keine Inhalte, kein Netz. */
(function(root,factory){
  const api=factory();
  if(typeof module==='object'&&module.exports) module.exports=api;
  else root.SunriseIntelligence=api;
})(typeof globalThis==='object'?globalThis:this,()=> {
  const MIN=60000;
  const day=d=>[d.getFullYear(),String(d.getMonth()+1).padStart(2,'0'),String(d.getDate()).padStart(2,'0')].join('-');
  const mins=d=>d.getHours()*60+d.getMinutes();
  const validMinute=n=>Number.isInteger(n)&&n>=0&&n<1440;
  const validWake=n=>validMinute(n)&&n>=240&&n<720;
  // Abende dürfen bis 04:00 des Folgetags reichen: 1440 = Mitternacht, 1680 = 04:00.
  const validEvening=n=>Number.isInteger(n)&&n>=0&&n<=1680;
  const validDate=d=>typeof d==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(d)&&day(new Date(d+'T12:00:00'))===d;
  const noon=d=>new Date(d+'T12:00:00');
  const time=n=>validMinute(n)?String(Math.floor(n/60)).padStart(2,'0')+':'+String(n%60).padStart(2,'0'):'';
  const minute=v=>{const m=/^([01]\d|2[0-3]):([0-5]\d)$/.exec(v||'');return m?+m[1]*60+ +m[2]:null};
  const addDays=(d,n)=>{const x=noon(d);x.setDate(x.getDate()+n);return day(x)};
  const weekend=d=>[0,6].includes(noon(d).getDay());
  const index=d=>(noon(d).getDay()+6)%7; // Montag = 0

  /* ---------- Nutzung zu Tageswerten zusammenfassen ---------- */
  // Nur vollständig beobachtete Tage und nur längere Entsperrungen, nicht das Aufleuchten durch Sunrise selbst.
  function summarize(events,from,to) {
    if(!Number.isFinite(from)||!Number.isFinite(to)||from>=to)return [];
    const sessions=[];let open=null;
    for(const e of [...events].sort((a,b)=>a.t-b.t)){
      if(!Number.isFinite(e.t)||e.t<from||e.t>=to)continue;
      if(e.kind==='unlock'){if(open===null)open=e.t;continue;}
      if(e.kind!=='lock' || open===null)continue;
      const start=open;open=null;
      if(e.t-start>=2*MIN&&e.t-start<=6*60*MIN)sessions.push({a:start,b:e.t});
    }
    const observed=key=>{
      // Aus einem Tag, dessen Anfang oder Ende fehlt, nichts ableiten.
      const midnight=new Date(key+'T00:00:00'),next=new Date(midnight);next.setDate(next.getDate()+1);
      return midnight.getTime()>=from&&next.getTime()<=to;
    };
    const result={},lastEnd={};
    const row=key=>result[key]??={date:key,wake:null,evening:null,active:0};
    sessions.forEach((x,i)=>{
      const a=new Date(x.a),b=new Date(x.b),m=mins(a),key=day(a);
      if(m<240){
        // Nach Mitternacht gehört zum Vorabend, wenn es unmittelbar daran anschließt. Ein nächtlicher Blick zählt nicht.
        const before=addDays(key,-1);
        if(observed(before)&&lastEnd[before]&&x.a-lastEnd[before]<=90*MIN){
          row(before).evening=Math.min(1680,1440+mins(b));
          lastEnd[before]=x.b;
        }
        return;
      }
      if(!observed(key))return;
      const r=row(key),crosses=day(b)!==key;
      const midnight=new Date(key+'T00:00:00');midnight.setDate(midnight.getDate()+1);
      r.active+=Math.floor((Math.min(x.b,+midnight)-x.a)/MIN);
      if(validWake(m)&&r.wake===null){
        // Aufgestanden ist, wer innerhalb einer Stunde mindestens 5 Minuten aktiv ist. Sonst war es nur ein kurzer Blick.
        const hour=x.a+60*MIN;let used=0;
        for(let j=i;j<sessions.length&&sessions[j].a<hour;j++)used+=Math.min(sessions[j].b,hour)-sessions[j].a;
        if(used>=5*MIN)r.wake=m;
      }
      if(m>=1080||crosses){
        const end=crosses?Math.min(1680,1440+mins(b)):mins(b);
        if(r.evening===null||end>r.evening)r.evening=end;
        lastEnd[key]=x.b;
      }
    });
    return Object.values(result);
  }
  function merge(old, fresh, today=day(new Date())){
    const cutoff=noon(today);cutoff.setDate(cutoff.getDate()-28);
    const map=new Map();
    for(const x of [...old,...fresh]){
      if(!x||!validDate(x.date)||x.date<day(cutoff)||x.date>=today)continue;
      if(x.wake!==null&&!validWake(x.wake)||x.evening!==null&&!validEvening(x.evening)||!Number.isInteger(x.active)||x.active<0||x.active>1440)continue;
      map.set(x.date,{date:x.date,wake:x.wake,evening:x.evening,active:x.active});
    }
    return [...map.values()].sort((a,b)=>a.date.localeCompare(b.date));
  }
  /** Weckprotokoll (Ausschalten, Schlummern) und freie Tage ergänzen. Wird nie gespeichert, nur berechnet. */
  function enrich(rows,alarms=[],freeDays=[]){
    const free=new Set(freeDays),map=new Map(rows.map(r=>[r.date,{...r}]));
    for(const a of alarms){
      if(!a||!validDate(a.date)||!validMinute(a.alarm)||!validMinute(a.off)||!['plan','auto','manual'].includes(a.kind))continue;
      const r=map.get(a.date)||{date:a.date,wake:null,evening:null,active:0};
      map.set(a.date,{...r,alarm:a.alarm,off:a.off,snoozes:a.snoozes|0,kind:a.kind,base:validMinute(a.base)?a.base:a.alarm});
    }
    return [...map.values()].map(r=>free.has(r.date)?{...r,free:true}:r);
  }

  /* ---------- Schätzen ---------- */
  /** Aufstehminute eines Tages oder null. `base`: heutige Zeit im Wochenplan für diesen Wochentag. */
  function wakeOf(row,base){
    if(!row.kind)return validWake(row.wake)?row.wake:null;
    if(row.kind==='manual')return null;                     // einmalige Ausnahme, keine Gewohnheit
    if(Number.isInteger(base)&&row.base!==base)return null; // Wochenplan seitdem geändert: alter Beleg gilt nicht mehr
    const early=validWake(row.wake)&&row.wake<row.alarm-5;
    if(!early&&(row.off<row.alarm||row.off>row.alarm+90))return null; // lange nicht reagiert: kein Beleg
    const value=early?row.wake:row.off;
    // Ein verschobener Wecker darf sich nicht selbst bestätigen und immer weiter nach hinten rutschen.
    const fair=row.kind==='auto'?Math.min(value,row.alarm):value;
    return validWake(fair)?fair:null;
  }
  function weightedMedian(list){
    const v=[...list].sort((a,b)=>a.v-b.v),half=v.reduce((s,x)=>s+x.w,0)/2;
    let sum=0;
    for(let i=0;i<v.length;i++){
      sum+=v[i].w;
      if(Math.abs(sum-half)<1e-9&&i+1<v.length)return Math.round((v[i].v+v[i+1].v)/2);
      if(sum>half)return v[i].v;
    }
    return v.length?v[v.length-1].v:null;
  }
  /** Mitte und Streuung ohne Ausreißer. */
  function fit(list){
    const away=(items,mid)=>items.map(x=>({v:Math.abs(x.v-mid),w:x.w}));
    const mid=weightedMedian(list),limit=Math.max(45,3*1.4826*weightedMedian(away(list,mid)));
    const kept=list.filter(x=>Math.abs(x.v-mid)<=limit),center=weightedMedian(kept),off=away(kept,center);
    const mean=off.reduce((s,x)=>s+x.v*x.w,0)/off.reduce((s,x)=>s+x.w,0);
    return {data:list,kept,center,spread:Math.round(Math.max(1.4826*weightedMedian(off),mean))};
  }
  /**
   * Übliche Aufstehzeit für einen Tag. Ausreißer fallen heraus, neuere Tage zählen mehr (Halbwertszeit 14 Tage).
   * `bases`: Weckzeiten des Wochenplans in Minuten, Montag zuerst. Weicht der Zieltag ab, zählt der Abstand zum Wecker.
   * `confidence` (0–100) ist eine Kennzahl aus Anzahl, Streuung, Ausreißern und Aktualität, keine Wahrscheinlichkeit.
   */
  function assess(rows,target,{free,bases}={}){
    const none=(count,profile)=>({count,used:count,time:null,minute:null,spread:null,confidence:0,level:'low',irregular:false,profile});
    if(!validDate(target))return none(0,null);
    const wanted=free??weekend(target),kind=wanted?'free':'work';
    const all=[...new Map(rows.filter(r=>r&&validDate(r.date)&&r.date<target&&(r.free===true||weekend(r.date))===wanted)
      .map(r=>[r.date,r])).values()].map(r=>{
        const age=Math.round((noon(target)-noon(r.date))/864e5);
        const own=bases?.[index(r.date)],v=wakeOf(r,own);
        const shift=v!==null&&r.kind&&bases&&wanted===weekend(target)?bases[index(target)]-own:0;
        return {date:r.date,v:v===null?null:v+shift,w:0.5**(age/14),age};
      }).filter(x=>x.v!==null);
    if(all.length<3)return none(all.length,kind);
    let best=fit(all),profile=kind;
    // Eigener Rhythmus eines Wochentags, sobald er über vier Wochen klar vom Rest abweicht.
    if(wanted===weekend(target)){
      const same=all.filter(x=>noon(x.date).getDay()===noon(target).getDay());
      const own=same.length>=4?fit(same):null;
      if(own&&own.spread<=15&&Math.abs(own.center-best.center)>=20){best=own;profile='weekday';}
    }
    const {data,kept,center,spread}=best,share=kept.length/data.length,newest=Math.min(...kept.map(x=>x.age));
    const irregular=spread>45||share<0.6;
    const confidence=irregular?0:Math.round(100*Math.sqrt(Math.min(1,kept.length/8))*(1-spread/45)*share*(newest<=7?1:newest<=14?0.8:0.5));
    const rounded=Math.round(center/5)*5;
    return {count:data.length,used:kept.length,time:irregular?null:time(rounded),minute:irregular?null:rounded,spread,
      confidence,level:confidence>=70?'high':confidence>=40?'medium':'low',irregular,profile};
  }
  function recommend(rows,target,vacation=false){
    const {count,time}=assess(rows,target,{free:vacation||undefined});
    return {count,time};
  }
  /** Übliche letzte Nutzung am Abend vor freien bzw. Arbeitstagen – ein Hinweis, keine Schlafmessung. */
  function evening(rows,free){
    const list=rows.filter(r=>r&&validDate(r.date)&&validEvening(r.evening)&&r.evening>=1080&&
      weekend(addDays(r.date,1))===free).map(r=>({v:r.evening,w:1}));
    return list.length<3?null:time(weightedMedian(list)%1440);
  }

  /* ---------- Übernehmen ---------- */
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
  /** Gespeicherte Einstellungen prüfen. Fehlendes und Ungültiges fällt auf sichere Vorgaben zurück:
   *  keine Automatik, und Montag bis Freitag gelten als feste Weckzeiten, bis der Nutzer sie freigibt. */
  function config(raw){
    const x=raw&&typeof raw==='object'?raw:{};
    const limit=(v,fallback,max)=>{
      const e=minute(v?.earliest),l=minute(v?.latest),s=Number(v?.shift);
      return e!==null&&l!==null&&e<=l&&Number.isInteger(s)&&s>=5&&s<=max?{earliest:v.earliest,latest:v.latest,shift:s}:fallback;
    };
    return {
      mode:['manual','adaptive','auto'].includes(x.mode)?x.mode:'',
      fixed:Array.isArray(x.fixed)&&x.fixed.length===7?x.fixed.map(v=>v?1:0):[1,1,1,1,1,0,0],
      relax:x.relax===true,
      state:Object.hasOwn(STATES,x.state)?x.state:'',
      work:limit(x.work,{earliest:'05:00',latest:'07:30',shift:15},60),
      free:limit(x.free,{earliest:'06:00',latest:'10:00',shift:90},180),
    };
  }
  /**
   * Entscheidung der Automatik für den nächsten regulären Termin. Jede Unsicherheit führt zu `time:null`:
   * Dann gilt der Wochenplan. `reason` nennt immer den Grund.
   */
  function decide({config:c,target,base,free,calendar,rec,now,lead=0,enabledDay,skip,pause,onceDate,holidays=[],blocked}){
    const no=reason=>({time:null,reason});
    if(!c||c.mode!=='auto')return no('mode');
    if(!validDate(target)||!enabledDay||!validMinute(base)||!Number.isFinite(now))return no('plan');
    if(skip===target||(pause&&pause>=target)||(onceDate&&onceDate>=day(new Date(now)))||holidays.includes(target))return no('manual');
    if(blocked===target)return no('blocked');
    if(calendar==='unknown')return no('calendar');
    if(c.fixed[index(target)]&&!(free&&c.relax))return no('fixed');
    if(!rec||rec.minute===null||rec.used<5||rec.level!=='high')return no(rec?.irregular?'irregular':'uncertain');
    const limits=free||weekend(target)?c.free:c.work,earliest=minute(limits.earliest),latest=minute(limits.latest);
    // Liegt die eigene Weckzeit außerhalb der Grenzen, gibt es keinen erlaubten Spielraum.
    if(base<earliest||base>latest)return no('limits');
    const value=Math.min(latest,base+limits.shift,Math.max(earliest,base-limits.shift,rec.minute));
    if(Math.abs(value-base)<5)return no('same');
    const light=m=>+new Date(target+'T'+time(m)+':00')-lead*MIN;
    if(light(value)-now<60*MIN||light(base)-now<60*MIN)return no('near');
    return {time:time(value),reason:free?'free':rec.profile,limited:value!==rec.minute};
  }

  /* ---------- Gesetzliche Feiertage (offline berechnet) ---------- */
  const STATES={BW:'Baden-Württemberg',BY:'Bayern',BE:'Berlin',BB:'Brandenburg',HB:'Bremen',HH:'Hamburg',HE:'Hessen',
    MV:'Mecklenburg-Vorpommern',NI:'Niedersachsen',NW:'Nordrhein-Westfalen',RP:'Rheinland-Pfalz',SL:'Saarland',
    SN:'Sachsen',ST:'Sachsen-Anhalt',SH:'Schleswig-Holstein',TH:'Thüringen'};
  /** Ostersonntag nach dem gregorianischen Kalender (Meeus/Jones/Butcher). */
  function easter(y){
    const a=y%19,b=Math.floor(y/100),c=y%100,d=Math.floor(b/4),e=b%4,f=Math.floor((b+8)/25),g=Math.floor((b-f+1)/3),
      h=(19*a+b-d-g+15)%30,i=Math.floor(c/4),k=c%4,l=(32+2*e+2*i-h-k)%7,m=Math.floor((a+11*h+22*l)/451),n=h+l-7*m+114;
    return y+'-'+String(Math.floor(n/31)).padStart(2,'0')+'-'+String(n%31+1).padStart(2,'0');
  }
  /** Landesweite Feiertage. Nur örtlich geltende (z. B. Fronleichnam in Teilen Sachsens) sind bewusst nicht dabei. */
  function holiday(date,state){
    if(!validDate(date)||!Object.hasOwn(STATES,state))return '';
    const y=date.slice(0,4),e=easter(+y),inAny=(...s)=>s.includes(state);
    const list={[y+'-01-01']:'Neujahr',[addDays(e,-2)]:'Karfreitag',[addDays(e,1)]:'Ostermontag',[y+'-05-01']:'Tag der Arbeit',
      [addDays(e,39)]:'Christi Himmelfahrt',[addDays(e,50)]:'Pfingstmontag',[y+'-10-03']:'Tag der Deutschen Einheit',
      [y+'-12-25']:'1. Weihnachtstag',[y+'-12-26']:'2. Weihnachtstag'};
    const add=(key,name)=>{list[key]??=name};
    if(inAny('BW','BY','ST'))add(y+'-01-06','Heilige Drei Könige');
    if(inAny('BE','MV'))add(y+'-03-08','Frauentag');
    if(inAny('BW','BY','HE','NW','RP','SL'))add(addDays(e,60),'Fronleichnam');
    if(inAny('SL'))add(y+'-08-15','Mariä Himmelfahrt');
    if(inAny('TH'))add(y+'-09-20','Weltkindertag');
    if(inAny('BB','HB','HH','MV','NI','SN','ST','SH','TH'))add(y+'-10-31','Reformationstag');
    if(inAny('BW','BY','NW','RP','SL'))add(y+'-11-01','Allerheiligen');
    if(inAny('SN')){let d=y+'-11-22';while(noon(d).getDay()!==3)d=addDays(d,-1);add(d,'Buß- und Bettag');}
    return list[date]||'';
  }

  /* ---------- Wecker-Gesundheit ---------- */
  /**
   * Voraussetzungen für zuverlässiges Wecken aus dem Android-Status.
   * bad = kann das Wecken verhindern, check = kann es beeinträchtigen, ok = in Ordnung, unknown = nicht prüfbar.
   */
  function health(s,armed){
    if(!s||!Object.keys(s).length)return {level:'unknown',open:1,items:[{id:'status',level:'unknown'}]};
    const items=[],put=(id,level,fix)=>items.push({id,level,...(level!=='ok'&&fix?{fix}:{})});
    put('registered',!armed?'check':s.ownPending===false?'bad':'ok');
    put('exact',s.exactAlarm===false?'bad':'ok','exact');
    put('sound',armed&&(s.silent||s.assetOK===false)?'check':'ok');
    put('volume',!Number.isFinite(s.alarmVolume)?'unknown':s.alarmVolume===0?'bad':s.alarmVolume<20||(s.appVolume>0&&s.appVolume<20)?'check':'ok','sound');
    put('dnd',s.dndNone?'bad':s.dnd?'check':'ok','dnd');
    put('background',s.backgroundRestricted?'bad':'ok','app');
    put('notifications',s.notifications===false||s.channelBlocked?'check':'ok','notifications');
    put('fullscreen',s.fullScreen===false?'check':'ok','fullscreen');
    put('battery',s.batteryFree===false?'check':'ok','battery');
    return {level:['bad','check','unknown'].find(l=>items.some(i=>i.level===l))||'ok',open:items.filter(i=>i.level!=='ok').length,items};
  }
  return {day,time,minute,addDays,summarize,merge,enrich,wakeOf,assess,recommend,evening,mayApply,config,decide,STATES,easter,holiday,health};
});
