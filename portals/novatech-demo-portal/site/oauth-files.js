(()=>{
const api=window.NOVATECH_API_BASE,$=id=>document.getElementById(id);
let configured=false;
function notifyOAuthPopup(demoSlug,success,error=""){
 if(!window.opener||window.opener===window)return;
 try{
  window.opener.postMessage({source:"novatech-oauth",demoSlug,success,error},location.origin);
  window.close();
 }catch{}
}
function startOAuthPopup(demoSlug){
 if(!configured){msg("Enregistrez d’abord votre configuration OAuth + API.",true);return}
 const popup=window.open("about:blank","novatech-udcshare-"+demoSlug,"popup=yes,width=520,height=720,resizable=yes,scrollbars=yes");
 if(!popup){msg("La fenêtre de connexion a été bloquée. Autorisez les fenêtres contextuelles pour NOVATECH puis réessayez.",true);return}
 let finished=false;
 const cleanup=()=>{
  if(finished)return;
  finished=true;
  window.removeEventListener("message",onMessage);
  window.clearInterval(closeWatcher);
 };
 const onMessage=event=>{
  if(event.origin!==location.origin||event.source!==popup||event.data?.source!=="novatech-oauth"||event.data?.demoSlug!==demoSlug)return;
  cleanup();
  if(event.data.success){
   msg("Autorisation UDC Share réussie. Vérification de la session…");
   me();
  }else{
   msg("Autorisation UDC Share annulée ou refusée"+(event.data.error?": "+event.data.error:"")+" .",true);
  }
 };
 window.addEventListener("message",onMessage);
 const closeWatcher=window.setInterval(async()=>{
  if(finished||!popup.closed)return;
  cleanup();
  const connected=await me();
  if(!connected)msg("La fenêtre de connexion a été fermée avant la fin de l’autorisation.",true);
 },500);
 popup.location.href=api+"/api/oauth-demo/"+demoSlug+"/authorize";
 popup.focus();
}
const msg=(t,bad=false)=>{$("message").textContent=t;$("message").className="notice"+(bad?" error":"")};
const out=d=>{$("output").textContent=JSON.stringify(d,null,2)};
function redirectToAccount(){const next=location.pathname+location.search+location.hash;location.replace("/app.html?next="+encodeURIComponent(next))}
function renderOAuthApplicationBrand(connection){
 const brand=$("oauthApplicationBrand"),logo=$("oauthApplicationLogo");
 if(!brand||!logo)return;
 const logoUrl=String(connection?.application_logo_url||connection?.application?.logo_url||"").trim();
 logo.alt="Logo du projet UDC Share";
 logo.onerror=()=>{
  logo.removeAttribute("src");
  logo.hidden=true;
  brand.hidden=true;
 };
 if(!logoUrl){
  logo.removeAttribute("src");
  logo.hidden=true;
  brand.hidden=true;
  return;
 }
 logo.hidden=false;
 brand.hidden=false;
 if(logo.getAttribute("src")!==logoUrl)logo.src=logoUrl;
}
async function call(path,opt={}){
 if(!api)throw new Error("L’URL de l’API NOVATECH est absente. Rechargez la page puis réessayez.");
 const controller=new AbortController();
 const timeout=setTimeout(()=>controller.abort(),65000);
 try{
  const r=await fetch(api+path,{...opt,credentials:"include",signal:controller.signal,headers:{...(opt.headers||{})}});
  const d=await r.json().catch(()=>({}));
  if(!r.ok){
   const payload=d?.error;
   const detail=payload&&typeof payload==="object"?payload.message:(typeof payload==="string"?payload:"");
   const e=new Error(detail||d?.message||"Requête impossible. Vérifiez le message affiché puis réessayez.");
   e.status=r.status;e.code=payload&&typeof payload==="object"?payload.code:d?.code;throw e;
  }
  return d;
 }catch(e){
  if(e.name==="AbortError")throw new Error("L’API NOVATECH n’a pas répondu après 65 secondes. Aucun identifiant n’a été enregistré.");
  if(e instanceof TypeError)throw new Error("Impossible de joindre l’API NOVATECH. Vérifiez votre connexion Internet puis réessayez.");
  throw e;
 }finally{clearTimeout(timeout)}
}
async function load(){
 try{
  const d=await call("/api/oauth-demo/config");
  const c=(d.connections||[]).find(x=>x.demo_slug==="oauth-api"&&x.is_active);
  configured=Boolean(c);
  ["connect","list","upload","delete"].forEach(id=>$(id).disabled=!configured);renderOAuthApplicationBrand(c);
  if(c){
   $("clientId").value=c.client_id;

   $("clientSecret").value="";$("apiKey").value="";
   $("clientSecret").placeholder="Déjà enregistré — laissez vide pour le conserver";
   $("apiKey").placeholder="Déjà enregistrée — laissez vide pour la conserver";
   $("credentialHint").textContent="Configuration retrouvée dans votre compte NOVATECH. Le Client Secret OAuth et la clé API sont conservés chiffrés côté serveur. Laissez ces champs vides pour les garder ; saisissez une nouvelle valeur uniquement pour la remplacer.";
   msg("Votre configuration OAuth + API est retrouvée. La ressource API est reconnue automatiquement ; les secrets peuvent être conservés sans ressaisie.");
  }else{
   $("credentialHint").textContent="Première configuration : renseignez le Client ID OAuth, le Client Secret OAuth et la clé API privée. UDC Share retrouve automatiquement la ressource API liée au client OAuth et vérifie leur association.";
   msg("Configurez votre client OAuth + API une seule fois pour ce compte.");
  }
  updateClientIdHint();
  await me();
 }catch(e){if(e.status===401){redirectToAccount();return}msg(e.message,true)}
}
async function me(){
 try{
  const d=await call("/api/oauth-demo/oauth-api/me");
  $("identity").hidden=false;$("identity").textContent="Connecté : "+(d.identity.name||d.identity.email||d.identity.sub)+" · scopes : "+d.scopes.join(", ");
  msg("Session OAuth active.");
  return true;
 }catch(e){$("identity").hidden=true;if(e.status===401&&e.code!=="OAUTH_SESSION_REQUIRED")redirectToAccount();return false}
}
const saveMsg=(t,bad=false)=>{msg(t,bad);const el=$("saveStatus");el.textContent=t;el.className="notice"+(bad?" error":"");el.hidden=false;el.scrollIntoView({behavior:"smooth",block:"nearest"})};
function oauthClientIdError(){
 const value=String($("clientId").value||"").trim();
 if(!value)return "Saisissez le Client ID OAuth UDC Share.";
 if(/^udcs_/i.test(value))return "Le champ Client ID contient un Client Secret (préfixe udcs_). Le vrai Client ID UDC Share commence par udc_. Copiez le Client ID depuis l’onglet OAuth d’UDC Share, pas le secret.";
 if(!/^udc_/i.test(value))return "Format du Client ID incorrect : UDC Share utilise le préfixe udc_. Le préfixe udcs_ est réservé au Client Secret.";
 return "";
}
function updateClientIdHint(){
 const hint=$("clientIdHint");
 if(!hint)return;
 const error=oauthClientIdError();
 hint.textContent=error||"Format reconnu : Client ID udc_… · Client Secret udcs_….";
 hint.style.color=error?"var(--danger)":"var(--muted)";
}
$("clientId").addEventListener("input",updateClientIdHint);
updateClientIdHint();
$("save").onclick=async()=>{
 const button=$("save");
 const idError=oauthClientIdError();
 if(idError){saveMsg(idError,true);return;}
 button.disabled=true;button.textContent="Vérification OAuth et API…";saveMsg("Vérification en cours auprès d’UDC Share…");
 try{
  const d=await call("/api/oauth-demo/connections/oauth-api",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({
   client_id:$("clientId").value,client_secret:$("clientSecret").value,
    api_key:$("apiKey").value
  })});
  configured=true;["connect","list","upload","delete"].forEach(id=>$(id).disabled=false);renderOAuthApplicationBrand({application:d.application});
  $("clientSecret").value="";$("apiKey").value="";
  $("clientSecret").placeholder="Déjà enregistré — laissez vide pour le conserver";
  $("apiKey").placeholder="Déjà enregistrée — laissez vide pour la conserver";
  $("credentialHint").textContent="Client OAuth, ressource API associée et clé privée vérifiés sur le même projet UDC Share. Les deux secrets sont conservés chiffrés côté serveur NOVATECH.";
  saveMsg((d.client_secret_preserved?"Client Secret conservé. ":"Client Secret enregistré. ")+(d.api_key_preserved?"Clé API conservée. ":"Clé API enregistrée. ")+"Vérification OAuth + API réussie ; configuration sauvegardée.");
 }catch(e){if(e.status===401){saveMsg("Votre session NOVATECH a expiré. Reconnectez-vous depuis Mon compte, puis revenez à cette démonstration.",true);return}saveMsg(e.message,true)}
 finally{button.disabled=false;button.textContent="Tester et enregistrer"}
};
$("connect").onclick=()=>startOAuthPopup("oauth-api");
$("me").onclick=me;
$("logout").onclick=async()=>{try{await call("/api/oauth-demo/oauth-api/logout",{method:"POST"});$("identity").hidden=true;msg("Session UDC Share terminée. Votre compte et votre configuration NOVATECH sont conservés.")}catch(e){if(e.status===401){redirectToAccount();return}msg(e.message,true)}};
$("list").onclick=async()=>{try{out(await call("/api/oauth-demo/files"))}catch(e){if(e.status===401){redirectToAccount();return}out({error:e.message})}};
$("upload").onclick=async()=>{
 const file=$("file").files[0];if(!file)return msg("Choisissez un fichier.",true);if(file.size>50*1024*1024)return msg("Fichier supérieur à 50 Mo.",true);
 const form=new FormData();form.append("file",file);
 try{const r=await fetch(api+"/api/oauth-demo/files",{method:"POST",credentials:"include",body:form});const d=await r.json();if(!r.ok){const e=new Error(d?.error?.message||"Upload refusé");e.status=r.status;throw e}out(d)}
 catch(e){if(e.status===401){redirectToAccount();return}out({error:e.message})}
};
$("delete").onclick=async()=>{const id=$("fileId").value.trim();if(!id)return msg("Saisissez l'ID du fichier à supprimer.",true);try{out(await call("/api/oauth-demo/files/"+encodeURIComponent(id),{method:"DELETE"}))}catch(e){if(e.status===401){redirectToAccount();return}out({error:e.message})}};
const oauthParams=new URLSearchParams(location.search);
if(oauthParams.has("connected")){
 msg("Autorisation UDC Share réussie.");
 notifyOAuthPopup("oauth-api",true);
}
if(oauthParams.has("oauth_error")){
 const oauthError=oauthParams.get("oauth_error");
 msg("Autorisation refusée ou annulée : "+oauthError,true);
 notifyOAuthPopup("oauth-api",false,oauthError);
}
load();
})();
