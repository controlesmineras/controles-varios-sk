import {createDeviceAccess} from "@/lib/device-access";
const deviceAccess=createDeviceAccess("explosivos");
import {sealPerson,type SealPerson} from "@/lib/seal-people";
import {enqueue,getCachedRecords,getOperations,acceptSnapshot,getLocal,setLocal,enqueueCorrection,cancelPendingDeletions,resolveInternalPersonPending} from "@/lib/offline-store";
import {operationKeys,operationLabel,validateInventory} from "@/lib/sync-state";
import type {DeletedRecord,MovementToReverse} from "@/lib/inventory-corrections";
import type {OfflineOperation,RejectedCorrection} from "@/lib/offline-store";
declare global{interface Window{CONTROL_EXPLOSIVOS_CONFIG?:{apiUrl?:string};}}
const apiUrl=()=>window.CONTROL_EXPLOSIVOS_CONFIG?.apiUrl?.trim()||"";type ApiResult=Record<string,any>;
export function backendConfigured(){return Boolean(apiUrl());}
class ApiRejection extends Error {}
class ConnectionError extends Error {}
export function isTransientSyncError(error: unknown) { return error instanceof ConnectionError; }
async function request(action:string,data:Record<string,unknown>={},expectedToken?:string):Promise<ApiResult>{
 const url=apiUrl();if(!url)throw new Error("La aplicación aún no está conectada al servidor de la empresa.");
 const token=action==="accessInvitationAccept"?"":localStorage.getItem("control_explosivos_token")||"";
 if(expectedToken!==undefined&&token!==expectedToken)throw new Error("La sesión cambió. Vuelve a sincronizar con tu sesión actual.");
 let response:Response;
 try{response=await fetch(url,{method:"POST",body:new URLSearchParams({payload:JSON.stringify({action,token,...data})}),signal:AbortSignal.timeout(45000)});}
 catch(error){throw new ConnectionError(error instanceof Error&&/Timeout|Abort/.test(error.name)?"El servidor tardó demasiado en responder. Los pendientes se conservan; vuelve a sincronizar.":"No se pudo conectar con el servidor. Los pendientes se conservan; verifica tu conexión.");}
 if(response.ok===false){
  const message=`El servidor respondió con error ${response.status}. Los pendientes se conservan.`;
  if([408,425,429].includes(response.status)||response.status>=500)throw new ConnectionError(message);
  throw new Error(message);
 }
 let result:ApiResult;try{result=await response.json();}catch{throw new Error("El servidor devolvió una respuesta inválida. Los pendientes se conservan.");}
 if(!result||result.ok!==true)throw new ApiRejection(result?.error||"No se pudo completar la operación.");
 if(expectedToken!==undefined&&localStorage.getItem("control_explosivos_token")!==expectedToken)throw new Error("La sesión cambió durante la sincronización. Los pendientes se conservan.");
 return result;
}
function useSession(result:ApiResult){localStorage.setItem("control_explosivos_token",result.token);localStorage.setItem("control_explosivos_user",JSON.stringify(result.usuario));return result;}
async function refreshAccess(token:string){try{const result=await request("status");if(localStorage.getItem("control_explosivos_token")!==token)return;if(result.authenticated&&result.usuario){const serialized=JSON.stringify(result.usuario),changed=localStorage.getItem("control_explosivos_user")!==serialized;localStorage.setItem("control_explosivos_user",serialized);deviceAccess.refresh(token,{token,usuario:result.usuario});if(changed)window.dispatchEvent(new Event("explosivos-access-updated"));}else if(result.authenticated===false){deviceAccess.revokeToken(token);logout();window.dispatchEvent(new Event("explosivos-access-updated"));}}catch{}}
export async function getStatus(){
 const token=localStorage.getItem("control_explosivos_token")||"";
 let user:ApiResult|null=null;
 try{user=JSON.parse(localStorage.getItem("control_explosivos_user")||"null");}catch{}
 if(token&&user?.usuario){
  if(navigator.onLine)void refreshAccess(token);
  return {ok:true,needsBootstrap:false,authenticated:true,usuario:user,offline:!navigator.onLine,local:true};
 }
 const localStatus={ok:true,needsBootstrap:false,authenticated:false,usuario:null,offline:true,local:true};
 // The sign-in form must also open offline after an explicit logout.
 if(!navigator.onLine)return localStatus;
 try{return await request("status");}catch{return localStatus;}
}
export async function login(usuario:string,password:string){
 const cached=await deviceAccess.verify(usuario,password);
 if(navigator.onLine){
  try{const result=await request("login",{usuario,password});useSession(result);await deviceAccess.remember(usuario,password,{token:result.token,usuario:result.usuario});return result;}
  catch(error){if(error instanceof ApiRejection){if(/contraseña|desactiv|no autorizado|no tiene acceso|credenciales|usuario.*incorrect/i.test(error.message)){deviceAccess.remove(usuario);logout();}throw error;}if(!cached)throw error;}
 }
 if(cached){useSession(cached);return {...cached,ok:true,local:true};}
 throw new Error("Usuario o contraseña no reconocidos en este dispositivo. El primer acceso requiere conexión.");
}
export async function createInitialAdmin(usuario:string,nombre:string,password:string){const result=await request("bootstrap",{usuario,nombre,password});localStorage.setItem("control_explosivos_token",result.token);localStorage.setItem("control_explosivos_user",JSON.stringify(result.usuario));await deviceAccess.remember(usuario,password,{token:result.token,usuario:result.usuario});return result;}
export function logout(){localStorage.removeItem("control_explosivos_token");localStorage.removeItem("control_explosivos_user");}
export type SyncIssue={id:string;label:string;message:string;resolution?:"useInternalPerson"};
function issueFor(operation:OfflineOperation,message:string):SyncIssue{
 const existingPerson=operation.action==="externalUpsert"&&/documento ya pertenece a Personal de SK Admin/i.test(message);
 const duplicateEntry=["create","createBatch"].includes(operation.action)&&/Ya existe un registro con ese serial o número de caja/i.test(message);
 if(duplicateEntry)message+=" El ingreso pendiente se conserva para revisión. Los seriales o cajas que ya existen no se suman de nuevo al inventario; sus movimientos pendientes no se aplican a otro registro.";
 return {id:operation.id,label:operationLabel(operation),message:existingPerson?"Esta persona ya está en Personal de SK Admin. Quedó pendiente su alta como externo en este dispositivo. Pulsa «USAR PERSONA DE SK ADMIN» para comprobarla y resolver ese pendiente. Los precintos registrados se conservan.":message,...(existingPerson?{resolution:"useInternalPerson" as const}:{})};
}
function compatibilityError(operation:OfflineOperation,version:number){
 if(operation.action==="deleteRecord")return "La eliminación de seriales está deshabilitada. Este pendiente se conserva para revisión.";
 if(version<8&&["restoreRecord","revertMovement"].includes(operation.action))return "Actualiza el servidor de Explosivos para recuperar o revertir registros.";
 const record=operation.data.record as Record<string,unknown>|undefined;
 if(version<6&&(operation.action==="externalUpsert"||record?.sealSchema===2))return "Actualiza el servidor de Explosivos para sincronizar participantes y externos.";
 if(version<5&&record?.tipo==="SELLOS"&&record?.motivo)return "Actualiza el servidor de Explosivos para sincronizar precintos con su motivo.";
 if(version<4&&operation.action==="deleteRecord")return "Actualiza el servidor de Explosivos para sincronizar eliminaciones.";
 return "";
}
function deletionAlreadyApplied(operation:OfflineOperation,message:string,records:Parameters<typeof acceptSnapshot>[0]){
 const type=String(operation.data.tipo),id=String(operation.data.id);
 return operation.action==="deleteRecord"&&message==="El registro que intentas eliminar ya no existe."&&Array.isArray(records[type])&&!records[type].some(record=>String(record.id)===id);
}
function independentRejection(error:unknown){
 return error instanceof ApiRejection&&/ya existe|ya está registrado|ya se encuentra|no se encontró|no encontrado|ya no existe|no puede figurar dos veces|debe verificarse|campo .* obligatorio|no (?:es )?válid|no reconocido|rango|seriales|requiere rol administrador|documento ya pertenece/i.test(error.message);
}
// Keep payloads and server work bounded; dependent changes retain their order.
function synchronizationGroups(operations:OfflineOperation[],version:number){
 const groups:OfflineOperation[][]=[];let group:OfflineOperation[]=[],bytes=0,keys=new Set<string>();
 const flush=()=>{if(group.length)groups.push(group);group=[];bytes=0;keys=new Set<string>();};
 for(const operation of operations){
  if(["createBatch","verifyBatch","externalUpsert"].includes(operation.action)){flush();groups.push([operation]);continue;}
  const operationBytes=new TextEncoder().encode(JSON.stringify(operation)).byteLength,operationIds=operationKeys(operation);
  if(group.length>=(version>=7?50:5)||bytes+operationBytes>64*1024||(version<7&&operationIds.some(id=>keys.has(id))))flush();
  group.push(operation);bytes+=operationBytes;operationIds.forEach(id=>keys.add(id));
 }
 flush();return groups;
}
async function runSynchronization(){
 if(!navigator.onLine)throw new Error("Sin conexión. Los pendientes siguen guardados en este dispositivo.");
 const token=localStorage.getItem("control_explosivos_token")||"";
 if(!token)throw new Error("Inicia sesión nuevamente para sincronizar. Los pendientes se conservan.");
 let operations=await getOperations();
 const issues:SyncIssue[]=[],blocked=new Set<string>(),attempted=new Set<string>();
 let version=0;
 let latestRecords:Parameters<typeof acceptSnapshot>[0]|null=null;
 for(let pass=0;pass<3;pass++){
 if(operations.length){
  if(!version){
  const status=await request("status",{},token);version=Number(status.apiVersion||0);
  if(status.authenticated!==true)throw new Error("La sesión del servidor venció. Cierra sesión y vuelve a ingresar con internet para sincronizar. Los pendientes se conservan.");
  if(version<3)throw new Error("Actualiza el servidor de Explosivos antes de sincronizar. Los pendientes se conservan.");
  }
  const report=(operation:OfflineOperation,message:string)=>{operationKeys(operation).forEach(key=>blocked.add(key));issues.push(issueFor(operation,message));};
  async function sendGroup(group:OfflineOperation[]):Promise<void>{
   const eligible:OfflineOperation[]=[];
   for(const operation of group){
    const message=operationKeys(operation).some(key=>blocked.has(key))?"Espera la confirmación de un cambio anterior de este registro.":compatibilityError(operation,version);
    if(message)report(operation,message);else eligible.push(operation);
   }
   if(!eligible.length)return;
   try{
    const result=await request("sync",{syncProtocol:version>=7?"explosivos-receipts-v1":undefined,operations:eligible.map(operation=>({id:operation.id,action:operation.action,data:operation.data}))},token);
    validateInventory(result.records);
    const expected=new Set(eligible.map(operation=>operation.id));
    const rejections:SyncIssue[]=result.syncProtocol==="explosivos-receipts-v1"&&Array.isArray(result.rejected)?result.rejected:[];
    const processed:unknown[]=Array.isArray(result.processed)?result.processed:[];
    const receipts=[...processed,...rejections.map(issue=>issue?.id)];
    if(!Array.isArray(result.processed)||receipts.length!==expected.size||new Set(receipts).size!==expected.size||receipts.some(id=>typeof id!=="string"||!expected.has(id))||rejections.some(issue=>!issue||typeof issue.message!=="string"||!issue.message.trim()))throw new Error("El servidor no confirmó todos los pendientes enviados. Se conservan para reintentar.");
    const reconciled=rejections.filter(issue=>deletionAlreadyApplied(eligible.find(operation=>operation.id===issue.id)!,issue.message,result.records));
    // A receipt explicitly rejecting a correction confirms it did not run. Archive
    // the failed request so a stale target cannot block the record or run later.
    const correctionFailures=rejections.filter(issue=>eligible.some(op=>op.id===issue.id&&["restoreRecord","revertMovement"].includes(op.action)));
    await acceptSnapshot(result.records,[...result.processed,...reconciled.map(issue=>issue.id)],correctionFailures);
    for(const issue of rejections)if(!reconciled.includes(issue))report(eligible.find(operation=>operation.id===issue.id)!,issue.message);
    latestRecords=result.records;
    window.dispatchEvent(new Event("explosivos-sync-progress"));
   }catch(error){
    if(!independentRejection(error))throw error;
    if(eligible.length===1){
     const operation=eligible[0],message=(error as Error).message;
     if(operation.action==="deleteRecord"&&message==="El registro que intentas eliminar ya no existe."){
      const remote=(await request("list",{},token)).records;validateInventory(remote);
      if(deletionAlreadyApplied(operation,message,remote)){await acceptSnapshot(remote,[operation.id]);latestRecords=remote;window.dispatchEvent(new Event("explosivos-sync-progress"));return;}
     }
     report(operation,message);return;
    }
    // A rejected batch may already have committed a prefix. Stable IDs make these retries safe.
    for(const operation of eligible)await sendGroup([operation]);
   }
  }
  for(const group of synchronizationGroups(operations,version)){
   group.forEach(operation=>attempted.add(operation.id));
   await sendGroup(group);
  }
 }
 // Drain newly queued work too, without resending rejected IDs or looping forever.
 if(!latestRecords){latestRecords=(await request("list",{},token)).records;validateInventory(latestRecords);}
 await acceptSnapshot(latestRecords);
 operations=(await getOperations()).filter(operation=>!attempted.has(operation.id));
 if(!operations.length)break;
 }
 const snapshot=await acceptSnapshot(latestRecords!);
 return {...snapshot,issues,hasNewPending:operations.length>0};
}
// Serialize sync and cancellation in this tab and, where supported, across tabs.
let syncTail:Promise<unknown>=Promise.resolve();
function withSyncLock<T>(run:()=>Promise<T>):Promise<T>{
 const task=syncTail.then(async()=>navigator.locks?await navigator.locks.request("explosivos-synchronize",run):await run());
 syncTail=task.catch(()=>undefined);return task;
}
let syncing:ReturnType<typeof runSynchronization>|null=null;
export function synchronize(){
 if(!syncing){
  const run=()=>runSynchronization();
  const task=withSyncLock(run);
  syncing=task.finally(()=>{syncing=null;});
 }
 return syncing!;
}
// Reading local inventory never pretends to be a successful server synchronization.
export const listRecords=()=>getCachedRecords();

