"use client";

import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { CheckCircle2, Download, Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { checkAppUpdate } from "@/lib/app-update";

const root = "/controles-varios-sk/";
const AppUpdateContext = createContext<{ ready: boolean; check: () => Promise<void> } | null>(null);

export function OfflineShell({ children }: { children: ReactNode }) {
  const [ready, setReady] = useState(false);
  const inFlight = useRef<Promise<void> | null>(null);

  const check = useCallback(() => {
    if (inFlight.current) return inFlight.current;
    const request = async () => {
      if (!navigator.onLine) throw new Error("Conéctate a internet para buscar actualizaciones.");
      if (!navigator.serviceWorker) throw new Error("Este navegador no admite la actualización de la app. Abre Explosivos en Chrome, Edge o Safari.");
      const workers = navigator.serviceWorker;
      const existing = await workers.getRegistration(root);
      const registration = existing?.scope === new URL(root, window.location.origin).href
        ? existing
        : await workers.register(root + "sw.js", { updateViaCache: "none" });
      const result = await checkAppUpdate(registration, workers);
      if (result === "ready") setReady(true);
    };
    inFlight.current = request().finally(() => { inFlight.current = null; });
    return inFlight.current;
  }, []);

  useEffect(() => {
    if (!navigator.serviceWorker) return;
    const workers = navigator.serviceWorker;
    let previous = workers.controller;
    const changed = () => {
      if (previous && workers.controller && previous !== workers.controller) setReady(true);
      previous = workers.controller;
    };
    const prepare = () => { void check().catch(() => undefined); };
    workers.addEventListener("controllerchange", changed);
    window.addEventListener("online", prepare);
    prepare();
    return () => {
      workers.removeEventListener("controllerchange", changed);
      window.removeEventListener("online", prepare);
    };
  }, [check]);

  return <AppUpdateContext.Provider value={{ ready, check }}>{children}</AppUpdateContext.Provider>;
}

type UpdateButtonProps = {
  login?: boolean;
  blocked?: string;
  beforeReload?: () => Promise<boolean>;
};

export function UpdateAppButton({ login, blocked, beforeReload }: UpdateButtonProps) {
  const update = useContext(AppUpdateContext)!;
  const [open, setOpen] = useState(false);
  const [checking, setChecking] = useState(false);
  const [applying, setApplying] = useState(false);
  const [error, setError] = useState("");

  async function search() {
    setOpen(true);
    setError("");
    if (update.ready || checking) return;
    setChecking(true);
    try {
      await update.check();
    } catch {
      setError(!navigator.onLine
        ? "Conéctate a internet para buscar actualizaciones."
        : !navigator.serviceWorker
          ? "Este navegador no admite actualizaciones. Abre Explosivos en Chrome, Edge o Safari."
          : "No se pudo comprobar la versión. Revisa la conexión y vuelve a intentarlo.");
    } finally {
      setChecking(false);
    }
  }

  async function apply() {
    if (blocked || applying || !update.ready) return;
    setApplying(true);
    setError("");
    try {
      if (beforeReload && !(await beforeReload())) {
        setError("Hay registros sin sincronizar. Revisa los pendientes e inténtalo de nuevo.");
        return;
      }
      window.location.reload();
    } catch {
      setError("No se pudieron comprobar los pendientes. Tus registros se conservan en el dispositivo.");
    } finally {
      setApplying(false);
    }
  }

  const buttonClass = login
    ? "mt-3 h-11 w-full rounded-lg border border-slate-300 bg-white text-sm text-[#102f45] hover:bg-slate-50"
    : "h-9 rounded-lg border border-white/40 bg-transparent px-3 text-xs text-white hover:bg-white/10";
  const message = applying ? "Comprobando y sincronizando registros pendientes…"
    : update.ready ? error || blocked || "La nueva versión está lista. La app se volverá a abrir al aplicar la actualización."
    : checking ? "Buscando actualizaciones…" : error || "Ya tienes la última versión de Explosivos.";

  return (
    <>
      <Button type="button" onClick={() => void search()} aria-haspopup="dialog"
        className={buttonClass + " font-semibold" + (update.ready ? " border-amber-400 bg-amber-300 text-slate-950 hover:bg-amber-200" : "")}>
        <Download aria-hidden="true" />ACTUALIZAR APP
        {update.ready && <span className="sr-only">Actualización lista</span>}
      </Button>
      <Dialog open={open} onOpenChange={value => { if (!applying) setOpen(value); }}>
        <DialogContent className="bg-white text-slate-950 sm:max-w-sm" showCloseButton={!applying}>
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              {checking || applying ? <Loader2 className="size-5 animate-spin" /> :
                update.ready || error ? <Download className="size-5" /> : <CheckCircle2 className="size-5 text-emerald-700" />}
              Actualizar app
            </DialogTitle>
            <DialogDescription role="status" className="pt-2 text-base text-slate-700">{message}</DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button type="button" variant={update.ready || error ? "outline" : "default"} disabled={applying}
              onClick={() => setOpen(false)}>{update.ready ? "Ahora no" : "Cerrar"}</Button>
            {update.ready && (
              <Button type="button" disabled={Boolean(blocked) || applying} onClick={() => void apply()}>
                Aplicar actualización
              </Button>
            )}
            {!update.ready && error && <Button type="button" onClick={() => void search()}>Reintentar</Button>}
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
