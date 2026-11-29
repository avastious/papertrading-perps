// "11 Days" — every beat as compact data. The helper `bt` turns a cast list with moods into a timed acting track
// (pose/face changes every ~1.7 s, staggered per actor), adds name tags for real people, and picks default shots.
// Real people appear only in documented, public moments (votes, statements, posts, interviews); alleged private
// conduct is never acted out, and the woman in the allegation is never shown or named.
const C = globalThis.CAST, V = C.variant;
const NARR = await (await fetch(new URL('./narration.json', import.meta.url))).json();
const REAL = new Set(['huang', 'kress', 'jones', 'trump', 'jeffries', 'blanche']);
const DEV = V('sam', { body: { color: '#2f5d8c' }, arms: { color: '#2f5d8c', cuff: '#284f78' }, head: { r: 82, sx: 0.96, sy: 1, neck: 8, hood: '#2f5d8c' }, accessory: null });
const DIR1 = V('bigsby', { skin: '#c99271', hair: { type: 'fringe', color: '#3b2a20' }, body: { color: '#2c3e66' }, arms: { color: '#2c3e66', hand: '#c99271', cuff: '#ffffff' }, prop: 'none' });
const DIR2 = V('penny', { skin: '#f0c7a4', hair: { type: 'bun', color: '#4a3428' }, body: { color: '#5d6a7e', color2: '#4d586a' }, arms: { color: '#5d6a7e', hand: '#f0c7a4' }, prop: 'none' });
const WHO = { dev: DEV, dir1: DIR1, dir2: DIR2 };

const MOODS = {
  calm: [['stand', 'neutral'], ['hips', 'neutral'], ['think', 'neutral'], ['stand', 'happy']],
  tense: [['think', 'worried'], ['hips', 'worried'], ['facepalm', 'worried'], ['stand', 'neutral']],
  angry: [['point', 'angry'], ['hips', 'angry'], ['armsUp', 'angry'], ['point', 'angry']],
  happy: [['cheer', 'happy'], ['wave', 'happy'], ['stand', 'happy'], ['point', 'happy']],
  shock: [['surprised', 'surprised'], ['shrug', 'worried'], ['armsUp', 'scared'], ['stand', 'worried']],
  speak: [['point', 'neutral'], ['hold', 'neutral'], ['stand', 'neutral'], ['point', 'happy']],
  phone: [['phoneEar', 'neutral'], ['phoneEar', 'worried'], ['phone', 'neutral'], ['phoneEar', 'happy']],
  type: [['type', 'neutral'], ['type', 'worried'], ['stand', 'neutral'], ['type', 'happy']],
  vote: [['stand', 'neutral'], ['wave', 'neutral'], ['wave', 'neutral'], ['stand', 'neutral']],
};
const tag = (name, H = 500) => (n) => n > 150 ? '' :
  `<g transform="translate(0 ${-H})"><rect x="${-name.length * 9 - 18}" y="-34" width="${name.length * 18 + 36}" height="44" rx="10" fill="#1d1a24" opacity="${Math.min(1, n / 8).toFixed(2)}"/>` +
  `<text x="0" y="-4" text-anchor="middle" font-family="Arial, sans-serif" font-weight="700" font-size="26" fill="#fffaf0" opacity="${Math.min(1, n / 8).toFixed(2)}">${name}</text></g>`;

