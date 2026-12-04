'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { rankIdeas, formatVoters, parseIdeaForm, formatBudget, formatDateTime } = require('../projects-utils.js');

const idea = (id, insert_time) => ({ id, insert_time });

test('ideas move up as they collect votes; ties share a rank and keep age order', () => {
    const ideas = [idea('a', '2026-01-01'), idea('b', '2026-01-02'), idea('c', '2026-01-03'), idea('d', '2026-01-04')];
    const votes = [
        { idea_id: 'c', user_id: 'u1' }, { idea_id: 'c', user_id: 'u2' },
        { idea_id: 'b', user_id: 'u1' }, { idea_id: 'd', user_id: 'u1' },
    ];
    const ranked = rankIdeas(ideas, votes);
    assert.deepEqual(ranked.map(i => i.id), ['c', 'b', 'd', 'a']);
    assert.deepEqual(ranked.map(i => i.rank), [1, 2, 2, 4]);
    assert.deepEqual(ranked.map(i => i.voteCount), [2, 1, 1, 0]);
});

test('voter labels show the names for the selected idea and handle no votes', () => {
    const votes = [
        { idea_id: 'a', voter_name: 'Anna' },
        { idea_id: 'b', voter_name: 'Berta' },
        { idea_id: 'a', voter_name: 'Carlos' },
    ];
    assert.equal(formatVoters(votes, 'a'), 'Stemmer fra: Anna, Carlos');
    assert.equal(formatVoters(votes, 'b'), 'Stemmer fra: Berta');
    assert.equal(formatVoters(votes, 'c'), 'Ingen stemmer endnu');
});

test('parseIdeaForm requires a title and validates optional budget and date', () => {
    assert.match(parseIdeaForm({ title: '  ' }).error, /titel/);
    assert.match(parseIdeaForm({ title: 'x', budget: '-5' }).error, /[Bb]udget/);
    assert.match(parseIdeaForm({ title: 'x', budget: 'abc' }).error, /[Bb]udget/);
    assert.match(parseIdeaForm({ title: 'x', startDate: '2026.13.01' }).error, /YYYY\.MM\.DD/);
    assert.deepEqual(parseIdeaForm({ title: ' Cabin ', budget: '1500,50', startDate: '2027.06.01', timeRequired: ' 2 weeks ', comments: 'Nice' }).value, {
        title: 'Cabin', comments: 'Nice', estimated_budget: 1500.5, estimated_start_date: '2027-06-01', time_required: '2 weeks', status: 'Idea',
    });
    assert.deepEqual(parseIdeaForm({ title: 'Minimal', status: 'Planning' }).value, {
        title: 'Minimal', comments: '', estimated_budget: null, estimated_start_date: null, time_required: '', status: 'Planning',
    });
    assert.match(parseIdeaForm({ title: 'x', status: 'Dreaming' }).error, /status/);
});

test('project timestamps use dotted dates and local time', () => {
    assert.equal(formatDateTime(new Date(2027, 0, 2, 3, 4)), '2027.01.02 03:04');
    assert.equal(formatDateTime('invalid'), '');
});

test('formatBudget leaves empty values blank', () => {
    assert.equal(formatBudget(null), '');
    assert.equal(formatBudget(12500), '12.500');
});
