/* ═══════════════════════════════════════════════════════════════════
   MEGATRONICS — screens (part 2: forms, details, report, export)
   ═══════════════════════════════════════════════════════════════════ */

// ═══════════════════════════════════════════════════════════════════
//  NEW / EDIT ENQUIRY
// ═══════════════════════════════════════════════════════════════════
/** The office person (default for Staff Who Attended / Added By): "Office Subiya" (or the old name "Subiya"). */
function officeName(){ var l=staffNames(); for(var i=0;i<l.length;i++) if(/subiya/i.test(l[i])) return l[i]; return ''; }
function itemRowHtml(it){
  it=it||{product:'',qty:1,amount:'',notes:''};
  return '<tr><td class="sl"></td><td><input class="ip" list="prodList" maxlength="200" value="'+esc(it.product)+'" data-orig="'+esc(it.product||'')+'" placeholder="Pick from IMS list or type" style="width:100%;min-width:200px" oninput="itemStock(this)" onchange="imsFix(this)"></td>'+
    '<td><input class="iq n" type="number" min="0" step="any" value="'+esc(it.qty)+'"></td><td><input class="ia" type="number" min="0" step="any" value="'+esc(it.amount)+'" style="width:110px"></td>'+
    '<td class="it r nowrap"><b></b></td><td class="is">'+stockBadge(it.product)+'</td><td><input class="in'+(String(it.notes||'').indexOf('🤖')===0?' ainote':'')+'" maxlength="300" value="'+esc(it.notes||'')+'" placeholder="Notes" title="'+(String(it.notes||'').indexOf('🤖')===0?'Added by the app from the call summary: check product &amp; qty, then clear this note':'')+'"></td>'+
    '<td><button type="button" class="btn r s" onclick="this.closest(\'tr\').remove();renum()">✕</button></td></tr>';
}
/**
 * Product box: the dropdown shows the IMS list; staff may also type any other product
 * (saved only on this enquiry/order — never added to the IMS sheet).
 * A name typed in other capitals that IS an IMS product → IMS spelling.
 */
function imsFix(el){ var p=PRODUCTS[el.value.trim().toLowerCase()]; if(p) el.value=p.n; }
function imsCheck(){ document.querySelectorAll('#itBody .ip').forEach(imsFix); }
/** Total = Qty × Amount for every line, and the grand total under the table. */
function itemTotals(){
  var g=0, q=0;
  document.querySelectorAll('#itBody tr').forEach(function(tr){
    var n=(parseFloat(tr.querySelector('.iq').value)||0)*(parseFloat(tr.querySelector('.ia').value)||0); g+=n; q+=parseFloat(tr.querySelector('.iq').value)||0;
    tr.querySelector('.it b').textContent=n?rs(n):'—';
  });
  var el=$('itGrand'); if(el) el.innerHTML='Total Qty: <b>'+fmt(q)+'</b> &nbsp; · &nbsp; Total Amount: <b class="green">'+rs(g)+'</b>';
}
function itemStock(inp){ inp.closest('tr').querySelector('.is').innerHTML=stockBadge(inp.value); }
function renum(){ document.querySelectorAll('#itBody tr').forEach(function(tr,i){ tr.querySelector('.sl').textContent=i+1; }); itemTotals(); }
function addItem(it){
  $('itBody').insertAdjacentHTML('beforeend',itemRowHtml(it));
  var tr=$('itBody').lastElementChild; tr.querySelector('.iq').addEventListener('input',itemTotals); tr.querySelector('.ia').addEventListener('input',itemTotals);
  renum();
}
function readItems(){
  var out=[];
  document.querySelectorAll('#itBody tr').forEach(function(tr){
    var p=tr.querySelector('.ip').value.trim(); if(!p) return;
    out.push({product:p,qty:tr.querySelector('.iq').value,amount:tr.querySelector('.ia').value,notes:tr.querySelector('.in').value});
  });
  return out;
}
/** enqNo = null → New Enquiry; otherwise Edit Enquiry. */
function openEnquiryForm(enqNo,data){
  if(!data) loadProducts();                          // fresh stock numbers for the product list each time the form opens
  if(enqNo&&!data){ api('getEnquiry',[enqNo],function(r){ openEnquiryForm(enqNo,{e:r.enq,items:r.items}); },null,true); return; }
  var e=(data&&data.e)||{}, L=B.lists, staff=staffNames(), mine=me();
  openModal('<div class="mh"><h2>'+(enqNo?'✏️ Edit Enquiry '+esc(enqNo):'📋 New Enquiry')+'</h2><button class="x" onclick="closeModal()">✕</button></div>'+
    '<div class="enqTop"><div class="enqLeft">'+
    '<div class="sec">A. Customer Details</div><div class="fg">'+
      '<div class="f"><label>Customer Name <span class="req">*</span></label><input id="eName" maxlength="120" value="'+esc(e.customer||'')+'"></div>'+
      '<div class="f"><label>Phone Number <span class="req">*</span></label><input id="ePhone" maxlength="20" inputmode="tel" value="'+esc(e.phone||'')+'"></div>'+
      '<div class="f"><label>Place</label><input id="ePlace" maxlength="120" value="'+esc(e.place||'')+'"></div>'+
      '<div class="f"><label>Sales Platform <span class="req">*</span></label><select id="ePlat">'+opts(L.platforms,e.platform,'— Select —')+'</select></div></div>'+
    '</div><div id="custHist" class="enqRight" style="display:none"></div></div>'+
    '<div class="sec">B. Item Description</div><div class="tw"><table><thead><tr><th>Sl</th><th>Product Name</th><th>Qty</th><th>Amount (₹)</th><th>Total (₹)</th><th>Stock</th><th>Notes</th><th></th></tr></thead><tbody id="itBody"></tbody></table></div><div id="itGrand" class="r" style="margin-top:6px"></div>'+
      '<button class="btn l s" style="margin-top:6px" onclick="addItem()">+ Add Item</button>'+
    '<div class="sec">C. Staff &amp; Priority</div><div class="fg">'+
      '<div class="f"><label>Staff Who Attended <span class="req">*</span></label><select id="eStaff">'+opts(staff,e.staff||'','— Select —')+'</select></div>'+    // no default: the person chooses (required)
      '<div class="f"><label>Lead Priority</label><select id="ePrio">'+opts(L.priorities,e.priority,'— Select —')+'</select></div>'+
      '<div class="f"><label>Added By <span class="req">*</span></label><select id="eAdded">'+opts(staff,e.addedBy||'','— Select —')+'</select></div>'+    // no default: the person must choose (required)
      '<div class="f full"><label>Additional Notes</label><textarea id="eNotes" maxlength="1000">'+esc(e.notes||'')+'</textarea></div></div>'+
    '<div class="acts"><button class="btn l" onclick="closeModal()">Cancel</button><button class="btn p" id="eSave">'+(enqNo?'Save Changes':'Save Enquiry')+'</button></div>'+
    '','xl');
  ((data&&data.items)||[{product:'',qty:1,amount:''}]).forEach(addItem);
  if(!enqNo) $('ePhone').addEventListener('blur',function(){ custHistory(this.value); });
  $('eAdded').addEventListener('change',function(){ this.classList.remove('bad'); });
  $('eStaff').addEventListener('change',function(){ this.classList.remove('bad'); });
  $('eSave').onclick=function(){
    if(needMe()) return;
    imsCheck();                                                   // IMS spelling for IMS products (other products allowed)
    var p={customer:$('eName').value,phone:$('ePhone').value,place:$('ePlace').value,platform:$('ePlat').value,staff:$('eStaff').value,
           priority:$('ePrio').value,addedBy:$('eAdded').value,notes:$('eNotes').value,items:readItems()};
    if(!p.customer.trim()) return toast('Customer Name is required','err');
    if(String(p.phone).replace(/\D/g,'').length<10) return toast('Phone Number must be 10 digits','err');
    if(!p.platform) return toast('Choose the Sales Platform','err');
    if(!p.staff){ $('eStaff').focus(); $('eStaff').classList.add('bad'); return toast('Choose "Staff Who Attended" (required)','err'); }
    if(!p.addedBy){ $('eAdded').focus(); $('eAdded').classList.add('bad'); return toast('Choose "Added By" (required)','err'); }
    if(enqNo) api('updateEnquiry',[enqNo,p,me()],function(){ closeModal(); reload(); },this);
    else api('saveEnquiry',[p,me()],function(r){ closeModal(); if(PAGE==='enq'||PAGE==='dash'||PAGE==='tasks') reload(); },this);
  };
}
function custHistory(phone){
  var d=String(phone||'').replace(/\D/g,''); if(d.length<10) return;
  api('customerHistory',[d],function(r){
    var box=$('custHist'); if(!box) return;
    if(!r.rows.length){ box.style.display='none'; return; }
    box.style.display=''; box.innerHTML='<div class="hist" style="margin-top:0"><b>🔁 Returning customer — '+r.rows.length+' earlier enquir'+(r.rows.length>1?'ies':'y')+'</b>'+
      '<div class="tw" style="margin-top:6px;max-height:330px"><table><tr><th>Enq#</th><th>Date</th><th>Products / description</th><th>Status</th><th class="r">₹</th></tr>'+
      r.rows.map(function(x){
        var lines=String(x.items||'').split(', ').filter(Boolean);
        var desc=lines.length?lines.map(function(l){ return '<div>• '+esc(l)+'</div>'; }).join(''):'<div class="muted">'+esc(x.notes||'(no products)')+'</div>';
        return '<tr style="vertical-align:top"><td><a class="lnk" onclick="openEnqSide('+jsq(x.enqNo)+')">'+esc(x.enqNo)+'</a>'+(x.staff?'<div class="small muted">'+esc(x.staff)+'</div>':'')+'</td>'+
          '<td class="nowrap">'+esc(x.date)+'</td><td class="small">'+desc+'</td><td>'+esc(x.status)+'</td><td class="r">'+fmt(x.total)+'</td></tr>'; }).join('')+'</table></div></div>';
    if(!$('eName').value) $('eName').value=r.rows[0].customer;
  },null,true);
}
/** Earlier enquiry opened from the returning-customer box: shown in a small window so the new form stays open. */
function openEnqSide(no){
  api('getEnquiry',[no],function(r){ var e=r.enq;
    openSmall('<div class="mh"><h2>'+esc(e.enqNo)+' — '+esc(e.status)+'</h2><button class="x" onclick="closeSmall()">✕</button></div>'+
      '<p class="small">'+esc(e.date)+' · '+esc(e.staff)+' · '+esc(e.platform)+'</p>'+
      (r.items.length?'<div class="tw"><table><tr><th>Product</th><th>Qty</th><th class="r">₹</th></tr>'+r.items.map(function(i){ return '<tr><td>'+esc(i.product)+'</td><td>'+fmt(i.qty)+'</td><td class="r">'+fmt(i.amount)+'</td></tr>'; }).join('')+'</table></div>':'')+
      (e.notes?'<div class="alert info" style="margin-top:8px;white-space:pre-line">'+esc(e.notes)+'</div>':'')+
      (r.followups.length?'<div class="sec">Follow-ups</div>'+r.followups.slice(-5).map(function(f){ return '<div class="small">'+esc(f.at)+' — '+esc(f.notes)+'</div>'; }).join(''):'')+
      '<div class="acts"><button class="btn l" onclick="closeSmall()">Close</button></div>');
  },null,true);
}
function afterNewEnquiry(no,p){
  var pm=B.settings.pm_whatsapp;
  var msg='*New Enquiry – '+no+'*\n━━━━━━━━━━━━━━━━\n*Customer:* '+p.customer+'\n*Phone:* '+p.phone+'\n*Place:* '+p.place+'\n*Platform:* '+p.platform+'\n*Priority:* '+(p.priority||'-')+'\n*Staff:* '+p.staff+
    '\n━━━━━━━━━━━━━━━━\n*Items:*\n'+p.items.map(function(it,i){ return (i+1)+'. '+it.product+' x '+it.qty+(Number(it.amount)>0?' (Rs.'+it.amount+')':'')+(it.notes?'\n   '+it.notes:''); }).join('\n')+
    (p.notes?'\n━━━━━━━━━━━━━━━━\nNotes: '+p.notes:'')+'\n━━━━━━━━━━━━━━━━\n_'+(B.settings.company_name||'Megatronics')+' Hubli_';
  setTimeout(function(){
    if($('mbg2').classList.contains('open')) return setTimeout(function(){ afterNewEnquiry(no,p); },800);   // wait for the task WhatsApp first
    if(!pm) return toast('Add the Purchase Manager WhatsApp in Setup → Company & Lists','err');
    openSmall('<div class="mh"><h2>📲 '+esc(no)+' → Purchase Manager</h2><button class="x" onclick="closeSmall()">✕</button></div><p>Send this enquiry to the Purchase Manager?</p><pre class="wa">'+esc(msg)+'</pre>'+
      '<div class="acts"><button class="btn l" onclick="closeSmall()">Done</button><button class="btn w" id="pmE">WA to PM</button></div>');
    $('pmE').onclick=function(){ openWa(pm,msg); api('logWa',[no,'PM_WA',waPhone(pm),me()],function(){ reload(); },null,true); closeSmall(); };
  },700);
}

