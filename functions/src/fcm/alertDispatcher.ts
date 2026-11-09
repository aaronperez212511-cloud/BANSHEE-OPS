import * as admin from "firebase-admin";
import * as functions from "firebase-functions/v2";
import { UsgsEarthquakeFeature, DeviceRecord, SeismicAlert, calculateAlertLevel } from "../model/types";
import { findDevicesInImpactZone } from "../geo/geoIntersect";

/**
 * Dispatcher de alertas FCM — envía mensajes de máxima prioridad a dispositivos
 * BANSHEE dentro de la zona de impacto del sismo detectado.
 *
 * TIPO DE MENSAJE FCM:
 * Se usa un Data Message (no Notification Message) con priority=HIGH.
 *
 * RAZÓN TÉCNICA:
 * Los Data Messages no muestran notificación automática — llegan directamente
 * a BansheeMessagingService.onMessageReceived() incluso en Doze mode.
 * Esto es más confiable para despertar el ForegroundService que una
 * notificación estándar, que el SO puede diferir.
 *
 * FCM tiene cuota de mensajes de alta prioridad por dispositivo/día —
 * suficiente para emergencias sísmicas reales.
 */
export async function processEarthquake(
  earthquake: UsgsEarthquakeFeature,
  db: admin.firestore.Firestore
): Promise<void> {
  const magnitude = earthquake.properties.mag ?? 0;
  const [lon, lat, depth] = earthquake.geometry.coordinates;

  functions.logger.info(
    `AlertDispatcher: procesando M${magnitude} "${earthquake.properties.place}"`
  );

  // 1. Obtener todos los dispositivos activos
  const devicesSnapshot = await db
    .collection("devices")
    .where("active", "==", true)
    .get();

  if (devicesSnapshot.empty) {
    functions.logger.info("AlertDispatcher: no hay dispositivos registrados");
    return;
  }

  const devices = devicesSnapshot.docs.map(
    (d) => ({ ...d.data(), userId: d.id } as DeviceRecord)
  );

  // 2. Intersección geográfica — filtrar dispositivos en zona de impacto
  const impactedDevices = findDevicesInImpactZone(earthquake, devices);

  functions.logger.info(
    `AlertDispatcher: ${impactedDevices.length}/${devices.length} dispositivos en zona de impacto`
  );

  if (impactedDevices.length === 0) return;

  // 3. Construir y enviar mensajes FCM en lotes (FCM permite hasta 500 por batch)
  const alerts: SeismicAlert[] = [];
  const fcmMessages: admin.messaging.Message[] = [];

  for (const device of impactedDevices) {
    const alertLevel = calculateAlertLevel(magnitude, device.distanceKm);

    const message: admin.messaging.Message = {
      token: device.fcmToken,
      android: {
        priority: "high",                  // Despierta en Doze mode
        ttl: 60 * 1000,                    // 60 segundos TTL — si no llega, ya pasó
        collapseKey: `seismic_${earthquake.id}`,
      },
      data: {
        type: "SEISMIC_ALERT",
        earthquake_id: earthquake.id,
        magnitude: magnitude.toFixed(1),
        depth: depth.toFixed(1),
        epicenter_lat: lat.toFixed(4),
        epicenter_lon: lon.toFixed(4),
        place: earthquake.properties.place,
        alert_level: alertLevel,
        distance_km: device.distanceKm.toString(),
        timestamp: earthquake.properties.time.toString(),
      },
    };

    fcmMessages.push(message);

    alerts.push({
      deviceId: device.deviceId,
      earthquakeId: earthquake.id,
      magnitude,
      depth,
      epicenterLat: lat,
      epicenterLon: lon,
      distanceKm: device.distanceKm,
      alertLevel,
      sentAt: admin.firestore.Timestamp.now(),
    });
  }

  // 4. Envío en lotes
  const BATCH_SIZE = 500;
  let successCount = 0;
  let failureCount = 0;

  for (let i = 0; i < fcmMessages.length; i += BATCH_SIZE) {
    const batch = fcmMessages.slice(i, i + BATCH_SIZE);
    const response = await admin.messaging().sendEach(batch);

    successCount += response.successCount;
    failureCount += response.failureCount;

    // Log errores individuales para debugging
    response.responses.forEach((r, idx) => {
      if (!r.success) {
        functions.logger.warn(
          `FCM: fallo al enviar a dispositivo ${impactedDevices[i + idx].deviceId}: ${r.error?.message}`
        );
      }
    });
  }

  functions.logger.info(
    `AlertDispatcher: ${successCount} alertas enviadas, ${failureCount} fallidas`
  );

  // 5. Registrar alertas enviadas en Firestore para auditoría.
  // Un batch de Firestore acepta como máximo 500 escrituras: se parte en lotes
  // del mismo tamaño que el envío FCM.
  for (let i = 0; i < alerts.length; i += BATCH_SIZE) {
    const batch = db.batch();
    for (const alert of alerts.slice(i, i + BATCH_SIZE)) {
      batch.set(db.collection("sent_alerts").doc(), alert);
    }
    await batch.commit();
  }
}
