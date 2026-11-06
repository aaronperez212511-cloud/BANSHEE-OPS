---
inclusion: always
---

# BANSHEE-OPS — Backend de Monitoreo Sísmico y Alertas

## Descripción

BANSHEE-OPS es el sistema de infraestructura que actúa como **observador asíncrono** de actividad sísmica global. Monitorea los feeds USGS GeoJSON en tiempo real, detecta sismos que intersectan con las zonas registradas de usuarios BANSHEE, y envía alertas FCM de máxima prioridad ANTES de que colapse la infraestructura de comunicaciones.

## Stack

| Componente | Tecnología |
|-----------|-----------|
| Runtime | Cloud Functions for Firebase v2 (Node 20) |
| Lenguaje | TypeScript 5.7 |
| Base de datos | Firestore |
| Push notifications | Firebase Cloud Messaging (Data Messages, priority=HIGH) |
| Monitoreo sísmico | USGS GeoJSON Earthquake Feeds |
| Geometría | @turf/turf |
| Scheduler | Cloud Scheduler (cada 1 minuto) |

## Feeds USGS utilizados

```
significant_hour: https://earthquake.usgs.gov/earthquakes/feed/v1.0/summary/significant_hour.geojson
4.5_hour:         https://earthquake.usgs.gov/earthquakes/feed/v1.0/summary/4.5_hour.geojson
```

## Colecciones Firestore

| Colección | Descripción |
|-----------|-------------|
| `devices` | Dispositivos BANSHEE registrados (userId → DeviceRecord) |
| `processed_earthquakes` | Sismos ya procesados (evita alertas duplicadas) |
| `sent_alerts` | Auditoría de alertas enviadas |

## Tipo de mensaje FCM

**Data Message** (no Notification Message) con `priority: "high"` y `TTL: 60s`.
Razón: los Data Messages llegan directamente a `FirebaseMessagingService.onMessageReceived()` incluso en Doze mode, garantizando el inicio del ForegroundService antes del colapso de red.

## Convenciones

- Comentarios en **español**
- Nombres de funciones y variables en **inglés** (convención TypeScript)
- Siempre manejar errores por dispositivo individualmente — un token FCM inválido no debe detener el lote
- Logs con `functions.logger` (no `console.log`) para que aparezcan en Cloud Logging
- Timeout de 10s en todas las llamadas a USGS
