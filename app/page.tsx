"use client";

import {SealHistory} from "@/components/seal-history";
import { FormEvent, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AlertTriangle, Archive, Check, Info, Loader2, LogOut, MapPin, RefreshCw, Search, ShieldCheck } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Checkbox } from "@/components/ui/checkbox";
import { getLocal } from "@/lib/offline-store";
import { useRevista } from "@/lib/use-revista";
import { compareInventory, inventoryDateFor, inventoryOrderLabels, inventoryOrderOptions, transferDate, type InventoryDateField, type InventoryOrder, type InventorySort } from "@/lib/inventory-order";
import { RecordDialog } from "@/components/record-dialog";
import { AccessDialog } from "@/components/access-dialog";
import { CorrectionsDialog } from "@/components/corrections-dialog";
import { DeleteRecordDialog } from "@/components/delete-record-dialog";
import { MovementDialog } from "@/components/movement-dialog";
import { VerificationDialog } from "@/components/verification-dialog";
import { UpdateAppButton } from "@/components/offline-shell";
import { InstallAppButton } from "@/components/install-app-button";
import { backendConfigured, createInitialAdmin, getStatus, listRecords, login, logout, pendingOperations, synchronize, isTransientSyncError, resolveExternalPersonConflict, type SyncIssue } from "@/lib/backend";

const modules = [
  { name: "INDUGEL", tone: "green" },
  { name: "ANFO", tone: "pink" },
  { name: "MECHA DE SEGURIDAD", tone: "black" },
  { name: "DETONADORES", tone: "pale-yellow" },
] as const;

const formatNumber=(value:number)=>new Intl.NumberFormat("es-CO").format(value);
function inventoryMeasure(material:string,count:number,view:number){
  if(material==="INDUGEL"){
    if(view===1)return formatNumber(count*154);
    return formatNumber(count);
  }
  if(material==="ANFO")return formatNumber(count);
  if(material==="MECHA DE SEGURIDAD")return formatNumber(view===1?count*2:view===2?count*500:count);
  if(material==="DETONADORES"){
    if(view===1)return formatNumber(count*100);
    if(view===2)return formatNumber(count*10000);
    return formatNumber(count);
  }
  return formatNumber(count);
}
function inventoryUnit(material:string,view:number){
  if(material==="INDUGEL")return view===1?"BARRAS":"CAJAS";
  if(material==="ANFO")return "BULTOS";
  if(material==="MECHA DE SEGURIDAD")return view===1?"BOBINAS":view===2?"METROS":"CAJAS";
  if(material==="DETONADORES")return view===1?"CAJAS INTERIORES":view===2?"DETONADORES":"CAJAS";
  return "UNIDADES";
}
function measureHint(material:string,view:number){
  if(material==="ANFO")return "Ingreso por bultos";
  if(material==="INDUGEL")return view===0?"Tocar para ver barras":"Tocar para ver cajas";
  if(material==="MECHA DE SEGURIDAD")return view===0?"Tocar para ver bobinas":view===1?"Tocar para ver metros":"Tocar para ver cajas";
  if(view===0)return "Tocar para ver cajas interiores";
  if(view===1)return "Tocar para ver detonadores";
  return "Tocar para ver cajas";
}

function MaterialIcon({name}:{name:string}){
  if(name==="ANFO")return <svg viewBox="0 0 36 32" className="h-7 w-7" aria-hidden="true"><path d="M8 4.5c6 1 14 1 20 0l-1 5c1.5 5 2 11.5 1 17-6.5 1.5-13.5 1.5-20 0-1-5.5-.5-12 1-17l-1-5Z" fill="#fff" stroke="currentColor" strokeWidth="1.35" strokeLinejoin="round"/><path d="M9 8.5c6 .8 12 .8 18 0M9 26.5c6-1 12-1 18 0" fill="none" stroke="currentColor" strokeWidth=".8" opacity=".55"/><path d="m18 10 4 4-4 4-4-4 4-4Z" fill="#fb923c" stroke="#c2410c" strokeWidth=".8"/><text x="18" y="23.5" textAnchor="middle" fontSize="5.2" fontWeight="800" fill="currentColor">ANFO</text></svg>;
  if(name==="INDUGEL")return <svg viewBox="0 0 42 32" className="h-7 w-8" aria-hidden="true"><g transform="rotate(-28 21 16)"><path d="M4.5 12.5h33c1 0 1.5 1.4 1.5 3.5s-.5 3.5-1.5 3.5h-33C3.5 19.5 3 18.1 3 16s.5-3.5 1.5-3.5Z" fill="#e5e7eb" stroke="currentColor" strokeWidth="1"/><circle cx="2" cy="16" r="1.1" fill="currentColor"/><circle cx="40" cy="16" r="1.1" fill="currentColor"/><path d="M5 12.8v6.4m32-6.4v6.4" fill="none" stroke="currentColor" strokeWidth=".65"/><path d="m10 14.4 2.4 2.4m6-2.4 2.4 2.4m6-2.4 2.4 2.4" fill="none" stroke="#dc2626" strokeWidth=".9" strokeLinecap="round"/></g></svg>;
  if(name==="MECHA DE SEGURIDAD")return <svg viewBox="0 0 40 30" className="h-6 w-8" aria-hidden="true"><path d="M4 22c7 0 8-7 15-7s8 6 14 2" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round"/><path d="m31.5 18.2 2.7-2.7" fill="none" stroke="#fbbf24" strokeWidth="1.5" strokeLinecap="round"/><path d="M33.5 13.8c-1.5-3 1.2-6.8 4-9.3-.3 3.2 3.3 4.7 2.2 8.3-.7 2.3-2.3 3.8-4.1 3.5-1.7-.3-2.8-1.2-2.1-2.5Z" fill="#f59e0b" stroke="#fbbf24" strokeWidth="1" strokeLinejoin="round"/><path d="M35.4 13.5c-.4-1.2.4-2.5 1.4-3.5 0 1.2 1.2 1.8.8 3-.3.8-.8 1.3-1.4 1.2-.5 0-.9-.3-.8-.7Z" fill="#fef3c7"/></svg>;
  return <svg viewBox="0 0 60 44" className="h-8 w-10" aria-hidden="true"><g transform="rotate(-24 30 22)"><g fill="#f97316" stroke="#fef9c3" strokeWidth=".75" strokeLinejoin="round"><path d="m9 17-8-5 4.5 6L0 21l9 1-4-2.7Z"/><path d="m13 14-5-11 6.5 7L15 0l3 14-2.5-6Z"/><path d="m23 13-1-11 4 7 4-9-2 14-2-7Z"/><path d="m35 14 4-12 1 8 7-7-6 12-.5-7Z"/><path d="m48 16 8-8-4 8 8-2-10 6 5-5Z"/><path d="m51 22 9-1-7 4 6 5-10-4 5-1.5Z"/><path d="m46 29 10 8-8-4 3 9-8-12 5 4Z"/><path d="m36 30 5 13-5-8-2 9-2-14 4 6Z"/><path d="m25 30-1 13-3-8-5 8 4-14 2 7Z"/><path d="m15 28-7 12 3-9-9 6 10-10-6 3Z"/><path d="m9 24-9 4 6-5-6-3 10 .5-5 2.5Z"/></g><g fill="#facc15" stroke="#fef9c3" strokeWidth=".7" strokeLinejoin="round"><path d="m11 19-7-2 5 4-6 2 8 .5-4-2.3Z"/><path d="m19 14-2-8 4 6 2-8-.5 10-2-5Z"/><path d="m30 13 2-9 1 7 5-7-4 10-1-5Z"/><path d="m42 15 6-8-3 8 7-4-8 7 3-4Z"/><path d="m50 19 8-3-6 5 7 1-9 2 4-3Z"/><path d="m42 28 7 8-5-5 1 8-5-10 4 4Z"/><path d="m30 30 2 9-4-6-2 8 1-11 2.5 5Z"/><path d="m19 29-4 9 1-7-7 6 7-9-4 3Z"/></g><path d="M11 18.5h38c1.8 0 2.7 1.6 2.7 3.5s-.9 3.5-2.7 3.5H11c-1.7 0-2.7-1.6-2.7-3.5s1-3.5 2.7-3.5Z" fill="#d1d5db" stroke="currentColor" strokeWidth="1"/><path d="M11.5 20h32" fill="none" stroke="#fff" strokeWidth="1" strokeLinecap="round" opacity=".9"/><path d="M12 24h31" fill="none" stroke="#9ca3af" strokeWidth=".7" strokeLinecap="round"/><path d="M42.5 18.7c-1 2.2-1 4.4 0 6.6m2.4-6.6c-1 2.2-1 4.4 0 6.6m2.4-6.5c-.9 2.1-.9 4.3 0 6.4" fill="none" stroke="#6b7280" strokeWidth="1.15"/></g></svg>;
}