// ═══════════════════════════════════════════════════════════════════
//  ENQUIRY DETAIL (everything + FMS timeline)
// ═══════════════════════════════════════════════════════════════════
function timelineTable(tasks){
  if(!tasks.length) return '<div class="muted small">No FMS steps yet.</div>';
  return '<div class="tw"><table><tr><th>FMS</th><th>Ref</th><th>Step</th><th>WHAT</th><th>WHO</th><th>Planned</th><th>Actual</th><th>Status</th><th>Delay (h)</th><th>Done by</th><th>Remarks</th></tr>'+
    tasks.map(function(t){ var d=t.status==='Pending'?dueInfo(t):{};
      return '<tr><td class="small">'+esc(t.flowName)+'</td><td>'+esc(t.refNo)+'</td><td>'+t.stepNo+'/'+t.totalSteps+'</td><td>'+esc(t.what)+'</td><td>'+esc(t.who)+'</td><td class="nowrap">'+esc(t.planned)+'</td>'+
        '<td class="nowrap">'+esc(t.actual)+'</td><td>'+statusBd(t.status)+(d.cls==='late'?' <span class="late-tag">'+esc(d.txt)+'</span>':'')+'</td><td>'+delayTxt(t.delay)+'</td><td>'+esc(t.doneBy)+'</td><td class="small">'+esc(t.remarks)+'</td></tr>'; }).join('')+'</table></div>';
}
function openEnq(no){
  openModal('<div class="muted">Loading '+esc(no)+'…</div>');
  api('getEnquiry',[no],function(r){
    var e=r.enq, closed=['Ordered','Delivered','Lost Customer'].indexOf(e.status)>=0;
    var info=[['Customer',e.customer],['Phone',e.phone],['Place',e.place],['Platform',e.platform],['Staff',e.staff],['Date',e.date],['Priority',e.priority],['Added By',e.addedBy],
              ['Created',e.createdAt+' by '+e.createdBy],['Last change',e.updatedAt+' by '+e.updatedBy]];
    var tq=0, ta=0; r.items.forEach(function(i){ tq+=i.qty; ta+=i.qty*i.amount; });
    openModal('<div class="mh"><h2>'+esc(e.enqNo)+' <span class="bd '+(e.status==='Lost Customer'?'bad':closed?'ok':'wn')+'">'+esc(e.status)+'</span></h2>'+
      '<button class="btn l s" onclick="openEnquiryForm('+jsq(e.enqNo)+')">✏️ Edit</button><button class="x" onclick="closeModal()">✕</button></div>'+
      '<div class="fg" style="margin-bottom:8px">'+info.map(function(x){ return '<div><div class="small muted">'+x[0]+'</div><b>'+esc(x[1]||'—')+'</b></div>'; }).join('')+'</div>'+
      (e.notes?'<div class="alert info">📝 '+esc(e.notes)+'</div>':'')+(e.lostReason?'<div class="alert bad">Lost reason: '+esc(e.lostReason)+'</div>':'')+
      '<div class="bar"><button class="btn '+(r.quotes.length?'g':'q')+'" onclick="closeModal();openQuote('+jsq(e.enqNo)+')">📄 '+(r.quotes.length?'Quoted — open':'Quote')+'</button>'+
      '<button class="btn o" onclick="closeModal();openFollowUp('+jsq(e.enqNo)+')">📅 Follow Up</button><button class="btn w" onclick="custWa('+jsq(e.enqNo)+')">💬 WA Customer</button>'+
      '<button class="btn w" onclick="pmEnqWa('+jsq(e.enqNo)+')">📲 WA to PM</button>'+
      (e.status!=='Lost Customer'?'<button class="btn v" onclick="orderPick('+jsq(e.enqNo)+')">📦 Order</button>':'')+
      (!closed?'<button class="btn r" onclick="lostFromDetail('+jsq(e.enqNo)+')">✖ Lost</button>':'')+'</div>'+
      '<div class="sec">Items</div><div class="tw"><table><tr><th>#</th><th>Product</th><th>Qty</th><th>Amount (₹)</th><th>Stock</th><th>Notes</th></tr>'+
        r.items.map(function(i,k){ return '<tr><td>'+(k+1)+'</td><td><b>'+esc(i.product)+'</b></td><td>'+fmt(i.qty)+'</td><td>'+fmt(i.amount)+'</td><td>'+stockBadge(i.product,i.stock)+'</td><td>'+esc(i.notes)+'</td></tr>'; }).join('')+
        '<tr class="tot"><td></td><td>Total</td><td>'+fmt(tq)+'</td><td>'+rs(ta)+'</td><td></td><td></td></tr></table></div>'+
      (r.orders.length?'<div class="sec">Orders</div>'+r.orders.map(function(o){ return '<a class="lnk" onclick="openAccount('+jsq(o.orderNo)+')">'+esc(o.orderNo)+'</a> ('+esc(o.type)+', '+esc(o.status)+')'; }).join(' · '):'')+
      '<div class="sec">✅ FMS — Planned / Actual / Delay</div>'+timelineTable(r.tasks)+
      (r.calls&&r.calls.length?'<div class="sec">📞 Calls from Nodzo ('+r.calls.length+')</div><div class="small" style="margin-bottom:6px">'+
        ['Incoming','Outgoing','Missed','No answer'].map(function(d){ return d+': <b>'+r.calls.filter(function(c){ return c.dirLabel===d; }).length+'</b>'; }).join(' · ')+'</div>'+
        '<div class="tw" style="max-height:320px"><table><tr><th>Date &amp; Time</th><th>Type</th><th>Duration</th><th>Agent → Staff</th><th>Status</th><th>Summary</th></tr>'+
        r.calls.map(function(c){ var cls={Missed:'bad',Incoming:'ok',Outgoing:'info','No answer':'wn'}[c.dirLabel]||'gr';
          return '<tr><td class="nowrap">'+esc(c.at)+'</td><td><span class="bd '+cls+'">'+esc(c.dirLabel)+'</span></td><td>'+Math.floor(c.duration/60)+':'+('0'+(c.duration%60)).slice(-2)+'</td>'+
            '<td class="small">'+esc(c.agent)+(c.staff&&c.staff!==c.agent?' → '+esc(c.staff):'')+'</td><td class="small">'+esc(c.status)+'</td><td class="small">'+esc(c.summary)+'</td></tr>'; }).join('')+'</table></div>':'')+
      (r.quotes.length?'<div class="sec">Quotations</div>'+r.quotes.map(function(q){ return '<div>'+esc(q.quoteNo)+' · '+rs(q.total)+' · '+esc(q.at)+' · '+esc(q.by)+'</div>'; }).join(''):'')+
      (r.followups.length?'<div class="sec">Follow-ups</div><div class="tw"><table><tr><th>When</th><th>Type</th><th>Notes</th><th>Next</th><th>By</th></tr>'+r.followups.map(function(f){ return '<tr><td class="nowrap">'+esc(f.at)+'</td><td>'+esc(f.type)+'</td><td>'+esc(f.notes)+'</td><td>'+esc(f.nextDate)+'</td><td>'+esc(f.by)+'</td></tr>'; }).join('')+'</table></div>':'')+
      (r.history.length?'<details style="margin-top:10px"><summary class="lnk">Change history ('+r.history.length+')</summary><div class="tw"><table><tr><th>When</th><th>Ref</th><th>Field</th><th>Old</th><th>New</th><th>By</th></tr>'+
        r.history.map(function(h){ return '<tr><td class="nowrap">'+esc(h.at)+'</td><td>'+esc(h.ref)+'</td><td>'+esc(h.field)+'</td><td class="small">'+esc(h.old)+'</td><td class="small">'+esc(h.now)+'</td><td>'+esc(h.by)+'</td></tr>'; }).join('')+'</table></div></details>':''),'');
  },null,true);
}
function lostFromDetail(no){ if(needMe()) return; var reason=prompt('Why was the customer lost?'); if(!reason) return; api('setEnquiryStatus',[no,'Lost Customer',reason,me()],function(){ closeModal(); reload(); }); }
function pmEnqWa(no){
  if(needMe()) return;
  api('getEnquiry',[no],function(r){ var e=r.enq;
    afterNewEnquiry(no,{customer:e.customer,phone:e.phone,place:e.place,platform:e.platform,priority:e.priority,staff:e.staff,notes:e.notes,items:r.items}); },null,true);
}

