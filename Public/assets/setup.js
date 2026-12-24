/* ═══════════════════════════════════════════════════════════════════
   MEGATRONICS — screens (part 3: Setup — needs the Admin PIN)
   ═══════════════════════════════════════════════════════════════════ */
var STAB=lsGet('stab')||'steps', SFLOW='ENQ', ED=null;

function pgSetup(){
  if(!B.pinSet) return setupPinFirst();
  if(!PIN){
    $('app').innerHTML=head('Setup')+'<div class="card" style="max-width:420px"><div class="f"><label>Admin PIN</label><input id="pinIn" type="password" autocomplete="new-password" data-lpignore="true" inputmode="numeric" maxlength="8"></div>'+
      '<div class="acts"><button class="btn p" id="pinGo">Unlock Setup</button></div></div>';
    var go2=function(){ var p=$('pinIn').value; if(!/^\d{4,8}$/.test(p)) return toast('Type the Admin PIN (4–8 digits)','err');
      $('pinIn').value='';                                                   // never left in the box
      api('checkPinOnly',[p],function(){ PIN=p; PIN_LAST=Date.now(); pgSetup(); },$('pinGo')); };
    $('pinGo').onclick=go2; $('pinIn').onkeydown=function(e){ if(e.key==='Enter') go2(); }; $('pinIn').value=''; $('pinIn').focus();
    return;
  }
  var tabs=[['steps','✅ FMS Steps'],['staff','👥 Staff'],['company','🏢 Company & Lists'],['hours','⏰ Hours, Holidays & Numbers'],['tpl','📋 Quote Templates'],['ims','📦 IMS Stock & Products'],['nodzo','📞 Nodzo Calls'],['imp','📥 Import old data'],['pin','🔑 Admin PIN & Passwords']];
  $('app').innerHTML=head('Setup','<button class="btn l s" onclick="PIN=\'\';pgSetup()">🔒 Lock</button>')+
    '<div class="tabs">'+tabs.map(function(t){ return '<button class="'+(STAB===t[0]?'on':'')+'" onclick="STAB=\''+t[0]+'\';lsSet(\'stab\',STAB);pgSetup()">'+t[1]+'</button>'; }).join('')+'</div><div id="sBody" class="card"></div>';
  ({steps:setSteps,staff:setStaff,company:setCompany,hours:setHours,tpl:setTpl,ims:setIms,nodzo:setNodzo,imp:setImport,pin:setPin}[STAB]||setSteps)();
}
/** Reload start-up data after a Setup save. */
function rebootSetup(){ api('getBoot',[],function(r){ B=r; lsSet('boot',r); fillMe(); pgSetup(); },null,true); }
function setupPinFirst(){
  $('app').innerHTML=head('Setup')+'<div class="card" style="max-width:460px"><div class="alert info">First time: create the Admin PIN. Only the owner should know it — every Setup change needs it.</div>'+
    '<div class="f"><label>New PIN (4–8 digits)</label><input id="np1" type="password" autocomplete="new-password" data-lpignore="true" inputmode="numeric" maxlength="8"></div><div class="f" style="margin-top:8px"><label>Repeat PIN</label><input id="np2" type="password" autocomplete="new-password" data-lpignore="true" inputmode="numeric" maxlength="8"></div>'+
    '<div class="acts"><button class="btn p" id="npGo">Create PIN</button></div></div>';
  $('npGo').onclick=function(){
    var a=$('np1').value, b=$('np2').value;
    if(!/^\d{4,8}$/.test(a)) return toast('PIN must be 4 to 8 digits','err'); if(a!==b) return toast('The two PINs are different','err');
    api('setAdminPin',['',a,me()||'Admin'],function(){ PIN=a; B.pinSet=true; rebootSetup(); },this);
  };
}
function setPin(){
  $('sBody').innerHTML='<div style="max-width:420px"><div class="f"><label>Current PIN</label><input id="op" type="password" autocomplete="new-password" data-lpignore="true" maxlength="8"></div><div class="f" style="margin-top:8px"><label>New PIN (4–8 digits)</label><input id="np" type="password" autocomplete="new-password" data-lpignore="true" maxlength="8"></div>'+
    '<div class="acts"><button class="btn p" id="cpGo">Change PIN</button></div></div>';
  $('cpGo').onclick=function(){ var n=$('np').value; if(!/^\d{4,8}$/.test(n)) return toast('PIN must be 4 to 8 digits','err');
    api('setAdminPin',[$('op').value,n,me()||'Admin'],function(){ PIN=n; },this); };
  // 🔒 Enquiry List password (to see enquiries older than today) — default 8863
  $('sBody').insertAdjacentHTML('beforeend','<div style="max-width:420px;margin-top:26px;border-top:1px solid #e5e7eb;padding-top:14px">'+
    '<h3 style="margin:0 0 4px">🔒 Enquiry List password</h3><p class="muted small" style="margin:0 0 8px">The Enquiry List shows only today\'s enquiries. This password shows all of them. (First password: 8863)</p>'+
    '<div class="f"><label>New password (4–20 characters, no spaces)</label><input id="ep1" type="password" maxlength="20" autocomplete="new-password" data-lpignore="true"></div>'+
    '<div class="f" style="margin-top:8px"><label>Type it again</label><input id="ep2" type="password" maxlength="20" autocomplete="new-password" data-lpignore="true"></div>'+
    '<div class="acts"><button class="btn p" id="epGo">Change Enquiry List password</button></div></div>');
  $('epGo').onclick=function(){
    var a=$('ep1').value, b=$('ep2').value;
    if(!/^\S{4,20}$/.test(a)) return toast('Password must be 4 to 20 characters, no spaces','err');
    if(a!==b) return toast('The two passwords are not the same','err');
    api('setEnqPassword',[PIN,a,me()||'Admin'],function(){ $('ep1').value=''; $('ep2').value=''; },this);
  };
}

