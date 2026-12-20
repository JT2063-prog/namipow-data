// NamiPow snow ledger: every day, what each source FORECAST and what was MEASURED, per mountain, so each
// source's accuracy can be scored once the days it forecast have happened (score.js).
//
// ledger/YYYY-MM-DD.json (Japan date of the morning it was written):
//   { date, at,
//     forecasts: { mountain: { source: { 'YYYY-MM-DD': cm, ... } } },   issued this morning, for the days ahead
//     observed:  { mountain: { source: { new24, depth, at, note } } } } the 24 h ending this morning
//
// Forecast sources: each Open-Meteo model on its own (model:jma, model:ecmwf, model:gfs, model:gem,
// model:icon), their middle value (model:median), Snow-Forecast.com (snowforecast), NamiPow's daily
// call (namipow). Measured sources: the resort's report (resort), tenki.jp (tenki), JMA stations
// (jma:<station>), the resort depth Snow-Forecast shows (sf-report), JMA daily records (jma-daily).
//
// Forecasts are written once a day, at the first run after 05:00 Japan time, and never overwritten:
// a later run would already know part of the day. Measurements are refreshed on every run that day.
// Run: node ledger.js            (after fetch.js)
//      node ledger.js --backfill (one-off: forecasts from git history, JMA daily records)
'use strict';
const fs = require('fs');
const path = require('path');
const { execSync } = require('child_process');
const RZ = require('./lib/resorts').RESORTS;
const OBS = require('./lib/obs');
const SFC = require('./lib/snowforecast');
const DIR = 'ledger';
const MODEL = { jma_seamless: 'model:jma', ecmwf_ifs025: 'model:ecmwf', gfs_seamless: 'model:gfs', gem_seamless: 'model:gem', icon_seamless: 'model:icon' };
const jst = ms => new Date(ms + 9 * 3600e3).toISOString();
const jdate = ms => jst(ms).slice(0, 10);
const read = f => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch (e) { return null; } };
const r1 = v => v == null ? null : Math.round(v * 10) / 10;

// model forecasts from one forecast.json: each model, and the middle, for days from `from` on
function modelForecasts(fc, from) {
  const out = {};
  if (!fc || !fc.resorts) return out;
  for (const r of fc.resorts) {
    const f = out[r.key] = {};
    for (const d of r.days || []) {
      if (d.date < from) continue;
      (f['model:median'] = f['model:median'] || {})[d.date] = r1(d.snow);
      // each model's own figure (forecast.json has it from 21 Dec 2026; older snapshots only the middle)
      for (const [m, v] of Object.entries(d.models || {})) if (v != null) { const id = MODEL[m] || 'model:' + m; (f[id] = f[id] || {})[d.date] = r1(v); }
    }
  }
  return out;
}

// the resort's own report counts only if updated today and not frozen (same rules as the app)
function resortObs(rows, today, hist) {
  rows = (rows || []).filter(x => x.cm != null || x.today != null || x.overnight != null);
  if (!rows.length) return null;
  const date = s => { const m = String(s || '').match(/(\d{4})[\/.\-](\d{1,2})[\/.\-](\d{1,2})/) || String(s || '').match(/^()(\d{1,2})\/(\d{1,2})\b/); return m ? `${m[1] || today.slice(0, 4)}-${m[2].padStart(2, '0')}-${m[3].padStart(2, '0')}` : null; };
  const top = rows.filter(x => x.cm != null).sort((a, b) => (b.elev || 0) - (a.elev || 0))[0];
  const news = rows.map(x => x.overnight != null ? x.overnight : x.today).filter(v => v != null);
  const fresh = news.length ? Math.max(...news) : null, upd = rows.map(x => date(x.updated)).filter(Boolean).sort().pop();
  const back = n => new Date(Date.parse(today) - n * 864e5).toISOString().slice(0, 10);
  const frozen = !!(top && fresh >= 5 && [0, 1, 2, 3].every(n => (hist || {})[back(n)] === top.cm));
  if (upd !== today || frozen) return null;
  return { new24: fresh, depth: top ? top.cm : null, at: top && top.updated || null };
}