// ═══════════════════════════════════════════════════════════════════
//  QUOTATION (printable, WhatsApp)
// ═══════════════════════════════════════════════════════════════════
var QD=null;
function openQuote(no){
  if(needMe()) return;
  api('getQuoteData',[no],function(r){
    QD=r; var s=B.settings;
    var tpl=B.templates.length?'<select id="qTpl" onchange="applyTpl(this.value)"><option value="">📋 Standard quotation (template)…</option>'+B.templates.map(function(t){ return '<option value="'+t.id+'">'+esc(t.name)+'</option>'; }).join('')+'</select>':'';
    openModal('<div class="mh"><h2>📄 Quotation — '+esc(r.enq.enqNo)+'</h2><button class="x" onclick="closeModal()">✕</button></div>'+
      (r.lastQuote?'<div class="alert info">Last saved: <b>'+esc(r.lastQuote.quoteNo)+'</b> ('+rs(r.lastQuote.total)+', '+esc(r.lastQuote.at)+'). Saving again makes a new quotation number.</div>':'')+
      '<div class="bar">'+tpl+'<span class="sp"></span><button class="btn g" id="qSave">💾 Save</button><button class="btn p" onclick="printQuote()">🖨 Save as PDF</button><button class="btn w" id="qWaBtn" onclick="quoteWa()" title="Opens WhatsApp and downloads the quotation PDF to attach">💬 WhatsApp</button><button class="btn" id="qSent"></button></div>'+
      '<div id="qState" style="margin:6px 0"></div>'+
      '<div class="qbox" id="qBox"><div class="co">'+esc(s.company_name)+'</div><div class="addr">'+esc(s.company_address)+'</div>'+
      '<div class="meta"><b>GSTIN: '+esc(s.company_gstin)+'</b><b>MOB: '+esc(s.company_mobile)+'</b></div><div class="qt">QUOTATION</div>'+
      '<div class="to"><div><b>TO:</b><br><b>NAME:</b> '+esc(r.enq.customer)+'<br><b>ADDRESS:</b> '+esc(r.enq.place)+'<br><b>PHONE NO:</b> '+esc(r.enq.phone)+'</div>'+
      '<div><b>QUOTE#:</b> <span id="qNo">'+esc(r.lastQuote?r.lastQuote.quoteNo:'— (not saved)')+'</span><br><b>DATE:</b> <span id="qDate">'+esc(B.today)+'</span><br><b>ENQ#:</b> '+esc(r.enq.enqNo)+
        '<br><b>SALES HEAD:</b> <select id="qHead" class="qhead">'+opts(staffNames(),(r.lastQuote&&r.lastQuote.salesHead)||r.enq.staff,'—')+'</select></div></div>'+
      '<p>Dear Sir / Madam, Mentioned below are the prices for requested goods.</p>'+
      '<table class="qedit"><thead><tr><th>SL.NO</th><th>PARTICULARS</th><th>QTY</th><th>GST Rate</th><th>Rate</th><th>Net Value</th><th class="noprint"></th></tr></thead><tbody id="qBody"></tbody>'+
      '<tfoot><tr><td colspan="5" class="r"><b>TOTAL</b></td><td class="r"><b id="qTot"></b></td><td class="noprint"></td></tr></tfoot></table>'+
      '<button class="btn l s noprint" style="margin-top:6px" onclick="qAdd()">+ Add line</button>'+
      '<div class="tc"><b>Declaration (T&amp;C Apply)</b><ol>'+String(s.quote_terms||'').split('\n').filter(Boolean).map(function(l){ return '<li>'+esc(l)+'</li>'; }).join('')+'</ol></div>'+
      '<div class="bank"><b>BANK DETAILS:</b> (Cheque or Demand Draft to be issued in the name of '+esc(s.company_name)+')\n'+esc(s.bank_details)+'</div>'+
      '<div class="sign">FOR '+esc(s.company_name)+'<br><br><br>(AUTHORISED SIGNATURE)</div></div>','md');
    (r.items||[]).forEach(qAdd); if(!(r.items||[]).length) qAdd();
    qShowState(r.lastQuote?(r.lastQuote.sent?'sent':'draft'):'',r.lastQuote&&r.lastQuote.sentAt);
    QD.snap=r.lastQuote&&r.fromLast?qSnap():null;          // what the last saved quotation looks like (null = not saved yet)
    $('qSave').onclick=function(){ qSaveNow(this); };
    // ✅ Sent: the saved quotation went to the customer → green "Quoted" in the Enquiry List
    $('qSent').onclick=function(){
      if(QD.state==='') return toast('Save the quotation first, then press Sent','err');
      api('markQuoteSent',[r.enq.enqNo,me()],function(x){ qShowState('sent',x.sentAt); if(PAGE==='enq'||PAGE==='tasks') reload(); },this);
    };
  },null,true);
}
/** Shows the quotation's state: '' (not saved) · 'draft' (saved, orange) · 'sent' (green). */
function qShowState(st,at){
  QD.state=st; var b=$('qSent'), box=$('qState'); if(!b) return;
  b.className='btn '+(st==='sent'?'g':'o'); b.innerHTML=st==='sent'?'✔ Sent':'✅ Sent';
  box.innerHTML=st==='sent'?'<span class="bd ok">✅ Quoted — sent to customer'+(at?' · '+esc(at):'')+'</span>':
                st==='draft'?'<span class="bd wn">📝 Saved draft — press ✅ Sent after sending it to the customer</span>':
                '<span class="small muted">Not saved yet — press 💾 Save first.</span>';
}
function qAdd(it){
  it=it||{product:'',qty:1,gst:18,rate:'',notes:''};
  $('qBody').insertAdjacentHTML('beforeend','<tr><td class="qsl c"></td><td><input class="qp" list="prodList" maxlength="200" value="'+esc(it.product)+'">'+
    '<input class="qnote" maxlength="300" value="'+esc(it.notes||'')+'" placeholder="Notes (shown under the item)"></td><td><input class="qq" type="number" min="0" step="any" value="'+esc(it.qty)+'" style="width:60px"></td>'+
    '<td><select class="qg">'+[0,5,12,18,28].map(function(g){ return '<option'+(Number(it.gst)===g?' selected':'')+'>'+g+'</option>'; }).join('')+'</select></td>'+
    '<td><input class="qr" type="number" min="0" step="any" value="'+esc(it.rate!=null?it.rate:it.amount)+'" style="width:100px"></td><td class="qn r"></td><td class="noprint"><button class="btn r s" onclick="this.closest(\'tr\').remove();qCalc()">✕</button></td></tr>');
  qCalc();
  $('qBody').querySelectorAll('input,select').forEach(function(el){ el.oninput=qCalc; el.onchange=qCalc; });
}
function qCalc(){
  var t=0; $('qBody').querySelectorAll('tr').forEach(function(tr,i){ tr.querySelector('.qsl').textContent=i+1;
    var n=(parseFloat(tr.querySelector('.qq').value)||0)*(parseFloat(tr.querySelector('.qr').value)||0); t+=n; tr.querySelector('.qn').textContent=fmt(n); });
  $('qTot').textContent=rs(t);
}
function qItems(){ var out=[]; $('qBody').querySelectorAll('tr').forEach(function(tr){ var p=tr.querySelector('.qp').value.trim(); if(p) out.push({product:p,qty:tr.querySelector('.qq').value,gst:tr.querySelector('.qg').value,rate:tr.querySelector('.qr').value,notes:tr.querySelector('.qnote').value.trim()}); }); return out; }
function applyTpl(id){
  var t=B.templates.filter(function(x){ return String(x.id)===String(id); })[0]; if(!t) return;
  if(!confirm('Replace the lines with template "'+t.name+'"?')){ $('qTpl').value=''; return; }
  $('qBody').innerHTML=''; t.items.forEach(qAdd); toast('Template "'+t.name+'" loaded — check rates and press Save','ok');
}
/** Lines + Sales Head as text: to know if the quotation changed since it was saved. */
function qSnap(){ return JSON.stringify([qItems(),$('qHead').value]); }
/** Save the quotation (new QT number); then() runs after a good save. */
function qSaveNow(btn,then){
  if(needMe()) return;
  api('saveQuotation',[QD.enq.enqNo,qItems(),me(),$('qHead').value],function(x){
    $('qNo').textContent=x.quoteNo; $('qDate').textContent=x.date; QD.saved=true; QD.snap=qSnap(); qShowState('draft');
    if(PAGE==='enq'||PAGE==='tasks') reload();
    if(then) then(x);
  },btn);
}
/** A clean copy of the quotation (no input boxes) — used for Print / Save as PDF and for the WhatsApp PDF. */
function quoteDoc(){
  var box=$('qBox').cloneNode(true);
  box.querySelectorAll('.noprint').forEach(function(n){ n.remove(); });
  var hs=box.querySelector('.qhead'); if(hs) hs.parentNode.replaceChild(document.createTextNode($('qHead').value||'—'),hs);   // Sales Head as plain text
  box.querySelectorAll('tbody tr').forEach(function(tr){
    var v=function(c){ var el=tr.querySelector(c); return el?el.value:''; };
    var note=v('.qnote').trim(), cell=tr.querySelector('.qp').parentNode;           // product name + notes below it in light grey
    cell.innerHTML=esc(v('.qp'))+(note?'<div class="qnote-p">'+esc(note)+'</div>':''); tr.querySelector('.qq').parentNode.textContent=v('.qq');
    tr.querySelector('.qg').parentNode.textContent=v('.qg')+'%'; tr.querySelector('.qr').parentNode.textContent=fmt(v('.qr'));
  });
  return box;
}
function quoteFileName(){ return ('Quotation '+$('qNo').textContent+' '+QD.enq.customer).replace(/[^A-Za-z0-9 ._-]+/g,' ').replace(/\s+/g,' ').trim(); }
/** Print / Save as PDF (browser print window). */
function printQuote(){
  $('printArea').innerHTML=''; $('printArea').appendChild(quoteDoc());
  var old=document.title; document.title=quoteFileName(); window.print(); document.title=old;
}
/** Loads the PDF maker (html2pdf, in /assets) only the first time it is needed. */
function loadPdfLib(cb){
  if(window.html2pdf) return cb();
  var s=document.createElement('script'); s.src='/assets/html2pdf.bundle.min.js';
  s.onload=function(){ window.html2pdf?cb():toast('Could not load the PDF maker — use 🖨 Save as PDF','err'); };
  s.onerror=function(){ toast('Could not load the PDF maker — check the internet and try again','err'); };
  document.head.appendChild(s);
}
/** Makes the quotation PDF and DOWNLOADS it (file name: "Quotation QT097 Customer.pdf"). done(ok) afterwards. */
function downloadQuotePdf(done){
  loadPdfLib(function(){
    var wrap=document.createElement('div');
    wrap.style.cssText='position:fixed;left:-10000px;top:0;width:760px;background:#fff;padding:10px';
    wrap.appendChild(quoteDoc()); document.body.appendChild(wrap);
    var name=quoteFileName()+'.pdf';
    try{
      window.html2pdf().set({ margin:[8,8,8,8], filename:name, image:{type:'jpeg',quality:0.96},
        html2canvas:{scale:2,backgroundColor:'#ffffff'}, jsPDF:{unit:'mm',format:'a4',orientation:'portrait'}, pagebreak:{mode:['css','legacy']} })
        .from(wrap.firstChild).save()
        .then(function(){ wrap.remove(); toast('📄 '+name+' saved in Downloads','ok'); if(done) done(true); })
        .catch(function(){ wrap.remove(); toast('PDF could not be made — use 🖨 Save as PDF','err'); if(done) done(false); });
    }catch(e){ wrap.remove(); toast('PDF could not be made — use 🖨 Save as PDF','err'); if(done) done(false); }
  });
}
/**
 * 💬 WhatsApp in the Quotation:
 *  1. not saved / changed since the last save → saved first (so the PDF has the right QT number)
 *  2. WhatsApp chat of the customer opens with the message
 *  3. the quotation PDF is downloaded automatically → attach it in WhatsApp
 */
