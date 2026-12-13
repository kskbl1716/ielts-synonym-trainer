'use strict';
// Real browser, isolated origin and synthetic progress. No production network or account.
const fs=require('fs'),path=require('path'),assert=require('node:assert/strict');
const {chromium}=require('playwright');
const root=path.resolve(__dirname,'..'),out=process.env.QA_OUTPUT||path.join(__dirname,'match-qa');
fs.mkdirSync(out,{recursive:true});
(async()=>{
 const browser=await chromium.launch({channel:'chrome',headless:true});
 const checks=[],errors=[];
 try{
  const page=await browser.newPage({viewport:{width:1280,height:960}});
  page.on('pageerror',e=>errors.push(e.message));
  await page.route('**/*',r=>{const u=new URL(r.request().url());if(u.pathname.startsWith('/assets/')){const ar=path.resolve(root,'outputs','assets'),tp=path.resolve(root,'outputs',u.pathname.slice(1));if(!tp.startsWith(ar+path.sep)||!fs.existsSync(tp))return r.abort();return r.fulfill({body:fs.readFileSync(tp),contentType:tp.endsWith('.js')?'text/javascript':tp.endsWith('.json')?'application/json':'text/plain'});}const f=u.pathname==='/'?'index.html':null;return f?r.fulfill({body:fs.readFileSync(path.join(root,'outputs',f)),contentType:'text/html'}):r.abort();});
  await page.goto('http://match.local/');
  if(await page.locator('#ob-skip').isVisible())await page.locator('#ob-skip').click();
  await page.evaluate(()=>typeof ensureAllLexicon==='function'&&ensureAllLexicon());
  const result=await page.evaluate(()=>{
   switchView('practice');
   const queue=['important','key'].map(w=>WORDS_BY_W[w]);
   const labels=new Set(queue.map(e=>practiceKey(practiceUsableSynonyms(e)[0])));
   for(const e of WORDS){const label=practiceUsableSynonyms(e)[0];if(label&&!queue.includes(e)&&!labels.has(practiceKey(label))){queue.push(e);labels.add(practiceKey(label));}if(queue.length===6)break;}
   prac={type:'match',queue,idx:0,score:0,wrongs:[],answered:false};
   $('#practice-setup').classList.add('hidden');$('#practice-result').classList.add('hidden');$('#practice-game').classList.remove('hidden');
   renderMatch();
   const before=JSON.parse(JSON.stringify(state.stats));
   function pair(w,r){const l=[...document.querySelectorAll('[data-side="l"]')].find(b=>b.dataset.w===w);matchClick(l);matchClick(r);}
   // Same visible text from another source must be accepted, in either order.
   const swapped=[...document.querySelectorAll('[data-side="r"]')].find(b=>b.dataset.key==='key');
   pair('important',swapped);
   const accepted=swapped.classList.contains('done');
   const remaining=[...document.querySelectorAll('[data-side="r"]')].find(b=>b.dataset.key==='important');
   pair('key',remaining);
   const wrongWord=queue[2].w;
   const wrongR=[...document.querySelectorAll('[data-side="r"]')].find(b=>!b.disabled&&b.dataset.key!==wrongWord);
   pair(wrongWord,wrongR);pair(wrongWord,wrongR);
   for(const e of queue.slice(2)){const r=[...document.querySelectorAll('[data-side="r"]')].find(b=>!b.disabled&&b.dataset.key===e.w);pair(e.w,r);}
   endPractice();
   return {accepted,matched:match.matched,score:prac.score,wrongs:prac.wrongs.map(e=>e.w),wrongWord,before,after:state.stats,queue:queue.map(e=>e.w),result:$('#res-score').textContent,sub:$('#res-sub').textContent,wordbook:state.wordbook};
  });
  assert.equal(result.accepted,true);assert.equal(result.matched,6);checks.push('相同同义词标签可交叉配对，剩余卡片可完成');
  assert.equal(result.score,5);assert.equal(result.result,'得分 5 / 6');assert.match(result.sub,/83%/);assert.deepEqual(result.wrongs,[result.wrongWord]);checks.push('首次错误后纠正不会变成100%，错误回顾保留');
  for(const w of result.queue){const prev=result.before[w]||{seen:0,correct:0,wrong:0},after=result.after[w];assert.equal(after.seen-prev.seen,1);assert.equal(after.wrong-prev.wrong,w===result.wrongWord?1:0);assert.equal(after.correct-prev.correct,w===result.wrongWord?0:1);}
  assert(result.wordbook.includes(result.wrongWord));checks.push('每个词只计一次，重复错误不重复扣分，错词进入生词本');
  await page.screenshot({path:path.join(out,'matching-result.png')});
  await page.reload();await page.waitForFunction(()=>window.__ieltsStorageHydrated===true);assert.equal(await page.evaluate(w=>state.stats[w].wrong,result.wrongWord),result.after[result.wrongWord].wrong);checks.push('配对进度刷新后保留');
  assert.deepEqual(errors,[]);
  fs.writeFileSync(path.join(out,'results.json'),JSON.stringify({checks,result,errors},null,2));
  console.log(JSON.stringify({passed:checks.length,checks}));
 }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
