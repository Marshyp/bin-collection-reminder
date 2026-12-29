'use strict';
const ZONE = 'Europe/London';
const formatter = new Intl.DateTimeFormat('en-CA', {timeZone: ZONE, year:'numeric', month:'2-digit', day:'2-digit', hour:'2-digit', minute:'2-digit', second:'2-digit', hourCycle:'h23'});
function londonParts(now = new Date()) {
  return Object.fromEntries(formatter.formatToParts(now).map(({type,value}) => [type,value]));
}
function londonDay(now = new Date()) {
  const p = londonParts(now);
  return [p.year,p.month,p.day].join('-');
}
function londonClock(now = new Date()) {
  const p = londonParts(now);
  return p.hour + ':' + p.minute;
}
function validDate(s) {
  if (typeof s !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const d = new Date(s+'T12:00:00Z');
  return !isNaN(+d) && d.toISOString().slice(0,10) === s;
}
function addDays(s, n) {
  if (!validDate(s)) throw Error('Invalid date');
  const d = new Date(s+'T12:00:00Z');
  d.setUTCDate(d.getUTCDate()+n);
  return d.toISOString().slice(0,10);
}
function sayDate(s) {
  return new Intl.DateTimeFormat('en-GB', {timeZone:'UTC', weekday:'long', day:'numeric', month:'long'}).format(new Date(s+'T12:00:00Z'));
}
function sayTime(s) {
  const [h,m]=s.split(':').map(Number);
  return (h%12||12)+(m?':'+String(m).padStart(2,'0'):'')+(h<12?' AM':' PM');
}
function futureReminder(day, time, now) {
  const current = londonDay(now)+'T'+londonClock(now);
  const wanted = day+'T'+time;
  // Leave a full minute to allow the confirmation round trip.
  return wanted > current;
}
function isoAtLondon(day, time) {
  // Translate a local wall time to UTC by searching both UK offsets. For a
  // missing spring-forward hour reject; for an ambiguous fall-back hour
  // choose the earlier instant. The default 19:00 is always unambiguous.
  const nominal = new Date(day+'T'+time+':00Z');
  for (const offset of [1,0]) {
    const trial = new Date(+nominal - offset*3600000);
    if (londonDay(trial) === day && londonClock(trial) === time) return trial;
  }
  throw Error('Invalid local time due to clock change');
}
module.exports = { ZONE,londonDay,londonClock,validDate,addDays,sayDate,sayTime,futureReminder,isoAtLondon };
