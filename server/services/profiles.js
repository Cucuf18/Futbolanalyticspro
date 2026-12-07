import crypto from 'crypto';

/**
 * CUENTAS DE "MIS APUESTAS REALES"
 * ------------------------------------------------------------------
 * Cada cuenta tiene su propia clave, su propia banca inicial y sus propias
 * apuestas, totalmente separadas. Se configuran con variables de entorno
 * en Render:
 *
 *   BETS_TOKEN      clave de la cuenta principal   (BETS_NAME: nombre opcional)
 *   BETS_TOKEN_2    clave de la cuenta 2           (BETS_NAME_2: nombre opcional)
 *   ...hasta BETS_TOKEN_9
 *
 * La cuenta principal conserva el almacenamiento original ('bets' y
 * 'betSettings'), asi que las apuestas que ya existian siguen siendo suyas.
 * Si dos cuentas repiten la misma clave, solo vale la primera.
 */

export const PRINCIPAL = 'principal';
export const MAX_ACCOUNTS = 9;

const sha = (s) => crypto.createHash('sha256').update(String(s)).digest();

export function loadProfiles(env = process.env) {
  const list = [];
  const seen = new Set();
  const add = (id, name, token) => {
    const t = typeof token === 'string' ? token : '';
    if (!t || seen.has(t)) return;
    seen.add(t);
    list.push({ id, name, token: t });
  };
  add(PRINCIPAL, env.BETS_NAME?.trim() || 'Principal', env.BETS_TOKEN);
  for (let n = 2; n <= MAX_ACCOUNTS; n++) {
    add(`cuenta${n}`, env[`BETS_NAME_${n}`]?.trim() || `Cuenta ${n}`, env[`BETS_TOKEN_${n}`]);
  }
  return list;
}

/** Cuenta a la que pertenece una clave, o null. Compara siempre todas, en tiempo constante. */
export function profileForToken(given, env = process.env) {
  const g = sha(given || '');
  let found = null;
  for (const p of loadProfiles(env)) {
    if (crypto.timingSafeEqual(g, sha(p.token)) && !found) found = { id: p.id, name: p.name };
  }
  return found;
}

/** Nombres de almacenamiento. La principal mantiene los originales. */
export function blobNames(profileId) {
  return profileId === PRINCIPAL
    ? { bets: 'bets', settings: 'betSettings' }
    : { bets: `bets:${profileId}`, settings: `betSettings:${profileId}` };
}
