(() => {
  const params=new URLSearchParams(location.search);
  const demo=params.get("demo")||"";
  const labels={
    "demo-01":"Démo 1 — Portail de gestion des fichiers",
    "demo-03":"Démo 3 — Connexion OAuth / OpenID Connect",
    "demo-04":"Démo 4 — Connexion OAuth + API fichiers",
    "demo-05":"Démo 5 — Recrutement digital et Dropzone"
  };
  const $=id=>document.getElementById(id);
  const API=window.NOVATECH_API_BASE||"";
  if(!labels[demo]){
    $("title").textContent="Prompt inconnu";$("prompt").textContent="Cette démonstration ne possède pas de prompt.";return;
  }
  $("title").textContent=labels[demo]+" · Prompt IA";
  $("downloadSource").href=API+"/api/source-packs/"+demo+"/download";
  $("copyPrompt").disabled=true;
  fetch(API+"/api/source-packs/"+demo+"/prompt",{cache:"no-store"})
    .then(async response=>{
      const text=await response.text();
      if(!response.ok)throw new Error("Impossible de charger le prompt.");
      $("prompt").textContent=text;$("copyPrompt").disabled=false;
      $("status").textContent="Prompt prêt à lire et à copier.";
    })
    .catch(error=>{$("prompt").textContent=error.message;$("status").textContent=error.message;});
  $("copyPrompt").addEventListener("click",async()=>{
    try{await navigator.clipboard.writeText($("prompt").textContent);$("status").textContent="Prompt copié."; }
    catch{$("status").textContent="La copie automatique n'est pas disponible sur cet appareil. Sélectionnez le texte pour le copier.";}
  });
})();