// Dit clairement quand le serveur de NOVATECH ne répond pas, au lieu de laisser les boutons échouer un par un.
(() => {
  const api = String(window.NOVATECH_API_BASE || "");
  const banner = document.querySelector("[data-arret]");
  if (!api || !banner) return;
  const limit = AbortSignal.timeout ? AbortSignal.timeout(12000) : undefined;
  fetch(api + "/ping", { mode: "no-cors", cache: "no-store", signal: limit }).catch(() => { banner.hidden = false; });
})();
