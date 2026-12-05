/* Persistence runtime: journal keys are authoritative; the main key is a cache.
 * Each tab atomically replaces its own journal, so two synchronous snapshots can
 * never erase the other tab's persisted answers. Import/remote acceptance writes
 * the main key atomically and keeps prior journals for convergent recovery.
 */
let DB_KEY = 'ielts-syn-trainer-v1';
const PROGRESS_GUEST_KEY = DB_KEY;
const progressClone = x=>(typeof ProgressState!=='undefined'&&ProgressState.clone)?ProgressState.clone(x):JSON.parse(JSON.stringify(x));
// A cloned/opened tab copies sessionStorage, so writer identity must be unique
// per Document. Journals intentionally remain recoverable across reloads.
const PROGRESS_WRITER = 'tab-'+(globalThis.crypto&&crypto.randomUUID?crypto.randomUUID():Date.now().toString(36)+'-'+Math.random().toString(36).slice(2));
function defaultState(){ return ProgressState.defaults(); }
function progressNamespaceSnapshot(key){
  const raw=localStorage.getItem(key);
  let current=raw?ProgressState.migrate(JSON.parse(raw)):ProgressState.migrate(defaultState());
  const prefix=key+':journal:';
  const keys=[];for(let i=0;i<localStorage.length;i++){const k=localStorage.key(i);if(k&&k.startsWith(prefix))keys.push(k);}
  keys.sort();
  const journals=[];
  for(const k of keys){const value=localStorage.getItem(k);if(value){current=ProgressState.merge(current,JSON.parse(value));journals.push([k,value]);}}
  return {state:current,journals};
}
function progressNamespaceRead(key){
  return progressNamespaceSnapshot(key).state;
}
function compactProgressJournals(journals,keepKey){
  if(typeof localStorage.removeItem!=='function'||!Array.isArray(journals)||!journals.length)return;
  for(const pair of journals){
    const k=pair[0],seen=pair[1];
    if(keepKey&&k===keepKey)continue;
    try{if(localStorage.getItem(k)===seen)localStorage.removeItem(k);}catch(e){}
  }
}
function progressBackupLegacy(key){
  const raw=localStorage.getItem(key);if(!raw)return;
  const parsed=JSON.parse(raw);
  if(!parsed._progress&&!localStorage.getItem(key+':legacy-backup'))localStorage.setItem(key+':legacy-backup',raw);
}
function loadState(){
  try { const restored=progressNamespaceRead(DB_KEY);try{progressBackupLegacy(DB_KEY);}catch(e){toast('旧版进度已读取，但恢复副本保存失败，请导出备份');}return restored; }
  catch(e){toast('本机进度读取失败，原文件已保留，请勿重置数据');return null;}
}
let state = loadState() || ProgressState.migrate(defaultState());
let progressSnapshot = progressClone(state);
let progressDirtyPending = false;
let progressNamespaceGeneration = 0;
function saveState(){
  let committed,merged=null,touchedStale=false;
  const journalKey=DB_KEY+':journal:'+PROGRESS_WRITER;
  try {
    committed=ProgressState.commit(progressSnapshot,state,PROGRESS_WRITER,Date.now());
    const snap=progressNamespaceSnapshot(DB_KEY);
    merged=ProgressState.merge(snap.state,committed);
    const serialized=JSON.stringify(merged);
    // This single authoritative write must succeed before claiming durability.
    try{
      localStorage.setItem(journalKey,serialized);
    }catch(firstErr){
      const stale=snap.journals.filter(pair=>pair[0]!==journalKey);
      if(!stale.length||typeof localStorage.removeItem!=='function')throw firstErr;
      let dbSaved=false;
      try{
        localStorage.setItem(DB_KEY,serialized);
        dbSaved=localStorage.getItem(DB_KEY)===serialized;
      }catch(dbErr){
        for(let i=0;i<stale.length&&!dbSaved;i++){
          const k=stale[i][0],seen=stale[i][1];
          try{if(localStorage.getItem(k)===seen){localStorage.removeItem(k);touchedStale=true;}}catch(rmErr){}
          try{
            localStorage.setItem(DB_KEY,serialized);
            dbSaved=localStorage.getItem(DB_KEY)===serialized;
          }catch(retryDbErr){}
        }
      }
      if(!dbSaved)throw firstErr;
      compactProgressJournals(stale,journalKey);
      try{localStorage.setItem(journalKey,serialized);}catch(retryErr){ /* DB_KEY already holds merged */ }
    }
    state=merged;progressSnapshot=progressClone(merged);progressDirtyPending=false;
    try{
      localStorage.setItem(DB_KEY,serialized);
      if(localStorage.getItem(DB_KEY)===serialized)compactProgressJournals(snap.journals,journalKey);
    }catch(e){ /* journal already durable */ }
    return true;
  }catch(e){
    // Keep the entire answer in memory for export/retry. Updating the snapshot
    // to its component representation prevents the retry from counting it twice.
    if(touchedStale&&merged){state=merged;progressSnapshot=progressClone(merged);}
    else if(committed){state=committed;progressSnapshot=progressClone(committed);}
    progressDirtyPending=true;
    toast('保存失败：进度暂留本页，请导出备份；请勿刷新或关闭页面');return false;
  }
}
function acceptProgressState(candidate){
  try{
    const pending=ProgressState.commit(progressSnapshot,state,PROGRESS_WRITER,Date.now());
    const snap=progressNamespaceSnapshot(DB_KEY);
    const merged=ProgressState.merge(ProgressState.merge(snap.state,pending),ProgressState.migrate(candidate));
    const serialized=JSON.stringify(merged);
    localStorage.setItem(DB_KEY,serialized);
    if(localStorage.getItem(DB_KEY)===serialized)compactProgressJournals(snap.journals);
    state=merged;progressSnapshot=progressClone(merged);progressDirtyPending=false;return true;
  }catch(e){toast('保存失败：浏览器存储不可用，原进度已保留');return false;}
}
function replaceProgressState(candidate){
  try{
    // A deliberate restore is a reset epoch; accepting cloud merges never resets it.
    const snap=progressNamespaceSnapshot(DB_KEY);
    const latest=ProgressState.merge(snap.state,progressSnapshot);
    const restored=ProgressState.commit(latest,ProgressState.validate(candidate),PROGRESS_WRITER,Date.now(),{replace:true});
    const serialized=JSON.stringify(restored);
    localStorage.setItem(DB_KEY,serialized);
    if(localStorage.getItem(DB_KEY)===serialized)compactProgressJournals(snap.journals);
    state=restored;progressSnapshot=progressClone(restored);progressDirtyPending=false;return true;
  }catch(e){toast('导入失败：'+e.message+'，原进度已保留');return false;}
}
function switchProgressNamespace(userId){
  if(progressDirtyPending&&!saveState())return false;
  const key=userId?PROGRESS_GUEST_KEY+':user:'+userId:PROGRESS_GUEST_KEY;
  try{
    const next=progressNamespaceRead(key);
    if(DB_KEY!==key)progressNamespaceGeneration++;
    DB_KEY=key;state=next;progressSnapshot=progressClone(next);progressDirtyPending=false;return true;
  }catch(e){toast('账号进度读取失败，当前进度已保留');return false;}
}
function refreshProgressViews(){
  for(const fn of ['renderHeaderStats','renderStats','renderSettings','applyAppearance','applyPracticePrefs','scheduleReminder','renderHome','renderLearnList','renderBooksShelf','renderBookWordList']){
    try{if(typeof globalThis[fn]==='function')globalThis[fn]();}catch(e){ if(typeof console!=='undefined'&&console.warn)console.warn('[progress] view refresh failed:',fn,e); }
  }
}
window.addEventListener('storage',function(event){
  if(event.storageArea!==localStorage||!(event.key===DB_KEY||(event.key&&event.key.startsWith(DB_KEY+':journal:'))))return;
  try{
    // Include any in-memory edit without counting already persisted answers twice.
    const pending=ProgressState.commit(progressSnapshot,state,PROGRESS_WRITER,Date.now());
    const merged=ProgressState.merge(progressNamespaceRead(DB_KEY),pending);
    state=merged;progressSnapshot=progressClone(merged);
    refreshProgressViews();
  }catch(e){toast('另一标签页的进度读取失败，当前进度已保留');}
});

window.addEventListener('beforeunload',function(event){if(progressDirtyPending){event.preventDefault();event.returnValue='';}});
