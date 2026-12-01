require("dotenv").config();
const crypto=require("node:crypto");
const path=require("node:path");
const {Readable}=require("node:stream");
const express=require("express");
const session=require("express-session");
const PgSession=require("connect-pg-simple")(session);
const {Pool}=require("pg");
const bcrypt=require("bcryptjs");
const multer=require("multer");

const app=express();
app.disable("x-powered-by");
app.set("trust proxy",1);
app.use(express.json({limit:"64kb"}));
app.use(express.urlencoded({extended:false,limit:"64kb"}));

const PORT=Number(process.env.PORT||3000);
const IS_PRODUCTION=process.env.NODE_ENV==="production";
const SESSION_SECRET=String(process.env.SESSION_SECRET||"");
if(IS_PRODUCTION&&SESSION_SECRET.length<32)throw new Error("SESSION_SECRET doit contenir au moins 32 caractères en production.");
if(!process.env.DATABASE_URL)throw new Error("DATABASE_URL est obligatoire.");
const pool=new Pool({
  connectionString:process.env.DATABASE_URL,
  ssl:process.env.PGSSLMODE==="require"?{rejectUnauthorized:false}:undefined,
  max:10,
  connectionTimeoutMillis:10000
});
app.use(session({
  name:"recruitment_session",
  secret:SESSION_SECRET||"local-development-only-secret-change-before-production",
  store:new PgSession({pool,tableName:"user_sessions",createTableIfMissing:true}),
  resave:false,saveUninitialized:false,
  cookie:{httpOnly:true,sameSite:"lax",secure:IS_PRODUCTION,maxAge:8*60*60*1000}
}));
app.use(express.static(path.join(__dirname,"public"),{index:false,fallthrough:true}));

const APP_BASE_URL=String(process.env.APP_BASE_URL||"http://localhost:"+PORT).replace(/\/+$/,"");
const API_BASE=String(process.env.UDCSHARE_API_BASE_URL||"https://api.udcshare.com/v1").replace(/\/+$/,"");
const API_CLIENT_ID=String(process.env.UDCSHARE_API_CLIENT_ID||"").trim();
const API_KEY=String(process.env.UDCSHARE_API_KEY||"").trim();
const EXTERNAL_USER_ID=String(process.env.UDCSHARE_EXTERNAL_USER_ID||"").trim();
const RECRUITER_EMAIL=String(process.env.RECRUITER_EMAIL||"").trim().toLowerCase();
const RECRUITER_PASSWORD_HASH=String(process.env.RECRUITER_PASSWORD_HASH||"");
const MAX_FILE_MB=Math.max(1,Math.min(15,Number(process.env.MAX_DOCUMENT_MB||15)));
const MAX_FILES=Math.max(1,Math.min(8,Number(process.env.MAX_DOCUMENTS_PER_APPLICATION||8)));
const upload=multer({
  storage:multer.memoryStorage(),
  limits:{fileSize:MAX_FILE_MB*1024*1024,files:MAX_FILES,fields:24,fieldSize:8000}
});

