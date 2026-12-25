const $=s=>document.querySelector(s);
const esc=x=>String(x??"").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
let papers=[],days=[];

const API="https://script.google.com/macros/s/AKfycbwhVelhp8l09wIF06KYmEOx-udw0gmQrAUSgEnfZHOLvtWAFQ6jRJgrIW38CK5KyvWflA/exec";
let online=false,currentReport=null,busy=false;
function apiStatus(t){const el=$("#api-status");if(el){el.textContent=t;el.dataset.online=online?"yes":"no"}}
async function requestAPI(payload){const options={redirect:"follow",credentials:"omit",cache:"no-store"};if(payload){options.method="POST";options.headers={"Content-Type":"text/plain;charset=UTF-8"};options.body=JSON.stringify(payload)}const res=await fetch(API,options);if(!res.ok)throw Error("HTTP "+res.status);const j=await res.json();if(!j.success)throw Error(j.error||"API operation failed");return j}
function cleanDate(value){
  if(typeof value==="number"&&Number.isFinite(value)&&value>20000&&value<100000)return new Date((Math.floor(value)-25569)*86400000).toISOString().slice(0,10);
  const s=String(value??"").trim(),m=s.match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})(?:$|T|\s)/);
  if(!m)return "";
  const iso=m[1]+"-"+m[2].padStart(2,"0")+"-"+m[3].padStart(2,"0");
  const dt=new Date(iso+"T00:00:00Z");
  return !Number.isNaN(+dt)&&dt.toISOString().slice(0,10)===iso?iso:"";
}
function arxivId(value,url=""){
  const fromUrl=String(url||"").match(/arxiv\.org\/(?:abs|html|pdf)\/(\d{4}\.\d{4,5})(?:v\d+)?(?:$|[/?#\s.]|v)/i);
  const id=fromUrl?.[1]||String(value??"").trim().replace(/v\d+$/i,"");
  return /^\d{4}\.\d{4,5}$/.test(id)?id:"";
}
function normalizePaper(p){
  const id=arxivId(p.arxiv_id||p.id,p.arxiv_url||p.url);
  const versions=Array.isArray(p.versions)?p.versions.map(v=>({...v,date:cleanDate(v.version_date||v.date),change:v.change_summary||v.change||"",analysis_markdown:v.full_analysis_markdown||v.analysis_markdown||""})): [];
  return {...p,id,url:"https://arxiv.org/abs/"+id,first_published:cleanDate(p.first_published),collected_at:cleanDate(p.collected_at),benchmarks:Array.isArray(p.benchmarks)?p.benchmarks:String(p.benchmarks||"").split(/[;,；]/).map(x=>x.trim()).filter(Boolean),versions};
}
function headingKey(s){return String(s||"").normalize("NFKC").toLowerCase().replace(/^\s*(?:[abc]\d+|\d+)[.、:：)]\s*/i,"").replace(/[^a-z0-9\p{L}]/gu,"")}
function titleMatches(heading,title){
  const a=headingKey(heading),b=headingKey(title);
  return b.length>=5&&(a===b||a.startsWith(b));
}
function sectionHeadings(src){return [...String(src||"").matchAll(/^(#{2,6})[ \t]+(.+?)\s*$/gm)].map(m=>({depth:m[1].length,title:m[2].trim(),start:m.index,end:m.index+m[0].length}))}
function isolateSection(src,item,items){
  const headings=sectionHeadings(src),matches=headings.filter(h=>titleMatches(h.title,item.title));
  if(matches.length!==1)return "";
  const h=matches[0],stop=headings.find(x=>x.start>h.start&&(x.depth<=h.depth||items.some(other=>String(other.id)!==String(item.id)&&titleMatches(x.title,other.title))));
  return src.slice(h.start,stop?.start??src.length).trim();
}
function extractAnalysis(d,item){
  const items=d.items||[],explicit=String(item.full_analysis_markdown||"").trim();
  if(explicit){
    const headings=sectionHeadings(explicit);
    const other= headings.some(h=>items.some(x=>String(x.id)!==String(item.id)&&titleMatches(h.title,x.title)));
    if(!other)return explicit;
    const isolated=isolateSection(explicit,item,items);
    if(isolated)return isolated;
  }
  const src=String(d.body_markdown||d.markdown||d.body||"");
  return isolateSection(src,item,items);
}
function versionFor(item,analysis){
  const explicit=String(item.version||item.latest_version||"");
  if(/^v[1-9]\d*$/.test(explicit))return explicit;
  const urlVersion=String(item.url||"").match(/v([1-9]\d*)$/);
  if(urlVersion)return "v"+urlVersion[1];
  const head=analysis.split("\n").slice(0,10).join("\n");
  const id=arxivId(item.id,item.url);
  const match=id&&head.match(new RegExp(id.replace(".","\\.")+"(v[1-9]\\d*)"));
  if(match)return match[1];
  if(item.kind==="new")return "v1";
  const update=head.match(/\b(v[1-9]\d*)\s*(?:更新|修订|实质更新)/);
  return update?.[1]||"";
}
function dateIn(text,year){
  const iso=String(text||"").match(/\b\d{4}-\d{1,2}-\d{1,2}\b/);
  if(iso)return cleanDate(iso[0]);
  const m=String(text||"").match(/(?:(\d{4})年\s*)?(\d{1,2})月\s*(\d{1,2})日/);
  return m?cleanDate((m[1]||year)+"-"+m[2]+"-"+m[3]):"";
}
function resolveDates(d,item,analysis,version){
  const meta=item.paper||item,year="20"+String(item.id).slice(0,2),reportYear=String(d.date).slice(0,4);
  let first=cleanDate(meta.first_published||item.first_published),revision=cleanDate(meta.version_date||item.version_date);
  const head=analysis.split("\n").filter(Boolean).slice(0,7).join("\n");
  if(!first){
    const after=head.match(/(?:首次提交|首次发表|初次提交|首发日期|首发|首次投稿)[：:\s]*(\d{4}-\d{1,2}-\d{1,2}|\d{1,2}月\s*\d{1,2}日)/);
    const before=head.match(/(\d{4}-\d{1,2}-\d{1,2}|\d{1,2}月\s*\d{1,2}日)(?:\s*\d{1,2}:\d{2}(?:\s*UTC)?)?\s*(?:首次提交|首次发表|首发|首次投稿)/);
    const v1=version==="v1"&&head.match(/(\d{4}-\d{1,2}-\d{1,2}|\d{1,2}月\s*\d{1,2}日)(?:\s*\d{1,2}:\d{2}(?:\s*UTC)?)?\s*提交/);
    first=dateIn(after?.[1]||before?.[1]||v1?.[1],year);
  }
  if(version==="v1")revision=revision||first;
  if(!first&&version==="v1")first=revision;
  if(!revision&&version!=="v1"){
    const m=head.match(new RegExp("\\b"+version+"\\s*(?:更新|修订)[：:\\s]*(\\d{4}-\\d{1,2}-\\d{1,2}|\\d{1,2}月\\s*\\d{1,2}日)"));
    revision=dateIn(m?.[1],reportYear);
  }
  return {first,revision};
}
function comparePapers(a,b,sort){
  if(sort==="title")return String(a.title||"").localeCompare(String(b.title||""));
  const key=sort==="collected"?"collected_at":"first_published";
  const x=cleanDate(a[key]),y=cleanDate(b[key]);
  if(!x||!y)return x?-1:y?1:String(b.id).localeCompare(String(a.id));
  return (sort==="old"?x.localeCompare(y):y.localeCompare(x))||String(b.id).localeCompare(String(a.id));
}
function refreshCards(){ $("#n-papers").textContent=papers.length;$("#n-a").textContent=papers.filter(p=>p.priority==="A").length;renderPapers();if(currentReport)decorateReport(currentReport)}
async function syncLibrary(){try{const data=await requestAPI();if(data.api_version!=="2.0"||!Array.isArray(data.papers))throw Error("需要 Apps Script API v2.0");papers=data.papers.map(normalizePaper);online=true;apiStatus("Google Sheets · 实时连接 · "+papers.length+" 篇");refreshCards();return true}catch(e){online=false;apiStatus("实时 API 不可用 · 当前为只读数据 · "+e.message);refreshCards();return false}}
function collectPayload(d,item){
  const id=arxivId(item.id,item.url),analysis=extractAnalysis(d,item),meta=item.paper||item;
  const ver=versionFor(item,analysis);
  if(!id||!analysis||!ver)throw Error("无法唯一定位单篇论文或核实版本，已停止收录。请查看该期日报原文。");
  const dates=resolveDates(d,item,analysis,ver);
  const current=papers.find(p=>p.id===id);
  let first=dates.first||current?.first_published||"";
  if(!first)first=cleanDate(prompt("请核对 arXiv Submission history，填写首次提交日期（YYYY-MM-DD）", ""));
  if(!first)throw Error("首次提交日期未核实，取消收录。");
  let revision=dates.revision||(ver==="v1"?first:"");
  if(!revision)revision=cleanDate(prompt("请核对 arXiv Submission history，填写 "+ver+" 提交/修订日期（YYYY-MM-DD）", ""));
  if(!revision||revision<first||(ver==="v1"&&revision!==first)||first>d.date||revision>d.date)throw Error("论文日期不一致或未核实，取消收录。");
  const authors=analysis.match(/^\s*(?:\*\*)?作者[:：](?:\*\*)?\s*([^\n]+)/m);
  const inst=analysis.match(/^\s*(?:\*\*)?机构[:：](?:\*\*)?\s*([^\n]+)/m);
  const summary=analysis.match(/^\s*(?:\*\*)?一句话总结[:：](?:\*\*)?\s*([^\n]+)/m);
  const tags=analysis.match(/^\s*(?:\*\*)?标签[:：](?:\*\*)?\s*([^\n]+)/m);
  return {action:"add",arxiv_id:id,title:item.title,authors:meta.authors||authors?.[1]||"",institutions:meta.institutions||inst?.[1]||"",priority:item.priority||"",category:meta.category||tags?.[1]||"",benchmarks:Array.isArray(meta.benchmarks)?meta.benchmarks.join("; "):meta.benchmarks||"",first_published:first,latest_version:ver,code_url:meta.code_url||"",code_status:meta.code_status||"",report_date:d.date,summary:meta.summary||summary?.[1]||"",report_url:location.origin+location.pathname+"#daily="+d.date,analysis,version:ver,version_date:revision};
}
async function collect(d,item){
  if(!online||busy)return;
  busy=true;decorateReport(d);
  try{
    const p=collectPayload(d,item),{analysis,version,version_date,...add}=p;
    if(!papers.some(x=>x.id===p.arxiv_id))await requestAPI(add);
    await requestAPI({action:"add_version",arxiv_id:p.arxiv_id,version,version_date,report_date:d.date,change_summary:item.kind||"日报收录",full_analysis_markdown:analysis,source_urls:"https://arxiv.org/abs/"+p.arxiv_id+version});
    if(!await syncLibrary())throw Error("实时数据库回读失败");
    const saved=papers.find(x=>x.id===p.arxiv_id);
    if(!saved||saved.first_published!==p.first_published||!(saved.versions||[]).some(v=>v.version===version&&v.date===version_date&&v.analysis_markdown.trim()===analysis.trim()))throw Error("收录回读不一致，请检查日期和版本记录");
  }catch(e){alert("收录未完整确认："+e.message);await syncLibrary()}finally{busy=false;decorateReport(d)}
}
async function removePaper(id){if(!online||busy||!confirm("从精选库移除此论文？历史日报和版本记录将保留。"))return;busy=true;try{await requestAPI({action:"remove",arxiv_id:id});await syncLibrary()}catch(e){alert("移除请求未获确认："+e.message);await syncLibrary()}finally{busy=false;renderPapers()}}
function decorateReport(d){const node=$("#day-detail");if(!node)return;let panel=node.querySelector(".collect-panel");if(!panel){panel=document.createElement("section");panel.className="collect-panel";const anchor=node.querySelector(".report-header");if(!anchor)return;anchor.after(panel)}panel.replaceChildren();const heading=document.createElement("h4");heading.textContent="本期论文 · 手动收录";panel.append(heading);for(const item of (d.items||[])){if(!/^\d{4}\.\d{4,5}$/.test(String(item.id)))continue;const row=document.createElement("div");row.className="collect-row";const link=document.createElement("a");link.href="https://arxiv.org/abs/"+item.id;link.target="_blank";link.rel="noopener";link.textContent=item.title;const button=document.createElement("button");const existing=papers.find(p=>p.id===arxivId(item.id,item.url));const ver=versionFor(item,extractAnalysis(d,item));const has=existing&&(existing.versions||[]).some(v=>v.version===ver);button.textContent=has?"已收录":existing?"补录版本":"加入数据库";button.disabled=!online||has||busy;button.addEventListener("click",()=>collect(d,item));row.append(link,button);panel.append(row)}if(!online){const note=document.createElement("p");note.className="secondary";note.textContent="实时连接不可用，暂不能修改数据库。";panel.append(note)}}

async function getJSON(path){const res=await fetch(path,{cache:"no-store"});if(!res.ok)throw Error("HTTP "+res.status+" "+path);return res.json()}
function navigate(id){for(const view of ["papers","daily","scope"])$("#view-"+view).hidden=id!==view;document.querySelectorAll(".nav").forEach(b=>b.classList.toggle("active",b.dataset.target===id));const labels={papers:["Robot Harness Research","面向真实机器人执行的跨轮自我改进研究档案，重点关注可执行 Harness 修订和独立验收。"],daily:["Daily Research Archive","按日期存储完整记录入口；新版本不会覆盖历史日报。"],scope:["Research Scope","收录范围、证据边界与去重版本策略。"]};$("#hero-title").textContent=labels[id][0];$("#hero-desc").textContent=labels[id][1];$("#crumb").textContent=id[0].toUpperCase()+id.slice(1);location.hash=id}
function paperCard(p){const tags=[p.category].concat(p.benchmarks||[]);const versions=(p.versions||[]).map(v=>"<p><b>"+esc(v.version)+" · "+esc(v.date||"日期未核实")+"</b> — "+esc(v.change)+"</p>"+(v.analysis_markdown?'<div class="report-body">'+reportMD(v.analysis_markdown)+'</div>':"")).join("");return '<article class="paper"><div class="topline"><span class="tag '+esc(p.priority)+'">'+esc(p.priority)+' · '+({A:"高相关",B:"相关机制",C:"参考机制"}[p.priority]||"研究")+'</span><span class="secondary">'+esc(p.first_published||"发表日期未核实")+' · arXiv:'+esc(p.id)+'</span></div><h3><a href="'+esc(p.url)+'" target="_blank" rel="noopener">'+esc(p.title)+'</a></h3><p>'+esc(p.summary)+'</p><div class="chips">'+tags.map(t=>'<span class="chip">'+esc(t)+'</span>').join("")+'</div><p class="secondary">开源：'+esc(p.code_status)+'</p><div class="bottomline"><span class="secondary">'+(p.versions||[]).length+' 个已记录版本</span><div><button class="toggle" data-version="'+esc(p.id)+'">版本记录 ▾</button><a href="'+esc(p.url)+'" target="_blank" rel="noopener">论文原文 ↗</a> <button class="toggle remove-paper" data-remove="'+esc(p.id)+'" '+(online?'':'disabled')+'>移除</button></div></div><div class="versions" id="v-'+esc(p.id)+'" hidden>'+versions+'</div></article>'}
function renderPapers(){const q=$("#query").value.toLowerCase().trim(),priority=$("#priority").value,sort=$("#sort").value;let list=papers.filter(p=>(!priority||priority===p.priority)&&[p.id,p.title,p.category,p.summary,(p.benchmarks||[]).join(" ")].join(" ").toLowerCase().includes(q));list.sort((a,b)=>comparePapers(a,b,sort));$("#paper-list").innerHTML=list.length?list.map(paperCard).join(""):'<div class="scope">没有符合筛选条件的论文。</div>';document.querySelectorAll("[data-version]").forEach(b=>b.addEventListener("click",()=>{$("#v-"+CSS.escape(b.dataset.version)).hidden=!$("#v-"+CSS.escape(b.dataset.version)).hidden}));document.querySelectorAll("[data-remove]").forEach(b=>b.addEventListener("click",()=>removePaper(b.dataset.remove)))}
function inlineMD(s){return esc(s).replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g,'<a href="$2" target="_blank" rel="noopener noreferrer">$1</a>').replace(/\*\*([^*\n]+)\*\*/g,"<strong>$1</strong>").replace(/\x60([^\x60\n]+)\x60/g,"<code>$1</code>")}
function reportMD(source){const lines=String(source||"").split(/\r?\n/);const out=[];let i=0;const cells=s=>s.trim().replace(/^\|/,"").replace(/\|$/,"").split("|").map(x=>x.trim());const isTable=(a,b)=>a&&a.trim().startsWith("|")&&b&&/^\s*\|?[\s:|-]+\|?\s*$/.test(b)&&b.includes("-");while(i<lines.length){const l=lines[i];if(!l.trim()){i++;continue}if(isTable(l,lines[i+1])){const h=cells(l);i+=2;let rows=[];while(i<lines.length&&lines[i].trim().startsWith("|"))rows.push(cells(lines[i++]));out.push('<div class="table-scroll"><table><thead><tr>'+h.map(c=>"<th>"+inlineMD(c)+"</th>").join("")+"</tr></thead><tbody>"+rows.map(r=>"<tr>"+r.map(c=>"<td>"+inlineMD(c)+"</td>").join("")+"</tr>").join("")+"</tbody></table></div>");continue}if(/^#{1,6} /.test(l)){const n=Math.min(6,l.match(/^#+/)[0].length+1);out.push("<h"+n+">"+inlineMD(l.replace(/^#+ /,""))+"</h"+n+">");i++;continue}if(/^\s*---+\s*$/.test(l)){out.push("<hr>");i++;continue}if(/^\s*[-*] /.test(l)){const items=[];while(i<lines.length&&/^\s*[-*] /.test(lines[i]))items.push("<li>"+inlineMD(lines[i++].replace(/^\s*[-*] /,""))+"</li>");out.push("<ul>"+items.join("")+"</ul>");continue}if(/^\s*\d+\. /.test(l)){const items=[];while(i<lines.length&&/^\s*\d+\. /.test(lines[i]))items.push("<li>"+inlineMD(lines[i++].replace(/^\s*\d+\. /,""))+"</li>");out.push("<ol>"+items.join("")+"</ol>");continue}if(l.trim()==="\\["){const m=[];i++;while(i<lines.length&&lines[i].trim()!=="\\]")m.push(lines[i++]);i++;out.push('<pre class="formula">'+esc(m.join("\n"))+"</pre>");continue}let p=[l];i++;while(i<lines.length&&lines[i].trim()&&!/^#{1,6} |^\s*[-*] |^\s*\d+\. |^\s*---+\s*$/.test(lines[i])&&!isTable(lines[i],lines[i+1])&&lines[i].trim()!=="\\[")p.push(lines[i++]);out.push("<p>"+p.map(inlineMD).join("<br>")+"</p>")}return out.join("\n")}
function renderDays(){$("#day-list").innerHTML=days.map(d=>'<article class="day"><div><strong>'+esc(d.date)+'</strong> <span class="archive-label '+(d.archive_status==="summary"||d.archive_status==="partial"?"partial":"")+'">'+(d.archive_status==="summary"?"仅摘要 · 原文待恢复":d.archive_status==="partial"?"部分正文 · 原文待恢复":"查看正文")+'</span><p>'+esc(d.summary)+'</p></div><button data-date="'+esc(d.date)+'">查看日报</button></article>').join("");document.querySelectorAll("[data-date]").forEach(b=>b.addEventListener("click",()=>showDay(b.dataset.date)))}
async function showDay(date){const box=$("#day-detail");box.hidden=false;box.textContent="正在加载…";try{const d=await getJSON("daily/"+date+".json");currentReport=d;const source=d.body_markdown||d.markdown||d.body||"";const notes=Array.isArray(d.notes)?d.notes:[];box.innerHTML='<div class="report-header"><span>'+esc(date)+' · HISTORICAL REPORT</span><a href="./daily/'+esc(date)+'.json" target="_blank" rel="noopener">原始归档 JSON ↗</a></div>'+(source?'<div class="report-body">'+reportMD(source)+'</div>':'<div class="archive-warning">目前仅保留历史摘要，完整原文尚未恢复。此处不补写未经核实的研究结论。</div><h3>'+esc(date)+' · Robot Harness / Embodied RSI 日报</h3><p>'+esc(d.conclusion)+'</p>')+((d.items||[]).length?'<section class="report-links"><h4>本期论文链接</h4><ul>'+d.items.map(x=>'<li><a href="'+esc(x.url)+'" target="_blank" rel="noopener">'+esc(x.title)+'</a> · '+esc(x.priority)+' · '+esc(x.kind)+'</li>').join("")+'</ul></section>':"")+(notes.length?'<section class="archive-notes"><h4>归档说明</h4><ul>'+notes.map(x=>"<li>"+esc(x)+"</li>").join("")+"</ul></section>":"");decorateReport(d);history.replaceState(null,"","#daily="+date);box.scrollIntoView({behavior:"smooth",block:"start"})}catch(err){box.textContent="归档读取失败："+err.message}}
async function init(){try{const pair=await Promise.all([getJSON("data/papers.json"),getJSON("data/daily-index.json")]);papers=pair[0].map(normalizePaper);days=pair[1];$("#n-papers").textContent=papers.length;$("#n-a").textContent=papers.filter(p=>p.priority==="A").length;$("#n-days").textContent=days.length;$("#n-date").textContent=days[0]?.date.slice(5)||"—";renderPapers();renderDays();const hash=location.hash.slice(1);navigate(hash.startsWith("daily")?"daily":hash==="scope"?"scope":"papers");if(/^daily=\d{4}-\d{2}-\d{2}$/.test(hash))showDay(hash.slice(6));await syncLibrary()}catch(err){$("#paper-list").textContent="数据读取失败："+err.message}}
document.querySelectorAll(".nav").forEach(b=>b.addEventListener("click",()=>navigate(b.dataset.target)));
$("#sync-now")?.addEventListener("click",()=>syncLibrary());
["query","priority","sort"].forEach(id=>$("#"+id).addEventListener("input",renderPapers));init();