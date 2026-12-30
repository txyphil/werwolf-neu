// Werwolf – Server ohne Zusatzpakete. Start: node server.js
const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const PORT = process.env.PORT || 3000;
const PAUSE = Number(process.env.PAUSE_MS || 7000); // Scheinpause, wenn eine Rolle tot ist
const rooms = new Map();
const SEKUNDE = Number(process.env.SEKUNDE_MS || 1000);
const NIGHT = ['amor', 'liebende', 'beschuetzer', 'woelfe', 'seherin', 'hexe'];
const SPECIAL = { amor: 'Amor', seherin: 'Seherin', hexe: 'Hexe', beschuetzer: 'Beschützer', jaeger: 'Jäger',
  alter: 'Alter Mann', suendenbock: 'Sündenbock', buergermeister: 'Bürgermeister' };

// Spielerzahl: [Werwölfe, Sonderrollen]; der Rest sind Dorfbewohner
const BASE = ['amor', 'seherin', 'hexe', 'beschuetzer', 'jaeger'];
const PRESETS = { 10: [2, BASE], 11: [3, BASE], 12: [3, [...BASE, 'alter']], 13: [3, [...BASE, 'alter', 'buergermeister']],
  14: [4, [...BASE, 'alter', 'buergermeister']], 15: [4, Object.keys(SPECIAL)] };

const rand = n => crypto.randomInt(n);
const alive = r => r.players.filter(p => p.alive);
const byId = (r, id) => r.players.find(p => p.id === id);
const fail = msg => { throw new Error(msg); };

function newPlayer(r, name) {
  name = String(name || '').trim().slice(0, 20);
  if (!name) fail('Bitte gib einen Namen ein.');
  if (r.players.some(p => p.name.toLowerCase() === name.toLowerCase())) fail('Dieser Name ist schon vergeben.');
  const p = { id: crypto.randomUUID().slice(0, 8), token: crypto.randomUUID(), name, alive: true, role: null };
  r.players.push(p);
  return p;
}

function reset(r) {
  clearTimeout(r.timer);
  Object.assign(r, { phase: 'lobby', night: 0, lovers: [], seen: [], wolfVotes: {}, victim: null,
    poisoned: null, potions: { heal: true, poison: true }, witchStep: null, seerResult: null,
    votes: {}, tally: null, news: [], winner: null,
    chat: [], dchat: [], healed: null, burn: [], burned: false, deaths: null, guarded: null, oldHit: false, ready: [], last: null, hunter: null, after: null });
  r.players.forEach(p => { p.alive = true; p.role = null; });
}

const maxWolves = n => Math.max(1, Math.floor((n - 1) / 2));
// Der Erzähler spielt nicht mit
const seats = r => r.players.filter(p => p.id !== r.narratorId);
// Wer das Spiel weiterklickt: der Erzähler, sonst der Spielleiter
const leader = r => r.narratorId || r.hostId;
const wolfCount = r => r.cfg.wolves || (seats(r).length >= 12 ? 3 : seats(r).length >= 7 ? 2 : 1);

function start(r) {
  const n = seats(r).length;
  if (n < 4) fail('Ihr braucht mindestens 4 Spieler.');
  const wolves = wolfCount(r);
  const roles = [...Array(wolves).fill('Werwolf'), ...Object.keys(SPECIAL).filter(k => r.cfg[k]).map(k => SPECIAL[k])];
  if (wolves > maxWolves(n)) fail(`Bei ${n} Spielern sind höchstens ${maxWolves(n)} Werwölfe möglich.`);
  if (roles.length > n) fail('Zu viele Rollen für so wenige Spieler. Schalte eine Rolle aus.');
  reset(r);
  while (roles.length < n) roles.push('Dorfbewohner');
  for (let i = roles.length - 1; i > 0; i--) { const j = rand(i + 1); [roles[i], roles[j]] = [roles[j], roles[i]]; }
  seats(r).forEach((p, i) => p.role = roles[i]);
  if (r.narratorId) Object.assign(byId(r, r.narratorId), { role: 'Erzähler', alive: false });
  r.phase = 'rollen';
}

