import test from 'node:test';
import assert from 'node:assert/strict';
import os from 'os';
import path from 'path';
import fs from 'fs';
import http from 'http';
import express from 'express';

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'fap-prof-'));
delete process.env.DATABASE_URL;
process.env.FOOTBALL_API_KEY = 'k';
process.env.BETS_TOKEN = 'clave-uno';
process.env.BETS_TOKEN_2 = 'clave-dos';
process.env.BETS_NAME_2 = 'Pruebas';
delete process.env.BETS_NAME;

const P = await import('../server/services/profiles.js');
const B = await import('../server/services/bets.js');
const { betsRouter } = await import('../server/betsRoutes.js');

const leg = (over = {}) => ({
  matchLabel: 'A vs B', label: 'Mas de 1.5 Goles', marketType: 'GOLES', probability: 75, odds: 1.3,
  leagueId: 'PL', homeTeamId: 1, awayTeamId: 2, settle: { kind: 'GOALS_TOTAL', side: 'OVER', line: 1.5 }, ...over,
});
const bet = (stake = 10) => ({ stake, odds: 1.3, legs: [leg()] });

test('loadProfiles: principal, cuentas numeradas, nombres por defecto y duplicados', () => {
  const env = { BETS_TOKEN: 'a', BETS_NAME: ' Mi cuenta ', BETS_TOKEN_2: 'b', BETS_TOKEN_3: 'c', BETS_NAME_3: 'Combinadas', BETS_TOKEN_4: 'a' };
  const ps = P.loadProfiles(env);
  assert.deepEqual(ps.map((p) => [p.id, p.name]), [['principal', 'Mi cuenta'], ['cuenta2', 'Cuenta 2'], ['cuenta3', 'Combinadas']]);
  assert.equal(ps.length, 3, 'la clave repetida de la cuenta 4 se ignora');
  assert.equal(P.loadProfiles({ BETS_NAME: 'x' }).length, 0, 'sin claves no hay cuentas');
  assert.equal(P.loadProfiles({ BETS_TOKEN_2: 'b' })[0].id, 'cuenta2', 'puede existir solo la cuenta 2');
  const many = {};
  for (let n = 2; n <= 12; n++) many[`BETS_TOKEN_${n}`] = `t${n}`;
  assert.equal(P.loadProfiles(many).length, 8, 'maximo 9 cuentas (hasta BETS_TOKEN_9)');
  assert.equal(P.loadProfiles({ BETS_TOKEN: '' }).length, 0, 'una clave vacia no cuenta');
});

test('profileForToken: cada clave abre SU cuenta; clave mala o vacia no abre ninguna', () => {
  const env = { BETS_TOKEN: 'uno', BETS_TOKEN_2: 'dos', BETS_NAME_2: 'B' };
  assert.deepEqual(P.profileForToken('uno', env), { id: 'principal', name: 'Principal' });
  assert.deepEqual(P.profileForToken('dos', env), { id: 'cuenta2', name: 'B' });
  assert.equal(P.profileForToken('tres', env), null);
  assert.equal(P.profileForToken('', env), null);
  assert.equal(P.profileForToken(undefined, env), null);
  assert.equal(P.profileForToken('un', env), null, 'una parte de la clave no vale');
});

test('almacenamiento: la cuenta principal conserva los nombres ORIGINALES (no se pierden apuestas anteriores)', () => {
  assert.deepEqual(P.blobNames('principal'), { bets: 'bets', settings: 'betSettings' });
  assert.deepEqual(P.blobNames('cuenta2'), { bets: 'bets:cuenta2', settings: 'betSettings:cuenta2' });
});

test('aislamiento: lo que se registra en una cuenta no aparece en la otra', () => {
  const a = B.addBet(bet(10), 'principal').bet;
  const b = B.addBet(bet(25), 'cuenta2').bet;
  assert.ok(B.listBets('principal').bets.some((x) => x.id === a.id));
  assert.ok(!B.listBets('principal').bets.some((x) => x.id === b.id));
  assert.ok(B.listBets('cuenta2').bets.some((x) => x.id === b.id));
  assert.ok(!B.listBets('cuenta2').bets.some((x) => x.id === a.id));
  // tocar la apuesta de otra cuenta no es posible
  assert.equal(B.resolveBet(a.id, 'WON', null, 'cuenta2').notFound, true);
  assert.equal(B.setClosingOdds(a.id, 1.5, 'cuenta2').notFound, true);
  assert.equal(B.deleteBet(a.id, 'cuenta2').notFound, true);
  assert.equal(B.listBets('principal').bets.find((x) => x.id === a.id).status, 'PENDING');
});

test('cada cuenta tiene su banca inicial y su resumen', () => {
  assert.equal(B.setInitialBankroll(100, 'principal').ok, true);
  assert.equal(B.setInitialBankroll(500, 'cuenta2').ok, true);
  assert.equal(B.listBets('principal').settings.initialBankroll, 100);
  assert.equal(B.listBets('cuenta2').settings.initialBankroll, 500);
  const sp = B.listBets('principal').summary;
  const sb = B.listBets('cuenta2').summary;
  assert.equal(sp.bancaInicial, 100);
  assert.equal(sb.bancaInicial, 500);
  assert.notEqual(sp.montoPendiente, sb.montoPendiente);
});

