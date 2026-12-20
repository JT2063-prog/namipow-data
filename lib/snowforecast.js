// More snow sources, for the accuracy ledger (identical copy in namipow-data/lib).
//
// Snow-Forecast.com: its own model's snowfall at the top lift, per morning / afternoon / night for six
// days, plus the resort-reported depth it shows. Read from the page as served (the table is in the HTML).

const UA = 'Mozilla/5.0 (NamiPow snow app)';

// Snow-Forecast page names (checked 21 Dec 2026 from the site's own resort list)
const SF = {
  happo:    ['Happo-One'],
  goryu:    ['HakubaGoryu', 'Hakuba47'],
  iwatake:  ['HakubaIwatake'],
  tsugaike: ['TsugaikeKogen'],
  cortina:  ['HakubaCortinaKokusai'],
  nozawa:   ['Nozawa-Onsen'],
  shiga:    ['Shiga-Kogen-Yakebitaiyama', 'Yokoteyama', 'IchinoseFamily', 'OkushigaKogen'],
};
const sfUrl = slug => `https://www.snow-forecast.com/resorts/${slug}/6day/top`;
const MON = { Jan: 1, Feb: 2, Mar: 3, Apr: 4, May: 5, Jun: 6, Jul: 7, Aug: 8, Sep: 9, Oct: 10, Nov: 11, Dec: 12 };
const pad = n => String(n).padStart(2, '0');

function parseSnowForecast(html) {
  html = String(html);
  const row = n => (html.match(new RegExp('<tr[^>]*data-row="' + n + '"[\\s\\S]*?</tr>')) || [''])[0];
  // the day header: one cell per day with its date and how many periods (columns) it spans
  const days = [...row('days').matchAll(/<td[^>]*>/g)].map(m => {
    const d = (m[0].match(/data-date="(\d{4}-\d\d-\d\d)"/) || [])[1], span = Number((m[0].match(/colspan="(\d+)"/) || [])[1] || 3);
    return d ? { date: d, span } : null;
  }).filter(Boolean);
  // snowfall per period: data-value when there is snow, a dash when none
  const cells = [...row('snow').matchAll(/<td[^>]*>([\s\S]*?)<\/td>/g)].map(m => {
    const v = (m[1].match(/data-value="([\d.]+)"/) || [])[1];
    return v != null ? Number(v) : /—|&mdash;|-/.test(m[1].replace(/<[^>]+>/g, '')) ? 0 : null;
  });
  if (!days.length || !cells.length) return null;
  const out = {}; let i = 0;
  for (const d of days) {
    const part = cells.slice(i, i + d.span); i += d.span;
    if (part.length === d.span && part.every(v => v != null)) out[d.date] = Math.round(part.reduce((a, b) => a + b, 0) * 10) / 10;
  }
  const is = html.match(/location-subheader-issued__value[^>]*>(?:<b>)?\s*(\d{1,2})(?:&thinsp;|\s)*(am|pm)\s+(\d{1,2})\s+([A-Z][a-z]{2})\s+(\d{4})/);
  let issued = null;
  if (is) { let h = Number(is[1]) % 12 + (is[2] === 'pm' ? 12 : 0); issued = `${is[5]}-${pad(MON[is[4]])}-${pad(is[3])}T${pad(h)}:00:00+09:00`; }
  const num = re => { const m = html.match(re); return m ? Number(m[1]) : null; };
  const last = html.match(/Last snowfall:<\/th>\s*<td>\s*(\d{1,2}) ([A-Z][a-z]{2}) (\d{4})/);
  return { issued, days: out,
    report: { top: num(/Top snow depth:<\/th>\s*<td>\s*<span class="snowht">(\d+)/), bottom: num(/Bottom snow depth:<\/th>\s*<td>\s*<span class="snowht">(\d+)/),
              fresh: num(/Fresh snowfall depth:<\/th>\s*<td>\s*<span class="snowht">(\d+)/), last: last ? `${last[3]}-${pad(MON[last[2]])}-${pad(last[1])}` : null } };
}
async function getSnowForecast() {
  const out = {};
  for (const [k, slugs] of Object.entries(SF)) {
    out[k] = [];
    for (const slug of slugs) {   // one page at a time: be gentle with their site
      try {
        const r = await fetch(sfUrl(slug), { headers: { 'user-agent': UA, 'accept-language': 'en' }, signal: AbortSignal.timeout(15000) });
        const body = await r.text(), p = r.ok ? parseSnowForecast(body) : null;
        if (p && Object.keys(p.days).length) out[k].push(Object.assign({ slug, url: sfUrl(slug) }, p));
        else console.log('snowforecast', slug, 'HTTP', r.status, 'bytes', body.length, p ? 'no days' : 'no table');
      } catch (e) { console.log('snowforecast', slug, e.message); }
      await new Promise(res => setTimeout(res, 1500));
    }
  }
  return out;
}

module.exports = { SF, parseSnowForecast, getSnowForecast };
