'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {spawnSync}=require('node:child_process');
const fs=require('node:fs');
const path=require('node:path');
const os=require('node:os');
const engine=require('../engine.js');
const inputs=require('../inputs.js');

function scan(files) {
  return inputs.scan(Object.entries(files).map(([path,value])=>{
    const bytes=Buffer.from(value);
    return {path,size:bytes.length,load:()=>bytes};
  }));
}

test('invalid JSON gets a fix without echoing the content',async()=>{
  const r=await scan({'sample.json':'{\n "private": "example",\n}'});
  assert.equal(r.issues[0].level,'error');
  assert.match(r.issues[0].fix,/comma/);
  assert.doesNotMatch(engine.markdown(r),/private/);
});

test('common JSONC configs are listed separately',async()=>{
  const r=await scan({'tsconfig.build.json':'{//comment\n}', 'package.json':'{"scripts":{"test":{"trim":false}}}'});
  assert.deepEqual(r.issues,[]);
  assert.equal(r.skipped.length,1);
});

test('script order, layout and line numbers',async()=>{
  const r=await scan({'index.html':'<head>\n<script src="a.js"></script>\n<script defer src="a.js"></script>\n<script type="module" src="a.js"></script></head>\n<img src="./b.png">','a.js':'','b.png':''});
  assert.deepEqual(r.issues.map(i=>[i.rule,i.line]),[['blocking-script',2],['dimensions',5]]);
});

test('Markdown ignores fences, code, query strings, anchors and URLs',async()=>{
  const r=await scan({'README.md':'~~~txt\n[x](absent.md)\n~~~\n' + String.fromCharCode(96)+'[x](absent.md)'+String.fromCharCode(96)+'\n[x](docs/a%20b.md?x#intro)\n[x](https://example.com)\n[x](#top)\n[x](missing.pdf)','docs/a b.md':''});
  assert.deepEqual(r.issues.map(i=>i.line),[8]);
});

test('detects relative CSS references and preserves URL suffix in suggestions',async()=>{
  const r=await scan({'css/main.css':'/* url(no.png) */\na{background:url("../Img/a.png?v=2#x")}','img/a.png':''});
  assert.equal(r.issues.length,1);
  assert.match(r.issues[0].fix,/\.\.\/img\/a.png\?v=2#x/);
  assert.equal(r.patch,'');
});

test('does not guess between two case matches',async()=>{
  const r=await scan({'a.md':'[ref](c.md)\n','C.md':'','C.MD':''});
  assert.equal(r.issues[0].rule,'missing-link');
  assert.equal(r.patch,'');
});

test('ignores common TS emitted files and package imports',async()=>{
  const r=await scan({'app.ts':'import util from "./util.js";\nimport "chalk";\nexport * from "./missing.js";','util.ts':''});
  assert.deepEqual(r.issues.map(i=>i.line),[3]);
});

test('compares bytes, counts only extra copies, ignores dependencies',async()=>{
  const a=Buffer.alloc(4096,1);
  const r=await scan({'a.png':a,'b.png':a,'c.webp':a,'other.png':Buffer.alloc(4096,2),'node_modules/z.json':'?'});
  assert.equal(r.duplicateBytes,8192);
  assert.equal(r.excluded,1);
  assert.deepEqual(r.issues.map(i=>i.rule),['duplicate','duplicate']);
});

test('budget warnings use metadata without reading single images',async()=>{
  const r=await inputs.scan([{path:'photo.jpg',size:300000},{path:'movie.mp4',size:1234567}]);
  assert.equal(r.skipped.length,0);
  assert.deepEqual(r.issues.map(i=>i.rule),['file-budget','image-budget']);
});

test('read limits and failed reads are visible',async()=>{
  const r=await inputs.scan([{path:'data.json',size:3000000},{path:'bad.json',size:1,load:()=>Buffer.alloc(0)}]);
  assert.equal(r.skipped.length,2);
  assert.equal(r.checked,0);
});

test('rejects invalid archives, paths and empty file lists',()=>{
  assert.throws(()=>inputs.zip(Buffer.from('invalid')));
  assert.throws(()=>engine.plan([{path:'../bad',size:1}]));
  assert.throws(()=>engine.plan([]));
  assert.throws(()=>engine.plan([{path:'a',size:1},{path:'a',size:1}]));
});

test('GitHub import stays on the resolved commit',async t=>{
  const sha='1'.repeat(40);
  const calls=[];
  t.mock.method(global,'fetch',async (url,options)=>{
    calls.push(url);assert.equal(options.credentials,'omit');
    return [Response.json({sha}),Response.json({tree:[{type:'blob',path:'x y.json',size:2}]}),new Response('{}')][calls.length-1];
  });
  const result=await inputs.github('https://github.com/example/project/');
  assert.equal(result.result.checked,1);
  assert.equal(calls[2],'https://raw.githubusercontent.com/example/project/'+sha+'/x%20y.json');
  assert.throws(()=>inputs.repoId('https://example.com/a/b'));
});

test('CLI reports problems, never loads project code and produces a working case patch',t=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'tune-'));
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
  const cli=(...args)=>spawnSync(process.execPath,[path.resolve(__dirname,'../cli.js'),dir,...args],{encoding:'utf8'});
  const write=(p,s)=>fs.writeFileSync(path.join(dir,p),s);
  write('app.js','// first\nimport "./Mod.js";\n// last\n');
  write('mod.js','throw Error("do not run");');
  assert.equal(cli().status,0);
  assert.equal(cli('--fail-on','review').status,1);
  const patch=cli('--patch').stdout;
  assert.match(patch,/\+import "\.\/mod.js"/);
  assert.match(fs.readFileSync(path.join(dir,'app.js'),'utf8'),/Mod.js/);
  const result=spawnSync('git',['apply','-'],{cwd:dir,input:patch,encoding:'utf8'});
  assert.equal(result.status,0,result.stderr);
  assert.deepEqual(JSON.parse(cli('--json').stdout).issues,[]);
  write('a.json','{bad}');
  assert.equal(cli().status,1);
  assert.equal(cli('--fail-on','never').status,0);
  assert.equal(cli('--oops').status,2);
});
