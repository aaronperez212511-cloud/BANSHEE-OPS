import * as functions from "firebase-functions/v2";
import * as admin from "firebase-admin";
import fetch from "node-fetch";
import { UsgsGeoJsonFeed, UsgsEarthquakeFeature } from "../model/types";
import { processEarthquake } from "../fcm/alertDispatcher";

/**
 * USGS Poller — Agente asíncrono de monitoreo sísmico.
 *
 * PRINCIPIO:
 * En lugar de mantener cada teléfono escaneando sismos localmente (drenando batería),
 * este agente centralizado observa los feeds USGS GeoJSON en tiempo real.
 *
 * Feeds disponibles:
 *   - significant_hour:   Sismos significativos última hora (el más crítico)
 *   - all_hour:           Todos los sismos M≥1.0 última hora
 *   -4.5_day:            M≥4.5 últimas 24h
 *
 * Se ejecuta cada 30 segundos via Cloud Scheduler.
 * Los sismos ya procesados se rastrean en Firestore para evitar alertas duplicadas.
 */

// Feeds a monitorear (por prioridad)
const USGS_FEEDS = [
  {
    url: "https://earthquake.usgs.gov/earthquakes/feed/v1.0/summary/significant_hour.geojson",
    name: "significant_hour",
    minMagnitude: 5.0,
  },
  {
    url: "https://earthquake.usgs.gov/earthquakes/feed/v1.0/summary/4.5_hour.geojson",
    name: "4.5_hour",
    minMagnitude: 4.5,
  },
];

/**
 * Cloud Function: pollUsgsFeed
 * Triggered: Cloud Scheduler cada 30 segundos
 */
export const pollUsgsFeed = functions.scheduler.onSchedule(
  {
    schedule: "every 1 minutes",  // Cloud Scheduler mínimo es 1 minuto; usaremos Firestore timestamp para filtrar
    timeZone: "UTC",
    region: "us-central1",
  },
  async (event) => {
    const db = admin.firestore();
    functions.logger.info("USGS Poller: iniciando ciclo de monitoreo");

    const processedIds = await getProcessedEarthquakeIds(db);
    let newEarthquakes = 0;

    for (const feed of USGS_FEEDS) {
      try {
        const earthquakes = await fetchUsgsFeed(feed.url);

        for (const quake of earthquakes) {
          const magnitude = quake.properties.mag ?? 0;
          if (magnitude < feed.minMagnitude) continue;
          if (processedIds.has(quake.id)) continue;

          functions.logger.warn(
            `USGS: nuevo sismo detectado — M${magnitude} ${quake.properties.place} [${quake.id}]`
          );

          // Procesar y enviar alertas FCM a dispositivos en zona
          await processEarthquake(quake, db);

          // Marcar como procesado
          await markEarthquakeProcessed(db, quake);
          processedIds.add(quake.id);
          newEarthquakes++;
        }
      } catch (err) {
        functions.logger.error(`USGS Poller: error en feed ${feed.name}`, err);
      }
    }

    functions.logger.info(`USGS Poller: ciclo completado — ${newEarthquakes} nuevos sismos procesados`);
  }
);

/**
 * Descarga y parsea un feed GeoJSON de USGS.
 */
async function fetchUsgsFeed(url: string): Promise<UsgsEarthquakeFeature[]> {
  const response = await fetch(url, {
    headers: { "User-Agent": "BANSHEE-OPS/0.1 (rescue@banshee.app)" },
    signal: AbortSignal.timeout(10_000), // 10s timeout
  });

  if (!response.ok) {
    throw new Error(`USGS feed HTTP ${response.status}: ${url}`);
  }

  const data = (await response.json()) as UsgsGeoJsonFeed;
  return data.features;
}

/**
 * Recupera los IDs de sismos ya procesados en las últimas 2 horas.
 * Evita enviar alertas duplicadas en cada ciclo.
 */
async function getProcessedEarthquakeIds(
  db: admin.firestore.Firestore
): Promise<Set<string>> {
  const twoHoursAgo = new Date(Date.now() - 2 * 60 * 60 * 1000);
  const snapshot = await db
    .collection("processed_earthquakes")
    .where("processedAt", ">=", twoHoursAgo)
    .select("earthquakeId")
    .get();

  return new Set(snapshot.docs.map((d) => d.data().earthquakeId as string));
}

/**
 * Registra un sismo como procesado para evitar alertas duplicadas.
 */
async function markEarthquakeProcessed(
  db: admin.firestore.Firestore,
  quake: UsgsEarthquakeFeature
): Promise<void> {
  await db.collection("processed_earthquakes").doc(quake.id).set({
    earthquakeId: quake.id,
    magnitude: quake.properties.mag,
    place: quake.properties.place,
    processedAt: admin.firestore.FieldValue.serverTimestamp(),
    coords: new admin.firestore.GeoPoint(
      quake.geometry.coordinates[1],
      quake.geometry.coordinates[0]
    ),
  });
}
