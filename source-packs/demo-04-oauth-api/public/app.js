const $=id=>document.getElementById(id);
function say(text){$("message").textContent=text||"";$("message").hidden=!text;}
function size(n){const u=n<1024?[n,"octets"]:n<1048576?[n/1024,"Ko"]:[n/1048576,"Mo"];return u[0].toLocaleString("fr-FR",{maximumFractionDigits:1})+" "+u[1];}
async function api(path,options={}){
  const response=await fetch(path,{credentials:"same-origin",cache:"no-store",...options});
  const body=await response.json().catch(()=>({}));
  if(!response.ok)throw Object.assign(new Error(body.error?.message||"La demande a échoué. Réessayez."),{code:body.error?.code,status:response.status});
  return body;
}
function row(file){
  const li=document.createElement("li"),info=document.createElement("div"),small=document.createElement("small");li.className="ligne";
  info.textContent=file.name;small.textContent=size(Number(file.size||0))+", "+new Date(file.created_at).toLocaleDateString("fr-FR");info.append(small);
  const open=document.createElement("a");open.textContent="Télécharger";open.href="/api/files/"+encodeURIComponent(file.id)+"/download?name="+encodeURIComponent(file.name);
  const remove=document.createElement("button");remove.type="button";remove.className="lien";remove.textContent="Supprimer";remove.setAttribute("aria-label","Supprimer "+file.name);
  remove.addEventListener("click",async()=>{if(!confirm("Supprimer « "+file.name+" » ?"))return;try{await api("/api/files/"+encodeURIComponent(file.id),{method:"DELETE"});await list();}catch(error){say(error.message);}});
  li.append(info,open,remove);return li;
}
async function list(){
  const files=(await api("/api/files")).files||[];
  $("files").replaceChildren(...files.map(row));$("vide").hidden=files.length>0;
}
$("ajouter").addEventListener("click",()=>$("file").click());
$("file").addEventListener("change",async()=>{
  const file=$("file").files[0];if(!file)return;
  const form=new FormData();form.append("file",file,file.name);
  $("ajouter").disabled=true;say("Envoi de « "+file.name+" »…");
  try{await api("/api/files",{method:"POST",body:form});say("");await list();}catch(error){say(error.message);}
  $("ajouter").disabled=false;$("file").value="";
});
const RETURN_MESSAGES={denied:"Vous avez refusé la connexion. Rien n’a été partagé.",state:"La demande a expiré. Recommencez.",authorization:"La connexion n’a pas abouti. Réessayez.",drive_denied:"Votre Google Drive n’est pas relié. Vous pouvez recommencer.",drive:"Google Drive n’a pas pu être relié. Réessayez."};
async function start(){
  const me=await fetch("/api/me",{credentials:"same-origin",cache:"no-store"});
  const identity=me.ok?(await me.json()).identity:null;
  $("guest").hidden=Boolean(identity);$("espace").hidden=!identity;
  if(!identity)return;
  $("email").textContent=identity.email||identity.name||"";
  try{await list();$("dossier").hidden=false;}
  catch(error){
    const drive=/^GOOGLE_DRIVE_(NOT_CONNECTED|REAUTH_REQUIRED)$/.test(error.code||"");
    $("drive").hidden=!drive;if(!drive)say(error.message);
  }
}
$("logout").addEventListener("click",async()=>{await fetch("/auth/logout",{method:"POST",credentials:"same-origin"});location.assign("/");});
say(RETURN_MESSAGES[new URLSearchParams(location.search).get("erreur")]);
history.replaceState(null,"",location.pathname);
start().catch(()=>say("Le serveur de ce site ne répond pas. Réessayez."));