export async function saveRecord(record:Record<string,unknown>){const id=crypto.randomUUID();const type=String(record.tipo);const user=JSON.parse(localStorage.getItem("control_explosivos_user")||"{}");const item={...record,...(type==="SELLOS"?{registradoPor:{usuario:user.usuario||"",nombre:user.nombre||user.usuario||""}}:{}),id,fechaRegistro:new Date().toISOString(),...((type==="INDUGEL"||type==="ANFO")?{verificado:true,fechaVerificacion:new Date().toISOString()}:{}),movimientos:[]};await enqueue("create",{record:item},records=>{if((type==="INDUGEL"||type==="ANFO")&&records[type].some(value=>String(value.serial)===String(record.serial)))throw new Error("Ese serial ya está registrado en este dispositivo.");records[type].unshift(item);});return {ok:true,id,local:true};}
export async function saveBatchRecords(batch:Record<string,any>){const type=String(batch.tipo);const loteIngreso=crypto.randomUUID();const items:Array<Record<string,unknown>>=[];const generated=new Set<number>();for(const range of batch.rangos||[]){const from=Number(range.desde),to=Number(range.hasta);if(!Number.isFinite(from)||!Number.isFinite(to)||to<from)throw new Error("El rango de seriales no es válido.");for(let serial=from;serial<=to;serial++){if(generated.has(serial))throw new Error(`El serial ${serial} está repetido entre los grupos.`);generated.add(serial);items.push({id:crypto.randomUUID(),serial,tipo:type,fechaFabricacion:batch.fechaFabricacion,fechaVencimiento:batch.fechaVencimiento,fechaIngreso:batch.fechaIngreso,ubicacion:batch.ubicacion,fechaRegistro:new Date().toISOString(),verificado:false,movimientos:[],loteIngreso});}}await enqueue("createBatch",{batch:{...batch,items,loteIngreso}},records=>{const existing=new Set(records[type].map(value=>Number(value.serial)));const duplicate=items.find(item=>existing.has(Number(item.serial)));if(duplicate)throw new Error(`El serial ${duplicate.serial} ya está registrado en este dispositivo.`);records[type].unshift(...items);});return {ok:true,cantidad:items.length,loteIngreso,local:true};}
export async function verifyBatchRecords(tipo:string,unidades:Array<Record<string,unknown>>){const ids=new Set(unidades.map(unit=>String(unit.id)));await enqueue("verifyBatch",{tipo,unidades},records=>records[tipo].forEach(item=>{if(ids.has(String(item.id))){const unit=unidades.find(value=>String(value.id)===String(item.id))!;item.fechaFabricacion=unit.fechaFabricacion;item.fechaVencimiento=unit.fechaVencimiento;item.verificado=true;item.fechaVerificacion=new Date().toISOString();}}));return {ok:true,cantidad:unidades.length,local:true};}
export async function moveRecord(tipo:string,id:string,ubicacion:string,fechaMovimiento:string){if(!Number.isFinite(Date.parse(fechaMovimiento)))throw new Error("La fecha y hora del movimiento no son válidas.");await enqueue("move",{tipo,id,ubicacion,fechaMovimiento},records=>{const item=records[tipo].find(value=>String(value.id)===id);if(!item)throw new Error("Registro no encontrado.");const origen=item.ubicacion;item.ubicacion=ubicacion;const movements=(item.movimientos as Array<Record<string,unknown>>)||[];movements.unshift({fecha:fechaMovimiento,origen,destino:ubicacion});item.movimientos=movements;});return {ok:true,local:true};}
export async function deleteRecord(_tipo:string,_id:string){throw new Error("La eliminación de seriales está deshabilitada. Usa las opciones de corrección del inventario.");}
// Intentionally separate from the offline queue and the legacy delete API.
export async function deleteRecordConfirmed(tipo:string,record:Record<string,unknown>,password:string,operationId:string){
 const token=localStorage.getItem("control_explosivos_token")||"";
 return withSyncLock(async()=>{
  if(!navigator.onLine)throw new Error("Conéctate a internet para eliminar. Esta acción no se guarda como pendiente.");
  if(!token||localStorage.getItem("control_explosivos_token")!==token)throw new Error("La sesión cambió. Inicia sesión y vuelve a revisar el registro.");
  if(!password.trim())throw new Error("Ingresa tu contraseña de acceso a la app.");
  if(!operationId||!["INDUGEL","ANFO","MECHA DE SEGURIDAD","DETONADORES"].includes(tipo)||!record.id)throw new Error("Selecciona un material válido para eliminar.");
  const status=await request("status",{},token);
  if(!status.authenticated)throw new Error("Inicia sesión nuevamente para eliminar.");
  if(status.usuario?.rol!=="ADMINISTRADOR")throw new Error("Esta operación requiere rol administrador.");
  if(Number(status.apiVersion||0)<9)throw new Error("Actualiza Code.gs y publica una nueva versión del servidor para habilitar la eliminación con contraseña.");
  const id=String(record.id),identity=(item:Record<string,unknown>)=>tipo==="ANFO"||tipo==="INDUGEL"?String(Number(item.serial)):String(item.cajaNumero);
  const pending=(await getOperations()).some(op=>{
   if(operationKeys(op).includes(`${tipo}:${id}`))return true;
   const item=op.data.record as Record<string,unknown>|undefined;
   const batch=op.data.batch as {tipo:string;items?:Array<Record<string,unknown>>}|undefined;
   return Boolean(item&&item.tipo===tipo&&identity(item)===identity(record))||Boolean(batch?.tipo===tipo&&batch.items?.some(row=>identity(row)===identity(record)));
  });
  if(pending)throw new Error("Este material tiene cambios pendientes en el dispositivo. Sincronízalos o revisa y cancela su solicitud antigua en REVERTIR / RECUPERAR antes de eliminar.");
  try{
   const result=await request("deleteRecordConfirmed",{tipo,id,password,operationId,confirmed:true,expectedRecord:record},token);
   validateInventory(result.records);
   if(result.deleted?.tipo!==tipo||result.deleted?.id!==id||result.deleted?.operationId!==operationId||result.records[tipo].some((row:Record<string,unknown>)=>String(row.id)===id))throw new Error("Confirmación de eliminación incompleta.");
   const snapshot=await acceptSnapshot(result.records);
   window.dispatchEvent(new Event("explosivos-sync-progress"));
   return snapshot;
  }catch(error){
   if(error instanceof ApiRejection)throw error;
   throw new Error("No se pudo confirmar el resultado de la eliminación. Pulsa SINCRONIZAR para comprobar si el material sigue en el inventario. No se guardó una eliminación pendiente ni se reintentará automáticamente.");
  }
 });
}
export const pendingOperations=async()=> (await getOperations()).length;
export type AccessUser = {
  usuario: string; nombre: string; rol: string; activo: boolean; protegido?: boolean;
  creado?: string; personId?: string; documento?: string;
};
export type AccessRole = "OPERADOR" | "ADMINISTRADOR";
export type AccessPerson = { id: string; documento: string; nombre: string };
export type AccessInvitation = AccessPerson & {
  rol: AccessRole; expiresAt: string; usuario?: string; kind?: "new" | "reset";
};
type AccessLink = { id: string; token: string; expiresAt: string };

