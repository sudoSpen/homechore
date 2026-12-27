// Reads a typed list of meals, such as "SATURDAY / Lunch: leftovers / Dinner: tacos", into dated meals.
import { addDays, weekday } from './dates.js';
import { titleCase } from './names.js';

const DAYS = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];
const DAY = /^(sun(?:day)?|mon(?:day)?|tue(?:s(?:day)?)?|wed(?:nesday)?|thu(?:r(?:s(?:day)?)?)?|fri(?:day)?|sat(?:urday)?)\b\.?\s*(.*)$/i;
const MONTH = '(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*';
const DATE = new RegExp(`^[,(\\s]*(?:${MONTH}\\.?\\s+\\d{1,2}|\\d{1,2}\\s+${MONTH}|\\d{1,2}[/.]\\d{1,2}(?:[/.]\\d{2,4})?)(?:st|nd|rd|th)?(?:,?\\s*\\d{4})?\\)?`, 'i');
const MEAL = /^(breakfast|brunch|lunch|dinner|supper|snacks?)\s*(?:[:\-–—]\s*(.*))?$/i;
const clean = s => titleCase(s.replace(/\s+/g, ' ').replace(/(\p{L})([-–—])\s/gu, '$1 $2 ').replace(/[\s\-–—:,;]+$/, '').replace(/^[\s\-–—:,;]+/, '')).slice(0, 120);

export function parseWeek(input, today) {
  const days = [], skipped = []; let cur = null, meal = '';
  const put = t => { const v = clean(t); if (!v) return; const k = meal || 'dinner'; if (!cur || !['lunch', 'dinner'].includes(k)) skipped.push(v); else cur[k] = cur[k] ? `${cur[k]}, ${v}` : v; };
  for (const raw of String(input ?? '').slice(0, 20000).split(/\r?\n/)) {
    const line = raw.replace(/[*_#]+/g, '').replace(/^[\s•·▪◦\-–—]+/, '').trim(); if (!line) continue;
    const d = line.match(DAY), rest = d ? d[2].replace(DATE, '').trim() : '';
    if (d && (!rest || /^[:\-–—]/.test(rest))) { // "Sunday roast" is a meal, "Sunday: roast" is a day
      const w = DAYS.indexOf(d[1].slice(0, 3).toLowerCase()), ahead = (w - weekday(today) + 7) % 7;
      // The first day is whichever one is nearest to today. Each later day comes after the one before it.
      const date = cur ? addDays(cur.date, (w - weekday(cur.date) + 6) % 7 + 1) : addDays(today, ahead > 3 ? ahead - 7 : ahead);
      if (days.length >= 28) break;
      days.push(cur = { date, lunch: '', dinner: '' }); meal = '';
      const after = rest.replace(/^[:\-–—\s]+/, ''); if (after) put(after); continue;
    }
    const m = line.match(MEAL);
    if (m) { meal = m[1].toLowerCase().replace('supper', 'dinner').replace(/^snacks$/, 'snack'); if (m[2]) put(m[2]); continue; }
    put(line);
  }
  return { days: days.filter(d => d.lunch || d.dinner), skipped };
}
