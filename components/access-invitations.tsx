"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Check, Copy, Link2, Search } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  type AccessPerson,
  type AccessRole,
  type AccessUser,
  searchAccessPeople,
} from "@/lib/backend";

export const expiryFormat = new Intl.DateTimeFormat("es-CO", {
  dateStyle: "short",
  timeStyle: "short",
  timeZone: "America/Bogota",
});

export type IssuedLink = { id: string; url: string; expiresAt: string; nombre: string; usuario: string };

export function PrivateLink({ link, onDone }: { link: IssuedLink; onDone: () => void }) {
  const field = useRef<HTMLInputElement>(null);
  const [copy, setCopy] = useState<"idle" | "done" | "manual">("idle");

  useEffect(() => {
    field.current?.scrollIntoView({ block: "nearest" });
  }, []);

  async function copyLink() {
    try {
      await navigator.clipboard.writeText(link.url);
      setCopy("done");
    } catch {
      field.current?.focus();
      field.current?.select();
      setCopy("manual");
    }
  }

  return (
    <section className="min-w-0 space-y-2 rounded-xl border border-emerald-200 bg-emerald-50 p-3 text-sm">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 role="status" className="font-semibold text-emerald-900">Enlace para {link.nombre} · {link.usuario}</h3>
        <Button type="button" variant="outline" size="sm" onClick={onDone}>Volver a buscar</Button>
      </div>
      <p>Compártelo solo con este funcionario para que elija su contraseña en privado.</p>
      <div className="flex flex-wrap gap-2">
        <Input ref={field} readOnly aria-label="Enlace de acceso para copiar" value={link.url}
          className="min-w-40 flex-1 bg-white" onFocus={event => event.target.select()}
          onClick={event => event.currentTarget.select()} />
        <Button type="button" onClick={() => void copyLink()}>
          {copy === "done" ? <><Check />Copiado</> : <><Copy />Copiar enlace</>}
        </Button>
      </div>
      {copy === "manual" && <p role="status">Copia el enlace seleccionado en el campo.</p>}
      <p className="text-slate-700">Un solo uso · 24 horas · Vence el {expiryFormat.format(new Date(link.expiresAt))} (hora de Colombia).</p>
    </section>
  );
}

const documentKey = (value: string) => value.normalize("NFKC").replace(/[.\s-]/g, "").toUpperCase();

type InviteProps = {
  users: AccessUser[];
  busy: boolean;
  generating: boolean;
  onInvite: (person: AccessPerson, role: AccessRole) => void;
  onReset: (user: AccessUser) => void;
  onChange: () => void;
};

