// Pruebas de firestore.rules contra el emulador de Firestore.
//
// Se corren con un project id falso (demo-banshee): el emulador nunca toca el
// proyecto real. Desde la raíz del repo:
//   npm --prefix rules-tests run test:rules
// (equivale a: firebase emulators:exec --only firestore --project demo-banshee "npm --prefix rules-tests test")
//
// Las víctimas se crean con los mismos campos que manda
// VictimSyncRepository.reportVictim en la app (BANSHEE).

import { test, before, after, beforeEach, describe } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import {
  initializeTestEnvironment,
  assertSucceeds,
  assertFails,
} from '@firebase/rules-unit-testing';
import {
  doc, getDoc, setDoc, updateDoc, deleteDoc, addDoc, collection, GeoPoint, Timestamp,
} from 'firebase/firestore';

const here = dirname(fileURLToPath(import.meta.url));
// firebase.json despliega la copia de la raíz; la de firestore/rules/ debe ser igual.
const RULES_PATH = join(here, '..', 'firestore.rules');
const RULES_COPY_PATH = join(here, '..', 'firestore', 'rules', 'firestore.rules');

const ALICE = 'alice-uid';
const BOB = 'bob-uid';

let testEnv;

before(async () => {
  testEnv = await initializeTestEnvironment({
    projectId: 'demo-banshee',
    firestore: { rules: readFileSync(RULES_PATH, 'utf8') },
  });
});

after(async () => {
  await testEnv?.cleanup();
});

beforeEach(async () => {
  await testEnv.clearFirestore();
});

/** Víctima de triaje tal como la sube la app (sin reportedBy: apps ya instaladas). */
function appVictim(overrides = {}) {
  return {
    priority: 'RED',
    priorityCode: 2,
    conscious: true,
    breathing: false,
    chestPain: true,
    canMove: false,
    othersNearby: true,
    location: new GeoPoint(20.67, -101.35),
    signalSnrDb: 12.5,
    earthquakeId: 'unknown',
    detectedAt: Timestamp.now(),
    status: 'LOCATED',
    ...overrides,
  };
}

/** Aviso "sin respuesta" (D1): sin flags de triaje, como lo sube la app. */
function noResponseVictim(overrides = {}) {
  return {
    priority: 'NO_RESPONSE',
    priorityCode: 4,
    location: new GeoPoint(20.67, -101.35),
    signalSnrDb: 8.0,
    earthquakeId: 'unknown',
    detectedAt: Timestamp.now(),
    status: 'LOCATED',
    reportedBy: ALICE,
    ...overrides,
  };
}

const victimsOf = (uid) => collection(testEnv.authenticatedContext(uid).firestore(), 'detected_victims');

async function seedVictim(id, data) {
  await testEnv.withSecurityRulesDisabled(async (ctx) => {
    await setDoc(doc(ctx.firestore(), 'detected_victims', id), data);
  });
}

async function seedDevice(uid, data) {
  await testEnv.withSecurityRulesDisabled(async (ctx) => {
    await setDoc(doc(ctx.firestore(), 'devices', uid), data);
  });
}

test('las dos copias de las reglas son iguales', () => {
  assert.equal(readFileSync(RULES_COPY_PATH, 'utf8'), readFileSync(RULES_PATH, 'utf8'));
});

describe('detected_victims: crear', () => {
  test('como la app, sin reportedBy (transición S4): pasa', async () => {
    await assertSucceeds(addDoc(victimsOf(ALICE), appVictim()));
  });

  test('como la app, con reportedBy = uid: pasa', async () => {
    await assertSucceeds(addDoc(victimsOf(ALICE), appVictim({ reportedBy: ALICE })));
  });

  test('cada prioridad con su código: pasa', async () => {
    const codes = { GREEN: 0, YELLOW: 1, RED: 2, BLACK: 3 };
    for (const [priority, priorityCode] of Object.entries(codes)) {
      await assertSucceeds(addDoc(victimsOf(ALICE), appVictim({ priority, priorityCode })));
    }
  });

  test('NO_RESPONSE con código 4 y sin flags: pasa', async () => {
    await assertSucceeds(addDoc(victimsOf(ALICE), noResponseVictim()));
  });

  test('NO_RESPONSE con un código que no es 4: falla', async () => {
    await assertFails(addDoc(victimsOf(ALICE), noResponseVictim({ priorityCode: 3 })));
  });

  test('D1b: NO_RESPONSE con stoppedResponding = true, como la app: pasa', async () => {
    await assertSucceeds(addDoc(victimsOf(ALICE), noResponseVictim({ stoppedResponding: true })));
  });

  test('D1b: stoppedResponding que no es bool: falla', async () => {
    await assertFails(addDoc(victimsOf(ALICE), noResponseVictim({ stoppedResponding: 'yes' })));
    await assertFails(addDoc(victimsOf(ALICE), noResponseVictim({ stoppedResponding: 1 })));
  });

  test('D1b: stoppedResponding en un triaje real: falla', async () => {
    await assertFails(addDoc(victimsOf(ALICE), appVictim({ stoppedResponding: true })));
  });

  test('reportedBy de otro usuario: falla', async () => {
    await assertFails(addDoc(victimsOf(ALICE), appVictim({ reportedBy: BOB })));
  });

  test('campo extra: falla', async () => {
    await assertFails(addDoc(victimsOf(ALICE), appVictim({ extra: 'x' })));
  });

  test('prioridad desconocida: falla', async () => {
    await assertFails(addDoc(victimsOf(ALICE), appVictim({ priority: 'PURPLE', priorityCode: 2 })));
  });

  test('priorityCode que no cuadra con priority: falla', async () => {
    await assertFails(addDoc(victimsOf(ALICE), appVictim({ priority: 'RED', priorityCode: 1 })));
    await assertFails(addDoc(victimsOf(ALICE), appVictim({ priority: 'RED', priorityCode: 4 })));
  });

  test('location que no es latlng: falla', async () => {
    await assertFails(addDoc(victimsOf(ALICE), appVictim({ location: { latitude: 20.67, longitude: -101.35 } })));
    await assertFails(addDoc(victimsOf(ALICE), appVictim({ location: '20.67,-101.35' })));
  });

  test('status inicial distinto de LOCATED: falla', async () => {
    await assertFails(addDoc(victimsOf(ALICE), appVictim({ status: 'RESCUED' })));
  });

  test('sin sesión: falla', async () => {
    const anon = collection(testEnv.unauthenticatedContext().firestore(), 'detected_victims');
    await assertFails(addDoc(anon, appVictim()));
  });
});