function beginNight(r) {
  r.night++;
  Object.assign(r, { victim: null, poisoned: null, wolfVotes: {}, news: [], votes: {}, tally: null, healed: null, burn: [], burned: false, deaths: null });
  advance(r, r.night === 1 ? 'amor' : 'beschuetzer');
}

// Abgewählte Rollen werden übersprungen
function present(r, phase) {
  const inGame = role => r.players.some(p => p.role === role);
  if (phase === 'amor' && !inGame('Amor')) phase = 'beschuetzer';
  if (phase === 'beschuetzer' && !inGame('Beschützer')) { r.guarded = null; phase = 'woelfe'; }
  if (phase === 'seherin' && !inGame('Seherin')) phase = 'hexe';
  if (phase === 'hexe' && !inGame('Hexe')) phase = 'morgen';
  return phase;
}

// Mit Erzähler schlafen alle, bis er das Zeichen gibt
function advance(r, phase) {
  phase = present(r, phase);
  if (!r.narratorId) return enter(r, phase);
  clearTimeout(r.timer);
  r.last = NIGHT.includes(r.phase) ? r.phase : null;
  r.pending = phase; r.phase = 'schlaf';
}

function enter(r, phase) {
  clearTimeout(r.timer);
  if (phase === 'morgen') return morning(r);
  r.phase = phase;
  r.seerResult = null;
  const has = role => alive(r).some(p => p.role === role);
  let idle = false;
  if (phase === 'amor') idle = !has('Amor');
  if (phase === 'seherin') idle = !has('Seherin');
  if (phase === 'beschuetzer') { idle = !has('Beschützer'); r.lastGuard = r.guarded; r.guarded = null; }
  if (phase === 'hexe') idle = !has('Hexe') || !((r.potions.heal && r.victim) || r.potions.poison);
  // Ohne Erzähler: kurze Pause, damit niemand merkt, dass eine Rolle tot ist
  if (idle && !r.narratorId) r.timer = setTimeout(() => next(r), PAUSE + rand(PAUSE / 2 + 1));
}

function next(r) {
  if (r.phase === 'amor' && !r.lovers.length) return advance(r, 'beschuetzer');
  const i = NIGHT.indexOf(r.phase);
  if (i < 0) return;
  advance(r, NIGHT[i + 1] || 'morgen');
}

// Vorlesetexte für die Toten, ohne zu verraten, wer in der Nacht dahintersteckt
const pick = list => list[rand(list.length)];
const AS = { Werwolf: 'ein Werwolf', Amor: 'Amor', Seherin: 'die Seherin', Hexe: 'die Hexe', 'Beschützer': 'der Beschützer',
  'Jäger': 'der Jäger', 'Alter Mann': 'der Alte Mann', 'Sündenbock': 'der Sündenbock', 'Bürgermeister': 'der Bürgermeister', Dorfbewohner: 'ein Dorfbewohner' };
const TEXTE = {
  nacht: [n => `Eine Tür bleibt heute Morgen verschlossen. Als die anderen sie aufbrechen, ist es still im Haus: ${n} hat die Nacht nicht überlebt.`,
    n => `Auf dem Dorfplatz fehlt jemand. Nach langem Suchen findet ihr ${n} leblos am Waldrand.`,
    n => `Ein Schrei reißt das Dorf aus dem Morgen. ${n} wird nie wieder die Augen öffnen.`],
  auch: [n => `Doch das ist noch nicht alles. Auch ${n} hat diese Nacht nicht überlebt.`,
    n => `Und nur ein paar Häuser weiter wartet der nächste Schrecken: Auch ${n} ist tot.`],
  dorf: [n => `Das Dorf hat ${n} verbannt. Niemand sagt ein Wort, während die letzte Glut verglimmt.`],
  bock: [n => `Die Stimmen standen gleich, und einer muss dafür büßen: ${n}, der Sündenbock, geht ins Feuer.`],
  jaeger: [n => `Mit letzter Kraft spannt der Jäger seinen Bogen. Der Pfeil fliegt durch die Luft und trifft ${n}.`],
  liebe: [(n, p) => `Doch ${n} und ${p} waren ein Liebespaar. Als ${n} vom Tod von ${p} erfährt, zerbricht ein Herz. ${n} will nicht allein weiterleben und folgt der großen Liebe in den Tod.`,
    (n, p) => `Da sinkt ${n} weinend auf die Knie. Niemand wusste, wie sehr ${n} an ${p} hing. Ohne die große Liebe hört auch dieses Herz auf zu schlagen.`]
};