// ── FMS steps: WHO / WHAT / WHEN / HOW / Done when ────────────────────
function setSteps(){
  ED={flow:SFLOW,steps:JSON.parse(JSON.stringify(B.steps[SFLOW]||[]))};
  drawSteps();
}
function drawSteps(){
  var f=ED.flow, trig=B.triggers[f], staff=staffNames();
  var flowBtns=Object.keys(B.flows).map(function(k){ return '<button class="pill'+(k===f?' on':'')+'" onclick="SFLOW=\''+k+'\';setSteps()">'+esc(B.flows[k].name)+' ('+(B.steps[k]||[]).length+')</button>'; }).join(' ');
  var missing=ED.steps.filter(function(s){ return staff.indexOf(s.who)<0; }).length;
  $('sBody').innerHTML='<div class="bar">'+flowBtns+'</div>'+
    '<div class="alert info"><b>'+esc(B.flows[f].name)+'</b> starts '+esc(B.flows[f].starts)+'. For every step set <b>WHAT</b> (task), <b>WHO</b> (one person), <b>WHEN</b> (working hours / days after the previous step — Sundays, holidays and non-working hours are skipped), <b>HOW</b> (method) and <b>Done when</b> (the action in the app that finishes the step). Max 20 steps.</div>'+
    (missing?'<div class="alert bad">'+missing+' step(s) have a WHO that is not in the active staff list — choose a person.</div>':'')+
    '<div class="tw"><table><thead><tr><th>#</th><th>WHAT (task)</th><th>WHO</th><th>WHEN</th><th>HOW (method)</th><th>Done when</th><th></th></tr></thead><tbody>'+
    ED.steps.map(function(s,i){
      return '<tr><td><b>'+(i+1)+'</b></td><td><input data-i="'+i+'" data-k="what" maxlength="120" value="'+esc(s.what)+'" style="width:100%;min-width:170px"></td>'+
        '<td><select data-i="'+i+'" data-k="who"'+(staff.indexOf(s.who)<0?' style="border:2px solid var(--bad)"':'')+'>'+opts(staff,s.who,'— person —')+'</select></td>'+
        '<td class="nowrap"><input data-i="'+i+'" data-k="when" type="number" min="0" step="any" value="'+esc(s.when)+'" style="width:65px"> <select data-i="'+i+'" data-k="unit">'+opts(['Hours','Days'],s.unit)+'</select></td>'+
        '<td><textarea data-i="'+i+'" data-k="how" maxlength="1000" style="min-width:200px;min-height:42px">'+esc(s.how)+'</textarea></td>'+
        '<td><select data-i="'+i+'" data-k="trigger" style="max-width:260px">'+trig.map(function(t){ return '<option value="'+t.key+'"'+(t.key===s.trigger?' selected':'')+'>'+esc(t.label)+'</option>'; }).join('')+'</select></td>'+
        '<td class="nowrap"><button class="btn l s" onclick="stepMove('+i+',-1)">↑</button><button class="btn l s" onclick="stepMove('+i+',1)">↓</button><button class="btn r s" onclick="stepDel('+i+')">✕</button></td></tr>';
    }).join('')+(ED.steps.length?'':'<tr><td colspan="7" class="muted">No steps — this FMS is off. Add a step.</td></tr>')+'</tbody></table></div>'+
    '<div class="acts" style="justify-content:space-between"><button class="btn l" onclick="stepAdd()">+ Add step</button><span><button class="btn l" onclick="setSteps()">Undo changes</button> <button class="btn p" id="stSave">💾 Save '+esc(B.flows[f].name)+'</button></span></div>'+
    '<p class="small muted">Open records keep their finished steps; their current step takes the new WHO / WHEN / HOW at once. Old versions are kept in the history.</p>';
  $('sBody').querySelectorAll('[data-k]').forEach(function(el){ el.onchange=el.oninput=function(){ var s=ED.steps[+el.getAttribute('data-i')], k=el.getAttribute('data-k'); s[k]=k==='when'?el.value:el.value; }; });
  $('stSave').onclick=function(){ api('saveSteps',[PIN,ED.flow,ED.steps,me()||'Admin'],function(){ rebootSetup(); },this); };
}
function stepAdd(){ if(ED.steps.length>=20) return toast('Maximum 20 steps','err'); ED.steps.push({what:'',who:'',when:1,unit:'Hours',how:'',trigger:B.triggers[ED.flow][0].key}); drawSteps(); }
function stepDel(i){ if(!confirm('Remove step '+(i+1)+'? (Records already past it keep their history.)')) return; ED.steps.splice(i,1); drawSteps(); }
function stepMove(i,d){ var j=i+d; if(j<0||j>=ED.steps.length) return; var t=ED.steps[i]; ED.steps[i]=ED.steps[j]; ED.steps[j]=t; drawSteps(); }

