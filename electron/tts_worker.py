#!/usr/bin/env python3
"""Edge TTS primary worker with gTTS fallback for generated voiceovers."""
import argparse, asyncio, shutil, subprocess, sys, tempfile
from pathlib import Path

DEFAULT_VOICES = {'km':'km-KH-PisethNeural', 'en':'en-US-JennyNeural'}

def args():
    p=argparse.ArgumentParser(); p.add_argument('--text',required=True); p.add_argument('--lang',choices=['km','en'],default='km'); p.add_argument('--voice',default=''); p.add_argument('--speed',type=float,default=1); p.add_argument('--pitch',type=float,default=0); p.add_argument('--out',required=True); return p.parse_args()

def rate(speed): return f"{round((max(.5,min(2,speed))-1)*100):+d}%"
def pitch(semitones): return f"{round(max(-12,min(12,semitones))*8):+d}Hz"

async def edge(text, voice, out, speed, pitch_value):
    try: import edge_tts
    except ImportError: return False
    try:
        await edge_tts.Communicate(text=text, voice=voice, rate=rate(speed), pitch=pitch(pitch_value)).save(str(out)); return out.exists() and out.stat().st_size>0
    except Exception as exc: print(f'[tts_worker] edge-tts failed: {exc}',file=sys.stderr); return False

def gtts(text, lang, out):
    try: from gtts import gTTS
    except ImportError: return False
    try: gTTS(text=text,lang=lang,slow=False).save(str(out)); return out.exists() and out.stat().st_size>0
    except Exception as exc: print(f'[tts_worker] gTTS failed: {exc}',file=sys.stderr); return False

def main():
    a=args(); text=a.text.strip()
    if not text: print('[tts_worker] Empty text provided.',file=sys.stderr); return 2
    out=Path(a.out).resolve(); out.parent.mkdir(parents=True,exist_ok=True)
    with tempfile.TemporaryDirectory(prefix='tts_work_') as d:
        raw=Path(d)/'raw.mp3'; voice=a.voice.strip() or DEFAULT_VOICES[a.lang]
        if not asyncio.run(edge(text,voice,raw,a.speed,a.pitch)) and not gtts(text,a.lang,raw):
            print('[tts_worker] Neither edge-tts nor gTTS succeeded.',file=sys.stderr); return 3
        if out.suffix.lower()=='.mp3' and a.speed==1 and a.pitch==0: shutil.copyfile(raw,out); return 0
        ffmpeg=shutil.which('ffmpeg') or 'ffmpeg'; filters=[]
        if a.speed!=1: filters.append(f'atempo={max(.5,min(2,a.speed)):.4f}')
        if a.pitch: filters += [f'asetrate=48000*{2**(a.pitch/12):.6f}','aresample=48000']
        r=subprocess.run([ffmpeg,'-y','-i',str(raw),'-af',','.join(filters),'-c:a','libmp3lame',str(out)],capture_output=True,text=True)
        if r.returncode: shutil.copyfile(raw,out)
    return 0

if __name__=='__main__': raise SystemExit(main())