// cast: { id: [who, x, mood, extra] }; sp: sprites; o: { shots, set opts, tl (extra events), title, label, frames }
function bt(n, set, cast, sp = {}, o = {}) {
  const secs = NARR[n - 1].frames / 30, actors = {}, tl = [...(o.tl || [])];
  Object.entries(cast).forEach(([id, [who, x, mood, ex = {}]], k) => {
    const sp_ = WHO[who] || who, flip = ex.flip ?? (x > 0.2);
    actors[id] = { who: sp_, x, z: ex.z ?? (set === 'board' ? -3.0 : 0), flip, look: 1.3, turn: 0.45, noProp: true, ...ex };
    if (REAL.has(who) && !ex.noTag) actors[id].overlay = tag(C[who].name);
    const seq = MOODS[mood] || MOODS.calm;
    if (mood === 'static') return;
    let i = 0;
    for (let t = 0.6 + k * 0.45; t < secs - 0.3; t += 1.6, i++) {
      const [pose, face] = seq[i % seq.length]; tl.push([t, id, { pose, face }]);
      if (mood === 'speak' || mood === 'phone') tl.push([t + 0.2, id, { talk: 1.2 }]);
    }
  });
  const ids = Object.keys(actors), main = o.main || ids[0];
  if (!ids.length || o.wobble) {                         // no acting: give the main prop a gentle wobble every 1.6 s to the end
    const key = o.wobble || Object.keys(sp)[0], S = sp[key];
    if (S) { const last = Math.max(0, ...(S.keys || []).map(k => k[0])); const extra = [];
      for (let t = Math.max(1.0, last + 0.8); t < secs - 0.3; t += 1.6) extra.push(...wob(t));
      sp[key] = { ...S, keys: [...(S.keys || []), ...extra].sort((a, b) => a[0] - b[0]) }; }
  }
  const shots = o.shots || (ids.length >= 2 ? [{ t: 0, kind: 'wide' }, { t: secs * 0.55, kind: 'two', on: ids.slice(0, 2) }]
    : ids.length === 1 ? [{ t: 0, kind: 'medium' }, { t: secs * 0.55, kind: 'close', on: [main], crop: actors[main].who === 'chip' ? 1 : 0.55 }] : [{ t: 0, kind: 'medium' }]);
  const DEF = { trade: { sign: 'NVDA · MARKETS', signColor: '#ffb347', ok: true }, office: { sign: 'NEWSROOM', signColor: '#ffb347', penDesk: false, ok: true } };
  return { set, setOpts: { ...(DEF[set] || {}), ...(o.setOpts || {}) }, actors, tl, sprites: sp, shots, title: o.title, label: o.label, titleAt: o.titleAt, events: o.events };
}
const sp = (draw, x, y, z, o = {}) => ({ draw, x, y, z, ...o });
const pop = (t, s = 1) => [[t, { s: 0.05, o: 1 }], [t + 0.3, { s }]];
const wob = (...ts) => ts.flatMap((t, i) => [[t, { r: i % 2 ? 3 : -3 }], [t + 0.4, { r: 0 }]]);
const TABLE = 1.31;
const chair = (jacket = true, x = -5.4, o = {}) => sp('ceochair', x, 0, -2.6, { args: { jacket }, s: 1.15, ...o });
const folder = (t = 1, o = {}) => sp('dossier', 3.6, TABLE, -1.2, { args: { text: 'INVESTIGATION', sub: 'still open' }, s: 0.8, from: t, keys: pop(t, 0.8), ...o });