// ── Staff ─────────────────────────────────────────────────────────────
function setStaff(){
  // password is never sent back from the server — only "has a password" (the box stays empty = keep it)
  var rows=(B.staff||[]).map(function(s){ return {name:s.name,orig:s.name,phone:s.phone,active:s.active,username:s.username||'',hasPassword:!!s.hasPassword,password:''}; });
  var draw=function(){
    $('sBody').innerHTML='<div class="alert info">Everyone who uses the app or does an FMS step. The WhatsApp number is used for task messages. People are never deleted — untick “Active” for someone who left (they can not sign in any more). <b>To rename someone</b> (e.g. Subiya → Office Subiya) just change the name and Save — all their enquiries, orders, tasks and FMS steps move to the new name.'+
      '<br><b>Sign-in:</b> give each person a <b>User name</b> (letters / numbers, no spaces) and a <b>Password</b> (6+ characters). Leave Password empty to keep the current one. A new password signs that person out on every device.</div>'+
      '<div class="tw"><table><tr><th>#</th><th>Name</th><th>WhatsApp (10 digits)</th><th>User name</th><th>Password</th><th>Active</th></tr>'+
      rows.map(function(s,i){ return '<tr><td>'+(i+1)+'</td><td><input data-i="'+i+'" data-k="name" maxlength="60" value="'+esc(s.name)+'"></td><td><input data-i="'+i+'" data-k="phone" maxlength="15" inputmode="tel" value="'+esc(s.phone)+'"></td>'+
        '<td><input data-i="'+i+'" data-k="username" maxlength="30" value="'+esc(s.username)+'" placeholder="e.g. santosh" autocomplete="off" autocapitalize="none" spellcheck="false" style="width:130px"></td>'+
        '<td><input data-i="'+i+'" data-k="password" type="password" maxlength="64" value="" placeholder="'+(s.hasPassword?'•••••• (type to change)':'new password')+'" autocomplete="new-password" data-lpignore="true" style="width:190px">'+
        (s.hasPassword?'<div class="small green">✔ password set</div>':(s.username?'<div class="small red">no password yet</div>':''))+'</td>'+
        '<td><input type="checkbox" data-i="'+i+'" data-k="active"'+(s.active?' checked':'')+'></td></tr>'; }).join('')+'</table></div>'+
      '<div class="acts" style="justify-content:space-between"><button class="btn l" id="sfAdd">+ Add person</button><button class="btn p" id="sfSave">💾 Save Staff</button></div>';
    $('sBody').querySelectorAll('[data-k]').forEach(function(el){ el.onchange=el.oninput=function(){ var r=rows[+el.getAttribute('data-i')], k=el.getAttribute('data-k'); r[k]=k==='active'?el.checked:(k==='username'?el.value.trim().toLowerCase():el.value); }; });
    $('sfAdd').onclick=function(){ rows.push({name:'',phone:'',active:true,username:'',password:''}); draw(); };
    $('sfSave').onclick=function(){
      var list=rows.filter(function(r){ return String(r.name).trim(); }), bad='';
      list.forEach(function(r){
        if(r.username&&!/^[a-z0-9._-]{3,30}$/.test(r.username)) bad=r.name+': user name must be 3–30 letters / numbers (no spaces)';
        else if(r.password&&r.password.length<6) bad=r.name+': password must be at least 6 characters';
        else if(r.password&&!r.username) bad=r.name+': enter a user name for this password';
      });
      if(bad) return toast(bad,'err');
      api('saveStaff',[PIN,list.map(function(r){ return {name:r.name,orig:r.orig,phone:r.phone,active:r.active,username:r.username,password:r.password}; }),me()||'Admin'],function(){ rebootSetup(); },this);
    };
  };
  draw();
}

// ── Company details, dropdown lists, WhatsApp numbers ─────────────────
function setCompany(){
  var s=B.settings, f=function(k,l,ta,ph){ return '<div class="f'+(ta?' full':'')+'"><label>'+l+'</label>'+(ta?'<textarea id="c_'+k+'" rows="4">'+esc(s[k])+'</textarea>':'<input id="c_'+k+'" value="'+esc(s[k])+'" placeholder="'+esc(ph||'')+'">')+'</div>'; };
  $('sBody').innerHTML='<div class="sec" style="margin-top:0">Company (shown on quotation &amp; bills)</div><div class="fg">'+f('company_name','Company name')+f('company_gstin','GSTIN')+f('company_mobile','Mobile')+f('company_address','Address',false)+
    f('bank_details','Bank details (one per line)',true)+f('quote_terms','Quotation terms (one per line)',true)+'</div>'+
    '<div class="sec">WhatsApp numbers</div><div class="fg">'+f('pm_whatsapp','Purchase Manager WhatsApp','', '10 digits')+f('owner_whatsapp','Owner WhatsApp (Daily Report)','','10 digits')+
    '<div class="f"><label>After each step, ask to send WhatsApp to the next person?</label><select id="c_ask_wa_next">'+opts(['Yes','No'],s.ask_wa_next)+'</select></div></div>'+
    '<div class="sec">Dropdown lists (comma separated)</div><div class="fg">'+f('platforms','Sales Platform')+f('priorities','Lead Priority')+f('payment_modes','Payment Mode')+'</div>'+
    '<div class="acts"><button class="btn p" id="coSave">💾 Save</button></div>';
  $('coSave').onclick=function(){
    var keys=['company_name','company_gstin','company_mobile','company_address','bank_details','quote_terms','pm_whatsapp','owner_whatsapp','ask_wa_next','platforms','priorities','payment_modes'], v={};
    keys.forEach(function(k){ v[k]=$('c_'+k).value; });
    api('saveSettings',[PIN,v,me()||'Admin'],function(){ rebootSetup(); },this);
  };
}

