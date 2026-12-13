'use strict';
// 专用临时浏览器；拦截全部真实网络请求；不会读取日常浏览器或云端数据。
const fs=require('fs'),path=require('path'),assert=require('node:assert/strict');
const {chromium}=require('playwright');
const root=path.join(__dirname,'..'),out=process.env.QA_OUTPUT||path.join(__dirname,'content-qa');
fs.mkdirSync(out,{recursive:true});
function contrast(a,b){
  function lum(c){const x=c.match(/[\d.]+/g).slice(0,3).map(Number).map(v=>{v/=255;return v<=0.04045?v/12.92:((v+0.055)/1.055)**2.4;});return .2126*x[0]+.7152*x[1]+.0722*x[2];}
  const x=lum(a),y=lum(b);return (Math.max(x,y)+.05)/(Math.min(x,y)+.05);
}
(async()=>{
  const browser=await chromium.launch({channel:'chrome',headless:true});
  const evidence={checks:[],colors:[],errors:[]};
  const pass=name=>evidence.checks.push(name);
  try{
    const context=await browser.newContext({viewport:{width:1440,height:1100}}),page=await context.newPage();
    page.on('pageerror',e=>evidence.errors.push(e.message));
    await page.route('**/*',route=>{
      const u=new URL(route.request().url());
      if(u.pathname.startsWith('/assets/')){
        const ar=path.resolve(root,'outputs','assets'),tp=path.resolve(root,'outputs',u.pathname.slice(1));
        if(!tp.startsWith(ar+path.sep)||!fs.existsSync(tp))return route.abort();
        return route.fulfill({contentType:tp.endsWith('.js')?'text/javascript':tp.endsWith('.json')?'application/json':'text/plain',body:fs.readFileSync(tp)});
      }
      const name=u.pathname==='/'?'index.html':null;
      return name?route.fulfill({contentType:'text/html',body:fs.readFileSync(path.join(root,'outputs',name))}):route.abort();
    });
    await page.goto('http://127.0.0.1:9341/',{waitUntil:'load'});
    if(await page.locator('#ob-skip').isVisible())await page.locator('#ob-skip').click();
    await page.evaluate(()=>typeof ensureAllLexicon==='function'&&ensureAllLexicon());
    await page.evaluate(()=>{state.stats.thesis={seen:4,correct:3,wrong:1};state.stats['saved-progress']={seen:9,correct:8,wrong:1};state.wordbook=['thesis'];saveState();});
    await page.reload({waitUntil:'load'});
    await page.waitForFunction(()=>window.__ieltsStorageHydrated===true);
    await page.evaluate(()=>typeof ensureAllLexicon==='function'&&ensureAllLexicon());
    assert.equal(await page.evaluate(()=>state.stats.thesis.seen),4);pass('旧格式进度重新加载保留');
    await page.locator('.tab[data-view="stats"]').click();
    await page.locator('.subtab[data-view="settings"]').click();
    await page.locator('#set-theme [data-v="dark"]').click();
    await page.waitForTimeout(550);
    let colors=await page.evaluate(()=>[...document.querySelectorAll('#set-theme .chip,#set-font .chip')].map(e=>{const s=getComputedStyle(e);return {text:e.textContent,on:e.classList.contains('on'),color:s.color,bg:s.backgroundColor,border:s.borderColor};}));
    const selected=colors.find(x=>x.on),normal=colors.find(x=>!x.on);
    assert.notEqual(selected.bg,normal.bg);assert.notEqual(selected.border,normal.border);
    for(const c of colors)assert(contrast(c.color,c.bg)>=4.5,c.text+' contrast');
    evidence.colors.push(...colors);pass('深色主题与字号选中状态可见，文字对比度达4.5');
    await page.locator('.panel').filter({has:page.locator('#set-theme')}).screenshot({path:path.join(out,'dark-settings-fixed.png')});
    await page.locator('#set-theme [data-v="auto"]').click();
    await page.emulateMedia({colorScheme:'dark'});await page.waitForFunction(()=>document.documentElement.dataset.theme==='dark');
    await page.emulateMedia({colorScheme:'light'});await page.waitForFunction(()=>document.documentElement.dataset.theme==='light');
    await page.locator('#set-theme [data-v="dark"]').click();
    await page.emulateMedia({colorScheme:'dark'});await page.emulateMedia({colorScheme:'light'});
    assert.equal(await page.locator('html').getAttribute('data-theme'),'dark');pass('跟随系统动态切换，手动主题不被旧监听覆盖');
    await page.locator('#set-layout [data-v="mobile"]').click();
    await page.setViewportSize({width:1200,height:900});assert.equal(await page.locator('html').getAttribute('data-layout'),'mobile');
    await page.locator('#set-layout [data-v="auto"]').click();
    await page.setViewportSize({width:390,height:844});await page.waitForFunction(()=>document.documentElement.dataset.layout==='mobile');
    pass('手机自动布局和手动布局切换');
    await page.locator('.panel').filter({has:page.locator('#set-theme')}).screenshot({path:path.join(out,'mobile-dark-settings-fixed.png')});
    await page.setViewportSize({width:1440,height:1100});
    await page.locator('#set-theme [data-v="light"]').click();
    await page.waitForTimeout(550);
    const light=await page.evaluate(()=>{const a=getComputedStyle(document.querySelector('#p-types .type-card.sel'));return {bg:a.backgroundColor,expected:getComputedStyle(document.documentElement).getPropertyValue('--primary-l').trim()};});
    assert.equal(light.bg,'rgb(233, 238, 248)');pass('浅色模式的题型选中样式未被深色规则覆盖');
    await page.locator('#set-theme [data-v="dark"]').click();
    await page.waitForTimeout(550);
    async function question(word,dir,type='syn'){
      await page.evaluate(({word,dir,type})=>{
        switchView('practice');pDir=dir;pType=type;
        prac={type,dir,count:1,queue:[WORDS_BY_W[word]],idx:0,score:0,wrongs:[],answered:false};
        $('#practice-setup').classList.add('hidden');$('#practice-result').classList.add('hidden');$('#practice-game').classList.remove('hidden');
        const random=Math.random;Math.random=()=>0;
        try{renderQuestion();}finally{Math.random=random;}
      },{word,dir,type});
      return page.evaluate(()=>({...prac.q}));
    }
    let q=await question('thesis','forward');assert.equal(q.mode,'gap');assert.equal(q.correct,'dissertation');
    assert.equal(await page.locator('.syn-q-ex-text').textContent(),'📝 Her _____ examines urban transport.');
    assert.equal(await page.locator('.syn-q-ex .sentence-speak').count(),0);
    await page.locator('.q-card').screenshot({path:path.join(out,'thesis-gap-fixed.png')});
    await page.locator('.opt').filter({hasText:'dissertation'}).click();
    assert((await page.locator('#feedback').textContent()).includes('thesis → dissertation'));
    assert.equal(await page.evaluate(()=>state.stats.thesis.seen),5);
    await page.evaluate(()=>answer(document.querySelector('.opt.correct')));
    assert.equal(await page.evaluate(()=>state.stats.thesis.seen),5);assert.equal(await page.evaluate(()=>synCombo),1);
    pass('thesis 正向挖空不泄露答案，重复作答不重复记分');
    q=await question('thesis','reverse');assert.equal(q.mode,'sentence');assert.equal(q.shown,'dissertation');
    assert.equal(await page.locator('.syn-q-ex mark').textContent(),'dissertation');
    await page.locator('.opt').filter({hasText:'thesis'}).click();
    assert((await page.locator('#feedback').textContent()).includes('dissertation → thesis'));pass('反向题高亮与解释对应实际题干');
    q=await question('engineer','reverse');assert.equal(q.shown,'technician');assert.equal(q.correct,'engineer');
    await page.locator('.opt:not([data-opt="engineer"])').first().click();
    const feedback=await page.locator('#feedback').textContent();assert(feedback.includes('technician'));assert(!feedback.includes('engineer = engineer'));assert(feedback.includes('语境限定'));
    await page.waitForTimeout(550);
    colors=await page.evaluate(()=>[...document.querySelectorAll('.opt.correct,.opt.wrong,#feedback')].map(e=>{const s=getComputedStyle(e);return {text:e.textContent,color:s.color,bg:s.backgroundColor};}));
    for(const c of colors)assert(contrast(c.color,c.bg)>=4.5,'answer feedback contrast');
    evidence.colors.push(...colors);await page.locator('.q-card').screenshot({path:path.join(out,'engineer-feedback-fixed.png')});pass('工程师词条、答错解释及深色对错反馈');
    for(const dir of ['forward','reverse']){
      q=await question('decorative',dir);assert.equal(q.mode,'word');assert.equal(await page.locator('.syn-q-ex').count(),0);
      assert((await page.locator('.syn-q-hint').textContent()).includes('例句答后显示'));
    }
    pass('非匹配例句使用词义辨识题，答题前不显示错配例句');
    await page.evaluate(()=>{window.__qaSpoken=[];speak=text=>window.__qaSpoken.push(text);});
    q=await question('decorative','forward','listen');assert.equal(q.audioKind,'word');assert.equal(q.audioText,'decorative');
    await page.locator('#play-btn').click();assert.equal(await page.evaluate(()=>window.__qaSpoken.at(-1)),'decorative');
    q=await question('engineer','forward','listen');assert.equal(q.audioKind,'sentence');assert.equal(q.correct,'technician');
    await page.locator('#play-btn').click();assert.equal(await page.evaluate(()=>window.__qaSpoken.at(-1)),'A technician checked the wiring.');pass('听力题实际朗读内容与问题类型一致');
    q=await question('engineer','reverse','mcq');assert.equal(q.shown,'technician');assert.equal(q.correct,'engineer');pass('普通反向选择题复用修正的词库关系');
    await page.waitForTimeout(500);assert.deepEqual(evidence.errors,[]);pass('快速切题后旧听力定时器不再播放或报错');
    await page.locator('.opt').filter({hasText:'engineer'}).click();
    await page.locator('#next-btn').click();assert(await page.locator('#practice-result').isVisible());
    await page.locator('#res-back').click();assert(await page.locator('#practice-setup').isVisible());pass('提交答案、完成结算与返回练习设置');
    await page.locator('#p-types label').filter({has:page.locator('input[value="syn"]')}).click();
    await page.locator('#p-dirs [data-dir="mixed"]').click();
    await page.locator('#p-start').click();assert.equal(await page.locator('#quiz-body .opt').count(),4);
    await page.locator('.opt').first().click();await page.keyboard.press(' ');assert.equal(await page.evaluate(()=>prac.idx),1);pass('实际开始按钮、混合方向与键盘下一题');
    await page.locator('#quiz-quit').click();
    await page.reload({waitUntil:'load'});
    await page.waitForFunction(()=>window.__ieltsStorageHydrated===true);
    assert.deepEqual(await page.evaluate(()=>state.stats['saved-progress']),{seen:9,correct:8,wrong:1});pass('完成练习后旧词条进度保持，刷新可恢复');
    assert.deepEqual(evidence.errors,[]);pass('页面无未捕获脚本异常');
    fs.writeFileSync(path.join(out,'browser-results.json'),JSON.stringify(evidence,null,2));
    console.log('PASS browser '+JSON.stringify(evidence.checks));
  }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exit(1);});
