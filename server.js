// Werwolf – Server ohne Zusatzpakete. Start: node server.js
const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const PORT = process.env.PORT || 3000;
const PAUSE = Number(process.env.PAUSE_MS || 7000); // Scheinpause, wenn eine Rolle tot ist
const SEKUNDE = Number(process.env.SEKUNDE_MS || 1000);
const rooms = new Map();

// ---------- Rollen ----------
const SPECIAL = {
  amor: 'Amor', seherin: 'Seherin', hexe: 'Hexe', beschuetzer: 'Beschützer', jaeger: 'Jäger', alter: 'Alter Mann', suendenbock: 'Sündenbock',
  fuchs: 'Fuchs', seele: 'Reine Seele', lehrerin: 'Lehrerin', schlossherr: 'Schlossherr',
  weiss: 'Weißer Werwolf', schatten: 'Schattenwolf', wolfsseher: 'Wolfsseher', albtraum: 'Albtraumwolf', schamane: 'Schamanenwolf', schutzwolf: 'Schutzwolf', rache: 'Rachewolf',
  jester: 'Jester', floete: 'Flötenspieler', wolfshund: 'Wolfshund', alchimist: 'Alchimist', falle: 'Fallensteller', illusion: 'Illusionist',
  totengraeber: 'Totengräber', nachtwaechter: 'Nachtwächter', doppel: 'Doppelgänger', leser: 'Gedankenleser', wildkind: 'Wildes Kind'
};
const WOLF_KEYS = ['weiss', 'schatten', 'wolfsseher', 'albtraum', 'schamane', 'schutzwolf', 'rache'];
const WOLF_ROLES = ['Werwolf', ...WOLF_KEYS.map(k => SPECIAL[k])];
const OPTIONS = ['hauptmann', 'events', 'showVoters', 'showRole'];

// Spielerzahl: [Werwölfe, Sonderrollen]; der Rest sind Dorfbewohner
const BASE = ['amor', 'seherin', 'hexe', 'beschuetzer', 'jaeger'];
const PRESETS = { 10: [2, BASE], 11: [3, BASE], 12: [3, [...BASE, 'alter']], 13: [3, [...BASE, 'alter', 'fuchs']],
  14: [4, [...BASE, 'alter', 'fuchs']], 15: [4, [...BASE, 'alter', 'fuchs', 'suendenbock']] };

// ---------- Die Nacht, in Aufrufreihenfolge ----------
const first = r => r.night === 1, even = r => r.night % 2 === 0, odd = r => r.night % 2 === 1;
const step = (key, role, name, say, zu, more) => ({ key, role, name, say, zu, ...more });
const STEPS = [
  step('amor', 'Amor', 'Amor', 'Amor, öffne deine Augen! Wähle zwei Bewohner aus, die sich ineinander verlieben sollen.', 'Deine Pfeile haben ihr Ziel gefunden. Schließe deine Augen.', { when: first }),
  step('liebende', 'Amor', 'Verliebte', 'Ihr zwei, öffnet eure Augen! Ihr seid von nun an verliebt. Egal, was passiert, eure Schicksale sind miteinander verbunden.', 'Schließt wieder eure Augen.', { when: r => first(r) && r.lovers.length === 2 }),
  step('wildkind', 'Wildes Kind', 'Wildes Kind', 'Wildes Kind, öffne deine Augen! Wähle dein Vorbild.', 'Du hast dein Vorbild gewählt. Schließe deine Augen.', { when: first }),
  step('doppel', 'Doppelgänger', 'Doppelgänger', 'Doppelgänger, öffne deine Augen! Wähle die Person, deren Leben du einmal weiterführen wirst.', 'Deine Wahl steht fest. Schließe deine Augen.', { when: first }),
  step('wolfshund', 'Wolfshund', 'Wolfshund', 'Wolfshund, öffne deine Augen! Entscheide jetzt: Gehörst du zum Dorf oder zum Rudel?', 'Deine Entscheidung steht fest. Schließe deine Augen.', { when: first }),
  step('illusionist', 'Illusionist', 'Illusionist', 'Illusionist, öffne deine Augen! Möchtest du in dieser Nacht zwei Bewohner vertauschen?', 'Das Trugbild steht. Schließe deine Augen.'),
  step('alchimist', 'Alchimist', 'Alchimist', 'Alchimist, öffne deine Augen! Möchtest du deinen Trank benutzen und eine Fähigkeit für diese Nacht lähmen?', 'Stell deine Flasche weg. Schließe deine Augen.'),
  step('beschuetzer', 'Beschützer', 'Beschützer', 'Beschützer, öffne deine Augen! Wähle einen Bewohner aus, den du diese Nacht vor den Werwölfen beschützen möchtest.', 'Dein Schutz ist gewählt. Schließe deine Augen.'),
  step('falle', 'Fallensteller', 'Fallensteller', 'Fallensteller, öffne deine Augen! Möchtest du deine Falle aufstellen?', 'Die Spuren sind verwischt. Schließe deine Augen.'),
  step('floete', 'Flötenspieler', 'Flötenspieler', 'Flötenspieler, öffne deine Augen! Spiel dein Lied und verzaubere zwei Bewohner.', 'Die Melodie verklingt. Schließe deine Augen.'),
  step('woelfe', 'Werwolf', 'Werwölfe', 'Werwölfe, öffnet eure Augen! Sucht euch gemeinsam ein Opfer aus, das ihr diese Nacht angreifen wollt.', 'Euer Opfer steht fest. Schließt wieder eure Augen.', { when: () => true }),
  step('weiss', 'Weißer Werwolf', 'Weißer Werwolf', 'Weißer Werwolf, öffne deine Augen! Möchtest du einen aus dem eigenen Rudel reißen?', 'Schließe deine Augen.', { when: even }),
  step('schutzwolf', 'Schutzwolf', 'Schutzwolf', 'Schutzwolf, öffne deine Augen! Welchen Wolf beschützt du heute Nacht?', 'Schließe deine Augen.'),
  step('albtraum', 'Albtraumwolf', 'Albtraumwolf', 'Albtraumwolf, öffne deine Augen! Wem schickst du einen Albtraum?', 'Schließe deine Augen.'),
  step('schamane', 'Schamanenwolf', 'Schamanenwolf', 'Schamanenwolf, öffne deine Augen! Wen zeichnest du mit dem Mal des Wolfes?', 'Schließe deine Augen.', { when: odd }),
  step('wolfsseher', 'Wolfsseher', 'Wolfsseher', 'Wolfsseher, öffne deine Augen! Wessen Rolle willst du erfahren?', 'Schließe deine Augen.'),
  step('seherin', 'Seherin', 'Seherin', 'Seherin, öffne deine Augen! Wähle einen Bewohner aus und finde heraus, welche Rolle sich hinter seinem Gesicht versteckt.', 'Du hast die Wahrheit erfahren. Schließe deine Augen.'),
  step('fuchs', 'Fuchs', 'Fuchs', 'Fuchs, öffne deine Augen! Schnüffle an einem Bewohner und seinen beiden Nachbarn.', 'Deine Nase hat gesprochen. Schließe deine Augen.'),
  step('totengraeber', 'Totengräber', 'Totengräber', 'Totengräber, öffne deine Augen! Welches Grab willst du öffnen?', 'Schütte das Grab wieder zu. Schließe deine Augen.', { when: even }),
  step('hexe', 'Hexe', 'Hexe', 'Hexe, öffne deine Augen! Die Werwölfe haben in dieser Nacht ihr Opfer ausgesucht. Möchtest du dieses Opfer mit deinem Heiltrank retten? Oder möchtest du jemanden mit deinem Gifttrank töten?', 'Deine Entscheidung steht fest. Schließe deine Augen.'),
  step('nachtwaechter', 'Nachtwächter', 'Nachtwächter', 'Nachtwächter, öffne deine Augen! Bei wem schaust du nach, ob er wach war?', 'Lösch deine Laterne. Schließe deine Augen.'),
];
const STEP = Object.fromEntries(STEPS.map(s => [s.key, s]));
const NIGHT = STEPS.map(s => s.key);
const present = (r, s) => !(nightIs(r, 'friednacht') && ['woelfe', 'weiss'].includes(s.key)) && (s.when ? s.when(r) : true) && (s.key === 'woelfe' || s.key === 'liebende' || r.players.some(p => p.startRole === s.role || p.role === s.role));

