// Day-by-day depth for every spot a resort publishes (summit, mid station, base...), not just the top one.
// spots[mountain][spot] = { elev, days: { 'YYYY-MM-DD': cm } }. A reading counts for the day its own
// "updated" stamp gives (Japan time); readings with no stamp are skipped, so a stale page never fills days.
function readingDate(u, year) {
  const s = String(u || ''); let m = s.match(/(\d{4})[\/.\-](\d{1,2})[\/.\-](\d{1,2})/);
  if (m) return `${m[1]}-${m[2].padStart(2, '0')}-${m[3].padStart(2, '0')}`;
  m = s.match(/^(\d{1,2})\/(\d{1,2})\b/);
  if (!m) return null;
  // "12/29 12:22": the year is the one that puts the date nearest to when it was read
  const mo = Number(m[1]); const y = mo >= 8 && year.month < 8 ? year.year - 1 : mo < 8 && year.month >= 8 ? year.year + 1 : year.year;
  return `${y}-${m[1].padStart(2, '0')}-${m[2].padStart(2, '0')}`;
}
const JUNK = /^(Hakuba47 )?(Sunny|Snow|Cloudy|Rain|Snow Storm|Fine|Fair)$/i;
function merge(spots, official, readAt) {
  for (const k of Object.keys(spots)) for (const n of Object.keys(spots[k])) if (JUNK.test(n)) delete spots[k][n];
  const j = new Date(Date.parse(readAt) + 9 * 3600e3), year = { year: j.getUTCFullYear(), month: j.getUTCMonth() + 1 };
  const readDay = j.toISOString().slice(0, 10);
  for (const [k, rows] of Object.entries(official || {})) {
    for (const x of rows || []) {
      if (!x || !x.name || x.cm == null || x.fromSnapshot) continue;
      if (JUNK.test(x.name)) continue;   // early-season pages put the weather where the spot name goes
      const d = readingDate(x.updated, year);
      if (!d || d > readDay) continue;
      spots[k] = spots[k] || {};
      const s = spots[k][x.name] = spots[k][x.name] || { elev: x.elev || null, days: {} };
      if (x.elev) s.elev = x.elev;
      s.days[d] = x.cm;
    }
  }
  return spots;
}
module.exports = { merge, readingDate };
