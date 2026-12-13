'use strict';
// The same read-only analyzer runs in a browser and in Node.
const RepoTune = (() => {
  const KiB = 1024, imageBudget = 256 * KiB, fileBudget = 1024 * KiB;
  const ignored = /(^|\/)(?:\.git|node_modules|\.venv|venv|__pycache__|\.cache|coverage|\.next|\.pytest_cache|vendor)(?:\/|$)|(^|\/)\.env(?:\.|$)/;
  const readable = /\.(?:html?|css|md|markdown|json|[cm]?[jt]sx?)$/i;
  const media = /\.(?:png|jpe?g|webp|gif|avif|svg|woff2?|ttf|mp[34]|mov|webm|pdf|wav|zip|ico)$/i;
  const size = n => n >= KiB * KiB ? (n / KiB / KiB).toFixed(2) + ' MiB' :
    n >= KiB ? (n / KiB).toFixed(1) + ' KiB' : n + ' B';
  const skip = path => ignored.test(path);
  const valid = path => path.length <= 2048 && !/[\\\x00-\x1f\x7f]/.test(path)
    && !path.split('/').some(s => !s || s === '.' || s === '..');
  function plan(entries, remote = false) {
    if (entries.length > 20000) throw Error('Over 20,000 entries. Choose a smaller project folder.');
    const paths = new Set(), sizes = new Set(), repeats = new Set();
    let excluded = 0, budget = (remote ? 8 : 48) * 1024 * KiB, requests = remote ? 80 : 20000;
    const files = entries.filter(f => {
      if (!valid(f.path) || !Number.isSafeInteger(f.size) || f.size < 0 || paths.has(f.path))
        throw Error('Invalid or ambiguous file list. Check the names and sizes.');
      paths.add(f.path);
      if (skip(f.path)) { excluded++; return false; }
      if (media.test(f.path) && f.size >= KiB) {
        if (sizes.has(f.size)) repeats.add(f.size);
        sizes.add(f.size);
      }
      return true;
    });
    if (!files.length) throw Error('No reviewable files. Choose a folder with project files.');
    for (const f of files.sort((a,b) => a.size - b.size)) {
      f.text = readable.test(f.path);
      f.compare = media.test(f.path) && f.size >= KiB && repeats.has(f.size);
      if (!f.text && !f.compare) continue;
      if (f.size > (f.text ? 2 : 8) * KiB * 1024 || f.size > budget || !requests) {
        f.omit = 'Read limit reached';
      } else {
        f.read = true; budget -= f.size; requests--;
      }
    }
    return {files, excluded};
  }

  function target(path, ref) {
    const raw = ref.split(/[?#]/)[0];
    if (!raw || raw.length>2048 || /^(?:[a-z][\w+.-]*:|\/|\\)|[{}$<>\\]/i.test(raw)) return;
    let local;
    try { local = decodeURIComponent(raw); } catch { return; }
    const parts = path.split('/').slice(0,-1);
    for (const part of local.split('/')) {
      if (!part || part === '.') continue;
      if (part === '..') { if (!parts.length) return; parts.pop(); }
      else parts.push(part);
    }
    return parts.join('/');
  }

  function analyze({files,excluded = 0}) {
    const edits = [], issues = [], skipped = [], names = new Set(), folded = new Map(), dup = new Map();
    files.sort((a,b)=>a.path.localeCompare(b.path));
    let total = 0, duplicateBytes = 0, checked = 0, overflow = 0;
    for (const f of files) {
      total += f.size;
      const parts = f.path.split('/');
      while (parts.length) {
        const name = parts.join('/'), key = name.toLowerCase();
        if (names.has(name)) break;
        names.add(name);
        folded.set(key, folded.has(key) ? null : name);
        parts.pop();
      }
    }
    const report = (level,rule,path,line,title,evidence,fix) => {
      const clip = s => s.length>600 ? s.slice(0,597)+'...' : s;
      if (issues.length < 2000) issues.push({level,rule,path,line,title,evidence:clip(evidence),fix:clip(fix)});
      else overflow++;
    };
    for (const f of files) {
      const {path,bytes} = f;
      if (f.omit) skipped.push({path,reason:f.omit});
      if (f.compare && bytes) {
        // Use a fingerprint for grouping only. Equality always requires a full comparison.
        let hash=0;
        for (const b of bytes) hash=(Math.imul(hash,31)+b)>>>0;
        const key=f.size+':'+hash;
        const group = dup.get(key) || [];
        const first = group.find(other => bytes.every((b,i) => other.bytes[i] === b));
        if (first) {
          duplicateBytes += f.size;
          report('review','duplicate',path,null,'Identical asset',size(f.size)+' matches '+first.path+' byte for byte.',
            'Point consumers to the same asset. Check packaging and licenses before removing this copy.');
          continue;
        }
        group.push(f); dup.set(key,group);
      }
      if (/\.(png|jpe?g|webp|gif|avif|svg)$/i.test(path) && f.size > imageBudget) {
        report('review','image-budget',path,null,'Image exceeds 256 KiB',size(f.size)+' in the working tree.',
          'Compare a resized or more compressed export at the largest displayed size. Keep the original if detail suffers or the file is a source asset.');
      } else if (f.size > fileBudget) {
        report('review','file-budget',path,null,'File exceeds 1 MiB',size(f.size)+' in the working tree.',
          'Check whether this is a generated output. Consider building it in CI or attaching it to a release. Keep required inputs.');
      }
      if (!f.text || !bytes) continue;
      let source;
      try { source = new TextDecoder('utf-8',{fatal:true}).decode(bytes); }
      catch { skipped.push({path,reason:'Expected UTF-8'}); continue; }
      checked++;
      const starts = [0];
      for (let i=0; i<source.length; i++) if (source[i]==='\n') starts.push(i+1);
      function lineAt(index) {
        let lo=0, hi=starts.length;
        while (lo+1<hi) { const mid=(lo+hi)>>1; if (starts[mid]<=index) lo=mid; else hi=mid; }
        return lo+1;
      }
      if (/\.json$/i.test(path)) {
        if (/(^|\/)(tsconfig(?:\..*)?|jsconfig|deno)\.json$|(^|\/)\.vscode\//i.test(path)) {
          checked--; skipped.push({path,reason:'May use JSON with comments'}); continue;
        }
        let data;
        try { data = JSON.parse(source); }
        catch (error) {
          const pos = /position (\d+)/.exec(error.message);
          const line = pos ? lineAt(+pos[1]) : /line (\d+)/i.exec(error.message)?.[1];
          const trailing = /,\s*[}\]]/.test(source);
          report('error','json',path,Number(line)||null,'Invalid strict JSON',
            trailing ? 'Parsing failed. There may be a trailing comma.' : 'The strict JSON parser rejected this file.',
            trailing ? 'Remove any comma immediately before a closing bracket or brace and parse again.' :
            'Check double quotes, commas and matching brackets. If this file allows comments, verify with its own parser.');
          continue;
        }
        if (/(^|\/)package\.json$/.test(path) && typeof data?.scripts?.test === 'string' && data.scripts.test.trim() === 'echo "Error: no test specified" && exit 1')
          report('review','test-stub',path,lineAt(source.indexOf('"test"')),'Placeholder test command',
            'npm test is configured to exit with code 1.','Replace the starter command with your test runner and run npm test.');
        continue;
      }
      function reference(value, offset) {
        const ref = value.trim(), resolved = target(path,ref);
        if (!resolved || names.has(resolved) || skip(resolved) || /&(?:#\d+|\w+);/.test(ref)) return;
        const actual = folded.get(resolved.toLowerCase());
        if (actual) {
          const base = path.split('/').slice(0,-1), parts = actual.split('/');
          while (base.length && parts.length && base[0]===parts[0]) {base.shift();parts.shift();}
          const corrected = (base.length===0 && (ref.startsWith('./') || /\.[cm]?[jt]sx?$/i.test(path)) ? './' : '')+'../'.repeat(base.length)+parts.map(encodeURIComponent).join('/')+ref.slice(ref.split(/[?#]/)[0].length);
          // Patch only unambiguous single-line references in simple text paths.
          const line=lineAt(offset), start=starts[line-1], end=starts[line];
          const before=source.slice(start,end);
          if (/^[A-Za-z0-9_./-]+$/.test(path) && /^[A-Za-z0-9_./-]+$/.test(ref) &&
              /^[A-Za-z0-9_./-]+$/.test(corrected) && !before.includes('\r') &&
              !bytes.slice(0,3).every((b,i)=>b===[239,187,191][i]) &&
              before.length<400 && before.endsWith('\n') &&
              (before.includes('"'+ref+'"') || before.includes("'"+ref+"'") || before.includes('('+ref+')')) &&
              before.split(ref).length===2 && edits.length<200) {
            edits.push({path,line,before,after:before.replace(ref,corrected),source,starts});
          }
          report('review','link-case',path,lineAt(offset),'Letter case differs',ref+' resolves to '+actual+' only on case-insensitive systems.',
            'Use '+corrected+' and verify the link on Linux.');
        } else if (/\.[a-z0-9]{1,12}$/i.test(resolved)) {
          report('review','missing-link',path,lineAt(offset),'Local target missing',ref+' points to '+resolved+', which was not found.',
            'Check the relative path and filename. If a build generates the file, verify the built output before changing this link.');
        }
      }
      const blank = m => ' '.repeat(m.length);
      function css(body,base) {
        for (const match of body.replace(/\/\*[\s\S]*?\*\//g,blank).matchAll(/url\(\s*(?:"([^"]+)"|'([^']+)'|([^'"\s)]+))\s*\)/gi))
          reference(match[1]||match[2]||match[3],base+match.index);
      }
      if (/\.css$/i.test(path)) { css(source,0); continue; }
      if (/\.[cm]?[jt]sx?$/i.test(path)) {
        // Only direct, relative file imports. Leave bundler aliases and extension inference alone.
        const clean = source.replace(/\/\*[\s\S]*?\*\//g,blank);
        for (const m of clean.matchAll(/^[ \t]*(?:import|export)\s+(?:[^'"\n;]*?\bfrom\s*)?["'](\.{1,2}\/[^"'\n]+)["']/gm)) {
          const ref=m[1], resolved=target(path,ref);
          if (!resolved || !/\.[cm]?[jt]sx?$/i.test(resolved)) continue;
          if (/\.[cm]?tsx?$/i.test(path) && /\.([cm]?)jsx?$/i.test(resolved) &&
              ['ts','tsx'].some(ext=>names.has(resolved.replace(/jsx?$/i,ext)))) continue;
          reference(ref,m.index);
        }
        continue;
      }
      const md = /\.m(?:d|arkdown)$/i.test(path);
      let body = source.replace(/<!--[\s\S]*?-->/g,blank);
      if (md) {
        body = body.replace(/^ {0,3}(\x60{3,}|~{3,})[^\n]*\n[\s\S]*?^ {0,3}\1[ \t]*\r?$/gm,blank)
          .replace(/\x60[^\x60\n]*\x60/g,blank);
        for (const m of body.matchAll(/\]\((?:<([^>\n]+)>|([^\s)]+))(?:\s+"[^"\n]*")?\)/g))
          reference(m[1]||m[2],m.index);
      }
      const hasBase = /<base\s/i.test(body);
      let inHead = false;
      for (const m of body.matchAll(/<(script|style)\b([^>]*?)>[\s\S]*?<\/\1\s*>|<(\/?head|body|img|a|link|source|video|audio|iframe)\b([^>]*)>/gi)) {
        const tag = (m[1]||m[3]).toLowerCase(), attrs = m[2]??m[4], line=lineAt(m.index);
        if (tag==='head') inHead=true;
        if (tag==='/head'||tag==='body') inHead=false;
        if (tag==='style' && !hasBase) css(m[0],m.index);
        const attr = Object.create(null);
        for (const a of attrs.matchAll(/\s+([:\w-]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+)))?/g))
          attr[a[1].toLowerCase()] = a[2]??a[3]??a[4]??'';
        const ref = attr.src || attr.href;
        if (!hasBase && ref) reference(ref,m.index);
        if (tag==='script' && inHead && attr.src && !('async' in attr || 'defer' in attr || 'nomodule' in attr)
          && (!attr.type || /^(application|text)\/javascript$/i.test(attr.type)))
          report('review','blocking-script',path,line,'Script can block page rendering',attr.src+' runs during HTML parsing.',
            'Try defer if the script can wait for parsing. Test execution order and any inline code that depends on it.');
        if (tag==='img' && !md && attr.src && (!attr.height || !attr.width))
          report('review','dimensions',path,line,'Image may shift layout',attr.src+' lacks a width or height attribute.',
            'Set width and height to the intrinsic dimensions. Skip this if CSS already reserves the right aspect ratio.');
      }
    }
    issues.sort((a,b) => (a.level!==b.level ? (a.level==='error'?-1:1) :
      a.path.localeCompare(b.path) || (a.line||0)-(b.line||0)));
    return {files:files.length,total,checked,excluded,skipped,duplicateBytes,overflow,issues,patch:patchFor(edits)};
  }
  function patchFor(edits) {
    const groups=new Map();
    for(const edit of edits) {
      if(!groups.has(edit.path)) groups.set(edit.path,[]);
      groups.get(edit.path).push(edit);
    }
    let patch='';
    for(const [path,changes] of groups) {
      // Keep at most one edit per file. A reviewer can rescan after applying.
      if(changes.length!==1) continue;
      const {line,before,after,source,starts}=changes[0];
      const first=Math.max(1,line-3), last=Math.min(starts.length-1,line+3);
      if(last===first || (last===starts.length-1 && !source.endsWith('\n'))) continue;
      const context=(a,b)=>source.slice(starts[a-1],starts[b]).split('\n').slice(0,-1).map(l=>' '+l+'\n').join('');
      const pre=context(first,line-1), post=context(line+1,last);
      if(pre.length+post.length>2000) continue;
      const span=first+','+(last-first+1);
      patch+='diff --git a/'+path+' b/'+path+'\n--- a/'+path+'\n+++ b/'+path+'\n@@ -'+span+' +'+span+' @@\n'+pre+'-'+before+'+'+after+post;
    }
    return patch;
  }
  function markdown(r, list = r.issues) {
    const escape = s => String(s).replace(/[\r\n]/g,' ').replace(/[\\\x60*_{}\[\]()<>!#|&]/g,'\\$&');
    return ['# RepoTune review','',r.files+' files · '+size(r.total)+' · '+r.checked+' text files parsed · '+
      size(r.duplicateBytes)+' in duplicate copies', '',
      list.length+' findings shown · '+r.excluded+' excluded · '+r.skipped.length+' skipped · '+r.overflow+' over limit','',
      ...list.flatMap(i=>['## '+i.level.toUpperCase()+' · '+i.title,'',escape(i.path)+(i.line?' L'+i.line:'')+' · '+i.rule,
        '',escape(i.evidence),'', '**Suggested fix**  ',escape(i.fix),'']),
      ...r.skipped.map(s=>'- Skipped '+escape(s.path)+' ('+escape(s.reason)+')'),
      '', 'Static checks only. Verify each recommendation before editing.',''].join('\n');
  }
  return {skip,plan,analyze,size,markdown,valid};
})();
if (typeof module !== 'undefined') module.exports = RepoTune;
