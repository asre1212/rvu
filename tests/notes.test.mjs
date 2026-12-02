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

// Exercise the actual form handler and edit clock without a browser dependency.
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
test('new notes use device entry time despite future imported edits; notes do not advance edit clock',()=>{
 const source=readFileSync(new URL('../dist/app.js',import.meta.url),'utf8');
 const now='2026-12-02T14:00:00.000Z';
 class DeviceDate extends Date { constructor(...args){super(...(args.length?args:[now]));} static now(){return Date.parse(now);} }
 const imported=backup([{...note,createdAt:'2028-01-01T00:00:00.000Z'}]);
 imported.schedules=[{date:'2027-01-01',patients:1,doubles:0,updatedAt:'2027-01-01T00:00:00.000Z'}];
 const data=parseBackup(JSON.stringify(imported));
 let submit, saved;
 const field={value:'Entered today'};
 const context={Date:DeviceDate,data,noteDirty:true,newId:()=> 'new-note',timestamp:null,
  $:id=>id==='note-form'?{addEventListener:(event,handler)=>{submit=handler;}}:field,
  saveData:next=>{saved=next;return true;},toast:()=>{},considerUpdate:()=>{}};
 vm.createContext(context);
 const clock=source.slice(source.indexOf('function timestamp()'),source.indexOf('function saveData('));
 const handler=source.slice(source.indexOf("$('note-form').addEventListener"));
 vm.runInContext(clock+handler,context);
 submit({preventDefault(){}});
 assert.equal(saved.notes.at(-1).createdAt,now);
 assert.equal(saved.notes.at(-1).id,'new-note');
 assert.equal(context.timestamp(),'2027-01-01T00:00:00.001Z');
 const restored=parseBackup(JSON.stringify(saved));
 assert.equal(mergeData(restored,restored).notes.find(n=>n.id==='new-note').createdAt,now);
 assert.equal(data.notes[0].createdAt,'2028-01-01T00:00:00.000Z');
});
