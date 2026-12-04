import { parseCsv, devig, sameTeam } from './marketOdds.js';

/**
 * RATINGS APRENDIDOS DE LAS CUOTAS PASADAS
 * ------------------------------------------------------------------
 * Cada equipo recibe un rating que se ajusta para REPRODUCIR las
 * probabilidades que el mercado dio en sus partidos anteriores (cierre,
 * sin usar resultados). Para predecir el siguiente partido se usan esos
 * ratings, sin mirar sus cuotas. Es el cambio que mas acerco el modelo al
 * mercado en el laboratorio (docs/LABORATORIO_MODELO.md).
 *
 * Sigue siendo PEOR que el mercado y no da ventaja apostando.
 *
 * Datos: CSV gratuitos de football-data.co.uk (los mismos de las cuotas),
 * temporada actual y la anterior, de las 8 ligas medidas.
 */

export const MR = {
  ETA: 1.0, // cuanto se ajusta el rating en cada partido
  DRAW_C: 0.8, // constante de empate (modelo de Davidson)
  SEASON_DECAY: 0.85, // al empezar temporada los ratings se encogen hacia 0
  HFA_INIT: 0.3, // ventaja de local inicial (en escala de log-cuotas)
  HFA_ETA: 0.02,
  HFA_SCALE: 0.3,
  MIN_RATED: 5, // partidos que debe tener cada equipo para usar el rating
  BLEND_WEIGHT: 0.85, // peso de los ratings frente al modelo de goles
};

export const CODE_BY_LEAGUE = { PL: 'E0', ELC: 'E1', PD: 'SP1', SA: 'I1', BL1: 'D1', FL1: 'F1', DED: 'N1', PPL: 'P1' };

/* ───────────── nucleo (puro) ───────────── */
export function createState() {
  return { teams: new Map(), hfa: new Map() };
}

const keyOf = (leagueId, team) => `${leagueId}|${team}`;

/** Probabilidades (local, empate, visita) a partir de la diferencia de rating. */
export function ratingProbs(dhat, c = MR.DRAW_C) {
  const ph = Math.exp(dhat / 2);
  const pa = Math.exp(-dhat / 2);
  const z = ph + pa + c;
  return { h: ph / z, d: c / z, a: pa / z };
}

/** Rating efectivo: si el equipo aun no jugo esta temporada, se aplica el encogimiento. */
function effective(team, seasonKey) {
  if (!team) return 0;
  return team.season !== seasonKey ? team.r * MR.SEASON_DECAY : team.r;
}

/** Prediccion sin modificar el estado. */
export function predictRating(state, leagueId, home, away, seasonKey) {
  const h = state.teams.get(keyOf(leagueId, home));
  const a = state.teams.get(keyOf(leagueId, away));
  const dhat = effective(h, seasonKey) - effective(a, seasonKey) + (state.hfa.get(leagueId) ?? MR.HFA_INIT);
  return { dhat, probs: ratingProbs(dhat), nHome: h?.n ?? 0, nAway: a?.n ?? 0 };
}

/**
 * Procesa un partido en orden cronologico: devuelve la prediccion ANTES de
 * verlo y luego aprende de las probabilidades del mercado (si las hay).
 */
export function observe(state, leagueId, home, away, seasonKey, marketProbs) {
  const kh = keyOf(leagueId, home);
  const ka = keyOf(leagueId, away);
  for (const k of [kh, ka]) {
    const t = state.teams.get(k);
    if (t && t.season !== seasonKey) {
      t.r *= MR.SEASON_DECAY;
      t.season = seasonKey;
    }
  }
  const th = state.teams.get(kh) || { r: 0, season: seasonKey, n: 0 };
  const ta = state.teams.get(ka) || { r: 0, season: seasonKey, n: 0 };
  const hf = state.hfa.get(leagueId) ?? MR.HFA_INIT;
  const dhat = th.r - ta.r + hf;
  const prediction = { dhat, probs: ratingProbs(dhat), nHome: th.n, nAway: ta.n };

  if (marketProbs && marketProbs.every((p) => p > 0)) {
    const d = Math.log(marketProbs[0] / marketProbs[2]);
    const err = d - dhat;
    th.r += (MR.ETA * err) / 2;
    ta.r -= (MR.ETA * err) / 2;
    th.n++;
    ta.n++;
    state.hfa.set(leagueId, hf + MR.HFA_ETA * err * MR.HFA_SCALE);
  }
  th.season = seasonKey;
  ta.season = seasonKey;
  state.teams.set(kh, th);
  state.teams.set(ka, ta);
  return prediction;
}

/** Probabilidades de cierre de una fila del CSV: promedio, luego Bet365, luego Pinnacle, luego apertura. */
export function closingProbsFromRow(r) {
  const triple = (a, b, c) => [parseFloat(r[a]), parseFloat(r[b]), parseFloat(r[c])];
  for (const cols of [
    ['AvgCH', 'AvgCD', 'AvgCA'],
    ['B365CH', 'B365CD', 'B365CA'],
    ['PSCH', 'PSCD', 'PSCA'],
    ['AvgH', 'AvgD', 'AvgA'],
    ['B365H', 'B365D', 'B365A'],
  ]) {
    const p = devig(triple(...cols));
    if (p) return p;
  }
  return null;
}

/** Fecha dd/mm/aaaa (o dd/mm/aa) a milisegundos, para ordenar. */
export function rowTime(r) {
  const [dd, mm, yy] = String(r.Date || '').split('/');
  if (!dd || !mm || !yy) return NaN;
  const year = yy.length === 2 ? 2000 + Number(yy) : Number(yy);
  return Date.UTC(year, Number(mm) - 1, Number(dd));
}

