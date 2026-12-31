const APP = Object.freeze({
  fileName: "control-explosivos-sk-central.json",
  property: "CONTROL_EXPLOSIVOS_FILE_ID",
  sessionHours: 12,
  locations: ["Polvorín superficie", "Polvorín interior de mina"]
});

function configurarSistema() {
  const db = load_();
  save_(db);
  Logger.log("Base privada creada: " + DriveApp.getFileById(PropertiesService.getScriptProperties().getProperty(APP.property)).getUrl());
}

function restablecerAdministradorManual() {
  const props=PropertiesService.getScriptProperties();const nueva=props.getProperty("ADMIN_RESET_PASSWORD");
  if(!nueva)throw new Error("Agrega primero la propiedad ADMIN_RESET_PASSWORD en Configuración del proyecto.");
  const validada=password_(nueva);const result=locked_(function(db){const account=db.users.find(function(u){return u.protegido===true;})||db.users.find(function(u){return u.rol==="ADMINISTRADOR";});if(!account)throw new Error("No existe una cuenta administradora.");const salt=token_();account.salt=salt;account.hash=hash_(salt+validada);account.activo=true;db.sessions=[];return {usuario:account.usuario,nombre:account.nombre};});
  props.deleteProperty("ADMIN_RESET_PASSWORD");Logger.log("Administrador restablecido. Usuario: "+result.usuario+" · Nombre: "+result.nombre);return result;
}

function doGet() { return json_({ ok: true, servicio: "CONTROL EXPLOSIVOS SK" }); }

function doPost(e) {
  try {
    const body = JSON.parse((e && e.parameter && e.parameter.payload) || "{}");
    const action = String(body.action || "");
    if (action === "status") return json_(status_(body.token));
    if (action === "bootstrap") return json_(bootstrap_(body));
    if (action === "login") return json_(login_(body));
    if (action === "accessInvitationAccept") return json_(accessInvitationAccept_(body));
    const user = requireSession_(body.token);
    if (action === "accessPeopleSearch") return json_(accessPeopleSearch_(body,user));
    if (action === "accessPasswordCreate") return json_(accessPasswordCreate_(body,user));
    if (action === "userDelete") return json_(userDelete_(body,user));
    if (action === "accessInvitationCreate") return json_(accessInvitationCreate_(body,user));
    if (action === "accessInvitationsList") return json_(accessInvitationsList_(user));
    if (action === "accessInvitationRevoke") return json_(accessInvitationRevoke_(body,user));
    if (action === "sealPeople") return json_(sealPeople_());
    if (action === "externalUpsert") return json_(externalUpsert_(body.person,user.usuario,body.operationId));
    if (action === "list") return json_({ ok: true, records: publicRecords_(load_()) });
    if (action === "sync") return json_(sync_(body.operations || [], user, body.syncProtocol));
    if (action === "create") return json_(create_(body.record || {}, user.usuario, body.operationId));
    if (action === "createBatch") return json_(createBatch_(body.batch || {}, user.usuario, body.operationId));
    if (action === "verifyBatch") return json_(verifyBatch_(body, user.usuario, body.operationId));
    if (action === "move") return json_(move_(body, user.usuario, body.operationId));
    if (action === "deleteRecord") return json_(deleteRecord_(body, user, body.operationId));
    if (action === "deleteRecordConfirmed") return json_(deleteRecordConfirmed_(body));
    if (action === "deletedRecordsList") return json_(deletedRecordsList_(user));
    if (action === "restoreRecord") return json_(restoreRecord_(body,user,body.operationId));
    if (action === "revertMovement") return json_(revertMovement_(body,user,body.operationId));
    if (action === "usersList") return json_(usersList_(user));
    if (action === "userCreate") return json_(userCreate_(body, user));
    if (action === "userResetPassword") return json_(userResetPassword_(body, user));
    if (action === "userSetActive") return json_(userSetActive_(body, user));
    throw new Error("Operación no reconocida.");
  } catch (error) { return json_({ ok: false, error: error.message || String(error) }); }
}

function emptyDb_() {
  return { version: 2, records: { INDUGEL: [], ANFO: [], "MECHA DE SEGURIDAD": [], DETONADORES: [], SELLOS: [] }, users: [], sessions: [], processedOperations: [], deletedRecords: [] };
}

function load_() {
  const props = PropertiesService.getScriptProperties();
  let id = props.getProperty(APP.property);
  if (!id) {
    const file = DriveApp.createFile(APP.fileName, JSON.stringify(emptyDb_()), MimeType.PLAIN_TEXT);
    id = file.getId(); props.setProperty(APP.property, id);
  }
  try {
    const db = JSON.parse(DriveApp.getFileById(id).getBlob().getDataAsString("UTF-8"));
    db.records = db.records || emptyDb_().records; db.users = db.users || []; db.sessions = db.sessions || []; db.processedOperations=db.processedOperations||[];db.deletedRecords=db.deletedRecords||[];db.externalPeople=db.externalPeople||[];
    if(db.users.length&&!db.users.some(u=>u.protegido===true))db.users[0].protegido=true;
    return db;
  } catch (_) { throw new Error("No se pudo leer la base privada. Verifica que el archivo no haya sido eliminado."); }
}

function save_(db) {
  const id = PropertiesService.getScriptProperties().getProperty(APP.property);
  if (!id) throw new Error("La base aún no ha sido configurada.");
  DriveApp.getFileById(id).setContent(JSON.stringify(db));
}

function status_(token) {
  const db = load_(); let current = null;
  try { current = sessionFromDb_(db, token); } catch (_) {}
  return { ok: true, apiVersion: 11, needsBootstrap: db.users.length === 0, authenticated: Boolean(current), usuario: current };
}

