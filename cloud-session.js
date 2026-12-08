import {id,validate} from './model.js';
import {firebase,initialProfile,syncDecision} from './cloud.js';
import {readProfile,writeProfile} from './storage.js';

export function cloudSession(config,db,changed,client=firebase(config),storage=localStorage) {
  const sessionKey='finlife-auth-v1:'+config.projectId;
  let active=null, profile, queue=Promise.resolve(), syncing=null, status='idle';
  function serial(action) {
    const operation=queue.then(action);
    queue=operation.catch(()=>{});
    return operation;
  }
  const view=()=>({session:active,profile,status});
  function update(nextStatus=status) {
    status=nextStatus;
    changed(view());
  }
  function remember(session) {
    if(session) storage.setItem(sessionKey,JSON.stringify(session));
    else storage.removeItem(sessionKey);
    active=session;
  }
  const reloadProfile=async()=>await readProfile(db,config.projectId,active.uid)??initialProfile();
  async function readSession() {
    let saved;
    try { saved=JSON.parse(storage.getItem(sessionKey)); }
    catch { return; }
    if(typeof saved?.uid==='string' && /^[\w-]{1,128}$/.test(saved.uid) &&
      typeof saved.refresh==='string' && typeof saved.token==='string') {
      active=saved;
      profile=await reloadProfile();
      update(active.verified?'waiting':'verify');
    }
  }
  async function authenticate(email,password,create) {
    return serial(async()=>{
      const session=await (create?client.register(email,password):client.signIn(email,password));
      remember(session);
      profile=await reloadProfile();
      update(active.verified?'waiting':'verify');
      if(create) await client.sendVerify(active);
    });
  }
  async function useToken(force=false) {
    if(force || active.expires<Date.now()+60000) remember(await client.refresh(active));
    return active;
  }
  const saveProfile=async next=>{
    profile=await writeProfile(db,config.projectId,active.uid,next);
    return profile;
  };
  const authExpired=error=>error.status===401 || ['TOKEN_EXPIRED','INVALID_REFRESH_TOKEN','USER_DISABLED','USER_NOT_FOUND'].includes(error.code);
  async function synchronize(resolution='') {
    if(!active?.verified) return;
    if(!navigator.onLine) { update('offline'); return; }
    update('syncing');
    try {
      profile=await reloadProfile();
      const session=await useToken();
      const remote=await client.head(session);
      const decision=syncDecision(profile,remote,resolution);
      if(decision==='conflict') { update('conflict'); return; }
      if(decision==='push') {
        const op=profile.op||id();
        const head=await client.write(session,profile.data,remote,op);
        await saveProfile({...profile,head,op,dirty:false});
      }
      if(decision==='pull') {
        const data=await client.read(session,remote);
        await saveProfile({...profile,head:remote,data:{...data,revision:profile.data.revision+1},dirty:false,op:''});
      }
      if(decision==='ack') await saveProfile({...profile,head:remote,dirty:false});
      update('synced');
    } catch(error) {
      if(error.code==='revision') {
        profile=await reloadProfile();
        update('waiting');
      } else if(error.code==='CONFLICT') update('waiting');
      else if(authExpired(error)) update('reauth');
      else update(error.code==='NETWORK'?'offline':'error');
      if(!['revision','CONFLICT','NETWORK'].includes(error.code)) throw error;
    }
  }
  return {
    view,
    readSession,
    authenticate,
    sync(resolution='') {
      if(syncing && !resolution) return syncing;
      const operation=serial(()=>synchronize(resolution));
      syncing=operation.finally(()=>{ syncing=null; });
      return syncing;
    },
    signOut() {
      return serial(()=>{
        remember(null);
        profile=undefined;
        update('idle');
      });
    },
    verify() {
      return serial(async()=>{
        remember(await client.recheck(active));
        update(active.verified?'waiting':'verify');
        return active.verified;
      });
    },
    resend:()=>serial(async()=>client.sendVerify(await useToken())),
    reset:email=>client.resetPassword(email),
    save(data,expected,firstCopy=false) {
      return serial(async()=>{
        const latest=await reloadProfile();
        if(latest.data.revision!==expected) {
          profile=latest;
          update();
          throw Object.assign(new Error('Sổ vừa đổi. Đã tải bản mới. Hãy thực hiện lại thao tác.'),{code:'revision'});
        }
        if(firstCopy && (latest.data.revision!==0 || latest.head || latest.dirty)) throw new Error('Chỉ sao chép vào tài khoản chưa có sổ.');
        const next=validate({...data,revision:expected+1});
        await saveProfile({...latest,data:next,dirty:true,op:id()});
        update('waiting');
        return next;
      });
    }
  };
}
