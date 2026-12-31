const assert = require('node:assert/strict');
const { createHash, randomUUID } = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');
const vm = require('node:vm');

const serverCode = fs.readFileSync(path.join(__dirname, '../apps-script/Code.gs'), 'utf8');
const day = 24 * 60 * 60 * 1000;
const member = { id: 'fixture-active', documento: '00123456', nombre: 'Camila Prueba', active: true };
const password = 'Clave de prueba 123';

function setup(centralFiles) {
  let now = Date.UTC(2026, 0, 1);
  const people = [
    { ...member },
    { ...member, id: 'fixture-inactive', documento: '00123457', active: false },
    { ...member, id: 'fixture-deleted', documento: '00123458', deleted: true },
  ];
  const properties = new Map(centralFiles ? [] : [['SK_PERSONAL_FILE_ID', 'personnel']]);
  const files = new Map([['personnel', { getBlob: () => ({ getDataAsString: () => JSON.stringify({ personal: people }) }) }]]);
  class Clock extends Date {
    constructor(...args) { super(...(args.length ? args : [now])); }
    static now() { return now; }
  }
  const context = vm.createContext({
    Date: Clock,
    Utilities: {
      getUuid: randomUUID,
      DigestAlgorithm: { SHA_256: 'sha256' },
      Charset: { UTF_8: 'utf8' },
      computeDigest: (algorithm, text, encoding) => Array.from(createHash(algorithm).update(text, encoding).digest()),
    },
    MimeType: { PLAIN_TEXT: 'text/plain' },
    ContentService: {
      MimeType: { JSON: 'application/json' },
      createTextOutput: text => ({ setMimeType: () => text }),
    },
    PropertiesService: { getScriptProperties: () => ({
      getProperty: key => properties.get(key) ?? null,
      setProperty: (key, value) => properties.set(key, value),
    }) },
    DriveApp: {
      getFileById: id => { assert.ok(files.has(id), 'Expected a fixture Drive ID'); return files.get(id); },
      getFilesByName: name => {
        assert.equal(name, 'sk-web-central.json');
        const candidates = centralFiles.map(({updated, content}) => ({
          getLastUpdated: () => new Date(updated),
          getBlob: () => ({ getDataAsString: () => content }),
        }));
        return { hasNext: () => candidates.length > 0, next: () => candidates.shift() };
      },
      createFile: (_name, initial) => {
        let content = initial;
        const file = { getId: () => 'accounts', getBlob: () => ({ getDataAsString: () => content }), setContent: value => { content = value; } };
        files.set('accounts', file);
        return file;
      },
    },
    LockService: { getScriptLock: () => ({ waitLock() {}, releaseLock() {} }) },
  });
  vm.runInContext(serverCode, context);
  const call = (action, args = {}) => JSON.parse(context.doPost({ parameter: { payload: JSON.stringify({ ...args, action }) } }));
  let owner = call('bootstrap', { usuario: 'admin', nombre: 'Principal de prueba', password });
  assert.equal(owner.ok, true, owner.error);
  const admin = (action, args = {}) => call(action, { ...args, token: owner.token });
  const issue = (rol = 'OPERADOR') => {
    const invite = admin('accessInvitationCreate', { personId: member.id, documento: member.documento, rol });
    assert.equal(invite.ok, true, invite.error);
    assert.ok(invite.token);
    return invite;
  };
  const accept = (token, chosen = password) => call('accessInvitationAccept', { inviteToken: token, password: chosen });
  const pending = () => {
    const response = admin('accessInvitationsList');
    assert.equal(response.ok, true, response.error);
    return response.invitations;
  };
  const signInAgain = () => {
    owner = call('login', { usuario: 'admin', password });
    assert.equal(owner.ok, true, owner.error);
  };
  const account = usuario => {
    const user = admin('usersList').users.find(row => row.usuario === usuario);
    assert.ok(user?.creado, 'Se requiere el identificador de creación de la cuenta');
    return { usuario, creado: user.creado };
  };
  const manual = (usuario = 'operador.local', rol = 'OPERADOR') => {
    const result = admin('userCreate', { usuario, nombre: 'Cuenta manual de prueba', rol, password });
    assert.equal(result.ok, true, result.error);
    return account(usuario);
  };
  const passwordLink = target => {
    const result = admin('accessPasswordCreate', target);
    assert.equal(result.ok, true, result.error);
    assert.ok(result.id && result.token);
    assert.equal(Date.parse(result.expiresAt), now + day);
    return result;
  };
  const saved = () => JSON.parse(files.get('accounts').getBlob().getDataAsString());
  return { call, admin, issue, accept, pending, people, account, manual, passwordLink, saved, signInAgain, now: () => now, advance: millis => { now += millis; } };
}

