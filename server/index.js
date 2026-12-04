import express from 'express';
import cors from 'cors';
import path from 'path';
import { fileURLToPath } from 'url';
import fs from 'fs';
import { config } from './config.js';
import { getLeagueStandings, getH2HHistory, getMatchPredictionDetails } from './services/sportsApi.js';
import { learn, getWeights, getMarketReport } from './services/weightOptimizer.js';
import { getPoolStats } from './services/ratingPool.js';
import { settlePending, getReport, getPending } from './services/backtest.js';
import { getTeamStats } from './services/externalDataAggregator.js';
import { initPersistence, usingDatabase } from './services/persistence.js';
import { runAutoRegister } from './services/autoRegister.js';
import { betsRouter, diagRouter } from './betsRoutes.js';
import { getMarketFor } from './services/marketOdds.js';
import { markUserActivity } from './services/footballDataClient.js';
import { warmUp as warmUpMarketRatings, getRatingStatus } from './services/marketRatings.js';
import { getCompetition } from './services/euroCups.js';
import { settleBets } from './services/bets.js';
import { getUpcoming, recordGames, getBasketballReport, autoRun as basketballAutoRun } from './services/basketball.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();

// Render va detras de un proxy: necesario para ver la IP real del cliente.
app.set('trust proxy', 1);
app.use(cors());
app.use(express.json({ limit: '2mb' }));

// API Health Check
app.get('/api/health', (req, res) => {
  res.json({
    status: 'OK',
    service: 'FutbolAnalytics Predictive Engine API',
    persistence: usingDatabase() ? 'postgres' : 'archivos-locales',
    ratings: getRatingStatus(),
    timestamp: new Date().toISOString(),
  });
});

// Get Supported Leagues
app.get('/api/leagues', (req, res) => {
  res.json({ success: true, leagues: config.supportedLeagues });
});

// Get League Standings and Team Stats
// Las tareas automaticas ceden el cupo de la API mientras alguien usa la pagina.
app.use(['/api/standings', '/api/h2h', '/api/predict'], (req, res, next) => {
  markUserActivity();
  next();
});

