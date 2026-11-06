# BANSHEE-OPS 🛰️

> **Backend de monitoreo sísmico y despacho de alertas — Kiroween 2026**

Infraestructura del sistema BANSHEE. Observa los feeds sísmicos del USGS en tiempo real y dispara alertas FCM de máxima prioridad antes de que colapse la infraestructura de telecomunicaciones.

## Componentes

- **Cloud Scheduler** → `pollUsgsFeed` cada 1 minuto
- **USGS GeoJSON poller** — feeds `significant_hour` y `4.5_hour`
- **Intersección geográfica** con @turf/turf — radio dinámico por magnitud
- **FCM Dispatcher** — Data Messages `priority=high`, TTL 60s, lotes de 500
- **Firestore** — dispositivos, auditoría de alertas, deduplicación de sismos

## Deploy

```bash
cd functions && npm install && npm run build
firebase deploy --only functions,firestore
```

## Licencia

MIT License — Copyright (c) 2026 Aaron Perez
