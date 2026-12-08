export const VERSION = 1;
export const collections = ['accounts', 'jars', 'categories', 'debts', 'assets', 'rules', 'tasks', 'goals', 'ledger'];
const labels = ['Ăn uống','Đi lại','Nhà ở','Mua sắm','Giải trí','Sức khỏe','Gia đình','Công việc','Chi phí khác'];
export const fresh = () => ({
  version: VERSION, revision: 0, daily: 0, monthly: 0, weekdays: [1,2,3,4,5],
  ...Object.fromEntries(collections.map(key => [key, []])),
  categories: labels.map((name,i) => ({id:'expense-'+i,name,type:'expense'}))
});
export const id = () => crypto.randomUUID();
export const dateKey = (d = new Date()) => [d.getFullYear(),String(d.getMonth()+1).padStart(2,'0'),String(d.getDate()).padStart(2,'0')].join('-');
export const monthKey = (d = dateKey()) => d.slice(0,7);
const dayMs = 86400000;
const utc = d => Date.parse(d+'T00:00:00Z');
const utcKey = n => new Date(n).toISOString().slice(0,10);
export const daysBetween = (a,b) => (utc(b)-utc(a))/dayMs;
export const addDays = (d,n) => utcKey(utc(d)+n*dayMs);
export const weekday = d => new Date(utc(d)).getUTCDay();
export function addMonths(d,n) {
  const [y,m,day] = d.split('-').map(Number);
  const first = Date.UTC(y,m-1+n,1);
  const end = new Date(Date.UTC(y,m+n,0)).getUTCDate();
  return utcKey(first+(Math.min(day,end)-1)*dayMs);
}
export const monthStart = d => monthKey(d)+'-01';
export const monthEnd = d => addDays(addMonths(monthStart(d),1),-1);
export const weekStart = d => addDays(d,-((weekday(d)+6)%7));
export const active = rows => rows.filter(row => !row.archived);
export const byId = (rows,key) => rows.find(row => row.id===key);
export const net = t => t.type==='income' ? t.amount-(t.costs??[]).reduce((sum,row)=>sum+row.amount,0) : t.type==='payment' && t.direction==='in' ? t.interest+(t.extra??0) : 0;
export function rates(s) {
  const rows = active(s.jars);
  if (!rows.length) return [];
  if (rows.reduce((sum,row)=>sum+row.rate,0)!==10000) throw new Error('Tổng tỷ lệ hũ đang dùng phải bằng 100%. Hãy chỉnh tỷ lệ trong tab Các hũ.');
  return rows.filter(row=>row.rate>0).map(({id,rate})=>({id,rate}));
}
export function split(amount, shares) {
  if (amount<=0 || !shares.length) return [];
  const rows = shares.map(({id,rate},index)=>{
    const exact = BigInt(amount)*BigInt(rate);
    return {id,index,amount:Number(exact/10000n),remainder:Number(exact%10000n)};
  });
  const left = amount-rows.reduce((sum,row)=>sum+row.amount,0);
  rows.sort((a,b)=>b.remainder-a.remainder || a.index-b.index);
  rows.slice(0,left).forEach(row=>row.amount++);
  return rows.filter(row=>row.amount).map(({id,amount})=>({id,amount}));
}
export const moneyForPayment = t => t.amount+t.interest+t.fee+(t.extra??0);
export const paymentTotal = t => t.direction==='out' ? moneyForPayment(t) : t.amount+t.interest+(t.extra??0);
export const paymentCash = t => t.direction==='out' ? -paymentTotal(t) : paymentTotal(t)-t.fee;
const allocationBase = t => t.type==='opening' ? t.amount : net(t);
export function effects(t) {
  const accounts = [], jars = [], debts = [];
  let gross=0, work=0, income=0, living=0, interest=0, debtDifference=0, principalPaid=0, principalReceived=0, cashIn=0, cashOut=0;
  const cash = amount => {
    accounts.push([t.account,amount]);
    cashIn+=Math.max(0,amount);
    cashOut+=Math.max(0,-amount);
  };
  const jar = amount => { if(t.jar) jars.push([t.jar,amount]); };
  switch(t.type) {
    case 'opening': accounts.push([t.account,t.amount]); break;
    case 'adjust': cash(t.amount); break;
    case 'income':
      gross=t.amount; income=net(t); work=gross-income; cash(income);
      cashIn=gross; cashOut=work;
      break;
    case 'expense': living=t.amount; cash(-t.amount); jar(-t.amount); break;
    case 'transfer': accounts.push([t.account,-t.amount],[t.toAccount,t.amount]); break;
    case 'jarMove': jar(-t.amount); if(t.toJar) jars.push([t.toJar,t.amount]); break;
    case 'debtOpen':
      debts.push([t.debt,t.amount]);
      if(t.account) cash(t.direction==='in' ? -t.amount : t.amount);
      if(t.account && t.direction==='in') jar(-t.amount);
      break;
    case 'payment': {
      const outgoing = t.direction==='out';
      debts.push([t.debt,-t.amount]);
      cash(paymentCash(t));
      if (outgoing) { principalPaid=t.amount; interest=t.interest; debtDifference=t.extra??0; jar(-paymentTotal(t)); }
      else { principalReceived=t.amount; income=net(t); cashIn=paymentTotal(t); cashOut=t.fee; }
      interest+=t.fee;
      break;
    }
  }
  for (const row of split(allocationBase(t),t.shares??[])) jars.push([row.id,row.amount]);
  return {accounts,jars,debts,gross,work,income,living,interest,debtDifference,principalPaid,principalReceived,cashIn,cashOut};
}
export const ordered = rows => [...rows].sort((a,b)=>(a.date+(a.time||'00:00')).localeCompare(b.date+(b.time||'00:00')) || Number(b.type==='debtOpen')-Number(a.type==='debtOpen'));
const bump = (map,key,delta) => { map[key]=(map[key]??0)+delta; };
export function overview(s, date = dateKey()) {
  const accounts=Object.create(null), jars=Object.create(null), debts=Object.create(null), budget=Object.create(null);
  for(const t of s.ledger) {
    if(t.date>date) continue;
    const e=effects(t);
    for(const [key,delta] of e.accounts) bump(accounts,key,delta);
    for(const [key,delta] of e.debts) bump(debts,key,delta);
    for(const [key,delta] of e.jars) {
      bump(jars,key,delta);
      if(monthKey(t.date)!==monthKey(date)) continue;
      const row=budget[key]??={received:0,spent:0,transfers:0};
      if(t.type==='jarMove') row.transfers+=delta;
      else if(delta<0) row.spent-=delta;
      else row.received+=delta;
    }
  }
  const sum = values => values.reduce((a,b)=>a+b,0);
  const balance=sum(Object.values(accounts));
  const payable=sum(s.debts.filter(d=>d.direction==='out').map(d=>debts[d.id]??0));
  const receivable=sum(s.debts.filter(d=>d.direction==='in').map(d=>debts[d.id]??0));
  const assets=sum(s.assets.map(a=>[...a.values].filter(v=>v.date<=date).sort((a,b)=>a.date.localeCompare(b.date)).at(-1)?.amount??0));
  const allocated=sum(Object.values(jars));
  return {accounts,jars,debts,budget,balance,payable,receivable,assets,allocated,free:balance-allocated,wealth:balance+receivable+assets-payable};
}
export function report(s, from, to) {
  const totals={gross:0,work:0,income:0,living:0,interest:0,debtDifference:0,principalPaid:0,principalReceived:0,cashIn:0,cashOut:0};
  const categories=Object.create(null);
  for(const t of s.ledger) {
    if(t.date<from || t.date>to) continue;
    const e=effects(t);
    for(const k of Object.keys(totals)) totals[k]+=e[k];
    if(e.living) bump(categories,t.category||'uncategorized',e.living);
    if(e.interest) bump(categories,'interest',e.interest);
    if(e.debtDifference) bump(categories,'debtDifference',e.debtDifference);
  }
  return {...totals,expense:totals.living+totals.interest+totals.debtDifference,categories};
}
export function forecast(s, day, working=false) {
  const start=monthStart(day), end=monthEnd(day);
  let elapsed=0, remaining=0;
  for(let d=start;d<=end;d=addDays(d,1)) {
    if(working && !s.weekdays.includes(weekday(d))) continue;
    if(d<=day) elapsed++; else remaining++;
  }
  const income=report(s,start,day).income;
  const average=elapsed ? Math.round(income/elapsed) : null;
  return {income,elapsed,remaining,average,estimate:elapsed ? Math.round(income+(income/elapsed)*remaining) : null,needed:Math.max(0,s.monthly-income),dailyNeeded:remaining ? Math.ceil(Math.max(0,s.monthly-income)/remaining) : null};
}
export function* occurrences(rule, from, to) {
  const start=rule.first, every=rule.every||1;
  const end=rule.until && rule.until<to ? rule.until : to;
  if(start>end) return;
  if(rule.repeat==='none') { if(start>=from) yield start; return; }
  if(rule.repeat==='monthly') {
    const parts=d=>Number(d.slice(0,4))*12+Number(d.slice(5,7));
    const first=Math.max(0,Math.floor((parts(from)-parts(start))/every));
    for(let n=first;n*every<=parts(end)-parts(start);n++) {
      const d=addMonths(start,n*every);
      if(d>=from && d<=end) yield d;
    }
    return;
  }
  const step=every*(rule.repeat==='weekly' ? 7 : 1);
  for(let n=Math.max(0,Math.ceil(daysBetween(start,from)/step)); n*step<=daysBetween(start,end);n++) yield addDays(start,n*step);
}
export const occurs = (rule,date) => !occurrences(rule,date,date).next().done;
export function scheduleAmount(s,group,key,date) {
  return s.ledger.reduce((total,t)=>{
    if(t.period!==date) return total;
    if(group==='debt' && t.debt===key && t.type==='payment') return total+paymentTotal(t);
    if(group==='bill' && t.rule===key && t.type==='expense') return total+t.amount;
    return total;
  },0);
}
export function planned(s,from,to,asOf=dateKey()) {
  const rows=[];
  const balances=overview(s,asOf).debts;
  const linked=new Map();
  for(const t of s.ledger) {
    if(t.date>asOf || !t.period || t.period<from || t.period>to) continue;
    if(t.type!=='payment' && !(t.type==='expense' && t.rule)) continue;
    const key=t.type==='payment'? 'debt|'+t.debt : 'bill|'+t.rule;
    if(!linked.has(key)) linked.set(key,new Map());
    const dates=linked.get(key);
    const amount=t.type==='expense' ? t.amount : paymentTotal(t);
    dates.set(t.period,(dates.get(t.period)??0)+amount);
  }
  for(const [group,entries] of [['bill',s.rules],['debt',s.debts]]) {
    for(const entry of entries) {
      const paidDates=linked.get(group+'|'+entry.id)??new Map();
      const settled=group==='debt' && balances[entry.id]===0;
      const upcoming=entry.first && !entry.archived && !settled ? occurrences(entry,from,to) : [];
      for(const date of new Set([...upcoming,...paidDates.keys()])) {
        const paid=paidDates.get(date)??0;
        const done=(group==='bill' && paidDates.has(date)) || paid>=entry.amount || settled;
        let left=done?0:Math.max(0,entry.amount-paid);
        if(group==='debt' && entry.usesPrincipal && balances[entry.id]!=null) left=Math.min(left,balances[entry.id]);
        rows.push({group,entry,date,paid,done,left});
      }
    }
  }
  return rows.sort((a,b)=>a.date.localeCompare(b.date));
}
export function jarCommitments(s,day,asOf=monthEnd(day)) {
  const result=Object.create(null);
  const rows=planned(s,monthStart(day),monthEnd(day),asOf);
  for(const row of rows) {
    if(!row.entry.jar || row.done || (row.group==='debt' && row.entry.direction!=='out')) continue;
    const totals=result[row.entry.jar]??={debt:0,bill:0};
    totals[row.group]+=row.left;
  }
  return result;
}

