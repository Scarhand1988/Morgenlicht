const test=require('node:test');
const assert=require('node:assert/strict');
const M=require('../sunrise/intelligence');
const ts=(date,time)=>+new Date(date+'T'+time+':00');
const evt=(date,time,kind)=>({t:ts(date,time),kind});
test('only sustained unlocks from complete observed days count; short glance ignored',()=>{
  const d='2026-12-28';
  const events=[evt(d,'05:00','lock'),evt(d,'05:15','unlock'),evt(d,'05:16','lock'),
    evt(d,'06:30','unlock'),evt(d,'06:35','lock'),evt(d,'20:00','unlock'),evt(d,'20:10','lock')];
  assert.deepEqual(M.summarize(events,ts(d,'00:00'),ts('2026-12-29','00:00')),
    [{date:d,wake:390,evening:1210,active:15}]);
  assert.deepEqual(M.summarize(events,ts(d,'01:00'),ts('2026-12-29','00:00')),[]);
});
test('unclosed or overlapping signals do not manufacture activity',()=>{
  const d='2026-12-28';
  assert.deepEqual(M.summarize([evt(d,'06:00','unlock'),evt(d,'06:01','unlock')],ts(d,'00:00'),ts('2026-12-29','00:00')),[]);
});
const sample=(date,wake)=>({date,wake,evening:null,active:10});
test('workday median and free-day minimum, vacation uses weekend habit',()=>{
  const history=[sample('2026-12-21',360),sample('2026-12-22',375),sample('2026-12-23',650),
    sample('2026-12-19',450),sample('2026-12-20',460),sample('2026-12-26',455)];
  assert.deepEqual(M.recommend(history,'2027-01-04'),{count:3,time:'06:15'});
  assert.deepEqual(M.recommend(history,'2027-01-04',true),{count:3,time:'07:35'});
  assert.deepEqual(M.recommend(history.slice(0,2),'2027-01-04'),{count:2,time:null});
});
test('history bounded to 28 days, repeated date replaces rather than adds, rejects invalid sample',()=>{
  assert.deepEqual(M.merge([sample('2026-11-01',360),sample('2026-12-30',360)],
    [sample('2026-12-30',380),sample('2026-12-31',1500)],'2027-01-01'),[sample('2026-12-30',380)]);
});
test('manual exception, off days, other planned alarm and near-term dawn protected',()=>{
  const x={target:'2027-01-02',proposed:'07:30',now:ts('2027-01-01','22:00'),plannedEnd:ts('2027-01-02','06:30'),plannedStart:ts('2027-01-02','06:00'),enabledDay:true,confirmed:true,expectedEnd:ts('2027-01-02','06:30'),expectedStart:ts('2027-01-02','06:00'),lead:30};
  assert.equal(M.mayApply(x),true);
  for(const override of [{skip:x.target},{pause:x.target},{onceDate:x.target},{holidays:[x.target]},{enabledDay:false},{confirmed:false},{skip:'2027-01-04'},{onceDate:'2027-01-04'},{expectedEnd:x.plannedEnd+60000},{expectedStart:x.plannedStart+60000},{plannedEnd:0},{plannedStart:0},{plannedEnd:ts('2027-01-01','23:30')},{now:ts('2027-01-02','05:15')}])
    assert.equal(M.mayApply({...x,...override}),false);
});