// ── Working hours, holidays, starting numbers ─────────────────────────
function setHours(){
  var s=B.settings, off=String(s.weekly_off||'').split(','), hol=(B.holidays||[]).map(function(h){ return {date:dmyToYmd(h.date),desc:h.desc}; });
  var days=['Mon','Tue','Wed','Thu','Fri','Sat','Sun'];
  var t=function(k,l){ return '<div class="f"><label>'+l+'</label><input id="h_'+k+'" type="time" value="'+esc(s[k])+'"></div>'; };
  var n=function(k,l){ return '<div class="f"><label>'+l+'</label><input id="h_'+k+'" type="number" min="1" placeholder="now '+esc(s[k])+'"></div>'; };
  var drawHol=function(){
    $('holT').innerHTML=hol.map(function(h,i){ return '<tr><td><input type="date" data-i="'+i+'" data-k="date" value="'+esc(h.date)+'"></td><td><input data-i="'+i+'" data-k="desc" maxlength="100" value="'+esc(h.desc)+'"></td>'+
      '<td><button class="btn r s" onclick="this.closest(\'tr\').remove()" data-del="'+i+'">✕</button></td></tr>'; }).join('')||'<tr><td colspan="3" class="muted">No holidays</td></tr>';
    $('holT').querySelectorAll('[data-k]').forEach(function(el){ el.onchange=function(){ hol[+el.getAttribute('data-i')][el.getAttribute('data-k')]=el.value; }; });
    $('holT').querySelectorAll('[data-del]').forEach(function(b){ b.onclick=function(){ hol.splice(+b.getAttribute('data-del'),1); drawHol(); }; });
  };
  $('sBody').innerHTML='<div class="sec" style="margin-top:0">Working hours (deadlines count only these)</div><div class="fg">'+t('work_start','Work starts')+t('work_end','Work ends')+t('lunch_start','Lunch from')+t('lunch_end','Lunch to')+'</div>'+
    '<div class="f" style="margin-top:8px"><label>Weekly off</label><div>'+days.map(function(d){ return '<label style="margin-right:10px"><input type="checkbox" class="woff" value="'+d+'"'+(off.indexOf(d)>=0?' checked':'')+'> '+d+'</label>'; }).join('')+'</div></div>'+
    '<div class="f" style="margin-top:8px;max-width:420px"><label>FMS from date (entries recorded before this date get no FMS steps)</label><input id="h_fms_from" type="date" value="'+esc(dmyToYmd(s.fms_from||''))+'"></div>'+
    '<div class="small muted">Changing it to a later date closes the open FMS steps of older entries (marked Closed, never deleted). Closed steps are not opened again if you move it back.</div>'+
    '<div class="acts"><button class="btn p" id="hSave">💾 Save hours</button></div>'+
    '<div class="sec">Holidays (skipped in deadlines)</div><div class="tw"><table><tr><th>Date</th><th>Description</th><th></th></tr><tbody id="holT"></tbody></table></div>'+
    '<div class="acts" style="justify-content:space-between"><button class="btn l" id="holAdd">+ Add holiday</button><button class="btn p" id="holSave">💾 Save holidays</button></div>'+
    '<div class="sec">Starting numbers (to continue from your old app)</div><div class="alert info">Leave empty to keep. Example: last enquiry was ENQ2235 → type 2236.</div><div class="fg">'+
    n('next_ENQ','Next Enquiry no. (ENQ…)')+n('next_REG','Next Regular order (REG-…)')+n('next_PKG','Next Package order (PKG-…)')+n('next_QT','Next Quotation (QT…)')+n('next_PO','Next Purchase Order (PO…)')+'</div>'+
    '<div class="acts"><button class="btn p" id="nSave">💾 Save numbers</button></div>';
  drawHol();
  $('holAdd').onclick=function(){ hol.push({date:todayYmd(),desc:''}); drawHol(); };
  $('hSave').onclick=function(){
    var v={work_start:$('h_work_start').value,work_end:$('h_work_end').value,lunch_start:$('h_lunch_start').value,lunch_end:$('h_lunch_end').value,weekly_off:[],fms_from:$('h_fms_from').value?ymdToDmy($('h_fms_from').value):''};
    if(v.fms_from!==(B.settings.fms_from||'')&&!confirm('FMS from '+(v.fms_from||'(no date)')+'?\n\nOpen FMS steps of enquiries / orders recorded before this date will be closed.')) return;
    document.querySelectorAll('.woff').forEach(function(c){ if(c.checked) v.weekly_off.push(c.value); });
    api('saveSettings',[PIN,v,me()||'Admin'],function(){ rebootSetup(); },this);
  };
  $('holSave').onclick=function(){ api('saveHolidays',[PIN,hol.filter(function(h){ return h.date; }).map(function(h){ return {date:ymdToDmy(h.date),desc:h.desc}; }),me()||'Admin'],function(){ rebootSetup(); },this); };
  $('nSave').onclick=function(){ var v={}; ['ENQ','REG','PKG','QT','PO'].forEach(function(k){ var x=$('h_next_'+k).value; if(x) v['next_'+k]=x; });
    if(!Object.keys(v).length) return toast('Type at least one number','err'); api('saveSettings',[PIN,v,me()||'Admin'],function(){ rebootSetup(); },this); };
}

