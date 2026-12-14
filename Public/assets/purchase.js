/* ═══════════════════════════════════════════════════════════════════════
   MEGATRONICS — screens (part 4: PURCHASE)
   • Every item with Purchase Status "To order" in Regular + Package Orders
   • Select 1 or more → Vendor name + Expected date → Generate PO (auto number,
     first one PO0007) → PDF opens to save / print
   • The items become "Ordered" with Stock ETA = Expected date (done on the server,
     all-or-nothing) and the order FMS moves on
   • All POs made are listed with a ⬇ PDF button to download again
   Needs screens.js (helpers) loaded first.
   ═══════════════════════════════════════════════════════════════════════ */

var PUR=null;        // data from the server: {toOrder, pos, vendors, nextPo}
var PSEL={};         // selected order-item ids → true
var PQ='';           // search text

/** The Purchase page. */
function pgPurchase(){
  $('app').innerHTML=head('Purchase')+
    '<div class="card"><h3 style="margin-top:0">🛒 To order — from Regular &amp; Package Orders</h3>'+
      '<div class="bar"><input id="pQ" placeholder="🔍 Product / order / customer…" value="'+esc(PQ)+'" style="flex:1;min-width:200px">'+
      '<span class="sp"></span><button class="btn p" id="poMake" onclick="openPoForm()">🧾 Make PO</button></div>'+
      '<div class="tw"><table><thead><tr><th style="width:34px"><input type="checkbox" id="pAll" title="Select all shown"></th>'+
      '<th>Order No.</th><th>Type</th><th>Order Date</th><th>Customer</th><th>Model / Product</th><th>To Order Qty</th><th>Staff</th></tr></thead>'+
      '<tbody id="pBody"><tr><td colspan="8" class="muted">Loading…</td></tr></tbody></table></div></div>'+
    '<div class="card"><h3 style="margin-top:0">🧾 Purchase Orders made</h3>'+
      '<div class="tw"><table><thead><tr><th>PO No.</th><th>Date</th><th>Vendor</th><th>Expected Date</th><th>Items</th><th>Total</th><th>Made by</th><th>PDF</th></tr></thead>'+
      '<tbody id="poBody"><tr><td colspan="8" class="muted">Loading…</td></tr></tbody></table></div></div>';
  var t; $('pQ').oninput=function(){ clearTimeout(t); t=setTimeout(function(){ PQ=$('pQ').value.trim(); drawPurchase(); },200); };
  $('pAll').onchange=function(){ var on=this.checked; purRows().forEach(function(r){ if(on) PSEL[r.id]=true; else delete PSEL[r.id]; }); drawPurchase(); };
  if(kept('pur')){ PUR=kept('pur'); drawPurchase(); }
  loadPurchase();
}
function loadPurchase(){
  api('getPurchase',[],function(r){
    keep('pur',r); if(PAGE!=='pur') return; PUR=r;
    var ok={}; (r.toOrder||[]).forEach(function(x){ ok[x.id]=1; });
    Object.keys(PSEL).forEach(function(id){ if(!ok[id]) delete PSEL[id]; });     // already ordered by someone else → unselect
    drawPurchase();
  },null,true);
}
/** Rows matching the search box. */
function purRows(){
  var q=PQ.toLowerCase();
  return ((PUR&&PUR.toOrder)||[]).filter(function(r){ return !q||(r.product+' '+r.orderNo+' '+r.enqNo+' '+r.customer+' '+r.staff).toLowerCase().indexOf(q)>=0; });
}
function drawPurchase(){
  if(!$('pBody')||!PUR) return;
  var rows=purRows();
  $('pBody').innerHTML=rows.length?rows.map(function(r){
    return '<tr'+(PSEL[r.id]?' class="sel"':'')+'><td class="c"><input type="checkbox" '+(PSEL[r.id]?'checked ':'')+'onchange="pTick('+r.id+',this.checked)"></td>'+
      '<td class="nowrap"><b>'+esc(r.orderNo)+'</b><div class="small muted">'+esc(r.enqNo)+'</div></td><td>'+esc(r.type)+'</td><td class="nowrap">'+esc(r.date)+'</td>'+
      '<td>'+esc(r.customer)+'</td><td><b>'+esc(r.product)+'</b></td><td class="c"><b class="red">'+fmt(r.toOrder)+'</b>'+(r.toOrder!==r.qty?'<div class="small muted">of '+fmt(r.qty)+'</div>':'')+'</td><td>'+esc(r.staff)+'</td></tr>';
  }).join(''):'<tr><td colspan="8" class="muted">'+((PUR.toOrder||[]).length?'Nothing matches the search.':'✅ Nothing to order — every item is Ordered or Available.')+'</td></tr>';
  var n=Object.keys(PSEL).length;
  $('poMake').innerHTML='🧾 Make PO'+(n?' ('+n+' selected)':''); $('poMake').disabled=!n;
  $('pAll').checked=rows.length>0&&rows.every(function(r){ return PSEL[r.id]; });
  $('poBody').innerHTML=(PUR.pos||[]).length?PUR.pos.map(function(p,i){
    return '<tr><td><b>'+esc(p.poNo)+'</b></td><td class="nowrap">'+esc(p.date)+'</td><td>'+esc(p.vendor)+'</td><td class="nowrap">'+esc(p.expectedDate)+'</td>'+
      '<td>'+p.lines.map(function(l){ return esc(l.model)+' <span class="muted">x'+fmt(l.qty)+'</span>'; }).join('<br>')+'</td>'+
      '<td class="nowrap">'+(p.total?rs(p.total):'—')+'</td><td>'+esc(p.by)+'<div class="small muted">'+esc(p.at)+'</div></td>'+
      '<td><button class="btn p s" onclick="printPo(PUR.pos['+i+'])">⬇ PDF</button></td></tr>';
  }).join(''):'<tr><td colspan="8" class="muted">No Purchase Orders yet.</td></tr>';
}
function pTick(id,on){ if(on) PSEL[id]=true; else delete PSEL[id]; drawPurchase(); }

