'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { copenhagenInstant, copenhagenInput, copenhagenDate, danishDateTime } = require('../community-utils.js');

test('deadline conversion handles Danish daylight-saving gaps and repeated hours', () => {
    assert.equal(copenhagenInstant('2026-03-29T02:30'), null);
    assert.equal(copenhagenInstant('2026-10-25T02:30'), '2026-10-25T01:30:00.000Z');
    assert.equal(copenhagenInstant('2026-07-01T12:00'), '2026-07-01T10:00:00.000Z');
    assert.equal(copenhagenInstant('2026-02-30T12:00'), null);
    assert.equal(copenhagenInput('2026-07-01T10:00:00Z'), '2026-07-01T12:00');
    assert.equal(danishDateTime('2026-07-01T10:00:00Z'), '2026.07.01 12:00');
    assert.equal(danishDateTime('2026-12-31T23:30:00Z'), '2027.01.01 00:30');
    assert.equal(danishDateTime('2026-07-01T10:00:00Z', require('../calendar-utils.js').formatCompactDate), '20260701 12:00');
});

test('post dates use Copenhagen rather than UTC', () => {
    assert.equal(copenhagenDate('2026-06-30T22:30:00Z'), '2026-07-01');
    assert.equal(copenhagenDate('2026-12-31T23:30:00Z'), '2027-01-01');
});

test('parsePostBody understands titles, bold, italic and photo placeholders', () => {
    const { parsePostBody } = require('../community-utils.js');
    const blocks = parsePostBody('# Hej\nEn **fed** og *kursiv* linje\n[[foto 2]]\nSlut');
    assert.deepEqual(blocks.map(block => block.type), ['title', 'text', 'photo', 'text']);
    assert.deepEqual(blocks[1].parts, [{ text: 'En ' }, { text: 'fed', bold: true }, { text: ' og ' }, { text: 'kursiv', italic: true }, { text: ' linje' }]);
    assert.equal(blocks[2].index, 1);
});
