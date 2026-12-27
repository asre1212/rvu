import test from 'node:test';
import assert from 'node:assert/strict';
import {calculate,sideCalculation,summarize,parseBackup,mergeData,RULE_VERSION,LEGACY_RULE_VERSION,SCHEMA_VERSION,validDate,formatRVU,scheduledProcedures,validateSchedule,analyzeActivity,paymentRows,validatePayment} from '../dist/engine.js';
const entry=(changes={})=>({id:'test-1',date:'2026-11-01',type:'colon',lower:[],upper:[],quantity:1,ruleVersion:RULE_VERSION,updatedAt:'2026-11-01T18:00:00Z',...changes});
const backup=entries=>({app:'rvu-daily',schemaVersion:SCHEMA_VERSION,entries,tombstones:{},schedules:[],scheduleTombstones:{},payments:[],notes:[]});
test('eight 2026 work values; therapeutic code includes diagnostic work',()=>{
  const lower=[31800,34700,44600,58900],upper=[20400,23300,33800,47500];
  for(const [i,tech] of [null,'forceps','snare','emr'].entries()){
    assert.equal(calculate(entry({lower:tech?[tech]:[]})).units,lower[i]);
    assert.equal(calculate(entry({type:'egd',upper:tech?[tech]:[]})).units,upper[i]);
  }
});
test('selecting biopsy and snare means separate lesions, full credit, no extra fields',()=>{
  for(const selected of [['forceps','snare'],['snare','forceps']]){
    assert.equal(calculate(entry({lower:selected})).units,79300);
    assert.equal(calculate(entry({type:'egd',upper:selected})).units,57100);
    assert.deepEqual(parseBackup(JSON.stringify(backup([entry({lower:selected})]))).entries[0],entry({lower:selected}));
  }
});
test('EMR with additional selected techniques counts full values for separate lesions',()=>{
  assert.equal(calculate(entry({lower:['emr','forceps']})).units,93600);
  assert.equal(calculate(entry({lower:['emr','snare']})).units,103500);
  assert.equal(calculate(entry({lower:['emr','snare','forceps']})).units,138200);
  assert.equal(calculate(entry({type:'egd',upper:['emr','forceps']})).units,70800);
  assert.equal(calculate(entry({type:'egd',upper:['emr','snare']})).units,81300);
  assert.equal(calculate(entry({type:'egd',upper:['emr','snare','forceps']})).units,104600);
});
test('same-lesion work is entered using only the final technique',()=>{
  assert.equal(calculate(entry({lower:['snare']})).units,44600);
  assert.equal(calculate(entry({lower:['emr']})).units,58900);
  assert.equal(calculate(entry({type:'egd',upper:['emr']})).units,47500);
});
test('combined scopes add in full even when upper value is higher',()=>{
  assert.equal(calculate(entry({type:'combo'})).units,52200);
  assert.equal(calculate(entry({type:'combo',lower:['forceps'],upper:['forceps']})).units,58000);
  assert.equal(calculate(entry({type:'combo',upper:['emr']})).units,79300);
  assert.equal(calculate(entry({type:'combo',lower:['forceps','snare'],upper:['forceps']})).units,102600);
  assert.equal(calculate(entry({type:'combo',lower:['emr','forceps','snare'],upper:['emr','forceps','snare']})).units,242800);
});
test('upper and lower technique selections remain independent',()=>{
  assert.equal(calculate(entry({type:'combo',lower:['snare'],upper:['forceps']})).units,67900);
  assert.equal(calculate(entry({type:'combo',lower:['forceps'],upper:['snare']})).units,68500);
});
test('repeated techniques count one code per scope, never one per lesion',()=>{
  assert.equal(sideCalculation('colon',['snare','snare']).units,44600);
  assert.equal(sideCalculation('egd',['forceps','forceps']).units,23300);
});
test('quantity counts encounters with exact precision',()=>{
  const e=entry({type:'combo',lower:['forceps'],upper:['forceps'],quantity:3});
  assert.equal(calculate(e).totalUnits,174000);assert.equal(formatRVU(calculate(e).totalUnits),'17.40');
  assert.equal(summarize([e,entry({id:'other',lower:['snare']})]).units,218600);assert.equal(summarize([e]).cases,3);
});
test('averages use only distinct dates with entries and exclude emptied dates',()=>{
  const entries=[entry({quantity:3}),entry({id:'second',date:'2026-11-28'}),entry({id:'third',date:'2026-12-01',type:'egd'})];
  const nov=summarize(entries,'2026-11');assert.equal(nov.days,2);assert.equal(nov.cases,4);assert.equal(nov.averageUnits,63600);
  assert.equal(summarize(entries).days,3);assert.equal(summarize(entries,'2027-01').averageUnits,0);
  assert.equal(summarize(entries.filter(e=>e.date!=='2026-11-28'),'2026-11').days,1);
});
test('legacy backups recalculate all techniques without losing records',()=>{
  const old=[entry({ruleVersion:LEGACY_RULE_VERSION,type:'combo',lower:['forceps'],upper:['forceps']}),entry({id:'multi',ruleVersion:LEGACY_RULE_VERSION,lower:['forceps','snare'],quantity:2})];
  const source={...backup(old),schemaVersion:1,tombstones:{deleted:'2026-11-01T19:00:00Z'}};
  const snapshot=JSON.stringify(source),migrated=parseBackup(snapshot);assert.equal(JSON.stringify(source),snapshot);assert.equal(migrated.schemaVersion,SCHEMA_VERSION);assert.deepEqual(migrated.tombstones,source.tombstones);
  for(let i=0;i<old.length;i++)for(const k of ['id','date','type','lower','upper','quantity','updatedAt'])assert.deepEqual(migrated.entries[i][k],old[i][k]);
  assert.equal(calculate(migrated.entries[0]).units,58000);assert.equal(calculate(migrated.entries[1]).units,79300);
  assert.equal(summarize(migrated.entries).units,216600);assert.deepEqual(parseBackup(JSON.stringify(migrated)),migrated);
});
test('newer edits win over older backup imports',()=>{
  const legacy=parseBackup(JSON.stringify({app:'rvu-daily',schemaVersion:1,entries:[entry({ruleVersion:LEGACY_RULE_VERSION,lower:['forceps','snare']})]}));
  const revised=entry({lower:['snare'],updatedAt:'2026-11-02T18:00:00Z'});
  const merged=mergeData(backup([revised]),legacy);assert.equal(merged.entries.length,1);assert.equal(calculate(merged.entries[0]).units,44600);
});
test('JSON round trip, duplicate import, edits, tombstones and undo',()=>{
  const current=backup([entry()]);assert.deepEqual(parseBackup(JSON.stringify(current)),current);assert.equal(mergeData(current,current).entries.length,1);
  const revised=entry({quantity:2,updatedAt:'2026-11-02T18:00:00Z'});assert.equal(mergeData(current,backup([revised])).entries[0].quantity,2);
  const deleted={...backup([]),tombstones:{'test-1':'2026-11-03T18:00:00Z'}};assert.equal(mergeData(deleted,backup([revised])).entries.length,0);
  assert.equal(mergeData(deleted,backup([entry({updatedAt:'2026-11-04T18:00:00Z'})])).entries.length,1);
});
test('malformed backups rejected atomically',()=>{
  for(const patch of [{quantity:0},{quantity:1.5},{quantity:101},{date:'2026-02-30'},{lower:['unknown']},{lower:['forceps','forceps']},{type:'colon',upper:['forceps']},{ruleVersion:'unknown'}])assert.throws(()=>parseBackup(JSON.stringify(backup([entry(patch)]))));
  assert.throws(()=>parseBackup(JSON.stringify(backup([entry(),entry()]))));assert.throws(()=>parseBackup('bad json'));
  assert.equal(validDate('2026-02-29'),false);assert.equal(validDate('2028-02-29'),true);
});

