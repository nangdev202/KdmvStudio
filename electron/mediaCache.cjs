const fs=require('fs');const path=require('path');
const inside=(root,file)=>{const rel=path.relative(path.resolve(root),path.resolve(file));return rel!==''&&!rel.startsWith('..'+path.sep)&&rel!=='..'&&!path.isAbsolute(rel);};
function inspect(clips,{proxyDir,audioDir}){
  const proxies=[];const tts=[];let waveformBytes=0,waveformCount=0;const usedTts=new Set();
  for(const clip of clips||[]){if(clip.proxySrc&&inside(proxyDir,clip.proxySrc)){try{const st=fs.statSync(clip.proxySrc);if(st.isFile())proxies.push({clipId:clip.id,path:clip.proxySrc,size:st.size});}catch{}}
    const peaks=clip.audio?.peaks||clip.waveform;if(Array.isArray(peaks)&&peaks.length){waveformCount++;waveformBytes+=Buffer.byteLength(JSON.stringify(peaks));}
    if(clip.src&&inside(audioDir,clip.src)&&/\.(?:wav|mp3)$/i.test(clip.src)){try{const st=fs.statSync(clip.src);if(st.isFile()){tts.push({clipId:clip.id,path:clip.src,size:st.size,protected:true});usedTts.add(path.resolve(clip.src));}}catch{}}
  }
  const walk=dir=>{try{for(const entry of fs.readdirSync(dir,{withFileTypes:true})){const file=path.join(dir,entry.name);if(entry.isDirectory())walk(file);else if(entry.isFile()&&/\.(?:wav|mp3)$/i.test(entry.name)&&!usedTts.has(path.resolve(file))){const st=fs.statSync(file);tts.push({clipId:'',path:file,size:st.size,protected:false});}}}catch{}};walk(audioDir);
  return {proxies,waveforms:{count:waveformCount,size:waveformBytes},tts};
}
function prune(paths,{proxyDir,audioDir}){let freedBytes=0,removed=[];for(const row of paths||[]){const file=typeof row==='string'?row:row?.path;const root=typeof row==='object'&&row?.category==='tts'?audioDir:proxyDir;if(!file||!inside(root,file))continue;try{const st=fs.statSync(file);if(st.isFile()){fs.unlinkSync(file);freedBytes+=st.size;removed.push(file);}}catch{}}return {freedBytes,removed};}
module.exports={inspect,prune};