// ── Quotation templates: from a Google Sheet (like IMS) and/or typed here ──
function setTpl(){
  var st=B.settings, sheetT=(B.templates||[]).filter(function(t){ return t.source==='sheet'; });
  var list=(B.templates||[]).filter(function(t){ return t.source!=='sheet'; }).map(function(t){ return {id:t.id,name:t.name,text:t.items.map(function(i){ return i.product+' | '+i.qty+' | '+i.rate+' | '+(i.gst==null?18:i.gst); }).join('\n')}; });
  var col=function(id,label,v){ return '<div class="f"><label>'+label+'</label><input id="'+id+'" maxlength="2" value="'+esc(v)+'"></div>'; };
  var draw=function(){
    $('sBody').innerHTML='<div class="sec" style="margin-top:0">📄 Templates from Google Sheet</div>'+
      '<div class="alert info">Open your <b>Standard Quotation</b> tab, copy the link from the address bar (it ends with <b>#gid=…</b>) and paste it here. The sheet must be shared <b>Anyone with the link → Viewer</b>. '+
      'Rows with the same <b>Template Name</b> make one template. The app reads the sheet every minute and when you press Refresh — it never changes your sheet.</div>'+
      '<div class="fg"><div class="f full"><label>Standard Quotation sheet link</label><input id="tpU" value="'+esc(st.tpl_url)+'" placeholder="https://docs.google.com/spreadsheets/d/…/edit#gid=…"></div>'+
      col('tpN','Template Name column',st.tpl_name_col)+col('tpP','Item Description column',st.tpl_product_col)+col('tpQ','Qty column',st.tpl_qty_col)+
      col('tpR','Amount (rate) column',st.tpl_rate_col)+col('tpW','Warranty / notes column (optional)',st.tpl_note_col)+'</div>'+
      '<p class="small">Last read: <b>'+esc(st.tpl_last_result||'never')+'</b></p>'+
      '<div class="acts"><button class="btn l" id="tpRef">↻ Refresh templates now</button><button class="btn p" id="tpSave">💾 Save sheet link</button></div>'+
      (sheetT.length?'<div class="tw"><table><tr><th>#</th><th>Template (from sheet)</th><th>Lines</th><th class="r">Total ₹</th></tr>'+sheetT.map(function(t,k){
        var tot=t.items.reduce(function(a,i){ return a+(Number(i.qty)||0)*(Number(i.rate)||0); },0);
        return '<tr><td>'+(k+1)+'</td><td><b>'+esc(t.name)+'</b><div class="small muted">'+t.items.map(function(i){ return esc(i.product)+' x'+fmt(i.qty); }).join(', ')+'</div></td><td>'+t.items.length+'</td><td class="r">'+fmt(tot)+'</td></tr>'; }).join('')+'</table></div>':'')+
      '<div class="sec">✏️ Extra templates typed here (optional)</div><div class="alert info">One product per line: <b>Product | Qty | Rate | GST%</b></div>'+
      list.map(function(t,i){ return '<div class="card"><div class="bar"><input data-i="'+i+'" data-k="name" maxlength="100" value="'+esc(t.name)+'" placeholder="Template name" style="flex:1"><button class="btn r s" data-del="'+i+'">✕ Remove</button></div>'+
        '<textarea data-i="'+i+'" data-k="text" rows="5" placeholder="QA9000 Amplifier | 2 | 18000 | 18">'+esc(t.text)+'</textarea></div>'; }).join('')+
      '<div class="acts" style="justify-content:space-between"><button class="btn l" id="tAdd">+ Add template</button><button class="btn p" id="tSave">💾 Save typed templates</button></div>';
    $('sBody').querySelectorAll('[data-k]').forEach(function(el){ el.oninput=function(){ list[+el.getAttribute('data-i')][el.getAttribute('data-k')]=el.value; }; });
    $('sBody').querySelectorAll('[data-del]').forEach(function(b){ b.onclick=function(){ list.splice(+b.getAttribute('data-del'),1); draw(); }; });
    $('tAdd').onclick=function(){ list.push({name:'',text:''}); draw(); };
    $('tSave').onclick=function(){
      var out=list.map(function(t){ return {id:t.id,name:t.name,items:String(t.text||'').split('\n').map(function(l){ var p=l.split('|').map(function(x){ return x.trim(); });
        return p[0]?{product:p[0],qty:p[1]||1,rate:p[2]||0,gst:p[3]||18}:null; }).filter(Boolean)}; });
      api('saveTemplates',[PIN,out,me()||'Admin'],function(){ rebootSetup(); },this);
    };
    $('tpSave').onclick=function(){
      api('saveTplSheet',[PIN,{url:$('tpU').value,nameCol:$('tpN').value,productCol:$('tpP').value,qtyCol:$('tpQ').value,rateCol:$('tpR').value,noteCol:$('tpW').value},me()||'Admin'],
        function(){ api('refreshTemplates',[me()||'Admin'],function(){ rebootSetup(); },null,false); },this);
    };
    $('tpRef').onclick=function(){ api('refreshTemplates',[me()||'Admin'],function(){ rebootSetup(); },this); };
  };
  draw();
}

