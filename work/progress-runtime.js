/* Persistence runtime: journal keys are authoritative; the main key is a cache.
 * Each tab atomically replaces its own journal, so two synchronous snapshots can
 * never erase the other tab's persisted answers. Import/remote acceptance writes
 * the main key atomically and keeps prior journals for convergent recovery.
 */
let DB_KEY = 'ielts-syn-trainer-v1';
const PROGRESS_GUEST_KEY = DB_KEY;
const progressClone = x=>JSON.parse(JSON.stringify(x));
// A cloned/opened tab copies sessionStorage, so writer identity must be unique
// per Document. Journals intentionally remain recoverable across reloads.
const PROGRESS_WRITER = 'tab-'+(globalThis.crypto&&crypto.randomUUID?crypto.randomUUID():Date.now().toString(36)+'-'+Math.random().toString(36).slice(2));
function defaultState(){ return ProgressState.defaults(); }
function progressNamespaceRead(key){
  const raw=localStorage.getItem(key);
  let current=raw?ProgressState.migrate(JSON.parse(raw)):ProgressState.migrate(defaultState());
  const prefix=key+':journal:';
  const keys=[];for(let i=0;i<localStorage.length;i++){const k=localStorage.key(i);if(k&&k.startsWith(prefix))keys.push(k);}
  keys.sort();
  for(const k of keys){const value=localStorage.getItem(k);if(value)current=ProgressState.merge(current,JSON.parse(value));}
  return current;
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
  let committed;
  try {
    committed=ProgressState.commit(progressSnapshot,state,PROGRESS_WRITER,Date.now());
    const merged=ProgressState.merge(progressNamespaceRead(DB_KEY),committed);
    // This single authoritative write must succeed before claiming durability.
    localStorage.setItem(DB_KEY+':journal:'+PROGRESS_WRITER,JSON.stringify(merged));
    state=merged;progressSnapshot=progressClone(merged);progressDirtyPending=false;
    try{localStorage.setItem(DB_KEY,JSON.stringify(merged));}catch(e){ /* journal already durable */ }
    return true;
  }catch(e){
    // Keep the entire answer in memory for export/retry. Updating the snapshot
    // to its component representation prevents the retry from counting it twice.
    if(committed){state=committed;progressSnapshot=progressClone(committed);}
    progressDirtyPending=true;
    toast('保存失败：进度暂留本页，请导出备份；请勿刷新或关闭页面');return false;
  }
}
function acceptProgressState(candidate){
  try{
    const pending=ProgressState.commit(progressSnapshot,state,PROGRESS_WRITER,Date.now());
    const merged=ProgressState.merge(ProgressState.merge(progressNamespaceRead(DB_KEY),pending),ProgressState.migrate(candidate));
    localStorage.setItem(DB_KEY,JSON.stringify(merged));
    state=merged;progressSnapshot=progressClone(merged);progressDirtyPending=false;return true;
  }catch(e){toast('保存失败：浏览器存储不可用，原进度已保留');return false;}
}
function replaceProgressState(candidate){
  try{
    // A deliberate restore is a reset epoch; accepting cloud merges never resets it.
    const latest=ProgressState.merge(progressNamespaceRead(DB_KEY),progressSnapshot);
    const restored=ProgressState.commit(latest,ProgressState.validate(candidate),PROGRESS_WRITER,Date.now(),{replace:true});
    localStorage.setItem(DB_KEY,JSON.stringify(restored));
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
  for(const fn of ['renderHeaderStats','renderStats','renderSettings','applyAppearance','applyPracticePrefs','scheduleReminder','renderHome']){
    try{if(typeof globalThis[fn]==='function')globalThis[fn]();}catch(e){ /* one view must not prevent recovery */ }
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
