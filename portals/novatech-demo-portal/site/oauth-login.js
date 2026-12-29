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
 if(!configured){msg("Enregistrez d’abord votre configuration OAuth.",true);return}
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
  const r=await fetch(api+path,{...opt,credentials:"include",signal:controller.signal,headers:{...(opt.body?{"Content-Type":"application/json"}:{}),...(opt.headers||{})}});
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
  
  const c=(d.connections||[]).find(x=>x.demo_slug==="oauth-only"&&x.is_active);
  configured=Boolean(c);$("connect").disabled=!configured;renderOAuthApplicationBrand(c);
  if(c){
   $("clientId").value=c.client_id;$("clientSecret").value="";
   $("clientSecret").placeholder="Déjà enregistré — laissez vide pour le conserver";
   $("credentialHint").textContent="Configuration retrouvée dans votre compte NOVATECH. Le Client Secret reste chiffré côté serveur : laissez le champ vide pour le conserver, ou saisissez une nouvelle valeur pour le remplacer.";
   msg("Votre configuration OAuth est retrouvée. Aucune ressaisie du secret n’est nécessaire.");
  }else{
   $("credentialHint").textContent="Première configuration : saisissez le Client ID et le Client Secret. Ils seront enregistrés dans votre compte NOVATECH.";
   msg("Configurez votre client OAuth une seule fois pour ce compte.");
  }
  updateClientIdHint();
  await me();
 }catch(e){if(e.status===401){redirectToAccount();return}msg(e.message,true)}
}
async function me(){
 try{
  const d=await call("/api/oauth-demo/oauth-only/me");
  $("identity").hidden=false;$("name").textContent=d.identity.name||"Compte UDC Share";
  $("email").textContent=d.identity.email||"Adresse e-mail non communiquée";
  $("subject").textContent="Identifiant pairwise : "+d.identity.sub;$("avatar").src=d.identity.picture||"";
  msg("Connexion OAuth active. Portées : "+d.scopes.join(", "));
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
 button.disabled=true;button.textContent="Vérification des identifiants…";
 try{
  const d=await call("/api/oauth-demo/connections/oauth-only",{method:"POST",body:JSON.stringify({
   client_id:$("clientId").value,client_secret:$("clientSecret").value
  })});
  configured=true;$("connect").disabled=false;renderOAuthApplicationBrand({application:d.application});$("clientSecret").value="";
  $("clientSecret").placeholder="Déjà enregistré — laissez vide pour le conserver";
  $("credentialHint").textContent="Client ID, Client Secret, autorisations et URI de retour gérés et vérifiés automatiquement auprès d’UDC Share. Configuration enregistrée chiffrée côté serveur NOVATECH.";
  saveMsg(d.client_secret_preserved
   ?"Vérification réussie. Configuration mise à jour ; le Client Secret existant a été conservé."
   :"Vérification UDC Share réussie. Configuration enregistrée de façon sécurisée.");
 }catch(e){if(e.status===401){saveMsg("Votre session NOVATECH a expiré. Reconnectez-vous depuis Mon compte, puis revenez à cette démonstration.",true);return}saveMsg(e.message,true)}
 finally{button.disabled=false;button.textContent="Tester et enregistrer"}
};
$("connect").onclick=()=>startOAuthPopup("oauth-only");
$("refresh").onclick=me;
$("logout").onclick=async()=>{try{await call("/api/oauth-demo/oauth-only/logout",{method:"POST"});$("identity").hidden=true;msg("Session UDC Share terminée. Votre compte et votre configuration NOVATECH sont conservés.")}catch(e){if(e.status===401){redirectToAccount();return}msg(e.message,true)}};
const oauthParams=new URLSearchParams(location.search);
if(oauthParams.has("connected")){
 msg("Autorisation UDC Share réussie.");
 notifyOAuthPopup("oauth-only",true);
}
if(oauthParams.has("oauth_error")){
 const oauthError=oauthParams.get("oauth_error");
 msg("Autorisation refusée ou annulée : "+oauthError,true);
 notifyOAuthPopup("oauth-only",false,oauthError);
}
load();
})();