// ── PO form ─────────────────────────────────────────────────────────────
var POF=null;   // lines being prepared: [{product, itemIds, need, from}]

/** Opens the PO form for the selected items (same product from several orders = one line). */
function openPoForm(){
  if(needMe()) return;
  var sel=((PUR&&PUR.toOrder)||[]).filter(function(r){ return PSEL[r.id]; });
  if(!sel.length) return toast('Select at least one item (tick the box)','err');
  var by={}, lines=[];
  sel.forEach(function(r){
    var k=String(r.product).trim().toLowerCase();
    if(!by[k]){ by[k]={product:r.product,itemIds:[],need:0,from:[]}; lines.push(by[k]); }
    by[k].itemIds.push(r.id); by[k].need+=r.toOrder; by[k].from.push(r.orderNo+' ('+fmt(r.toOrder)+')');
  });
  POF=lines;
  var S=B.settings||{}, vend=(PUR.vendors||[]);
  openModal('<div class="mh"><h2>🧾 New Purchase Order</h2><button class="x" onclick="closeModal()">✕</button></div>'+
    '<div class="po edit">'+poTop(S)+
      '<div class="pogrid"><div>'+
        '<b>TO:</b>'+
        '<div class="f"><label>Vendor name *</label><input id="poV" list="vendList" maxlength="100" placeholder="Vendor / supplier name"></div>'+
        '<datalist id="vendList">'+vend.map(function(v){ return '<option value="'+esc(v.vendor)+'">'; }).join('')+'</datalist>'+
        '<div class="f"><label>Address</label><input id="poA" maxlength="300"></div>'+
        '<div class="f"><label>Phone No.</label><input id="poP" maxlength="20" inputmode="tel"></div>'+
      '</div><div>'+
        '<div><b>PO#:</b> '+esc(PUR.nextPo||'(auto)')+' <span class="small muted">(given when you press Generate)</span></div>'+
        '<div><b>DATE:</b> '+esc(B.today||ymdToDmy(todayYmd()))+'</div>'+
        '<div class="f"><label>Booking date</label><input id="poB" type="date" value="'+todayYmd()+'"></div>'+
        '<div class="f"><label>Expected date * (Stock ETA)</label><input id="poE" type="date" min="'+todayYmd()+'"></div>'+
      '</div></div>'+
      '<p>Dear Sir/ Madam, Mentioned below are the details for requested goods.</p>'+
      '<table class="pot"><thead><tr><th>SL.NO</th><th>MODEL</th><th>QTY</th><th>GST</th><th>Rate</th><th>Net Value</th></tr></thead><tbody id="poL">'+
      lines.map(function(l,i){
        return '<tr><td class="c">'+(i+1)+'</td><td><b>'+esc(l.product)+'</b><div class="small muted">for '+esc(l.from.join(', '))+'</div></td>'+
          '<td><input class="pq" type="number" min="1" step="any" value="'+l.need+'" style="width:70px"></td>'+
          '<td><select class="pg">'+[0,5,12,18,28].map(function(g){ return '<option'+(g===18?' selected':'')+'>'+g+'</option>'; }).join('')+'</select></td>'+
          '<td><input class="pr" type="number" min="0" step="any" placeholder="optional" style="width:100px"></td><td class="pn r"></td></tr>';
      }).join('')+'</tbody><tfoot><tr><td colspan="5" class="r"><b class="pored">TOTAL</b></td><td class="r"><b id="poT">—</b></td></tr></tfoot></table>'+
    '</div>'+
    '<div class="acts"><button class="btn l" onclick="closeModal()">Cancel</button><button class="btn g" id="poGo">✅ Generate PO &amp; Download</button></div>','xl');
  $('poL').querySelectorAll('input,select').forEach(function(el){ el.oninput=poCalc; el.onchange=poCalc; });
  poCalc();
  // a vendor used before → fill address & phone (only empty boxes)
  $('poV').onchange=function(){ var v=this.value.trim().toLowerCase(); vend.forEach(function(x){ if(String(x.vendor).toLowerCase()===v){ if(!$('poA').value) $('poA').value=x.address||''; if(!$('poP').value) $('poP').value=x.phone||''; } }); };
  $('poGo').onclick=poGenerate;
  $('poV').focus();
}
function poCalc(){
  var t=0;
  $('poL').querySelectorAll('tr').forEach(function(tr){ var n=(parseFloat(tr.querySelector('.pq').value)||0)*(parseFloat(tr.querySelector('.pr').value)||0); t+=n; tr.querySelector('.pn').textContent=n?fmt(n):''; });
  $('poT').textContent=t?rs(t):'—';
}
/** Check the form, save on the server, then open the PDF. */
function poGenerate(){
  if(needMe()) return;
  var vendor=$('poV').value.trim(), exp=$('poE').value, bk=$('poB').value;
  if(vendor.length<2){ $('poV').focus(); return toast('Enter the Vendor name','err'); }
  if(!exp){ $('poE').focus(); return toast('Choose the Expected date','err'); }
  if(exp<todayYmd()) return toast('Expected date can not be before today','err');
  if(bk&&exp<bk) return toast('Expected date can not be before the Booking date','err');
  var trs=$('poL').querySelectorAll('tr'), lines=[], bad='';
  POF.forEach(function(l,i){
    var q=trs[i].querySelector('.pq').value, r=trs[i].querySelector('.pr').value;
    if(!(parseFloat(q)>0)) bad=l.product;
    lines.push({itemIds:l.itemIds,qty:q,gst:trs[i].querySelector('.pg').value,rate:r});
  });
  if(bad) return toast('"'+bad+'": enter a Qty more than 0','err');
  if(!confirm('Generate the Purchase Order for '+vendor+'?\n\n'+POF.length+' line(s) · Expected '+ymdToDmy(exp)+'\nThe items will be marked "Ordered" in the order tabs.')) return;
  api('createPO',[{vendor:vendor,address:$('poA').value,phone:$('poP').value,bookingDate:bk,expectedDate:exp,lines:lines},me()],function(r){
    closeModal(); PSEL={};
    printPo(r.po);                        // download straight away
    loadPurchase(); refreshTaskCount();
  },$('poGo'));
}

