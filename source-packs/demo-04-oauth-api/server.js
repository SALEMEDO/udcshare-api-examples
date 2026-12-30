require("dotenv").config();
const crypto=require("node:crypto");
const path=require("node:path");
const express=require("express");
const session=require("express-session");
const multer=require("multer");

const app=express();
app.disable("x-powered-by");app.use(express.json({limit:"32kb"}));
app.use(session({name:"udc_oauth_api_session",secret:process.env.SESSION_SECRET||"development-only-change-me",resave:false,saveUninitialized:false,cookie:{httpOnly:true,sameSite:"lax",secure:process.env.NODE_ENV==="production",maxAge:8*60*60*1000}}));
app.use(express.static(path.join(__dirname,"public")));

const ISSUER=String(process.env.UDCSHARE_OIDC_ISSUER||"https://udcshare.com").replace(/\/+$/,"");
const CLIENT_ID=String(process.env.UDCSHARE_OAUTH_CLIENT_ID||"");
const CLIENT_SECRET=String(process.env.UDCSHARE_OAUTH_CLIENT_SECRET||"");
const APP_BASE_URL=String(process.env.APP_BASE_URL||"http://localhost:3000").replace(/\/+$/,"");
const REDIRECT_URI=APP_BASE_URL+"/auth/udcshare/callback";
const SCOPES=String(process.env.UDCSHARE_OAUTH_SCOPES||"openid profile email files:read files:write files:delete").trim();
const API_BASE=String(process.env.UDCSHARE_API_BASE_URL||"https://api.udcshare.com/v1").replace(/\/+$/,"");
const API_CLIENT_ID=String(process.env.UDCSHARE_API_CLIENT_ID||"");
const API_KEY=String(process.env.UDCSHARE_API_KEY||"");
const DRIVE_MODE=String(process.env.UDCSHARE_DRIVE_MODE||"individual").toLowerCase();
const ENTERPRISE_EXTERNAL_USER_ID=String(process.env.UDCSHARE_ENTERPRISE_EXTERNAL_USER_ID||"").trim();
const AUTH_URL=ISSUER+"/oauth/authorize",TOKEN_URL=ISSUER+"/oauth/token",USERINFO_URL=ISSUER+"/oauth/userinfo",JWKS_URL=ISSUER+"/oauth/jwks";
const upload=multer({storage:multer.memoryStorage(),limits:{fileSize:50*1024*1024,files:1}});
let jwksCache=null,jwksUntil=0;

