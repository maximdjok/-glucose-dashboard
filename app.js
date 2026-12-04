const hourHand = document.querySelector('#hourHand');
const minuteHand = document.querySelector('#minuteHand');
const secondHand = document.querySelector('#secondHand');
const dateLabel = document.querySelector('#date');

function moscowParts() {
  const parts = new Intl.DateTimeFormat('ru-RU', {
    timeZone: 'Europe/Moscow', hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false
  }).formatToParts(new Date());
  return Object.fromEntries(parts.map(({ type, value }) => [type, value]));
}

function updateClock() {
  const p = moscowParts();
  const h = Number(p.hour) % 12;
  const m = Number(p.minute);
  const s = Number(p.second);
  hourHand.style.transform = `translateX(-50%) rotate(${h * 30 + m / 2}deg)`;
  minuteHand.style.transform = `translateX(-50%) rotate(${m * 6 + s / 10}deg)`;
  secondHand.style.transform = `translateX(-50%) rotate(${s * 6}deg)`;
  const now = new Date();
  dateLabel.textContent = new Intl.DateTimeFormat('ru-RU', { timeZone: 'Europe/Moscow', day: 'numeric', month: 'long' }).format(now);
  const weekdayNumber = Number(new Intl.DateTimeFormat('en-US', { timeZone: 'Europe/Moscow', weekday: 'short' }).formatToParts(now).find(p => p.type === 'weekday') ? new Intl.DateTimeFormat('en-US', { timeZone: 'Europe/Moscow', weekday: 'short' }).format(now) === 'Sun' ? 0 : ['Mon','Tue','Wed','Thu','Fri','Sat'].indexOf(new Intl.DateTimeFormat('en-US', { timeZone: 'Europe/Moscow', weekday: 'short' }).format(now)) + 1 : 0);
  document.querySelectorAll('#week span').forEach(el => el.classList.toggle('current', Number(el.dataset.day) === weekdayNumber));
}

updateClock();
setInterval(updateClock, 1000);
