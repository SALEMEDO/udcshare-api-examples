(() => {
  const link = document.querySelector("[data-novatech-auth-link]");
  if (!link) return;

  const API = String(window.NOVATECH_API_BASE || "").replace(/\\/+$/, "");
  if (!API) return;

  function renderAuthState(authenticated) {
    const connected = authenticated === true;
    link.dataset.authState = connected ? "connected" : "anonymous";
    link.textContent = connected ? "Déconnexion" : "Connexion";
    link.href = connected ? "#deconnexion" : "/app.html";
    link.setAttribute("aria-label", connected ? "Se déconnecter de NOVATECH" : "Se connecter à NOVATECH");
    link.removeAttribute("aria-busy");
    link.title = connected ? "Fermer votre session NOVATECH" : "Accéder à votre espace développeur";
  }

  async function refreshAuthState() {
    try {
      const response = await fetch(API + "/api/auth/me", {
        method: "GET",
        credentials: "include",
        cache: "no-store",
        headers: { Accept: "application/json" }
      });
      if (!response.ok) {
        renderAuthState(false);
        return;
      }
      const result = await response.json().catch(() => ({}));
      renderAuthState(result.authenticated === true);
    } catch {
      // En cas d'indisponibilité réseau, garder l'accès à la page de connexion.
      renderAuthState(false);
    }
  }

  link.addEventListener("click", async (event) => {
    if (link.dataset.authState !== "connected") return;
    event.preventDefault();
    if (link.dataset.authState === "logging-out") return;

    link.dataset.authState = "logging-out";
    link.textContent = "Déconnexion…";
    link.setAttribute("aria-busy", "true");

    try {
      const response = await fetch(API + "/api/auth/logout", {
        method: "POST",
        credentials: "include",
        cache: "no-store",
        headers: { Accept: "application/json" }
      });
      if (!response.ok) throw new Error("logout_failed");
      renderAuthState(false);
    } catch {
      link.dataset.authState = "connected";
      link.textContent = "Déconnexion";
      link.href = "#deconnexion";
      link.setAttribute("aria-label", "Se déconnecter de NOVATECH");
      link.removeAttribute("aria-busy");
      link.title = "La déconnexion a échoué. Réessayez.";
    }
  });

  refreshAuthState();
  window.addEventListener("pageshow", (event) => {
    if (event.persisted) refreshAuthState();
  });
})();