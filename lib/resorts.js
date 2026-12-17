'use strict';
// The one list of mountains. Every part of NamiPow (cameras, forecast, snow depth, lifts, maps, season
// history, outlook, alerts) reads it from here, so adding a mountain is one entry.
//
//   forecast: where the five-model forecast is asked for (lat, lon, height) + Snow-Forecast.com pages
//   spots:    top and base points for the model snow-depth chart [lat, lon, height]
//   station:  where to look for the nearest JMA weather station (season history)
//   hv:       Hakuba Valley status pages (lifts + the resort's snow report), by slug
//   lifts:    lifts.json keys shown for this mountain ('shiga' comes from its own live feed)
//   hero:     cameras tried first for the Today picture
//   runStatus: true when the resort publishes open/closed per run
//
// Sources for each number are noted on its line. Positions come from OpenStreetMap; heights from the
// resorts' own pages unless noted.
const RESORTS = [
  { key: 'happo', name: 'Happo-one', short: 'Happo', jp: '八方尾根', place: 'Hakuba', group: 'Hakuba Valley',
    forecast: { lat: 36.692, lon: 137.800, elev: 1680, sf: ['Happo-One'] },
    spots: { top: [36.698, 137.792, 1831], base: [36.697, 137.833, 760] },
    station: [36.697, 137.833], hv: ['happo'], lifts: ['happo'], hero: ['h-usagi', 'h-alpen', 'h-gondola'], runStatus: false,
    status: 'https://www.hakubavalley.com/en/weather_en/detail_happo_en/' },
  { key: 'goryu', name: 'Hakuba47 & Goryu', short: '47 & Goryu', jp: '白馬47・五竜', place: 'Hakuba', group: 'Hakuba Valley',
    forecast: { lat: 36.664, lon: 137.815, elev: 1515, sf: ['HakubaGoryu', 'Hakuba47'] },
    spots: { top: [36.663, 137.800, 1676], base: [36.665, 137.833, 750] },
    station: [36.665, 137.833], hv: ['goryu', 'h47'], lifts: ['goryu', 'h47'], hero: ['g-alps-w', 'g-47', 'g-toomi'], runStatus: false,
    status: 'https://www.hakubavalley.com/en/weather_en/detail_goryu_en/' },
  // Iwatake: 750–1,289 m (official). Summit area 36.724, 137.842 and gondola base 36.717, 137.859 (OpenStreetMap).
  { key: 'iwatake', name: 'Iwatake', short: 'Iwatake', jp: '白馬岩岳', place: 'Hakuba', group: 'Hakuba Valley',
    forecast: { lat: 36.724, lon: 137.842, elev: 1289, sf: ['HakubaIwatake'] },
    spots: { top: [36.724, 137.842, 1289], base: [36.717, 137.859, 750] },
    station: [36.717, 137.859], hv: ['iwatake'], lifts: ['iwatake'], hero: ['i-yt'], runStatus: false,
    status: 'https://www.hakubavalley.com/en/weather_en/detail_iwatake_en/' },
  // Tsugaike: 800–1,704 m (official). Tsuga-no-mori gondola station 36.7655, 137.8308 (OpenStreetMap; 1,580 m
  // per the resort's camera page). Base: Kane-no-naru-oka, Romance lift 36.751, 137.859.
  { key: 'tsugaike', name: 'Tsugaike', short: 'Tsugaike', jp: '栂池高原', place: 'Otari', group: 'Hakuba Valley',
    forecast: { lat: 36.7655, lon: 137.8308, elev: 1580, sf: ['TsugaikeKogen'] },
    spots: { top: [36.7655, 137.8308, 1704], base: [36.751, 137.859, 800] },
    station: [36.751, 137.859], hv: ['tsugaike'], lifts: ['tsugaike'], hero: ['t-tsuganomori', 't-carpark', 't-kanenaru'], runStatus: false,
    status: 'https://www.hakubavalley.com/en/weather_en/detail_tsugaike_en/' },
  // Cortina: 872–1,402 m (SURF&SNOW). Top near Mt Hieda 36.784, 137.869; base at Hotel Green Plaza 36.7755, 137.8875 (OpenStreetMap).
  { key: 'cortina', name: 'Cortina', short: 'Cortina', jp: '白馬コルチナ', place: 'Otari', group: 'Hakuba Valley',
    forecast: { lat: 36.784, lon: 137.869, elev: 1402, sf: ['HakubaCortinaKokusai'] },
    spots: { top: [36.784, 137.869, 1402], base: [36.7755, 137.8875, 872] },
    station: [36.7755, 137.8875], hv: ['cortina'], lifts: ['cortina'], hero: ['c-base'], runStatus: false,
    status: 'https://www.hakubavalley.com/en/weather_en/detail_cortina_en/' },
  { key: 'nozawa', name: 'Nozawa', short: 'Nozawa', jp: '野沢温泉', place: 'Nozawa Onsen', group: 'Nozawa & Shiga',
    forecast: { lat: 36.910, lon: 138.408, elev: 1650, sf: ['Nozawa-Onsen'] },
    spots: { top: [36.921, 138.428, 1650], base: [36.922, 138.444, 565] },
    station: [36.922, 138.444], hv: [], lifts: ['nozawa'], hero: ['n-hik-yt', 'n-ueno', 'n-top'], runStatus: true,
    status: 'https://nozawaski.com/winter/course/' },
  { key: 'shiga', name: 'Shiga Kogen', short: 'Shiga', jp: '志賀高原', place: 'Yamanouchi', group: 'Nozawa & Shiga',
    forecast: { lat: 36.700, lon: 138.515, elev: 1800, sf: ['ShigaKogenGiant', 'Yokoteyama'] },
    spots: { top: [36.665, 138.528, 2307], base: [36.722, 138.469, 1415] },
    station: [36.722, 138.469], hv: [], lifts: ['shiga'], hero: ['s-yokote', 's-ichi-main', 's-tate'], runStatus: true,
    status: 'https://www.shigakogen-ski.or.jp/lift/' }
];

const KEYS = RESORTS.map(r => r.key);
const byKey = k => RESORTS.find(r => r.key === k);
// What the app needs to know about each mountain (no server-only detail).
const forApp = () => RESORTS.map(r => ({ key: r.key, name: r.name, short: r.short, jp: r.jp, group: r.group, pt: [r.forecast.lat, r.forecast.lon],
  hero: r.hero, lifts: r.lifts, runStatus: r.runStatus, status: r.status }));

module.exports = { RESORTS, KEYS, byKey, forApp };
