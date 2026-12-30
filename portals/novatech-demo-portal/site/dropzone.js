(() => {
  const API=window.NOVATECH_API_BASE;
  const $=id=>document.getElementById(id);
  const STAGE_LABELS={
    submitted:"Reçu",reviewing:"En examen",shortlisted:"Présélectionné",
    assessment:"Épreuve",interview:"Entretien",offer:"Offre",hired:"Recruté",rejected:"Non retenu"
  };
  let campaigns=[],templates=[],activeCampaign=null,page=1,rows=[],hasApiConnection=false,editingCampaignId=null;

  function message(id,text,error=false){
    const node=$(id);node.textContent=text;node.classList.remove("hidden","error");
    if(error)node.classList.add("error");
  }
  function clearMessage(id){$(id).classList.add("hidden");$(id).classList.remove("error");}
  async function api(path,options={}){
    const response=await fetch(API+path,{credentials:"include",cache:"no-store",...options,headers:{...(options.headers||{})}}).catch(()=>{throw new Error("Le serveur de NOVATECH ne répond pas pour le moment. Réessayez un peu plus tard.");});
    const payload=await response.json().catch(()=>({}));
    if(!response.ok)throw new Error(payload?.error?.message||payload?.message||"La demande n’a pas abouti.");
    return payload;
  }
  function formatDate(value){
    if(!value)return"—";const date=new Date(value);
    return Number.isNaN(date.getTime())?"—":new Intl.DateTimeFormat("fr-CD",{dateStyle:"medium",timeStyle:"short",timeZone:"Africa/Kinshasa"}).format(date);
  }
  function formatBytes(value){
    const bytes=Number(value||0);if(bytes<1024)return bytes+" o";
    if(bytes<1024*1024)return(bytes/1024).toFixed(1)+" Ko";
    return(bytes/1024/1024).toFixed(1)+" Mo";
  }
  function campaignById(id){return campaigns.find(item=>item.id===id)||null;}
  function templateByKey(key){return templates.find(item=>item.key===key)||templates[0]||null;}
  function setLink(url){
    if(!url){
      $("publicLinkPanel").classList.add("hidden");$("noCampaignLink").classList.remove("hidden");
      $("candidateUrl").value="";$("openCandidateUrl").href="#";return;
    }
    $("candidateUrl").value=url;$("openCandidateUrl").href=url;
    $("publicLinkPanel").classList.remove("hidden");$("noCampaignLink").classList.add("hidden");
  }
  function resetStats(){
    ["statTotal","statToday","statWeek","statPending"].forEach(id=>$(id).textContent="0");
    $("paginationLabel").textContent="Aucune candidature";
    $("previousPage").disabled=true;$("nextPage").disabled=true;
    $("stageStats").replaceChildren();
  }
  function renderEmpty(text){
    const tr=document.createElement("tr"),td=document.createElement("td");
    td.colSpan=8;td.className="recruitment-empty";td.textContent=text;
    tr.appendChild(td);$("candidateRows").replaceChildren(tr);
  }
  function makeCell(text,className=""){
    const td=document.createElement("td");td.textContent=text||"—";if(className)td.className=className;return td;
  }
  function renderTemplateEditors(key,documents=null,questions=null){
    const template=templateByKey(key);
    const docs=Array.isArray(documents)?documents:template?.documents||[];
    const qs=Array.isArray(questions)?questions:template?.questions||[];
    const selectedDocs=new Map(docs.map(item=>[item.key,item]));
    const docHost=$("documentSchemaEditor");docHost.replaceChildren();
    for(const doc of template?.documents||[]){
      const existing=selectedDocs.get(doc.key);
      const enabled=existing?true:documents?false:true;
      const required=existing?Boolean(existing.required):Boolean(doc.required);
      const row=document.createElement("div");row.className="schema-item";
      const desc=document.createElement("div");
      const strong=document.createElement("strong");strong.textContent=doc.label;
      const small=document.createElement("small");small.textContent="Formats : "+(doc.extensions||[]).join(", ").toUpperCase();
      desc.append(strong,small);
      const includeLabel=document.createElement("label");includeLabel.className="schema-toggle";
      const include=document.createElement("input");include.type="checkbox";include.checked=enabled;include.dataset.documentEnabled=doc.key;
      includeLabel.append(include,document.createTextNode("Demander"));
      const requiredLabel=document.createElement("label");requiredLabel.className="schema-toggle";
      const requiredBox=document.createElement("input");requiredBox.type="checkbox";requiredBox.checked=required;requiredBox.dataset.documentRequired=doc.key;
      requiredBox.disabled=!enabled;include.addEventListener("change",()=>{requiredBox.disabled=!include.checked;if(!include.checked)requiredBox.checked=false;});
      requiredLabel.append(requiredBox,document.createTextNode("Obligatoire"));
      row.append(desc,includeLabel,requiredLabel);docHost.appendChild(row);
    }

    const questionHost=$("questionSchemaEditor");questionHost.replaceChildren();
    for(const q of qs){
      questionHost.appendChild(questionEditorRow(q));
    }
  }
  function questionEditorRow(question){
    const row=document.createElement("div");row.className="schema-item";row.dataset.questionKey=question.key;row.dataset.questionType=question.type;
    const desc=document.createElement("div");
    const label=document.createElement("input");label.type="text";label.maxLength=220;label.value=question.label;label.dataset.questionLabel="1";
    label.style.width="100%";label.style.border="1px solid var(--line)";label.style.borderRadius="8px";label.style.padding="7px";label.style.font="inherit";
    const type=document.createElement("small");type.textContent="Type : "+question.type.replace("_"," ");
    desc.append(label,type);
    if(question.options)row.dataset.questionOptions=JSON.stringify(question.options);
    const requiredLabel=document.createElement("label");requiredLabel.className="schema-toggle";
    const required=document.createElement("input");required.type="checkbox";required.checked=Boolean(question.required);required.dataset.questionRequired="1";
    requiredLabel.append(required,document.createTextNode("Obligatoire"));
    const remove=document.createElement("button");remove.type="button";remove.className="btn small ghost";remove.textContent="Retirer";
    remove.addEventListener("click",()=>row.remove());
    row.append(desc,requiredLabel,remove);return row;
  }
  function collectDocumentSchema(){
    return [...$("documentSchemaEditor").querySelectorAll("[data-document-enabled]")].map(input=>{
      const key=input.dataset.documentEnabled;
      const required=$("documentSchemaEditor").querySelector('[data-document-required="'+key+'"]');
      return{key,enabled:input.checked,required:Boolean(required?.checked)};
    });
  }
  function collectQuestionSchema(){
    return [...$("questionSchemaEditor").querySelectorAll(".schema-item[data-question-key]")].map(row=>{
      let options=[];try{options=JSON.parse(row.dataset.questionOptions||"[]");}catch{}
      return{
        key:row.dataset.questionKey,
        label:row.querySelector("[data-question-label]")?.value.trim()||"",
        type:row.dataset.questionType,
        required:Boolean(row.querySelector("[data-question-required]")?.checked),
        ...(row.dataset.questionType==="select"?{options}:{})
      };
    }).filter(q=>q.label);
  }
  async function loadTemplates(){
    const data=await api("/api/dropzone/templates");templates=data.templates||[];
    if(!templates.length)throw new Error("Aucun modèle de recrutement n’est disponible.");
    $("campaignTemplate").replaceChildren();
    for(const template of templates){
      const option=document.createElement("option");option.value=template.key;option.textContent=template.label;
      $("campaignTemplate").appendChild(option);
    }
    $("campaignTemplate").value="employment";
    renderTemplateEditors("employment");
  }
  async function loadConnection(){
    const me=await fetch(API+"/api/auth/me",{credentials:"include"}).catch(()=>{throw new Error("Le serveur de NOVATECH ne répond pas pour le moment. Réessayez un peu plus tard.");});
    if(!me.ok){$("dropzoneLogin").classList.remove("hidden");return false;}
    $("dropzoneWorkspace").classList.remove("hidden");
    const result=await api("/api/connections");const connection=(result.connections||[])[0];
    hasApiConnection=Boolean(connection);
    if(!connection){
      $("dropzoneConnectionStatus").textContent="Configuration requise";$("dropzoneConnectionStatus").classList.add("bad");
      $("dropzoneConnectionText").textContent="Connectez d’abord votre api_client_id et votre clé API dans Mon espace.";
      $("createCampaignBtn").disabled=true;
    }else{
      $("dropzoneConnectionStatus").textContent="API connectée";$("dropzoneConnectionStatus").classList.add("ok");
      $("dropzoneConnectionText").textContent="Ressource connectée : "+(connection.label||"Projet UDC Share")+". Les pièces jointes des campagnes utilisent cette configuration API.";
      $("createCampaignBtn").disabled=false;
    }
    $("dropzoneLogout").classList.remove("hidden");return true;
  }
  async function loadCampaigns(preferredId=""){
    const result=await api("/api/dropzone/campaigns");campaigns=result.campaigns||[];
    const select=$("campaignSelect");select.replaceChildren();
    if(!campaigns.length){
      const option=document.createElement("option");option.value="";option.textContent="Aucune campagne créée";select.appendChild(option);
      activeCampaign=null;editingCampaignId=null;setLink("");
      $("toggleCampaignStatus").disabled=true;$("generateCandidateLink").disabled=true;$("manageCampaignBtn").disabled=true;
      $("selectedCampaignMeta").textContent="Créez une campagne de recrutement pour commencer.";
      renderEmpty("Créez une campagne, puis partagez son lien pour recevoir les premiers dossiers.");
      resetStats();return;
    }
    for(const campaign of campaigns){
      const option=document.createElement("option");option.value=campaign.id;
      option.textContent=campaign.title+" · "+(templateByKey(campaign.template_key)?.label||campaign.template_key)+(campaign.status==="closed"?" · clôturée":"");
      select.appendChild(option);
    }
    const nextId=preferredId||activeCampaign?.id||campaigns[0].id;
    select.value=campaignById(nextId)?nextId:campaigns[0].id;
    await selectCampaign(select.value);
  }
  async function selectCampaign(id){
    activeCampaign=campaignById(id);setLink("");
    $("manageCampaignBtn").disabled=!activeCampaign;
    if(!activeCampaign)return;
    $("selectedCampaignMeta").textContent=activeCampaign.title+" · "+(templateByKey(activeCampaign.template_key)?.label||activeCampaign.template_key)+" · Créée le "+formatDate(activeCampaign.created_at);
    const closed=activeCampaign.status!=="active";
    $("toggleCampaignStatus").textContent=closed?"Réouvrir la campagne":"Clôturer la campagne";
    $("toggleCampaignStatus").disabled=false;$("generateCandidateLink").disabled=closed;
    $("selectedCampaignMeta").textContent+=" · "+(closed?"Clôturée":"Active");
    page=1;
    try{await loadOverview();}catch(error){message("applicationsMessage",error.message,true);}
  }
  function renderStageStats(stats){
    const host=$("stageStats");host.replaceChildren();
    for(const item of stats?.by_stage||[]){
      const box=document.createElement("div");box.className="stage-stat";
      const label=document.createElement("span");label.textContent=STAGE_LABELS[item.stage]||item.stage;
      const value=document.createElement("b");value.textContent=Number(item.count||0).toLocaleString("fr-CD");
      box.append(label,value);host.appendChild(box);
    }
  }
  function renderAnswers(row){
    const detail=document.createElement("details");detail.className="application-expanded";
    const summary=document.createElement("summary");summary.textContent="Voir les réponses";
    detail.appendChild(summary);
    const schema=Array.isArray(row.question_schema_snapshot)?row.question_schema_snapshot:[];
    const answers=row.answers&&typeof row.answers==="object"?row.answers:{};
    for(const question of schema){
      const line=document.createElement("p");
      const value=answers[question.key];
      line.textContent=question.label+" : "+(value===true?"Oui":value===false?"Non":(value??"—"));
      detail.appendChild(line);
    }
    if(!schema.length){const p=document.createElement("p");p.textContent="Aucune réponse complémentaire enregistrée.";detail.appendChild(p);}
    return detail;
  }
  function renderCandidates(){
    const needle=$("candidateSearch").value.trim().toLocaleLowerCase("fr");
    const visible=rows.filter(row=>[
      row.application_code,row.last_name,row.middle_name,row.first_name,row.email,row.phone,row.city,
      ...(Array.isArray(row.documents)?row.documents.map(doc=>doc.name||doc.label):[])
    ].join(" ").toLocaleLowerCase("fr").includes(needle));
    if(!visible.length){
      renderEmpty(needle?"Aucun résultat pour cette recherche.":"Aucune candidature envoyée pour le moment. Partagez le lien public pour recevoir les premiers dossiers.");return;
    }
    const fragment=document.createDocumentFragment();
    for(const row of visible){
      const tr=document.createElement("tr");
      tr.appendChild(makeCell(row.application_code,"recruitment-code"));
      const name=document.createElement("td");
      const strong=document.createElement("span");strong.className="candidate-name";
      strong.textContent=[row.last_name,row.middle_name,row.first_name].filter(Boolean).join(" ");
      const meta=document.createElement("span");meta.className="candidate-meta";meta.textContent=row.city||"Localité non renseignée";
      name.append(strong,meta,renderAnswers(row));tr.appendChild(name);
      const contact=document.createElement("td");contact.textContent=row.email||"";
      const phone=document.createElement("span");phone.className="candidate-meta";phone.textContent=row.phone||"";
      contact.appendChild(phone);tr.appendChild(contact);

      const documentsCell=document.createElement("td");documentsCell.className="application-docs";
      let docs=Array.isArray(row.documents)?row.documents:[];
      if(!docs.length&&row.udcshare_file_id)docs=[{key:"cv",label:"CV",name:row.file_name,legacy:true}];
      for(const doc of docs){
        const item=document.createElement("div");item.className="application-doc";
        const button=document.createElement("button");button.type="button";
        button.textContent=(doc.label||doc.key||"Document")+" · Télécharger";
        button.addEventListener("click",()=>downloadDocument(row,doc));
        item.appendChild(button);documentsCell.appendChild(item);
      }
      if(!docs.length)documentsCell.textContent="Aucun fichier";tr.appendChild(documentsCell);

      const stageCell=document.createElement("td");const stageSelect=document.createElement("select");
      stageSelect.className="recruitment-select";
      for(const [value,label] of Object.entries(STAGE_LABELS)){
        const option=document.createElement("option");option.value=value;option.textContent=label;stageSelect.appendChild(option);
      }
      stageSelect.value=STAGE_LABELS[row.recruitment_stage]?row.recruitment_stage:"submitted";
      stageCell.appendChild(stageSelect);tr.appendChild(stageCell);

      const scoreCell=document.createElement("td");const score=document.createElement("input");
      score.type="number";score.min="0";score.max="100";score.step="1";score.placeholder="—";
      score.value=row.review_score??"";score.style.width="75px";scoreCell.appendChild(score);tr.appendChild(scoreCell);
      tr.appendChild(makeCell(formatDate(row.submitted_at)));

      const management=document.createElement("td");management.className="application-review";
      const notes=document.createElement("textarea");notes.placeholder="Note interne du recruteur…";notes.maxLength=2000;notes.value=row.recruiter_notes||"";
      const save=document.createElement("button");save.type="button";save.className="btn small primary application-review-btn";save.textContent="Enregistrer";
      save.addEventListener("click",()=>saveReview(row,stageSelect.value,score.value,notes.value,save));
      management.append(notes,save);tr.appendChild(management);
      fragment.appendChild(tr);
    }
    $("candidateRows").replaceChildren(fragment);
  }
  async function downloadDocument(row,doc){
    if(!activeCampaign)return;
    const base=API+"/api/dropzone/campaigns/"+encodeURIComponent(activeCampaign.id)+"/applications/"+encodeURIComponent(row.id);
    const url=base+(doc.legacy?"/cv":"/documents/"+encodeURIComponent(doc.key));
    try{
      const response=await fetch(url,{credentials:"include",cache:"no-store"});
      if(!response.ok){const error=await response.json().catch(()=>({}));throw new Error(error?.error?.message||"Le téléchargement a échoué.");}
      const blob=await response.blob();const objectUrl=URL.createObjectURL(blob);
      const link=document.createElement("a");link.href=objectUrl;link.download=doc.name||doc.label||"document";
      document.body.appendChild(link);link.click();link.remove();window.setTimeout(()=>URL.revokeObjectURL(objectUrl),30000);
    }catch(error){message("applicationsMessage",error.message,true);}
  }
  async function saveReview(row,stage,score,notes,button){
    button.disabled=true;button.textContent="Enregistrement…";
    try{
      await api("/api/dropzone/campaigns/"+encodeURIComponent(activeCampaign.id)+"/applications/"+encodeURIComponent(row.id)+"/review",{
        method:"POST",headers:{"Content-Type":"application/json"},
        body:JSON.stringify({stage,score,notes})
      });
      message("applicationsMessage","Évaluation enregistrée pour "+row.application_code+".");
      await loadOverview();
    }catch(error){message("applicationsMessage",error.message,true);}
    finally{button.disabled=false;button.textContent="Enregistrer";}
  }
  async function loadOverview(){
    if(!activeCampaign)return;clearMessage("applicationsMessage");
    const result=await api("/api/dropzone/campaigns/"+encodeURIComponent(activeCampaign.id)+"/overview?page="+page);
    $("statTotal").textContent=Number(result.stats?.total||0).toLocaleString("fr-CD");
    $("statToday").textContent=Number(result.stats?.today||0).toLocaleString("fr-CD");
    $("statWeek").textContent=Number(result.stats?.last_seven_days||0).toLocaleString("fr-CD");
    $("statPending").textContent=Number(result.stats?.receiving||0).toLocaleString("fr-CD");
    renderStageStats(result.stats);
    rows=result.applications||[];
    const paging=result.pagination||{};
    $("paginationLabel").textContent=(paging.total||0).toLocaleString("fr-CD")+" candidature(s) · Page "+(paging.page||1)+" / "+(paging.total_pages||1);
    $("previousPage").disabled=page<=1;$("nextPage").disabled=page>=(paging.total_pages||1);
    renderCandidates();
  }
  function manageCampaign(){
    if(!activeCampaign)return;
    editingCampaignId=activeCampaign.id;
    $("campaignTitle").value=activeCampaign.title;
    $("campaignDescription").value=activeCampaign.description||"";
    $("campaignTemplate").value=activeCampaign.template_key||"employment";
    renderTemplateEditors($("campaignTemplate").value,activeCampaign.document_schema||[],activeCampaign.question_schema||[]);
    $("createCampaignBtn").textContent="Enregistrer les modifications";
    $("cancelCampaignEdit").classList.remove("hidden");
    $("campaignForm").scrollIntoView({behavior:"smooth",block:"center"});
  }
  function cancelCampaignEdit(){
    editingCampaignId=null;$("campaignForm").reset();
    $("campaignTemplate").value="employment";renderTemplateEditors("employment");
    $("createCampaignBtn").textContent="Créer la campagne";$("cancelCampaignEdit").classList.add("hidden");
    clearMessage("campaignMessage");
  }
  async function submitCampaign(event){
    event.preventDefault();clearMessage("campaignMessage");
    const editing=Boolean(editingCampaignId);$("createCampaignBtn").disabled=true;
    const payload={
      title:$("campaignTitle").value.trim(),
      description:$("campaignDescription").value.trim(),
      template_key:$("campaignTemplate").value,
      document_schema:collectDocumentSchema(),
      question_schema:collectQuestionSchema()
    };
    try{
      if(editing){
        await api("/api/dropzone/campaigns/"+encodeURIComponent(editingCampaignId)+"/update",{
          method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(payload)
        });
        const id=editingCampaignId;await loadCampaigns(id);cancelCampaignEdit();
        message("campaignMessage","Les paramètres de la campagne ont été mis à jour.");
      }else{
        const result=await api("/api/dropzone/campaigns",{
          method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(payload)
        });
        await loadCampaigns(result.campaign.id);setLink(result.candidate_url);
        $("campaignForm").reset();$("campaignTemplate").value="employment";renderTemplateEditors("employment");
        message("campaignMessage","Campagne créée. Le lien candidat est prêt à être partagé.");
        message("linkMessage","Lien public généré. Les dossiers apparaîtront après l’envoi des pièces demandées.");
      }
    }catch(error){message("campaignMessage",error.message,true);}
    finally{$("createCampaignBtn").disabled=!hasApiConnection;$("createCampaignBtn").textContent=editingCampaignId?"Enregistrer les modifications":"Créer la campagne";}
  }
  async function generateLink(){
    if(!activeCampaign)return;clearMessage("linkMessage");
    try{
      const result=await api("/api/dropzone/campaigns/"+encodeURIComponent(activeCampaign.id)+"/link",{method:"POST"});
      setLink(result.candidate_url);message("linkMessage","Nouveau lien candidat généré. L’ancien lien ne fonctionne plus.");
    }catch(error){message("linkMessage",error.message,true);}
  }
  async function toggleCampaign(){
    if(!activeCampaign)return;const nextStatus=activeCampaign.status==="active"?"closed":"active";
    try{
      await api("/api/dropzone/campaigns/"+encodeURIComponent(activeCampaign.id)+"/status",{
        method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({status:nextStatus})
      });
      const id=activeCampaign.id;await loadCampaigns(id);setLink("");
      message("linkMessage",nextStatus==="closed"?"Campagne clôturée : le formulaire public n’accepte plus de dossiers.":"Campagne réouverte. Générez un nouveau lien candidat pour la partager.");
    }catch(error){message("linkMessage",error.message,true);}
  }
  async function exportCsv(){
    if(!activeCampaign)return;
    try{
      const response=await fetch(API+"/api/dropzone/campaigns/"+encodeURIComponent(activeCampaign.id)+"/export.csv",{credentials:"include",cache:"no-store"});
      if(!response.ok){const e=await response.json().catch(()=>({}));throw new Error(e?.error?.message||"Export impossible.");}
      const blob=await response.blob(),url=URL.createObjectURL(blob),link=document.createElement("a");
      link.href=url;link.download="candidatures-"+activeCampaign.title.replace(/[^a-z0-9-_]/gi,"-")+".csv";
      document.body.appendChild(link);link.click();link.remove();window.setTimeout(()=>URL.revokeObjectURL(url),30000);
    }catch(error){message("applicationsMessage",error.message,true);}
  }

  $("campaignForm").addEventListener("submit",submitCampaign);
  $("campaignTemplate").addEventListener("change",event=>renderTemplateEditors(event.target.value));
  $("addCustomQuestion").addEventListener("click",()=>{
    const label=$("customQuestionLabel").value.trim();if(!label){$("customQuestionLabel").focus();return;}
    const key="custom_"+Date.now().toString(36);
    $("questionSchemaEditor").appendChild(questionEditorRow({
      key,label,type:$("customQuestionType").value,required:false
    }));
    $("customQuestionLabel").value="";
  });
  $("cancelCampaignEdit").addEventListener("click",cancelCampaignEdit);
  $("manageCampaignBtn").addEventListener("click",manageCampaign);
  $("campaignSelect").addEventListener("change",event=>selectCampaign(event.target.value));
  $("generateCandidateLink").addEventListener("click",generateLink);
  $("toggleCampaignStatus").addEventListener("click",toggleCampaign);
  $("copyCandidateUrl").addEventListener("click",async()=>{
    try{await navigator.clipboard.writeText($("candidateUrl").value);message("linkMessage","Lien copié.");}
    catch{$("candidateUrl").focus();$("candidateUrl").select();message("linkMessage","Sélectionnez le lien puis copiez-le.");}
  });
  $("candidateSearch").addEventListener("input",renderCandidates);
  $("refreshApplications").addEventListener("click",()=>loadOverview().catch(error=>message("applicationsMessage",error.message,true)));
  $("exportApplications").addEventListener("click",exportCsv);
  $("previousPage").addEventListener("click",()=>{if(page>1){page--;loadOverview().catch(error=>message("applicationsMessage",error.message,true));}});
  $("nextPage").addEventListener("click",()=>{page++;loadOverview().catch(error=>message("applicationsMessage",error.message,true));});
  $("dropzoneLogout").addEventListener("click",async()=>{try{await fetch(API+"/api/auth/logout",{method:"POST",credentials:"include"});}finally{location.href="/app.html";}});
  loadConnection().then(async authenticated=>{
    if(!authenticated)return;
    await loadTemplates();
    return loadCampaigns();
  }).catch(error=>message("dropzonePageMessage",error.message,true));
})();