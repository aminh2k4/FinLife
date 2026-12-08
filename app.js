import * as M from './model.js';
import {openStorage,load,save,localRecords} from './storage.js';
import {localAccounts,usernamePattern} from './local-account.js';

const main=document.querySelector('#main'), nav=document.querySelector('#nav'), dialog=document.querySelector('#dialog');
const connection=document.querySelector('#connection'), toast=document.querySelector('#toast');
const accountLabel=document.querySelector('#account-label');
const today=()=>M.dateKey();
const vnd=new Intl.NumberFormat('vi-VN');
const fmt=n=>n==null ? '—' : vnd.format(n)+' ₫';
const human=d=>d ? d.split('-').reverse().join('/') : '—';
const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const amount=(n,cls='stat')=>'<strong class="money '+cls+'">'+fmt(n)+'</strong>';
const small=s=>'<small>'+esc(s)+'</small>';
const badge=s=>'<span class="status">'+esc(s)+'</span>';
const empty=s=>'<div class="empty">'+esc(s)+'</div>';
const row=(left,right='')=>'<div class="item"><div>'+left+'</div><div class="right">'+right+'</div></div>';
const title=(name,actions='',sub='')=>'<div class="title"><div>'+(sub?'<span class="eyebrow">'+esc(sub)+'</span>':'')+'<h1>'+esc(name)+'</h1></div><div class="toolbar">'+actions+'</div></div>';
const section=(name,body,actions='',cls='')=>'<section class="panel '+cls+'"><div class="section-head"><h2>'+esc(name)+'</h2><div class="toolbar">'+actions+'</div></div>'+body+'</section>';
const btn=(label,action,key='',cls='',attrs='')=>'<button type="button" class="'+cls+'" data-action="'+action+'" data-id="'+esc(key)+'" '+attrs+'>'+esc(label)+'</button>';
const primary=(label,action,key='')=>btn(label,action,key,'primary');
const actions=(...html)=>'<div class="toolbar">'+html.join('')+'</div>';
const list=html=>'<div class="list">'+html.join('')+'</div>';
const showList=(html,msg)=>html.length?list(html):empty(msg);
const progress=(v,max,label)=>max>0?'<progress class="progress" aria-label="'+esc(label)+'" value="'+Math.min(max,Math.max(v,0))+'" max="'+max+'"></progress>':'';
const nameOf=(group,key,fallback='—')=>M.byId(state[group],key)?.name??fallback;
const types={opening:'Số dư đầu',adjust:'Điều chỉnh',income:'Thu nhập',expense:'Chi tiêu',transfer:'Chuyển tài khoản',jarMove:'Chuyển hũ',debtOpen:'Ghi nhận nợ',payment:'Thanh toán nợ'};
const accountTypes={cash:'Tiền mặt',bank:'Ngân hàng',wallet:'Ví điện tử',other:'Khác'};
const repeatTypes={none:'Một lần',daily:'Theo ngày',weekly:'Theo tuần',monthly:'Theo tháng',custom:'Tùy chỉnh theo số ngày'};
const priorities={low:'Thấp',normal:'Bình thường',high:'Cao'};
const taskStates={todo:'Chưa làm',doing:'Đang thực hiện',done:'Hoàn thành'};
const tabs=[['home','Tổng quan','M3 10 12 3l9 7v10H3zM9 20v-6h6v6'],['money','Thu chi','M3 6h18v13H3zM3 10h18m-5 5h2'],['jars','Các hũ','M7 3h10M8 3v4l-3 4v10h14V11l-3-4V3M5 12h14'],['debts','Khoản nợ','M5 3h14v18l-3-2-4 2-4-2-3 2zM8 8h8m-8 4h8'],['calendar','Lịch','M3 5h18v16H3zM8 3v4m8-4v4M3 10h18m-14 4h3m4 0h3m-10 3h3']];
let db,state,accounts,session,sessionChannel,formRevision,formOwner;
let tab='home',moneyTab='ledger',calMode='month',calDate=today(),jarMonth=M.monthKey(today()),debtTab='out';
let reportMode='month',reportDate=today(),customFrom=M.monthStart(today()),customTo=today(),forecastMode='calendar';
let filter={query:'',type:'',account:'',category:'',from:'',to:''},archived=false;
let offlineReady=false,timer,lastDay=today(),lastMinute='',formAction,formPending=false;

function status() {
  connection.textContent=offlineReady ? (navigator.onLine?'Sẵn sàng ngoại tuyến':'Đang ngoại tuyến') : 'Đang chuẩn bị ngoại tuyến';
  accountLabel.textContent=session?.username??'Tài khoản';
}
function notify(message) {
  toast.textContent=message;
  clearTimeout(timer);
  timer=setTimeout(()=>toast.textContent='',4500);
}
const txContext=t=>t.type==='jarMove' ? [nameOf('jars',t.jar,'Chưa phân bổ'),nameOf('jars',t.toJar,'Chưa phân bổ')].join(' → ') :
  [nameOf('accounts',t.account,''),t.toAccount&&'→ '+nameOf('accounts',t.toAccount),
    t.debt&&nameOf('debts',t.debt),t.category&&nameOf('categories',t.category),t.jar&&nameOf('jars',t.jar)].filter(Boolean).join(' · ');
const txValue=t=>t.type==='income' ? M.net(t) : t.type==='expense' ? -t.amount :
  t.type==='payment' ? M.paymentCash(t) :
  t.type==='debtOpen' && t.account && t.direction==='in' ? -t.amount : t.amount;
