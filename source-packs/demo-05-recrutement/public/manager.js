const $=id=>document.getElementById(id);
const STAGES={submitted:"Reçu",reviewing:"En examen",shortlisted:"Présélectionné",assessment:"Épreuve",interview:"Entretien",offer:"Offre",hired:"Recruté",rejected:"Non retenu"};
let templates=[],campaigns=[],activeCampaign=null,applications=[];
async function api(path,options={}){const r=await fetch(path,{credentials:"same-origin",cache:"no-store",...options,headers:{...(options.headers||{})}});const d=await r.json().catch(()=>({}));if(!r.ok)throw new Error(d?.error?.message||"La demande a échoué.");return d;}
function msg(id,text,error=false){$(id).textContent=text;$(id).className="message"+(error?" error":"");}
function template(key){return templates.find(t=>t.key===key)||templates[0];}
function renderEditor(key,documents=null,questions=null){
 const t=template(key),docs=documents||t.documents,qs=questions||t.questions,docHost=$("documentEditor"),qHost=$("questionEditor");docHost.replaceChildren();qHost.replaceChildren();
 for(const doc of t.documents){
  const existing=docs.find(x=>x.key===doc.key),enabled=existing?true:!documents,required=existing?existing.required:doc.required;
  const row=document.createElement("div");row.className="editor-row";
  const name=document.createElement("div");name.textContent=doc.label;const formats=document.createElement("small");formats.textContent="Formats : "+doc.extensions.join(", ").toUpperCase();name.append(formats);
  const enable=toggle("Demander",enabled);enable.querySelector("input").dataset.docEnabled=doc.key;
  const must=toggle("Obligatoire",Boolean(required));must.querySelector("input").dataset.docRequired=doc.key;must.querySelector("input").disabled=!enabled;
  enable.querySelector("input").addEventListener("change",()=>{must.querySelector("input").disabled=!enable.querySelector("input").checked;if(!enable.querySelector("input").checked)must.querySelector("input").checked=false;});
  row.append(name,enable,must);docHost.append(row);
 }
 for(const q of qs)qHost.append(questionRow(q));
}
function toggle(label,checked){const wrap=document.createElement("label");wrap.className="toggle";const input=document.createElement("input");input.type="checkbox";input.checked=checked;wrap.append(input,document.createTextNode(label));return wrap;}
function questionRow(q){const row=document.createElement("div");row.className="editor-row";row.dataset.q=q.key;row.dataset.type=q.type;row.dataset.options=JSON.stringify(q.options||[]);
 const label=document.createElement("input");label.value=q.label;label.maxLength=220;label.dataset.label="1";
 const required=toggle("Obligatoire",Boolean(q.required));required.querySelector("input").dataset.required="1";
 const remove=document.createElement("button");remove.type="button";remove.className="secondary";remove.textContent="Retirer";remove.addEventListener("click",()=>row.remove());
 row.append(label,required,remove);return row;}
