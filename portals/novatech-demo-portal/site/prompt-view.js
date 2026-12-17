(() => {
  "use strict";
  const demo = new URLSearchParams(window.location.search).get("demo") || "";
  const demos = {
    "demo-01": { label: "Démo 1 — Portail de gestion des fichiers", prompt: "/prompts/demo-01.md", source: "source-packs/demo-01-portail-client" },
    "demo-03": { label: "Démo 3 — Connexion OAuth / OpenID Connect", prompt: "/prompts/demo-03.md", source: "source-packs/demo-03-oauth-login" },
    "demo-04": { label: "Démo 4 — Connexion OAuth + API fichiers", prompt: "/prompts/demo-04.md", source: "source-packs/demo-04-oauth-api" },
    "demo-05": { label: "Démo 5 — Recrutement digital et Dropzone", prompt: "/prompts/demo-05.md", source: "source-packs/demo-05-recrutement" }
  };
  const $ = id => document.getElementById(id);
  const selected = demos[demo];
  const title = $("title"), prompt = $("prompt"), status = $("status");
  const copyButton = $("copyPrompt"), sourceLink = $("downloadSource");

  if (!selected) {
    title.textContent = "Prompt inconnu";
    prompt.textContent = "Cette démonstration ne possède pas de prompt.";
    status.textContent = "Choisissez une démonstration NOVATECH valide.";
    copyButton.disabled = true;
    sourceLink.hidden = true;
    return;
  }

  title.textContent = selected.label + " · Prompt IA";
  sourceLink.href = "https://github.com/SALEMEDO/udcshare-api-examples/tree/staging/" + selected.source;
  sourceLink.target = "_blank";
  sourceLink.rel = "noopener noreferrer";
  sourceLink.textContent = "Consulter le code source de cette démo sur GitHub";
  copyButton.disabled = true;

  async function loadPrompt() {
    try {
      const response = await fetch(selected.prompt, { cache: "no-store" });
      if (!response.ok) {
        throw new Error("Le fichier du prompt est indisponible (HTTP " + response.status + ").");
      }
      const content = await response.text();
      if (!content.trim()) throw new Error("Le fichier du prompt est vide.");
      prompt.textContent = content;
      copyButton.disabled = false;
      status.textContent = "Prompt chargé depuis NOVATECH. La lecture ne dépend pas de l’API de test.";
    } catch (error) {
      prompt.textContent = "Le prompt n’a pas pu être chargé depuis Cloudflare Pages. " +
        "Vérifiez votre connexion puis actualisez la page. Détail : " +
        (error && error.message ? error.message : "erreur réseau inconnue.");
      status.textContent = "Chargement du prompt impossible.";
      copyButton.disabled = true;
    }
  }

  copyButton.addEventListener("click", async () => {
    try {
      await navigator.clipboard.writeText(prompt.textContent);
      status.textContent = "Prompt copié.";
    } catch {
      status.textContent = "La copie automatique n’est pas disponible sur cet appareil. Sélectionnez le texte pour le copier.";
    }
  });

  loadPrompt();
})();