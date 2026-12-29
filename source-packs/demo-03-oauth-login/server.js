require("dotenv").config();
const crypto=require("node:crypto");
const path=require("node:path");
const express=require("express");
const session=require("express-session");

const app=express();
app.disable("x-powered-by");
app.use(express.json({limit:"32kb"}));
app.use(session({
  name:"app_oidc_session",
  secret:process.env.SESSION_SECRET||"development-only-change-me",
  resave:false,saveUninitialized:false,
  cookie:{httpOnly:true,sameSite:"lax",secure:process.env.NODE_ENV==="production",maxAge:8*60*60*1000}
}));
app.use(express.static(path.join(__dirname,"public")));
const ISSUER=String(process.env.UDCSHARE_OIDC_ISSUER||"https://udcshare.com").replace(/\/+$/,"");
const CLIENT_ID=String(process.env.UDCSHARE_OAUTH_CLIENT_ID||"");
const CLIENT_SECRET=String(process.env.UDCSHARE_OAUTH_CLIENT_SECRET||"");
const APP_BASE_URL=String(process.env.APP_BASE_URL||"http://localhost:3000").replace(/\/+$/,"");
const REDIRECT_URI=APP_BASE_URL+"/auth/udcshare/callback";
const SCOPES=String(process.env.UDCSHARE_OAUTH_SCOPES||"openid profile email").trim();
const AUTHORIZATION_ENDPOINT=ISSUER+"/oauth/authorize";
const TOKEN_ENDPOINT=ISSUER+"/oauth/token";
const USERINFO_ENDPOINT=ISSUER+"/oauth/userinfo";
const JWKS_ENDPOINT=ISSUER+"/oauth/jwks";
let jwksCache=null,jwksExpires=0;