const STAGES=["submitted","reviewing","shortlisted","assessment","interview","offer","hired","rejected"];
const STAGE_LABELS={submitted:"Reçu",reviewing:"En examen",shortlisted:"Présélectionné",assessment:"Épreuve",interview:"Entretien",offer:"Offre",hired:"Recruté",rejected:"Non retenu"};
const TEMPLATES={
  employment:{
    key:"employment",label:"Offre d'emploi",description:"CDI, CDD et recrutement professionnel.",
    documents:[
      {key:"cv",label:"Curriculum vitae",required:true,extensions:["pdf","doc","docx"]},
      {key:"cover_letter",label:"Lettre de motivation",required:false,extensions:["pdf","doc","docx"]},
      {key:"diploma",label:"Diplômes et attestations",required:false,extensions:["pdf","jpg","jpeg","png"]}
    ],
    questions:[
      {key:"experience_years",label:"Années d'expérience pertinente",type:"number",required:true},
      {key:"availability_date",label:"Date de disponibilité",type:"date",required:true},
      {key:"salary_expectation",label:"Prétention salariale (facultatif)",type:"short_text",required:false},
      {key:"skills",label:"Compétences correspondant au poste",type:"long_text",required:true}
    ]
  },
  internship:{
    key:"internship",label:"Stage professionnel",description:"Stage académique, professionnel ou de fin d'études.",
    documents:[
      {key:"cv",label:"Curriculum vitae",required:true,extensions:["pdf","doc","docx"]},
      {key:"motivation_letter",label:"Lettre de motivation",required:true,extensions:["pdf","doc","docx"]},
      {key:"enrollment_certificate",label:"Attestation d'études ou carte d'étudiant",required:true,extensions:["pdf","jpg","jpeg","png"]},
      {key:"internship_agreement",label:"Convention de stage (si disponible)",required:false,extensions:["pdf","doc","docx"]}
    ],
    questions:[
      {key:"institution",label:"Établissement d'enseignement",type:"short_text",required:true},
      {key:"field_of_study",label:"Filière ou domaine d'études",type:"short_text",required:true},
      {key:"study_level",label:"Niveau d'études",type:"select",options:["Graduat","Licence","Master","Autre"],required:true},
      {key:"internship_duration",label:"Durée souhaitée du stage",type:"short_text",required:true},
      {key:"preferred_start",label:"Date souhaitée de début",type:"date",required:false}
    ]
  },
  marketing:{
    key:"marketing",label:"Recrutement marketing",description:"Marketing digital, communication, publicité et création.",
    documents:[
      {key:"cv",label:"Curriculum vitae",required:true,extensions:["pdf","doc","docx"]},
      {key:"portfolio",label:"Portfolio ou exemples de campagnes",required:false,extensions:["pdf"]},
      {key:"cover_letter",label:"Lettre de motivation",required:false,extensions:["pdf","doc","docx"]}
    ],
    questions:[
      {key:"marketing_experience",label:"Années d'expérience en marketing",type:"number",required:true},
      {key:"marketing_tools",label:"Outils marketing maîtrisés",type:"long_text",required:true},
      {key:"campaign_brief",label:"Épreuve : proposez une campagne pour lancer un produit auprès d'un public cible",type:"long_text",required:true},
      {key:"target_audience",label:"Quel public cible choisiriez-vous et pourquoi ?",type:"long_text",required:true},
      {key:"success_metrics",label:"Quels indicateurs utiliserez-vous pour mesurer les résultats ?",type:"long_text",required:true},
      {key:"sample_message",label:"Rédigez un exemple de message publicitaire",type:"long_text",required:true}
    ]
  },
  spontaneous:{
    key:"spontaneous",label:"Candidature spontanée",description:"Candidature sans offre de poste précise.",
    documents:[
      {key:"cv",label:"Curriculum vitae",required:true,extensions:["pdf","doc","docx"]},
      {key:"motivation_letter",label:"Lettre de présentation",required:true,extensions:["pdf","doc","docx"]},
      {key:"portfolio",label:"Portfolio ou références (facultatif)",required:false,extensions:["pdf"]}
    ],
    questions:[
      {key:"desired_department",label:"Service ou domaine souhaité",type:"short_text",required:true},
      {key:"desired_role",label:"Fonction ou mission recherchée",type:"short_text",required:true},
      {key:"strengths",label:"Quelles compétences pouvez-vous apporter à l'organisation ?",type:"long_text",required:true},
      {key:"availability_date",label:"Date de disponibilité",type:"date",required:false}
    ]
  },
  competition:{
    key:"competition",label:"Concours ou sélection",description:"Concours, sélection administrative ou recrutement par épreuves.",
    documents:[
      {key:"identity_document",label:"Pièce d'identité",required:true,extensions:["pdf","jpg","jpeg","png"]},
      {key:"diploma",label:"Diplôme ou attestation exigée",required:true,extensions:["pdf","jpg","jpeg","png"]},
      {key:"cv",label:"Curriculum vitae",required:false,extensions:["pdf","doc","docx"]}
    ],
    questions:[
      {key:"candidate_number",label:"Numéro de dossier (si déjà attribué)",type:"short_text",required:false},
      {key:"specialty",label:"Option ou spécialité",type:"short_text",required:true},
      {key:"education_level",label:"Niveau de qualification",type:"short_text",required:true},
      {key:"exam_location",label:"Centre ou ville souhaité(e)",type:"short_text",required:false}
    ]
  },
  custom:{
    key:"custom",label:"Formulaire personnalisé",description:"Formulaire construit selon les besoins de votre campagne.",
    documents:[{key:"cv",label:"Curriculum vitae",required:true,extensions:["pdf","doc","docx"]}],
    questions:[]
  }
};

