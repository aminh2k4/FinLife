import {fresh,validate} from './model.js';
const storeName='state';
const rememberedKey='account-session:v1';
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

export function localRecords(db) {
  function read(key) {
    return new Promise((resolve,reject)=>{
      const request=db.transaction(storeName).objectStore(storeName).get(key);
      request.onsuccess=()=>resolve(request.result);
      request.onerror=()=>reject(request.error);
    });
  }
  return {
    read,
    readSession:()=>read(rememberedKey),
    setSession(record,expectedTicket) {
      return new Promise((resolve,reject)=>{
        const tx=db.transaction(storeName,'readwrite');
        const store=tx.objectStore(storeName), request=store.get(rememberedKey);
        let changed=false;
        request.onsuccess=()=>{
          if(expectedTicket!==undefined && request.result?.ticket!==expectedTicket) return;
          if(record) store.put(record,rememberedKey);
          else store.delete(rememberedKey);
          changed=true;
        };
        tx.onabort=()=>reject(tx.error??new Error('Không thể lưu phiên đăng nhập.'));
        tx.oncomplete=()=>resolve(changed);
      });
    },
    write(key,record,expected,ticket) {
      return new Promise((resolve,reject)=>{
        const tx=db.transaction(storeName,'readwrite');
        const store=tx.objectStore(storeName);
        const request=store.get(key);
        let failure;
        request.onsuccess=()=>{
          if((request.result?.revision??null)!==expected) {
            failure=Object.assign(
              new Error(expected===null?'Tên đăng nhập này đã được dùng trên thiết bị.':'Sổ vừa thay đổi trong cửa sổ khác. Hãy thực hiện lại thao tác.'),
              {code:expected===null?'duplicate':'revision'}
            );
            tx.abort();
            return;
          }
          if(!ticket) {
            store.put(record,key);
            return;
          }
          const remembered=store.get(rememberedKey);
          remembered.onsuccess=()=>{
            if(remembered.result?.ticket!==ticket) {
              failure=Object.assign(new Error('Phiên ghi nhớ đã kết thúc. Hãy đăng nhập lại.'),{code:'session'});
              tx.abort();
            } else store.put(record,key);
          };
        };
        tx.onabort=()=>reject(failure??tx.error??new Error('Không thể lưu sổ trên thiết bị.'));
        tx.oncomplete=()=>resolve();
      });
    }
  };
}