function random(){return crypto.randomBytes(32).toString("base64url");}
function challenge(verifier){return crypto.createHash("sha256").update(verifier).digest("base64url");}
function decodeSegment(value){return JSON.parse(Buffer.from(value,"base64url").toString("utf8"));}
async function getJwks(){
  if(jwksCache&&Date.now()<jwksExpires)return jwksCache;
  const response=await fetch(JWKS_ENDPOINT,{cache:"no-store",redirect:"manual",signal:AbortSignal.timeout(10000)});
  if(!response.ok)throw new Error("Impossible de récupérer les clés publiques OIDC UDC Share.");
  jwksCache=await response.json();jwksExpires=Date.now()+5*60*1000;return jwksCache;
}
async function verifyIdToken(token,nonce){
  if(typeof token!=="string"||token.length>16384)throw new Error("ID Token absent ou trop volumineux.");
  const parts=token.split(".");if(parts.length!==3)throw new Error("ID Token JWT invalide.");
  const header=decodeSegment(parts[0]),claims=decodeSegment(parts[1]);
  if(header.alg!=="RS256"||!header.kid)throw new Error("Algorithme ou clé de signature ID Token non autorisé.");
  const jwks=await getJwks();
  const jwk=(jwks.keys||[]).find(key=>key.kid===header.kid&&key.kty==="RSA"&&(!key.use||key.use==="sig")&&(!key.alg||key.alg==="RS256"));
  if(!jwk)throw new Error("Clé de signature ID Token introuvable.");
  const publicKey=crypto.createPublicKey({key:jwk,format:"jwk"});
  const valid=crypto.verify("RSA-SHA256",Buffer.from(parts[0]+"."+parts[1]),publicKey,Buffer.from(parts[2],"base64url"));
  if(!valid)throw new Error("Signature ID Token invalide.");
  const now=Math.floor(Date.now()/1000),aud=Array.isArray(claims.aud)?claims.aud:[claims.aud];
  if(claims.iss!==ISSUER||!CLIENT_ID||!aud.includes(CLIENT_ID)||
     !Number.isFinite(claims.exp)||claims.exp<=now-30||
     !Number.isFinite(claims.iat)||claims.iat>now+60||
     (claims.nbf!==undefined&&(!Number.isFinite(claims.nbf)||claims.nbf>now+30))||
     claims.nonce!==nonce||typeof claims.sub!=="string"||!claims.sub){
    throw new Error("Les claims ID Token (issuer, audience, expiration, nonce, sujet ou dates) sont invalides.");
  }
  if(aud.length>1&&claims.azp!==CLIENT_ID)throw new Error("Authorized party ID Token invalide.");
  return claims;
}
app.get("/auth/udcshare",(req,res)=>{
  if(!CLIENT_ID||!CLIENT_SECRET)return res.status(503).send("Configurez le client OAuth UDC Share sur le serveur.");
  const state=random(),nonce=random(),verifier=random();
  req.session.oidcTransaction={state,nonce,verifier,createdAt:Date.now()};
  const url=new URL(AUTHORIZATION_ENDPOINT);
  url.search=new URLSearchParams({
    response_type:"code",client_id:CLIENT_ID,redirect_uri:REDIRECT_URI,scope:SCOPES,
    state,nonce,code_challenge:challenge(verifier),code_challenge_method:"S256"
  }).toString();
  res.redirect(url.toString());
});
app.get("/auth/udcshare/callback",async(req,res)=>{
  const tx=req.session.oidcTransaction;delete req.session.oidcTransaction;
  // La personne a touché « Refuser » : ce n'est pas une panne.
  if(tx&&req.query.state===tx.state&&req.query.error==="access_denied")return res.redirect("/?oauth_error=denied");
  if(!tx||Date.now()-tx.createdAt>10*60*1000||!req.query.code||req.query.state!==tx.state){
    return res.redirect("/?oauth_error=state");
  }
  try{
    const body=new URLSearchParams({
      grant_type:"authorization_code",code:String(req.query.code),redirect_uri:REDIRECT_URI,
      client_id:CLIENT_ID,client_secret:CLIENT_SECRET,code_verifier:tx.verifier
    });
    const tokenResponse=await fetch(TOKEN_ENDPOINT,{
      method:"POST",headers:{"Content-Type":"application/x-www-form-urlencoded"},body,
      cache:"no-store",redirect:"manual",signal:AbortSignal.timeout(15000)
    });
    const tokens=await tokenResponse.json().catch(()=>({}));
    if(!tokenResponse.ok||!tokens.id_token||!tokens.access_token)throw new Error(tokens.error_description||tokens.error||"Échange du code OAuth refusé.");
    const claims=await verifyIdToken(tokens.id_token,tx.nonce);
    const userResponse=await fetch(USERINFO_ENDPOINT,{
      headers:{Authorization:"Bearer "+tokens.access_token},cache:"no-store",redirect:"manual",signal:AbortSignal.timeout(15000)
    });
    const identity=await userResponse.json().catch(()=>({}));
    if(!userResponse.ok||!identity.sub||identity.sub!==claims.sub)throw new Error("L'identité UserInfo ne correspond pas à l'ID Token.");
    req.session.identity={
      sub:claims.sub,email:identity.email||claims.email||null,
      name:identity.name||claims.name||null,picture:identity.picture||null
    };
    req.session.scopes=SCOPES.split(/\s+/).filter(Boolean);
    res.redirect("/?connected=1");
  }catch(error){console.error("UDC Share OIDC callback:",error.message);res.redirect("/?oauth_error=authorization");}
});
app.get("/api/me",(req,res)=>{
  if(!req.session.identity)return res.status(401).json({error:{message:"Aucune session UDC Share active."}});
  res.json({identity:req.session.identity,scopes:req.session.scopes||[]});
});
app.post("/auth/logout",(req,res)=>req.session.destroy(()=>{res.clearCookie("app_oidc_session");res.json({ok:true});}));
app.listen(Number(process.env.PORT||3000),()=>console.log("Démo OAuth UDC Share sur "+APP_BASE_URL+" · callback "+REDIRECT_URI));
