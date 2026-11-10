import * as functions from "firebase-functions/v2";
import { defineSecret } from "firebase-functions/params";
import * as admin from "firebase-admin";
import { createHash, timingSafeEqual } from "crypto";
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
 * Protegida por un token de demostración para evitar abuso. El token vive SOLO
 * en Secret Manager (BANSHEE_DEMO_TOKEN); el código nunca lleva un valor por
 * defecto, porque el repo será público y un token visible permitiría a
 * cualquiera enviar alertas sísmicas falsas a teléfonos reales.
 */
const demoTokenSecret = defineSecret("BANSHEE_DEMO_TOKEN");

/** Largo máximo de `place`: viaja en cada mensaje FCM y en Firestore. */
const MAX_PLACE_LENGTH = 120;

/**
 * Compara el token recibido con el esperado en tiempo constante.
 * Con `!==` el tiempo de respuesta depende de cuántos caracteres coinciden,
 * y eso deja adivinar el token carácter por carácter. Se comparan los
 * SHA-256 de ambos: tienen siempre 32 bytes, así que tampoco se filtra el largo.
 */
function tokensMatch(received: string, expected: string): boolean {
  const a = createHash("sha256").update(received, "utf8").digest();
  const b = createHash("sha256").update(expected, "utf8").digest();
  return timingSafeEqual(a, b);
}

/** true si v es un número finito dentro de [lo, hi]. */
function isNumberIn(v: unknown, lo: number, hi: number): v is number {
  return typeof v === "number" && Number.isFinite(v) && v >= lo && v <= hi;
}

export const simulateEarthquake = functions.https.onCall(
  { region: "us-central1", secrets: [demoTokenSecret] },
  async (request) => {
    // Verificar autenticación
    if (!request.auth) {
      throw new functions.https.HttpsError(
        "unauthenticated",
        "Se requiere autenticación para simular un sismo"
      );
    }

    // request.data llega del cliente: se trata como desconocido hasta validarlo
    const d = (request.data ?? {}) as Record<string, unknown>;
    const magnitude = d.magnitude ?? 6.8;
    const depth = d.depth ?? 10.0;
    const place = d.place ?? "Evento simulado — Demo BANSHEE";
    const { lat, lon, demoToken } = d;

    // Validar token de demostración contra Secret Manager. Sin secreto
    // configurado se rechaza todo: nunca se acepta un valor asumido.
    const expectedToken = demoTokenSecret.value();
    if (!expectedToken || typeof demoToken !== "string" ||
        !tokensMatch(demoToken, expectedToken)) {
      throw new functions.https.HttpsError(
        "permission-denied",
        "Token de demostración inválido"
      );
    }

    // Todo se valida ANTES de processEarthquake: con un dato inválido no debe
    // salir ninguna alerta FCM (antes, lat=200 enviaba alertas y luego fallaba
    // al crear el GeoPoint). Rangos: magnitud 0-10, profundidad 0-700 km
    // (los sismos más profundos registrados rondan 700 km).
    if (!isNumberIn(lat, -90, 90) || !isNumberIn(lon, -180, 180) ||
        !isNumberIn(magnitude, 0, 10) || !isNumberIn(depth, 0, 700) ||
        typeof place !== "string" || place.length === 0 || place.length > MAX_PLACE_LENGTH) {
      throw new functions.https.HttpsError(
        "invalid-argument",
        "Parámetros del sismo simulado inválidos: lat [-90,90], lon [-180,180], " +
        `magnitude [0,10], depth [0,700] km, place texto de 1-${MAX_PLACE_LENGTH} caracteres`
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