describe('detected_victims: avanzar estado', () => {
  const ref = (uid, id) => doc(testEnv.authenticatedContext(uid).firestore(), 'detected_victims', id);

  test('LOCATED -> RESCUING -> RESCUED: pasa', async () => {
    await seedVictim('v1', appVictim());
    await assertSucceeds(updateDoc(ref(BOB, 'v1'), { status: 'RESCUING' }));
    await assertSucceeds(updateDoc(ref(BOB, 'v1'), { status: 'RESCUED' }));
  });

  test('NO_RESPONSE también avanza: pasa', async () => {
    await seedVictim('v1', noResponseVictim());
    await assertSucceeds(updateDoc(ref(BOB, 'v1'), { status: 'RESCUING' }));
  });

  test('salto LOCATED -> RESCUED: falla', async () => {
    await seedVictim('v1', appVictim());
    await assertFails(updateDoc(ref(BOB, 'v1'), { status: 'RESCUED' }));
  });

  test('retrocesos: fallan', async () => {
    await seedVictim('v1', appVictim({ status: 'RESCUING' }));
    await assertFails(updateDoc(ref(BOB, 'v1'), { status: 'LOCATED' }));
    await seedVictim('v2', appVictim({ status: 'RESCUED' }));
    await assertFails(updateDoc(ref(BOB, 'v2'), { status: 'RESCUING' }));
    await assertFails(updateDoc(ref(BOB, 'v2'), { status: 'LOCATED' }));
  });

  test('escritura sin cambio: falla', async () => {
    await seedVictim('v1', appVictim());
    await assertFails(updateDoc(ref(BOB, 'v1'), { status: 'LOCATED' }));
    await seedVictim('v2', appVictim({ status: 'RESCUED' }));
    await assertFails(updateDoc(ref(BOB, 'v2'), { status: 'RESCUED' }));
  });

  test('cambiar otro campo junto con el estado: falla', async () => {
    await seedVictim('v1', appVictim());
    await assertFails(updateDoc(ref(BOB, 'v1'), { status: 'RESCUING', priority: 'GREEN' }));
  });

  test('borrar: falla', async () => {
    await seedVictim('v1', appVictim());
    await assertFails(deleteDoc(ref(BOB, 'v1')));
  });
});

describe('devices', () => {
  const deviceRef = (uid, id) => doc(testEnv.authenticatedContext(uid).firestore(), 'devices', id);
  const device = () => ({ fcmToken: 'tok', active: true, alertRadiusKm: 100 });

  test('el dueño lee el suyo: pasa', async () => {
    await seedDevice(ALICE, device());
    await assertSucceeds(getDoc(deviceRef(ALICE, ALICE)));
  });

  test('leer el de otro: falla', async () => {
    await seedDevice(BOB, device());
    await assertFails(getDoc(deviceRef(ALICE, BOB)));
  });

  test('el dueño no puede crear ni reescribir el suyo: falla', async () => {
    await assertFails(setDoc(deviceRef(ALICE, ALICE), device()));
    await seedDevice(ALICE, device());
    await assertFails(setDoc(deviceRef(ALICE, ALICE), { ...device(), alertRadiusKm: 99999 }));
    await assertFails(updateDoc(deviceRef(ALICE, ALICE), { alertRadiusKm: 99999 }));
  });

  test('el dueño pone active = false: pasa', async () => {
    await seedDevice(ALICE, device());
    await assertSucceeds(updateDoc(deviceRef(ALICE, ALICE), { active: false }));
  });

  test('active = true o active junto con otro campo: falla', async () => {
    await seedDevice(ALICE, { ...device(), active: false });
    await assertFails(updateDoc(deviceRef(ALICE, ALICE), { active: true }));
    await assertFails(updateDoc(deviceRef(ALICE, ALICE), { active: false, fcmToken: 'otro' }));
  });

  test('apagar el de otro: falla', async () => {
    await seedDevice(BOB, device());
    await assertFails(updateDoc(deviceRef(ALICE, BOB), { active: false }));
  });
});