// ---------- Ereigniskarten ----------
const day = (key, title, weight, text) => ({ key, title, weight, text });
const DAY_EVENTS = [
  day('normal', 'Ein ganz normaler Tag', 16, 'Es passiert nichts. Die normalen Regeln gelten.'),
  day('gestaendnis', 'Geständnis', 5, '{n} muss die eigene Rollenkarte offenlegen.'),
  day('geisterstimme', 'Geisterstimme', 5, '{n} ist tot und darf heute trotzdem mit abstimmen.'),
  day('vertrauensperson', 'Vertrauensperson', 7, 'Jeder nennt jemanden, dem er vertraut. Wer am häufigsten genannt wird, ist heute vor der Hinrichtung geschützt.'),
  day('auferstehung', 'Auferstehung', 2, '{n} kehrt aus dem Reich der Toten zurück.'),
  day('seuche', 'Seuche', 6, '{n} ist krank und verliert heute das Stimmrecht.'),
  day('amnesie', 'Amnesie', 5, 'Jemand im Dorf vergisst für immer die eigene Sonderfähigkeit.'),
  day('schweigen', 'Schweigepflicht', 8, 'Während der Abstimmung darf heute niemand sprechen.'),
  day('doppelt', 'Doppelte Hinrichtung', 4, 'Heute sterben die zwei Spieler mit den meisten Stimmen.'),
  day('friedlich', 'Friedlicher Tag', 6, 'Heute wird niemand hingerichtet.'),
  day('geheim', 'Geheime Abstimmung', 8, 'Heute erfährt niemand, wer wen gewählt hat.'),
  day('worte', 'Letzte Worte', 8, 'Jeder darf vor der Abstimmung nur noch einen einzigen Satz sagen.'),
  day('revolution', 'Revolution', 4, 'Der Hauptmann verliert sein Amt. Das Dorf wählt neu.'),
  day('duell', 'Duell', 6, '{n} müssen sich verteidigen. Nur gegen diese beiden darf gestimmt werden.'),
  day('zufall', 'Zufallsjustiz', 5, 'Bei Stimmengleichstand entscheidet heute das Los.'),
  day('begnadigung', 'Begnadigung', 4, 'Der Hauptmann darf die heutige Hinrichtung verhindern.'),
  day('nachbarn', 'Nachbarschaftsstreit', 5, 'Jeder darf nur gegen einen seiner lebenden Sitznachbarn stimmen.'),
];
const NIGHT_EVENTS = [
  day('vollmond', 'Vollmond', 20, 'Eine ganz normale Nacht.'),
  day('blutmond', 'Blutmond', 5, 'Die Werwölfe dürfen in dieser Nacht zwei Opfer wählen.'),
  day('friednacht', 'Friedliche Nacht', 8, 'Die Werwölfe dürfen in dieser Nacht niemanden töten.'),
  day('nebel', 'Nebel', 9, 'Die Seherin kann in dieser Nacht niemanden überprüfen.'),
  day('magisch', 'Magische Nacht', 9, 'Die Seherin darf in dieser Nacht zwei Spieler überprüfen.'),
  day('wunder', 'Wunderheilung', 10, 'Die Hexe erhält ihren verbrauchten Heiltrank zurück.'),
  day('fluch', 'Fluch der Hexe', 8, 'Die Hexe darf in dieser Nacht keine Tränke benutzen.'),
  day('engel', 'Schutzengel', 10, 'Das Los schützt heimlich jemanden vor den Werwölfen.'),
  day('dunkel', 'Dunkle Magie', 8, 'Der Beschützer verliert für diese Nacht seine Fähigkeit.'),
  day('unruhig', 'Unruhige Wölfe', 8, 'Die Werwölfe haben nur zehn Sekunden Zeit für ihre Wahl.'),
];
const nightIs = (r, key) => !!r.nightEvent && r.nightEvent.key === key;
const today = (r, key) => !!r.event && r.event.key === key;

const rand = n => crypto.randomInt(n);
const pick = list => list[rand(list.length)];
const shuffle = a => { for (let i = a.length - 1; i > 0; i--) { const j = rand(i + 1); [a[i], a[j]] = [a[j], a[i]]; } return a; };
const alive = r => r.players.filter(p => p.alive);
const byId = (r, id) => r.players.find(p => p.id === id);
const fail = msg => { throw new Error(msg); };
const has = (r, role) => alive(r).find(p => p.role === role && !p.lost);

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
  Object.assign(r, { phase: 'lobby', night: 0, lovers: [], seen: [], wolfVotes: {}, victims: [], poisoned: null, healed: [],
    potions: { heal: true, poison: true }, seerResult: null, result: null, votes: {}, tally: null, news: [], winner: null,
    chat: [], dchat: [], lchat: [], burn: [], burned: false, deaths: null, guarded: null, lastGuard: null, oldHit: false, ready: [], last: null,
    hunter: null, shooters: [], after: null, succ: null, captain: null, elected: false, used: {}, idol: {}, twin: {}, notes: {},
    swap: null, trap: null, enchanted: [], marked: [], whiteKill: null, wolfGuard: null, nightmare: null, blocked: [], woke: [],
    blood: false, nextNight: null, nightEvent: null, angel: null, looks: [], duel: null, onlyVoters: null, nextVoters: null, goat: null, asks: [], event: null, eventDue: false, banned: [], teacherUsed: false, noVote: [], ghostVoter: null, shield: null, trusts: {},
    castleUsed: false, condemned: null, tied: [], mind: null });
  r.players.forEach(p => Object.assign(p, { alive: true, role: null, startRole: null, wolf: false, open: false, lost: false }));
}

// Der Erzähler spielt nicht mit
const seats = r => r.players.filter(p => p.id !== r.narratorId);
// Wer das Spiel weiterklickt: der Erzähler, sonst der Spielleiter
const leader = r => r.narratorId || r.hostId;
const specialWolves = r => WOLF_KEYS.filter(k => r.cfg[k]).length;
const wolfCount = r => r.cfg.wolves ?? Math.max(0, (seats(r).length >= 12 ? 3 : seats(r).length >= 7 ? 2 : 1) - specialWolves(r));

function start(r) {
  const n = seats(r).length;
  if (n < 4) fail('Ihr braucht mindestens 4 Spieler.');
  const plain = wolfCount(r), wolves = plain + specialWolves(r);
  if (wolves < 1) fail('Ihr braucht mindestens einen Werwolf.');
  if (wolves > Math.max(1, Math.floor((n - 1) / 2))) fail(`Bei ${n} Spielern sind höchstens ${Math.max(1, Math.floor((n - 1) / 2))} Werwölfe möglich.`);
  const roles = [...Array(plain).fill('Werwolf'), ...Object.keys(SPECIAL).filter(k => r.cfg[k]).map(k => SPECIAL[k])];
  if (roles.length > n) fail('Zu viele Rollen für so wenige Spieler. Schalte eine Rolle aus.');
  reset(r);
  while (roles.length < n) roles.push('Dorfbewohner');
  shuffle(roles);
  seats(r).forEach((p, i) => Object.assign(p, { role: roles[i], startRole: roles[i], wolf: WOLF_ROLES.includes(roles[i]), open: roles[i] === 'Reine Seele' }));
  if (r.narratorId) Object.assign(byId(r, r.narratorId), { role: 'Erzähler', alive: false });
  r.phase = 'rollen';
}

function beginNight(r) {
  r.night++;
  Object.assign(r, { victims: [], poisoned: null, healed: [], wolfVotes: {}, news: [], votes: {}, tally: null, burn: [], burned: false, deaths: null,
    swap: null, whiteKill: null, wolfGuard: null, woke: [], event: null, eventDue: false, banned: [], noVote: [], ghostVoter: null, shield: null, mind: null,
    blocked: r.nightmare ? [r.nightmare] : [], nightmare: null, lastGuard: r.guarded, guarded: null,
    nightEvent: r.nextNight, nextNight: null, angel: null, duel: null, onlyVoters: r.nextVoters, nextVoters: null, goat: null, asks: [] });
  if (nightIs(r, 'blutmond')) r.blood = true;
  if (nightIs(r, 'wunder')) r.potions.heal = true;
  if (nightIs(r, 'engel')) r.angel = pick(alive(r)).id;
  advance(r, 0);
}

// Nächster Schritt der Nacht ab Position i
function advance(r, i) {
  const s = STEPS.slice(i).find(s => present(r, s));
  const phase = s ? s.key : 'morgen';
  if (!r.narratorId) return enter(r, phase);
  clearTimeout(r.timer);
  r.last = NIGHT.includes(r.phase) ? r.phase : null;
  r.pending = phase; r.phase = 'schlaf';
}
const next = r => { const i = NIGHT.indexOf(r.phase); if (i >= 0) advance(r, i + 1); };

// Wer in diesem Schritt wach ist
function actors(r, key) {
  if (key === 'woelfe') return alive(r).filter(p => p.wolf);
  if (key === 'liebende') return r.lovers.map(id => byId(r, id)).filter(p => p.alive);
  return alive(r).filter(p => p.role === STEP[key].role);
}

