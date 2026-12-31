"use client";

import { type FormEvent, useCallback, useEffect, useRef, useState } from "react";
import { KeyRound, Link2, RefreshCw, Trash2, Users } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { AccessInvitations, expiryFormat, type IssuedLink, PrivateLink } from "@/components/access-invitations";
import {
  type AccessInvitation, type AccessUser,
  buildAccessInvitationUrl, createAccessInvitation, createPasswordInvitation, deleteUserAccess,
  listAccessInvitations, listUsers, resetUserPassword, revokeAccessInvitation, setUserActive,
} from "@/lib/backend";

export function AccessDialog({ triggerClassName }: { triggerClassName?: string }) {
  const [open, setOpen] = useState(false);
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button variant="outline" className={triggerClassName || "h-12 border-primary px-5 font-semibold text-primary"}>
          <Users />ACCESOS
        </Button>
      </DialogTrigger>
      <DialogContent className="max-h-[92dvh] grid-cols-1 overflow-y-auto bg-white p-4 text-primary [overflow-wrap:anywhere] sm:max-w-2xl sm:p-6">
        <DialogHeader className="pr-6 text-left">
          <DialogTitle>Administrar accesos</DialogTitle>
          <DialogDescription className="text-slate-600">
            Solo se gestionan accesos a Explosivos. Personal de SK Web se consulta en modo de lectura.
          </DialogDescription>
        </DialogHeader>
        {open && <AccessManager />}
      </DialogContent>
    </Dialog>
  );
}

type Feedback = { target: string; message: string; error?: boolean };
const errorText = (error: unknown) => error instanceof Error ? error.message : "No se pudo completar la operación.";

