// When a chore comes back and whose turn it is. The server uses this, and so do phones while they're offline.
const ms = s => Date.parse(s + 'T00:00:00Z');
export const addDays = (s, n) => new Date(ms(s) + n * 864e5).toISOString().slice(0, 10);
export const weekday = s => new Date(ms(s)).getUTCDay();
export const maxDate = (a, b) => (!a ? b : !b ? a : a > b ? a : b);
export function monthDay(year, month0, day) {
  const last = new Date(Date.UTC(year, month0 + 1, 0)).getUTCDate();
  return new Date(Date.UTC(year, month0, Math.min(day, last))).toISOString().slice(0, 10);
}

// When is a chore next due, given the day it was done and the day it had been due?
export function nextDue(chore, doneOn, dueBefore) {
  if (chore.repeat_type === 'days') return addDays(doneOn, Math.max(1, chore.repeat_every || 1));
  if (chore.repeat_type === 'weekdays') {
    const days = chore.repeat_days?.length ? chore.repeat_days : [weekday(doneOn)];
    // Finishing early counts for the upcoming date instead of leaving it due.
    let d = addDays(maxDate(doneOn, dueBefore), 1);
    while (!days.includes(weekday(d))) d = addDays(d, 1);
    return d;
  }
  if (chore.repeat_type === 'weeks') {
    // Count from the chore's usual day nearest to when it was done, so doing it Sunday instead of Saturday keeps the Saturday rhythm.
    const day = chore.repeat_days?.[0] ?? weekday(dueBefore || doneOn), n = 7 * Math.max(1, chore.repeat_every || 1);
    const back = (weekday(doneOn) - day + 7) % 7; let d = addDays(doneOn, (back <= 3 ? -back : 7 - back) + n);
    while (d <= doneOn || (dueBefore && dueBefore >= doneOn && d <= dueBefore)) d = addDays(d, 7);
    return d;
  }
  if (chore.repeat_type === 'months') {
    const m = Number(doneOn.slice(5, 7)) - 1 + Math.max(1, chore.repeat_every || 1);
    return monthDay(Number(doneOn.slice(0, 4)) + Math.floor(m / 12), m % 12, Number(doneOn.slice(8)));
  }
  if (chore.repeat_type === 'monthly') {
    const base = maxDate(doneOn, dueBefore);
    const day = chore.repeat_every || Number(base.slice(8));
    let y = Number(base.slice(0, 4)), m = Number(base.slice(5, 7)) - 1;
    let d = monthDay(y, m, day);
    while (d <= base) { m++; d = monthDay(y, m, day); }
    return d;
  }
  return null; // one-time, or as needed: comes back with no date
}

// Whoever did it goes to the back of the line, so covering for someone doesn't cost you a turn.
export function nextTurn(chore, memberId, turnBefore) {
  if (chore.mode === 'fixed') return chore.turn;
  if (chore.mode !== 'rotate' || !chore.rotation?.length) return null;
  const r = chore.rotation;
  let i = r.indexOf(memberId);
  if (i < 0) i = r.indexOf(turnBefore);
  return r[(i + 1) % r.length];
}
