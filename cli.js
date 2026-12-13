#!/usr/bin/env node
'use strict';
const fs = require('node:fs/promises');
const path = require('node:path');
const engine = require('./engine.js');
const inputs = require('./inputs.js');
const usage = 'node cli.js [folder or ZIP] [--json | --markdown | --patch] [--fail-on error|review|never]';
async function folder(root) {
  const entries=[];
  async function walk(dir,prefix) {
    for (const item of await fs.readdir(dir,{withFileTypes:true})) {
      if (item.isSymbolicLink()) continue;
      const rel=prefix+item.name, full=path.join(dir,item.name);
      if (item.isDirectory()) {
        if (!engine.skip(rel)) await walk(full,rel+'/');
      } else if (item.isFile()) {
        const {size}=await fs.stat(full);
        entries.push({path:rel,size,load:()=>fs.readFile(full)});
        if (entries.length>20000) throw Error('Choose a smaller folder (20,000 files maximum).');
      }
    }
  }
  await walk(root,'');
  return entries;
}
async function run(args) {
  if (args.includes('--help')) return console.log(usage);
  let file,format,fail='error';
  while (args.length) {
    const arg=args.shift();
    if (arg==='--fail-on') fail=args.shift();
    else if (!format && ['--json','--markdown','--patch'].includes(arg)) format=arg;
    else if (!file && !arg.startsWith('-')) file=arg;
    else throw Error(usage);
  }
  if (!['error','review','never'].includes(fail)) throw Error(usage);
  const root=path.resolve(file||'.'), info=await fs.lstat(root);
  let entries;
  if (info.isDirectory()) entries=await folder(root);
  else if (info.isFile() && info.size<=inputs.maxZip) entries=inputs.zip(await fs.readFile(root));
  else throw Error('Choose a folder or a ZIP up to 64 MiB.');
  const result=await inputs.scan(entries);
  if (format==='--json') console.log(JSON.stringify({...result,patch:undefined},null,2));
  else if (format==='--patch') process.stdout.write(result.patch);
  else if (format==='--markdown') process.stdout.write(engine.markdown(result));
  else {
    console.log('RepoTune | '+result.files+' files | '+engine.size(result.total)+' | '+result.checked+' text files parsed | '+engine.size(result.duplicateBytes)+' in duplicate copies');
    for (const i of result.issues) {
      console.log('\n'+i.level.toUpperCase()+'  '+i.path+(i.line?':'+i.line:'')+'  ['+i.rule+'] '+i.title);
      console.log('  '+i.evidence.replace(/[\x00-\x1f\x7f]/g,' ')+'\n  '+i.fix.replace(/[\x00-\x1f\x7f]/g,' '));
    }
    for (const s of result.skipped) console.log('Skipped '+s.path+' ('+s.reason+')');
    console.log('\n'+result.issues.length+' findings · '+result.skipped.length+' skipped · '+result.overflow+' over limit');
  }
  if (result.overflow || result.skipped.some(s=>!s.reason.startsWith('May use'))) process.exitCode=2;
  else if (fail!=='never' && result.issues.some(i=>fail==='review'||i.level==='error')) process.exitCode=1;
}
run(process.argv.slice(2)).catch(err=>{console.error(err.message); process.exitCode=2;});
