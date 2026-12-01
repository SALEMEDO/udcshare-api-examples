const $=id=>document.getElementById(id);
async function call(path,options={}){
  const response=await fetch(path,{credentials:"same-origin",cache:"no-store",...options});
  const body=await response.json().catch(()=>({}));
  if(!response.ok)throw new Error(body?.error?.message||body?.message||"La requête a échoué.");
  return body;
}
function status(text,error=false){$("message").textContent=text;$("message").className=error?"error":"";}
async function loadIdentity(){
  try{
    const data=await call("/api/me");
    $("identity").hidden=false;$("logout").hidden=false;
    $("name").textContent=data.identity?.name||"Nom non communiqué";
    $("email").textContent=data.identity?.email||"Adresse non communiquée";
    $("sub").textContent=data.identity?.sub||"—";
    status("Session UDCShare active. Scopes : "+(data.scopes||[]).join(" "));
  }catch(error){
    $("identity").hidden=true;$("logout").hidden=true;status(error.message);
  }
}
$("login").addEventListener("click",()=>{location.href="/auth/udcshare";});
$("refresh").addEventListener("click",loadIdentity);
$("logout").addEventListener("click",async()=>{
  try{await call("/auth/logout",{method:"POST"});await loadIdentity();}
  catch(error){status(error.message,true);}
});
loadIdentity();
