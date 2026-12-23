import { useEffect } from 'react';
import { Modal } from '../ui/Modal';

/** Also shown on the Help page, so the two lists cannot drift apart. */
export const GROUPS: [string, [string, string][]][] = [
  ['Playback', [['Space / K', 'Play or pause'], ['J / L', 'Back or forward 1s'], ['← / →', 'Previous or next frame'], ['↑ / ↓', 'Previous or next cut'], ['Home / End', 'Start or end']]],
  ['Editing', [['S / Ctrl+B', 'Split at playhead'], ['Q / W', 'Ripple trim start or end (all tracks when Sync is on)'], ['[ / ]', 'Trim start or end, leaving a gap'], ['Alt+← / →', 'Nudge clip 1 frame (Shift: 10)'], ['Delete', 'Delete clip'], ['Shift+Delete', 'Delete and close the gap'], ['Ctrl+C / V', 'Copy and paste'], ['Ctrl+D', 'Duplicate'], ['Ctrl+Z', 'Undo (Shift: redo)']]],
  ['Project', [['Ctrl+S', 'Save (Shift: save as)'], ['Ctrl+O', 'Open project'], ['Ctrl+click', 'Choose several clips to collapse']]],
  ['Timeline', [['+ / −', 'Zoom in or out'], ['Ctrl+scroll', 'Zoom at the pointer'], ['0', 'Fit to window'], ['M', 'Beat marker'], ['Shift+M', 'Marker'], ['Ctrl+G', 'Link clips on or off'], ['?', 'This list']]],
];

export function ShortcutsModal({ onClose }: { onClose: () => void }) {
  useEffect(() => {
    const escape = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', escape);
    return () => window.removeEventListener('keydown', escape);
  }, [onClose]);
  return (
    <Modal title="Keyboard shortcuts" onClose={onClose}>
      <div className="shortcuts">
        {GROUPS.map(([title, rows]) => (
          <section key={title}>
            <h3>{title}</h3>
            <dl>
              {rows.map(([keys, what]) => (
                <div key={keys}>
                  <dt>
                    <kbd>{keys}</kbd>
                  </dt>
                  <dd>{what}</dd>
                </div>
              ))}
            </dl>
          </section>
        ))}
      </div>
    </Modal>
  );
}