function quoteWa(){
  if(!QD||needMe()) return;
  var p=waPhone(QD.enq.phone); if(!p) return toast('No WhatsApp number for this customer','err');
  if(!qItems().length) return toast('Add at least one line to the quotation','err');
  var w=window.open('about:blank','_blank');            // opened now (on the click) so the browser does not block it
  var msg='Dear '+QD.enq.customer+',\n\nPlease find the attached quotation from *'+(B.settings.company_name||'Megatronics')+', Hubli*.\n\nFor any queries, feel free to call us.\n\nThank you!';
  var sent=false;
  var go=function(){
    sent=true;
    var url='https://wa.me/'+p+'?text='+encodeURIComponent(msg);
    if(w&&!w.closed) w.location.href=url; else window.open(url,'_blank');
    api('logWa',[QD.enq.enqNo,'QUOTE_WA',p,me()],null,null,true);
    downloadQuotePdf();
  };
  if(QD.snap!==null&&QD.snap===qSnap()) go();           // already saved, nothing changed
  else {
    toast('Saving the quotation first…','info'); qSaveNow($('qWaBtn'),go);
    setTimeout(function(){ if(!sent&&w&&!w.closed) w.close(); },20000);    // save failed → close the empty window again
  }
}

// ═══════════════════════════════════════════════════════════════════
//  FOLLOW UP (enquiry) and CRM FOLLOW UP (after delivery)
// ═══════════════════════════════════════════════════════════════════
function fuHistory(rows){
  return rows.length?'<div class="hist"><b>📋 Previous follow-ups</b><div class="tw" style="margin-top:6px"><table><tr><th>#</th><th>Date &amp; Time</th><th>Type</th><th>Notes</th><th>Next</th><th>Rating</th><th>By</th></tr>'+
    rows.map(function(f,i){ return '<tr><td>'+(rows.length-i)+'</td><td class="nowrap">'+esc(f.at)+'</td><td>'+esc(f.type)+'</td><td>'+esc(f.notes)+'</td><td>'+esc(f.nextDate)+'</td><td>'+(f.rating?'⭐'.repeat(f.rating):'')+'</td><td>'+esc(f.by)+'</td></tr>'; }).join('')+'</table></div></div>':'';
}
function openFollowUp(no){
  if(needMe()) return;
  openModal('<div class="mh"><h2>📅 Follow Up — '+esc(no)+'</h2><button class="x" onclick="closeModal()">✕</button></div>'+
    '<div class="fg"><div class="f"><label>Follow Up Type</label><select id="fuT">'+opts(['Call','WhatsApp','Visit','Email'],'Call')+'</select></div>'+
    '<div class="f"><label>Next Follow-up Date</label><input type="date" id="fuN"></div><div class="f full"><label>Remarks / Notes <span class="req">*</span></label><textarea id="fuR" maxlength="500" placeholder="e.g. Customer interested, will confirm tomorrow…"></textarea></div></div>'+
    '<div class="acts"><button class="btn l" onclick="closeModal()">Cancel</button><button class="btn p" id="fuGo">Save Follow Up</button></div><div id="fuH"></div>','md');
  api('getFollowUps',[no],function(r){ if($('fuH')) $('fuH').innerHTML=fuHistory(r.rows); },null,true);
  $('fuGo').onclick=function(){
    if(!$('fuR').value.trim()) return toast('Remarks / Notes are required','err');
    api('saveFollowUp',[no,{type:$('fuT').value,notes:$('fuR').value,nextDate:$('fuN').value},me()],function(){ closeModal(); reload(); },this);
  };
}
function openCrm(orderNo){
  if(needMe()) return;
  var rating=0;
  openModal('<div class="mh"><h2>📅 Follow-Up / Rating — '+esc(orderNo)+'</h2><button class="x" onclick="closeModal()">✕</button></div>'+
    '<div class="fg"><div class="f"><label>Follow-Up Type</label><select id="cT">'+opts(['Call','WhatsApp','Visit','Other'],'Call')+'</select></div>'+
    '<div class="f"><label>Next Follow-up Date</label><input type="date" id="cN"></div>'+
    '<div class="f full"><label>Notes <span class="req">*</span></label><textarea id="cR" maxlength="500" placeholder="What was discussed…"></textarea></div>'+
    '<div class="f"><label>Rating</label><div class="stars" id="cS">'+[1,2,3,4,5].map(function(n){ return '<span data-n="'+n+'">★</span>'; }).join('')+'</div></div></div>'+
    '<div class="acts"><button class="btn l" onclick="closeModal()">Cancel</button><button class="btn p" id="cGo">Save</button></div><div id="cH"></div>','md');
  document.querySelectorAll('#cS span').forEach(function(s){ s.onclick=function(){ rating=+s.getAttribute('data-n'); document.querySelectorAll('#cS span').forEach(function(x){ x.classList.toggle('on',+x.getAttribute('data-n')<=rating); }); }; });
  api('getFollowUps',[orderNo],function(r){ if($('cH')) $('cH').innerHTML=fuHistory(r.rows); },null,true);
  $('cGo').onclick=function(){
    if(!$('cR').value.trim()) return toast('Notes are required','err');
    api('saveCrmFollowUp',[orderNo,{type:$('cT').value,notes:$('cR').value,rating:rating,nextDate:$('cN').value},me()],function(){ closeModal(); reload(); },this);
  };
}

