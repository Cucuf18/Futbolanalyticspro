# Laboratorio de mejoras del modelo (26/11/2026)

**Método:** walk-forward (cada partido se predice solo con lo ocurrido antes). Los parámetros se ajustan en la temporada 2024/25 y la prueba final es la 2025/26, que no se toca al ajustar. 8 ligas, 3 temporadas, cuotas de football-data.co.uk. Referencia: promedio del mercado al cierre, en los mismos partidos.
**Código:** `ml/lab.py` y `ml/lab2.py` (Python: numpy, pandas, scikit-learn). Los CSV se leen de las carpetas indicadas al inicio de `lab.py`.

## Resultado principal (1X2, temporada 2025/26; error logloss, menor = mejor)

| Modelo | Diferencia con el mercado |
|---|---|
| Motor actual de la página | +0.0297 |
| Solo goles, ajustado (vida media 240 días, prior 4) | +0.0182 |
| Goles + tiros (xG estimado), ajustado | **+0.0142** (IC95 +0.0087 / +0.0197) |

La distancia con el mercado se reduce a la mitad con tiros y casi 40% solo con goles. **Sigue siendo peor que el mercado, de forma significativa.**
Del cambio total (en la temporada de ajuste): ~70% viene de la estructura (vida media larga, prior pequeño) y ~30% de mezclar tiros y de la intensidad de diferencias.

## Más/menos 2.5 goles
Modelo nuevo 0.6858 vs mercado 0.6739 (+0.0119). Solo goles: 0.6872 (+0.0134).

## Lo que NO ayudó
- **Gradient boosting** sobre las mismas estadísticas: 1.0052 (peor que el modelo de goles, 0.9946).
- **Regresión logística**: 0.9967 (igual).
- **Calibración que se reajusta sola**: sin cambios (la temperatura óptima fue 1.0 todo el tiempo: el modelo ya está calibrado).
- **Mezclar con el mercado de apertura**: el mejor peso para el modelo es 0; cualquier mezcla empeora.

## Apuestas simuladas (2025/26, cuota de apertura Bet365)
| Estrategia | Apuestas | ROI | IC95 | CLV |
|---|---|---|---|---|
| Control: apostar a todo | — | −7.6% | — | — |
| Modelo nuevo, ventaja > 5% | 1.378 | −12.6% | −21.4% / −3.7% | −4.3% |
| Gradient boosting, ventaja > 5% | 2.178 | −12.3% | −19.0% / −5.4% | −4.8% |
| Modelo nuevo, ventaja > 8% | 1.064 | −15.8% | — | −4.1% |
| Modelo nuevo, ventaja > 12% | 741 | −14.6% | — | −3.8% |

## Por liga (modelo con tiros, diferencia con el mercado)
PL +0.007 · Championship +0.022 · La Liga +0.017 · Serie A +0.015 · Bundesliga +0.017 · Ligue 1 +0.020 · Eredivisie −0.004 · Primeira +0.015.
La Eredivisie sale ligeramente mejor que el mercado con ~300 partidos: con 8 ligas probadas es esperable que alguna salga así por azar; no es un hallazgo.

## Límites
Un solo año de ajuste y uno de prueba; ocho ligas; xG estimado a partir de tiros (el xG real no está en estos archivos); la fuente en vivo (football-data.org) no trae tiros, así que la parte de tiros no se puede usar tal cual en la web.

---

## Aplicado en producción: modelo de goles v2 (27/11/2026)

Se llevó la versión **solo con goles** al motor (`server/services/goalsModelV2.js`). Sustituye al esquema anterior de goles esperados (Elo + racha + fatiga + H2H + encogimiento manual de 0.31). Si no hay historial suficiente (menos de 8 partidos de alguno de los equipos) el motor usa su camino anterior.
**Para volver al modelo anterior sin tocar código:** variable de entorno `GOALS_MODEL=v1` en Render.

Medido con el motor real y los mismos 7.345 partidos (`scripts/backtest-market.mjs`), diferencia de error con el mercado en 1X2:

| Temporada | Motor anterior | Motor v2 |
|---|---|---|
| 2023/24 | +0.0473 | +0.0328 |
| 2024/25 | +0.0280 | +0.0194 |
| 2025/26 | +0.0297 | **+0.0169** (IC95 +0.0104 / +0.0229) |