// One durable commit per batch, with a receipt for every operation (SK/Plaza model).
function sync_(operations,user,protocol) {
  if(protocol!=="explosivos-receipts-v1")return legacySync_(operations,user);
  if(!Array.isArray(operations))throw new Error("El lote de sincronización no es válido.");
  if(operations.length>500)throw new Error("El lote supera el máximo de 500 operaciones.");
  const ids=new Set();
  operations.forEach(function(operation){const id=required_(operation&&operation.id,"operación");if(ids.has(id))throw new Error("ID de operación repetido en el lote.");ids.add(id);});
  return locked_(function(db){
    const processed=[],rejected=[],blocked=new Set();
    operations.forEach(function(operation){
      const id=String(operation.id),data=operation.data||{},keys=syncKeys_(operation);
      // Already committed IDs are acknowledged before rechecking dependencies.
      if(operationDone_(db,id)){processed.push(id);return;}
      if(keys.some(function(key){return blocked.has(key);})){rejected.push({id:id,message:"Espera la confirmación de un cambio anterior de este registro."});keys.forEach(function(key){blocked.add(key);});return;}
      // Isolate validation failures; no partial mutation can leak into the shared batch.
      const draft=JSON.parse(JSON.stringify(db));
      try {
        const action=operation.action;
        if(action==="externalUpsert")externalUpsert_(data.person,user.usuario,id,draft);
        else if(action==="create")create_(data.record||{},user.usuario,id,draft);
        else if(action==="createBatch")createBatch_(data.batch||{},user.usuario,id,draft);
        else if(action==="verifyBatch")verifyBatch_(data,user.usuario,id,draft);
        else if(action==="move")move_(data,user.usuario,id,draft);
        else if(action==="restoreRecord")restoreRecord_(data,user,id,draft);
        else if(action==="revertMovement")revertMovement_(data,user,id,draft);
        else if(action==="deleteRecord")deleteRecord_(data,user,id,draft);
        else throw new Error("Operación pendiente no reconocida: "+action);
        Object.keys(draft).forEach(function(key){db[key]=draft[key];});processed.push(id);
      } catch(error) {
        rejected.push({id:id,message:String(error.message||error)});
        keys.forEach(function(key){blocked.add(key);});
      }
    });
    return {ok:true,apiVersion:9,syncProtocol:"explosivos-receipts-v1",processed:processed,rejected:rejected,records:publicRecords_(db)};
  });
}
function legacySync_(operations,user) {
  if(!Array.isArray(operations))throw new Error("El lote de sincronización no es válido.");
  if(operations.length>500)throw new Error("El lote supera el máximo de 500 operaciones.");
  const processed=[];
  operations.forEach(function(operation){
    const id=required_(operation&&operation.id,"operación");
    const action=required_(operation&&operation.action,"acción");
    const data=operation.data||{};
    if(action==="externalUpsert")externalUpsert_(data.person,user.usuario,id);
    else if(action==="create")create_(data.record||{},user.usuario,id);
    else if(action==="createBatch")createBatch_(data.batch||{},user.usuario,id);
    else if(action==="verifyBatch")verifyBatch_(data,user.usuario,id);
    else if(action==="move")move_(data,user.usuario,id);
    else if(action==="restoreRecord")restoreRecord_(data,user,id);
    else if(action==="revertMovement")revertMovement_(data,user,id);
    else if(action==="deleteRecord")deleteRecord_(data,user,id);
    else throw new Error("Operación pendiente no reconocida: "+action);
    processed.push(id);
  });
  return {ok:true,apiVersion:6,processed:processed,records:publicRecords_(load_())};
}


function syncKeys_(operation){
 const d=operation.data||{};
 if(d.record)return [d.record.tipo+":"+d.record.id];
 if(d.batch)return (d.batch.items||[]).map(function(r){return d.batch.tipo+":"+r.id;});
 if(Array.isArray(d.unidades))return d.unidades.map(function(r){return d.tipo+":"+r.id;});
 if(d.id!=null)return [d.tipo+":"+d.id];
 return d.person?["person:"+d.person.documento]:[];
}
// Direct legacy requests retain their own lock. Batch handlers share the outer lock.
function mutate_(db,fn){return db?fn(db):locked_(fn);}

function bootstrap_(body) {
  return locked_(function(db) {
    if (db.users.length) throw new Error("El administrador inicial ya fue creado.");
    const usuario = required_(body.usuario,"usuario").toLowerCase(); const nombre=required_(body.nombre,"nombre"); const password=password_(body.password); const salt=token_();
    db.users.push({ usuario:usuario,nombre:nombre,salt:salt,hash:hash_(salt+password),rol:"ADMINISTRADOR",activo:true,protegido:true,creado:iso_() });
    const result = newSession_(db,usuario); return result;
  });
}

function login_(body) {
  return locked_(function(db) {
    const usuario=required_(body.usuario,"usuario").toLowerCase(); const password=required_(body.password,"contraseña");
    const account=db.users.find(u=>u.usuario===usuario);
    if(!account||!account.activo||account.hash!==hash_(account.salt+password))throw new Error("Usuario o contraseña incorrectos.");
    return newSession_(db,usuario);
  });
}

function newSession_(db,usuario) {
  const account=db.users.find(u=>u.usuario===usuario); const token=token_()+token_(); const vence=new Date(Date.now()+APP.sessionHours*3600000).toISOString();
  db.sessions=db.sessions.filter(s=>new Date(s.vence).getTime()>Date.now()); db.sessions.push({tokenHash:hash_(token),usuario:usuario,vence:vence});
  return {ok:true,token:token,usuario:{usuario:usuario,nombre:account.nombre,rol:account.rol,protegido:account.protegido===true},vence:vence};
}

