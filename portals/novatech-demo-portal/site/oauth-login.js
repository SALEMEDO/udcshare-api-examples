(()=>{
const api=window.NOVATECH_API_BASE,$=id=>document.getElementById(id);
let configured=false;
const msg=(t,bad=false)=>{$("message").textContent=t;$("message").className="notice"+(bad?" error":"")};
function redirectToAccount(){const next=location.pathname+location.search+location.hash;location.replace("/app.html?next="+encodeURIComponent(next))}
async function call(path,opt={}){
 const r=await fetch(api+path,{...opt,credentials:"include",headers:{...(opt.body?{"Content-Type":"application/json"}:{}),...(opt.headers||{})}});
 const d=await r.json().catch(()=>({}));
 if(!r.ok){const e=new Error(d?.error?.message||d?.error||"Requête impossible");e.status=r.status;e.code=d?.error?.code;throw e}
 return d;
}
async function load(){
 try{
  const d=await call("/api/oauth-demo/config");
  
  const c=(d.connections||[]).find(x=>x.demo_slug==="oauth-only"&&x.is_active);
  configured=Boolean(c);$("connect").disabled=!configured;
  if(c){
   $("clientId").value=c.client_id;$("clientSecret").value="";
   $("clientSecret").placeholder="Déjà enregistré — laissez vide pour le conserver";
   $("credentialHint").textContent="Configuration retrouvée dans votre compte NOVATECH. Le Client Secret reste chiffré côté serveur : laissez le champ vide pour le conserver, ou saisissez une nouvelle valeur pour le remplacer.";
   msg("Votre configuration OAuth est retrouvée. Aucune ressaisie du secret n’est nécessaire.");
  }else{
   $("credentialHint").textContent="Première configuration : saisissez le Client ID et le Client Secret. Ils seront enregistrés dans votre compte NOVATECH.";
   msg("Configurez votre client OAuth une seule fois pour ce compte.");
  }
  await me();
 }catch(e){if(e.status===401){redirectToAccount();return}msg(e.message,true)}
}
async function me(){
 try{
  const d=await call("/api/oauth-demo/oauth-only/me");
  $("identity").hidden=false;$("name").textContent=d.identity.name||"Compte UDCShare";
  $("email").textContent=d.identity.email||"Adresse e-mail non communiquée";
  $("subject").textContent="Identifiant pairwise : "+d.identity.sub;$("avatar").src=d.identity.picture||"";
  msg("Connexion OAuth active. Portées : "+d.scopes.join(", "));
 }catch(e){$("identity").hidden=true;if(e.status===401&&e.code!=="OAUTH_SESSION_REQUIRED")redirectToAccount()}
}
const saveMsg=(t,bad=false)=>{msg(t,bad);const el=$("saveStatus");el.textContent=t;el.className="notice"+(bad?" error":"");el.hidden=false;el.scrollIntoView({behavior:"smooth",block:"nearest"})};
$("save").onclick=async()=>{
 const button=$("save");
 button.disabled=true;button.textContent="Vérification des identifiants…";
 try{
  const d=await call("/api/oauth-demo/connections/oauth-only",{method:"POST",body:JSON.stringify({
   client_id:$("clientId").value,client_secret:$("clientSecret").value
  })});
  configured=true;$("connect").disabled=false;$("clientSecret").value="";
  $("clientSecret").placeholder="Déjà enregistré — laissez vide pour le conserver";
  $("credentialHint").textContent="Client ID, Client Secret, autorisations et URI de retour gérés et vérifiés automatiquement auprès d’UDCShare. Configuration enregistrée chiffrée côté serveur NOVATECH.";
  saveMsg(d.client_secret_preserved
   ?"Vérification réussie. Configuration mise à jour ; le Client Secret existant a été conservé."
   :"Vérification UDCShare réussie. Configuration enregistrée de façon sécurisée.");
 }catch(e){if(e.status===401){redirectToAccount();return}saveMsg(e.message,true)}
 finally{button.disabled=false;button.textContent="Tester et enregistrer"}
};
$("connect").onclick=()=>{if(!configured){msg("Enregistrez d’abord votre configuration OAuth.",true);return}location.href=api+"/api/oauth-demo/oauth-only/authorize"};
$("refresh").onclick=me;
$("logout").onclick=async()=>{try{await call("/api/oauth-demo/oauth-only/logout",{method:"POST"});$("identity").hidden=true;msg("Session UDCShare terminée. Votre compte et votre configuration NOVATECH sont conservés.")}catch(e){if(e.status===401){redirectToAccount();return}msg(e.message,true)}};
if(new URLSearchParams(location.search).has("connected"))msg("Autorisation UDCShare réussie.");
if(new URLSearchParams(location.search).has("oauth_error"))msg("Autorisation refusée ou annulée : "+new URLSearchParams(location.search).get("oauth_error"),true);
load();
})();