function fail(status,code,message){const e=new Error(message);e.status=status;e.code=code;return e;}
function clean(value,max=500){return String(value??"").trim().replace(/[\x00-\x1f\x7f]/g,"").slice(0,max);}
function hashToken(value){return crypto.createHash("sha256").update(String(value)).digest("hex");}
function makeCode(){
  const date=new Intl.DateTimeFormat("en-CA",{timeZone:"Africa/Kinshasa",year:"numeric",month:"2-digit",day:"2-digit"}).format(new Date()).replace(/-/g,"");
  return "CV-"+date+"-"+crypto.randomBytes(5).toString("hex").toUpperCase();
}
function asyncRoute(handler){return(req,res,next)=>Promise.resolve(handler(req,res,next)).catch(next);}
function limit(max,windowMs){
  const hits=new Map();
  return(req,res,next)=>{
    const key=String(req.ip||req.socket.remoteAddress||"unknown");
    const now=Date.now(),entry=hits.get(key);
    if(!entry||entry.until<=now){hits.set(key,{count:1,until:now+windowMs});return next();}
    entry.count++;
    if(entry.count>max)return res.status(429).json({error:{code:"RATE_LIMITED",message:"Trop de demandes. Réessayez plus tard."}});
    next();
  };
}
function requireManager(req,res,next){
  if(!req.session?.manager)return res.status(401).json({error:{code:"AUTH_REQUIRED",message:"Connectez-vous à l'espace responsable."}});
  next();
}
function configureReady(req,res,next){
  if(!API_CLIENT_ID||!API_KEY||!EXTERNAL_USER_ID)return res.status(503).json({error:{code:"UDCSHARE_NOT_CONFIGURED",message:"Le responsable doit configurer la ressource API UDCShare côté serveur."}});
  next();
}
function validateDocuments(templateKey,submitted){
  const base=TEMPLATES[templateKey];
  if(!base||!Array.isArray(submitted)||submitted.length>12)throw fail(400,"DOCUMENT_SCHEMA_INVALID","Configuration des pièces invalide.");
  const selected=[];
  const seen=new Set();
  for(const item of submitted){
    const doc=base.documents.find(x=>x.key===item?.key);
    if(!doc||seen.has(doc.key)||item.enabled===false)continue;
    seen.add(doc.key);selected.push({...doc,required:Boolean(item.required)});
  }
  if(templateKey!=="competition"&&!selected.some(x=>x.key==="cv"&&x.required))throw fail(400,"CV_REQUIRED","Le CV doit rester obligatoire pour ce modèle.");
  if(!selected.length)throw fail(400,"DOCUMENT_SCHEMA_EMPTY","Ajoutez au moins une pièce à demander.");
  return selected;
}
function validateQuestions(templateKey,submitted){
  const base=TEMPLATES[templateKey];
  if(!base||!Array.isArray(submitted)||submitted.length>12)throw fail(400,"QUESTION_SCHEMA_INVALID","Configuration des questions invalide.");
  const result=[],seen=new Set();
  for(const item of submitted){
    const key=clean(item?.key,60),label=clean(item?.label,220),type=String(item?.type||"");
    if(!/^[a-z][a-z0-9_]{1,59}$/.test(key)||!label||seen.has(key)||!["short_text","long_text","number","date","yes_no","select"].includes(type))throw fail(400,"QUESTION_SCHEMA_INVALID","Une question est invalide.");
    seen.add(key);
    const preset=base.questions.find(x=>x.key===key);
    if(preset&&preset.type!==type)throw fail(400,"QUESTION_TYPE_MISMATCH","Le type d'une question prédéfinie ne peut pas être changé.");
    let options=[];
    if(type==="select"){
      options=(Array.isArray(item.options)?item.options:preset?.options||[]).map(x=>clean(x,100)).filter(Boolean).slice(0,12);
      if(options.length<2)throw fail(400,"QUESTION_OPTIONS_REQUIRED","Une liste doit proposer au moins deux options.");
    }
    result.push({key,label,type,required:Boolean(item.required),...(type==="select"?{options}:{})});
  }
  return result;
}
function validateAnswers(raw,questions){
  let values=raw;
  if(typeof raw==="string"){try{values=JSON.parse(raw);}catch{throw fail(400,"ANSWERS_INVALID","Réponses invalides.");}}
  if(!values||typeof values!=="object"||Array.isArray(values))throw fail(400,"ANSWERS_INVALID","Réponses invalides.");
  const result={};
  for(const question of questions){
    const rawValue=values[question.key];
    let value;
    if(question.type==="yes_no")value=rawValue===true||rawValue==="true"?true:rawValue===false||rawValue==="false"?false:"";
    else if(question.type==="number")value=rawValue===""||rawValue==null?"":Number(rawValue);
    else value=clean(rawValue,question.type==="long_text"?5000:500);
    if(question.required&&(value===""||value==null))throw fail(400,"ANSWER_REQUIRED","Répondez à la question : "+question.label);
    if(question.type==="number"&&value!==""&&!Number.isFinite(value))throw fail(400,"ANSWER_NUMBER_INVALID","La réponse doit être un nombre : "+question.label);
    if(question.type==="date"&&value&&!/^\d{4}-\d{2}-\d{2}$/.test(value))throw fail(400,"ANSWER_DATE_INVALID","Date invalide : "+question.label);
    if(question.type==="select"&&value&&!question.options.includes(value))throw fail(400,"ANSWER_OPTION_INVALID","Choix invalide : "+question.label);
    if(question.type==="yes_no"&&question.required&&typeof value!=="boolean")throw fail(400,"ANSWER_REQUIRED","Répondez par oui ou non : "+question.label);
    result[question.key]=value;
  }
  return result;
}
async function getCampaignById(id){
  const r=await pool.query("select * from recruitment_campaigns where id=$1",[id]);
  return r.rows[0]||null;
}
async function getPublicCampaign(token){
  if(!/^[A-Za-z0-9_-]{40,100}$/.test(String(token||"")))return null;
  const r=await pool.query("select * from recruitment_campaigns where public_token_hash=$1 limit 1",[hashToken(token)]);
  return r.rows[0]||null;
}
function managerBaseUrl(){return APP_BASE_URL;}
async function udcUpload(file,filename){
  const form=new FormData();
  form.append("file",new Blob([file.buffer],{type:file.mimetype||"application/octet-stream"}),filename);
  const response=await fetch(API_BASE+"/apps/"+encodeURIComponent(API_CLIENT_ID)+"/files",{
    method:"POST",
    headers:{"X-API-Key":API_KEY,"X-External-User-ID":EXTERNAL_USER_ID,"Accept":"application/json"},
    body:form,cache:"no-store",redirect:"manual",signal:AbortSignal.timeout(120000)
  });
  const raw=await response.text();let payload={};
  try{payload=raw?JSON.parse(raw):{};}catch{payload={message:raw.slice(0,300)};}
  if(!response.ok){
    const nested=payload?.error;
    throw fail(response.status>=400&&response.status<500?response.status:502,
      nested?.code||payload?.code||"UDCSHARE_UPLOAD_FAILED",
      nested?.message||payload?.message||"UDCShare a refusé le document.");
  }
  const remote=payload?.file;
  if(!remote?.id)throw fail(502,"UDCSHARE_UPLOAD_RESPONSE_INVALID","UDCShare n'a pas retourné l'identifiant du fichier.");
  return remote;
}
function filenameSafe(value){return String(value||"document").replace(/[\/\x00-\x1f\x7f]/g,"_").slice(0,180);}
function jsonError(res,error){
  return res.status(error.status||502).json({error:{code:error.code||"SERVER_ERROR",message:error.message||"Une erreur est survenue."}});
}

