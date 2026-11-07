/**
 * BANSHEE-OPS — Cloud Functions entry point
 *
 * Agente backend de monitoreo sísmico y despacho de alertas FCM.
 * Inicializa Firebase Admin y exporta todas las Cloud Functions.
 */

import * as admin from "firebase-admin";

// Inicializar Firebase Admin una sola vez
admin.initializeApp();

// Exportar Cloud Functions
export { pollUsgsFeed } from "./usgs/usgsPoller";
export { simulateEarthquake } from "./usgs/simulateEarthquake";
export { registerDevice, updateDeviceToken } from "./fcm/deviceRegistry";