// ═══════════════════════════════════════════════════════════════════
//  ACCOUNT of one order: payments, delivered, bill on WhatsApp
// ═══════════════════════════════════════════════════════════════════
var CUR=null;
function openAccount(orderNo){
  openModal('<div class="muted">Loading '+esc(orderNo)+'…</div>','md');
  api('getOrder',[orderNo],function(r){
    var o=r.order, paid=r.payments.reduce(function(t,p){ return t+p.amount; },0), can=o.status==='Cancelled', bal=can?0:Math.max(0,o.total-paid);
    CUR={o:o,paid:paid,bal:bal,payments:r.payments};
    openModal('<div class="mh"><h2>'+esc(o.customer)+' <span class="small muted">'+esc(o.phone)+'</span></h2><button class="x" onclick="closeModal()">✕</button></div>'+
      '<div class="bar"><b>'+esc(o.orderNo)+'</b> · '+esc(o.type)+' · <a class="lnk" onclick="openEnq('+jsq(o.enqNo)+')">'+esc(o.enqNo)+'</a> · <span class="bd '+(o.status==='Delivered'?'ok':o.status==='Cancelled'?'bad':'wn')+'">'+esc(o.status)+'</span><span class="sp"></span>'+
      (o.status!=='Delivered'&&o.status!=='Cancelled'?'<button class="btn g s" onclick="accDelivered()">✅ Mark Delivered</button>':'')+
      (o.status!=='Cancelled'?'<button class="btn l s" onclick="editOrder('+jsq(o.orderNo)+')">📦 Edit Order</button>':'')+
      '<button class="btn l s" onclick="openEnquiryForm('+jsq(o.enqNo)+')">✏️ Edit Enq</button><button class="btn w s" onclick="billWa()">📲 WA Bill</button>'+(bal>0?'<button class="btn o s" onclick="balWa()">🔔 Balance reminder</button>':'')+
      '<button class="btn l s" onclick="printBill()">🖨 PDF</button></div>'+
      '<div class="kpis"><div class="kpi"><div class="n">'+rs(o.total)+'</div><div class="l">Total Billed</div></div><div class="kpi g"><div class="n">'+rs(paid)+'</div><div class="l">Received</div></div>'+
      '<div class="kpi '+(bal>0?'r':'g')+'"><div class="n">'+rs(bal)+'</div><div class="l">Balance</div></div></div>'+
      '<div class="sec">Items</div><div class="tw"><table><tr><th>#</th><th>Product</th><th>Qty</th><th>Rate</th><th class="r">Amount</th><th>Purchase</th></tr>'+
        o.items.map(function(i,k){ return '<tr><td>'+(k+1)+'</td><td>'+esc(i.product)+'</td><td>'+fmt(i.qty)+'</td><td>'+fmt(i.amount)+'</td><td class="r">'+fmt(i.qty*i.amount)+'</td><td class="small">'+esc(i.purchaseStatus)+'</td></tr>'; }).join('')+'</table></div>'+
      (can?'<div class="alert bad">❌ This order is Cancelled — no payment can be added. To use it again, set its Status back to Pending in the Orders list.</div>':'')+
      '<div class="sec"'+(can?' style="display:none"':'')+'>💳 Add Payment</div><div class="fg"'+(can?' style="display:none"':'')+'><div class="f"><label>Date <span class="req">*</span></label><input type="date" id="pD" value="'+todayYmd()+'"></div>'+
        '<div class="f"><label>Amount (₹) <span class="req">*</span></label><input type="number" id="pA" min="1" step="any" placeholder="'+(bal>0?bal:'')+'"></div>'+
        '<div class="f"><label>Mode <span class="req">*</span></label><select id="pM">'+opts(B.lists.paymentModes,'','— Select —')+'</select></div>'+
        '<div class="f"><label>Remarks</label><input id="pR" maxlength="200" placeholder="Advance / balance / ref no."></div></div>'+
        '<div class="acts"'+(can?' style="display:none"':'')+'><button class="btn g" id="pGo">Save Payment</button></div>'+
      '<div class="sec">Payment History</div><div class="tw"><table><tr><th>#</th><th>Date</th><th class="r">Amount</th><th>Mode</th><th>By</th><th>Remarks</th><th>Saved at</th></tr>'+
        (r.payments.map(function(p,k){ return '<tr><td>'+(k+1)+'</td><td>'+esc(p.date)+'</td><td class="r green"><b>'+rs(p.amount)+'</b></td><td>'+esc(p.mode)+'</td><td>'+esc(p.by)+'</td><td>'+esc(p.note)+'</td><td class="small">'+esc(p.at)+'</td></tr>'; }).join('')||'<tr><td colspan="7" class="muted">No payments yet</td></tr>')+'</table></div>'+
      '<div class="sec">✅ FMS — Planned / Actual / Delay</div>'+timelineTable(r.tasks),'md');
    $('pGo').onclick=function(){
      if(needMe()) return;
      if(!(parseFloat($('pA').value)>0)) return toast('Enter the amount','err');
      if(!$('pM').value) return toast('Choose the payment mode','err');
      api('addPayment',[o.orderNo,{date:$('pD').value,amount:$('pA').value,mode:$('pM').value,remarks:$('pR').value},me()],function(){ openAccount(o.orderNo); if(PAGE!=='tasks') reload(); else refreshTaskCount(); },this,false,true);   // no WhatsApp pop-up in Accounts
    };
  },null,true);
}
function accDelivered(){ if(needMe()) return; if(!confirm('Mark '+CUR.o.orderNo+' as Delivered? This can not be undone.')) return;
  api('updateOrder',[CUR.o.orderNo,'status','Delivered',me()],function(){ openAccount(CUR.o.orderNo); reload(); },null,false,true); }
