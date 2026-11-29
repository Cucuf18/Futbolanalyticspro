import test from 'node:test';
import assert from 'node:assert/strict';
import { applyKnownBiases, correctionFor, BIAS } from '../server/services/biasCorrections.js';

const teamGoals = (line, prob) => ({ probability: prob, settle: { kind: 'TEAM_GOALS', side: 'HOME', line, over: false } });
const total = (prob) => ({ probability: prob, settle: { kind: 'GOALS_TOTAL', side: 'OVER', line: 2.5 } });

test('goles de un equipo en 1.5: resta 3.2 puntos en cualquier liga y categoria', () => {
  const r = applyKnownBiases(teamGoals(1.5, 74), 'PL');
  assert.equal(r.probability, 71);
  assert.equal(r.probabilityBeforeCorrection, 74);
  assert.equal(r.biasCorrection, BIAS.TEAM_GOALS_LINE_1_5);
  assert.equal(applyKnownBiases(teamGoals(1.5, 65), 'SA').probability, 62);
});

test('otras lineas de goles por equipo NO se tocan', () => {
  for (const line of [0.5, 2.5, 3.5]) {
    const p = teamGoals(line, 75);
    assert.equal(applyKnownBiases(p, 'PL'), p); // mismo objeto, sin copia
  }
});

test('Ligue 1 y Bundesliga: solo picks >= 70% y a mitad de fuerza', () => {
  assert.equal(applyKnownBiases(total(75), 'FL1').probability, 73);   // 75 - 1.6 = 73.4
  assert.equal(applyKnownBiases(total(75), 'BL1').probability, 74);   // 75 - 1.2 = 73.8
  const low = total(66);
  assert.equal(applyKnownBiases(low, 'FL1'), low);                    // por debajo de 70 no se toca
  const other = total(75);
  assert.equal(applyKnownBiases(other, 'PD'), other);                 // otras ligas no
});

test('no hay doble conteo: goles de un equipo en 1.5 en Ligue 1 solo resta 3.2', () => {
  assert.equal(applyKnownBiases(teamGoals(1.5, 75), 'FL1').probability, 72); // 75 - 3.2 = 71.8
  assert.equal(correctionFor(teamGoals(1.5, 75), 'FL1'), 3.2);
});

test('la probabilidad queda entera y acotada', () => {
  assert.equal(applyKnownBiases(teamGoals(1.5, 4), 'PL').probability, 3);
  assert.ok(Number.isInteger(applyKnownBiases(teamGoals(1.5, 77), 'PL').probability));
});

test('entradas raras no rompen', () => {
  assert.equal(applyKnownBiases(null, 'PL'), null);
  const sinProb = { settle: { kind: 'TEAM_GOALS', line: 1.5 } };
  assert.equal(applyKnownBiases(sinProb, 'PL'), sinProb);
  const sinSettle = { probability: 80 };
  assert.equal(applyKnownBiases(sinSettle, 'PL'), sinSettle);
});

test('BIAS_CORRECTIONS=off apaga todo', () => {
  process.env.BIAS_CORRECTIONS = 'off';
  try {
    const p = teamGoals(1.5, 74);
    assert.equal(applyKnownBiases(p, 'PL'), p);
  } finally {
    delete process.env.BIAS_CORRECTIONS;
  }
});
