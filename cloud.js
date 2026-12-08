import {fresh,validate} from './model.js';

const limit=5*1024*1024;
const chunkBytes=384*1024;
export const configured=c=>/^[-a-z0-9]{3,40}$/.test(c.projectId) && /^AIza[\w-]{20,}$/.test(c.apiKey);
export const initialProfile=()=>({stamp:0,data:fresh(),dirty:false,head:null,op:''});
const msg={
  EMAIL_EXISTS:'Email này có thể đã được đăng ký. Hãy đăng nhập hoặc đặt lại mật khẩu.',
  INVALID_LOGIN_CREDENTIALS:'Email hoặc mật khẩu chưa đúng.',
  INVALID_PASSWORD:'Email hoặc mật khẩu chưa đúng.',
  EMAIL_NOT_FOUND:'Email hoặc mật khẩu chưa đúng.',
  INVALID_EMAIL:'Địa chỉ email chưa hợp lệ.',
  WEAK_PASSWORD:'Mật khẩu chưa đáp ứng yêu cầu.',
  TOO_MANY_ATTEMPTS_TRY_LATER:'Bạn đã thử nhiều lần. Hãy thử lại sau.',
  OPERATION_NOT_ALLOWED:'Dự án chưa bật đăng nhập bằng email và mật khẩu.',
  API_KEY_INVALID:'Cấu hình Firebase chưa hợp lệ.',
  PERMISSION_DENIED:'Không thể truy cập sổ đám mây. Hãy kiểm tra xác minh email và cấu hình Firebase.',
  RESOURCE_EXHAUSTED:'Dịch vụ đồng bộ đang chạm giới hạn sử dụng. Bản trên thiết bị vẫn được giữ.',
  TOKEN_EXPIRED:'Phiên đăng nhập đã hết hạn. Hãy đăng nhập lại.',
  INVALID_REFRESH_TOKEN:'Phiên đăng nhập đã hết hạn. Hãy đăng nhập lại.',
  USER_DISABLED:'Tài khoản này đã bị vô hiệu hóa.',
  USER_NOT_FOUND:'Phiên đăng nhập đã hết hạn. Hãy đăng nhập lại.',
  UNAUTHENTICATED:'Phiên đăng nhập đã hết hạn. Hãy đăng nhập lại.',
  NETWORK:'Không thể kết nối. Hãy thử lại khi có mạng.',
  CLOUD:'Dịch vụ đám mây tạm thời không phản hồi.',
  CONFLICT:'Sổ đã thay đổi trên thiết bị khác.'
};
function failure(code,status) {
  return Object.assign(new Error(msg[code]??msg.CLOUD),{code,status});
}
const encoder=new TextEncoder();
const decoder=new TextDecoder('utf-8',{fatal:true});
export function encodeBook(state) {
  const bytes=encoder.encode(JSON.stringify(validate(state)));
  if(bytes.length>limit) throw new Error('Sổ vượt giới hạn đồng bộ 5 MiB. Bản trên thiết bị được giữ, bạn vẫn có thể sao lưu JSON.');
  const parts=[];
  for(let i=0;i<bytes.length;i+=chunkBytes) {
    const part=bytes.subarray(i,i+chunkBytes);
    let raw='';
    for(let j=0;j<part.length;j+=8192) raw+=String.fromCharCode(...part.subarray(j,j+8192));
    parts.push(btoa(raw));
  }
  return parts;
}
export function decodeBook(parts) {
  const bytes=parts.map(part=>Uint8Array.from(atob(part),c=>c.charCodeAt(0)));
  const combined=new Uint8Array(bytes.reduce((n,b)=>n+b.length,0));
  let offset=0;
  for(const part of bytes) {
    combined.set(part,offset);
    offset+=part.length;
  }
  if(combined.length>limit) throw failure('CLOUD');
  return validate(JSON.parse(decoder.decode(combined)));
}
const sameHead=(a,b)=>a?.time===b?.time;
export function syncDecision(profile,remote,resolution='') {
  if(resolution==='remote' && !remote && profile.head) return 'pull';
  if(resolution==='local' && !remote && profile.head) return 'push';
  if(profile.dirty && remote?.op && remote.op===profile.op) return 'ack';
  if(profile.dirty && sameHead(profile.head,remote)) return 'push';
  if(sameHead(profile.head,remote)) return 'noop';
  if(!remote && profile.head && !resolution) return 'conflict';
  if(profile.dirty && resolution==='local') return 'push';
  if(profile.dirty && resolution!=='remote') return 'conflict';
  return 'pull';
}
const stringValue=stringValue=>({stringValue});
const integerValue=integerValue=>({integerValue:String(integerValue)});
const maxParts=Math.ceil(limit/chunkBytes);
export function firebase(config,fetcher=fetch) {
  const key=encodeURIComponent(config.apiKey);
  const database='projects/'+config.projectId+'/databases/(default)/documents';
  const endpoint='https://firestore.googleapis.com/v1/'+database;
  async function request(url,{method='GET',body,token,missing=false,conditional=false}={}) {
    const json=body!==undefined && !(body instanceof URLSearchParams);
    const headers={};
    if(json) headers['Content-Type']='application/json';
    if(token) headers.Authorization='Bearer '+token;
    let response;
    const controller=new AbortController();
    const timeout=setTimeout(()=>controller.abort(),15000);
    try {
      response=await fetcher(url,{method,headers,body:json?JSON.stringify(body):body,cache:'no-store',signal:controller.signal});
    } catch { throw failure('NETWORK'); }
    finally { clearTimeout(timeout); }
    if(missing && response.status===404) return null;
    let payload;
    try { payload=await response.json(); }
    catch { throw failure('CLOUD',response.status); }
    if(!response.ok) {
      const error=payload.error??{};
      const details=String(error.message??'').split(/[: ]/)[0];
      const code=msg[details]?details:(error.status??details);
      if(conditional && (['ABORTED','ALREADY_EXISTS','FAILED_PRECONDITION'].includes(code)||[409,412].includes(response.status))) {
        throw failure('CONFLICT',response.status);
      }
      throw failure(msg[code]?code:msg[error.message]?error.message:'CLOUD',response.status);
    }
    return payload;
  }
  const auth=(route,body)=>request('https://identitytoolkit.googleapis.com/v1/accounts:'+route+'?key='+key,{method:'POST',body});
  const toSession=(r,email=r.email)=>({
    uid:r.localId??r.user_id, email, token:r.idToken??r.id_token,
    refresh:r.refreshToken??r.refresh_token, expires:Date.now()+Number(r.expiresIn??r.expires_in)*1000
  });
  async function checkSession(session) {
    const response=await auth('lookup',{idToken:session.token});
    const user=response.users?.find(user=>user.localId===session.uid);
    if(!user) throw failure('TOKEN_EXPIRED');
    return {...session,email:user.email??session.email,verified:user.emailVerified===true};
  }
  const base=uid=>'finlifeBooks/'+encodeURIComponent(uid);
  const partPath=(uid,i)=>base(uid)+'/parts/chunk-'+i;
  const api={
    async signIn(email,password) {
      return checkSession(toSession(await auth('signInWithPassword',{email,password,returnSecureToken:true})));
    },
    async register(email,password) {
      return {...toSession(await auth('signUp',{email,password,returnSecureToken:true})),verified:false};
    },
    async refresh(session) {
      const body=new URLSearchParams({grant_type:'refresh_token',refresh_token:session.refresh});
      const response=await request('https://securetoken.googleapis.com/v1/token?key='+key,{method:'POST',body});
      const next=toSession(response,session.email);
      if(next.uid!==session.uid) throw failure('TOKEN_EXPIRED');
      return {...next,verified:session.verified};
    },
    async recheck(session) {
      return checkSession(await api.refresh(session));
    },
    sendVerify:session=>auth('sendOobCode',{requestType:'VERIFY_EMAIL',idToken:session.token}),
    resetPassword:email=>auth('sendOobCode',{requestType:'PASSWORD_RESET',email}),
    async head(session) {
      const result=await request(endpoint+'/'+base(session.uid),{token:session.token,missing:true});
      if(!result) return null;
      const count=Number(result.fields?.count?.integerValue);
      const op=result.fields?.op?.stringValue, time=result.updateTime;
      if(!Number.isInteger(count) || count<1 || count>maxParts || typeof op!=='string' || typeof time!=='string') throw failure('CLOUD');
      return {count,op,time};
    },
    async read(session,head) {
      if(!head) return fresh();
      const parts=await Promise.all(Array.from({length:head.count},(_,i)=>request(
        endpoint+'/'+partPath(session.uid,i),{token:session.token,missing:true})));
      if(parts.some(p=>p?.fields?.op?.stringValue!==head.op || typeof p?.fields?.data?.stringValue!=='string')) throw failure('CONFLICT');
      const result=decodeBook(parts.map(p=>p.fields.data.stringValue));
      if(!sameHead(head,await api.head(session))) throw failure('CONFLICT');
      return result;
    },
    async write(session,state,remote,op) {
      const parts=encodeBook(state);
      const currentDocument=remote?{updateTime:remote.time}:{exists:false};
      const writes=[{currentDocument,update:{name:database+'/'+base(session.uid),fields:{count:integerValue(parts.length),op:stringValue(op)}}}];
      for(const [i,data] of parts.entries()) writes.push({
        update:{name:database+'/'+partPath(session.uid,i),fields:{op:stringValue(op),data:stringValue(data)}}
      });
      for(let i=parts.length;i<(remote?.count??0);i++) writes.push({delete:database+'/'+partPath(session.uid,i)});
      const result=await request(endpoint+':commit',{method:'POST',body:{writes},token:session.token,conditional:true});
      return {time:result.writeResults[0].updateTime,op,count:parts.length};
    }
  };
  return api;
}