export function AccessInvitations({ users, busy, generating, onInvite, onReset, onChange }: InviteProps) {
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<Awaited<ReturnType<typeof searchAccessPeople>> | null>(null);
  const [selected, setSelected] = useState<AccessPerson | null>(null);
  const [role, setRole] = useState<AccessRole>("OPERADOR");
  const [searching, setSearching] = useState(false);
  const [error, setError] = useState("");
  const version = useRef(0);
  const timer = useRef<number | undefined>(undefined);

  const search = useCallback(async (text: string) => {
    window.clearTimeout(timer.current);
    if (text.trim().length < 2) return;
    const current = ++version.current;
    setSearching(true);
    setResults(null);
    setError("");
    try {
      const result = await searchAccessPeople(text.trim());
      if (current === version.current) setResults(result);
    } catch (cause) {
      if (current === version.current) {
        setError(cause instanceof Error ? cause.message : "No se pudo consultar Personal de SK Web.");
      }
    } finally {
      if (current === version.current) setSearching(false);
    }
  }, []);

  useEffect(() => () => {
    window.clearTimeout(timer.current);
    ++version.current;
  }, []);

  function editQuery(text: string) {
    // Invalidate the previous response immediately, even during the typing delay.
    ++version.current;
    window.clearTimeout(timer.current);
    setQuery(text);
    setResults(null);
    setSearching(false);
    setError("");
    setSelected(null);
    setRole("OPERADOR");
    onChange();
    if (text.trim().length >= 2) timer.current = window.setTimeout(() => void search(text), 450);
  }

  const existing = selected && users.find(user => user.personId === selected.id
    || documentKey(user.documento || "") === documentKey(selected.documento)
    || documentKey(user.usuario) === documentKey(selected.documento));

  return (
    <section aria-labelledby="invite-heading" className="min-w-0 space-y-3 rounded-xl border bg-slate-50 p-3 sm:p-4">
      <h3 id="invite-heading" className="font-semibold text-primary">Invitar desde Personal de SK Web</h3>
      {!selected ? (
        <>
          <form onSubmit={event => { event.preventDefault(); if (!searching) void search(query); }}>
            <label htmlFor="invite-person" className="text-sm font-medium">Nombre o documento</label>
            <div className="mt-1 flex gap-2">
              <Input id="invite-person" type="search" value={query} minLength={2} maxLength={100}
                placeholder="Mínimo 2 caracteres" autoComplete="off" className="bg-white"
                onChange={event => editQuery(event.target.value)} />
              <Button type="submit" disabled={searching || query.trim().length < 2}>
                <Search className="hidden sm:block" />Buscar
              </Button>
            </div>
          </form>
          {searching && <p role="status" className="text-sm">Consultando Personal de SK Web…</p>}
          {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
          {results && (
            <>
              <p role="status" className="text-sm text-slate-700">
                Personal de SK Web · {results.total} {results.total === 1 ? "activo" : "activos"} · {results.matches === 0
                  ? "Sin coincidencias"
                  : results.matches > results.people.length
                    ? `Se muestran ${results.people.length} de ${results.matches} coincidencias. Precisa la búsqueda.`
                    : `${results.matches} ${results.matches === 1 ? "coincidencia" : "coincidencias"}`}
              </p>
              {results.people.length > 0 && (
                <ul aria-label="Funcionarios encontrados" className="max-h-52 divide-y overflow-y-auto rounded-md border bg-white">
                  {results.people.map(person => (
                    <li key={person.id}>
                      <button type="button" className="flex min-h-11 w-full flex-wrap items-center justify-between gap-x-3 px-3 py-2 text-left text-sm hover:bg-slate-100"
                        onClick={() => { setSelected(person); onChange(); }}>
                        <strong>{person.nombre}</strong><span>{person.documento}</span>
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </>
          )}
        </>
      ) : (
        <>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-sm"><strong>{selected.nombre}</strong> · {selected.documento}</p>
            <Button type="button" size="sm" variant="outline" disabled={busy} onClick={() => editQuery("")}>Cambiar funcionario</Button>
          </div>
          {existing ? (
            <p className="text-sm">Ya tiene acceso como {existing.rol} con el usuario {existing.usuario}.
              {!existing.activo && " Actívalo en Accesos registrados para generar un enlace."}
              {existing.protegido && " Esta es la cuenta principal."}
            </p>
          ) : (
            <label className="block text-sm font-medium">Rol en Explosivos
              <select value={role} disabled={busy} onChange={event => { setRole(event.target.value as AccessRole); onChange(); }}
                className="mt-1 block h-10 w-full rounded-md border bg-white px-3">
                <option value="OPERADOR">OPERADOR</option>
                <option value="ADMINISTRADOR">ADMINISTRADOR</option>
              </select>
            </label>
          )}
          {(!existing || (existing.activo && !existing.protegido)) && (
            <div className="flex flex-wrap items-center gap-2">
              <Button type="button" disabled={busy} onClick={() => existing ? onReset(existing) : onInvite(selected, role)}>
                <Link2 />{generating ? "Generando…" : "Generar enlace"}
              </Button>
              <p className="flex-1 basis-52 text-sm text-slate-600">
                {existing ? "El funcionario podrá cambiar su contraseña en privado." : "El funcionario creará su contraseña en privado."}
              </p>
            </div>
          )}
        </>
      )}
    </section>
  );
}
