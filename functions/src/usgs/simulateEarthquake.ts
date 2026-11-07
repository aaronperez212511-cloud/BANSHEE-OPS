import * as functions from "firebase-functions/v2";
import * as admin from "firebase-admin";
import { UsgsEarthquakeFeature } from "../model/types";
import { processEarthquake } from "../fcm/alertDispatcher";

/**
 * Cloud Function: simulateEarthquake
 *
 * Inyecta un evento sísmico ficticio en el MISMO pipeline de producción que
 * procesa los sismos reales del USGS. Esto permite demostrar el flujo completo
 * de forma reproducible (para el video demo) sin esperar un sismo real:
 *
 *   simulateEarthquake → processEarthquake → intersección geográfica
 *   → FCM Data Message priority=HIGH → despierta BansheeBeaconService
 *
 * IMPORTANTE: no es un atajo ni un mock — construye un UsgsEarthquakeFeature
 * idéntico al que produce el feed real y lo pasa por el mismo código. La única
 * diferencia es el origen del evento (inyectado vs. feed USGS).
 *
 * Protegida por un token de demostración para evitar abuso.
 */
export const simulateEarthquake = functions.https.onCall(
  { region: "us-central1" },
  async (request) => {
    // Verificar autenticación
    if (!request.auth) {
      throw new functions.https.HttpsError(
        "unauthenticated",
        "Se requiere autenticación para simular un sismo"
      );
    }

    const {
      magnitude = 6.8,
      depth = 10.0,
      lat,
      lon,
      place = "Evento simulado — Demo BANSHEE",
      demoToken,
    } = request.data as {
      magnitude?: number;
      depth?: number;
      lat: number;
      lon: number;
      place?: string;
      demoToken?: string;
    };

    // Validar token de demostración (configurable como variable de entorno)
    const expectedToken = process.env.BANSHEE_DEMO_TOKEN || "banshee-demo-2026";
    if (demoToken !== expectedToken) {
      throw new functions.https.HttpsError(
        "permission-denied",
        "Token de demostración inválido"
      );
    }

    if (typeof lat !== "number" || typeof lon !== "number") {
      throw new functions.https.HttpsError(
        "invalid-argument",
        "Se requieren lat y lon para el epicentro simulado"
      );
    }

    const now = Date.now();
    const simulatedId = `banshee_sim_${now}`;

    // Construir un feature GeoJSON idéntico al formato del USGS
    const simulatedQuake: UsgsEarthquakeFeature = {
      type: "Feature",
      id: simulatedId,
      properties: {
        mag: magnitude,
        place,
        time: now,
        updated: now,
        url: "https://banshee.app/demo",
        alert: magnitude >= 7 ? "red" : "orange",
        status: "reviewed",
        tsunami: 0,
        felt: null,
        depth,
        title: `M ${magnitude} — ${place}`,
      },
      geometry: {
        type: "Point",
        coordinates: [lon, lat, depth],
      },
    };

    functions.logger.warn(
      `simulateEarthquake: evento DEMO inyectado — M${magnitude} lat=${lat} lon=${lon} [${simulatedId}]`
    );

    const db = admin.firestore();

    // Procesar por el mismo pipeline que un sismo real del USGS
    await processEarthquake(simulatedQuake, db);

    // Registrar como procesado (marcándolo como simulado para auditoría)
    await db.collection("processed_earthquakes").doc(simulatedId).set({
      earthquakeId: simulatedId,
      magnitude,
      place,
      simulated: true,
      processedAt: admin.firestore.FieldValue.serverTimestamp(),
      coords: new admin.firestore.GeoPoint(lat, lon),
    });

    return {
      success: true,
      earthquakeId: simulatedId,
      message: `Sismo simulado M${magnitude} procesado por el pipeline de producción`,
    };
  }
);