async function invitationRequest(action: string, data: Record<string, unknown> = {}) {
  if (!navigator.onLine) throw new Error("Conéctate a internet para gestionar los accesos a Explosivos.");
  const session = action === "accessInvitationAccept" ? undefined : localStorage.getItem("control_explosivos_token") || "";
  try {
    return await request(action, data, session);
  } catch (error) {
    if (error instanceof ApiRejection && /operación no reconocida/i.test(error.message)) {
      throw new Error("El servicio de Explosivos todavía no tiene esta actualización de Accesos.");
    }
    if (error instanceof ConnectionError) {
      throw new Error("Sin respuesta de Explosivos. Verifica la conexión y actualiza la lista antes de repetir la operación.");
    }
    throw error;
  }
}

export async function listUsers(): Promise<AccessUser[]> {
  const result = await invitationRequest("usersList");
  if (!Array.isArray(result.users)) throw new Error("No se pudo confirmar la lista de accesos.");
  return result.users;
}

export async function resetUserPassword(usuario: string, password: string) {
  await invitationRequest("userResetPassword", { usuario, password });
  deviceAccess.remove(usuario);
}

function accountReference(user: AccessUser) {
  return { usuario: user.usuario, creado: user.creado || "" };
}

export async function setUserActive(user: AccessUser, activo: boolean) {
  await invitationRequest("userSetActive", { ...accountReference(user), activo });
  if (!activo) deviceAccess.remove(user.usuario);
}