// Reclassify simple payments chronologically after a correction. Keep legacy splits as entered.
export function recalculatePayments(s,debtId) {
  let principal;
  for(const t of ordered(s.ledger.filter(row=>row.debt===debtId))) {
    if(t.type==='debtOpen') principal=t.amount;
    if(t.type!=='payment' || principal===undefined) continue;
    if(t.extra!==undefined) {
      const total=paymentTotal(t);
      t.amount=Math.min(total,Math.max(0,principal));
      t.extra=total-t.amount;
    }
    principal-=t.amount;
  }
}
export function taskRows(s,from,to) {
  return s.tasks.flatMap(entry=>[...occurrences(entry,from,to)].map(date=>({
    entry,date,status:entry.status?.[date]??'todo',due:addDays(date,daysBetween(entry.first,entry.due))
  }))).sort((a,b)=>a.date.localeCompare(b.date) || a.entry.time.localeCompare(b.entry.time));
}
export function warnings(before,after,transaction,today=dateKey()) {
  const notices=new Set();
  for(const date of new Set([transaction.date,today])) {
    const previous=overview(before,date), next=overview(after,date);
    const e=effects(transaction);
    for(const [key] of e.accounts) if(next.accounts[key]<Math.min(0,previous.accounts[key]??0)) {
      notices.add('Tài khoản '+byId(after.accounts,key).name+' sẽ âm.');
    }
    for(const [key] of e.jars) if(next.jars[key]<Math.min(0,previous.jars[key]??0)) {
      notices.add('Hũ '+byId(after.jars,key).name+' sẽ âm.');
    }
    if(transaction.type==='jarMove' && !transaction.jar && next.free<Math.min(0,previous.free)) notices.add('Số dư chưa phân bổ sẽ âm.');
  }
  return [...notices];
}

