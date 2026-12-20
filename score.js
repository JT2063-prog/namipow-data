// NamiPow forecast scores: how close each source's snow forecasts came to what was measured.
// Reads ledger/*.json, writes accuracy.json.
//
// Measured snowfall for day X = the 24 h reported on the morning of X+1 (most snow in Japan falls
// afternoon/overnight, and the reports run ~07:00 to ~07:00). The best measurement available wins:
//   resort report (updated that morning, not frozen) > tenki.jp > JMA station (hourly) > JMA daily record.
// Station figures are village height, so they read low against slope forecasts; each score says
// which measurements it was judged against.
//
// For each forecast source, by lead (days ahead: 1, 2, 3–5, 6–9) and in total:
//   n      forecast days judged          bias   mean (forecast − measured), cm: + = too high
//   mae    mean absolute error, cm       ratio  measured ÷ forecast over all days (>1 = forecast too low)
//   storms days measured ≥10 cm; caught = forecast at least half of it
//   dry    days measured <1 cm; false = forecast ≥5 cm on a dry day
'use strict';
const fs = require('fs');
const path = require('path');
const DIR = 'ledger';
// Two separate yardsticks, never mixed: what fell on the SLOPES (resort reports, tenki.jp, the resort
// depth Snow-Forecast shows) and what fell in the VILLAGE below (JMA stations, measured).
const KIND = { slopes: ['resort', 'tenki', 'sf-report'], valley: ['jma:', 'jma-daily'] };
const read = f => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch (e) { return null; } };
const addDay = (d, n) => new Date(Date.parse(d) + n * 864e5).toISOString().slice(0, 10);
const bucket = l => l === 1 ? '1' : l === 2 ? '2' : l <= 5 ? '3-5' : '6-9';

function measured(L, k, kind) {
  const o = L && L.observed && L.observed[k]; if (!o) return null;
  const PRI = KIND[kind || 'slopes'];
  // a 0 from a closed resort is not a measurement when another source measured snow (Cortina, 21 Dec 2026)
  const otherMax = Math.max(0, ...Object.values(o).map(v => v && v.new24 || 0));
  for (const p of PRI) {
    const hit = Object.entries(o).find(([s, v]) => (p.endsWith(':') ? s.startsWith(p) : s === p) && v && v.new24 != null);
    if (hit && !(hit[1].new24 === 0 && otherMax >= 3)) return { cm: hit[1].new24, src: hit[0].replace(/^jma:.*/, 'jma') };
  }
  return null;
}
function blank() { return { n: 0, err: 0, abs: 0, sumF: 0, sumT: 0, storms: 0, caught: 0, dry: 0, falseAlarm: 0, by: {} }; }
function add(a, f, t) {
  a.n++; a.err += f - t; a.abs += Math.abs(f - t); a.sumF += f; a.sumT += t;
  if (t >= 10) { a.storms++; if (f >= t / 2) a.caught++; }
  if (t < 1) { a.dry++; if (f >= 5) a.falseAlarm++; }
}
function done(a) {
  const r = x => Math.round(x * 10) / 10;
  return { n: a.n, bias: a.n ? r(a.err / a.n) : null, mae: a.n ? r(a.abs / a.n) : null, ratio: a.sumF > 0 ? r(a.sumT / a.sumF) : null,
    storms: a.storms, caught: a.caught, dry: a.dry, falseAlarm: a.falseAlarm };
}