function kill(r, id, cause, partner) {
  const p = byId(r, id);
  if (!p || !p.alive) return;
  p.alive = false;
  const kind = cause === 'nacht' && r.news.length ? 'auch' : cause;
  r.news.push(pick(TEXTE[kind])(p.name, partner) + (r.cfg.showRole ? ` ${p.name} war ${AS[p.role]}.` : ''));
  if (p.role === 'Jäger') r.hunter = p.id;
  if (r.lovers.includes(id)) kill(r, r.lovers.find(x => x !== id), 'liebe', p.name);
}

function checkWin(r) {
  const a = alive(r);
  const wolves = a.filter(p => p.role === 'Werwolf').length;
  if (!a.length) r.winner = 'Niemand hat überlebt.';
  else if (a.length === 2 && r.lovers.length && a.every(p => r.lovers.includes(p.id))) r.winner = 'Das Liebespaar gewinnt!';
  else if (!wolves) r.winner = 'Das Dorf gewinnt!';
  else if (wolves >= a.length - wolves) r.winner = 'Die Werwölfe gewinnen!';
  if (r.winner) { clearTimeout(r.timer); r.phase = 'ende'; }
}

// Stirbt der Jäger, schießt er zuerst, danach geht es weiter.
function finish(r, after) {
  if (r.hunter && alive(r).length) { clearTimeout(r.timer); r.after = after; r.phase = 'jaeger'; return; }
  r.hunter = null;
  r.phase = after;
  checkWin(r);
  if (r.phase !== 'tag') return;
  const wait = (r.cfg.discuss + 10) * SEKUNDE;
  r.voteAt = Date.now() + wait;
  if (!r.narratorId) r.timer = setTimeout(() => openVote(r), wait);
}

function morning(r) {
  clearTimeout(r.timer);
  r.news = [];
  const before = alive(r);
  let victim = r.victim;
  if (victim && victim === r.guarded) victim = null;
  const old = victim && byId(r, victim).role === 'Alter Mann';
  if (old && !r.oldHit) { r.oldHit = true; victim = null; }
  // Gift zuerst, damit es beim Alten Mann nicht untergeht
  if (r.poisoned) kill(r, r.poisoned, 'nacht');
  if (victim) kill(r, victim, 'nacht');
  if (!r.news.length) r.news.push('Alle Türen öffnen sich, eine nach der anderen. Ein Glück: In dieser Nacht ist niemand gestorben.');
  r.deaths = before.filter(p => !p.alive).map(p => p.id);
  finish(r, 'tag');
}

function openVote(r) {
  clearTimeout(r.timer);
  if (r.phase !== 'tag') return;
  r.votes = {}; r.phase = 'abstimmung';
}

