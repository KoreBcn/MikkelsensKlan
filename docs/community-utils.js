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

// Post markup: "# Title" lines, **bold**, *italic* and [[foto N]] lines that place the Nth attached photo.
function parseInlineMarkup(text) {
    const parts = [];
    const pattern = /\*\*(.+?)\*\*|\*(.+?)\*/g;
    let last = 0;
    for (const match of text.matchAll(pattern)) {
        if (match.index > last) parts.push({ text: text.slice(last, match.index) });
        parts.push(match[1] !== undefined ? { text: match[1], bold: true } : { text: match[2], italic: true });
        last = match.index + match[0].length;
    }
    if (last < text.length) parts.push({ text: text.slice(last) });
    return parts;
}

function parsePostBody(body) {
    const blocks = [];
    let lines = [];
    const flush = () => {
        const text = lines.join('\n').trim();
        if (text) blocks.push({ type: 'text', parts: parseInlineMarkup(text) });
        lines = [];
    };
    for (const line of String(body).split('\n')) {
        const title = /^#\s+(.+)$/.exec(line.trim());
        const photo = /^\[\[foto (\d+)\]\]$/.exec(line.trim());
        if (title) { flush(); blocks.push({ type: 'title', parts: parseInlineMarkup(title[1]) }); }
        else if (photo) { flush(); blocks.push({ type: 'photo', index: Number(photo[1]) - 1 }); }
        else lines.push(line);
    }
    flush();
    return blocks;
}

if (typeof module !== 'undefined') {
    const { isValidIsoDate: validator, formatDisplayDate: formatter } = require('./calendar-utils.js');
    global.isValidIsoDate = validator;
    global.formatDisplayDate = formatter;
    module.exports = { copenhagenInput, copenhagenDate, copenhagenInstant, danishDateTime, parseInlineMarkup, parsePostBody };
}
