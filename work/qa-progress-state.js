'use strict';
const P=require('./progress-state.js'),assert=require('node:assert/strict');
let checks=0;const ok=(name,fn)=>{fn();checks++;console.log('PASS '+name)};
const copy=x=>JSON.parse(JSON.stringify(x));
function answer(s,w){s=copy(s);const r=Object.hasOwn(s.stats,w)?s.stats[w]:{seen:0,correct:0,wrong:0};r.seen++;r.correct++;s.stats[w]=r;s.daily={date:'2026-10-25',count:s.daily.count+1};return s;}
ok('legacy numeric baseline 9 vs 10 is 10',()=>{const a=P.defaults(),b=P.defaults();a.stats.x={seen:9,correct:9,wrong:0};b.stats.x={seen:10,correct:10,wrong:0};assert.equal(P.merge(a,b).stats.x.correct,10);});
ok('fresh namespace preserves legacy non-default settings and later review dates',()=>{const cloud=P.defaults();cloud.settings.theme='light';cloud.goal=40;cloud.review={x:{int:1,next:'2026-10-25',lapses:2,last:'2026-10-25'}};const fresh=P.defaults();fresh.review={x:{int:30,next:'2026-11-24',lapses:0,last:'2026-10-24'}};const merged=P.merge(cloud,fresh);assert.equal(merged.settings.theme,'light');assert.equal(merged.goal,40);assert.equal(merged.review.x.last,'2026-10-25');});
ok('same-word independent increments sum, repeat merge idempotent',()=>{const base=P.migrate(P.defaults()),a=P.commit(base,answer(base,'thesis'),'a',10),b=P.commit(base,answer(base,'thesis'),'b',10);let m=P.merge(a,b);assert.equal(m.stats.thesis.correct,2);assert.equal(m.daily.count,2);assert.equal(P.merge(m,a).stats.thesis.correct,2);assert.deepEqual(P.merge(a,b),P.merge(b,a));});
ok('legacy shared history never doubles; new increments do',()=>{let base=P.defaults();base.stats.thesis={seen:10,correct:9,wrong:1};base=P.migrate(base);const a=P.commit(base,answer(base,'thesis'),'a',10),b=P.commit(base,answer(base,'thesis'),'b',10);assert.equal(P.merge(a,b).stats.thesis.seen,12);assert.equal(P.merge(a,b).stats.thesis.correct,11);});
ok('remove list member survives stale replica; re-add wins',()=>{let base=P.defaults();base.starred=['prototype'];base=P.migrate(base);const a=copy(base);a.starred=[];const removed=P.commit(base,a,'a',10);assert.deepEqual(P.merge(base,removed).starred,[]);const b=copy(removed);b.starred=['prototype'];assert.deepEqual(P.merge(base,P.commit(removed,b,'b',11)).starred,['prototype']);});
ok('default setting and same-day shorter review win by precise clock',()=>{let base=P.defaults();base.settings.theme='light';base.review={x:{int:30,next:'2026-11-24',lapses:0,last:'2026-10-25'}};base=P.migrate(base);const next=copy(base);next.settings.theme='dark';next.review.x={int:1,next:'2026-10-25',lapses:1,last:'2026-10-25'};const committed=P.commit(base,next,'a',30),m=P.merge(base,committed);assert.equal(m.settings.theme,'dark');assert.equal(m.review.x.int,1);assert.equal(m.review.x.lapses,1);});
ok('restore lower counts resets epoch, stale writer cannot resurrect',()=>{const base=P.commit(P.defaults(),answer(P.defaults(),'thesis'),'a',10);const restore=P.commit(base,P.defaults(),'a',20,{replace:true});assert.equal(P.merge(base,restore).stats.thesis,undefined);assert.equal(P.merge(base,restore).daily.count,0);});
ok('all supported font sizes and real prototype word survive',()=>{for(const font of ['xs','s','m','l','xl']){const s=answer(P.defaults(),'prototype');s.settings.font=font;s.starred=['prototype'];assert.equal(P.validate(P.commit(P.defaults(),s,'x',20)).settings.font,font);}assert.equal(P.commit(P.defaults(),answer(P.defaults(),'constructor'),'x',20).stats.constructor.seen,1);});
ok('bad fields and metadata cannot bypass structure validation',()=>{for(const patch of [{stats:{thesis:null}},{wordbook:{}},{settings:{font:'gigantic'}},{review:{x:{int:-1,next:'',last:'',lapses:0}}}])assert.throws(()=>P.validate({...P.defaults(),...patch}));for(const path of [['stats'],['settings'],['stats','thesis','correct']]){const s=P.defaults();s._progress={version:1,cells:{[JSON.stringify(path)]:{clock:[1,0,'x'],value:null}},counters:{}};assert.throws(()=>P.migrate(s));}const bad=P.migrate(P.defaults());bad._progress.cells[JSON.stringify(['review','thesis'])]={clock:[1,0,'x'],value:null};assert.throws(()=>P.migrate(bad));});
ok('invalid calendar dates rejected',()=>{for(const d of ['2026-99-99','2026-02-30','2025-02-29']){const s=P.defaults();s.daily.date=d;assert.throws(()=>P.validate(s));}const s=P.defaults();s.daily.date='2024-02-29';assert.equal(P.validate(s).daily.date,'2024-02-29');});
ok('counter overflow rejected before rendering',()=>{let s=P.migrate(answer(P.defaults(),'thesis'));s._progress.counters['["stats","thesis","seen"]'].writers={x:Number.MAX_SAFE_INTEGER};assert.throws(()=>P.migrate(s));});
ok('backup roundtrip retains metadata and merge invariants',()=>{const a=P.commit(P.defaults(),answer(P.defaults(),'prototype'),'a',30);assert.deepEqual(P.migrate(P.validate(JSON.parse(JSON.stringify(a)))),a);});
ok('unchanged replacement keeps same-word peer edits exactly once',()=>{
  const seed=P.commit(P.defaults(),answer(P.defaults(),'word'),'a',1);
  const snap=P.commit(seed,copy(seed),'a',2,{replace:true});
  const peer=P.commit(seed,answer(seed,'word'),'b',3);
  assert.equal(P.merge(P.merge(snap,peer),peer).stats.word.seen,2);
});
ok('a reset backup copied onto a fresh device retains its deletions',()=>{
  const seed=P.commit(P.defaults(),answer(P.defaults(),'word'),'a',1);
  const reset=P.commit(seed,P.defaults(),'a',2,{replace:true});
  const fresh=P.commit(P.defaults(),copy(reset),'b',3,{replace:true});
  assert.equal(P.merge(fresh,seed).stats.word,undefined);
});
ok('replace all related counts together even when one field is unchanged',()=>{
  const date='2026-10-25';
  const seed=P.migrate({...P.defaults(),stats:{word:{seen:10,correct:8,wrong:2}},
    dayStats:{[date]:{n:10,c:8,w:2}}});
  const backup={...P.defaults(),stats:{word:{seen:9,correct:8,wrong:1}},
    dayStats:{[date]:{n:9,c:8,w:1}}};
  const restored=P.commit(seed,backup,'a',20,{replace:true});
  const edited=answer(seed,'word');
  edited.dayStats[date]={n:11,c:9,w:2};
  const peer=P.commit(seed,edited,'b',30);
  for(const result of [P.merge(peer,restored),P.merge(restored,peer)]){
    assert.deepEqual(result.stats.word,backup.stats.word);
    assert.deepEqual(result.dayStats[date],backup.dayStats[date]);
    const later=P.commit(result,answer(result,'word'),'b',40);
    assert.deepEqual(P.merge(later,peer).stats.word,{seen:10,correct:9,wrong:1});
  }
});
ok('equal totals with changed writer history replace the entire word',()=>{
  const base=P.migrate({...P.defaults(),stats:{word:{seen:1,correct:1,wrong:0}}});
  const backup=copy(base);
  const counter=backup._progress.counters['["stats","word","correct"]'];
  counter.base.value=0;counter.writers={old:1};
  const restored=P.commit(base,backup,'owner',10,{replace:true});
  const peer=P.commit(base,answer(base,'word'),'peer',11);
  assert.deepEqual(P.merge(restored,peer).stats.word,backup.stats.word);
});
console.log(JSON.stringify({checks}));
