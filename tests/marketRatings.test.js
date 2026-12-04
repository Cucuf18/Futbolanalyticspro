import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'fs';
import * as M from '../server/services/marketRatings.js';

const close = (a, b, eps = 1e-9) => assert.ok(Math.abs(a - b) < eps, `${a} no es ~${b}`);

test('PARIDAD con la version de Python: 320 partidos en dos temporadas, incluida la rotacion de temporada', () => {
  const fx = JSON.parse(fs.readFileSync(new URL('./marketRatings_parity.json', import.meta.url), 'utf8'));
  const state = M.createState();
  const got = [];
  for (const s of fx.seasons) got.push(...M.learnSeason(state, 'PL', s.key, s.rows));
  assert.equal(got.length, fx.expected.length);
  for (let i = 0; i < got.length; i++) {
    const e = fx.expected[i];
    close(got[i].dhat, e.dhat);
    close(got[i].probs.h, e.h);
    close(got[i].probs.d, e.d);
    close(got[i].probs.a, e.a);
    assert.equal(got[i].nHome, e.nH);
    assert.equal(got[i].nAway, e.nA);
  }
});

test('ratingProbs: suman 1, el mejor tiene mas probabilidad y diferencia 0 da simetria', () => {
  const p = M.ratingProbs(0.8);
  close(p.h + p.d + p.a, 1);
  assert.ok(p.h > p.a);
  const s = M.ratingProbs(0);
  close(s.h, s.a);
});

test('aprender: si el mercado dice que A es mucho mejor que B, el rating de A sube y el de B baja', () => {
  const st = M.createState();
  for (let i = 0; i < 30; i++) M.observe(st, 'PL', 'A', 'B', '2627', [0.7, 0.2, 0.1]);
  const p = M.predictRating(st, 'PL', 'A', 'B', '2627').probs;
  assert.ok(p.h > 0.55 && p.h < 0.85, `p.h=${p.h}`);
  assert.ok(st.teams.get('PL|A').r > 0 && st.teams.get('PL|B').r < 0);
  assert.equal(st.teams.get('PL|A').n, 30);
});

test('un partido sin cuotas utilizables no cambia los ratings, pero si se predice', () => {
  const st = M.createState();
  const before = M.observe(st, 'PL', 'A', 'B', '2627', null);
  assert.equal(st.teams.get('PL|A').r, 0);
  assert.equal(st.teams.get('PL|A').n, 0);
  close(before.probs.h + before.probs.d + before.probs.a, 1);
});

test('nueva temporada: el rating se encoge, tambien al predecir antes del primer partido', () => {
  const st = M.createState();
  for (let i = 0; i < 20; i++) M.observe(st, 'PL', 'A', 'B', '2526', [0.7, 0.2, 0.1]);
  const rOld = st.teams.get('PL|A').r;
  const virtual = M.predictRating(st, 'PL', 'A', 'B', '2627');
  const real = M.predictRating(st, 'PL', 'A', 'B', '2526');
  assert.ok(virtual.probs.h < real.probs.h, 'con encogimiento, menos seguro');
  assert.equal(st.teams.get('PL|A').r, rOld);
  M.observe(st, 'PL', 'A', 'B', '2627', null);
  close(st.teams.get('PL|A').r, rOld * M.MR.SEASON_DECAY);
});

test('closingProbsFromRow: usa el cierre promedio y cae a otras columnas si faltan', () => {
  const p = M.closingProbsFromRow({ AvgCH: '2', AvgCD: '3.5', AvgCA: '4' });
  close(p[0] + p[1] + p[2], 1);
  const fb = M.closingProbsFromRow({ AvgCH: '', B365CH: '2', B365CD: '3.5', B365CA: '4' });
  close(fb[0], p[0]);
  const op = M.closingProbsFromRow({ AvgH: '2', AvgD: '3.5', AvgA: '4' });
  close(op[0], p[0]);
  assert.equal(M.closingProbsFromRow({}), null);
});

test('findRatedTeam / ratingForMatch: une nombres de football-data.org, exige muestra y descarta dudas', () => {
  const st = M.createState();
  for (let i = 0; i < 8; i++) M.observe(st, 'PL', 'Man City', 'Wolves', '2627', [0.7, 0.2, 0.1]);
  M.observe(st, 'PL', 'Man United', 'Arsenal', '2627', [0.3, 0.3, 0.4]);
  assert.equal(M.findRatedTeam(st, 'PL', 'Manchester City FC').csvName, 'Man City');
  assert.equal(M.findRatedTeam(st, 'PL', 'Wolverhampton Wanderers FC').csvName, 'Wolves');
  const ok = M.ratingForMatch(st, 'PL', 'Manchester City FC', 'Wolverhampton Wanderers FC', '2627');
  assert.ok(ok.probs.h > ok.probs.a);
  assert.equal(M.ratingForMatch(st, 'PL', 'Manchester United FC', 'Arsenal FC', '2627'), null);
  assert.equal(M.ratingForMatch(st, 'PL', 'Chelsea FC', 'Wolves', '2627'), null);
});

test('seasonKeys: en noviembre de 2026 la actual es 2627; en julio sigue la anterior', () => {
  assert.deepEqual(M.seasonKeys(new Date('2026-11-28T12:00:00Z')), { current: '2627', previous: '2526' });
  assert.deepEqual(M.seasonKeys(new Date('2026-07-15T12:00:00Z')), { current: '2526', previous: '2425' });
  assert.deepEqual(M.seasonKeys(new Date('2026-08-01T12:00:00Z')), { current: '2627', previous: '2526' });
});