export async function deleteUserAccess(user: AccessUser): Promise<void> {
  const result = await invitationRequest("userDelete", { ...accountReference(user), confirmed: true });
  if (result.deleted !== user.usuario) throw new Error("No se pudo confirmar la eliminación. Actualiza la lista.");
  deviceAccess.remove(user.usuario);
}

export async function searchAccessPeople(query: string): Promise<{people: AccessPerson[]; total: number; matches: number}> {
  const result = await invitationRequest("accessPeopleSearch", { query });
  if (!Array.isArray(result.people) || !Number.isInteger(result.total) || !Number.isInteger(result.matches)) {
    throw new Error("El servidor no confirmó la búsqueda en Personal de SK Web. Vuelve a consultar en unos momentos.");
  }
  return { people: result.people, total: result.total, matches: result.matches };
}

async function issueLink(action: string, data: Record<string, unknown>): Promise<AccessLink> {
  const { token, id, expiresAt } = await invitationRequest(action, data);
  if (!id || !/^[a-f0-9]{64}$/i.test(token) || !Number.isFinite(Date.parse(expiresAt))) {
    throw new Error("El servidor no confirmó el enlace. Actualiza los enlaces pendientes.");
  }
  return { token, id, expiresAt };
}

export function createAccessInvitation(person: AccessPerson, rol: AccessRole) {
  return issueLink("accessInvitationCreate", { personId: person.id, documento: person.documento, rol });
}

