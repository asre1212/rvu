import test from 'node:test';
import assert from 'node:assert/strict';
import {parseBackup,mergeData,SCHEMA_VERSION} from '../dist/engine.js';
const note={id:'note-1',text:'First line\nSecond line <script>',createdAt:'2026-12-02T14:00:00Z'};
const backup=(notes=[])=>({app:'rvu-daily',schemaVersion:SCHEMA_VERSION,entries:[],tombstones:{},schedules:[],scheduleTombstones:{},payments:[],notes});
test('notes round-trip and repeated imports do not duplicate or lose notes',()=>{
 const data=parseBackup(JSON.stringify(backup([note])));
 assert.deepEqual(data.notes,[note]);
 assert.deepEqual(mergeData(data,data).notes,[note]);
 for(const version of [1,2,3,4]) {
  const old=backup();old.schemaVersion=version;delete old.notes;
  assert.deepEqual(mergeData(data,parseBackup(JSON.stringify(old))).notes,[note]);
 }
 const other={...note,id:'note-2'};
 assert.equal(mergeData(data,backup([other])).notes.length,2);
});
test('invalid notes reject the backup atomically',()=>{
 for(const change of [{text:' '},{text:'a'.repeat(10001)},{createdAt:'bad'},{id:'<bad>'}]) assert.throws(()=>parseBackup(JSON.stringify(backup([{...note,...change}]))),/Invalid note/);
 assert.throws(()=>parseBackup(JSON.stringify(backup([note,note]))),/Duplicate note/);
});