test('getMarketRating nunca hace esperar: sin datos listos devuelve null y construye en segundo plano', async () => {
  M._resetForTests();
  const saved = globalThis.fetch;
  const header = 'Div,Date,HomeTeam,AwayTeam,AvgCH,AvgCD,AvgCA';
  const rows = [];
  for (let i = 0; i < 8; i++) rows.push(`E0,${String(10 + i).padStart(2, '0')}/09/2026,Man City,Wolves,1.4,5,8`);
  let calls = 0;
  let release;
  const gate = new Promise((r) => { release = r; });
  globalThis.fetch = async (url) => {
    calls++;
    await gate; // simula una descarga lenta
    return { ok: String(url).includes('/E0.csv'), status: 200, text: async () => [header, ...rows].join('\n') };
  };
  const now = new Date('2026-11-28T12:00:00Z');
  try {
    const t0 = Date.now();
    const first = await M.getMarketRating('PL', 'Manchester City FC', 'Wolverhampton Wanderers FC', now);
    assert.equal(first, null, 'no espera a la descarga');
    assert.ok(Date.now() - t0 < 500, 'respuesta inmediata aunque la descarga siga en curso');
    release();
    await M.getRatingState(now, { wait: true }); // esperar a que termine
    const second = await M.getMarketRating('PL', 'Manchester City FC', 'Wolverhampton Wanderers FC', now);
    assert.ok(second.probs.h > 0.5);
    const after = calls;
    await M.getMarketRating('PL', 'Manchester City FC', 'Wolverhampton Wanderers FC', now);
    assert.equal(calls, after, 'ya en memoria: no vuelve a descargar');
    assert.equal(await M.getMarketRating('BSA', 'A', 'B'), null); // liga sin archivos
  } finally {
    globalThis.fetch = saved;
  }
});

test('si la descarga falla por completo, no se guarda el fallo y se puede reintentar', async () => {
  M._resetForTests();
  const saved = globalThis.fetch;
  globalThis.fetch = async () => ({ ok: false, status: 503, text: async () => '' });
  try {
    assert.equal(await M.warmUp(new Date('2026-11-28T12:00:00Z')), null);
    assert.equal(await M.getMarketRating('PL', 'Manchester City FC', 'Wolverhampton Wanderers FC'), null);
    // getMarketRating deja una descarga en segundo plano: se espera a que acabe (tambien falla)
    assert.equal(await M.warmUp(new Date('2026-11-28T12:00:00Z')), null);
  } finally {
    globalThis.fetch = saved;
  }
  const header = 'Div,Date,HomeTeam,AwayTeam,AvgCH,AvgCD,AvgCA';
  const rows = Array.from({ length: 8 }, (_, i) => `E0,${String(10 + i).padStart(2, '0')}/09/2026,Man City,Wolves,1.4,5,8`);
  globalThis.fetch = async (url) => ({ ok: String(url).includes('/E0.csv'), status: 200, text: async () => [header, ...rows].join('\n') });
  try {
    await M.warmUp(new Date('2026-11-28T12:00:00Z'));
    const r = await M.getMarketRating('PL', 'Manchester City FC', 'Wolverhampton Wanderers FC', new Date('2026-11-28T12:00:00Z'));
    assert.ok(r && r.probs.h > 0.5);
  } finally {
    globalThis.fetch = saved;
  }
});

test('con datos vencidos se sirve lo anterior mientras se actualiza', async () => {
  M._resetForTests();
  const saved = globalThis.fetch;
  const header = 'Div,Date,HomeTeam,AwayTeam,AvgCH,AvgCD,AvgCA';
  const rows = Array.from({ length: 8 }, (_, i) => `E0,${String(10 + i).padStart(2, '0')}/09/2026,Man City,Wolves,1.4,5,8`);
  globalThis.fetch = async (url) => ({ ok: String(url).includes('/E0.csv'), status: 200, text: async () => [header, ...rows].join('\n') });
  const now = new Date('2026-11-28T12:00:00Z');
  const realNow = Date.now;
  try {
    await M.warmUp(now);
    Date.now = () => realNow() + 13 * 3600 * 1000; // pasan 13 h: vencido
    const r = await M.getMarketRating('PL', 'Manchester City FC', 'Wolverhampton Wanderers FC', now);
    assert.ok(r && r.probs.h > 0.5, 'responde con lo anterior sin esperar');
  } finally {
    Date.now = realNow;
    globalThis.fetch = saved;
  }
});

test('getRatingStatus: indica si los ratings estan listos y cuantos equipos tienen rating', async () => {
  M._resetForTests();
  const before = M.getRatingStatus();
  assert.equal(before.listos, false);
  assert.equal(before.equiposConRating, 0);
  const saved = globalThis.fetch;
  const header = 'Div,Date,HomeTeam,AwayTeam,AvgCH,AvgCD,AvgCA';
  const rows = Array.from({ length: 8 }, (_, i) => `E0,${String(10 + i).padStart(2, '0')}/09/2026,Man City,Wolves,1.4,5,8`);
  globalThis.fetch = async (url) => ({ ok: String(url).includes('/E0.csv'), status: 200, text: async () => [header, ...rows].join('\n') });
  try {
    await M.warmUp(new Date('2026-11-28T12:00:00Z'));
    const after = M.getRatingStatus();
    assert.equal(after.listos, true);
    assert.equal(after.descargando, false);
    assert.equal(after.equiposConRating, 2);
    assert.equal(after.temporada, '2627');
    assert.ok(after.partidosPorLiga.PL > 0);
    assert.ok(after.construidosEn);
  } finally {
    globalThis.fetch = saved;
  }
});