function billText(){
  var o=CUR.o, c=B.settings.company_name||'Megatronics';
  return 'Dear *'+o.customer+'*,\n\nHere is your payment summary from *'+c+', Hubli*:\n\n*Order:* '+o.orderNo+' ('+o.enqNo+')\n*Total Billed:* ₹'+fmt(o.total)+'\n*Received:* ₹'+fmt(CUR.paid)+'\n*Balance Due:* ₹'+fmt(CUR.bal)+
    '\n\n*Payments:*'+(CUR.payments.length?CUR.payments.map(function(p,i){ return '\n  '+(i+1)+'. '+p.date+' — ₹'+fmt(p.amount)+' ('+p.mode+')'; }).join(''):'\n  (No payments recorded yet)')+'\n\nThank you for your business!\n*'+c+', Hubli*';
}
function billWa(){ if(needMe()) return; if(openWa(CUR.o.phone,billText())) api('logWa',[CUR.o.orderNo,'BILL_WA',waPhone(CUR.o.phone),me()],null,null,true); }
function balWa(){
  if(needMe()) return; var o=CUR.o, c=B.settings.company_name||'Megatronics';
  var msg='Dear '+o.customer+',\n\nThis is a friendly reminder from *'+c+', Hubli*.\n\nOrder No: '+o.orderNo+'\nTotal Billed: ₹'+fmt(o.total)+'\nAmount Received: ₹'+fmt(CUR.paid)+'\nBalance Due: ₹'+fmt(CUR.bal)+'\n\nKindly arrange the payment at your earliest convenience.\n\nThank you! 🙏';
  if(openWa(o.phone,msg)) api('logWa',[o.orderNo,'BAL_WA',waPhone(o.phone),me()],null,null,true);
}
function printBill(){
  var o=CUR.o, s=B.settings;
  $('printArea').innerHTML='<div class="qbox"><div class="co">'+esc(s.company_name)+'</div><div class="addr">'+esc(s.company_address)+' | Payment Summary</div><div class="qt">PAYMENT SUMMARY</div>'+
    '<p><b>Customer:</b> '+esc(o.customer)+' ('+esc(o.phone)+')<br><b>Order:</b> '+esc(o.orderNo)+' &nbsp; <b>Enquiry:</b> '+esc(o.enqNo)+'<br><b>Date:</b> '+esc(B.today)+'</p>'+
    '<table><tr><th>Summary</th><th>Amount (Rs.)</th></tr><tr><td>Total Billed</td><td class="r">'+fmt(o.total)+'</td></tr><tr><td>Amount Received</td><td class="r">'+fmt(CUR.paid)+'</td></tr><tr><td><b>Balance Due</b></td><td class="r"><b>'+fmt(CUR.bal)+'</b></td></tr></table>'+
    '<p><b>Payment History</b></p><table><tr><th>#</th><th>Date</th><th>Amount</th><th>Mode</th><th>Recorded By</th></tr>'+CUR.payments.map(function(p,i){ return '<tr><td>'+(i+1)+'</td><td>'+esc(p.date)+'</td><td class="r">'+fmt(p.amount)+'</td><td>'+esc(p.mode)+'</td><td>'+esc(p.by)+'</td></tr>'; }).join('')+'</table>'+
    '<p class="c" style="margin-top:18px">Thank you for your business — '+esc(s.company_name)+', Hubli</p></div>';
  window.print();
}

