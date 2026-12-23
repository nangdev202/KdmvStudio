import { useState } from 'react';
import { Modal } from './ui/Modal';
import { Button } from './ui/Button';
import { NAME_LIMIT } from '../utils/effectPresets';

export function PresetNameModal({ title, initial = '', onSave, onClose }: { title: string; initial?: string; onSave: (name: string) => void; onClose: () => void }) {
  const [name, setName] = useState(initial);
  return <Modal title={title} onClose={onClose}>
    <form className="preset-form" onKeyDown={e => { if (e.key === 'Escape') onClose(); }} onSubmit={e => { e.preventDefault(); if (name.trim()) { onSave(name.trim()); onClose(); } }}>
      <label className="modal-field">Preset name<input type="text" autoFocus maxLength={NAME_LIMIT} value={name} onChange={e => setName(e.target.value)} /></label>
      <div className="modal-actions"><Button type="submit" variant="primary" disabled={!name.trim()}>Save</Button><Button type="button" onClick={onClose}>Cancel</Button></div>
    </form>
  </Modal>;
}
