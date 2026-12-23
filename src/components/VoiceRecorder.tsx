import { useEffect, useRef, useState } from 'react';
import { Button } from './ui/Button';
import { addMediaToTimeline, useMediaStore } from '../store/useMediaStore';
import { useTimelineStore } from '../store/useTimelineStore';
import { encodeWav } from '../utils/wav';

export function VoiceRecorder() {
  const [recording, setRecording] = useState(false);
  const [message, setMessage] = useState('');
  const recorder = useRef<MediaRecorder | null>(null);
  // leaving the panel stops the microphone; the take is still saved
  useEffect(() => () => { if (recorder.current?.state === 'recording') recorder.current.stop(); }, []);

  const start = async () => {
    if (!window.kdmv) return setMessage('Recording works only in the desktop app.');
    const bridge = window.kdmv;
    try {
      if (!(await bridge.allowMicrophone())) return setMessage('Allow microphone access in System Settings, then try again.');
      setMessage('Waiting for the microphone…');
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const chunks: Blob[] = [];
      const at = useTimelineStore.getState().playheadTime;
      const media = new MediaRecorder(stream);
      media.ondataavailable = e => chunks.push(e.data);
      media.onstop = async () => {
        stream.getTracks().forEach(t => t.stop());
        setRecording(false);
        const context = new AudioContext();
        try {
          const audio = await context.decodeAudioData(await new Blob(chunks).arrayBuffer());
          const path = await bridge.saveRecording(encodeWav(audio.getChannelData(0), audio.sampleRate));
          await useMediaStore.getState().importPaths([path]);
          const item = useMediaStore.getState().items.find(i => i.path === path);
          if (item) addMediaToTimeline(item, undefined, at);
          setMessage('Added to the audio track.');
        } catch { setMessage('The recording could not be saved.'); }
        finally { await context.close(); }
      };
      media.start();
      recorder.current = media;
      setRecording(true);
      setMessage('Recording from the playhead…');
    } catch { setMessage('No microphone is available.'); }
  };

  return <div className="text-tab">
    <Button variant={recording ? 'primary' : 'secondary'} onClick={() => (recording ? recorder.current?.stop() : void start())}>{recording ? 'Stop recording' : 'Record voiceover'}</Button>
    <small className="muted">{message || 'Recording starts at the playhead.'}</small>
  </div>;
}