const schedule=(changes={})=>({location:'NOG',date:'2026-11-01',patients:4,doubles:2,updatedAt:'2026-11-01T18:00:00Z',...changes});
test('four scheduled patients with two doubles are six scheduled procedures',()=>{
  assert.equal(scheduledProcedures(4,2),6);
  assert.equal(scheduledProcedures(4,0),4);
  assert.equal(scheduledProcedures(4,4),8);
  assert.equal(scheduledProcedures(0,0),0);
  for(const [p,d] of [[4,5],[-1,0],[4,-1],[2.5,1],[4,1.5],[NaN,0],[1001,1]])assert.throws(()=>scheduledProcedures(p,d));
});
test('completed scopes include both halves of doubles and ignore technique counts',()=>{
  const entries=[entry({quantity:2,lower:['forceps','snare','emr']}),entry({id:'double',type:'combo',quantity:2,lower:['forceps'],upper:['forceps']})];
  const a=analyzeActivity(entries,[schedule()]);
  assert.equal(a.days,1);assert.equal(a.scheduleDays,1);
  assert.deepEqual(a.totals,{cases:4,completedProcedures:6,colon:4,egd:2,doubles:2,scheduledPatients:4,scheduledDoubles:2,scheduledProcedures:6});
  assert.equal(a.averages.completedProcedures,6);assert.equal(a.rows[0].units,summarize(entries).units);
});
test('running averages use tracked dates, exclude future days and distinguish missing schedules from zero',()=>{
  const entries=[entry({quantity:2}),entry({id:'d',type:'combo',quantity:2}),entry({id:'past',date:'2026-10-31',type:'egd'}),entry({id:'future',date:'2026-11-03',quantity:20})];
  const schedules=[schedule(),schedule({date:'2026-11-02',patients:3,doubles:1}),schedule({date:'2026-11-03',patients:30,doubles:10})];
  const a=analyzeActivity(entries,schedules,{month:'2026-11',through:'2026-11-02'});
  assert.equal(a.days,2);assert.equal(a.scheduleDays,2);
  assert.equal(a.averages.scheduledProcedures,5);assert.equal(a.averages.scheduledDoubles,1.5);
  assert.equal(a.averages.completedProcedures,3);assert.equal(a.averages.colon,2);assert.equal(a.averages.egd,1);assert.equal(a.averages.doubles,1);
  assert.equal(a.rows[0].completedProcedures,0);
  const all=analyzeActivity(entries,schedules,{through:'2026-11-02'});
  assert.equal(all.days,3);assert.equal(all.scheduleDays,2);assert.equal(all.averages.scheduledProcedures,5);
  assert.equal(all.averages.completedProcedures,7/3);assert.equal(all.rows[2].scheduledProcedures,null);
  assert.equal(analyzeActivity(entries,schedules).days,4);
  assert.equal(analyzeActivity([],[]).averages.completedProcedures,null);
  assert.equal(analyzeActivity([],[schedule({patients:0,doubles:0})]).averages.scheduledProcedures,0);
});
test('schema 1 and 2 migrate without changing entries or inventing schedule counts',()=>{
  for(const version of [1,2]){
    const original={app:'rvu-daily',schemaVersion:version,entries:[entry()],tombstones:{}};
    const migrated=parseBackup(JSON.stringify(original));
    assert.deepEqual(migrated.entries,original.entries);assert.deepEqual(migrated.schedules,[]);
    const current={...backup([entry()]),schedules:[schedule()]};
    assert.deepEqual(mergeData(current,migrated).schedules,current.schedules);
    assert.equal(analyzeActivity(migrated.entries,migrated.schedules).averages.scheduledProcedures,null);
  }
});
test('schedule backup round trip, newest edit, clear and undo survive imports',()=>{
  const current={...backup([entry()]),schedules:[schedule()]};
  assert.deepEqual(parseBackup(JSON.stringify(current)),current);
  assert.deepEqual(mergeData(current,current).schedules,current.schedules);
  const newer=schedule({patients:8,updatedAt:'2026-11-02T18:00:00Z'});
  const changed=mergeData(current,{...backup([]),schedules:[newer]});
  assert.equal(changed.schedules.length,1);assert.equal(changed.schedules[0].patients,8);
  assert.equal(mergeData(changed,current).schedules[0].patients,8);
  const cleared={...backup([]),scheduleTombstones:{'2026-11-01':'2026-11-03T18:00:00Z'}};
  const merged=mergeData(cleared,current);assert.equal(merged.schedules.length,0);assert.equal(merged.entries.length,1);
  assert.equal(mergeData(current,cleared).schedules.length,0);
  const restored={...backup([]),schedules:[schedule({updatedAt:'2026-11-04T18:00:00Z'})]};
  assert.equal(mergeData(merged,restored).schedules.length,1);
});
test('invalid schedules and deletion dates reject the entire backup',()=>{
  for(const patch of [{date:'2026-02-30'},{patients:2,doubles:3},{patients:'4'},{updatedAt:'bad'}]){
    assert.throws(()=>validateSchedule(schedule(patch)));
    assert.throws(()=>parseBackup(JSON.stringify({...backup([entry()]),schedules:[schedule(patch)]})));
  }
  assert.throws(()=>parseBackup(JSON.stringify({...backup([]),schedules:[schedule(),schedule()]})));
  assert.throws(()=>parseBackup(JSON.stringify({...backup([]),scheduleTombstones:{bad:'2026-11-01T18:00:00Z'}})));
  assert.throws(()=>parseBackup(JSON.stringify({...backup([]),schedules:null})));
});