function score() {
  const files = fs.existsSync(DIR) ? fs.readdirSync(DIR).filter(f => /^\d{4}-\d\d-\d\d\.json$/.test(f)).sort() : [];
  const ledger = Object.fromEntries(files.map(f => [f.slice(0, 10), read(path.join(DIR, f))]));
  const out = { at: new Date().toISOString(), days: files.length, from: files.length ? files[0].slice(0, 10) : null, to: files.length ? files[files.length - 1].slice(0, 10) : null };
  for (const kind of Object.keys(KIND)) out[kind] = scoreKind(ledger, kind);
  // kept for older app builds: the slopes scores at the top level
  Object.assign(out, { judgedAgainst: out.slopes.judgedAgainst, sources: out.slopes.sources });
  out.written = scoreWritten(ledger);
  fs.writeFileSync('accuracy.json', JSON.stringify(out, null, 1));
  console.log('written:', out.written.items.map(w => `${w.source} ${w.from}–${w.to} ${w.lo}-${w.hi}: ${w.verdict}`).join(' | ') || 'none');
  for (const kind of Object.keys(KIND)) console.log('accuracy', kind + ':', Object.entries(out[kind].sources).map(([s, v]) => `${s} n=${v.n} bias=${v.bias} ratio=${v.ratio} storms ${v.caught}/${v.storms}`).join(' | ') || 'nothing yet');
  return out;
}
function scoreKind(ledger, kind) {
  const S = {}, truthUsed = {}, mtn = {}, stormDays = new Set();
  for (const [issue, L] of Object.entries(ledger)) {
    for (const [k, srcs] of Object.entries(L.forecasts || {})) for (const [src, days] of Object.entries(srcs)) {
      if (src.startsWith('snowforecast:')) continue;   // extra Shiga/47 pages: kept in the ledger, scored via the main page
      for (const [d, f] of Object.entries(days)) {
        const lead = Math.round((Date.parse(d) - Date.parse(issue)) / 864e5);
        if (lead < 1 || lead > 9 || f == null) continue;
        const m = measured(ledger[addDay(d, 1)], k, kind); if (!m) continue;
        if (m.cm >= 10) stormDays.add(k + ' ' + d);
        const s = S[src] = S[src] || blank(); add(s, f, m.cm);
        add(s.by[bucket(lead)] = s.by[bucket(lead)] || blank(), f, m.cm);
        const mm = (mtn[src] = mtn[src] || {})[k] = (mtn[src] || {})[k] || blank(); add(mm, f, m.cm);
        truthUsed[m.src] = (truthUsed[m.src] || 0) + 1;
      }
    }
  }
  const sources = {};
  for (const [src, a] of Object.entries(S)) sources[src] = Object.assign(done(a), { byLead: Object.fromEntries(Object.entries(a.by).map(([b, x]) => [b, done(x)])),
    byMountain: Object.fromEntries(Object.entries(mtn[src] || {}).map(([k, x]) => [k, done(x)])) });
  return { judgedAgainst: truthUsed, stormDays: stormDays.size, sources };
}
// Written forecasts (ledger/written.json): a range of snow for a region over a few days, e.g.
// Mountainwatch "25–50 cm across Nagano, Sun–Mon". Once every day of the period has been measured on the
// slopes, each mountain's total is compared with the range; the verdict uses the middle mountain.
function scoreWritten(ledger) {
  const list = read(path.join(DIR, 'written.json')) || [], items = [], bySource = {};
  for (const w of list) {
    const days = []; for (let d = w.from; d <= w.to; d = addDay(d, 1)) days.push(d);
    const tot = {};
    for (const k of w.mountains || []) {
      const v = days.map(d => measured(ledger[addDay(d, 1)], k, 'slopes'));
      if (v.every(Boolean)) tot[k] = v.reduce((a, x) => a + x.cm, 0);
    }
    const vals = Object.values(tot).sort((a, b) => a - b);
    const mid = vals.length ? vals[Math.floor(vals.length / 2)] : null;
    const verdict = mid == null ? 'waiting' : mid < w.lo ? 'over (less fell)' : mid > w.hi ? 'under (more fell)' : 'within range';
    items.push(Object.assign({}, w, { measured: tot, middle: mid, verdict }));
    if (mid != null) { const b = bySource[w.source] = bySource[w.source] || { n: 0, within: 0, under: 0, over: 0 }; b.n++; b[verdict.split(' ')[0]]++; }
  }
  return { items, bySource };
}
module.exports = { score, measured, scoreWritten };
if (require.main === module) score();
