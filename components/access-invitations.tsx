"use client";

import { type FormEvent, useCallback, useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  type AccessInvitation,
  type AccessPerson,
  type AccessRole,
  buildAccessInvitationUrl,
  createAccessInvitation,
  listAccessInvitations,
  revokeAccessInvitation,
  searchAccessPeople,
} from "@/lib/backend";

const dateFormat = new Intl.DateTimeFormat("es-CO", {
  dateStyle: "short",
  timeStyle: "short",
  timeZone: "America/Bogota",
});

type IssuedLink = { url: string; person: AccessPerson; expiresAt: string };

export function AccessInvitations() {
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<AccessPerson[] | null>(null);
  const [selected, setSelected] = useState<AccessPerson | null>(null);
  const [role, setRole] = useState<AccessRole>("OPERADOR");
  const [searching, setSearching] = useState(false);
  const [issued, setIssued] = useState<IssuedLink | null>(null);
  const [copied, setCopied] = useState(false);
  const [manualCopy, setManualCopy] = useState(false);
  const [error, setError] = useState("");
  const [pending, setPending] = useState<AccessInvitation[] | null>(null);
  const [listError, setListError] = useState("");
  const [busy, setBusy] = useState(false);
  const searchVersion = useRef(0);
  const listVersion = useRef(0);
  const mutation = useRef(false);

  const refresh = useCallback((signal?: AbortSignal) => {
    const version = ++listVersion.current;
    return listAccessInvitations().then(
      invites => {
        if (signal?.aborted || version !== listVersion.current) return;
        setPending(invites);
        setListError("");
      },
      (error: unknown) => {
        if (signal?.aborted || version !== listVersion.current) return;
        setListError(error instanceof Error ? error.message : "No se pudieron consultar los enlaces.");
      },
    );
  }, []);

  useEffect(() => {
    const request = new AbortController();
    void refresh(request.signal);
    return () => request.abort();
  }, [refresh]);

  function editQuery(value: string) {
    ++searchVersion.current;
    setQuery(value);
    setResults(null);
    setSearching(false);
    setSelected(null);
    setRole("OPERADOR");
    setIssued(null);
    setCopied(false);
    setManualCopy(false);
    setError("");
  }

  async function search(event: FormEvent) {
    event.preventDefault();
    if (query.trim().length < 2 || mutation.current) return;
    const version = ++searchVersion.current;
    setSearching(true);
    setResults(null);
    setError("");
    try {
      const people = await searchAccessPeople(query.trim());
      if (version === searchVersion.current) setResults(people);
    } catch (e) {
      if (version === searchVersion.current) {
        setError(e instanceof Error ? e.message : "No se pudo consultar Personal de SK Web.");
      }
    } finally {
      if (version === searchVersion.current) setSearching(false);
    }
  }

  async function generate() {
    if (!selected || mutation.current || issued) return;
    mutation.current = true;
    setBusy(true);
    setError("");
    try {
      const invite = await createAccessInvitation(selected, role);
      setIssued({ url: buildAccessInvitationUrl(invite.token), person: selected, expiresAt: invite.expiresAt });
      setCopied(false);
      setManualCopy(false);
    } catch (e) {
      setError(e instanceof Error ? e.message : "No se pudo generar el enlace.");
    } finally {
      mutation.current = false;
      setBusy(false);
      void refresh();
    }
  }

  async function copyLink() {
    if (!issued) return;
    const version = searchVersion.current;
    try {
      await navigator.clipboard.writeText(issued.url);
      if (version !== searchVersion.current) return;
      setCopied(true);
      setManualCopy(false);
      setError("");
    } catch {
      if (version !== searchVersion.current) return;
      setManualCopy(true);
      setCopied(false);
      setError("Copia el enlace del campo seleccionado.");
    }
  }

  async function revoke(invite: AccessInvitation) {
    if (mutation.current || !window.confirm(`¿Revocar el enlace de ${invite.nombre} (${invite.documento})?`)) return;
    mutation.current = true;
    setBusy(true);
    setListError("");
    try {
      await revokeAccessInvitation(invite.id);
      setPending(current => current?.filter(item => item.id !== invite.id) ?? null);
      if (issued?.person.documento === invite.documento) {
        ++searchVersion.current;
        setIssued(null);
        setCopied(false);
        setManualCopy(false);
      }
      void refresh();
    } catch (e) {
      setListError(e instanceof Error ? e.message : "No se pudo revocar el enlace.");
    } finally {
      mutation.current = false;
      setBusy(false);
    }
  }

  return (
    <>
      <section aria-labelledby="invite-heading" className="space-y-3 rounded-xl border bg-slate-50 p-4">
        <h3 id="invite-heading" className="font-semibold">INVITAR DESDE PERSONAL DE SK WEB</h3>
        {!selected && (
          <form onSubmit={search}>
            <label htmlFor="invite-person" className="text-sm font-medium">Nombre o documento</label>
            <div className="mt-1 flex gap-2">
              <Input id="invite-person" type="search" value={query} minLength={2} maxLength={100}
                placeholder="Escribe al menos 2 caracteres" autoComplete="off" className="bg-white"
                onChange={event => editQuery(event.target.value)} />
              <Button type="submit" variant="outline" disabled={busy || searching || query.trim().length < 2}>
                {searching ? "Buscando…" : "Buscar"}
              </Button>
            </div>
          </form>
        )}
        {!selected && results && (
          results.length ? (
            <ul aria-label="Funcionarios encontrados" className="max-h-48 overflow-y-auto rounded-md border bg-white">
              {results.map(person => (
                <li key={person.id}>
                  <button type="button" className="block w-full border-b px-3 py-2 text-left text-sm hover:bg-slate-100"
                    onClick={() => { setSelected(person); setError(""); }}>
                    <strong>{person.nombre}</strong> · {person.documento}
                  </button>
                </li>
              ))}
            </ul>
          ) : <p role="status" className="text-sm">No se encontraron funcionarios activos.</p>
        )}
        {selected && (
          <>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="text-sm"><strong>{selected.nombre}</strong> · {selected.documento}</p>
              <Button type="button" size="sm" variant="outline" disabled={busy} onClick={() => editQuery("")}>
                Cambiar funcionario
              </Button>
            </div>
            {!issued && (
              <div className="flex flex-wrap items-end gap-2">
                <label className="grow text-sm font-medium">Rol en Explosivos
                  <select value={role} disabled={busy} onChange={event => setRole(event.target.value as AccessRole)}
                    className="mt-1 block h-9 w-full rounded-md border bg-white px-3">
                    <option value="OPERADOR">OPERADOR</option>
                    <option value="ADMINISTRADOR">ADMINISTRADOR</option>
                  </select>
                </label>
                <Button type="button" disabled={busy} onClick={() => void generate()} className="bg-[#0d2c3e]">
                  Generar enlace
                </Button>
              </div>
            )}
          </>
        )}
        {issued && (
          <div className="space-y-2">
            <p role="status" className="text-sm">Enlace de un solo uso (24 horas) para {issued.person.nombre}. Vence el {dateFormat.format(new Date(issued.expiresAt))} (hora Colombia).</p>
            <div className="flex flex-wrap gap-2">
              {manualCopy && (
                <Input aria-label="Enlace de invitación para copiar" readOnly autoFocus value={issued.url}
                  className="min-w-40 flex-1 bg-white" onFocus={event => event.target.select()} />
              )}
              <Button type="button" variant="outline" onClick={() => void copyLink()}>{copied ? "Copiado" : "Copiar enlace"}</Button>
            </div>
          </div>
        )}
        {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
      </section>
      <section aria-labelledby="pending-invites-heading" className="space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 id="pending-invites-heading" className="text-sm font-semibold">ENLACES PENDIENTES</h3>
          <Button type="button" size="sm" variant="ghost" disabled={busy} onClick={() => void refresh()}>Actualizar</Button>
        </div>
        {listError && <p role="alert" className="text-sm text-red-700">{listError}</p>}
        {!pending && !listError && <p role="status" className="text-sm">Consultando enlaces…</p>}
        {pending?.length === 0 && <p className="text-sm text-slate-600">Sin enlaces pendientes.</p>}
        {pending?.map(invite => (
          <div key={invite.id} className="flex flex-wrap items-center justify-between gap-2 rounded-xl border p-3">
            <div className="text-sm">
              <p><strong>{invite.nombre}</strong> · {invite.documento}</p>
              <p className="text-slate-600">{invite.rol} · Vence el {dateFormat.format(new Date(invite.expiresAt))}</p>
            </div>
            <Button type="button" variant="outline" size="sm" disabled={busy} onClick={() => void revoke(invite)}>Revocar</Button>
          </div>
        ))}
      </section>
    </>
  );
}