function requireSession_(token) { return sessionFromDb_(load_(),token); }
function sessionFromDb_(db,token) {
  if(!token)throw new Error("Debes iniciar sesión."); const key=hash_(String(token)); const session=db.sessions.find(s=>s.tokenHash===key&&new Date(s.vence).getTime()>Date.now());
  if(!session)throw new Error("La sesión venció. Inicia sesión nuevamente."); const account=db.users.find(u=>u.usuario===session.usuario&&u.activo);
  if(!account)throw new Error("El usuario no está activo."); return {usuario:account.usuario,nombre:account.nombre,rol:account.rol,protegido:account.protegido===true};
}

function create_(r,usuario,operationId,batchDb) {
  return mutate_(batchDb,function(db) {
    if(operationDone_(db,operationId))return {ok:true,repeated:true};
    const type=required_(r.tipo,"tipo"); if(!db.records[type])throw new Error("Tipo de registro no reconocido.");
    const base={id:r.id||Utilities.getUuid(),fechaRegistro:r.fechaRegistro||iso_(),usuario:usuario}; let item;
    if(type==="INDUGEL"||type==="ANFO") { const serial=number_(r.serial,"serial"); unique_(db.records[type],"serial",serial); const fabricacion=required_(r.fechaFabricacion,"fecha de fabricación"); const vencimiento=required_(r.fechaVencimiento,"fecha de vencimiento"); item=Object.assign(base,{serial:serial,fechaFabricacion:fabricacion,fechaVencimiento:vencimiento,verificado:true,fechaVerificacion:iso_(),verificadoPor:usuario,movimientos:[]},common_(r)); }
    else if(type==="DETONADORES") { const caja=required_(r.cajaNumero,"caja"); unique_(db.records[type],"cajaNumero",caja); item=Object.assign(base,{cajaNumero:caja,contenido:required_(r.contenido,"contenido"),loteProduccion:required_(r.loteProduccion,"lote"),fechaProduccion:required_(r.fechaProduccion,"fecha de producción"),fechaVencimiento:required_(r.fechaVencimiento,"fecha de vencimiento"),movimientos:[]},common_(r)); }
    else if(type==="MECHA DE SEGURIDAD") { const caja=required_(r.cajaNumero,"caja"); unique_(db.records[type],"cajaNumero",caja); const ranges={bobina1Inicial1:number_(r.bobina1Inicial1,"serial"),bobina1Final1:number_(r.bobina1Final1,"serial"),bobina1Inicial2:optionalNumber_(r.bobina1Inicial2),bobina1Final2:optionalNumber_(r.bobina1Final2),bobina2Inicial1:number_(r.bobina2Inicial1,"serial"),bobina2Final1:number_(r.bobina2Final1,"serial"),bobina2Inicial2:optionalNumber_(r.bobina2Inicial2),bobina2Final2:optionalNumber_(r.bobina2Final2)}; range_(ranges.bobina1Inicial1,ranges.bobina1Final1);rangeOptional_(ranges.bobina1Inicial2,ranges.bobina1Final2);range_(ranges.bobina2Inicial1,ranges.bobina2Final1);rangeOptional_(ranges.bobina2Inicial2,ranges.bobina2Final2); item=Object.assign(base,{cajaNumero:caja,cantidad:number_(r.cantidad,"cantidad"),contenido:required_(r.contenido,"contenido"),fechaFabricacion:required_(r.fechaFabricacion,"fecha de fabricación"),fechaVencimiento:required_(r.fechaVencimiento,"fecha de vencimiento"),movimientos:[]},common_(r),ranges); }
    else {
      const selloIndugel=String(r.selloIndugel||"").trim(),selloAnfo=String(r.selloAnfo||"").trim();
      if(!selloIndugel&&!selloAnfo)throw new Error("Ingresa el número del precinto.");
      const motivo=String(r.motivo||"").trim();
      // Admitir operaciones de la versión anterior que ya estaban pendientes.
      if(!motivo&&!(selloIndugel&&selloAnfo))throw new Error("Selecciona el motivo del cambio de precinto.");
      if(motivo&&["Inventario","Traslado de material","Inspección física"].indexOf(motivo)<0)throw new Error("Motivo de precinto no válido.");
      const account=db.users.find(function(u){return u.usuario===usuario;});
      item=Object.assign(base,{fecha:required_(r.fecha,"fecha"),selloIndugel:selloIndugel,selloAnfo:selloAnfo,motivo:motivo,registradoPor:{usuario:usuario,nombre:account&&account.nombre||usuario}});
      if(r.sealSchema===2){
        const funcionario=sealPerson_(r.funcionarioSeguridad),asistentes=(Array.isArray(r.asistentes)?r.asistentes:[]).map(sealPerson_);
        const docs=[funcionario.documento].concat(asistentes.map(function(p){return p.documento;}));
        if(new Set(docs).size!==docs.length)throw new Error("Una persona no puede figurar dos veces en el registro.");
        const fecha=required_(r.fechaNovedad,"fecha y hora de la novedad");
        if(!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:00-05:00$/.test(fecha)||!Number.isFinite(Date.parse(fecha)))throw new Error("Fecha y hora de novedad no válidas.");
        const local=new Date(Date.parse(fecha)-5*3600000).toISOString().slice(0,16);
        if(local!==fecha.slice(0,16)||r.fecha!==fecha.slice(0,10)||r.hora!==fecha.slice(11,16))throw new Error("Fecha y hora de novedad no válidas.");
        Object.assign(item,{sealSchema:2,fechaNovedad:fecha,hora:r.hora,funcionarioSeguridad:funcionario,asistentes:asistentes});
      }
    }
    ensureNotPermanentlyDeleted_(db,type,item.id);
    db.records[type].unshift(item); markOperation_(db,operationId); return {ok:true,id:item.id};
  });
}

