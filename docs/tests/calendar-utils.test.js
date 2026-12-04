'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {
    findConflict, bookingOnDate, bookingsOnDate, canStartOn, orderRange, monthGrid, isoWeekNumber, formatDoodleDate, validateBookingDates, daysInRange, bookerNameFromUser,
} = require('../calendar-utils.js');

const active = (id, start, end) => ({ id, status: 'active', start_date: start, end_date: end });

test('display dates round-trip to ISO storage and reject malformed dates', () => {
    const { formatDisplayDate, formatCompactDate, parseDisplayDate } = require('../calendar-utils.js');
    assert.equal(formatDisplayDate('2028-02-29'), '2028.02.29');
    assert.equal(formatDisplayDate(''), '');
    assert.equal(formatCompactDate('2028-02-29'), '20280229');
    assert.equal(parseDisplayDate('2028.02.29'), '2028-02-29');
    assert.equal(parseDisplayDate('20280229'), '2028-02-29');
    for (const value of ['2029.02.29', '20290229', '2028-02-29', '2028.0229', '2028.13.01', '2028022', '00000101', '']) {
        assert.equal(parseDisplayDate(value), null);
    }
});

test('bookings may share only the hand-over day (check-out morning, check-in afternoon)', () => {
    const existing = [active('a', '2026-12-10', '2026-12-12')];
    assert.equal(findConflict(existing, '2026-12-12', '2026-12-14'), null);
    assert.equal(findConflict(existing, '2026-12-08', '2026-12-10'), null);
    assert.equal(findConflict(existing, '2026-12-11', '2026-12-14').id, 'a');
    assert.equal(findConflict(existing, '2026-12-08', '2026-12-11').id, 'a');
    assert.equal(findConflict(existing, '2026-12-11', '2026-12-11').id, 'a');
    assert.equal(findConflict(existing, '2026-12-13', '2026-12-14'), null);
    assert.equal(findConflict(existing, '2026-12-08', '2026-12-09'), null);
});

test('hand-over days show two bookings and can start a new stay only when the night is free', () => {
    const existing = [active('a', '2026-12-10', '2026-12-12'), active('b', '2026-12-12', '2026-12-15')];
    assert.equal(bookingsOnDate(existing, '2026-12-12').length, 2);
    assert.equal(canStartOn([active('a', '2026-12-10', '2026-12-12')], '2026-12-12'), true);
    assert.equal(canStartOn(existing, '2026-12-12'), false);
    assert.equal(canStartOn(existing, '2026-12-11'), false);
});

test('a booking being edited does not conflict with itself, cancelled ones never conflict', () => {
    const existing = [active('a', '2026-12-10', '2026-12-12'), { ...active('b', '2026-12-20', '2026-12-22'), status: 'cancelled' }];
    assert.equal(findConflict(existing, '2026-12-11', '2026-12-13', 'a'), null);
    assert.equal(findConflict(existing, '2026-12-20', '2026-12-21'), null);
    assert.equal(bookingOnDate(existing, '2026-12-21'), null);
    assert.equal(bookingOnDate(existing, '2026-12-12').id, 'a');
});

test('orderRange accepts the two taps in either order', () => {
    assert.deepEqual(orderRange('2026-12-14', '2026-12-10'), { start: '2026-12-10', end: '2026-12-14' });
});

test('daysInRange counts inclusively across month and DST boundaries', () => {
    assert.equal(daysInRange('2026-12-10', '2026-12-10'), 1);
    assert.equal(daysInRange('2026-03-27', '2026-03-30'), 4);
    assert.equal(daysInRange('2026-12-30', '2027-01-02'), 4);
});

test('monthGrid starts on Monday and pads full weeks', () => {
    const weeks = monthGrid(2026, 11); // December 2026 starts on a Tuesday
    assert.equal(weeks[0][0].date, '2026-11-30');
    assert.equal(weeks[0][0].inMonth, false);
    assert.equal(weeks[0][1].date, '2026-12-01');
    assert.ok(weeks.every(week => week.length === 7));
    assert.equal(weeks.at(-1).at(-1).date, '2027-01-03');
    assert.equal(monthGrid(1, 0)[0][0].date, '0001-01-01');
});

test('ISO week numbers handle year boundaries and week 53', () => {
    for (const [date, week] of [['2020-12-28', 53], ['2021-01-03', 53], ['2021-01-04', 1], ['2024-12-30', 1], ['2027-01-01', 53]]) {
        assert.equal(isoWeekNumber(date), week, date);
    }
});

test('doodle dates use abbreviated Danish dates without time zone shifts', () => {
    assert.equal(formatDoodleDate('2026-12-03'), '3. dec. 2026');
    assert.equal(formatDoodleDate('2028-02-29'), '29. feb. 2028');
});

test('validateBookingDates enforces format, order and the future-only rule when requested', () => {
    const opts = { today: '2026-12-03', requireFuture: true };
    assert.match(validateBookingDates('12/10/2026', '2026-12-11', opts), /YYYY\.MM\.DD/);
    assert.match(validateBookingDates('2026-02-30', '2026-03-01', opts), /YYYY\.MM\.DD/);
    assert.match(validateBookingDates('2026-12-11', '2026-12-10', opts), /før/);
    assert.match(validateBookingDates('2026-12-02', '2026-12-04', opts), /fortiden/);
    assert.equal(validateBookingDates('2026-12-02', '2026-12-04', { ...opts, requireFuture: false }), '');
    assert.equal(validateBookingDates('2026-12-03', '2026-12-03', opts), '');
});

test('bookerNameFromUser prefers the display name and falls back to the email prefix', () => {
    assert.equal(bookerNameFromUser({ email: 'anna@example.com', user_metadata: { display_name: ' Anna ' } }), 'Anna');
    assert.equal(bookerNameFromUser({ email: 'carlos@example.com', user_metadata: {} }), 'carlos');
});