function enter(r, phase) {
  clearTimeout(r.timer);
  if (phase === 'morgen') return morning(r);
  r.phase = phase; r.seerResult = null; r.looks = []; r.result = null;
  if (phase === 'woelfe' && nightIs(r, 'unruhig')) { r.voteAt = Date.now() + 10 * SEKUNDE; r.timer = setTimeout(() => rush(r), 10 * SEKUNDE); }
  // Ohne Erzähler: kurze Pause, damit niemand merkt, dass eine Rolle tot ist
  if (!actors(r, phase).length && !r.narratorId) r.timer = setTimeout(() => next(r), PAUSE + rand(Math.floor(PAUSE / 2) + 1));
}

// Unruhige Wölfe: Nach zehn Sekunden zählt, was bis dahin gewählt wurde
function rush(r) {
  if (r.phase !== 'woelfe') return;
  const count = {};
  Object.values(r.wolfVotes).flat().forEach(id => count[id] = (count[id] || 0) + 1);
  r.victims = shuffle(Object.keys(count)).sort((a, b) => count[b] - count[a]).slice(0, r.blood ? 2 : 1).map(id => swapped(r, id));
  next(r);
}

// Warum jemand seine Fähigkeit gerade nicht nutzen kann
function reason(r, p, key) {
  if (p.lost) return 'Du hast deine Fähigkeit vergessen.';
  if (key === 'seherin' && nightIs(r, 'nebel')) return 'Dichter Nebel: Heute Nacht kannst du niemanden überprüfen.';
  if (key === 'hexe' && nightIs(r, 'fluch')) return 'Ein Fluch liegt auf dir: Heute Nacht wirken deine Tränke nicht.';
  if (key === 'beschuetzer' && nightIs(r, 'dunkel')) return 'Dunkle Magie: Heute Nacht kannst du niemanden beschützen.';
  if (NIGHT.includes(key) && r.blocked.includes(p.id)) return 'Deine Fähigkeit ist in dieser Nacht blockiert.';
  if (['illusionist', 'alchimist', 'falle'].includes(key) && r.used[p.id]) return 'Deine Fähigkeit ist verbraucht.';
  if (key === 'fuchs' && r.used[p.id]) return 'Deine Spürnase hat dich verlassen.';
  if (key === 'totengraeber' && !seats(r).some(x => !x.alive)) return 'Noch liegt niemand im Grab.';
  if (key === 'schutzwolf' && !alive(r).some(x => x.wolf && x !== p)) return 'Es gibt keinen anderen Wolf mehr.';
  if (key === 'weiss' && !alive(r).some(x => x.wolf && x !== p)) return 'Es gibt keinen anderen Wolf mehr.';
  if (key === 'floete' && !alive(r).some(x => x !== p && !r.enchanted.includes(x.id))) return 'Alle sind bereits verzaubert.';
  return null;
}

// Allgemeine Fähigkeiten: was man antippt und was dann passiert
const living = r => alive(r).map(p => p.id);
const others = (r, me) => living(r).filter(id => id !== me.id);
const ABILITY = {
  wildkind: { text: 'Wer ist dein Vorbild? Stirbt es, wirst du zum Werwolf.', button: 'Als Vorbild wählen', targets: others, run: (r, me, [t]) => { r.idol[me.id] = t; } },
  doppel: { text: 'Wen suchst du dir aus? Stirbt diese Person, übernimmst du ihre Rolle.', button: 'Wählen', targets: others, run: (r, me, [t]) => { r.twin[me.id] = t; } },
  wolfshund: { text: 'Zu wem gehörst du? Das lässt sich nicht mehr ändern.', choices: [{ id: 'dorf', label: 'Ich bleibe beim Dorf' }, { id: 'wolf', label: 'Ich schließe mich den Werwölfen an' }],
    run: (r, me, _, choice) => { me.wolf = choice === 'wolf'; } },
  illusionist: { text: 'Vertausche zwei Spieler: Alles, was heute Nacht den einen treffen soll, trifft den anderen. Nur einmal pro Spiel.', count: 2, pass: 'Nicht jetzt', button: 'Vertauschen', targets: r => living(r),
    run: (r, me, ids) => { r.swap = ids; r.used[me.id] = true; } },
  alchimist: { text: 'Wessen Fähigkeit lähmst du für diese Nacht? Nur einmal pro Spiel.', pass: 'Trank behalten', button: 'Trank einsetzen', targets: others,
    run: (r, me, [t]) => { r.blocked.push(t); r.used[me.id] = true; } },
  falle: { text: 'Bei wem stellst du die Falle auf? Sie bleibt dort für den Rest des Spiels.', pass: 'Noch warten', button: 'Falle aufstellen', targets: r => living(r),
    run: (r, me, [t]) => { r.trap = swapped(r, t); r.used[me.id] = true; } },
  floete: { text: 'Wen verzauberst du? Sind alle anderen verzaubert, gewinnst du.', count: (r, me) => Math.min(2, ABILITY.floete.targets(r, me).length), button: 'Verzaubern',
    targets: (r, me) => others(r, me).filter(id => !r.enchanted.includes(id)), run: (r, me, ids) => { r.enchanted.push(...ids.map(t => swapped(r, t))); } },
  weiss: { text: 'Welchen Werwolf reißt du?', pass: 'Keinen', button: 'Reißen', targets: (r, me) => alive(r).filter(p => p.wolf && p !== me).map(p => p.id),
    run: (r, me, [t]) => { r.whiteKill = swapped(r, t); } },
  schutzwolf: { text: 'Welchen Werwolf beschützt du heute Nacht?', button: 'Beschützen', targets: (r, me) => alive(r).filter(p => p.wolf && p !== me).map(p => p.id),
    run: (r, me, [t]) => { r.wolfGuard = swapped(r, t); } },
  albtraum: { text: 'Wessen Fähigkeit fällt in der nächsten Nacht aus?', pass: 'Niemanden', button: 'Albtraum schicken', targets: others, run: (r, me, [t]) => { r.nightmare = swapped(r, t); } },
  schamane: { text: 'Wen zeichnest du? Die Seherin wird in dieser Person einen Werwolf sehen.', pass: 'Niemanden', button: 'Zeichnen',
    targets: r => alive(r).filter(p => !p.wolf).map(p => p.id), run: (r, me, [t]) => { r.marked.push(swapped(r, t)); } },
  wolfsseher: { text: 'Wessen Rolle willst du erfahren?', button: 'Ansehen', targets: others,
    run: (r, me, [t]) => `${byId(r, t).name} ist: ${byId(r, swapped(r, t)).role}.` },
  fuchs: { text: 'Tippe jemanden an. Du prüfst diese Person und ihre beiden Nachbarn.', button: 'Schnüffeln', targets: r => living(r),
    run: (r, me, [t]) => {
      const list = seats(r).filter(p => p.alive), i = list.findIndex(p => p.id === swapped(r, t));
      const three = [...new Set([-1, 0, 1].map(d => list[(i + d + list.length) % list.length]))];
      if (three.some(p => p.wolf)) return `Bei ${byId(r, t).name} und den Nachbarn riechst du mindestens einen Werwolf!`;
      r.used[me.id] = true;
      return `Bei ${byId(r, t).name} und den Nachbarn ist kein Werwolf. Deine Spürnase ist jetzt verloren.`;
    } },
  totengraeber: { text: 'Welches Grab öffnest du?', button: 'Grab öffnen', targets: r => seats(r).filter(p => !p.alive).map(p => p.id),
    run: (r, me, [t]) => `${byId(r, t).name} war zu Beginn: ${byId(r, t).startRole}.` },
  nachtwaechter: { text: 'Bei wem schaust du nach?', button: 'Nachsehen', targets: others,
    run: (r, me, [t]) => `${byId(r, t).name} ${r.woke.includes(swapped(r, t)) ? 'war in dieser Nacht wach.' : 'hat bisher geschlafen.'}` },
};
// Der Illusionist vertauscht die Ziele
const swapped = (r, id) => !r.swap ? id : id === r.swap[0] ? r.swap[1] : id === r.swap[1] ? r.swap[0] : id;

// Wie die Seherin jemanden sieht
function seenRole(r, p) {
  if (p.role === 'Schattenwolf') return 'Dorfbewohner';
  if (r.marked.includes(p.id)) return 'Werwolf';
  return p.wolf && !WOLF_ROLES.includes(p.role) ? 'Werwolf' : p.role;
}

