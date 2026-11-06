import * as turf from "@turf/turf";
import { Feature, Polygon } from "geojson";
import { DeviceRecord, UsgsEarthquakeFeature } from "../model/types";

/**
 * Motor de intersección geográfica — determina qué dispositivos
 * están dentro del radio de impacto del sismo detectado.
 *
 * MÉTODO:
 * Para cada dispositivo registrado, calcula la distancia geodésica
 * entre su posición y el epicentro del sismo. Si la distancia es
 * menor que el radio de alerta configurado por el usuario, el
 * dispositivo recibe la alerta FCM.
 *
 * Opcionalmente soporta polígonos GeoJSON personalizados (zonas de riesgo
 * definidas por autoridades de protección civil).
 */

export interface IntersectionResult {
  deviceId: string;
  fcmToken: string;
  distanceKm: number;
  alertRadius: number;
}

/**
 * Calcula qué dispositivos están dentro del radio de impacto del sismo.
 *
 * @param earthquake  Feature GeoJSON del USGS
 * @param devices     Lista de dispositivos registrados
 * @returns           Dispositivos en zona de impacto con distancia calculada
 */
export function findDevicesInImpactZone(
  earthquake: UsgsEarthquakeFeature,
  devices: DeviceRecord[]
): IntersectionResult[] {
  const epicenterLon = earthquake.geometry.coordinates[0];
  const epicenterLat = earthquake.geometry.coordinates[1];
  const magnitude = earthquake.properties.mag ?? 0;

  // Radio de impacto estimado basado en magnitud (modelo empírico simplificado)
  const impactRadiusKm = estimateImpactRadius(magnitude);

  const epicenterPoint = turf.point([epicenterLon, epicenterLat]);
  const results: IntersectionResult[] = [];

  for (const device of devices) {
    if (!device.active) continue;

    const devicePoint = turf.point([device.lon, device.lat]);
    const distanceKm = turf.distance(epicenterPoint, devicePoint, { units: "kilometers" });

    // Usar el menor entre el radio de impacto estimado y el radio configurado por el usuario
    const effectiveRadius = Math.min(impactRadiusKm, device.alertRadiusKm);

    const inZone = distanceKm <= effectiveRadius ||
      (device.polygonGeoJson && isInsidePolygon(device, epicenterPoint, impactRadiusKm));

    if (inZone) {
      results.push({
        deviceId: device.userId,
        fcmToken: device.fcmToken,
        distanceKm: Math.round(distanceKm),
        alertRadius: effectiveRadius,
      });
    }
  }

  return results;
}

/**
 * Verifica si el epicentro del sismo intersecta el polígono personalizado del dispositivo.
 */
function isInsidePolygon(
  device: DeviceRecord,
  epicenterPoint: ReturnType<typeof turf.point>,
  impactRadiusKm: number
): boolean {
  try {
    const polygon = device.polygonGeoJson as Feature<Polygon>;
    const impactCircle = turf.circle(epicenterPoint, impactRadiusKm, { units: "kilometers" });
    return turf.booleanIntersects(polygon, impactCircle);
  } catch {
    return false;
  }
}

/**
 * Estima el radio de impacto en km basado en la magnitud del sismo.
 * Modelo empírico simplificado — conservador (sobrealerta vs infraalerta).
 *
 * Magnitud → Radio estimado de daños estructurales severos:
 *   M5.0 → 50 km
 *   M6.0 → 150 km
 *   M7.0 → 300 km
 *   M8.0 → 600 km
 */
export function estimateImpactRadius(magnitude: number): number {
  if (magnitude < 5.0) return 30;
  if (magnitude < 6.0) return 50 + (magnitude - 5.0) * 100;
  if (magnitude < 7.0) return 150 + (magnitude - 6.0) * 150;
  if (magnitude < 8.0) return 300 + (magnitude - 7.0) * 300;
  return 600;
}
