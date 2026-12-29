// One-off: rebuild every spot's daily depth from the git history of depth.json, then save it into depth.json.
const { execSync } = require('child_process'), fs = require('fs'), { merge } = require('./lib/spots');
const commits = execSync('git log --reverse --format=%H -- depth.json').toString().trim().split('\n');
let spots = {};
for (const c of commits) {
  let d; try { d = JSON.parse(execSync(`git show ${c}:depth.json`, { maxBuffer: 64e6 }).toString()); } catch (e) { continue; }
  if (d.official && d.at) spots = merge(spots, d.official, d.at);
}
const cur = JSON.parse(fs.readFileSync('depth.json'));
cur.spots = merge(spots, cur.official, cur.at);
fs.writeFileSync('depth.json', JSON.stringify(cur));
for (const [k, v] of Object.entries(cur.spots)) console.log(k, Object.entries(v).map(([n, s]) => `${n}@${s.elev}: ${Object.keys(s.days).length}d (${Object.keys(s.days).sort()[0]}..) last ${s.days[Object.keys(s.days).sort().pop()]}`).join(' | '));
