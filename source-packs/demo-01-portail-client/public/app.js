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
list().catch(error=>{$("ajouter").disabled=true;say(/^GOOGLE_DRIVE_(NOT_CONNECTED|REAUTH)/.test(error.code||"")?"Google Drive n’est pas encore relié à ce site. Reliez-le dans la console UDC Share, onglet Google Drive du projet.":error.message);});