// Vorlesetexte für die Toten, ohne zu verraten, wer in der Nacht dahintersteckt
const AS = { Werwolf: 'ein Werwolf', Amor: 'Amor', Seherin: 'die Seherin', Hexe: 'die Hexe', 'Beschützer': 'der Beschützer',
  'Jäger': 'der Jäger', 'Alter Mann': 'der Alte Mann', 'Sündenbock': 'der Sündenbock', Dorfbewohner: 'ein Dorfbewohner',
  Fuchs: 'der Fuchs', 'Reine Seele': 'die Reine Seele', Lehrerin: 'die Lehrerin', Schlossherr: 'der Schlossherr', 'Weißer Werwolf': 'der Weiße Werwolf',
  Schattenwolf: 'der Schattenwolf', Wolfsseher: 'der Wolfsseher', Albtraumwolf: 'der Albtraumwolf', Schamanenwolf: 'der Schamanenwolf', Schutzwolf: 'der Schutzwolf',
  Rachewolf: 'der Rachewolf', Jester: 'der Narr', 'Flötenspieler': 'der Flötenspieler', Wolfshund: 'der Wolfshund', Alchimist: 'der Alchimist',
  Fallensteller: 'der Fallensteller', Illusionist: 'der Illusionist', 'Totengräber': 'der Totengräber', 'Nachtwächter': 'der Nachtwächter',
  'Doppelgänger': 'der Doppelgänger', Gedankenleser: 'der Gedankenleser', 'Wildes Kind': 'das Wilde Kind' };
const TEXTE = {
  nacht: [n => `Eine Tür bleibt heute Morgen verschlossen. Als die anderen sie aufbrechen, ist es still im Haus: ${n} hat die Nacht nicht überlebt.`,
    n => `Auf dem Dorfplatz fehlt jemand. Nach langem Suchen findet ihr ${n} leblos am Waldrand.`,
    n => `Ein Schrei reißt das Dorf aus dem Morgen. ${n} wird nie wieder die Augen öffnen.`],
  auch: [n => `Doch das ist noch nicht alles. Auch ${n} hat diese Nacht nicht überlebt.`,
    n => `Und nur ein paar Häuser weiter wartet der nächste Schrecken: Auch ${n} ist tot.`],
  dorf: [n => `Das Dorf hat ${n} verbannt. Niemand sagt ein Wort, während die letzte Glut verglimmt.`],
  bock: [n => `Die Stimmen standen gleich, und einer muss dafür büßen: ${n}, der Sündenbock, geht ins Feuer.`],
  jaeger: [n => `Mit letzter Kraft spannt der Jäger seinen Bogen. Der Pfeil fliegt durch die Luft und trifft ${n}.`],
  rache: [n => `Noch im Sterben schlägt der Wolf die Zähne ein letztes Mal zu und reißt ${n} mit in den Tod.`],
  liebe: [(n, p) => `Doch ${n} und ${p} waren ein Liebespaar. Als ${n} vom Tod von ${p} erfährt, zerbricht ein Herz. ${n} will nicht allein weiterleben und folgt der großen Liebe in den Tod.`,
    (n, p) => `Da sinkt ${n} weinend auf die Knie. Niemand wusste, wie sehr ${n} an ${p} hing. Ohne die große Liebe hört auch dieses Herz auf zu schlagen.`]
};
const note = (r, id, msg) => (r.notes[id] ||= []).push(msg);

function kill(r, id, cause, partner) {
  const p = byId(r, id);
  if (!p || !p.alive) return;
  p.alive = false;
  const kind = cause === 'nacht' && r.news.length ? 'auch' : cause;
  r.news.push(pick(TEXTE[kind])(p.name, partner) + (r.cfg.showRole ? ` ${p.name} war ${AS[p.role]}.` : ''));
  if ((p.role === 'Jäger' || p.role === 'Rachewolf') && !p.lost) r.shooters.push(p.id);
  if (r.captain === p.id) { r.captain = null; r.succ = p.id; }
  alive(r).forEach(x => {
    if (x.role === 'Wildes Kind' && r.idol[x.id] === p.id && !x.wolf && !x.lost) { x.wolf = true; note(r, x.id, '🐺 Dein Vorbild ist tot. Du bist jetzt ein Werwolf!'); }
    if (x.role === 'Doppelgänger' && r.twin[x.id] === p.id && !x.lost) {
      Object.assign(x, { role: p.role, wolf: p.wolf });
      note(r, x.id, `🪞 ${p.name} ist tot. Du übernimmst die Rolle: ${p.role}.`);
    }
  });
  if (r.lovers.includes(id)) kill(r, r.lovers.find(x => x !== id), 'liebe', p.name);
}

function checkWin(r) {
  const a = alive(r);
  const wolves = a.filter(p => p.wolf);
  const flute = has(r, 'Flötenspieler');
  if (!a.length) r.winner = 'Niemand hat überlebt.';
  else if (a.length === 2 && r.lovers.length && a.every(p => r.lovers.includes(p.id))) r.winner = 'Das Liebespaar gewinnt!';
  else if (flute && a.every(p => p === flute || r.enchanted.includes(p.id))) r.winner = 'Der Flötenspieler gewinnt!';
  else if (!wolves.length) r.winner = 'Das Dorf gewinnt!';
  else if (wolves.length >= a.length - wolves.length)
    r.winner = wolves.length === 1 && wolves[0].role === 'Weißer Werwolf' ? 'Der Weiße Werwolf gewinnt!' : 'Die Werwölfe gewinnen!';
  if (r.winner) { clearTimeout(r.timer); r.phase = 'ende'; }
  return !!r.winner;
}

// Erst schießen Jäger und Rachewolf, dann wird geprüft, ob jemand gewonnen hat, dann geht es weiter
function finish(r, after) {
  clearTimeout(r.timer);
  r.after = after;
  if (r.goat) { r.phase = 'bock'; return; } // der Sündenbock hat das letzte Wort
  if (r.shooters.length && alive(r).length) { r.hunter = r.shooters[0]; r.phase = 'jaeger'; return; }
  r.shooters = []; r.hunter = null;
  if (checkWin(r)) return;
  if (r.succ) { r.phase = 'nachfolge'; return; }
  if (after === 'tag') return openDay(r);
  r.phase = after;
}

function morning(r) {
  clearTimeout(r.timer);
  r.news = [];
  const before = alive(r);
  const safe = id => r.wolfGuard === id && byId(r, id).wolf;
  // Gift zuerst, damit es beim Alten Mann nicht untergeht
  if (r.poisoned && !safe(r.poisoned)) kill(r, r.poisoned, 'nacht');
  if (r.whiteKill && !safe(r.whiteKill)) kill(r, r.whiteKill, 'nacht');
  for (const id of r.victims) {
    const v = byId(r, id);
    if (id === r.guarded || id === r.angel || !v.alive) continue;
    if (r.trap === id) {
      const prey = alive(r).filter(p => p.wolf && !safe(p.id) && p !== v), wolf = prey.length && pick(prey);
      if (wolf) kill(r, wolf.id, 'nacht');
      continue;
    }
    if (v.role === 'Alter Mann' && !v.lost && !r.oldHit) { r.oldHit = true; continue; }
    kill(r, id, 'nacht');
  }
  if (!r.news.length) r.news.push('Alle Türen öffnen sich, eine nach der anderen. Ein Glück: In dieser Nacht ist niemand gestorben.');
  if (r.onlyVoters) r.news.push(`Der Sündenbock hat es so bestimmt: Heute darf nur abstimmen: ${r.onlyVoters.map(id => byId(r, id).name).join(', ')}.`);
  r.blood = false;
  r.deaths = before.filter(p => !p.alive).map(p => p.id);
  finish(r, 'tag');
}

// ---------- Der Tag ----------
function discussion(r) {
  r.phase = 'tag';
  const wait = (r.cfg.discuss + 10) * SEKUNDE;
  r.voteAt = Date.now() + wait;
  clearTimeout(r.timer);
  if (!r.narratorId && !r.eventDue) r.timer = setTimeout(() => openVote(r), wait);
}
function openDay(r) {
  if (r.cfg.hauptmann && !r.elected) { r.phase = 'wahl'; r.votes = {}; return; }
  r.eventDue = !!r.cfg.events && r.night >= 2 && !r.event;
  discussion(r);
}
const tally = votes => Object.values(votes).reduce((c, id) => (c[id] = (c[id] || 0) + 1, c), {});
const leaders = count => { const max = Math.max(0, ...Object.values(count)); return Object.keys(count).filter(id => count[id] === max); };

function endElection(r) {
  const top = leaders(tally(r.votes)).filter(id => byId(r, id).alive);
  r.captain = top.length ? pick(top) : pick(alive(r)).id;
  r.elected = true; r.votes = {};
  openDay(r);
}