function createBatch_(r,usuario,operationId,batchDb) {
  return mutate_(batchDb,function(db) {
    if(operationDone_(db,operationId))return {ok:true,repeated:true};
    const type=required_(r.tipo,"tipo"); if(type!=="INDUGEL"&&type!=="ANFO")throw new Error("El ingreso por rangos solo está disponible para INDUGEL y ANFO.");
    if(!Array.isArray(r.rangos)||!r.rangos.length)throw new Error("Debes agregar al menos un rango de seriales.");
    const fabricacion=required_(r.fechaFabricacion,"fecha de fabricación"); const vencimiento=required_(r.fechaVencimiento,"fecha de vencimiento"); const common=common_(r);
    const seriales=[]; const vistos={};
    r.rangos.forEach(function(rango,index){
      const desde=number_(rango.desde,"serial inicial del rango "+(index+1)); const hasta=number_(rango.hasta,"serial final del rango "+(index+1)); range_(desde,hasta);
      if(hasta-desde+1>5000)throw new Error("Un rango no puede contener más de 5.000 seriales.");
      for(let serial=desde;serial<=hasta;serial++){if(vistos[serial])throw new Error("El serial "+serial+" está repetido entre los rangos.");vistos[serial]=true;seriales.push(serial);}
    });
    const existentes={}; db.records[type].forEach(function(item){existentes[item.serial]=true;}); const repetido=seriales.find(function(serial){return existentes[serial];}); if(repetido!==undefined)throw new Error("El serial "+repetido+" ya existe y no se guardó ningún registro.");
    const fechaRegistro=iso_(); const lote=r.loteIngreso||Utilities.getUuid(); const bySerial={};(r.items||[]).forEach(function(x){bySerial[x.serial]=x;});const items=seriales.map(function(serial){const source=bySerial[serial]||{};return Object.assign({id:source.id||Utilities.getUuid(),fechaRegistro:source.fechaRegistro||fechaRegistro,usuario:usuario,serial:serial,fechaFabricacion:fabricacion,fechaVencimiento:vencimiento,verificado:source.verificado===true,movimientos:[],loteIngreso:lote},common);});
    items.forEach(function(item){ensureNotPermanentlyDeleted_(db,type,item.id);});
    db.records[type]=items.concat(db.records[type]); markOperation_(db,operationId); return {ok:true,cantidad:items.length,loteIngreso:lote};
  });
}

function verifyBatch_(body,usuario,operationId,batchDb) {
  return mutate_(batchDb,function(db) {
    if(operationDone_(db,operationId))return {ok:true,repeated:true};
    const type=required_(body.tipo,"tipo"); if(type!=="INDUGEL"&&type!=="ANFO")throw new Error("Tipo de material no válido para verificación.");
    if(!Array.isArray(body.unidades)||!body.unidades.length)throw new Error("Debes marcar al menos un serial como REVISADO / INGRESAR.");
    const cambios=body.unidades.map(function(unidad){const id=required_(unidad.id,"registro");const item=db.records[type].find(function(x){return x.id===id;});if(!item)throw new Error("No se encontró uno de los seriales seleccionados.");return {item:item,fabricacion:required_(unidad.fechaFabricacion,"fecha de fabricación"),vencimiento:required_(unidad.fechaVencimiento,"fecha de vencimiento")};});
    const fecha=iso_(); cambios.forEach(function(cambio){cambio.item.fechaFabricacion=cambio.fabricacion;cambio.item.fechaVencimiento=cambio.vencimiento;cambio.item.verificado=true;cambio.item.fechaVerificacion=fecha;cambio.item.verificadoPor=usuario;});
    markOperation_(db,operationId);return {ok:true,cantidad:cambios.length};
  });
}

function move_(body,usuario,operationId,batchDb) {
  return mutate_(batchDb,function(db) {
    if(operationDone_(db,operationId))return {ok:true,repeated:true};
    const tipo=required_(body.tipo,"tipo"); if(tipo==="SELLOS"||!db.records[tipo])throw new Error("Tipo de material no válido.");
    const item=db.records[tipo].find(x=>x.id===required_(body.id,"registro")); if(!item)throw new Error("Registro no encontrado."); if((tipo==="INDUGEL"||tipo==="ANFO")&&item.verificado===false)throw new Error("El serial debe verificarse antes de registrar movimientos.");
    const destino=required_(body.ubicacion,"ubicación"); if(APP.locations.indexOf(destino)<0)throw new Error("Ubicación no válida."); if(item.ubicacion===destino)throw new Error("El material ya se encuentra en esa ubicación.");
    const fecha=body.fechaMovimiento||iso_(); if(!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(fecha)||!isFinite(new Date(fecha).getTime()))throw new Error("La fecha y hora del movimiento no son válidas.");
    item.movimientos=item.movimientos||[]; item.movimientos.unshift({fecha:fecha,origen:item.ubicacion,destino:destino,usuario:usuario}); item.ubicacion=destino;
    markOperation_(db,operationId);return {ok:true};
  });
}

// Legacy/queued deletes stay disabled; only the online, password-confirmed route is allowed.
function deleteRecord_(body,user,operationId,batchDb) {
  requireAdmin_(user);
  throw new Error("La eliminación de seriales está deshabilitada. Usa Revertir / recuperar.");
}

