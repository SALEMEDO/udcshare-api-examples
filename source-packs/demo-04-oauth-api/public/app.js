const $=id=>document.getElementById(id);
async function api(path,options={}){
  const response=await fetch(path,{credentials:"same-origin",cache:"no-store",...options});
  const body=await response.json().catch(()=>({}));
  if(!response.ok)throw new Error(body?.error?.message||body?.message||"La requête a échoué.");
  return body;
}
function message(text,error=false){$("message").textContent=text;$("message").className=error?"error":"";}
function setConnected(yes){["list","upload"].forEach(id=>$(id).disabled=!yes);$("logout").hidden=!yes;}
async function loadIdentity(){
  try{
    const data=await api("/api/me");$("identity").hidden=false;
    $("name").textContent=data.identity?.name||"Utilisateur UDCShare";
    $("email").textContent=data.identity?.email||"";
    setConnected(true);message("Connexion OAuth active. Scopes : "+(data.scopes||[]).join(" "));
  }catch{$("identity").hidden=true;setConnected(false);message("Connectez-vous avec UDCShare pour utiliser les fichiers.");}
}
function renderFiles(payload){
  const files=Array.isArray(payload)?payload:(payload.files||payload.data?.files||[]);
  const host=$("files");host.replaceChildren();
  if(!files.length){const tr=document.createElement("tr"),td=document.createElement("td");td.colSpan=3;td.textContent="Aucun fichier.";tr.append(td);host.append(tr);return;}
  for(const file of files){
    const tr=document.createElement("tr");
    for(const value of [file.name||file.filename||"Fichier",file.id||"—"]){const td=document.createElement("td");td.textContent=value;tr.append(td);}
    const td=document.createElement("td"),download=document.createElement("button");download.className="secondary";download.textContent="Télécharger";
    download.addEventListener("click",()=>downloadFile(file.id,file.name||"fichier"));
    const button=document.createElement("button");button.className="secondary";button.textContent="Supprimer";
    button.addEventListener("click",async()=>{if(!confirm("Supprimer ce fichier ?"))return;try{await api("/api/files/"+encodeURIComponent(file.id),{method:"DELETE"});await listFiles();}catch(e){$("output").textContent=e.message;}});
    td.append(download,button);tr.append(td);host.append(tr);
  }
}
async function listFiles(){try{renderFiles(await api("/api/files"));}catch(e){$("output").textContent=e.message;}}
async function downloadFile(id,name){
  try{
    const response=await fetch("/api/files/"+encodeURIComponent(id)+"/download?name="+encodeURIComponent(name),{credentials:"same-origin",cache:"no-store"});
    if(!response.ok){const body=await response.json().catch(()=>({}));throw new Error(body?.error?.message||"Téléchargement refusé.");}
    const blob=await response.blob(),url=URL.createObjectURL(blob),link=document.createElement("a");
    link.href=url;link.download=name;document.body.appendChild(link);link.click();link.remove();
    window.setTimeout(()=>URL.revokeObjectURL(url),30000);
  }catch(error){$("output").textContent=error.message;}
}
$("login").addEventListener("click",()=>location.href="/auth/udcshare");
$("refresh").addEventListener("click",loadIdentity);
$("logout").addEventListener("click",async()=>{try{await api("/auth/logout",{method:"POST"});}finally{setConnected(false);$("identity").hidden=true;message("Session terminée.");}});
$("list").addEventListener("click",listFiles);
$("uploadForm").addEventListener("submit",async event=>{
  event.preventDefault();const file=$("file").files?.[0];if(!file)return;
  $("upload").disabled=true;
  try{
    const form=new FormData();form.append("file",file,file.name);
    const response=await fetch("/api/files",{method:"POST",body:form,credentials:"same-origin"});
    const body=await response.json().catch(()=>({}));
    if(!response.ok)throw new Error(body?.error?.message||"Dépôt refusé.");
    $("output").textContent=JSON.stringify(body,null,2);$("file").value="";await listFiles();
  }catch(e){$("output").textContent=e.message;}
  finally{$("upload").disabled=false;}
});
loadIdentity();
