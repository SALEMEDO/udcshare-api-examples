(()=>{
const api=window.NOVATECH_API_BASE,$=id=>document.getElementById(id);
let configured=false;
const msg=(t,bad=false)=>{$("message").textContent=t;$("message").className="notice"+(bad?" error":"")};
const out=d=>{$("output").textContent=JSON.stringify(d,null,2)};
function redirectToAccount(){const next=location.pathname+location.search+location.hash;location.replace("/app.html?next="+encodeURIComponent(next))}
async function call(path,opt={}){
 const r=await fetch(api+path,{...opt,credentials:"include",headers:{...(opt.headers||{})}});
 const d=await r.json().catch(()=>({}));
 if(!r.ok){const e=new Error(d?.error?.message||d?.error||"Requête impossible");e.status=r.status;e.code=d?.error?.code;throw e}
 return d;
}
async function load(){
 try{
  const d=await call("/api/oauth-demo/config");
  const c=(d.connections||[]).find(x=>x.demo_slug==="oauth-api"&&x.is_active);
  configured=Boolean(c);
  ["connect","list","upload","delete"].forEach(id=>$(id).disabled=!configured);
  if(c){
   $("clientId").value=c.client_id;

   $("clientSecret").value="";$("apiKey").value="";
   $("clientSecret").placeholder="Déjà enregistré — laissez vide pour le conserver";
   $("apiKey").placeholder="Déjà enregistrée — laissez vide pour la conserver";
   $("credentialHint").textContent="Configuration retrouvée dans votre compte NOVATECH. Le Client Secret OAuth et la clé API sont conservés chiffrés côté serveur. Laissez ces champs vides pour les garder ; saisissez une nouvelle valeur uniquement pour la remplacer.";
   msg("Votre configuration OAuth + API est retrouvée. La ressource API est reconnue automatiquement ; les secrets peuvent être conservés sans ressaisie.");
  }else{
   $("credentialHint").textContent="Première configuration : renseignez le Client ID OAuth, le Client Secret OAuth et la clé API privée. UDCShare retrouve automatiquement la ressource API liée au client OAuth et vérifie leur association.";
   msg("Configurez votre client OAuth + API une seule fois pour ce compte.");
  }
  await me();
 }catch(e){if(e.status===401){redirectToAccount();return}msg(e.message,true)}
}
async function me(){
 try{
  const d=await call("/api/oauth-demo/oauth-api/me");
  $("identity").hidden=false;$("identity").textContent="Connecté : "+(d.identity.name||d.identity.email||d.identity.sub)+" · scopes : "+d.scopes.join(", ");
  msg("Session OAuth active.");
 }catch(e){$("identity").hidden=true;if(e.status===401&&e.code!=="OAUTH_SESSION_REQUIRED")redirectToAccount()}
}
const saveMsg=(t,bad=false)=>{msg(t,bad);const el=$("saveStatus");el.textContent=t;el.className="notice"+(bad?" error":"");el.hidden=false;el.scrollIntoView({behavior:"smooth",block:"nearest"})};
$("save").onclick=async()=>{
 const button=$("save");
 button.disabled=true;button.textContent="Vérification OAuth et API…";saveMsg("Vérification en cours auprès d’UDCShare…");
 try{
  const d=await call("/api/oauth-demo/connections/oauth-api",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({
   client_id:$("clientId").value,client_secret:$("clientSecret").value,
    api_key:$("apiKey").value
  })});
  configured=true;["connect","list","upload","delete"].forEach(id=>$(id).disabled=false);
  $("clientSecret").value="";$("apiKey").value="";
  $("clientSecret").placeholder="Déjà enregistré — laissez vide pour le conserver";
  $("apiKey").placeholder="Déjà enregistrée — laissez vide pour la conserver";
  $("credentialHint").textContent="Client OAuth, ressource API associée et clé privée vérifiés sur le même projet UDCShare. Les deux secrets sont conservés chiffrés côté serveur NOVATECH.";
  saveMsg((d.client_secret_preserved?"Client Secret conservé. ":"Client Secret enregistré. ")+(d.api_key_preserved?"Clé API conservée. ":"Clé API enregistrée. ")+"Vérification OAuth + API réussie ; configuration sauvegardée.");
 }catch(e){if(e.status===401){redirectToAccount();return}saveMsg(e.message,true)}
 finally{button.disabled=false;button.textContent="Tester et enregistrer"}
};
$("connect").onclick=()=>{if(!configured){msg("Enregistrez d’abord votre configuration OAuth + API.",true);return}location.href=api+"/api/oauth-demo/oauth-api/authorize"};
$("me").onclick=me;
$("logout").onclick=async()=>{try{await call("/api/oauth-demo/oauth-api/logout",{method:"POST"});$("identity").hidden=true;msg("Session UDCShare terminée. Votre compte et votre configuration NOVATECH sont conservés.")}catch(e){if(e.status===401){redirectToAccount();return}msg(e.message,true)}};
$("list").onclick=async()=>{try{out(await call("/api/oauth-demo/files"))}catch(e){if(e.status===401){redirectToAccount();return}out({error:e.message})}};
$("upload").onclick=async()=>{
 const file=$("file").files[0];if(!file)return msg("Choisissez un fichier.",true);if(file.size>50*1024*1024)return msg("Fichier supérieur à 50 Mo.",true);
 const form=new FormData();form.append("file",file);
 try{const r=await fetch(api+"/api/oauth-demo/files",{method:"POST",credentials:"include",body:form});const d=await r.json();if(!r.ok){const e=new Error(d?.error?.message||"Upload refusé");e.status=r.status;throw e}out(d)}
 catch(e){if(e.status===401){redirectToAccount();return}out({error:e.message})}
};
$("delete").onclick=async()=>{const id=$("fileId").value.trim();if(!id)return msg("Saisissez l'ID du fichier à supprimer.",true);try{out(await call("/api/oauth-demo/files/"+encodeURIComponent(id),{method:"DELETE"}))}catch(e){if(e.status===401){redirectToAccount();return}out({error:e.message})}};
if(new URLSearchParams(location.search).has("connected"))msg("Autorisation UDCShare réussie.");
load();
})();
