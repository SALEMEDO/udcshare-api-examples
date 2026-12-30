(() => {
  const API = window.NOVATECH_API_BASE;
  const params = new URLSearchParams(location.search);
  const token = params.get("token") || "";
  const $ = id => document.getElementById(id);
  const state = { details:null, answers:{}, files:{}, campaign:null, documents:[], questions:[] };

  function showMessage(id,text,error=false){
    const node=$(id);node.textContent=text;node.classList.remove("hidden","error");
    if(error)node.classList.add("error");
  }
  function hideMessage(id){$(id).classList.add("hidden");$(id).classList.remove("error");}
  function setStep(step){
    const details=step===1;
    $("candidateDetailsForm").classList.toggle("hidden",!details);
    $("candidateUploadStep").classList.toggle("hidden",details);
    $("candidateStepOne").classList.toggle("active",details);
    $("candidateStepTwo").classList.toggle("active",!details);
  }
  function formatBytes(bytes){
    if(bytes<1024)return bytes+" octets";
    if(bytes<1024*1024)return(bytes/1024).toFixed(1)+" Ko";
    return(bytes/1024/1024).toFixed(1)+" Mo";
  }
  function acceptedExtensions(document){return Array.isArray(document.extensions)?document.extensions: ["pdf","doc","docx"];}
  function renderQuestions(){
    const host=$("candidateQuestions");
    host.replaceChildren();
    if(!state.questions.length){
      const note=document.createElement("p");note.className="recruitment-status";note.textContent="Aucune question complémentaire pour cette campagne.";
      host.appendChild(note);return;
    }
    for(const question of state.questions){
      const wrap=document.createElement("div");wrap.className="candidate-question";
      const label=document.createElement("label");label.htmlFor="answer_"+question.key;
      label.textContent=question.label+(question.required?" *":"");
      let control;
      if(question.type==="long_text"){
        control=document.createElement("textarea");control.rows=4;control.maxLength=5000;
      }else if(question.type==="select"||question.type==="yes_no"){
        control=document.createElement("select");
        const empty=document.createElement("option");empty.value="";empty.textContent="Sélectionnez une réponse";control.appendChild(empty);
        const options=question.type==="yes_no"?[{value:"true",label:"Oui"},{value:"false",label:"Non"}]:(question.options||[]).map(v=>({value:v,label:v}));
        for(const item of options){const option=document.createElement("option");option.value=item.value;option.textContent=item.label;control.appendChild(option);}
      }else{
        control=document.createElement("input");
        control.type=question.type==="number"?"number":question.type==="date"?"date":"text";
        control.maxLength=question.type==="number"?undefined:500;
        if(question.type==="number"){control.min="0";control.step="any";}
      }
      control.id="answer_"+question.key;control.dataset.questionKey=question.key;
      if(question.required)control.required=true;
      wrap.append(label,control);host.appendChild(wrap);
    }
  }
  function renderDocuments(){
    const host=$("candidateDocuments");host.replaceChildren();
    state.files={};
    for(const documentSchema of state.documents){
      const card=document.createElement("section");card.className="candidate-doc-card";card.dataset.documentKey=documentSchema.key;
      const titleRow=document.createElement("div");titleRow.className="candidate-doc-title";
      const title=document.createElement("strong");title.textContent=documentSchema.label;
      const required=document.createElement("small");required.textContent=documentSchema.required?"OBLIGATOIRE":"FACULTATIF";
      titleRow.append(title,required);
      const formats=document.createElement("small");formats.className="recruitment-status";
      formats.textContent="Formats : "+acceptedExtensions(documentSchema).join(", ").toUpperCase()+" · 15 Mo maximum";
      const drop=document.createElement("div");drop.className="candidate-doc-drop";
      const input=document.createElement("input");input.type="file";input.className="candidate-hidden-input";
      input.id="document_"+documentSchema.key;input.accept=acceptedExtensions(documentSchema).map(ext=>"."+ext).join(",");
      const choose=document.createElement("button");choose.type="button";choose.className="btn small ghost";choose.textContent="Choisir un fichier";
      const selected=document.createElement("span");selected.className="candidate-doc-selected";selected.textContent="Aucun fichier sélectionné";
      choose.addEventListener("click",()=>input.click());
      input.addEventListener("change",()=>selectDocument(documentSchema,input.files?.[0]||null,selected,choose));
      ["dragenter","dragover"].forEach(name=>card.addEventListener(name,event=>{event.preventDefault();card.classList.add("is-dragover");}));
      ["dragleave","drop"].forEach(name=>card.addEventListener(name,event=>{event.preventDefault();card.classList.remove("is-dragover");}));
      card.addEventListener("drop",event=>{
        if(event.dataTransfer?.files?.[0]){
          const transfer=event.dataTransfer;
          try{input.files=transfer.files;}catch{}
          selectDocument(documentSchema,transfer.files[0],selected,choose);
        }
      });
      drop.append(choose,selected,input);card.append(titleRow,formats,drop);host.appendChild(card);
    }
  }
  function selectDocument(schema,file,display,button){
    hideMessage("candidateUploadMessage");
    if(!file){delete state.files[schema.key];display.textContent="Aucun fichier sélectionné";button.textContent="Choisir un fichier";return;}
    const ext=(file.name.split(".").pop()||"").toLowerCase();
    if(!acceptedExtensions(schema).includes(ext)){
      delete state.files[schema.key];display.textContent="Format non autorisé";
      showMessage("candidateUploadMessage","Format non autorisé pour "+schema.label+".",true);return;
    }
    if(!file.size){delete state.files[schema.key];display.textContent="Fichier vide";showMessage("candidateUploadMessage","Le fichier "+schema.label+" est vide.",true);return;}
    if(file.size>15*1024*1024){delete state.files[schema.key];display.textContent="Fichier trop volumineux";showMessage("candidateUploadMessage","Le fichier "+schema.label+" dépasse 15 Mo.",true);return;}
    state.files[schema.key]=file;display.textContent=file.name+" · "+formatBytes(file.size);button.textContent="Remplacer";
  }
  async function loadCampaign(){
    if(!API||!token)throw new Error("Lien de candidature incomplet. Utilisez le lien fourni par le responsable.");
    const response=await fetch(API+"/api/dropzone/public/"+encodeURIComponent(token),{cache:"no-store",credentials:"omit"}).catch(()=>{throw new Error("Le serveur de NOVATECH ne répond pas pour le moment. Réessayez un peu plus tard.");});
    const payload=await response.json().catch(()=>({}));
    if(!response.ok){
      if(response.status===404||response.status===410){
        $("candidateLoading").classList.add("hidden");$("candidateClosed").classList.remove("hidden");throw null;
      }
      throw new Error(payload?.error?.message||"Impossible de charger l’offre de recrutement.");
    }
    state.campaign=payload.campaign;
    state.documents=Array.isArray(payload.campaign.documents)?payload.campaign.documents:[];
    state.questions=Array.isArray(payload.campaign.questions)?payload.campaign.questions:[];
    $("campaignTitle").textContent=payload.campaign.title;
    $("campaignDescription").textContent=payload.campaign.description||"Veuillez remplir vos informations puis joindre les pièces demandées.";
    $("candidateDocumentInstructions").textContent="Pièces à fournir pour : "+payload.campaign.title+". Les éléments marqués obligatoires doivent être joints. Formats acceptés selon chaque pièce, 15 Mo maximum par fichier.";
    renderQuestions();renderDocuments();
    $("candidateLoading").classList.add("hidden");$("candidateFormCard").classList.remove("hidden");
  }
  function validateDetails(){
    const form=$("candidateDetailsForm");
    if(!form.reportValidity())return false;
    if(!$("candidateConsent").checked){
      showMessage("candidateDetailsMessage","Veuillez confirmer votre accord pour le traitement de votre dossier.",true);return false;
    }
    const answers={};
    for(const question of state.questions){
      const control=$("answer_"+question.key);const raw=control?.value??"";
      if(question.required&&!String(raw).trim()){
        showMessage("candidateDetailsMessage","Répondez à la question : "+question.label,true);control?.focus();return false;
      }
      if(question.type==="yes_no")answers[question.key]=raw===""?"":raw==="true";
      else answers[question.key]=raw;
    }
    state.answers=answers;
    state.details={
      last_name:$("lastName").value.trim(),
      middle_name:$("middleName").value.trim(),
      first_name:$("firstName").value.trim(),
      email:$("candidateEmail").value.trim(),
      phone:$("candidatePhone").value.trim(),
      city:$("candidateCity").value.trim(),
      consent:"accepted"
    };
    $("summaryName").textContent=[state.details.last_name,state.details.middle_name,state.details.first_name].filter(Boolean).join(" ");
    $("summaryEmail").textContent=state.details.email;
    $("summaryPhone").textContent=state.details.phone;
    $("summaryCity").textContent=state.details.city||"—";
    setStep(2);return true;
  }
  function validateDocuments(){
    for(const schema of state.documents){
      if(schema.required&&!state.files[schema.key]){
        showMessage("candidateUploadMessage","Ajoutez la pièce obligatoire : "+schema.label+".",true);return false;
      }
    }
    if(!Object.keys(state.files).length){
      showMessage("candidateUploadMessage","Ajoutez au moins une pièce jointe pour transmettre votre dossier.",true);return false;
    }
    return true;
  }
  async function submitApplication(){
    if(!state.details||!validateDocuments())return;
    const button=$("submitCandidate");button.disabled=true;button.textContent="Transmission du dossier…";hideMessage("candidateUploadMessage");
    const body=new FormData();
    for(const [key,value] of Object.entries(state.details))body.append(key,value);
    body.append("answers",JSON.stringify(state.answers));
    body.append("website",$("candidateWebsite").value.trim());
    const documentKeys=[];
    for(const schema of state.documents){
      const file=state.files[schema.key];if(!file)continue;
      documentKeys.push(schema.key);body.append("documents",file,file.name);
    }
    body.append("document_keys",JSON.stringify(documentKeys));
    try{
      const response=await fetch(API+"/api/dropzone/public/"+encodeURIComponent(token)+"/applications",{
        method:"POST",body,cache:"no-store",credentials:"omit"
      }).catch(()=>{throw new Error("Votre dossier n’est pas parti : la connexion a été coupée. Vos informations sont toujours là, réessayez.");});
      const payload=await response.json().catch(()=>({}));
      if(!response.ok)throw new Error(payload?.error?.message||"La candidature n’a pas pu être transmise.");
      $("candidateFormCard").classList.add("hidden");$("candidateSuccess").classList.remove("hidden");
      $("candidateReference").textContent=payload.application?.code||"Référence confirmée";
      $("candidateSubmittedDate").textContent="Date de réception : "+
        new Intl.DateTimeFormat("fr-CD",{dateStyle:"full",timeStyle:"short",timeZone:"Africa/Kinshasa"}).format(new Date(payload.application?.submitted_at||Date.now()));
      const info=document.createElement("p");info.className="recruitment-status";
      info.textContent=documentKeys.length+" pièce(s) transmise(s) à l’organisation."; $("candidateSuccess").appendChild(info);
    }catch(error){
      showMessage("candidateUploadMessage",error.message,true);button.disabled=false;
    }finally{button.textContent="Envoyer ma candidature";}
  }

  $("candidateDetailsForm").addEventListener("submit",event=>{
    event.preventDefault();hideMessage("candidateDetailsMessage");validateDetails();
  });
  $("backToDetails").addEventListener("click",()=>setStep(1));
  $("submitCandidate").addEventListener("click",submitApplication);
  loadCampaign().catch(error=>{
    if(error){$("candidateLoading").classList.add("hidden");showMessage("candidatePageMessage",error.message,true);}
  });
})();