// ── PO document (screen + PDF) — same layout as MEGATRONICS_Purchase_Order_Format ──
function poTop(S){
  return '<div class="poh1">'+esc(S.company_name||'MEGATRONICS')+'</div>'+
    '<div class="poadd">'+esc(S.company_address||'OPP. AAKAY INDUSTRIES STATION ROAD HUBLI-580020.')+'</div>'+
    '<div class="porow"><b>GSTIN: '+esc(S.company_gstin||'29AATFM3622K1ZQ')+'</b><b>MOB: '+esc(S.company_mobile||'7483918893')+'</b></div>'+
    '<div class="potitle">PURCHASE ORDER</div>';
}
function poHtml(p){
  var S=B.settings||{}, rows='', n=Math.max(10,p.lines.length);
  for(var i=0;i<n;i++){
    var l=p.lines[i];
    rows+=l?'<tr><td class="c">'+(i+1)+'</td><td>'+esc(l.model)+'</td><td class="c">'+fmt(l.qty)+'</td><td class="c">'+fmt(l.gst)+'%</td>'+
            '<td class="r">'+(l.rate?fmt(l.rate):'')+'</td><td class="r">'+(l.net?fmt(l.net):'')+'</td></tr>'
           :'<tr><td class="c">'+(i+1)+'</td><td></td><td></td><td></td><td></td><td></td></tr>';
  }
  return '<div class="po">'+poTop(S)+
    '<div class="pogrid"><div><b>TO:</b><br><b>NAME:</b> '+esc(p.vendor)+'<br><b>ADDRESS:</b> '+esc(p.address)+'<br><b>PHONE NO:</b> '+esc(p.phone)+'</div>'+
    '<div><b>PO#:</b> '+esc(p.poNo)+'<br><b>DATE:</b> '+esc(p.date)+'<br><b>BOOKING DATE:</b> '+esc(p.bookingDate)+'<br><b>EXPECTED DATE:</b> '+esc(p.expectedDate)+'</div></div>'+
    '<p>Dear Sir/ Madam, Mentioned below are the details for requested goods.</p>'+
    '<table class="pot"><thead><tr><th>SL.NO</th><th>MODEL</th><th>QTY</th><th>GST</th><th>Rate</th><th>Net Value</th></tr></thead><tbody>'+rows+'</tbody>'+
    '<tfoot><tr><td colspan="5" class="r"><b class="pored">TOTAL</b></td><td class="r"><b>'+(p.total?fmt(p.total):'')+'</b></td></tr></tfoot></table>'+
    '<div class="posign"><b>Vendor Acceptance &amp; Seal</b><b class="pored">For '+esc(S.company_name||'MEGATRONICS')+'</b></div>'+
    '<div class="pofoot"><span>'+esc(S.company_name||'MEGATRONICS')+' — Purchase Order</span><span>Page 1 of 1</span></div></div>';
}
/** Opens the browser's print window → choose "Save as PDF" to download. File name = "PO0007 Vendor". */
function printPo(p){
  if(!p) return;
  $('printArea').innerHTML=poHtml(p);
  var old=document.title; document.title=p.poNo+' '+p.vendor;
  setTimeout(function(){ window.print(); document.title=old; },150);
}
