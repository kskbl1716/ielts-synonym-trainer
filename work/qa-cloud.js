/* Cloud state-machine regressions. Synthetic accounts/backend only; no HTTP. */
const fs=require('fs'),vm=require('vm'),assert=require('assert');
const P=require('./progress-state.js');
const clone=x=>JSON.parse(JSON.stringify(x));
const original=fs.readFileSync('work/cloud.js','utf8');
const source=original.replace('  init();\n})();','  window.cloudTest={onAuth,pushNow,loadFromCloud,initAuth,get:()=>({generation,dirty,loadingCloud,retryCount,user:sessionUser}),};\n})();');
assert.notEqual(source,original,'test hooks must replace automatic initialization');
let clock=2000000000000;
function deferred(){let resolve;const promise=new Promise(r=>resolve=r);return {promise,resolve};}
function server(seed){
  const rows=new Map(Object.entries(seed||{}).map(([id,data])=>[id,{data:clone(data),updated_at:'2026-10-25T00:00:00.000Z'}]));
  return {rows,requests:[],gate:null,fail:false,activeWrites:0,maxWrites:0,
    async request(request){
      this.requests.push(clone(request));
      if(this.gate)await this.gate(request);
      if(this.fail)return {error:{code:'NETWORK'}};
      const row=rows.get(request.userId);
      if(request.kind==='read')return {data:row?clone(row):null,error:null};
      if(this.denyWrites)return {error:{code:'42501'}};
      this.activeWrites++;this.maxWrites=Math.max(this.maxWrites,this.activeWrites);
      let result;
      if(request.kind==='insert'){
        if(row)result={error:{code:'23505'}};
        else {rows.set(request.userId,clone(request.payload));result={data:[{updated_at:request.payload.updated_at}],error:null};}
      }else if(!row||row.updated_at!==request.version)result={data:[],error:null};
      else {rows.set(request.userId,{...clone(request.payload)});result={data:[{updated_at:request.payload.updated_at}],error:null};}
      this.activeWrites--;return result;
    }};
}
let instance=0;
function harness(backend,seed={}){
  const storage=new Map(Object.entries(seed).map(([k,v])=>[k,clone(v)]));
  let key='guest',baseline=P.migrate(storage.get(key)||P.defaults()),writer='writer-'+(++instance),timer=0;
  const timers=new Map(),listeners=new Map(),notices=[],saves=[];
  const api={auth:{getSession:()=>Promise.resolve({data:{session:null}}),onAuthStateChange:()=>{}},from:()=>{
    const req={kind:'read'};const q={
      select(){return q;},eq(k,v){if(k==='user_id')req.userId=v;else if(k==='updated_at')req.version=v;return q;},
      maybeSingle(){return backend.request(req);},update(payload){req.kind='update';req.payload=clone(payload);return q;},
      insert(payload){req.kind='insert';req.payload=clone(payload);req.userId=payload.user_id;return q;},
      then(resolve,reject){return backend.request(req).then(resolve,reject);}
    };return q;
  }};
  const win={__SUPA_CONFIG__:{url:'https://synthetic.invalid',anon:'mock'},supabase:{createClient:()=>api},addEventListener:(n,f)=>listeners.set(n,f)};
  const ctx={window:win,document:{hidden:false,getElementById:()=>null,addEventListener:(n,f)=>listeners.set(n,f)},ProgressState:P,
    state:clone(baseline),defaultState:P.defaults,defaultSettings:()=>P.defaults().settings,DEFAULT_GOAL:30,
    saveState(){const next=P.commit(baseline,ctx.state,writer,clock++);const merged=P.merge(storage.get(key)||baseline,next);ctx.state=merged;baseline=clone(merged);storage.set(key,clone(merged));saves.push(key);return true;},
    acceptProgressState(candidate){const merged=P.merge(storage.get(key)||baseline,candidate);ctx.state=merged;baseline=clone(merged);storage.set(key,clone(merged));return true;},
    switchProgressNamespace(id){key=id||'guest';baseline=P.migrate(storage.get(key)||P.defaults());ctx.state=clone(baseline);return true;},
    localStorage:{setItem(){},getItem(){return null;}},toast:m=>notices.push(m),console:{error(){}},
    setTimeout:(f,delay)=>{const id=++timer;timers.set(id,{f,delay});return id;},clearTimeout:id=>timers.delete(id),
    fetch:()=>{throw Error('HTTP forbidden');},cancelLearningSession(){}
  };
  vm.createContext(ctx);vm.runInContext(source,ctx);
  return {ctx,api,a:win.cloudTest,storage,timers,listeners,notices,saves,
    auth:id=>win.cloudTest.onAuth(id?'SIGNED_IN':'SIGNED_OUT',id?{user:{id,email:id+'@example.invalid'}}:null),
    sync(){return win.cloudTest.loadFromCloud();},
    edit(f){f(ctx.state);ctx.saveState();},
    async fire(delay){const item=[...timers].find(([,t])=>t.delay===delay);if(!item)throw Error('timer missing '+delay);timers.delete(item[0]);item[1].f();await tick();},
    clearTimers(){timers.clear();}
  };
}
const tick=()=>new Promise(r=>setImmediate(r));
const checks=[];
async function check(name,fn){await fn();checks.push(name);}
async function main(){
  await check('failed switch revokes identity and sync until guest storage opens',async()=>{
    const s=server(),h=harness(s),d=h.ctx.document,w=h.ctx.window;
    let retry,marker;
    w.removeEventListener=name=>h.listeners.delete(name);
    d.body={style:{setProperty(){},removeProperty(){}}};
    d.createElement=()=>({focus(){},remove(){retry=null;}});
    d.documentElement={appendChild(el){retry=el;}};
    h.ctx.localStorage.setItem=(k,v)=>{if(k==='ielts-cloud-active-session')marker=v;};
    h.ctx.localStorage.removeItem=k=>{if(k==='ielts-cloud-active-session')marker=null;};
    h.auth('A');assert.equal(marker,'1');
    const open=h.ctx.switchProgressNamespace;
    h.ctx.switchProgressNamespace=()=>false;
    h.auth(null);
    assert.equal(h.a.get().user,null);assert.equal(w.__CURRENT_USER_EMAIL__,'');assert.equal(marker,null);
    assert(d.body.inert && w.__progressLocked);
    assert.equal(await h.sync(),false);assert.equal(s.requests.length,0);
    h.ctx.switchProgressNamespace=()=>{throw Error('storage unavailable');};
    retry.onclick();assert(w.__progressLocked);
    h.ctx.switchProgressNamespace=open;
    retry.onclick();assert(!d.body.inert && !w.__progressLocked && !retry);
    const late=deferred();
    h.api.auth.getSession=()=>late.promise;
    h.auth('A');
    h.ctx.switchProgressNamespace=()=>false;
    h.auth('B');retry.onclick();await tick();
    h.ctx.switchProgressNamespace=open;
    h.auth('C');
    late.resolve({data:{session:{user:{id:'B'}}}});await tick();
    assert.equal(h.a.get().user.id,'C');
    assert(!w.__progressLocked && !retry);
    h.ctx.switchProgressNamespace=()=>false;
    h.auth('D');
    h.ctx.switchProgressNamespace=open;
    h.api.auth.getSession=async()=>({data:{session:{user:{id:'C'}}}});
    retry.onclick();await tick();
    assert.equal(h.a.get().user,null);
    assert(!w.__progressLocked && !retry);
  });
  await check('ordinary account switch isolates guest/A/B and preserves guest recovery',async()=>{
    const guest={...P.defaults(),wordbook:['guest-only']},a={...P.defaults(),wordbook:['A-only']};
    const s=server({A:a,B:P.defaults()}),h=harness(s,{guest});
    h.auth('A');await h.sync();assert(h.ctx.state.wordbook.includes('A-only'));assert(!h.ctx.state.wordbook.includes('guest-only'));
    h.auth(null);assert(h.ctx.state.wordbook.includes('guest-only'));
    h.auth('B');await h.sync();assert(!h.ctx.state.wordbook.includes('A-only'));assert(!s.rows.get('B').data.wordbook.includes('A-only'));
  });
  await check('late A response never enters B state/cache/upload; B pull is not blocked',async()=>{
    const s=server({A:{...P.defaults(),wordbook:['A-late']},B:P.defaults()}),gate=deferred();let blocked=false;
    s.gate=async r=>{if(r.kind==='read'&&r.userId==='A'&&!blocked){blocked=true;await gate.promise;}};
    const h=harness(s);h.auth('A');const pending=h.sync();await tick();h.auth(null);h.auth('B');await h.sync();gate.resolve();await pending;
    assert.equal(h.a.get().user.id,'B');assert(!h.ctx.state.wordbook.includes('A-late'));assert(!s.rows.get('B').data.wordbook.includes('A-late'));
    assert(!h.storage.get('B').wordbook.includes('A-late'));assert.equal(h.a.get().loadingCloud,false);
  });
  await check('same-day review/notebook/recite retain newer local updates',async()=>{
    let base=P.migrate({...P.defaults(),review:{delve:{int:7,next:'2026-11-01',lapses:0,last:'2026-10-25'}},notebook:{delve:{count:1,last:'2026-10-25'}},recite:{books:{book:{rounds:1,correct:10,wrong:0,last:'2026-10-25'}}}});
    const local=clone(base);local.review.delve={int:1,next:'2026-10-25',lapses:1,last:'2026-10-25'};local.notebook.delve.count=2;local.recite.books.book={rounds:2,correct:18,wrong:2,last:'2026-10-25'};
    const changed=P.commit(base,local,'local',clock++),s=server({A:base}),h=harness(s,{A:changed});h.auth('A');await h.sync();
    assert.equal(h.ctx.state.review.delve.next,'2026-10-25');assert.equal(h.ctx.state.notebook.delve.count,2);assert.equal(h.ctx.state.recite.books.book.rounds,2);
  });
  await check('offline deletions/default resets survive cloud merge',async()=>{
    const base=P.migrate({...P.defaults(),wordbook:['removed'],starred:['removed'],goal:40,settings:{...P.defaults().settings,theme:'light'}}),candidate=clone(base);
    candidate.wordbook=[];candidate.starred=[];candidate.goal=30;candidate.settings.theme='dark';
    const s=server({A:base}),h=harness(s,{A:P.commit(base,candidate,'local',clock++)});h.auth('A');await h.sync();
    assert.deepEqual(h.ctx.state.wordbook,[]);assert.deepEqual(h.ctx.state.starred,[]);assert.equal(h.ctx.state.goal,30);assert.equal(h.ctx.state.settings.theme,'dark');
  });
  await check('single flight serializes snapshots and drains edit made during write',async()=>{
    const s=server({A:P.defaults()}),h=harness(s);h.auth('A');await h.sync();
    const gate=deferred();let blocked=false;s.gate=async r=>{if(r.kind==='update'&&!blocked){blocked=true;await gate.promise;}};
    h.edit(x=>x.wordbook.push('first'));const first=h.sync();await tick();const parallel=h.sync();assert.strictEqual(first,parallel);
    h.edit(x=>x.wordbook.push('second'));gate.resolve();await first;
    assert(s.rows.get('A').data.wordbook.includes('second'));assert.equal(h.a.get().dirty,false);
    assert.equal(s.requests.filter(x=>x.kind==='update').every(x=>typeof x.version==='string'),true);
  });
  await check('local edit during a pending pull survives remote acceptance and upload',async()=>{
    const s=server({A:P.defaults()}),h=harness(s);h.auth('A');await h.sync();
    const gate=deferred();let blocked=false;s.gate=async r=>{if(r.kind==='read'&&!blocked){blocked=true;await gate.promise;}};
    const pending=h.sync();await tick();h.edit(x=>x.wordbook.push('edited-during-read'));gate.resolve();await pending;
    assert(h.ctx.state.wordbook.includes('edited-during-read'));assert(s.rows.get('A').data.wordbook.includes('edited-during-read'));
  });
  await check('CAS collision refetches and preserves independent device increments',async()=>{
    const baseline=P.migrate({...P.defaults(),stats:{delve:{seen:10,correct:10,wrong:0}}}),s=server({A:baseline});
    const a=harness(s),b=harness(s);a.auth('A');b.auth('A');await a.sync();await b.sync();
    a.edit(x=>{x.stats.delve.seen++;x.stats.delve.correct++;});b.edit(x=>{x.stats.delve.seen++;x.stats.delve.correct++;});
    const gate=deferred();let blocked=false;s.gate=async r=>{if(r.kind==='update'&&!blocked){blocked=true;await gate.promise;}};
    const pa=a.sync();await tick();await b.sync();gate.resolve();await pa;
    assert.equal(s.rows.get('A').data.stats.delve.correct,12);assert.equal(a.ctx.state.stats.delve.correct,12);
    await b.sync();assert.equal(b.ctx.state.stats.delve.correct,12);await a.sync();assert.equal(s.rows.get('A').data.stats.delve.correct,12);
  });
  await check('failed write retains local state and online event retries without more learning',async()=>{
    const s=server({A:P.defaults()}),h=harness(s);h.auth('A');await h.sync();h.edit(x=>x.wordbook.push('offline'));
    s.fail=true;await h.sync();assert(h.a.get().dirty);assert(h.storage.get('A').wordbook.includes('offline'));
    s.fail=false;h.listeners.get('online')();await tick();assert(s.rows.get('A').data.wordbook.includes('offline'));assert(!h.a.get().dirty);
  });
  await check('offline retries stop after bounded budget and restart on explicit request',async()=>{
    const s=server(),h=harness(s);h.auth('A');h.clearTimers();s.fail=true;await h.sync();
    for(const delay of [1000,2000,4000,8000])await h.fire(delay);
    assert.equal(h.a.get().retryCount,4);assert.equal(h.timers.size,0);assert.equal(s.requests.length,5);
    s.fail=false;h.listeners.get('online')();await tick();assert(s.rows.has('A'));
  });
  await check('late old push acknowledgement cannot confirm new identity',async()=>{
    const s=server({A:P.defaults(),B:P.defaults()}),h=harness(s);h.auth('A');await h.sync();const gate=deferred();let blocked=false;
    s.gate=async r=>{if(r.kind==='update'&&r.userId==='A'&&!blocked){blocked=true;await gate.promise;}};
    h.edit(x=>x.wordbook.push('A-change'));const old=h.sync();await tick();h.auth('B');await h.sync();const noticeCount=h.notices.length;gate.resolve();await old;
    assert.equal(h.notices.length,noticeCount);assert(!h.ctx.state.wordbook.includes('A-change'));assert.equal(h.a.get().user.id,'B');
  });
  await check('CAS missing revision/permission fail closed without unconditional upsert',async()=>{
    const s=server({A:P.defaults()});s.rows.get('A').updated_at=null;const h=harness(s);h.auth('A');const ok=await h.sync();
    assert.equal(ok,false);assert(h.a.get().dirty);assert.equal(s.requests.some(x=>x.kind==='insert'||x.kind==='update'),false);
    const denied=server({B:P.defaults()});denied.denyWrites=true;const b=harness(denied);b.auth('B');
    const deniedResult=await b.sync();assert.equal(deniedResult,false);assert(b.a.get().dirty);
    assert.equal(denied.requests.filter(x=>x.kind==='update').length,1);assert.deepEqual(denied.rows.get('B').data,P.defaults());
  });
  await check('malformed cloud data is not treated as an empty account or overwritten',async()=>{
    const s=server({A:[]}),h=harness(s);h.auth('A');const ok=await h.sync();
    assert.equal(ok,false);assert.deepEqual(s.rows.get('A').data,[]);assert.equal(s.requests.some(x=>x.kind!=='read'),false);
  });
  console.log(JSON.stringify({passed:checks.length,checks,realAccounts:0,networkRequests:0,backend:'deterministic in-memory CAS mock; real Supabase policies/schema not tested'},null,2));
}
main().catch(e=>{console.error(e);process.exitCode=1;});
