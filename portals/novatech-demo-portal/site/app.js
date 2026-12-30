(() => {
  const API = window.NOVATECH_API_BASE;
  const $ = (id) => document.getElementById(id);
  let mode = "login";
  let pendingConfirmationEmail = "";
  let authSubmitting = false;
  let authCooldownUntil = 0;
  let currentUser = null;
  let selectedConnection = null;
  let connections = [];

  async function request(path, options = {}) {
    const response = await fetch(API + path, {
      ...options,
      credentials: "include",
      headers: { ...(options.body ? { "Content-Type": "application/json" } : {}), ...(options.headers || {}) }
    }).catch(() => { throw new Error("Le serveur de NOVATECH ne répond pas pour le moment. Réessayez un peu plus tard."); });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) {
      const error = new Error(data?.error?.message || data?.message || "Une erreur est survenue.");
      error.code = data?.error?.code || data?.code || "";
      error.status = response.status;
      error.retryAfterSeconds = Number(response.headers.get("Retry-After") || 0);
      throw error;
    }
    return data;
  }
  function message(id, text, error = false) {
    const node = $(id);
    node.textContent = text;
    node.classList.remove("hidden", "error");
    if (error) node.classList.add("error");
  }
  function hideMessage(id) { $(id).classList.add("hidden"); }
  function signupStateKey(email) {
    return "novatech.signup-state." + encodeURIComponent(String(email || "").trim().toLowerCase());
  }
  function getSignupState(email) {
    try { return sessionStorage.getItem(signupStateKey(email)) || ""; } catch { return ""; }
  }
  function saveSignupState(email, state) {
    try { sessionStorage.setItem(signupStateKey(email), state); } catch {}
  }
  function clearSignupState(email) {
    try { sessionStorage.removeItem(signupStateKey(email)); } catch {}
  }
  function showKnownAccount(email, state, serverMessage = "") {
    const needsConfirmation = state === "pending";
    pendingConfirmationEmail = needsConfirmation ? email : "";
    setMode("login");
    $("email").value = email;
    $("password").value = "";
    $("confirmPassword").value = "";
    $("resendConfirmation").classList.toggle("hidden", !needsConfirmation);
    message("authMessage", serverMessage || (needsConfirmation
      ? "Votre adresse e-mail reste à confirmer. Utilisez le bouton ci-dessous pour recevoir un nouveau lien."
      : "Un compte utilise déjà cette adresse. Connectez-vous avec votre mot de passe habituel."));
    $("password").focus();
  }
  function startAuthCooldown(seconds) {
    authCooldownUntil = Date.now() + Math.max(1, seconds) * 1000;
    const update = () => {
      const remaining = Math.max(0, Math.ceil((authCooldownUntil - Date.now()) / 1000));
      if (!remaining) {
        authCooldownUntil = 0;
        if (!authSubmitting) {
          $("authSubmit").disabled = false;
          $("authSubmit").textContent = mode === "login" ? "Se connecter" : "Créer mon espace";
        }
        return;
      }
      if (!authSubmitting) {
        const minutes = Math.floor(remaining / 60);
        const secs = remaining % 60;
        $("authSubmit").disabled = true;
        $("authSubmit").textContent = "Réessayer dans " + minutes + ":" + String(secs).padStart(2, "0");
      }
      window.setTimeout(update, 1000);
    };
    update();
  }
  function setMode(next) {
    mode = next;
    $("loginTab").classList.toggle("active", mode === "login");
    $("signupTab").classList.toggle("active", mode === "signup");
    $("nameField").classList.toggle("hidden", mode !== "signup");
    $("confirmPasswordField").classList.toggle("hidden", mode !== "signup");
    $("confirmPassword").disabled = mode !== "signup";
    if (mode !== "signup") $("confirmPassword").value = "";
    if (mode === "signup") $("resendConfirmation").classList.add("hidden");
    $("authSubmit").innerHTML = mode === "login" ? "Se connecter" : "Créer mon espace";
    $("password").autocomplete = mode === "login" ? "current-password" : "new-password";
    $("password").minLength = mode === "login" ? 1 : 10;
    hideMessage("authMessage");
  }
  function showWorkspace(user) {
    const next = new URLSearchParams(window.location.search).get("next");
    const target = next && next.startsWith("/") ? new URL(next, window.location.origin) : null;
    if (target && target.origin === window.location.origin) {
      window.location.replace(target.pathname + target.search);
      return;
    }
    currentUser = user;
    $("authView").classList.add("hidden");
    $("workspace").classList.remove("hidden");
    $("logoutBtn").classList.remove("hidden");
    $("userEmail").textContent = user.email || "";
    $("userLabel").textContent = (user.name || user.email?.split("@")[0] || "développeur").split(" ")[0];
    loadConnections();
    loadHistory();
  }
  function showAuth() {
    currentUser = null;
    $("authView").classList.remove("hidden");
    $("workspace").classList.add("hidden");
    $("logoutBtn").classList.add("hidden");
  }
  $("loginTab").addEventListener("click", () => setMode("login"));
  $("signupTab").addEventListener("click", () => setMode("signup"));
  $("authForm").addEventListener("submit", async (event) => {
    event.preventDefault();
    if (authSubmitting) return;
    hideMessage("authMessage");
    const formEmail = $("email").value.trim().toLowerCase();
    if (mode === "signup") {
      const rememberedState = getSignupState(formEmail);
      if (rememberedState === "confirmed" || rememberedState === "pending") {
        showKnownAccount(formEmail, rememberedState);
        return;
      }
    }
    const enteredPassword = $("password").value;
    if (mode === "signup") {
      if (enteredPassword !== $("confirmPassword").value) {
        message("authMessage", "Les deux mots de passe ne correspondent pas.", true);
        return;
      }
      if (!/[a-z]/.test(enteredPassword) || !/[A-Z]/.test(enteredPassword) || !/[0-9]/.test(enteredPassword) || !/[^A-Za-z0-9]/.test(enteredPassword)) {
        message("authMessage", "Le mot de passe doit contenir une minuscule, une majuscule, un chiffre et un symbole.", true);
        return;
      }
    }
    authSubmitting = true;
    $("authSubmit").disabled = true;
    $("authSubmit").textContent = mode === "signup" ? "Création en cours…" : "Connexion…";
    $("loginTab").disabled = true;
    $("signupTab").disabled = true;
    let payload = null;
    try {
      const requestedNext = new URLSearchParams(window.location.search).get("next") || "/app.html";
      payload = { email: $("email").value.trim(), password: enteredPassword, next: requestedNext };
      if (mode === "signup") {
        payload.display_name = $("displayName").value.trim();
        const result = await request("/api/auth/signup", { method: "POST", body: JSON.stringify(payload) });
        if (result.authenticated) {
          clearSignupState(payload.email);
          showWorkspace({ email: payload.email, name: payload.display_name });
        } else {
          saveSignupState(payload.email, "pending");
          pendingConfirmationEmail = payload.email;
          $("password").value = "";
          $("confirmPassword").value = "";
          setMode("login");
          $("email").value = payload.email;
          message("authMessage", "Votre inscription est enregistrée. Nous avons envoyé un lien de confirmation à " + payload.email + ". Ouvrez cet e-mail et cliquez sur « Confirmer mon adresse » pour activer votre compte. Pensez à vérifier vos courriers indésirables.");
          $("resendConfirmation").classList.remove("hidden");
        }
      } else {
        const result = await request("/api/auth/login", { method: "POST", body: JSON.stringify(payload) });
        clearSignupState(payload.email);
        showWorkspace(result.user);
      }
    } catch (error) {
      if (error.code === "ACCOUNT_ALREADY_EXISTS" || error.code === "ACCOUNT_PENDING_CONFIRMATION") {
        const state = error.code === "ACCOUNT_PENDING_CONFIRMATION" ? "pending" : "confirmed";
        saveSignupState(payload.email, state);
        showKnownAccount(payload.email, state, error.message);
      } else if (error.code === "RATE_LIMITED") {
        const seconds = error.retryAfterSeconds || 60;
        const minutes = Math.max(1, Math.ceil(seconds / 60));
        message("authMessage", error.message + " N'envoyez pas une nouvelle demande avant la fin du délai. Si vous avez déjà un compte, utilisez l'onglet Connexion.", true);
        startAuthCooldown(seconds);
      } else {
        message("authMessage", error.message, true);
      }
    } finally {
      authSubmitting = false;
      $("loginTab").disabled = false;
      $("signupTab").disabled = false;
      if (Date.now() < authCooldownUntil) {
        $("authSubmit").disabled = true;
      } else {
        $("authSubmit").disabled = false;
        $("authSubmit").textContent = mode === "login" ? "Se connecter" : "Créer mon espace";
      }
    }
  });
  let resendSubmitting = false;
  function startResendCooldown(button, seconds = 30) {
    const until = Date.now() + Math.max(1, seconds) * 1000;
    const update = () => {
      const remaining = Math.max(0, Math.ceil((until - Date.now()) / 1000));
      if (!remaining) {
        button.disabled = false;
        button.textContent = "Renvoyer le lien de confirmation";
        return;
      }
      const minutes = Math.floor(remaining / 60);
      const secs = remaining % 60;
      button.disabled = true;
      button.textContent = "Nouvel essai dans " + minutes + ":" + String(secs).padStart(2, "0");
      window.setTimeout(update, 1000);
    };
    update();
  }
  $("resendConfirmation").addEventListener("click", async () => {
    if (resendSubmitting) return;
    const email = $("email").value.trim() || pendingConfirmationEmail;
    if (!email) {
      message("authMessage", "Saisissez d'abord votre adresse e-mail.", true);
      return;
    }
    const button = $("resendConfirmation");
    resendSubmitting = true;
    button.disabled = true;
    button.textContent = "Envoi en cours…";
    let cooldownSeconds = 0;
    try {
      await request("/api/auth/resend-confirmation", {
        method: "POST",
        body: JSON.stringify({ email, next: new URLSearchParams(window.location.search).get("next") || "/app.html" })
      });
      message(
        "authMessage",
        "Un nouveau lien de confirmation vient de vous être envoyé. Consultez votre boîte de réception et vos courriers indésirables."
      );
      cooldownSeconds = 30;
    } catch (error) {
      message("authMessage", error.message, true);
      if (error.status === 429) cooldownSeconds = error.retryAfterSeconds || 60;
    } finally {
      resendSubmitting = false;
      if (cooldownSeconds > 0) {
        startResendCooldown(button, cooldownSeconds);
      } else {
        button.disabled = false;
        button.textContent = "Renvoyer le lien de confirmation";
      }
    }
  });

  document.querySelectorAll("[data-toggle-password]").forEach(button => {
    button.addEventListener("click", () => {
      const field = $(button.dataset.togglePassword);
      const visible = field.type === "password";
      field.type = visible ? "text" : "password";
      button.textContent = visible ? "Masquer" : "Afficher";
      button.setAttribute("aria-label", visible ? "Masquer le mot de passe" : "Afficher le mot de passe");
      button.setAttribute("aria-pressed", String(visible));
    });
  });

  $("logoutBtn").addEventListener("click", async () => {
    try { await request("/api/auth/logout", { method: "POST" }); } catch {}
    connections = []; selectedConnection = null; showAuth();
  });

  async function loadConnections() {
    try {
      const result = await request("/api/connections");
      connections = result.connections || [];
      if (!connections.some(item => item.id === selectedConnection)) selectedConnection = connections[0]?.id || null;
      if (connections[0]?.api_client_id || connections[0]?.project_id) {
        $("projectId").value = connections[0].api_client_id || connections[0].project_id;
      }
      renderConnections();
    } catch (error) { message("connectionMessage", error.message, true); }
  }
  function renderConnections() {
    const host = $("connectionsList");
    host.replaceChildren();
    const item = connections[0];
    if (!item) {
      host.innerHTML = '<div class="empty-state">Aucune configuration commune. Enregistrez vos identifiants une seule fois pour tous les essais de fichiers.</div>';
      document.querySelectorAll(".demo-card").forEach(button => button.disabled = true);
      return;
    }
    selectedConnection = item.id;
    document.querySelectorAll(".demo-card").forEach(button => button.disabled = false);
    const row = document.createElement("div");
    row.className = "connection-item selected";
    const info = document.createElement("div");
    const name = document.createElement("div"); name.className = "connection-name"; name.textContent = "Projet UDC Share · " + item.label;
    const meta = document.createElement("div"); meta.className = "connection-meta"; meta.textContent = "Ressource API · " + (item.api_client_id || item.project_id) + " · API v1 gérée automatiquement";
    const state = document.createElement("span"); state.className = "status-pill " + (item.last_status === "connected" ? "ok" : item.last_status === "invalid_key" || item.last_status === "error" ? "bad" : "");
    state.textContent = item.last_status === "connected" ? "Connectée" : item.last_status === "invalid_key" ? "Clé invalide" : item.last_status === "error" ? "Erreur" : "À vérifier";
    const note = document.createElement("small"); note.textContent = "Ces identifiants servent à tous les essais de fichiers.";
    info.append(name, meta, state, note);
    row.append(info); host.append(row);
  }
  $("connectionForm").addEventListener("submit", async (event) => {
    event.preventDefault(); hideMessage("connectionMessage");
    $("saveConnection").disabled = true;
    $("saveConnection").textContent = "Vérification des identifiants…";
    try {
      const payload = {
        api_client_id: $("projectId").value.trim(),
        api_key: $("apiKey").value.trim()
      };
      const result = await request("/api/connections", { method: "POST", body: JSON.stringify(payload) });
      $("apiKey").value = "";
      $("apiKey").placeholder = "Clé enregistrée — laissez vide pour la conserver";
      $("projectId").value = result.connection.api_client_id || result.connection.project_id;
      message("connectionMessage", result.message +
        (result.api?.version ? " · API " + result.api.version : "") +
        (result.verification?.duration_ms != null ? " · " + result.verification.duration_ms + " ms" : ""));
      await loadConnections();
      selectedConnection = result.connection.id;
      renderConnections();
    } catch (error) { message("connectionMessage", error.message, true); }
    finally {
      $("saveConnection").disabled = false;
      $("saveConnection").textContent = "Tester et enregistrer la configuration";
    }
  });
  $("reloadConnections").addEventListener("click", loadConnections);

  async function runTest(endpoint) {
    if (!selectedConnection) { message("testMessage", "Sélectionnez d'abord une configuration API.", true); return; }
    const labels = { status: "État du projet", files: "Mes fichiers", usage: "Consommation API" };
    document.querySelectorAll(".demo-card").forEach(button => button.disabled = true);
    hideMessage("testMessage"); $("resultPanel").classList.add("hidden");
    try {
      const result = await request("/api/connections/" + encodeURIComponent(selectedConnection) + "/test/" + endpoint, { method: "POST", body: "{}" });
      $("resultTitle").textContent = labels[endpoint] + " · " + result.duration_ms + " ms";
      $("resultStatus").textContent = "HTTP " + result.status + " · Succès";
      $("resultStatus").className = "status-pill ok";
      $("resultBody").textContent = JSON.stringify(result.data, null, 2);
      $("resultPanel").classList.remove("hidden");
      message("testMessage", "Test réussi. Le résultat a été ajouté à votre historique.");
    } catch (error) {
      $("resultTitle").textContent = labels[endpoint] || "Résultat du test";
      $("resultStatus").textContent = "Échec";
      $("resultStatus").className = "status-pill bad";
      $("resultBody").textContent = error.message;
      $("resultPanel").classList.remove("hidden");
      message("testMessage", error.message, true);
    } finally {
      document.querySelectorAll(".demo-card").forEach(button => button.disabled = false);
      await loadConnections(); await loadHistory();
    }
  }
  document.querySelectorAll(".demo-card").forEach(button => button.addEventListener("click", () => runTest(button.dataset.endpoint)));

  async function loadHistory() {
    try {
      const result = await request("/api/history");
      const host = $("historyList"); host.replaceChildren();
      if (!(result.history || []).length) { host.innerHTML = '<div class="empty-state">Aucun test enregistré pour le moment.</div>'; return; }
      result.history.forEach(item => {
        const row = document.createElement("div"); row.className = "history-row";
        const main = document.createElement("div");
        const title = document.createElement("b"); title.textContent = item.endpoint_label;
        const date = document.createElement("small"); date.textContent = new Date(item.created_at).toLocaleString();
        main.append(title, date);
        const state = document.createElement("span"); state.className = "status-pill " + (item.success ? "ok" : "bad"); state.textContent = item.success ? "Réussi" : (item.error_code || "Échec");
        const duration = document.createElement("span"); duration.className = "duration"; duration.textContent = item.duration_ms == null ? "—" : item.duration_ms + " ms";
        row.append(main, state, duration); host.append(row);
      });
    } catch (error) { $("historyList").textContent = error.message; }
  }
  $("reloadHistory").addEventListener("click", loadHistory);

  (async () => {
    try {
      const fragment = new URLSearchParams(window.location.hash.replace(/^#/, ""));
      const accessToken = fragment.get("access_token");
      const refreshToken = fragment.get("refresh_token");
      const authError = fragment.get("error_description") || fragment.get("error");
      if (accessToken || refreshToken || authError) {
        window.history.replaceState({}, document.title, window.location.pathname + window.location.search);
        if (authError) {
          message("authMessage", "Ce lien de confirmation est invalide ou a expiré. Demandez un nouveau lien pour continuer.", true);
          return;
        }
        try {
          const callback = await request("/api/auth/callback", {
            method: "POST",
            body: JSON.stringify({ access_token: accessToken, refresh_token: refreshToken })
          });
          if (callback.authenticated) {
            showWorkspace(callback.user);
            return;
          }
          message("authMessage", "La confirmation n'a pas pu aboutir. Demandez un nouveau lien et réessayez.", true);
        } catch {
          message("authMessage", "Ce lien de confirmation n'est plus valide. Demandez un nouveau lien et réessayez.", true);
        }
        return;
      }
      const cfg = await request("/api/config");
      if (!cfg.authReady || !cfg.credentialVaultReady) {
        message("authMessage", "Le service est en cours de configuration. Réessayez dans quelques instants.", true);
        return;
      }
      const result = await request("/api/auth/me");
      if (result.authenticated) showWorkspace(result.user);
    } catch { /* visiteur non connecté */ }
  })();
})();