function txRow(t) {
  return row('<strong>'+esc(types[t.type])+(t.note?' · '+esc(t.note):'')+'</strong><br>'+small(human(t.date)+' '+t.time+(txContext(t)?' · '+txContext(t):'')),
    amount(txValue(t),'')+btn('Chi tiết','tx-detail',t.id));
}
function financeRow(r) {
  const statusLabel=r.done?'Đã xử lý':r.date<today()?'Quá hạn':r.paid?'Một phần':'Đến hạn';
  const key=r.entry.id+'|'+r.date;
  return row('<strong>'+esc(r.entry.name)+'</strong><br>'+small(human(r.date)+' · '+(r.group==='bill'?'Chi định kỳ':r.entry.direction==='in'?'Khoản phải thu':'Khoản phải trả')),
    badge(statusLabel)+amount(r.left,'')+(!r.done?btn(r.group==='bill'?'Ghi nhận':'Thanh toán',r.group==='bill'?'pay-bill':'pay-debt',key):''));
}
const dueText=r=>r.due===r.date ? human(r.due)+' · '+r.entry.time+' – '+r.entry.dueTime : human(r.date)+' '+r.entry.time+' – '+human(r.due)+' '+r.entry.dueTime;
const currentTime=()=>new Date().toTimeString().slice(0,5);
function taskRow(r) {
  const key=r.entry.id+'|'+r.date;
  const overdue=r.status!=='done' && (r.due<today() || r.due===today() && r.entry.dueTime<currentTime());
  return row('<strong>'+esc(r.entry.name)+'</strong><br>'+small(dueText(r)+' · '+(r.entry.type==='event'?'Sự kiện':priorities[r.entry.priority]))+
    (r.entry.note?'<br>'+small(r.entry.note):''),badge(overdue?'Quá hạn':taskStates[r.status])+btn('Chi tiết','task-detail',key));
}
function upcoming() {
  const day=today(), end=M.addDays(day,7);
  const finance=M.planned(state,'1900-01-01',end).filter(r=>!r.done);
  const tasks=M.taskRows(state,'1900-01-01',M.addDays(day,365)).filter(r=>{
    const deadline=new Date(r.due+'T'+r.entry.dueTime).getTime();
    return r.status!=='done' && deadline-r.entry.remind*60000<=Date.now();
  }).sort((a,b)=>a.due.localeCompare(b.due));
  return {finance,tasks};
}
function chart(rows,label,labels) {
  if(!rows.some(row=>row.values.some(Boolean))) return empty('Chưa có số liệu trong khoảng này.');
  const maximum=Math.max(1,...rows.flatMap(row=>row.values.map(Math.abs)));
  return '<div class="chart" role="img" aria-label="'+esc(label)+'">'+rows.map(row=>{
    const detail=row.key+' · '+row.values.map((n,i)=>labels[i]+' '+fmt(n)).join(' · ');
    return '<div class="column" title="'+esc(detail)+'">'+row.values.map((n,i)=>'<span class="bar '+(i?'secondary ':'')+(n<0?'negative':'')+'" style="height:'+Math.max(n?2:0,Math.abs(n)/maximum*100)+'%"></span>').join('')+'</div>';
  }).join('')+'</div><details><summary>Xem số liệu biểu đồ</summary>'+list(rows.filter(r=>r.values.some(Boolean)).map(r=>row(esc(r.key),r.values.map((n,i)=>esc(labels[i]+' '+fmt(n))).join('<br>'))))+'</details>';
}
function home() {
  const day=today(), o=M.overview(state,day), monthly=M.report(state,M.monthStart(day),day), daily=M.report(state,day,day);
  const plan=M.forecast(state,day,forecastMode==='working');
  const reminders=upcoming();
  const date=new Intl.DateTimeFormat('vi-VN',{weekday:'long',day:'numeric',month:'long',year:'numeric'}).format(new Date());
  const hero='<div class="hero"><div><small>Tổng số dư hiện tại</small>'+amount(o.balance,'')+'</div><div class="hero-metrics"><div><small>Thu nhập tháng</small>'+amount(monthly.income)+'</div><div><small>Chi tiêu tháng</small>'+amount(monthly.expense)+'</div></div>'+
    actions(primary('+ Thu nhập','transaction','income'),btn('+ Chi tiêu','transaction','expense'))+'</div>';
  const goals='<div class="stack">'+[
    ['Hôm nay',daily.income,state.daily],['Tháng này',monthly.income,state.monthly]
  ].map(([label,value,target])=>'<div><div class="row"><strong>'+label+'</strong>'+small(fmt(value)+(target?' / '+fmt(target):''))+'</div>'+progress(value,target,label)+'</div>').join('')+
    '<hr><div class="row"><strong>Dự báo cuối tháng</strong>'+amount(plan.estimate,'')+'</div>'+
    actions(btn('Ngày lịch','forecast','calendar','',forecastMode==='calendar'?'aria-pressed="true"':'aria-pressed="false"'),btn('Ngày làm việc','forecast','working','',forecastMode==='working'?'aria-pressed="true"':'aria-pressed="false"'))+
    small('Bình quân '+fmt(plan.average)+' · '+plan.elapsed+' ngày đã qua · '+plan.remaining+' ngày còn lại')+
    (state.monthly?small('Còn thiếu '+fmt(plan.needed)+' · Cần mỗi ngày còn lại '+fmt(plan.dailyNeeded)):'')+'</div>';
  return title('Tổng quan','',date)+'<div class="home-grid">'+hero+section('Mục tiêu thu nhập',goals,btn('Thiết lập','income-goals'))+'</div>'+
    '<div class="grid compact-stack">'+section('Tài sản ròng',amount(o.wealth)+list([row('Khoản phải thu',fmt(o.receivable)),row('Tài sản khác',fmt(o.assets)),row('Nợ phải trả',fmt(o.payable))]),btn('Quản lý','assets'))+
    section('Nhắc nhở',showList([...reminders.finance.slice(0,3).map(financeRow),...reminders.tasks.slice(0,3).map(taskRow)],'Không có mục cần nhắc.'),btn('Xem tất cả','reminders'))+'</div>'+
    section('Giao dịch gần đây',showList(M.ordered(state.ledger).reverse().filter(t=>t.date<=day).slice(0,5).map(txRow),'Chưa có giao dịch. Thêm tài khoản và số dư đầu để bắt đầu.'),btn('Tài khoản','money-tab','accounts')+btn('Báo cáo','money-tab','reports'));
}
function reportPeriod() {
  if(reportMode==='custom') return [customFrom,customTo];
  if(reportMode==='day') return [reportDate,reportDate];
  if(reportMode==='week') return [M.weekStart(reportDate),M.addDays(M.weekStart(reportDate),6)];
  if(reportMode==='year') return [reportDate.slice(0,4)+'-01-01',reportDate.slice(0,4)+'-12-31'];
  return [M.monthStart(reportDate),M.monthEnd(reportDate)];
}
function reportView() {
  const [from,to]=reportPeriod(), r=M.report(state,from,to);
  const metrics=[['Doanh thu',r.gross],['Chi phí công việc',r.work],['Thu nhập ròng',r.income],['Chi tiêu sinh hoạt',r.living],['Lãi vay và phí',r.interest],...(r.debtDifference?[['Chênh lệch trả nợ',r.debtDifference]]:[]),['Gốc đã trả',r.principalPaid],['Gốc đã thu',r.principalReceived],['Dòng tiền vào',r.cashIn],['Dòng tiền ra',r.cashOut],['Tài sản ròng cuối kỳ',M.overview(state,to).wealth]];
  const points=[];
  const perDay=M.daysBetween(from,to)<=45;
  for(let d=perDay?from:M.monthStart(from);d<=to;d=perDay?M.addDays(d,1):M.addMonths(d,1)) {
    const end=perDay?d:M.monthEnd(d);
    const t=M.report(state,d<from?from:d,end>to?to:end);
    points.push({key:perDay?human(d):M.monthKey(d),values:[t.income,t.expense]});
  }
  const wealth=Array.from({length:6},(_,i)=>{
    const d=M.addMonths(M.monthStart(to),i-5);
    return {key:M.monthKey(d),values:[M.overview(state,i===5?to:M.monthEnd(d)).wealth]};
  });
  return section('Khoảng báo cáo','<form class="filters" data-local="report">'+
    select('reportMode','Kỳ',[['day','Ngày'],['week','Tuần'],['month','Tháng'],['year','Năm'],['custom','Tùy chọn']],reportMode)+
    (reportMode==='custom'?dateField('from','Từ ngày',customFrom)+dateField('to','Đến ngày',customTo):dateField('date','Ngày tham chiếu',reportDate))+
    '<button>Lọc</button></form>'+small(human(from)+' – '+human(to)))+
    section('Chỉ số', '<div class="cards">'+metrics.map(([k,v])=>'<div><small>'+k+'</small>'+amount(v)+'</div>').join('')+'</div>')+
    section('Thu nhập và chi tiêu',small('Trắng · Thu nhập ròng   /   Xám · Chi tiêu')+chart(points,'Biểu đồ thu nhập và chi tiêu',['Thu nhập','Chi tiêu']))+
    section('Cơ cấu chi phí',showList(Object.entries(r.categories).sort((a,b)=>b[1]-a[1]).map(([key,value])=>row(esc(key==='interest'?'Lãi vay và phí':key==='debtDifference'?'Chênh lệch trả nợ':nameOf('categories',key,'Chưa phân loại')),fmt(value))), 'Chưa có chi phí.'))+
    section('Biến động tài sản ròng',chart(wealth,'Biểu đồ tài sản ròng sáu tháng',['Tài sản ròng']));
}

