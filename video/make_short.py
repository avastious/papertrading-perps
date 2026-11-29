#!/usr/bin/env python3
"""Cut a YouTube Short (1080x1920, under 60 s) out of a finished explainer video.

usage: python3 video/make_short.py <project> <first beat> <last beat> "<hook line 1|line 2>" <out name>
  e.g. python3 video/make_short.py huang-11-days 1 5 "OUT IN 11 DAYS…|THEN BACK?" huang_short1

Layout: blurred, darkened copy of the clip fills the frame; the 16:9 clip sits in the middle; a big hook at the top;
large captions (the narration, one line at a time) below; a 3 s end card. Audio = the final mix (voice, music, fx).
Output: video/<project>/out/shorts/<out name>.mp4
"""
import json, os, subprocess, sys, textwrap

proj, a, b, hook, name = sys.argv[1], int(sys.argv[2]), int(sys.argv[3]), sys.argv[4], sys.argv[5]
HERE = os.path.dirname(os.path.abspath(__file__)); P = os.path.join(HERE, proj)
narr = json.load(open(f'{P}/scenes/beats/narration.json'))
frames = [x['frames'] for x in narr]
if proj == 'email-stopped': frames[0] = 300                     # beat 1 there is the hand-built 10 s scene
final = sorted(f for f in os.listdir(f'{P}/out/final') if f.endswith('.mp4'))[-1]
src = f'{P}/out/final/{final}'
start = sum(frames[: a - 1]) / 30; end = sum(frames[: b]) / 30; dur = end - start
END_CARD = 3.0
assert dur + END_CARD <= 59.5, f'too long for a Short: {dur + END_CARD:.1f}s'

def ts(t): h = int(t // 3600); m = int(t % 3600 // 60); s = t % 60; return f'{h}:{m:02d}:{s:05.2f}'
W, H = 1080, 1920
BLACK, GOLD = 'Inter Display Black', '&H003CC9FF'                # ASS colours are &HAABBGGRR
ass = [f"""[Script Info]
ScriptType: v4.00+
PlayResX: {W}
PlayResY: {H}

[V4+ Styles]
Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding
Style: Hook,{BLACK},104,&H00FFFFFF,&H00FFFFFF,&H00140D0B,&H00000000,0,0,0,0,100,100,1,0,1,9,0,8,50,50,150,1
Style: Hook2,{BLACK},104,{GOLD},{GOLD},&H00140D0B,&H00000000,0,0,0,0,100,100,1,0,1,9,0,8,50,50,275,1
Style: Cap,{BLACK},68,&H00FFFFFF,&H00FFFFFF,&H00140D0B,&H00000000,0,0,0,0,100,100,0,0,1,7,0,2,70,70,360,1
Style: End,{BLACK},96,&H00FFFFFF,&H00FFFFFF,&H00140D0B,&H00000000,0,0,0,0,100,100,1,0,1,9,0,5,60,60,0,1
Style: End2,{BLACK},62,{GOLD},{GOLD},&H00140D0B,&H00000000,0,0,0,0,100,100,1,0,1,7,0,5,60,60,0,1

[Events]
Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text"""]
h1, _, h2 = hook.partition('|')
ass.append(f'Dialogue: 0,{ts(0)},{ts(dur)},Hook,,0,0,0,,{{\\fad(150,0)}}{h1}')
if h2: ass.append(f'Dialogue: 0,{ts(0.4)},{ts(dur)},Hook2,,0,0,0,,{{\\fad(150,0)}}{h2}')
# captions: each narration line split into chunks of ~3 short lines, timed across the beat (the voice starts at +0.3 s)
t = 0.0
for n in range(a, b + 1):
    line, bd = narr[n - 1]['line'], frames[n - 1] / 30
    words = line.split(); chunks = []; cur = []
    for w in words:
        cur.append(w)
        if len(' '.join(cur)) > 34 or w.endswith(('.', ',', '?', ':')) and len(' '.join(cur)) > 16: chunks.append(' '.join(cur)); cur = []
    if cur: chunks.append(' '.join(cur))
    speak = max(1.0, bd - 0.9); per = speak / sum(len(c) for c in chunks); u = t + 0.3
    for c in chunks:
        d = per * len(c); txt = '\\N'.join(textwrap.wrap(c, 20))
        ass.append(f'Dialogue: 0,{ts(u)},{ts(u + d)},Cap,,0,0,0,,{txt}'); u += d
    t += bd
ass.append(f'Dialogue: 0,{ts(dur)},{ts(dur + END_CARD)},End,,0,0,0,,{{\\fad(200,0)\\pos({W // 2},{H // 2 - 80})}}FULL STORY')
ass.append(f'Dialogue: 0,{ts(dur + 0.2)},{ts(dur + END_CARD)},End2,,0,0,0,,{{\\fad(200,0)\\pos({W // 2},{H // 2 + 40})}}on Chronicle Sketch')
out_dir = f'{P}/out/shorts'; os.makedirs(out_dir, exist_ok=True)
ass_path = f'{out_dir}/{name}.ass'; open(ass_path, 'w').write('\n'.join(ass) + '\n')

KEEP = 930                                                       # crop off the original's small captions (bottom of the 1080 frame)
clip_h = round(W * KEEP / 1920 / 2) * 2
y = 720
fc = (f"[0:v]split=2[a][b];"
      f"[a]scale=-2:{H},crop={W}:{H},boxblur=30:3,eq=brightness=-0.28:saturation=1.2[bg];"
      f"[b]crop=1920:{KEEP}:0:0,scale={W}:{clip_h}[fg];"
      f"[bg][fg]overlay=0:{y}[v0];"
      f"[v0]tpad=stop_mode=clone:stop_duration={END_CARD},"
      f"drawbox=x=0:y=0:w={W}:h={H}:color=black@0.72:t=fill:enable='gte(t,{dur:.3f})',"
      f"ass={ass_path}[v]")
af = f"[0:a]afade=t=in:d=0.15,apad=pad_dur={END_CARD},afade=t=out:st={dur + END_CARD - 0.8:.3f}:d=0.8[a]"
out = f'{out_dir}/{name}.mp4'
if os.path.exists(out): sys.exit(f'{out} exists')
subprocess.run(['ffmpeg', '-y', '-loglevel', 'error', '-ss', f'{start:.3f}', '-t', f'{dur:.3f}', '-i', src,
                '-filter_complex', fc + ';' + af, '-map', '[v]', '-map', '[a]', '-r', '30',
                '-c:v', 'libx264', '-preset', 'medium', '-crf', '19', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-b:a', '192k',
                '-movflags', '+faststart', out], check=True)
print(f'wrote {out}  ({dur + END_CARD:.1f} s, beats {a}-{b} of {final})')