// ═══════════════════════════════════════════════════════════════════
//  EDIT ORDER ITEMS
// ═══════════════════════════════════════════════════════════════════
function editOrder(orderNo){
  if(needMe()) return;
  api('getOrder',[orderNo],function(r){
    var o=r.order;
    openModal('<div class="mh"><h2>✏️ Edit Order '+esc(o.orderNo)+'</h2><button class="x" onclick="closeModal()">✕</button></div>'+
      '<div class="fg"><div class="f"><label>Customer Name</label><input id="oN" maxlength="120" value="'+esc(o.customer)+'"></div><div class="f"><label>Phone</label><input id="oP" maxlength="20" value="'+esc(o.phone)+'"></div>'+
      '<div class="f"><label>Place</label><input id="oPl" maxlength="120" value="'+esc(o.place)+'"></div><div class="f"><label>Order Type</label><input value="'+esc(o.type)+'" readonly></div></div>'+
      '<div class="sec">Products / Items</div><div class="tw"><table><thead><tr><th>Sl</th><th>Product Name</th><th>Qty</th><th>Amount (₹)</th><th>Total (₹)</th><th>Stock</th><th>Notes</th><th></th></tr></thead><tbody id="itBody"></tbody></table></div><div id="itGrand" class="r" style="margin-top:6px"></div>'+
      '<button class="btn l s" style="margin-top:6px" onclick="addItem()">+ Add Item</button><p class="small muted">Removed lines are kept in the history (never deleted).</p>'+
      '<div class="acts"><button class="btn l" onclick="closeModal()">Cancel</button><button class="btn p" id="oSave">💾 Save Changes</button></div>','');
    o.items.forEach(function(i){ addItem({product:i.product,qty:i.qty,amount:i.amount,notes:''}); $('itBody').lastChild.setAttribute('data-id',i.id); });
    $('oSave').onclick=function(){
      imsCheck();                                                 // IMS spelling for IMS products (other products allowed)
      var items=[]; document.querySelectorAll('#itBody tr').forEach(function(tr){ var p=tr.querySelector('.ip').value.trim(); if(p) items.push({id:tr.getAttribute('data-id')||'',product:p,qty:tr.querySelector('.iq').value,amount:tr.querySelector('.ia').value}); });
      if(!items.length) return toast('Add at least one product','err');
      api('editOrderItems',[o.orderNo,{customer:$('oN').value,phone:$('oP').value,place:$('oPl').value,items:items},me()],function(){ closeModal(); reload(); },this);
    };
  },null,true);
}

// ═══════════════════════════════════════════════════════════════════
//  DAILY REPORT
// ═══════════════════════════════════════════════════════════════════
var RP={from:todayYmd(),to:todayYmd()}, REP=null;
function rpShort(k){
  var t=new Date(Date.now()+330*60000), y=t.getUTCFullYear(), m=t.getUTCMonth(), d=t.getUTCDate(), dow=(t.getUTCDay()+6)%7, f=function(x){ return x.toISOString().slice(0,10); };
  var map={today:[new Date(Date.UTC(y,m,d)),new Date(Date.UTC(y,m,d))],yesterday:[new Date(Date.UTC(y,m,d-1)),new Date(Date.UTC(y,m,d-1))],week:[new Date(Date.UTC(y,m,d-dow)),new Date(Date.UTC(y,m,d))],
           month:[new Date(Date.UTC(y,m,1)),new Date(Date.UTC(y,m,d))],lastmonth:[new Date(Date.UTC(y,m-1,1)),new Date(Date.UTC(y,m,0))],year:[new Date(Date.UTC(y,0,1)),new Date(Date.UTC(y,m,d))]}[k];
  RP={from:f(map[0]),to:f(map[1])}; pgReport();
}
function pgReport(){
  $('app').innerHTML=head('Business Report','<button class="btn g s" onclick="printReport()">🖨 Print / PDF</button><button class="btn l s" onclick="reportExcel()">📊 Excel</button><button class="btn w s" onclick="reportWa()">📲 Send to Owner</button>')+
    '<div class="card"><div class="bar"><label class="small">From <input type="date" id="rF" value="'+RP.from+'"></label><label class="small">To <input type="date" id="rT" value="'+RP.to+'"></label>'+
    '<button class="btn p s" onclick="RP={from:$(\'rF\').value,to:$(\'rT\').value};pgReport()">Load</button>'+
    [['today','Today'],['yesterday','Yesterday'],['week','This Week'],['month','This Month'],['lastmonth','Last Month'],['year','This Year']].map(function(x){ return '<button class="pill" onclick="rpShort(\''+x[0]+'\')">'+x[1]+'</button>'; }).join('')+
    '</div></div><div id="rBody" class="card muted">Loading…</div>';
  api('getReport',[RP.from,RP.to],function(r){ REP=r; $('rBody').className='card'; $('rBody').innerHTML=reportHtml(r); },null,true);
}
function reportHtml(r){
  var s=r.summary, k=function(n,l,c){ return '<div class="kpi '+(c||'')+'"><div class="n">'+n+'</div><div class="l">'+l+'</div></div>'; };
  var pendT=function(type){ var l=r.pending.filter(function(p){ return p.type===type; });
    return '<div class="sec">'+(type==='Regular'?'📦':'🎁')+' '+type+' Orders ('+l.length+')</div><div class="tw"><table><tr><th>Order No.</th><th>Customer</th><th>Product</th><th>Qty</th><th>In Store</th><th>To Order</th><th>Status</th><th>ETA</th></tr>'+
      (l.map(function(p){ return '<tr><td>'+esc(p.orderNo)+'</td><td>'+esc(p.customer)+'</td><td>'+esc(p.product)+'</td><td>'+fmt(p.qty)+'</td><td>'+fmt(p.inStore)+'</td><td class="red"><b>'+fmt(p.toOrder)+'</b></td><td class="'+(p.status==='To order'?'red':'orange')+'">'+esc(p.status)+'</td><td>'+esc(p.eta)+'</td></tr>'; }).join('')||'<tr><td colspan="8" class="muted">Nothing pending</td></tr>')+'</table></div>'; };
  return '<h3 style="margin-top:0">📊 Business Report <span class="muted small">'+esc(r.from)+(r.from!==r.to?' to '+esc(r.to):'')+'</span></h3>'+
    '<div class="kpis">'+k(s.enquiries,'New Enquiries')+k(s.orders,'Orders Placed','v')+k(rs(s.advance),'Payments Received','g')+k(s.delivered+' ('+rs(s.deliveredValue)+')','Delivered','g')+'</div>'+
    '<div class="sec">✅ FMS — Steps per person</div><div class="tw"><table><tr><th>Person</th><th>Done</th><th>On time</th><th>Late</th><th>Hours late</th><th>Pending now</th><th>Late now</th><th>Score</th></tr>'+
      (r.fms.map(function(x){ return '<tr><td><b>'+esc(x.who)+'</b></td><td>'+x.done+'</td><td class="green">'+x.onTime+'</td><td class="red">'+x.late+'</td><td>'+x.delayHrs+'</td><td>'+x.pending+'</td><td>'+(x.lateNow?'<b class="red">'+x.lateNow+'</b>':0)+'</td><td>'+(x.score==null?'—':x.score+'%')+'</td></tr>'; }).join('')||'<tr><td colspan="8" class="muted">No steps</td></tr>')+'</table></div>'+
    '<div class="sec red">🔴 Late tasks right now ('+r.lateTasks.length+')</div><div class="tw"><table><tr><th>Person</th><th>Ref</th><th>Customer</th><th>Step</th><th>Planned</th><th>Late by (h)</th></tr>'+
      (r.lateTasks.map(function(t){ return '<tr><td><b>'+esc(t.who)+'</b></td><td>'+esc(t.refNo)+'</td><td>'+esc(t.customer)+'</td><td>'+t.stepNo+'. '+esc(t.what)+'</td><td>'+esc(t.planned)+'</td><td class="red"><b>'+t.lateBy+'</b></td></tr>'; }).join('')||'<tr><td colspan="6" class="muted">No late tasks 🎉</td></tr>')+'</table></div>'+
    (r.doneLate.length?'<div class="sec">⏱ Finished late in this period ('+r.doneLate.length+')</div><div class="tw"><table><tr><th>Person</th><th>Ref</th><th>Step</th><th>Planned</th><th>Actual</th><th>Delay (h)</th></tr>'+
      r.doneLate.map(function(t){ return '<tr><td>'+esc(t.who)+'</td><td>'+esc(t.refNo)+'</td><td>'+t.stepNo+'. '+esc(t.what)+'</td><td>'+esc(t.planned)+'</td><td>'+esc(t.actual)+'</td><td class="red">+'+t.delay+'</td></tr>'; }).join('')+'</table></div>':'')+
    (r.calls&&r.calls.length?'<div class="sec">📞 Calls (Nodzo) per staff</div><div class="tw"><table><tr><th>Staff</th><th>Total</th><th>Incoming</th><th>Outgoing</th><th>Missed</th><th>No answer</th><th>Talk (min)</th><th>Customers</th></tr>'+
      r.calls.map(function(x){ return '<tr><td><b>'+esc(x.staff)+'</b></td><td>'+x.total+'</td><td class="green">'+x.incoming+'</td><td>'+x.outgoing+'</td><td class="red">'+x.missed+'</td><td class="orange">'+x.noAnswer+'</td><td>'+x.talkMin+'</td><td>'+x.customers+'</td></tr>'; }).join('')+'</table></div>':'')+
    '<div class="sec">📋 Enquiry Details ('+r.enquiries.length+')</div><div class="tw"><table><tr><th>#</th><th>Date</th><th>Enq No.</th><th>Customer</th><th>Phone</th><th>Staff</th><th>Status</th><th>Products</th></tr>'+
      (r.enquiries.map(function(e,i){ return '<tr><td>'+(i+1)+'</td><td>'+esc(e.date)+'</td><td>'+esc(e.enqNo)+'</td><td>'+esc(e.customer)+'</td><td>'+esc(e.phone)+'</td><td>'+esc(e.staff)+'</td><td>'+esc(e.status)+'</td><td class="small">'+esc(e.items)+'</td></tr>'; }).join('')||'<tr><td colspan="8" class="muted">No enquiries</td></tr>')+'</table></div>'+
    '<div class="sec">👥 Sales Co-ordinator Performance</div><div class="tw"><table><tr><th>Staff</th><th>Enq</th><th>F-Up</th><th>Quot</th><th>Total</th></tr>'+
      r.staff.map(function(x){ return '<tr><td>'+esc(x.staff)+'</td><td>'+x.enq+'</td><td>'+x.fu+'</td><td>'+x.quot+'</td><td><b>'+x.total+'</b></td></tr>'; }).join('')+'</table></div>'+
    '<div class="sec">🛒 Pending Procurement List</div>'+pendT('Regular')+pendT('Package');
}
function printReport(){ if(!REP) return; $('printArea').innerHTML='<div style="padding:10px">'+reportHtml(REP)+'</div>'; window.print(); }
function reportWa(){
  if(!REP) return; if(needMe()) return;
  var ow=B.settings.owner_whatsapp; if(!ow) return toast('Add the Owner WhatsApp number in Setup → Company & Lists','err');
  var r=REP, s=r.summary;
  var msg='📊 *'+(B.settings.company_name||'Megatronics')+' — Business Report*\n'+r.from+(r.from!==r.to?' to '+r.to:'')+'\n━━━━━━━━━━━━━━━━\n'+
    '📋 New Enquiries: *'+s.enquiries+'*\n📦 Orders: *'+s.orders+'* (Reg '+s.regular+' | Pkg '+s.package+')\n💰 Payments: *₹'+fmt(s.advance)+'*\n✅ Delivered: *'+s.delivered+'* (₹'+fmt(s.deliveredValue)+')\n'+
    (r.calls&&r.calls.length?'📞 Calls: *'+r.calls.reduce(function(t,x){ return t+x.total; },0)+'* (missed '+r.calls.reduce(function(t,x){ return t+x.missed; },0)+')\n':'')+
    '━━━━━━━━━━━━━━━━\n*FMS (done / on time / late now)*\n'+r.fms.map(function(x){ return '• '+x.who+': '+x.done+' / '+x.onTime+' / '+(x.lateNow?'🔴'+x.lateNow:'0')+(x.score!=null?' ('+x.score+'%)':''); }).join('\n')+
    (r.lateTasks.length?'\n━━━━━━━━━━━━━━━━\n🔴 *Late now ('+r.lateTasks.length+')*\n'+r.lateTasks.slice(0,25).map(function(t){ return '• '+t.who+': '+t.refNo+' '+t.what+' (+'+t.lateBy+'h)'; }).join('\n'):'')+
    '\n━━━━━━━━━━━━━━━━\n🛒 Pending procurement: '+r.pending.length+' items';
  if(openWa(ow,msg)) api('logWa',['','REPORT_WA',waPhone(ow),me()],null,null,true);
}

