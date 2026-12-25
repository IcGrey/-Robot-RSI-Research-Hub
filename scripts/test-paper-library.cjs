"use strict";
const assert=require("node:assert/strict"),fs=require("node:fs"),vm=require("node:vm");
const source=fs.readFileSync("assets/app.js","utf8");
const stop=source.lastIndexOf('\ndocument.querySelectorAll(".nav")');
assert.ok(stop>0);
const api=vm.runInNewContext(source.slice(0,stop)+"\n({extractAnalysis,versionFor,resolveDates,normalizePaper,comparePapers,arxivId,cleanDate})");
const read=path=>JSON.parse(fs.readFileSync(path,"utf8"));
const targets=[
 ["2026-12-09","2612.13474","Robota-RSI","v1"],
 ["2026-12-14","2612.18627","PLAMI","v1"],
 ["2026-12-16","2612.22941","AtomHarness","v1"],
 ["2026-12-21","2612.31345","Phase-Frame-Object","v1"],
 ["2026-12-24","2612.38446","WAM-Guard","v1"],
 ["2026-12-12","2612.13580","Robot Daily Exam","v3"]
];
const snapshot=read("data/papers.json");
for(const [date,id,neighbor,version] of targets){
  const report=read("daily/"+date+".json"),item=report.items.find(x=>x.id===id);
  const analysis=api.extractAnalysis(report,item);
  assert.ok(analysis.length>100,id+" missing analysis");
  assert.ok(!analysis.split("\n").filter(x=>/^#{2,6} /.test(x)).some(x=>x.includes(neighbor)),id+" includes neighboring paper");
  assert.equal(api.versionFor(item,analysis),version);
  const paper=snapshot.find(x=>x.id===id);
  assert.ok(api.cleanDate(paper.first_published),id+" missing publication date");
  assert.equal(paper.versions.find(v=>v.version===version).analysis_markdown,analysis);
}
const d={date:"2026-12-25",items:[{id:"2612.10000",title:"First Paper",version:"v1"},{id:"2612.10001",title:"Second Paper",version:"v2"}],body_markdown:"# Report\n\n## B class\n\n### First Paper\n\nfirst only\n\n### Second Paper\n\nsecond only\n\n## Conclusion\n\nfinal"};
assert.equal(api.extractAnalysis(d,d.items[0]),"### First Paper\n\nfirst only");
assert.equal(api.extractAnalysis(d,d.items[1]),"### Second Paper\n\nsecond only");
assert.equal(api.extractAnalysis(d,{id:"2612.10002",title:"Unknown paper"}),"");
assert.equal(api.arxivId("2612.1358","https://arxiv.org/abs/2612.13580"),"2612.13580");
assert.equal(api.cleanDate("2026-02-31"),"");
const m=api.resolveDates(d,{...d.items[1],first_published:"2026-12-01",version_date:"2026-12-24"},"", "v2");
assert.equal(m.first,"2026-12-01");assert.equal(m.revision,"2026-12-24");
const values=[{first_published:""},{first_published:"2026-12-23"},{first_published:"2026-11-22"}];
assert.equal(values.slice().sort((a,b)=>api.comparePapers(a,b,"new"))[0].first_published,"2026-12-23");
assert.equal(values.slice().sort((a,b)=>api.comparePapers(a,b,"old")).at(-1).first_published,"");
console.log("PASS: paper-specific extraction, six recovered versions, metadata, ID, date validation and newest/oldest sorting");