test('duplicates, future dates, invalid dates and impossible wake times do not increase confidence',()=>{
  const d=sample('2026-12-28',390);
  assert.deepEqual(M.recommend([d,d,d,sample('2027-01-05',390),sample('2026-12-32',390),sample('2026-12-29',60)],'2027-01-04'),{count:1,time:null});
});
test('proposed sunrise must remain outside the protection window',()=>{
  const now=ts('2027-01-01','23:30'),target='2027-01-02',end=ts(target,'06:30'),start=ts(target,'06:00');
  const x={target,proposed:'00:45',now,plannedEnd:end,plannedStart:start,expectedEnd:end,expectedStart:start,enabledDay:true,confirmed:true,lead:30};
  assert.equal(M.mayApply(x),false);
  assert.equal(M.mayApply({...x,proposed:'01:00'}),true);
  assert.equal(M.mayApply({...x,proposed:'25:00'}),false);
});
test('learning does not modify native plan: integration waits for explicit confirmation and checks permissions',()=>{
  const fs=require('node:fs');
  const ui=fs.readFileSync('sunrise/index.html','utf8');
  const bridge=fs.readFileSync('android/app/src/main/java/de/scarhand/morgenlicht/IntelligenceBridge.java','utf8');
  assert.match(ui,/intelConfirm.*onclick[\s\S]*fresh\.usage[\s\S]*s\.onceDate=tomorrowDate/);
  const collect=ui.slice(ui.indexOf('function collectIntelligenceWhenIdle'),ui.indexOf('function extraControls'));
  assert.doesNotMatch(collect,/host\.sync|host\.arm|\.onceDate\s*=/);
  assert.match(bridge,/if\(since>0 && !allowed\)\{[\s\S]*?data\.remove\("history"\)/);
  // Der Speicherort steht seit 1.0.36 in einer eigenen Klasse. Die Brücke darf keinen zweiten haben.
  const store=fs.readFileSync('android/app/src/main/java/de/scarhand/morgenlicht/IntelligenceStore.java','utf8');
  assert.match(store,/new File\(context\.getNoBackupFilesDir\(\)/);
  assert.match(bridge,/IntelligenceStore\.write/);
  assert.doesNotMatch(bridge,/new File\(|getSharedPreferences|getFilesDir/);
});

/* ---------- Lernen 2.0 ---------- */
const P=require('../sunrise/plan');
const Z=require('../morgenlicht-zeit');
// 2027-01-04 ist ein Montag
const back=(target,n)=>M.addDays(target,-n);
const workdays=(target,wakes)=>{
  const rows=[];
  for(let n=1;rows.length<wakes.length;n++){const d=back(target,n);if(![0,6].includes(new Date(d+'T12:00:00').getDay()))rows.push(sample(d,wakes[rows.length]));}
  return rows;
};
test('last activity after midnight belongs to the evening before, a glance at night does not',()=>{
  const d='2026-12-28',n='2026-12-29';
  const night=[evt(d,'22:00','unlock'),evt(d,'23:30','lock'),evt(n,'00:10','unlock'),evt(n,'00:40','lock'),
    evt(n,'03:00','unlock'),evt(n,'03:10','lock')];
  assert.equal(M.summarize(night,ts(d,'00:00'),ts('2026-12-30','00:00')).find(r=>r.date===d).evening,1440+40);
});
test('a two-minute look at the phone is not getting up; activity after it is',()=>{
  const d='2026-12-28';
  const wake=events=>M.summarize(events,ts(d,'00:00'),ts('2026-12-29','00:00'))[0].wake;
  assert.equal(wake([evt(d,'05:00','unlock'),evt(d,'05:02','lock'),evt(d,'07:00','unlock'),evt(d,'07:20','lock')]),420);
  assert.equal(wake([evt(d,'05:00','unlock'),evt(d,'05:02','lock'),evt(d,'05:20','unlock'),evt(d,'05:30','lock')]),300);
});
test('outliers are dropped and recent days weigh more',()=>{
  const t='2027-01-04';
  const r=M.assess(workdays(t,[390,392,388,391,600,389,390]),t);
  assert.deepEqual([r.count,r.used,r.time],[7,6,'06:30']);
  // Neue Gewohnheit: die letzten fünf Tage zählen mehr als sieben ältere
  assert.equal(M.assess(workdays(t,[420,420,420,420,420,390,390,390,390,390,390,390]),t).time,'07:00');
});
test('confidence grows with consistent days; irregular rhythm gives no time',()=>{
  const t='2027-01-04';
  const few=M.assess(workdays(t,[390,395,390]),t),many=M.assess(workdays(t,[390,395,390,392,388,390,391,390]),t);
  assert.ok(few.confidence<many.confidence);
  assert.equal(few.level==='high',false);
  assert.equal(many.level,'high');
  const wild=M.assess(workdays(t,[300,500,360,620,420,280,560,690]),t);
  assert.deepEqual([wild.irregular,wild.time,wild.confidence],[true,null,0]);
});
test('a weekday with its own clear rhythm is learned separately',()=>{
  const rows=[];
  for(let n=1;n<=28;n++){
    const d=back('2027-01-08',n),w=new Date(d+'T12:00:00').getDay();
    if(w>0&&w<6)rows.push(sample(d,w===5?450:390));
  }
  const friday=M.assess(rows,'2027-01-08'),thursday=M.assess(rows,'2027-01-07');
  assert.deepEqual([friday.time,friday.profile],['07:30','weekday']);
  assert.equal(thursday.time,'06:30');
});
test('alarm log: manual times teach nothing, a shifted alarm cannot confirm itself, an old schedule does not count',()=>{
  const row=(x)=>({date:'2026-12-28',wake:null,evening:null,active:0,alarm:420,off:425,snoozes:0,kind:'plan',base:420,...x});
  assert.equal(M.wakeOf(row({}),420),425);
  assert.equal(M.wakeOf(row({kind:'manual'}),420),null);
  assert.equal(M.wakeOf(row({}),390),null);
  assert.equal(M.wakeOf(row({kind:'auto',base:390,off:440}),390),420);
  assert.equal(M.wakeOf(row({wake:380}),420),380);
  assert.equal(M.wakeOf(row({off:600}),420),null);
});
test('enrich marks free days and ignores broken alarm rows',()=>{
  const rows=M.enrich([sample('2026-12-28',390)],[{date:'2026-12-28',alarm:390,off:392,snoozes:1,kind:'plan',base:390},
    {date:'kaputt',alarm:1,off:2,kind:'plan'},{date:'2026-12-29',alarm:9999,off:1,kind:'plan'}],['2026-12-28']);
  assert.equal(rows.length,1);
  assert.deepEqual([rows[0].free,rows[0].snoozes],[true,1]);
});

/* ---------- Automatik ---------- */
const automatic={...M.config({}),mode:'auto',fixed:[0,0,0,0,0,0,0]};
const sure={minute:405,used:8,level:'high',profile:'work'};
const wish={config:automatic,target:'2027-01-05',base:390,free:false,calendar:'none',rec:sure,now:ts('2027-01-04','20:00'),lead:20,enabledDay:true};
test('safe defaults: no automatic mode, Monday to Friday fixed; invalid settings fall back',()=>{
  assert.deepEqual([M.config().mode,M.config().fixed,M.config().relax],['',[1,1,1,1,1,0,0],false]);
  const broken=M.config({mode:'turbo',work:{earliest:'09:00',latest:'06:00',shift:5},free:{earliest:'06:00',latest:'10:00',shift:999},state:'__proto__'});
  assert.deepEqual([broken.mode,broken.work,broken.free.shift,broken.state],['',M.config().work,90,'']);
});
test('automatic shifts only within limits and names the reason',()=>{
  assert.deepEqual(M.decide(wish),{time:'06:45',reason:'work',limited:false});
  assert.deepEqual(M.decide({...wish,rec:{...sure,minute:480}}),{time:'06:45',reason:'work',limited:true});
  assert.equal(M.decide({...wish,rec:{...sure,minute:200}}).time,'06:15');
  assert.deepEqual(M.decide({...wish,free:true,rec:{...sure,minute:520}}),{time:'08:00',reason:'free',limited:true});
});
test('every uncertainty keeps the weekly schedule',()=>{
  const cases={mode:{config:{...automatic,mode:'adaptive'}},plan:{enabledDay:false},blocked:{blocked:wish.target},calendar:{calendar:'unknown'},
    fixed:{config:{...automatic,fixed:[1,1,1,1,1,0,0]}},uncertain:{rec:{...sure,used:4}},irregular:{rec:{minute:null,irregular:true}},
    limits:{base:300-60},same:{rec:{...sure,minute:392}},near:{now:ts('2027-01-05','05:20')}};
  for(const [reason,x] of Object.entries(cases))assert.deepEqual([reason,M.decide({...wish,...x})],[reason,{time:null,reason}]);
  for(const x of [{skip:wish.target},{pause:wish.target},{onceDate:wish.target},{onceDate:'2027-01-09'},{holidays:[wish.target]}])
    assert.equal(M.decide({...wish,...x}).reason,'manual');
  assert.equal(M.decide({...wish,rec:{...sure,level:'medium'}}).reason,'uncertain');
});
test('fixed days move only on own free days and only after explicit permission',()=>{
  const fixed={...automatic,fixed:[1,1,1,1,1,0,0]};
  assert.equal(M.decide({...wish,free:true,config:fixed}).reason,'fixed');
  assert.equal(M.decide({...wish,free:true,config:{...fixed,relax:true}}).time,'06:45');
  assert.equal(M.decide({...wish,free:false,config:{...fixed,relax:true}}).reason,'fixed');
});

/* ---------- Anpassung im Wochenplan ---------- */
const plan=(auto,more={})=>({s:{skip:'',pause:'',onceDate:'',onceTime:'',holidays:[],auto,...more},days:[1,1,1,1,1,0,0],times:Array(7).fill('06:30')});
const shift={date:'2027-01-05',time:'07:30',base:'06:30',calendar:true,reason:'vacation'};
const wakeAt=(data,now,reverted)=>{
  const r=P.rules(data,reverted,new Date(now));
  const d=new Date(Z.nextWake('06:30',[1,2,3,4,5],now,{1:data.times[0],2:data.times[1],3:data.times[2],4:data.times[3],5:data.times[4]},r));
  return M.day(d)+' '+d.toTimeString().slice(0,5);
};
test('an adjustment applies to its day only and is gone when Android took it back',()=>{
  const now=ts('2027-01-04','20:00');
  assert.equal(wakeAt(plan(shift),now),'2027-01-05 07:30');
  assert.equal(wakeAt(plan(shift),ts('2027-01-05','07:31')),'2027-01-06 06:30');
  assert.equal(wakeAt(plan(shift),now,'2027-01-05'),'2027-01-05 06:30');
  assert.equal(wakeAt(plan(null),now),'2027-01-05 06:30');
  assert.equal('auto' in P.rules(plan(null)),false);
});
test('own exceptions beat the adjustment for the same day',()=>{
  const now=ts('2027-01-04','20:00');
  assert.equal(wakeAt(plan(shift,{onceDate:'2027-01-05',onceTime:'05:00'}),now),'2027-01-05 05:00');
  assert.equal(wakeAt(plan(shift,{skip:'2027-01-05'}),now),'2027-01-06 06:30');
  assert.equal(wakeAt(plan(shift,{pause:'2027-01-05'}),now),'2027-01-06 06:30');
  assert.equal(wakeAt(plan(shift,{holidays:['2027-01-05']}),now),'2027-01-06 06:30');
});
test('no lost alarm: an exception for tomorrow set after the old time keeps the shifted alarm of today',()=>{
  const now=ts('2027-01-05','07:00');
  assert.equal(wakeAt(plan(shift,{onceDate:'2027-01-06',onceTime:'05:00'}),now),'2027-01-05 07:30');
  assert.equal(wakeAt(plan(shift,{skip:'2027-01-06'}),now),'2027-01-05 07:30');
  assert.equal(wakeAt(plan(shift,{onceDate:'2027-01-06',onceTime:'05:00'}),ts('2027-01-05','07:31')),'2027-01-06 05:00');
});
test('no second alarm: after an earlier automatic alarm the old time stays silent',()=>{
  const early={...shift,time:'06:00',calendar:false};
  assert.equal(wakeAt(plan(early),ts('2027-01-05','06:10')),'2027-01-06 06:30');
  assert.equal(wakeAt(plan(early,{onceDate:'2027-01-06',onceTime:'05:00'}),ts('2027-01-05','06:10')),'2027-01-06 05:00');
});
test('a changed weekly schedule replaces the adjustment, but never drops the alarm of today',()=>{
  const changed=time=>({...plan(shift),times:Array(7).fill(time)});
  assert.equal(wakeAt(changed('06:00'),ts('2027-01-04','20:00')),'2027-01-05 06:00');
  assert.equal(wakeAt(changed('08:00'),ts('2027-01-05','07:00')),'2027-01-05 08:00');
  assert.equal(wakeAt(changed('06:00'),ts('2027-01-05','07:00')),'2027-01-05 07:30');
});
test('adjustment survives both clock changes at the right wall time',()=>{
  for(const date of ['2027-03-28','2027-10-31']){
    const data={...plan({date,time:'08:15',base:'06:30'}),days:Array(7).fill(1)};
    const d=new Date(Z.nextWake('06:30',[0,1,2,3,4,5,6],ts(back(date,1),'22:00'),{},P.rules(data,'',new Date(ts(back(date,1),'22:00')))));
    assert.equal(M.day(d)+' '+d.toTimeString().slice(0,5),date+' 08:15');
  }
});
test('page and Android use the same rule order for the adjustment',()=>{
  const fs=require('node:fs');
  const java=fs.readFileSync('android/app/src/main/java/de/scarhand/morgenlicht/AlarmScheduler.java','utf8');
  assert.match(java,/auto != null && key\.equals\(auto\.optString\("date"\)\)/);
  assert.match(java,/once \? rules\.optString\("onceTime"\) : parseTime\(shifted\) != null \? shifted : value/);
  const ui=fs.readFileSync('sunrise/index.html','utf8');
  // Eine Anpassung, die heute schon läuft, entfernt keine Ausnahme
  for(const name of ['quickSkip','exception']){
    const body=ui.slice(ui.indexOf('function '+name+'('),ui.indexOf('function '+name+'(')+500);
    assert.match(body,/dropFutureAuto\(\)/);
    assert.doesNotMatch(body,/s\.auto\s*=\s*null/);
  }
});

/* ---------- Feiertage und Gesundheit ---------- */
test('public holidays: movable dates, state differences, nothing without a state',()=>{
  assert.deepEqual([2024,2025,2026,2027,2038].map(M.easter),['2024-03-31','2025-04-20','2026-04-05','2027-03-28','2038-04-25']);
  assert.equal(M.holiday('2027-03-26','BE'),'Karfreitag');
  assert.equal(M.holiday('2027-05-27','BY'),'Fronleichnam');
  assert.equal(M.holiday('2027-05-27','BE'),'');
  assert.equal(M.holiday('2027-11-17','SN'),'Buß- und Bettag');
  assert.equal(M.holiday('2027-10-31','HH'),'Reformationstag');
  assert.equal(M.holiday('2027-12-25',''),'');
  assert.equal(M.holiday('2027-12-24','BY'),'');
});
test('alarm health: blocking problems are bad, risks are checks, missing status is unknown',()=>{
  const fine={ownPending:true,exactAlarm:true,alarmVolume:60,appVolume:80,assetOK:true,notifications:true,fullScreen:true,batteryFree:true};
  assert.deepEqual([M.health(fine,true).level,M.health(fine,true).open],['ok',0]);
  for(const x of [{exactAlarm:false},{ownPending:false},{alarmVolume:0},{dndNone:true},{backgroundRestricted:true}])
    assert.equal(M.health({...fine,...x},true).level,'bad');
  for(const x of [{batteryFree:false},{fullScreen:false},{notifications:false},{dnd:true},{alarmVolume:10}])
    assert.equal(M.health({...fine,...x},true).level,'check');
  assert.equal(M.health({},true).level,'unknown');
  assert.equal(M.health(fine,false).items[0].level,'check');
});
test('calendar access stays read-only and no usage content leaves the bridge',()=>{
  const fs=require('node:fs'),dir='android/app/src/main/java/de/scarhand/morgenlicht/';
  const all=fs.readdirSync(dir).map(f=>fs.readFileSync(dir+f,'utf8')).join('\n');
  assert.doesNotMatch(all,/WRITE_CALENDAR|getContentResolver\(\)\.(insert|update|delete)\([^)]*Calendar/);
  assert.doesNotMatch(fs.readFileSync('android/app/src/main/AndroidManifest.xml','utf8'),/WRITE_CALENDAR/);
  assert.doesNotMatch(fs.readFileSync(dir+'IntelligenceBridge.java','utf8'),/event\.get(PackageName|ClassName)|Log\./);
});