// ═══════════════════════════════════════════════════════════════════
//  EXCEL (opens in Excel; one sheet per table)
// ═══════════════════════════════════════════════════════════════════
function xmlEsc(v){ return String(v==null?'':v).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;'); }
function excelFile(name,sheets){
  var x='<?xml version="1.0"?><?mso-application progid="Excel.Sheet"?><Workbook xmlns="urn:schemas-microsoft-com:office:spreadsheet" xmlns:ss="urn:schemas-microsoft-com:office:spreadsheet">'+
    '<Styles><Style ss:ID="h"><Font ss:Bold="1" ss:Color="#FFFFFF"/><Interior ss:Color="#1A4FA0" ss:Pattern="Solid"/></Style></Styles>';
  Object.keys(sheets).forEach(function(sn){
    var rows=sheets[sn]||[], cols=rows.length?Object.keys(rows[0]):['(empty)'];
    x+='<Worksheet ss:Name="'+xmlEsc(sn.slice(0,31))+'"><Table><Row>'+cols.map(function(c){ return '<Cell ss:StyleID="h"><Data ss:Type="String">'+xmlEsc(c)+'</Data></Cell>'; }).join('')+'</Row>'+
      rows.map(function(r){ return '<Row>'+cols.map(function(c){ var v=r[c], n=typeof v==='number'||(typeof v==='string'&&/^-?\d+(\.\d+)?$/.test(v)&&v.length<15&&!/^0\d/.test(v));
        return '<Cell><Data ss:Type="'+(n?'Number':'String')+'">'+xmlEsc(v)+'</Data></Cell>'; }).join('')+'</Row>'; }).join('')+'</Table></Worksheet>';
  });
  x+='</Workbook>';
  var a=document.createElement('a'); a.href=URL.createObjectURL(new Blob([x],{type:'application/vnd.ms-excel'})); a.download=name; document.body.appendChild(a); a.click();
  setTimeout(function(){ URL.revokeObjectURL(a.href); a.remove(); },2000);
}
function exportExcel(){ toast('Preparing Excel…','info'); api('exportAll',[],function(r){ excelFile('Megatronics_Data_'+todayYmd()+'.xls',r.sheets); toast('Excel downloaded','ok'); },null,true); }
function reportExcel(){
  if(!REP) return; var r=REP;
  excelFile('Report_'+RP.from+'_'+RP.to+'.xls',{Summary:[r.summary],FMS_People:r.fms,Late_Now:r.lateTasks.map(function(t){ return {who:t.who,ref:t.refNo,customer:t.customer,step:t.stepNo+'. '+t.what,planned:t.planned,late_hrs:t.lateBy}; }),
    Enquiries:r.enquiries,Staff:r.staff,Calls:r.calls||[],Procurement:r.pending});
}
