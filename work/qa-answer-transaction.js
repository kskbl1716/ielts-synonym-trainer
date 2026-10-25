'use strict';
const fs=require('fs'),path=require('path'),vm=require('vm'),assert=require('node:assert/strict');
const ProgressState=require('./progress-state.js'),store=new Map();let failJournal=true,journalAttempts=0;
const context=vm.createContext({ProgressState,Date,JSON,crypto:{randomUUID:()=> 'answer-transaction-test'},
  localStorage:{getItem:k=>store.get(k)||null,setItem(k,v){if(k.includes(':journal:')){journalAttempts++;if(failJournal)throw Error('QuotaExceededError');}store.set(k,v);},get length(){return store.size;},key:i=>[...store.keys()][i]},
  window:{addEventListener(){}},toast(){},todayStr:()=> '2026-10-25',ydayStr:()=> '2026-10-24',addDays:()=> '2026-10-26',renderHeaderStats(){}});
vm.runInContext(fs.readFileSync(path.join(__dirname,'progress-runtime.js'),'utf8'),context);
const html=fs.readFileSync(path.join(__dirname,'../outputs/index.html'),'utf8'),features=fs.readFileSync(path.join(__dirname,'features.js'),'utf8');
const start=html.indexOf('function recordAnswer(w, ok){'),end=html.indexOf('function renderHeaderStats(){',start);
assert(start>=0&&end>start);
vm.runInContext('function wordStat(w){return state.stats[w]||{seen:0,correct:0,wrong:0};} function reviewStore(){return state.review||(state.review={});} function notebookStore(){return state.notebook||(state.notebook={});}\n'+html.slice(start,end),context);
const wrapperStart=features.indexOf('const _v11rec = recordAnswer;'),wrapperEnd=features.indexOf('function dueWords(){',wrapperStart);
vm.runInContext(features.slice(wrapperStart,wrapperEnd),context);
const run=s=>vm.runInContext(s,context),plain=s=>JSON.parse(JSON.stringify(run(s)));
assert.equal(run("recordAnswer('thesis',false)"),false);
assert.equal(journalAttempts,1,'one answer must have exactly one durable journal attempt');
const memory=plain('state');
assert.deepEqual(memory.stats.thesis,{seen:1,correct:0,wrong:1});assert.equal(memory.review.thesis.lapses,1);assert.equal(memory.activity['2026-10-25'],1);assert.equal(memory.dayStats['2026-10-25'].n,1);assert.equal(memory.daily.count,1);
assert.equal(ProgressState.migrate(memory).stats.thesis.seen,1,'pending answer must be exportable with metadata');
assert.equal(run("switchProgressNamespace('account-b')"),false);assert.equal(run('DB_KEY'),'ielts-syn-trainer-v1');assert.equal(run('state.stats.thesis.seen'),1);
failJournal=false;assert.equal(run('saveState()'),true);assert.equal(run('saveState()'),true);assert.equal(plain('progressNamespaceRead(DB_KEY)').stats.thesis.seen,1);
assert.equal(run("recordAnswer('thesis',true)"),true);
const durable=plain('progressNamespaceRead(DB_KEY)');assert.deepEqual(durable.stats.thesis,{seen:2,correct:1,wrong:1});assert.equal(durable.daily.count,2);assert.equal(durable.activity['2026-10-25'],2);assert.deepEqual(durable.dayStats['2026-10-25'],{n:2,c:1,w:1});assert.equal(durable.notebook.thesis.count,1);
assert.equal(run("switchProgressNamespace('account-b')"),true);assert.deepEqual(plain('state.stats'),{});assert.equal(run('switchProgressNamespace(null)'),true);assert.equal(run('state.stats.thesis.seen'),2);
const result={checks:['single answer atomic journal write','quota failure retains entire event in memory and export metadata','unpersisted guest event blocks namespace change','retry and repeated save do not double count','second answer updates all counters exactly once','account separation retains guest answers'],journalAttempts};
if(process.env.QA_OUTPUT){fs.mkdirSync(process.env.QA_OUTPUT,{recursive:true});fs.writeFileSync(path.join(process.env.QA_OUTPUT,'answer-transaction.json'),JSON.stringify(result,null,2));}
console.log('PASS answer transaction '+JSON.stringify(result));