/** Aprende de las filas de una temporada de una liga (se ordenan por fecha). */
export function learnSeason(state, leagueId, seasonKey, rows) {
  const ordered = rows
    .filter((r) => r.HomeTeam && r.AwayTeam && Number.isFinite(rowTime(r)))
    .sort((a, b) => rowTime(a) - rowTime(b));
  const preds = [];
  for (const r of ordered) preds.push(observe(state, leagueId, r.HomeTeam, r.AwayTeam, seasonKey, closingProbsFromRow(r)));
  return preds;
}

/** Busca el equipo del CSV que corresponde a un nombre de football-data.org. Si hay dudas, null. */
export function findRatedTeam(state, leagueId, name) {
  const prefix = `${leagueId}|`;
  const hits = [];
  for (const [k, t] of state.teams) {
    if (k.startsWith(prefix) && sameTeam(k.slice(prefix.length), name)) hits.push({ csvName: k.slice(prefix.length), team: t });
  }
  return hits.length === 1 ? hits[0] : null;
}

/** Prediccion para un partido con nombres de football-data.org. null si no es fiable. */
export function ratingForMatch(state, leagueId, homeName, awayName, seasonKey) {
  const h = findRatedTeam(state, leagueId, homeName);
  const a = findRatedTeam(state, leagueId, awayName);
  if (!h || !a) return null;
  if (h.team.n < MR.MIN_RATED || a.team.n < MR.MIN_RATED) return null;
  const p = predictRating(state, leagueId, h.csvName, a.csvName, seasonKey);
  return { ...p, homeCsv: h.csvName, awayCsv: a.csvName };
}

/* ───────────── descarga (produccion) ───────────── */
const BASE = 'https://www.football-data.co.uk/mmz4281';
const TTL_MS = 12 * 60 * 60 * 1000;

/** Claves de temporada de football-data.co.uk: en agosto empieza una nueva ("2627"). */
export function seasonKeys(now = new Date()) {
  const y = now.getUTCMonth() >= 7 ? now.getUTCFullYear() : now.getUTCFullYear() - 1;
  const key = (start) => `${String(start).slice(2)}${String(start + 1).slice(2)}`;
  return { current: key(y), previous: key(y - 1) };
}

async function fetchRows(seasonKey, code) {
  try {
    const res = await fetch(`${BASE}/${seasonKey}/${code}.csv`, { signal: AbortSignal.timeout(10000) });
    if (!res.ok) return null;
    return parseCsv(await res.text());
  } catch {
    return null;
  }
}

let cache = { value: null, at: 0 };
let building = null;
export function _resetForTests() {
  cache = { value: null, at: 0 };
  building = null;
}

/** Descarga y aprende de las dos temporadas de todas las ligas (ligas en paralelo, temporadas en orden). */
async function buildState(now) {
  const { current, previous } = seasonKeys(now);
  const state = createState();
  const loaded = {};
  await Promise.all(
    Object.entries(CODE_BY_LEAGUE).map(async ([leagueId, code]) => {
      loaded[leagueId] = 0;
      for (const key of [previous, current]) {
        const rows = await fetchRows(key, code);
        if (rows?.length) {
          learnSeason(state, leagueId, key, rows);
          loaded[leagueId] += rows.length;
        }
      }
    })
  );
  return { state, seasonKey: current, builtAt: new Date().toISOString(), loaded };
}

function startBuild(now) {
  if (building) return building;
  building = (async () => {
    try {
      const value = await buildState(now);
      // Solo se recuerda si se descargo algo: un fallo total no reemplaza lo que ya habia.
      if (Object.values(value.loaded).some((n) => n > 0)) cache = { value, at: Date.now() };
    } finally {
      building = null;
    }
  })();
  return building;
}

/**
 * Estado de los ratings. Nunca hace esperar al usuario: si no esta listo
 * devuelve null (o el anterior, aunque este vencido) y se construye en
 * segundo plano. Con { wait: true } espera a que termine (arranque y tests).
 */
export async function getRatingState(now = new Date(), { wait = false } = {}) {
  if (cache.value && Date.now() - cache.at < TTL_MS) return cache.value;
  const pending = startBuild(now);
  if (cache.value) return cache.value; // el anterior, mientras se actualiza
  if (wait) {
    await pending;
    return cache.value;
  }
  return null;
}

/** Estado de los ratings, para /api/health: asi se puede comprobar sin mirar los registros. */
export function getRatingStatus() {
  const v = cache.value;
  const loaded = v?.loaded || {};
  const ratedTeams = v ? [...v.state.teams.values()].filter((t) => t.n >= MR.MIN_RATED).length : 0;
  return {
    listos: Boolean(v),
    descargando: Boolean(building),
    construidosEn: v?.builtAt || null,
    temporada: v?.seasonKey || null,
    partidosPorLiga: loaded,
    equiposConRating: ratedTeams,
  };
}

/** Para calentar los ratings al arrancar el servidor. */
export function warmUp(now = new Date()) {
  return getRatingState(now, { wait: true }).catch(() => null);
}

/** Probabilidades 1X2 aprendidas de las cuotas pasadas para un partido, o null si no se pueden dar (sin esperar). */
export async function getMarketRating(leagueId, homeName, awayName, now = new Date()) {
  if (!CODE_BY_LEAGUE[leagueId]) return null;
  try {
    const ready = await getRatingState(now);
    if (!ready) return null;
    const r = ratingForMatch(ready.state, leagueId, homeName, awayName, ready.seasonKey);
    return r ? { probs: r.probs, dhat: r.dhat, homeSample: r.nHome, awaySample: r.nAway } : null;
  } catch {
    return null;
  }
}