test('la búsqueda por nombre y por documento devuelve solo el funcionario activo y los campos de identidad', () => {
  const { admin } = setup();
  for (const query of ['Camila', member.documento]) {
    const result = admin('accessPeopleSearch', { query });
    assert.equal(result.ok, true, result.error);
    assert.deepEqual(result.people, [{ id: member.id, documento: member.documento, nombre: member.nombre }]);
  }
});

test('consulta Personal actualizado por términos en orden libre, apellidos, tildes y documento con separadores', () => {
  const { admin, people, manual } = setup();
  manual('usuario-local');
  const search = query => admin('accessPeopleSearch', { query });
  assert.equal(search('usuario-local').matches, 0);
  assert.equal(search('ortiz').matches, 0);
  people.push({
    id: 'varios-nombres', documento: '00008901', primerNombre: 'María', segundoNombre: 'Elena',
    primerApellido: 'Ortiz', segundoApellido: 'Gómez', cargo: 'Dato privado',
  });
  for (const query of ['maria gomez', 'ORTIZ  maria', '00.008-901', '0000 8901']) {
    const result = search(query);
    assert.equal(result.ok, true, result.error);
    assert.equal(result.total, 2);
    assert.equal(result.matches, 1);
    assert.deepEqual(result.people, [{ id: 'varios-nombres', nombre: 'María Elena Ortiz Gómez', documento: '00008901' }]);
  }
});

test('prioriza el documento exacto aun cuando hay más de veinte coincidencias parciales', () => {
  const { people, admin } = setup();
  for (let n = 0; n < 23; n++) {
    people.unshift({ id: 'parcial-' + n, nombre: 'Prueba parcial', documento: member.documento + n });
  }
  const result = admin('accessPeopleSearch', { query: member.documento });
  assert.equal(result.total, 24);
  assert.equal(result.matches, 24);
  assert.equal(result.people.length, 20);
  assert.equal(result.people[0].id, member.id);
});

test('sin archivo configurado, usa la copia central legible más reciente y distingue un fallo de lectura de cero resultados', () => {
  const previous = { updated: 1, content: JSON.stringify({ personal: [] }) };
  const current = { updated: 2, content: JSON.stringify({ personal: [member] }) };
  const broken = { updated: 3, content: '{' };
  const { admin } = setup([previous, broken, current]);
  const result = admin('accessPeopleSearch', { query: member.documento });
  assert.equal(result.people[0].id, member.id);
  assert.equal(setup([broken]).admin('accessPeopleSearch', { query: member.documento }).ok, false);
  assert.equal(setup([]).admin('accessPeopleSearch', { query: member.documento }).ok, false);
});

test('solo la cuenta principal conserva la administración de las invitaciones', () => {
  const { admin, call } = setup();
  for (const rol of ['OPERADOR', 'ADMINISTRADOR']) {
    const usuario = rol.toLowerCase();
    const created = admin('userCreate', { usuario, nombre: 'Cuenta de prueba', rol, password });
    assert.equal(created.ok, true, created.error);
    const { token } = call('login', { usuario, password });
    assert.ok(token);
    assert.equal(call('accessPeopleSearch', { token, query: member.nombre }).ok, false);
    assert.equal(call('accessInvitationsList', { token }).ok, false);
    assert.equal(call('accessInvitationCreate', { token, personId: member.id, documento: member.documento, rol }).ok, false);
  }
});

for (const rol of ['OPERADOR', 'ADMINISTRADOR']) {
  test(`el enlace crea una sola cuenta con documento, contraseña nueva y rol ${rol}`, () => {
    const { admin, call, issue, accept, pending, now } = setup();
    const invite = issue(rol);
    assert.equal(Date.parse(invite.expiresAt), now() + day);
    const [request] = pending();
    assert.ok(request.id);
    assert.equal(request.documento, member.documento);
    assert.equal(request.nombre, member.nombre);
    assert.equal(request.rol, rol);
    assert.equal(request.expiresAt, invite.expiresAt);
    const accepted = accept(invite.token);
    assert.equal(accepted.ok, true, accepted.error);
    assert.equal(accepted.usuario, member.documento);
    assert.equal(accept(invite.token).ok, false);
    assert.deepEqual(pending(), []);
    const login = call('login', { usuario: member.documento, password });
    assert.equal(login.ok, true, login.error);
    assert.equal(login.usuario.rol, rol);
    assert.equal(login.usuario.protegido, false);
    const accounts = admin('usersList').users;
    assert.equal(accounts.length, 2);
    assert.equal(accounts.find(user => user.protegido).usuario, 'admin');
  });
}

