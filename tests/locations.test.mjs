import test from 'node:test';
import assert from 'node:assert/strict';
import {analyzeLocations,parseBackup,mergeData,RULE_VERSION,calculate,calculateCMSStyle} from '../dist/engine.js';
import {annualSalary} from '../dist/salary.js';

const updatedAt='2026-01-01T12:00:00Z';
const dates=['2025-12-31','2026-01-01','2026-01-02','2026-01-03','2026-01-04','2026-01-05','2026-02-01'];
const entries=[0,1,1,2,3,5,6].map((index,i)=>({
  date:dates[index],id:'case-'+i,quantity:i+1,updatedAt,ruleVersion:RULE_VERSION,
  type:i%2?'combo':'colon',lower:['snare','forceps'],upper:[]
}));
const schedules=[0,1,2,4,5,6].map(i=>({
  date:dates[i],patients:i*2,doubles:i,updatedAt,...([2,4,5].includes(i)?{location:'Sheffield'}:{})
}));
const source={app:'rvu-daily',schemaVersion:5,entries,schedules,tombstones:{},scheduleTombstones:{},payments:[],notes:[]};
const data=parseBackup(JSON.stringify(source));
test('each case and schedule reconciles twice across migration, import, month and cutoff',()=>{
  const expected={...source,schemaVersion:6,schedules:schedules.map((s,i)=>[1,5].includes(i)?{...s,location:'NOG'}:s)};
  for(const copy of [data,JSON.parse(JSON.stringify(mergeData(data,parseBackup(JSON.stringify(data)))))]){
    assert.deepEqual(copy,expected);
    for(const [month,through,sets] of [
      ['2026-01',dates[4],[[1,3],[2,4],[1,2,3,4]]],
      ['',dates[6],[[1,3,6],[2,4,5],[0,1,2,3,4,5,6]]],
      ['2026-02',dates[6],[[6],[],[6]]],
      ['2026-03',dates[6],[[],[],[]]]
    ]){
      const groups=analyzeLocations(copy,{month,through});
      assert.deepEqual(groups.map(g=>g.name),['NOG','Sheffield','Combined']);
      groups.forEach(({summary,adjusted,activity},i)=>{
        const selected=sets[i].map(k=>dates[k]);
        const cases=entries.filter(e=>selected.includes(e.date));
        const days=new Set(cases.map(e=>e.date)).size;
        assert.deepEqual(activity.rows.map(r=>r.date),selected.slice().reverse());
        assert.equal(activity.scheduleDays,schedules.filter(s=>selected.includes(s.date)).length);
        assert.equal(summary.rows.length,days);
        for(const row of activity.rows){
          const matching=cases.filter(e=>e.date===row.date);
          const sched=schedules.find(s=>s.date===row.date);
          assert.equal(row.location,i===2?(row.date===dates[0]?undefined:sched?.location??'NOG'):groups[i].name);
          assert.equal(row.scheduledPatients,sched?.patients??null);
          assert.equal(row.scheduledDoubles,sched?.doubles??null);
          assert.equal(row.units,matching.reduce((n,e)=>n+calculate(e).totalUnits,0));
          assert.equal(row.cases,matching.reduce((n,e)=>n+e.quantity,0));
          assert.equal(row.completedProcedures,matching.reduce((n,e)=>n+e.quantity*(e.type==='combo'?2:1),0));
        }
        for(const [model,calc] of [[summary,calculate],[adjusted,calculateCMSStyle]]){
          const units=cases.reduce((n,e)=>n+calc(e).totalUnits,0);
          assert.equal(model.units,units);
          assert.equal(model.days,days);
          assert.equal(model.averageUnits,days?units/days:0);
          const salary=annualSalary(days?model.averageUnits/10000:null,2027);
          assert.equal(salary.salary,days?520000+63*Math.max(0,184*(units/days/10000)+1350-8000):null);
        }
      });
    }
  }
});
test('schedule changes reassign all same-day entries without changing Combined totals',()=>{
  const changed=mergeData(data,{...data,schedules:[{...data.schedules[1],location:'Sheffield',updatedAt:'2026-01-02T00:00:00Z'}]});
  const [nog,sheffield,combined]=analyzeLocations(changed,{month:'2026-01',through:dates[1]});
  assert.equal(nog.activity.days,0);
  assert.equal(sheffield.summary.cases,5);
  assert.deepEqual(sheffield.summary,combined.summary);
  assert.deepEqual(combined.summary,analyzeLocations(data,{month:'2026-01',through:dates[1]})[2].summary);
});