// Compare exactly the record reviewed by the administrator, ignoring only the
// client-side material tag and object key order. Arrays retain their order.
function deletionSnapshot_(record) {
  function ordered(value) {
    if(Array.isArray(value))return value.map(ordered);
    if(value&&typeof value==="object")return Object.keys(value).sort().reduce(function(out,key){out[key]=ordered(value[key]);return out;},{});
    return value;
  }
  const copy=Object.assign({},record);delete copy.tipo;
  return JSON.stringify(ordered(copy));
}
function ensureNotPermanentlyDeleted_(db,tipo,id) {
  if((db.confirmedDeletions||[]).some(function(row){return row.tipo===tipo&&row.id===String(id);}))throw new Error("Este registro fue eliminado definitivamente. Sincroniza y revisa el pendiente.");
}
function deleteRecordConfirmed_(body) {
  return locked_(function(db){
    // Recheck the live session/role/password inside the same lock as the delete.
    const user=sessionFromDb_(db,body.token);requireAdmin_(user);
    const account=db.users.find(function(row){return row.usuario===user.usuario&&row.activo;});
    const password=required_(body.password,"contraseña de acceso");
    if(!account||account.hash!==hash_(account.salt+password))throw new Error("Contraseña incorrecta. No se eliminó el registro.");
    if(body.confirmed!==true)throw new Error("Debes aceptar primero la advertencia de eliminación.");
    const tipo=required_(body.tipo,"tipo"),id=required_(body.id,"registro"),operationId=required_(body.operationId,"operación");
    if(["INDUGEL","ANFO","MECHA DE SEGURIDAD","DETONADORES"].indexOf(tipo)<0)throw new Error("Tipo de material no válido.");
    const receipts=db.confirmedDeletions||[];
    const previous=receipts.find(function(row){return row.operationId===operationId;});
    if(previous){
      if(previous.tipo!==tipo||previous.id!==id||previous.usuario!==user.usuario)throw new Error("La confirmación corresponde a otra eliminación.");
      return {ok:true,repeated:true,deleted:{tipo:tipo,id:id,operationId:operationId},records:publicRecords_(db)};
    }
    if(operationDone_(db,operationId))throw new Error("El identificador de operación ya fue utilizado.");
    const rows=db.records[tipo],index=rows.findIndex(function(row){return String(row.id)===id;});
    if(index<0)throw new Error("El registro ya no existe. Sincroniza para actualizar el inventario.");
    if(!body.expectedRecord||deletionSnapshot_(body.expectedRecord)!==deletionSnapshot_(rows[index]))throw new Error("El registro cambió. Sincroniza y revisa sus datos antes de eliminarlo.");
    rows.splice(index,1);
    // Remove any archived copy of this exact ID, not other items with the same serial.
    db.deletedRecords=(db.deletedRecords||[]).filter(function(row){return !(row.tipo===tipo&&String(row.registro&&row.registro.id)===id);});
    // Minimal receipt only: no serial, movement history or password is retained.
    receipts.push({operationId:operationId,tipo:tipo,id:id,usuario:user.usuario,fecha:iso_()});db.confirmedDeletions=receipts;
    markOperation_(db,operationId);
    return {ok:true,deleted:{tipo:tipo,id:id,operationId:operationId},records:publicRecords_(db)};
  });
}

function deletedRecordsList_(user) {
  requireAdmin_(user);
  return {ok:true,deletedRecords:(load_().deletedRecords||[]).filter(function(row){return !row.restaurado;})};
}
function correctionItem_(db,body) {
  const tipo=required_(body.tipo,"tipo"),id=required_(body.id,"registro");
  if(tipo==="SELLOS"||!Object.prototype.hasOwnProperty.call(db.records,tipo))throw new Error("Tipo de material no válido.");
  return {tipo:tipo,id:id,motivo:required_(body.reason,"motivo de la corrección")};
}
function restoreRecord_(body,user,operationId,batchDb) {
  requireAdmin_(user);
  return mutate_(batchDb,function(db){
    if(operationDone_(db,operationId))return {ok:true,repeated:true};
    const target=correctionItem_(db,body),deletedAt=required_(body.deletedAt,"fecha de eliminación");
    const archived=(db.deletedRecords||[]).find(function(row){return row.tipo===target.tipo&&String(row.registro&&row.registro.id)===target.id&&row.fechaEliminacion===deletedAt;});
    if(!archived)throw new Error("No se encontró una copia archivada de este registro.");
    if(archived.restaurado)throw new Error("Este registro ya fue recuperado. Actualiza la consulta.");
    const rows=db.records[target.tipo],item=JSON.parse(JSON.stringify(archived.registro));
    if(rows.some(function(row){return String(row.id)===target.id;}))throw new Error("El registro ya existe en el inventario.");
    const key=target.tipo==="ANFO"||target.tipo==="INDUGEL"?"serial":"cajaNumero";
    required_(item[key],"serial o caja archivado");unique_(rows,key,item[key]);
    const audit={fecha:iso_(),usuario:user.usuario,motivo:target.motivo,operationId:operationId||""};
    item.restauraciones=item.restauraciones||[];item.restauraciones.push(audit);
    rows.unshift(item);archived.restaurado=audit;
    markOperation_(db,operationId);return {ok:true,id:target.id};
  });
}
function revertMovement_(body,user,operationId,batchDb) {
  requireAdmin_(user);
  return mutate_(batchDb,function(db){
    if(operationDone_(db,operationId))return {ok:true,repeated:true};
    const target=correctionItem_(db,body),expected=body.movement||{};
    const item=db.records[target.tipo].find(function(row){return String(row.id)===target.id;});
    if(!item)throw new Error("Registro no encontrado.");
    const history=Array.isArray(item.movimientos)?item.movimientos:[];
    const index=history.findIndex(function(row){return row&&row.revertido!==true;});
    const movement=history[index];
    if(!movement||index!==expected.index||history.length!==expected.historyLength||movement.fecha!==expected.fecha||movement.origen!==expected.origen||movement.destino!==expected.destino||item.ubicacion!==movement.destino)throw new Error("El traslado cambió o ya fue revertido. Sincroniza y selecciona de nuevo.");
    if(APP.locations.indexOf(movement.origen)<0||APP.locations.indexOf(movement.destino)<0||movement.origen===movement.destino)throw new Error("El traslado no tiene un origen y un destino válidos para revertir.");
    movement.revertido=true;movement.reversion={fecha:iso_(),usuario:user.usuario,motivo:target.motivo,operationId:operationId||""};
    item.ubicacion=movement.origen;
    markOperation_(db,operationId);return {ok:true,id:target.id};
  });
}