app.get("/",(req,res)=>res.redirect("/manager.html"));
app.get("/api/templates",(req,res)=>res.json({templates:Object.values(TEMPLATES),stages:STAGE_LABELS}));
app.get("/api/manager/me",requireManager,(req,res)=>res.json({manager:req.session.manager}));
app.post("/api/auth/login",limit(8,15*60*1000),asyncRoute(async(req,res)=>{
  const email=clean(req.body?.email,254).toLowerCase(),password=String(req.body?.password||"");
  if(!RECRUITER_EMAIL||!RECRUITER_PASSWORD_HASH)return jsonError(res,fail(503,"RECRUITER_NOT_CONFIGURED","Configurez l'accès responsable dans les variables d'environnement."));
  if(email!==RECRUITER_EMAIL||!await bcrypt.compare(password,RECRUITER_PASSWORD_HASH))return jsonError(res,fail(401,"LOGIN_INVALID","E-mail ou mot de passe incorrect."));
  await new Promise((resolve,reject)=>req.session.regenerate(error=>error?reject(error):resolve()));
  req.session.manager={email:RECRUITER_EMAIL};
  return res.json({ok:true,manager:req.session.manager});
}));
app.post("/api/auth/logout",requireManager,(req,res)=>req.session.destroy(()=>{res.clearCookie("recruitment_session");res.json({ok:true});}));