function collect(){
 const document_schema=[...$("documentEditor").querySelectorAll("[data-doc-enabled]")].map(el=>{const key=el.dataset.docEnabled;return{key,enabled:el.checked,required:$("documentEditor").querySelector('[data-doc-required="'+key+'"]')?.checked||false};});
 const question_schema=[...$("questionEditor").querySelectorAll("[data-q]")].map(row=>({key:row.dataset.q,label:row.querySelector("[data-label]").value.trim(),type:row.dataset.type,required:row.querySelector("[data-required]")?.checked||false,options:JSON.parse(row.dataset.options||"[]")}));
 return{title:$("title").value.trim(),description:$("description").value.trim(),template_key:$("templateKey").value,document_schema,question_schema};
}
async function loadTemplates(){const d=await api("/api/templates");templates=d.templates;$("templateKey").replaceChildren();for(const t of templates){const o=document.createElement("option");o.value=t.key;o.textContent=t.label;$("templateKey").append(o);}renderEditor("employment");}
async function session(){
 try{await api("/api/manager/me");$("loginPanel").classList.add("hidden");$("managerPanel").classList.remove("hidden");$("logout").classList.remove("hidden");await loadTemplates();await loadCampaigns();}
 catch{$("loginPanel").classList.remove("hidden");}
}
async function login(event){event.preventDefault();try{await api("/api/auth/login",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({email:$("email").value,password:$("password").value})});msg("loginMessage","Connexion réussie.");await session();}catch(e){msg("loginMessage",e.message,true);}}
async function loadCampaigns(preferred=""){const d=await api("/api/manager/campaigns");campaigns=d.campaigns||[];const host=$("campaignList");host.replaceChildren();if(!campaigns.length){host.textContent="Aucune campagne publiée. Créez votre première offre.";activeCampaign=null;clearSelected();return;}
 for(const c of campaigns){const box=document.createElement("div");box.className="campaign-item";const name=document.createElement("strong");name.textContent=c.title;const description=document.createElement("p");description.textContent=(template(c.template_key)?.label||c.template_key)+" · "+(c.status==="active"?"Active":"Clôturée");
 const actions=document.createElement("div");const select=document.createElement("button");select.textContent="Voir / gérer";select.addEventListener("click",()=>selectCampaign(c.id));const edit=document.createElement("button");edit.className="secondary";edit.textContent="Modifier";edit.addEventListener("click",()=>editCampaign(c.id));const link=document.createElement("button");link.className="secondary";link.textContent="Générer le lien";link.disabled=c.status!=="active";link.addEventListener("click",async()=>{try{const d=await api("/api/manager/campaigns/"+c.id+"/link",{method:"POST"});showLink(d.candidate_url);}catch(e){msg("campaignMessage",e.message,true);}});const status=document.createElement("button");status.className="secondary";status.textContent=c.status==="active"?"Clôturer":"Réouvrir";status.addEventListener("click",()=>changeStatus(c));actions.append(select,edit,link,status);box.append(name,description,actions);host.append(box);}
 await selectCampaign(preferred&&campaigns.some(c=>c.id===preferred)?preferred:campaigns[0].id);
}
function clearSelected(){$("selectedTitle").textContent="Sélectionnez une campagne";$("applications").innerHTML='<tr><td colspan="8">Aucune campagne sélectionnée.</td></tr>';$("stats").replaceChildren();$("stageStats").replaceChildren();$("exportCsv").disabled=true;}
async function selectCampaign(id){activeCampaign=campaigns.find(c=>c.id===id);if(!activeCampaign)return;$("selectedTitle").textContent=activeCampaign.title;$("exportCsv").disabled=false;await loadApplications();}
function editCampaign(id){const c=campaigns.find(x=>x.id===id);if(!c)return;$("formTitle").textContent="Modifier la campagne";$("title").value=c.title;$("description").value=c.description||"";$("templateKey").value=c.template_key;renderEditor(c.template_key,c.document_schema,c.question_schema);$("campaignForm").dataset.edit=c.id;$("saveCampaign").textContent="Enregistrer";window.scrollTo({top:0,behavior:"smooth"});}
function resetForm(){$("campaignForm").reset();$("campaignForm").dataset.edit="";$("formTitle").textContent="Créer une campagne";$("saveCampaign").textContent="Publier la campagne";$("templateKey").value="employment";renderEditor("employment");}
async function saveCampaign(event){event.preventDefault();const edit=$("campaignForm").dataset.edit;try{
 const payload=collect();const d=await api(edit?"/api/manager/campaigns/"+edit:"/api/manager/campaigns",{method:edit?"PATCH":"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(payload)});
 resetForm();await loadCampaigns(d.campaign?.id||edit||"");if(d.candidate_url)showLink(d.candidate_url);msg("campaignMessage",edit?"Campagne mise à jour.":"Campagne publiée. Partagez son lien candidat.");
 }catch(e){msg("campaignMessage",e.message,true);}}
async function changeStatus(c){try{await api("/api/manager/campaigns/"+c.id+"/status",{method:"PATCH",headers:{"Content-Type":"application/json"},body:JSON.stringify({status:c.status==="active"?"closed":"active"})});await loadCampaigns(c.id);}catch(e){msg("campaignMessage",e.message,true);}}
function showLink(url){$("sharePanel").classList.remove("hidden");$("candidateUrl").value=url;$("openLink").href=url;}
function statsCard(label,value){const d=document.createElement("div");d.className="stat";const l=document.createElement("span");l.textContent=label;const v=document.createElement("b");v.textContent=Number(value||0).toLocaleString("fr-FR");d.append(l,v);return d;}
async function loadApplications(){if(!activeCampaign)return;const d=await api("/api/manager/campaigns/"+activeCampaign.id+"/applications");applications=d.applications||[];$("stats").replaceChildren(statsCard("Total reçu",d.stats.total),statsCard("Aujourd'hui",d.stats.today),statsCard("7 derniers jours",d.stats.lastSevenDays),statsCard("À vérifier",d.stats.receiving));$("stageStats").replaceChildren();for(const x of d.stats.byStage||[]){const p=document.createElement("span");p.className="stage-stat";p.textContent=STAGES[x.stage]+" : "+x.count;$("stageStats").append(p);}
 const body=$("applications");body.replaceChildren();if(!applications.length){body.innerHTML='<tr><td colspan="8">Aucune candidature transmise pour cette campagne.</td></tr>';return;}
 for(const a of applications){const tr=document.createElement("tr");cell(tr,a.application_code);cell(tr,[a.last_name,a.middle_name,a.first_name].filter(Boolean).join(" "));
 const answers=document.createElement("td");answers.textContent=a.email+" · "+a.phone+" · "+a.city+" | "+Object.entries(a.answers||{}).map(([k,v])=>k+": "+v).join(" ; ");tr.append(answers);
 const docs=document.createElement("td"),links=document.createElement("div");links.className="doc-links";for(const doc of a.documents||[]){const b=document.createElement("button");b.textContent="Télécharger "+doc.label;b.addEventListener("click",()=>downloadDoc(a.id,doc.key,doc.name));links.append(b);}docs.append(links);tr.append(docs);
 const stageTd=document.createElement("td"),stage=document.createElement("select");for(const [k,v] of Object.entries(STAGES)){const o=document.createElement("option");o.value=k;o.textContent=v;stage.append(o);}stage.value=a.recruitment_stage;stageTd.append(stage);tr.append(stageTd);
 const scoreTd=document.createElement("td"),score=document.createElement("input");score.type="number";score.min="0";score.max="100";score.value=a.review_score??"";scoreTd.append(score);tr.append(scoreTd);
 const noteTd=document.createElement("td"),notes=document.createElement("textarea");notes.value=a.recruiter_notes||"";noteTd.append(notes);tr.append(noteTd);
 const action=document.createElement("td"),save=document.createElement("button");save.textContent="Enregistrer";save.addEventListener("click",async()=>{try{await api("/api/manager/applications/"+a.id+"/review",{method:"PATCH",headers:{"Content-Type":"application/json"},body:JSON.stringify({stage:stage.value,score:score.value,notes:notes.value})});msg("applicationsMessage","Évaluation enregistrée.");await loadApplications();}catch(e){msg("applicationsMessage",e.message,true);}});action.append(save);tr.append(action);body.append(tr);
 }
}
function cell(tr,value){const td=document.createElement("td");td.textContent=value||"—";tr.append(td);}
async function downloadDoc(id,key,name){try{const r=await fetch("/api/manager/applications/"+id+"/documents/"+encodeURIComponent(key),{credentials:"same-origin"});if(!r.ok)throw new Error("Téléchargement impossible.");const blob=await r.blob(),url=URL.createObjectURL(blob),a=document.createElement("a");a.href=url;a.download=name||"document";a.click();setTimeout(()=>URL.revokeObjectURL(url),30000);}catch(e){msg("applicationsMessage",e.message,true);}}
async function exportCsv(){if(!activeCampaign)return;location.href="/api/manager/campaigns/"+activeCampaign.id+"/export.csv";}
$("loginForm").addEventListener("submit",login);$("campaignForm").addEventListener("submit",saveCampaign);
$("templateKey").addEventListener("change",e=>renderEditor(e.target.value));
$("addQuestion").addEventListener("click",()=>{const label=$("customQuestion").value.trim();if(!label)return;const key="custom_"+crypto.randomUUID().replace(/-/g,"").slice(0,12);$("questionEditor").append(questionRow({key,label,type:$("customQuestionType").value,required:false}));$("customQuestion").value="";});
$("newCampaign").addEventListener("click",resetForm);$("cancelEdit").addEventListener("click",resetForm);$("refreshCampaigns").addEventListener("click",()=>loadCampaigns());$("exportCsv").addEventListener("click",exportCsv);
$("copyLink").addEventListener("click",()=>navigator.clipboard.writeText($("candidateUrl").value));$("logout").addEventListener("click",async()=>{await api("/api/auth/logout",{method:"POST"});location.reload();});
session().catch(e=>msg("loginMessage",e.message,true));
