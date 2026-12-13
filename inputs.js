'use strict';
const Inputs = (() => {
  const engine = typeof module !== 'undefined' ? require('./engine.js') : RepoTune;
  const maxZip = 64 * 1024 * 1024;
  async function bounded(stream, limit) {
    if (!stream) throw Error('Empty response');
    const reader = stream.getReader(), chunks = [];
    let n=0;
    for (;;) {
      const {done,value}=await reader.read();
      if (done) break;
      n+=value.length;
      if (n>limit) { await reader.cancel(); throw Error('Read limit exceeded'); }
      chunks.push(value);
    }
    const result = new Uint8Array(n);
    let at=0;
    for (const chunk of chunks) {result.set(chunk,at);at+=chunk.length;}
    return result;
  }
  async function scan(entries,remote=false,progress=()=>{}) {
    const plan = engine.plan(entries,remote), queue = plan.files.filter(f=>f.read);
    let done=0;
    const total=queue.length;
    async function worker() {
      while (queue.length) {
        const f=queue.pop();
        try {
          const content=await f.load();
          if (content.length!==f.size) throw Error('Size changed');
          f.bytes=content;
        } catch { f.omit='Could not read or verify file'; }
        progress(++done,total);
      }
    }
    await Promise.all(Array.from({length:4},worker));
    return engine.analyze(plan);
  }
  function stripRoot(entries) {
    const root=entries[0]?.path.split('/')[0]+'/';
    if (entries.length && entries.every(e=>e.path.startsWith(root)))
      for (const f of entries) f.path=f.path.slice(root.length);
    return entries;
  }
  const table = Uint32Array.from({length:256},(_,c)=>{
    for (let k=0;k<8;k++) c=(c&1)?0xedb88320^(c>>>1):c>>>1;
    return c;
  });
  function checksum(bytes) {
    let c=0xffffffff;
    for (const b of bytes) c=table[(c^b)&255]^(c>>>8);
    return (c^0xffffffff)>>>0;
  }
  function zip(bytes) {
    const view=new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength);
    const u16=i=>view.getUint16(i,true), u32=i=>view.getUint32(i,true);
    const fail=()=>{throw Error('Choose a standard, single-volume UTF-8 ZIP under 64 MiB.');};
    if (bytes.length>maxZip) fail();
    let end=bytes.length-22;
    while (end>=Math.max(0,bytes.length-65557) && (u32(end)!==0x06054b50 || end+22+u16(end+20)!==bytes.length)) end--;
    if (end<Math.max(0,bytes.length-65557) || u32(end+4) || u16(end+8)!==u16(end+10)) fail();
    let p=u32(end+16);
    const count=u16(end+10), entries=[];
    if (count>20000 || p+u32(end+12)!==end) fail();
    for(let i=0;i<count;i++) {
      if (p+46>end || u32(p)!==0x02014b50) fail();
      const flags=u16(p+8), method=u16(p+10), crc=u32(p+16), len=u32(p+20), size=u32(p+24);
      const n=u16(p+28), off=u32(p+42), mode=u16(p+40)&0xf000;
      const path=new TextDecoder('utf-8',{fatal:true}).decode(bytes.subarray(p+46,p+46+n));
      p+=46+n+u16(p+30)+u16(p+32);
      if (p>end || off+30>end || flags&1 || ![0,8].includes(method) || size===0xffffffff) fail();
      if (path.endsWith('/') || mode===0xa000) continue;
      if (!engine.valid(path) || u32(off)!==0x04034b50) fail();
      const start=off+30+u16(off+26)+u16(off+28);
      if (start+len>u32(end+16)) fail();
      entries.push({path,size,load:async()=>{
        const data=bytes.subarray(start,start+len);
        const result=method===0 ? data : await bounded(new Blob([data]).stream()
          .pipeThrough(new DecompressionStream('deflate-raw')),size);
        if (result.length!==size || checksum(result)!==crc) fail();
        return result;
      }});
    }
    if (p!==end) fail();
    return stripRoot(entries);
  }
  function repoId(value) {
    const match=/^(?:https:\/\/github\.com\/)?([a-z0-9][a-z0-9-]{0,38})\/([a-z0-9_.-]{1,100})\/?$/i.exec(value.trim());
    if (!match || /^\.+$/.test(match[2])) throw Error('Enter a public GitHub URL or owner/repository.');
    return match[1]+'/'+match[2];
  }
  async function github(value,progress) {
    const id=repoId(value);
    const request=async(url,limit)=>{
      const res=await fetch(url,{credentials:'omit',referrerPolicy:'no-referrer',signal:AbortSignal.timeout(15000)});
      if (!res.ok) throw Error('GitHub returned '+res.status+'. Check the public repo name or use a ZIP.');
      return bounded(res.body,limit);
    };
    const json=async path=>JSON.parse(new TextDecoder().decode(await request('https://api.github.com/repos/'+id+path,10*1024*1024)));
    const {sha}=await json('/commits/HEAD?per_page=1');
    if (!/^[\da-f]{40}$/i.test(sha)) throw Error('No default commit. Use a ZIP.');
    const tree=await json('/git/trees/'+sha+'?recursive=1');
    if (tree.truncated) throw Error('GitHub returned a partial tree. Choose a smaller local folder.');
    const entries=tree.tree.filter(e=>e.type==='blob' && e.mode!=='120000').map(({path,size})=>({
      path,size,load:()=>request('https://raw.githubusercontent.com/'+id+'/'+sha+'/'+path.split('/').map(encodeURIComponent).join('/'),size)
    }));
    return {id,sha,result:await scan(entries,true,progress)};
  }
  return {scan,zip,maxZip,stripRoot,github,repoId};
})();
if (typeof module !== 'undefined') module.exports = Inputs;
