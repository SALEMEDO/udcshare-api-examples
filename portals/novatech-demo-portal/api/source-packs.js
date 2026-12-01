"use strict";

const express = require("express");
const { zipSync, strToU8 } = require("fflate");

const router = express.Router();
const BRANCH = "staging";
const PACKS = {
  "demo-01": {
    folder:"demo-01-portail-client",
    files:["README.md","package.json",".env.example","database/schema.sql","public/index.html","public/app.css","public/app.js","server.js","PROMPT-IA.md"]
  },
  "demo-03": {
    folder:"demo-03-oauth-login",
    files:["README.md","package.json",".env.example","database/schema.sql","public/index.html","public/app.css","public/app.js","server.js","PROMPT-IA.md"]
  },
  "demo-04": {
    folder:"demo-04-oauth-api",
    files:["README.md","package.json",".env.example","database/schema.sql","public/index.html","public/app.css","public/app.js","server.js","PROMPT-IA.md"]
  },
  "demo-05": {
    folder:"demo-05-recrutement",
    files:["README.md","package.json",".env.example","database/schema.sql","public/manager.html","public/candidate.html","public/app.css","public/manager.js","public/candidate.js","server.js","PROMPT-IA.md"]
  }
};
const rate=new Map();
function rateLimit(max,windowMs){
  return(req,res,next)=>{
    const key=String(req.ip||req.socket.remoteAddress||"unknown");
    const now=Date.now(),current=rate.get(key);
    if(!current||current.until<=now){rate.set(key,{count:1,until:now+windowMs});return next();}
    current.count++;
    if(current.count>max)return res.status(429).json({error:{code:"RATE_LIMITED",message:"Trop de demandes. Réessayez plus tard."}});
    next();
  };
}
async function fetchSourceFile(folder,relativePath){
  const safePath=relativePath.split("/").map(encodeURIComponent).join("/");
  const url="https://raw.githubusercontent.com/SALEMEDO/udcshare-api-examples/"+BRANCH+"/source-packs/"+folder+"/"+safePath;
  const response=await fetch(url,{cache:"no-store",redirect:"follow",signal:AbortSignal.timeout(12000)});
  if(!response.ok)throw Object.assign(new Error("Le fichier "+relativePath+" est indisponible."),{status:502,code:"SOURCE_PACK_FILE_UNAVAILABLE"});
  return response.text();
}
function errorResponse(res,error,fallback){
  return res.status(error.status||502).json({error:{code:error.code||fallback,message:error.message||"Service indisponible."}});
}
router.get("/:demo/prompt",rateLimit(30,60*60*1000),async(req,res)=>{
  const pack=PACKS[req.params.demo];
  if(!pack)return res.status(404).json({error:{code:"SOURCE_PACK_NOT_FOUND",message:"Prompt inconnu."}});
  try{
    const prompt=await fetchSourceFile(pack.folder,"PROMPT-IA.md");
    res.setHeader("Content-Type","text/markdown; charset=utf-8");
    res.setHeader("Cache-Control","public, max-age=300");
    return res.status(200).send(prompt);
  }catch(error){return errorResponse(res,error,"SOURCE_PROMPT_UNAVAILABLE");}
});
router.get("/:demo/download",rateLimit(20,60*60*1000),async(req,res)=>{
  const pack=PACKS[req.params.demo];
  if(!pack)return res.status(404).json({error:{code:"SOURCE_PACK_NOT_FOUND",message:"Archive inconnue."}});
  try{
    const files=await Promise.all(pack.files.map(async relative=>{
      const text=await fetchSourceFile(pack.folder,relative);
      return [pack.folder+"/"+relative,strToU8(text)];
    }));
    const archive=zipSync(Object.fromEntries(files),{level:6});
    const filename=pack.folder+"-source.zip";
    res.setHeader("Content-Type","application/zip");
    res.setHeader("Content-Length",String(archive.length));
    res.setHeader("Content-Disposition","attachment; filename*=UTF-8''"+encodeURIComponent(filename));
    res.setHeader("Cache-Control","private, no-store");
    return res.status(200).end(Buffer.from(archive));
  }catch(error){return errorResponse(res,error,"SOURCE_PACK_DOWNLOAD_FAILED");}
});
module.exports=router;
