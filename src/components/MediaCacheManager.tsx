import { useCallback, useEffect, useState } from 'react';
import { useTimelineStore } from '../store/useTimelineStore';
import { useProjectStore } from '../store/useProjectStore';

const sizeText=(n:number)=>n<1024?`${n} B`:n<1024**2?`${(n/1024).toFixed(1)} KB`:n<1024**3?`${(n/1024**2).toFixed(1)} MB`:`${(n/1024**3).toFixed(2)} GB`;
type Snapshot=Awaited<ReturnType<NonNullable<Window['kdmv']>['inspectMediaCache']>>;

export function MediaCacheManager(){
  const clips=useTimelineStore(s=>s.clips);const projectTitle=useProjectStore(s=>s.title);const filePath=useProjectStore(s=>s.filePath);const projectCacheId=filePath||projectTitle;const [data,setData]=useState<Snapshot|null>(null);const [busy,setBusy]=useState(false);const [message,setMessage]=useState('');
  const refresh=useCallback(async()=>{if(!window.kdmv?.inspectMediaCache)return;setBusy(true);try{setData(await window.kdmv.inspectMediaCache({projectCacheId,clips:clips.map(({id,proxySrc,src,audio,waveform})=>({id,proxySrc,src,audio,waveform}))}));setMessage('');}catch(e){setMessage(e instanceof Error?e.message:String(e));}finally{setBusy(false);}},[clips,projectCacheId]);
  useEffect(()=>{void refresh();},[refresh]);
  const prune=async()=>{if(!data)return;const unusedTts=data.tts.filter(item=>!item.protected);const count=data.proxies.length+data.waveforms.count+unusedTts.length;if(!count)return;if(!window.confirm(`Prune ${data.proxies.length} proxy file(s), ${data.waveforms.count} waveform cache(s), and ${unusedTts.length} unused TTS file(s) from this project?`))return;setBusy(true);try{const result=await window.kdmv?.pruneMediaCache({projectCacheId,paths:[...data.proxies.map(p=>({path:p.path,category:'proxy' as const})),...unusedTts.map(p=>({path:p.path,category:'tts' as const}))]});const ids=new Set(data.proxies.map(p=>p.clipId));useTimelineStore.getState().editClips(list=>list.map(c=>({...c,...(ids.has(c.id)?{proxySrc:undefined,proxyStatus:undefined}:{}),...(c.audio?.peaks?.length?{audio:{...c.audio,peaks:[]}}:{}),...(c.waveform?.length?{waveform:undefined}:{})})));setMessage(`Pruned ${sizeText((result?.freedBytes||0)+data.waveforms.size)} of project cache.`);await refresh();}catch(e){setMessage(e instanceof Error?e.message:String(e));}finally{setBusy(false);}};
  const ttsBytes=data?.tts.reduce((sum,item)=>sum+item.size,0)||0;
  return <div className="stg-input-group media-cache-manager"><div><b>Media cache for {projectTitle}</b><small className="muted">720p proxies, embedded waveform peaks, and generated voice files referenced by this project.</small></div>
    <div className="stg-status-row"><span className="vts-pill">Proxies: {data?data.proxies.length:'—'} · {sizeText(data?.proxies.reduce((n,p)=>n+p.size,0)||0)}</span><span className="vts-pill">Waveforms: {data?.waveforms.count??'—'} · {sizeText(data?.waveforms.size||0)}</span><span className="vts-pill">TTS files: {data?.tts.length??'—'} · {sizeText(ttsBytes)} ({data?.tts.filter(x=>!x.protected).length||0} unused)</span></div>
    <div className="stg-inline-actions"><button type="button" className="stg-btn-secondary" disabled={busy} onClick={()=>void refresh()}>{busy?'Inspecting…':'Refresh'}</button><button type="button" className="stg-btn-danger-outline" disabled={busy||!data||(!data.proxies.length&&!data.waveforms.count&&!data.tts.some(x=>!x.protected))} onClick={()=>void prune()}>Prune project cache</button></div>
    {data?.tts.some(x=>x.protected)?<small className="muted">Referenced TTS audio stays protected. Only unused TTS files in this project’s cache can be removed.</small>:null}{message&&<small className="muted">{message}</small>}
  </div>;
}