function endVote(r) {
  const count = {};
  Object.entries(r.votes).forEach(([v, id]) => count[id] = (count[id] || 0) + (byId(r, v).role === 'Bürgermeister' ? 2 : 1));
  const max = Math.max(0, ...Object.values(count));
  const top = Object.keys(count).filter(id => count[id] === max);
  const name = id => byId(r, id).name;
  r.tally = Object.keys(count).sort((a, b) => count[b] - count[a]).map(id => ({ id, name: name(id), n: count[id],
    voters: r.cfg.showVoters ? Object.keys(r.votes).filter(v => r.votes[v] === id).map(name) : null }));
  r.news = []; r.burned = false; r.burn = []; r.deaths = null;
  // Der Sündenbock scheidet bei einer Abstimmung nur aus, wenn er an einem Unentschieden beteiligt ist
  const goat = top.length > 1 && top.map(id => byId(r, id)).find(p => p.role === 'Sündenbock');
  // Ins Feuer kommt nur die rausgewählte Karte, wer sonst noch stirbt, wird einfach grau
  if (top.length === 1 && byId(r, top[0]).role !== 'Sündenbock') { r.burn = [top[0]]; kill(r, top[0], 'dorf'); }
  else if (goat) { r.burn = [goat.id]; kill(r, goat.id, 'bock'); }
  else r.news.push('Lange sehen sich die Dorfbewohner an, doch sie werden sich nicht einig. Heute wird niemand ins Feuer geführt.');
  finish(r, 'ergebnis');
}

function target(r, id) {
  const t = byId(r, id);
  if (!t || !t.alive) fail('Diese Person kann nicht gewählt werden.');
  return t;
}

