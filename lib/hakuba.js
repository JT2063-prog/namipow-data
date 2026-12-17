// Hakuba Valley resorts' live lift status and snow report from the Hakuba Valley site (lifts only; no run status is published).
'use strict';
// key in NamiPow -> slug on hakubavalley.com
const PAGES = { happo: 'happo', goryu: 'goryu', h47: 'hakuba47', iwatake: 'iwatake', tsugaike: 'tsugaike', cortina: 'cortina' };
// Name for a snow-report row that has no area name of its own
const FALLBACK = { happo: 'Happo-one', goryu: 'Goryu', h47: '', iwatake: 'Iwatake', tsugaike: 'Tsugaike', cortina: 'Cortina' };
const norm = s => String(s || '').replace(/<[^>]*>/g, '').replace(/[（(].*$/, '').replace(/\s+/g, ' ').trim().toLowerCase();
const status = t => /closed|suspend|stop|運休|終了/i.test(t) ? 'closed' : /hold|stand|wait|prepar|delay|準備|待/i.test(t) ? 'standby' : /open|operat|運行/i.test(t) ? 'open' : null;
function parseLifts(html) {
  const out = {};
  const table = (html.match(/<table[^>]*id="y-lift-table"[\s\S]*?<\/table>/) || [''])[0];
  for (const m of table.replace(/<!--[\s\S]*?-->/g, '').matchAll(/<tr[^>]*>\s*<td[^>]*>([\s\S]*?)<\/td>\s*<td[^>]*>([\s\S]*?)<\/td>/g)) {
    const name = norm(m[1]); if (!name || name in out) continue;   // first row wins (day status, not night/sunrise)
    out[name] = status(m[2].replace(/<[^>]*>/g, ''));
  }
  return out;
}
// Weather & snow report table: Area | Weather | Temperature | Snow Depth | today's snowfall | Total | Condition
// Heights: Tsuga-no-mori 1,580 m from Tsugaike's own camera page; the others from the resorts' maps.
const JA = { 'アルプス平': ['Alps-daira', 1515], '黒菱': ['Kurobishi', 1680], '兎平': ['Usagidaira', 1400], '八方池山荘': ['Happo-ike', 1830], '山頂': ['Summit', null], '山麓': ['Base', null], 'とおみ': ['Toomi', 760], 'いいもり': ['Iimori', 820], '栂の森': ['Tsuga-no-mori', 1580], '白馬コルチナスキー場': ['Cortina', null], '岩岳': ['Iwatake', null] };
function parseDepth(html) {
  const t = (html.match(/<table[^>]*>(?:(?!<\/table>)[\s\S])*?Snow Depth[\s\S]*?<\/table>/i) || [''])[0];
  const out = [];
  for (const m of t.matchAll(/<tr[^>]*>([\s\S]*?)<\/tr>/g)) {
    // The area name is a header cell (<th>), so read both kinds of cell. If a row has no area cell the
    // first cell is the weather: then the columns start one earlier.
    const c = [...m[1].matchAll(/<t([hd])[^>]*>([\s\S]*?)<\/t[hd]>/g)].map(x => x[2].replace(/<[^>]*>/g, '').replace(/&nbsp;/g, ' ').trim());
    if (c.length < 5) continue;
    const num = v => { const t = String(v).replace(/cm|℃|°C|\s/gi, ''); return /^-?\d+(\.\d+)?$/.test(t) ? Number(t) : null; };
    const noArea = /^(sunny|fine|clear|cloudy|overcast|snow|light snow|heavy snow|rain|fog|晴|曇|雪|雨|霧)/i.test(c[0]);
    const r = noArea ? [''].concat(c) : c;   // r: area, weather, temp, depth, today's snowfall, total
    if (num(r[3]) == null && num(r[4]) == null) continue;   // header row
    const [en, elev] = JA[r[0]] || [r[0] || '', null];
    out.push({ name: en, elev, cm: num(r[3]), today: num(r[4]), total: num(r[5]), temp: num(r[2]), weather: r[1] || null });
  }
  const upd = (html.match(/WEATHER&(?:amp;)?SNOW REPORT[\s\S]{0,200}?(\d{4}\/\d{2}\/\d{2} \d{2}:\d{2})/) || [])[1] || null;
  return out.map(x => Object.assign(x, { updated: upd }));
}
let cache = null, cacheAt = 0;
async function getHakuba() {
  if (cache && Date.now() - cacheAt < 10 * 60e3) return cache;
  const res = { at: new Date().toISOString() };
  await Promise.all(Object.entries(PAGES).map(async ([k, slug]) => {
    const ac = new AbortController(); const t = setTimeout(() => ac.abort(), 12e3);
    try {
      const r = await fetch(`https://www.hakubavalley.com/en/weather_en/detail_${slug}_en/`, { signal: ac.signal, headers: { 'user-agent': 'Mozilla/5.0 NamiPow' } });
      if (r.ok) { const html = await r.text(); res[k] = parseLifts(html); res[k + 'Depth'] = parseDepth(html).map(x => Object.assign(x, { name: x.name || FALLBACK[k] })); } else { res[k] = (cache && cache[k]) || {}; res[k + 'Depth'] = (cache && cache[k + 'Depth']) || []; }
    } catch (e) { console.log('[nami] hakuba status failed:', k, e.message); res[k] = (cache && cache[k]) || {}; res[k + 'Depth'] = (cache && cache[k + 'Depth']) || []; }
    finally { clearTimeout(t); }
  }));
  cache = res; cacheAt = Date.now(); return cache;
}
module.exports = { getHakuba, parseLifts, parseDepth, norm, PAGES };
