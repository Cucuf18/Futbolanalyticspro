/**
 * CORRECCIONES DE SESGO CONOCIDO
 * ------------------------------------------------------------------
 * Medidas con 7.345 partidos (3 temporadas, 8 ligas). Se ajustaron con
 * 2023/24 y 2024/25 y se validaron en 2025/26 (ver docs/LABORATORIO_MODELO.md).
 * Todas son pequenas y solo se incluyen las que se repiten en los dos
 * bloques de temporadas.
 *
 *  1. "Goles de un equipo" en la linea 1.5 (mas de / menos de): la pagina
 *     decia ~74% y acertaba ~70% (desvio +3.2 en el ajuste, +4.4 en la
 *     prueba, con 2.100 y 1.200 picks). Se resta 3.2 puntos.
 *  2. Ligue 1 y Bundesliga, picks de alta probabilidad (>=70%): se pasaban
 *     de seguros unos 3.2 y 2.3 puntos en las dos mitades. Se aplica la
 *     MITAD del desvio medido (1.6 y 1.2), para no ajustar ruido.
 *
 * Probadas y DESCARTADAS (no mejoraban en la temporada de prueba): factor
 * de empates por liga (cambio de -0.0003 en error) y escala de goles por
 * liga (el sesgo cambiaba de signo entre bloques).
 *
 * Apagar sin tocar codigo: variable de entorno BIAS_CORRECTIONS=off.
 */

export const BIAS = {
  TEAM_GOALS_LINE_1_5: 3.2,
  HIGH_PROB_THRESHOLD: 70,
  HIGH_PROB_LEAGUE: { FL1: 1.6, BL1: 1.2 },
};

export function correctionFor(pick, leagueId) {
  if (process.env.BIAS_CORRECTIONS === 'off') return 0;
  const s = pick?.settle;
  if (s?.kind === 'TEAM_GOALS' && s.line === 1.5) return BIAS.TEAM_GOALS_LINE_1_5;
  if (pick?.probability >= BIAS.HIGH_PROB_THRESHOLD && BIAS.HIGH_PROB_LEAGUE[leagueId]) {
    return BIAS.HIGH_PROB_LEAGUE[leagueId];
  }
  return 0;
}

/** Devuelve el pick con la probabilidad corregida (entera, entre 3 y 93). */
export function applyKnownBiases(pick, leagueId) {
  if (!pick || typeof pick.probability !== 'number') return pick;
  const delta = correctionFor(pick, leagueId);
  if (!delta) return pick;
  const corrected = Math.min(93, Math.max(3, Math.round(pick.probability - delta)));
  return { ...pick, probability: corrected, probabilityBeforeCorrection: pick.probability, biasCorrection: delta };
}