function publicRecords_(db){return {INDUGEL:db.records.INDUGEL,ANFO:db.records.ANFO,"MECHA DE SEGURIDAD":db.records["MECHA DE SEGURIDAD"],DETONADORES:db.records.DETONADORES,SELLOS:db.records.SELLOS};}
function operationDone_(db,id){return Boolean(id)&&db.processedOperations.indexOf(String(id))>=0;}
function markOperation_(db,id){if(!id)return;db.processedOperations.push(String(id));if(db.processedOperations.length>20000)db.processedOperations=db.processedOperations.slice(-10000);}
function requireAdmin_(u){if(!u||u.rol!=="ADMINISTRADOR")throw new Error("Esta operación requiere rol administrador.");}
function requirePrincipal_(u){requireAdmin_(u);if(u.protegido!==true)throw new Error("Solo la cuenta principal puede administrar accesos.");}
function usersList_(actor){
  requirePrincipal_(actor);
  const users=load_().users.map(u=>({
    usuario:u.usuario,nombre:u.nombre,rol:u.rol,activo:u.activo,protegido:u.protegido===true,
    creado:u.creado||"",personId:u.personId,documento:u.documento
  }));
  return {ok:true,users:users};
}
function accessRole_(value){
  const role=String(value||"").toUpperCase();
  if(role!=="OPERADOR"&&role!=="ADMINISTRADOR")throw new Error("Rol no válido.");
  return role;
}
function addLocalAccessUser_(db,usuario,nombre,password,rol,person){
  if(db.users.some(user=>user.usuario===usuario))throw new Error("Ese usuario ya existe.");
  const salt=token_();
  const user={usuario:usuario,nombre:required_(nombre,"nombre"),salt:salt,hash:hash_(salt+password_(password)),rol:accessRole_(rol),activo:true,protegido:false,creado:iso_()};
  if(person){user.personId=person.id;user.documento=person.documento;}
  db.users.push(user);
}
function userCreate_(b,a){
  requirePrincipal_(a);
  return locked_(db=>{
    requirePrincipal_(sessionFromDb_(db,b.token));
    addLocalAccessUser_(db,required_(b.usuario,"usuario").toLowerCase(),b.nombre,b.password,b.rol||"OPERADOR");
    db.accessInvitations=pendingAccessInvitations_(db);
    return {ok:true};
  });
}
function userResetPassword_(body,actor){
  requirePrincipal_(actor);
  return locked_(db=>{
    const principal=sessionFromDb_(db,body.token);
    requirePrincipal_(principal);
    if(required_(body.usuario,"usuario").toLowerCase()!==principal.usuario){
      throw new Error("Genera un enlace para que el funcionario elija su contraseña en privado.");
    }
    const user=db.users.find(u=>u.usuario===principal.usuario);
    user.salt=token_();
    user.hash=hash_(user.salt+password_(body.password));
    const current=hash_(body.token);
    db.sessions=db.sessions.filter(s=>s.usuario!==user.usuario||s.tokenHash===current);
    return {ok:true};
  });
}
// Do not act on a replacement account when a previous list is still open.
function managedAccount_(db,body){
  const actor=sessionFromDb_(db,body.token);
  requirePrincipal_(actor);
  const login=required_(body.usuario,"usuario").toLowerCase();
  const user=db.users.find(u=>u.usuario===login);
  if(!user||body.creado!==(user.creado||""))throw new Error("El acceso cambió. Actualiza la lista y vuelve a seleccionarlo.");
  if(user.protegido||login===actor.usuario)throw new Error("La cuenta principal está protegida.");
  return user;
}
function cancelAccountAccess_(db,user){
  db.sessions=db.sessions.filter(s=>s.usuario!==user.usuario);
  // Filter before removing the user so a superseded sign-up link can never revive.
  db.accessInvitations=pendingAccessInvitations_(db).filter(row=>row.kind!=="reset"||row.usuario!==user.usuario);
}
function userDelete_(body,actor){
  requirePrincipal_(actor);
  if(body.confirmed!==true)throw new Error("Confirma que deseas eliminar el acceso a Explosivos.");
  return locked_(db=>{
    const user=managedAccount_(db,body);
    cancelAccountAccess_(db,user);
    db.users=db.users.filter(u=>u!==user);
    return {ok:true,deleted:user.usuario};
  });
}
function userSetActive_(body,actor){
  requirePrincipal_(actor);
  if(typeof body.activo!=="boolean")throw new Error("Estado de acceso inválido.");
  return locked_(db=>{
    // Clients predating API 11 do not include the creation timestamp for this operation.
    if(body.creado===undefined){
      const old=db.users.find(u=>u.usuario===body.usuario);
      body.creado=old&&old.creado||"";
    }
    const user=managedAccount_(db,body);
    if(!body.activo)cancelAccountAccess_(db,user);
    user.activo=body.activo;
    return {ok:true};
  });
}

