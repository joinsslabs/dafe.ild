import { h } from './ui.js';
import { api } from './net.js';
const M = document.getElementById('m'), when = (d) => new Date(d).toLocaleString();
const table = (cols, rows) => h('div.s', null, h('table', null, h('tr', null, cols.map(c => h('th', null, c))), rows.map(r => h('tr', null, r.map(c => h('td', null, c ?? ''))))));
const act = (t, f) => h('button.b.small', { onclick: () => f().then(load, e => alert(e.message)) }, t);
let q = '';
async function load() {
  try {
    const [o, r, u, t, a] = await Promise.all(['overview', 'reports', 'users?q=' + encodeURIComponent(q), 'transactions', 'audit'].map(p => api('GET', '/admin/' + p)));
    const s = h('input', { type: 'text', value: q, placeholder: 'Search players', onchange: () => { q = s.value; load(); } }), sus = (id, on) => act(on ? 'Suspend' : 'Unsuspend', () => api('POST', `/admin/users/${id}/suspend`, { on }));
    M.replaceChildren(h('h2', null, 'Server'), h('p', null, `${o.users} players, ${o.worlds} worlds, ${o.memoryMB} MB memory, up ${Math.round(o.uptime / 60)} min`), table(['Live world', 'Players', 'Loaded columns', 'Unsaved chunks'], o.live.map(w => [w.name, w.players, w.columns, w.unsaved])),
      h('h2', null, 'Reports'), table(['When', 'From', 'About', 'Reason', 'Status', ''], r.reports.map(x => [when(x.created_at), x.reporter, x.target, x.reason, x.status, h('div.row', null, x.status === 'open' && act('Close', () => api('POST', `/admin/reports/${x.id}/close`)), sus(x.target_id, !x.suspended))])),
      h('h2', null, 'Players'), s, table(['Name', 'Joined', 'Status', ''], u.users.map(x => [x.name + (x.admin ? ' (admin)' : ''), when(x.created), x.suspended ? 'Suspended' : 'Active', sus(x.id, !x.suspended)])),
      h('h2', null, 'Latest transactions'), table(['When', 'Player', 'Coins', 'Items', 'Reason'], t.transactions.map(x => [when(x.at), x.name, x.money, JSON.stringify(x.items), x.reason])), h('h2', null, 'Audit log'), table(['When', 'Who', 'Action', 'Target', 'Detail'], a.audit.map(x => [when(x.at), x.actor, x.action, x.target, JSON.stringify(x.detail)])));
  } catch (e) { M.replaceChildren(h('p', null, e.message === 'sign_in' ? 'Sign in to the game with an administrator account first, then reload.' : 'This page is for administrators.')); }
}
load();