function AccessManager() {
  const [users, setUsers] = useState<AccessUser[]>([]);
  const [pending, setPending] = useState<AccessInvitation[]>([]);
  const [usersError, setUsersError] = useState("");
  const [pendingError, setPendingError] = useState("");
  const [issued, setIssued] = useState<IssuedLink | null>(null);
  const [feedback, setFeedback] = useState<Feedback | null>(null);
  const [changingPassword, setChangingPassword] = useState(false);
  const [loading, setLoading] = useState(true);
  const [working, setWorking] = useState("");
  const mutation = useRef(false);
  const version = useRef(0);
  const busy = Boolean(working);

  const refresh = useCallback(async () => {
    const current = ++version.current;
    setLoading(true);
    const [accounts, invitations] = await Promise.allSettled([listUsers(), listAccessInvitations()]);
    if (current !== version.current) return;
    if (accounts.status === "fulfilled") {
      setUsers(accounts.value);
      setUsersError("");
    } else setUsersError(errorText(accounts.reason));
    if (invitations.status === "fulfilled") {
      setPending(invitations.value);
      setPendingError("");
      setIssued(link => link && invitations.value.some(item => item.id === link.id) ? link : null);
    } else setPendingError(errorText(invitations.reason));
    setLoading(false);
  }, []);

  useEffect(() => {
    void refresh();
    return () => { ++version.current; };
  }, [refresh]);

  async function run(target: string, operation: () => Promise<void>) {
    if (mutation.current) return;
    mutation.current = true;
    ++version.current;
    setWorking(target);
    setFeedback(null);
    try {
      await operation();
    } catch (error) {
      setFeedback({ target, message: errorText(error), error: true });
    } finally {
      mutation.current = false;
      setWorking("");
      void refresh();
    }
  }

  function generate(target: string, nombre: string, usuario: string, create: () => ReturnType<typeof createAccessInvitation>) {
    void run(target, async () => {
      const { id, token, expiresAt } = await create();
      setIssued({ id, url: buildAccessInvitationUrl(token), nombre, usuario, expiresAt });
    });
  }

  function remove(user: AccessUser) {
    const confirmed = window.confirm(
      `¿Eliminar el acceso de ${user.nombre} (${user.usuario}) a Explosivos?\n\nSe anularán sus sesiones del servidor y enlaces pendientes. Se conservan su ficha de Personal de SK Web y el historial de operaciones.`
    );
    if (!confirmed) return;
    void run("account:" + user.usuario, async () => {
      await deleteUserAccess(user);
      setUsers(rows => rows.filter(row => row.usuario !== user.usuario));
      setPending(rows => rows.filter(row => (row.usuario || row.documento) !== user.usuario));
      setIssued(link => link?.usuario === user.usuario ? null : link);
      setFeedback({ target: "accounts", message: `Se eliminó el acceso de ${user.nombre} a Explosivos.` });
    });
  }

  function toggle(user: AccessUser) {
    void run("account:" + user.usuario, async () => {
      await setUserActive(user, !user.activo);
      setUsers(rows => rows.map(row => row.usuario === user.usuario ? { ...row, activo: !user.activo } : row));
      if (user.activo) {
        setIssued(link => link?.usuario === user.usuario ? null : link);
        setPending(rows => rows.filter(row => (row.usuario || row.documento) !== user.usuario));
      }
    });
  }

  function revoke(invite: AccessInvitation) {
    if (!window.confirm(`¿Revocar el enlace de ${invite.nombre} (${invite.usuario || invite.documento})?`)) return;
    void run("pending", async () => {
      await revokeAccessInvitation(invite.id);
      setIssued(link => link?.id === invite.id ? null : link);
      setPending(rows => rows.filter(row => row.id !== invite.id));
    });
  }

  function changePassword(event: FormEvent<HTMLFormElement>, user: AccessUser) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const password = String(data.get("password") || "");
    if (password.trim() !== password || password !== data.get("confirm")) {
      setFeedback({ target: "account:" + user.usuario, message: "Las contraseñas deben coincidir y no tener espacios al principio ni al final.", error: true });
      return;
    }
    void run("account:" + user.usuario, async () => {
      await resetUserPassword(user.usuario, password);
      setChangingPassword(false);
      setFeedback({ target: "account:" + user.usuario, message: "Tu contraseña se actualizó." });
    });
  }

  function notice(target: string) {
    if (feedback?.target !== target) return null;
    return <p role={feedback.error ? "alert" : "status"} className={feedback.error ? "text-sm text-red-700" : "text-sm text-emerald-800"}>{feedback.message}</p>;
  }

  return (
    <>
      {issued ? (
        <PrivateLink key={issued.id} link={issued} onDone={() => setIssued(null)} />
      ) : (
        <AccessInvitations users={users} busy={busy} generating={working === "new"}
          onChange={() => setFeedback(prev => prev?.target === "new" ? null : prev)}
          onInvite={(person, role) => generate("new", person.nombre, person.documento, () => createAccessInvitation(person, role))}
          onReset={user => generate("new", user.nombre, user.usuario, () => createPasswordInvitation(user))} />
      )}
      {notice("new")}
      <section aria-labelledby="pending-heading" className="space-y-2 text-sm">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 id="pending-heading" className="font-semibold">Enlaces pendientes{!pendingError && !loading && ` (${pending.length})`}</h3>
          <Button type="button" size="sm" variant="ghost" disabled={busy || loading} onClick={() => void refresh()}>
            <RefreshCw className={loading ? "animate-spin" : ""} />{loading ? "Actualizando…" : "Actualizar"}
          </Button>
        </div>
        {pendingError && <p role="alert" className="text-red-700">{pendingError}</p>}
        {notice("pending")}
        {pending.length > 0 && <p className="text-slate-600">Generar otro enlace para la misma cuenta invalida el anterior.</p>}
        {pending.map(invite => (
          <div key={invite.id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border p-3">
            <div>
              <p><strong>{invite.nombre}</strong> · {invite.usuario || invite.documento}</p>
              <p className="text-slate-600">{invite.kind === "reset" ? "Cambio de contraseña" : invite.rol} · Vence el {expiryFormat.format(new Date(invite.expiresAt))}</p>
            </div>
            <Button type="button" variant="outline" size="sm" disabled={busy} onClick={() => revoke(invite)}>Revocar</Button>
          </div>
        ))}
      </section>
      <section aria-labelledby="accounts-heading" className="space-y-2 text-sm">
        <h3 id="accounts-heading" className="font-semibold">Accesos registrados</h3>
        <p className="text-slate-600">Genera un enlace para que cada usuario cambie su contraseña en privado.</p>
        {usersError && <p role="alert" className="text-red-700">{usersError}</p>}
        {notice("accounts")}
        {users.map(user => (
          <div key={user.usuario} role="group" aria-label={`Acceso de ${user.nombre} (${user.usuario})`} className="space-y-2 rounded-lg border p-3">
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div>
                <p className="font-semibold">{user.nombre}</p>
                <p className="text-slate-600">{user.usuario} · {user.rol}</p>
              </div>
              <span className={user.activo ? "text-emerald-800" : "text-amber-800"}>
                {user.protegido ? "Cuenta principal" : user.activo ? "Activo" : "Inactivo"}
              </span>
            </div>
            {user.protegido ? (
              changingPassword ? (
                <form className="space-y-2" onSubmit={event => changePassword(event, user)}>
                  <label className="block">Nueva contraseña (mínimo 8 caracteres)
                    <Input type="password" name="password" required minLength={8} autoComplete="new-password" disabled={busy} />
                  </label>
                  <label className="block">Confirmar contraseña
                    <Input type="password" name="confirm" required minLength={8} autoComplete="new-password" disabled={busy} />
                  </label>
                  <div className="flex flex-wrap gap-2">
                    <Button type="submit" disabled={busy}>Guardar</Button>
                    <Button type="button" variant="outline" disabled={busy} onClick={() => { setChangingPassword(false); setFeedback(null); }}>Cancelar</Button>
                  </div>
                </form>
              ) : (
                <Button type="button" variant="outline" disabled={busy} onClick={() => { setChangingPassword(true); setFeedback(null); }}>
                  <KeyRound />Cambiar mi contraseña
                </Button>
              )
            ) : (
              <div className="flex flex-wrap gap-2">
                {user.activo && (
                  <Button type="button" variant="outline" disabled={busy || issued?.usuario === user.usuario}
                    onClick={() => generate("link:" + user.usuario, user.nombre, user.usuario, () => createPasswordInvitation(user))}>
                    <Link2 />{working === "link:" + user.usuario ? "Generando…" : "Generar enlace"}
                  </Button>
                )}
                <Button type="button" variant={user.activo ? "outline" : "default"} disabled={busy} onClick={() => toggle(user)}>
                  {user.activo ? "Desactivar" : "Activar"}
                </Button>
                <Button type="button" variant="outline" className="border-red-200 text-red-700 hover:bg-red-50 hover:text-red-800"
                  disabled={busy} onClick={() => remove(user)}>
                  <Trash2 />Eliminar acceso
                </Button>
              </div>
            )}
            {working === "account:" + user.usuario && <p role="status">Guardando…</p>}
            {notice("account:" + user.usuario)}
            {notice("link:" + user.usuario)}
          </div>
        ))}
      </section>
    </>
  );
}