app.get('/api/standings/:leagueId', async (req, res) => {
  try {
    const { leagueId } = req.params;
    const standingsData = await getLeagueStandings(leagueId);
    res.json({ success: true, data: standingsData });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// Get Head to Head (H2H) between two teams
app.get('/api/h2h/:homeId/:awayId', async (req, res) => {
  try {
    const { homeId, awayId } = req.params;
    const leagueId = req.query.leagueId || 'PL';
    const h2h = await getH2HHistory(homeId, awayId, leagueId);
    res.json({ success: true, data: h2h });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// Get AI Statistical Match Prediction
app.get('/api/predict/:homeId/:awayId', async (req, res) => {
  try {
    const { homeId, awayId } = req.params;
    const leagueId = req.query.leagueId || 'PL';
    const details = await getMatchPredictionDetails(homeId, awayId, leagueId);
    res.json({ success: true, data: details });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// Get team external stats from api-football
app.get('/api/team-stats/:teamId', async (req, res) => {
  try {
    const { teamId } = req.params;
    const leagueId = req.query.leagueId || '39'; // Default PL
    const stats = await getTeamStats(teamId, leagueId, '2024');
    res.json({ success: true, data: stats });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// Learn feedback loop
// El auto-aprendizaje con las apuestas del boleto esta DESACTIVADO por
// defecto. Aprende de una muestra pequena y sesgada (solo lo que el
// usuario decide apostar) y con ajustes fijos por apuesta: con un 70% de
// aciertos empujaria el umbral de "seguros" al tope en pocas decenas de
// apuestas. Hasta validarlo con el registro automatico, solo se activa
// poniendo ENABLE_LEARNING=true.
app.post('/api/learn', (req, res) => {
  try {
    if (process.env.ENABLE_LEARNING !== 'true') {
      return res.json({ success: true, learning: 'disabled', weights: getWeights() });
    }
    const { history } = req.body;
    const updatedWeights = learn(history);
    res.json({ success: true, weights: updatedWeights });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// ── BACKTEST AUTOMATICO ──
// Informe de rendimiento real del modelo, con curva de calibracion.
app.get('/api/backtest/report', (req, res) => {
  try {
    res.json({ success: true, report: getReport() });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// Predicciones guardadas todavia sin resolver.
app.get('/api/backtest/pending', (req, res) => {
  try {
    res.json({ success: true, pending: getPending() });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// Resuelve contra los resultados reales las predicciones ya jugadas.
app.post('/api/backtest/settle', async (req, res) => {
  try {
    res.json({ success: true, result: await settlePending() });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// Estado de la bolsa de ratings Elo
app.get('/api/ratings', (req, res) => {
  try {
    res.json({ success: true, pool: getPoolStats() });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// Rendimiento historico por mercado (que mercados aciertan de verdad)
app.get('/api/market-report', (req, res) => {
  try {
    res.json({ success: true, markets: getMarketReport() });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// Get current engine weights
app.get('/api/weights', (req, res) => {
  try {
    const currentWeights = getWeights();
    res.json({ success: true, weights: currentWeights });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// Cuotas reales del mercado para un partido de futbol (football-data.co.uk, sin clave).
app.get('/api/market', async (req, res) => {
  const { league, home, away } = req.query;
  if (!league || !home || !away) return res.status(400).json({ success: false, error: 'Faltan league, home o away.' });
  try {
    res.json({ success: true, ...(await getMarketFor(String(league), String(home), String(away))) });
  } catch (err) {
    res.status(502).json({ success: false, error: `No se pudieron leer las cuotas (${err.message}).` });
  }
});

// Europa League y Conference League (ESPN, sin clave; no estan en el plan gratuito de football-data.org).
app.get('/api/euro/:comp', async (req, res) => {
  try {
    const data = await getCompetition(String(req.params.comp).toLowerCase());
    if (!data) return res.status(404).json({ success: false, error: 'Competicion no disponible.' });
    res.json({ success: true, source: 'espn', fetchedAt: new Date().toISOString(), ...data });
  } catch (err) {
    res.status(502).json({ success: false, error: `No se pudo leer ESPN ahora mismo (${err.message}).` });
  }
});

// Baloncesto (datos de ESPN, sin clave). Publico: es informacion, no datos personales.
app.get('/api/basketball/games', async (req, res) => {
  try {
    const days = Math.min(5, Math.max(1, Number.parseInt(req.query.days, 10) || 3));
    const games = await getUpcoming(days);
    // Se registran todos los partidos que aun no empezaron (no solo los que alguien mira).
    recordGames(games);
    res.json({ success: true, source: 'espn', fetchedAt: new Date().toISOString(), games });
  } catch (err) {
    res.status(502).json({ success: false, error: `No se pudo leer ESPN ahora mismo (${err.message}).` });
  }
});

app.get('/api/basketball/report', (req, res) => {
  res.json({ success: true, report: getBasketballReport() });
});

// Mis apuestas reales (protegidas con BETS_TOKEN)
app.use('/api/bets', betsRouter);
app.use('/api/diag', diagRouter);

// ─────────────────────────────────────────────────────────
// Serve Frontend in Production
// ─────────────────────────────────────────────────────────
const distPath = path.join(__dirname, '../dist');
if (fs.existsSync(distPath)) {
  app.use(express.static(distPath));
  app.get('*', (req, res) => {
    res.sendFile(path.join(distPath, 'index.html'));
  });
}

/* ─────────────────────────────────────────────────────────
   Resolucion automatica del backtest
   El endpoint /api/backtest/settle existia pero nadie lo llamaba, asi
   que las predicciones se guardaban y no se resolvian nunca. Ahora el
   propio servidor lo hace solo: no hace falta tocar la terminal.
   ───────────────────────────────────────────────────────── */
const SETTLE_INTERVAL_MS = 6 * 60 * 60 * 1000; // cada 6 horas

async function autoSettle() {
  try {
    const bets = await settleBets();
    if (bets.changed > 0) console.log(`[Apuestas] ${bets.changed} selecciones resueltas.`);
    const result = await settlePending();
    if (result.settled > 0) {
      console.log(`[Backtest] Resueltas ${result.settled} predicciones contra resultados reales.`);
    }
  } catch (err) {
    console.warn('[Backtest] Fallo la resolucion automatica:', err.message);
  }
}

// Registro automatico de los proximos partidos (ver autoRegister.js).
const AUTO_REGISTER_INTERVAL_MS = 6 * 60 * 60 * 1000;

async function autoRegister() {
  try {
    const r = await runAutoRegister();
    if (r.registered > 0 || r.failed > 0) {
      console.log(`[AutoRegistro] ${r.registered} registradas, ${r.failed} fallidas, ${r.found} partidos proximos.`);
    }
  } catch (err) {
    console.warn('[AutoRegistro] Fallo la pasada:', err.message);
  }
}
// Se espera unos minutos tras arrancar para no competir con las
// primeras visitas por el cupo de la API.
// Los ratings aprendidos de las cuotas se descargan en segundo plano al arrancar.
setTimeout(() => warmUpMarketRatings().then((v) => v && console.log('[Ratings] listos:', JSON.stringify(v.loaded))), 10 * 1000).unref?.();

setTimeout(autoRegister, 3 * 60 * 1000).unref?.();

async function basketballJob() {
  try {
    const r = await basketballAutoRun();
    if (r.added > 0 || r.settled > 0) console.log(`[Baloncesto] ${r.added} registrados, ${r.settled} resueltos.`);
  } catch (err) {
    console.warn('[Baloncesto] Fallo la pasada:', err.message);
  }
}
setTimeout(basketballJob, 5 * 60 * 1000).unref?.();
setInterval(basketballJob, AUTO_REGISTER_INTERVAL_MS).unref?.();
setInterval(autoRegister, AUTO_REGISTER_INTERVAL_MS).unref?.();

// Un primer pase al arrancar (con margen para no competir con el
// arranque) y despues cada 6 horas.
setTimeout(autoSettle, 60 * 1000).unref?.();
setInterval(autoSettle, SETTLE_INTERVAL_MS).unref?.();

await initPersistence();

app.listen(config.port, () => {
  console.log(`=======================================================`);
  console.log(` FutbolAnalytics API Server running on port ${config.port}`);
  console.log(` Environment: ${config.env}`);
  console.log(` API Key: ${config.footballApiKey ? 'Configured (live data)' : 'Not set (simulated data)'}`);
  console.log(` Health: http://localhost:${config.port}/api/health`);
  console.log(`=======================================================`);
});
