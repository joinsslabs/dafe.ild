/* global LOCAL, WORKER */
import { UI, h, words, icon } from './ui.js';
import { Input } from './input.js';
import { Game } from './game.js';
import { api, Remote } from './net.js';
import { Local, localApi } from './local.js';
import { sfx } from './audio.js';

const canvas = document.getElementById('view'), ui = new UI(document.getElementById('ui')), input = new Input(canvas, document.getElementById('stick'));
const app = { api: LOCAL ? localApi : api, invite: !LOCAL, user: null, leave };
let game;
const b = (cls, text, fn, ic) => h('button.b.' + cls, { onclick: () => { sfx('tap'); fn(); } }, ic && icon(ic), text);
const logo = () => h('div', null, h('h1.logo', null, 'REUTEH', h('br'), 'WORLD'), h('p', null, 'Build. Live. Explore. Become anything.'));

function title() {
  document.getElementById('stick').classList.remove('play');
  if (LOCAL) return ui.screen(h('div.title', null, logo(), h('div.row', null, b('go.big', 'Play', playLocal, 'star'), h('p.note', null, 'This is a solo preview. What you build here disappears when you close it.'))));
  ui.screen(h('div.title', null, logo(), app.user ? h('div.row', null, b('go.big', 'Play', worlds, 'star'), h('span.note', null, 'Hi, ' + app.user.name + '!'), b('small', 'Not you?', async () => { await api('POST', '/auth/logout').catch(() => {}); app.user = null; title(); })) : h('div.row', null, b('go.big', 'New player', () => account('new'), 'star'), b('big', 'I’ve played before', () => account('in')))));
}
function account(mode) {
  const name = h('input', { type: 'text', autocomplete: 'username', maxLength: 16, id: 'name' }), pass = h('input', { type: 'password', autocomplete: mode === 'in' ? 'current-password' : 'new-password', id: 'pass' }), resc = h('input', { type: 'text', id: 'words', autocomplete: 'off' }), err = h('p.err', { role: 'alert' });
  const go = async () => {
    err.textContent = '';
    try {
      const r = await api('POST', { new: '/auth/register', in: '/auth/login', help: '/auth/recover' }[mode], { name: name.value, password: pass.value, phrase: resc.value }); app.user = r.user;
      if (mode !== 'new') return worlds();
      ui.panel('Rescue words', [h('p', null, 'Ask a grown-up to write these down. They’re the only way back in if you forget your password.'), h('div.phrase', null, r.recovery), b('teal', 'We wrote them down', worlds, 'ok')], { cls: 'slim', back: worlds });
    } catch (e) { sfx('no'); err.textContent = words(e.message); }
  };
  const field = (t, i) => h('label.field', null, h('span', null, t), i);
  ui.panel({ new: 'New player', in: 'Welcome back!', help: 'Forgot your password?' }[mode], h('form.list', { onsubmit: (e) => { e.preventDefault(); go(); } }, field(mode === 'new' ? 'Pick a player name (not your real full name)' : 'Player name', name), mode === 'help' && field('Rescue words', resc), field(mode === 'in' ? 'Password' : 'Pick a password (6 or more)', pass), err, h('button.b.go', { type: 'submit' }, mode === 'new' ? 'Start playing' : 'Go'), mode === 'in' && b('small', 'I forgot my password', () => account('help'))), { cls: 'slim', back: title });
  name.focus();
}
async function worlds() {
  let list; try { list = (await api('GET', '/worlds')).worlds; } catch (e) { if (e.message === 'sign_in') { app.user = null; return title(); } return ui.toast(words(e.message)); }
  const code = h('input', { type: 'text', placeholder: 'Code', maxLength: 10, autocomplete: 'off', 'aria-label': 'Invite code', style: 'text-transform:uppercase' }), err = h('p.err', { role: 'alert' });
  const join = async () => { try { play((await api('POST', '/worlds/join', { code: code.value })).world); } catch (e) { sfx('no'); err.textContent = words(e.message); } };
  ui.panel(list.length ? 'Your worlds' : 'Hi, ' + app.user.name + '!', [
    h('div.list', null, list.map(w => h('div.item', null, h('div', null, h('h3', null, w.name), h('p', null, (w.mode === 'free' ? 'Creative' : 'Earn and build') + (w.online ? ` · ${w.online} playing now` : ''))), b('go', 'Play', () => play(w), 'star')))),
    h('div.two', null, h('div.list', null, h('h3', null, 'Start a new world'), b('teal', 'Make a world', create, 'more')), h('div.list', null, h('h3', null, 'Join a friend'), h('div.row', { style: 'flex-wrap:nowrap' }, code, b('sky', 'Join', join)), err))], { back: title });
}
function create() {
  let mode = 'free'; const name = h('input', { type: 'text', value: (app.user.name + ' Town').slice(0, 24), maxLength: 24 }), err = h('p.err', { role: 'alert' }), why = h('p.muted'), tell = () => { why.textContent = mode === 'free' ? 'Every block and piece of furniture is free, and you can fly.' : 'Earn coins from jobs, buy furniture and collect blocks to build. No flying.'; }; tell();
  ui.panel('Make a world', [h('label.field', null, h('span', null, 'Name'), name), h('div.field', null, h('span', null, 'How do you want to play?'), ui.seg([['free', 'Creative'], ['resource', 'Earn and build']], mode, v => { mode = v; tell(); }), why), err, b('go.big', 'Create', async () => { try { play((await api('POST', '/worlds', { name: name.value, mode })).world); } catch (e) { err.textContent = words(e.message); } }, 'star')], { cls: 'slim', back: worlds });
}
function enter(make) { ui.close(); ui.loading('Getting the city ready…'); game.start(make()); }
function onMsg(m) {
  if (m.t === 'welcome') { const first = game.mode !== 'play'; game.on(m); if (first) { ui.startPos = null; ui.paintMap(); } return; }
  if (m.t === 'bye') { const why = { elsewhere: 'You’re playing on another tablet, so this one stopped.', removed: 'You can’t play in this world any more.', full: 'That world is full right now.' }[m.why]; leave(); return ui.toast(why); }
  if (m.t === 'restart') return ui.toast('The world is restarting. Back in a moment!');
  game.on(m);
}
const play = (w) => enter(() => new Remote(w.id, onMsg, (s) => { if (s === 'retry') ui.toast('Lost connection. Trying again…'); if (s === 'lost') { leave(); ui.toast('We couldn’t reach the world. Check the Wi-Fi.'); } }));
const playLocal = () => enter(() => new Local({ id: 'me', name: 'You', look: {} }, onMsg));
function leave() { game.stop(); input.enabled = false; input.unlock(); ui.bar = null; ui.world = null; if (LOCAL) location.reload(); app.user ? (ui.screen(), worlds()) : title(); }

const probe = document.createElement('canvas').getContext('webgl2');
if (!probe) ui.fatal('unsupported');
else {
  probe.getExtension('WEBGL_lose_context')?.loseContext();
  game = new Game(canvas, input, WORKER, ui); ui.bind(game, input, app); window.__game = game; window.__ui = ui;
  if (LOCAL) title(); else api('GET', '/auth/me').then(r => { app.user = r.user; title(); }, () => title());
  document.fonts?.load('600 40px "Fredoka Variable"').catch(() => {});
}