- Mejora en las 3 temporadas. **Sigue siendo peor que el mercado.**
- **Más/menos 2.5 empeora un poco:** +0.0143 → +0.0164. Ese mercado prefería el encogimiento fuerte que se quitó.
- Calibración de los picks verificables (desvío entre lo que dice y lo que acierta): total +0.4 → +0.1; goles +1.1 → +0.2; handicap −2.2 → −0.8; resultado −8.2 → −4.3. No hay señal de que reaparezca la sobreconfianza en el handicap.
- El motor registra con qué modelo se hizo cada predicción (`model: v1 | v2`) y el informe de rendimiento las separa, para comparar con partidos reales.
- El historial por equipo en vivo ahora mira ~2 temporadas (720 días, hasta 100 partidos; la API gratuita rechaza rangos de 760 días con un error 400) en lugar de 420 días y 60 partidos.

**No cambia:** el modelo sigue sin dar ventaja apostando (ver BACKTEST_MERCADO.md).

---

## Experimento: aprender de las cuotas pasadas para parecerse al mercado (27/11/2026)

**Idea:** cada equipo recibe un rating que se ajusta para reproducir las probabilidades que el mercado dio en sus partidos anteriores (sin usar resultados). Luego se predice el siguiente partido con esos ratings, sin mirar sus cuotas. Código: `ml/market_ratings.py`.
**Método:** ritmo de aprendizaje y constante de empate elegidos con 2024/25; prueba final en 2025/26 (n=2.916 partidos, 1X2, mercado de cierre como referencia).

| Modelo | Diferencia de error con el mercado | Distancia media al mercado |
|---|---|---|
| Motor anterior (v1) | +0.0297 | 5.00 puntos |
| Motor v2 (goles) | +0.0169 | 4.05 puntos |
| **Ratings aprendidos de las cuotas** | **+0.0067** (IC95 +0.0027 / +0.0108) | **2.93 puntos** |
| Mezcla 85% cuotas / 15% goles | +0.0065 | 2.71 puntos |

- Se acerca mucho más al mercado, pero **sigue siendo peor de forma significativa**.
- Una vez que se aprende de las cuotas, el modelo basado en resultados casi no aporta (la mezcla mejora apenas 0.0002).
- Apuestas simuladas (1X2, ventaja > 5%, apertura Bet365): ROI −5.3% (IC95 −16.2% / +5.7%) frente a −7.6% de apostar a todo; CLV −3.0%. No hay evidencia de ventaja: el intervalo es muy ancho y el CLV es negativo.
- **Requisito:** necesita el historial de cuotas de los partidos ya jugados (los CSV gratuitos de football-data.co.uk, que se actualizan cada semana). No sirve para ligas sin esos archivos.

---

## Precisión por liga y por tipo de pick, y correcciones de sesgo (28/11/2026)

Motor v2 completo sobre 7.345 partidos (3 temporadas, 8 ligas).

**Calibración global (todos los picks verificables):** Seguros dice 74.5% y acierta 73.6% (n=13.470); Medio riesgo 73.7% / 74.1% (n=18.121); Alto riesgo 55.7% / 56.5% (n=1.545). Estable en las tres temporadas.

**Por liga (1X2):** el favorito del modelo gana 53.9% en Serie A, 53.3% Primeira, 52.5% La Liga, 51.8% Bundesliga, 51.5% Ligue 1, 51.3% Eredivisie, 50.9% Premier y **45.8% Championship** (la más difícil; el mercado también sufre ahí). La distancia con el mercado es parecida en todas (+0.019 a +0.026).

**Sesgos encontrados y corregidos** (ajuste con 2023/24-2024/25, validación en 2025/26):
1. Picks de goles de un equipo en la línea 1.5: la página decía ~74% y acertaba ~70% (desvío +3.2 y +4.4). Se resta 3.2 puntos.
2. Ligue 1 y Bundesliga, picks >= 70%: desvío +3.2 y +2.3, estable en los dos bloques. Se aplica la mitad (1.6 y 1.2).

**Probado y descartado** (no mejoraba en la temporada de prueba):
- Factor de empates por liga: error 1X2 −0.0003 (nada); mejoraba Eredivisie/La Liga pero empeoraba Ligue 1.
- Escala de goles por liga: el sesgo cambiaba de signo entre bloques (era ruido).

