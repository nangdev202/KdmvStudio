import { describe, expect, it } from 'vitest';
import fs from 'node:fs';import os from 'node:os';import path from 'node:path';
import { inspect, prune } from './mediaCache.cjs';

describe('project media cache manager',()=>{
  it('reports project proxy, waveform, and referenced TTS storage',()=>{
    const root=fs.mkdtempSync(path.join(os.tmpdir(),'kdmv-cache-'));const proxyDir=path.join(root,'proxies'),audioDir=path.join(root,'generated-audio');fs.mkdirSync(proxyDir);fs.mkdirSync(audioDir);
    try{const proxy=path.join(proxyDir,'one.mp4'),tts=path.join(audioDir,'tts_one.wav');fs.writeFileSync(proxy,'proxy');fs.writeFileSync(tts,'voice');const result=inspect([{id:'a',src:tts,proxySrc:proxy,audio:{peaks:[.2,.5]}}],{proxyDir,audioDir});expect(result.proxies[0].size).toBe(5);expect(result.waveforms.count).toBe(1);expect(result.tts[0]).toMatchObject({size:5,protected:true});}
    finally{fs.rmSync(root,{recursive:true,force:true});}
  });
  it('only prunes files within the requested cache root',()=>{
    const root=fs.mkdtempSync(path.join(os.tmpdir(),'kdmv-cache-'));const proxyDir=path.join(root,'proxies'),audioDir=path.join(root,'generated-audio');fs.mkdirSync(proxyDir);fs.mkdirSync(audioDir);const safe=path.join(proxyDir,'safe.mp4'),outside=path.join(root,'keep.mp4');fs.writeFileSync(safe,'1234');fs.writeFileSync(outside,'stay');
    try{const result=prune([{path:safe,category:'proxy'},{path:outside,category:'proxy'}],{proxyDir,audioDir});expect(result.freedBytes).toBe(4);expect(fs.existsSync(safe)).toBe(false);expect(fs.existsSync(outside)).toBe(true);}
    finally{fs.rmSync(root,{recursive:true,force:true});}
  });
  it('marks unused project TTS renders as prunable while protecting linked media',()=>{
    const root=fs.mkdtempSync(path.join(os.tmpdir(),'kdmv-cache-'));const proxyDir=path.join(root,'proxies'),audioDir=path.join(root,'generated-audio');fs.mkdirSync(proxyDir);fs.mkdirSync(audioDir);const used=path.join(audioDir,'used.wav'),orphan=path.join(audioDir,'orphan.wav');fs.writeFileSync(used,'used');fs.writeFileSync(orphan,'orphan');
    try{const result=inspect([{id:'clip',src:used}],{proxyDir,audioDir});expect(result.tts.find(x=>x.path===used)?.protected).toBe(true);expect(result.tts.find(x=>x.path===orphan)?.protected).toBe(false);const pruneResult=prune([{path:orphan,category:'tts'}],{proxyDir,audioDir});expect(pruneResult.freedBytes).toBe(6);expect(fs.existsSync(used)).toBe(true);expect(fs.existsSync(orphan)).toBe(false);}
    finally{fs.rmSync(root,{recursive:true,force:true});}
  });
});