export default function Home() {
  const [authenticated, setAuthenticated] = useState(false);
  const [currentUser, setCurrentUser] = useState<{ usuario: string; nombre: string; rol: string; protegido?: boolean } | null>(null);
  const revista = useRevista(authenticated ? currentUser?.usuario : undefined);
  const [revistaFilter, setRevistaFilter] = useState("TODOS");
  const [needsBootstrap, setNeedsBootstrap] = useState(false);
  const [checking, setChecking] = useState(true);
  const [selected, setSelected] = useState("INDUGEL");
  const [query, setQuery] = useState("");
  const revistaActive = revista.active;
  useEffect(() => { setRevistaFilter("TODOS"); }, [authenticated, currentUser?.usuario]);
  const [dateFilter,setDateFilter]=useState("");
  const [dateFilterField,setDateFilterField]=useState<InventoryDateField>("TRASLADO");
  const [exporting,setExporting]=useState(false);
  const [inventoryOrder,setInventoryOrder]=useState<InventorySort[]>([{field:"TRASLADO",direction:"ASC"}]);
  const [verificationFilter,setVerificationFilter]=useState("TODOS");
  const [verificationSignal,setVerificationSignal]=useState(0);
  const [materialViews,setMaterialViews]=useState<Record<string,number>>({});
  const [materialLocations,setMaterialLocations]=useState<Record<string,"interior"|"surface"|"all">>({});
  const [syncState,setSyncState]=useState<"idle"|"syncing"|"success"|"error">("idle");
  const [lastSync,setLastSync]=useState("");
  const [syncError,setSyncError]=useState("");
  const [deletionNotice,setDeletionNotice]=useState("");
  const [syncIssues,setSyncIssues]=useState<SyncIssue[]>([]);
  const [resolvingPerson,setResolvingPerson]=useState("");
  const [personResolutionNotice,setPersonResolutionNotice]=useState("");
  const [personResolutionError,setPersonResolutionError]=useState("");
  const [pendingSync,setPendingSync]=useState(0);
  const [records, setRecords] = useState<Record<string, Array<Record<string, unknown>>>>({});
  const [retryDelay,setRetryDelay]=useState(0);
  const retryCount=useRef(0), loadingRecords=useRef(false);
  const refreshRequested=useRef<string|null>(null), localRead=useRef(0);
  const refreshLocalRecords=useCallback(async(expectedToken?:string)=>{
    const token=expectedToken||localStorage.getItem("control_explosivos_token");
    if(!token)return null;
    const read=++localRead.current;
    const [cached,pending]=await Promise.all([listRecords(),pendingOperations()]);
    if(read!==localRead.current||localStorage.getItem("control_explosivos_token")!==token)return null;
    setRecords(cached);setPendingSync(pending);
    return {records:cached,pending};
  },[]);
  const loadRecords = useCallback(async ():Promise<boolean> => {
    const sessionToken=localStorage.getItem("control_explosivos_token");
    if(!sessionToken)return false;
    const current=()=>localStorage.getItem("control_explosivos_token")===sessionToken;
    if(loadingRecords.current){
      // A save must repaint immediately, even while a previous network call waits.
      refreshRequested.current=sessionToken;
      try{await refreshLocalRecords(sessionToken);}catch(cause){if(current())setSyncError(cause instanceof Error?cause.message:"No se pudo actualizar el inventario local.");}
      return false;
    }
    loadingRecords.current=true;
    refreshRequested.current=null;
    setRetryDelay(0);setSyncState("syncing");setSyncError("");setSyncIssues([]);
    const showSavedSync=async()=>{const stamp=await getLocal<string>("lastSync","");if(stamp&&current())setLastSync(new Date(stamp).toLocaleString("es-CO",{day:"2-digit",month:"2-digit",hour:"2-digit",minute:"2-digit"}));};
    try {
      await refreshLocalRecords(sessionToken);
      if(!current())return false;
      await showSavedSync();
      if(!navigator.onLine){setSyncState("idle");setSyncError("Sin conexión. Los pendientes siguen guardados en este dispositivo.");return false;}
      const result=await synchronize();
      if(!current())return false;
      // A new local save may have committed after the sync result was captured.
      const latest=await refreshLocalRecords(sessionToken);
      const pending=latest?.pending??await pendingOperations();
      if(!current())return false;
      setSyncIssues(result.issues);await showSavedSync();
      retryCount.current=0;
      setSyncState(pending||result.issues.length?"error":"success");
      if(pending){
        setSyncError(`${pending} operación(es) pendiente(s). ${result.issues.length?"Revisa los motivos indicados abajo.":"Se enviarán automáticamente los cambios nuevos."}`);
        if(!result.issues.length)setRetryDelay(1000);
      }
      if(!pending&&result.issues.length)setSyncError("Algunas correcciones no se aplicaron. Revisa los motivos indicados abajo.");
      return pending===0&&result.issues.length===0;
    } catch(cause) {
      if(!current())return false;
      setSyncError(cause instanceof Error?cause.message:"No se pudo sincronizar. Los pendientes se conservan.");setSyncState("error");
      try{
        const latest=await refreshLocalRecords(sessionToken);
        const pending=latest?.pending??await pendingOperations();
        if(!current())return false;
        await showSavedSync();
        if(pending&&isTransientSyncError(cause))setRetryDelay(Math.min(60000,5000*2**Math.min(retryCount.current++,4)));
      }catch{}
      return false;
    } finally {
      loadingRecords.current=false;
      const requested=refreshRequested.current;refreshRequested.current=null;
      if(requested&&localStorage.getItem("control_explosivos_token")===requested)void loadRecords();
    }
  }, [refreshLocalRecords]);
  async function resolvePerson(issue:SyncIssue){
    if(resolvingPerson)return;
    setResolvingPerson(issue.id);setPersonResolutionError("");setPersonResolutionNotice("");
    try{
      const result=await resolveExternalPersonConflict(issue.id),resolved=new Set(result.resolvedIds);
      setSyncIssues(current=>current.filter(row=>!resolved.has(row.id)));
      setPendingSync(await pendingOperations());
      setPersonResolutionNotice(`${result.person.nombre} · Documento ${result.person.documento}: alta externa pendiente resuelta con Personal de SK Admin. Los registros de precintos se conservan.`);
      await loadRecords();
    }catch(error){setPersonResolutionError(error instanceof Error?error.message:"No se pudo resolver el pendiente. Vuelve a intentarlo.");}
    finally{setResolvingPerson("");}
  }
  useEffect(()=>{
    if(!authenticated){setRetryDelay(0);retryCount.current=0;return;}
    if(!retryDelay)return;
    let timer:ReturnType<typeof setTimeout>|undefined;
    const schedule=()=>{
      clearTimeout(timer);
      if(document.visibilityState==="visible"&&navigator.onLine)timer=setTimeout(()=>void loadRecords(),retryDelay);
    };
    schedule();document.addEventListener("visibilitychange",schedule);
    return()=>{clearTimeout(timer);document.removeEventListener("visibilitychange",schedule);};
  },[authenticated,retryDelay,loadRecords]);
  useEffect(()=>{
    const progress=()=>{void refreshLocalRecords().catch(()=>undefined);};
    window.addEventListener("explosivos-sync-progress",progress);
    return()=>window.removeEventListener("explosivos-sync-progress",progress);
  },[refreshLocalRecords]);
  useEffect(() => {
    if (!backendConfigured()) { setChecking(false); return; }
    getStatus().then((status) => {
      setNeedsBootstrap(Boolean(status.needsBootstrap));
      setAuthenticated(Boolean(status.authenticated));
      setCurrentUser(status.usuario || null);
    }).finally(() => setChecking(false));
  }, []);
  useEffect(() => { if (authenticated) void loadRecords(); }, [authenticated, loadRecords]);
  useEffect(()=>{const update=()=>{const user=JSON.parse(localStorage.getItem("control_explosivos_user")||"null");setCurrentUser(user);setAuthenticated(Boolean(user&&localStorage.getItem("control_explosivos_token")));if(user)void loadRecords();};const online=()=>{void getStatus();if(authenticated)void loadRecords();};window.addEventListener("explosivos-access-updated",update);window.addEventListener("online",online);return()=>{window.removeEventListener("explosivos-access-updated",update);window.removeEventListener("online",online);};},[authenticated,loadRecords]);
  useEffect(() => {
    const context = (document as Document & { modelContext?: { registerTool?: (tool: object, options?: { signal?: AbortSignal }) => void | Promise<void> } }).modelContext;
    if (!context?.registerTool) return;
    const lifecycle = new AbortController();
    void Promise.resolve(context.registerTool({
      name: "read_explosives_inventory",
      title: "Consultar inventario de explosivos",
      description: "Devuelve el número de registros por tipo y por ubicación mostrados en CONTROL EXPLOSIVOS SK.",
      inputSchema: { type: "object", properties: {}, additionalProperties: false },
      annotations: { readOnlyHint: true, untrustedContentHint: false },
      execute: () => ({
        porTipo: Object.fromEntries(Object.entries(records).map(([key, value]) => [key, value.length])),
        porUbicacion: {
          superficie: Object.values(records).flat().filter((record) => record.ubicacion === "Polvorín superficie"&&record.verificado!==false).length,
          interiorMina: Object.values(records).flat().filter((record) => record.ubicacion === "Polvorín interior de mina"&&record.verificado!==false).length,
        },
      }),
    }, { signal: lifecycle.signal })).catch(() => undefined);
    return () => lifecycle.abort();
  }, [records]);
  const selectedLocation = materialLocations[selected] || "surface";
  const selectedLocationLabel = selectedLocation === "all" ? "Todos los lugares" : selectedLocation === "interior" ? "Polvorín" : "Almacén";
  const selectedLocationValue = selectedLocation === "interior" ? "Polvorín interior de mina" : "Polvorín superficie";
  const selectedRecords = useMemo(
    () => (records[selected] || []).filter(record => selected === "SELLOS" || selectedLocation === "all" || record.ubicacion === selectedLocationValue).filter((record) => JSON.stringify(record).toLowerCase().includes(query.toLowerCase())).filter(record=>!dateFilter||(selected==="SELLOS"?String(record.fecha||""):inventoryDateFor(record,dateFilterField)).slice(0,10)===dateFilter).filter(record=>verificationFilter==="TODOS"||(verificationFilter==="VERIFICADOS"?record.verificado!==false:record.verificado===false)).sort((a,b)=>selected==="SELLOS"?0:compareInventory(a,b,inventoryOrder)),
    [records, selected, selectedLocation, selectedLocationValue, query,dateFilter,dateFilterField,verificationFilter,inventoryOrder],
  );
  const visibleRecords = selected === "SELLOS" || !revistaActive ? selectedRecords : selectedRecords.filter(record => revistaFilter === "TODOS" || (revistaFilter === "MARCADOS" ? revista.checked(selected, record) : !revista.checked(selected, record)));
  const checkedCount = selectedRecords.filter(record => revista.checked(selected, record)).length;
  async function exportInventory(format:"excel"|"pdf"){setExporting(true);try{
    const headers=["Serial / caja","Ubicación","Fecha de ingreso","Fecha de traslado al polvorín","Fabricación","Vencimiento","Lote / contenido","Verificación de entrada","Fecha de revista","Check de revista"];
    const rows=visibleRecords.map(r=>[String(r.serial||r.cajaNumero||r.id),String(r.ubicacion||""),String(r.fechaIngreso||""),transferDate(r).slice(0,10),String(r.fechaFabricacion||r.fechaProduccion||""),String(r.fechaVencimiento||""),String(r.loteProduccion||r.contenido||""),r.verificado===false?"Pendiente":"Verificado",revista.date,revista.checked(selected,r)?"✓":""]);
    const title=selected+" · "+selectedLocationLabel, filename="Explosivos_"+selected.replaceAll(" ","_")+"_"+selectedLocationLabel+"_Revista_"+revista.date;
    const detail=[rows.length+" registros","Orden: "+(inventoryOrder.map(order=>inventoryOrderLabels[order.field]+(order.direction==="ASC"?" ascendente":" descendente")).join(" → ")||"sin criterios"),query?"Búsqueda: "+query:"",dateFilter?inventoryOrderLabels[dateFilterField]+" exacta: "+dateFilter:"","Verificación de entrada: "+verificationFilter,"Revista: "+revista.date,"Responsable: "+(currentUser?.nombre||currentUser?.usuario||""),"Revista: "+(revistaActive?revistaFilter:"TODOS"),"Check = encontrado; vacío = sin marcar","Marcas guardadas en este dispositivo"].filter(Boolean).join(" · ");
    if(format==="excel"){const XLSX=await import("xlsx");const sheet=XLSX.utils.aoa_to_sheet([[title],[detail],[],headers,...rows]);sheet["!cols"]=headers.map((h,i)=>({wch:Math.min(45,Math.max(h.length,...rows.map(row=>row[i].length))+2)}));const book=XLSX.utils.book_new();XLSX.utils.book_append_sheet(book,sheet,"Inventario");XLSX.writeFile(book,filename+".xlsx");}
    else {const [{jsPDF},{default:autoTable}]=await Promise.all([import("jspdf"),import("jspdf-autotable")]);const doc=new jsPDF({orientation:"landscape"});doc.setFontSize(14);doc.text(title,14,16);doc.setFontSize(9);const lines=doc.splitTextToSize(detail,268);doc.text(lines,14,23);autoTable(doc,{head:[headers],body:rows.map(row=>row.map((cell,index)=>index===9?(cell?"X":""):cell)),startY:28+lines.length*4,styles:{fontSize:7,cellPadding:2},headStyles:{fillColor:[13,44,62]},margin:{bottom:15},didDrawPage:()=>{doc.setFontSize(8);doc.text("CONTROL EXPLOSIVOS SK · Página "+doc.getNumberOfPages(),14,doc.internal.pageSize.getHeight()-7);}});doc.save(filename+".pdf");}
  }catch(cause){window.alert(cause instanceof Error?cause.message:"No se pudo exportar.");}finally{setExporting(false);}}
  const historySection = useRef<HTMLElement>(null);
  function openSealHistory() {
    setSelected("SELLOS");
    setQuery(""); setDateFilter("");
    setVerificationFilter("TODOS"); setRevistaFilter("TODOS");
    requestAnimationFrame(() => {
      historySection.current?.scrollIntoView({ behavior: "smooth", block: "start" });
      historySection.current?.focus({ preventScroll: true });
    });
  }
  const latestPrecintos = { INDUGEL: records.SELLOS?.find(record => record.selloIndugel), ANFO: records.SELLOS?.find(record => record.selloAnfo) };


  if (checking) return <div className="grid min-h-screen place-items-center bg-slate-50"><Loader2 className="h-7 w-7 animate-spin text-slate-500" /></div>;
  if (!backendConfigured()) return <ConnectionPending />;
  if (!authenticated) return <AccessForm bootstrap={needsBootstrap} onSuccess={(user) => { setAuthenticated(true); setNeedsBootstrap(false); setCurrentUser(user); }} />;

  return (
    <main className="min-h-screen bg-slate-50 text-slate-950">
      <header className="border-b border-slate-800 bg-[#0d2c3e] text-white">
        <div className="mx-auto flex max-w-6xl flex-col items-start justify-between gap-3 px-4 py-4 sm:px-8 lg:flex-row lg:items-center">
          <div className="flex min-w-0 items-center gap-3">
            <img src="/controles-varios-sk/logo-mecha-192.png?v=20261007-2" alt="" aria-hidden="true" className="h-12 w-12 shrink-0 rounded-xl" />
            <div className="min-w-0">
              <p className="truncate text-base font-semibold tracking-[0.02em]">CONTROL EXPLOSIVOS SK</p>
              <p className="hidden text-xs text-slate-300 sm:block">Control de inventario y ubicación</p>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2 lg:justify-end"><Button type="button" onClick={()=>void loadRecords()} disabled={syncState==="syncing"} className="h-9 min-w-32 flex-col justify-center gap-0 rounded-lg bg-white px-3 py-0 text-[#0d2c3e] hover:bg-slate-100"><span className="flex items-center gap-1.5 text-[11px] font-semibold leading-none">{syncState==="syncing"?<RefreshCw className="h-3.5 w-3.5 animate-spin"/>:syncState==="success"?<Check className="h-3.5 w-3.5 text-emerald-600"/>:syncState==="error"?<AlertTriangle className="h-3.5 w-3.5 text-red-600"/>:<RefreshCw className="h-3.5 w-3.5"/>}SINCRONIZAR{pendingSync>0&&<span className="rounded-full bg-amber-400 px-1.5 py-0.5 text-[9px]">{pendingSync}</span>}</span><span className="mt-0.5 text-[9px] font-medium leading-none text-slate-500">{lastSync?`Sinc. ${lastSync}`:"Sin sincronización"}</span></Button>
            <UpdateAppButton
              blocked={revista.dirty || revista.saving ? "Finaliza la revista antes de actualizar la app."
                : syncState === "syncing" ? "Espera a que termine la sincronización."
                : exporting || resolvingPerson ? "Espera a que termine la operación en curso." : undefined}
              beforeReload={async () => {
                if (loadingRecords.current) return false;
                if (await pendingOperations() > 0 && !(await loadRecords())) return false;
                return !loadingRecords.current && await pendingOperations() === 0;
              }}
            />
            <InstallAppButton/>{currentUser?.protegido===true&&<AccessDialog triggerClassName="h-9 border-white/30 bg-transparent px-3 text-xs font-semibold text-white hover:bg-white/10 hover:text-white"/>}<div className="max-w-40 text-center"><p className="truncate px-2 text-[11px] font-medium text-slate-200" title={currentUser?.nombre||currentUser?.usuario}>{currentUser?.nombre||currentUser?.usuario}</p><Button variant="ghost" className="h-8 text-white hover:bg-white/10 hover:text-white" onClick={() => { if(revista.saving)return;if(revista.dirty&&!window.confirm("Hay checks sin guardar. ¿Cerrar sesión y descartar este borrador de revista?"))return;revista.cancel();logout(); setAuthenticated(false); setCurrentUser(null); }}><LogOut className="h-4 w-4" /><span className="hidden sm:inline">Cerrar sesión</span></Button></div></div>
        </div>
      </header>

      <div className="mx-auto max-w-6xl px-4 py-7 sm:px-8 sm:py-10">
        {syncError&&<section role="alert" className="mb-5 rounded-xl border border-amber-300 bg-amber-50 p-4 text-sm text-amber-950">
          <p className="font-semibold">{syncError}</p>
          {retryDelay>0&&<p className="mt-1">Reintento automático en aproximadamente {Math.round(retryDelay/1000)} segundos mientras la app esté visible y conectada.</p>}
          {syncIssues.length>0&&<details className="mt-2" open={syncIssues.some(issue=>issue.resolution==="useInternalPerson")}><summary className="cursor-pointer font-medium">Ver pendientes y motivos ({syncIssues.length})</summary><ul className="mt-2 space-y-3">{syncIssues.map(issue=><li key={issue.id}><strong>{issue.label}:</strong> {issue.message}{issue.resolution==="useInternalPerson"&&<div className="mt-2"><Button type="button" variant="outline" size="sm" disabled={!!resolvingPerson||syncState==="syncing"} onClick={()=>void resolvePerson(issue)}>{resolvingPerson===issue.id?"COMPROBANDO PERSONA…":"USAR PERSONA DE SK ADMIN"}</Button></div>}</li>)}</ul></details>}
        </section>}
        {personResolutionError&&<p role="alert" className="mb-5 rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-800">{personResolutionError}</p>}
        {personResolutionNotice&&<p role="status" className="mb-5 rounded-xl border border-emerald-200 bg-emerald-50 p-4 text-sm text-emerald-900">{personResolutionNotice}</p>}
        <section className="mb-7" aria-label="Control de precintos">
          <div className="mb-3 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <button type="button" onClick={openSealHistory} className="flex items-center gap-3 text-left"><span className="grid h-11 w-11 place-items-center rounded-xl bg-[#f5b51b] text-[#0d2c3e]"><ShieldCheck className="h-6 w-6"/></span><span><strong className="block">CONTROL DE PRECINTOS</strong><span className="text-sm text-slate-600">{records.SELLOS?.length || 0} registros de seguridad</span></span></button>
          <Button type="button" variant="outline" onClick={openSealHistory} className="min-h-11 border-[#0d2c3e]/25 font-semibold text-[#0d2c3e]">VER REGISTROS DE PRECINTOS</Button>
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            {(["INDUGEL", "ANFO"] as const).map(material=>{const latest=latestPrecintos[material];const field=material==="INDUGEL"?"selloIndugel":"selloAnfo";return <article key={material} className="rounded-2xl border border-amber-200 bg-white p-5 shadow-sm">
              <button type="button" onClick={openSealHistory} className="block w-full text-left"><span className="block text-xs font-semibold uppercase tracking-wide text-slate-500">PRECINTO {material}</span><strong className="mt-2 block text-2xl tabular-nums text-[#0d2c3e]">{String(latest?.[field] ?? "—")}</strong></button>
              {latest&&<p className="mt-2 text-sm text-slate-500">{String(latest.fecha||"")}{latest.motivo?` · ${String(latest.motivo)}`:""}</p>}
              <div className="mt-4"><RecordDialog initialType="SELLOS" sealMaterial={material} onSaved={loadRecords} triggerLabel="REGISTRAR NUEVO PRECINTO" triggerClassName="h-11 w-full bg-[#0d2c3e] px-3 text-xs font-semibold text-white hover:bg-[#16445d]" /></div>
            </article>})}
          </div>
        </section>
        <section className="mb-7">
          <div>
            <p className="mb-1 text-center text-sm font-medium uppercase tracking-[0.14em] text-slate-500 sm:text-left">Inventario actual</p>
            <h1 className="text-center text-3xl font-semibold tracking-tight sm:text-left sm:text-4xl">EXPLOSIVOS Y ACCESORIOS</h1>
            <div className="mt-5 grid gap-2 [&>button]:w-full [&>button]:justify-center sm:flex sm:flex-wrap sm:[&>button]:w-auto"><RecordDialog initialType="INDUGEL" onSaved={async result=>{await loadRecords();if(result?.loteIngreso)setVerificationSignal(value=>value+1);}} triggerLabel="REGISTRAR INGRESOS" triggerClassName="h-12 bg-[#0d2c3e] px-5 font-semibold text-white hover:bg-[#16445d]"/><VerificationDialog records={records} onSaved={loadRecords} autoOpenSignal={verificationSignal}/><MovementDialog records={records} onSaved={loadRecords}/><Button type="button" variant={revistaActive?"default":"outline"} className="h-12 border-[#0d2c3e] px-5 font-semibold" aria-pressed={revistaActive} disabled={revista.saving||!revista.ready} onClick={async()=>{if(revistaActive){if(await revista.finish())setRevistaFilter("TODOS");}else{if(selected==="SELLOS")setSelected("INDUGEL");revista.begin();setRevistaFilter("TODOS");}}}>{revista.saving?"GUARDANDO…":revistaActive?"FINALIZAR REVISTA":"PASAR REVISTA"}</Button>{revistaActive&&<Button type="button" variant="outline" className="h-12 px-5 font-semibold" disabled={revista.saving} onClick={()=>{revista.cancel();setRevistaFilter("TODOS");}}>CANCELAR REVISTA</Button>}{currentUser?.rol==="ADMINISTRADOR"&&<CorrectionsDialog records={records} onChanged={loadRecords}/>}</div>
          </div>
        </section>

        <section className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4" aria-label="Clases de inventario">
          {modules.map(({ name, tone }) => {
            const available=(records[name]||[]).filter(record=>record.verificado!==false);
            const interior=available.filter(record=>record.ubicacion==="Polvorín interior de mina").length;
            const surface=available.filter(record=>record.ubicacion==="Polvorín superficie").length;
            const view=materialViews[name]||0;
            const location=materialLocations[name]||"surface";
            const locationCount=location==="all"?available.length:location==="interior"?interior:surface;
            return (
            <div key={name} className={`relative rounded-2xl border bg-white p-5 shadow-sm transition hover:-translate-y-0.5 hover:shadow-md ${selected === name ? "border-[#f5b51b] ring-2 ring-[#f5b51b]/20" : "border-slate-200"}`}>
              <button type="button" onClick={() => {setSelected(name);if(name!=="ANFO")setMaterialViews(current=>({...current,[name]:(view+1)%((name==="DETONADORES"||name==="MECHA DE SEGURIDAD")?3:2)}));}} className="group block w-full text-left" aria-label={`${name}. ${measureHint(name,view)}`}>
                {name==="DETONADORES"&&<span title="Material de manejo especial" className="absolute right-4 top-4 grid h-7 w-7 place-items-center rounded-full bg-yellow-100 text-yellow-700"><AlertTriangle className="h-4 w-4" aria-label="Precaución"/></span>}
                <span className="block pr-7 text-base font-bold leading-tight">{name}</span>
                <span className="mt-3 grid grid-cols-[5.25rem_1fr] items-stretch gap-3">
                  <span className={`module-icon module-icon-${tone}`}><MaterialIcon name={name}/></span>
                  <span className="grid content-center justify-items-end text-right">
                    <span className="text-xs font-semibold uppercase tracking-wide text-slate-500">Total</span>
                    <strong className="mt-1 text-2xl leading-none tabular-nums text-slate-950">{inventoryMeasure(name,available.length,view)}</strong>
                  </span>
                </span>
                <span className="mt-3 grid justify-items-center border-t border-slate-100 pt-2 text-center"><strong className="text-xl leading-none tabular-nums text-slate-950">{inventoryMeasure(name,locationCount,view)}</strong><span className="mt-1 text-xs font-bold tracking-[0.1em] text-slate-700">{inventoryUnit(name,view)}</span></span>
              </button>
              <div className="mt-4 rounded-xl border-2 border-[#0d2c3e]/20 bg-slate-100 p-1.5">
                <p className="mb-1.5 text-center text-[10px] font-bold uppercase tracking-widest text-[#0d2c3e]">UBICACIÓN</p>
                <div className="grid grid-cols-3 gap-1" role="group" aria-label={`Ubicación para ${name}`}>
                  {([{value:"all",label:"TODOS"},{value:"surface",label:"ALMACÉN"},{value:"interior",label:"POLVORÍN"}] as const).map(option=><button key={option.value} type="button" aria-pressed={location===option.value} onClick={()=>{setSelected(name);setMaterialLocations(current=>({...current,[name]:option.value}));}} className={`min-h-11 rounded-lg px-1 py-2 text-[10px] font-bold transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-500 ${location===option.value?"bg-[#0d2c3e] text-white shadow-md ring-2 ring-[#f5b51b]":"bg-white text-[#0d2c3e] hover:bg-slate-200"}`}>{option.label}</button>)}
                </div>
              </div>
            </div>
          )})}
        </section>

        <section ref={historySection} tabIndex={-1} aria-label={selected==="SELLOS"?"Historial de precintos":"Registros de inventario"} className="mt-7 scroll-mt-4 focus:outline-none">
          <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
            <div className="flex items-center justify-between border-b border-slate-200 px-5 py-4">
              <div><h2 className="text-lg font-semibold">{selected === "SELLOS" ? "REGISTROS DE NOVEDADES DE PRECINTOS" : selected}</h2><p className="text-sm text-slate-500">{selected === "SELLOS" ? "Registros disponibles" : `Registros en ${selectedLocationLabel}`}</p></div>
              <span className="rounded-full bg-slate-100 px-3 py-1 text-sm font-medium text-slate-600">{visibleRecords.length} registros</span>
            </div>
            {selected!=="SELLOS"&&<div className="flex flex-wrap items-center gap-2 border-b px-5 py-3"><Button type="button" variant="outline" size="sm" disabled={exporting||!visibleRecords.length||!revista.ready||revista.saving||revista.dirty} title={revista.dirty?"Finaliza la revista para exportar las marcas guardadas":undefined} onClick={()=>void exportInventory("excel")}>EXPORTAR EXCEL</Button><Button type="button" variant="outline" size="sm" disabled={exporting||!visibleRecords.length||!revista.ready||revista.saving||revista.dirty} title={revista.dirty?"Finaliza la revista para exportar las marcas guardadas":undefined} onClick={()=>void exportInventory("pdf")}>EXPORTAR PDF</Button></div>}
            {selected !== "SELLOS" && revistaActive && <div className="border-b border-amber-200 bg-amber-50/60 px-5 py-4">
              <div className="flex flex-wrap items-end gap-3">
                <label className="grid gap-1 text-sm font-semibold text-[#0d2c3e]">FECHA DE REVISTA<Input type="date" value={revista.date} disabled={revista.saving||revista.dirty} onChange={event => { revista.setDate(event.target.value); setRevistaFilter("TODOS"); }} className="w-auto bg-white" /></label>
                <label className="grid gap-1 text-sm font-semibold text-[#0d2c3e]">REVISTA<select value={revistaFilter} disabled={!revista.ready} onChange={event => setRevistaFilter(event.target.value)} className="h-10 rounded-md border bg-white px-3 text-sm"><option value="TODOS">TODOS</option><option value="MARCADOS">CON CHECK</option><option value="SIN_MARCAR">SIN CHECK</option></select></label>
                <p className="pb-2 text-sm text-slate-700" role="status">{revista.ready ? <><b>{checkedCount}</b> con check · <b>{selectedRecords.length - checkedCount}</b> sin check en los resultados</> : revista.date ? "Cargando revista…" : "Selecciona la fecha de revista"}{revista.saving && " · Guardando…"}</p>
              </div>
              <p className="mt-2 text-sm text-slate-600">Marca lo que encuentres. FINALIZAR REVISTA guarda los cambios por fecha en este dispositivo; CANCELAR REVISTA descarta el borrador y conserva las marcas anteriores. {revista.dirty&&"Hay cambios sin guardar. Finaliza o cancela antes de cambiar la fecha o exportar."}</p>
              {revista.error && <p role="alert" className="mt-2 text-sm font-medium text-red-700">{revista.error}</p>}
            </div>}
            {selected!=="SELLOS"&&<div className="border-b px-5 py-3">
              <div className="flex flex-wrap items-end gap-3">
                {inventoryOrder.map((order,index)=><div key={order.field} className="grid gap-1">
                  <span className="text-xs font-semibold text-slate-600">{index===0?"PRIMER CRITERIO":`LUEGO POR (${index+1})`}</span>
                  <Button type="button" variant="outline" size="sm"
                    aria-label={`${inventoryOrderLabels[order.field]}: orden ${order.direction==="ASC"?"ascendente":"descendente"}. Tocar para invertir`}
                    title={`Cambiar ${inventoryOrderLabels[order.field].toLowerCase()} a orden ${order.direction==="ASC"?"descendente":"ascendente"}`}
                    onClick={()=>setInventoryOrder(current=>current.map(item=>item.field===order.field?{...item,direction:item.direction==="ASC"?"DESC":"ASC"}:item))}
                    className="justify-between gap-3">
                    <span>{inventoryOrderLabels[order.field].toUpperCase()}</span>
                    <span aria-hidden="true" className="text-lg leading-none">{order.direction==="ASC"?"↑":"↓"}</span>
                  </Button>
                </div>)}
                <select aria-label="Agregar o quitar criterios de orden" value="" className="h-9 max-w-full rounded-md border bg-white px-3 text-sm font-medium" onChange={event=>{
                  const [action,field]=event.target.value.split(":") as [string,InventoryOrder];
                  if(!inventoryOrderOptions.includes(field))return;
                  setInventoryOrder(current=>action==="remove"?current.filter(item=>item.field!==field):current.some(item=>item.field===field)?current:[...current,{field,direction:"ASC"}]);
                }}>
                  <option value="" disabled>{inventoryOrder.length<inventoryOrderOptions.length?"+ AGREGAR CRITERIO":"EDITAR CRITERIOS"}</option>
                  {inventoryOrder.length<inventoryOrderOptions.length&&<optgroup label="Agregar criterio">{inventoryOrderOptions.filter(field=>!inventoryOrder.some(order=>order.field===field)).map(field=><option key={field} value={`add:${field}`}>{inventoryOrderLabels[field]}</option>)}</optgroup>}
                  {inventoryOrder.length>0&&<optgroup label="Quitar criterio">{inventoryOrder.map(order=><option key={order.field} value={`remove:${order.field}`}>Quitar {inventoryOrderLabels[order.field].toLowerCase()}</option>)}</optgroup>}
                </select>
              </div>
              <p className="mt-2 text-xs text-slate-500">{inventoryOrder.length?"Toca cada criterio para alternar ↑ ascendente / ↓ descendente. Se aplican de izquierda a derecha.":"Agrega un criterio para ordenar los registros."}</p>
              {inventoryOrder[0]?.field==="VENCIMIENTO"&&<p className="mt-1 text-xs text-slate-600">{inventoryOrder[0].direction==="ASC"?"Primero los vencidos, luego los próximos a vencer y al final los de vencimiento más lejano.":"Primero los de vencimiento más lejano, luego los próximos a vencer y al final los vencidos."} Los registros sin fecha válida quedan al final de la lista.</p>}
            </div>}
            <div role="search" aria-label="Buscar en el material seleccionado" className="min-w-0 border-b border-slate-200 bg-slate-50/70 px-4 py-3 sm:px-5">
              <div className="mb-2 flex items-center justify-between gap-2">
                <span className="text-xs font-semibold uppercase tracking-wide text-slate-600">Buscar y filtrar</span>
                <Dialog>
                  <DialogTrigger asChild><Button type="button" variant="ghost" size="icon" className="h-8 w-8 rounded-full text-[#0d2c3e]" aria-label="Información sobre los filtros del inventario" title="¿Para qué sirven estos filtros?"><Info className="h-5 w-5"/></Button></DialogTrigger>
                  <DialogContent className="sm:max-w-md">
                    <DialogHeader><DialogTitle>BUSCAR Y FILTRAR INVENTARIO</DialogTitle></DialogHeader>
                    <div className="space-y-3 text-sm text-slate-700">
                      <p><b>Buscar:</b> encuentra registros por serial, número de caja o lote.</p>
                      <p><b>Orden:</b> organiza los registros por ingreso, traslado, vencimiento o serial, sin ocultarlos. El segundo criterio resuelve los empates del primero.</p><p><b>Fecha exacta:</b> elige si deseas filtrar por ingreso, traslado o vencimiento y selecciona el día. Si queda vacía, muestra todas las fechas. En precintos filtra la fecha de la novedad.</p>
                      <p><b>Todos / Verificados / Pendientes:</b> muestra todos los registros o solo los que ya fueron verificados o están pendientes de verificación de ingreso.</p>
                      <p>Los filtros se aplican al material y al lugar seleccionados en las tarjetas de arriba: TODOS, Almacén o Polvorín. TODOS reúne los registros de ambos lugares.</p>
                    </div>
                  </DialogContent>
                </Dialog>
              </div>
              <div className={`grid min-w-0 grid-cols-2 items-end gap-2 ${selected==="SELLOS"?"md:grid-cols-[minmax(0,1fr)_12rem_12rem]":"lg:grid-cols-[minmax(0,1fr)_11rem_11rem_12rem]"}`}>
                <label className={`col-span-2 grid min-w-0 gap-1 text-xs font-semibold text-slate-600 ${selected==="SELLOS"?"md:col-span-1":"lg:col-span-1"}`}>
                  BUSCAR SERIAL, CAJA O LOTE
                  <span className="relative block min-w-0">
                    <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
                    <Input aria-label="Buscar registros" value={query} onChange={(event) => setQuery(event.target.value)} className="h-11 min-w-0 bg-white pl-10 text-base font-normal" placeholder="Buscar serial, caja o lote" />
                  </span>
                </label>
                {selected!=="SELLOS"&&<label className="grid min-w-0 gap-1 text-xs font-semibold text-slate-600">
                  FILTRAR POR FECHA DE
                  <select aria-label="Tipo de fecha para filtrar" value={dateFilterField} onChange={event=>{setDateFilterField(event.target.value as InventoryDateField);setDateFilter("");}} className="h-11 w-full min-w-0 rounded-md border bg-white px-2 text-base font-normal">
                    <option value="INGRESO">INGRESO</option><option value="TRASLADO">TRASLADO</option><option value="VENCIMIENTO">VENCIMIENTO</option>
                  </select>
                </label>}
                <div className="grid min-w-0 gap-1 text-xs font-semibold text-slate-600">
                  <label htmlFor="inventory-exact-date">{selected==="SELLOS"?"FECHA DE LA NOVEDAD":"FECHA EXACTA (OPCIONAL)"}</label>
                  <Input id="inventory-exact-date" type="date" value={dateFilter} onChange={event => setDateFilter(event.target.value)} aria-label={selected==="SELLOS"?"Filtrar por fecha de la novedad":`Filtrar por ${inventoryOrderLabels[dateFilterField].toLowerCase()}`} className="h-11 w-full min-w-0 max-w-full bg-white px-2 text-base font-normal" />
                </div>
                <label className={`${selected!=="SELLOS"?"col-span-2 lg:col-span-1 ":""}grid min-w-0 gap-1 text-xs font-semibold text-slate-600`}>
                  VERIFICACIÓN DE INGRESO
                  <select aria-label="Verificación de ingreso" value={verificationFilter} onChange={event => setVerificationFilter(event.target.value)} className="h-11 w-full min-w-0 rounded-md border bg-white px-2 text-base font-normal"><option value="TODOS">TODOS</option><option value="VERIFICADOS">VERIFICADOS</option><option value="PENDIENTES">PENDIENTES</option></select>
                </label>
              </div>
              {dateFilter&&<Button type="button" variant="ghost" size="sm" onClick={()=>setDateFilter("")} className="mt-2">LIMPIAR FILTRO DE FECHA</Button>}
            </div>
            {deletionNotice&&<p role="status" className="mx-5 mb-3 rounded-lg bg-emerald-50 p-3 text-sm text-emerald-800">{deletionNotice}</p>}
            {selected === "SELLOS" ? <SealHistory records={selectedRecords}/> : visibleRecords.length === 0 ? <div className="grid min-h-56 place-items-center px-6 py-10 text-center">
              <div><Archive className="mx-auto h-9 w-9 text-slate-300" /><p className="mt-3 font-medium">No hay registros de {selected === "SELLOS" ? "PRECINTOS" : `${selected} en ${selectedLocationLabel}`}</p><p className="mt-1 text-sm text-slate-500">{selected === "SELLOS" ? "Los precintos registrados aparecerán aquí." : revistaActive && revistaFilter === "SIN_MARCAR" ? "No quedan registros sin check entre los que coinciden con los filtros actuales." : "Se muestran los elementos que están actualmente en este lugar y coinciden con los filtros."}</p></div>
            </div> : <div className="divide-y divide-slate-100">{visibleRecords.map((record) => {const subtitle=selected==="SELLOS"?[record.selloIndugel?`Precinto Indugel: ${String(record.selloIndugel)}`:"",record.selloAnfo?`Precinto ANFO: ${String(record.selloAnfo)}`:"",record.fecha,record.motivo].filter(Boolean).join(" · "):selected==="MECHA DE SEGURIDAD"?`${String(record.cantidad||record.contenido||2)} bobinas`:String(record.loteProduccion||record.contenido||"");return <article key={String(record.id)} className="grid gap-3 px-5 py-4 sm:grid-cols-[1fr_auto] sm:items-center"><div><div className="flex flex-wrap items-center gap-2"><p className="font-semibold">{String(record.serial || record.cajaNumero || `Registro ${record.id}`)}</p>{record.verificado===false&&<span className="rounded-full bg-amber-100 px-2 py-0.5 text-xs font-semibold text-amber-800">PENDIENTE DE VERIFICAR</span>}</div>{subtitle&&<p className="text-sm text-slate-500">{subtitle}</p>}{selected!=="SELLOS"&&<p className="mt-1 text-xs text-slate-500">Ingreso: {String(record.fechaIngreso||"")} · Fabricación: {String(record.fechaFabricacion||record.fechaProduccion||"")} · Vencimiento: {String(record.fechaVencimiento||"")}{record.ubicacion==="Polvorín interior de mina"&&<> · Traslado al polvorín: {transferDate(record)?transferDate(record).slice(0,10):"Sin fecha registrada"}</>}</p>}</div>{selected!=="SELLOS"&&<div className="flex flex-wrap items-center gap-3 sm:justify-end">{revistaActive&&<label className={`flex min-h-12 cursor-pointer items-center gap-3 rounded-lg border px-3 py-2 text-sm font-semibold ${revista.checked(selected, record) ? "border-emerald-300 bg-emerald-50 text-emerald-800" : "border-slate-300 bg-white text-slate-700"}`}><Checkbox checked={revista.checked(selected, record)} disabled={!revista.ready || revista.saving} onCheckedChange={checked => void revista.toggle(selected, record, checked === true)} aria-label={`Revista ${revista.date}: ${String(record.serial || record.cajaNumero || record.id)}`} className="size-6 data-[state=checked]:border-emerald-700 data-[state=checked]:bg-emerald-700"/><span>{revista.checked(selected, record) ? "CON CHECK" : "SIN CHECK"}<span className="block text-xs font-normal">Revista {revista.date || "—"}</span></span></label>}<span className="flex items-center gap-2 text-sm text-slate-600"><MapPin className="h-4 w-4" />{String(record.ubicacion||"")}</span>{currentUser?.rol==="ADMINISTRADOR"&&<DeleteRecordDialog tipo={selected} record={record} disabled={revistaActive||syncState==="syncing"} onDeleted={()=>{setDeletionNotice(`${selected} · ${String(record.serial??record.cajaNumero??record.id)}: eliminación confirmada.`);void refreshLocalRecords();}}/>}</div>}</article>})}</div>}
          </div>
        </section>
      </div>
    </main>
  );
}

function ConnectionPending() {
  return <main className="grid min-h-screen place-items-center bg-slate-50 px-5"><section className="max-w-lg rounded-2xl border bg-white p-8 text-center shadow-sm"><ShieldCheck className="mx-auto h-11 w-11 text-[#0d2c3e]" /><h1 className="mt-4 text-2xl font-semibold">Servidor empresarial pendiente</h1><p className="mt-2 text-slate-600">La interfaz ya está preparada. Falta agregar en <b>public/config.js</b> la URL de Google Apps Script para habilitar el acceso y los registros.</p></section></main>;
}

function AccessForm({ bootstrap, onSuccess }: { bootstrap: boolean; onSuccess: (user: { usuario: string; nombre: string; rol: string }) => void }) {
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); setSaving(true); setError("");
    const data = Object.fromEntries(new FormData(event.currentTarget).entries());
    try {
      const result = bootstrap ? await createInitialAdmin(String(data.usuario), String(data.nombre), String(data.password)) : await login(String(data.usuario), String(data.password));
      onSuccess(result.usuario);
    } catch (cause) { setError(cause instanceof Error ? cause.message : "No se pudo iniciar sesión."); }
    finally { setSaving(false); }
  }
  return <main className="skLoginPage">
    <section className="skLoginCard">
      <div className="skLoginHero fullTitle">
        <h1>CONTROL EXPLOSIVOS SK</h1>
        <img src="/controles-varios-sk/logo-mecha-512.png?v=20261212-1" alt="" width={144} height={144} className="skLoginLogo" />
      </div>
      <p className="skLoginIntro">{bootstrap ? "Crear administrador inicial" : "INICIAR SESIÓN"}</p>
      <form onSubmit={submit}>{bootstrap && <label className="block text-sm font-medium">NOMBRE COMPLETO<Input name="nombre" required className="mt-1.5" /></label>}<label className="block text-sm font-medium">USUARIO<Input name="usuario" required autoComplete="username" className="mt-1.5" /></label><label className="block text-sm font-medium">CONTRASEÑA<Input name="password" type="password" required minLength={8} autoComplete={bootstrap ? "new-password" : "current-password"} className="mt-1.5" /></label>{error && <p className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p>}<Button className="h-11 w-full bg-[#0d2c3e]" disabled={saving}>{saving && <Loader2 className="h-4 w-4 animate-spin" />}{bootstrap ? "CREAR ADMINISTRADOR" : "INGRESAR"}</Button></form>
      <UpdateAppButton login blocked={saving ? "Espera a que termine el inicio de sesión." : undefined} />
    </section>
  </main>;
}