function accessSearchText_(value){
  return String(value||"").normalize("NFD").replace(/[\u0300-\u036f]/g,"").toLowerCase().trim().replace(/\s+/g," ");
}
function accessDocument_(value){
  return String(value||"").normalize("NFKC").replace(/[.\s-]/g,"").toUpperCase();
}
function activeAccessPeople_(){
  return readCentralPersonal_()
    .filter(p=>p&&!p.deleted&&p.active!==false&&p.activo!==false&&p.id)
    .map(p=>({id:String(p.id),documento:String(p.documento||p.document||"").trim(),nombre:centralPersonName_(p)}))
    .filter(p=>accessDocument_(p.documento)&&p.nombre);
}
function searchDirectory_(directory,value){
  const query=accessSearchText_(value).slice(0,100),document=accessDocument_(query);
  const terms=query.split(" ");
  const found=document.length<2?[]:directory.filter(p=>{
    const name=accessSearchText_(p.nombre),doc=accessDocument_(p.documento);
    return doc.includes(document)||terms.every(term=>name.includes(term));
  });
  // Exact matches must not be hidden past the first page.
  const rank=p=>accessDocument_(p.documento)===document?0:accessSearchText_(p.nombre)===query?1:2;
  found.sort((a,b)=>rank(a)-rank(b)||a.nombre.localeCompare(b.nombre,"es"));
  return {ok:true,total:directory.length,matches:found.length,people:found.slice(0,20)};
}
function accessPeopleSearch_(body,actor){
  requirePrincipal_(actor);
  return searchDirectory_(activeAccessPeople_(),body.query);
}
// Editor-only health check. No session, identity, invitation or inventory data is logged or written.
function verificarDirectorioSKWeb(){
  const directory=activeAccessPeople_();
  const sample=directory.find(p=>accessDocument_(p.documento).length>=2&&p.nombre.length>2);
  if(!sample)throw new Error("Personal de SK Web no devolvió funcionarios activos con documento.");
  const docs=searchDirectory_(directory,sample.documento);
  const names=searchDirectory_(directory,sample.nombre);
  if(!docs.people.some(p=>p.id===sample.id)||!names.people.some(p=>p.id===sample.id)){
    throw new Error("No se pudo verificar la búsqueda de Personal por nombre y documento.");
  }
  Logger.log("Personal de SK Web: "+directory.length+" fichas activas. Búsquedas por nombre y documento correctas.");
}
function accessPerson_(id,documento){
  const doc=accessDocument_(documento);
  const matches=activeAccessPeople_().filter(p=>p.id===id||accessDocument_(p.documento)===doc);
  if(matches.length!==1||matches[0].id!==id||accessDocument_(matches[0].documento)!==doc){
    throw new Error("Verifica el documento y que el funcionario siga activo en Personal de SK Web.");
  }
  return matches[0];
}
function personHasAccessAccount_(db,personId,documento){
  const doc=accessDocument_(documento);
  return db.users.some(u=>u.personId===personId||accessDocument_(u.usuario)===doc||accessDocument_(u.documento)===doc);
}
function pendingAccessInvitations_(db){
  return (db.accessInvitations||[]).filter(row=>{
    if(!(Date.parse(row.expiresAt)>Date.now()))return false;
    if(row.kind==="reset")return db.users.some(u=>u.usuario===row.usuario&&u.activo&&!u.protegido&&(u.creado||"")===row.creado);
    // Links issued by API 10 have no kind field and only allow registration.
    return (!row.kind||row.kind==="new")&&!personHasAccessAccount_(db,row.personId,row.documento);
  });
}
function issueAccessLink_(db,pending,details){
  const token=token_()+token_(),id=token_(),expiresAt=new Date(Date.now()+24*3600000).toISOString();
  db.accessInvitations=pending.concat([Object.assign({id:id,tokenHash:hash_(token),expiresAt:expiresAt},details)]);
  return {ok:true,id:id,token:token,expiresAt:expiresAt};
}
function accessInvitationCreate_(body,actor){
  requirePrincipal_(actor);
  const id=required_(body.personId,"funcionario"),documento=required_(body.documento,"documento"),rol=accessRole_(body.rol);
  return locked_(db=>{
    requirePrincipal_(sessionFromDb_(db,body.token));
    const person=accessPerson_(id,documento);
    if(personHasAccessAccount_(db,id,documento))throw new Error("El funcionario ya tiene acceso. Genera su enlace de contraseña en la lista de usuarios.");
    const pending=pendingAccessInvitations_(db).filter(row=>row.kind==="reset"||(row.personId!==id&&accessDocument_(row.documento)!==accessDocument_(documento)));
    return issueAccessLink_(db,pending,{kind:"new",personId:id,documento:person.documento,nombre:person.nombre,rol:rol});
  });
}
function accessPasswordCreate_(body,actor){
  requirePrincipal_(actor);
  return locked_(db=>{
    const user=managedAccount_(db,body);
    if(!user.activo)throw new Error("Activa el acceso antes de generar un enlace.");
    if(user.personId)accessPerson_(user.personId,user.documento);
    const pending=pendingAccessInvitations_(db).filter(row=>row.kind!=="reset"||row.usuario!==user.usuario);
    return issueAccessLink_(db,pending,{kind:"reset",usuario:user.usuario,creado:user.creado||"",documento:user.documento||user.usuario,nombre:user.nombre,rol:user.rol});
  });
}
function accessInvitationsList_(actor){
  requirePrincipal_(actor);
  const invitations=pendingAccessInvitations_(load_()).map(row=>({
    id:row.id,kind:row.kind||"new",usuario:row.usuario,documento:row.documento,nombre:row.nombre,rol:row.rol,expiresAt:row.expiresAt
  }));
  return {ok:true,invitations:invitations};
}
function accessInvitationRevoke_(body,actor){
  requirePrincipal_(actor);
  const id=required_(body.id,"invitación");
  return locked_(db=>{
    requirePrincipal_(sessionFromDb_(db,body.token));
    const pending=pendingAccessInvitations_(db);
    if(!pending.some(row=>row.id===id))throw new Error("La invitación ya no está pendiente. Actualiza la lista.");
    db.accessInvitations=pending.filter(row=>row.id!==id);
    return {ok:true};
  });
}
function accessInvitationAccept_(body){
  const token=String(body.inviteToken||"");
  const unavailable="El enlace no es válido, venció o ya fue utilizado.";
  if(!/^[a-f0-9]{64}$/i.test(token))throw new Error(unavailable);
  const tokenHash=hash_(token);
  return locked_(db=>{
    const pending=pendingAccessInvitations_(db);
    const invitation=pending.find(row=>row.tokenHash===tokenHash);
    if(!invitation)throw new Error(unavailable);
    const password=password_(body.password);
    if(password!==body.password)throw new Error("Evita espacios al principio o al final de la contraseña.");
    if(invitation.kind==="reset"){
      const user=db.users.find(u=>u.usuario===invitation.usuario);
      if(user.personId)accessPerson_(user.personId,user.documento);
      cancelAccountAccess_(db,user);
      user.salt=token_();
      user.hash=hash_(user.salt+password);
      return {ok:true,usuario:user.usuario};
    }
    const person=accessPerson_(invitation.personId,invitation.documento);
    const usuario=accessDocument_(person.documento).toLowerCase();
    addLocalAccessUser_(db,usuario,person.nombre,password,invitation.rol,person);
    db.accessInvitations=pendingAccessInvitations_(db);
    return {ok:true,usuario:usuario};
  });
}

