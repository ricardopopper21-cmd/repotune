'use strict';
const fs=require('node:fs');
const read=path=>fs.readFileSync(path,'utf8');
let html=read('index.html').replace('<link rel="stylesheet" href="style.css">',()=>'<style>\n'+read('style.css')+'</style>');
for(const path of ['engine.js','inputs.js','ui.js']) {
  html=html.replace('<script src="'+path+'"></script>',()=>'<script>\n'+read(path)+'</script>');
}
fs.mkdirSync('dist',{recursive:true});
fs.writeFileSync('dist/RepoTune.html',html);
