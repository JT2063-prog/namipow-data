// Measured snow, from two independent sources that update every day (identical copy in namipow-data/lib).
//
// 1. tenki.jp (Japan Weather Association) ski pages: each resort's reported depth on the slopes and the
//    snowfall in the past 24 hours, published every day at 00:00 Japan time. Read from the page's own
//    structured data (JSON-LD), so the numbers are exactly what the page states.
// 2. Japan Meteorological Agency AMeDAS stations: snow depth measured every hour in the village below
//    each mountain, and the snowfall over the past 24 hours. Measured, not modelled, but at village
//    height, so the slopes above usually get more.
//
// Both return plain data with the time it refers to; nothing is guessed or carried over.

const UA = 'Mozilla/5.0 (NamiPow snow app)';

// tenki.jp resort pages (ids checked 21 Dec 2026). Hakuba47 and Cortina have no tenki.jp page.
const TENKI = {
  happo:    [{ id: 15133, name: 'Happo-one' }],
  goryu:    [{ id: 15135, name: 'Goryu' }],
  iwatake:  [{ id: 15132, name: 'Iwatake' }],
  tsugaike: [{ id: 15131, name: 'Tsugaike' }],
  nozawa:   [{ id: 15115, name: 'Nozawa Onsen' }],
  shiga:    [{ id: 15123, name: 'Yakebitai' }, { id: 15126, name: 'Yokoteyama' }, { id: 15122, name: 'Okushiga' }, { id: 10239, name: 'Ichinose' }],
};
const tenkiUrl = id => `https://tenki.jp/season/ski/3/23/${id}/`;

// Pull the resort figures out of a tenki.jp ski page's JSON-LD.
function parseTenki(html) {
  for (const m of String(html).matchAll(/<script[^>]*application\/ld\+json[^>]*>([\s\S]*?)<\/script>/g)) {
    let j; try { j = JSON.parse(m[1]); } catch (e) { continue; }
    for (const it of [].concat(j)) {
      const ts = it && it.mainEntity && it.mainEntity['csvw:tableSchema'];
      if (!ts || !Array.isArray(ts['csvw:columns'])) continue;
      const col = re => { const c = ts['csvw:columns'].find(x => re.test(x['csvw:name'] || '')); const v = c && c['csvw:cells'] && c['csvw:cells'][0] && c['csvw:cells'][0]['csvw:value']; return v == null ? null : String(v).trim(); };
      const depth = col(/ゲレンデ積雪/), fresh = col(/降雪量/);
      if (depth == null && fresh == null) continue;
      const num = v => v != null && /^\d+$/.test(v) ? Number(v) : null;   // '---' = not reported
      const date = String(it.temporalCoverage || it.datePublished || '').slice(0, 10);
      if (!/^\d{4}-\d\d-\d\d$/.test(date)) continue;
      return { date, depth: num(depth), new24: num(fresh), quality: col(/雪質/) || null };
    }
  }
  return null;
}
async function getTenki() {
  const out = {};
  await Promise.all(Object.entries(TENKI).map(async ([k, pages]) => {
    out[k] = (await Promise.all(pages.map(async p => {
      try {
        const r = await fetch(tenkiUrl(p.id), { headers: { 'user-agent': UA, 'accept-language': 'ja' }, signal: AbortSignal.timeout(12000) });
        if (!r.ok) return null;
        const x = parseTenki(await r.text());
        return x ? Object.assign({ name: p.name, url: tenkiUrl(p.id) }, x) : null;
      } catch (e) { return null; }
    }))).filter(Boolean);
  }));
  return out;
}

// JMA AMeDAS stations with a snow-depth sensor, and the mountains each one sits below.
const AMEDAS = {
  '48141': { name: 'Hakuba village', jp: '白馬', elev: 701, for: ['happo', 'goryu', 'iwatake', 'tsugaike'] },
  '48097': { name: 'Otari village', jp: '小谷', elev: 553, for: ['tsugaike', 'cortina'] },
  '48031': { name: 'Nozawa Onsen village', jp: '野沢温泉', elev: 576, for: ['nozawa'] },
  '42121': { name: 'Kusatsu', jp: '草津', elev: 1224, for: ['shiga'], far: '15–18 km away' },   // nearest to Shiga's areas (as Japow Now uses)
  '48216': { name: 'Sugadaira', jp: '菅平', elev: 1252, for: ['shiga'], far: '25 km away' },
};
const JMA = 'https://www.jma.go.jp/bosai/amedas';
async function getAmedas() {
  const latest = (await (await fetch(JMA + '/data/latest_time.txt', { headers: { 'user-agent': UA }, signal: AbortSignal.timeout(10000) })).text()).trim();
  const t = Date.parse(latest); if (!t) throw new Error('JMA time');
  // point files hold 3 hours each, named by Japan date and the block's first hour
  const block = ms => { const j = new Date(ms + 9 * 3600e3); return j.toISOString().slice(0, 10).replace(/-/g, '') + '_' + String(Math.floor(j.getUTCHours() / 3) * 3).padStart(2, '0'); };
  const out = {};
  await Promise.all(Object.entries(AMEDAS).map(async ([id, st]) => {
    try {
      const rows = {};
      for (const b of [block(t - 3 * 3600e3), block(t)]) {
        const r = await fetch(`${JMA}/data/point/${id}/${b}.json`, { headers: { 'user-agent': UA }, signal: AbortSignal.timeout(10000) });
        if (r.ok) Object.assign(rows, await r.json());
      }
      // snow is reported on the hour: take the newest hour with a good reading (quality flag 0)
      const keys = Object.keys(rows).filter(k => rows[k].snow && rows[k].snow[1] === 0).sort();
      const k = keys[keys.length - 1]; if (!k) return;
      const v = rows[k], q = a => a && a[1] === 0 ? a[0] : null;
      const at = `${k.slice(0, 4)}-${k.slice(4, 6)}-${k.slice(6, 8)}T${k.slice(8, 10)}:${k.slice(10, 12)}:00+09:00`;
      out[id] = Object.assign({ id, at, depth: q(v.snow), new24: q(v.snow24h), new6: q(v.snow6h), temp: q(v.temp) }, st);
    } catch (e) {}
  }));
  return out;
}

module.exports = { TENKI, AMEDAS, parseTenki, getTenki, getAmedas };
