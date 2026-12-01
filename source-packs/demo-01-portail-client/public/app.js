const $ = id => document.getElementById(id);
const fmtSize = value => {
  const n=Number(value||0); if(n<1024)return n+" o";
  if(n<1024*1024)return (n/1024).toFixed(1)+" Ko";
  return (n/1024/1024).toFixed(1)+" Mo";
};
async function api(path, options={}) {
  const response=await fetch(path,{cache:"no-store",...options});
  const body=await response.json().catch(()=>({}));
  if(!response.ok)throw new Error(body?.error?.message||body?.message||"La requête a échoué.");
  return body;
}
function rowsFrom(payload) {
  if(Array.isArray(payload))return payload;
  return payload?.files||payload?.data?.files||payload?.data||[];
}
function renderFiles(payload) {
  const rows=$("fileRows");rows.replaceChildren();
  const files=rowsFrom(payload);
  $("fileCount").textContent=files.length.toLocaleString("fr-FR");
  if(!files.length){const tr=document.createElement("tr"),td=document.createElement("td");td.colSpan=5;td.textContent="Aucun fichier pour le moment.";tr.append(td);rows.append(tr);return;}
  for(const file of files){
    const tr=document.createElement("tr");
    const cells=[file.name||file.filename||"Fichier",file.mime_type||file.mimeType||"—",fmtSize(file.size),file.created_at||file.createdAt||"—"];
    cells.forEach(value=>{const td=document.createElement("td");td.textContent=value;tr.append(td);});
    const action=document.createElement("td");
    const download=document.createElement("button");download.textContent="Télécharger";
    download.addEventListener("click",()=>downloadFile(file.id,file.name||"fichier"));
    const remove=document.createElement("button");remove.textContent="Supprimer";remove.className="secondary";
    remove.addEventListener("click",()=>deleteFile(file.id));
    action.append(download,remove);tr.append(action);rows.append(tr);
  }
}
async function refresh(){
  $("apiStatus").textContent="Vérification…";
  try{
    const [status,files,stats,usage]=await Promise.all([
      api("/api/status"),api("/api/files"),api("/api/stats"),api("/api/usage")
    ]);
    $("apiStatus").textContent="API UDCShare connectée";
    renderFiles(files);
    $("used").textContent=fmtSize(usage?.usage?.storage_used||usage?.storage_used||stats?.storage_used||0);
    const count=usage?.quota?.used??stats?.requests?.used??stats?.request_count;
    const limit=usage?.quota?.limit??stats?.requests?.limit;
    $("quota").textContent=count==null?"Voir détails API":String(count)+(limit==null?"":" / "+limit);
    $("listMessage").textContent="Ressource active : "+(status?.project?.name||status?.name||"UDCShare");
  }catch(error){$("apiStatus").textContent="API indisponible";$("listMessage").textContent=error.message;$("listMessage").className="message error";}
}
async function downloadFile(id,name){
  try{
    const response=await fetch("/api/files/"+encodeURIComponent(id)+"/download");
    if(!response.ok)throw new Error("Téléchargement refusé.");
    const blob=await response.blob(),url=URL.createObjectURL(blob),a=document.createElement("a");
    a.href=url;a.download=name;a.click();URL.revokeObjectURL(url);
  }catch(error){$("listMessage").textContent=error.message;}
}
async function deleteFile(id){
  if(!confirm("Supprimer définitivement ce fichier de la ressource UDCShare ?"))return;
  try{await api("/api/files/"+encodeURIComponent(id),{method:"DELETE"});await refresh();}
  catch(error){$("listMessage").textContent=error.message;}
}
$("uploadForm").addEventListener("submit",async event=>{
  event.preventDefault();const file=$("fileInput").files?.[0];if(!file)return;
  $("uploadButton").disabled=true;$("uploadMessage").textContent="Envoi en cours…";
  try{
    const form=new FormData();form.append("file",file,file.name);
    const response=await fetch("/api/files",{method:"POST",body:form});
    const body=await response.json().catch(()=>({}));
    if(!response.ok)throw new Error(body?.error?.message||"Le dépôt a échoué.");
    $("uploadMessage").textContent="Fichier envoyé : "+(body.file?.name||file.name);
    $("uploadForm").reset();await refresh();
  }catch(error){$("uploadMessage").textContent=error.message;$("uploadMessage").className="message error";}
  finally{$("uploadButton").disabled=false;}
});
$("refreshButton").addEventListener("click",refresh);
refresh();
