(() => {
  const API = window.NOVATECH_API_BASE;
  const $ = id => document.getElementById(id);
  let campaigns = [];
  let activeCampaign = null;
  let page = 1;
  let rows = [];
  let hasApiConnection = false;

  function message(id, text, error = false) {
    const node = $(id);
    node.textContent = text;
    node.classList.remove("hidden", "error");
    if (error) node.classList.add("error");
  }
  function clearMessage(id) {
    $(id).classList.add("hidden");
    $(id).classList.remove("error");
  }
  async function api(path, options = {}) {
    const response = await fetch(API + path, {
      credentials: "include",
      cache: "no-store",
      ...options,
      headers: { ...(options.headers || {}) }
    });
    const payload = await response.json().catch(() => ({}));
    if (!response.ok) {
      throw new Error(payload?.error?.message || payload?.message || "La demande n’a pas abouti.");
    }
    return payload;
  }
  function formatDate(value) {
    if (!value) return "—";
    const date = new Date(value);
    return Number.isNaN(date.getTime()) ? "—" :
      new Intl.DateTimeFormat("fr-CD", { dateStyle: "medium", timeStyle: "short", timeZone: "Africa/Kinshasa" }).format(date);
  }
  function formatBytes(value) {
    const bytes = Number(value || 0);
    if (bytes < 1024) return bytes + " o";
    if (bytes < 1024 * 1024) return (bytes / 1024).toFixed(1) + " Ko";
    return (bytes / (1024 * 1024)).toFixed(1) + " Mo";
  }
  function campaignById(id) {
    return campaigns.find(campaign => campaign.id === id) || null;
  }
  function setLink(url) {
    if (!url) {
      $("publicLinkPanel").classList.add("hidden");
      $("noCampaignLink").classList.remove("hidden");
      $("candidateUrl").value = "";
      $("openCandidateUrl").href = "#";
      return;
    }
    $("candidateUrl").value = url;
    $("openCandidateUrl").href = url;
    $("publicLinkPanel").classList.remove("hidden");
    $("noCampaignLink").classList.add("hidden");
  }
  async function loadConnection() {
    const me = await fetch(API + "/api/auth/me", { credentials: "include" });
    if (!me.ok) {
      $("dropzoneLogin").classList.remove("hidden");
      return false;
    }
    $("dropzoneWorkspace").classList.remove("hidden");
    const result = await api("/api/connections");
    const connection = (result.connections || [])[0];
    hasApiConnection = Boolean(connection);
    if (!connection) {
      $("dropzoneConnectionStatus").textContent = "Configuration requise";
      $("dropzoneConnectionStatus").classList.add("bad");
      $("dropzoneConnectionText").textContent =
        "Connectez d’abord votre api_client_id et votre clé API dans le Laboratoire. La démo 5 réutilise cette connexion.";
      $("createCampaignBtn").disabled = true;
    } else {
      $("dropzoneConnectionStatus").textContent = "API connectée";
      $("dropzoneConnectionStatus").classList.add("ok");
      $("dropzoneConnectionText").textContent =
        "Ressource connectée : " + (connection.label || "Projet UDCShare") +
        ". Les CV des campagnes utilisent cette configuration API.";
      $("createCampaignBtn").disabled = false;
    }
    $("dropzoneLogout").classList.remove("hidden");
    return true;
  }
  async function loadCampaigns(preferredId = "") {
    const result = await api("/api/dropzone/campaigns");
    campaigns = result.campaigns || [];
    const select = $("campaignSelect");
    select.replaceChildren();
    if (!campaigns.length) {
      const option = document.createElement("option");
      option.value = "";
      option.textContent = "Aucune campagne créée";
      select.appendChild(option);
      activeCampaign = null;
      setLink("");
      $("toggleCampaignStatus").disabled = true;
      $("generateCandidateLink").disabled = true;
      $("selectedCampaignMeta").textContent = "Créez une campagne de recrutement pour commencer.";
      renderEmpty("Créez une campagne, puis partagez son lien pour recevoir les premiers dossiers.");
      resetStats();
      return;
    }
    for (const campaign of campaigns) {
      const option = document.createElement("option");
      option.value = campaign.id;
      option.textContent = campaign.title + (campaign.status === "closed" ? " · clôturée" : "");
      select.appendChild(option);
    }
    const nextId = preferredId || activeCampaign?.id || campaigns[0].id;
    select.value = campaignById(nextId) ? nextId : campaigns[0].id;
    await selectCampaign(select.value);
  }
  function resetStats() {
    ["statTotal", "statToday", "statWeek", "statPending"].forEach(id => $(id).textContent = "0");
    $("paginationLabel").textContent = "Aucune candidature";
    $("previousPage").disabled = true;
    $("nextPage").disabled = true;
  }
  function renderEmpty(text) {
    const tr = document.createElement("tr");
    const td = document.createElement("td");
    td.colSpan = 6;
    td.className = "recruitment-empty";
    td.textContent = text;
    tr.appendChild(td);
    $("candidateRows").replaceChildren(tr);
  }
  function cell(text, className = "") {
    const td = document.createElement("td");
    td.textContent = text || "—";
    if (className) td.className = className;
    return td;
  }
  function renderCandidates() {
    const needle = $("candidateSearch").value.trim().toLocaleLowerCase("fr");
    const visible = rows.filter(row => [
      row.application_code, row.last_name, row.middle_name, row.first_name,
      row.email, row.phone, row.city, row.file_name
    ].join(" ").toLocaleLowerCase("fr").includes(needle));
    if (!visible.length) {
      renderEmpty(needle ? "Aucun résultat pour cette recherche." :
        "Aucune candidature envoyée pour le moment. Partagez le lien public pour recevoir les premiers dossiers.");
      return;
    }
    const fragment = document.createDocumentFragment();
    for (const row of visible) {
      const tr = document.createElement("tr");
      tr.appendChild(cell(row.application_code, "recruitment-code"));
      const name = document.createElement("td");
      const strong = document.createElement("span");
      strong.className = "candidate-name";
      strong.textContent = [row.last_name, row.middle_name, row.first_name].filter(Boolean).join(" ");
      const meta = document.createElement("span");
      meta.className = "candidate-meta";
      meta.textContent = row.city || "Localité non renseignée";
      name.append(strong, meta);
      tr.appendChild(name);
      const contact = document.createElement("td");
      contact.textContent = row.email || "";
      const phone = document.createElement("span");
      phone.className = "candidate-meta";
      phone.textContent = row.phone || "";
      contact.appendChild(phone);
      tr.appendChild(contact);
      const file = document.createElement("td");
      const fileName = document.createElement("span");
      fileName.className = "recruitment-file";
      fileName.textContent = row.file_name || "CV reçu";
      const size = document.createElement("span");
      size.className = "candidate-meta";
      size.textContent = formatBytes(row.file_size);
      file.append(fileName, size);
      tr.appendChild(file);
      tr.appendChild(cell(formatDate(row.submitted_at)));
      const action = document.createElement("td");
      const download = document.createElement("button");
      download.className = "btn small ghost";
      download.type = "button";
      download.textContent = "Télécharger";
      download.addEventListener("click", () => downloadCv(row));
      action.appendChild(download);
      tr.appendChild(action);
      fragment.appendChild(tr);
    }
    $("candidateRows").replaceChildren(fragment);
  }
  async function downloadCv(row) {
    if (!activeCampaign) return;
    const url = API + "/api/dropzone/campaigns/" + encodeURIComponent(activeCampaign.id) +
      "/applications/" + encodeURIComponent(row.id) + "/cv";
    try {
      const response = await fetch(url, { credentials: "include", cache: "no-store" });
      if (!response.ok) {
        const error = await response.json().catch(() => ({}));
        throw new Error(error?.error?.message || "Le CV n’a pas pu être téléchargé.");
      }
      const blob = await response.blob();
      const objectUrl = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = objectUrl;
      link.download = row.file_name || "CV-" + row.application_code;
      document.body.appendChild(link);
      link.click();
      link.remove();
      window.setTimeout(() => URL.revokeObjectURL(objectUrl), 30000);
    } catch (error) {
      message("applicationsMessage", error.message, true);
    }
  }
  async function loadOverview() {
    if (!activeCampaign) return;
    clearMessage("applicationsMessage");
    const result = await api("/api/dropzone/campaigns/" + encodeURIComponent(activeCampaign.id) +
      "/overview?page=" + page);
    $("statTotal").textContent = Number(result.stats?.total || 0).toLocaleString("fr-CD");
    $("statToday").textContent = Number(result.stats?.today || 0).toLocaleString("fr-CD");
    $("statWeek").textContent = Number(result.stats?.last_seven_days || 0).toLocaleString("fr-CD");
    $("statPending").textContent = Number(result.stats?.receiving || 0).toLocaleString("fr-CD");
    rows = result.applications || [];
    const paging = result.pagination || {};
    $("paginationLabel").textContent = (paging.total || 0).toLocaleString("fr-CD") +
      " candidature(s) · Page " + (paging.page || 1) + " / " + (paging.total_pages || 1);
    $("previousPage").disabled = page <= 1;
    $("nextPage").disabled = page >= (paging.total_pages || 1);
    renderCandidates();
  }
  async function selectCampaign(id) {
    activeCampaign = campaignById(id);
    setLink("");
    if (!activeCampaign) return;
    $("selectedCampaignMeta").textContent = activeCampaign.title + " · Créée le " + formatDate(activeCampaign.created_at);
    const closed = activeCampaign.status !== "active";
    $("toggleCampaignStatus").textContent = closed ? "Réouvrir la campagne" : "Clôturer la campagne";
    $("toggleCampaignStatus").disabled = false;
    $("generateCandidateLink").disabled = closed;
    const optionStatus = closed ? "Clôturée" : "Active";
    $("selectedCampaignMeta").textContent += " · " + optionStatus;
    page = 1;
    try {
      await loadOverview();
    } catch (error) {
      message("applicationsMessage", error.message, true);
    }
  }
  async function createCampaign(event) {
    event.preventDefault();
    clearMessage("campaignMessage");
    $("createCampaignBtn").disabled = true;
    try {
      const result = await api("/api/dropzone/campaigns", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          title: $("campaignTitle").value.trim(),
          description: $("campaignDescription").value.trim()
        })
      });
      $("campaignForm").reset();
      await loadCampaigns(result.campaign.id);
      setLink(result.candidate_url);
      message("campaignMessage", "Campagne créée. Votre lien candidat est prêt à être partagé.");
      message("linkMessage", "Lien public généré. Les candidatures apparaîtront ici après l’envoi du CV.");
    } catch (error) {
      message("campaignMessage", error.message, true);
    } finally {
      $("createCampaignBtn").disabled = !hasApiConnection;
    }
  }
  async function generateLink() {
    if (!activeCampaign) return;
    clearMessage("linkMessage");
    try {
      const result = await api("/api/dropzone/campaigns/" + encodeURIComponent(activeCampaign.id) + "/link", {
        method: "POST"
      });
      setLink(result.candidate_url);
      message("linkMessage", "Nouveau lien candidat généré. L’ancien lien ne fonctionne plus.");
    } catch (error) {
      message("linkMessage", error.message, true);
    }
  }
  async function toggleCampaign() {
    if (!activeCampaign) return;
    const nextStatus = activeCampaign.status === "active" ? "closed" : "active";
    try {
      await api("/api/dropzone/campaigns/" + encodeURIComponent(activeCampaign.id) + "/status", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ status: nextStatus })
      });
      const selectedId = activeCampaign.id;
      await loadCampaigns(selectedId);
      setLink("");
      message("linkMessage", nextStatus === "closed" ?
        "Campagne clôturée : le formulaire public n’accepte plus de dossiers." :
        "Campagne réouverte. Générez un nouveau lien candidat pour la partager.");
    } catch (error) {
      message("linkMessage", error.message, true);
    }
  }
  $("campaignForm").addEventListener("submit", createCampaign);
  $("campaignSelect").addEventListener("change", event => selectCampaign(event.target.value));
  $("generateCandidateLink").addEventListener("click", generateLink);
  $("toggleCampaignStatus").addEventListener("click", toggleCampaign);
  $("copyCandidateUrl").addEventListener("click", async () => {
    const value = $("candidateUrl").value;
    try {
      await navigator.clipboard.writeText(value);
      message("linkMessage", "Lien copié.");
    } catch {
      $("candidateUrl").focus();
      $("candidateUrl").select();
      message("linkMessage", "Sélectionnez le lien puis copiez-le.");
    }
  });
  $("candidateSearch").addEventListener("input", renderCandidates);
  $("refreshApplications").addEventListener("click", () => loadOverview().catch(error => message("applicationsMessage", error.message, true)));
  $("previousPage").addEventListener("click", () => {
    if (page > 1) { page--; loadOverview().catch(error => message("applicationsMessage", error.message, true)); }
  });
  $("nextPage").addEventListener("click", () => {
    page++; loadOverview().catch(error => message("applicationsMessage", error.message, true));
  });
  $("dropzoneLogout").addEventListener("click", async () => {
    try { await fetch(API + "/api/auth/logout", { method: "POST", credentials: "include" }); }
    finally { location.href = "/app.html"; }
  });
  loadConnection().then(authenticated => {
    if (!authenticated) return;
    return loadCampaigns();
  }).catch(error => message("dropzonePageMessage", error.message, true));
})();