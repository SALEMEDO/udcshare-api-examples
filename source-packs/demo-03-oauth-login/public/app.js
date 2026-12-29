const $=id=>document.getElementById(id);
const RETURN_MESSAGES={denied:"Vous avez refusé la connexion. Rien n’a été partagé.",state:"La demande a expiré. Recommencez.",authorization:"La connexion n’a pas abouti. Réessayez."};
function say(text){$("message").textContent=text||"";$("message").hidden=!text;}
async function loadIdentity(){
  const response=await fetch("/api/me",{credentials:"same-origin",cache:"no-store"});
  const identity=response.ok?(await response.json()).identity:null;
  $("identity").hidden=!identity;$("guest").hidden=Boolean(identity);
  if(!identity)return;
  $("name").textContent=identity.name||"Non communiqué";
  $("email").textContent=identity.email||"Non communiquée";
  $("sub").textContent=identity.sub;
}
$("logout").addEventListener("click",async()=>{await fetch("/auth/logout",{method:"POST",credentials:"same-origin"});await loadIdentity();});
say(RETURN_MESSAGES[new URLSearchParams(location.search).get("oauth_error")]);
history.replaceState(null,"",location.pathname);
loadIdentity().catch(()=>say("Le serveur de ce site ne répond pas. Réessayez."));
