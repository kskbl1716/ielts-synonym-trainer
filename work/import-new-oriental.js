'use strict';
// 一次性导入已核对的编译词表。正常构建只读取保存后的 JSON，不需要原文件或网络。
// node work/import-new-oriental.js /path/to/personal-books.json /path/to/en_50k.txt
const fs=require('fs'),path=require('path'),vm=require('vm'),crypto=require('crypto'),assert=require('node:assert/strict');
const root=path.join(__dirname,'..');
const [sourceFile,freqFile]=process.argv.slice(2);
if(!sourceFile||!freqFile)throw new Error('Provide personal-books.json and en_50k.txt paths');
const sha=b=>crypto.createHash('sha256').update(b).digest('hex');
const bytes=fs.readFileSync(sourceFile);
assert.equal(sha(bytes),'3de5ec75b919ca8d42c9b2ff2ecd7bb34a8234b91f42e4054fdb6481238b6f2d','unexpected source version');
const source=JSON.parse(bytes).books.find(b=>b.id==='new-oriental-ielts');
assert(source&&source.words.length===3540&&source.units.length===50,'wrong book');
const current=vm.runInNewContext(fs.readFileSync(path.join(root,'words.js'),'utf8')+'\nWORDS',{}, {timeout:3000});
const baseline=current.filter(w=>!w.b.includes(source.id)||w.b.some(id=>id!==source.id));
assert.equal(baseline.length,6533,'baseline changed: review importer before reusing');
const key=s=>s.trim().toLowerCase();
const known=new Map(baseline.map(w=>[key(w.w),w.w]));
const freq=fs.readFileSync(freqFile),ranks=new Map();
freq.toString().trim().split(/\r?\n/).forEach((line,i)=>{const word=line.split(' ')[0];if(!ranks.has(word))ranks.set(word,i+1);});
const reviewed=require('./new-oriental-reviewed.json');
const reviews=new Map(reviewed.pairs.map(r=>[r.w,r]));
function additions(name){return new Map(fs.readFileSync(path.join(__dirname,name),'utf8').trim().split(/\r?\n/).map(line=>{const at=line.indexOf('\t');assert(at>0,'invalid supplement row');return [line.slice(0,at),line.slice(at+1)];}));}
const definitions=additions('new-oriental-definitions.tsv'),examples=additions('new-oriental-examples.tsv');
// 修正旧词典对屈折形式的机械还原及缩写误配；例句由本站编写。
const corrections={
  delve:{pos:'v.',c:'深入探究；挖掘',d:'to investigate a subject in depth or dig into something'},
  ingest:{pos:'v.',c:'摄入；吞入',d:'to take food or another substance into the body',p:'ɪnˈdʒest',e:'Children may ingest harmful substances by accident.'},
  refurbishment:{p:'ˌriːˈfɜːbɪʃmənt'},
  stunning:{pos:'adj.',c:'令人惊艳的；令人震惊的',d:'extremely impressive or surprising',e:'The gallery offers a stunning view of the coast.'},
  accustomed:{pos:'adj.',c:'习惯于的',d:'familiar with something through repeated experience',e:'The workers are accustomed to the cold weather.'},
  sweeping:{pos:'adj.',c:'广泛的；影响深远的',d:'affecting many people or many parts of a system',e:'The council announced sweeping changes to its transport policy.'},
  stranding:{pos:'n.',c:'搁浅；受困',d:'an event in which a vessel or animal becomes stuck on shore',e:'The stranding of several whales prompted a rescue effort.'},
  looming:{pos:'adj.',c:'逼近的；即将发生而令人担忧的',d:'approaching and causing concern',e:'The region faces a looming water shortage.'},
  recurring:{pos:'adj.',c:'反复出现的',d:'happening again at intervals',e:'The report identifies a recurring problem with the equipment.'},
  animated:{pos:'adj.',c:'生动的；活跃的',d:'full of energy and interest',e:'The proposal led to an animated discussion.'},
  terms:{pos:'n. pl.',c:'条件；条款；术语',d:'conditions of an agreement; words used in a particular subject',e:'Both parties agreed to the terms of the contract.'},
  stint:{pos:'n. / v.',c:'一段工作时间；限制用量'},
  assistantship:{pos:'n.',c:'助教或助研职位；相应资助'},
  decouple:{pos:'v.',c:'分离；解除耦合'},
  aeration:{pos:'n.',c:'通气；曝气'},
  ethereal:{pos:'adj.',c:'轻盈飘逸的；超凡脱俗的'},
  compulsively:{pos:'adv.',c:'难以自控地；强迫性地'},
  boulder:{pos:'n.',c:'巨石；大圆石'},
  trek:{pos:'n. / v.',c:'长途跋涉'},
  victimise:{pos:'v.',c:'使受害；不公平地对待'},
  antiseptic:{pos:'adj. / n.',c:'抗菌的；防感染的；消毒剂'}
};
const entries=[];
for(const word of source.words){
  if(known.has(key(word.head)))continue;
  const w=word.head,rank=ranks.get(key(w));
  const e=(word.examples||[]).find(x=>typeof x==='string'&&x.toLowerCase().includes(key(w)))||'';
  const entry={t:'core',w,s:[],c:word.zh.trim(),e,k:e?w:'',p:word.ipa||'',pos:word.pos,d:word.en||'',z:'l',lv:rank===undefined?3:rank<=2500?1:rank<=9000?2:3,b:[source.id],note:''};
  Object.assign(entry,corrections[w]||{});
  if(corrections[w]?.e)entry.k=w;
  const review=reviews.get(w);
  if(review)for(const field of ['s','c','pos','d','e','k','note'])entry[field]=review[field];
  if(!entry.d&&definitions.has(w))entry.d=definitions.get(w);
  if(!entry.e&&examples.has(w)){entry.e=examples.get(w);entry.k=w;}
  assert(entry.c&&entry.pos&&entry.p&&entry.d&&entry.e,'missing learning field: '+w);
  entries.push(entry);known.set(key(w),w);
}
assert.equal(entries.length,1336);
const units=source.units.map(u=>({id:u.id,title:u.title,order:u.order,words:u.words.map(w=>{assert(known.has(key(w)),'missing unit word');return known.get(key(w));})}));
assert.equal(new Set(units.flatMap(u=>u.words)).size,3540);
const provenance={importDate:'2026-10-25',bookId:source.id,source:'WordCatcher v0.16.0 resources/personal-books.json (catalog import 2026-09-19)',url:'https://github.com/kskbl1716/word-catcher-releases/releases/tag/v0.16.0',sourceSha256:sha(bytes),frequency:{url:'https://github.com/hermitdave/FrequencyWords/blob/master/content/2018/en/en_50k.txt',sha256:sha(freq),license:'CC-BY-SA-4.0; only new word difficulty derived from rank'},synonymReview:'new-oriental-reviewed.json',supplements:{definitions:'123 site-authored English definitions; model review, not human editorial sign-off',examples:'175 site-authored example sentences; model review, not human editorial sign-off'},phoneticChecks:['https://dictionary.cambridge.org/dictionary/english/refurbishment','https://dictionary.cambridge.org/us/pronunciation/english/ingest'],corrections:Object.keys(corrections),contentTerms:'Original vocabulary resources retain their source terms; not covered by the application MIT license'};
fs.writeFileSync(path.join(__dirname,'new-oriental-ielts.json'),JSON.stringify({provenance,units,entries},null,2)+'\n');
console.log(JSON.stringify({added:entries.length,reused:3540-entries.length,units:units.length,reviewedSynonyms:entries.filter(w=>w.s.length).length,withoutExample:entries.filter(w=>!w.e).length}));