function moneyView() {
  const sub=[['ledger','Giao dịch'],['accounts','Tài khoản'],['categories','Danh mục'],['rules','Chi định kỳ'],['reports','Báo cáo']];
  let body;
  if(moneyTab==='accounts') {
    const o=M.overview(state);
    body=section('Tổng số dư',amount(o.balance),btn('Chuyển khoản','transaction','transfer')+primary('Thêm tài khoản','account'))+
      section('Danh sách tài khoản',showList(state.accounts.filter(a=>archived||!a.archived).map(a=>row('<strong>'+esc([a.icon,a.name].filter(Boolean).join(' '))+'</strong><br>'+small(accountTypes[a.type]+(a.archived?' · Đã lưu trữ':''))+
        (a.note?'<br>'+small(a.note):''),amount(o.accounts[a.id]??0,'')+actions(btn('Lịch sử','account-history',a.id),btn('Sửa','account',a.id)))), 'Chưa có tài khoản.'),btn(archived?'Ẩn mục lưu trữ':'Hiện mục lưu trữ','archive-toggle'));
  } else if(moneyTab==='categories') {
    body=['income','expense'].map(type=>section(type==='income'?'Nguồn thu':'Danh mục chi',
      showList(state.categories.filter(c=>c.type===type).map(c=>row('<strong>'+esc(c.name)+'</strong>'+(c.archived?' '+badge('Đã ẩn'):''),btn('Sửa','category',c.id))), 'Chưa có danh mục.'),primary('Thêm','new-category',type))).join('');
  } else if(moneyTab==='rules') {
    body=section('Chi phí định kỳ',showList(state.rules.map(r=>row('<strong>'+esc(r.name)+'</strong><br>'+small(repeatTypes[r.repeat]+' · '+human(r.first)+(r.archived?' · Đã dừng':'')),amount(r.amount,'')+btn('Sửa','rule',r.id))), 'Chưa có khoản chi định kỳ.'),primary('Thêm khoản định kỳ','rule'))+
      section('Kỳ thanh toán',showList(M.planned(state,'1900-01-01',M.addMonths(today(),1)).filter(r=>r.group==='bill').map(financeRow),'Chưa có kỳ thanh toán.'));
  } else if(moneyTab==='reports') body=reportView();
  else {
    const all=M.ordered(state.ledger).reverse();
    const filtered=all.filter(t=>(!filter.type||t.type===filter.type) && (!filter.account||t.account===filter.account||t.toAccount===filter.account) &&
      (!filter.category||t.category===filter.category) && (!filter.from||t.date>=filter.from) && (!filter.to||t.date<=filter.to) &&
      (!filter.query||[types[t.type],t.note,txContext(t),String(txValue(t)),...(t.costs??[]).map(c=>c.name)].join(' ').toLocaleLowerCase('vi').includes(filter.query.trim().toLocaleLowerCase('vi'))));
    body=section('Lịch sử giao dịch','<form class="filters" data-local="filter">'+
      input('query','Tìm giao dịch',filter.query,{required:false,type:'search'})+
      select('type','Loại',[['','Tất cả'],...Object.entries(types)],filter.type)+
      select('account','Tài khoản',[['','Tất cả'],...choices(state.accounts)],filter.account)+
      select('category','Danh mục',[['','Tất cả'],...choices(state.categories)],filter.category)+
      dateField('from','Từ ngày',filter.from,false)+dateField('to','Đến ngày',filter.to,false)+'<button>Lọc</button>'+btn('Xóa bộ lọc','clear-filter')+'</form>'+
      '<div id="filtered">'+showList(filtered.map(txRow),'Không tìm thấy giao dịch.')+'</div>',
      primary('+ Thu nhập','transaction','income')+btn('+ Chi tiêu','transaction','expense')+btn('Chuyển khoản','transaction','transfer')+btn('Điều chỉnh','transaction','adjust'));
  }
  return title('Thu chi')+'<div class="tabs">'+sub.map(([k,label])=>btn(label,'money-tab',k,'','aria-pressed="'+(moneyTab===k)+'"')).join('')+'</div>'+body;
}
function jarsView() {
  const day=jarMonth+'-01', end=M.monthEnd(day);
  const o=M.overview(state), inMonth=M.overview(state,end);
  const commitments=M.jarCommitments(state,day,end);
  const sum=M.active(state.jars).reduce((a,b)=>a+b.rate,0);
  const cards=state.jars.filter(j=>archived||!j.archived).map(j=>{
    const b=inMonth.budget[j.id]??{received:0,spent:0,transfers:0};
    const budget=b.received+b.transfers;
    const {debt=0,bill=0}=commitments[j.id]??{};
    const pending=debt+bill;
    const projected=(inMonth.jars[j.id]??0)-pending;
    return '<div class="panel stack"><div class="row"><h3>'+esc(j.name)+'</h3>'+badge(j.archived?'Đã lưu trữ':vnd.format(j.rate/100)+'%')+'</div>'+
      '<div>'+small('Số dư thực tế')+amount(o.jars[j.id]??0)+'</div>'+
      (pending?'<div class="jar-projection"><div class="row">'+small('Số dư sau dự chi')+(projected<0?badge('Thiếu tiền'):'')+'</div>'+amount(projected)+
        list([debt?row('Nợ chưa trả',fmt(-debt)):'',bill?row('Chi định kỳ chưa trả',fmt(-bill)):''].filter(Boolean))+'</div>':'')+
      '<div>'+small('Đã chi '+fmt(b.spent)+' · Ngân sách còn '+fmt(budget-b.spent-pending))+progress(b.spent+pending,budget,'Đã chi và dự chi')+'</div>'+
      small('Phân bổ '+fmt(b.received)+' · Chuyển ròng '+fmt(b.transfers))+
      actions(btn('Lịch sử','jar-history',j.id),btn('Sửa','jar',j.id))+'</div>';
  });
  return title('Các hũ',primary('Thêm hũ','jar')+btn('Chuyển hũ','transaction','jarMove'))+
    section('Ngân sách tháng','<div class="row">'+small('Chưa phân bổ '+fmt(o.free)+' · Tỷ lệ đang dùng '+vnd.format(sum/100)+'%')+
      '<form class="toolbar" data-local="jar-month">'+input('month','Kỳ ngân sách',jarMonth,{type:'month'})+'<button>Xem</button></form></div>'+
      (cards.length?'<div class="cards">'+cards.join('')+'</div>':empty('Tạo hũ để tự động phân bổ từ các khoản thu mới.')),
      btn('Tỷ lệ và lưu trữ','rates')+btn(archived?'Ẩn mục lưu trữ':'Hiện mục lưu trữ','archive-toggle'))+
    section('Mục tiêu tiết kiệm',showList(state.goals.map(g=>{
      const value=o.jars[g.jar]??0;
      return row('<strong>'+esc(g.name)+'</strong><br>'+small(nameOf('jars',g.jar)+(g.due?' · '+human(g.due):''))+'<br>'+small(fmt(value)+' / '+fmt(g.amount))+progress(value,g.amount,g.name),btn('Sửa','saving',g.id));
    }),'Chưa có mục tiêu tiết kiệm.'),primary('Thêm mục tiêu','saving'));
}
function debtView() {
  const o=M.overview(state);
  const entries=state.debts.filter(d=>d.direction===debtTab);
  const day=today();
  const picks=M.planned(state,'1900-01-01',M.addMonths(day,1)).filter(r=>r.group==='debt'&&r.entry.direction===debtTab);
  const monthDue=picks.filter(r=>r.date>=M.monthStart(day)&&r.date<=M.monthEnd(day)).reduce((sum,r)=>sum+r.left,0);
  return title('Khoản nợ',primary('Thêm khoản nợ','debt'))+
    '<div class="tabs">'+btn('Phải trả','debt-tab','out','','aria-pressed="'+(debtTab==='out')+'"')+btn('Phải thu','debt-tab','in','','aria-pressed="'+(debtTab==='in')+'"')+'</div>'+
    section(debtTab==='out'?'Tổng phải trả':'Tổng phải thu',amount(debtTab==='out'?o.payable:o.receivable)+showList(entries.map(d=>{
      const outstanding=o.debts[d.id]??0;
      const opening=state.ledger.find(t=>t.type==='debtOpen'&&t.debt===d.id);
      const overdue=picks.some(r=>r.entry.id===d.id&&!r.done&&r.date<today());
      const pending=opening?.date>today();
      return row('<strong>'+esc(d.name)+'</strong><br>'+small([d.kind,d.party].filter(Boolean).join(' · '))+'<br>'+badge(pending?'Chưa phát sinh':overdue?'Quá hạn':outstanding?'Đang theo dõi':'Đã tất toán'),
        amount(outstanding,'')+actions(btn('Chi tiết','debt-detail',d.id),outstanding>0?btn('Thanh toán','pay-debt',d.id):''));
    }),'Chưa có khoản nợ.'))+
    section('Lịch thanh toán','<div class="row month-due">'+
      small(debtTab==='out'?'Chưa trả trong tháng':'Chưa thu trong tháng')+amount(monthDue,'')+'</div>'+
      showList(picks.map(financeRow),'Chưa có kỳ thanh toán.'));
}
function calendarView() {
  const start=calMode==='month'?M.monthStart(calDate):calMode==='week'?M.weekStart(calDate):calDate;
  const end=calMode==='month'?M.monthEnd(calDate):calMode==='week'?M.addDays(start,6):start;
  const rows=M.taskRows(state,start,end), planned=M.planned(state,start,end);
  const cal=calMode==='day'?'':'<div class="calendar">'+['T2','T3','T4','T5','T6','T7','CN'].map(d=>'<small class="calendar-day">'+d+'</small>').join('')+
    Array.from({length:M.daysBetween(M.weekStart(start),end)+1},(_,i)=>{
      const date=M.addDays(M.weekStart(start),i);
      if(date<start) return '<span></span>';
      const count=rows.filter(r=>r.date===date).length+planned.filter(r=>r.date===date).length;
      return '<button type="button" data-action="cal-date" data-id="'+date+'" aria-pressed="'+(date===calDate)+'" aria-label="'+human(date)+', '+count+' mục">'+Number(date.slice(-2))+(count?'<small>'+count+' mục</small>':'')+'</button>';
    }).join('')+'</div>';
  const todo=rows.filter(r=>calMode==='week'||r.date===calDate);
  const finance=planned.filter(r=>calMode==='week'||r.date===calDate);
  const done=todo.filter(r=>r.entry.type==='task'&&r.status==='done').length, total=todo.filter(r=>r.entry.type==='task').length;
  const late=M.taskRows(state,'1900-01-01',today()).filter(r=>r.entry.type==='task' && r.status!=='done' && (r.due<today() || r.due===today() && r.entry.dueTime<currentTime()));
  return title('Lịch',primary('+ Công việc','new-task','task')+btn('+ Sự kiện','new-task','event'))+
    '<div class="calendar-layout">'+section('Thời gian biểu','<div class="toolbar">'+[['day','Ngày'],['week','Tuần'],['month','Tháng']].map(([key,label])=>btn(label,'cal-mode',key,'','aria-pressed="'+(key===calMode)+'"')).join('')+'</div>'+
    '<div class="row calendar-controls">'+actions(btn('Trước','cal-step','-1'),btn('Hôm nay','cal-date',today()),btn('Sau','cal-step','1'))+small(human(start)+(end!==start?' – '+human(end):''))+'</div>'+cal,
    '')+'<div class="calendar-agenda">'+section(calMode==='week'?'Công việc và sự kiện trong tuần':'Công việc và sự kiện · '+human(calDate),
    (total?small(done+'/'+total+' công việc hoàn thành')+progress(done,total,'Công việc hoàn thành'):'')+showList(todo.map(taskRow),'Không có công việc hay sự kiện trong kỳ này.'))+
    section('Lịch tài chính',showList(finance.map(financeRow),'Chưa có thanh toán dự kiến trong kỳ này.'))+
    section('Công việc quá hạn',showList(late.map(taskRow),'Không có công việc quá hạn.'))+'</div></div>';
}
function render(focus=false) {
  if(!state) return;
  nav.innerHTML=tabs.map(([key,label,path])=>'<button data-action="tab" data-id="'+key+'" '+(key===tab?'aria-current="page"':'')+'><svg class="nav-icon" aria-hidden="true" viewBox="0 0 24 24"><path d="'+path+'"></path></svg>'+label+'</button>').join('');
  main.innerHTML={home,money:moneyView,jars:jarsView,debts:debtView,calendar:calendarView}[tab]();
  if(focus) { main.focus(); window.scrollTo(0,0); }
}