test('payment dates deduplicate logs, schedules and manual dates without changing activity',()=>{
  const d=backup([entry(),entry({id:'two',type:'combo',quantity:2})]);
  d.schedules=[{date:'2026-11-01',patients:4,doubles:2,updatedAt:'2026-11-01T18:00:00Z'},{date:'2026-11-02',patients:0,doubles:0,updatedAt:'2026-11-01T18:00:00Z'}];
  d.payments=[{date:'2025-01-01',manual:true,paidAt:null,updatedAt:'2026-11-01T18:00:00Z'},{date:'2027-01-01',manual:true,paidAt:null,updatedAt:'2026-11-01T18:00:00Z'}];
  assert.deepEqual(paymentRows(d).map(p=>p.date),['2025-01-01','2026-11-01','2026-11-02','2027-01-01']);
  assert.equal(analyzeActivity(d.entries,d.schedules).days,2);
});
test('paid rows archive exactly 30 elapsed days after checking, unpaid rows never expire',()=>{
  const d=backup([entry()]),paidAt='2026-11-03T12:00:00Z',start=Date.parse(paidAt);
  d.payments=[{date:'2026-11-01',manual:false,paidAt,updatedAt:paidAt}];
  assert.equal(paymentRows(d,start+30*86400000-1)[0].archived,false);
  assert.equal(paymentRows(d,start+30*86400000)[0].archived,true);
  assert.equal(paymentRows(parseBackup(JSON.stringify(d)),start+90*86400000)[0].archived,true);
  d.payments[0].paidAt=null;assert.equal(paymentRows(d,start+365*86400000)[0].archived,false);
});
test('payment backup merge preserves newer unchecks and manual removal and accepts old schemas',()=>{
  const d=backup([entry()]);d.payments=[{date:'2026-10-01',manual:true,paidAt:'2026-11-01T12:00:00Z',updatedAt:'2026-11-01T12:00:00Z'}];
  assert.deepEqual(parseBackup(JSON.stringify(d)),d);
  const removed={...d,payments:[{...d.payments[0],manual:false,paidAt:null,updatedAt:'2026-11-03T12:00:00Z'}]};
  assert.deepEqual(mergeData(removed,d).payments,removed.payments);
  assert.equal(paymentRows(mergeData(d,removed)).length,1);
  const restored={...d,payments:[{...d.payments[0],paidAt:null,updatedAt:'2026-11-04T12:00:00Z'}]};
  assert.equal(paymentRows(mergeData(removed,restored)).length,2);
  for(const schemaVersion of [1,2,3]){
    const old=parseBackup(JSON.stringify({...d,schemaVersion}));
    assert.deepEqual(old.payments,[]);assert.deepEqual(mergeData(d,old).payments,d.payments);
  }
});
test('invalid payment records and duplicate payment dates fail import atomically',()=>{
  const p={date:'2026-11-01',manual:true,paidAt:null,updatedAt:'2026-11-03T12:00:00Z'};
  for(const bad of [{...p,date:'2026-02-30'},{...p,manual:1},{...p,paidAt:'bad'},{...p,updatedAt:null}])assert.throws(()=>validatePayment(bad));
  assert.throws(()=>parseBackup(JSON.stringify({...backup([]),payments:[p,p]})));
  assert.throws(()=>parseBackup(JSON.stringify({...backup([]),payments:null})));
});

