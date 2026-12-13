'use strict';
// 全词库出题约束回归。不会打开浏览器、登录、修改学习进度或写回词库。
const fs=require('fs'),path=require('path'),vm=require('vm'),assert=require('node:assert/strict');
const {reconstructWordsFromShards}=require('./qa-lexicon-loader.js');
const root=path.join(__dirname,'..');
const html=fs.readFileSync(path.join(root,'outputs/index.html'),'utf8');
const {words}=reconstructWordsFromShards(root);
const data='const WORDS='+JSON.stringify(words)+';';
const features=fs.readFileSync(path.join(__dirname,'features.js'),'utf8');
const helpers=features.slice(features.indexOf('function practiceKey('),features.indexOf('function renderSyn('));
assert(helpers.includes('function makeSynQuestion('),'missing question factory');
const shuffle=html.slice(html.indexOf('function shuffle('),html.indexOf('function todayStr('));
assert(shuffle.includes('Math.random'),'missing shuffle');
const context=vm.createContext({});
vm.runInContext(data+'\n'+shuffle+'\n'+helpers,context,{timeout:5000});
const result=vm.runInContext(`(function(){
  const stats={entries:WORDS.length,pairs:0,questionCases:0,excludedPairs:0,gap:0,sentence:0,word:0};
  function check(ok,message){if(!ok)throw new Error(message);}
  check(WORDS.length>=7869,'word count shrank');
  check(new Set(WORDS.map(w=>practiceKey(w.w))).size===WORDS.length,'duplicate word IDs');
  check(!WORDS.find(w=>w.w==='engineer').s.some(s=>['planner','designer'].includes(s)),'engineer bad pair remains');
  for(const w of WORDS){
    check(!w.s.some(s=>practiceKey(s)===practiceKey(w.w)),'self synonym: '+w.w);
    for(const s of practiceSynonyms(w)){
      stats.pairs++;
      if(practiceSpan(s,w.w)||practiceSpan(w.w,s)){stats.excludedPairs++;continue;}
      for(const forward of [true,false]){
        const q=makeSynQuestion(w,forward,s);
        check(q,'question unavailable: '+w.w+' / '+s);
        check(practiceOptionsValid(q),'invalid options: '+w.w);
        check(!practiceSpan(q.promptExample,q.correct),'answer leaked: '+w.w+' / '+s);
        check(!q.promptExample || q.mode!=='word','example shown in vocabulary mode');
        if(q.mode==='gap')check(q.promptExample.includes('_____')&&!q.promptKeyword,'gap mismatch');
        if(q.mode==='sentence')check(q.promptKeyword===q.shown&&!!practiceSpan(q.promptExample,q.shown),'highlight mismatch');
        const siblings=new Set([w.w].concat(w.s).map(practiceKey));
        check(q.opts.filter(o=>o!==q.correct).every(o=>!siblings.has(practiceKey(o))),'sibling synonym used as distractor: '+w.w);
        stats.questionCases++;stats[q.mode]++;
      }
    }
  }
  const thesis=WORDS.find(w=>w.w==='thesis');
  const q=makeSynQuestion(thesis,true,'dissertation');
  check(q.mode==='gap'&&q.correct==='dissertation','thesis regression');
  const reverse=makeSynQuestion(thesis,false,'dissertation');
  check(reverse.shown==='dissertation'&&reverse.correct==='thesis','reverse regression');
  check(!makeSynQuestion({w:'same',s:['same']},true),'empty source must not create self question');
  return stats;
})()`,context,{timeout:60000});
assert(result.questionCases>30000,'insufficient coverage');
// 内联代码语法与外置词库分别检查，不执行页面初始化。
for(const m of html.matchAll(/<script(?:\s[^>]*)?>([\s\S]*?)<\/script>/g)){
  if(m[0].startsWith('<script type="application/ld+json"'))continue;
  new vm.Script(m[1]);
}
console.log('PASS content constraints '+JSON.stringify(result));
