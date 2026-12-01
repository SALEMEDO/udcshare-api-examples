(() => {
  const API = window.NOVATECH_API_BASE;
  const params = new URLSearchParams(location.search);
  const token = params.get("token") || "";
  const $ = id => document.getElementById(id);
  const state = { details: null, file: null, campaign: null };

  function showMessage(id, text, error = false) {
    const node = $(id);
    node.textContent = text;
    node.classList.remove("hidden", "error");
    if (error) node.classList.add("error");
  }
  function hideMessage(id) {
    $(id).classList.add("hidden");
    $(id).classList.remove("error");
  }
  function setStep(step) {
    const details = step === 1;
    $("candidateDetailsForm").classList.toggle("hidden", !details);
    $("candidateUploadStep").classList.toggle("hidden", details);
    $("candidateStepOne").classList.toggle("active", details);
    $("candidateStepTwo").classList.toggle("active", !details);
  }
  function formatBytes(bytes) {
    if (bytes < 1024) return bytes + " octets";
    if (bytes < 1024 * 1024) return (bytes / 1024).toFixed(1) + " Ko";
    return (bytes / 1024 / 1024).toFixed(1) + " Mo";
  }
  function selectFile(file) {
    hideMessage("candidateUploadMessage");
    if (!file) {
      state.file = null;
      $("candidateSelectedFile").classList.add("hidden");
      $("submitCandidate").disabled = true;
      $("candidateCvInput").value = "";
      return;
    }
    const extension = (file.name.split(".").pop() || "").toLowerCase();
    if (!["pdf", "doc", "docx"].includes(extension)) {
      selectFile(null);
      showMessage("candidateUploadMessage", "Format non accepté. Choisissez un fichier PDF, DOC ou DOCX.", true);
      return;
    }
    if (!file.size) {
      selectFile(null);
      showMessage("candidateUploadMessage", "Le fichier sélectionné est vide.", true);
      return;
    }
    if (file.size > 15 * 1024 * 1024) {
      selectFile(null);
      showMessage("candidateUploadMessage", "Le CV dépasse la limite de 15 Mo.", true);
      return;
    }
    state.file = file;
    $("candidateSelectedName").textContent = file.name;
    $("candidateSelectedSize").textContent = formatBytes(file.size);
    $("candidateSelectedFile").classList.remove("hidden");
    $("submitCandidate").disabled = false;
  }
  async function loadCampaign() {
    if (!API || !token) throw new Error("Lien de candidature incomplet. Utilisez le lien fourni par le responsable.");
    const response = await fetch(API + "/api/dropzone/public/" + encodeURIComponent(token), {
      cache: "no-store", credentials: "omit"
    });
    const payload = await response.json().catch(() => ({}));
    if (!response.ok) {
      if (response.status === 404 || response.status === 410) {
        $("candidateLoading").classList.add("hidden");
        $("candidateClosed").classList.remove("hidden");
        throw null;
      }
      throw new Error(payload?.error?.message || "Impossible de charger l’offre de recrutement.");
    }
    state.campaign = payload.campaign;
    $("campaignTitle").textContent = payload.campaign.title;
    $("campaignDescription").textContent = payload.campaign.description || "Veuillez remplir vos informations puis joindre votre CV.";
    $("candidateLoading").classList.add("hidden");
    $("candidateFormCard").classList.remove("hidden");
  }
  function validateDetails() {
    const form = $("candidateDetailsForm");
    if (!form.reportValidity()) return false;
    if (!$("candidateConsent").checked) {
      showMessage("candidateDetailsMessage", "Veuillez confirmer votre accord pour le traitement de votre dossier.", true);
      return false;
    }
    state.details = {
      last_name: $("lastName").value.trim(),
      middle_name: $("middleName").value.trim(),
      first_name: $("firstName").value.trim(),
      email: $("candidateEmail").value.trim(),
      phone: $("candidatePhone").value.trim(),
      city: $("candidateCity").value.trim(),
      consent: "accepted"
    };
    $("summaryName").textContent = [state.details.last_name, state.details.middle_name, state.details.first_name].filter(Boolean).join(" ");
    $("summaryEmail").textContent = state.details.email;
    $("summaryPhone").textContent = state.details.phone;
    $("summaryCity").textContent = state.details.city || "—";
    setStep(2);
    return true;
  }
  async function submitApplication() {
    if (!state.details || !state.file) return;
    const button = $("submitCandidate");
    button.disabled = true;
    button.textContent = "Transmission du dossier…";
    hideMessage("candidateUploadMessage");
    const body = new FormData();
    for (const [key, value] of Object.entries(state.details)) body.append(key, value);
    body.append("website", $("candidateWebsite").value.trim());
    body.append("file", state.file, state.file.name);
    try {
      const response = await fetch(API + "/api/dropzone/public/" + encodeURIComponent(token) + "/applications", {
        method: "POST", body, cache: "no-store", credentials: "omit"
      });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(payload?.error?.message || "La candidature n’a pas pu être transmise.");
      $("candidateFormCard").classList.add("hidden");
      $("candidateSuccess").classList.remove("hidden");
      $("candidateReference").textContent = payload.application?.code || "Référence confirmée";
      $("candidateSubmittedDate").textContent = "Date de réception : " +
        new Intl.DateTimeFormat("fr-CD", { dateStyle: "full", timeStyle: "short", timeZone: "Africa/Kinshasa" }).format(new Date(payload.application?.submitted_at || Date.now()));
    } catch (error) {
      showMessage("candidateUploadMessage", error.message, true);
      button.disabled = false;
    } finally {
      button.textContent = "Envoyer ma candidature";
    }
  }

  $("candidateDetailsForm").addEventListener("submit", event => {
    event.preventDefault();
    hideMessage("candidateDetailsMessage");
    validateDetails();
  });
  $("backToDetails").addEventListener("click", () => setStep(1));
  const zone = $("candidateDrop");
  const input = $("candidateCvInput");
  zone.addEventListener("click", event => {
    if (event.target.closest("button")) return;
    input.click();
  });
  zone.addEventListener("keydown", event => {
    if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      input.click();
    }
  });
  $("chooseCandidateCv").addEventListener("click", () => input.click());
  input.addEventListener("change", () => selectFile(input.files?.[0] || null));
  $("removeCandidateCv").addEventListener("click", () => selectFile(null));
  ["dragenter", "dragover"].forEach(name => zone.addEventListener(name, event => {
    event.preventDefault();
    zone.classList.add("is-dragover");
  }));
  ["dragleave", "drop"].forEach(name => zone.addEventListener(name, event => {
    event.preventDefault();
    zone.classList.remove("is-dragover");
  }));
  zone.addEventListener("drop", event => selectFile(event.dataTransfer?.files?.[0] || null));
  $("submitCandidate").addEventListener("click", submitApplication);
  loadCampaign().catch(error => {
    if (error) {
      $("candidateLoading").classList.add("hidden");
      showMessage("candidatePageMessage", error.message, true);
    }
  });
})();