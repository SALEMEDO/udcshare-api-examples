(() => {
  const API = window.NOVATECH_API_BASE;
  const $ = id => document.getElementById(id);
  const allowed = new Set(["pdf", "doc", "docx"]);
  let selectedFile = null;
  let hasApiConnection = false;

  function showMessage(id, text, isError = false) {
    const node = $(id);
    node.textContent = text;
    node.classList.remove("hidden", "error");
    if (isError) node.classList.add("error");
  }
  function hideMessage(id) { $(id).classList.add("hidden"); }
  function formatBytes(bytes) {
    if (bytes < 1024) return bytes + " octets";
    if (bytes < 1024 * 1024) return (bytes / 1024).toFixed(1) + " Ko";
    return (bytes / (1024 * 1024)).toFixed(1) + " Mo";
  }
  function setSelected(file) {
    hideMessage("dropzoneMessage");
    if (!file) {
      selectedFile = null;
      $("selectedCv").classList.add("hidden");
      $("sendCvBtn").disabled = true;
      return;
    }
    const ext = (file.name.split(".").pop() || "").toLowerCase();
    if (!allowed.has(ext)) {
      setSelected(null);
      showMessage("dropzoneMessage", "Format non accepté. Choisis un fichier PDF, DOC ou DOCX.", true);
      return;
    }
    if (file.size === 0) {
      setSelected(null);
      showMessage("dropzoneMessage", "Le fichier est vide. Choisis un autre document.", true);
      return;
    }
    if (file.size > 15 * 1024 * 1024) {
      setSelected(null);
      showMessage("dropzoneMessage", "Le fichier dépasse la limite de 15 Mo de cette démonstration.", true);
      return;
    }
    selectedFile = file;
    $("selectedCvName").textContent = file.name;
    $("selectedCvSize").textContent = formatBytes(file.size);
    $("selectedCv").classList.remove("hidden");
    $("sendCvBtn").disabled = !hasApiConnection;
  }
  async function loadWorkspace() {
    if (!API) throw new Error("Le service NOVATECH n'est pas configuré.");
    const meResponse = await fetch(API + "/api/auth/me", { credentials: "include" });
    if (!meResponse.ok) {
      $("dropzoneLogin").classList.remove("hidden");
      return;
    }
    $("dropzoneWorkspace").classList.remove("hidden");
    const connectionResponse = await fetch(API + "/api/connections", { credentials: "include" });
    const connectionData = await connectionResponse.json().catch(() => ({}));
    if (!connectionResponse.ok) throw new Error("Impossible de lire la configuration API.");
    const connection = (connectionData.connections || [])[0];
    if (connection) {
      hasApiConnection = true;
      $("dropzoneConnectionStatus").textContent = "API configurée";
      $("dropzoneConnectionStatus").classList.add("ok");
      $("dropzoneConnectionText").textContent =
        "Projet connecté : " + (connection.label || "Projet UDCShare") +
        ". La même configuration est utilisée par les démos 1, 2 et 5.";
      $("sendCvBtn").disabled = !selectedFile;
    } else {
      hasApiConnection = false;
      $("dropzoneConnectionStatus").textContent = "Configuration requise";
      $("dropzoneConnectionStatus").classList.add("bad");
      $("dropzoneConnectionText").textContent =
        "Configure d'abord ton api_client_id et ta clé API dans l'espace développeur. Cette démo réutilisera ensuite ces identifiants.";
      $("sendCvBtn").disabled = true;
    }
    $("dropzoneLogout").classList.remove("hidden");
  }
  async function uploadCv() {
    if (!selectedFile || !hasApiConnection) return;
    $("sendCvBtn").disabled = true;
    $("sendCvBtn").textContent = "Envoi en cours…";
    $("uploadedCv").classList.add("hidden");
    hideMessage("dropzoneMessage");
    try {
      const form = new FormData();
      form.append("file", selectedFile, selectedFile.name);
      const response = await fetch(API + "/api/dropzone/upload", {
        method: "POST",
        credentials: "include",
        body: form
      });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok) {
        throw new Error(payload?.error?.message || payload?.message || "Le dépôt du CV a échoué.");
      }
      const file = payload.file || {};
      $("uploadedCv").textContent =
        "CV enregistré dans ton Google Drive UDCShare. Fichier : " + (file.name || selectedFile.name) +
        " · Identifiant : " + (file.id || "confirmé") + ". Tu peux le retrouver dans le portail de gestion des fichiers.";
      $("uploadedCv").classList.remove("hidden");
      showMessage("dropzoneMessage", payload.message || "CV reçu et enregistré avec succès.");
      $("cvFileInput").value = "";
      setSelected(null);
    } catch (error) {
      showMessage("dropzoneMessage", error.message || "Une erreur est survenue pendant l'envoi.", true);
    } finally {
      $("sendCvBtn").textContent = "Envoyer le CV vers UDCShare";
      $("sendCvBtn").disabled = !selectedFile || !hasApiConnection;
    }
  }

  const area = $("dropzoneArea");
  const input = $("cvFileInput");
  area.addEventListener("click", event => {
    if (event.target.closest("button")) return;
    input.click();
  });
  area.addEventListener("keydown", event => {
    if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      input.click();
    }
  });
  $("chooseCvBtn").addEventListener("click", () => input.click());
  input.addEventListener("change", () => setSelected(input.files?.[0] || null));
  $("removeCvBtn").addEventListener("click", () => {
    input.value = "";
    setSelected(null);
  });
  ["dragenter", "dragover"].forEach(name => area.addEventListener(name, event => {
    event.preventDefault();
    area.classList.add("is-dragover");
  }));
  ["dragleave", "drop"].forEach(name => area.addEventListener(name, event => {
    event.preventDefault();
    area.classList.remove("is-dragover");
  }));
  area.addEventListener("drop", event => setSelected(event.dataTransfer?.files?.[0] || null));
  $("sendCvBtn").addEventListener("click", uploadCv);
  $("dropzoneLogout").addEventListener("click", async () => {
    try { await fetch(API + "/api/auth/logout", { method: "POST", credentials: "include" }); } finally {
      location.href = "/app.html";
    }
  });
  loadWorkspace().catch(error => showMessage("dropzonePageMessage", error.message, true));
})();