// ── Nodzo call log (Google Sheet) ─────────────────────────────────────
function setNodzo(){
  var s=B.settings, staff=staffNames();
  var col=function(id,label,v){ return '<div class="f"><label>'+label+'</label><input id="'+id+'" maxlength="2" value="'+esc(v)+'"></div>'; };
  $('sBody').innerHTML='<div class="alert info"><b>How it works:</b> every caller (phone number) becomes <b>one enquiry</b> in the Enquiry List and all their calls are counted on it. '+
    'A <b>missed</b> call opens a “Call back” task (Missed Call FMS — set WHO / WHEN in FMS Steps). When Nodzo shows a connected incoming or outgoing call to that customer, the task closes by itself with the real call time. '+
    'Every caller&rsquo;s enquiry runs the Enquiry FMS (for older calls the deadline is counted from the import time). Missed calls from before you saved this link are only counted — no call-back task. The app reads the sheet every minute and never changes it. '+
    'Share the sheet as <b>Anyone with the link → Viewer</b>.</div>'+
    '<div class="fg"><div class="f full"><label>Nodzo sheet link</label><input id="nzU" value="'+esc(s.nz_url)+'" placeholder="https://docs.google.com/spreadsheets/d/…/edit#gid=0"></div>'+
    col('nzD','Date & Time column',s.nz_date_col)+col('nzA','Agent Name column',s.nz_agent_col)+col('nzP','Customer Phone column',s.nz_phone_col)+col('nzN','Customer Name column',s.nz_name_col)+
    col('nzR','Direction column',s.nz_dir_col)+col('nzT','Duration column',s.nz_dur_col)+col('nzS','Summary column',s.nz_sum_col)+col('nzI','Call ID column',s.nz_id_col)+'</div>'+
    '<div class="fg" style="margin-top:10px"><div class="f"><label>Agent names → staff (e.g. OFFICE=Office Subiya)</label><input id="nzM" value="'+esc(s.nz_agent_map)+'"></div>'+
    '<div class="f"><label>Unknown agent → staff</label><select id="nzF">'+opts(staff,s.nz_default_staff)+'</select></div>'+
    '<div class="f"><label>Sales Platform for call enquiries</label><select id="nzL">'+opts(B.lists.platforms,s.nz_platform)+'</select></div>'+
    '<div class="f"><label>New enquiry if the last one had no activity for more than … days</label><input id="nzW" type="number" min="0" max="365" value="'+esc(s.nz_new_days||30)+'"></div>'+
    '<div class="f full"><label>Ignore these numbers (vendors, family, own phones — staff numbers are ignored automatically)</label><textarea id="nzX" rows="2" placeholder="9886166093, 7676888727">'+esc(s.nz_ignore)+'</textarea></div></div>'+
    '<p class="small">Tasks are made for calls after: <b>'+esc(s.nz_since||'(when you first save the link)')+'</b><br>Last read: <b>'+esc(s.nz_last_result||'never')+'</b></p>'+
    '<div class="acts"><button class="btn l" id="nzRef">↻ Read calls now</button><button class="btn p" id="nzSave">💾 Save Nodzo settings</button></div>'+
    '<div class="sec">⚡ Instant link (calls appear within seconds)</div>'+
    '<div class="alert info">The sheet is read <b>every minute</b>. For calls to appear <b>instantly</b>, give this link to Nodzo (Settings → Integrations → <b>Webhook</b>), '+
    'or to Zapier / Make (“Webhooks → POST”). Each finished call is then sent straight to the app. The link works without the shop passcode, so keep it private; '+
    'press “Make new link” if it ever leaks (the old link stops working).</div>'+
    '<div class="fg"><div class="f full"><label>Instant link (POST, JSON)</label><input id="nzH" readonly placeholder="(no link yet — press Make link)"></div></div>'+
    '<div class="acts"><button class="btn l" id="nzHc">📋 Copy</button><button class="btn p" id="nzHm">⚡ Make link</button></div>';
  var vals=function(){ return {url:$('nzU').value,dateCol:$('nzD').value,agentCol:$('nzA').value,phoneCol:$('nzP').value,nameCol:$('nzN').value,dirCol:$('nzR').value,durCol:$('nzT').value,
    sumCol:$('nzS').value,idCol:$('nzI').value,agentMap:$('nzM').value,defaultStaff:$('nzF').value,platform:$('nzL').value,newDays:$('nzW').value,ignore:$('nzX').value}; };
  $('nzSave').onclick=function(){ var btn=this; api('saveNodzo',[PIN,vals(),me()||'Admin'],function(){ toast('Saved — reading calls (first time can take a minute)…','info');
    api('refreshCalls',[me()||'Admin'],function(){ DATA={}; rebootSetup(); },null,false); },btn); };
  $('nzRef').onclick=function(){ api('refreshCalls',[me()||'Admin'],function(){ DATA={}; rebootSetup(); },this); };
  api('getNodzoHook',[PIN],function(r){ if($('nzH')){ $('nzH').value=r.url||''; $('nzHm').innerHTML=r.url?'⚡ Make new link':'⚡ Make link'; } },null,true);
  $('nzHm').onclick=function(){ if($('nzH').value&&!confirm('Make a new link? The old link stops working — update it in Nodzo / Zapier too.')) return;
    api('makeNodzoHook',[PIN,me()||'Admin'],function(r){ $('nzH').value=r.url; $('nzHm').innerHTML='⚡ Make new link'; },this); };
  $('nzHc').onclick=function(){ var v=$('nzH').value; if(!v) return toast('Make the link first','err');
    (navigator.clipboard?navigator.clipboard.writeText(v):Promise.reject()).then(function(){ toast('Link copied','ok'); },function(){ $('nzH').select(); toast('Press Ctrl + C to copy','info'); }); };
}

