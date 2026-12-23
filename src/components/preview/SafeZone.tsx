import { useState } from 'react';
import { Button } from '../ui/Button';

/** Guides for keeping captions clear of the edges, and of app buttons on upright video. */
export function SafeZone({ ratio }: { ratio: string }) {
  const [shown, setShown] = useState(false);
  return <>
    {shown && <div className={`safe-zone ${ratio === '9:16' ? 'safe-zone-vertical' : ''}`} aria-hidden="true"><i/></div>}
    <div className="safe-zone-toggle" onPointerDown={e => e.stopPropagation()}>
      <Button variant={shown ? 'primary' : 'secondary'} aria-pressed={shown} onClick={() => setShown(!shown)}>Safe Zone</Button>
    </div>
  </>;
}
