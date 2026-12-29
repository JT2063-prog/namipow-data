// NamiPow data snapshot. Runs on GitHub Actions every 3 hours (GitHub's IPs, so it doesn't share the
// app server's Open-Meteo limit) and writes public weather data the app falls back to:
//   forecast.json  five-model snow forecast per mountain (if Open-Meteo refuses: the last five-model run
//                  if under a day old, marked stale + keptFrom; otherwise MET Norway)
//   depth.json     model snow depth (top/base, 45 days back + 10 ahead) and official resort readings
'use strict';
const fs = require('fs');
const FC = require('./lib/forecast');
const MET = require('./lib/metno');
// The one list of mountains (same file as the app's lib/resorts.js).
const RZ = require('./lib/resorts').RESORTS;
const RESORTS = RZ.map(r => [r.key, r.name]);
const SPOTS = Object.fromEntries(RZ.map(r => [r.key, r.spots]));
const sleep = ms => new Promise(r => setTimeout(r, ms));
async function getJson(u) { const r = await fetch(u, { signal: AbortSignal.timeout(20000) }); const j = await r.json(); if (j.error || !r.ok) throw new Error(j.reason || 'HTTP ' + r.status); return j; }
async function main() {
  const now = new Date().toISOString();
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Tokyo' }).format(new Date());
  const old = (f => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch (e) { return null; } });
  const prevF = old('forecast.json'), prevD = old('depth.json');

  const resorts = []; let usedMet = false;
  for (const [key, name] of RESORTS) {
    const p = FC.POINTS[key];
    try { resorts.push(Object.assign({ key, name, sf: p.sf, source: 'open-meteo', fetchedAt: now }, FC.summarise(await getJson(FC.url(p)), p.elev, today))); }
    catch (e) {
      console.log('open-meteo', key, e.message);
      // Open-Meteo refused (its free daily limit is per IP, and GitHub's runners share IPs with other jobs):
      // keep the last five-model run if it is under a day old, rather than dropping to the one backup model.
      const kept = keepFiveModel(prevF, key, today, now);
      if (kept) { resorts.push(kept); console.log('kept five-model run', key, 'from', kept.keptFrom); await sleep(1500); continue; }
      try { resorts.push(Object.assign({ key, name, sf: p.sf, source: 'met' }, FC.summarise(await MET.fetchMet(p), p.elev, today, [MET.ID]))); usedMet = true; }
      catch (e2) { console.log('met', key, e2.message); const o = prevF && prevF.resorts.find(r => r.key === key); if (o) resorts.push(Object.assign({}, o, { stale: true })); }
    }
    await sleep(1500);
  }
  const models = FC.MODELS.map(([id, name, note]) => ({ id, name, note }));
  if (usedMet) models.push({ id: MET.ID, name: 'MET Norway', note: 'Backup forecast · one model' });
  if (resorts.length && !resorts.every(r => r.stale && !r.keptFrom)) fs.writeFileSync('forecast.json', JSON.stringify({ at: now, models, resorts }));

  const model = {};
  for (const [k, s] of Object.entries(SPOTS)) {
    model[k] = {};
    for (const pos of ['top', 'base']) {
      const [lat, lon, elev] = s[pos];
      try {
        const j = await getJson(`https://api.open-meteo.com/v1/forecast?latitude=${lat}&longitude=${lon}&elevation=${elev}&hourly=snow_depth,snowfall&past_days=45&forecast_days=10&timezone=Asia%2FTokyo`);
        // [date, deepest depth cm, snowfall cm in hours already past (Japan time)]
        const by = new Map(), fall = new Map(), nowJst = new Date(Date.now() + 9 * 3600e3).toISOString().slice(0, 13);
        j.hourly.time.forEach((t, i) => { const d = t.slice(0, 10), v = j.hourly.snow_depth[i], f = (j.hourly.snowfall || [])[i]; if (v != null) by.set(d, Math.max(by.get(d) ?? 0, Math.round(v * 100))); if (t.slice(0, 13) <= nowJst && f != null) fall.set(d, (fall.get(d) || 0) + f); });
        model[k][pos] = { elev, days: [...by.entries()].map(([d, cm]) => [d, cm, fall.has(d) ? Math.round(fall.get(d) * 10) / 10 : null]) };
      } catch (e) { console.log('depth', k, pos, e.message); model[k][pos] = (prevD && prevD.model && prevD.model[k] && prevD.model[k][pos]) || { elev, days: [] }; }
      await sleep(800);
    }
  }
  // Official readings straight from the resorts, and a running daily history of the top reading.
  const official = Object.fromEntries(RZ.map(r => [r.key, []]));
  try { const NZ = require('./lib/nozawa'); official.nozawa = (await NZ.getNozawa()).depth || []; } catch (e) { console.log('nozawa', e.message); }
  try { const HK = require('./lib/hakuba'); const h = await HK.getHakuba(); official.happo = h.happoDepth || []; official.goryu = (h.goryuDepth || []).concat((h.h47Depth || []).map(x => Object.assign({}, x, { name: 'Hakuba47 ' + x.name }))); for (const r of RZ) if (r.hv.length && !official[r.key].length && r.key !== 'goryu') official[r.key] = h[r.key + 'Depth'] || []; } catch (e) { console.log('hakuba', e.message); }
  try { const SG = require('./lib/shiga'); const s = await SG.getShiga(); if (s.live) official.shiga = s.areas.filter(a => a.snow != null).map(a => ({ name: a.name, elev: a.hi, cm: a.snow, updated: null })); } catch (e) { console.log('shiga', e.message); }
  const history = (prevD && prevD.history) || {};
  for (const [k, r] of Object.entries(official)) {
    const top = r.filter(x => x.cm != null).sort((a, b) => (b.elev || 0) - (a.elev || 0))[0];
    if (top) { history[k] = history[k] || {}; history[k][today] = top.cm; }
  }
  // Measured snow: tenki.jp's daily resort reports and JMA's hourly village stations. A failed or empty
  // fetch keeps the previous copy, so the app always has the last good reading (with its own date/time).
  const OBS = require('./lib/obs');
  let tenki = prevD && prevD.tenki || {}, amedas = prevD && prevD.amedas || {};
  try { const t = await OBS.getTenki(); if (Object.values(t).some(a => a.length)) tenki = t; } catch (e) { console.log('tenki', e.message); }
  try { const a = await OBS.getAmedas(); if (Object.keys(a).length) amedas = a; } catch (e) { console.log('amedas', e.message); }
  const spots = require('./lib/spots').merge((prevD && prevD.spots) || {}, official, now);
  fs.writeFileSync('depth.json', JSON.stringify({ at: now, today, model, official, history, spots, tenki, amedas }));
  console.log('forecast', resorts.map(r => r.key + ':' + r.source + (r.keptFrom ? '(kept ' + r.keptFrom + ')' : '')).join(' '), '| depth ok');
}
// The previous five-model forecast for one mountain, trimmed to today onwards, if it is under 24 hours old.
// Marked stale (so the app server skips it and uses its own backup) with keptFrom = when it was fetched.
function keepFiveModel(prevF, key, today, now) {
  const o = prevF && prevF.resorts && prevF.resorts.find(r => r.key === key);
  if (!o || o.source !== 'open-meteo') return null;
  const from = o.fetchedAt || o.keptFrom || prevF.at;
  if (!from || Date.parse(now) - Date.parse(from) > 24 * 3600e3) return null;
  const days = (o.days || []).filter(d => d.date >= today);
  if (!days.length) return null;
  const totals = {};
  for (const d of days) for (const [m, v] of Object.entries(d.models || {})) if (v != null) totals[m] = (totals[m] || 0) + v;
  for (const m of Object.keys(totals)) totals[m] = Math.round(totals[m]);
  const t = Object.values(totals).sort((a, b) => a - b);
  const copy = Object.assign({}, o, { days, totals, typical: t.length ? t[Math.floor(t.length / 2)] : 0, low: t.length ? t[0] : 0, high: t.length ? t[t.length - 1] : 0, stale: true, keptFrom: from });
  delete copy.fetchedAt;
  return copy;
}
main().catch(e => { console.error(e); process.exit(1); });
