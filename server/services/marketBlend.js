import { buildScoreMatrix, summarizeMatrix } from './marketEngine.js';
import { MR } from './marketRatings.js';

/**
 * MEZCLA DEL MODELO DE GOLES CON LOS RATINGS APRENDIDOS DEL MERCADO
 * ------------------------------------------------------------------
 * Objetivo 1X2 = 85% ratings aprendidos de las cuotas + 15% modelo de
 * goles (pesos medidos en el laboratorio). Despues se AJUSTAN los goles
 * esperados de cada equipo hasta que la matriz de marcadores reproduzca
 * ese objetivo, de modo que TODOS los demas mercados (goles, ambos
 * marcan, handicap, doble oportunidad) salgan coherentes con el 1X2.
 *
 * Modo por defecto 'balance': se conserva el TOTAL de goles del modelo y
 * solo se reparte entre local y visita. El modo 'both' (ajustar tambien
 * el total para igualar el empate) mejoraba un poco mas el 1X2 pero
 * empeoraba mas/menos 2.5, asi que no es el predeterminado.
 */

const LAMBDA_MIN = 0.35;
const LAMBDA_MAX = 4.5;

export function matrixProbs(lh, la, rho) {
  const s = summarizeMatrix(buildScoreMatrix(lh, la, rho, 10));
  return { h: s.homeWin, d: s.draw, a: s.awayWin };
}

const normalize = (p) => {
  const z = p.h + p.d + p.a;
  return { h: p.h / z, d: p.d / z, a: p.a / z };
};

export function blendProbs(modelProbs, ratingProbs, weight = MR.BLEND_WEIGHT) {
  return normalize({
    h: weight * ratingProbs.h + (1 - weight) * modelProbs.h,
    d: weight * ratingProbs.d + (1 - weight) * modelProbs.d,
    a: weight * ratingProbs.a + (1 - weight) * modelProbs.a,
  });
}

/** Con el total de goles fijo, reparte entre local y visita hasta igualar (P local - P visita). */
export function fitBalance(total, targetDiff, rho, iterations = 28) {
  let lo = Math.max(LAMBDA_MIN / total, 1 - LAMBDA_MAX / total);
  let hi = Math.min(LAMBDA_MAX / total, 1 - LAMBDA_MIN / total);
  if (lo >= hi) return { lh: total / 2, la: total / 2 };
  for (let i = 0; i < iterations; i++) {
    const mid = (lo + hi) / 2;
    const p = matrixProbs(total * mid, total * (1 - mid), rho);
    if (p.h - p.a < targetDiff) lo = mid;
    else hi = mid;
  }
  const x = (lo + hi) / 2;
  return { lh: total * x, la: total * (1 - x) };
}

/**
 * Ajusta (lh, la) para reproducir el objetivo.
 *  - 'balance': conserva el total de goles del modelo y solo reparte (el empate queda como salga).
 *  - 'both': ajusta tambien el total para igualar la probabilidad de empate.
 */
export function fitLambdas({ total, target, rho, mode = 'balance' }) {
  const targetDiff = target.h - target.a;
  if (mode === 'balance') return fitBalance(total, targetDiff, rho);
  let lo = 1.0;
  let hi = 6.0;
  for (let i = 0; i < 20; i++) {
    const mid = (lo + hi) / 2;
    const f = fitBalance(mid, targetDiff, rho, 22);
    const d = matrixProbs(f.lh, f.la, rho).d;
    if (d > target.d) lo = mid; // demasiados empates: hacen falta mas goles
    else hi = mid;
  }
  return fitBalance((lo + hi) / 2, targetDiff, rho);
}

/** Punto de entrada para el motor. Devuelve null si algo no cuadra. */
export function blendWithMarketRating({ lh, la, rho, marketProbs, weight = MR.BLEND_WEIGHT, mode = process.env.MR_FIT_MODE || 'balance' }) {
  const ok = marketProbs && [marketProbs.h, marketProbs.d, marketProbs.a].every((p) => Number.isFinite(p) && p > 0);
  if (!ok) return null;
  const modelProbs = matrixProbs(lh, la, rho);
  const target = blendProbs(modelProbs, marketProbs, weight);
  const fit = fitLambdas({ total: lh + la, target, rho, mode });
  if (![fit.lh, fit.la].every(Number.isFinite)) return null;
  return { lh: fit.lh, la: fit.la, target, modelProbs, achieved: matrixProbs(fit.lh, fit.la, rho) };
}