// Nur Karten, die gerade auch etwas bewirken können
function drawFrom(cards, pool) {
  const deck = cards.filter(e => !(e.key in pool) || pool[e.key]);
  let n = rand(deck.reduce((s, e) => s + e.weight, 0));
  return deck.find(x => (n -= x.weight) < 0);
}
function draw(r) {
  r.eventDue = false;
  const dead = seats(r).filter(p => !p.alive), living = alive(r);
  const gifted = living.filter(p => !['Dorfbewohner', 'Werwolf', 'Reine Seele'].includes(p.role) && !p.lost);
  const who = {
    gestaendnis: living.filter(p => !p.open), geisterstimme: dead, seuche: living, amnesie: gifted,
    auferstehung: dead.filter(p => !p.wolf && !['Flötenspieler', 'Jester'].includes(p.role))
  };
  const captain = r.captain && byId(r, r.captain);
  const pool = { duell: living.length >= 3, nachbarn: living.length >= 4, doppelt: living.length >= 4,
    revolution: !!(captain && captain.alive), begnadigung: !!(captain && captain.alive) };
  Object.keys(who).forEach(k => pool[k] = who[k].length > 0);
  const e = drawFrom(DAY_EVENTS, pool);
  const p = who[e.key] && pick(who[e.key]);
  let text = e.text.replace('{n}', p ? p.name : '');
  if (e.key === 'duell') {
    const two = shuffle([...living]).slice(0, 2);
    r.duel = two.map(x => x.id); text = e.text.replace('{n}', two.map(x => x.name).join(' und '));
  }
  r.event = { key: e.key, title: e.title, text };
  if (e.key === 'gestaendnis') p.open = true;
  if (e.key === 'geisterstimme') r.ghostVoter = p.id;
  if (e.key === 'seuche') r.noVote = [p.id];
  if (e.key === 'amnesie') { p.lost = true; note(r, p.id, '🧠 Amnesie: Du hast deine Sonderfähigkeit für immer vergessen.'); }
  if (e.key === 'auferstehung') {
    p.alive = true;
    r.lovers = r.lovers.includes(p.id) ? [] : r.lovers;
  }
  if (e.key === 'vertrauensperson') { clearTimeout(r.timer); r.trusts = {}; r.phase = 'vertrauen'; return; }
  if (e.key === 'revolution') { clearTimeout(r.timer); r.captain = null; r.elected = false; r.votes = {}; r.phase = 'wahl'; return; }
  discussion(r); // jetzt läuft die Diskussionszeit
}
function drawNight(r) {
  const holds = role => !!has(r, role);
  const pool = { nebel: holds('Seherin'), magisch: holds('Seherin'), fluch: holds('Hexe'),
    wunder: holds('Hexe') && !r.potions.heal, dunkel: holds('Beschützer') };
  const e = drawFrom(NIGHT_EVENTS, pool);
  r.nextNight = { key: e.key, title: e.title, text: e.text };
}
const nightDue = r => !!r.cfg.events && r.phase === 'ergebnis' && !r.nextNight;
function endTrust(r) {
  const top = leaders(tally(r.trusts));
  r.shield = top.length ? pick(top) : null;
  if (r.shield) r.event = { ...r.event, text: `${byId(r, r.shield).name} genießt das meiste Vertrauen und ist heute vor der Hinrichtung geschützt.` };
  discussion(r);
}

// Wer heute grundsätzlich eine Stimme hat
function hasVoice(r, p) {
  if (r.onlyVoters) return p.alive && r.onlyVoters.includes(p.id);
  if (p.id === r.ghostVoter) return true;
  return p.alive && !r.noVote.includes(p.id) && !r.banned.includes(p.id) && !(p.role === 'Lehrerin' && r.banned.length);
}
// Gegen wen jemand stimmen darf
function voteTargets(r, me) {
  const partner = r.lovers.includes(me.id) ? r.lovers.find(x => x !== me.id) : null;
  let list = alive(r).filter(p => p !== me && p.id !== partner).map(p => p.id);
  if (r.duel) list = list.filter(id => r.duel.includes(id));
  if (today(r, 'nachbarn') && me.alive) {
    const ring = alive(r), i = ring.indexOf(me);
    const near = [-1, 1].map(d => ring[(i + d + ring.length) % ring.length].id);
    list = list.filter(id => near.includes(id));
  }
  return list;
}
const mayVote = (r, p) => hasVoice(r, p) && voteTargets(r, p).length > 0;
const voters = r => seats(r).filter(p => mayVote(r, p));

function noVoteDay(r, text) {
  r.tally = null; r.burn = []; r.deaths = null; r.news = [text];
  finish(r, 'ergebnis');
}
function openVote(r) {
  clearTimeout(r.timer);
  if (r.phase !== 'tag') return;
  if (r.eventDue) draw(r);
  if (r.phase !== 'tag') return;
  clearTimeout(r.timer);
  r.votes = {};
  if (today(r, 'friedlich')) return noVoteDay(r, 'Ein friedlicher Tag: Heute brennt kein Lagerfeuer. Niemand wird hingerichtet.');
  if (!voters(r).length) return noVoteDay(r, 'Niemand hat heute eine Stimme. Die Abstimmung fällt aus.');
  r.phase = 'abstimmung';
}

function endVote(r) {
  const count = {};
  Object.entries(r.votes).forEach(([v, id]) => count[id] = (count[id] || 0) + (v === r.captain ? 2 : 1));
  const top = leaders(count);
  const name = id => byId(r, id).name;
  const open = r.cfg.showVoters && !today(r, 'geheim');
  r.tally = Object.keys(count).sort((a, b) => count[b] - count[a]).map(id => ({ id, name: name(id), n: count[id],
    voters: open ? Object.keys(r.votes).filter(v => r.votes[v] === id).map(name) : null }));
  r.mind = Object.entries(r.votes).map(([v, id]) => `${name(v)} → ${name(id)}`);
  r.news = []; r.burned = false; r.burn = []; r.deaths = null;
  if (today(r, 'doppelt') && top.length) {
    const two = shuffle(Object.keys(count)).sort((a, b) => count[b] - count[a]).slice(0, 2);
    return condemn(r, two, 'dorf');
  }
  // Der Sündenbock scheidet bei einer Abstimmung nur aus, wenn er an einem Unentschieden beteiligt ist
  const isGoat = p => p.role === 'Sündenbock' && !p.lost;
  const goat = top.length > 1 && top.map(id => byId(r, id)).find(isGoat);
  if (goat) return condemn(r, [goat.id], 'bock');
  if (top.length === 1 && !isGoat(byId(r, top[0]))) return condemn(r, top, 'dorf');
  if (top.length > 1 && today(r, 'zufall')) {
    const lot = pick(top);
    r.news.push(`Die Stimmen standen gleich. Das Los fällt auf ${name(lot)}.`);
    return condemn(r, [lot], 'dorf');
  }
  // Bei Gleichstand entscheidet der Hauptmann
  const cap = r.captain && byId(r, r.captain);
  if (top.length > 1 && cap && cap.alive && hasVoice(r, cap)) { r.tied = top; r.phase = 'stich'; return; }
  nobody(r);
}
function nobody(r) {
  r.news.push('Lange sehen sich die Dorfbewohner an, doch sie werden sich nicht einig. Heute wird niemand ins Feuer geführt.');
  finish(r, 'ergebnis');
}
function condemn(r, ids, cause) {
  if (ids.includes(r.shield)) {
    r.news.push(`${byId(r, r.shield).name} steht unter dem Schutz des Vertrauens und wird nicht ins Feuer geführt.`);
    ids = ids.filter(id => id !== r.shield);
  }
  if (!ids.length) return finish(r, 'ergebnis');
  const captain = r.captain && byId(r, r.captain), lord = has(r, 'Schlossherr');
  r.asks = [];
  if (today(r, 'begnadigung') && captain && captain.alive) r.asks.push({ who: captain.id, kind: 'hauptmann' });
  if (lord && !r.castleUsed) r.asks.push({ who: lord.id, kind: 'schloss' });
  r.condemned = { ids, cause };
  if (r.asks.length) { r.phase = 'gnade'; return; }
  execute(r, ids, cause);
}
function execute(r, ids, cause) {
  let jester = false;
  r.asks = [];
  r.burn = ids.filter(id => byId(r, id).alive); // ins Feuer kommen nur die rausgewählten Karten
  for (const id of r.burn) {
    const p = byId(r, id);
    if (!p.alive) continue;
    if (p.role === 'Jester' && !p.lost) jester = true;
    if (cause === 'bock' && !p.lost) r.goat = id;
    kill(r, id, cause);
  }
  if (jester) { r.goat = null; r.winner = 'Der Narr gewinnt!'; r.phase = 'ende'; return; }
  finish(r, 'ergebnis');
}

function target(r, id) {
  const t = byId(r, id);
  if (!t || !t.alive) fail('Diese Person kann nicht gewählt werden.');
  return t;
}
const clean = text => String(text || '').trim().slice(0, 200);

