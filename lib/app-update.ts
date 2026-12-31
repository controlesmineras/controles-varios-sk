// The app worker calls skipWaiting only after the complete offline bundle is cached.
// update() alone can resolve while that download is still in progress.
export function checkAppUpdate(
  registration: ServiceWorkerRegistration,
  workers: ServiceWorkerContainer,
  timeoutMs = 45000,
): Promise<"ready" | "current"> {
  const initial = workers.controller ?? registration.active;
  return new Promise((resolve, reject) => {
    let watching: ServiceWorker | null = null;
    let finished = false;
    const timer = setTimeout(() => finish("error"), timeoutMs);

    function finish(status: "ready" | "current" | "error") {
      if (finished) return;
      finished = true;
      clearTimeout(timer);
      workers.removeEventListener("controllerchange", changed);
      registration.removeEventListener("updatefound", inspect);
      watching?.removeEventListener("statechange", inspect);
      if (status === "error") reject(new Error("No se pudo descargar la actualización. Revisa tu conexión y vuelve a intentarlo."));
      else resolve(status);
    }

    function changed() {
      if (workers.controller && workers.controller !== initial) finish(initial ? "ready" : "current");
    }

    function inspect() {
      if (finished) return;
      changed();
      if (finished) return;
      const next = registration.installing ?? registration.waiting ??
        (registration.active !== initial ? registration.active : null) ?? watching;
      if (!next) return;
      if (next !== watching) {
        watching?.removeEventListener("statechange", inspect);
        watching = next;
        watching.addEventListener("statechange", inspect);
      }
      if (next.state === "redundant") finish("error");
      else if (next.state === "activated") finish(initial ? "ready" : "current");
    }

    workers.addEventListener("controllerchange", changed);
    registration.addEventListener("updatefound", inspect);
    inspect();
    if (!watching && !finished) {
      registration.update().then(() => {
        inspect();
        if (!watching && !finished) finish("current");
      }).catch(() => finish("error"));
    }
  });
}
