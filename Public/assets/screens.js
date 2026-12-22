/* ═══════════════════════════════════════════════════════════════════
   MEGATRONICS — screens.js (part 1: core, menu, lists)
   • Every server call goes through api(): shows ✔ / ✖ after every
     action and never lets the page crash.
   • Everything typed by users is shown through esc() (safe HTML).
   ═══════════════════════════════════════════════════════════════════ */
var B = null;                 // start-up data (settings, staff, steps, lists)
var PAGE = 'dash';/* ═══════════════════════════════════════════════════════════════════
   MEGATRONICS — screens.js (part 1: core, menu, lists)
   • Every server call goes through api(): shows ✔ / ✖ after every
     action and never lets the page crash.
   • Everything typed by users is shown through esc() (safe HTML).
   ═══════════════════════════════════════════════════════════════════ */
var B = null;                 // start-up data (settings, staff, steps, lists)
var PAGE = 'dash';
var DATA = {};                // last loaded lists per page
var PRODUCTS = {};            // product name (lower) → {n, s}
var PIN = '';                 // Admin PIN (only in memory while Setup is open)
var SHOW = 150;               // rows drawn at a time

// ── small helpers ───────────────────────────────────────────────────
function $(id){ return document.getElementById(id); }
function esc(v){ return String(v==null?'':v).replace(/[&<>"']/g,function(c){return {'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c];}); }
function jsq(v){ return esc(JSON.stringify(String(v==null?'':v))); }        // safe string for onclick="f(…)"
var _tt;
function toast(msg,type){ var t=$('toast'); t.textContent=(type==='err'?'✖ ':type==='ok'?'✔ ':'')+msg; t.className=type||'ok'; clearTimeout(_tt); _tt=setTimeout(function(){t.className='';},type==='err'?7000:3500); }
/** The signed-in person (from the server — there is no "I am" picker; every save is done as this person). */
function me(){ return (B&&B.me&&B.me.name)||''; }
function needMe(){
  if(me()) return false;
  toast(B&&B.me&&B.me.admin?'You are signed in as Admin (Setup only). Logout and sign in with your own user name to do this.':'Please sign in again','err');
  return true;
}
function fmt(n){ return new Intl.NumberFormat('en-IN',{maximumFractionDigits:2}).format(Number(n)||0); }
function rs(n){ return '₹'+fmt(n); }
function lsGet(k){ try{ var v=localStorage.getItem('mgx_'+k); return v?JSON.parse(v):null; }catch(e){ return null; } }
function lsSet(k,v){ try{ localStorage.setItem('mgx_'+k,JSON.stringify(v)); }catch(e){ try{ localStorage.removeItem('mgx_'+k); }catch(e2){} } }
/** SPEED: last list of each page is kept on this device → the page opens at once, fresh data replaces it a moment later. */
function keep(k,v){ DATA[k]=v; lsSet('d_'+k,v); }
function kept(k){ if(DATA[k]) return DATA[k]; var v=lsGet('d_'+k); if(v) DATA[k]=v; return v; }
function todayYmd(){ var d=new Date(Date.now()+330*60000); return d.toISOString().slice(0,10); }
function ymdToDmy(v){ var p=String(v||'').split('-'); return p.length===3&&p[0].length===4?p[2]+'-'+p[1]+'-'+p[0]:String(v||''); }
function dmyToYmd(v){ var p=String(v||'').split('-'); return p.length===3&&p[2].length===4?p[2]+'-'+p[1]+'-'+p[0]:''; }
function waPhone(p){ var d=String(p||'').replace(/\D/g,''); if(d.length===10) d='91'+d; return d.length>=12?d:''; }
function openWa(phone,text){ var p=waPhone(phone); if(!p){ toast('No WhatsApp number','err'); return false; } window.open('https://wa.me/'+p+'?text='+encodeURIComponent(text),'_blank'); return true; }
function opts(list,cur,blank){ return (blank!==undefined?'<option value="">'+esc(blank)+'</option>':'')+(list||[]).map(function(x){ return '<option'+(x===cur?' selected':'')+'>'+esc(x)+'</option>'; }).join(''); }
function staffNames(){ return (B.staff||[]).filter(function(s){return s.active;}).map(function(s){return s.name;}); }
function openModal(html,cls){ var m=$('modal'); m.className='modal '+(cls||''); m.innerHTML=html; $('mbg').classList.add('open'); return m; }
function closeModal(){ $('mbg').classList.remove('open'); }
function openSmall(html){ $('modal2').innerHTML=html; $('mbg2').classList.add('open'); }
function closeSmall(){ $('mbg2').classList.remove('open'); }
$('mbg').addEventListener('mousedown',function(e){ if(e.target.id==='mbg') closeModal(); });
$('mbg2').addEventListener('mousedown',function(e){ if(e.target.id==='mbg2') closeSmall(); });

/**
 * Call the server: POST /api/<fn> with the arguments.
 * onOk(res) runs only on success. A ✔ / ✖ message is shown for every action.
 * noWa = true → do not offer the "send task on WhatsApp" pop-up after this action.
 */
function api(fn,args,onOk,btn,quiet,noWa){
  if(btn){ if(btn.disabled) return; btn.disabled=true; btn._t=btn.innerHTML; btn.innerHTML='Saving…'; }
  var slow=setTimeout(function(){ toast('Server is waking up — please wait (up to 1 minute)…','info'); },6000);
  var done=function(){ clearTimeout(slow); if(btn){ btn.disabled=false; btn.innerHTML=btn._t; } };
  var ctrl=('AbortController' in window)?new AbortController():null, stop=setTimeout(function(){ if(ctrl) ctrl.abort(); },100000);
  fetch('/api/'+encodeURIComponent(fn),{method:'POST',credentials:'same-origin',headers:{'Content-Type':'application/json','X-FMS':'1'},
        body:JSON.stringify({args:args||[]}),signal:ctrl?ctrl.signal:undefined})
    .then(function(r){ return r.json().catch(function(){ return {success:false,error:'Server error ('+r.status+') — try again'}; }); })
    .then(function(res){
      clearTimeout(stop); done();
      if(res&&res.login){ toast('Please sign in again','err'); setTimeout(function(){ location.href='/login'; },1200); return; }
      if(!res||!res.success){ toast((res&&res.error)||'Something went wrong','err'); return; }
      if(res.message&&!quiet) toast(res.message,'ok');
      if(onOk){ try{ onOk(res); }catch(e){ console.error(e); toast('Saved, but the screen could not update — press ↻ Refresh','err'); } }
      if(res.wa&&res.wa.length&&!noWa) setTimeout(function(){ askWa(res.wa.slice()); },300);
    })
    .catch(function(e){ clearTimeout(stop); done(); toast(e&&e.name==='AbortError'?'Server did not answer — check internet and try again':'No connection — try again','err'); });
}

// ── start-up ────────────────────────────────────────────────────────
function boot(){
  var saved=lsGet('boot');
  if(saved&&!B){ B=saved; fillMe(); go(PAGE); }                 // instant: draw with the last known setup
  api('getBoot',[],function(r){ var first=!saved; B=r; lsSet('boot',r); fillMe();
    if(r.me&&r.me.admin&&PAGE!=='setup'){ PAGE='setup'; first=true; toast('Signed in as Admin: Setup → Staff → give everyone a user name + password','info'); }
    if(first||PAGE==='setup') go(PAGE); loadProducts(); refreshTaskCount(); },null,true);
}
function fillMe(){
  $('meName').textContent=B.me?(B.me.admin?'Admin (Setup only)':B.me.name):'';
  $('brand').textContent=(B.settings.company_name||'MEGATRONICS').toUpperCase();
}
function loadProducts(){
  var cp=lsGet('prod'); if(cp&&!Object.keys(PRODUCTS).length) fillProducts(cp);
  api('getProducts',[],function(r){ lsSet('prod',r.products); fillProducts(r.products); },null,true);
}
function fillProducts(list){
  (function(r){
    PRODUCTS={}; var h=[];
    r.products.forEach(function(p){ PRODUCTS[String(p.n).toLowerCase()]=p; if(h.length<8000) h.push('<option value="'+esc(p.n)+'">'+(p.s!=null?'Stock: '+p.s:'')+'</option>'); });
    $('prodList').innerHTML=h.join('');
  })({products:list});
}
function stockBadge(name,stock){
  if(stock===undefined){ var p=PRODUCTS[String(name||'').toLowerCase()]; stock=p?p.s:null; }
  if(stock===null||stock===undefined) return '';
  return '<span class="bd '+(stock>0?'stock':'nostock')+'">Stock: '+esc(stock)+'</span>';
}
$('outBtn').onclick=function(){ signOut(); };
$('hb').onclick=function(){ toggleMenu(); };
$('shade').onclick=function(){ toggleMenu(false); };
function toggleMenu(open){ var d=$('drawer'), o=open===undefined?!d.classList.contains('open'):open; d.classList.toggle('open',o); $('shade').classList.toggle('open',o); }
document.querySelectorAll('#drawer button').forEach(function(b){ b.onclick=function(){ toggleMenu(false); var p=b.getAttribute('data-p');
  if(p==='export') return exportExcel(); if(p==='logout') return signOut(); go(p); }; });
$('newEnqBtn').onclick=function(){ openEnquiryForm(null); };

var TITLES={dash:'Dashboard',tasks:'My Tasks',enq:'Enquiry List',Regular:'Regular Orders',Package:'Package Orders',acc:'Accounts',pur:'Purchase',sales:'Sales Data',report:'Daily Report',setup:'Setup'};
function go(p,arg){
  if(p!=='setup') PIN='';            // leaving Setup locks it: the Admin PIN must be typed again next time
  PAGE=p; SHOW=150; $('here').textContent=TITLES[p]||'';
  document.querySelectorAll('#drawer button').forEach(function(b){ b.classList.toggle('on',b.getAttribute('data-p')===p); });
  if(!B){ $('app').innerHTML='<div class="card muted">Loading…</div>'; return; }
  window.scrollTo(0,0);
  ({dash:pgDash,tasks:pgTasks,enq:pgEnq,Regular:pgOrders,Package:pgOrders,acc:pgAcc,pur:pgPurchase,sales:pgSales,report:pgReport,setup:pgSetup}[p]||pgDash)(p,arg);
}
/**
 * Setup locks itself after 10 minutes with no click or key press,
 * so an unlocked Setup is never left open on a shop computer.
 */
var PIN_LAST=Date.now();
['click','keydown'].forEach(function(ev){ document.addEventListener(ev,function(){ PIN_LAST=Date.now(); },true); });
setInterval(function(){
  if(PIN&&Date.now()-PIN_LAST>10*60000){ PIN=''; if(PAGE==='setup'){ closeModal(); pgSetup(); } toast('🔒 Setup locked (10 minutes not used) — enter the Admin PIN again','info'); }
},30000);
/** After any save: reload the page data. */
function reload(){ go(PAGE); refreshTaskCount(); }
function signOut(){
  if(!confirm('Logout on this device? You will need your user name and password again.')) return;
  fetch('/logout',{method:'POST',credentials:'same-origin'}).then(function(){ try{ localStorage.clear(); }catch(e){} location.href='/login'; })
    .catch(function(){ toast('Could not sign out — try again','err'); });
}
function head(title,extra){ return '<div class="ph"><h1>'+esc(title)+'</h1><span class="sp"></span>'+(extra||'')+'<button class="btn l s" onclick="hardRefresh()">↻ Refresh</button></div>'; }
function hardRefresh(){ api('refreshData',[],function(){ reload(); loadProducts(); },null,true); }

// ── FMS task chip (shown in every list) ─────────────────────────────
function dueInfo(t){
  if(!t) return {cls:'none',txt:''};
  var ms=t.plannedMs, left=(ms-Date.now())/36e5;
  if(t.lateBy>0||left<0) return {cls:'late',txt:'LATE '+(t.lateBy||Math.abs(Math.round(left*10)/10))+' h'};
  if(left<3) return {cls:'soon',txt:'due in '+Math.max(0,Math.round(left*10)/10)+' h'};
  return {cls:'',txt:'due '+t.planned};
}
function taskChip(t,fallback){
  if(!t) return '<span class="task none">'+esc(fallback||'No open step')+'</span>';
  var d=dueInfo(t);
  return '<span class="task '+d.cls+'" onclick="event.stopPropagation();taskAction('+t.id+')" title="'+esc(t.how)+'"><b>Step '+t.stepNo+'/'+t.totalSteps+' · '+esc(t.who)+'</b>'+
         esc(t.what)+'<span>'+(d.cls==='late'?'<b class="red">'+esc(d.txt)+'</b>':esc(d.txt))+'</span></span>';
}

// ═══════════════════════════════════════════════════════════════════
//  WHATSAPP: send the next person their task (one tap)
// ═══════════════════════════════════════════════════════════════════
function askWa(list){
  // No task pop-ups at any stage — except tasks for the Purchase Manager (WhatsApp = "Purchase Manager WhatsApp" in Setup)
  var pm=String(B.settings.pm_whatsapp||'').replace(/\D/g,'').slice(-10);
  list=(list||[]).filter(function(w){ return w&&w.who&&pm&&String(w.phone||'').replace(/\D/g,'').slice(-10)===pm; });
  if(!list.length||B.settings.ask_wa_next==='No') return;
  var w=list.shift();
  if(w.who===me()&&!list.length) return;            // my own next task — no message needed
  openSmall('<div class="mh"><h2>📲 Send task to '+esc(w.who)+'</h2><button class="x" onclick="closeSmall()">✕</button></div>'+
    (w.phone?'':'<div class="alert wn">No WhatsApp number for '+esc(w.who)+' — add it in Setup → Staff.</div>')+
    '<pre class="wa">'+esc(w.text)+'</pre><div class="acts"><button class="btn l" id="waLater">Later</button>'+(w.phone?'<button class="btn w" id="waGo">Send on WhatsApp</button>':'')+'</div>');
  var next=function(){ closeSmall(); if(list.length) setTimeout(function(){ askWa(list); },200); };
  $('waLater').onclick=next;
  if(w.phone) $('waGo').onclick=function(){ openWa(w.phone,w.text); if(w.taskId) api('taskReminder',[w.taskId,me()],null,null,true); next(); };
}

// ═══════════════════════════════════════════════════════════════════
//  DASHBOARD
// ═══════════════════════════════════════════════════════════════════
var DF={k:'all',from:'',to:''};
function setDf(k,v){
  var t=new Date(Date.now()+330*60000), y=t.getUTCFullYear(), m=t.getUTCMonth(), d=t.getUTCDate(), dow=(t.getUTCDay()+6)%7;
  var ymd=function(dt){ return dt.toISOString().slice(0,10); };
  if(k==='all') DF={k:k,from:'',to:''};
  if(k==='week') DF={k:k,from:ymd(new Date(Date.UTC(y,m,d-dow))),to:ymd(new Date(Date.UTC(y,m,d)))};
  if(k==='lastweek') DF={k:k,from:ymd(new Date(Date.UTC(y,m,d-dow-7))),to:ymd(new Date(Date.UTC(y,m,d-dow-1)))};
  if(k==='month') DF={k:k,from:ymd(new Date(Date.UTC(y,m,1))),to:ymd(new Date(Date.UTC(y,m,d)))};
  if(k==='pick'&&v){ var p=v.split('-'); DF={k:k,from:ymd(new Date(Date.UTC(+p[0],+p[1]-1,1))),to:ymd(new Date(Date.UTC(+p[0],+p[1],0)))}; }
  go('dash');
}
function pgDash(){
  var pills=[['all','All Time'],['week','This Week'],['lastweek','Last Week'],['month','This Month']].map(function(x){
    return '<button class="pill'+(DF.k===x[0]?' on':'')+'" onclick="setDf(\''+x[0]+'\')">'+x[1]+'</button>'; }).join('');
  $('app').innerHTML=head('Dashboard')+'<div class="card"><div class="bar"><b class="small">Filter:</b>'+pills+
    '<input type="month" onchange="setDf(\'pick\',this.value)" title="Pick a month"></div><div id="dashBody" class="muted">Loading…</div></div>';
  var dk='dash_'+DF.k+DF.from+DF.to, cd=lsGet('d_'+dk); if(cd) drawDash(cd);
  api('getDashboard',[DF.from,DF.to],function(r){ lsSet('d_'+dk,r); if(PAGE==='dash') drawDash(r); },null,true);
}
function drawDash(r){
  if(!$('dashBody')) return;
  (function(){
    var c=r.cards;
    // kind = which list opens below when the card is clicked (page = "Open page" button in that list)
    var k=function(n,l,cls,s,kind,page){ var key=kind+'|'; return '<div class="kpi '+(cls||'')+(KPI_OPEN===key?' on':'')+'" data-kpi="'+esc(key)+'" onclick="kpiList(\''+kind+'\',this,\'\',\''+(page||'')+'\')" title="Click: show the list · click again: close"><div class="n">'+n+'</div><div class="l">'+l+'</div>'+(s?'<div class="s">'+s+'</div>':'')+'</div>'; };
    var h='<div class="kpis">'+
      k(c.customers,'Total Customers','','','customers','enq')+k(c.enquiries,'Total Enquiries','','Open: '+c.open,'enquiries','enq')+
      k(c.orders,'Total Orders','','Regular '+c.regular+' | Package '+c.package,'orders','Regular')+k(c.sales,'Total Sales','g','Delivered','sales','sales')+
      k(c.purchasePending,'Purchase Pending','r','Items still to order','purchasePending','pur')+k(c.stockOrdered,'Stock Ordered','a','In transit – ETA to store','stockOrdered','Regular')+
      k(c.reachedStore,'Reached Store','g','Awaiting customer delivery','reachedStore','Regular')+k(c.deliveryDue,'Customer Delivery Due','r','Within 7 days','deliveryDue','Regular')+
      k(c.etaOverdue,'ETA Overdue','r','Stock not reached on ETA','etaOverdue','Regular')+k(c.lost,'Lost Customers','r','','lost','enq')+
      k(c.tasksPending,'FMS Tasks Pending','v','All open steps','tasksPending','tasks')+          // next to Lost Customers
      k(c.tasksLate,'FMS Tasks LATE','r','Past planned time','tasksLate','tasks')+'</div>';
    if(r.calls){ var cl=r.calls;
      h+='<div class="sec">📞 Calls (Nodzo)</div><div class="kpis">'+k(cl.total,'Total Calls','','','calls','enq')+k(cl.incoming,'Incoming','g','','incoming','enq')+k(cl.outgoing,'Outgoing','v','','outgoing','enq')+
        k(cl.missed,'Missed','r','','missed','enq')+k(cl.noAnswer,'No answer','a','Customer did not pick up','noAnswer','enq')+
        k(cl.callbackPending,'Call back pending','r',cl.callbackLate+' late now','callbackPending','tasks')+'</div>'; }
    var pl=Object.keys(r.platforms).map(function(p){ var key='platform|'+p;
      return '<div class="kpi'+(KPI_OPEN===key?' on':'')+'" data-kpi="'+esc(key)+'" style="border-top-color:#0ea5e9" onclick="kpiList(\'platform\',this,'+jsq(p)+',\'enq\')" title="Click: show the list · click again: close"><div class="n" style="font-size:20px">'+r.platforms[p]+'</div><div class="l">'+esc(p)+'</div></div>'; }).join('');
    h+='<div class="sec">📞 Enquiries by Platform</div><div class="kpis">'+(pl||'<span class="muted">No data</span>')+'</div>';
    h+='<div class="sec">✅ FMS — who finishes on time</div><div class="tw"><table><tr><th>Person</th><th>Steps done</th><th>On time</th><th>Late</th><th>Hours late (total)</th><th>Pending now</th><th>Late now</th><th style="min-width:160px">On-time score</th></tr>'+
      (r.fms.length?r.fms.map(function(x){ return '<tr><td><b>'+esc(x.who)+'</b></td><td>'+x.done+'</td><td class="green">'+x.onTime+'</td><td class="red">'+x.late+'</td><td>'+x.delayHrs+'</td><td>'+x.pending+'</td><td>'+(x.lateNow?'<b class="red">'+x.lateNow+'</b>':0)+'</td><td>'+
        (x.score==null?'—':'<div class="hbar"><i style="width:'+x.score+'%;background:'+(x.score>=80?'var(--ok)':x.score>=50?'var(--wn)':'var(--bad)')+'"></i></div><span class="small">'+x.score+'%</span>')+'</td></tr>'; }).join(''):'<tr><td colspan="8" class="muted">No steps yet</td></tr>')+'</table></div>';
    h+='<div class="sec">👥 Staff Performance</div><div class="tw"><table><tr><th>Staff</th><th>Enquiries</th><th>WhatsApp</th><th>Regular</th><th>Package</th><th>Delivered</th><th>Lost</th></tr>'+
      (r.staff.length?r.staff.map(function(x){ return '<tr><td><b>'+esc(x.staff)+'</b></td><td>'+x.enquiries+'</td><td>'+x.wa+'</td><td>'+x.regular+'</td><td>'+x.package+'</td><td>'+x.delivered+'</td><td>'+x.lost+'</td></tr>'; }).join(''):'<tr><td colspan="7" class="muted">No data yet</td></tr>')+'</table></div>';
    $('dashBody').className=''; $('dashBody').innerHTML=h;
    // a list that was open stays open after the Dashboard refreshes itself
    if(KPI_OPEN){ var el=document.querySelector('.kpi[data-kpi="'+KPI_OPEN.replace(/"/g,'\\"')+'"]'); if(el){ var o=KPI_OPEN.split('|'); KPI_OPEN=null; kpiList(o[0],el,o.slice(1).join('|'),KPI_PAGE,true); } else KPI_OPEN=null; }
  })();
}

/**
 * Click a card → the full list of what that number counts opens right below its row of cards.
 * Click the same card again (or ✕) → the list closes. Uses the same date filter as the cards.
 */
var KPI_OPEN=null, KPI_PAGE='';
function kpiList(kind,el,extra,page,keep){
  var key=kind+'|'+(extra||'');
  var old=$('kpiPanel'); if(old) old.remove();
  document.querySelectorAll('.kpi.on').forEach(function(x){ x.classList.remove('on'); });
  if(KPI_OPEN===key&&!keep){ KPI_OPEN=null; return; }          // clicked again → close
  KPI_OPEN=key; KPI_PAGE=page||''; el.classList.add('on');
  el.closest('.kpis').insertAdjacentHTML('afterend','<div id="kpiPanel" class="kpipanel"><div class="muted">Loading the list…</div></div>');
  api('getKpiList',[kind,DF.from,DF.to,extra||''],function(r){
    if(KPI_OPEN!==key||!$('kpiPanel')) return;
    var refCol=r.cols.indexOf('Enq No.')>=0?r.cols.indexOf('Enq No.'):r.cols.indexOf('Latest Enq No.');
    $('kpiPanel').innerHTML='<div class="bar" style="margin-bottom:6px"><b>'+esc(r.title)+'</b><span class="muted small">'+r.total+' record'+(r.total===1?'':'s')+(r.shown<r.total?' · first '+r.shown+' shown':'')+'</span><span class="sp"></span>'+
      (KPI_PAGE?'<button class="btn l s" onclick="kpiClose();go(\''+KPI_PAGE+'\')">Open page →</button>':'')+'<button class="btn l s" onclick="kpiClose()" title="Close">✕ Close</button></div>'+
      '<div class="tw"><table><thead><tr><th>#</th>'+r.cols.map(function(c){ return '<th>'+esc(c)+'</th>'; }).join('')+'</tr></thead><tbody>'+
      (r.rows.length?r.rows.map(function(row,i){ var ref=r.refs[i];
        return '<tr'+(ref?' class="click" onclick="openEnqSide('+jsq(ref)+')" title="Open '+esc(ref)+'"':'')+'><td class="muted">'+(i+1)+'</td>'+row.map(function(v,j){ return '<td'+(j===0||j===refCol?' class="nowrap"':'')+'>'+(j===0?'<b>'+esc(v)+'</b>':esc(v))+'</td>'; }).join('')+'</tr>'; }).join('')
       :'<tr><td colspan="'+(r.cols.length+1)+'" class="muted">Nothing here.</td></tr>')+'</tbody></table></div>';
  },null,true);
}
function kpiClose(){ KPI_OPEN=null; var p=$('kpiPanel'); if(p) p.remove(); document.querySelectorAll('.kpi.on').forEach(function(x){ x.classList.remove('on'); }); }

// ═══════════════════════════════════════════════════════════════════
//  MY TASKS — every person sees what to do and before when
// ═══════════════════════════════════════════════════════════════════
var TASKS=null, TVIEW=lsGet('tview')||'me';
function refreshTaskCount(){ api('getTasks',[],function(r){ TASKS=r; lsSet('d_tasks',r); countTasks(); },null,true); }
function countTasks(){
  (function(r){ var mine=r.pending.filter(function(t){ return t.who===me(); });
    var late=mine.filter(function(t){ return t.lateBy>0||t.plannedMs<Date.now(); }).length, el=$('taskCnt');
    el.style.display=mine.length?'':'none'; el.textContent=mine.length+(late?' ('+late+' late)':''); })(TASKS);
}
function pgTasks(){
  $('app').innerHTML=head('My Tasks')+'<div id="tbody" class="card muted">Loading…</div>';
  var ct=lsGet('d_tasks'); if(ct){ TASKS=ct; drawTasks(); }
  api('getTasks',[],function(r){ TASKS=r; lsSet('d_tasks',r); if(PAGE==='tasks') drawTasks(); countTasks(); },null,true);
}
function setTview(v){ TVIEW=v; lsSet('tview',v); drawTasks(); }
function drawTasks(){
  if(!TASKS||!$('tbody')) return;
  var r=TASKS, who=TVIEW==='me'?me():TVIEW;
  if(TVIEW==='me'&&!me()){ $('tbody').innerHTML='<div class="alert wn">Select your name in 👤 (top right) to see your tasks.</div>'; }
  var list=r.pending.filter(function(t){ return TVIEW==='all'||t.who===who; });
  var now=Date.now(), late=[], today=[], later=[], endDay=new Date(todayYmd()+'T23:59:59+05:30').getTime();
  list.forEach(function(t){ if(t.lateBy>0||t.plannedMs<now) late.push(t); else if(t.plannedMs<=endDay) today.push(t); else later.push(t); });
  var done=r.done.filter(function(t){ return (TVIEW==='all'||t.who===who)&&(t.status==='Done'); });
  var onTime=done.filter(function(t){ return (t.delay||0)<=0; }).length;
  var people={}; r.pending.forEach(function(t){ var p=people[t.who]=people[t.who]||{n:0,l:0}; p.n++; if(t.lateBy>0||t.plannedMs<now) p.l++; });
  var sel='<select onchange="setTview(this.value)"><option value="me"'+(TVIEW==='me'?' selected':'')+'>Only mine</option><option value="all"'+(TVIEW==='all'?' selected':'')+'>Everyone</option>'+
    staffNames().map(function(n){ return '<option value="'+esc(n)+'"'+(TVIEW===n?' selected':'')+'>'+esc(n)+'</option>'; }).join('')+'</select>';
  var h='<div class="bar">'+sel+'<span class="muted small">Steps finish by themselves when you do the real action (Quote, Follow Up, payment, Purchase Status…). Only “Manual tick” steps have ✔ Done.</span></div>'+
    '<div class="kpis" style="margin-bottom:12px"><div class="kpi r"><div class="n">'+late.length+'</div><div class="l">LATE</div><div class="s">Past planned time</div></div>'+
    '<div class="kpi a"><div class="n">'+today.length+'</div><div class="l">Due today</div></div><div class="kpi"><div class="n">'+later.length+'</div><div class="l">Upcoming</div></div>'+
    '<div class="kpi g"><div class="n">'+(done.length?Math.round(onTime/done.length*100)+'%':'—')+'</div><div class="l">On time (last 7 days)</div><div class="s">'+onTime+' of '+done.length+' steps</div></div></div>';
  var sect=function(title,arr,cls){ return arr.length?'<div class="sec'+(cls?' '+cls:'')+'">'+title+' ('+arr.length+')</div>'+arr.map(taskCard).join(''):''; };
  h+=sect('🔴 Late — do these first',late,'red')+sect('🟠 Due today',today)+sect('🔵 Upcoming',later);
  if(!list.length) h+='<div class="alert info">No pending tasks 🎉</div>';
  if(TVIEW==='all'||TVIEW==='me'){
    h+='<div class="sec">👥 Team — pending / late</div><div class="tw"><table><tr><th>Person</th><th>Pending</th><th>Late</th></tr>'+
      Object.keys(people).sort().map(function(p){ return '<tr><td><a class="lnk" onclick="setTview('+jsq(p)+')">'+esc(p)+'</a></td><td>'+people[p].n+'</td><td>'+(people[p].l?'<b class="red">'+people[p].l+'</b>':0)+'</td></tr>'; }).join('')+'</table></div>';
  }
  h+='<div class="sec">✔ Finished in the last 7 days</div><div class="tw"><table><tr><th>Ref</th><th>Customer</th><th>Step</th><th>Who</th><th>Planned</th><th>Actual</th><th>Status</th><th>Delay (h)</th><th>By</th></tr>'+
    (r.done.filter(function(t){ return TVIEW==='all'||t.who===who; }).slice(0,100).map(function(t){
      return '<tr><td><a class="lnk" onclick="openRef('+jsq(t.refNo)+','+jsq(t.enqNo)+')">'+esc(t.refNo)+'</a></td><td>'+esc(t.customer)+'</td><td>'+t.stepNo+'. '+esc(t.what)+'</td><td>'+esc(t.who)+'</td><td>'+esc(t.planned)+'</td><td>'+esc(t.actual)+'</td><td>'+statusBd(t.status)+'</td><td>'+delayTxt(t.delay)+'</td><td>'+esc(t.doneBy)+'</td></tr>';
    }).join('')||'<tr><td colspan="9" class="muted">Nothing yet</td></tr>')+'</table></div>';
  $('tbody').className=''; $('tbody').innerHTML=h;
}
function statusBd(s){ var c={'Done':'ok','Done (auto)':'info','Pending':'wn','Skipped':'gr','Closed':'gr'}[s]||'gr'; return '<span class="bd '+c+'">'+esc(s)+'</span>'; }
function delayTxt(d){ if(d===null||d===undefined||d==='') return '—'; return d>0?'<b class="red">+'+d+'</b>':'<span class="green">'+d+'</span>'; }
function taskCard(t){
  var d=dueInfo(t);
  return '<div class="tcard '+d.cls+'"><div class="main"><div class="t">'+esc(t.what)+' <span class="muted small">— '+esc(t.flowName)+', step '+t.stepNo+'/'+t.totalSteps+'</span></div>'+
    '<div><a class="lnk" onclick="openRef('+jsq(t.refNo)+','+jsq(t.enqNo)+')">'+esc(t.refNo)+'</a> '+(t.enqNo&&t.enqNo!==t.refNo?'<span class="muted">('+esc(t.enqNo)+')</span> ':'')+'· <b>'+esc(t.customer)+'</b> · 👤 '+esc(t.who)+'</div>'+
    '<div class="small muted">🛠 '+esc(t.how)+'</div><div class="small">✅ Done when: <b>'+esc(t.triggerLabel)+'</b></div>'+
    '<div class="small">⏰ Finish before: <b>'+esc(t.planned)+'</b> '+(d.cls==='late'?'<span class="late-tag">'+esc(d.txt)+'</span>':d.cls==='soon'?'<span class="orange"><b>('+esc(d.txt)+')</b></span>':'')+(t.waSent?' <span class="muted">· reminder '+esc(t.waSent)+'</span>':'')+'</div></div>'+
    '<div class="acts"><button class="btn p s" onclick="taskAction('+t.id+')">▶ Do it</button>'+(t.trigger==='MANUAL'?'<button class="btn g s" onclick="manualDone('+t.id+')">✔ Done</button>':'')+
    '<button class="btn w s" onclick="remind('+t.id+')">📲 Remind</button></div></div>';
}
function findTask(id){ var all=(TASKS?TASKS.pending:[]); for(var i=0;i<all.length;i++) if(all[i].id===id) return all[i]; return null; }
function withTask(id,fn){ var t=findTask(id); if(t) return fn(t); api('getTasks',[],function(r){ TASKS=r; var x=findTask(id); if(x) fn(x); else toast('This task is already finished','ok'); },null,true); }
/** "▶ Do it": open the screen where this step's action is done. */
function taskAction(id){
  withTask(id,function(t){
    var e=t.enqNo||t.refNo, o=t.refNo;
    switch(t.trigger){
      case 'QUOTE': return openQuote(e);
      case 'FOLLOWUP': return openFollowUp(e);
      case 'CUST_WA': return custWa(e);
      case 'PM_WA': return t.flow==='ENQ'?openEnq(e):pmOrderWa(o);
      case 'STATUS_QS': case 'CLOSE': return openEnq(e);
      case 'PAYMENT': case 'BALANCE_ZERO': return openAccount(o);
      case 'STOCK_CHECKED': case 'PO_PLACED': case 'ETA_SET': case 'STOCK_REACHED': case 'DELIVERED':
        return go(t.flow==='REG'?'Regular':'Package',o);
      case 'CALLBACK': case 'CALL_TALK': return openEnq(e);
      case 'FU_OR_CALL': return openFollowUp(e);
      case 'CRM_FOLLOWUP': return openCrm(o);
      case 'CRM_WA': return crmWa(o);
      case 'MANUAL': return manualDone(id);
      default: return openRef(o,e);
    }
  });
}
function manualDone(id){
  if(needMe()) return;
  withTask(id,function(t){
    openSmall('<div class="mh"><h2>✔ '+esc(t.what)+'</h2><button class="x" onclick="closeSmall()">✕</button></div><p>'+esc(t.refNo)+' · '+esc(t.customer)+'</p>'+
      '<div class="f"><label>Remarks</label><textarea id="mdRem" maxlength="500"></textarea></div><div class="acts"><button class="btn l" onclick="closeSmall()">Cancel</button><button class="btn g" id="mdGo">Mark Done</button></div>');
    $('mdGo').onclick=function(){ api('markTaskDone',[id,$('mdRem').value,me()],function(){ closeSmall(); reload(); },this); };
  });
}
function remind(id){ if(needMe()) return; api('taskReminder',[id,me()],function(r){ var w=r.wa; if(openWa(w.phone,w.text)) toast('WhatsApp opened for '+w.who,'ok'); },null,true); }
function openRef(ref,enq){ if(/^ENQ/i.test(ref)) openEnq(ref); else openAccount(ref); }

// ═══════════════════════════════════════════════════════════════════
//  ENQUIRY LIST
// ═══════════════════════════════════════════════════════════════════
var EF=lsGet('ef')||{s:'',st:'',q:'',d:''};
function pgEnq(){
  $('app').innerHTML=head('Enquiry List')+'<div class="card"><div class="bar">'+
    '<select id="efS" onchange="efSet()"><option value="">All Status</option>'+opts(B.enqStatuses,EF.s)+'<option value="__open"'+(EF.s==='__open'?' selected':'')+'>Open (not closed)</option><option value="__cb"'+(EF.s==='__cb'?' selected':'')+'>☎ Missed call — call back</option>'+
    '<option value="__nz"'+(EF.s==='__nz'?' selected':'')+'>📞 Made from Nodzo calls</option></select>'+
    '<select id="efSt" onchange="efSet()"><option value="">All Staff</option>'+opts(staffNames(),EF.st)+'</select>'+
    '<input id="efD" type="date" value="'+esc(EF.d)+'" onchange="efSet()" title="Date — shows enquiries made OR called on this day">'+
    '<select id="efO" onchange="efSet()" title="Order of the list"><option value="">Latest call first</option><option value="enq"'+(EF.o==='enq'?' selected':'')+'>Enquiry date (newest first)</option></select>'+
    '<input id="efQ" placeholder="🔍 Name / phone / ENQ…" value="'+esc(EF.q)+'" style="flex:1;min-width:200px"></div>'+
    '<div id="enqLock"></div>'+
    '<div class="tw"><table><thead><tr><th>Enq No.</th><th>Date &amp; Time</th><th>Customer</th><th>Phone</th><th class="hide-m">Platform</th><th class="hide-m" style="min-width:105px">Staff</th>'+
    '<th style="min-width:200px">Items &amp; Stock</th><th>Quote</th><th>Follow Up</th><th>Cust WA</th><th>Status</th><th>Action</th></tr></thead><tbody id="enqBody"><tr><td colspan="12" class="muted">Loading…</td></tr></tbody></table></div>'+
    '<div id="enqMore"></div></div>';
  var t; $('efQ').oninput=function(){ clearTimeout(t); t=setTimeout(efSet,250); };
  if(!ENQ_PASS&&kept('enqT')) drawEnq();                 // instant: last TODAY list (the full list is never stored on the device)
  else if(ENQ_PASS&&ENQ_ALL) { DATA.enq=ENQ_ALL; drawEnq(); }
  loadEnq();
}
/**
 * ENQUIRY LIST PASSWORD: the list shows TODAY only (recorded today or called today).
 * 🔓 Show all + the password (Setup → Admin PIN) → the full list, kept ONLY in this window's memory
 * (never saved on the device); locks again with 🔒 Lock, a page reload, or 10 minutes not used.
 */
var ENQ_PASS='', ENQ_ALL=null, ENQ_INFO={hidden:0};
try{ localStorage.removeItem('mgx_d_enq'); }catch(e){}   // old versions kept the full list on the device → removed
function loadEnq(refresh){
  api('getEnquiries',[ENQ_PASS,!!refresh],function(r){
    if(r.relocked) { ENQ_PASS=''; ENQ_ALL=null; toast('🔒 Enquiry List locked again (password was changed)','info'); }
    ENQ_INFO={hidden:r.hidden||0,unlocked:!!r.unlocked};
    if(r.unlocked){ ENQ_ALL=r.rows; DATA.enq=r.rows; } else { ENQ_ALL=null; keep('enqT',r.rows); DATA.enq=r.rows; }
    if(PAGE==='enq') drawEnq();
  },null,true);
}
function enqUnlock(){
  if(needMe()) return;
  openSmall('<div class="mh"><h2>🔓 Show all enquiries</h2><button class="x" onclick="closeSmall()">✕</button></div>'+
    '<p class="muted small" style="margin-top:0">Older enquiries are protected. Enter the Enquiry List password.</p>'+
    '<div class="f"><label>Password</label><input id="enqPw" type="password" maxlength="20" autocomplete="new-password" data-lpignore="true"></div>'+
    '<div class="acts"><button class="btn l" onclick="closeSmall()">Cancel</button><button class="btn p" id="enqPwGo">🔓 Show all</button></div>');
  var go=function(){
    var pw=$('enqPw').value; if(!pw) return toast('Enter the password','err');
    api('getEnquiries',[pw,false],function(r){
      if(!r.unlocked) return toast('Wrong password','err');
      ENQ_PASS=pw; PIN_LAST=Date.now(); ENQ_ALL=r.rows; DATA.enq=r.rows; ENQ_INFO={hidden:0,unlocked:true};
      closeSmall(); toast('🔓 Showing all '+r.rows.length+' enquiries','ok'); drawEnq();
    },$('enqPwGo'),true);
    $('enqPw').value='';
  };
  $('enqPwGo').onclick=go; $('enqPw').onkeydown=function(e){ if(e.key==='Enter') go(); }; $('enqPw').focus();
}
function enqLock(){ ENQ_PASS=''; ENQ_ALL=null; DATA.enq=kept('enqT')||[]; ENQ_INFO={hidden:ENQ_INFO.hidden,unlocked:false}; drawEnq(); loadEnq(); toast('🔒 Showing today only','info'); }
// 10 minutes without a click / key → locked again
setInterval(function(){ if(ENQ_PASS&&Date.now()-PIN_LAST>10*60000){ enqLock(); } },30000);
function efSet(){ EF={s:$('efS').value,st:$('efSt').value,q:$('efQ').value.trim().toLowerCase(),d:$('efD').value,o:$('efO')?$('efO').value:''}; lsSet('ef',EF); SHOW=150; drawEnq(); }
function drawEnq(){
  if(!$('enqBody')) return;
  // 🔒 today only / 🔓 all — the bar above the list
  $('enqLock').innerHTML=ENQ_PASS
    ?'<div class="lockbar open">🔓 Showing <b>all enquiries</b> <span class="sp"></span><button class="btn l s" onclick="enqLock()">🔒 Lock (today only)</button></div>'
    :'<div class="lockbar">🔒 Showing <b>today\'s enquiries</b> only (recorded or called today)'+(ENQ_INFO.hidden?' · '+ENQ_INFO.hidden+' older enquiries hidden':'')+
     ' <span class="sp"></span><button class="btn p s" onclick="enqUnlock()">🔓 Show all enquiries</button></div>';
  var rows=(DATA.enq||[]).filter(function(e){
    if(EF.s==='__open'&&['Enquiry','Quotation Sent'].indexOf(e.status)<0) return false;
    if(EF.s==='__cb'&&!e.callTask) return false;
    if(EF.s==='__nz'&&!e.fromNodzo) return false;
    if(EF.s&&EF.s.charAt(0)!=='_'&&e.status!==EF.s) return false;
    if(EF.st&&e.staff!==EF.st) return false;
    if(EF.d){ var dd=ymdToDmy(EF.d); if(e.date!==dd&&!(e.calls&&(e.calls.days||[]).indexOf(dd)>=0)) return false; }
    if(EF.q&&(e.enqNo+' '+e.customer+' '+e.phone+' '+e.place+' '+(e.note||'')).toLowerCase().indexOf(EF.q)<0) return false;
    return true;
  });
  // order: latest call first (server order) or by enquiry date-time
  if(EF.o==='enq') rows=rows.slice().sort(function(a,b){ return ((b.atMs||0)-(a.atMs||0))||(a.enqNo<b.enqNo?1:-1); });
  else rows=rows.slice().sort(function(a,b){ return ((b.lastMs||0)-(a.lastMs||0))||(a.enqNo<b.enqNo?1:-1); });
  var part=rows.slice(0,SHOW);
  $('enqBody').innerHTML=part.length?part.map(enqRow).join(''):'<tr><td colspan="12" class="muted">No enquiries</td></tr>';
  $('enqMore').innerHTML=rows.length>SHOW?'<div class="c" style="margin-top:10px"><button class="btn l" onclick="SHOW+=300;drawEnq()">Show more ('+(rows.length-SHOW)+' more)</button></div>':'<div class="small muted" style="margin-top:6px">'+rows.length+' enquiries</div>';
}
function enqRow(e){
  var closed=['Ordered','Delivered','Lost Customer'].indexOf(e.status)>=0;
  var items=e.items.map(function(i){ return '<div><b>'+esc(i.product)+'</b> <span class="muted">x'+fmt(i.qty)+'</span> '+stockBadge(i.product,i.stock)+aiTag(i)+'</div>'; }).join('')+
    // 📝 note (not an enquiry / sale → no FMS) — click to write / change / remove
    (e.note?'<div class="enqnote" onclick="enqNote('+jsq(e.enqNo)+')" title="By '+esc(e.noteBy)+' · '+esc(e.noteAt)+' — click to change or remove">📝 '+esc(e.note)+' <span class="nofms-tag">no FMS</span></div>'
           :'<button class="btn l s notebtn" onclick="enqNote('+jsq(e.enqNo)+')" title="For calls / visits that are not an enquiry or sale — no FMS while the note is there">📝 Note</button>');
  var status=closed?'<span class="bd '+(e.status==='Lost Customer'?'bad':'ok')+'">'+(e.status==='Lost Customer'?'✖ Lost':'📦 '+esc(e.status))+'</span>'+(e.orders.length?'<div class="small">'+e.orders.map(esc).join(', ')+'</div>':''):
    '<select class="'+(NOFMS.indexOf(e.status)>=0?'nofms':'')+'" onchange="enqStatus('+jsq(e.enqNo)+',this)" title="'+(NOFMS.indexOf(e.status)>=0?'No FMS for this customer':'')+'">'+opts(['Enquiry','Quotation Sent','Lost Customer'].concat(NOFMS),e.status)+'</select>'+
    (NOFMS.indexOf(e.status)>=0?'<div class="small muted">no FMS</div>':'');
  return '<tr><td><a class="lnk" onclick="openEnq('+jsq(e.enqNo)+')">'+esc(e.enqNo)+'</a></td><td class="nowrap">'+esc(e.date)+(e.time?'<div class="small muted">🕒 '+esc(e.time)+'</div>':'')+'</td>'+
    '<td><b>'+esc(e.customer)+'</b>'+(e.priority?'<div class="prio-'+esc(e.priority)+'">'+esc(e.priority)+'</div>':'')+(e.fromNodzo?'<div class="small muted">📞 from Nodzo</div>':'')+'</td>'+
    '<td><span class="nowrap">'+esc(e.phone)+'</span>'+callBadge(e)+'</td>'+
    '<td class="hide-m">'+esc(e.platform)+'</td><td class="hide-m nowrap">'+esc(e.staff)+'</td><td>'+items+'</td>'+
    '<td>'+(e.quoteState==='sent'?'<button class="btn g s" onclick="openQuote('+jsq(e.enqNo)+')">✅ Quoted</button>':
             e.quoteNo?'<button class="btn o s" onclick="openQuote('+jsq(e.enqNo)+')" title="Saved, not marked Sent yet">📝 Saved draft</button>':
             '<button class="btn q s" onclick="openQuote('+jsq(e.enqNo)+')">📄 Quote</button>')+'</td>'+
    '<td><button class="btn o s" onclick="openFollowUp('+jsq(e.enqNo)+')">📅 Follow Up'+(e.followups.n?' ('+e.followups.n+')':'')+'</button></td>'+
    '<td><button class="btn w s" onclick="custWa('+jsq(e.enqNo)+')">💬 WA</button></td><td>'+status+'</td>'+
    '<td>'+(e.status==='Lost Customer'?'':'<button class="btn v s" onclick="orderPick('+jsq(e.enqNo)+')">📦 Order</button>')+'</td></tr>';
}
/** Purple "🤖 check" on items the app took from the Nodzo call summary (until staff clear the note in Edit). */
function aiTag(i){ return i.notes&&String(i.notes).indexOf('🤖')===0?' <span class="bd ai" title="'+esc(i.notes)+' — open the enquiry, Edit, check product & qty, then clear this note">🤖 check</span>':''; }
/** "📞 6 calls · 3 missed" under the phone, plus the call-back task if a missed call is waiting. */
function callBadge(e){
  var c=e.calls; if(!c) return '';
  var h='<div class="small" title="Incoming '+c.incoming+' · Outgoing '+c.outgoing+' · Missed '+c.missed+' · No answer '+c.noAnswer+' · last '+esc(c.last)+'">📞 <b>'+c.n+'</b> call'+(c.n>1?'s':'')+
        (c.missed?' · <span class="red">'+c.missed+' missed</span>':'')+'</div>'+
        (c.last?'<div class="small muted">last call: '+esc(c.last.slice(0,5))+' '+esc(c.lastTime||c.last.slice(11))+'</div>':'');   // "last call: 12-12 01:05 PM"
  if(e.callTask){ var d=dueInfo(e.callTask); h+='<div class="bd '+(d.cls==='late'?'bad':'wn')+'" style="cursor:pointer" onclick="openEnq('+jsq(e.enqNo)+')">☎ Call back · '+esc(e.callTask.who)+(d.cls==='late'?' · LATE':'')+'</div>'; }
  return h;
}
function enqById(no){ var l=DATA.enq||[]; for(var i=0;i<l.length;i++) if(l[i].enqNo===no) return l[i]; return null; }
/**
 * 📝 Note in Items & Stock: for calls / visits that are NOT an enquiry or sale (address, service question, personal…).
 * With a note → no Enquiry FMS and no Missed Call FMS for this enquiry. Empty the note → FMS starts again.
 */
function enqNote(no){
  if(needMe()) return;
  var e=((DATA.enq||[]).filter(function(x){ return x.enqNo===no; })[0])||{}, cur=e.note||'';
  var v=prompt((cur?'Change the note for ':'Note for ')+no+(e.customer?' ('+e.customer+')':'')+
    '\n\nUse this when the call / visit is NOT an enquiry or sale.\nWhile a note is here, FMS does not count this enquiry (open steps are closed).'+
    (cur?'\n\nEmpty the box and press OK to remove the note (FMS starts again).':''),cur);
  if(v===null) return;                                   // Cancel
  v=v.trim(); if(v.length>300) return toast('Note: maximum 300 characters','err');
  if(v===cur) return;
  api('setEnquiryNote',[no,v,me()],function(){ reload(); });
}
/** Not real customers: no Enquiry FMS and no Missed Call FMS while the enquiry has one of these. */
var NOFMS=['Window Shopper','Service Call','Internal Call'];
function enqStatus(no,sel){
  if(needMe()){ drawEnq(); return; }
  var v=sel.value, reason='';
  if(v==='Lost Customer'){ reason=prompt('Why was the customer lost?'); if(!reason){ drawEnq(); return; } }
  if(NOFMS.indexOf(v)>=0&&!confirm('Mark '+no+' as "'+v+'"?\n\nAll open FMS steps of this enquiry (Enquiry FMS + Missed Call FMS) will be closed, and no new steps will come for it.')){ drawEnq(); return; }
  api('setEnquiryStatus',[no,v,reason,me()],function(){ reload(); });
}
function custWa(no){
  if(needMe()) return;
  var go2=function(e){
    var msg='Dear '+e.customer+',\n\nThank you for visiting *'+(B.settings.company_name||'Megatronics')+', Hubli*!\n\nWe are working on your enquiry *'+e.enqNo+'* and will share the quotation shortly.\n\nFor any queries, feel free to call us.\n\nThank you,\n*'+(B.settings.company_name||'Megatronics')+', Hubli*';
    if(openWa(e.phone,msg)) api('logWa',[e.enqNo,'CUST_WA',waPhone(e.phone),me()],function(){ reload(); },null,true);
  };
  var e=enqById(no); if(e) return go2(e);
  api('getEnquiry',[no],function(r){ go2(r.enq); },null,true);
}
function orderPick(no){
  if(needMe()) return;
  var e=enqById(no), ex=e&&e.orders.length?'<div class="alert wn">'+esc(no)+' already has: '+e.orders.map(esc).join(', ')+'. A new order will be added.</div>':'';
  openSmall('<div class="mh"><h2>Move to Order List</h2><button class="x" onclick="closeSmall()">✕</button></div><p><b>'+esc(no)+'</b>'+(e?' — '+esc(e.customer):'')+'</p>'+ex+
    '<p class="small muted">Items come from the last quotation (or the enquiry). In Store is filled from IMS stock.</p>'+
    '<p class="small muted"><b>✅ Delivered</b> = the customer took the goods now: a Regular order is made and marked Delivered at once, then Accounts opens for the payment.</p>'+
    '<div class="acts"><button class="btn l" onclick="closeSmall()">Cancel</button><button class="btn p" id="opR">Regular Order</button><button class="btn v" id="opP">Package Order</button><button class="btn g" id="opD">✅ Delivered</button></div>');
  var mk=function(type,btn){ api('createOrder',[no,type,me()],function(r){
    closeSmall(); closeModal(); reload();
    if(r.delivered) openAccount(r.orderNo);            // delivered now → straight to Accounts to enter the payment
    else pmOrderWa(r.orderNo);                         // normal order → message to the Purchase Manager
  },btn); };
  $('opR').onclick=function(){ mk('Regular',this); }; $('opP').onclick=function(){ mk('Package',this); };
  $('opD').onclick=function(){ if(!confirm('Make an order for '+no+' and mark it Delivered now?\n\nDelivered can not be undone.')) return; mk('Delivered',this); };
}
/** Send a new order to the Purchase Manager on WhatsApp. */
function pmOrderWa(orderNo){
  api('getOrder',[orderNo],function(r){
    var o=r.order, pm=B.settings.pm_whatsapp;
    var msg='*New '+o.type+' Order – '+o.orderNo+'*\n━━━━━━━━━━━━━━━━\n*Enq:* '+o.enqNo+'\n*Customer:* '+o.customer+'\n*Phone:* '+o.phone+'\n*Place:* '+o.place+'\n━━━━━━━━━━━━━━━━\n*Items:*\n'+
      o.items.map(function(i,k){ return (k+1)+'. '+i.product+' x '+i.qty+' (In store: '+i.inStore+', To order: '+i.toOrder+')'; }).join('\n')+'\n━━━━━━━━━━━━━━━━\n_'+(B.settings.company_name||'Megatronics')+'_';
    openSmall('<div class="mh"><h2>📦 Order '+esc(o.orderNo)+' created</h2><button class="x" onclick="closeSmall()">✕</button></div><pre class="wa">'+esc(msg)+'</pre>'+
      (pm?'':'<div class="alert wn">Add the Purchase Manager WhatsApp in Setup → Company & Lists.</div>')+
      '<div class="acts"><button class="btn l" onclick="closeSmall()">Skip</button>'+(pm?'<button class="btn w" id="pmGo">Send to Purchase Manager</button>':'')+'</div>');
    if(pm) $('pmGo').onclick=function(){ openWa(pm,msg); api('logWa',[o.orderNo,'PM_WA',waPhone(pm),me()],function(){ reload(); },null,true); closeSmall(); };
  },null,true);
}

// ═══════════════════════════════════════════════════════════════════
//  REGULAR / PACKAGE ORDERS — order to delivery (per item)
// ═══════════════════════════════════════════════════════════════════
var OQ='';
function pgOrders(type,find){
  OQ=find||'';
  $('app').innerHTML=head(type+' Orders — Order to Delivery','<label class="small"><input type="checkbox" id="oDel" onchange="loadOrders()"> show delivered / cancelled</label>')+
    '<div class="card"><div class="bar"><input id="oQ" placeholder="🔍 Order / Enq / customer…" value="'+esc(OQ)+'" style="flex:1;min-width:200px"></div>'+
    '<div class="tw"><table><thead><tr><th>Ord / Enq</th><th>Customer</th><th>FMS — current step</th><th>Product</th><th>Qty</th><th>Quote ₹</th><th>In Store</th><th>To Order</th>'+
    '<th>Purchase Status</th><th>Stock ETA</th><th>Stock@Store</th><th>Delivery Date</th><th>Status</th></tr></thead><tbody id="oBody"><tr><td colspan="13" class="muted">Loading…</td></tr></tbody></table></div></div>';
  var t; $('oQ').oninput=function(){ clearTimeout(t); t=setTimeout(function(){ OQ=$('oQ').value.trim().toLowerCase(); drawOrders(); },250); };
  OQ=OQ.toLowerCase();
  loadOrders();
}
function loadOrders(){
  var type=PAGE, all=$('oDel')&&$('oDel').checked, k='ord_'+type+(all?'_all':'');
  if(kept(k)){ DATA.orders=DATA[k]; drawOrders(); }
  api('getOrders',[type,all],function(r){ keep(k,r.rows); if(PAGE!==type) return; DATA.orders=r.rows; drawOrders(); },null,true);
}
function drawOrders(){
  var rows=(DATA.orders||[]).filter(function(o){ return !OQ||(o.orderNo+' '+o.enqNo+' '+o.customer+' '+o.phone).toLowerCase().indexOf(OQ)>=0; });
  if(!rows.length){ $('oBody').innerHTML='<tr><td colspan="13" class="muted">No orders</td></tr>'; return; }
  var ps=B.purchaseStatuses, h='';
  rows.forEach(function(o){
    var n=Math.max(1,o.items.length), can=o.status==='Cancelled', del=o.status==='Delivered'||can, dis=del?' disabled':'';
    var allChecked=o.items.length&&o.items.every(function(i){ return i.checked; });
    o.items.forEach(function(i,k){
      var psCls=i.purchaseStatus==='To order'?'red':i.purchaseStatus==='Ordered'?'orange':'green';
      h+='<tr>';
      if(k===0) h+='<td rowspan="'+n+'"><a class="lnk" onclick="openAccount('+jsq(o.orderNo)+')">'+esc(o.orderNo)+'</a><br><a class="lnk" onclick="openEnq('+jsq(o.enqNo)+')">'+esc(o.enqNo)+'</a><br>'+
        (can?'':'<button class="btn g s" style="margin-top:4px" onclick="editOrder('+jsq(o.orderNo)+')">✏ Edit Items</button>')+
        (del?'':'<br><button class="btn '+(allChecked?'l':'p')+' s" style="margin-top:4px" onclick="stockChecked('+jsq(o.orderNo)+')">'+(allChecked?'✔ Stock checked':'☐ Stock checked?')+'</button>')+'</td>'+
        '<td rowspan="'+n+'"><b>'+esc(o.customer)+'</b><div class="small muted">'+esc(o.phone)+'</div><div class="small muted">'+esc(o.place)+'</div></td>'+
        '<td rowspan="'+n+'">'+(can?'<span class="bd bad">❌ Cancelled</span>':del?'<span class="task none">Delivered '+esc(o.deliveredAt)+'</span>':taskChip(o.task,'All steps done'))+'</td>';
      h+='<td><b>'+esc(i.product)+'</b><br>'+stockBadge(i.product,i.stock)+'</td><td class="c">'+fmt(i.qty)+'</td><td class="green nowrap">'+(i.amount?rs(i.amount):'—')+'</td>'+
        '<td><input class="n" type="number" min="0" step="any" value="'+esc(i.inStore)+'"'+dis+' onchange="oiSet('+i.id+',\'inStore\',this.value)"></td>'+
        '<td class="c"><b class="'+(i.toOrder>0?'red':'green')+'">'+fmt(i.toOrder)+'</b></td>'+
        '<td><select class="'+psCls+'"'+dis+' onchange="oiSet('+i.id+',\'purchaseStatus\',this.value)">'+opts(ps,i.purchaseStatus)+'</select>'+(i.poNo?'<div class="small muted">🧾 '+esc(i.poNo)+'</div>':'')+'</td>'+
        '<td><input class="d" type="date" value="'+esc(dmyToYmd(i.eta))+'"'+dis+' onchange="oiSet('+i.id+',\'eta\',this.value)"></td>'+
        '<td><input style="width:90px" maxlength="100" value="'+esc(i.stockAtStore)+'"'+dis+' onchange="oiSet('+i.id+',\'stockAtStore\',this.value)"></td>';
      if(k===0) h+='<td rowspan="'+n+'"><input class="d" type="date" value="'+esc(dmyToYmd(o.deliveryDate))+'"'+dis+' onchange="oSet('+jsq(o.orderNo)+',\'deliveryDate\',this.value)"></td>'+
        '<td rowspan="'+n+'"><select'+(o.status==='Delivered'?' disabled':'')+' onchange="oSet('+jsq(o.orderNo)+',\'status\',this.value,this)">'+
          opts(can?['Cancelled','Pending','In Progress']:B.orderStatuses,o.status)+'</select></td>';
      h+='</tr>';
    });
    if(!o.items.length) h+='<tr><td>'+esc(o.orderNo)+'</td><td colspan="12" class="muted">No items — press Edit Items</td></tr>';
  });
  $('oBody').innerHTML=h;
}
function oiSet(id,field,v){ if(needMe()){ drawOrders(); return; } api('updateOrderItem',[id,field,v,me()],function(){ loadOrders(); refreshTaskCount(); },null,true); }
function oSet(no,field,v,sel){
  if(needMe()){ drawOrders(); return; }
  if(field==='status'&&v==='Delivered'&&!confirm('Mark '+no+' as Delivered? This can not be undone.')){ drawOrders(); return; }
  var why='';
  if(field==='status'&&v==='Cancelled'){
    why=prompt('Cancel order '+no+'?\n\nWrite the reason (required):','');
    if(why===null||why.trim().length<3){ if(why!==null) toast('Write the reason (at least 3 letters) to cancel.','err'); drawOrders(); return; }
  }
  api('updateOrder',[no,field,v,me(),why],function(r){ toast(r.message,'ok'); loadOrders(); refreshTaskCount(); },null,true);
}
function stockChecked(no){ if(needMe()) return; if(!confirm('Confirm: In Store / To Order of every item in '+no+' is checked?')) return; api('markStockChecked',[no,me()],function(){ loadOrders(); refreshTaskCount(); }); }

// ═══════════════════════════════════════════════════════════════════
//  ACCOUNTS
// ═══════════════════════════════════════════════════════════════════
var AQ='';
function pgAcc(){
  $('app').innerHTML=head('Accounts')+'<div id="accSum"></div><div class="card"><div class="bar"><input id="aQ" placeholder="🔍 Search customer / Enq / Order…" value="'+esc(AQ)+'" style="flex:1">'+
    '<select id="aF" onchange="drawAcc()"><option value="active">Active orders</option><option value="due" title="Active orders with a balance + orders delivered after the app started">Balance due</option><option value="delivered">Delivered orders</option><option value="cancelled">Cancelled orders</option><option value="all">All orders</option></select></div><div id="accList" class="muted">Loading…</div></div>';
  var t; $('aQ').oninput=function(){ clearTimeout(t); t=setTimeout(function(){ AQ=$('aQ').value.trim().toLowerCase(); drawAcc(); },250); };
  if(kept('acc')) drawAcc();
  api('getAccounts',[],function(r){ keep('acc',r.rows); if(PAGE==='acc') drawAcc(); },null,true);
}
function drawAcc(){
  var all=DATA.acc||[], f=$('aF')?$('aF').value:'active';
  var act=all.filter(function(a){ return a.status!=='Delivered'&&a.status!=='Cancelled'; });
  var sum=function(l,k){ return l.reduce(function(t,a){ return t+a[k]; },0); };
  $('accSum').innerHTML='<div class="card" style="background:var(--pr);color:#fff;display:flex;gap:20px;flex-wrap:wrap"><span>Accounts — Active Orders</span><span>Billed: <b>'+rs(sum(act,'total'))+'</b></span>'+
    '<span>Received: <b>'+rs(sum(act,'paid'))+'</b></span><span style="color:#fecaca">Balance: <b>'+rs(sum(act,'balance'))+'</b></span><span style="opacity:.8">All orders balance: <b>'+rs(sum(all,'balance'))+'</b></span></div>';
  var rows=all.filter(function(a){
    if(a.oldDone) return false;                                   // old-sheet orders delivered before the app started: not shown in Accounts (kept in the database)
    if(f==='active'&&(a.status==='Delivered'||a.status==='Cancelled')) return false;
    if(f==='delivered'&&a.status!=='Delivered') return false;
    if(f==='cancelled'&&a.status!=='Cancelled') return false;
    if(f==='due'&&a.balance<=0) return false;   // Balance due: active orders + orders from the app's start that are delivered with money still due
    return !AQ||(a.customer+' '+a.orderNo+' '+a.enqNo+' '+a.phone+' '+a.status).toLowerCase().indexOf(AQ)>=0; });
  $('accList').className=''; $('accList').innerHTML='<div class="tw"><table><tr><th>Customer</th><th>Order / Enq</th><th>Status</th><th>FMS — current step</th><th class="r">Billed</th><th class="r">Received</th><th class="r">Balance</th></tr>'+
    (rows.map(function(a){ return '<tr style="cursor:pointer" onclick="openAccount('+jsq(a.orderNo)+')"><td><b>'+esc(a.customer)+'</b><div class="small muted">'+esc(a.phone)+'</div></td><td>'+esc(a.orderNo)+' · '+esc(a.enqNo)+'</td>'+
      '<td><span class="bd '+(a.status==='Delivered'?'ok':a.status==='Cancelled'?'bad':'wn')+'">'+esc(a.status==='Delivered'||a.status==='Cancelled'?a.status:'Active')+'</span>'+
        (a.cancelReason?'<div class="small muted">'+esc(a.cancelReason)+'</div>':'')+'</td><td>'+((a.status==='Delivered'||a.status==='Cancelled')&&!a.task?'':taskChip(a.task,'—'))+'</td>'+
      '<td class="r">'+rs(a.total)+'</td><td class="r green">'+rs(a.paid)+'</td><td class="r">'+(a.status==='Cancelled'?'<span class="muted">—</span>':a.balance>0?'<b class="red">'+rs(a.balance)+'</b>':'<b class="green">✔ Paid</b>')+'</td></tr>'; }).join('')||'<tr><td colspan="7" class="muted">No orders</td></tr>')+'</table></div>';
}

// ═══════════════════════════════════════════════════════════════════
//  SALES DATA (delivered orders)
// ═══════════════════════════════════════════════════════════════════
function pgSales(){
  $('app').innerHTML=head('Sales Data — Delivered Orders')+'<div class="card"><div class="bar"><input id="sQ" placeholder="🔍 Search…" style="flex:1"></div><div id="sList" class="muted">Loading…</div></div>';
  var t; $('sQ').oninput=function(){ clearTimeout(t); t=setTimeout(drawSales,250); };
  if(kept('sales')) drawSales();
  api('getSales',[],function(r){ keep('sales',r.rows); if(PAGE==='sales') drawSales(); },null,true);
}
function drawSales(){
  var q=($('sQ').value||'').trim().toLowerCase();
  var rows=(DATA.sales||[]).filter(function(s){ return !q||(s.customer+' '+s.phone+' '+s.orderNo+' '+s.enqNo).toLowerCase().indexOf(q)>=0; });
  $('sList').className=''; $('sList').innerHTML='<div class="tw"><table><tr><th>Enq No.</th><th>Order</th><th>Date</th><th>Customer</th><th>Phone</th><th>Products</th><th class="r">Total (₹)</th><th class="r">Collected (₹)</th><th class="r">Balance (₹)</th><th>Rating</th><th>FMS</th><th>Follow Up</th><th>CRM WA</th></tr>'+
    (rows.map(function(s){ return '<tr><td><a class="lnk" onclick="openEnq('+jsq(s.enqNo)+')">'+esc(s.enqNo)+'</a></td><td><a class="lnk" onclick="openAccount('+jsq(s.orderNo)+')">'+esc(s.orderNo)+'</a></td><td class="nowrap">'+esc(s.date)+'</td>'+
      '<td><b>'+esc(s.customer)+'</b></td><td>'+esc(s.phone)+'</td><td class="small">'+s.items.map(function(i){ return esc(i.product)+' x'+fmt(i.qty); }).join('<br>')+'</td>'+
      '<td class="r"><b>'+rs(s.total)+'</b></td><td class="r green">'+rs(s.paid)+'</td><td class="r '+(s.balance>0?'red':'green')+'"><b>'+rs(s.balance)+'</b></td>'+
      '<td>'+(s.crm.rating?'⭐'.repeat(s.crm.rating):'—')+'</td><td>'+(s.task?taskChip(s.task):'<span class="task none">'+(s.crm.n?'Follow-up done':'—')+'</span>')+'</td>'+
      '<td><button class="btn o s" onclick="openCrm('+jsq(s.orderNo)+')">📅 Follow Up'+(s.crm.n?' ('+s.crm.n+')':'')+'</button></td><td><button class="btn w s" onclick="crmWa('+jsq(s.orderNo)+')">💬 CRM WA</button></td></tr>'; }).join('')||
      '<tr><td colspan="13" class="muted">No delivered orders yet</td></tr>')+'</table></div>';
}
function saleById(no){ var l=DATA.sales||[]; for(var i=0;i<l.length;i++) if(l[i].orderNo===no) return l[i]; return null; }
function crmWa(no){
  if(needMe()) return;
  var send=function(s){
    var msg='Dear '+s.customer+',\n\nThank you for purchasing from *'+(B.settings.company_name||'Megatronics')+', Hubli*! 🙏\n\nWe hope you are happy with your '+(s.items.map(function(i){ return i.product; }).join(', ')||'products')+'.\n\nPlease share your feedback — it helps us serve you better. For any service need, just reply here or call us.\n\nThank you,\n*'+(B.settings.company_name||'Megatronics')+', Hubli*';
    if(openWa(s.phone,msg)) api('logWa',[s.orderNo,'CRM_WA',waPhone(s.phone),me()],function(){ if(PAGE==='sales'||PAGE==='tasks') reload(); },null,true);
  };
  var s=saleById(no); if(s) return send(s);
  api('getSales',[],function(r){ DATA.sales=r.rows; var x=saleById(no); if(x) send(x); else toast('Order is not delivered yet','err'); },null,true);
}

/**
 * SPEED: lists refresh themselves every minute (new Nodzo calls, other people's saves)
 * — only when this tab is visible, no window is open and nobody is typing.
 */
setInterval(function(){
  if(!B||document.hidden||$('mbg').classList.contains('open')||$('mbg2').classList.contains('open')) return;
  if(editingRow()) return;
  if(PAGE==='enq') loadEnq(true);
  else if(PAGE==='tasks') api('getTasks',[],function(r){ TASKS=r; lsSet('d_tasks',r); if(PAGE==='tasks') drawTasks(); countTasks(); },null,true);
  else refreshTaskCount();
},60000);

/**
 * INSTANT UPDATE: every 3 seconds ask the server one tiny question — "has anything
 * changed?" (a new Nodzo call, someone else's save). Only if yes, the open list is
 * re-loaded quietly. Same rules as above: visible tab, no window open, nobody typing.
 */
var LAST_VER=null, VER_BUSY=false;
function verTick(){
  if(!B||document.hidden||VER_BUSY) return;
  VER_BUSY=true;
  quietCheck(function(r){
    VER_BUSY=false;
    var changed=LAST_VER!==null&&r.v!==LAST_VER; LAST_VER=r.v;
    if(!changed||$('mbg').classList.contains('open')||$('mbg2').classList.contains('open')) return;
    if(editingRow()) { LAST_VER=null; return; }   // someone is changing a row → try again next time
    if(PAGE==='enq') loadEnq(true);
    else if(PAGE==='tasks') api('getTasks',[],function(x){ TASKS=x; lsSet('d_tasks',x); if(PAGE==='tasks') drawTasks(); countTasks(); },null,true);
    else refreshTaskCount();
  });
}
setInterval(verTick,3000);                          // the check itself is tiny: one number from server memory, no database
document.addEventListener('visibilitychange',function(){ if(!document.hidden) verTick(); });   // back on this tab → check at once
/**
 * true only while someone is using a box INSIDE a table row (e.g. the Status dropdown of an enquiry):
 * redrawing then would lose their change. The "I am" name, filters and search do NOT pause updates.
 */
function editingRow(){ var a=document.activeElement; return !!(a&&/INPUT|TEXTAREA|SELECT/.test(a.tagName)&&a.closest&&a.closest('tbody')); }
/** The 3-second check: completely silent (no pop-ups if the internet blinks), gives up after 8 s (a slow check never stacks: VER_BUSY). */
function quietCheck(onOk){
  var ctrl=('AbortController' in window)?new AbortController():null, stop=setTimeout(function(){ if(ctrl) ctrl.abort(); },8000);
  fetch('/api/listVersion',{method:'POST',credentials:'same-origin',headers:{'Content-Type':'application/json','X-FMS':'1'},body:'{"args":[]}',signal:ctrl?ctrl.signal:undefined})
    .then(function(r){ return r.json(); })
    .then(function(r){ clearTimeout(stop); if(r&&r.success) onOk(r); else VER_BUSY=false; })
    .catch(function(){ clearTimeout(stop); VER_BUSY=false; });
}

// start once every screen file is loaded
document.addEventListener('DOMContentLoaded',boot);
var DATA = {};                // last loaded lists per page
var PRODUCTS = {};            // product name (lower) → {n, s}
var PIN = '';                 // Admin PIN (only in memory while Setup is open)
var SHOW = 150;               // rows drawn at a time

// ── small helpers ───────────────────────────────────────────────────
function $(id){ return document.getElementById(id); }
function esc(v){ return String(v==null?'':v).replace(/[&<>"']/g,function(c){return {'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c];}); }
function jsq(v){ return esc(JSON.stringify(String(v==null?'':v))); }        // safe string for onclick="f(…)"
var _tt;
function toast(msg,type){ var t=$('toast'); t.textContent=(type==='err'?'✖ ':type==='ok'?'✔ ':'')+msg; t.className=type||'ok'; clearTimeout(_tt); _tt=setTimeout(function(){t.className='';},type==='err'?7000:3500); }
/** The signed-in person (from the server — there is no "I am" picker; every save is done as this person). */
function me(){ return (B&&B.me&&B.me.name)||''; }
function needMe(){
  if(me()) return false;
  toast(B&&B.me&&B.me.admin?'You are signed in as Admin (Setup only). Logout and sign in with your own user name to do this.':'Please sign in again','err');
  return true;
}
function fmt(n){ return new Intl.NumberFormat('en-IN',{maximumFractionDigits:2}).format(Number(n)||0); }
function rs(n){ return '₹'+fmt(n); }
function lsGet(k){ try{ var v=localStorage.getItem('mgx_'+k); return v?JSON.parse(v):null; }catch(e){ return null; } }
function lsSet(k,v){ try{ localStorage.setItem('mgx_'+k,JSON.stringify(v)); }catch(e){ try{ localStorage.removeItem('mgx_'+k); }catch(e2){} } }
/** SPEED: last list of each page is kept on this device → the page opens at once, fresh data replaces it a moment later. */
function keep(k,v){ DATA[k]=v; lsSet('d_'+k,v); }
function kept(k){ if(DATA[k]) return DATA[k]; var v=lsGet('d_'+k); if(v) DATA[k]=v; return v; }
function todayYmd(){ var d=new Date(Date.now()+330*60000); return d.toISOString().slice(0,10); }
function ymdToDmy(v){ var p=String(v||'').split('-'); return p.length===3&&p[0].length===4?p[2]+'-'+p[1]+'-'+p[0]:String(v||''); }
function dmyToYmd(v){ var p=String(v||'').split('-'); return p.length===3&&p[2].length===4?p[2]+'-'+p[1]+'-'+p[0]:''; }
function waPhone(p){ var d=String(p||'').replace(/\D/g,''); if(d.length===10) d='91'+d; return d.length>=12?d:''; }
function openWa(phone,text){ var p=waPhone(phone); if(!p){ toast('No WhatsApp number','err'); return false; } window.open('https://wa.me/'+p+'?text='+encodeURIComponent(text),'_blank'); return true; }
function opts(list,cur,blank){ return (blank!==undefined?'<option value="">'+esc(blank)+'</option>':'')+(list||[]).map(function(x){ return '<option'+(x===cur?' selected':'')+'>'+esc(x)+'</option>'; }).join(''); }
function staffNames(){ return (B.staff||[]).filter(function(s){return s.active;}).map(function(s){return s.name;}); }
function openModal(html,cls){ var m=$('modal'); m.className='modal '+(cls||''); m.innerHTML=html; $('mbg').classList.add('open'); return m; }
function closeModal(){ $('mbg').classList.remove('open'); }
function openSmall(html){ $('modal2').innerHTML=html; $('mbg2').classList.add('open'); }
function closeSmall(){ $('mbg2').classList.remove('open'); }
$('mbg').addEventListener('mousedown',function(e){ if(e.target.id==='mbg') closeModal(); });
$('mbg2').addEventListener('mousedown',function(e){ if(e.target.id==='mbg2') closeSmall(); });

/**
 * Call the server: POST /api/<fn> with the arguments.
 * onOk(res) runs only on success. A ✔ / ✖ message is shown for every action.
 * noWa = true → do not offer the "send task on WhatsApp" pop-up after this action.
 */
function api(fn,args,onOk,btn,quiet,noWa){
  if(btn){ if(btn.disabled) return; btn.disabled=true; btn._t=btn.innerHTML; btn.innerHTML='Saving…'; }
  var slow=setTimeout(function(){ toast('Server is waking up — please wait (up to 1 minute)…','info'); },6000);
  var done=function(){ clearTimeout(slow); if(btn){ btn.disabled=false; btn.innerHTML=btn._t; } };
  var ctrl=('AbortController' in window)?new AbortController():null, stop=setTimeout(function(){ if(ctrl) ctrl.abort(); },100000);
  fetch('/api/'+encodeURIComponent(fn),{method:'POST',credentials:'same-origin',headers:{'Content-Type':'application/json','X-FMS':'1'},
        body:JSON.stringify({args:args||[]}),signal:ctrl?ctrl.signal:undefined})
    .then(function(r){ return r.json().catch(function(){ return {success:false,error:'Server error ('+r.status+') — try again'}; }); })
    .then(function(res){
      clearTimeout(stop); done();
      if(res&&res.login){ toast('Please sign in again','err'); setTimeout(function(){ location.href='/login'; },1200); return; }
      if(!res||!res.success){ toast((res&&res.error)||'Something went wrong','err'); return; }
      if(res.message&&!quiet) toast(res.message,'ok');
      if(onOk){ try{ onOk(res); }catch(e){ console.error(e); toast('Saved, but the screen could not update — press ↻ Refresh','err'); } }
      if(res.wa&&res.wa.length&&!noWa) setTimeout(function(){ askWa(res.wa.slice()); },300);
    })
    .catch(function(e){ clearTimeout(stop); done(); toast(e&&e.name==='AbortError'?'Server did not answer — check internet and try again':'No connection — try again','err'); });
}

// ── start-up ────────────────────────────────────────────────────────
function boot(){
  var saved=lsGet('boot');
  if(saved&&!B){ B=saved; fillMe(); go(PAGE); }                 // instant: draw with the last known setup
  api('getBoot',[],function(r){ var first=!saved; B=r; lsSet('boot',r); fillMe();
    if(r.me&&r.me.admin&&PAGE!=='setup'){ PAGE='setup'; first=true; toast('Signed in as Admin: Setup → Staff → give everyone a user name + password','info'); }
    if(first||PAGE==='setup') go(PAGE); loadProducts(); refreshTaskCount(); },null,true);
}
function fillMe(){
  $('meName').textContent=B.me?(B.me.admin?'Admin (Setup only)':B.me.name):'';
  $('brand').textContent=(B.settings.company_name||'MEGATRONICS').toUpperCase();
}
function loadProducts(){
  var cp=lsGet('prod'); if(cp&&!Object.keys(PRODUCTS).length) fillProducts(cp);
  api('getProducts',[],function(r){ lsSet('prod',r.products); fillProducts(r.products); },null,true);
}
function fillProducts(list){
  (function(r){
    PRODUCTS={}; var h=[];
    r.products.forEach(function(p){ PRODUCTS[String(p.n).toLowerCase()]=p; if(h.length<8000) h.push('<option value="'+esc(p.n)+'">'+(p.s!=null?'Stock: '+p.s:'')+'</option>'); });
    $('prodList').innerHTML=h.join('');
  })({products:list});
}
function stockBadge(name,stock){
  if(stock===undefined){ var p=PRODUCTS[String(name||'').toLowerCase()]; stock=p?p.s:null; }
  if(stock===null||stock===undefined) return '';
  return '<span class="bd '+(stock>0?'stock':'nostock')+'">Stock: '+esc(stock)+'</span>';
}
$('outBtn').onclick=function(){ signOut(); };
$('hb').onclick=function(){ toggleMenu(); };
$('shade').onclick=function(){ toggleMenu(false); };
function toggleMenu(open){ var d=$('drawer'), o=open===undefined?!d.classList.contains('open'):open; d.classList.toggle('open',o); $('shade').classList.toggle('open',o); }
document.querySelectorAll('#drawer button').forEach(function(b){ b.onclick=function(){ toggleMenu(false); var p=b.getAttribute('data-p');
  if(p==='export') return exportExcel(); if(p==='logout') return signOut(); go(p); }; });
$('newEnqBtn').onclick=function(){ openEnquiryForm(null); };

var TITLES={dash:'Dashboard',tasks:'My Tasks',enq:'Enquiry List',Regular:'Regular Orders',Package:'Package Orders',acc:'Accounts',pur:'Purchase',sales:'Sales Data',report:'Daily Report',setup:'Setup'};
function go(p,arg){
  if(p!=='setup') PIN='';            // leaving Setup locks it: the Admin PIN must be typed again next time
  PAGE=p; SHOW=150; $('here').textContent=TITLES[p]||'';
  document.querySelectorAll('#drawer button').forEach(function(b){ b.classList.toggle('on',b.getAttribute('data-p')===p); });
  if(!B){ $('app').innerHTML='<div class="card muted">Loading…</div>'; return; }
  window.scrollTo(0,0);
  ({dash:pgDash,tasks:pgTasks,enq:pgEnq,Regular:pgOrders,Package:pgOrders,acc:pgAcc,pur:pgPurchase,sales:pgSales,report:pgReport,setup:pgSetup}[p]||pgDash)(p,arg);
}
/**
 * Setup locks itself after 10 minutes with no click or key press,
 * so an unlocked Setup is never left open on a shop computer.
 */
var PIN_LAST=Date.now();
['click','keydown'].forEach(function(ev){ document.addEventListener(ev,function(){ PIN_LAST=Date.now(); },true); });
setInterval(function(){
  if(PIN&&Date.now()-PIN_LAST>10*60000){ PIN=''; if(PAGE==='setup'){ closeModal(); pgSetup(); } toast('🔒 Setup locked (10 minutes not used) — enter the Admin PIN again','info'); }
},30000);
/** After any save: reload the page data. */
function reload(){ go(PAGE); refreshTaskCount(); }
function signOut(){
  if(!confirm('Logout on this device? You will need your user name and password again.')) return;
  fetch('/logout',{method:'POST',credentials:'same-origin'}).then(function(){ try{ localStorage.clear(); }catch(e){} location.href='/login'; })
    .catch(function(){ toast('Could not sign out — try again','err'); });
}
function head(title,extra){ return '<div class="ph"><h1>'+esc(title)+'</h1><span class="sp"></span>'+(extra||'')+'<button class="btn l s" onclick="hardRefresh()">↻ Refresh</button></div>'; }
function hardRefresh(){ api('refreshData',[],function(){ reload(); loadProducts(); },null,true); }

// ── FMS task chip (shown in every list) ─────────────────────────────
function dueInfo(t){
  if(!t) return {cls:'none',txt:''};
  var ms=t.plannedMs, left=(ms-Date.now())/36e5;
  if(t.lateBy>0||left<0) return {cls:'late',txt:'LATE '+(t.lateBy||Math.abs(Math.round(left*10)/10))+' h'};
  if(left<3) return {cls:'soon',txt:'due in '+Math.max(0,Math.round(left*10)/10)+' h'};
  return {cls:'',txt:'due '+t.planned};
}
function taskChip(t,fallback){
  if(!t) return '<span class="task none">'+esc(fallback||'No open step')+'</span>';
  var d=dueInfo(t);
  return '<span class="task '+d.cls+'" onclick="event.stopPropagation();taskAction('+t.id+')" title="'+esc(t.how)+'"><b>Step '+t.stepNo+'/'+t.totalSteps+' · '+esc(t.who)+'</b>'+
         esc(t.what)+'<span>'+(d.cls==='late'?'<b class="red">'+esc(d.txt)+'</b>':esc(d.txt))+'</span></span>';
}

// ═══════════════════════════════════════════════════════════════════
//  WHATSAPP: send the next person their task (one tap)
// ═══════════════════════════════════════════════════════════════════
function askWa(list){
  // No task pop-ups at any stage — except tasks for the Purchase Manager (WhatsApp = "Purchase Manager WhatsApp" in Setup)
  var pm=String(B.settings.pm_whatsapp||'').replace(/\D/g,'').slice(-10);
  list=(list||[]).filter(function(w){ return w&&w.who&&pm&&String(w.phone||'').replace(/\D/g,'').slice(-10)===pm; });
  if(!list.length||B.settings.ask_wa_next==='No') return;
  var w=list.shift();
  if(w.who===me()&&!list.length) return;            // my own next task — no message needed
  openSmall('<div class="mh"><h2>📲 Send task to '+esc(w.who)+'</h2><button class="x" onclick="closeSmall()">✕</button></div>'+
    (w.phone?'':'<div class="alert wn">No WhatsApp number for '+esc(w.who)+' — add it in Setup → Staff.</div>')+
    '<pre class="wa">'+esc(w.text)+'</pre><div class="acts"><button class="btn l" id="waLater">Later</button>'+(w.phone?'<button class="btn w" id="waGo">Send on WhatsApp</button>':'')+'</div>');
  var next=function(){ closeSmall(); if(list.length) setTimeout(function(){ askWa(list); },200); };
  $('waLater').onclick=next;
  if(w.phone) $('waGo').onclick=function(){ openWa(w.phone,w.text); if(w.taskId) api('taskReminder',[w.taskId,me()],null,null,true); next(); };
}

// ═══════════════════════════════════════════════════════════════════
//  DASHBOARD
// ═══════════════════════════════════════════════════════════════════
var DF={k:'all',from:'',to:''};
function setDf(k,v){
  var t=new Date(Date.now()+330*60000), y=t.getUTCFullYear(), m=t.getUTCMonth(), d=t.getUTCDate(), dow=(t.getUTCDay()+6)%7;
  var ymd=function(dt){ return dt.toISOString().slice(0,10); };
  if(k==='all') DF={k:k,from:'',to:''};
  if(k==='week') DF={k:k,from:ymd(new Date(Date.UTC(y,m,d-dow))),to:ymd(new Date(Date.UTC(y,m,d)))};
  if(k==='lastweek') DF={k:k,from:ymd(new Date(Date.UTC(y,m,d-dow-7))),to:ymd(new Date(Date.UTC(y,m,d-dow-1)))};
  if(k==='month') DF={k:k,from:ymd(new Date(Date.UTC(y,m,1))),to:ymd(new Date(Date.UTC(y,m,d)))};
  if(k==='pick'&&v){ var p=v.split('-'); DF={k:k,from:ymd(new Date(Date.UTC(+p[0],+p[1]-1,1))),to:ymd(new Date(Date.UTC(+p[0],+p[1],0)))}; }
  go('dash');
}
function pgDash(){
  var pills=[['all','All Time'],['week','This Week'],['lastweek','Last Week'],['month','This Month']].map(function(x){
    return '<button class="pill'+(DF.k===x[0]?' on':'')+'" onclick="setDf(\''+x[0]+'\')">'+x[1]+'</button>'; }).join('');
  $('app').innerHTML=head('Dashboard')+'<div class="card"><div class="bar"><b class="small">Filter:</b>'+pills+
    '<input type="month" onchange="setDf(\'pick\',this.value)" title="Pick a month"></div><div id="dashBody" class="muted">Loading…</div></div>';
  var dk='dash_'+DF.k+DF.from+DF.to, cd=lsGet('d_'+dk); if(cd) drawDash(cd);
  api('getDashboard',[DF.from,DF.to],function(r){ lsSet('d_'+dk,r); if(PAGE==='dash') drawDash(r); },null,true);
}
function drawDash(r){
  if(!$('dashBody')) return;
  (function(){
    var c=r.cards;
    // kind = which list opens below when the card is clicked (page = "Open page" button in that list)
    var k=function(n,l,cls,s,kind,page){ var key=kind+'|'; return '<div class="kpi '+(cls||'')+(KPI_OPEN===key?' on':'')+'" data-kpi="'+esc(key)+'" onclick="kpiList(\''+kind+'\',this,\'\',\''+(page||'')+'\')" title="Click: show the list · click again: close"><div class="n">'+n+'</div><div class="l">'+l+'</div>'+(s?'<div class="s">'+s+'</div>':'')+'</div>'; };
    var h='<div class="kpis">'+
      k(c.customers,'Total Customers','','','customers','enq')+k(c.enquiries,'Total Enquiries','','Open: '+c.open,'enquiries','enq')+
      k(c.orders,'Total Orders','','Regular '+c.regular+' | Package '+c.package,'orders','Regular')+k(c.sales,'Total Sales','g','Delivered','sales','sales')+
      k(c.purchasePending,'Purchase Pending','r','Items still to order','purchasePending','pur')+k(c.stockOrdered,'Stock Ordered','a','In transit – ETA to store','stockOrdered','Regular')+
      k(c.reachedStore,'Reached Store','g','Awaiting customer delivery','reachedStore','Regular')+k(c.deliveryDue,'Customer Delivery Due','r','Within 7 days','deliveryDue','Regular')+
      k(c.etaOverdue,'ETA Overdue','r','Stock not reached on ETA','etaOverdue','Regular')+k(c.lost,'Lost Customers','r','','lost','enq')+
      k(c.tasksPending,'FMS Tasks Pending','v','All open steps','tasksPending','tasks')+          // next to Lost Customers
      k(c.tasksLate,'FMS Tasks LATE','r','Past planned time','tasksLate','tasks')+'</div>';
    if(r.calls){ var cl=r.calls;
      h+='<div class="sec">📞 Calls (Nodzo)</div><div class="kpis">'+k(cl.total,'Total Calls','','','calls','enq')+k(cl.incoming,'Incoming','g','','incoming','enq')+k(cl.outgoing,'Outgoing','v','','outgoing','enq')+
        k(cl.missed,'Missed','r','','missed','enq')+k(cl.noAnswer,'No answer','a','Customer did not pick up','noAnswer','enq')+
        k(cl.callbackPending,'Call back pending','r',cl.callbackLate+' late now','callbackPending','tasks')+'</div>'; }
    var pl=Object.keys(r.platforms).map(function(p){ var key='platform|'+p;
      return '<div class="kpi'+(KPI_OPEN===key?' on':'')+'" data-kpi="'+esc(key)+'" style="border-top-color:#0ea5e9" onclick="kpiList(\'platform\',this,'+jsq(p)+',\'enq\')" title="Click: show the list · click again: close"><div class="n" style="font-size:20px">'+r.platforms[p]+'</div><div class="l">'+esc(p)+'</div></div>'; }).join('');
    h+='<div class="sec">📞 Enquiries by Platform</div><div class="kpis">'+(pl||'<span class="muted">No data</span>')+'</div>';
    h+='<div class="sec">✅ FMS — who finishes on time</div><div class="tw"><table><tr><th>Person</th><th>Steps done</th><th>On time</th><th>Late</th><th>Hours late (total)</th><th>Pending now</th><th>Late now</th><th style="min-width:160px">On-time score</th></tr>'+
      (r.fms.length?r.fms.map(function(x){ return '<tr><td><b>'+esc(x.who)+'</b></td><td>'+x.done+'</td><td class="green">'+x.onTime+'</td><td class="red">'+x.late+'</td><td>'+x.delayHrs+'</td><td>'+x.pending+'</td><td>'+(x.lateNow?'<b class="red">'+x.lateNow+'</b>':0)+'</td><td>'+
        (x.score==null?'—':'<div class="hbar"><i style="width:'+x.score+'%;background:'+(x.score>=80?'var(--ok)':x.score>=50?'var(--wn)':'var(--bad)')+'"></i></div><span class="small">'+x.score+'%</span>')+'</td></tr>'; }).join(''):'<tr><td colspan="8" class="muted">No steps yet</td></tr>')+'</table></div>';
    h+='<div class="sec">👥 Staff Performance</div><div class="tw"><table><tr><th>Staff</th><th>Enquiries</th><th>WhatsApp</th><th>Regular</th><th>Package</th><th>Delivered</th><th>Lost</th></tr>'+
      (r.staff.length?r.staff.map(function(x){ return '<tr><td><b>'+esc(x.staff)+'</b></td><td>'+x.enquiries+'</td><td>'+x.wa+'</td><td>'+x.regular+'</td><td>'+x.package+'</td><td>'+x.delivered+'</td><td>'+x.lost+'</td></tr>'; }).join(''):'<tr><td colspan="7" class="muted">No data yet</td></tr>')+'</table></div>';
    $('dashBody').className=''; $('dashBody').innerHTML=h;
    // a list that was open stays open after the Dashboard refreshes itself
    if(KPI_OPEN){ var el=document.querySelector('.kpi[data-kpi="'+KPI_OPEN.replace(/"/g,'\\"')+'"]'); if(el){ var o=KPI_OPEN.split('|'); KPI_OPEN=null; kpiList(o[0],el,o.slice(1).join('|'),KPI_PAGE,true); } else KPI_OPEN=null; }
  })();
}

/**
 * Click a card → the full list of what that number counts opens right below its row of cards.
 * Click the same card again (or ✕) → the list closes. Uses the same date filter as the cards.
 */
var KPI_OPEN=null, KPI_PAGE='';
function kpiList(kind,el,extra,page,keep){
  var key=kind+'|'+(extra||'');
  var old=$('kpiPanel'); if(old) old.remove();
  document.querySelectorAll('.kpi.on').forEach(function(x){ x.classList.remove('on'); });
  if(KPI_OPEN===key&&!keep){ KPI_OPEN=null; return; }          // clicked again → close
  KPI_OPEN=key; KPI_PAGE=page||''; el.classList.add('on');
  el.closest('.kpis').insertAdjacentHTML('afterend','<div id="kpiPanel" class="kpipanel"><div class="muted">Loading the list…</div></div>');
  api('getKpiList',[kind,DF.from,DF.to,extra||''],function(r){
    if(KPI_OPEN!==key||!$('kpiPanel')) return;
    var refCol=r.cols.indexOf('Enq No.')>=0?r.cols.indexOf('Enq No.'):r.cols.indexOf('Latest Enq No.');
    $('kpiPanel').innerHTML='<div class="bar" style="margin-bottom:6px"><b>'+esc(r.title)+'</b><span class="muted small">'+r.total+' record'+(r.total===1?'':'s')+(r.shown<r.total?' · first '+r.shown+' shown':'')+'</span><span class="sp"></span>'+
      (KPI_PAGE?'<button class="btn l s" onclick="kpiClose();go(\''+KPI_PAGE+'\')">Open page →</button>':'')+'<button class="btn l s" onclick="kpiClose()" title="Close">✕ Close</button></div>'+
      '<div class="tw"><table><thead><tr><th>#</th>'+r.cols.map(function(c){ return '<th>'+esc(c)+'</th>'; }).join('')+'</tr></thead><tbody>'+
      (r.rows.length?r.rows.map(function(row,i){ var ref=r.refs[i];
        return '<tr'+(ref?' class="click" onclick="openEnqSide('+jsq(ref)+')" title="Open '+esc(ref)+'"':'')+'><td class="muted">'+(i+1)+'</td>'+row.map(function(v,j){ return '<td'+(j===0||j===refCol?' class="nowrap"':'')+'>'+(j===0?'<b>'+esc(v)+'</b>':esc(v))+'</td>'; }).join('')+'</tr>'; }).join('')
       :'<tr><td colspan="'+(r.cols.length+1)+'" class="muted">Nothing here.</td></tr>')+'</tbody></table></div>';
  },null,true);
}
function kpiClose(){ KPI_OPEN=null; var p=$('kpiPanel'); if(p) p.remove(); document.querySelectorAll('.kpi.on').forEach(function(x){ x.classList.remove('on'); }); }

// ═══════════════════════════════════════════════════════════════════
//  MY TASKS — every person sees what to do and before when
// ═══════════════════════════════════════════════════════════════════
var TASKS=null, TVIEW=lsGet('tview')||'me';
function refreshTaskCount(){ api('getTasks',[],function(r){ TASKS=r; lsSet('d_tasks',r); countTasks(); },null,true); }
function countTasks(){
  (function(r){ var mine=r.pending.filter(function(t){ return t.who===me(); });
    var late=mine.filter(function(t){ return t.lateBy>0||t.plannedMs<Date.now(); }).length, el=$('taskCnt');
    el.style.display=mine.length?'':'none'; el.textContent=mine.length+(late?' ('+late+' late)':''); })(TASKS);
}
function pgTasks(){
  $('app').innerHTML=head('My Tasks')+'<div id="tbody" class="card muted">Loading…</div>';
  var ct=lsGet('d_tasks'); if(ct){ TASKS=ct; drawTasks(); }
  api('getTasks',[],function(r){ TASKS=r; lsSet('d_tasks',r); if(PAGE==='tasks') drawTasks(); countTasks(); },null,true);
}
function setTview(v){ TVIEW=v; lsSet('tview',v); drawTasks(); }
function drawTasks(){
  if(!TASKS||!$('tbody')) return;
  var r=TASKS, who=TVIEW==='me'?me():TVIEW;
  if(TVIEW==='me'&&!me()){ $('tbody').innerHTML='<div class="alert wn">Select your name in 👤 (top right) to see your tasks.</div>'; }
  var list=r.pending.filter(function(t){ return TVIEW==='all'||t.who===who; });
  var now=Date.now(), late=[], today=[], later=[], endDay=new Date(todayYmd()+'T23:59:59+05:30').getTime();
  list.forEach(function(t){ if(t.lateBy>0||t.plannedMs<now) late.push(t); else if(t.plannedMs<=endDay) today.push(t); else later.push(t); });
  var done=r.done.filter(function(t){ return (TVIEW==='all'||t.who===who)&&(t.status==='Done'); });
  var onTime=done.filter(function(t){ return (t.delay||0)<=0; }).length;
  var people={}; r.pending.forEach(function(t){ var p=people[t.who]=people[t.who]||{n:0,l:0}; p.n++; if(t.lateBy>0||t.plannedMs<now) p.l++; });
  var sel='<select onchange="setTview(this.value)"><option value="me"'+(TVIEW==='me'?' selected':'')+'>Only mine</option><option value="all"'+(TVIEW==='all'?' selected':'')+'>Everyone</option>'+
    staffNames().map(function(n){ return '<option value="'+esc(n)+'"'+(TVIEW===n?' selected':'')+'>'+esc(n)+'</option>'; }).join('')+'</select>';
  var h='<div class="bar">'+sel+'<span class="muted small">Steps finish by themselves when you do the real action (Quote, Follow Up, payment, Purchase Status…). Only “Manual tick” steps have ✔ Done.</span></div>'+
    '<div class="kpis" style="margin-bottom:12px"><div class="kpi r"><div class="n">'+late.length+'</div><div class="l">LATE</div><div class="s">Past planned time</div></div>'+
    '<div class="kpi a"><div class="n">'+today.length+'</div><div class="l">Due today</div></div><div class="kpi"><div class="n">'+later.length+'</div><div class="l">Upcoming</div></div>'+
    '<div class="kpi g"><div class="n">'+(done.length?Math.round(onTime/done.length*100)+'%':'—')+'</div><div class="l">On time (last 7 days)</div><div class="s">'+onTime+' of '+done.length+' steps</div></div></div>';
  var sect=function(title,arr,cls){ return arr.length?'<div class="sec'+(cls?' '+cls:'')+'">'+title+' ('+arr.length+')</div>'+arr.map(taskCard).join(''):''; };
  h+=sect('🔴 Late — do these first',late,'red')+sect('🟠 Due today',today)+sect('🔵 Upcoming',later);
  if(!list.length) h+='<div class="alert info">No pending tasks 🎉</div>';
  if(TVIEW==='all'||TVIEW==='me'){
    h+='<div class="sec">👥 Team — pending / late</div><div class="tw"><table><tr><th>Person</th><th>Pending</th><th>Late</th></tr>'+
      Object.keys(people).sort().map(function(p){ return '<tr><td><a class="lnk" onclick="setTview('+jsq(p)+')">'+esc(p)+'</a></td><td>'+people[p].n+'</td><td>'+(people[p].l?'<b class="red">'+people[p].l+'</b>':0)+'</td></tr>'; }).join('')+'</table></div>';
  }
  h+='<div class="sec">✔ Finished in the last 7 days</div><div class="tw"><table><tr><th>Ref</th><th>Customer</th><th>Step</th><th>Who</th><th>Planned</th><th>Actual</th><th>Status</th><th>Delay (h)</th><th>By</th></tr>'+
    (r.done.filter(function(t){ return TVIEW==='all'||t.who===who; }).slice(0,100).map(function(t){
      return '<tr><td><a class="lnk" onclick="openRef('+jsq(t.refNo)+','+jsq(t.enqNo)+')">'+esc(t.refNo)+'</a></td><td>'+esc(t.customer)+'</td><td>'+t.stepNo+'. '+esc(t.what)+'</td><td>'+esc(t.who)+'</td><td>'+esc(t.planned)+'</td><td>'+esc(t.actual)+'</td><td>'+statusBd(t.status)+'</td><td>'+delayTxt(t.delay)+'</td><td>'+esc(t.doneBy)+'</td></tr>';
    }).join('')||'<tr><td colspan="9" class="muted">Nothing yet</td></tr>')+'</table></div>';
  $('tbody').className=''; $('tbody').innerHTML=h;
}
function statusBd(s){ var c={'Done':'ok','Done (auto)':'info','Pending':'wn','Skipped':'gr','Closed':'gr'}[s]||'gr'; return '<span class="bd '+c+'">'+esc(s)+'</span>'; }
function delayTxt(d){ if(d===null||d===undefined||d==='') return '—'; return d>0?'<b class="red">+'+d+'</b>':'<span class="green">'+d+'</span>'; }
function taskCard(t){
  var d=dueInfo(t);
  return '<div class="tcard '+d.cls+'"><div class="main"><div class="t">'+esc(t.what)+' <span class="muted small">— '+esc(t.flowName)+', step '+t.stepNo+'/'+t.totalSteps+'</span></div>'+
    '<div><a class="lnk" onclick="openRef('+jsq(t.refNo)+','+jsq(t.enqNo)+')">'+esc(t.refNo)+'</a> '+(t.enqNo&&t.enqNo!==t.refNo?'<span class="muted">('+esc(t.enqNo)+')</span> ':'')+'· <b>'+esc(t.customer)+'</b> · 👤 '+esc(t.who)+'</div>'+
    '<div class="small muted">🛠 '+esc(t.how)+'</div><div class="small">✅ Done when: <b>'+esc(t.triggerLabel)+'</b></div>'+
    '<div class="small">⏰ Finish before: <b>'+esc(t.planned)+'</b> '+(d.cls==='late'?'<span class="late-tag">'+esc(d.txt)+'</span>':d.cls==='soon'?'<span class="orange"><b>('+esc(d.txt)+')</b></span>':'')+(t.waSent?' <span class="muted">· reminder '+esc(t.waSent)+'</span>':'')+'</div></div>'+
    '<div class="acts"><button class="btn p s" onclick="taskAction('+t.id+')">▶ Do it</button>'+(t.trigger==='MANUAL'?'<button class="btn g s" onclick="manualDone('+t.id+')">✔ Done</button>':'')+
    '<button class="btn w s" onclick="remind('+t.id+')">📲 Remind</button></div></div>';
}
function findTask(id){ var all=(TASKS?TASKS.pending:[]); for(var i=0;i<all.length;i++) if(all[i].id===id) return all[i]; return null; }
function withTask(id,fn){ var t=findTask(id); if(t) return fn(t); api('getTasks',[],function(r){ TASKS=r; var x=findTask(id); if(x) fn(x); else toast('This task is already finished','ok'); },null,true); }
/** "▶ Do it": open the screen where this step's action is done. */
function taskAction(id){
  withTask(id,function(t){
    var e=t.enqNo||t.refNo, o=t.refNo;
    switch(t.trigger){
      case 'QUOTE': return openQuote(e);
      case 'FOLLOWUP': return openFollowUp(e);
      case 'CUST_WA': return custWa(e);
      case 'PM_WA': return t.flow==='ENQ'?openEnq(e):pmOrderWa(o);
      case 'STATUS_QS': case 'CLOSE': return openEnq(e);
      case 'PAYMENT': case 'BALANCE_ZERO': return openAccount(o);
      case 'STOCK_CHECKED': case 'PO_PLACED': case 'ETA_SET': case 'STOCK_REACHED': case 'DELIVERED':
        return go(t.flow==='REG'?'Regular':'Package',o);
      case 'CALLBACK': case 'CALL_TALK': return openEnq(e);
      case 'FU_OR_CALL': return openFollowUp(e);
      case 'CRM_FOLLOWUP': return openCrm(o);
      case 'CRM_WA': return crmWa(o);
      case 'MANUAL': return manualDone(id);
      default: return openRef(o,e);
    }
  });
}
function manualDone(id){
  if(needMe()) return;
  withTask(id,function(t){
    openSmall('<div class="mh"><h2>✔ '+esc(t.what)+'</h2><button class="x" onclick="closeSmall()">✕</button></div><p>'+esc(t.refNo)+' · '+esc(t.customer)+'</p>'+
      '<div class="f"><label>Remarks</label><textarea id="mdRem" maxlength="500"></textarea></div><div class="acts"><button class="btn l" onclick="closeSmall()">Cancel</button><button class="btn g" id="mdGo">Mark Done</button></div>');
    $('mdGo').onclick=function(){ api('markTaskDone',[id,$('mdRem').value,me()],function(){ closeSmall(); reload(); },this); };
  });
}
function remind(id){ if(needMe()) return; api('taskReminder',[id,me()],function(r){ var w=r.wa; if(openWa(w.phone,w.text)) toast('WhatsApp opened for '+w.who,'ok'); },null,true); }
function openRef(ref,enq){ if(/^ENQ/i.test(ref)) openEnq(ref); else openAccount(ref); }

// ═══════════════════════════════════════════════════════════════════
//  ENQUIRY LIST
// ═══════════════════════════════════════════════════════════════════
var EF=lsGet('ef')||{s:'',st:'',q:'',d:''};
function pgEnq(){
  $('app').innerHTML=head('Enquiry List')+'<div class="card"><div class="bar">'+
    '<select id="efS" onchange="efSet()"><option value="">All Status</option>'+opts(B.enqStatuses,EF.s)+'<option value="__open"'+(EF.s==='__open'?' selected':'')+'>Open (not closed)</option><option value="__cb"'+(EF.s==='__cb'?' selected':'')+'>☎ Missed call — call back</option>'+
    '<option value="__nz"'+(EF.s==='__nz'?' selected':'')+'>📞 Made from Nodzo calls</option></select>'+
    '<select id="efSt" onchange="efSet()"><option value="">All Staff</option>'+opts(staffNames(),EF.st)+'</select>'+
    '<input id="efD" type="date" value="'+esc(EF.d)+'" onchange="efSet()" title="Date — shows enquiries made OR called on this day">'+
    '<select id="efO" onchange="efSet()" title="Order of the list"><option value="">Latest call first</option><option value="enq"'+(EF.o==='enq'?' selected':'')+'>Enquiry date (newest first)</option></select>'+
    '<input id="efQ" placeholder="🔍 Name / phone / ENQ…" value="'+esc(EF.q)+'" style="flex:1;min-width:200px"></div>'+
    '<div id="enqLock"></div>'+
    '<div class="tw"><table><thead><tr><th>Enq No.</th><th>Date &amp; Time</th><th>Customer</th><th>Phone</th><th class="hide-m">Platform</th><th class="hide-m" style="min-width:105px">Staff</th>'+
    '<th style="min-width:200px">Items &amp; Stock</th><th>Quote</th><th>Follow Up</th><th>Cust WA</th><th>Status</th><th>Action</th></tr></thead><tbody id="enqBody"><tr><td colspan="12" class="muted">Loading…</td></tr></tbody></table></div>'+
    '<div id="enqMore"></div></div>';
  var t; $('efQ').oninput=function(){ clearTimeout(t); t=setTimeout(efSet,250); };
  if(!ENQ_PASS&&kept('enqT')) drawEnq();                 // instant: last TODAY list (the full list is never stored on the device)
  else if(ENQ_PASS&&ENQ_ALL) { DATA.enq=ENQ_ALL; drawEnq(); }
  loadEnq();
}
/**
 * ENQUIRY LIST PASSWORD: the list shows TODAY only (recorded today or called today).
 * 🔓 Show all + the password (Setup → Admin PIN) → the full list, kept ONLY in this window's memory
 * (never saved on the device); locks again with 🔒 Lock, a page reload, or 10 minutes not used.
 */
var ENQ_PASS='', ENQ_ALL=null, ENQ_INFO={hidden:0};
try{ localStorage.removeItem('mgx_d_enq'); }catch(e){}   // old versions kept the full list on the device → removed
function loadEnq(refresh){
  api('getEnquiries',[ENQ_PASS,!!refresh],function(r){
    if(r.relocked) { ENQ_PASS=''; ENQ_ALL=null; toast('🔒 Enquiry List locked again (password was changed)','info'); }
    ENQ_INFO={hidden:r.hidden||0,unlocked:!!r.unlocked};
    if(r.unlocked){ ENQ_ALL=r.rows; DATA.enq=r.rows; } else { ENQ_ALL=null; keep('enqT',r.rows); DATA.enq=r.rows; }
    if(PAGE==='enq') drawEnq();
  },null,true);
}
function enqUnlock(){
  if(needMe()) return;
  openSmall('<div class="mh"><h2>🔓 Show all enquiries</h2><button class="x" onclick="closeSmall()">✕</button></div>'+
    '<p class="muted small" style="margin-top:0">Older enquiries are protected. Enter the Enquiry List password.</p>'+
    '<div class="f"><label>Password</label><input id="enqPw" type="password" maxlength="20" autocomplete="new-password" data-lpignore="true"></div>'+
    '<div class="acts"><button class="btn l" onclick="closeSmall()">Cancel</button><button class="btn p" id="enqPwGo">🔓 Show all</button></div>');
  var go=function(){
    var pw=$('enqPw').value; if(!pw) return toast('Enter the password','err');
    api('getEnquiries',[pw,false],function(r){
      if(!r.unlocked) return toast('Wrong password','err');
      ENQ_PASS=pw; PIN_LAST=Date.now(); ENQ_ALL=r.rows; DATA.enq=r.rows; ENQ_INFO={hidden:0,unlocked:true};
      closeSmall(); toast('🔓 Showing all '+r.rows.length+' enquiries','ok'); drawEnq();
    },$('enqPwGo'),true);
    $('enqPw').value='';
  };
  $('enqPwGo').onclick=go; $('enqPw').onkeydown=function(e){ if(e.key==='Enter') go(); }; $('enqPw').focus();
}
function enqLock(){ ENQ_PASS=''; ENQ_ALL=null; DATA.enq=kept('enqT')||[]; ENQ_INFO={hidden:ENQ_INFO.hidden,unlocked:false}; drawEnq(); loadEnq(); toast('🔒 Showing today only','info'); }
// 10 minutes without a click / key → locked again
setInterval(function(){ if(ENQ_PASS&&Date.now()-PIN_LAST>10*60000){ enqLock(); } },30000);
function efSet(){ EF={s:$('efS').value,st:$('efSt').value,q:$('efQ').value.trim().toLowerCase(),d:$('efD').value,o:$('efO')?$('efO').value:''}; lsSet('ef',EF); SHOW=150; drawEnq(); }
function drawEnq(){
  if(!$('enqBody')) return;
  // 🔒 today only / 🔓 all — the bar above the list
  $('enqLock').innerHTML=ENQ_PASS
    ?'<div class="lockbar open">🔓 Showing <b>all enquiries</b> <span class="sp"></span><button class="btn l s" onclick="enqLock()">🔒 Lock (today only)</button></div>'
    :'<div class="lockbar">🔒 Showing <b>today\'s enquiries</b> only (recorded or called today)'+(ENQ_INFO.hidden?' · '+ENQ_INFO.hidden+' older enquiries hidden':'')+
     ' <span class="sp"></span><button class="btn p s" onclick="enqUnlock()">🔓 Show all enquiries</button></div>';
  var rows=(DATA.enq||[]).filter(function(e){
    if(EF.s==='__open'&&['Enquiry','Quotation Sent'].indexOf(e.status)<0) return false;
    if(EF.s==='__cb'&&!e.callTask) return false;
    if(EF.s==='__nz'&&!e.fromNodzo) return false;
    if(EF.s&&EF.s.charAt(0)!=='_'&&e.status!==EF.s) return false;
    if(EF.st&&e.staff!==EF.st) return false;
    if(EF.d){ var dd=ymdToDmy(EF.d); if(e.date!==dd&&!(e.calls&&(e.calls.days||[]).indexOf(dd)>=0)) return false; }
    if(EF.q&&(e.enqNo+' '+e.customer+' '+e.phone+' '+e.place+' '+(e.note||'')).toLowerCase().indexOf(EF.q)<0) return false;
    return true;
  });
  // order: latest call first (server order) or by enquiry date-time
  if(EF.o==='enq') rows=rows.slice().sort(function(a,b){ return ((b.atMs||0)-(a.atMs||0))||(a.enqNo<b.enqNo?1:-1); });
  else rows=rows.slice().sort(function(a,b){ return ((b.lastMs||0)-(a.lastMs||0))||(a.enqNo<b.enqNo?1:-1); });
  var part=rows.slice(0,SHOW);
  $('enqBody').innerHTML=part.length?part.map(enqRow).join(''):'<tr><td colspan="12" class="muted">No enquiries</td></tr>';
  $('enqMore').innerHTML=rows.length>SHOW?'<div class="c" style="margin-top:10px"><button class="btn l" onclick="SHOW+=300;drawEnq()">Show more ('+(rows.length-SHOW)+' more)</button></div>':'<div class="small muted" style="margin-top:6px">'+rows.length+' enquiries</div>';
}
function enqRow(e){
  var closed=['Ordered','Delivered','Lost Customer'].indexOf(e.status)>=0;
  var items=e.items.map(function(i){ return '<div><b>'+esc(i.product)+'</b> <span class="muted">x'+fmt(i.qty)+'</span> '+stockBadge(i.product,i.stock)+aiTag(i)+'</div>'; }).join('')+
    // 📝 note (not an enquiry / sale → no FMS) — click to write / change / remove
    (e.note?'<div class="enqnote" onclick="enqNote('+jsq(e.enqNo)+')" title="By '+esc(e.noteBy)+' · '+esc(e.noteAt)+' — click to change or remove">📝 '+esc(e.note)+' <span class="nofms-tag">no FMS</span></div>'
           :'<button class="btn l s notebtn" onclick="enqNote('+jsq(e.enqNo)+')" title="For calls / visits that are not an enquiry or sale — no FMS while the note is there">📝 Note</button>');
  var status=closed?'<span class="bd '+(e.status==='Lost Customer'?'bad':'ok')+'">'+(e.status==='Lost Customer'?'✖ Lost':'📦 '+esc(e.status))+'</span>'+(e.orders.length?'<div class="small">'+e.orders.map(esc).join(', ')+'</div>':''):
    '<select class="'+(NOFMS.indexOf(e.status)>=0?'nofms':'')+'" onchange="enqStatus('+jsq(e.enqNo)+',this)" title="'+(NOFMS.indexOf(e.status)>=0?'No FMS for this customer':'')+'">'+opts(['Enquiry','Quotation Sent','Lost Customer'].concat(NOFMS),e.status)+'</select>'+
    (NOFMS.indexOf(e.status)>=0?'<div class="small muted">no FMS</div>':'');
  return '<tr><td><a class="lnk" onclick="openEnq('+jsq(e.enqNo)+')">'+esc(e.enqNo)+'</a></td><td class="nowrap">'+esc(e.date)+(e.time?'<div class="small muted">🕒 '+esc(e.time)+'</div>':'')+'</td>'+
    '<td><b>'+esc(e.customer)+'</b>'+(e.priority?'<div class="prio-'+esc(e.priority)+'">'+esc(e.priority)+'</div>':'')+(e.fromNodzo?'<div class="small muted">📞 from Nodzo</div>':'')+'</td>'+
    '<td><span class="nowrap">'+esc(e.phone)+'</span>'+callBadge(e)+'</td>'+
    '<td class="hide-m">'+esc(e.platform)+'</td><td class="hide-m nowrap">'+esc(e.staff)+'</td><td>'+items+'</td>'+
    '<td>'+(e.quoteState==='sent'?'<button class="btn g s" onclick="openQuote('+jsq(e.enqNo)+')">✅ Quoted</button>':
             e.quoteNo?'<button class="btn o s" onclick="openQuote('+jsq(e.enqNo)+')" title="Saved, not marked Sent yet">📝 Saved draft</button>':
             '<button class="btn q s" onclick="openQuote('+jsq(e.enqNo)+')">📄 Quote</button>')+'</td>'+
    '<td><button class="btn o s" onclick="openFollowUp('+jsq(e.enqNo)+')">📅 Follow Up'+(e.followups.n?' ('+e.followups.n+')':'')+'</button></td>'+
    '<td><button class="btn w s" onclick="custWa('+jsq(e.enqNo)+')">💬 WA</button></td><td>'+status+'</td>'+
    '<td>'+(e.status==='Lost Customer'?'':'<button class="btn v s" onclick="orderPick('+jsq(e.enqNo)+')">📦 Order</button>')+'</td></tr>';
}
/** Purple "🤖 check" on items the app took from the Nodzo call summary (until staff clear the note in Edit). */
function aiTag(i){ return i.notes&&String(i.notes).indexOf('🤖')===0?' <span class="bd ai" title="'+esc(i.notes)+' — open the enquiry, Edit, check product & qty, then clear this note">🤖 check</span>':''; }
/** "📞 6 calls · 3 missed" under the phone, plus the call-back task if a missed call is waiting. */
function callBadge(e){
  var c=e.calls; if(!c) return '';
  var h='<div class="small" title="Incoming '+c.incoming+' · Outgoing '+c.outgoing+' · Missed '+c.missed+' · No answer '+c.noAnswer+' · last '+esc(c.last)+'">📞 <b>'+c.n+'</b> call'+(c.n>1?'s':'')+
        (c.missed?' · <span class="red">'+c.missed+' missed</span>':'')+'</div>'+
        (c.last?'<div class="small muted">last call: '+esc(c.last.slice(0,5))+' '+esc(c.lastTime||c.last.slice(11))+'</div>':'');   // "last call: 12-12 01:05 PM"
  if(e.callTask){ var d=dueInfo(e.callTask); h+='<div class="bd '+(d.cls==='late'?'bad':'wn')+'" style="cursor:pointer" onclick="openEnq('+jsq(e.enqNo)+')">☎ Call back · '+esc(e.callTask.who)+(d.cls==='late'?' · LATE':'')+'</div>'; }
  return h;
}
function enqById(no){ var l=DATA.enq||[]; for(var i=0;i<l.length;i++) if(l[i].enqNo===no) return l[i]; return null; }
/**
 * 📝 Note in Items & Stock: for calls / visits that are NOT an enquiry or sale (address, service question, personal…).
 * With a note → no Enquiry FMS and no Missed Call FMS for this enquiry. Empty the note → FMS starts again.
 */
function enqNote(no){
  if(needMe()) return;
  var e=((DATA.enq||[]).filter(function(x){ return x.enqNo===no; })[0])||{}, cur=e.note||'';
  var v=prompt((cur?'Change the note for ':'Note for ')+no+(e.customer?' ('+e.customer+')':'')+
    '\n\nUse this when the call / visit is NOT an enquiry or sale.\nWhile a note is here, FMS does not count this enquiry (open steps are closed).'+
    (cur?'\n\nEmpty the box and press OK to remove the note (FMS starts again).':''),cur);
  if(v===null) return;                                   // Cancel
  v=v.trim(); if(v.length>300) return toast('Note: maximum 300 characters','err');
  if(v===cur) return;
  api('setEnquiryNote',[no,v,me()],function(){ reload(); });
}
/** Not real customers: no Enquiry FMS and no Missed Call FMS while the enquiry has one of these. */
var NOFMS=['Window Shopper','Service Call','Internal Call'];
function enqStatus(no,sel){
  if(needMe()){ drawEnq(); return; }
  var v=sel.value, reason='';
  if(v==='Lost Customer'){ reason=prompt('Why was the customer lost?'); if(!reason){ drawEnq(); return; } }
  if(NOFMS.indexOf(v)>=0&&!confirm('Mark '+no+' as "'+v+'"?\n\nAll open FMS steps of this enquiry (Enquiry FMS + Missed Call FMS) will be closed, and no new steps will come for it.')){ drawEnq(); return; }
  api('setEnquiryStatus',[no,v,reason,me()],function(){ reload(); });
}
function custWa(no){
  if(needMe()) return;
  var go2=function(e){
    var msg='Dear '+e.customer+',\n\nThank you for visiting *'+(B.settings.company_name||'Megatronics')+', Hubli*!\n\nWe are working on your enquiry *'+e.enqNo+'* and will share the quotation shortly.\n\nFor any queries, feel free to call us.\n\nThank you,\n*'+(B.settings.company_name||'Megatronics')+', Hubli*';
    if(openWa(e.phone,msg)) api('logWa',[e.enqNo,'CUST_WA',waPhone(e.phone),me()],function(){ reload(); },null,true);
  };
  var e=enqById(no); if(e) return go2(e);
  api('getEnquiry',[no],function(r){ go2(r.enq); },null,true);
}
function orderPick(no){
  if(needMe()) return;
  var e=enqById(no), ex=e&&e.orders.length?'<div class="alert wn">'+esc(no)+' already has: '+e.orders.map(esc).join(', ')+'. A new order will be added.</div>':'';
  openSmall('<div class="mh"><h2>Move to Order List</h2><button class="x" onclick="closeSmall()">✕</button></div><p><b>'+esc(no)+'</b>'+(e?' — '+esc(e.customer):'')+'</p>'+ex+
    '<p class="small muted">Items come from the last quotation (or the enquiry). In Store is filled from IMS stock.</p>'+
    '<div class="acts"><button class="btn l" onclick="closeSmall()">Cancel</button><button class="btn p" id="opR">Regular Order</button><button class="btn v" id="opP">Package Order</button></div>');
  var mk=function(type,btn){ api('createOrder',[no,type,me()],function(r){ closeSmall(); closeModal(); reload(); pmOrderWa(r.orderNo); },btn); };
  $('opR').onclick=function(){ mk('Regular',this); }; $('opP').onclick=function(){ mk('Package',this); };
}
/** Send a new order to the Purchase Manager on WhatsApp. */
function pmOrderWa(orderNo){
  api('getOrder',[orderNo],function(r){
    var o=r.order, pm=B.settings.pm_whatsapp;
    var msg='*New '+o.type+' Order – '+o.orderNo+'*\n━━━━━━━━━━━━━━━━\n*Enq:* '+o.enqNo+'\n*Customer:* '+o.customer+'\n*Phone:* '+o.phone+'\n*Place:* '+o.place+'\n━━━━━━━━━━━━━━━━\n*Items:*\n'+
      o.items.map(function(i,k){ return (k+1)+'. '+i.product+' x '+i.qty+' (In store: '+i.inStore+', To order: '+i.toOrder+')'; }).join('\n')+'\n━━━━━━━━━━━━━━━━\n_'+(B.settings.company_name||'Megatronics')+'_';
    openSmall('<div class="mh"><h2>📦 Order '+esc(o.orderNo)+' created</h2><button class="x" onclick="closeSmall()">✕</button></div><pre class="wa">'+esc(msg)+'</pre>'+
      (pm?'':'<div class="alert wn">Add the Purchase Manager WhatsApp in Setup → Company & Lists.</div>')+
      '<div class="acts"><button class="btn l" onclick="closeSmall()">Skip</button>'+(pm?'<button class="btn w" id="pmGo">Send to Purchase Manager</button>':'')+'</div>');
    if(pm) $('pmGo').onclick=function(){ openWa(pm,msg); api('logWa',[o.orderNo,'PM_WA',waPhone(pm),me()],function(){ reload(); },null,true); closeSmall(); };
  },null,true);
}

// ═══════════════════════════════════════════════════════════════════
//  REGULAR / PACKAGE ORDERS — order to delivery (per item)
// ═══════════════════════════════════════════════════════════════════
var OQ='';
function pgOrders(type,find){
  OQ=find||'';
  $('app').innerHTML=head(type+' Orders — Order to Delivery','<label class="small"><input type="checkbox" id="oDel" onchange="loadOrders()"> show delivered</label>')+
    '<div class="card"><div class="bar"><input id="oQ" placeholder="🔍 Order / Enq / customer…" value="'+esc(OQ)+'" style="flex:1;min-width:200px"></div>'+
    '<div class="tw"><table><thead><tr><th>Ord / Enq</th><th>Customer</th><th>FMS — current step</th><th>Product</th><th>Qty</th><th>Quote ₹</th><th>In Store</th><th>To Order</th>'+
    '<th>Purchase Status</th><th>Stock ETA</th><th>Stock@Store</th><th>Delivery Date</th><th>Status</th></tr></thead><tbody id="oBody"><tr><td colspan="13" class="muted">Loading…</td></tr></tbody></table></div></div>';
  var t; $('oQ').oninput=function(){ clearTimeout(t); t=setTimeout(function(){ OQ=$('oQ').value.trim().toLowerCase(); drawOrders(); },250); };
  OQ=OQ.toLowerCase();
  loadOrders();
}
function loadOrders(){
  var type=PAGE, all=$('oDel')&&$('oDel').checked, k='ord_'+type+(all?'_all':'');
  if(kept(k)){ DATA.orders=DATA[k]; drawOrders(); }
  api('getOrders',[type,all],function(r){ keep(k,r.rows); if(PAGE!==type) return; DATA.orders=r.rows; drawOrders(); },null,true);
}
function drawOrders(){
  var rows=(DATA.orders||[]).filter(function(o){ return !OQ||(o.orderNo+' '+o.enqNo+' '+o.customer+' '+o.phone).toLowerCase().indexOf(OQ)>=0; });
  if(!rows.length){ $('oBody').innerHTML='<tr><td colspan="13" class="muted">No orders</td></tr>'; return; }
  var ps=B.purchaseStatuses, h='';
  rows.forEach(function(o){
    var n=Math.max(1,o.items.length), del=o.status==='Delivered', dis=del?' disabled':'';
    var allChecked=o.items.length&&o.items.every(function(i){ return i.checked; });
    o.items.forEach(function(i,k){
      var psCls=i.purchaseStatus==='To order'?'red':i.purchaseStatus==='Ordered'?'orange':'green';
      h+='<tr>';
      if(k===0) h+='<td rowspan="'+n+'"><a class="lnk" onclick="openAccount('+jsq(o.orderNo)+')">'+esc(o.orderNo)+'</a><br><a class="lnk" onclick="openEnq('+jsq(o.enqNo)+')">'+esc(o.enqNo)+'</a><br>'+
        '<button class="btn g s" style="margin-top:4px" onclick="editOrder('+jsq(o.orderNo)+')">✏ Edit Items</button>'+
        (del?'':'<br><button class="btn '+(allChecked?'l':'p')+' s" style="margin-top:4px" onclick="stockChecked('+jsq(o.orderNo)+')">'+(allChecked?'✔ Stock checked':'☐ Stock checked?')+'</button>')+'</td>'+
        '<td rowspan="'+n+'"><b>'+esc(o.customer)+'</b><div class="small muted">'+esc(o.phone)+'</div><div class="small muted">'+esc(o.place)+'</div></td>'+
        '<td rowspan="'+n+'">'+(del?'<span class="task none">Delivered '+esc(o.deliveredAt)+'</span>':taskChip(o.task,'All steps done'))+'</td>';
      h+='<td><b>'+esc(i.product)+'</b><br>'+stockBadge(i.product,i.stock)+'</td><td class="c">'+fmt(i.qty)+'</td><td class="green nowrap">'+(i.amount?rs(i.amount):'—')+'</td>'+
        '<td><input class="n" type="number" min="0" step="any" value="'+esc(i.inStore)+'"'+dis+' onchange="oiSet('+i.id+',\'inStore\',this.value)"></td>'+
        '<td class="c"><b class="'+(i.toOrder>0?'red':'green')+'">'+fmt(i.toOrder)+'</b></td>'+
        '<td><select class="'+psCls+'"'+dis+' onchange="oiSet('+i.id+',\'purchaseStatus\',this.value)">'+opts(ps,i.purchaseStatus)+'</select>'+(i.poNo?'<div class="small muted">🧾 '+esc(i.poNo)+'</div>':'')+'</td>'+
        '<td><input class="d" type="date" value="'+esc(dmyToYmd(i.eta))+'"'+dis+' onchange="oiSet('+i.id+',\'eta\',this.value)"></td>'+
        '<td><input style="width:90px" maxlength="100" value="'+esc(i.stockAtStore)+'"'+dis+' onchange="oiSet('+i.id+',\'stockAtStore\',this.value)"></td>';
      if(k===0) h+='<td rowspan="'+n+'"><input class="d" type="date" value="'+esc(dmyToYmd(o.deliveryDate))+'"'+dis+' onchange="oSet('+jsq(o.orderNo)+',\'deliveryDate\',this.value)"></td>'+
        '<td rowspan="'+n+'"><select'+dis+' onchange="oSet('+jsq(o.orderNo)+',\'status\',this.value,this)">'+opts(B.orderStatuses,o.status)+'</select></td>';
      h+='</tr>';
    });
    if(!o.items.length) h+='<tr><td>'+esc(o.orderNo)+'</td><td colspan="12" class="muted">No items — press Edit Items</td></tr>';
  });
  $('oBody').innerHTML=h;
}
function oiSet(id,field,v){ if(needMe()){ drawOrders(); return; } api('updateOrderItem',[id,field,v,me()],function(){ loadOrders(); refreshTaskCount(); },null,true); }
function oSet(no,field,v,sel){
  if(needMe()){ drawOrders(); return; }
  if(field==='status'&&v==='Delivered'&&!confirm('Mark '+no+' as Delivered? This can not be undone.')){ drawOrders(); return; }
  api('updateOrder',[no,field,v,me()],function(r){ toast(r.message,'ok'); loadOrders(); refreshTaskCount(); },null,true);
}
function stockChecked(no){ if(needMe()) return; if(!confirm('Confirm: In Store / To Order of every item in '+no+' is checked?')) return; api('markStockChecked',[no,me()],function(){ loadOrders(); refreshTaskCount(); }); }

// ═══════════════════════════════════════════════════════════════════
//  ACCOUNTS
// ═══════════════════════════════════════════════════════════════════
var AQ='';
function pgAcc(){
  $('app').innerHTML=head('Accounts')+'<div id="accSum"></div><div class="card"><div class="bar"><input id="aQ" placeholder="🔍 Search customer / Enq / Order…" value="'+esc(AQ)+'" style="flex:1">'+
    '<select id="aF" onchange="drawAcc()"><option value="active">Active orders</option><option value="due" title="Active orders with a balance + orders delivered after the app started">Balance due</option><option value="all">All orders</option></select></div><div id="accList" class="muted">Loading…</div></div>';
  var t; $('aQ').oninput=function(){ clearTimeout(t); t=setTimeout(function(){ AQ=$('aQ').value.trim().toLowerCase(); drawAcc(); },250); };
  if(kept('acc')) drawAcc();
  api('getAccounts',[],function(r){ keep('acc',r.rows); if(PAGE==='acc') drawAcc(); },null,true);
}
function drawAcc(){
  var all=DATA.acc||[], f=$('aF')?$('aF').value:'active';
  var act=all.filter(function(a){ return a.status!=='Delivered'; });
  var sum=function(l,k){ return l.reduce(function(t,a){ return t+a[k]; },0); };
  $('accSum').innerHTML='<div class="card" style="background:var(--pr);color:#fff;display:flex;gap:20px;flex-wrap:wrap"><span>Accounts — Active Orders</span><span>Billed: <b>'+rs(sum(act,'total'))+'</b></span>'+
    '<span>Received: <b>'+rs(sum(act,'paid'))+'</b></span><span style="color:#fecaca">Balance: <b>'+rs(sum(act,'balance'))+'</b></span><span style="opacity:.8">All orders balance: <b>'+rs(sum(all,'balance'))+'</b></span></div>';
  var rows=all.filter(function(a){
    if(a.oldDone) return false;                                   // old-sheet orders delivered before the app started: not shown in Accounts (kept in the database)
    if(f==='active'&&a.status==='Delivered') return false;
    if(f==='due'&&a.balance<=0) return false;   // Balance due: active orders + orders from the app's start that are delivered with money still due
    return !AQ||(a.customer+' '+a.orderNo+' '+a.enqNo+' '+a.phone+' '+a.status).toLowerCase().indexOf(AQ)>=0; });
  $('accList').className=''; $('accList').innerHTML='<div class="tw"><table><tr><th>Customer</th><th>Order / Enq</th><th>Status</th><th>FMS — current step</th><th class="r">Billed</th><th class="r">Received</th><th class="r">Balance</th></tr>'+
    (rows.map(function(a){ return '<tr style="cursor:pointer" onclick="openAccount('+jsq(a.orderNo)+')"><td><b>'+esc(a.customer)+'</b><div class="small muted">'+esc(a.phone)+'</div></td><td>'+esc(a.orderNo)+' · '+esc(a.enqNo)+'</td>'+
      '<td><span class="bd '+(a.status==='Delivered'?'ok':'wn')+'">'+esc(a.status==='Delivered'?'Delivered':'Active')+'</span></td><td>'+(a.status==='Delivered'&&!a.task?'':taskChip(a.task,'—'))+'</td>'+
      '<td class="r">'+rs(a.total)+'</td><td class="r green">'+rs(a.paid)+'</td><td class="r">'+(a.balance>0?'<b class="red">'+rs(a.balance)+'</b>':'<b class="green">✔ Paid</b>')+'</td></tr>'; }).join('')||'<tr><td colspan="7" class="muted">No orders</td></tr>')+'</table></div>';
}

// ═══════════════════════════════════════════════════════════════════
//  SALES DATA (delivered orders)
// ═══════════════════════════════════════════════════════════════════
function pgSales(){
  $('app').innerHTML=head('Sales Data — Delivered Orders')+'<div class="card"><div class="bar"><input id="sQ" placeholder="🔍 Search…" style="flex:1"></div><div id="sList" class="muted">Loading…</div></div>';
  var t; $('sQ').oninput=function(){ clearTimeout(t); t=setTimeout(drawSales,250); };
  if(kept('sales')) drawSales();
  api('getSales',[],function(r){ keep('sales',r.rows); if(PAGE==='sales') drawSales(); },null,true);
}
function drawSales(){
  var q=($('sQ').value||'').trim().toLowerCase();
  var rows=(DATA.sales||[]).filter(function(s){ return !q||(s.customer+' '+s.phone+' '+s.orderNo+' '+s.enqNo).toLowerCase().indexOf(q)>=0; });
  $('sList').className=''; $('sList').innerHTML='<div class="tw"><table><tr><th>Enq No.</th><th>Order</th><th>Date</th><th>Customer</th><th>Phone</th><th>Products</th><th class="r">Total (₹)</th><th class="r">Collected (₹)</th><th class="r">Balance (₹)</th><th>Rating</th><th>FMS</th><th>Follow Up</th><th>CRM WA</th></tr>'+
    (rows.map(function(s){ return '<tr><td><a class="lnk" onclick="openEnq('+jsq(s.enqNo)+')">'+esc(s.enqNo)+'</a></td><td><a class="lnk" onclick="openAccount('+jsq(s.orderNo)+')">'+esc(s.orderNo)+'</a></td><td class="nowrap">'+esc(s.date)+'</td>'+
      '<td><b>'+esc(s.customer)+'</b></td><td>'+esc(s.phone)+'</td><td class="small">'+s.items.map(function(i){ return esc(i.product)+' x'+fmt(i.qty); }).join('<br>')+'</td>'+
      '<td class="r"><b>'+rs(s.total)+'</b></td><td class="r green">'+rs(s.paid)+'</td><td class="r '+(s.balance>0?'red':'green')+'"><b>'+rs(s.balance)+'</b></td>'+
      '<td>'+(s.crm.rating?'⭐'.repeat(s.crm.rating):'—')+'</td><td>'+(s.task?taskChip(s.task):'<span class="task none">'+(s.crm.n?'Follow-up done':'—')+'</span>')+'</td>'+
      '<td><button class="btn o s" onclick="openCrm('+jsq(s.orderNo)+')">📅 Follow Up'+(s.crm.n?' ('+s.crm.n+')':'')+'</button></td><td><button class="btn w s" onclick="crmWa('+jsq(s.orderNo)+')">💬 CRM WA</button></td></tr>'; }).join('')||
      '<tr><td colspan="13" class="muted">No delivered orders yet</td></tr>')+'</table></div>';
}
function saleById(no){ var l=DATA.sales||[]; for(var i=0;i<l.length;i++) if(l[i].orderNo===no) return l[i]; return null; }
function crmWa(no){
  if(needMe()) return;
  var send=function(s){
    var msg='Dear '+s.customer+',\n\nThank you for purchasing from *'+(B.settings.company_name||'Megatronics')+', Hubli*! 🙏\n\nWe hope you are happy with your '+(s.items.map(function(i){ return i.product; }).join(', ')||'products')+'.\n\nPlease share your feedback — it helps us serve you better. For any service need, just reply here or call us.\n\nThank you,\n*'+(B.settings.company_name||'Megatronics')+', Hubli*';
    if(openWa(s.phone,msg)) api('logWa',[s.orderNo,'CRM_WA',waPhone(s.phone),me()],function(){ if(PAGE==='sales'||PAGE==='tasks') reload(); },null,true);
  };
  var s=saleById(no); if(s) return send(s);
  api('getSales',[],function(r){ DATA.sales=r.rows; var x=saleById(no); if(x) send(x); else toast('Order is not delivered yet','err'); },null,true);
}

/**
 * SPEED: lists refresh themselves every minute (new Nodzo calls, other people's saves)
 * — only when this tab is visible, no window is open and nobody is typing.
 */
setInterval(function(){
  if(!B||document.hidden||$('mbg').classList.contains('open')||$('mbg2').classList.contains('open')) return;
  if(editingRow()) return;
  if(PAGE==='enq') loadEnq(true);
  else if(PAGE==='tasks') api('getTasks',[],function(r){ TASKS=r; lsSet('d_tasks',r); if(PAGE==='tasks') drawTasks(); countTasks(); },null,true);
  else refreshTaskCount();
},60000);

/**
 * INSTANT UPDATE: every 3 seconds ask the server one tiny question — "has anything
 * changed?" (a new Nodzo call, someone else's save). Only if yes, the open list is
 * re-loaded quietly. Same rules as above: visible tab, no window open, nobody typing.
 */
var LAST_VER=null, VER_BUSY=false;
function verTick(){
  if(!B||document.hidden||VER_BUSY) return;
  VER_BUSY=true;
  quietCheck(function(r){
    VER_BUSY=false;
    var changed=LAST_VER!==null&&r.v!==LAST_VER; LAST_VER=r.v;
    if(!changed||$('mbg').classList.contains('open')||$('mbg2').classList.contains('open')) return;
    if(editingRow()) { LAST_VER=null; return; }   // someone is changing a row → try again next time
    if(PAGE==='enq') loadEnq(true);
    else if(PAGE==='tasks') api('getTasks',[],function(x){ TASKS=x; lsSet('d_tasks',x); if(PAGE==='tasks') drawTasks(); countTasks(); },null,true);
    else refreshTaskCount();
  });
}
setInterval(verTick,3000);                          // the check itself is tiny: one number from server memory, no database
document.addEventListener('visibilitychange',function(){ if(!document.hidden) verTick(); });   // back on this tab → check at once
/**
 * true only while someone is using a box INSIDE a table row (e.g. the Status dropdown of an enquiry):
 * redrawing then would lose their change. The "I am" name, filters and search do NOT pause updates.
 */
function editingRow(){ var a=document.activeElement; return !!(a&&/INPUT|TEXTAREA|SELECT/.test(a.tagName)&&a.closest&&a.closest('tbody')); }
/** The 3-second check: completely silent (no pop-ups if the internet blinks), gives up after 8 s (a slow check never stacks: VER_BUSY). */
function quietCheck(onOk){
  var ctrl=('AbortController' in window)?new AbortController():null, stop=setTimeout(function(){ if(ctrl) ctrl.abort(); },8000);
  fetch('/api/listVersion',{method:'POST',credentials:'same-origin',headers:{'Content-Type':'application/json','X-FMS':'1'},body:'{"args":[]}',signal:ctrl?ctrl.signal:undefined})
    .then(function(r){ return r.json(); })
    .then(function(r){ clearTimeout(stop); if(r&&r.success) onOk(r); else VER_BUSY=false; })
    .catch(function(){ clearTimeout(stop); VER_BUSY=false; });
}

// start once every screen file is loaded
document.addEventListener('DOMContentLoaded',boot);
