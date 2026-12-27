/* Progress state schema and convergent merge. Runs before the first loadState call.
 * Legacy totals have a shared baseline (max, never sum); new answers use independent
 * writer components. Resets have an epoch, lists retain removal tombstones, and
 * mutable values use hybrid logical clocks rather than calendar-day comparisons.
 */
(function(root){
  'use strict';
  const own = (o,k)=>Object.prototype.hasOwnProperty.call(o,k);
  const safeKey = k=>typeof k==='string' && k!=='__proto__';
  const safeWriterKey = k=>typeof k==='string' && k!=='__proto__' && k!=='constructor' && k!=='prototype';
  function clone(x){
    if(x===null||typeof x!=='object')return x;
    if(Array.isArray(x)){const a=new Array(x.length);for(let i=0;i<x.length;i++)a[i]=clone(x[i]);return a;}
    const o={};for(const k in x){if(own(x,k)&&safeKey(k))o[k]=clone(x[k]);}return o;
  }
  function sameVal(u,v){
    if(u===v)return true;
    if(u===null||v===null||typeof u!=='object'||typeof v!=='object')return false;
    if(Array.isArray(u)||Array.isArray(v)){
      if(!Array.isArray(u)||!Array.isArray(v)||u.length!==v.length)return false;
      for(let i=0;i<u.length;i++)if(!sameVal(u[i],v[i]))return false;
      return true;
    }
    const ku=Object.keys(u),kv=Object.keys(v);
    if(ku.length!==kv.length)return false;
    for(let i=0;i<ku.length;i++){const k=ku[i];if(!own(v,k)||!sameVal(u[k],v[k]))return false;}
    return true;
  }
  const plain = x=>x!==null && typeof x==='object' && !Array.isArray(x);
  const date = x=>{if(x==='')return true;if(typeof x!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(x))return false;const d=new Date(x+'T00:00:00.000Z');return Number.isFinite(d.getTime())&&d.toISOString().slice(0,10)===x;};
  function need(ok,path){if(!ok) throw new Error('备份字段不正确：'+path);}
  function num(n,p){need(Number.isSafeInteger(n)&&n>=0&&n<=Number.MAX_SAFE_INTEGER,p);return n;}
  function str(s,p){need(typeof s==='string'&&s.length<=10000,p);return s;}
  function obj(o,p){need(plain(o),p);Object.keys(o).forEach(k=>need(safeKey(k),p));return o;}
  function defaults(){return {stats:{},daily:{date:'',count:0},streak:0,lastDate:'',wordbook:[],goal:30,checkins:[],settings:{voice:'auto',rate:0.85,theme:'dark',font:'m',pCount:10,pDir:'forward',book:'all',pHint:'c',layout:'auto',remindOn:false,remindTime:'20:00',voiceName:''}};}
  function validate(raw){
    obj(raw,'文件');
    ['stats','daily','wordbook'].forEach(k=>need(own(raw,k),k));
    const s=defaults();
    obj(raw.stats,'stats');
    Object.keys(raw.stats).forEach(w=>{const r=obj(raw.stats[w],'stats.'+w);s.stats[w]={seen:num(r.seen,'seen'),correct:num(r.correct,'correct'),wrong:num(r.wrong,'wrong')};});
    obj(raw.daily,'daily');need(date(raw.daily.date),'daily.date');s.daily={date:raw.daily.date,count:num(raw.daily.count,'daily.count')};
    for(const name of ['wordbook','starred','checkins']) if(own(raw,name)){
      need(Array.isArray(raw[name]),name);raw[name].forEach(v=>{str(v,name);need(name==='checkins'?date(v)&&v!=='':v.length>0,name);});s[name]=Array.from(new Set(raw[name]));
    }
    if(own(raw,'streak'))s.streak=num(raw.streak,'streak');
    if(own(raw,'lastDate')){need(date(raw.lastDate),'lastDate');s.lastDate=raw.lastDate;}
    if(own(raw,'goal')){num(raw.goal,'goal');need(raw.goal>=1&&raw.goal<=500,'goal');s.goal=raw.goal;}
    if(own(raw,'settings')){
      const p=obj(raw.settings,'settings');const enums={voice:['auto','uk','us'],theme:['light','dark','auto'],font:['xs','s','m','l','xl'],pDir:['forward','reverse','mixed'],pHint:['c','cd','off'],layout:['auto','mobile','desktop']};
      Object.keys(s.settings).forEach(k=>{if(!own(p,k))return;const v=p[k];
        if(enums[k])need(enums[k].includes(v),'settings.'+k);
        else if(k==='rate')need(typeof v==='number'&&Number.isFinite(v)&&v>=0.5&&v<=2,'settings.rate');
        else if(k==='pCount')need(Number.isInteger(v)&&v>=1&&v<=500,'settings.pCount');
        else if(k==='remindOn')need(typeof v==='boolean','settings.remindOn');
        else if(k==='remindTime')need(typeof v==='string'&&/^([01]\d|2[0-3]):[0-5]\d$/.test(v),'settings.remindTime');
        else str(v,'settings.'+k);
        s.settings[k]=v;
      });
    }
    for(const name of ['review','notebook','activity','dayStats'])if(own(raw,name)){
      obj(raw[name],name);s[name]={};Object.keys(raw[name]).forEach(k=>{
        const v=raw[name][k];
        if(name==='activity'){need(date(k)&&k!=='',name);s[name][k]=num(v,name+'.'+k);return;}
        obj(v,name+'.'+k);
        if(name==='review'){num(v.int,'review.int');num(v.lapses,'review.lapses');need(date(v.next)&&date(v.last),'review.date');s[name][k]={int:v.int,next:v.next,lapses:v.lapses,last:v.last};}
        if(name==='notebook'){num(v.count,'notebook.count');need(date(v.last),'notebook.last');s[name][k]={count:v.count,last:v.last};}
        if(name==='dayStats'){need(date(k)&&k!=='',name);s[name][k]={n:num(v.n,'dayStats.n'),c:num(v.c,'dayStats.c'),w:num(v.w,'dayStats.w')};}
      });
    }
    if(own(raw,'recite')){obj(raw.recite,'recite');obj(raw.recite.books,'recite.books');s.recite={books:{}};Object.keys(raw.recite.books).forEach(k=>{const v=obj(raw.recite.books[k],'recite.books.'+k);need(date(v.last),'recite.last');s.recite.books[k]={rounds:num(v.rounds,'recite.rounds'),correct:num(v.correct,'recite.correct'),wrong:num(v.wrong,'recite.wrong'),last:v.last};});}
    if(own(raw,'_progress'))s._progress=validateMeta(raw._progress);
    return s;
  }
  const ZERO=[0,0,'legacy'];
  function clock(c){return Array.isArray(c)&&c.length===3&&Number.isSafeInteger(c[0])&&c[0]>=0&&Number.isSafeInteger(c[1])&&c[1]>=0&&typeof c[2]==='string';}
  function cmp(a,b){for(let i=0;i<3;i++){if(a[i]>b[i])return 1;if(a[i]<b[i])return -1;}return 0;}
  function isCounter(p){
    return p[0]==='stats'&&p.length===3&&['seen','correct','wrong'].includes(p[2]) ||
      p[0]==='activity'&&p.length===2&&date(p[1])&&p[1]!=='' ||
      p[0]==='dayStats'&&p.length===3&&date(p[1])&&p[1]!==''&&['n','c','w'].includes(p[2]) ||
      p[0]==='dailyCounts'&&p.length===2&&date(p[1]) ||
      p[0]==='notebook'&&p.length===3&&p[2]==='count' ||
      p[0]==='recite'&&p.length===4&&p[1]==='books'&&['rounds','correct','wrong'].includes(p[3]);
  }
  function isCell(p){
    return p.length===1&&['goal','streak','lastDate'].includes(p[0]) ||
      p[0]==='settings'&&p.length===2&&own(defaults().settings,p[1]) ||
      p[0]==='review'&&p.length===2 ||
      p[0]==='notebook'&&p.length===3&&p[2]==='last' ||
      p[0]==='recite'&&p.length===4&&p[1]==='books'&&p[3]==='last' ||
      p[0]==='list'&&p.length===3&&['wordbook','starred','checkins'].includes(p[1])&&p[2]!==''&&(p[1]!=='checkins'||date(p[2]));
  }
  function pathOK(p){return Array.isArray(p)&&p.length>0&&p.length<=4&&p.every(k=>safeKey(k)&&k.length<=10000);}
  function cellValue(p,r){
    need(r.deleted===undefined||typeof r.deleted==='boolean','_progress.deleted');
    if(r.deleted){need(r.value===null,'_progress.deleted.value');return;}
    const v=r.value;
    if(p[0]==='list'){need(typeof v==='boolean','_progress.list');return;}
    if(p[0]==='settings'){const s=defaults();s.settings[p[1]]=v;validate(s);return;}
    if(p[0]==='review'){const s=defaults();s.review={};s.review[p[1]]=v;validate(s);return;}
    if(p[0]==='notebook'||p[0]==='recite'||p[0]==='lastDate'){need(date(v),'_progress.date');return;}
    num(v,'_progress.number');if(p[0]==='goal')need(v>=1&&v<=500,'_progress.goal');
  }
  function validateMeta(m){
    obj(m,'_progress');need(m.version===1,'_progress.version');obj(m.cells,'_progress.cells');obj(m.counters,'_progress.counters');
    const out={version:1,cells:{},counters:{}};
    for(const kind of ['cells','counters'])Object.keys(m[kind]).forEach(k=>{
      let p;try{p=JSON.parse(k);}catch(e){throw new Error('备份同步字段不正确');}need(pathOK(p),'_progress.path');const r=obj(m[kind][k],'_progress.entry');
      if(kind==='cells'){need(isCell(p),'_progress.cell.path');need(clock(r.clock),'_progress.clock');cellValue(p,r);out.cells[k]=clone(r);}
      else {need(isCounter(p),'_progress.counter');obj(r.base,'_progress.base');num(r.base.value,'_progress.base.value');need(clock(r.base.clock),'_progress.base.clock');need(r.base.deleted===undefined||typeof r.base.deleted==='boolean','_progress.base.deleted');obj(r.writers,'_progress.writers');Object.keys(r.writers).forEach(w=>{need(safeWriterKey(w),'_progress.writerKey');num(r.writers[w],'_progress.writer');});out.counters[k]=clone(r);}
    });
    return out;
  }
  function flat(s){
    const out={};const put=(p,v)=>{out[JSON.stringify(p)]=clone(v);};
    for(const name of ['wordbook','starred','checkins'])(s[name]||[]).forEach(v=>put(['list',name,v],true));
    for(const name of ['goal','streak','lastDate'])put([name],s[name]);
    Object.keys(s.settings).forEach(k=>put(['settings',k],s.settings[k]));
    Object.keys(s.stats).forEach(w=>['seen','correct','wrong'].forEach(k=>put(['stats',w,k],s.stats[w][k])));
    put(['dailyCounts',s.daily.date],s.daily.count);
    Object.keys(s.activity||{}).forEach(k=>put(['activity',k],s.activity[k]));
    Object.keys(s.dayStats||{}).forEach(d=>['n','c','w'].forEach(k=>put(['dayStats',d,k],s.dayStats[d][k])));
    Object.keys(s.review||{}).forEach(w=>put(['review',w],s.review[w]));
    Object.keys(s.notebook||{}).forEach(w=>{put(['notebook',w,'count'],s.notebook[w].count);put(['notebook',w,'last'],s.notebook[w].last);});
    Object.keys(s.recite&&s.recite.books||{}).forEach(b=>['rounds','correct','wrong','last'].forEach(k=>put(['recite','books',b,k],s.recite.books[b][k])));
    return out;
  }
  function migrate(raw){
    const s=validate(Object.assign(defaults(),raw||{}));
    if(s._progress)return materialize(s._progress);
    const m={version:1,cells:{},counters:{}};const f=flat(s);
    Object.keys(f).forEach(k=>{if(isCounter(JSON.parse(k)))m.counters[k]={base:{value:f[k],clock:ZERO.slice()},writers:{}};else m.cells[k]={value:f[k],clock:ZERO.slice()};});
    return materialize(m);
  }
  function setPath(s,p,v){let o=s;for(let i=0;i<p.length-1;i++){if(!own(o,p[i])||!plain(o[p[i]]))Object.defineProperty(o,p[i],{value:{},enumerable:true,writable:true,configurable:true});o=o[p[i]];}o[p[p.length-1]]=clone(v);}
  function total(c){const sum=c.base.value+Object.values(c.writers).reduce((a,b)=>a+b,0);need(Number.isSafeInteger(sum)&&sum>=0,'_progress.counter.overflow');return sum;}
  function maxClockOf(meta){
    let ms=0,seq=0;
    const bump=c=>{if(!c)return;if(c[0]>ms){ms=c[0];seq=c[1];}else if(c[0]===ms&&c[1]>seq)seq=c[1];};
    Object.values(meta.cells).forEach(r=>bump(r.clock));
    Object.values(meta.counters).forEach(c=>bump(c.base&&c.base.clock));
    return [ms,seq];
  }
  function nextStamp(maxClock,writer,now){
    let ms=Number.isSafeInteger(now)?now:Date.now(),seq=0;
    if(maxClock[0]>ms){ms=maxClock[0];seq=maxClock[1]+1;}
    else if(maxClock[0]===ms){seq=maxClock[1]+1;}
    maxClock[0]=ms;maxClock[1]=seq;
    return [ms,seq,writer];
  }
  function mergeCounter(l,r){
    if(!l)return clone(r);if(!r)return clone(l);
    const c=cmp(l.base.clock,r.base.clock);if(c)return clone(c>0?l:r);
    const base=choose(l.base,r.base),writers={};base.value=Math.max(l.base.value,r.base.value);
    if(l.base.deleted!==undefined||r.base.deleted!==undefined)base.deleted=!!(l.base.deleted&&r.base.deleted);
    for(const w of new Set(Object.keys(l.writers).concat(Object.keys(r.writers))))writers[w]=Math.max(own(l.writers,w)?l.writers[w]:0,own(r.writers,w)?r.writers[w]:0);
    const merged={base,writers};
    if(!base.deleted)total(merged);
    return merged;
  }
  function readPath(s,p){
    if(p[0]==='list'){const arr=s[p[1]];return Array.isArray(arr)&&arr.includes(p[2])?{has:true,val:true}:{has:false};}
    if(p[0]==='dailyCounts'){return s.daily&&s.daily.date===p[1]?{has:true,val:s.daily.count}:{has:false};}
    let o=s;
    for(let i=0;i<p.length-1;i++){if(!o||!own(o,p[i])||!plain(o[p[i]]))return {has:false};o=o[p[i]];}
    const last=p[p.length-1];
    if(!o||!own(o,last)||o[last]===undefined)return {has:false};
    return {has:true,val:o[last]};
  }
  function collectScopePaths(s,scope){
    const out=[];
    if(scope&&Array.isArray(scope.words)){
      for(const w of scope.words){
        if(!safeKey(w)||w==='')continue;
        out.push(['stats',w,'seen'],['stats',w,'correct'],['stats',w,'wrong'],['review',w],['notebook',w,'count'],['notebook',w,'last'],['list','wordbook',w],['list','starred',w]);
      }
    }
    if(scope&&Array.isArray(scope.days)){
      for(const d of scope.days){
        if(!date(d)||d==='')continue;
        out.push(['activity',d],['dayStats',d,'n'],['dayStats',d,'c'],['dayStats',d,'w'],['dailyCounts',d],['list','checkins',d]);
      }
    }
    if(scope&&Array.isArray(scope.reciteBooks)){
      for(const b of scope.reciteBooks){
        if(!safeKey(b)||b==='')continue;
        out.push(['recite','books',b,'rounds'],['recite','books',b,'correct'],['recite','books',b,'wrong'],['recite','books',b,'last']);
      }
    }
    if(!scope||scope.meta){
      out.push(['goal'],['streak'],['lastDate']);
      const sk=Object.keys(defaults().settings);
      for(let i=0;i<sk.length;i++)out.push(['settings',sk[i]]);
    }
    if(scope&&Array.isArray(scope.extraPaths)){
      for(const p of scope.extraPaths)if(pathOK(p))out.push(p);
    }
    return out;
  }
  function commitDelta(stateObj,prevFlat,scope,writer,now,maxClock){
    if(!stateObj._progress||!stateObj._progress.cells||!stateObj._progress.counters){
      const next=commit(prevFlat?materialize({version:1,cells:stateObj._progress?stateObj._progress.cells:{},counters:stateObj._progress?stateObj._progress.counters:{}}):defaults(),stateObj,writer,now);
      return {state:next,fragment:clone(next._progress),flat:flat(next),fullRebuild:true};
    }
    const m=stateObj._progress;
    const mc=maxClock||maxClockOf(m);
    const paths=collectScopePaths(stateObj,scope);
    const seenKeys=new Set();
    const frag={version:1,cells:{},counters:{}};
    let stamp=null;
    const getStamp=()=>{if(!stamp)stamp=nextStamp(mc,writer,now);return stamp;};
    for(const p of paths){
      if(!pathOK(p)||(!isCell(p)&&!isCounter(p)))continue;
      const k=JSON.stringify(p);
      if(seenKeys.has(k))continue;
      seenKeys.add(k);
      const cur=readPath(stateObj,p);
      const has=cur.has;
      const was=own(prevFlat,k);
      if(has===was&&(!has||sameVal(prevFlat[k],cur.val)))continue;
      const st=getStamp();
      if(isCounter(p)){
        const nextVal=has?num(cur.val,'counter.'+k):0;
        const oldVal=was?prevFlat[k]:0;
        const diff=has?(nextVal-oldVal):0;
        let r=m.counters[k];
        if(!has||diff<0){
          r={base:{value:nextVal,clock:st.slice(),deleted:!has},writers:{}};
        }else if(diff>0||!was){
          if(!r||r.base.deleted)r={base:{value:0,clock:r?r.base.clock.slice():ZERO.slice(),deleted:false},writers:{}};
          if(diff>0)r.writers[writer]=(own(r.writers,writer)?r.writers[writer]:0)+diff;
        }
        m.counters[k]=r;
        frag.counters[k]=clone(r);
        if(has)prevFlat[k]=nextVal;else delete prevFlat[k];
      }else{
        if(has){
          // Validate leaf value using targeted check
          cellValue(p,{value:cur.val,deleted:false});
          m.cells[k]={value:clone(cur.val),clock:st.slice(),deleted:false};
          prevFlat[k]=clone(cur.val);
        }else{
          m.cells[k]={value:null,clock:st.slice(),deleted:true};
          delete prevFlat[k];
        }
        frag.cells[k]=clone(m.cells[k]);
      }
    }
    return {state:stateObj,fragment:frag,flat:prevFlat,fullRebuild:false,maxClock:mc};
  }
  function mergeMetaInto(targetMeta,fragMeta){
    obj(targetMeta,'_progress.target');
    const outCells={};
    const outCounters={};
    if(!fragMeta)return {cells:outCells,counters:outCounters};
    obj(fragMeta,'_progress.frag');
    const fc=fragMeta.cells===undefined?{}:obj(fragMeta.cells,'_progress.cells');
    const fcnt=fragMeta.counters===undefined?{}:obj(fragMeta.counters,'_progress.counters');
    for(const k of Object.keys(fc)){
      let p;try{p=JSON.parse(k);}catch(e){throw new Error('同步字段路径格式不正确');}
      if(!pathOK(p)||!isCell(p))continue;
      const cell=obj(fc[k],'_progress.cell');
      need(clock(cell.clock),'_progress.clock');
      cellValue(p,cell);
      targetMeta.cells[k]=choose(targetMeta.cells[k],cell,p);
      outCells[k]=clone(targetMeta.cells[k]);
    }
    for(const k of Object.keys(fcnt)){
      let p;try{p=JSON.parse(k);}catch(e){throw new Error('同步字段路径格式不正确');}
      if(!pathOK(p)||!isCounter(p))continue;
      const r=obj(fcnt[k],'_progress.counter');
      obj(r.base,'_progress.base');num(r.base.value,'_progress.base.value');need(clock(r.base.clock),'_progress.base.clock');need(r.base.deleted===undefined||typeof r.base.deleted==='boolean','_progress.base.deleted');
      obj(r.writers,'_progress.writers');Object.keys(r.writers).forEach(w=>{need(safeWriterKey(w),'_progress.writerKey');num(r.writers[w],'_progress.writer');});
      targetMeta.counters[k]=mergeCounter(targetMeta.counters[k],r);
      outCounters[k]=clone(targetMeta.counters[k]);
    }
    return {cells:outCells,counters:outCounters};
  }
  function partitionMeta(meta){
    const words={},days={},recite={},kv={cells:{},counters:{}};
    const ensure=(map,k)=>{if(!own(map,k))map[k]={cells:{},counters:{}};return map[k];};
    for(const k of Object.keys(meta.cells)){
      const p=JSON.parse(k),r=meta.cells[k];
      if(p[0]==='review'||p[0]==='notebook'||(p[0]==='list'&&(p[1]==='wordbook'||p[1]==='starred'))){
        ensure(words,p[0]==='list'?p[2]:p[1]).cells[k]=clone(r);
      }else if(p[0]==='list'&&p[1]==='checkins'){
        ensure(days,p[2]).cells[k]=clone(r);
      }else if(p[0]==='recite'&&p[1]==='books'){
        ensure(recite,p[2]).cells[k]=clone(r);
      }else{
        kv.cells[k]=clone(r);
      }
    }
    for(const k of Object.keys(meta.counters)){
      const p=JSON.parse(k),r=meta.counters[k];
      if(p[0]==='stats'||p[0]==='notebook'){
        ensure(words,p[1]).counters[k]=clone(r);
      }else if(p[0]==='activity'||p[0]==='dayStats'||p[0]==='dailyCounts'){
        ensure(days,p[1]).counters[k]=clone(r);
      }else if(p[0]==='recite'&&p[1]==='books'){
        ensure(recite,p[2]).counters[k]=clone(r);
      }else{
        kv.counters[k]=clone(r);
      }
    }
    return {kv,words,days,recite};
  }
  function assembleMeta(kv,wordList,dayList,reciteList){
    const meta={version:1,cells:{},counters:{}};
    const ingest=rec=>{
      if(!rec)return;
      if(rec.cells)Object.keys(rec.cells).forEach(k=>{meta.cells[k]=clone(rec.cells[k]);});
      if(rec.counters)Object.keys(rec.counters).forEach(k=>{meta.counters[k]=clone(rec.counters[k]);});
    };
    ingest(kv);
    (wordList||[]).forEach(ingest);
    (dayList||[]).forEach(ingest);
    (reciteList||[]).forEach(ingest);
    return materialize(meta);
  }
  function materialize(meta){
    obj(meta,'_progress');need(meta.version===1,'_progress.version');obj(meta.cells,'_progress.cells');obj(meta.counters,'_progress.counters');
    const s=defaults();s.starred=[];s.review={};s.notebook={};s.activity={};s.dayStats={};s.recite={books:{}};
    let latest='';let dailyCount=0;
    Object.keys(meta.cells).sort().forEach(k=>{const r=meta.cells[k];let p;try{p=JSON.parse(k);}catch(e){throw new Error('同步字段格式不正确');}if(!pathOK(p)||!isCell(p))return;if(r.deleted)return;if(p[0]==='list'){if(r.value===true&&Array.isArray(s[p[1]]))s[p[1]].push(p[2]);}else setPath(s,p,r.value);});
    Object.keys(meta.counters).sort().forEach(k=>{const r=meta.counters[k];let p;try{p=JSON.parse(k);}catch(e){throw new Error('同步字段格式不正确');}if(!pathOK(p)||!isCounter(p))return;if(r.base.deleted)return;if(p[0]==='dailyCounts'){if(p[1]>=latest){latest=p[1];dailyCount=total(r);}}else setPath(s,p,total(r));});
    Object.keys(s.stats).forEach(w=>{const r=s.stats[w];if(plain(r)){r.seen=r.seen??0;r.correct=r.correct??0;r.wrong=r.wrong??0;}});
    Object.keys(s.dayStats).forEach(d=>{const r=s.dayStats[d];if(plain(r)){r.n=r.n??0;r.c=r.c??0;r.w=r.w??0;}});
    Object.keys(s.notebook).forEach(w=>{const r=s.notebook[w];if(plain(r)){r.count=r.count??0;r.last=r.last??'';}});
    Object.keys(s.recite.books).forEach(b=>{const r=s.recite.books[b];if(plain(r)){r.rounds=r.rounds??0;r.correct=r.correct??0;r.wrong=r.wrong??0;r.last=r.last??'';}});
    s.daily={date:latest,count:dailyCount};s.checkins.sort();const checked=validate(s);checked._progress=clone(meta);return checked;
  }
  function choose(a,b,p){
    if(!a)return clone(b);if(!b)return clone(a);
    const c=cmp(a.clock,b.clock);if(c)return clone(c>0?a:b);
    if(p&&cmp(a.clock,ZERO)===0&&!a.deleted&&!b.deleted){
      // Legacy payloads have no edit clock. A freshly created namespace must not
      // overwrite an older non-default preference merely because it was empty.
      const d=p[0]==='settings'?defaults().settings[p[1]]:['goal','streak','lastDate'].includes(p[0])?defaults()[p[0]]:undefined;
      if(d!==undefined){const ad=sameVal(a.value,d),bd=sameVal(b.value,d);if(ad!==bd)return clone(ad?b:a);}
      if(p[0]==='review'&&a.value.last!==b.value.last)return clone(a.value.last>b.value.last?a:b);
    }
    return clone(JSON.stringify(a)>JSON.stringify(b)?a:b);
  }
  function merge(a,b){
    const x=migrate(a)._progress,y=migrate(b)._progress,m={version:1,cells:{},counters:{}};
    for(const k of new Set(Object.keys(x.cells).concat(Object.keys(y.cells))))m.cells[k]=choose(x.cells[k],y.cells[k],JSON.parse(k));
    for(const k of new Set(Object.keys(x.counters).concat(Object.keys(y.counters)))){
      const l=x.counters[k],r=y.counters[k];if(!l||!r){m.counters[k]=clone(l||r);continue;}
      const c=cmp(l.base.clock,r.base.clock);if(c){m.counters[k]=clone(c>0?l:r);continue;}
      const base=choose(l.base,r.base),writers={};base.value=Math.max(l.base.value,r.base.value);
      if(l.base.deleted!==undefined||r.base.deleted!==undefined)base.deleted=!!(l.base.deleted&&r.base.deleted);
      for(const w of new Set(Object.keys(l.writers).concat(Object.keys(r.writers))))writers[w]=Math.max(own(l.writers,w)?l.writers[w]:0,own(r.writers,w)?r.writers[w]:0);
      const merged={base,writers};
      if(!base.deleted)total(merged);
      m.counters[k]=merged;
    }
    return materialize(m);
  }
  function commit(previous,candidate,writer,now,options){
    const old=migrate(previous),next=validate(candidate),m=clone(old._progress),a=flat(old),b=flat(next);let ms=Number.isSafeInteger(now)?now:Date.now(),seq=0;
    const bumpClocks=prog=>{if(!prog)return;for(const r of Object.values(prog.cells||{}).concat(Object.values(prog.counters||{}).map(c=>c&&c.base))){if(r&&clock(r.clock)){if(r.clock[0]>ms){ms=r.clock[0];seq=r.clock[1]+1;}else if(r.clock[0]===ms)seq=Math.max(seq,r.clock[1]+1);}}};
    bumpClocks(m);
    if(next._progress)bumpClocks(next._progress);
    const stamp=[ms,seq,writer];const replace=!!(options&&options.replace);
    const imported=replace&&next._progress;
    const keys=new Set([...Object.keys(a),...Object.keys(b)]);
    // Include tombstones from a backup even when this device is empty.
    if(replace)for(const meta of [m,imported])if(meta){
      for(const group of [meta.cells,meta.counters])for(const k of Object.keys(group))keys.add(k);
    }
    // A total and its breakdown share one replacement decision. Keep the
    // previous epoch only if all fields (including writer history) match.
    const resetRows={stats:new Set(),dayStats:new Set()};
    if(replace)for(const k of keys){
      const [group,id]=JSON.parse(k);
      if(own(resetRows,group) && (a[k]!==b[k] ||
          (imported&&!sameVal(m.counters[k],imported.counters[k]))))resetRows[group].add(id);
    }
    for(const k of keys){
      const has=own(b,k),was=own(a,k);if(!replace&&has===was&&sameVal(a[k],b[k]))continue;
      const p=JSON.parse(k);
      if(isCounter(p)){
        let r=m.counters[k];const diff=has?(b[k]-(was?a[k]:0)):0;
        // Replacing other fields must not invalidate concurrent increments
        // on a counter whose value and history are unchanged.
        if(replace&&has&&was&&diff===0&&(!imported||sameVal(r,imported.counters[k]))&&
           !resetRows[p[0]]?.has(p[1]))continue;
        if(replace||!has||diff<0){m.counters[k]={base:{value:has?b[k]:0,clock:stamp.slice(),deleted:!has},writers:{}};}
        else if(diff>0||!was){if(!r||r.base.deleted)r={base:{value:0,clock:r?r.base.clock.slice():ZERO.slice(),deleted:false},writers:{}};if(diff>0)r.writers[writer]=(own(r.writers,writer)?r.writers[writer]:0)+diff;m.counters[k]=r;}
      }else m.cells[k]={value:has?clone(b[k]):null,clock:stamp.slice(),deleted:!has};
    }
    return materialize(m);
  }
  const api={defaults,validate,validateMeta,migrate,merge,commit,clone,sameVal,flat,materialize,commitDelta,mergeMetaInto,partitionMeta,assembleMeta,maxClockOf};
  if(typeof module==='object'&&module.exports)module.exports=api;
  else root.ProgressState=api;
})(typeof globalThis!=='undefined'?globalThis:this);
