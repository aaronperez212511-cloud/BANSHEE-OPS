# Spec: BANSHEE-OPS Backend — Monitoreo Sísmico y Alertas

## Overview

Especificación del agente backend que monitorea feeds USGS, realiza intersección geográfica y despacha alertas FCM de máxima prioridad a dispositivos BANSHEE antes del colapso de infraestructura.

---

## Requirements

### R1 — Monitoreo USGS en tiempo real

**User Story:** Como sistema de alerta, quiero detectar sismos significativos automáticamente para alertar a los usuarios BANSHEE antes de que colapsen las comunicaciones.

**Acceptance Criteria:**
- [ ] `pollUsgsFeed` se ejecuta cada minuto via Cloud Scheduler
- [ ] Consulta los feeds `significant_hour` (M≥5.0) y `4.5_hour` (M≥4.5)
- [ ] Timeout de 10 segundos por llamada al feed USGS
- [ ] Los sismos ya procesados NO se re-procesan (deduplicación via Firestore)
- [ ] Los registros de sismos procesados expiran después de 2 horas
- [ ] Todos los errores se loguean via `functions.logger` (no `console.log`)

### R2 — Intersección Geográfica

**User Story:** Como dispositivo BANSHEE registrado, quiero recibir alertas solo cuando el sismo impacta mi zona geográfica.

**Acceptance Criteria:**
- [ ] El radio de impacto se estima según magnitud (M5→50km, M6→150km, M7→300km, M8→600km)
- [ ] Soporta radio de alerta personalizado por dispositivo (máx 1000 km)
- [ ] Soporta polígonos GeoJSON personalizados (zonas de protección civil)
- [ ] La distancia se calcula como distancia geodésica (no euclidiana)
- [ ] Los dispositivos inactivos (`active: false`) son excluidos

### R3 — Despacho de Alertas FCM

**User Story:** Como teléfono en zona de riesgo, quiero recibir un Data Message FCM de alta prioridad que despierte mi app antes de que colapse la red.

**Acceptance Criteria:**
- [ ] Se usa Data Message (no Notification Message) con `priority: "high"`
- [ ] TTL del mensaje: 60 segundos (si no llega, la emergencia ya pasó)
- [ ] El payload incluye: tipo, magnitud, profundidad, epicentro, nivel de alerta, distancia
- [ ] Los mensajes se envían en lotes de hasta 500 (límite FCM)
- [ ] Un token FCM inválido NO detiene el lote completo
- [ ] Todas las alertas enviadas se registran en Firestore para auditoría

### R4 — Registro de Dispositivos

**User Story:** Como usuario BANSHEE, quiero registrar mi dispositivo con mi posición para recibir alertas geográficamente relevantes.

**Acceptance Criteria:**
- [ ] `registerDevice` requiere autenticación Firebase Auth
- [ ] Valida coordenadas geográficas (lat: -90→90, lon: -180→180)
- [ ] Valida y limita `alertRadiusKm` a máximo 1000 km
- [ ] Soporta actualización de token FCM via `updateDeviceToken`
- [ ] Los datos del dispositivo se guardan en `devices/{userId}` en Firestore

---

## Design

### Flujo del agente

```
Cloud Scheduler (cada 1 min)
        ↓
pollUsgsFeed()
        ↓
fetchUsgsFeed(url) × 2 feeds
        ↓
filter: magnitude >= minMagnitude
filter: earthquakeId NOT IN processed_earthquakes
        ↓
processEarthquake(quake, db)
        ↓
db.collection("devices").where("active", "==", true)
        ↓
findDevicesInImpactZone(earthquake, devices)
  └── turf.distance(epicenter, device) <= effectiveRadius
        ↓
calculateAlertLevel(magnitude, distanceKm)
        ↓
FCM Data Message (priority=high, ttl=60s)
  data: { type, magnitude, depth, epicenter, alert_level, distance_km }
        ↓
admin.messaging().sendEach(batch)
        ↓
db.collection("sent_alerts") — auditoría
db.collection("processed_earthquakes") — deduplicación
```

### Nivel de alerta

| Magnitud | Distancia | Nivel |
|----------|-----------|-------|
| M≥7.0 | ≤200 km | CRITICAL |
| M≥6.0 | ≤300 km | HIGH |
| M≥5.0 | ≤400 km | MODERATE |
| cualquier | cualquier | MONITORING |

---

## Tasks

- [ ] T1: Configurar proyecto Firebase + Cloud Functions en consola
- [ ] T2: Configurar `firebase.json` y `.firebaserc`
- [ ] T3: Implementar y deployar `pollUsgsFeed` (Cloud Scheduler)
- [ ] T4: Implementar `findDevicesInImpactZone` con @turf/turf
- [ ] T5: Implementar `alertDispatcher` con FCM sendEach en lotes
- [ ] T6: Implementar `registerDevice` y `updateDeviceToken`
- [ ] T7: Configurar reglas de seguridad Firestore
- [ ] T8: Test de integración — simular sismo USGS con dispositivo de prueba
- [ ] T9: Test de carga — 1000 dispositivos registrados, 1 sismo
