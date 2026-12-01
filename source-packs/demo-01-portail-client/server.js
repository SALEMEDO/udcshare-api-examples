require("dotenv").config();
const path=require("node:path");
const express=require("express");
const multer=require("multer");

const app=express();
app.disable("x-powered-by");
app.use(express.static(path.join(__dirname,"public")));
app.use(express.json({limit:"32kb"}));

const API_BASE=String(process.env.UDCSHARE_API_BASE_URL||"https://api.udcshare.com/v1").replace(/\/+$/,"");
const CLIENT_ID=String(process.env.UDCSHARE_API_CLIENT_ID||"").trim();
const API_KEY=String(process.env.UDCSHARE_API_KEY||"").trim();
const EXTERNAL_USER_ID=String(process.env.UDCSHARE_EXTERNAL_USER_ID||"").trim();
const MAX_UPLOAD=Number(process.env.MAX_UPLOAD_MB||50)*1024*1024;
const upload=multer({storage:multer.memoryStorage(),limits:{fileSize:MAX_UPLOAD,files:1}});

function ready(req,res,next){
  if(!CLIENT_ID||!API_KEY||!EXTERNAL_USER_ID)return res.status(503).json({error:{message:"Configurez les paramètres API UDCShare côté serveur."}});
  next();
}
async function udc(pathname,{method="GET",body}={}){
  const headers={"X-API-Key":API_KEY,"X-External-User-ID":EXTERNAL_USER_ID,"Accept":"application/json"};
  const response=await fetch(API_BASE+pathname,{
    method,headers:{...headers,...(body?{"Content-Type":"application/json"}:{})},
    ...(body?{body:JSON.stringify(body)}:{}),cache:"no-store",redirect:"manual",signal:AbortSignal.timeout(30000)
  });
  const raw=await response.text();let data=null;
  try{data=raw?JSON.parse(raw):null;}catch{data={message:raw.slice(0,300)};}
  if(!response.ok){
    const nested=data?.error;
    const error=new Error(nested?.message||data?.message||"UDCShare a refusé la requête.");
    error.status=response.status;error.code=nested?.code||data?.code||"UDCSHARE_REQUEST_FAILED";throw error;
  }
  return data;
}
function handleError(res,error){
  return res.status(error.status||502).json({error:{code:error.code||"UDCSHARE_ERROR",message:error.message||"Erreur UDCShare."}});
}
const appPath="/apps/"+encodeURIComponent(CLIENT_ID);

app.get("/api/status",ready,async(req,res)=>{try{res.json(await udc(appPath+"/status"));}catch(e){handleError(res,e);}});
app.get("/api/files",ready,async(req,res)=>{try{res.json(await udc(appPath+"/files?limit=50"));}catch(e){handleError(res,e);}});
app.get("/api/stats",ready,async(req,res)=>{try{res.json(await udc("/stats"));}catch(e){handleError(res,e);}});
app.get("/api/usage",ready,async(req,res)=>{try{res.json(await udc("/usage"));}catch(e){handleError(res,e);}});

app.post("/api/files",ready,(req,res,next)=>upload.single("file")(req,res,error=>{
  if(!error)return next();
  if(error.code==="LIMIT_FILE_SIZE")return res.status(413).json({error:{message:"Le fichier dépasse la limite configurée."}});
  return res.status(400).json({error:{message:"Fichier invalide."}});
}),async(req,res)=>{
  if(!req.file)return res.status(400).json({error:{message:"Choisissez un fichier."}});
  try{
    const form=new FormData();
    form.append("file",new Blob([req.file.buffer],{type:req.file.mimetype||"application/octet-stream"}),req.file.originalname);
    const response=await fetch(API_BASE+appPath+"/files",{
      method:"POST",headers:{"X-API-Key":API_KEY,"X-External-User-ID":EXTERNAL_USER_ID,"Accept":"application/json"},
      body:form,cache:"no-store",redirect:"manual",signal:AbortSignal.timeout(120000)
    });
    const raw=await response.text();let data=null;try{data=raw?JSON.parse(raw):null;}catch{data={message:raw.slice(0,300)};}
    if(!response.ok)return res.status(response.status>=400&&response.status<500?response.status:502).json({error:data?.error||{message:data?.message||"Dépôt refusé."}});
    res.status(201).json(data);
  }catch(error){handleError(res,error);}
});
app.get("/api/files/:fileId/download",ready,async(req,res)=>{
  try{
    const upstream=await fetch(API_BASE+appPath+"/files/"+encodeURIComponent(req.params.fileId)+"/download",{
      headers:{"X-API-Key":API_KEY,"X-External-User-ID":EXTERNAL_USER_ID},
      cache:"no-store",redirect:"manual",signal:AbortSignal.timeout(120000)
    });
    if(!upstream.ok){const data=await upstream.json().catch(()=>({}));return res.status(upstream.status).json({error:data?.error||{message:"Téléchargement refusé."}});}
    res.setHeader("Content-Type",upstream.headers.get("content-type")||"application/octet-stream");
    res.setHeader("Cache-Control","private, no-store");
    return res.status(200).end(Buffer.from(await upstream.arrayBuffer()));
  }catch(error){handleError(res,error);}
});
app.delete("/api/files/:fileId",ready,async(req,res)=>{
  try{res.json(await udc(appPath+"/files/"+encodeURIComponent(req.params.fileId),{method:"DELETE"}));}
  catch(error){handleError(res,error);}
});

app.listen(Number(process.env.PORT||3000),()=>console.log("Portail UDCShare prêt sur le port "+(process.env.PORT||3000)));