function act(r, me, b) {
  const host = () => { if (r.hostId !== me.id) fail('Das darf nur der Spielleiter.'); };
  const lead = () => { if (leader(r) !== me.id) fail(r.narratorId ? 'Das darf nur der Erzähler.' : 'Das darf nur der Spielleiter.'); };
  const lobby = () => { if (r.phase !== 'lobby') fail('Die Runde läuft schon.'); };
  const lobbyMember = () => { host(); lobby(); const p = byId(r, b.id); if (!p) fail('Diese Person ist nicht im Raum.'); return p; };
  const phase = (...list) => { if (!list.includes(r.phase)) fail('Jetzt nicht möglich.'); };
  const turn = (ph, role) => {
    if (r.phase !== ph || !me.alive || (role && me.role !== role)) fail('Du bist gerade nicht dran.');
    const why = role && ph !== 'woelfe' && reason(r, me, ph);
    if (why) fail(why);
    if (!r.woke.includes(me.id)) r.woke.push(me.id);
  };
  const partner = r.lovers.includes(me.id) ? r.lovers.find(x => x !== me.id) : null;

  switch (b.type) {
    case 'start': host(); lobby(); return start(r);
    case 'setHost': r.hostId = lobbyMember().id; return;
    case 'setNarrator': if (b.id) r.narratorId = lobbyMember().id; else { host(); lobby(); r.narratorId = null; } return;
    case 'leave': {
      lobby();
      r.players = r.players.filter(p => p !== me);
      if (r.narratorId === me.id) r.narratorId = null;
      if (!r.players.length) rooms.delete(r.code);
      else if (r.hostId === me.id) r.hostId = r.players[0].id;
      return;
    }
    case 'settings': {
      host(); lobby();
      if (typeof b.narrator === 'boolean') r.narratorId = b.narrator ? r.narratorId || me.id : null;
      if (Number.isInteger(b.wolves)) r.cfg.wolves = Math.min(Math.max(b.wolves, 0), 8);
      if ((b.discuss === 30 || (b.discuss % 60 === 0 && b.discuss >= 60 && b.discuss <= 600))) r.cfg.discuss = b.discuss;
      [...Object.keys(SPECIAL), ...OPTIONS].forEach(k => { if (typeof b[k] === 'boolean') r.cfg[k] = b[k]; });
      return;
    }
    case 'preset': {
      host(); lobby();
      const P = PRESETS[b.size];
      if (!P) fail('Diese Vorlage gibt es nicht.');
      r.cfg.wolves = P[0]; Object.keys(SPECIAL).forEach(k => r.cfg[k] = P[1].includes(k)); return;
    }
    case 'ready':
      if (r.phase !== 'rollen' || !seats(r).includes(me)) fail('Jetzt nicht möglich.');
      if (!r.ready.includes(me.id)) r.ready.push(me.id);
      return;
    case 'night':
      lead(); phase('rollen', 'ergebnis');
      if (r.phase === 'rollen' && seats(r).some(p => !r.ready.includes(p.id))) fail('Noch nicht alle sind fertig.');
      if (nightDue(r)) fail('Zieht zuerst die Ereigniskarte für die Nacht.');
      return beginNight(r);
    case 'go': lead(); phase('schlaf'); return enter(r, r.pending);
    case 'again': lead(); return reset(r);
    case 'burn': lead(); if (!r.tally || !r.burn.length) fail('Jetzt nicht möglich.'); r.burned = true; return;
    case 'drawNight': lead(); phase('ergebnis'); if (!nightDue(r)) fail('Für diese Nacht liegt schon eine Karte da.'); return drawNight(r);
    case 'draw': lead(); phase('tag'); if (!r.eventDue) fail('Heute gibt es keine Karte mehr.'); return draw(r);
    case 'voteStart': lead(); phase('tag'); if (r.eventDue) fail('Zieht zuerst die Ereigniskarte.'); return openVote(r);
    case 'voteEnd': lead(); phase('abstimmung'); return endVote(r);
    case 'electEnd': lead(); phase('wahl'); return endElection(r);
    case 'trustEnd': lead(); phase('vertrauen'); return endTrust(r);
    case 'skip':
      lead();
      if (r.phase === 'jaeger') { r.shooters.shift(); return finish(r, r.after); }
      if (r.phase === 'nachfolge') { r.captain = pick(alive(r)).id; r.succ = null; return finish(r, r.after); }
      if (r.phase === 'stich') return nobody(r);
      if (r.phase === 'gnade') return execute(r, r.condemned.ids, r.condemned.cause);
      if (r.phase === 'bock') { r.goat = null; return finish(r, r.after); }
      if (!NIGHT.includes(r.phase)) fail('Jetzt nicht möglich.');
      if (r.phase === 'amor') r.lovers = r.lovers.length ? r.lovers : [];
      return next(r);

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
    case 'guard': {
      turn('beschuetzer', 'Beschützer');
      const t = target(r, b.id);
      if (t.id === r.lastGuard) fail('Nicht zweimal hintereinander dieselbe Person.');
      r.guarded = swapped(r, t.id); return next(r);
    }
    case 'wolf': {
      if (r.phase !== 'woelfe' || !me.alive || !me.wolf) fail('Du bist gerade nicht dran.');
      if (!r.woke.includes(me.id)) r.woke.push(me.id);
      const need = r.blood ? Math.min(2, alive(r).length) : 1;
      const ids = [...new Set(b.ids || [b.id])];
      if (ids.length !== need) fail(need === 2 ? 'Blutmond: Wählt zwei Opfer.' : 'Wählt genau ein Opfer.');
      ids.forEach(id => target(r, id));
      r.wolfVotes[me.id] = ids.sort();
      const picks = alive(r).filter(p => p.wolf).map(p => r.wolfVotes[p.id] && r.wolfVotes[p.id].join());
      if (picks.every(x => x && x === picks[0])) { r.victims = r.wolfVotes[me.id].map(id => swapped(r, id)); next(r); }
      return;
    }
    case 'see': {
      turn('seherin', 'Seherin');
      if (r.looks.length >= (nightIs(r, 'magisch') ? 2 : 1)) fail('Du hast schon eine Karte angesehen.');
      const t = target(r, b.id);
      if (t === me) fail('Deine eigene Karte kennst du schon.');
      r.seerResult = { id: t.id, name: t.name, role: seenRole(r, byId(r, swapped(r, t.id))) };
      r.looks.push(r.seerResult); return;
    }
    case 'seeDone': turn('seherin', 'Seherin'); if (!r.seerResult) fail('Wähle zuerst eine Person.'); return next(r);
    case 'heal': {
      turn('hexe', 'Hexe');
      const id = b.id || r.victims[0];
      if (!r.potions.heal || !r.victims.includes(id)) fail('Den Heiltrank kannst du nur auf ein Opfer anwenden.');
      r.victims = r.victims.filter(x => x !== id); r.healed.push(id); r.potions.heal = false; return;
    }
    case 'poison':
      turn('hexe', 'Hexe');
      if (!r.potions.poison) fail('Der Gifttrank ist verbraucht.');
      if (b.id === me.id) fail('Du kannst dich nicht selbst vergiften.');
      r.poisoned = swapped(r, target(r, b.id).id); r.potions.poison = false; return;
    case 'witchDone': turn('hexe', 'Hexe'); return next(r);

    case 'ability': {
      const a = ABILITY[r.phase];
      if (!a) fail('Du bist gerade nicht dran.');
      turn(r.phase, STEP[r.phase].role);
      if (r.result) fail('Du hast schon gewählt.');
      let ids = [...new Set(b.ids || [])];
      if (a.choices) { if (!a.choices.some(c => c.id === b.choice)) fail('Bitte wähle eine Möglichkeit.'); }
      else {
        const need = typeof a.count === 'function' ? a.count(r, me) : a.count || 1, ok = a.targets(r, me);
        if (ids.length !== need || ids.some(id => !ok.includes(id))) fail(need === 1 ? 'Wähle eine Person.' : `Wähle ${need} Personen.`);
      }
      const result = a.run(r, me, ids, b.choice);
      if (typeof result === 'string') { r.result = result; return; }
      return next(r);
    }
    // Schritt beenden: nach einem Ergebnis, beim Verzichten oder wenn die Fähigkeit ausfällt
    case 'abilityDone': {
      if (!NIGHT.includes(r.phase) || !me.alive || me.role !== STEP[r.phase].role) fail('Du bist gerade nicht dran.');
      const a = ABILITY[r.phase];
      if (!r.result && !reason(r, me, r.phase) && !(a && a.pass)) fail('Du musst erst wählen.');
      return next(r);
    }
    case 'shoot': {
      if (r.phase !== 'jaeger' || r.hunter !== me.id) fail('Du bist gerade nicht dran.');
      const t = target(r, b.id);
      r.shooters.shift();
      kill(r, t.id, me.role === 'Rachewolf' ? 'rache' : 'jaeger');
      return finish(r, r.after);
    }
    case 'successor': {
      if (r.phase !== 'nachfolge' || r.succ !== me.id) fail('Du bist gerade nicht dran.');
      r.captain = target(r, b.id).id; r.succ = null;
      return finish(r, r.after);
    }
    case 'elect': {
      turn('wahl');
      r.votes[me.id] = target(r, b.id).id;
      if (alive(r).every(p => r.votes[p.id])) endElection(r);
      return;
    }
    case 'trust': {
      turn('vertrauen');
      if (b.id === me.id) fail('Wähle jemand anderen.');
      r.trusts[me.id] = target(r, b.id).id;
      if (alive(r).every(p => r.trusts[p.id])) endTrust(r);
      return;
    }
    case 'ban': {
      turn('tag', 'Lehrerin');
      const ids = [...new Set(b.ids || [])];
      if (me.lost || r.banned.length) fail('Heute nicht möglich.');
      if (ids.length !== 2 || ids.includes(me.id)) fail('Wähle genau zwei andere Personen.');
      ids.forEach(id => target(r, id));
      r.banned = ids; return;
    }
    case 'vote': {
      if (r.phase !== 'abstimmung' || !mayVote(r, me)) fail('Du darfst gerade nicht abstimmen.');
      const t = target(r, b.id);
      if (!voteTargets(r, me).includes(t.id)) fail('Diese Person kannst du nicht wählen.');
      r.votes[me.id] = t.id;
      if (voters(r).every(p => r.votes[p.id])) endVote(r);
      return;
    }
    case 'decide': {
      if (r.phase !== 'stich' || r.captain !== me.id || !r.tied.includes(b.id)) fail('Du bist gerade nicht dran.');
      return condemn(r, [b.id], 'dorf');
    }
    case 'pardon': {
      const ask = r.asks[0];
      if (r.phase !== 'gnade' || !me.alive || !ask || ask.who !== me.id) fail('Du bist gerade nicht dran.');
      let { ids, cause } = r.condemned;
      if (!b.yes) { r.asks.shift(); return r.asks.length ? undefined : execute(r, ids, cause); }
      if (ask.kind === 'hauptmann') {
        r.asks = [];
        r.news.push('Der Hauptmann hebt die Hand: Heute wird niemand hingerichtet.');
        return finish(r, 'ergebnis');
      }
      r.castleUsed = true;
      const saved = ids.includes(b.id) ? b.id : ids[0];
      ids = ids.filter(id => id !== saved);
      r.news.push(`Im letzten Moment hebt der Schlossherr die Hand. ${byId(r, saved).name} wird begnadigt und darf leben.`);
      if (!ids.length) { r.asks = []; return finish(r, 'ergebnis'); }
      return execute(r, ids, cause);
    }
    // Der Sündenbock bestimmt, wer am nächsten Tag abstimmen darf
    case 'goat': {
      if (r.phase !== 'bock' || r.goat !== me.id) fail('Du bist gerade nicht dran.');
      const ids = [...new Set(b.ids || [])];
      if (!ids.length) fail('Wähle mindestens eine Person.');
      ids.forEach(id => target(r, id));
      r.nextVoters = ids; r.goat = null;
      r.news.push(`Der Sündenbock spricht sein letztes Wort: Morgen darf nur abstimmen: ${ids.map(id => byId(r, id).name).join(', ')}.`);
      return finish(r, r.after);
    }

    case 'chat': {
      if (r.phase !== 'woelfe' || !me.alive || !me.wolf) fail('Du bist gerade nicht dran.');
      const msg = clean(b.text);
      if (msg) r.chat = [...r.chat, { name: me.name, text: msg, night: r.night }].slice(-60);
      return;
    }
    case 'deadChat': {
      if (me.alive || r.phase === 'lobby') fail('Nur Tote dürfen hier schreiben.');
      const msg = clean(b.text);
      if (msg) r.dchat = [...r.dchat, { name: me.name, text: msg, night: r.night }].slice(-80);
      return;
    }
    case 'loveChat': {
      if (!partner || !me.alive || r.phase === 'lobby') fail('Nur das lebende Liebespaar darf hier schreiben.');
      const msg = clean(b.text);
      if (msg) r.lchat = [...r.lchat, { name: me.name, text: msg, night: r.night }].slice(-60);
      return;
    }
    case 'score': {
      if (me.alive || r.phase === 'lobby' || me.id === r.narratorId) fail('Die Arcade ist nur für Verstorbene.');
      if (!['tetris', 'tower', 'flappy'].includes(b.game) || !Number.isInteger(b.score) || b.score < 1 || b.score > 1e6) return;
      const list = hall[b.game] || [];
      const own = list.find(e => e.name === me.name);
      if (!own) list.push({ name: me.name, score: b.score });
      else own.score = Math.max(own.score, b.score);
      hall[b.game] = list.sort((x, y) => y.score - x.score).slice(0, 5);
      saveHall();
      return;
    }
    default: fail('Unbekannte Aktion.');
  }
}

