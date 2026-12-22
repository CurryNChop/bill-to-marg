// Builds Marg files from a bill. Plain script, no build step.
(function (g) {
  const n = v => { const x = parseFloat(String(v ?? '').replace(/[^0-9.\-]/g, '')); return isFinite(x) ? x : 0; };
  const r2 = v => Math.round((v + Number.EPSILON) * 100) / 100;
  const f2 = v => r2(v).toFixed(2);
  const num = v => String(r2(v));                                       // 25, 4.76
  const num3 = v => String(Math.round(v * 1000) / 1000);               // 0.2, 0.067 (loose units)
  const clean = s => String(s ?? '').replace(/[,\r\n"]/g, ' ').replace(/\s+/g, ' ').trim().toUpperCase();

  // "07-12-2026", "7/12/26", "2026-12-07" -> "07122026"
  function dmy(s) {
    s = String(s || '').trim();
    let m = s.match(/^(\d{4})[-\/.](\d{1,2})[-\/.](\d{1,2})$/);
    if (m) return m[3].padStart(2, '0') + m[2].padStart(2, '0') + m[1];
    m = s.match(/^(\d{1,2})[-\/.](\d{1,2})[-\/.](\d{2,4})$/);
    if (m) { let y = m[3]; if (y.length === 2) y = '20' + y; return m[1].padStart(2, '0') + m[2].padStart(2, '0') + y; }
    return '';
  }
  // "05/29", "5-2029", "MAY-29" -> "01052029" (Marg keeps the 1st of the month)
  const MON = { JAN: 1, FEB: 2, MAR: 3, APR: 4, MAY: 5, JUN: 6, JUL: 7, AUG: 8, SEP: 9, OCT: 10, NOV: 11, DEC: 12 };
  function expiry(s) {
    s = String(s || '').trim().toUpperCase();
    let m = s.match(/^([A-Z]{3})[A-Z]*[-\/. ]?(\d{2,4})$/);
    let mo, y;
    if (m && MON[m[1]]) { mo = MON[m[1]]; y = m[2]; }
    else { m = s.match(/^(\d{1,2})[-\/.](\d{2,4})$/); if (!m) return ''; mo = +m[1]; y = m[2]; }
    if (y.length === 2) y = '20' + y;
    if (mo < 1 || mo > 12) return '';
    return '01' + String(mo).padStart(2, '0') + y;
  }

  // Works out each line's money from qty, rate, discount and GST (rates on distributor bills are before GST).
  function lineCalc(it) {
    const qty = n(it.qty), rate = n(it.rate), dp = n(it.disc_pct), gp = n(it.gst_pct);
    const value = qty * rate;
    const disc = value * dp / 100;
    const taxable = value - disc;
    const tax = taxable * gp / 100;
    return { qty, free: n(it.free), rate, mrp: n(it.mrp), dp, gp, value: r2(value), disc: r2(disc), taxable: r2(taxable), tax: r2(tax), total: r2(taxable + tax) };
  }

  function totals(bill) {
    const t = { value: 0, disc: 0, taxable: 0, tax: 0, mrpValue: 0 };
    for (const it of bill.items || []) {
      const c = lineCalc(it);
      t.value += c.value; t.disc += c.disc; t.taxable += c.taxable; t.tax += c.tax; t.mrpValue += c.qty * c.mrp;
    }
    for (const k in t) t[k] = r2(t[k]);
    t.net = r2(t.taxable + t.tax);
    t.rounded = Math.round(t.net);
    t.roundoff = r2(t.rounded - t.net);
    return t;
  }

  // Swap each number in a fixed-width block for a new one, keeping the field width.
  function fixed(template, values) {
    let i = 0;
    return template.replace(/ *-?\d+\.\d\d/g, m => {
      if (i >= values.length) return m;
      const v = values[i++];
      if (v === null) return m;
      const s = f2(v);
      return s.length >= m.length ? s : s.padStart(m.length, ' ');
    });
  }
  const H_BLOCK = '                       0.00#  0.00C0:0:0          NN1T      0.09NAN      41.05#N  0Y     12.73  NNMZ     13.46      0.00      0.00      0.00N     0.00      0.00      0.00';
  const T_BLOCK = '  0.00      IVMY N #      93.75M2        0AUN';

  // The layout copied from the user's own Marg export ("MARGERP FORMAT"): H header, T per item, F totals.
  function margFile(bill) {
    const t = totals(bill);
    const d = dmy(bill.bill_date) || '00000000';
    const H = new Array(53).fill('');
    Object.assign(H, { 0: 'H', 1: '1', 2: clean(bill.bill_no), 3: d, 5: '00000000', 7: '0', 9: d, 12: d, 13: '-', 14: '0', 15: '0', 17: '0', 26: 'S', 28: '', 30: clean(bill.supplier), 
      33: fixed(H_BLOCK, [null, null, t.disc, t.mrpValue, t.taxable, t.value, null, null, null, null, null, null]),
      34: 'ZYNYNGAYUN1N1INN M', 35: 'M ', 36: '9', 40: '0', 41: '0', 52: '<MARGERP FORMAT>' });
    const lines = [H.join(',')];
    for (const it of bill.items || []) {
      if (!clean(it.name)) continue;
      const c = lineCalc(it);
      const T = new Array(51).fill('');
      Object.assign(T, { 0: 'T', 2: clean(it.company), 5: clean(it.name), 6: clean(it.pack), 8: clean(it.batch), 9: expiry(it.expiry),
        12: num(c.gp), 13: '0', 14: num(c.rate), 15: '0.00', 16: num(c.mrp), 18: '0', 20: num3(c.qty), 21: num3(c.free), 22: num(c.dp), 23: num(c.disc), 24: '0',
        25: num(c.taxable), 26: num(c.tax), 27: '0', 28: '0', 29: 'G', 38: clean(it.hsn), 39: clean(it.name), 40: clean(it.pack),
        41: '0', 42: '0', 43: '0', 44: '0', 46: fixed(T_BLOCK, [null, c.mrp, null]) });
      lines.push(T.join(','));
    }
    lines.push(['F', num(t.rounded), num(t.disc), '0', '0', '0', '0', '', '0', num(t.tax), ''].join(','));
    return lines.join('\r\n') + '\r\n';
  }

  // A plain table for Marg's XLS/CSV Bill Import, where each column is mapped once.
  function plainCsv(bill) {
    const q = s => { s = String(s ?? ''); return /[",\r\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; };
    const head = ['Supplier', 'Supplier GSTIN', 'Bill No', 'Bill Date', 'Item', 'Pack', 'Company', 'HSN', 'Batch', 'Expiry', 'Qty', 'Free', 'MRP', 'Rate', 'Disc %', 'GST %', 'Taxable', 'GST Amount', 'Amount'];
    const rows = [head];
    for (const it of bill.items || []) {
      if (!String(it.name || '').trim()) continue;
      const c = lineCalc(it);
      rows.push([bill.supplier, bill.gstin, bill.bill_no, bill.bill_date, it.name, it.pack, it.company, it.hsn, it.batch, it.expiry, c.qty, c.free, c.mrp, c.rate, c.dp, c.gp, f2(c.taxable), f2(c.tax), f2(c.total)]);
    }
    return rows.map(r => r.map(q).join(',')).join('\r\n') + '\r\n';
  }

  // Marg's own export is Latin-1; keep plain ASCII so nothing breaks.
  const toBytes = s => new Uint8Array([...s].map(ch => { const c = ch.charCodeAt(0); return c < 256 ? c : 63; }));


  // A small zip writer (files stored without compression), so no outside library is needed.
  const CRC = (() => { const t = new Uint32Array(256); for (let i = 0; i < 256; i++) { let c = i; for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1; t[i] = c >>> 0; } return t; })();
  const crc32 = b => { let c = 0xFFFFFFFF; for (let i = 0; i < b.length; i++) c = CRC[(c ^ b[i]) & 255] ^ (c >>> 8); return (c ^ 0xFFFFFFFF) >>> 0; };
  function zip(files) {                       // files: [{name, data: Uint8Array}]
    const parts = [], central = []; let off = 0;
    const d = new Date(), dt = ((d.getHours() << 11) | (d.getMinutes() << 5) | (d.getSeconds() >> 1)), dd = (((d.getFullYear() - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate());
    for (const f of files) {
      const name = new Uint8Array([...f.name].map(ch => ch.charCodeAt(0) & 255)), data = f.data, crc = crc32(data);
      const h = new DataView(new ArrayBuffer(30));
      h.setUint32(0, 0x04034b50, true); h.setUint16(4, 20, true); h.setUint16(10, dt, true); h.setUint16(12, dd, true);
      h.setUint32(14, crc, true); h.setUint32(18, data.length, true); h.setUint32(22, data.length, true); h.setUint16(26, name.length, true);
      const c = new DataView(new ArrayBuffer(46));
      c.setUint32(0, 0x02014b50, true); c.setUint16(4, 20, true); c.setUint16(6, 20, true); c.setUint16(12, dt, true); c.setUint16(14, dd, true);
      c.setUint32(16, crc, true); c.setUint32(20, data.length, true); c.setUint32(24, data.length, true); c.setUint16(28, name.length, true); c.setUint32(42, off, true);
      parts.push(new Uint8Array(h.buffer), name, data); central.push(new Uint8Array(c.buffer), name);
      off += 30 + name.length + data.length;
    }
    const csize = central.reduce((a, b) => a + b.length, 0), e = new DataView(new ArrayBuffer(22));
    e.setUint32(0, 0x06054b50, true); e.setUint16(8, files.length, true); e.setUint16(10, files.length, true); e.setUint32(12, csize, true); e.setUint32(16, off, true);
    const all = [...parts, ...central, new Uint8Array(e.buffer)], out = new Uint8Array(all.reduce((a, b) => a + b.length, 0));
    let p = 0; for (const a of all) { out.set(a, p); p += a.length; }
    return out;
  }

  const api = { n, r2, f2, dmy, expiry, lineCalc, totals, margFile, plainCsv, toBytes, zip };
  g.MargCore = api;
  if (typeof module !== 'undefined') module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