function input(key,label,value='',options={}) {
  const {type='text',required=true,min,max,step,placeholder,extra=''}=options;
  return '<label>'+esc(label)+'<input name="'+key+'" type="'+type+'" value="'+esc(value)+'" '+(required?'required ':'')+
    (min==null?'':'min="'+min+'" ')+(max==null?'':'max="'+max+'" ')+(step==null?'':'step="'+step+'" ')+
    (placeholder?'placeholder="'+esc(placeholder)+'" ':'')+(type==='text'||type==='search'?'maxlength="1800" ':'')+extra+'></label>';
}
const number=(key,label,value='',min=0,max=1e12,step=1)=>input(key,label,value,{type:'number',min,max,step});
const dateField=(key,label,value='',required=true)=>input(key,label,value,{type:'date',min:'1900-01-01',max:'2199-12-31',required});
const checkbox=(key,label,on=false)=>'<label class="check"><input type="checkbox" name="'+key+'" '+(on?'checked':'')+'>'+esc(label)+'</label>';
const area=(key,label,value='',placeholder='')=>'<label>'+esc(label)+'<textarea name="'+key+'" rows="3" maxlength="1800" placeholder="'+esc(placeholder)+'">'+esc(value)+'</textarea></label>';
function select(key,label,options,selected='',required=false) {
  return '<label>'+esc(label)+'<select name="'+key+'" '+(required?'required':'')+'>'+options.map(([value,text])=>'<option value="'+esc(value)+'" '+(String(value)===String(selected)?'selected':'')+'>'+esc(text)+'</option>').join('')+'</select></label>';
}
const choices=rows=>rows.map(r=>[r.id,r.name+(r.archived?' · Lưu trữ':'')]);
const optionsFor=(rows,keep='')=>choices(rows.filter(r=>!r.archived||r.id===keep));
const accountField=(key,label,value='',required=true)=>select(key,label,[['',required?'Chọn tài khoản':'Không ghi dòng tiền'],...optionsFor(state.accounts,value)],value,required);
const jarField=(key,label,value='',blank='Chưa phân bổ')=>select(key,label,[['',blank],...optionsFor(state.jars,value)],value);
const categoryField=(type,value='')=>select('category',type==='income'?'Nguồn thu':'Danh mục chi',[['','Chưa phân loại'],...optionsFor(state.categories.filter(c=>c.type===type),value)],value);
const fields=(...html)=>'<div class="fields">'+html.join('')+'</div>';
const value=(data,key)=>String(data.get(key)??'').trim();
const numeric=(data,key)=>Number(value(data,key));
const need=(condition,message)=>{if(!condition) throw new Error(message);};
function openForm(heading,html,callback=null,submit='Lưu') {
  formAction=callback;
  formRevision=state?.revision;
  formOwner=session?.username;
  dialog.innerHTML='<div class="section-head"><h2 id="dialog-heading">'+esc(heading)+'</h2>'+btn('Đóng','close')+'</div>'+
    '<div class="dialog-body">'+(callback?'<form id="edit-form">'+html+'<div class="dialog-footer"><p class="error" role="alert"></p><button type="submit" class="primary">'+esc(submit)+'</button></div></form>':html)+'</div>';
  if(!dialog.open) dialog.showModal();
  dialog.scrollTop=0;
  for(const group of dialog.querySelectorAll('[data-cost-mode],[data-debt-schedule],[data-repeat-fields]')) {
    for(const field of group.querySelectorAll('input,select,textarea,button')) field.disabled=group.hidden || !!field.closest('[hidden]');
  }
}
function replace(rows,item) {
  const index=rows.findIndex(r=>r.id===item.id);
  if(index<0) rows.push(item); else rows[index]=item;
}
function clone() { return structuredClone(state); }
function entry(old,props) { return {...old,id:old?.id??M.id(),...props}; }
function snapshot(old,t) {
  if(!['opening','income','payment'].includes(t.type) || t.type==='payment'&&t.direction!=='in') return [];
  if(old) return old.shares??[];
  if((t.type==='opening'?t.amount:M.net(t))<=0) return M.active(state.jars).filter(j=>j.rate>0).map(j=>({id:j.id,rate:j.rate}));
  // With no configured shares, money remains available for manual allocation.
  return M.active(state.jars).some(j=>j.rate>0) ? M.rates(state) : [];
}
async function commit(next,transaction) {
  if(dialog.open && (formRevision!==state.revision || formOwner!==session?.username)) {
    throw new Error('Sổ đã thay đổi. Hãy mở lại biểu mẫu để thao tác trên dữ liệu mới nhất.');
  }
  M.validate(next);
  if(transaction) {
    const notices=M.warnings(state,next,transaction);
    if(notices.length && !window.confirm(notices.join('\n')+'\n\nBạn vẫn muốn lưu?')) return false;
  }
  try {
    if(session) { session=await accounts.save(session,next); state=session.book; }
    else state=await save(db,next,state.revision);
  }
  catch(error) {
    if(error.code==='revision') {
      if(session) { session=await accounts.refresh(session);state=session.book; }
      else state=await load(db);
      render();
    }
    if(error.code==='session') await checkRememberedSession();
    throw error;
  }
  if(dialog.open) dialog.close();
  render();
  notify('Đã lưu trên thiết bị.');
  return true;
}
function txBase(data,old,type) {
  return entry(old,{type,date:value(data,'date'),time:value(data,'time')||'00:00',note:value(data,'note')});
}
const timeField=(key,label,value='00:00')=>input(key,label,value,{type:'time'});
const when=t=>fields(dateField('date','Ngày',t?.date??today()),timeField('time','Giờ',t?.time??currentTime()));
const recurrence=(r={},label='Ngày bắt đầu',defaultRepeat='monthly')=>{
  const repeat=r.repeat??defaultRepeat;
  return dateField('first',label,r.first||today())+
    select('repeat','Chu kỳ',Object.entries(repeatTypes),repeat)+
    '<div class="stack" data-repeat-fields '+(repeat==='none'?'hidden':'')+'>'+
    fields(number('every','Khoảng lặp',r.every||1,1,365),dateField('until','Kết thúc lặp',r.until||'',false))+
    '<small data-repeat-hint>'+repeatHint(repeat)+'</small></div>';
};
const repeatHint=repeat=>({daily:'Số ngày giữa hai lần.',weekly:'Số tuần giữa hai lần.',monthly:'Số tháng giữa hai lần.',custom:'Số ngày tùy chỉnh giữa hai lần.'}[repeat]??'');
const getRecurrence=d=>({first:value(d,'first'),repeat:value(d,'repeat'),every:numeric(d,'every')||1,until:value(d,'until')});

const costLine=(row={},removable=true)=>'<div class="fields cost-line">'+input('costName','Tên chi phí',row.name??'',{required:false})+
  input('costValue','Số tiền (₫)',row.amount??'',{type:'number',min:1,max:1e12,required:false})+
  (removable?btn('Bỏ dòng','remove-cost'):'')+'</div>';
