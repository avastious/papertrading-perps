import math
GOLD="#D1A85A"; BG="#0C0D10"; TEXT="#ECE8E1"
FONTS="""@font-face{font-family:Cinzel;src:url(cinzel-latin-600-normal.ttf);font-weight:600}
@font-face{font-family:Plex;src:url(ibm-plex-sans-latin-500-normal.ttf);font-weight:500}
html,body{margin:0;background:transparent}"""

def mark(color=GOLD, letter=True):
    # the Aureous Research dial: ring, 60 ticks, serif A (viewBox 0 0 100 100)
    t=[]
    for i in range(60):
        a=math.radians(i*6); major=i%5==0
        r1,r2,w=(34,41,1.6) if major else (36.3,40.8,1.1)
        t.append(f'<line x1="{50+r1*math.sin(a):.2f}" y1="{50-r1*math.cos(a):.2f}" x2="{50+r2*math.sin(a):.2f}" y2="{50-r2*math.cos(a):.2f}" stroke-width="{w}"/>')
    a=f'<text x="50" y="61.5" text-anchor="middle" font-family="Cinzel" font-weight="600" font-size="31" fill="{color}">A</text>' if letter else ''
    return f'<circle cx="50" cy="50" r="47" fill="none" stroke="{color}" stroke-width="2.4"/><g stroke="{color}">{"".join(t)}</g>{a}'

def page(w,h,body,bg=BG):
    return f'<!doctype html><meta charset=utf-8><style>{FONTS}</style><div style="width:{w}px;height:{h}px;position:relative;overflow:hidden;background:{bg}">{body}</div>'

# profile picture: shown as a ~98px circle, so just the mark, big, well inside the circle
open("profile.html","w").write(page(800,800,f'<svg width="800" height="800" viewBox="-18 -18 136 136">{mark()}</svg>'))
# watermark for videos: transparent, 150x150
open("watermark.html","w").write(page(150,150,f'<svg width="150" height="150" viewBox="-2 -2 104 104">{mark()}</svg>',bg="transparent"))

# banner 2560x1440; safe area 1546x423 centred (x 507-2053, y 508.5-931.5)
cx,cy,R=2170,720,450
ticks=[]
for i in range(120):
    a=math.radians(i*3); major=i%10==0; mid=i%5==0
    r1=R-(56 if major else 36 if mid else 24); r2=R-12
    ticks.append(f'<line x1="{cx+r1*math.sin(a):.1f}" y1="{cy-r1*math.cos(a):.1f}" x2="{cx+r2*math.sin(a):.1f}" y2="{cy-r2*math.cos(a):.1f}" stroke-width="{6 if major else 3.5 if mid else 2.5}" stroke-opacity="{.9 if major else .65 if mid else .4}"/>')
ang=math.radians(38); nl=R*0.78
nx,ny=cx+nl*math.sin(ang),cy-nl*math.cos(ang); tx,ty=cx-70*math.sin(ang),cy+70*math.cos(ang)
dial=f'''<svg width="2560" height="1440" viewBox="0 0 2560 1440" style="position:absolute;inset:0">
<defs><radialGradient id="g" cx="{cx}" cy="{cy}" r="1100" gradientUnits="userSpaceOnUse"><stop offset="0" stop-color="#2A2216" stop-opacity=".95"/><stop offset=".55" stop-color="#17140F" stop-opacity=".6"/><stop offset="1" stop-color="{BG}" stop-opacity="0"/></radialGradient>
<linearGradient id="fade" x1="0" x2="1"><stop offset="0" stop-color="{BG}"/><stop offset=".3" stop-color="{BG}" stop-opacity="0"/></linearGradient></defs>
<rect width="2560" height="1440" fill="url(#g)"/>
<circle cx="{cx}" cy="{cy}" r="{R}" fill="none" stroke="{GOLD}" stroke-width="5" stroke-opacity=".75"/>
<circle cx="{cx}" cy="{cy}" r="{R*0.62:.0f}" fill="none" stroke="{GOLD}" stroke-width="2" stroke-opacity=".22"/>
<g stroke="{GOLD}">{"".join(ticks)}</g>
<line x1="{tx:.1f}" y1="{ty:.1f}" x2="{nx:.1f}" y2="{ny:.1f}" stroke="{GOLD}" stroke-width="9" stroke-linecap="round"/>
<circle cx="{cx}" cy="{cy}" r="26" fill="{BG}" stroke="{GOLD}" stroke-width="8"/>
<rect width="2560" height="1440" fill="url(#fade)"/>
</svg>'''
text=f'''<div style="position:absolute;left:600px;top:0;height:1440px;display:flex;flex-direction:column;justify-content:center;gap:34px">
<div style="font-family:Cinzel;font-weight:600;font-size:88px;letter-spacing:2px;color:{TEXT};line-height:1;white-space:nowrap">Measure the market</div>
<div style="display:flex;align-items:center;gap:30px"><span style="width:110px;height:3px;background:{GOLD}"></span>
<span style="font-family:Plex;font-weight:500;font-size:34px;letter-spacing:12px;color:{GOLD}">RESEARCH BY AUREOUS</span></div></div>'''
open("banner.html","w").write(page(2560,1440,dial+text))
# a check copy with the safe areas drawn on (desktop band and all-devices box)
guide='<div style="position:absolute;left:0;top:508px;width:2560px;height:424px;outline:3px dashed #4af"></div><div style="position:absolute;left:507px;top:508px;width:1546px;height:424px;outline:3px solid #f4a"></div>'
open("banner-guide.html","w").write(page(2560,1440,dial+text+guide))