const knownTypes=['opening','adjust','income','expense','transfer','jarMove','debtOpen','payment'];
const object = x => x && typeof x==='object' && !Array.isArray(x);
const validDate = value => typeof value==='string' && /^(19|20|21)\d\d-\d\d-\d\d$/.test(value) && Number.isFinite(utc(value)) && utcKey(utc(value))===value;
const validTime = value => typeof value==='string' && /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(value);
const str = (x,required=false) => typeof x==='string' && x.length<=2000 && (!required || !!x.trim());
const num = (x,min=0,max=1e12) => Number.isSafeInteger(x) && x>=min && x<=max;
const check = (condition,message) => { if(!condition) throw new Error(message); };
const schedule = row => validDate(row.first) && ['none','daily','weekly','monthly','custom'].includes(row.repeat) &&
  num(row.every,1,365) && (!row.until || validDate(row.until) && row.until>=row.first);
export function validate(s) {
  check(object(s) && s.version===VERSION,'Tệp không đúng định dạng FinLife v1.');
  check(num(s.revision) && num(s.daily) && num(s.monthly) &&
    Array.isArray(s.weekdays) && s.weekdays.length>0 && new Set(s.weekdays).size===s.weekdays.length && s.weekdays.every(d=>num(d,0,6)), 'Cài đặt không hợp lệ.');
  const keys={};
  for(const group of collections) {
    check(Array.isArray(s[group]),'Thiếu dữ liệu '+group+'.');
    keys[group]=new Set();
    for(const row of s[group]) {
      check(object(row) && str(row.id,true) && !keys[group].has(row.id), 'Mã trùng hoặc không hợp lệ trong '+group+'.');
      keys[group].add(row.id);
    }
  }
  for(const group of collections.filter(k=>k!=='ledger')) {
    for(const row of s[group]) check(str(row.name,true) && (row.archived===undefined || typeof row.archived==='boolean') &&
      (row.note===undefined || str(row.note)), 'Tên hoặc ghi chú không hợp lệ.');
  }
  const exists = (group,key) => keys[group].has(key);
  const optional = (group,key) => !key || exists(group,key);
  const opening=new Set(), debtOpening=new Set(), bills=new Set(), debtBalances=new Map();
  for(const row of s.accounts) check(['cash','bank','wallet','other'].includes(row.type) && (!row.icon || str(row.icon)), 'Loại tài khoản không hợp lệ.');
  for(const row of s.jars) check(num(row.rate,0,10000),'Tỷ lệ hũ không hợp lệ.');
  // Zero-rate jars can be prepared before the first complete allocation.
  const sumRates=active(s.jars).reduce((n,row)=>n+row.rate,0);
  check(sumRates===0 || sumRates===10000,'Tổng tỷ lệ các hũ đang dùng phải bằng 100%.');
  for(const row of s.categories) check(['income','expense'].includes(row.type),'Danh mục không hợp lệ.');
  for(const row of s.debts) check(['in','out'].includes(row.direction) && str(row.kind) && str(row.party) &&
    (!row.first || schedule(row) && num(row.amount,1)) && (row.usesPrincipal===undefined || typeof row.usesPrincipal==='boolean' && (!row.usesPrincipal || row.first && row.repeat==='none')) && optional('accounts',row.account) && optional('jars',row.jar),'Khoản nợ hoặc lịch nợ không hợp lệ.');
  for(const row of s.rules) check(schedule(row) && num(row.amount,1) && exists('accounts',row.account) && optional('jars',row.jar) &&
    (!row.category || byId(s.categories,row.category)?.type==='expense'),'Khoản chi định kỳ không hợp lệ.');
  let volume=0;
  for(const row of s.assets) {
    check(Array.isArray(row.values) && row.values.length && new Set(row.values.map(x=>x?.date)).size===row.values.length &&
      row.values.every(v=>object(v)&&validDate(v.date)&&num(v.amount)), 'Giá trị tài sản không hợp lệ.');
    volume+=row.values.reduce((maximum,v)=>Math.max(maximum,v.amount),0);
  }
  for(const row of s.goals) check(exists('jars',row.jar) && num(row.amount,1) && (!row.due || validDate(row.due)), 'Mục tiêu tiết kiệm không hợp lệ.');
  for(const row of s.tasks) {
    check(schedule(row) && validDate(row.due) && row.due>=row.first && validTime(row.time) && validTime(row.dueTime) &&
      (row.due!==row.first || row.dueTime>=row.time) && num(row.remind,0,525600) && ['low','normal','high'].includes(row.priority) &&
      ['task','event'].includes(row.type) && object(row.status) &&
      Object.entries(row.status).every(([date,status])=>validDate(date) && ['doing','done'].includes(status)), 'Công việc hoặc sự kiện không hợp lệ.');
  }
  for(const t of ordered(s.ledger)) {
    check(knownTypes.includes(t.type) && validDate(t.date) && validTime(t.time) && str(t.note) &&
      num(t.amount,t.type==='opening'||t.type==='adjust' ? -1e12 : ['income','payment'].includes(t.type) ? 0 : 1), 'Giao dịch không hợp lệ.');
    check(optional('accounts',t.account) && optional('jars',t.jar),'Tài khoản hoặc hũ không tồn tại.');
    if(!['jarMove','debtOpen'].includes(t.type)) check(exists('accounts',t.account),'Giao dịch thiếu tài khoản.');
    if(t.type==='transfer') check(exists('accounts',t.toAccount) && t.account!==t.toAccount,'Chọn hai tài khoản khác nhau.');
    if(t.type==='jarMove') check(optional('jars',t.toJar) && (t.jar||t.toJar) && (t.jar||'')!==(t.toJar||''),'Chọn nguồn và đích khác nhau.');
    if(t.type==='opening') { check(!opening.has(t.account),'Tài khoản có hai số dư đầu.'); opening.add(t.account); }
    if(t.type==='income') check(['net','total','detail'].includes(t.mode) && Array.isArray(t.costs) &&
      t.costs.every(row=>object(row)&&str(row.name,true)&&num(row.amount,1)) &&
      (t.mode==='detail' || t.costs.length<=(t.mode==='net' ? 0 : 1)), 'Chi phí công việc không hợp lệ.');
    if(t.category) check(['income','expense'].includes(t.type) && byId(s.categories,t.category)?.type===t.type,'Danh mục không đúng loại.');
    if(['payment','debtOpen'].includes(t.type)) {
      check(byId(s.debts,t.debt)?.direction===t.direction && exists('debts',t.debt),'Khoản nợ không tồn tại.');
      if(t.type==='debtOpen') {
        check(!debtOpening.has(t.debt),'Khoản nợ có hai giao dịch ban đầu.');
        debtOpening.add(t.debt);
        debtBalances.set(t.debt,t.amount);
      } else {
        check(num(t.interest)&&num(t.fee)&&(t.extra===undefined || num(t.extra) && t.fee===0 && t.interest===0) && moneyForPayment(t)>0 && (!t.period || validDate(t.period)),'Khoản thanh toán nợ không hợp lệ.');
        const outstanding=debtBalances.get(t.debt);
        check(outstanding!==undefined && t.amount<=outstanding,'Tiền gốc vượt dư nợ tại thời điểm thanh toán hoặc khoản nợ chưa phát sinh.');
        debtBalances.set(t.debt,outstanding-t.amount);
      }
    }
    if(t.rule) {
      check(t.type==='expense' && exists('rules',t.rule) && validDate(t.period),'Giao dịch định kỳ không hợp lệ.');
      const key=JSON.stringify([t.rule,t.period]);
      check(!bills.has(key),'Kỳ chi định kỳ đã được ghi nhận.');
      bills.add(key);
    }
    const shares=t.shares??[];
    check(Array.isArray(shares) && (!shares.length || ['opening','income','payment'].includes(t.type) && shares.reduce((n,r)=>n+(r?.rate??0),0)===10000 &&
      new Set(shares.map(row=>row?.id)).size===shares.length && shares.every(row=>object(row)&&exists('jars',row.id)&&num(row.rate,1,10000))), 'Tỷ lệ phân bổ giao dịch không hợp lệ.');
    const e=effects(t);
    volume+=Math.abs(t.amount)+e.work+e.interest+(t.type==='payment'?t.interest+(t.extra??0):0);
    check(Number.isSafeInteger(volume) && volume<=Number.MAX_SAFE_INTEGER/4,'Tổng giá trị giao dịch vượt phạm vi tính toán.');
  }
  check(opening.size===s.accounts.length && debtOpening.size===s.debts.length,'Thiếu giao dịch mở số dư hoặc ghi nhận nợ.');
  return s;
}
export function backup(s) {
  return JSON.stringify({app:'FinLife',schema:VERSION,exportedAt:new Date().toISOString(),data:validate(s)},null,2);
}
export function restore(text) {
  const file=JSON.parse(text);
  check(object(file) && file.app==='FinLife' && file.schema===VERSION,'Tệp sao lưu FinLife không hợp lệ hoặc khác phiên bản.');
  return validate(file.data);
}