export const BEATS = {
  // ---------------- cold open
  1: bt(1, 'board', { dir1: ['dir1', -1.6, 'calm'], dir2: ['dir2', 1.6, 'calm'] }, { chair: chair(true, -5.4, { keys: [[0, { x: -9 }], [2.2, { x: -5.4 }]] }) }, { label: 'Sun 23 Nov 2026', shots: [{ t: 0, kind: 'wide' }] }),
  2: bt(2, 'board', { jones: ['jones', 0, 'vote'], dir1: ['dir1', -3, 'vote'], dir2: ['dir2', 3, 'vote'] }, { gavel: sp('gavel', 1.4, TABLE, -1.0, { s: 1, from: 6, keys: [[6, { r: 0 }], [6.3, { r: 20 }], [6.6, { r: 0 }]] }) }),
  3: bt(3, 'card', {}, { b: sp('card', 0, 0.6, 0, { args: { l1: '17 November', l2: '"does not intend to reinstate"', size: 40 }, s: 1.1, keys: pop(0.4, 1.1) }), x: sp('cross', 0, 1.3, 0.2, { s: 1.1, from: 3.5, keys: pop(3.5, 1.1) }) }, { events: [1.6, 5.2, 6.8] }),
  4: bt(4, 'trade', { big: ['bigsby', 2.4, 'happy'] }, { ch: sp('chart', -1.8, 1.0, -0.4, { args: { up: true, pts: [0, 0.05, 0.1, 0.15, 0.7, 0.9, 1], label: '+30% (CNN)' }, s: 0.9 }) }),
  5: bt(5, 'board', { jones: ['jones', 1.2, 'tense'] }, { c: chair(true, -3.4), f: folder(0.8, { x: -1.2 }) }),
  6: bt(6, 'board', {}, { c: chair(true, 0, { z: -1.6 }) }, { title: ['11 DAYS', 'How Nvidia lost its founder, and took him back'], titleAt: 0.6, shots: [{ t: 0, kind: 'medium' }] }),
  // ---------------- act 1: the founder
  7: bt(7, 'card', { chip: ['chip', -2.6, 'speak'] }, { cal: sp('calendar', 2.4, 0.4, -0.2, { args: n => ({ month: 'FOUNDED', day: n < 120 ? '1993' : '2026' }), s: 1.1 }) }),
  8: bt(8, 'card', { chip: ['chip', -1.6, 'happy'] }, Object.fromEntries([0, 1, 2, 3].map(i => ['s' + i, sp('monitor', 1.0 + i * 1.3, 0, -0.6 - (i % 2) * 0.4, { args: { l1: 'AI', l2: '■■■■', c2: '#7cf2c8' }, s: 0.6, from: 0.6 + i * 0.5, keys: pop(0.6 + i * 0.5, 0.6) })]))),
  9: bt(9, 'board', { huang: ['huang', 0.6, 'speak', { z: 0 }] }, { spot: sp('word', 0.6, 5.6, -0.2, { args: { text: 'the leather jacket', size: 40, color: '#fffaf0' }, from: 3, keys: pop(3) }) }),
  10: bt(10, 'board', {}, { c: chair(true, 0, { z: -1.6, keys: wob(1, 2.6, 4.2, 5.8, 7.4) }) }, { shots: [{ t: 0, kind: 'medium' }] }),
  // ---------------- act 2: the inquiry
  11: bt(11, 'board', { jones: ['jones', -1.2, 'tense'], dir2: ['dir2', 1.8, 'tense'] }, { f: folder(1.2, { x: 0.2 }) }),
  12: bt(12, 'trade', { big: ['bigsby', 2.4, 'shock'] }, { ch: sp('chart', -1.8, 1.0, -0.4, { args: { pts: [0.8, 0.75, 0.7, 0.5, 0.45], label: '−5%' }, s: 0.9 }) }),
  13: bt(13, 'office', { rita: ['rita', 0.4, 'tense'] }, { d: sp('door', -2.8, 0, -1.0, { args: { label: 'BOARD', color: '#6b4a32' }, s: 1.0 }) }, { setOpts: { sign: 'NEWSROOM', penDesk: false } }),
  14: bt(14, 'office', { rita: ['rita', 1.6, 'shock'] }, { np: sp('newspaper', -1.4, 0.4, 0.2, { args: { l1: 'NEW YORK TIMES', l2: 'report on Nvidia CEO' }, s: 1.0, keys: [[0.5, { y: 3, r: -20, o: 0.02 }], [1.0, { y: 0.4, r: -4, o: 1 }]] }) }, { setOpts: { sign: 'BREAKING', penDesk: false, flash: true } }),
  15: bt(15, 'office', { rita: ['rita', 0, 'tense'] }, { a: sp('newspaper', -3, 0.4, -0.2, { args: { l1: 'Variety:', l2: '"several affairs"' }, s: 0.8 }), b: sp('newspaper', 3, 0.4, -0.2, { args: { l1: 'Washington Post:', l2: '"two affairs"' }, s: 0.8, from: 1.6, keys: pop(1.6, 0.8) }) }, { setOpts: { sign: 'REPORTS DIFFER', penDesk: false } }),
  16: bt(16, 'office', { rita: ['rita', 1.8, 'shock'] }, { d: sp('dossier', -1.2, 1.4, 0.2, { args: { text: 'NATIONAL SECURITY?', sub: 'alleged', color: '#c9453a', textColor: '#fffaf0' }, s: 0.9, keys: [[0.4, { x: -6 }], [1.4, { x: -1.2 }]] }) }, { setOpts: { penDesk: false } }),
  17: bt(17, 'card', {}, { c: sp('card', 0, 0.8, 0, { args: { l1: 'ALLEGED (New York Times):', l2: "recruited by China's spy agency (MSS)", size: 34 }, s: 1.2, keys: pop(0.5, 1.2) }), st: sp('stamp', 0, 2.6, 0.2, { args: { text: 'ALLEGED' }, s: 0.8, from: 3.0, keys: [[3.0, { s: 2, o: 0.2 }], [3.3, { s: 0.8, o: 1 }]] }) }, { events: [1.8, 4.8, 6.4, 8.0] }),
  18: bt(18, 'card', { chip: ['chip', 0, 'tense'] }, { w: sp('word', 0, 4.4, 0.2, { args: { text: 'the target: AI chips (alleged)', size: 38, color: '#fffaf0', ang: 0 }, from: 1.0, keys: pop(1.0) }) }),
  19: bt(19, 'board', { jones: ['jones', 0, 'speak'] }, { q: sp('card', 0, 4.0, -1.0, { args: { l1: '"no reason to believe', l2: 'national security was compromised"', size: 34 }, s: 0.9, from: 1.0, keys: pop(1.0, 0.9) }) }),
  20: bt(20, 'city', { trump: ['trump', 0, 'speak'] }, { p: sp('podium', 0.4, 0, 0.4, { s: 1.0 }), q: sp('word', 2.6, 5.2, 0.2, { args: { text: '"unclear" if she was a spy', size: 34, color: '#fffaf0' }, from: 1.5, keys: pop(1.5) }) }),
  // ---------------- act 3: the fall
  21: bt(21, 'board', { jones: ['jones', -1.6, 'tense'], dir1: ['dir1', 1.6, 'tense'] }, { clk: sp('stopwatch', 4.6, TABLE, -1.2, { args: {}, s: 0.7 }) }),
  22: bt(22, 'board', { huang: ['huang', -3.4, 'calm', { z: 0 }] }, { c: chair(false, 3.6, { z: -1.8 }) }, { tl: [[1.0, 'huang', { walk: { steps: 7, dir: -1, cycle: 22 } }]], label: '11 Nov · resignation accepted' }),
  23: bt(23, 'card', {}, { pr: sp('card', 0, 0.8, 0, { args: { l1: 'NVIDIA · 12 Nov', l2: '"immeasurable contributions"', size: 40 }, s: 1.2, keys: [[0.4, { x: 9 }], [1.2, { x: 0 }], ...wob(4, 6)] }) }, { events: [2.6, 5.2, 7.0] }),
  24: bt(24, 'board', {}, { c: chair(false, 0, { z: -1.6 }), clk: sp('stopwatch', 2.6, TABLE, -1.2, { args: {}, s: 0.7 }) }, { shots: [{ t: 0, kind: 'medium' }] }),
  25: bt(25, 'board', { kress: ['kress', 0.4, 'speak', { z: 0 }] }, { np: sp('card', 0.4, 5.4, -0.2, { args: { l1: 'INTERIM CEO', l2: '', size: 34 }, s: 0.6, from: 2, keys: pop(2, 0.6) }) }),
  26: bt(26, 'board', { jones: ['jones', 0, 'speak'] }, { np: sp('card', 0, 5.2, -1.0, { args: { l1: 'FIRST-EVER BOARD CHAIR', l2: '', size: 32 }, s: 0.6, from: 2, keys: pop(2, 0.6) }) }),
  27: bt(27, 'trade', { big: ['bigsby', 2.4, 'shock'] }, { ch: sp('chart', -1.8, 1.0, -0.4, { args: { pts: [0.8, 0.78, 0.6, 0.55, 0.4], label: '−4% (Thu)' }, s: 0.9 }) }),
  28: bt(28, 'trade', { big: ['bigsby', 2.6, 'tense'] }, { st: sp('stack', -1.6, 0, -0.4, { args: n => ({ k: Math.max(2, 14 - Math.floor(n / 18)) }), s: 1.2 }), w: sp('word', -1.6, 4.4, -0.2, { args: { text: '$1.76T? (CNN)', size: 46 }, from: 1.5, keys: pop(1.5) }) }, { events: [2.0, 3.6, 5.2, 6.8] }),
  29: bt(29, 'city', { rita: ['rita', 2.6, 'speak'] }, { l: sp('letter', -1.6, 2.4, -1.0, { s: 1.2, keys: [[0.5, { x: -5, y: 4 }], [2.0, { x: -1.6, y: 2.4 }]] }), w: sp('word', -1.6, 4.6, -0.8, { args: { text: 'SUMMONED TO TESTIFY', size: 40 }, from: 2.4, keys: pop(2.4) }) }),
  // ---------------- act 4: the refusal
  30: bt(30, 'board', { dev: ['dev', 1.6, 'tense', { z: 0 }] }, { c: chair(false, -2.6, { z: -1.8 }) }),
  31: bt(31, 'board', { jones: ['jones', 0, 'speak'] }, { st: sp('stamp', 3.2, 2.6, -1.0, { args: { text: 'NOT RETURNING' }, s: 0.8, from: 3.0, keys: [[3.0, { s: 2, o: 0.2 }], [3.3, { s: 0.8, o: 1 }]] }) }, { label: '17 Nov', shots: [{ t: 0, kind: 'medium', on: ['jones', 's:st'] }] }),
  32: bt(32, 'board', { jones: ['jones', 1.4, 'speak'] }, { ph: sp('phone', -1.8, TABLE, -1.0, { args: { screen: '#cfe6ff' }, s: 0.9 }), w: sp('word', -1.8, 4.2, -1.0, { args: { text: 'earnings call', size: 36, color: '#fffaf0' }, from: 1, keys: pop(1) }) }),
  33: bt(33, 'office', { dev: ['dev', 2.6, 'type'] }, { web: sp('website', -1.2, 0.6, 0.2, { args: { title: 'Stand With Jensen', sub: 'an open letter to the board', btn: 'SIGN' }, s: 0.9, from: 1.2, keys: pop(1.2, 0.9) }) }, { setOpts: { penDesk: false } }),
  34: bt(34, 'office', { dev: ['dev', 2.6, 'speak'] }, { web: sp('website', -1.2, 0.6, 0.2, { args: { title: 'Stand With Jensen', sub: 'reinstate him during the investigation', btn: 'SIGN' }, s: 0.9 }) }, { setOpts: { penDesk: false } }),
  35: bt(35, 'card', {}, { c: sp('counter', 0, 1.0, 0, { s: 1.6, args: n => ({ text: Math.min(178000, Math.round((n / 150) ** 1.4 * 178000)).toLocaleString('en-US') + (n > 150 ? '+' : '') }) }), w: sp('word', 0, 3.4, 0.2, { args: { text: 'in four days (Wikipedia)', size: 36, ang: 0, color: '#fffaf0' }, from: 0.4, keys: pop(0.4) }) }, { events: [1.5, 3.0, 4.5, 6.0, 7.5] }),
  36: bt(36, 'card', {}, { c: sp('counter', 0, 1.0, 0, { s: 1.6, args: n => ({ text: Math.min(206000, Math.round(178000 + n * 280)).toLocaleString('en-US') + '+' }) }), w: sp('word', 0, 3.4, 0.2, { args: { text: 'later count (Fortune)', size: 36, ang: 0, color: '#fffaf0' }, from: 0.4, keys: pop(0.4) }) }, { events: [1.5, 3.0, 4.5, 6.0] }),
  37: bt(37, 'office', { dev: ['dev', 2.8, 'happy'] }, Object.fromEntries([0, 1, 2, 3, 4, 5].map(i => ['t' + i, sp('ticket', -3 + i * 1.0, 1.2 + (i % 2) * 0.5, 0.2, { args: { num: i === 5 ? '🚀' : '✎' }, s: 0.9, from: 0.4 + i * 0.6, keys: pop(0.4 + i * 0.6, 0.9) })])), { setOpts: { penDesk: false } }),
  38: bt(38, 'card', { chip: ['chip', 2.6, 'tense'] }, { box: sp('box', -1.4, 0, -0.2, { args: { label: 'VERIFIED?', sub: 'online signatures' }, s: 1.2 }), q: sp('word', -1.4, 2.6, 0, { args: { text: '?', size: 120, ang: 0 }, from: 1.6, keys: pop(1.6) }) }),
  // ---------------- act 5: the pressure
  39: bt(39, 'trade', { big: ['bigsby', 2.2, 'type'] }, { l: sp('letter', -1.6, 2.0, -0.2, { s: 1.2, from: 1, keys: pop(1, 1.2) }) }),
  40: bt(40, 'trade', { big: ['bigsby', 2.2, 'speak'] }, { q: sp('card', -1.8, 2.4, -0.2, { args: { l1: 'Gerstner & Baker (Reuters):', l2: '"a deliberate process"', size: 32 }, s: 0.8, from: 0.8, keys: [...pop(0.8, 0.8), [5.0, { x: -1.8 }], [6.6, { x: -9 }]] }) }),
  41: bt(41, 'board', { dir1: ['dir1', 1.6, 'shock'] }, { rp: sp('redphone', -1.4, TABLE, -1.0, { args: { ring: true }, s: 0.9 }) }),
  42: bt(42, 'city', { trump: ['trump', 1.6, 'phone'] }, { ph: sp('phone', -1.6, 2.2, 0.2, { args: { screen: '#cfe6ff' }, s: 1.2 }), w: sp('word', -1.6, 4.6, 0.2, { args: { text: 'Truth Social: rehire him', size: 36, color: '#fffaf0' }, from: 1.2, keys: pop(1.2) }) }, { label: 'Sunday' }),
  43: bt(43, 'city', { trump: ['trump', 2.4, 'speak'] }, { tv: sp('tv', -1.8, 0.4, 0, { args: { l1: '"the board has been', l2: 'reasonable"', tag: 'CNBC · MON' }, s: 0.9 }) }),
  44: bt(44, 'board', { dir1: ['dir1', -2.4, 'phone'], dir2: ['dir2', 2.4, 'phone'] }, { rp: sp('redphone', 0, TABLE, -1.0, { args: { ring: true }, s: 0.8 }) }, { label: 'Reported (The Verge)' }),
  45: bt(45, 'office', { rita: ['rita', 1.6, 'tense'] }, { s1: sp('newspaper', -2.0, 0.4, 0.2, { args: { l1: 'OPINION:', l2: 'a president and a board' }, s: 0.8, from: 0.6, keys: pop(0.6, 0.8) }) }, { setOpts: { penDesk: false } }),
  // ---------------- act 6: the return
  46: bt(46, 'board', { jones: ['jones', 0, 'vote'], dir1: ['dir1', -3, 'vote'], dir2: ['dir2', 3, 'vote'] }, { c: chair(true, -5.4), g: sp('gavel', 1.4, TABLE, -1.0, { s: 1, from: 6.4, keys: [[6.4, { r: 0 }], [6.7, { r: 20 }], [7.0, { r: 0 }]] }) }, { label: '23 Nov · unanimous' }),
  47: bt(47, 'board', { huang: ['huang', -3.4, 'happy', { z: 0, flip: false }] }, { q: sp('card', 2.6, 3.6, -1.0, { args: { l1: '"candor and ability', l2: 'to lead NVIDIA"', size: 34 }, s: 0.8, from: 1.4, keys: pop(1.4, 0.8) }) }, { tl: [[0.4, 'huang', { walk: { steps: 5, dir: 1, cycle: 22 } }]] }),
  48: bt(48, 'board', { jones: ['jones', 1.8, 'speak'] }, { rp: sp('redphone', -1.6, TABLE, -1.0, { args: { off: true }, s: 0.9 }), q: sp('card', -1.6, 4.4, -1.0, { args: { l1: '"input from senior levels of', l2: 'the United States government"', size: 32 }, s: 0.8, from: 1.4, keys: pop(1.4, 0.8) }) }),
  49: bt(49, 'trade', { big: ['bigsby', 2.4, 'happy'] }, { ch: sp('chart', -1.8, 1.0, -0.4, { args: { up: true, pts: [0.1, 0.12, 0.2, 0.75, 0.95], label: '+30% (CNN)' }, s: 0.9 }), tape: sp('fly', 2.4, 3.0, 0.2, { args: { k: 6, what: 'ticket' }, fx: true }) }),
  50: bt(50, 'trade', { big: ['bigsby', 2.4, 'tense'] }, { ch: sp('chart', -1.8, 1.0, -0.4, { args: { pts: [0.95, 0.9, 0.85, 0.8, 0.7], label: '−4.3% to −7.5%' }, s: 0.9 }) }),
  51: bt(51, 'trade', { big: ['bigsby', 2.6, 'shock'] }, { st: sp('stack', -1.6, 0, -0.4, { args: n => ({ k: Math.max(3, 12 - Math.floor(n / 22)) }), s: 1.2 }), w: sp('word', -1.6, 4.4, -0.2, { args: { text: '$300–450B (one estimate)', size: 40 }, from: 1.2, keys: pop(1.2) }) }, { events: [2.6, 4.2, 5.8] }),
  // ---------------- act 7: the questions
  52: bt(52, 'board', { huang: ['huang', -1.6, 'calm', { z: 0 }] }, { st: sp('stamp', 2.4, 2.4, 0.2, { args: { text: 'NOT EXONERATED' }, s: 0.75, from: 2.4, keys: [[2.4, { s: 2, o: 0.2 }], [2.7, { s: 0.75, o: 1 }]] }) }, { shots: [{ t: 0, kind: 'medium', on: ['huang', 's:st'] }] }),
  53: bt(53, 'board', { jones: ['jones', 1.8, 'tense'] }, { f: folder(0.6, { x: -1.6, args: { text: 'INVESTIGATION', sub: 'opened 8 Nov · no end date' } }) }),
  54: bt(54, 'card', {}, { a: sp('seal', -3, 0.4, 0, { args: { text: 'SEC' }, s: 1.0, from: 0.4, keys: pop(0.4) }), b: sp('seal', 0, 0.4, 0, { args: { text: 'FBI', color: '#3b3f4a' }, s: 1.0, from: 1.4, keys: pop(1.4) }), c: sp('seal', 3, 0.4, 0, { args: { text: 'CA AG', color: '#8e2b3a' }, s: 1.0, from: 2.4, keys: pop(2.4) }) }, { events: [4.0, 5.6, 7.2] }),
  55: bt(55, 'city', { blanche: ['blanche', 1.6, 'speak'] }, { tv: sp('tv', -2.0, 0.4, 0, { args: { l1: 'Cleared?', l2: '(no answer)', tag: 'FOX NEWS' }, s: 0.8 }) }),
  56: bt(56, 'city', { jeffries: ['jeffries', 1.4, 'angry'] }, { p: sp('podium', 1.8, 0, 0.4, { s: 1.0 }), q: sp('card', -2.4, 3.2, 0.2, { args: { l1: '"indefensible, irresponsible', l2: 'and incomprehensible"', size: 32 }, s: 0.8, from: 1.0, keys: pop(1.0, 0.8) }) }),
  57: bt(57, 'office', { dev: ['dev', -1.6, 'happy'], rita: ['rita', 1.8, 'calm'] }, {}, { setOpts: { penDesk: false } }),
  58: bt(58, 'board', {}, { c: chair(true, 0, { z: -1.6 }), a1: sp('arrow', -3.4, 3.0, -1.0, { args: { color: '#2c6fbe' }, s: 0.8, from: 0.6, keys: pop(0.6, 0.8) }), a2: sp('arrow', 3.4, 3.0, -1.0, { args: { color: '#e85d4a', ang: 180 }, s: 0.8, from: 1.8, keys: pop(1.8, 0.8) }),
    w: sp('word', 0, 5.6, -1.0, { args: { text: 'BOARD · STAFF · WASHINGTON', size: 40, ang: 0, color: '#1d1a24' }, from: 3.0, keys: pop(3.0) }) }, { shots: [{ t: 0, kind: 'medium' }], events: [4.6, 6.2, 7.8] }),
  59: bt(59, 'board', {}, { c: chair(true, 0, { z: -1.6 }), sh: sp('word', 0, 0.6, -0.4, { args: { text: 'precedent', size: 54, ang: 0, color: '#3b3f4a' }, from: 1, keys: pop(1) }) }, { shots: [{ t: 0, kind: 'medium' }], events: [2.6, 4.2, 5.8, 7.4] }),
  60: bt(60, 'card', { chip: ['chip', 2.8, 'tense'] }, { box: sp('box', -1.6, 0, -0.2, { args: { label: 'SUCCESSION PLAN', sub: '1 name only' }, s: 1.3 }) }),
  // ---------------- act 8: what we know
  61: bt(61, 'card', {}, { ck: sp('checklist', 0, 0.4, 0, { args: n => ({ items: [['Resignation (filing)', 1], ['Interim CEO (filing)', 1], ['Reinstated (filing)', 1]].slice(0, 1 + Math.floor(n / 60)) }), s: 1.1 }) }, { events: [2.0, 4.0, 5.6, 7.2] }),
  62: bt(62, 'card', {}, { ck: sp('checklist', 0, 0.4, 0, { args: n => ({ items: [['Spy claim: alleged', 2], ['Investigations: ongoing', 2], ['Cleared: no', 0]].slice(0, 1 + Math.floor(n / 60)) }), s: 1.1 }) }, { events: [2.0, 4.0, 5.6, 7.2] }),
  63: bt(63, 'board', { huang: ['huang', 0, 'static', { z: 0, face: 'neutral' }] }, { b: sp('word', 1.8, 5.6, 0.2, { args: { text: '…', size: 90, ang: 0 }, from: 1, keys: [...pop(1), ...wob(3, 4.6, 6.2, 7.8)] }) }, { tl: [[2.2, 'huang', { face: 'blink' }], [2.5, 'huang', { face: 'neutral' }], [5.4, 'huang', { face: 'blink' }], [5.7, 'huang', { face: 'neutral' }]] }),
  64: bt(64, 'card', {}, { cal: sp('calendar', 0, 0.4, 0, { args: n => ({ month: 'NOVEMBER', day: String(12 + Math.min(11, Math.floor(n / 18))) }), s: 1.4 }) }, { events: [1.2, 2.4, 3.6, 4.8, 6.0, 7.2] }),
  65: bt(65, 'board', { huang: ['huang', -4.6, 'calm', { z: 0, flip: false }] }, { c: chair(true, 1.2, { z: -1.6 }), f: folder(0.6, { x: 3.6 }) }, { title: ['11 DAYS', 'Allegations as reported · investigations ongoing'], titleAt: 6.2, shots: [{ t: 0, kind: 'wide' }, { t: 5.8, kind: 'medium', on: ['s:c', 's:f'] }] }),
};
