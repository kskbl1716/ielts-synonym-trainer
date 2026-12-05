'use strict';
const fs=require('fs'),path=require('path'),vm=require('vm'),crypto=require('crypto'),assert=require('node:assert/strict');
const root=path.join(__dirname,'..'),data=require('./new-oriental-ielts.json'),reviews=require('./new-oriental-reviewed.json').pairs;
const hash=b=>crypto.createHash('sha256').update(b).digest('hex');
const words=vm.runInNewContext(fs.readFileSync(path.join(root,'outputs/words.js'),'utf8')+'\nWORDS',{}, {timeout:3000});
const old=words.slice(0,6533).map(w=>({...w,b:w.b.filter(id=>id!=='new-oriental-ielts'&&id!=='task2'&&id!=='reading')}));
assert.equal(hash(JSON.stringify(old)),'def54635735e8d5c4e2d073edf3d8415ab06feb7de2dba1a0e651a1683a5ff97','existing vocabulary content, order, grades or old book membership changed');
assert(words.length>=7869);assert.equal(new Set(words.map(w=>w.w.toLowerCase())).size,words.length);
const newWords=words.slice(6533, 7869),byWord=new Map(words.map(w=>[w.w,w]));
assert.equal(newWords.length,1336);assert(newWords.every(w=>w.p&&w.pos&&w.c));
assert(newWords.every(w=>w.d&&w.e&&w.k),'incomplete learning field');
assert.equal(data.units.length,50);assert.equal(data.units.flatMap(u=>u.words).length,3540);
assert.equal(new Set(data.units.flatMap(u=>u.words)).size,3540);
for(const [i,u] of data.units.entries()){
  assert.equal(u.id,'unit-'+String(i+1).padStart(2,'0'));assert.equal(u.order,i+1);
  for(const w of u.words)assert(byWord.get(w)?.b.includes('new-oriental-ielts'),'missing book word '+w);
}
assert.equal(words.filter(w=>w.b.includes('new-oriental-ielts')).length,3540);
assert.equal(data.units[0].words[0],'delve');assert.equal(data.units[49].words.at(-1),'solitary');
assert(reviews.length>=24);assert.equal(new Set(reviews.map(r=>r.w)).size,reviews.length);
for(const r of reviews){
  const w=byWord.get(r.w);assert.equal(w.s.length,1);assert.equal(w.s[0],r.s[0]);
  assert(r.wordnet.some(s=>s.lemmas.includes(r.w)&&s.lemmas.includes(r.s[0])),'missing common synset evidence');
  assert(w.e.includes(w.k));assert(w.note.includes('义项'));assert.equal(w.k,r.s[0]);
}
assert.equal(newWords.filter(w=>w.s.length).length,reviews.length);
const ingest=byWord.get('ingest');assert.equal(ingest.pos,'v.');assert(ingest.c.includes('摄入')&&!ingest.c.includes('导航'));
for(const name of ['stunning','accustomed','sweeping','looming','recurring','animated'])assert.equal(byWord.get(name).pos,'adj.');
const report={total:words.length,books:require('./books').BOOKS.length,bookWords:3540,units:50,reused:2204,added:newWords.length,reviewedSynonyms:reviews.length,pendingSynonyms:newWords.length-reviews.length,withoutExample:newWords.filter(w=>!w.e).length,withoutEnglishDefinition:newWords.filter(w=>!w.d).length,originalWordsUnchanged:true,sourceHash:data.provenance.sourceSha256};
console.log('PASS New Oriental data '+JSON.stringify(report));