// ── IMS Google Sheet + products by hand ───────────────────────────────
function setIms(){
  var s=B.settings;
  $('sBody').innerHTML='<div class="sec" style="margin-top:0">IMS Google Sheet (stock)</div>'+
    '<div class="alert info">In Google Sheets: <b>Share → General access → Anyone with the link → Viewer</b>, then paste the link of the stock tab here. The app only reads it (every 2 minutes and when you press Refresh). Formulas such as IMPORTRANGE are fine: while they show “Loading…” or #REF!, the last good stock is kept — it never changes your sheet.</div>'+
    '<div class="fg"><div class="f full"><label>IMS sheet link</label><input id="imsU" value="'+esc(s.ims_url)+'" placeholder="https://docs.google.com/spreadsheets/d/…/edit#gid=0"></div>'+
    '<div class="f"><label>Item Name column</label><input id="imsN" maxlength="2" value="'+esc(s.ims_name_col)+'"></div><div class="f"><label>Closing Stock column</label><input id="imsS" maxlength="2" value="'+esc(s.ims_stock_col)+'"></div>'+
    '<div class="f"><label>SKU column</label><input id="imsK" maxlength="2" value="'+esc(s.ims_sku_col)+'"></div></div>'+
    '<p class="small">Last read: <b>'+esc(s.ims_last_result||'never')+'</b></p>'+
    '<div class="acts"><button class="btn l" id="imsR">↻ Refresh stock now</button><button class="btn p" id="imsSave">💾 Save IMS settings</button></div>'+
    '<div class="sec">⚡ Live stock (stock appears in the app within about a minute)</div>'+
    '<div class="alert info">Reading the sheet takes a few minutes to show a change. For <b>live stock</b>: press <b>⚡ Make link</b> → <b>📋 Copy</b>, then in the IMS sheet open '+
    '<b>Extensions → Apps Script</b>, paste the file <b>Stock-to-App.gs</b>, Save, reload the sheet and use <b>📦 Stock to App → 1. Set up</b> to paste this link. '+
    'The sheet then sends the stock every minute, only when a number changed. The 2-minute read keeps running as a back-up. Keep the link private; “Make new link” stops the old one.</div>'+
    '<div class="fg"><div class="f full"><label>Live stock link (for the IMS sheet script)</label><input id="imsH" readonly placeholder="(no link yet — press Make link)"></div></div>'+
    '<div class="acts"><button class="btn l" id="imsHc">📋 Copy</button><button class="btn p" id="imsHm">⚡ Make link</button></div>'+
    '<div class="sec">Add / update products by hand</div><div class="alert info">One per line: <b>Product name | Stock | SKU</b>. You can paste from Excel (columns separated by tabs also work).</div>'+
    '<textarea id="prodTxt" rows="6" placeholder="JBL PRX 815 | 4 | SKU123"></textarea><div class="acts"><button class="btn p" id="prodSave">💾 Save products</button></div>';
  $('imsSave').onclick=function(){ api('saveIms',[PIN,{url:$('imsU').value,nameCol:$('imsN').value,stockCol:$('imsS').value,skuCol:$('imsK').value},me()||'Admin'],function(){ rebootSetup(); },this); };
  $('imsR').onclick=function(){ api('refreshStock',[me()||'Admin'],function(){ loadProducts(); rebootSetup(); },this); };
  api('getImsHook',[PIN],function(r){ if($('imsH')){ $('imsH').value=r.url||''; $('imsHm').innerHTML=r.url?'⚡ Make new link':'⚡ Make link'; } },null,true);
  $('imsHm').onclick=function(){ if($('imsH').value&&!confirm('Make a new link? The old link stops working — paste the new one in the IMS sheet (📦 Stock to App → 1. Set up).')) return;
    api('makeImsHook',[PIN,me()||'Admin'],function(r){ $('imsH').value=r.url; $('imsHm').innerHTML='⚡ Make new link'; },this); };
  $('imsHc').onclick=function(){ var v=$('imsH').value; if(!v) return toast('Make the link first','err');
    (navigator.clipboard?navigator.clipboard.writeText(v):Promise.reject()).then(function(){ toast('Link copied','ok'); },function(){ $('imsH').select(); toast('Press Ctrl + C to copy','info'); }); };
  $('prodSave').onclick=function(){
    var list=$('prodTxt').value.split('\n').map(function(l){ var p=l.split(/\t|\|/).map(function(x){ return x.trim(); }); return p[0]?{name:p[0],stock:p[1]||0,sku:p[2]||''}:null; }).filter(Boolean);
    if(!list.length) return toast('Type at least one product','err');
    api('saveProducts',[PIN,list,me()||'Admin'],function(){ $('prodTxt').value=''; loadProducts(); },this);
  };
}

