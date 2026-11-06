/**
 * Modelos de datos compartidos entre las Cloud Functions de BANSHEE-OPS.
 */

/** Feature GeoJSON de un sismo del feed USGS */
export interface UsgsEarthquakeFeature {
  type: "Feature";
  properties: {
    mag: number;           // Magnitud Richter
    place: string;         // Descripción de ubicación
    time: number;          // Timestamp Unix ms
    updated: number;
    url: string;
    alert: string | null;  // Nivel de alerta PAGER (green/yellow/orange/red)
    status: string;
    tsunami: number;
    felt: number | null;
    depth: number;         // Profundidad en km (campo calculado de geometry)
    title: string;
  };
  geometry: {
    type: "Point";
    coordinates: [number, number, number]; // [lon, lat, depth_km]
  };
  id: string;
}

export interface UsgsGeoJsonFeed {
  type: "FeatureCollection";
  metadata: {
    generated: number;
    url: string;
    title: string;
    status: number;
    api: string;
    count: number;
  };
  features: UsgsEarthquakeFeature[];
}

/** Registro de dispositivo BANSHEE en Firestore */
export interface DeviceRecord {
  userId: string;
  fcmToken: string;
  lat: number;
  lon: number;
  /** Radio en km para intersección geográfica */
  alertRadiusKm: number;
  /** Polígono GeoJSON opcional (zona personalizada) */
  polygonGeoJson?: object;
  platform: "android";
  appVersion: string;
  lastSeen: FirebaseFirestore.Timestamp;
  active: boolean;
}

/** Alerta sísmica enviada a un dispositivo */
export interface SeismicAlert {
  deviceId: string;
  earthquakeId: string;
  magnitude: number;
  depth: number;
  epicenterLat: number;
  epicenterLon: number;
  distanceKm: number;
  alertLevel: AlertLevel;
  sentAt: FirebaseFirestore.Timestamp;
  fcmMessageId?: string;
}

export type AlertLevel = "MONITORING" | "MODERATE" | "HIGH" | "CRITICAL";

/** Determina el nivel de alerta basado en magnitud y distancia */
export function calculateAlertLevel(magnitude: number, distanceKm: number): AlertLevel {
  if (magnitude >= 7.0 && distanceKm <= 200) return "CRITICAL";
  if (magnitude >= 6.0 && distanceKm <= 300) return "HIGH";
  if (magnitude >= 5.0 && distanceKm <= 400) return "MODERATE";
  return "MONITORING";
}