app.get("/api/manager/campaigns",requireManager,asyncRoute(async(req,res)=>{
  const r=await pool.query("select id,title,description,template_key,document_schema,question_schema,status,created_at,closed_at from recruitment_campaigns order by created_at desc limit 100");
  res.json({campaigns:r.rows});
}));
app.post("/api/manager/campaigns",requireManager,configureReady,limit(12,60*60*1000),asyncRoute(async(req,res)=>{
  const title=clean(req.body?.title,140),description=clean(req.body?.description,3000),templateKey=String(req.body?.template_key||"");
  if(title.length<3)throw fail(400,"CAMPAIGN_TITLE_REQUIRED","Indiquez l'intitulé de l'offre.");
  if(!TEMPLATES[templateKey])throw fail(400,"CAMPAIGN_TEMPLATE_INVALID","Choisissez un modèle valide.");
  const documents=validateDocuments(templateKey,req.body?.document_schema||TEMPLATES[templateKey].documents);
  const questions=validateQuestions(templateKey,req.body?.question_schema||TEMPLATES[templateKey].questions);
  const token=crypto.randomBytes(36).toString("base64url");
  const r=await pool.query(
    "insert into recruitment_campaigns(title,description,template_key,document_schema,question_schema,pipeline_schema,public_token_hash) values($1,$2,$3,$4,$5,$6,$7) returning id,title,description,template_key,document_schema,question_schema,status,created_at",
    [title,description,templateKey,JSON.stringify(documents),JSON.stringify(questions),JSON.stringify(STAGES),hashToken(token)]
  );
  res.status(201).json({campaign:r.rows[0],candidate_url:managerBaseUrl()+"/candidate.html?token="+encodeURIComponent(token)});
}));
app.patch("/api/manager/campaigns/:id",requireManager,asyncRoute(async(req,res)=>{
  const existing=await getCampaignById(req.params.id);if(!existing)throw fail(404,"CAMPAIGN_NOT_FOUND","Campagne introuvable.");
  if(existing.status!=="active")throw fail(409,"CAMPAIGN_CLOSED","Réouvrez la campagne avant de la modifier.");
  const title=clean(req.body?.title,140),description=clean(req.body?.description,3000),templateKey=String(req.body?.template_key||existing.template_key);
  if(title.length<3||!TEMPLATES[templateKey])throw fail(400,"CAMPAIGN_INVALID","Vérifiez le titre et le modèle.");
  const count=await pool.query("select count(*)::int as total from recruitment_applications where campaign_id=$1 and status='submitted'",[existing.id]);
  if(count.rows[0].total>0&&templateKey!==existing.template_key)throw fail(409,"CAMPAIGN_TEMPLATE_LOCKED","Créez une nouvelle campagne pour changer de modèle après la réception de candidatures.");
  const documents=validateDocuments(templateKey,req.body?.document_schema||TEMPLATES[templateKey].documents);
  const questions=validateQuestions(templateKey,req.body?.question_schema||TEMPLATES[templateKey].questions);
  const r=await pool.query("update recruitment_campaigns set title=$2,description=$3,template_key=$4,document_schema=$5,question_schema=$6,updated_at=now() where id=$1 returning id,title,description,template_key,document_schema,question_schema,status,created_at",[existing.id,title,description,templateKey,JSON.stringify(documents),JSON.stringify(questions)]);
  res.json({campaign:r.rows[0]});
}));
app.patch("/api/manager/campaigns/:id/status",requireManager,asyncRoute(async(req,res)=>{
  const status=req.body?.status;if(!["active","closed"].includes(status))throw fail(400,"CAMPAIGN_STATUS_INVALID","Statut invalide.");
  const r=await pool.query("update recruitment_campaigns set status=$2,closed_at=case when $2='closed' then now() else null end,updated_at=now() where id=$1 returning status",[req.params.id,status]);
  if(!r.rows[0])throw fail(404,"CAMPAIGN_NOT_FOUND","Campagne introuvable.");
  res.json({ok:true,status:r.rows[0].status});
}));
app.post("/api/manager/campaigns/:id/link",requireManager,asyncRoute(async(req,res)=>{
  const campaign=await getCampaignById(req.params.id);if(!campaign)throw fail(404,"CAMPAIGN_NOT_FOUND","Campagne introuvable.");
  if(campaign.status!=="active")throw fail(409,"CAMPAIGN_CLOSED","La campagne est clôturée.");
  const token=crypto.randomBytes(36).toString("base64url");
  await pool.query("update recruitment_campaigns set public_token_hash=$2,updated_at=now() where id=$1",[campaign.id,hashToken(token)]);
  res.json({candidate_url:managerBaseUrl()+"/candidate.html?token="+encodeURIComponent(token)});
}));