test('un enlace vencido, reemplazado o revocado no crea una cuenta', () => {
  const { issue, advance, accept, pending, admin, signInAgain } = setup();
  const expired = issue();
  advance(day);
  assert.equal(accept(expired.token).ok, false);
  signInAgain();
  const first = issue();
  const replacement = issue('ADMINISTRADOR');
  assert.notEqual(first.token, replacement.token);
  assert.equal(accept(first.token).ok, false);
  const invites = pending();
  assert.equal(invites.length, 1);
  assert.equal(invites[0].rol, 'ADMINISTRADOR');
  assert.equal(admin('accessInvitationRevoke', { id: invites[0].id }).ok, true);
  assert.equal(accept(replacement.token).ok, false);
  assert.deepEqual(pending(), []);
  assert.equal(admin('usersList').users.length, 1);
});

test('al canjear se comprueba que el funcionario sigue activo en Personal', () => {
  const { issue, people, accept, admin } = setup();
  const invite = issue();
  people[0].active = false;
  assert.equal(accept(invite.token).ok, false);
  assert.equal(admin('usersList').users.length, 1);
});

test('se respeta la cuenta que ya usa ese documento, incluso si se creó después de emitir la invitación', () => {
  const { admin, issue, accept, call } = setup();
  const invite = issue('ADMINISTRADOR');
  const existingPassword = 'Clave anterior de prueba';
  const create = admin('userCreate', { usuario: member.documento, nombre: member.nombre, password: existingPassword, rol: 'OPERADOR' });
  assert.equal(create.ok, true, create.error);
  assert.equal(accept(invite.token).ok, false);
  assert.equal(admin('accessInvitationCreate', { personId: member.id, documento: member.documento, rol: 'ADMINISTRADOR' }).ok, false);
  const login = call('login', { usuario: member.documento, password: existingPassword });
  assert.equal(login.ok, true, login.error);
  assert.equal(login.usuario.rol, 'OPERADOR');
});

test('la cuenta principal queda protegida y ningún delegado puede emitir enlaces de contraseña ni eliminar usuarios', () => {
  const { admin, call, account, manual } = setup();
  const principal = account('admin');
  assert.equal(admin('userDelete', { ...principal, confirmed: true }).ok, false);
  assert.equal(admin('accessPasswordCreate', principal).ok, false);
  const target = manual();
  for (const rol of ['ADMINISTRADOR', 'OPERADOR']) {
    const { usuario } = manual(rol.toLowerCase(), rol);
    const { token } = call('login', { usuario, password });
    assert.ok(token);
    assert.equal(call('userDelete', { ...target, token, confirmed: true }).ok, false);
    assert.equal(call('accessPasswordCreate', { ...target, token }).ok, false);
  }
  assert.equal(admin('userDelete', target).ok, false);
  assert.equal(admin('userDelete', { ...target, confirmed: 'false' }).ok, false);
  assert.deepEqual(account(target.usuario), target);
});

test('una cuenta manual elige la clave en privado sin cambiar de usuario ni de rol', () => {
  const { admin, call, manual, passwordLink, pending, saved, accept } = setup();
  const target = manual('delegado.local', 'ADMINISTRADOR');
  const { usuario } = target;
  assert.equal(admin('userResetPassword', { usuario, password: 'Clave impuesta de prueba' }).ok, false);
  const oldSession = call('login', { usuario, password });
  assert.ok(oldSession.token);
  const link = passwordLink(target);
  assert.equal(call('login', { usuario, password }).ok, true);
  assert.equal(call('status', { token: oldSession.token }).authenticated, true);
  assert.equal(accept(link.token, 'corta').ok, false);
  assert.equal(pending()[0].id, link.id);
  assert.ok(!JSON.stringify(saved()).includes(link.token));
  assert.ok(!JSON.stringify(pending()).includes(link.token));
  const chosen = 'Nueva clave solo de prueba';
  const result = accept(link.token, chosen);
  assert.equal(result.ok, true, result.error);
  assert.equal(result.usuario, usuario);
  assert.equal(accept(link.token).ok, false);
  assert.equal(call('status', { token: oldSession.token }).authenticated, false);
  assert.equal(call('login', { usuario, password }).ok, false);
  assert.equal(call('login', { usuario, password: chosen }).usuario.rol, 'ADMINISTRADOR');
  assert.equal(admin('usersList').users.length, 2);
  assert.deepEqual(pending(), []);
  assert.ok(!JSON.stringify(saved()).includes(chosen));
});

