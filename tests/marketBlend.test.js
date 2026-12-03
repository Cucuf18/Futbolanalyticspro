import test from 'node:test';
import assert from 'node:assert/strict';
import * as B from '../server/services/marketBlend.js';
import { calculateMatchPrediction } from '../server/services/predictorEngine.js';

const close = (a, b, eps = 1e-6) => assert.ok(Math.abs(a - b) < eps, `${a} no es ~${b}`);
const RHO = -0.1;

test('blendProbs: 85/15, suma 1 y respeta los extremos', () => {
  const m = { h: 0.5, d: 0.25, a: 0.25 };
  const r = { h: 0.7, d: 0.2, a: 0.1 };
  const b = B.blendProbs(m, r, 0.85);
  close(b.h + b.d + b.a, 1);
  close(b.h, 0.85 * 0.7 + 0.15 * 0.5);
  close(B.blendProbs(m, r, 0).h, 0.5);
  close(B.blendProbs(m, r, 1).h, 0.7);
});

test('modo balance: conserva el total de goles y reproduce la diferencia local-visita objetivo', () => {
  const out = B.blendWithMarketRating({ lh: 1.4, la: 1.1, rho: RHO, marketProbs: { h: 0.6, d: 0.22, a: 0.18 }, mode: 'balance' });
  close(out.lh + out.la, 2.5, 1e-9);
  close(out.achieved.h - out.achieved.a, out.target.h - out.target.a, 1e-5);
  assert.ok(out.lh > 1.4, 'el mercado ve mas fuerte al local: sube su gol esperado');
});

test('modo both: reproduce las TRES probabilidades objetivo', () => {
  const out = B.blendWithMarketRating({ lh: 1.4, la: 1.1, rho: RHO, marketProbs: { h: 0.6, d: 0.22, a: 0.18 }, mode: 'both' });
  close(out.achieved.h, out.target.h, 1e-5);
  close(out.achieved.d, out.target.d, 1e-4);
  close(out.achieved.a, out.target.a, 1e-5);
});

test('si el mercado coincide con el modelo, casi no cambia nada', () => {
  const mp = B.matrixProbs(1.5, 1.2, RHO);
  const out = B.blendWithMarketRating({ lh: 1.5, la: 1.2, rho: RHO, marketProbs: mp });
  close(out.lh, 1.5, 1e-3);
  close(out.la, 1.2, 1e-3);
});

test('entradas invalidas devuelven null; los goles quedan acotados', () => {
  assert.equal(B.blendWithMarketRating({ lh: 1.4, la: 1.1, rho: RHO, marketProbs: null }), null);
  assert.equal(B.blendWithMarketRating({ lh: 1.4, la: 1.1, rho: RHO, marketProbs: { h: 0.5, d: NaN, a: 0.2 } }), null);
  const extreme = B.blendWithMarketRating({ lh: 1.4, la: 1.1, rho: RHO, marketProbs: { h: 0.97, d: 0.02, a: 0.01 } });
  assert.ok(extreme.lh <= 4.5 && extreme.la >= 0.35);
});

// ---------- integracion con el motor ----------
const team = (id, name, pos) => ({ id, name, shortName: name, position: pos, played: 12, won: 6, drawn: 3, lost: 3, goalsFor: 20, goalsAgainst: 12, points: 21, form: [], lastMatchDate: null });
const hist = (id) => ({
  known: true, count: 30, form: ['W', 'D', 'W', 'L', 'W'], lastMatchDate: '2026-11-20T15:00:00Z',
  attack: { overall: 1.5, home: 1.5, away: 1.5 }, defense: { overall: 1.2, home: 1.2, away: 1.2 },
  matches: Array.from({ length: 30 }, (_, i) => ({ date: new Date(Date.parse('2026-11-20') - i * 7 * 86400000).toISOString(), isHome: i % 2 === 0, gf: 1 + (i % 3), ga: i % 2, result: 'W', opponentId: 900 + i, competition: 'PL' })),
});
const predict = (marketRating) => calculateMatchPrediction(team(1, 'A', 3), team(2, 'B', 9), [], null, null, {
  leagueId: 'PL', isLiveData: true, skipMonteCarlo: true, now: Date.parse('2026-11-27'),
  homeHistory: hist(1), awayHistory: hist(2), marketRating,
});

test('motor: con ratings del mercado el 1X2 se acerca a ellos y el modelo queda marcado', () => {
  const base = predict(null);
  assert.equal(base.model.marketRating, false);
  const mr = { probs: { h: 0.2, d: 0.28, a: 0.52 } }; // el mercado cree mucho mas en el visitante
  const withMr = predict(mr);
  assert.equal(withMr.model.marketRating, true);
  assert.ok(withMr.probabilities.awayWin > base.probabilities.awayWin + 10, 'el visitante sube con claridad');
  assert.ok(withMr.probabilities.homeWin < base.probabilities.homeWin - 10);
  const sum = withMr.probabilities.homeWin + withMr.probabilities.draw + withMr.probabilities.awayWin;
  assert.ok(sum >= 99 && sum <= 101);
});

test('motor: MARKET_RATINGS=off ignora los ratings', () => {
  process.env.MARKET_RATINGS = 'off';
  try {
    const p = predict({ probs: { h: 0.2, d: 0.28, a: 0.52 } });
    assert.equal(p.model.marketRating, false);
  } finally {
    delete process.env.MARKET_RATINGS;
  }
});