app.get("/api/public/campaign/:token",limit(60,60*60*1000),asyncRoute(async(req,res)=>{
  const c=await getPublicCampaign(req.params.token);
  if(!c||c.status!=="active")throw fail(410,"CAMPAIGN_CLOSED","Cette campagne n'accepte plus de candidatures.");
  res.setHeader("Cache-Control","no-store");
  res.json({campaign:{title:c.title,description:c.description,template_key:c.template_key,documents:c.document_schema,questions:c.question_schema}});
}));
app.post("/api/public/campaign/:token/applications",limit(12,60*60*1000),(req,res,next)=>upload.array("documents",MAX_FILES)(req,res,error=>{
  if(!error)return next();
  if(error.code==="LIMIT_FILE_SIZE")return jsonError(res,fail(413,"DOCUMENT_TOO_LARGE","Un document dépasse "+MAX_FILE_MB+" Mo."));
  if(error.code==="LIMIT_FILE_COUNT")return jsonError(res,fail(413,"TOO_MANY_DOCUMENTS","Trop de pièces jointes."));
  return jsonError(res,fail(400,"DOCUMENT_UPLOAD_INVALID","Vérifiez les pièces jointes."));
}),asyncRoute(async(req,res)=>{
  if(String(req.body?.website||"").trim())throw fail(400,"BOT_REJECTED","Le formulaire n'a pas pu être accepté.");
  if(String(req.body?.consent||"")!=="accepted")throw fail(400,"CONSENT_REQUIRED","Veuillez accepter l'information relative au traitement de votre dossier.");
  const c=await getPublicCampaign(req.params.token);
  if(!c||c.status!=="active")throw fail(410,"CAMPAIGN_CLOSED","Cette campagne n'accepte plus de candidatures.");
  const lastName=clean(req.body?.last_name,100),middleName=clean(req.body?.middle_name,100),firstName=clean(req.body?.first_name,100);
  const email=clean(req.body?.email,254).toLowerCase(),phone=clean(req.body?.phone,40),city=clean(req.body?.city,120);
  if(!lastName||!firstName||!phone||!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))throw fail(400,"CANDIDATE_DETAILS_INVALID","Vérifiez le nom, le prénom, le téléphone et l'adresse e-mail.");
  let docKeys;try{docKeys=JSON.parse(String(req.body?.document_keys||"[]"));}catch{throw fail(400,"DOCUMENT_KEYS_INVALID","Correspondance des pièces invalide.");}
  const files=Array.isArray(req.files)?req.files:[];
  if(!Array.isArray(docKeys)||docKeys.length!==files.length)throw fail(400,"DOCUMENT_KEYS_INVALID","Chaque document doit correspondre à une pièce demandée.");
  const selected=new Map();
  for(let i=0;i<files.length;i++){
    const key=String(docKeys[i]||""),schema=c.document_schema.find(x=>x.key===key);
    if(!schema||selected.has(key))throw fail(400,"DOCUMENT_KEY_UNKNOWN","Une pièce jointe ne correspond pas à l'offre.");
    const ext=path.extname(files[i].originalname||"").slice(1).toLowerCase();
    if(!schema.extensions.includes(ext))throw fail(415,"DOCUMENT_FORMAT_NOT_ALLOWED","Format non autorisé pour "+schema.label+".");
    if(!files[i].size)throw fail(400,"EMPTY_DOCUMENT","Le fichier "+schema.label+" est vide.");
    selected.set(key,{schema,file:files[i]});
  }
  for(const doc of c.document_schema)if(doc.required&&!selected.has(doc.key))throw fail(400,"REQUIRED_DOCUMENT_MISSING","Ajoutez la pièce obligatoire : "+doc.label+".");
  if(!files.length)throw fail(400,"DOCUMENTS_REQUIRED","Ajoutez les pièces demandées.");
  const answers=validateAnswers(req.body?.answers,c.question_schema||[]);
  const code=makeCode();
  const draft=await pool.query(
    "insert into recruitment_applications(campaign_id,application_code,last_name,middle_name,first_name,email,phone,city,answers,question_schema_snapshot,consent_accepted_at,status,recruitment_stage) values($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,now(),'receiving','submitted') returning id",
    [c.id,code,lastName,middleName,firstName,email,phone,city,JSON.stringify(answers),JSON.stringify(c.question_schema||[])]
  );
  const appId=draft.rows[0].id,documents=[];
  try{
    for(const [key,entry] of selected){
      const safeName=filenameSafe(code+"_"+key+"_"+entry.file.originalname);
      const remote=await udcUpload(entry.file,safeName);
      documents.push({key,label:entry.schema.label,file_id:remote.id,name:remote.name||safeName,size:Number(remote.size)||entry.file.size,mime_type:remote.mime_type||entry.file.mimetype||"application/octet-stream",uploaded_at:new Date().toISOString()});
      await pool.query("update recruitment_applications set documents=$2 where id=$1",[appId,JSON.stringify(documents)]);
    }
    const cv=documents.find(x=>x.key==="cv")||documents[0];
    const done=await pool.query("update recruitment_applications set status='submitted',documents=$2,submitted_at=now() where id=$1 returning submitted_at",[appId,JSON.stringify(documents)]);
    res.status(201).json({ok:true,application:{code,submitted_at:done.rows[0].submitted_at},documents_received:documents.length});
  }catch(error){
    await pool.query("update recruitment_applications set documents=$2 where id=$1",[appId,JSON.stringify(documents)]).catch(()=>{});
    error.message="Transmission incomplète pour la référence "+code+" : "+error.message;
    error.applicationCode=code;
    throw error;
  }
}));