export function createPasswordInvitation(user: AccessUser) {
  return issueLink("accessPasswordCreate", accountReference(user));
}

export async function listAccessInvitations(): Promise<AccessInvitation[]> {
  const result = await invitationRequest("accessInvitationsList");
  if (!Array.isArray(result.invitations)) throw new Error("No se pudo confirmar la lista de invitaciones.");
  return result.invitations;
}

export async function revokeAccessInvitation(id: string): Promise<void> {
  await invitationRequest("accessInvitationRevoke", { id });
}

export function buildAccessInvitationUrl(token: string): string {
  const url = new URL("/controles-varios-sk/activar-acceso/", window.location.origin);
  url.hash = new URLSearchParams({ invite: token }).toString();
  return url.href;
}

export async function acceptAccessInvitation(inviteToken: string, password: string): Promise<string> {
  const result = await invitationRequest("accessInvitationAccept", { inviteToken, password, token: "" });
  if (typeof result.usuario !== "string" || !result.usuario) throw new Error("El servidor no confirmó la activación.");
  // No admin session or browser storage is required to set a password.
  try { deviceAccess.remove(result.usuario); } catch { /* Storage may be blocked on this device. */ }
  return result.usuario;
}

export async function listSealPeople():Promise<{people:SealPerson[];warning?:string}>{
 let internal=await getLocal<SealPerson[]>("sealInternalPeople",[]),external=await getLocal<SealPerson[]>("sealExternalPeople",[]),warning="";
 if(navigator.onLine){try{const result=await request("sealPeople");if(!Array.isArray(result.internal)||!Array.isArray(result.external))throw new Error("Directorio incompleto.");if(!result.warning)internal=result.internal;const remote=result.external as SealPerson[];const pending=await getOperations();const queued=pending.filter(op=>op.action==="externalUpsert").map(op=>op.data.person as SealPerson);external=Array.from(new Map([...remote,...queued].map(p=>[p.documento,p])).values());warning=result.warning||"";await setLocal("sealInternalPeople",internal);await setLocal("sealExternalPeople",external);}catch{warning="Directorio sin actualizar: se usan las personas guardadas. Si es la primera consulta, actualiza el servidor de Explosivos.";}}
 else warning="Sin conexión: se usan las personas guardadas en el dispositivo.";
 const documents=new Set(internal.map(person=>person.documento));
 return {people:[...internal,...external.filter(person=>!documents.has(person.documento))],warning};
}
export async function saveExternalPerson(value:SealPerson){const person=sealPerson({...value,origen:"Externo"}),existing=await listSealPeople();if(existing.people.some(p=>p.documento===person.documento&&p.origen==="SK Admin"))throw new Error("Este documento ya pertenece a Personal de SK Admin. Selecciónalo en el buscador.");const rows=await getLocal<SealPerson[]>("sealExternalPeople",[]);await setLocal("sealExternalPeople",[...rows.filter(p=>p.documento!==person.documento),person]);await enqueue("externalUpsert",{person});return person;}



