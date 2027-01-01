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
  assert.match(bridge,/getNoBackupFilesDir/);
});