test('location migration preserves each record and repeated imports respect later choices',()=>{
  const schedules=['2025-12-31','2026-01-01','2026-12-31','2027-01-01'].map((date,i)=>
    ({date,patients:i,doubles:0,updatedAt:'2026-01-01T12:00:00Z'}));
  for(const schemaVersion of [3,4,5]){
    const source={...backup([entry()]),schemaVersion,schedules,scheduleTombstones:{'2026-03-01':'2026-03-02T12:00:00Z'}};
    const expected={...source,schemaVersion:SCHEMA_VERSION,schedules:schedules.map((s,i)=>i===1||i===2?{...s,location:'NOG'}:s)};
    const migrated=parseBackup(JSON.stringify(source));
    assert.deepEqual(migrated,expected);
    assert.deepEqual(parseBackup(JSON.stringify(migrated)),expected);
    const edited=structuredClone(migrated);
    for(const i of [1,3]) Object.assign(edited.schedules[i],{location:'Sheffield',updatedAt:'2027-01-01T12:00:00Z'});
    const restored=parseBackup(JSON.stringify(edited));
    assert.deepEqual(restored,edited);
    assert.deepEqual(mergeData(restored,migrated).schedules,edited.schedules);
  }
  for(const location of ['Other','',null,42]) assert.throws(()=>validateSchedule(schedule({location})),/location/);
});
