import {fresh,validate} from './model.js';

const encoder=new TextEncoder();
const decoder=new TextDecoder('utf-8',{fatal:true});
const version=1;
const iterations=600000;
const keyName=username=>'account:v1:'+username;

export const usernamePattern='[a-zA-Z0-9_]{3,24}';
export function normalizeUsername(value) {
  const username=value.trim().toLowerCase();
  if(!/^[a-z0-9_]{3,24}$/.test(username)) {
    throw new Error('Tên đăng nhập cần 3–24 ký tự gồm chữ không dấu, số hoặc dấu gạch dưới.');
  }
  return username;
}

async function passwordKey(password,salt) {
  const base=await crypto.subtle.importKey('raw',encoder.encode(password),'PBKDF2',false,['deriveKey']);
  return crypto.subtle.deriveKey(
    {name:'PBKDF2',hash:'SHA-256',salt,iterations},
    base,
    {name:'AES-GCM',length:256},
    false,
    ['encrypt','decrypt']
  );
}
const context=(username,revision)=>encoder.encode(JSON.stringify(['FinLife',version,username,revision]));

async function seal(username,key,book) {
  const iv=crypto.getRandomValues(new Uint8Array(12));
  const payload=await crypto.subtle.encrypt(
    {name:'AES-GCM',iv,additionalData:context(username,book.revision)},
    key,
    encoder.encode(JSON.stringify(validate(book)))
  );
  return {iv,payload,revision:book.revision};
}
async function unseal(username,key,record) {
  const plain=await crypto.subtle.decrypt(
    {name:'AES-GCM',iv:record.iv,additionalData:context(username,record.revision)},key,record.payload
  );
  const book=validate(JSON.parse(decoder.decode(plain)));
  if(book.revision!==record.revision) throw new Error('Phiên bản sổ không hợp lệ.');
  return book;
}

export function localAccounts(records) {
  async function register(name,password,initial=fresh()) {
    const username=normalizeUsername(name);
    if(password.length<8 || password.length>128) throw new Error('Mật khẩu cần từ 8 đến 128 ký tự.');
    const id=keyName(username);
    if(await records.read(id)) throw new Error('Tên đăng nhập này đã được dùng trên thiết bị.');
    const salt=crypto.getRandomValues(new Uint8Array(16));
    const key=await passwordKey(password,salt);
    const book=validate({...initial,revision:0});
    const cipher=await seal(username,key,book);
    await records.write(id,{...cipher,salt,version},null);
    return {username,key,book};
  }
  async function login(name,password) {
    const username=normalizeUsername(name);
    const record=await records.read(keyName(username));
    const message='Tên đăng nhập hoặc mật khẩu chưa đúng.';
    if(password.length>128 || !record || record.version!==version) throw new Error(message);
    try {
      const key=await passwordKey(password,record.salt);
      const book=await unseal(username,key,record);
      return {username,key,book};
    } catch { throw new Error(message); }
  }
  async function refresh(session) {
    const {username,key}=session;
    const record=await records.read(keyName(username));
    if(!record) throw new Error('Không tìm thấy sổ của tài khoản trên thiết bị này.');
    const book=await unseal(username,key,record);
    return {...session,book};
  }
  async function save(session,input) {
    const {username,key,book}=session;
    const id=keyName(username);
    const record=await records.read(id);
    if(!record) throw new Error('Không tìm thấy sổ của tài khoản trên thiết bị này.');
    const next=validate({...input,revision:book.revision+1});
    const payload=await seal(username,key,next);
    await records.write(id,{...record,...payload},book.revision,session.ticket);
    return {...session,book:next};
  }
  async function remember(session,enabled) {
    if(!enabled) {
      await records.setSession(null);
      return session;
    }
    const {username,key}=session;
    const ticket=crypto.randomUUID();
    await records.setSession({username,key,ticket});
    return {...session,ticket};
  }
  async function isCurrent(session) {
    return !session.ticket || (await records.readSession())?.ticket===session.ticket;
  }
  async function restoreRemembered() {
    const remembered=await records.readSession();
    if(typeof remembered?.ticket!=='string') return null;
    try {
      const session=await refresh(remembered);
      return await isCurrent(session)?session:null;
    } catch {
      await records.setSession(null,remembered.ticket);
      return null;
    }
  }
  const forget=session=>session?.ticket ? records.setSession(null,session.ticket) : Promise.resolve(false);
  return {register,login,refresh,save,remember,isCurrent,restoreRemembered,forget};
}
