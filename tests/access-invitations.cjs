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

function setup() {
  let now = Date.UTC(2026, 0, 1);
  const people = [
    { ...member },
    { ...member, id: 'fixture-inactive', documento: '00123457', active: false },
    { ...member, id: 'fixture-deleted', documento: '00123458', deleted: true },
  ];
  const properties = new Map([['SK_PERSONAL_FILE_ID', 'personnel']]);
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
  const accept = token => call('accessInvitationAccept', { inviteToken: token, password });
  const pending = () => {
    const response = admin('accessInvitationsList');
    assert.equal(response.ok, true, response.error);
    return response.invitations;
  };
  const signInAgain = () => {
    owner = call('login', { usuario: 'admin', password });
    assert.equal(owner.ok, true, owner.error);
  };
  return { call, admin, issue, accept, pending, people, signInAgain, now: () => now, advance: millis => { now += millis; } };
}

test('la búsqueda por nombre y por documento devuelve solo el funcionario activo y los campos de identidad', () => {
  const { admin } = setup();
  for (const query of ['Camila', member.documento]) {
    const result = admin('accessPeopleSearch', { query });
    assert.equal(result.ok, true, result.error);
    assert.deepEqual(result.people, [{ id: member.id, documento: member.documento, nombre: member.nombre }]);
  }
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
