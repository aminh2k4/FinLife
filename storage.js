import {fresh,validate} from './model.js';
const storeName='state';
export function openStorage(factory=indexedDB) {
  return new Promise((resolve,reject)=>{
    const request=factory.open('finlife-v1',1);
    request.onupgradeneeded=()=>request.result.createObjectStore(storeName);
    request.onblocked=()=>reject(new Error('Hãy đóng các cửa sổ FinLife khác rồi mở lại.'));
    request.onerror=()=>reject(request.error);
    request.onsuccess=()=>resolve(request.result);
  });
}
export function load(db) {
  return new Promise((resolve,reject)=>{
    const request=db.transaction(storeName).objectStore(storeName).get('main');
    request.onsuccess=()=>{
      try { resolve(request.result ? validate(request.result) : fresh()); }
      catch(error) { reject(error); }
    };
    request.onerror=()=>reject(request.error);
  });
}
export function save(db, state, expectedRevision) {
  const next=validate({...state,revision:expectedRevision+1});
  return new Promise((resolve,reject)=>{
    const transaction=db.transaction(storeName,'readwrite');
    const store=transaction.objectStore(storeName);
    const request=store.get('main');
    let failure;
    request.onsuccess=()=>{
      if((request.result?.revision??0)!==expectedRevision) {
        failure=new Error('Dữ liệu vừa đổi ở cửa sổ khác. Đã tải bản mới, hãy thực hiện lại thao tác.');
        failure.code='revision';
        transaction.abort();
        return;
      }
      store.put(next,'main');
    };
    transaction.onabort=()=>reject(failure??transaction.error??new Error('Không thể lưu dữ liệu.'));
    transaction.oncomplete=()=>resolve(next);
  });
}

function profileKey(project,uid) {
  return 'cloud:'+project+':'+uid;
}
export function readProfile(db,project,uid) {
  return new Promise((resolve,reject)=>{
    const request=db.transaction(storeName).objectStore(storeName).get(profileKey(project,uid));
    request.onsuccess=()=>{
      try {
        const result=request.result;
        if(result) validate(result.data);
        resolve(result);
      } catch(error) { reject(error); }
    };
    request.onerror=()=>reject(request.error);
  });
}
export function writeProfile(db,project,uid,profile) {
  validate(profile.data);
  const next={...profile,stamp:profile.stamp+1};
  return new Promise((resolve,reject)=>{
    const tx=db.transaction(storeName,'readwrite');
    const store=tx.objectStore(storeName);
    const key=profileKey(project,uid), request=store.get(key);
    let conflict=false;
    request.onsuccess=()=>{
      if((request.result?.stamp??0)!==profile.stamp) {
        conflict=true;
        tx.abort();
      } else store.put(next,key);
    };
    tx.onabort=()=>reject(conflict ? Object.assign(new Error('Sổ vừa thay đổi ở cửa sổ khác.'),{code:'revision'}) : tx.error??new Error('Không thể lưu sổ.'));
    tx.oncomplete=()=>resolve(next);
  });
}