async function correctionAccess(requireCurrentServer=true){
 if(!navigator.onLine)throw new Error("Conéctate a internet para revisar y corregir el inventario.");
 const token=localStorage.getItem("control_explosivos_token")||"";
 const status=await request("status",{},token);
 if(!status.authenticated)throw new Error("Inicia sesión nuevamente para corregir registros.");
 if(status.usuario?.rol!=="ADMINISTRADOR")throw new Error("Esta operación requiere rol administrador.");
 if(requireCurrentServer&&Number(status.apiVersion||0)<8)throw new Error("Actualiza Code.gs y la implementación del servidor para habilitar recuperación y reversión.");
 return {token,status};
}
export async function getCorrectionData(){
 const operations=await getOperations();
 const paused=operations.filter(op=>op.action==="deleteRecord");
 const pending=operations.filter(op=>["restoreRecord","revertMovement"].includes(op.action));
 const {token,status}=await correctionAccess(false);
 const needsServerUpdate=Number(status.apiVersion||0)<8;
 const archived:DeletedRecord[]=needsServerUpdate?[]:(await request("deletedRecordsList",{},token)).deletedRecords;
 if(!Array.isArray(archived)||archived.some(row=>!row||!row.registro?.id||!row.tipo||!row.fechaEliminacion))throw new Error("El servidor no devolvió el archivo de eliminaciones esperado.");
 const rejected=await getLocal<RejectedCorrection[]>("rejectedCorrections",[]);
 return {paused,pending,archived,needsServerUpdate,rejected};
}
export async function restoreDeletedRecord(entry:DeletedRecord,reason:string){
 await correctionAccess();
 if(!reason.trim())throw new Error("Escribe el motivo de la recuperación.");
 return enqueueCorrection("restoreRecord",{tipo:entry.tipo,id:String(entry.registro.id),deletedAt:entry.fechaEliminacion,reason:reason.trim()});
}
export async function revertLastMovement(tipo:string,id:string,movement:MovementToReverse,reason:string){
 await correctionAccess();
 if(!reason.trim())throw new Error("Escribe el motivo de la reversión.");
 return enqueueCorrection("revertMovement",{tipo,id,movement,reason:reason.trim()});
}
export async function cancelDeletionRequest(tipo:string,id:string){
 return withSyncLock(async()=>{
  const {token,status}=await correctionAccess(false);
  const remote=(await request("list",{},token)).records;validateInventory(remote);
  return cancelPendingDeletions(remote,tipo,id,String(status.usuario.usuario));
 });
}