function act(r, me, b) {
  const host = () => { if (r.hostId !== me.id) fail('Das darf nur der Spielleiter.'); };
  const lead = () => { if (leader(r) !== me.id) fail(r.narratorId ? 'Das darf nur der Erzähler.' : 'Das darf nur der Spielleiter.'); };
  const lobbyMember = () => { host(); if (r.phase !== 'lobby') fail('Die Runde läuft schon.'); const p = byId(r, b.id); if (!p) fail('Diese Person ist nicht im Raum.'); return p; };
  const turn = (phase, role) => {
    if (r.phase !== phase || !me.alive || (role && me.role !== role)) fail('Du bist gerade nicht dran.');
  };
  const partner = r.lovers.includes(me.id) ? r.lovers.find(x => x !== me.id) : null;
  switch (b.type) {
    case 'start': host(); if (r.phase !== 'lobby') fail('Die Runde läuft schon.'); return start(r);
    case 'setHost': r.hostId = lobbyMember().id; return;
    case 'setNarrator': r.narratorId = b.id ? lobbyMember().id : (host(), r.phase === 'lobby' ? null : fail('Die Runde läuft schon.')); return;
    case 'go': lead(); if (r.phase !== 'schlaf') fail('Jetzt nicht möglich.'); return enter(r, r.pending);
    case 'settings': {
      host(); if (r.phase !== 'lobby') fail('Die Runde läuft schon.');
      if (typeof b.narrator === 'boolean') r.narratorId = b.narrator ? r.narratorId || me.id : null;
      if (Number.isInteger(b.wolves)) r.cfg.wolves = Math.min(Math.max(b.wolves, 1), 8);
      if ((b.discuss === 30 || (b.discuss % 60 === 0 && b.discuss >= 60 && b.discuss <= 600))) r.cfg.discuss = b.discuss;
      [...Object.keys(SPECIAL), 'showVoters', 'showRole'].forEach(k => { if (typeof b[k] === 'boolean') r.cfg[k] = b[k]; });
      return;
    }
    case 'preset': {
      host(); if (r.phase !== 'lobby') fail('Die Runde läuft schon.');
      const P = PRESETS[b.size];
      if (!P) fail('Diese Vorlage gibt es nicht.');
      r.cfg.wolves = P[0]; Object.keys(SPECIAL).forEach(k => r.cfg[k] = P[1].includes(k)); return;
    }
    case 'burn': lead(); if (!r.tally || !r.burn.length) fail('Jetzt nicht möglich.'); r.burned = true; return;
    case 'ready':
      if (r.phase !== 'rollen' || !seats(r).includes(me)) fail('Jetzt nicht möglich.');
      if (!r.ready.includes(me.id)) r.ready.push(me.id);
      return;
    case 'night':
      lead(); if (!['rollen', 'ergebnis'].includes(r.phase)) fail('Jetzt nicht möglich.');
      if (r.phase === 'rollen' && seats(r).some(p => !r.ready.includes(p.id))) fail('Noch nicht alle sind fertig.');
      return beginNight(r);
    case 'voteStart': lead(); if (r.phase !== 'tag') fail('Jetzt nicht möglich.'); openVote(r); return;
    case 'voteEnd': lead(); if (r.phase !== 'abstimmung') fail('Jetzt nicht möglich.'); return endVote(r);
    case 'skip':
      lead();
      if (r.phase === 'jaeger') { r.hunter = null; return finish(r, r.after); }
      if (!NIGHT.includes(r.phase)) fail('Jetzt nicht möglich.'); return next(r);
    case 'guard': {
      turn('beschuetzer', 'Beschützer');
      const t = target(r, b.id);
      if (t.id === r.lastGuard) fail('Nicht zweimal hintereinander dieselbe Person.');
      r.guarded = t.id; return next(r);
    }
    case 'shoot': {
      if (r.phase !== 'jaeger' || r.hunter !== me.id) fail('Du bist gerade nicht dran.');
      const t = target(r, b.id);
      r.hunter = null;
      kill(r, t.id, 'jaeger');
      return finish(r, r.after);
    }
    case 'again': lead(); return reset(r);
    case 'amor': {
      turn('amor', 'Amor');
      const ids = [...new Set(b.ids || [])];
      if (ids.length !== 2) fail('Wähle genau zwei Personen.');
      ids.forEach(id => target(r, id));
      r.lovers = ids; r.seen = []; return next(r);
    }
    case 'loveOk':
      turn('liebende');
      if (!partner) fail('Du bist gerade nicht dran.');
      if (!r.seen.includes(me.id)) r.seen.push(me.id);
      if (r.seen.length === 2) next(r);
      return;
    case 'wolf': {
      turn('woelfe', 'Werwolf');
      const t = target(r, b.id);
      if (t.role === 'Werwolf') fail('Diese Person kannst du nicht wählen.');
      r.wolfVotes[me.id] = t.id;
      const picks = alive(r).filter(p => p.role === 'Werwolf').map(p => r.wolfVotes[p.id]);
      if (picks.every(x => x && x === picks[0])) { r.victim = picks[0]; next(r); }
      return;
    }
    case 'chat': {
      turn('woelfe', 'Werwolf');
      const msg = String(b.text || '').trim().slice(0, 200);
      if (msg) r.chat = [...r.chat, { name: me.name, text: msg, night: r.night }].slice(-60);
      return;
    }
    case 'see': {
      turn('seherin', 'Seherin');
      if (r.seerResult) fail('Du hast schon eine Karte angesehen.');
      const t = target(r, b.id);
      if (t === me) fail('Deine eigene Karte kennst du schon.');
      r.seerResult = { id: t.id, name: t.name, role: t.role }; return;
    }
    case 'seeDone': turn('seherin', 'Seherin'); if (!r.seerResult) fail('Wähle zuerst eine Person.'); return next(r);
    case 'heal':
      turn('hexe', 'Hexe');
      if (!r.potions.heal || !r.victim || (b.id && b.id !== r.victim)) fail('Den Heiltrank kannst du nur auf das Opfer anwenden.');
      r.healed = r.victim; r.victim = null; r.potions.heal = false; return;
    case 'poison':
      turn('hexe', 'Hexe');
      if (!r.potions.poison) fail('Der Gifttrank ist verbraucht.');
      if (b.id === me.id) fail('Du kannst dich nicht selbst vergiften.');
      r.poisoned = target(r, b.id).id; r.potions.poison = false; return;
    case 'witchDone': turn('hexe', 'Hexe'); return next(r);
    case 'deadChat': {
      if (me.alive || r.phase === 'lobby') fail('Nur Tote dürfen hier schreiben.');
      const msg = String(b.text || '').trim().slice(0, 200);
      if (msg) r.dchat = [...r.dchat, { name: me.name, text: msg, night: r.night }].slice(-80);
      return;
    }
    case 'vote': {
      turn('abstimmung');
      const t = target(r, b.id);
      if (t === me || t.id === partner) fail('Diese Person kannst du nicht wählen.');
      r.votes[me.id] = t.id;
      if (alive(r).every(p => r.votes[p.id])) endVote(r);
      return;
    }
    default: fail('Unbekannte Aktion.');
  }
}