**Resultado en la temporada de prueba (motor completo, antes → después):**
- Seguros: desvío +0.9 → −0.2. Ligue 1: +3.1 → +1.2. Bundesliga: +1.7 → −0.4.
- Picks "equipo 1.5": decía 73.2% / acertaba 69.4% → decía 70.7% / acertaba 69.5%.
- Brier de todos los picks: 0.1939 → 0.1934 (mejora pequeña). 1X2 sin cambios.
- Apagar sin tocar código: `BIAS_CORRECTIONS=off` en Render.

**Límites:** las mejoras son de uno a tres puntos y no cambian la rentabilidad. Se validó en una sola temporada. Corners, tarjetas y tiros no se pueden verificar y no están en estas cifras.

---

## Aplicado en producción: ratings aprendidos de las cuotas pasadas (29/11/2026)

Se llevó a la página el experimento de `ml/market_ratings.py`: cada equipo tiene un rating que se ajusta para reproducir las probabilidades que el mercado dio en sus partidos anteriores (cuotas de cierre de los CSV gratuitos de football-data.co.uk, temporada actual y anterior). El 1X2 de cada partido pasa a ser **85% ratings + 15% modelo de goles**, y luego se ajustan los goles esperados para que TODOS los mercados (goles, ambos marcan, handicap, doble oportunidad) sean coherentes con ese 1X2.

**Modo elegido:** se conserva el total de goles del modelo y solo se reparte entre local y visita. El modo alternativo (ajustar también el total para igualar el empate) mejoraba un poco más el 1X2 (+0.0046 contra +0.0060) pero empeoraba más/menos 2.5 (+0.0196 contra +0.0164), así que no es el predeterminado (`MR_FIT_MODE=both` lo activa solo para pruebas).

**Medido con el motor completo, mismos 7.345 partidos** (diferencia de error con el mercado en 1X2; menor = mejor):

| Temporada | Antes | Con ratings |
|---|---|---|
| 2023/24 | +0.0328 | +0.0096 |
| 2024/25 | +0.0194 | +0.0095 |
| 2025/26 (prueba) | +0.0169 | **+0.0060** |

- Distancia media al mercado en 2025/26: 4.05 → 2.68 puntos porcentuales.
- Ganador acertado (2025/26): 50.7% → 51.6%. El mercado: 52.3%.
- Las 8 ligas mejoran en error 1X2 y en acierto del ganador (de +0.7 a +1.9 puntos).
- Más/menos 2.5: sin cambio (+0.0164), porque se conserva el total de goles.
- Calibración de picks (2025/26): Brier 0.1934 → 0.1906; Seguros dice 73.5% y acierta 74.0%.
- **Sigue siendo peor que el mercado, de forma significativa, y no da ventaja apostando.**

**Cómo funciona en la web:**
- Al arrancar el servidor se descargan en segundo plano los CSV de las 8 ligas (2 temporadas) y se aprenden los ratings (~10 s). Mientras no estén listos, o si la descarga falla, las predicciones usan solo el modelo de goles (nadie espera por la descarga). Se refrescan cada 12 h sirviendo lo anterior mientras tanto.
- Solo se usan si ambos equipos tienen al menos 5 partidos con cuotas y el nombre se une sin dudas con el de football-data.org. Si no, se usa el modelo de goles.
- Las predicciones registradas se etiquetan `v2+cuotas`, y la tabla "Por versión del modelo" de *Rendimiento* las compara con las anteriores usando partidos reales.
- Apagar sin tocar código: variable `MARKET_RATINGS=off` en Render.
- Ligas cubiertas: PL, Championship, La Liga, Serie A, Bundesliga, Ligue 1, Eredivisie y Primeira. No cubre Brasileirão ni Champions.

**Verificación:** el cálculo de ratings en JavaScript da resultados idénticos a la versión de Python en 320 partidos (`tests/marketRatings.test.js`). Límites: las cifras vienen de datos históricos (los nombres de equipos se unen directamente en la prueba, en la web mediante `sameTeam`), y la descarga en vivo desde football-data.co.uk no se pudo probar desde el entorno de desarrollo, solo con archivos simulados.