// Verify the exact document against the live directory before resolving the local request.
export async function resolveExternalPersonConflict(operationId:string){
 return withSyncLock(async()=>{
  if(!navigator.onLine)throw new Error("Conéctate a internet para comprobar la persona en SK Admin. El pendiente se conserva.");
  const token=localStorage.getItem("control_explosivos_token")||"";
  if(!token)throw new Error("Inicia sesión para comprobar y resolver este pendiente.");
  const operation=(await getOperations()).find(op=>op.id===operationId);
  if(!operation||operation.action!=="externalUpsert")throw new Error("Este pendiente ya no está disponible. Pulsa SINCRONIZAR para actualizar la lista.");
  const document=String((operation.data.person as SealPerson|undefined)?.documento||"").trim();
  const result=await request("sealPeople",{},token);
  if(result.warning||!Array.isArray(result.internal))throw new Error("No se pudo comprobar el directorio de SK Admin. El pendiente se conserva. Reintenta con conexión; si persiste, revisa el acceso del servidor a Personal.");
  const matches=(result.internal as SealPerson[]).filter(person=>person&&String(person.documento||"").trim()===document);
  if(!document||matches.length!==1||matches[0].origen!=="SK Admin"||!matches[0].nombre?.trim())throw new Error(`No se encontró una única persona válida con el documento ${document||"del pendiente"} en SK Admin. Revisa ese documento en Personal y vuelve a intentarlo. El pendiente se conserva.`);
  const user=JSON.parse(localStorage.getItem("control_explosivos_user")||"{}");
  return resolveInternalPersonPending(operationId,{...matches[0],documento:document},String(user.usuario||""));
 });
}