test('reemplazar, revocar o vencer un enlace de contraseña mantiene los otros enlaces y la contraseña vigente', () => {
  const { manual, call, admin, issue, passwordLink, pending, accept, advance } = setup();
  const target = manual();
  const other = issue();
  const replaced = passwordLink(target);
  const current = passwordLink(target);
  assert.equal(accept(replaced.token).ok, false);
  assert.equal(pending().length, 2);
  assert.equal(admin('accessInvitationRevoke', { id: current.id }).ok, true);
  assert.equal(accept(current.token).ok, false);
  assert.equal(accept(other.token).ok, true);
  const expired = passwordLink(target);
  advance(day);
  assert.equal(accept(expired.token).ok, false);
  assert.equal(call('login', { usuario: target.usuario, password }).ok, true);
});

test('desactivar invalida sesiones y enlaces, incluso después de reactivar', () => {
  const { manual, admin, call, accept, passwordLink, pending } = setup();
  const target = manual();
  const { usuario } = target;
  const { token } = call('login', { usuario, password });
  assert.ok(token);
  const link = passwordLink(target);
  assert.equal(admin('userSetActive', { ...target, activo: false }).ok, true);
  assert.equal(admin('accessPasswordCreate', target).ok, false);
  assert.deepEqual(pending(), []);
  assert.equal(admin('userSetActive', { ...target, activo: true }).ok, true);
  assert.equal(call('status', { token }).authenticated, false);
  assert.equal(accept(link.token).ok, false);
  assert.equal(call('login', { usuario, password }).ok, true);
});

test('eliminar el acceso por documento conserva Personal, el historial y las demás cuentas y permite reinvitar', () => {
  const { account, admin, call, issue, accept, manual, people, saved, passwordLink, pending, advance } = setup();
  const directory = structuredClone(people);
  assert.equal(accept(issue().token).ok, true);
  const target = account(member.documento);
  const { usuario } = target;
  const { token } = call('login', { usuario, password });
  assert.ok(token);
  const record = { tipo: 'SELLOS', fecha: '2026-01-01', selloIndugel: 'ejemplo', motivo: 'Inventario' };
  assert.equal(call('create', { token, record, operationId: 'registro-ficticio' }).ok, true);
  const history = saved().records;
  assert.equal(history.SELLOS[0].registradoPor.usuario, usuario);
  const other = passwordLink(manual());
  const link = passwordLink(target);
  const remove = () => admin('userDelete', { ...target, confirmed: true });
  const result = remove();
  assert.equal(result.ok, true, result.error);
  assert.equal(admin('usersList').users.some(row => row.usuario === usuario), false);
  assert.equal(call('login', { usuario, password }).ok, false);
  assert.equal(call('status', { token }).authenticated, false);
  assert.deepEqual(pending().map(row => row.id), [other.id]);
  assert.deepEqual(people, directory);
  assert.deepEqual(saved().records, history);
  assert.equal(admin('accessPeopleSearch', { query: usuario }).people[0].id, member.id);
  advance(1000);
  assert.equal(accept(issue().token).ok, true);
  assert.notEqual(account(usuario).creado, target.creado);
  assert.equal(remove().ok, false);
  assert.equal(admin('accessPasswordCreate', target).ok, false);
  assert.equal(accept(link.token).ok, false);
  assert.equal(call('status', { token }).authenticated, false);
  assert.equal(call('login', { usuario, password }).ok, true);
  assert.equal(accept(other.token).ok, true);
});

test('eliminar una cuenta manual inactiva no revive una invitación anterior para su documento', () => {
  const { admin, manual, issue, accept, pending } = setup();
  const old = issue('ADMINISTRADOR');
  const target = manual(member.documento);
  assert.equal(admin('userSetActive', { ...target, activo: false }).ok, true);
  assert.equal(admin('userDelete', { ...target, confirmed: true }).ok, true);
  assert.deepEqual(pending(), []);
  assert.equal(accept(old.token).ok, false);
  assert.equal(admin('usersList').users.length, 1);
});