// Jeder Spieler bekommt nur das, was er wissen darf.
function view(r, me) {
  const narrator = r.narratorId === me.id;
  // Tote und Erzähler sehen alle Rollen (der Jäger erst nach seinem Schuss)
  const all = r.phase !== 'lobby' && (narrator || (!me.alive && me.id !== r.hunter));
  // Das Herz erscheint erst, wenn die Verliebten geweckt wurden
  const asleep = r.phase === 'amor' || (r.phase === 'schlaf' && ['amor', 'liebende'].includes(r.pending));
  const partner = !asleep && r.lovers.includes(me.id) ? byId(r, r.lovers.find(x => x !== me.id)) : null;
  const v = {
    code: r.code, phase: r.phase, night: r.night, news: r.news, winner: r.winner,
    // In der Lobby: wer einstellen darf. Im Spiel: wer weiterklickt.
    host: (r.phase === 'lobby' ? r.hostId : leader(r)) === me.id,
    cfg: { ...r.cfg, narrator: !!r.narratorId, wolves: wolfCount(r), maxWolves: 8 },
    narrator, narratorName: r.narratorId ? byId(r, r.narratorId).name : null,
    members: r.phase === 'lobby' ? r.players.map(p => ({ id: p.id, name: p.name, host: p.id === r.hostId, narrator: p.id === r.narratorId })) : undefined,
    me: { id: me.id, name: me.name, role: me.role, alive: me.alive },
    partner: partner && { id: partner.id, name: partner.name },
    players: seats(r).map(p => ({ id: p.id, name: p.name, alive: p.alive,
      role: r.phase === 'ende' || all || p === me || (!p.alive && r.cfg.showRole) || (me.role === 'Werwolf' && p.role === 'Werwolf') ? p.role : null }))
  };
  const ghost = !me.alive && !['lobby', 'ende', 'jaeger'].includes(r.phase);
  if (narrator && r.phase !== 'lobby') {
    Object.assign(v, { pending: r.phase === 'schlaf' ? r.pending : null, lovers: r.lovers, dead: r.dchat, chat: r.chat,
      ghost: NIGHT.includes(r.phase) || r.phase === 'schlaf' ? { victim: r.victim, poisoned: r.poisoned, guarded: r.guarded } : null });
  }
  if (r.phase === 'ende') v.lovers = r.lovers; // am Ende sieht jeder, wer verliebt war
  if (r.phase === 'rollen') {
    v.ready = r.ready.includes(me.id);
    if (v.host) v.readyIds = r.ready;
  }
  if (narrator) v.last = r.last;
  if (r.phase === 'tag') v.secondsLeft = Math.max(0, Math.ceil((r.voteAt - Date.now()) / SEKUNDE));
  if (r.tally && ['ergebnis', 'ende', 'jaeger'].includes(r.phase)) Object.assign(v, { tally: r.tally, burn: r.burn, burned: r.burned });
  if (r.phase === 'jaeger') v.hunter = r.hunter;
  if (r.deaths && !r.tally && ['tag', 'ende', 'jaeger'].includes(r.phase)) v.deaths = r.deaths;
  if (r.phase === 'beschuetzer' && me.role === 'Beschützer') v.lastGuard = r.lastGuard;
  if (r.phase === 'liebende') v.loveSeen = r.seen.includes(me.id);
  if (r.phase === 'woelfe' && ((me.role === 'Werwolf' && me.alive) || ghost))
    v.wolfVotes = Object.entries(r.wolfVotes).map(([w, t]) => `${byId(r, w).name} → ${byId(r, t).name}`);
  if (r.phase === 'woelfe' && me.role === 'Werwolf' && me.alive) v.chat = r.chat;
  if (ghost) { // Tote lesen mit und sehen, wen es in der Nacht erwischt
    v.chat = r.chat;
    if (NIGHT.includes(r.phase) || r.phase === 'schlaf') v.ghost = { victim: r.victim, poisoned: r.poisoned, guarded: r.guarded };
  }
  if (!me.alive && r.phase !== 'lobby') v.dead = r.dchat;
  if (r.phase === 'seherin' && me.role === 'Seherin') v.seerResult = r.seerResult;
  if (r.phase === 'hexe' && me.role === 'Hexe' && me.alive)
    v.witch = { victim: r.victim || r.healed, healed: !!r.healed, poisoned: r.poisoned,
      canHeal: r.potions.heal && !!r.victim, canPoison: r.potions.poison };
  if (r.phase === 'abstimmung') { v.voted = r.votes[me.id] || null; v.voteCount = Object.keys(r.votes).length; }
  return v;
}

