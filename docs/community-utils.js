'use strict';

const copenhagenParts = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Europe/Copenhagen', year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
});

function copenhagenInput(value) {
    const parts = Object.fromEntries(copenhagenParts.formatToParts(new Date(value)).map(part => [part.type, part.value]));
    return `${parts.year}-${parts.month}-${parts.day}T${parts.hour}:${parts.minute}`;
}

function copenhagenDate(value) {
    return copenhagenInput(value).slice(0, 10);
}

// Denmark uses UTC+1 or UTC+2. Reject a nonexistent spring-forward time;
// for the repeated autumn hour choose the later (standard-time) instant.
function copenhagenInstant(value) {
    if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(value) || !isValidIsoDate(value.slice(0, 10))) return null;
    const [hour, minute] = value.slice(11).split(':').map(Number);
    if (hour > 23 || minute > 59) return null;
    const base = Date.parse(`${value}:00Z`);
    const matches = [1, 2].map(offset => base - offset * 3600000)
        .filter(time => copenhagenInput(time) === value);
    return matches.length ? new Date(Math.max(...matches)).toISOString() : null;
}

function danishDateTime(value, formatDate = formatDisplayDate) {
    const local = copenhagenInput(value);
    return `${formatDate(local.slice(0, 10))} ${local.slice(11)}`;
}

if (typeof module !== 'undefined') {
    const { isValidIsoDate: validator, formatDisplayDate: formatter } = require('./calendar-utils.js');
    global.isValidIsoDate = validator;
    global.formatDisplayDate = formatter;
    module.exports = { copenhagenInput, copenhagenDate, copenhagenInstant, danishDateTime };
}
