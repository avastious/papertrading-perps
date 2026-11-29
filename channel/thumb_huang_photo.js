// "11 Days" thumbnail with a real photo (CC BY 4.0, see photos/LICENCES.md). usage: node channel/thumb_huang_photo.js
const fs = require('fs'), path = require('path'); const { chromium } = require('playwright');
const D = __dirname, W = 1280, H = 720, INK = '#0b0d14', RED = '#ff3b3b', GOLD = '#ffc93c';
const photo = 'data:image/jpeg;base64,' + fs.readFileSync(path.join(D, 'photos/jensen-huang_stanford_2026-04-30_009_960.jpg')).toString('base64');
const font = 'font-family="Inter Display, Inter, sans-serif" font-weight="900"';
const big = (x, y, t, size, fill, rot = -3, glow = '') => `<text x="${x}" y="${y}" ${font} font-size="${size}" text-anchor="end" fill="${fill}" stroke="${INK}" stroke-width="${size * 0.16}" stroke-linejoin="round" paint-order="stroke" transform="rotate(${rot} ${x} ${y})" ${glow}>${t}</text>`;
const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">
 <defs>
  <radialGradient id="bg" cx="0.78" cy="0.45" r="0.75"><stop offset="0" stop-color="#5a0d14"/><stop offset="0.55" stop-color="#1a0c12"/><stop offset="1" stop-color="#07080d"/></radialGradient>
  <linearGradient id="fade" x1="0" x2="1"><stop offset="0.62" stop-color="#fff"/><stop offset="0.98" stop-color="#000"/></linearGradient>
  <mask id="m"><rect x="-40" y="0" width="760" height="720" fill="url(#fade)"/></mask>
  <filter id="grade"><feColorMatrix type="matrix" values="1.18 0 0 0 -0.06  0 1.1 0 0 -0.05  0 0 1.16 0 -0.02  0 0 0 1 0"/></filter>
  <filter id="glow" x="-20%" y="-20%" width="140%" height="140%"><feGaussianBlur stdDeviation="10" result="b"/><feMerge><feMergeNode in="b"/><feMergeNode in="SourceGraphic"/></feMerge></filter>
  <linearGradient id="rim" x1="1" x2="0"><stop offset="0" stop-color="#ff3b3b" stop-opacity="0.55"/><stop offset="0.35" stop-color="#ff3b3b" stop-opacity="0"/></linearGradient>
 </defs>
 <rect width="${W}" height="${H}" fill="url(#bg)"/>
 ${Array.from({ length: 14 }, (_, i) => `<path d="M${560 + i * 70} 0 l-260 720" stroke="#ffffff" stroke-opacity="0.035" stroke-width="22"/>`).join('')}
 <!-- the photo: face large on the left, fading into the dark -->
 <g mask="url(#m)"><image href="${photo}" x="-150" y="-205" width="900" height="1200" preserveAspectRatio="xMidYMid slice" filter="url(#grade)"/>
   <rect x="-40" y="0" width="760" height="720" fill="url(#rim)"/></g>
 <!-- the 11 days, as a share price: crash, then rocket -->
 <path d="M640 250 L720 270 L790 330 L850 470 L910 520 L960 505 L1010 400 L1060 300 L1120 170" fill="none" stroke="#0b0d14" stroke-width="30" stroke-linecap="round" stroke-linejoin="round" opacity="0.7"/>
 <path d="M640 250 L720 270 L790 330 L850 470 L910 520" fill="none" stroke="${RED}" stroke-width="16" stroke-linecap="round" stroke-linejoin="round" filter="url(#glow)"/>
 <path d="M910 520 L960 505 L1010 400 L1060 300 L1120 170" fill="none" stroke="#3dff9a" stroke-width="16" stroke-linecap="round" stroke-linejoin="round" filter="url(#glow)"/>
 <path d="M1120 170 l-46 6 m46 -6 l-8 46" stroke="#3dff9a" stroke-width="16" stroke-linecap="round"/>
 ${big(1250, 168, 'OUT.', 118, '#ffffff')}
 ${big(1250, 300, 'THEN BACK.', 96, GOLD)}
 ${big(1252, 500, '11 DAYS', 168, RED, -3, 'filter="url(#glow)"')}
 <!-- caution tape: the honest part -->
 <g transform="translate(560 650) rotate(-4)"><rect x="0" y="-32" width="740" height="54" fill="${GOLD}"/>
   ${Array.from({ length: 22 }, (_, i) => `<path d="M${i * 36} -32 l20 0 l-26 54 l-20 0 z" fill="#0b0d14" opacity="0.85"/>`).join('')}
   <rect x="96" y="-26" width="470" height="42" fill="${GOLD}"/>
   <text x="331" y="5" text-anchor="middle" ${font} font-size="30" fill="#0b0d14" letter-spacing="2">ALLEGATIONS · NOT PROVEN</text></g>
 <text x="14" y="${H - 14}" font-family="Inter, sans-serif" font-size="15" fill="#ffffff" opacity="0.75">Photo: Anders Eidesvik, CC BY 4.0, via Wikimedia Commons (cropped, colour-graded)</text>
</svg>`;
(async () => {
  fs.writeFileSync(path.join(D, 'thumbnail_huang_photo.svg'), svg);
  const b = await chromium.launch(); const p = await b.newPage({ viewport: { width: W, height: H } });
  await p.setContent(`<html><body style="margin:0">${svg}</body></html>`); await p.waitForTimeout(400);
  await p.screenshot({ path: path.join(D, 'thumbnail_huang_photo.png') });
  const u = 'data:image/png;base64,' + fs.readFileSync(path.join(D, 'thumbnail_huang_photo.png')).toString('base64');
  const q = await b.newPage({ viewport: { width: 760, height: 260 } });
  await q.setContent(`<body style="margin:0;background:#0f0f0f;display:flex;gap:20px;padding:20px;font:14px sans-serif">
    <div style="position:relative"><img src="${u}" style="width:360px;border-radius:12px;display:block"><span style="position:absolute;right:8px;bottom:8px;background:rgba(0,0,0,.8);color:#fff;padding:1px 5px;border-radius:4px;font-weight:600">10:07</span></div>
    <div style="position:relative"><img src="${u}" style="width:168px;border-radius:8px;display:block"><span style="position:absolute;right:4px;bottom:4px;background:rgba(0,0,0,.8);color:#fff;padding:0 4px;border-radius:3px;font-size:11px">10:07</span></div></body>`);
  await q.waitForTimeout(200); await q.screenshot({ path: path.join(D, 'thumbnail_huang_photo-preview.png') }); await b.close();
  console.log('wrote', fs.statSync(path.join(D, 'thumbnail_huang_photo.png')).size, 'bytes');
})();
