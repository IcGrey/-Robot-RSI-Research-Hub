#!/usr/bin/env node
"use strict";
const fs=require("node:fs");
const path=require("node:path");
const {createHash}=require("node:crypto");
const {execFileSync}=require("node:child_process");
const hash=s=>createHash("sha256").update(s,"utf8").digest("hex");
function requireThat(ok,msg){if(!ok)throw new Error(msg);}

function canonical(x){if(Array.isArray(x))return x.map(canonical);if(x&&typeof x==="object")return Object.fromEntries(Object.keys(x).sort().map(k=>[k,canonical(x[k])]));return x;}

function same(a,b){return JSON.stringify(canonical(a))===JSON.stringify(canonical(b));}

function validDate(s){return typeof s==="string"&&/^\d{4}-\d{2}-\d{2}$/.test(s)&&!Number.isNaN(Date.parse(s))&&new Date(s).toISOString().slice(0,10)===s;}

function sourceReport(raw,date){
  requireThat(validDate(date)&&raw.date===date,"Invalid inbox date: "+date);
  requireThat(Object.keys(raw).every(k=>["date","title","conclusion","items","body_markdown","notes"].includes(k)),"Unexpected inbox fields: "+date);
  for(const k of ["title","conclusion","body_markdown"])requireThat(typeof raw[k]==="string"&&raw[k].trim().length>0,"Missing "+k+": "+date);
  requireThat(!/<(?:Cite|FileCite|MemoryCite|svg|AppBlock|Chart)\b|\{@body\b/.test(raw.body_markdown),"Non-portable chat component in "+date);
  requireThat(Array.isArray(raw.items),"items must be an array: "+date);
  const seen=new Set();
  for(const item of raw.items){
    requireThat(item&&typeof item==="object"&&typeof item.id==="string"&&item.id&&typeof item.title==="string"&&item.title&&["A","B","C"].includes(item.priority)&&typeof item.kind==="string"&&typeof item.version==="string"&&typeof item.url==="string"&&/^https:\/\//.test(item.url),"Invalid item: "+date);
    const key=item.id+"@"+item.version;requireThat(!seen.has(key),"Duplicate paper/version: "+key);seen.add(key);
  }
  if(raw.notes!==undefined)requireThat(Array.isArray(raw.notes)&&raw.notes.every(x=>typeof x==="string"),"Invalid notes: "+date);
  return raw;
}

function buildPlan(sources,reports,index,phase,hash){
  requireThat(Array.isArray(index),"Index is not an array");
  const entries=new Map();
  for(const e of index){requireThat(e&&validDate(e.date)&&!entries.has(e.date),"Invalid or duplicate index date");entries.set(e.date,e);}
  const changes=[];
  for(const s of sources){
    const d=s.date,old=reports.get(d),entry=entries.get(d);
    const base={...s,archive_source_sha256:hash(s.body_markdown)};
    const desired=status=>({...base,archive_status:status});
    const expected=status=>({date:d,summary:s.conclusion,archive_status:status});
    if(!old){
      requireThat(phase==="prepare"&&!entry,"Missing report with existing index or during verification: "+d);
      changes.push({date:d,report:desired("partial")});entries.set(d,expected("partial"));continue;
    }
    // No historical overwrite, including partial reports without this pipeline's provenance.
    if(!old.archive_source_sha256){
      const {archive_status,...legacy}=old;
      requireThat(archive_status==="full"&&same(legacy,s)&&entry&&entry.archive_status==="full"&&entry.summary===s.conclusion,"Historical report collision; manual review required: "+d);
      continue;
    }
    requireThat(old.body_markdown===s.body_markdown&&["partial","full"].includes(old.archive_status)&&same(old,desired(old.archive_status)),"Existing report differs from immutable source: "+d);
    requireThat(entry&&same(entry,expected(old.archive_status)),"Report/index mismatch: "+d);
    if(phase==="finalize"&&old.archive_status==="partial"){changes.push({date:d,report:desired("full")});entries.set(d,expected("full"));}
    if(phase==="verify")requireThat(old.archive_status==="full","Report not finalized: "+d);
  }
  return {changes,index:changes.length?[...entries.values()].sort((a,b)=>b.date.localeCompare(a.date)):index};
}

function selfTest(){
  const hash=s=>"test:"+s;
  const src=sourceReport({date:"2026-12-12",title:"Test",conclusion:"test",items:[],body_markdown:"# 中文\r\n\n| x | y |\n|---|---|\n| 1 | 2 |\n"},"2026-12-12");
  const hist={date:"2026-12-06",summary:"legacy",archive_status:"full"};
  const p=buildPlan([src],new Map(),[hist],"prepare",hash);
  requireThat(p.changes[0].report.body_markdown===src.body_markdown&&p.index[0].archive_status==="partial"&&same(p.index[1],hist),"prepare test");
  const r=p.changes[0].report;
  const f=buildPlan([src],new Map([[src.date,r]]),p.index,"finalize",hash);
  requireThat(f.changes[0].report.archive_status==="full"&&f.changes[0].report.body_markdown===src.body_markdown,"finalize test");
  const final=f.changes[0].report;
  requireThat(buildPlan([src],new Map([[src.date,final]]),f.index,"verify",hash).changes.length===0,"idempotency test");
  function rejects(fn){let ok=false;try{fn();}catch{ok=true;}requireThat(ok,"Expected rejection");}
  rejects(()=>buildPlan([{...src,body_markdown:src.body_markdown+" "}],new Map([[src.date,final]]),f.index,"prepare",hash));
  rejects(()=>buildPlan([src],new Map([[src.date,{...r,archive_source_sha256:undefined}]]),p.index,"prepare",hash));
  rejects(()=>buildPlan([src],new Map([[src.date,r]]),[],"finalize",hash));
  rejects(()=>buildPlan([src],new Map(),[hist,hist],"prepare",hash));
  rejects(()=>sourceReport({...src,body_markdown:"<Cite ref='x'/>"},src.date));
  rejects(()=>sourceReport({...src,date:"2026-02-31"},"2026-02-31"));
  return "PASS: prepare, byte-preserving body, finalize, idempotence, conflict, historical protection, index integrity, invalid input";
}

const REF="refs/remotes/origin/main";
const INDEX="data/daily-index.json";
const json=x=>JSON.stringify(x,null,2)+"\n";
function git(...args){return execFileSync("git",args,{encoding:"utf8",maxBuffer:32*1024*1024,stdio:["ignore","pipe","pipe"]});}
function fetchMain(){git("fetch","--no-tags","origin","+refs/heads/main:"+REF);}
function remoteFiles(dir){return git("ls-tree","-r","--name-only",REF,"--",dir).trim().split("\n").filter(Boolean);}
function remoteJSON(file){return JSON.parse(git("show",REF+":"+file));}
function snapshot(){
  fetchMain();
  const inbox=remoteFiles("inbox").filter(p=>p.endsWith(".json"));
  const sources=inbox.map(p=>{
    requireThat(/^inbox\/\d{4}-\d{2}-\d{2}\.json$/.test(p),"Invalid inbox path: "+p);
    return sourceReport(remoteJSON(p),path.basename(p,".json"));
  }).sort((a,b)=>a.date.localeCompare(b.date));
  const all=new Set(remoteFiles("daily"));
  const reports=new Map(sources.filter(s=>all.has("daily/"+s.date+".json")).map(s=>[s.date,remoteJSON("daily/"+s.date+".json")]));
  return {sources,reports,index:remoteJSON(INDEX),head:git("rev-parse",REF).trim()};
}
function unchanged(expected,actual){for(const s of expected){const a=actual.find(x=>x.date===s.date);requireThat(a&&same(a,s)&&a.body_markdown===s.body_markdown,"Inbox changed during publication: "+s.date);}}
function commitPlan(plan,head,message){
  if(!plan.changes.length)return true;
  requireThat(!git("status","--porcelain").trim(),"Refusing to modify a dirty worktree");
  git("checkout","--detach",head);
  const files=[];
  for(const c of plan.changes){
    const file="daily/"+c.date+".json";
    fs.writeFileSync(file,json(c.report),"utf8");files.push(file);
  }
  fs.writeFileSync(INDEX,json(plan.index),"utf8");files.push(INDEX);
  git("add","--",...files);
  git("commit","-m",message);
  try{git("push","origin","HEAD:refs/heads/main");return true;}
  catch(e){console.error("Push failed; refetch and retry (no force):",String(e.stderr||e.message));return false;}
}
function publish(){
  requireThat(process.env.GITHUB_ACTIONS==="true","Publication must run in a dedicated GitHub Actions checkout");
  let original;
  for(let attempt=1;attempt<=3;attempt++){
    const a=snapshot();
    if(!original)original=a.sources;else unchanged(original,a.sources);
    const prepare=buildPlan(a.sources,a.reports,a.index,"prepare",hash);
    if(!commitPlan(prepare,a.head,"Archive inbox: pending remote verification"))continue;
    // Fetch the actual remote branch and compare against the original immutable input.
    const b=snapshot();unchanged(a.sources,b.sources);
    const finalize=buildPlan(a.sources,b.reports,b.index,"finalize",hash);
    if(!commitPlan(finalize,b.head,"Archive inbox: verified full"))continue;
    const c=snapshot();unchanged(a.sources,c.sources);
    buildPlan(a.sources,c.reports,c.index,"verify",hash);
    for(const s of a.sources){
      const r=c.reports.get(s.date);
      requireThat(r.body_markdown===s.body_markdown,"Remote body mismatch: "+s.date);
      console.log("VERIFIED",s.date,hash(s.body_markdown),"full");
    }
    // Use verified remote commit for the Pages artifact, never a stale checkout.
    git("checkout","--detach",c.head);
    console.log("Remote archive verified at",c.head,"; inbox count",a.sources.length);
    return;
  }
  throw new Error("Publication exhausted 3 push attempts; pending sources remain recoverable");
}
function audit(){
  const index=JSON.parse(fs.readFileSync(INDEX,"utf8"));
  const entries=new Map(index.map(e=>[e.date,e]));
  requireThat(entries.size===index.length,"Duplicate index date");
  const parts=Object.fromEntries(new Intl.DateTimeFormat("en-CA",{timeZone:"Asia/Singapore",year:"numeric",month:"2-digit",day:"2-digit",hour:"2-digit",hourCycle:"h23"}).formatToParts(new Date()).map(p=>[p.type,p.value]));
  const today=parts.year+"-"+parts.month+"-"+parts.day;
  const end=new Date(today+"T00:00:00Z");
  if(Number(parts.hour)<18)end.setUTCDate(end.getUTCDate()-1);
  const problems=[];
  for(let i=0;i<7;i++){
    const d=new Date(end);d.setUTCDate(d.getUTCDate()-i);const date=d.toISOString().slice(0,10);
    const file="daily/"+date+".json",entry=entries.get(date);
    if(!fs.existsSync(file)||!entry){problems.push(date+" missing report or index"+(fs.existsSync("inbox/"+date+".json")?" (inbox available)":" (no inbox source)"));continue;}
    try{
      const r=JSON.parse(fs.readFileSync(file,"utf8"));
      requireThat(r.date===date&&typeof r.body_markdown==="string"&&r.body_markdown.length>0,"Invalid report");
      requireThat(r.archive_status==="full"&&entry.archive_status==="full","Not full");
      if(r.archive_source_sha256)requireThat(hash(r.body_markdown)===r.archive_source_sha256,"Body digest mismatch");
      if(fs.existsSync("inbox/"+date+".json")){
        const s=sourceReport(JSON.parse(fs.readFileSync("inbox/"+date+".json","utf8")),date);
        requireThat(s.body_markdown===r.body_markdown,"Inbox/body mismatch");
      }
      console.log("AUDIT OK",date);
    }catch(e){problems.push(date+" "+e.message);}
  }
  for(const p of problems)console.error("AUDIT FAILURE:",p);
  if(problems.length)process.exitCode=1;
}
try{
  const mode=process.argv[2];
  if(mode==="--test")console.log(selfTest());
  else if(mode==="--publish")publish();
  else if(mode==="--audit")audit();
  else throw new Error("Use --test, --publish or --audit");
}catch(e){console.error(e.stack||e);process.exitCode=1;}