// Was der Erzähler über die Nacht wissen muss
function plan(r) {
  const current = r.phase === 'schlaf' ? r.pending : r.phase;
  const at = NIGHT.indexOf(current);
  return STEPS.filter(s => present(r, s)).map(s => {
    const holders = s.key === 'woelfe' ? seats(r).filter(p => p.wolf) : s.key === 'liebende' ? r.lovers.map(id => byId(r, id)) : seats(r).filter(p => p.role === s.role);
    const live = holders.filter(p => p.alive);
    const why = live.length === 1 && s.key !== 'woelfe' && s.key !== 'liebende' ? reason(r, live[0], s.key) : null;
    const i = NIGHT.indexOf(s.key);
    return { key: s.key, role: s.role, name: s.name, who: holders.map(p => p.name).join(', '),
      note: !live.length ? 'ausgeschieden' : why ? why.replace(/^Du hast deine|^Deine/, 'Die') : 'bereit',
      state: at < 0 ? (r.phase === 'rollen' ? '' : 'done') : i < at ? 'done' : i === at ? 'now' : '' };
  });
}

// Jeder Spieler bekommt nur das, was er wissen darf.
function view(r, me) {
  const narrator = r.narratorId === me.id;
  const playing = r.phase !== 'lobby';
  // Tote und Erzähler sehen alle Rollen (wer noch schießen darf, erst danach)
  const all = playing && (narrator || (!me.alive && !r.shooters.includes(me.id) && r.goat !== me.id));
  // Das Herz erscheint erst, wenn die Verliebten geweckt wurden
  const asleep = r.phase === 'amor' || (r.phase === 'schlaf' && ['amor', 'liebende'].includes(r.pending));
  const partner = !asleep && r.lovers.includes(me.id) ? byId(r, r.lovers.find(x => x !== me.id)) : null;
  const pack = me.wolf;
  const v = {
    code: r.code, phase: r.phase, night: r.night, news: r.news, winner: r.winner,
    // In der Lobby: wer einstellen darf. Im Spiel: wer weiterklickt.
    host: (r.phase === 'lobby' ? r.hostId : leader(r)) === me.id,
    cfg: { ...r.cfg, narrator: !!r.narratorId, wolves: wolfCount(r), maxWolves: 8 },
    narrator, narratorName: r.narratorId ? byId(r, r.narratorId).name : null,
    members: r.phase === 'lobby' ? r.players.map(p => ({ id: p.id, name: p.name, host: p.id === r.hostId, narrator: p.id === r.narratorId })) : undefined,
    me: { id: me.id, name: me.name, role: me.role, alive: me.alive, wolf: me.wolf, lost: me.lost },
    partner: partner && { id: partner.id, name: partner.name },
    captain: r.captain,
    players: seats(r).map(p => ({ id: p.id, name: p.name, alive: p.alive, wolf: (narrator || all || pack) && p.wolf,
      role: r.phase === 'ende' || all || p === me || p.open || (!p.alive && r.cfg.showRole && p.id !== r.goat) || (pack && p.wolf) ? p.role : null }))
  };
  const ghost = !me.alive && r.goat !== me.id && !narrator && !['lobby', 'ende', 'jaeger'].includes(r.phase);
  const night = NIGHT.includes(r.phase) || r.phase === 'schlaf';
  const marks = () => ({ victims: r.victims, poisoned: r.poisoned, guarded: r.guarded });
  if (narrator && playing) {
    Object.assign(v, { pending: r.phase === 'schlaf' ? r.pending : null, lovers: r.lovers, dead: r.dchat, chat: r.chat, love: r.lchat,
      ghost: night ? { ...marks(), angel: r.angel } : null, plan: r.night ? plan(r) : null, lastStep: r.last && STEP[r.last] });
    const s = STEP[r.phase === 'schlaf' ? r.pending : r.phase];
    if (s) v.call = { key: s.key, role: s.role, name: s.name, say: s.say };
  }
  if (r.phase === 'ende') v.lovers = r.lovers; // am Ende sieht jeder, wer verliebt war
  if (r.phase === 'rollen') {
    v.ready = r.ready.includes(me.id);
    if (v.host) v.readyIds = r.ready;
  }
  if (r.phase === 'tag') v.secondsLeft = Math.max(0, Math.ceil((r.voteAt - Date.now()) / SEKUNDE));
  if (r.event && ['tag', 'wahl', 'vertrauen', 'abstimmung', 'stich', 'gnade', 'bock'].includes(r.phase)) v.event = r.event;
  if (r.event && r.event.key === 'geheim') v.cfg.showVoters = false;
  const dark = NIGHT.includes(r.phase) || r.phase === 'schlaf' ? r.nightEvent : r.phase === 'ergebnis' ? r.nextNight : null;
  if (dark) v.nightEvent = dark;
  if (nightDue(r)) v.nightDue = true;
  if (r.phase === 'bock') v.goat = r.goat;
  if (r.phase === 'woelfe' && nightIs(r, 'unruhig')) v.secondsLeft = Math.max(0, Math.ceil((r.voteAt - Date.now()) / SEKUNDE));
  if (r.eventDue && r.phase === 'tag') v.eventDue = true;
  if (r.shield) v.shield = r.shield;
  if (r.tally && ['ergebnis', 'ende', 'jaeger', 'nachfolge'].includes(r.phase)) Object.assign(v, { tally: r.tally, burn: r.burn, burned: r.burned });
  if (r.phase === 'jaeger') v.hunter = r.hunter;
  if (r.phase === 'nachfolge') v.successor = r.succ;
  if (r.deaths && !r.tally && ['wahl', 'tag', 'ende', 'jaeger', 'nachfolge'].includes(r.phase)) v.deaths = r.deaths;
  if (playing && !narrator) {
    v.notes = [...(r.notes[me.id] || [])];
    if (r.enchanted.includes(me.id)) v.notes.push('🎵 Du wurdest vom Flötenspieler verzaubert.');
    if (me.role === 'Flötenspieler') v.enchanted = r.enchanted;
    if (me.role === 'Gedankenleser' && me.alive && !me.lost && r.mind) v.mind = r.mind;
    if (partner) v.love = r.lchat;
    if (me.role === 'Wildes Kind' && r.idol[me.id]) v.idol = byId(r, r.idol[me.id]).name;
    if (me.role === 'Doppelgänger' && r.twin[me.id]) v.idol = byId(r, r.twin[me.id]).name;
  }
  if (r.phase === 'liebende') v.loveSeen = r.seen.includes(me.id);
  if (r.phase === 'woelfe' && ((pack && me.alive) || ghost))
    v.wolfVotes = Object.entries(r.wolfVotes).map(([w, t]) => `${byId(r, w).name} → ${t.map(id => byId(r, id).name).join(' + ')}`);
  if (r.phase === 'woelfe' && pack && me.alive) { v.chat = r.chat; v.wolfNeed = r.blood ? Math.min(2, alive(r).length) : 1; }
  if (ghost) { // Tote lesen mit und sehen, wen es in der Nacht erwischt
    v.chat = r.chat;
    if (night) v.ghost = marks();
  }
  if (!me.alive && playing && r.goat !== me.id) v.dead = r.dchat;
  if (!me.alive && playing && !narrator) v.scores = hall;

  // Wer gerade in der Nacht dran ist
  if (NIGHT.includes(r.phase) && me.alive && r.phase !== 'woelfe' && me.role === STEP[r.phase].role && r.phase !== 'liebende') {
    const why = reason(r, me, r.phase), a = ABILITY[r.phase];
    v.turn = true;
    if (why) v.blocked = why;
    else if (a) v.ability = { key: r.phase, text: a.text, button: a.button, pass: a.pass, choices: a.choices, result: r.result,
      count: a.choices ? 0 : typeof a.count === 'function' ? a.count(r, me) : a.count || 1,
      targets: a.targets ? a.targets(r, me) : [] };
    if (!why && r.phase === 'beschuetzer') v.lastGuard = r.lastGuard;
    if (!why && r.phase === 'seherin') { v.seerResult = r.seerResult; v.looks = r.looks; v.looksLeft = (nightIs(r, 'magisch') ? 2 : 1) - r.looks.length; }
    if (!why && r.phase === 'hexe') v.witch = { victims: [...r.victims, ...r.healed], healed: r.healed, poisoned: r.poisoned,
      canHeal: r.potions.heal && !!r.victims.length, canPoison: r.potions.poison };
  }
  if (r.phase === 'wahl') { v.voted = r.votes[me.id] || null; v.voteCount = Object.keys(r.votes).length; }
  if (r.phase === 'vertrauen') { v.voted = r.trusts[me.id] || null; v.voteCount = Object.keys(r.trusts).length; }
  if (r.phase === 'tag') {
    v.banned = r.banned; v.noVote = r.noVote;
    if (me.role === 'Lehrerin' && me.alive && !me.lost && !r.banned.length) v.canBan = true;
  }
  if (r.phase === 'abstimmung') {
    Object.assign(v, { voted: r.votes[me.id] || null, voteCount: Object.keys(r.votes).length, voterCount: voters(r).length, mayVote: mayVote(r, me), voteTargets: mayVote(r, me) ? voteTargets(r, me) : [] });
  }
  if (r.phase === 'stich') { v.tied = r.tied; v.decides = r.captain === me.id; }
  if (r.phase === 'gnade') {
    const ask = r.asks[0];
    v.pardon = me.alive && ask.who === me.id;
    v.pardonKind = v.pardon || narrator ? ask.kind : undefined;
    if (v.pardon || narrator) { v.condemned = r.condemned.ids.map(id => byId(r, id).name).join(' und '); v.condemnedIds = r.condemned.ids; }
  }
  return v;
}

