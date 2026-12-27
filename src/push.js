import webpush from 'web-push';
import { all, get, run, setting, setSetting } from './db.js';
let keys = setting('vapid');
if (!keys) { keys = webpush.generateVAPIDKeys(); setSetting('vapid', keys); }
export const publicKey = keys.publicKey;
webpush.setVapidDetails(process.env.APP_URL?.startsWith('https://') ? process.env.APP_URL : 'mailto:homechore@example.com', keys.publicKey, keys.privateKey);

export async function notify(memberId, kind, payload) {
  const m = get('SELECT * FROM members WHERE id=? AND active=1', memberId);
  if (!m || (kind && JSON.parse(m.notify)[kind] === false)) return 0;
  const results = await Promise.all(all('SELECT * FROM push_subs WHERE member_id=?', memberId).map(async s => {
    try { await webpush.sendNotification(JSON.parse(s.sub), JSON.stringify(payload), { TTL: 12 * 3600, timeout: 15000 }); return 1; }
    catch (e) {
      if (e.statusCode === 404 || e.statusCode === 410) run('DELETE FROM push_subs WHERE endpoint=?', s.endpoint);
      else console.error('Notification failed:', e.statusCode || e.message, e.body || '');
      return 0;
    }
  }));
  return results.reduce((a, b) => a + b, 0);
}
export const notifyOthers = (actor, kind, payload) => Promise.all(all('SELECT id FROM members WHERE active=1 AND id<>?', actor || '').map(m => notify(m.id, kind, payload)));

// A shopping trip's worth of edits becomes one message, not twenty.
const pending = new Map();
export function listChanged(actor, name, verb) {
  if (!actor) return;
  const p = pending.get(actor) || { added: [], removed: [] };
  p[verb].push(name); clearTimeout(p.timer);
  p.timer = setTimeout(() => {
    pending.delete(actor);
    const who = get('SELECT name FROM members WHERE id=?', actor)?.name || 'Someone';
    const say = l => l.length <= 3 ? l.join(', ') : `${l.slice(0, 2).join(', ')} and ${l.length - 2} more`;
    const parts = [];
    if (p.added.length) parts.push('added ' + say(p.added));
    if (p.removed.length) parts.push('removed ' + say(p.removed));
    notifyOthers(actor, 'list', { title: 'Shopping list', body: `${who} ${parts.join(', and ')}`, url: '/#shopping', tag: 'list' });
  }, Number(process.env.LIST_DELAY_MS || 90000));
  p.timer.unref?.(); pending.set(actor, p);
}
