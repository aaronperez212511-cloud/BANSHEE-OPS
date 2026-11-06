import * as functions from "firebase-functions/v2";
import * as admin from "firebase-admin";
import { DeviceRecord } from "../model/types";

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

    const { fcmToken, lat, lon, alertRadiusKm, appVersion } = request.data as {
      fcmToken: string;
      lat: number;
      lon: number;
      alertRadiusKm: number;
      appVersion: string;
    };

    // Validaciones básicas
    if (!fcmToken || typeof lat !== "number" || typeof lon !== "number") {
      throw new functions.https.HttpsError(
        "invalid-argument",
        "Se requieren fcmToken, lat y lon"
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
      alertRadiusKm: Math.min(alertRadiusKm || 300, 1000), // Máximo 1000 km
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

    const { newToken } = request.data as { newToken: string };

    if (!newToken) {
      throw new functions.https.HttpsError("invalid-argument", "newToken es requerido");
    }

    const db = admin.firestore();
    await db.collection("devices").doc(request.auth.uid).update({
      fcmToken: newToken,
      lastSeen: admin.firestore.Timestamp.now(),
    });

    return { success: true };
  }
);
