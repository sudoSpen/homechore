// All calendar dates are plain "YYYY-MM-DD" strings in the household's time zone.
export { addDays, weekday, maxDate, monthDay } from '../public/due.js';
export const TZ = process.env.TZ || 'America/Denver';
export const isDate = s => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s) && !isNaN(Date.parse(s + 'T00:00:00Z')) && new Date(s + 'T00:00:00Z').toISOString().slice(0, 10) === s;
const ms = s => Date.parse(s + 'T00:00:00Z');
export const diffDays = (a, b) => Math.round((ms(a) - ms(b)) / 864e5);
export const today = (now = new Date()) => new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit' }).format(now);
export const clock = (now = new Date()) => new Intl.DateTimeFormat('en-GB', { timeZone: TZ, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(now);