app.get("/api/manager/campaigns/:id/applications",requireManager,asyncRoute(async(req,res)=>{
  const campaign=await getCampaignById(req.params.id);if(!campaign)throw fail(404,"CAMPAIGN_NOT_FOUND","Campagne introuvable.");
  const [list,total,today,week,receiving,stages]=await Promise.all([
    pool.query("select id,application_code,last_name,middle_name,first_name,email,phone,city,answers,question_schema_snapshot,documents,recruitment_stage,review_score,recruiter_notes,submitted_at from recruitment_applications where campaign_id=$1 and status='submitted' order by submitted_at desc limit 500",[campaign.id]),
    pool.query("select count(*)::int as n from recruitment_applications where campaign_id=$1 and status='submitted'",[campaign.id]),
    pool.query("select count(*)::int as n from recruitment_applications where campaign_id=$1 and status='submitted' and submitted_at >= date_trunc('day',now() at time zone 'Africa/Kinshasa') at time zone 'Africa/Kinshasa'",[campaign.id]),
    pool.query("select count(*)::int as n from recruitment_applications where campaign_id=$1 and status='submitted' and submitted_at>=now()-interval '7 days'",[campaign.id]),
    pool.query("select count(*)::int as n from recruitment_applications where campaign_id=$1 and status='receiving'",[campaign.id]),
    pool.query("select recruitment_stage,count(*)::int as n from recruitment_applications where campaign_id=$1 and status='submitted' group by recruitment_stage",[campaign.id])
  ]);
  res.json({campaign,applications:list.rows,stats:{total:total.rows[0].n,today:today.rows[0].n,lastSevenDays:week.rows[0].n,receiving:receiving.rows[0].n,byStage:stages.rows.map(x=>({stage:x.recruitment_stage,count:x.n}))}});
}));
app.patch("/api/manager/applications/:id/review",requireManager,asyncRoute(async(req,res)=>{
  const stage=String(req.body?.stage||"");if(!STAGES.includes(stage))throw fail(400,"STAGE_INVALID","Étape de recrutement invalide.");
  const score=req.body?.score===""||req.body?.score==null?null:Number(req.body.score);
  if(score!==null&&(!Number.isFinite(score)||score<0||score>100))throw fail(400,"SCORE_INVALID","La note doit être entre 0 et 100.");
  const notes=clean(req.body?.notes,2000);
  const r=await pool.query("update recruitment_applications set recruitment_stage=$2,review_score=$3,recruiter_notes=$4,reviewed_at=now() where id=$1 and status='submitted' returning id",[req.params.id,stage,score,notes]);
  if(!r.rowCount)throw fail(404,"APPLICATION_NOT_FOUND","Candidature introuvable.");
  res.json({ok:true});
}));
app.get("/api/manager/applications/:id/documents/:key",requireManager,configureReady,asyncRoute(async(req,res)=>{
  const r=await pool.query("select a.documents,c.id as campaign_id from recruitment_applications a join recruitment_campaigns c on c.id=a.campaign_id where a.id=$1 and a.status='submitted'",[req.params.id]);
  const appRow=r.rows[0];if(!appRow)throw fail(404,"APPLICATION_NOT_FOUND","Candidature introuvable.");
  const doc=(appRow.documents||[]).find(x=>x.key===req.params.key);if(!doc?.file_id)throw fail(404,"DOCUMENT_NOT_FOUND","Document introuvable.");
  const upstream=await fetch(API_BASE+"/apps/"+encodeURIComponent(API_CLIENT_ID)+"/files/"+encodeURIComponent(doc.file_id)+"/download",{
    headers:{"X-API-Key":API_KEY,"X-External-User-ID":EXTERNAL_USER_ID},
    cache:"no-store",redirect:"manual",signal:AbortSignal.timeout(120000)
  });
  if(!upstream.ok){const d=await upstream.json().catch(()=>({}));throw fail(502,d?.error?.code||"DOCUMENT_DOWNLOAD_FAILED",d?.error?.message||"UDCShare n'a pas pu fournir le document.");}
  const filename=filenameSafe(doc.name||doc.label);
  res.setHeader("Content-Type",doc.mime_type||upstream.headers.get("content-type")||"application/octet-stream");
  res.setHeader("Content-Disposition","attachment; filename*=UTF-8''"+encodeURIComponent(filename));
  res.setHeader("Cache-Control","private, no-store");
  return Readable.fromWeb(upstream.body).pipe(res);
}));
app.get("/api/manager/campaigns/:id/export.csv",requireManager,asyncRoute(async(req,res)=>{
  const c=await getCampaignById(req.params.id);if(!c)throw fail(404,"CAMPAIGN_NOT_FOUND","Campagne introuvable.");
  const r=await pool.query("select application_code,last_name,middle_name,first_name,email,phone,city,recruitment_stage,review_score,submitted_at,answers,documents from recruitment_applications where campaign_id=$1 and status='submitted' order by submitted_at desc limit 10000",[c.id]);
  const quote=value=>'"'+String(value??"").replace(/"/g,'""').replace(/[\r\n]+/g," ")+'"';
  const lines=[["reference","nom","postnom","prenom","email","telephone","ville","etape","note","date_reception","reponses","documents"].map(quote).join(",")];
  for(const row of r.rows){lines.push([row.application_code,row.last_name,row.middle_name,row.first_name,row.email,row.phone,row.city,STAGE_LABELS[row.recruitment_stage]||row.recruitment_stage,row.review_score,row.submitted_at,JSON.stringify(row.answers||{}),(row.documents||[]).map(d=>d.label+":"+d.name).join(" | ")].map(quote).join(","));}
  res.setHeader("Content-Type","text/csv; charset=utf-8");res.setHeader("Content-Disposition","attachment; filename*=UTF-8''"+encodeURIComponent("candidatures-"+c.title+".csv"));res.setHeader("Cache-Control","private, no-store");
  res.send("\\uFEFF"+lines.join("\\r\\n"));
}));

app.use((error,req,res,next)=>{
  if(res.headersSent)return next(error);
  if(error.code==="LIMIT_FILE_SIZE")return jsonError(res,fail(413,"DOCUMENT_TOO_LARGE","Un document dépasse "+MAX_FILE_MB+" Mo."));
  if(error.code==="LIMIT_FILE_COUNT")return jsonError(res,fail(413,"TOO_MANY_DOCUMENTS","Nombre maximal de pièces jointes dépassé."));
  if(error.code==="23505")return jsonError(res,fail(409,"DUPLICATE_RECORD","Une candidature identique existe déjà."));
  if(error.code==="23503")return jsonError(res,fail(400,"RELATED_RECORD_NOT_FOUND","Campagne introuvable."));
  if(error.applicationCode)res.setHeader("X-Application-Reference",error.applicationCode);
  console.error("Recruitment API error:",error.code||error.message);
  return jsonError(res,error);
});

pool.query("select 1").then(()=>app.listen(PORT,()=>console.log("Portail de recrutement prêt sur "+APP_BASE_URL))).catch(error=>{
  console.error("PostgreSQL connection failed:",error.message);process.exit(1);
});