async function today() {
  const now = Date.now(), date = jdate(now), hour = Number(jst(now).slice(11, 13));
  const file = path.join(DIR, date + '.json');
  const L = read(file) || { date, at: null, forecasts: {}, observed: {} };
  const fc = read('forecast.json'), dp = read('depth.json'), dc = read('daily.json');

  // forecasts: once, at the first run after 05:00
  // Snow-Forecast missed at the first run (site busy, blocked)? fill it in later the same morning only
  const sfMissing = Object.keys(L.forecasts).length && !Object.values(L.forecasts).some(f => f.snowforecast) && hour < 12;
  if (sfMissing) {
    try { const sf = await SFC.getSnowForecast(); for (const [k, pages] of Object.entries(sf)) pages.forEach((p, i) => { (L.forecasts[k] = L.forecasts[k] || {})[i ? 'snowforecast:' + p.slug : 'snowforecast'] = Object.fromEntries(Object.entries(p.days).filter(([d]) => d >= date)); }); }
    catch (e) { console.log('snowforecast', e.message); }
  }
  if (!Object.keys(L.forecasts).length && hour >= 5) {
    const F = modelForecasts(fc, date);
    if (dc && dc.written && jdate(Date.parse(dc.written)) === date)
      for (const [k, m] of Object.entries(dc.mountains || {})) (F[k] = F[k] || {}).namipow = Object.fromEntries((m.days || []).map(d => [d.date, d.cm]));
    let sf = {};
    try { sf = await SFC.getSnowForecast(); } catch (e) { console.log('snowforecast', e.message); }
    for (const [k, pages] of Object.entries(sf)) {
      pages.forEach((p, i) => { (F[k] = F[k] || {})[i ? 'snowforecast:' + p.slug : 'snowforecast'] = Object.fromEntries(Object.entries(p.days).filter(([d]) => d >= date)); });
      const rep = pages[0] && pages[0].report;
      if (rep && rep.last) ((L.observed[k] = L.observed[k] || {})['sf-report'] = { new24: rep.last >= new Date(Date.parse(date) - 864e5).toISOString().slice(0, 10) ? rep.fresh : 0, depth: rep.top, at: pages[0].issued, note: 'resort depth via Snow-Forecast, last snow ' + rep.last });
    }
    L.forecasts = F;
    L.forecastsAt = new Date(now).toISOString();
    console.log('ledger: forecasts', Object.entries(F).map(([k, s]) => k + ':' + Object.keys(s).length).join(' '));
  }

  // measurements: refreshed every run today
  for (const r of RZ) {
    const o = L.observed[r.key] = L.observed[r.key] || {};
    const res = dp && dp.official && resortObs(dp.official[r.key], date, dp.history && dp.history[r.key]);
    if (res) o.resort = res;
    const t = (dp && dp.tenki && dp.tenki[r.key] || []).filter(x => x.date === date);
    if (t.length) { const n = t.map(x => x.new24).filter(v => v != null), d = t.map(x => x.depth).filter(v => v != null); o.tenki = { new24: n.length ? Math.max(...n) : null, depth: d.length ? Math.max(...d) : null, at: date + 'T00:00:00+09:00', note: t.map(x => x.name).join(', ') }; }
    for (const s of Object.values(dp && dp.amedas || {})) if (s.for && s.for.includes(r.key) && s.at && s.at.slice(0, 10) === date) o['jma:' + s.name] = { new24: s.new24, depth: s.depth, at: s.at, note: s.elev + ' m' };
  }
  L.at = new Date(now).toISOString();
  fs.mkdirSync(DIR, { recursive: true });
  fs.writeFileSync(file, JSON.stringify(L, null, 1));
  console.log('ledger:', file, 'observed', Object.entries(L.observed).map(([k, s]) => k + ':' + Object.keys(s).join('/')).join(' '));
}

// one-off: forecasts from forecast.json's git history (first snapshot after 05:00 Japan time each day),
// and JMA daily station records (calendar-day snowfall) as the measured side.
function backfill() {
  const log = execSync('git log --reverse --format=%H -- forecast.json', { encoding: 'utf8' }).trim().split('\n');
  const seen = new Set();
  for (const h of log) {
    let fc; try { fc = JSON.parse(execSync(`git show ${h}:forecast.json`, { encoding: 'utf8', maxBuffer: 64e6 })); } catch (e) { continue; }
    const t = Date.parse(fc.at); if (!t) continue;
    const date = jdate(t), hour = Number(jst(t).slice(11, 13));
    if (seen.has(date) || hour < 5 || date >= jdate(Date.now())) continue;   // today is left to the live run
    const file = path.join(DIR, date + '.json');
    if (fs.existsSync(file)) { seen.add(date); continue; }
    seen.add(date);
    fs.mkdirSync(DIR, { recursive: true });
    fs.writeFileSync(file, JSON.stringify({ date, at: new Date(t).toISOString(), forecastsAt: fc.at, backfilled: true, forecasts: modelForecasts(fc, date), observed: {} }, null, 1));
  }
  // JMA daily: the snowfall on calendar day X goes in the ledger for X+1 (the morning after)
  const sn = read('seasons.json');
  if (sn) for (const [k, id] of Object.entries(sn.mountains || {})) {
    const st = sn.stations[id], S = sn.seasons[id] || {};
    for (const [lab, days] of Object.entries(S)) {
      const y0 = Number(lab.slice(0, 4));
      for (const [md, v] of Object.entries(days)) {
        const d = (Number(md.slice(0, 2)) >= 8 ? y0 : y0 + 1) + '-' + md;
        if (d < '2026-11-29') continue;
        const next = new Date(Date.parse(d) + 864e5).toISOString().slice(0, 10), file = path.join(DIR, next + '.json');
        const L = read(file) || { date: next, at: null, backfilled: true, forecasts: {}, observed: {} };
        ((L.observed[k] = L.observed[k] || {})['jma-daily'] = { new24: v[1], depth: v[0], at: d, note: st.name + ' ' + st.elev + ' m, calendar day' });
        fs.mkdirSync(DIR, { recursive: true });
        fs.writeFileSync(file, JSON.stringify(L, null, 1));
      }
    }
  }
  console.log('backfill: ledger files', fs.readdirSync(DIR).length);
}

if (process.argv.includes('--backfill')) backfill();
else today().catch(e => { console.log('ledger failed', e.message); process.exitCode = 0; });
