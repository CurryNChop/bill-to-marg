// Bill to Marg: the shop's page. Talks to this server's /api/ and builds Marg files with core.js.
{
const $ = id => document.getElementById(id);
const M = window.MargCore;
const HEAD = [['supplier','Supplier'],['gstin','Supplier GSTIN'],['bill_no','Bill no.'],['bill_date','Bill date (DD-MM-YYYY)'],['bill_total','Grand total on bill']];
const COLS = [['pack','Pack'],['company','Company'],['hsn','HSN'],['batch','Batch'],['expiry','Expiry (MM/YY)'],['qty','Qty'],['free','Free'],['mrp','MRP'],['rate','Rate (before GST)'],['disc_pct','Disc %'],['gst_pct','GST %'],['amount','Amount on bill']];
const KEYS = ['name', ...COLS.map(c => c[0])];
const NUMS = new Set(['qty','free','mrp','rate','disc_pct','gst_pct','amount','bill_total']);
const SAMPLE = {supplier:'Shree Balaji Pharma Distributors',gstin:'09ABCDE1234F1Z5',bill_no:'SB/2412',bill_date:'20-12-2026',bill_total:'3423',items:[
  {name:'PARACETAMOL 650 TAB',pack:'1X15',company:'MICRO LABS',hsn:'3004',batch:'DL2504',expiry:'08/28',qty:'20',free:'2',mrp:'33.6',rate:'21.5',disc_pct:'0',gst_pct:'5',amount:'430'},
  {name:'AZITHROMYCIN 500 TAB',pack:'1X3',company:'CIPLA LTD',hsn:'3004',batch:'AZ6612',expiry:'03/28',qty:'30',free:'0',mrp:'119.5',rate:'78.2',disc_pct:'2',gst_pct:'12',amount:'2299.08'},
  {name:'ORS POWDER ORANGE',pack:'21GM',company:'FDC LTD',hsn:'3004',batch:'OR1190',expiry:'11/27',qty:'25',free:'5',mrp:'24',rate:'15.1',disc_pct:'0',gst_pct:'5',amount:'377.5'}]};
const blank = () => ({supplier:'',gstin:'',bill_no:'',bill_date:'',bill_total:'',items:[]});
const copy = o => JSON.parse(JSON.stringify(o));

let state = {bill: copy(SAMPLE), sample: true, editId: null, read: false, photos: [], takenAt: '', filter: 'open', dirty: false};
let newPhotos = [];          // Files picked on this phone, not yet sent
let bills = [];              // saved bills, newest first
let selected = new Set();
let busy = false, ctl = null;

const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const money = v => '₹' + M.r2(v).toLocaleString('en-IN', {minimumFractionDigits: 2, maximumFractionDigits: 2});
const when = iso => { const d = new Date(iso); return isNaN(d) ? '' : d.toLocaleString('en-IN', {day:'numeric', month:'short', hour:'numeric', minute:'2-digit'}); };
const field = (key, label, val, attrs) => `<label>${esc(label)}<input ${attrs} data-k="${key}" value="${esc(val)}" ${NUMS.has(key) ? 'inputmode="decimal"' : ''} autocomplete="off"></label>`;
const cleanBill = out => {
  const s = v => (v === null || v === undefined) ? '' : String(v);
  return {supplier: s(out?.supplier), gstin: s(out?.gstin), bill_no: s(out?.bill_no), bill_date: s(out?.bill_date), bill_total: s(out?.bill_total),
    items: (Array.isArray(out?.items) ? out.items : []).map(it => Object.fromEntries(KEYS.map(k => [k, s(it?.[k])])))};
};
function setStatus(id, t, err) { $(id).textContent = t; $(id).classList.toggle('err', !!err); }

// ---------- server ----------
const csrf = () => (document.cookie.match(/(?:^|; )csrftoken=([^;]+)/) || [])[1] || '';
async function api(path, opts = {}) {
  const init = {method: opts.method || 'GET', headers: {'X-CSRFToken': decodeURIComponent(csrf())}, credentials: 'same-origin', signal: opts.signal};
  if (opts.form) init.body = opts.form;
  else if (opts.json !== undefined) { init.body = JSON.stringify(opts.json); init.headers['Content-Type'] = 'application/json'; }
  let r;
  try { r = await fetch(path, init); } catch (e) { if (e?.name === 'AbortError') throw e; throw new Error('No connection. Check the internet and try again.'); }
  if (r.redirected && /\/login\//.test(r.url)) { location.href = '/login/?next=/'; throw new Error('Please sign in again.'); }
  const data = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(data.error || (r.status === 403 ? 'Please reload the page and sign in again.' : 'Something went wrong on the server. Try again.'));
  return data;
}
async function loadBills() {
  try { const d = await api('/api/bills'); bills = d.bills || []; renderBills(); }
  catch (e) { setStatus('list-status', e.message, true); }
}

// ---------- views ----------
function show(view) {
  $('v-new').hidden = view !== 'new'; $('v-saved').hidden = view !== 'saved';
  $('t-new').setAttribute('aria-selected', view === 'new'); $('t-saved').setAttribute('aria-selected', view === 'saved');
  if (view === 'saved') { renderBills(); loadBills(); }
}
$('t-new').onclick = () => show('new');
$('t-saved').onclick = () => show('saved');

// ---------- bill form ----------
function renderHead() {
  $('head').innerHTML = HEAD.map(([k, l]) => field(k, l, state.bill[k] ?? '', 'data-h="1"')).join('');
  $('sample-note').hidden = !state.sample;
  $('form-title').textContent = state.editId ? '1. Bill photos (editing a saved bill)' : '1. Bill photos';
}
function renderItems() {
  $('items').innerHTML = state.bill.items.map((it, i) => `<div class="item" data-i="${i}">
    <div class="top">${field('name', 'Item ' + (i + 1), it.name ?? '', '')}<button type="button" data-del="${i}" aria-label="Remove item ${i + 1}">Remove</button></div>
    <div class="grid">${COLS.map(([k, l]) => field(k, l, it[k] ?? '', '')).join('')}</div>
    <div class="calc" id="calc-${i}"></div></div>`).join('') || '<p class="mut">No items yet. Read the photos, or add items by hand.</p>';
  state.bill.items.forEach((_, i) => renderCalc(i));
}
function renderCalc(i) {
  const it = state.bill.items[i], c = M.lineCalc(it), el = $('calc-' + i);
  if (!el) return;
  const printed = M.n(it.amount);
  const off = printed && Math.abs(printed - c.taxable) > 1 && Math.abs(printed - c.total) > 1;
  const exp = String(it.expiry || '').trim() && !M.expiry(it.expiry);
  el.innerHTML = `<span>Taxable <b>${money(c.taxable)}</b></span><span>GST <b>${money(c.tax)}</b></span><span>With GST <b>${money(c.total)}</b></span>`
    + (off ? `<div class="flag" style="flex-basis:100%">The bill shows ${money(printed)} for this line, so check qty, rate and discount.</div>` : '')
    + (exp ? `<div class="flag" style="flex-basis:100%">Expiry should look like 08/28.</div>` : '');
}
function totalIssue(bill) {
  const t = M.totals(bill), bt = M.n(bill.bill_total), diff = bt ? M.r2(bt - t.rounded) : 0;
  return bt && Math.abs(diff) > 1 ? `The bill's grand total is ${money(bt)}, which is ${money(Math.abs(diff))} ${diff > 0 ? 'more' : 'less'} than the items add up to. A line may be missing or misread.` : '';
}
function renderSum() {
  const b = state.bill, t = M.totals(b);
  $('sum').innerHTML = `<div><span>Items</span><b>${b.items.filter(x => String(x.name || '').trim()).length}</b></div>
    <div><span>Taxable</span><b>${money(t.taxable)}</b></div><div><span>GST</span><b>${money(t.tax)}</b></div>
    <div class="big"><span>Total, rounded</span><b>${money(t.rounded)}</b></div>`;
  const issue = totalIssue(b);
  $('total-flag').hidden = !issue; $('total-flag').textContent = issue;
}
function renderForm() { renderHead(); renderItems(); renderSum(); renderThumbs(); }
function leaveSample() { if (state.sample) { state.bill = blank(); state.sample = false; renderHead(); renderItems(); renderSum(); } }

document.addEventListener('input', e => {
  const inp = e.target; if (!inp.dataset.k) return;
  const k = inp.dataset.k, v = inp.value;
  if (state.sample) { state.sample = false; $('sample-note').hidden = true; }
  if (inp.dataset.h) state.bill[k] = v;
  else { const i = +inp.closest('.item').dataset.i; state.bill.items[i][k] = v; renderCalc(i); }
  state.dirty = true; renderSum();
});
document.addEventListener('click', e => {
  const d = e.target.closest('[data-del]');
  if (d) { state.bill.items.splice(+d.dataset.del, 1); state.dirty = true; renderItems(); renderSum(); }
});
$('b-add').onclick = () => {
  leaveSample();
  state.bill.items.push(Object.fromEntries(KEYS.map(k => [k, '']))); state.dirty = true; renderItems(); renderSum();
  document.querySelector('.item:last-child input')?.focus();
};
function resetForm() {
  state = {...state, bill: blank(), sample: false, editId: null, read: false, photos: [], takenAt: '', dirty: false};
  newPhotos = []; $('status').textContent = ''; renderForm();
}
$('b-new').onclick = () => { resetForm(); $('save-status').textContent = ''; window.scrollTo({top: 0}); };
window.addEventListener('beforeunload', e => { if (state.dirty || newPhotos.length) { e.preventDefault(); e.returnValue = ''; } });

// ---------- photos ----------
$('b-cam').onclick = () => $('f-cam').click();
$('b-pick').onclick = () => $('f-pick').click();
function addFiles(list) {
  const files = [...list].filter(f => /^image\//.test(f.type));
  if (!files.length) return;
  leaveSample();
  if (!state.takenAt) state.takenAt = new Date(files[0].lastModified || Date.now()).toISOString();
  newPhotos.push(...files); renderThumbs();
}
$('f-cam').onchange = e => { addFiles(e.target.files); e.target.value = ''; };
$('f-pick').onchange = e => { addFiles(e.target.files); e.target.value = ''; };
$('drop').addEventListener('dragover', e => e.preventDefault());
$('drop').addEventListener('drop', e => { e.preventDefault(); addFiles(e.dataTransfer.files); });
function renderThumbs() {
  const box = $('thumbs'); box.querySelectorAll('img[data-obj]').forEach(i => URL.revokeObjectURL(i.src)); box.textContent = '';
  const add = (src, obj, onRemove, n) => {
    const fig = document.createElement('figure'), img = document.createElement('img'), x = document.createElement('button');
    img.src = src; img.alt = 'Bill page ' + n; if (obj) img.dataset.obj = '1';
    x.type = 'button'; x.textContent = 'Remove'; x.onclick = onRemove;
    fig.append(img, x); box.append(fig);
  };
  state.photos.forEach((p, i) => add(p.url, false, () => { state.photos.splice(i, 1); state.dirty = true; renderThumbs(); }, i + 1));
  newPhotos.forEach((f, i) => add(URL.createObjectURL(f), true, () => { newPhotos.splice(i, 1); renderThumbs(); }, state.photos.length + i + 1));
  $('b-read').disabled = busy || state.photos.length + newPhotos.length === 0;
}
// Shrink a photo before sending: keeps print readable, saves data and storage.
async function shrink(file) {
  try {
    const bmp = await createImageBitmap(file);
    const scale = Math.min(1, 2000 / Math.max(bmp.width, bmp.height));
    if (scale === 1 && file.size < 1.2e6 && file.type === 'image/jpeg') return file;
    const c = document.createElement('canvas'); c.width = Math.round(bmp.width * scale); c.height = Math.round(bmp.height * scale);
    c.getContext('2d').drawImage(bmp, 0, 0, c.width, c.height);
    return await new Promise(r => c.toBlob(b => r(b || file), 'image/jpeg', 0.82));
  } catch { return file; }
}

// ---------- saving ----------
// Sends the form to the server (new or existing bill) and returns the saved bill.
async function persist() {
  const data = {...copy(state.bill), read: state.read || state.bill.items.length > 0, taken_at: state.takenAt, keep_photos: state.photos.map(p => p.id)};
  let saved = await api(state.editId ? `/api/bills/${state.editId}` : '/api/bills', {method: 'POST', json: data});
  state.editId = saved.id; state.photos = saved.photos;
  // One photo per request: the host takes at most 4.5 MB per request.
  while (newPhotos.length) {
    const form = new FormData();
    form.append('photos', await shrink(newPhotos[0]), 'page.jpg');
    saved = await api(`/api/bills/${saved.id}/photos`, {method: 'POST', form});
    newPhotos.shift(); state.photos = saved.photos; renderThumbs();
  }
  state.dirty = false;
  return saved;
}
function setBusy(b) { busy = b; $('b-stop').hidden = !b; $('b-save').disabled = b; renderThumbs(); updateBar(); }

$('b-save').onclick = async () => {
  if (busy) return;
  if (state.sample) { setStatus('save-status', 'This is the sample bill. Add photos or type a bill first.', true); return; }
  setBusy(true); setStatus('save-status', newPhotos.length ? 'Saving photos…' : 'Saving…');
  try {
    const saved = await persist();
    resetForm();
    setStatus('save-status', `${saved.supplier || 'Bill'} saved. You can photograph the next bill.`);
  } catch (e) { renderThumbs(); setStatus('save-status', e.message, true); }
  finally { setBusy(false); }
};

// ---------- reading ----------
$('b-read').onclick = async () => {
  if (busy) return;
  ctl = new AbortController(); setBusy(true);
  try {
    setStatus('status', 'Saving the photos…');
    await persist();
    setStatus('status', 'Reading the bill. This can take a minute…');
    const got = await api(`/api/bills/${state.editId}/read`, {method: 'POST', signal: ctl.signal});
    state.bill = cleanBill(got); state.read = true; state.sample = false; state.photos = got.photos;
    renderHead(); renderItems(); renderSum();
    const n = state.bill.items.length;
    setStatus('status', `Read ${n} item${n === 1 ? '' : 's'}. Check each one against the bill, then press Save bill.`);
  } catch (e) { setStatus('status', e?.name === 'AbortError' ? 'Stopped. The photos are saved.' : e.message, e?.name !== 'AbortError'); }
  finally { setBusy(false); }
};
$('b-stop').onclick = () => ctl?.abort();

// ---------- saved list ----------
function shown() {
  const f = state.filter;
  return bills.filter(b => f === 'all' || (f === 'open' && !b.exported_at) || (f === 'unread' && !b.read));
}
function renderBills() {
  const list = shown();
  $('count').textContent = bills.length ? `(${bills.filter(b => !b.exported_at).length})` : '';
  document.querySelectorAll('#filters button').forEach(b => b.setAttribute('aria-pressed', b.dataset.f === state.filter));
  for (const id of [...selected]) if (!bills.some(b => b.id === id)) selected.delete(id);
  $('bills').innerHTML = list.map(b => {
    const t = M.totals(b), n = (b.items || []).length, issue = totalIssue(b), np = (b.photos || []).length;
    const st = !b.read ? '<span class="pill new">Not read yet</span>' : b.exported_at ? `<span class="pill done">Exported ${esc(when(b.exported_at))}</span>` : '<span class="pill">Ready to export</span>';
    return `<div class="bill">
      <input type="checkbox" data-sel="${b.id}" ${selected.has(b.id) ? 'checked' : ''} aria-label="Select bill">
      <div><div class="who">${esc(b.supplier || 'Supplier not read yet')}</div>
        <div class="meta"><span>Bill ${esc(b.bill_no || '–')}</span><span>${esc(b.bill_date || 'no date')}</span>${b.gstin ? `<span>GSTIN ${esc(b.gstin)}</span>` : ''}<span>Saved ${esc(when(b.created_at))}${b.created_by ? ' by ' + esc(b.created_by) : ''}</span><span>${np} photo${np === 1 ? '' : 's'}, ${n} item${n === 1 ? '' : 's'}</span></div>
        <div style="margin-top:4px">${st}</div>${issue ? `<div class="flag">${esc(issue)}</div>` : ''}</div>
      <div class="amt">${n ? money(t.rounded) : ''}</div>
      <div class="acts"><button type="button" data-open="${b.id}">Open</button><button type="button" class="danger" data-rm="${b.id}">Delete</button></div>
    </div>`;
  }).join('') || `<div class="empty">${bills.length ? 'No bills here. Try another filter.' : 'No saved bills yet. Photograph one under New bill and press Save bill.'}</div>`;
  $('sel-all').checked = list.length > 0 && list.every(b => selected.has(b.id));
  updateBar();
}
function updateBar() {
  const sel = bills.filter(b => selected.has(b.id)), readSel = sel.filter(b => b.read && (b.items || []).length);
  $('b-export').disabled = $('b-zip').disabled = $('b-plain').disabled = busy || !readSel.length;
  $('b-readall').disabled = busy || !sel.length;
  $('b-export').textContent = readSel.length ? `Make Marg file for ${readSel.length} bill${readSel.length === 1 ? '' : 's'}` : 'Make Marg file for selected';
}
$('filters').onclick = e => { const b = e.target.closest('[data-f]'); if (b) { state.filter = b.dataset.f; selected.clear(); renderBills(); } };
$('sel-all').onchange = e => { for (const b of shown()) e.target.checked ? selected.add(b.id) : selected.delete(b.id); renderBills(); };
$('bills').addEventListener('change', e => { const id = +e.target.dataset.sel; if (!id) return; e.target.checked ? selected.add(id) : selected.delete(id); $('sel-all').checked = shown().every(b => selected.has(b.id)); updateBar(); });
$('bills').addEventListener('click', e => {
  const o = e.target.closest('[data-open]'), r = e.target.closest('[data-rm]');
  if (o) openBill(+o.dataset.open);
  if (r) askDelete(+r.dataset.rm);
});
function openBill(id) {
  const b = bills.find(x => x.id === id); if (!b) return;
  if ((state.dirty || newPhotos.length) && state.editId !== id && !state.sample) { setStatus('list-status', 'Save or clear the bill you are working on under New bill first.', true); return; }
  state = {...state, bill: cleanBill(b), sample: false, editId: id, read: !!b.read, photos: copy(b.photos || []), takenAt: b.taken_at || '', dirty: false};
  newPhotos = []; $('status').textContent = ''; $('save-status').textContent = '';
  renderForm(); show('new'); window.scrollTo({top: 0});
}
let pendingDelete = null;
function askDelete(id) {
  const b = bills.find(x => x.id === id); if (!b) return;
  pendingDelete = b;
  $('confirm-text').textContent = `Delete the bill from ${b.supplier || 'this supplier'} (${b.bill_no || 'no number'}) and its photos? This can't be undone.`;
  $('confirm').showModal();
}
$('c-no').onclick = () => { pendingDelete = null; $('confirm').close(); };
$('c-yes').onclick = async () => {
  const b = pendingDelete; $('confirm').close(); pendingDelete = null; if (!b) return;
  try {
    await api(`/api/bills/${b.id}`, {method: 'DELETE'});
    selected.delete(b.id); if (state.editId === b.id) resetForm();
    setStatus('list-status', 'Bill deleted.'); await loadBills();
  } catch (e) { setStatus('list-status', e.message, true); }
};

// Read many saved bills, one after another.
$('b-readall').onclick = async () => {
  if (busy) return;
  const todo = bills.filter(b => selected.has(b.id));
  ctl = new AbortController(); setBusy(true);
  let done = 0, failed = 0, lastErr = '';
  for (const b of todo) {
    if (ctl.signal.aborted) break;
    setStatus('list-status', `Reading bill ${done + failed + 1} of ${todo.length}…`);
    try { await api(`/api/bills/${b.id}/read`, {method: 'POST', signal: ctl.signal}); done++; }
    catch (e) { if (e?.name === 'AbortError') break; failed++; lastErr = e.message; if (/limit|key|refused/i.test(e.message)) break; }
  }
  setBusy(false); await loadBills();
  setStatus('list-status', ctl.signal.aborted ? `Stopped after ${done} bill${done === 1 ? '' : 's'}.` :
    `Read ${done} bill${done === 1 ? '' : 's'}${failed ? `. ${failed} could not be read: ${lastErr}` : '. Open each one to check it before exporting.'}`, failed > 0);
};

// ---------- export ----------
const stamp = () => { const d = new Date(), p = x => String(x).padStart(2, '0'); return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}`; };
const part = s => String(s || '').replace(/[^A-Za-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 30);
function download(filename, bytes, type) {
  const url = URL.createObjectURL(new Blob([bytes], {type}));
  const a = document.createElement('a'); a.href = url; a.download = filename; document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
}
async function markExported(list) {
  try { await api('/api/bills/mark-exported', {method: 'POST', json: {ids: list.map(b => b.id)}}); } catch {}
  selected.clear(); await loadBills();
}
const readyChosen = () => bills.filter(b => selected.has(b.id) && b.read && (b.items || []).length);
$('b-export').onclick = async () => {
  const list = readyChosen(); if (!list.length) return;
  const name = `marg-bills-${stamp()}.csv`;
  download(name, M.toBytes(list.map(M.margFile).join('')), 'text/csv');
  await markExported(list);
  setStatus('list-status', `Downloaded ${name} with ${list.length} bill${list.length === 1 ? '' : 's'}. They're marked as exported.`);
};
$('b-zip').onclick = async () => {
  const list = readyChosen(); if (!list.length) return;
  const used = new Set(), files = [];
  list.forEach((b, i) => { let n = ['bill', part(b.supplier), part(b.bill_no)].filter(Boolean).join('-') || 'bill-' + (i + 1); while (used.has(n)) n += '-' + (i + 1); used.add(n); files.push({name: n + '.csv', data: M.toBytes(M.margFile(b))}); });
  download(`marg-bills-${stamp()}.zip`, M.zip(files), 'application/zip');
  await markExported(list);
  setStatus('list-status', `Downloaded a zip with ${list.length} Marg file${list.length === 1 ? '' : 's'}. They're marked as exported.`);
};
$('b-plain').onclick = () => {
  const list = readyChosen(); if (!list.length) return;
  const text = list.map((b, i) => { const t = M.plainCsv(b); return i ? t.split('\r\n').slice(1).join('\r\n') : t; }).join('');
  download(`bills-plain-${stamp()}.csv`, M.toBytes(text), 'text/csv');
  setStatus('list-status', 'Downloaded the plain CSV.');
};
$('b-one').onclick = () => {
  if (state.sample) { setStatus('save-status', 'This is the sample bill. Add photos or type a bill first.', true); return; }
  const name = ['bill', part(state.bill.supplier), part(state.bill.bill_no)].filter(Boolean).join('-') + '.csv';
  download(name, M.toBytes(M.margFile(state.bill)), 'text/csv');
  setStatus('save-status', 'Downloaded ' + name + '.');
};

// ---------- start ----------
renderForm(); show('new'); loadBills();
}