function locked_(fn){const lock=LockService.getScriptLock();lock.waitLock(30000);try{const db=load_();const result=fn(db);save_(db);return result;}finally{lock.releaseLock();}}
function common_(r){const ubicacion=required_(r.ubicacion,"ubicación");if(APP.locations.indexOf(ubicacion)<0)throw new Error("Ubicación no válida.");return {fechaIngreso:required_(r.fechaIngreso,"fecha de ingreso"),ubicacion:ubicacion};}
function required_(v,l){const x=String(v==null?"":v).trim();if(!x)throw new Error("El campo "+l+" es obligatorio.");return x;}
function number_(v,l){const x=Number(v);if(!Number.isFinite(x))throw new Error("El campo "+l+" debe ser numérico.");return x;}
function optionalNumber_(v){return v===""||v==null?null:Number(v);}
function password_(v){const p=required_(v,"contraseña");if(p.length<8)throw new Error("La contraseña debe tener al menos 8 caracteres.");return p;}
function range_(a,b){if(b<a)throw new Error("Un serial final no puede ser menor que el inicial.");}
function rangeOptional_(a,b){if(a===null&&b===null)return;if(a===null||b===null)throw new Error("El intervalo opcional debe tener serial inicial y final.");range_(a,b);}
function unique_(list,key,value){if(list.some(x=>String(x[key])===String(value)))throw new Error("Ya existe un registro con ese serial o número de caja.");}
function token_(){return Utilities.getUuid().replace(/-/g,"");}
function hash_(text){return Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256,text,Utilities.Charset.UTF_8).map(b=>(b+256)%256).map(b=>("0"+b.toString(16)).slice(-2)).join("");}
function iso_(){return new Date().toISOString();}
function json_(v){return ContentService.createTextOutput(JSON.stringify(v)).setMimeType(ContentService.MimeType.JSON);}

// La base de Personal pertenece a SK Web. Este proyecto solo la lee.
function readCentralPersonal_(){
  const explicit=PropertiesService.getScriptProperties().getProperty("SK_PERSONAL_FILE_ID");
  const candidates=[];
  if(explicit){
    try{candidates.push(DriveApp.getFileById(explicit));}
    catch(_){throw new Error("No se puede consultar Personal. Revisa SK_PERSONAL_FILE_ID y el permiso de lectura en Drive.");}
  }else{
    // Match SK Web's central-file selection. Never use a local or external roster as a substitute.
    const files=DriveApp.getFilesByName("sk-web-central.json");
    while(files.hasNext())candidates.push(files.next());
    candidates.sort((a,b)=>b.getLastUpdated().getTime()-a.getLastUpdated().getTime());
  }
  if(!candidates.length)throw new Error("No se encontró la base central de SK Web. Revisa el permiso de lectura de Personal en Drive.");
  for(const file of candidates){
    let data;
    try{data=JSON.parse(file.getBlob().getDataAsString("UTF-8"));}
    catch(_){continue;}
    if(!data||typeof data!=="object"||Array.isArray(data))continue;
    if(!Array.isArray(data.personal))throw new Error("La base central de SK Web no contiene Personal.");
    return data.personal;
  }
  throw new Error("No se pudo leer la base central de SK Web. Comprueba el archivo y los permisos de Personal.");
}
function centralPersonName_(person){
  return String(person.nombre||[person.primerNombre,person.segundoNombre,person.primerApellido,person.segundoApellido].filter(Boolean).join(" ")).trim();
}
function centralSealPeople_(){
  return readCentralPersonal_().filter(function(p){return p&&!p.deleted;}).map(function(p){return {documento:String(p.documento||"").trim(),nombre:centralPersonName_(p),cargo:String(p.cargo||"No informado"),empresa:String(p.empresa||""),area:String(p.area||""),origen:"SK Admin"};}).filter(function(p){return p.documento&&p.nombre;});
}
function sealPerson_(p){p=p||{};return {documento:required_(p.documento,"documento del participante"),nombre:required_(p.nombre,"nombre del participante"),cargo:required_(p.cargo,"cargo del participante"),empresa:required_(p.empresa,"empresa del participante"),area:String(p.area||""),origen:p.origen==="SK Admin"?"SK Admin":"Externo"};}
function sealPeople_(){let internal=[],warning="";try{internal=centralSealPeople_();}catch(error){warning=String(error.message||error);}return {ok:true,internal:internal,external:load_().externalPeople||[],warning:warning};}
function externalUpsert_(p,usuario,operationId,batchDb){
 const person=sealPerson_(p);person.origen="Externo";
 let internal=[];try{internal=centralSealPeople_();}catch(_){}
 if(internal.some(function(row){return row.documento===person.documento;}))throw new Error("El documento ya pertenece a Personal de SK Admin.");
 return mutate_(batchDb,function(db){if(operationDone_(db,operationId))return {ok:true,repeated:true};db.externalPeople=db.externalPeople||[];const existing=db.externalPeople.find(function(row){return row.documento===person.documento;});const now=iso_();if(existing)Object.assign(existing,person,{updatedAt:now,updatedBy:usuario});else db.externalPeople.push(Object.assign({},person,{createdAt:now,createdBy:usuario}));markOperation_(db,operationId);return {ok:true,person:person};});
}
