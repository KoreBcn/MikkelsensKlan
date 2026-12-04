'use strict';

function isValidIsoDate(value) {
    if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
    const [year, month, day] = value.split('-').map(Number);
    if (year < 1 || month < 1 || month > 12) return false;
    const leap = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
    const days = [31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
    return day >= 1 && day <= days[month - 1];
}

function formatDisplayDate(isoDate) {
    return isoDate ? isoDate.replace(/-/g, '.') : '';
}

function formatCompactDate(isoDate) {
    return isoDate ? isoDate.replace(/-/g, '') : '';
}

function parseDisplayDate(value) {
    const text = String(value || '').trim();
    if (!/^(?:\d{8}|\d{4}\.\d{2}\.\d{2})$/.test(text)) return null;
    const digits = text.replace(/\./g, '');
    const isoDate = `${digits.slice(0, 4)}-${digits.slice(4, 6)}-${digits.slice(6, 8)}`;
    return isValidIsoDate(isoDate) ? isoDate : null;
}

function formatLocalDate(date) {
    const pad = value => String(value).padStart(2, '0');
    return `${String(date.getFullYear()).padStart(4, '0')}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

// ISO dates compare correctly as strings, so ranges need no Date parsing.
function orderRange(a, b) {
    return a <= b ? { start: a, end: b } : { start: b, end: a };
}

function nextDay(iso) {
    const [year, month, day] = iso.split('-').map(Number);
    return formatLocalDate(new Date(year, month - 1, day + 1));
}

// A stay occupies its nights [start, end): the end day is the morning check-out, so another stay may
// start that same day. A single-day booking occupies that one day.
function nightsEnd(start, end) {
    return end > start ? end : nextDay(start);
}

function rangesOverlap(aStart, aEnd, bStart, bEnd) {
    return aStart < nightsEnd(bStart, bEnd) && bStart < nightsEnd(aStart, aEnd);
}

// First active booking that shares a day with the range, ignoring `ignoreId` (the booking being edited).
function findConflict(bookings, start, end, ignoreId = null) {
    return bookings.find(b => b.status === 'active' && b.id !== ignoreId
        && rangesOverlap(start, end, b.start_date, b.end_date)) || null;
}

// Active bookings touching a day: at most two (one checking out, one checking in).
function bookingsOnDate(bookings, date) {
    return bookings.filter(b => b.status === 'active' && b.start_date <= date && date <= b.end_date);
}

function bookingOnDate(bookings, date) {
    return bookingsOnDate(bookings, date)[0] || null;
}

// True when a new stay could begin on this day (nobody is sleeping over that night).
function canStartOn(bookings, date) {
    return !findConflict(bookings, date, nextDay(date));
}

function daysInRange(start, end) {
    const utc = value => {
        const [year, month, day] = value.split('-').map(Number);
        return Date.UTC(year, month - 1, day);
    };
    return Math.round((utc(end) - utc(start)) / 86400000) + 1;
}

// Weeks (Monday first) covering a month; days outside the month are flagged.
function monthGrid(year, month) {
    const first = new Date(0);
    first.setHours(0, 0, 0, 0);
    first.setFullYear(year, month, 1);
    const offset = (first.getDay() + 6) % 7;
    const cursor = new Date(first);
    cursor.setDate(1 - offset);
    const weeks = [];
    do {
        const week = [];
        for (let i = 0; i < 7; i++) {
            week.push({ date: formatLocalDate(cursor), day: cursor.getDate(), inMonth: cursor.getMonth() === month });
            cursor.setDate(cursor.getDate() + 1);
        }
        weeks.push(week);
    } while (cursor.getMonth() === month);
    return weeks;
}

function isoWeekNumber(isoDate) {
    const [year, month, day] = isoDate.split('-').map(Number);
    const date = new Date(0);
    date.setUTCHours(0, 0, 0, 0);
    date.setUTCFullYear(year, month - 1, day);
    date.setUTCDate(date.getUTCDate() + 4 - (date.getUTCDay() || 7));
    const yearStart = new Date(0);
    yearStart.setUTCHours(0, 0, 0, 0);
    yearStart.setUTCFullYear(date.getUTCFullYear(), 0, 1);
    return Math.ceil(((date - yearStart) / 86400000 + 1) / 7);
}

function formatDoodleDate(isoDate) {
    const [year, month, day] = isoDate.split('-').map(Number);
    const date = new Date(0);
    date.setUTCFullYear(year, month - 1, day);
    return new Intl.DateTimeFormat('da-DK', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' }).format(date);
}

function validateBookingDates(start, end, { today, requireFuture }) {
    if (!isValidIsoDate(start) || !isValidIsoDate(end)) return 'Brug datoformatet YYYY.MM.DD.';
    if (end < start) return 'Slutdatoen kan ikke ligge før startdatoen.';
    if (requireFuture && start < today) return 'Bookinger kan ikke starte i fortiden.';
    return '';
}

function bookerNameFromUser(user) {
    const meta = user && user.user_metadata && (user.user_metadata.display_name || user.user_metadata.name);
    if (meta && String(meta).trim()) return String(meta).trim();
    return String((user && user.email) || 'Ukendt').split('@')[0];
}

// Stable colour per user so the same person is recognisable on every device.
function colorForUser(userId) {
    let hash = 0;
    for (const char of String(userId)) hash = (hash * 31 + char.charCodeAt(0)) >>> 0;
    return hash % 360;
}

// Keep in sync with public.is_admin() in db/schema.sql (the database is what actually enforces it).
const ADMIN_EMAILS = ['anna.k.mikkelsen@gmail.com', 'carlosmiquel88@gmail.com'];

function isAdminUser(user) {
    return !!user && ADMIN_EMAILS.includes(String(user.email || '').toLowerCase());
}

if (typeof module !== 'undefined') {
    module.exports = {
        isAdminUser,
        isValidIsoDate, formatDisplayDate, formatCompactDate, parseDisplayDate, formatLocalDate, orderRange, rangesOverlap, findConflict, bookingOnDate, bookingsOnDate, canStartOn, nextDay,
        daysInRange, monthGrid, isoWeekNumber, formatDoodleDate, validateBookingDates, bookerNameFromUser, colorForUser,
    };
}