function handle(url, b) {
  if (url === '/api/create') {
    let code;
    do code = Array.from({ length: 5 }, () => 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'[rand(32)]).join('');
    while (rooms.has(code));
    const cfg = { wolves: null, discuss: 60, showVoters: false, showRole: true, hauptmann: true, events: true };
    Object.keys(SPECIAL).forEach(k => cfg[k] = ['amor', 'seherin', 'hexe'].includes(k));
    const r = { code, players: [], cfg };
    reset(r);
    const p = newPlayer(r, b.name);
    r.hostId = p.id;
    r.narratorId = b.narrator ? p.id : null;
    rooms.set(code, r);
    r.used_at = Date.now();
    return { code, token: p.token };
  }
  const r = rooms.get(String(b.code || '').trim().toUpperCase());
  if (!r) fail('Diesen Raum gibt es nicht.');
  r.used_at = Date.now();
  if (url === '/api/join') {
    if (r.phase !== 'lobby') fail('Die Runde läuft schon.');
    if (seats(r).length >= 30) fail('Der Raum ist voll.');
    return { code: r.code, token: newPlayer(r, b.name).token };
  }
  const me = r.players.find(p => p.token === b.token);
  if (!me) fail('Du bist nicht in diesem Raum.');
  if (url === '/api/action') { act(r, me, b); if (b.type === 'leave') return { left: true }; }
  else if (url !== '/api/state') fail('Unbekannte Adresse.');
  return view(r, me);
}

// Arcade-Rangliste: gemeinsam für alle Räume
const HALL_FILE = process.env.HALL_FILE || path.join(__dirname, 'rangliste.json');
let hall = {};
try { hall = JSON.parse(fs.readFileSync(HALL_FILE, 'utf8')) || {}; } catch { /* noch keine Rangliste */ }
function saveHall() { fs.writeFile(HALL_FILE, JSON.stringify(hall), () => {}); }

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
  if (req.method === 'GET' && req.url === '/rangliste') return send(200, 'application/json', JSON.stringify(hall));
  if (req.method === 'GET') return send(200, 'text/html; charset=utf-8', fs.readFileSync(path.join(__dirname, 'index.html')));
  let raw = '';
  req.on('data', c => { raw += c; if (raw.length > 5000) req.destroy(); });
  req.on('end', () => {
    try { send(200, 'application/json', JSON.stringify(handle(req.url, JSON.parse(raw || '{}') || {}))); }
    catch (e) { send(400, 'application/json', JSON.stringify({ error: e.message })); }
  });
}).listen(PORT, () => console.log('Werwolf läuft auf Port ' + PORT));

setInterval(() => { for (const [c, r] of rooms) if (Date.now() - r.used_at > 6 * 3600e3) { clearTimeout(r.timer); rooms.delete(c); } }, 600e3).unref();