function transactionForm(type,old=null,prefill={}) {
  const t=old??prefill;
  if(type==='payment') return paymentForm(t.debt,t.period,old);
  if(type==='opening') return accountForm(M.byId(state.accounts,t.account));
  if(type==='debtOpen') return debtForm(M.byId(state.debts,t.debt));
  if(type!=='jarMove' && !M.active(state.accounts).length && !old) {
    openForm('Thêm tài khoản trước',empty('Giao dịch này cần một tài khoản đang hoạt động.')+primary('Thêm tài khoản','account'));
    return;
  }
  let html=when(t.date?t:undefined);
  if(type!=='jarMove') html+=accountField('account','Tài khoản',t.account??(M.active(state.accounts).length===1?M.active(state.accounts)[0].id:''));
  if(type==='income') {
    const mode=t.mode??'net';
    html+=categoryField('income',t.category)+select('mode','Cách nhập',[['net','Thu nhập thực nhận'],['total','Doanh thu và tổng chi phí'],['detail','Doanh thu và từng chi phí']],mode)+
      number('amount','Số tiền / doanh thu (₫)',t.amount??'',0)+
      '<div data-cost-mode="total" '+(mode==='total'?'':'hidden')+'>'+number('totalCost','Tổng chi phí công việc (₫)',mode==='total'?t.costs[0]?.amount??0:0)+'</div>'+
      '<div class="stack" data-cost-mode="detail" '+(mode==='detail'?'':'hidden')+'><div id="cost-lines">'+((mode==='detail'&&t.costs.length?t.costs:[{}]).map(c=>costLine(c)).join(''))+'</div>'+btn('Thêm dòng chi phí','add-cost')+'</div>';
  } else {
    html+=number('amount',type==='adjust'?'Chênh lệch cần điều chỉnh (₫)':'Số tiền (₫)',t.amount??'',type==='adjust'?-1e12:1);
    if(type==='expense') html+=categoryField('expense',t.category)+jarField('jar','Hũ chi',t.jar);
    if(type==='transfer') html+=accountField('toAccount','Tài khoản nhận',t.toAccount);
    if(type==='jarMove') html+=fields(jarField('jar','Chuyển từ',t.jar),jarField('toJar','Chuyển đến',t.toJar));
    if(type==='adjust') html+=small('Nhập chênh lệch dương để tăng số dư, âm để giảm số dư.');
  }
  if(t.rule) html+=small('Kỳ '+human(t.period)+' · '+nameOf('rules',t.rule));
  openForm(types[type],html+area('note','Ghi chú',t.note),async data=>{
    const next=clone(), tx=txBase(data,old,type);
    tx.amount=numeric(data,'amount');
    if(type!=='jarMove') tx.account=value(data,'account');
    if(type==='adjust') need(tx.amount!==0,'Nhập chênh lệch khác 0.');
    if(type==='income') {
      tx.category=value(data,'category');
      tx.mode=value(data,'mode');
      const total=numeric(data,'totalCost');
      tx.costs=[];
      if(tx.mode==='total'&&total) tx.costs=[{name:'Chi phí công việc',amount:total}];
      if(tx.mode==='detail') {
        const amounts=data.getAll('costValue'), names=data.getAll('costName');
        tx.costs=names.map((name,i)=>({name:name.trim(),amount:Number(amounts[i])})).filter(r=>r.name||r.amount);
      }
      need(tx.amount>0||tx.costs.length>0,'Nhập doanh thu, thu nhập thực nhận hoặc chi phí công việc.');
    }
    if(type==='expense') Object.assign(tx,{category:value(data,'category'),jar:value(data,'jar'),rule:t.rule??'',period:t.period??''});
    if(type==='transfer') tx.toAccount=value(data,'toAccount');
    if(type==='jarMove') Object.assign(tx,{jar:value(data,'jar'),toJar:value(data,'toJar')});
    tx.shares=snapshot(old,tx);
    replace(next.ledger,tx);
    return commit(next,tx);
  });
}
function txDetail(t) {
  const e=M.effects(t);
  const split=e.jars.map(([key,n])=>row(esc(nameOf('jars',key)),fmt(n)));
  const breakdown=t.type==='income'?
    [row('Doanh thu / thực nhận',fmt(t.amount)),...(t.costs??[]).map(c=>row(esc(c.name),fmt(c.amount))),row('Thu nhập ròng',fmt(e.income))]:
    t.type==='payment'?[
      row('Đã trừ dư gốc',fmt(t.amount)),
      ...(t.extra?[row('Chênh lệch',fmt(t.extra))]:[]),
      ...(t.interest?[row('Lãi đã ghi',fmt(t.interest))]:[]),
      ...(t.fee?[row('Phí đã ghi',fmt(t.fee))]:[]),
      row('Kỳ liên kết',esc(t.period?human(t.period):'Không gắn kỳ'))
    ]:[];
  openForm(types[t.type],'<div class="stack">'+amount(txValue(t))+small(human(t.date)+' '+t.time+' · '+txContext(t))+
    (t.note?'<p>'+esc(t.note)+'</p>':'')+list([...breakdown,...split])+
    actions(primary('Sửa','edit-tx',t.id),!['opening','debtOpen'].includes(t.type)?btn('Xóa giao dịch','delete-tx',t.id):'')+'</div>');
}
function accountForm(old) {
  const opening=old&&state.ledger.find(t=>t.type==='opening'&&t.account===old.id);
  openForm(old?'Sửa tài khoản':'Thêm tài khoản',input('name','Tên tài khoản',old?.name)+
    fields(select('type','Loại tài khoản',Object.entries(accountTypes),old?.type),input('icon','Biểu tượng',old?.icon,{required:false}))+
    fields(number('amount','Số dư ban đầu (₫)',opening?.amount??0,-1e12),dateField('date','Ngày số dư đầu',opening?.date??today()))+
    area('note','Ghi chú',old?.note)+(old?checkbox('archived','Lưu trữ tài khoản',old.archived):''),
  async d=>{
    const next=clone(), a=entry(old,{name:value(d,'name'),type:value(d,'type'),icon:value(d,'icon'),note:value(d,'note'),archived:d.has('archived')});
    const t=entry(opening,{type:'opening',account:a.id,amount:numeric(d,'amount'),date:value(d,'date'),time:'00:00',note:''});
    t.shares=snapshot(opening,t);
    replace(next.accounts,a);
    replace(next.ledger,t);
    return commit(next,t);
  });
}
function jarForm(old) {
  openForm(old?'Sửa hũ':'Thêm hũ',input('name','Tên hũ',old?.name)+area('note','Ghi chú',old?.note)+
    small('Chỉnh tỷ lệ và lưu trữ hũ trong mục Tỷ lệ và lưu trữ.'),
  d=>{
    const next=clone();
    replace(next.jars,entry(old,{name:value(d,'name'),note:value(d,'note'),rate:old?.rate??(M.active(state.jars).length===0?10000:0)}));
    return commit(next);
  });
}
function ratesForm() {
  const jars=state.jars;
  if(!jars.length) { jarForm(); return; }
  openForm('Tỷ lệ và lưu trữ',small('Nhập tổng 100% cho các hũ đang dùng. Tỷ lệ đã áp dụng trong giao dịch cũ được giữ nguyên.')+
    jars.map((j,i)=>fields(number('rate'+i,j.name+' (%)',j.rate/100,0,100,.01),checkbox('archive'+i,'Lưu trữ',j.archived))).join(''),d=>{
    const next=clone();
    for(const [i,j] of next.jars.entries()) {
      j.rate=Math.round(numeric(d,'rate'+i)*100);
      j.archived=d.has('archive'+i);
    }
    const live=M.active(next.jars);
    if(live.length) M.rates(next);
    return commit(next);
  });
}
function categoryForm(type,old) {
  openForm(type==='income'?'Nguồn thu':'Danh mục chi',input('name','Tên',old?.name)+(old?checkbox('archived','Ẩn danh mục',old.archived):''),d=>{
    const next=clone();
    replace(next.categories,entry(old,{type,name:value(d,'name'),archived:d.has('archived')}));
    return commit(next);
  });
}
function ruleForm(old) {
  openForm(old?'Sửa khoản định kỳ':'Thêm khoản định kỳ',input('name','Tên khoản chi',old?.name)+number('amount','Số tiền (₫)',old?.amount??'',1)+
    accountField('account','Tài khoản dự kiến',old?.account)+jarField('jar','Hũ chi',old?.jar)+categoryField('expense',old?.category)+
    recurrence(old,'Kỳ đầu tiên')+area('note','Ghi chú',old?.note)+(old?checkbox('archived','Dừng các kỳ dự kiến',old.archived):''),
  d=>{
    const next=clone();
    replace(next.rules,entry(old,{...getRecurrence(d),name:value(d,'name'),amount:numeric(d,'amount'),account:value(d,'account'),
      jar:value(d,'jar'),category:value(d,'category'),note:value(d,'note'),archived:d.has('archived')}));
    return commit(next);
  });
}
const debtLabels={
  out:{party:'Chủ nợ',openingAccount:'Tài khoản nhận tiền vay',account:'Tài khoản trả nợ mặc định',scheduled:'Lập lịch trả nợ'},
  in:{party:'Người vay',openingAccount:'Tài khoản dùng để cho vay',account:'Tài khoản nhận tiền trả mặc định',scheduled:'Lập lịch thu nợ'}
};
function debtSchedule(old,opening) {
  const repeat=old?.repeat??'monthly';
  const legacy=repeat==='monthly'&&old?.every>1;
  const choices=[...Object.entries(repeatTypes)];
  if(legacy) choices.push(['legacy-monthly','Mỗi '+old.every+' tháng (lịch cũ)']);
  return dateField('first','Ngày đến hạn đầu tiên',old?.first||opening?.date||today())+
    select('debtRepeat','Chu kỳ',choices,legacy?'legacy-monthly':repeat)+
    '<div data-debt-cycle="count">'+number('every','Khoảng lặp',old?.every??1,1,365)+'</div>'+
    '<div data-debt-cycle="end">'+dateField('until','Ngày kết thúc lặp',old?.until||'',false)+'</div>'+
    '<div data-debt-cycle="amount">'+number('amount','Số tiền dự kiến mỗi kỳ (₫)',old?.amount??'',1)+'</div>';
}
function debtForm(old) {
  const opening=old&&state.ledger.find(t=>t.type==='debtOpen'&&t.debt===old.id);
  const direction=old?.direction??debtTab;
  const labels=debtLabels[direction];
  openForm(old?'Sửa khoản nợ':'Thêm khoản nợ','<div class="stack" data-debt-form="'+direction+'">'+
    input('name','Tên khoản nợ',old?.name)+
    fields(old?'<p>'+esc(direction==='in'?'Khoản phải thu':'Khoản phải trả')+'</p>':select('direction','Chiều giao dịch',[['out','Phải trả'],['in','Phải thu']],direction),
      input('kind','Loại nợ',old?.kind,{required:false,placeholder:'Ngân hàng, trả góp, cá nhân…'}))+
    input('party',labels.party,old?.party,{required:false})+
    fields(number('principal','Gốc ban đầu (₫)',opening?.amount??'',1),dateField('date','Ngày phát sinh',opening?.date??today()))+
    accountField('openingAccount',labels.openingAccount,opening?.account,false)+
    '<div data-debt-side="in">'+jarField('openingJar','Hũ dùng khi cho vay',opening?.jar)+'</div>'+
    accountField('account',labels.account,old?.account,false)+
    '<div data-debt-side="out">'+jarField('jar','Hũ trả nợ mặc định',old?.jar)+'</div>'+
    checkbox('scheduled',labels.scheduled,!!old?.first)+'<div class="stack" data-debt-schedule>'+
    debtSchedule(old,opening)+'</div>'+area('note','Ghi chú',old?.note)+'</div>',
  d=>{
    const next=clone();
    const date=value(d,'date'), scheduled=d.has('scheduled'), direction=old?.direction??value(d,'direction');
    const cycle=value(d,'debtRepeat');
    const principal=numeric(d,'principal');
    const debt=entry(old,{name:value(d,'name'),direction,party:value(d,'party'),kind:value(d,'kind'),
      account:value(d,'account'),jar:value(d,'jar'),note:value(d,'note'),first:'',repeat:'none',every:1,until:'',amount:0,usesPrincipal:false});
    if(scheduled) {
      debt.first=value(d,'first');
      debt.repeat=cycle==='legacy-monthly'?'monthly':cycle;
      debt.every=cycle==='legacy-monthly'?old.every:numeric(d,'every')||1;
      debt.until=value(d,'until');
      debt.usesPrincipal=debt.repeat==='none';
      debt.amount=debt.usesPrincipal?principal:numeric(d,'amount');
      need(debt.first>=date,'Kỳ đầu tiên phải từ ngày phát sinh khoản nợ.');
    }
    const t=entry(opening,{type:'debtOpen',date,time:'00:00',note:'',debt:debt.id,direction,amount:principal,
      account:value(d,'openingAccount'),jar:direction==='in'&&value(d,'openingAccount')?value(d,'openingJar'):''});
    replace(next.debts,debt);
    replace(next.ledger,t);
    M.recalculatePayments(next,debt.id);
    return commit(next,t);
  });
  updateDebtForm(dialog.querySelector('[data-debt-form]'));
}
function debtDetail(d) {
  const o=M.overview(state);
  const history=M.ordered(state.ledger.filter(t=>t.debt===d.id)).reverse();
  openForm(d.name,'<div class="stack">'+amount(o.debts[d.id]??0)+small('Dư gốc hiện tại')+
    (d.note?'<p>'+esc(d.note)+'</p>':'')+
    actions(primary('Thanh toán','pay-debt',d.id),btn('Sửa khoản nợ','debt',d.id))+
    '<h3>Lịch sử</h3>'+showList(history.map(txRow),'Chưa có giao dịch.')+'</div>');
}
function paymentForm(key,period='',old=null) {
  const debt=M.byId(state.debts,key);
  if(!debt) return;
  const activeAccounts=M.active(state.accounts);
  if(!activeAccounts.length&&!old) {
    openForm('Thêm tài khoản trước',empty('Ghi nhận khoản tiền cần một tài khoản đang hoạt động.')+primary('Thêm tài khoản','account'));
    return;
  }
  const outgoing=debt.direction==='out';
  const opening=state.ledger.find(t=>t.type==='debtOpen'&&t.debt===key);
  const day=today(), outstanding=M.overview(state,day).debts[key]??0;
  const due=M.planned(state,debt.first||day,M.monthEnd(day),day).find(r=>r.group==='debt'&&r.entry.id===key&&!r.done);
  const chosen=old?.period??(period||due?.date||'');
  const credited=chosen?M.scheduleAmount(state,'debt',key,chosen):0;
  const unused=Math.max(0,debt.amount-credited);
  const suggested=chosen?(debt.usesPrincipal?Math.min(unused,outstanding):unused):'';
  const periods=debt.first?[...M.occurrences(debt,debt.first,M.addMonths(day,12))]:[];
  if(chosen&&!periods.includes(chosen)) periods.push(chosen);
  const defaultAccount=M.byId(state.accounts,debt.account);
  const account=old?.account??(defaultAccount&&!defaultAccount.archived?defaultAccount.id:activeAccounts.length===1?activeAccounts[0].id:'');
  const accountInput=accountField('account',outgoing?'Tài khoản trả tiền':'Tài khoản nhận tiền',account);
  const original=old?M.paymentTotal(old):null;
  openForm(outgoing?'Trả nợ · '+debt.name:'Thu nợ · '+debt.name,
    small('Dư gốc hiện tại '+fmt(outstanding))+
    number('total','Số tiền (₫)',original??(suggested||''),original===0?0:1,Math.max(1e12,original??0))+
    (account?'':accountInput)+'<details><summary>Chi tiết giao dịch</summary><div class="stack payment-fields">'+
    (account?accountInput:'')+when(old??{date:day<opening.date?opening.date:day,time:currentTime()})+
    (outgoing?jarField('jar','Hũ trả nợ',old?.jar??(M.byId(state.jars,debt.jar)?.archived?'':debt.jar)):'')+
    (periods.length?select('period','Kỳ thanh toán',[['','Không gắn kỳ'],...periods.sort().map(d=>[d,human(d)])],chosen):'')+
    area('note','Ghi chú',old?.note)+'</div></details>',
  d=>{
    const next=clone(), tx=txBase(d,old,'payment');
    Object.assign(tx,{debt:key,direction:debt.direction,account:value(d,'account'),jar:value(d,'jar'),period:value(d,'period')});
    const total=numeric(d,'total');
    if(!old||total!==original) {
      need(total>0 && total<=1e12,'Nhập số tiền lớn hơn 0 và không quá 1.000 tỷ đồng.');
      Object.assign(tx,{amount:total,interest:0,fee:0,extra:0});
    }
    replace(next.ledger,tx);
    M.recalculatePayments(next,debt.id);
    tx.shares=snapshot(old,tx);
    return commit(next,tx);
  });
}
function savingForm(old) {
  if(!M.active(state.jars).length&&!old) { openForm('Thêm hũ trước',empty('Mục tiêu cần liên kết với một hũ.')+primary('Thêm hũ','jar')); return; }
  openForm(old?'Sửa mục tiêu':'Mục tiêu tiết kiệm',input('name','Tên mục tiêu',old?.name)+
    select('jar','Hũ liên kết',[['','Chọn hũ'],...optionsFor(state.jars,old?.jar)],old?.jar,true)+
    number('amount','Số tiền cần đạt (₫)',old?.amount??'',1)+dateField('due','Ngày dự kiến hoàn thành',old?.due??'',false)+
    (old?btn('Xóa mục tiêu','remove-saving',old.id):''),d=>{
    const next=clone();
    replace(next.goals,entry(old,{name:value(d,'name'),jar:value(d,'jar'),amount:numeric(d,'amount'),due:value(d,'due')}));
    return commit(next);
  });
}
function showAssets() {
  const o=M.overview(state);
  openForm('Tài sản khác','<div class="stack">'+amount(o.assets)+showList(state.assets.map(a=>{
    const latest=[...a.values].filter(v=>v.date<=today()).sort((x,y)=>x.date.localeCompare(y.date)).at(-1);
    return row('<strong>'+esc(a.name)+'</strong><br>'+small(human(latest?.date)),amount(latest?.amount??0,'')+btn('Định giá','asset',a.id));
  }),'Chưa có tài sản khác.')+primary('Thêm tài sản','asset')+'</div>');
}
function assetForm(old) {
  const previous=old?.values.find(v=>v.date===today());
  openForm(old?'Cập nhật định giá':'Thêm tài sản',input('name','Tên tài sản',old?.name)+
    fields(number('amount','Giá trị (₫)',previous?.amount??''),dateField('date','Ngày định giá',today()))+
    area('note','Ghi chú',old?.note)+small('Nhập 0 khi tài sản không còn. Có thể sửa giá trị của một ngày bằng cách lưu lại cùng ngày.')+
    (old?'<details><summary>Lịch sử định giá</summary>'+list([...old.values].sort((a,b)=>b.date.localeCompare(a.date)).map(v=>row(human(v.date),fmt(v.amount))))+'</details>':''),
    d=>{
      const next=clone(), date=value(d,'date'), values=(old?.values??[]).filter(v=>v.date!==date);
      values.push({date,amount:numeric(d,'amount')});
      replace(next.assets,entry(old,{name:value(d,'name'),note:value(d,'note'),values}));
      return commit(next);
    });
}
function goalsForm() {
  openForm('Mục tiêu thu nhập',number('daily','Mục tiêu mỗi ngày (₫)',state.daily)+number('monthly','Mục tiêu mỗi tháng (₫)',state.monthly)+
    small('Chọn các ngày dùng để tính bình quân và dự báo theo ngày làm việc.')+
    '<div class="fields">'+['Chủ nhật','Thứ hai','Thứ ba','Thứ tư','Thứ năm','Thứ sáu','Thứ bảy'].map((d,i)=>checkbox('day'+i,d,state.weekdays.includes(i))).join('')+'</div>',d=>{
    const next=clone();
    next.daily=numeric(d,'daily'); next.monthly=numeric(d,'monthly');
    next.weekdays=Array.from({length:7},(_,i)=>i).filter(i=>d.has('day'+i));
    return commit(next);
  });
}
function taskForm(type,old) {
  openForm(old?'Sửa chuỗi lịch':type==='event'?'Thêm sự kiện':'Thêm công việc',
    input('name','Tiêu đề',old?.name)+recurrence(old??{first:calDate},'Ngày bắt đầu','none')+
    fields(timeField('time','Giờ bắt đầu',old?.time??'09:00'),dateField('due','Hạn lần đầu',old?.due??calDate))+
    fields(timeField('dueTime','Giờ đến hạn',old?.dueTime??'17:00'),number('remind','Nhắc trước hạn (phút)',old?.remind??30,0,525600))+
    select('priority','Ưu tiên',Object.entries(priorities),old?.priority??'normal')+area('note','Nội dung',old?.note)+
    (old?small('Các trạng thái đã ghi nhận được giữ theo ngày của từng lần thực hiện.')+btn('Xóa chuỗi lịch','remove-task',old.id):''),
    d=>{
      const next=clone();
      const item=entry(old,{...getRecurrence(d),type,name:value(d,'name'),note:value(d,'note'),due:value(d,'due'),
        time:value(d,'time'),dueTime:value(d,'dueTime'),remind:numeric(d,'remind'),priority:value(d,'priority'),status:old?.status??{}});
      replace(next.tasks,item);
      return commit(next);
    });
}
function taskDetail(key) {
  const [id,date]=key.split('|');
  const entry=M.byId(state.tasks,id);
  if(!entry) return;
  const r=M.taskRows(state,date,date).find(o=>o.entry.id===id);
  if(!r) return;
  openForm(entry.name,small(dueText(r))+
    (entry.note?'<p>'+esc(entry.note)+'</p>':'')+
    select('status','Trạng thái lần này',Object.entries(taskStates),r.status)+btn('Sửa chuỗi lịch','edit-task',id),d=>{
    const next=clone(), task=M.byId(next.tasks,id);
    const status=value(d,'status');
    if(status==='todo') delete task.status[date]; else task.status[date]=status;
    return commit(next);
  });
}
function settings() {
  openForm('Cài đặt','<div class="stack">'+small('FinLife v1.2.2 · VNĐ')+
    btn('Tài khoản FinLife','local-account')+
    '<p>Sao lưu toàn bộ sổ thành tệp JSON để lưu trong Tệp hoặc chuyển sang thiết bị khác.</p>'+
    actions(primary('Sao lưu JSON','export'),btn('Nhập bản sao lưu','import'),btn('Yêu cầu lưu giữ dữ liệu','persist'))+
    btn('Mục tiêu và ngày làm việc','income-goals')+
    '<p class="muted">Nhắc nợ và công việc hiển thị trong FinLife khi bạn mở ứng dụng.</p></div>');
}
function exportBackup(book=state) {
  const file=new Blob([M.backup(book)],{type:'application/json'});
  const url=URL.createObjectURL(file);
  const a=document.createElement('a');
  a.href=url;
  a.download='FinLife-'+today()+'.json';
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(()=>URL.revokeObjectURL(url),15000);
}
function importBackup() {
  openForm('Khôi phục bản sao lưu',small('Khôi phục sẽ thay thế sổ trên thiết bị này. Bạn có thể sao lưu sổ hiện tại trước khi tiếp tục.')+
    btn('Sao lưu sổ hiện tại','export')+'<label>Tệp JSON<input type="file" name="backup" accept=".json,application/json" required></label>',
    async d=>{
      const file=d.get('backup');
      need(file?.size>0&&file.size<=50*1024*1024,'Chọn tệp JSON tối đa 50 MB.');
      const restored=M.restore(await file.text());
      if(!window.confirm('Thay thế sổ trên thiết bị bằng '+restored.ledger.length+' giao dịch trong bản sao lưu?')) return false;
      return commit(restored);
    },'Kiểm tra và khôi phục');
}
const displayHistory=(group,key)=> {
  const rows=M.ordered(state.ledger).filter(t=>M.effects(t)[group].some(([id])=>id===key)).reverse();
  openForm(nameOf(group,key),showList(rows.map(t=>{
    const delta=M.effects(t)[group].filter(([id])=>id===key).reduce((sum,[,n])=>sum+n,0);
    return row('<strong>'+esc(types[t.type])+'</strong><br>'+small(human(t.date)+' · '+(t.note||txContext(t))),amount(delta,'')+btn('Chi tiết','tx-detail',t.id));
  }),'Chưa có giao dịch.'));
};
async function remove(group,key,label) {
  if(!window.confirm('Xóa '+label+'?')) return;
  const next=clone();
  const removed=M.byId(next[group],key);
  next[group]=next[group].filter(row=>row.id!==key);
  if(group==='ledger'&&removed?.type==='payment') M.recalculatePayments(next,removed.debt);
  try { await commit(next); } catch(error) { notify(error.message); }
}
async function action(action,key,button) {
  if(action==='close') { dialog.close(); return; }
  if(action==='tab') { tab=key; archived=false; render(true); return; }
  if(action==='money-tab') { tab='money';moneyTab=key;archived=false;render(true); return; }
  if(action==='debt-tab') { debtTab=key;render();return; }
  if(action==='archive-toggle') { archived=!archived;render();return; }
  if(action==='forecast') { forecastMode=key;render();return; }
  if(action==='cal-mode') { calMode=key;render();return; }
  if(action==='cal-date') { calDate=key;render();return; }
  if(action==='cal-step') {
    const delta=Number(key);
    const next=calMode==='month'?M.addMonths(calDate,delta):M.addDays(calDate,delta*(calMode==='week'?7:1));
    if(next>='1900-01-01'&&next<='2199-12-31') calDate=next;
    render();return;
  }
  if(action==='clear-filter') { filter={query:'',type:'',account:'',category:'',from:'',to:''}; render(); return; }
  if(action==='settings') return settings();
  if(action==='local-account') return accountPanel();
  if(action==='local-login'||action==='local-register') return authForm(action==='local-register');
  if(action==='local-logout') {
    formPending=true;
    try {
      const guest=await load(db);
      if(await accounts.forget(session)) sessionChannel?.postMessage('changed');
      switchBook(null,guest);
      dialog.close();
      notify('Đã đăng xuất.');
    } finally { formPending=false; }
    return;
  }
  if(action==='export') return exportBackup();
  if(action==='import') return importBackup();
  if(action==='persist') {
    const granted=await navigator.storage?.persist?.();
    notify(granted?'Trình duyệt đã bật lưu trữ bền vững.':'Trình duyệt chưa cấp lưu trữ bền vững.');
    return;
  }
  if(action==='transaction') return transactionForm(key);
  if(action==='tx-detail') return txDetail(M.byId(state.ledger,key));
  if(action==='edit-tx') {
    const t=M.byId(state.ledger,key);
    return transactionForm(t.type,t);
  }
  if(action==='delete-tx') return remove('ledger',key,'giao dịch này và tính lại các số dư liên quan');
  if(action==='add-cost') { dialog.querySelector('#cost-lines').insertAdjacentHTML('beforeend',costLine()); return; }
  if(action==='remove-cost') { button.closest('.cost-line').remove(); return; }
  if(action==='account') return accountForm(M.byId(state.accounts,key));
  if(action==='account-history') return displayHistory('accounts',key);
  if(action==='jar') return jarForm(M.byId(state.jars,key));
  if(action==='jar-history') return displayHistory('jars',key);
  if(action==='rates') return ratesForm();
  if(action==='category') { const c=M.byId(state.categories,key);return categoryForm(c.type,c); }
  if(action==='new-category') return categoryForm(key);
  if(action==='rule') return ruleForm(M.byId(state.rules,key));
  if(action==='pay-bill') {
    const [rule,period]=key.split('|'), r=M.byId(state.rules,rule);
    if(M.scheduleAmount(state,'bill',rule,period)>0) { notify('Kỳ này đã được ghi nhận.');return; }
    return transactionForm('expense',null,{rule,period,account:M.byId(state.accounts,r.account)?.archived?'':r.account,
      jar:M.byId(state.jars,r.jar)?.archived?'':r.jar,category:M.byId(state.categories,r.category)?.archived?'':r.category,
      amount:r.amount,note:r.name});
  }
  if(action==='debt') return debtForm(M.byId(state.debts,key));
  if(action==='debt-detail') return debtDetail(M.byId(state.debts,key));
  if(action==='pay-debt') return paymentForm(...key.split('|'));
  if(action==='saving') return savingForm(M.byId(state.goals,key));
  if(action==='remove-saving') return remove('goals',key,'mục tiêu này');
  if(action==='assets') return showAssets();
  if(action==='asset') return assetForm(M.byId(state.assets,key));
  if(action==='income-goals') return goalsForm();
  if(action==='new-task') return taskForm(key);
  if(action==='edit-task') { const task=M.byId(state.tasks,key);return taskForm(task.type,task); }
  if(action==='task-detail') return taskDetail(key);
  if(action==='remove-task') return remove('tasks',key,'chuỗi lịch và các trạng thái của chuỗi');
  if(action==='reminders') {
    const r=upcoming();
    return openForm('Nhắc nhở',section('Thanh toán',showList(r.finance.map(financeRow),'Không có mục cần nhắc.'))+
      section('Công việc và sự kiện',showList(r.tasks.map(taskRow),'Không có mục cần nhắc.')));
  }
}
document.addEventListener('click',event=>{
  const button=event.target.closest('button[data-action]');
  if(!button || !state || formPending) return;
  action(button.dataset.action,button.dataset.id,button).catch(error=>notify(error.message));
});
function toggleFields(container,enabled) {
  container.hidden=!enabled;
  for(const field of container.querySelectorAll('input,select,textarea,button')) field.disabled=!!field.closest('[hidden]');
}
function updateDebtForm(form) {
  const name=form.querySelector('[name=direction]')?.value??form.dataset.debtForm;
  const labels=debtLabels[name];
  for(const [field,label] of Object.entries(labels)) {
    const input=form.querySelector('[name='+field+']');
    const wrapper=input.closest('label');
    (field==='scheduled'?wrapper.lastChild:wrapper.firstChild).textContent=label;
  }
  const hasAccount=!!form.querySelector('[name=openingAccount]').value;
  for(const group of form.querySelectorAll('[data-debt-side]')) {
    toggleFields(group,group.dataset.debtSide===name && (name!=='in'||hasAccount));
  }
  const plan=form.querySelector('[data-debt-schedule]');
  const repeat=form.querySelector('[name=debtRepeat]').value;
  const monthly=['monthly','legacy-monthly'].includes(repeat);
  toggleFields(plan,form.querySelector('[name=scheduled]').checked);
  toggleFields(plan.querySelector('[data-debt-cycle=count]'),!monthly&&repeat!=='none');
  for(const field of ['end','amount']) toggleFields(plan.querySelector('[data-debt-cycle='+field+']'),repeat!=='none');
}
document.addEventListener('change',event=>{
  const field=event.target;
  if(field.name==='mode') {
    for(const group of dialog.querySelectorAll('[data-cost-mode]')) toggleFields(group,group.dataset.costMode===field.value);
  }
  if(field.name==='repeat') {
    const group=field.closest('form').querySelector('[data-repeat-fields]');
    if(group) {
      toggleFields(group,field.value!=='none');
      group.querySelector('[data-repeat-hint]').textContent=repeatHint(field.value);
    }
  }
  const debt=field.closest('[data-debt-form]');
  if(debt&&['direction','openingAccount','scheduled','debtRepeat'].includes(field.name)) updateDebtForm(debt);
  if(field.name==='reportMode') {
    reportMode=field.value;
    render();
    main.querySelector('[name=reportMode]')?.focus();
  }
});
document.addEventListener('submit',async event=>{
  event.preventDefault();
  const form=event.target, data=new FormData(form);
  if(form.id==='edit-form' && formAction) {
    const button=form.querySelector('[type=submit]'), label=form.querySelector('.error');
    button.disabled=true;
    formPending=true;
    label.textContent='';
    try { await formAction(data); }
    catch(error) { label.textContent=error instanceof SyntaxError?'Tệp JSON không đọc được.':error.message; }
    finally { button.disabled=false;formPending=false; }
    return;
  }
  if(form.dataset.local==='jar-month') jarMonth=value(data,'month');
  if(form.dataset.local==='filter') {
    if(value(data,'from')&&value(data,'to')&&value(data,'from')>value(data,'to')) { notify('Ngày bắt đầu phải trước hoặc bằng ngày kết thúc.'); return; }
    filter=Object.fromEntries(data);
  }
  if(form.dataset.local==='report') {
    if(reportMode==='custom') {
      const from=value(data,'from'), to=value(data,'to');
      if(from>to || M.daysBetween(from,to)>3660) { notify('Chọn khoảng hợp lệ, tối đa 10 năm.');return; }
      customFrom=from; customTo=to;
    } else reportDate=value(data,'date');
  }
  render();
});
function refreshTime() {
  if(!state || document.hidden || dialog.open) return;
  const day=today(), minute=currentTime();
  if(day!==lastDay) {
    if(jarMonth===M.monthKey(lastDay)) jarMonth=M.monthKey(day);
    if(calDate===lastDay) calDate=day;
    if(reportDate===lastDay) reportDate=day;
    lastDay=day;
    render();
  } else if(minute!==lastMinute && (tab==='home'||tab==='calendar') && !main.contains(document.activeElement)) render();
  lastMinute=minute;
}
window.addEventListener('online',status);
window.addEventListener('offline',status);
function onReturn() {
  refreshTime();
  if(!document.hidden) checkRememberedSession().catch(error=>notify(error.message));
}
document.addEventListener('visibilitychange',onReturn);
window.addEventListener('focus',onReturn);
window.addEventListener('pageshow',onReturn);
setInterval(refreshTime,15000);
dialog.addEventListener('cancel',event=>{ if(formPending) event.preventDefault(); });
dialog.addEventListener('close',()=>render());
async function boot() {
  db=await openStorage();
  accounts=localAccounts(localRecords(db));
  state=await load(db);
  try {
    if('BroadcastChannel' in window) {
      sessionChannel=new BroadcastChannel('finlife-account-session');
      sessionChannel.onmessage=()=>checkRememberedSession().catch(error=>notify(error.message));
    }
  } catch { sessionChannel=null; }
  try {
    session=await accounts.restoreRemembered();
    if(session) state=session.book;
  } catch { notify('Không thể mở phiên ghi nhớ. Hãy đăng nhập lại.'); }
  status();
  render();
  if(!('serviceWorker' in navigator)) { connection.textContent='Cần HTTPS để mở ngoại tuyến';return; }
  try {
    await navigator.serviceWorker.register('./sw.js');
    await navigator.serviceWorker.ready;
    offlineReady=true;
    status();
  } catch { connection.textContent='Chưa sẵn sàng ngoại tuyến'; }
}
boot().catch(error=>{
  main.innerHTML=title('Không mở được sổ')+empty(error.message);
  connection.textContent='Lỗi lưu trữ';
});

