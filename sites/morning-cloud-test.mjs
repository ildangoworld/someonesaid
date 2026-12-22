import assert from 'node:assert/strict';
import {applyMorning, captureMorning, decodeMorningCloud, encodeMorningCloud, mergeMorning} from '../web/morning-cloud.js';

const day = '2026-12-21';
const empty = {goal:'', todos:[], days:{}, reminderTime:'13:00'};
const task = {id:'test', label:'물 마시기', doneOn:null};
const visit = time => ({at:day+'T'+time+':00.000Z',time});
const initial = {...empty,todos:[task],days:{[day]:{routineChecks:{},visit:visit('07:00'),events:[]}}};
const left = captureMorning({},initial,1);
const right = captureMorning({}, {...empty,goal:'천천히 시작하기',days:{
  [day]:{routineChecks:{},visit:visit('06:00'),events:[]},
}},2);
const merged = mergeMorning(left,right);
const state = applyMorning(initial,merged);
assert.equal(state.goal,'천천히 시작하기');
assert.equal(state.days[day].visit.time,'06:00');
assert.equal(state.days[day].events.filter(event=>event.kind==='visit').length,1);
assert.deepEqual(state.todos,[task]);
assert.equal(state.reminderTime,empty.reminderTime);

const completed = captureMorning(merged,{...state,todos:[{...task,doneOn:day}]},3);
assert.equal(applyMorning(state,mergeMorning(merged,completed)).todos[0].doneOn,day);
const deleted = captureMorning(completed,{...state,todos:[],days:{
  [day]:{routineChecks:{},visitDismissed:true,events:[]},
}},4);
const reconciled = applyMorning(state,mergeMorning(completed,deleted));
assert.deepEqual(reconciled.todos,[]);
assert.equal(reconciled.days[day].visitDismissed,true);
assert.equal(reconciled.days[day].visit,undefined);
assert.equal(encodeMorningCloud(mergeMorning(left,right)),encodeMorningCloud(mergeMorning(right,left)));
assert.equal(encodeMorningCloud(decodeMorningCloud(encodeMorningCloud(deleted))),encodeMorningCloud(deleted));
assert.throws(()=>decodeMorningCloud('{"version":2,"records":{}}'));
console.log('Morning iCloud merge checks passed');