function random(){return crypto.randomBytes(32).toString("base64url");}
function pkce(value){return crypto.createHash("sha256").update(value).digest("base64url");}
function decode(value){return JSON.parse(Buffer.from(value,"base64url").toString("utf8"));}
function requireIdentity(req,res,next){if(!req.session.identity)return res.status(401).json({error:{message:"Connectez-vous avec UDC Share."}});next();}
function externalId(sub){
  if(DRIVE_MODE==="enterprise"){
    if(!ENTERPRISE_EXTERNAL_USER_ID)throw new Error("Définissez UDCSHARE_ENTERPRISE_EXTERNAL_USER_ID pour un Drive entreprise.");
    return "enterprise_"+crypto.createHash("sha256").update(ENTERPRISE_EXTERNAL_USER_ID).digest("hex").slice(0,40);
  }
  if(DRIVE_MODE!=="individual")throw new Error("UDCSHARE_DRIVE_MODE doit être individual ou enterprise.");
  return "oidc_"+crypto.createHash("sha256").update("udcshare-user:"+sub).digest("hex").slice(0,48);
}
async function jwks(){
  if(jwksCache&&Date.now()<jwksUntil)return jwksCache;
  const response=await fetch(JWKS_URL,{cache:"no-store",redirect:"manual",signal:AbortSignal.timeout(10000)});
  if(!response.ok)throw new Error("JWKS UDC Share indisponible.");
  jwksCache=await response.json();jwksUntil=Date.now()+5*60*1000;return jwksCache;
}
async function verifyIdToken(token,nonce){
  const parts=String(token||"").split(".");if(parts.length!==3)throw new Error("ID Token invalide.");
  const header=decode(parts[0]),claims=decode(parts[1]);
  if(header.alg!=="RS256"||!header.kid)throw new Error("Algorithme ID Token non autorisé.");
  const key=(await jwks()).keys?.find(k=>k.kid===header.kid&&k.kty==="RSA"&&(!k.use||k.use==="sig")&&(!k.alg||k.alg==="RS256"));
  if(!key)throw new Error("Clé de signature OIDC introuvable.");
  const publicKey=crypto.createPublicKey({key,format:"jwk"});
  if(!crypto.verify("RSA-SHA256",Buffer.from(parts[0]+"."+parts[1]),publicKey,Buffer.from(parts[2],"base64url")))throw new Error("Signature ID Token invalide.");
  const now=Math.floor(Date.now()/1000),aud=Array.isArray(claims.aud)?claims.aud:[claims.aud];
  if(claims.iss!==ISSUER||!CLIENT_ID||!aud.includes(CLIENT_ID)||
     !Number.isFinite(claims.exp)||claims.exp<=now-30||
     !Number.isFinite(claims.iat)||claims.iat>now+60||
     (claims.nbf!==undefined&&(!Number.isFinite(claims.nbf)||claims.nbf>now+30))||
     claims.nonce!==nonce||typeof claims.sub!=="string"||!claims.sub)throw new Error("Claims ID Token invalides.");
  if(aud.length>1&&claims.azp!==CLIENT_ID)throw new Error("Authorized party ID Token invalide.");
  return claims;
}
async function verifyProjectLink(){
  if(!CLIENT_ID||!CLIENT_SECRET||!API_CLIENT_ID||!API_KEY)throw new Error("Configurez séparément Client ID OAuth, Client Secret OAuth, api_client_id et clé API.");
  const response=await fetch(ISSUER+"/oauth/client/verify",{
    method:"POST",headers:{"Content-Type":"application/json"},
    body:JSON.stringify({client_id:CLIENT_ID,client_secret:CLIENT_SECRET,redirect_uri:REDIRECT_URI,required_scopes:SCOPES.split(/\s+/)}),
    cache:"no-store",redirect:"manual",signal:AbortSignal.timeout(15000)
  });
  const result=await response.json().catch(()=>({}));
  if(!response.ok||result.verified!==true)throw new Error(result.message||result.error||"Client OAuth non valide.");
  if(result.project?.integration_mode!=="oauth_api"||result.project?.status!=="active"||result.api_resource?.api_client_id!==API_CLIENT_ID||result.api_resource?.oauth_app_id!==result.application?.id){
    throw new Error("Le client OAuth et la ressource API ne sont pas liés au même projet OAuth + API UDC Share.");
  }
  const apiResponse=await fetch(API_BASE+"/apps/"+encodeURIComponent(API_CLIENT_ID)+"/verify",{
    headers:{"X-API-Key":API_KEY},cache:"no-store",redirect:"manual",signal:AbortSignal.timeout(15000)
  });
  const apiCheck=await apiResponse.json().catch(()=>({}));
  if(!apiResponse.ok||apiCheck.owner_verified!==true||apiCheck.resource?.api_client_id!==API_CLIENT_ID||apiCheck.project?.id!==result.project.id){
    throw new Error("La clé API ne correspond pas au projet associé au client OAuth.");
  }
}
app.get("/health/udcshare",async(req,res)=>{try{await verifyProjectLink();res.json({ok:true,mode:"oauth_api"});}catch(e){res.status(503).json({ok:false,message:e.message});}});
app.get("/auth/udcshare",async(req,res)=>{
  try{
    // Reject mismatched credentials/projects before starting an OAuth session.
    await verifyProjectLink();
    const state=random(),nonce=random(),verifier=random();req.session.tx={state,nonce,verifier,createdAt:Date.now()};
    const url=new URL(AUTH_URL);url.search=new URLSearchParams({response_type:"code",client_id:CLIENT_ID,redirect_uri:REDIRECT_URI,scope:SCOPES,state,nonce,code_challenge:pkce(verifier),code_challenge_method:"S256"}).toString();
    res.redirect(url.toString());
  }catch(error){res.status(error.status||503).type("text").send("Configuration OAuth + API refusée : "+error.message);}
});
app.get("/auth/udcshare/callback",async(req,res)=>{
  const tx=req.session.tx;delete req.session.tx;
  if(!tx||Date.now()-tx.createdAt>600000||req.query.state!==tx.state)return res.redirect("/?erreur=state");
  if(req.query.error)return res.redirect("/?erreur="+(req.query.error==="access_denied"?"denied":"authorization"));
  if(!req.query.code)return res.redirect("/?erreur=state");
  try{
    const response=await fetch(TOKEN_URL,{method:"POST",headers:{"Content-Type":"application/x-www-form-urlencoded"},body:new URLSearchParams({grant_type:"authorization_code",code:String(req.query.code),redirect_uri:REDIRECT_URI,client_id:CLIENT_ID,client_secret:CLIENT_SECRET,code_verifier:tx.verifier}),cache:"no-store",redirect:"manual",signal:AbortSignal.timeout(15000)});
    const tokens=await response.json().catch(()=>({}));if(!response.ok)throw new Error(tokens.error_description||tokens.error||"Échange OAuth refusé.");
    const claims=await verifyIdToken(tokens.id_token,tx.nonce);
    const infoResponse=await fetch(USERINFO_URL,{headers:{Authorization:"Bearer "+tokens.access_token},cache:"no-store",redirect:"manual"});
    const identity=await infoResponse.json().catch(()=>({}));if(!infoResponse.ok||identity.sub!==claims.sub)throw new Error("UserInfo ne correspond pas à l'ID Token.");
    req.session.identity={sub:claims.sub,email:identity.email||claims.email||null,name:identity.name||claims.name||null};
    req.session.scopes=SCOPES.split(/\s+/);res.redirect("/");
  }catch(error){console.error("OAuth callback:",error.message);res.redirect("/?erreur=authorization");}
});
app.get("/api/me",requireIdentity,(req,res)=>res.json({identity:req.session.identity,scopes:req.session.scopes||[]}));
app.post("/auth/logout",(req,res)=>req.session.destroy(()=>{res.clearCookie("udc_oauth_api_session");res.json({ok:true});}));
async function udc(pathname,{method="GET",body,identity}={}){
  const response=await fetch(API_BASE+pathname,{
    method,
    headers:{
      "X-API-Key":API_KEY,
      "X-External-User-ID":externalId(identity.sub),
      "Accept":"application/json",
      ...(body?{"Content-Type":"application/json"}:{})
    },
    ...(body?{body:JSON.stringify(body)}:{}),
    cache:"no-store",redirect:"manual",signal:AbortSignal.timeout(120000)
  });
  return response;
}
// Le client relie son propre Google Drive. Enregistrez {APP_BASE_URL}/drive/callback dans l'onglet Google Drive du projet.
const DRIVE_CALLBACK=APP_BASE_URL+"/drive/callback";
app.get("/drive/connect",async(req,res)=>{
  if(!req.session.identity)return res.redirect("/");
  try{
    const state=random();
    const response=await fetch(ISSUER+"/oauth/google/external/authorize",{
      method:"POST",headers:{"Content-Type":"application/json","X-API-Key":API_KEY},
      body:JSON.stringify({client_id:API_CLIENT_ID,external_user_id:externalId(req.session.identity.sub),redirect_uri:DRIVE_CALLBACK,state}),
      cache:"no-store",redirect:"manual",signal:AbortSignal.timeout(15000)
    });
    const data=await response.json().catch(()=>({}));
    if(!response.ok||!data.authorization_url)throw new Error(data.message||data.error||"Réponse "+response.status);
    req.session.driveState=state;res.redirect(data.authorization_url);
  }catch(error){console.error("Google Drive :",error.message);res.redirect("/?erreur=drive");}
});
app.get("/drive/callback",(req,res)=>{
  const expected=req.session.driveState;delete req.session.driveState;
  if(!expected||req.query.state!==expected)return res.redirect("/?erreur=state");
  res.redirect(req.query.error?"/?erreur="+(req.query.error==="google_access_denied"?"drive_denied":"drive"):"/");
});
app.get("/api/files",requireIdentity,async(req,res)=>{
  try{
    const response=await udc("/apps/"+encodeURIComponent(API_CLIENT_ID)+"/files?limit=50",{identity:req.session.identity});
    const data=await response.json().catch(()=>({}));return res.status(response.status).json(data);
  }catch(e){res.status(502).json({error:{message:e.message}});}
});
app.post("/api/files",requireIdentity,(req,res,next)=>upload.single("file")(req,res,error=>{if(!error)return next();res.status(error.code==="LIMIT_FILE_SIZE"?413:400).json({error:{message:"Fichier invalide ou trop volumineux."}});}),async(req,res)=>{
  if(!req.file)return res.status(400).json({error:{message:"Choisissez un fichier."}});
  try{
    const form=new FormData();form.append("file",new Blob([req.file.buffer],{type:req.file.mimetype||"application/octet-stream"}),Buffer.from(req.file.originalname,"latin1").toString("utf8"));
    const response=await fetch(API_BASE+"/apps/"+encodeURIComponent(API_CLIENT_ID)+"/files",{method:"POST",headers:{"X-API-Key":API_KEY,"X-External-User-ID":externalId(req.session.identity.sub)},body:form,cache:"no-store",redirect:"manual",signal:AbortSignal.timeout(120000)});
    const data=await response.json().catch(()=>({}));return res.status(response.status).json(data);
  }catch(e){res.status(502).json({error:{message:e.message}});}
});
function attachment(value){return "attachment; filename*=UTF-8''"+encodeURIComponent(String(value||"fichier").replace(/[\\/\x00-\x1f\x7f]/g,"_").slice(0,160));}
app.get("/api/files/:id/download",requireIdentity,async(req,res)=>{
  try{
    const upstream=await fetch(API_BASE+"/apps/"+encodeURIComponent(API_CLIENT_ID)+"/files/"+encodeURIComponent(req.params.id)+"/download",{
      headers:{"X-API-Key":API_KEY,"X-External-User-ID":externalId(req.session.identity.sub)},
      cache:"no-store",redirect:"manual",signal:AbortSignal.timeout(120000)
    });
    if(!upstream.ok){const data=await upstream.json().catch(()=>({}));return res.status(upstream.status>=400&&upstream.status<500?upstream.status:502).json({error:data?.error||{message:"Téléchargement refusé."}});}
    res.setHeader("Content-Type",upstream.headers.get("content-type")||"application/octet-stream");
    res.setHeader("Content-Disposition",attachment(req.query.name));
    res.setHeader("Cache-Control","private, no-store");
    return res.status(200).end(Buffer.from(await upstream.arrayBuffer()));
  }catch(error){res.status(502).json({error:{message:error.message||"Téléchargement impossible."}});}
});
app.delete("/api/files/:id",requireIdentity,async(req,res)=>{
  try{
    const response=await fetch(API_BASE+"/apps/"+encodeURIComponent(API_CLIENT_ID)+"/files/"+encodeURIComponent(req.params.id),{method:"DELETE",headers:{"X-API-Key":API_KEY,"X-External-User-ID":externalId(req.session.identity.sub)},cache:"no-store",redirect:"manual"});
    const data=await response.json().catch(()=>({}));res.status(response.status).json(data);
  }catch(e){res.status(502).json({error:{message:e.message}});}
});
app.listen(Number(process.env.PORT||3000),()=>console.log("Démo OAuth + API prête. Callback calculé : "+REDIRECT_URI));