// ── Import old data (one time) from the old Google Sheet ────────────────
function setImport(){
  var st=B.settings, f=function(id,label,v,ph){ return '<div class="f full"><label>'+label+'</label><input id="'+id+'" value="'+esc(v||'')+'" placeholder="'+esc(ph||'')+'"></div>'; };
  $('sBody').innerHTML='<div class="alert info"><b>One-time import of your old Google Sheet.</b> The app reads the tabs <b>Enquiry to Order, Quotations, Order to Delivery (Regular), Order to Delivery (Package), Sales data</b> — it never changes the sheet. '+
    'First press <b>Preview</b> (nothing is saved), check the numbers, then press <b>Import</b>. Anything already in the app is skipped, so you can press Import again safely. '+
    'Old numbers are kept (ENQ-0784); old orders become OLD-REG-0001 / OLD-PKG-0001 / OLD-SAL-0001 and old quotations OLD-QT316.</div>'+
    '<div class="alert wn"><b>FMS:</b> old enquiries still open from the <b>last 30 days</b> get Enquiry FMS steps (deadline from today). Old orders not yet delivered get their Order FMS from the stage they reached. Everything else is history only. '+
    'If a customer also has a new enquiry (e.g. from Nodzo calls) both are kept and linked with a note.</div>'+
    '<div class="fg">'+f('imU','Old sheet link (Share → Anyone with the link → Viewer)',st.imp_url,'https://docs.google.com/spreadsheets/d/…')+'</div>'+
    '<details style="margin:8px 0"><summary class="lnk">Optional: link of each tab (only if Preview shows a tab as empty — open the tab and copy the link with #gid=…)</summary><div class="fg" style="margin-top:8px">'+
      f('imE','Enquiry to Order tab',st.imp_enq_url)+f('imQ','Quotations tab',st.imp_quotes_url)+f('imR','Order to Delivery (Regular) tab',st.imp_reg_url)+
      f('imP','Order to Delivery (Package) tab',st.imp_pkg_url)+f('imS','Sales data tab',st.imp_sales_url)+'</div></details>'+
    '<p class="small">Last import: <b id="imLast">'+esc(st.imp_last_result||'never')+'</b></p>'+
    '<div class="acts"><button class="btn l" id="imChk">↻ Check progress</button><button class="btn l" id="imSave">💾 Save link</button><button class="btn p" id="imPrev">🔍 Preview</button><button class="btn g" id="imRun" disabled>📥 Import</button></div>'+
    '<div id="imOut"></div>';
  var links=function(){ return {url:$('imU').value,enq:$('imE').value,quotes:$('imQ').value,reg:$('imR').value,pkg:$('imP').value,sales:$('imS').value}; };
  $('imSave').onclick=function(){ api('saveImportLinks',[PIN,links(),me()||'Admin'],function(){ api('getBoot',[],function(r){ B=r; lsSet('boot',r); },null,true); },this); };
  $('imChk').onclick=function(){ api('getBoot',[],function(r){ B=r; lsSet('boot',r); $('imLast').textContent=r.settings.imp_last_result||'never'; toast('Updated','ok'); },this,true); };
  $('imPrev').onclick=function(){
    var btn=this;
    api('saveImportLinks',[PIN,links(),me()||'Admin'],function(){
      $('imOut').innerHTML='<div class="alert info">Reading the old sheet… (can take up to a minute)</div>';
      api('importPreview',[PIN],function(r){
        var p=r.preview, e=p.enquiries, o=p.orders, q=p.quotations;
        var row=function(a,b){ return '<tr><td>'+a+'</td><td><b>'+b+'</b></td></tr>'; };
        $('imOut').innerHTML='<div class="sec">🔍 Preview — nothing saved yet</div><div class="tw"><table>'+
          row('Rows read: Enquiry to Order / Quotations / Regular / Package / Sales data',p.rows.enq+' / '+p.rows.quotes+' / '+p.rows.reg+' / '+p.rows.pkg+' / '+p.rows.sales)+
          row('Enquiries to import (already in app: '+e.already+')',e.new+' — '+Object.keys(e.byStatus).map(function(k){ return esc(k)+' '+e.byStatus[k]; }).join(', '))+
          row('… with products / follow-ups',e.items+' products, '+e.followups+' follow-ups')+
          row('… open from last 30 days → Enquiry FMS starts',e.open30)+
          row('Quotations to import',q.new+' (of '+q.found+')')+
          row('Orders to import',o.new+' — Regular '+o.regular+', Package '+o.package+' ('+o.open+' not delivered → Order FMS)')+
          row('Sales data rows skipped (same enquiry already has an order)',p.salesSkipped)+
          row('Total billed / received in imported orders',rs(o.total)+' / '+rs(o.paid))+'</table></div>'+
          (p.sample.length?'<div class="sec">Example rows</div><div class="tw"><table><tr><th>No.</th><th>Date</th><th>Customer</th><th>Phone</th><th>Status</th><th>Products</th><th>Follow-ups</th></tr>'+
            p.sample.map(function(x){ return '<tr><td>'+esc(x.no)+'</td><td>'+esc(x.date)+'</td><td>'+esc(x.customer)+'</td><td>'+esc(x.phone)+'</td><td>'+esc(x.status)+'</td><td class="small">'+esc(x.items)+'</td><td>'+x.fus+'</td></tr>'; }).join('')+'</table></div>':'')+
          (p.problemCount?'<div class="sec red">⚠ '+p.problemCount+' rows with problems (they are skipped or fixed as shown)</div><div class="small">'+p.problems.map(esc).join('<br>')+'</div>':'<div class="alert info">No problems found.</div>');
        $('imRun').disabled=!(e.new||o.new||q.new);
      },btn);
    },btn);
  };
  $('imRun').onclick=function(){
    if(!confirm('Import the old data now? It is saved in batches and can be run again safely (nothing is doubled).')) return;
    api('importRun',[PIN,me()||'Admin'],function(r){ $('imOut').innerHTML='<div class="alert info">'+esc(r.message)+'</div>'; DATA={}; $('imChk').click(); },this);
  };
}