function handle(url, b) {
  if (url === '/api/create') {
    let code;
    do code = Array.from({ length: 5 }, () => 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'[rand(32)]).join('');
    while (rooms.has(code));
    const r = { code, players: [], cfg: { wolves: null, amor: true, seherin: true, hexe: true, beschuetzer: false, jaeger: false, alter: false, suendenbock: false, buergermeister: false, discuss: 60, showVoters: false, showRole: true } };
    reset(r);
    const p = newPlayer(r, b.name);
    r.hostId = p.id;
    r.narratorId = b.narrator ? p.id : null;
    rooms.set(code, r);
    r.used = Date.now();
    return { code, token: p.token };
  }
  const r = rooms.get(String(b.code || '').trim().toUpperCase());
  if (!r) fail('Diesen Raum gibt es nicht.');
  r.used = Date.now();
  if (url === '/api/join') {
    if (r.phase !== 'lobby') fail('Die Runde läuft schon.');
    if (seats(r).length >= 18) fail('Der Raum ist voll.');
    return { code: r.code, token: newPlayer(r, b.name).token };
  }
  const me = r.players.find(p => p.token === b.token);
  if (!me) fail('Du bist nicht in diesem Raum.');
  if (url === '/api/action') act(r, me, b);
  else if (url !== '/api/state') fail('Unbekannte Adresse.');
  return view(r, me);
}

http.createServer((req, res) => {
  const send = (status, type, body) => { res.writeHead(status, { 'Content-Type': type, 'Cache-Control': 'no-store' }); res.end(body); };
  if (req.method === 'GET' && /^\/karte-[a-z]+\.jpg$/.test(req.url)) { // eigene Kartenbilder, falls vorhanden
    const file = path.join(__dirname, req.url.slice(1));
    return fs.existsSync(file) ? send(200, 'image/jpeg', fs.readFileSync(file)) : send(404, 'text/plain', '');
  }
  if (req.method === 'GET' && req.url === '/wald.jpg') { // eigenes Hintergrundfoto, falls vorhanden
    const photo = path.join(__dirname, 'wald.jpg');
    return fs.existsSync(photo) ? send(200, 'image/jpeg', fs.readFileSync(photo)) : send(404, 'text/plain', '');
  }
  if (req.method === 'GET') return send(200, 'text/html; charset=utf-8', fs.readFileSync(path.join(__dirname, 'index.html')));
  let raw = '';
  req.on('data', c => { raw += c; if (raw.length > 5000) req.destroy(); });
  req.on('end', () => {
    try { send(200, 'application/json', JSON.stringify(handle(req.url, JSON.parse(raw || '{}') || {}))); }
    catch (e) { send(400, 'application/json', JSON.stringify({ error: e.message })); }
  });
}).listen(PORT, () => console.log('Werwolf läuft auf Port ' + PORT));

setInterval(() => { for (const [c, r] of rooms) if (Date.now() - r.used > 6 * 3600e3) { clearTimeout(r.timer); rooms.delete(c); } }, 600e3).unref();
