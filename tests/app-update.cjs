const assert = require('node:assert/strict');
const { getEventListeners } = require('node:events');
const fs = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');
const { setImmediate: nextTurn } = require('node:timers/promises');
const vm = require('node:vm');
const ts = require('typescript');

const source = fs.readFileSync(path.join(__dirname, '../lib/app-update.ts'), 'utf8');
const compiled = ts.transpileModule(source, {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText;

// Simulate the browser's registration, worker lifecycle and controller separately.
// No cache, storage, navigation or network calls are available to the checker.
function fixture(firstInstall = false) {
  const active = firstInstall ? null : Object.assign(new EventTarget(), { state: 'activated' });
  const candidate = Object.assign(new EventTarget(), { state: 'installing' });
  const workers = Object.assign(new EventTarget(), { controller: active });
  let calls = 0;
  const registration = Object.assign(new EventTarget(), {
    active, installing: null, waiting: null,
    async update() { calls++; return registration; },
  });
  const mod = { exports: {} };
  const navigator = { onLine: true, serviceWorker: workers };
  vm.runInNewContext(compiled, {
    module: mod, exports: mod.exports, navigator, setTimeout, clearTimeout,
    window: { navigator, setTimeout, clearTimeout },
  });
  const check = (ms = 1000) => mod.exports.checkAppUpdate(registration, workers, ms);
  function transition(state) {
    registration.installing = state === 'installing' ? candidate : null;
    registration.waiting = state === 'installed' ? candidate : null;
    if (state === 'activating' || state === 'activated') registration.active = candidate;
    candidate.state = state;
    if (state === 'installing') registration.dispatchEvent(new Event('updatefound'));
    candidate.dispatchEvent(new Event('statechange'));
  }
  function claim() {
    workers.controller = candidate;
    workers.dispatchEvent(new Event('controllerchange'));
  }
  function assertClean() {
    for (const [target, event] of [[workers, 'controllerchange'], [registration, 'updatefound'], [candidate, 'statechange']]) {
      assert.equal(getEventListeners(target, event).length, 0, 'Quedó un evento pendiente: ' + event);
    }
  }
  return { registration, check, transition, claim, assertClean, calls: () => calls };
}

test('el botón solicita una comprobación aunque no haya aviso de actualización', async () => {
  const f = fixture();
  assert.equal(await f.check(), 'current');
  assert.equal(f.calls(), 1);
  f.assertClean();
});

test('la instalación inicial no se anuncia como otra actualización pendiente', async () => {
  const f = fixture(true);
  f.transition('installing');
  const result = f.check();
  f.transition('installed');
  f.transition('activating');
  f.transition('activated');
  f.claim();
  assert.equal(await result, 'current');
  f.assertClean();
});

for (const initial of ['installing', 'installed', 'updatefound']) {
  test('espera la nueva versión sin recargar durante la descarga (' + initial + ')', async () => {
    const f = fixture();
    if (initial === 'updatefound') {
      f.registration.update = async () => { f.transition('installing'); return f.registration; };
    } else f.transition(initial);
    let finished = false;
    const result = f.check().finally(() => { finished = true; });
    await nextTurn();
    assert.equal(finished, false);
    if (initial !== 'installed') f.transition('installed');
    f.transition('activating');
    await nextTurn();
    assert.equal(finished, false);
    f.transition('activated');
    f.claim();
    assert.equal(await result, 'ready');
    f.assertClean();
  });
}

test('detecta el cambio de controlador incluso si ocurre antes de resolverse update()', async () => {
  const f = fixture();
  f.registration.update = async () => {
    f.transition('activated');
    f.claim();
    return f.registration;
  };
  assert.equal(await f.check(), 'ready');
  f.assertClean();
});

test('un fallo de red no informa que la app esté actualizada y se puede reintentar', async () => {
  const f = fixture();
  const update = f.registration.update;
  f.registration.update = async () => { throw new Error('Sin conexión'); };
  await assert.rejects(f.check());
  f.assertClean();
  f.registration.update = update;
  assert.equal(await f.check(), 'current');
  f.assertClean();
});

test('un worker descartado durante la instalación no se muestra como versión lista', async () => {
  const f = fixture();
  f.transition('installing');
  const result = assert.rejects(f.check());
  await nextTurn();
  f.transition('redundant');
  await result;
  f.assertClean();
});

for (const phase of ['comprobación', 'instalación']) {
  test('limita el tiempo de espera de la ' + phase + ' y libera los eventos', { timeout: 1500 }, async () => {
    const f = fixture();
    if (phase === 'comprobación') f.registration.update = () => new Promise(() => {});
    else f.transition('installing');
    await assert.rejects(f.check(30));
    f.assertClean();
  });
}
