import * as functions from "firebase-functions/v2";
import * as admin from "firebase-admin";
import { DeviceRecord } from "../model/types";

/** Radio de alerta si la app no manda uno (igual al default de la app), en km. */
const DEFAULT_ALERT_RADIUS_KM = 300;
/** Radio de alerta máximo aceptado, en km. */
const MAX_ALERT_RADIUS_KM = 1000;
/** Largo máximo de un token FCM aceptado (los reales miden ~150-200 caracteres). */
const MAX_FCM_TOKEN_LENGTH = 4096;
/** Largo máximo de appVersion (p. ej. "0.3.0"). */
const MAX_APP_VERSION_LENGTH = 32;

/** true si v es un texto no vacío con largo de token FCM razonable. */
function isFcmToken(v: unknown): v is string {
  return typeof v === "string" && v.length > 0 && v.length <= MAX_FCM_TOKEN_LENGTH;
}

/**
 * Cloud Function: registerDevice
 * Registra un dispositivo BANSHEE con su posición geográfica y token FCM.
 *
 * Llamada por la app Android al primer inicio o cuando el usuario
 * actualiza su ubicación de referencia.
 */
export const registerDevice = functions.https.onCall(
  { region: "us-central1" },
  async (request) => {
    // Verificar autenticación Firebase
    if (!request.auth) {
      throw new functions.https.HttpsError(
        "unauthenticated",
        "Se requiere autenticación para registrar un dispositivo BANSHEE"
      );
    }

    // request.data llega del cliente: se trata como desconocido hasta validarlo
    const { fcmToken, lat, lon, alertRadiusKm, appVersion } =
      (request.data ?? {}) as Record<string, unknown>;

    // Validaciones de tipo: sin datos válidos no se guarda nada
    if (!isFcmToken(fcmToken) ||
        typeof lat !== "number" || !Number.isFinite(lat) ||
        typeof lon !== "number" || !Number.isFinite(lon)) {
      throw new functions.https.HttpsError(
        "invalid-argument",
        "Se requieren fcmToken (texto), lat y lon (números)"
      );
    }

    // El radio es opcional (la app manda 300); si viene, debe ser un número
    // positivo. Un valor inválido se rechaza en vez de cambiarlo por otro.
    if (alertRadiusKm !== undefined &&
        (typeof alertRadiusKm !== "number" || !Number.isFinite(alertRadiusKm) || alertRadiusKm <= 0)) {
      throw new functions.https.HttpsError(
        "invalid-argument",
        "alertRadiusKm debe ser un número mayor que 0 (km)"
      );
    }

    if (typeof appVersion !== "string" || appVersion.length === 0 ||
        appVersion.length > MAX_APP_VERSION_LENGTH) {
      throw new functions.https.HttpsError(
        "invalid-argument",
        `appVersion debe ser texto de 1-${MAX_APP_VERSION_LENGTH} caracteres`
      );
    }

    if (lat < -90 || lat > 90 || lon < -180 || lon > 180) {
      throw new functions.https.HttpsError(
        "invalid-argument",
        "Coordenadas geográficas inválidas"
      );
    }

    const db = admin.firestore();
    const userId = request.auth.uid;

    const deviceRecord: Omit<DeviceRecord, "userId"> = {
      fcmToken,
      lat,
      lon,
      alertRadiusKm: Math.min(alertRadiusKm ?? DEFAULT_ALERT_RADIUS_KM, MAX_ALERT_RADIUS_KM),
      platform: "android",
      appVersion,
      lastSeen: admin.firestore.Timestamp.now(),
      active: true,
    };

    await db.collection("devices").doc(userId).set(deviceRecord, { merge: true });

    functions.logger.info(`DeviceRegistry: dispositivo registrado — userId=${userId} lat=${lat} lon=${lon}`);

    return { success: true, message: "Dispositivo BANSHEE registrado exitosamente" };
  }
);

/**
 * Cloud Function: updateDeviceToken
 * Actualiza el token FCM cuando Firebase genera uno nuevo.
 */
export const updateDeviceToken = functions.https.onCall(
  { region: "us-central1" },
  async (request) => {
    if (!request.auth) {
      throw new functions.https.HttpsError("unauthenticated", "Autenticación requerida");
    }

    const { newToken } = (request.data ?? {}) as Record<string, unknown>;

    if (!isFcmToken(newToken)) {
      throw new functions.https.HttpsError("invalid-argument", "newToken (texto) es requerido");
    }

    const db = admin.firestore();
    await db.collection("devices").doc(request.auth.uid).update({
      fcmToken: newToken,
      lastSeen: admin.firestore.Timestamp.now(),
    });

    return { success: true };
  }
);