async function checkRememberedSession() {
  const ticket=session?.ticket;
  if(!ticket || await accounts.isCurrent({ticket})) return;
  const guest=await load(db);
  if(session?.ticket!==ticket) return;
  if(dialog.open) dialog.close();
  switchBook(null,guest);
  notify('Phiên ghi nhớ đã kết thúc.');
}
function switchBook(identity,book) {
  session=identity;
  state=book;
  tab='home';
  moneyTab='ledger';
  filter={query:'',type:'',account:'',category:'',from:'',to:''};
  archived=false;
  status();
  render(true);
}

function accountPanel() {
  const body=session?
    '<div class="account-summary"><strong class="account-meta">'+esc(session.username)+'</strong>'+small(session.ticket?'Đang ghi nhớ đăng nhập trên thiết bị này':'Sổ tài khoản trên thiết bị này')+'</div>'+
    actions(btn('Sao lưu sổ tài khoản','export'),btn('Đăng xuất','local-logout')):
    '<p>Dùng tên tự đặt và mật khẩu để mở sổ cá nhân trên thiết bị này.</p>'+
    '<div class="auth-actions">'+primary('Đăng nhập','local-login')+btn('Đăng ký','local-register')+'</div>';
  openForm('Tài khoản FinLife','<div class="stack">'+body+'</div>');
}
function authForm(create) {
  const heading=create?'Đăng ký FinLife':'Đăng nhập FinLife';
  const passwordOptions={type:'password',extra:'autocomplete="'+(create?'new-password':'current-password')+'" maxlength="128" '+(create?'minlength="8"':'')};
  openForm(heading,
    input('username','Tên đăng nhập','',{placeholder:'Ví dụ minh123',extra:'pattern="'+usernamePattern+'" autocomplete="username" autocapitalize="none" spellcheck="false"'})+
    input('password','Mật khẩu','',passwordOptions)+
    (create?input('confirmPassword','Nhập lại mật khẩu','',passwordOptions)+
      small('Tên gồm 3–24 ký tự chữ không dấu, số hoặc dấu gạch dưới. Mật khẩu cần ít nhất 8 ký tự.')+
      (state.revision>0?checkbox('copyGuest','Sao chép sổ đang dùng vào tài khoản'):''):'')+
    '<div class="remember-option">'+checkbox('remember','Ghi nhớ đăng nhập trên thiết bị này')+
    small('Ai dùng cùng trình duyệt có thể mở sổ cho đến khi bạn đăng xuất.')+'</div>'+
    btn(create?'Đã có tài khoản? Đăng nhập':'Tạo tài khoản','local-'+(create?'login':'register'),'','plain auth-switch'),
    async data=>{
      const password=String(data.get('password')??'');
      if(create) need(password===data.get('confirmPassword'),'Hai mật khẩu chưa giống nhau.');
      const username=value(data,'username');
      const initial=create&&data.has('copyGuest')?await load(db):undefined;
      let identity=await (create?accounts.register(username,password,initial):accounts.login(username,password));
      const remember=data.has('remember');
      let rememberFailed=false;
      try {
        identity=await accounts.remember(identity,remember);
        sessionChannel?.postMessage('changed');
      } catch { rememberFailed=remember; }
      switchBook(identity,identity.book);
      dialog.close();
      notify(rememberFailed?'Đã đăng nhập. Trình duyệt chưa lưu được phiên ghi nhớ.':create?'Đã tạo tài khoản và đăng nhập.':'Đã đăng nhập.');
    },create?'Đăng ký':'Đăng nhập');
}
