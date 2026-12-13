'use strict';
const byId=id=>document.getElementById(id);
const element=(tag,content,cls)=>{
  const el=document.createElement(tag);
  if(content!=null) el.textContent=content;
  if(cls) el.className=cls;
  return el;
};
for(let i=0;i<46;i++){
  const bar=document.createElementNS('http://www.w3.org/2000/svg','path');
  const height=4+Math.pow(Math.sin(i*.22),2)*(32+29*Math.cos(i*.38))+i*.62;
  bar.setAttribute('d','M'+(i*8+3)+' '+(80-height*.85)+'v'+(height*1.7));
  bar.setAttribute('stroke','#bcf58a');
  bar.setAttribute('stroke-width',4);
  bar.setAttribute('stroke-linecap','round');
  bar.setAttribute('opacity',Math.min(.85,i/32));
  byId('wave').append(bar);
}
let current,filter='all',limit=30,sourceUrl,busy=false;
const tabs=[...document.querySelectorAll('[data-filter]')];
function display(){
  const q=byId('query').value.trim().toLowerCase();
  const matches=current.issues.filter(i=>(filter==='all'||i.level===filter)&&
    [i.path,i.title,i.rule,i.evidence,i.fix].join(' ').toLowerCase().includes(q));
  for (const tab of tabs) {
    const key=tab.dataset.filter;
    tab.setAttribute('aria-pressed',String(key===filter));
    tab.textContent=({all:'All',error:'Errors',review:'Review'})[key]+' '+current.issues.filter(i=>key==='all'||i.level===key).length;
  }
  const cards=byId('cards');
  cards.replaceChildren();
  if(!matches.length) cards.append(element('article',current.issues.length?'No matches. Try a different filter.':'No findings in the checks completed. See coverage and limits below.'));
  for(const item of matches.slice(0,limit)){
    const card=element('article'), meta=element('div',null,'meta');
    const location=item.path+(item.line?' · L'+item.line:'');
    const path=element(sourceUrl?'a':'span',location);
    if(sourceUrl) {
      path.href=sourceUrl+item.path.split('/').map(encodeURIComponent).join('/')+(item.line?'#L'+item.line:'');
      path.target='_blank'; path.rel='noreferrer';
    }
    meta.append(element('span',item.level.toUpperCase(),'badge '+item.level),path);
    const fix=element('div',null,'fix');
    fix.append(element('b','Try this'),item.fix);
    card.append(meta,element('h3',item.title),element('p',item.evidence),fix);
    cards.append(card);
  }
  byId('more').hidden=matches.length<=limit;
}
function show(data,title,kind,url){
  current=data; sourceUrl=url; filter='all'; limit=30;
  byId('query').value='';
  byId('name').textContent=title;
  byId('kind').textContent=kind;
  const stats=byId('stats');stats.replaceChildren();
  for(const [number,label] of [[data.files,'Files inventoried'],[data.checked,'Text files parsed'],
    [RepoTune.size(data.total),'Total size'],[RepoTune.size(data.duplicateBytes),'Duplicate copies']]){
    const stat=element('div',null,'stat');
    stat.append(element('strong',number),label); stats.append(stat);
  }
  const gaps=byId('gaps');
  gaps.hidden=!(data.skipped.length||data.overflow||data.excluded);
  gaps.querySelector('summary').textContent=data.skipped.length+' skipped reads · '+data.excluded+' excluded files · '+data.overflow+' findings over limit';
  const ul=gaps.querySelector('ul');ul.replaceChildren();
  if(data.excluded) ul.append(element('li','Dependencies, caches, Git metadata and .env files are excluded.'));
  for(const s of data.skipped.slice(0,50)) ul.append(element('li',s.path+' — '+s.reason));
  if(data.skipped.length>50) ul.append(element('li','Save the report for the full list.'));
  byId('patch').hidden=!data.patch;
  byId('report').hidden=false;
  display();
}
const progress=(n,total)=>{byId('status').textContent='Checking files… '+n+' / '+total;};
async function run(action){
  if(busy) return;
  busy=true;
  const buttons=document.querySelectorAll('.hero button');
  buttons.forEach(b=>b.disabled=true);
  byId('status').textContent='Reading file list…';
  byId('report').hidden=true;
  try {
    await action();
    byId('status').textContent='';
    byId('report').scrollIntoView({block:'start'});
  } catch(e) {
    byId('status').textContent='Scan stopped. '+e.message+' You can also try a smaller folder or ZIP.';
  } finally {busy=false;buttons.forEach(b=>b.disabled=false);}
}
async function demo(){
  const files={
    'config.json':'{\n  "port": 3000,\n}',
    'index.html':'<head>\n<script src="app.js"></scr'+'ipt>\n</head>\n<body>\n<img src="Logo.png">\n</body>\n',
    'app.js':'import init from "./setup.js";',
    'logo.png':new Uint8Array(24576).fill(17),
    'old/logo.png':new Uint8Array(24576).fill(17)
  };
  const entries=Object.entries(files).map(([path,value])=>{
    const bytes=typeof value==='string'?new TextEncoder().encode(value):value;
    return {path,size:bytes.length,load:()=>bytes};
  });
  show(await Inputs.scan(entries),'tiny-store','SAMPLE REPORT · DEMO FILES');
}
byId('scan').onsubmit=e=>{
  e.preventDefault();
  run(async()=>{
    const {id,sha,result}=await Inputs.github(byId('url').value,progress);
    show(result,id,'PUBLIC GITHUB · '+sha.slice(0,7),'https://github.com/'+id+'/blob/'+sha+'/');
  });
};
byId('zip').onclick=()=>byId('archive').click();
byId('archive').onchange=e=>{
  const file=e.target.files[0]; e.target.value='';
  if(file) run(async()=>{
    if(file.size>Inputs.maxZip) throw Error('ZIPs must be at most 64 MiB.');
    const entries=Inputs.zip(new Uint8Array(await file.arrayBuffer()));
    show(await Inputs.scan(entries,false,progress),file.name,'LOCAL ZIP');
  });
};
byId('folder').onclick=()=>byId('directory').click();
byId('directory').onchange=e=>{
  const files=Array.from(e.target.files);e.target.value='';
  if(files.length) run(async()=>{
    const entries=Inputs.stripRoot(files.map(f=>({path:f.webkitRelativePath||f.name,size:f.size,load:async()=>new Uint8Array(await f.arrayBuffer())})));
    show(await Inputs.scan(entries,false,progress),files[0].webkitRelativePath.split('/')[0]||'Folder','LOCAL FOLDER');
  });
};
byId('demo').onclick=()=>run(demo);
tabs.forEach(t=>t.onclick=()=>{filter=t.dataset.filter;limit=30;display();});
byId('query').oninput=()=>{limit=30;display();};
byId('more').onclick=()=>{limit+=30;display();};
function download(name,data){
  const link=element('a');
  link.href=URL.createObjectURL(new Blob([data],{type:'text/markdown;charset=utf-8'}));
  link.download=name;link.click();
  setTimeout(()=>URL.revokeObjectURL(link.href),30000);
}
byId('save').onclick=()=>download('repotune-report.md',RepoTune.markdown(current));
byId('patch').onclick=()=>download('repotune.patch',current.patch);
demo();
