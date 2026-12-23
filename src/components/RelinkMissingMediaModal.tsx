import { useState } from 'react';
import { FolderSearch, Link2 } from 'lucide-react';
import { useProjectStore } from '../store/useProjectStore';
import { Button } from './ui/Button';
import { Modal } from './ui/Modal';

type Candidate={path:string;fileName:string;fileSize:number;durationSec?:number;score:number};
export function RelinkMissingMediaModal(){
  const missing=useProjectStore(s=>s.missingMedia); const relink=useProjectStore(s=>s.relinkMedia);
  const [matches,setMatches]=useState<Record<string,Candidate[]>>({}); const [selected,setSelected]=useState<Record<string,string>>({}); const [busy,setBusy]=useState(false);
  if(!missing.length)return null;
  const scan=async()=>{if(!window.kdmv)return;setBusy(true);try{const rows=await window.kdmv.findMediaMatches(missing);const all:Record<string,Candidate[]>={};const choice:Record<string,string>={};for(const r of rows){all[r.clipId]=r.candidates;if(r.candidates[0]&&r.candidates[0].score>=50)choice[r.clipId]=r.candidates[0].path;}setMatches(all);setSelected(choice);}finally{setBusy(false);}};
  return <Modal title="Relink Missing Media" onClose={()=>{}}><div className="studio-stack"><p className="muted">Some source files moved. Scan a folder and choose matches by filename, duration, size, and file hash.</p>{missing.map(item=><label className="studio-field" key={item.clipId}><span>{item.fileName}</span><select className="design-select" value={selected[item.clipId]??''} onChange={e=>setSelected(s=>({...s,[item.clipId]:e.target.value}))}><option value="">No match</option>{(matches[item.clipId]??[]).map(c=><option key={c.path} value={c.path}>{c.fileName}{c.durationSec?` · ${c.durationSec.toFixed(1)}s`:''} · {c.score>=100?'same file':`match ${c.score}`}</option>)}</select></label>)}<div className="studio-primary-bar"><Button disabled={busy} onClick={()=>void scan()}><FolderSearch size={14}/>{busy?'Scanning…':'Find Matches in Folder'}</Button><Button variant="primary" disabled={!Object.values(selected).some(Boolean)} onClick={()=>relink(selected)}><Link2 size={14}/>Relink Selected</Button></div></div></Modal>;
}