// Exercise the client against the in-memory doPost handler, including the actual
// serialization, device cache and session handling. No outgoing network requests.
function onlineClient(call) {
  const ts = require('typescript');
  const requests = [], storage = new Map(), modules = new Map();
  const origin = 'https://ejemplo.invalid', apiUrl = 'https://servicio.invalid/exec';
  const context = vm.createContext({
    URL, URLSearchParams, AbortSignal, TextEncoder, Uint8Array, crypto,
    navigator: { onLine: true },
    window: { location: { origin }, CONTROL_EXPLOSIVOS_CONFIG: { apiUrl } },
    localStorage: {
      getItem: key => storage.get(key) ?? null,
      setItem: (key, value) => storage.set(key, String(value)),
      removeItem: key => storage.delete(key),
    },
    fetch: async (url, options) => {
      assert.equal(url, apiUrl);
      assert.equal(options.method, 'POST');
      const body = JSON.parse(options.body.get('payload'));
      requests.push(body);
      const response = call(body.action, body);
      return { ok: true, json: async () => response };
    },
  });
  function load(name) {
    const file = path.join(__dirname, '..', 'lib', name.replace(/^(@\/lib\/|\.\/)/, '') + '.ts');
    if (modules.has(file)) return modules.get(file);
    const source = ts.transpileModule(fs.readFileSync(file, 'utf8'), {
      compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS },
    }).outputText;
    const exports = {};
    modules.set(file, exports);
    vm.runInContext('(function(exports, require) {' + source + '\n})', context)(exports, load);
    return exports;
  }
  return { client: load('backend'), requests, origin, storage };
}

test('cliente y servicio completan búsqueda, alta, contraseña privada y eliminación mediante el contrato publicado', async () => {
  const { call } = setup();
  const { client, requests, origin, storage } = onlineClient(call);
  const recipient = onlineClient(call).client;
  const owner = await client.login('admin', password);
  const { people, total, matches } = await client.searchAccessPeople('00.123.456');
  assert.equal(total, 1);
  assert.equal(matches, 1);
  const person = people[0];
  assert.equal(person.id, member.id);

  async function useCopiedLink(link, chosen) {
    const copied = new URL(client.buildAccessInvitationUrl(link.token));
    assert.equal(copied.origin, origin);
    assert.equal(copied.pathname, '/controles-varios-sk/activar-acceso/');
    assert.equal(copied.search, '');
    const token = new URLSearchParams(copied.hash.slice(1)).get('invite');
    assert.equal(token, link.token);
    assert.ok(!copied.href.includes(owner.token));
    // Even when opened in a browser that has a principal session, the public
    // activation must not send that session or replace it with a new one.
    assert.equal(await client.acceptAccessInvitation(token, chosen), person.documento);
    const sent = requests.at(-1);
    assert.equal(sent.action, 'accessInvitationAccept');
    assert.equal(sent.token, '');
    assert.ok(!JSON.stringify(sent).includes(owner.token));
    assert.equal(storage.get('control_explosivos_token'), owner.token);
    await assert.rejects(recipient.acceptAccessInvitation(token, chosen));
  }

  const newLink = await client.createAccessInvitation(person, 'OPERADOR');
  assert.equal((await client.listAccessInvitations())[0].id, newLink.id);
  const first = 'Primera clave privada de prueba', second = 'Segunda clave privada de prueba';
  await useCopiedLink(newLink, first);
  const previous = await recipient.login(person.documento, first);
  assert.equal(previous.usuario.rol, 'OPERADOR');
  const user = (await client.listUsers()).find(row => row.usuario === person.documento);
  assert.ok(user);
  const reset = await client.createPasswordInvitation(user);
  await useCopiedLink(reset, second);
  assert.equal(call('status', { token: previous.token }).authenticated, false);
  await assert.rejects(recipient.login(user.usuario, first));
  const renewed = await recipient.login(user.usuario, second);
  assert.equal(renewed.usuario.rol, 'OPERADOR');
  await client.deleteUserAccess(user);
  assert.equal(requests.at(-1).confirmed, true);
  assert.equal(call('status', { token: renewed.token }).authenticated, false);
  assert.equal((await client.listUsers()).length, 1);
  assert.equal((await client.searchAccessPeople(user.usuario)).people[0].id, person.id);
  await assert.rejects(recipient.login(user.usuario, second));
});
