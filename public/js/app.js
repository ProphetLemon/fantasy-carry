/* Fantasy Carry: small progressive enhancements. Every page works without this file (the server renders
   times in UTC, or in the zone stored in the fc_tz cookie, and the remaining time at request time). */
(() => {
  'use strict';

  const language = document.documentElement.lang === 'es' ? 'es-ES' : 'en-GB';
  const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;

  // Remember the browser's time zone in a first-party preference cookie (used by the next server render).
  if (zone && !document.cookie.split('; ').includes('fc_tz=' + zone)) {
    document.cookie = 'fc_tz=' + zone + '; path=/; max-age=31536000; samesite=lax';
  }

  const formatter = new Intl.DateTimeFormat(language, {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
    timeZoneName: 'short',
  });

  function remaining(ms) {
    const minutes = Math.max(0, Math.floor(ms / 60000));
    const days = Math.floor(minutes / 1440);
    const hours = Math.floor((minutes % 1440) / 60);
    if (days > 0) return days + 'd ' + hours + 'h';
    if (hours > 0) return hours + 'h ' + (minutes % 60) + 'm';
    return (minutes % 60) + 'm';
  }

  function showLocalTimes() {
    for (const element of document.querySelectorAll('time[data-local]')) {
      const date = new Date(element.getAttribute('datetime'));
      if (!Number.isNaN(date.getTime())) element.textContent = formatter.format(date);
    }
  }

  function updateCountdowns() {
    for (const element of document.querySelectorAll('[data-countdown]')) {
      const date = new Date(element.getAttribute('data-countdown'));
      if (!Number.isNaN(date.getTime())) element.textContent = remaining(date.getTime() - Date.now());
    }
  }

  function refresh() {
    showLocalTimes();
    updateCountdowns();
  }

  refresh();
  setInterval(updateCountdowns, 30000);
  document.addEventListener('htmx:afterSettle', refresh);
})();