test('sin indicar cuenta se usa la principal (compatibilidad con los datos de antes)', () => {
  const x = B.addBet(bet(7)).bet;
  assert.ok(B.listBets('principal').bets.some((y) => y.id === x.id));
  assert.ok(!B.listBets('cuenta2').bets.some((y) => y.id === x.id));
});

test('resolver solas: se piden los partidos UNA vez por liga y se resuelven las apuestas de todas las cuentas', async () => {
  const saved = globalThis.fetch;
  let calls = 0;
  const kick = new Date(Date.now() + 3600e3).toISOString();
  globalThis.fetch = async () => {
    calls++;
    return {
      ok: true, status: 200, headers: { get: () => null },
      json: async () => ({ matches: [{ homeTeam: { id: 1 }, awayTeam: { id: 2 }, utcDate: kick, score: { fullTime: { home: 2, away: 1 } } }] }),
    };
  };
  try {
    const a = B.addBet(bet(10), 'principal').bet;
    const b = B.addBet(bet(10), 'cuenta2').bet;
    const r = await B.settleBets(['principal', 'cuenta2']);
    assert.equal(calls, 1, 'una sola consulta a la API aunque haya dos cuentas');
    assert.ok(r.changed >= 2);
    assert.equal(B.listBets('principal').bets.find((x) => x.id === a.id).status, 'WON');
    assert.equal(B.listBets('cuenta2').bets.find((x) => x.id === b.id).status, 'WON');
  } finally {
    globalThis.fetch = saved;
  }
});

/* ───────── HTTP: la clave decide la cuenta ───────── */
async function withServer(fn) {
  const app = express();
  app.set('trust proxy', 1);
  app.use(express.json());
  app.use('/api/bets', betsRouter);
  const server = http.createServer(app);
  await new Promise((r) => server.listen(0, r));
  const base = `http://127.0.0.1:${server.address().port}/api/bets`;
  try { await fn(base); } finally { server.close(); }
}
const req = (base, token, pathname = '', method = 'GET', body) =>
  fetch(base + pathname, {
    method,
    headers: { 'x-bets-token': token, 'content-type': 'application/json' },
    body: body ? JSON.stringify(body) : undefined,
  });

test('HTTP: cada clave entra a su cuenta, con su nombre, y no ve las apuestas de la otra', async () => {
  await withServer(async (base) => {
    const uno = await (await req(base, 'clave-uno')).json();
    const dos = await (await req(base, 'clave-dos')).json();
    assert.deepEqual(uno.profile, { id: 'principal', name: 'Principal' });
    assert.deepEqual(dos.profile, { id: 'cuenta2', name: 'Pruebas' });

    const created = await req(base, 'clave-dos', '', 'POST', bet(33));
    assert.equal(created.status, 201);
    const nuevo = (await created.json());
    assert.equal(nuevo.profile.name, 'Pruebas');

    const lista2 = await (await req(base, 'clave-dos')).json();
    const lista1 = await (await req(base, 'clave-uno')).json();
    assert.ok(lista2.bets.some((x) => x.id === nuevo.bet.id));
    assert.ok(!lista1.bets.some((x) => x.id === nuevo.bet.id));

    // la cuenta 1 no puede borrar ni resolver la apuesta de la cuenta 2
    assert.equal((await req(base, 'clave-uno', `/${nuevo.bet.id}`, 'DELETE')).status, 404);
    assert.equal((await req(base, 'clave-uno', `/${nuevo.bet.id}/resolve`, 'POST', { status: 'WON' })).status, 404);
  });
});

test('HTTP: banca inicial por cuenta, y clave incorrecta = 401', async () => {
  await withServer(async (base) => {
    await req(base, 'clave-uno', '/settings', 'PUT', { initialBankroll: 111 });
    await req(base, 'clave-dos', '/settings', 'PUT', { initialBankroll: 222 });
    assert.equal((await (await req(base, 'clave-uno')).json()).settings.initialBankroll, 111);
    assert.equal((await (await req(base, 'clave-dos')).json()).settings.initialBankroll, 222);
    assert.equal((await req(base, 'clave-tres')).status, 401);
    assert.equal((await req(base, '')).status, 401);
  });
});

test('HTTP: con una sola cuenta configurada, la otra clave no entra; sin ninguna, 503', async () => {
  const t1 = process.env.BETS_TOKEN;
  const t2 = process.env.BETS_TOKEN_2;
  try {
    delete process.env.BETS_TOKEN_2;
    await withServer(async (base) => {
      assert.equal((await req(base, 'clave-dos')).status, 401);
      assert.equal((await req(base, 'clave-uno')).status, 200);
    });
    delete process.env.BETS_TOKEN;
    await withServer(async (base) => {
      assert.equal((await req(base, 'clave-uno')).status, 503);
    });
  } finally {
    process.env.BETS_TOKEN = t1;
    process.env.BETS_TOKEN_2 = t2;
  }
});
