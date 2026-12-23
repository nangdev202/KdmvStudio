import { FileAudio, FolderOpen } from 'lucide-react';
import { addMediaToTimeline, useMediaStore } from '../store/useMediaStore';
import { mediaUrl } from '../utils/media';
import { formatTime } from '../utils/formatTime';

export function MediaPanel() {
  const { items, error, pickFiles, importFiles } = useMediaStore();
  return <div className="media-panel" onDragOver={e => e.preventDefault()} onDrop={e => { e.preventDefault(); if (e.dataTransfer.files.length) void importFiles(e.dataTransfer.files); }}>
    <div className="asset-grid">{items.map(item =>
      <button type="button" className="asset-card" key={item.id} title={`Add ${item.name} to the timeline`} draggable
        onDragStart={e => e.dataTransfer.setData('media', item.id)} onClick={() => addMediaToTimeline(item)}>
        <div className="thumb">{item.kind === 'video' ? <video src={`${mediaUrl(item.path)}#t=0.1`} preload="metadata" muted />
          : item.kind === 'image' ? <img src={mediaUrl(item.path)} alt="" /> : <FileAudio size={20} />}</div>
        <span>{item.name}</span><small>{formatTime(item.duration)}</small>
      </button>)}</div>
    <button type="button" className="dropzone" onClick={() => void pickFiles()}><FolderOpen size={19} /><span>Import media</span><small>Click, or drag and drop files here</small></button>
    {items.length > 0 && <small className="media-hint">Click or drag an item to add it to the timeline.</small>}
    {error && <p className="proxy-error">{error}</p>}
  </div>;
}
