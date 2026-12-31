"use client";

import { useRef, useState, useSyncExternalStore, type FormEvent } from "react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { acceptAccessInvitation } from "@/lib/backend";

function watchInvitation(listener: () => void) {
  window.addEventListener("hashchange", listener);
  return () => window.removeEventListener("hashchange", listener);
}

function readToken(): string | null {
  const value = new URLSearchParams(window.location.hash.slice(1)).get("invite") || "";
  return /^[a-f0-9]{64}$/i.test(value) ? value : "";
}

export default function ActivarAcceso() {
  const token = useSyncExternalStore(watchInvitation, readToken, () => null);
  const [username, setUsername] = useState("");
  return <PasswordForm key={token === null ? "loading" : token} token={token} username={!token ? username : ""} setUsername={setUsername} />;
}

function PasswordForm({ token, username, setUsername }: {
  token: string | null; username: string; setUsername: (value: string) => void;
}) {
  const [password, setPassword] = useState("");
  const [confirmation, setConfirmation] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const submitting = useRef(false);

  async function activate(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!token || submitting.current) return;
    if (password !== confirmation) {
      setError("Las contraseñas deben coincidir.");
      return;
    }
    if (password.trim() !== password) {
      setError("Usa una contraseña sin espacios al principio ni al final.");
      return;
    }
    submitting.current = true;
    setBusy(true);
    setError("");
    try {
      const account = await acceptAccessInvitation(token, password);
      if (readToken() !== token) return;
      setUsername(account);
      setPassword("");
      setConfirmation("");
      window.history.replaceState(window.history.state, "", window.location.pathname + window.location.search);
      window.dispatchEvent(new Event("hashchange"));
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "No se pudo confirmar la activación.");
    } finally {
      submitting.current = false;
      setBusy(false);
    }
  }

  return (
    <main className="grid min-h-dvh place-items-center bg-slate-100 px-4 py-8">
      <section className="w-full max-w-md space-y-5 rounded-xl border bg-white p-6 text-slate-900 shadow-sm">
        <header>
          <p className="text-sm font-semibold text-slate-600">Control Explosivos SK</p>
          <h1 className="text-2xl font-bold">{username ? "Contraseña guardada" : "Crea tu contraseña"}</h1>
        </header>
        {username ? (
          <p role="status">Ya puedes ingresar con el usuario <strong>{username}</strong> y la contraseña que elegiste.</p>
        ) : token === null ? (
          <p role="status">Leyendo invitación…</p>
        ) : !token ? (
          <p role="alert">Abre el enlace completo que te envió el administrador de Explosivos.</p>
        ) : (
          <form onSubmit={activate} className="space-y-4">
            <p>Elige tu contraseña de Explosivos. El administrador no podrá verla.</p>
            <label className="block space-y-1">
              <span>Nueva contraseña (mínimo 8 caracteres)</span>
              <Input type="password" autoComplete="new-password" minLength={8} required disabled={busy}
                value={password} onChange={event => setPassword(event.target.value)} />
            </label>
            <label className="block space-y-1">
              <span>Confirmar contraseña</span>
              <Input type="password" autoComplete="new-password" minLength={8} required disabled={busy}
                value={confirmation} onChange={event => setConfirmation(event.target.value)} />
            </label>
            {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
            <Button type="submit" className="w-full" disabled={busy}>{busy ? "Guardando…" : "Guardar mi contraseña"}</Button>
          </form>
        )}
        <a href="/controles-varios-sk/" className="inline-block font-semibold text-[#0d2c3e] underline">Ir al inicio de Explosivos</a>
      </section>
    </main>
  );
}
