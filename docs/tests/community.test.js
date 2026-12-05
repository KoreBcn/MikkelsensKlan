'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

function setup() {
    const calls = [];
    let registrations = 0;
    const result = () => ({ select: () => ({ single: async () => ({ data: { choice: 1 }, error: null }) }) });
    const context = vm.createContext({
        document: { addEventListener: () => registrations++ },
        calls,
        client: { from: table => ({
            insert: values => { calls.push({ table, operation: 'insert', values }); return result(); },
            update: values => {
                const call = { table, operation: 'update', values, filters: [] };
                calls.push(call);
                const builder = { eq: (field, value) => { call.filters.push([field, value]); return builder; }, ...result() };
                return builder;
            },
        }) },
    });
    vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'community.js'), 'utf8'), context);
    vm.runInContext(`
        let currentUser = { id: 'me' };
        let supabaseClient = client;
        const showToast = () => {};
        loadInitiatives = async () => {};
        initiatives = [{ id: 'proposal', result: 'voting' }];
        activeInitiativeId = 'proposal';
    `, context);
    return { context, calls, registrations };
}

test('community controls and posts are initialized at script scope', () => {
    const { context, registrations } = setup();
    assert.equal(registrations, 1);
    assert.equal(vm.runInContext('typeof loadPosts', context), 'function');
});

test('members can create or change one vote while voting is open', async () => {
    const { context, calls } = setup();
    await vm.runInContext('voteInitiative(1)', context);
    assert.equal(calls[0].operation, 'insert');
    assert.equal(calls[0].values.initiative_id, 'proposal');
    assert.equal(calls[0].values.choice, 1);
    vm.runInContext("initiativeVotes = [{ initiative_id: 'proposal', user_id: 'me', choice: 1 }]", context);
    await vm.runInContext('voteInitiative(-1)', context);
    assert.equal(calls[1].operation, 'update');
    assert.equal(calls[1].values.choice, -1);
    assert.deepEqual(calls[1].filters, [['initiative_id', 'proposal'], ['user_id', 'me']]);
    vm.runInContext("initiatives[0].result = 'dismissed'", context);
    await vm.runInContext('voteInitiative(1)', context);
    assert.equal(calls.length, 2);
});

test('list buttons show each count and vote without opening the initiative', async () => {
    const { context, calls } = setup();
    context.el = (tag, className, text) => ({
        tag, className, text, attributes: {}, children: [],
        classList: { toggle() {} },
        setAttribute(name, value) { this.attributes[name] = value; },
        addEventListener(_name, listener) { this.click = listener; },
        append(...children) { this.children.push(...children); },
    });
    vm.runInContext(`
        activeInitiativeId = null;
        initiatives = [{ id: 'proposal', title: 'Test', result: 'voting', positive_votes: 3, negative_votes: 2 }];
        initiativeVotes = [{ initiative_id: 'proposal', user_id: 'me', choice: -1 }];
        var yesButton = initiativeVoteButton(initiatives[0], 1);
        var noButton = initiativeVoteButton(initiatives[0], -1);
    `, context);
    assert.equal(context.yesButton.children[1].text, '3');
    assert.equal(context.noButton.children[1].text, '2');
    assert.equal(context.yesButton.attributes['aria-pressed'], 'false');
    assert.equal(context.noButton.attributes['aria-pressed'], 'true');
    await context.yesButton.click();
    assert.equal(calls[0].operation, 'update');
    assert.equal(calls[0].values.choice, 1);
    assert.equal(vm.runInContext('activeInitiativeId', context), null);
    vm.runInContext("initiatives[0].result = 'approved'; var closedButton = initiativeVoteButton(initiatives[0], 1);", context);
    assert.equal(context.closedButton.disabled, true);
});

test('initiative list shows voter names separately for and against each initiative', () => {
    const { context } = setup();
    const node = (tag, className = '', text = '') => ({
        tag, className, text, children: [],
        classList: { toggle() {} },
        setAttribute() {},
        addEventListener() {},
        append(...children) { this.children.push(...children); },
        replaceChildren() { this.children = []; },
    });
    const elements = { initiativeList: node('ul'), initiativeEmpty: node('p') };
    context.$ = id => elements[id];
    context.el = node;
    context.danishDateTime = () => '2030.07.01 12:00';
    vm.runInContext(`
        initiatives = [{ id: 'proposal', title: 'Test', author_name: 'Bo', result: 'voting', positive_votes: 1, negative_votes: 1 }];
        initiativeVotes = [
            { initiative_id: 'proposal', user_id: 'a', choice: 1, voter_name: 'Anna' },
            { initiative_id: 'proposal', user_id: 'b', choice: -1, voter_name: 'Bo' },
            { initiative_id: 'other', user_id: 'c', choice: 1, voter_name: 'Carl' },
        ];
        renderInitiatives();
    `, context);
    const text = elements.initiativeList.children[0].children[0].children[0];
    assert.equal(text.children[3].text, 'For: Anna · Imod: Bo');
    assert.equal(vm.runInContext("initiativeVoterSummary('other')", context), 'For: Carl · Imod: Ingen');
    assert.equal(vm.runInContext("initiativeVoterSummary('empty')", context), 'For: Ingen · Imod: Ingen');
});

test('initiative forms save only the title, description and deadline', async () => {
    const { context, calls } = setup();
    const elements = {
        initiativeName: { value: '  Titel  ' },
        initiativeText: { value: '  Beskrivelse  ' },
        initiativeDeadline: { value: '20300701' },
        initiativeDeadlineTime: { value: '12:00' },
        initiativeFormError: { textContent: '' },
    };
    context.$ = id => elements[id];
    context.parseIdeaForm = require('../projects-utils.js').parseIdeaForm;
    context.parseDisplayDate = require('../calendar-utils.js').parseDisplayDate;
    context.copenhagenInstant = () => '2030-07-01T10:00:00.000Z';
    context.bookerNameFromUser = () => 'Anna';
    vm.runInContext('closeCommunityModal = () => {}', context);
    await vm.runInContext('submitInitiative({ preventDefault() {} })', context);
    assert.deepEqual(Object.keys(calls[0].values).sort(), ['author_name', 'comments', 'deadline', 'title']);
    assert.equal(calls[0].values.title, 'Titel');
    assert.equal(calls[0].values.comments, 'Beskrivelse');

    vm.runInContext("editingInitiativeId = 'proposal'", context);
    context.copenhagenInput = () => '2030-07-01T12:00';
    vm.runInContext("initiatives[0].deadline = '2030-07-01T10:00:00.000Z'", context);
    await vm.runInContext('submitInitiative({ preventDefault() {} })', context);
    assert.deepEqual(Object.keys(calls[1].values).sort(), ['comments', 'deadline', 'title']);
});

test('posts show comments inline, retain collapsed state, and offer owner icon actions', () => {
    const { context } = setup();
    const node = (tag, className = '', text = '') => ({
        tag, className, text, children: [], attributes: {}, hidden: false,
        classList: { toggle() {} },
        setAttribute(name, value) { this.attributes[name] = value; },
        addEventListener(_name, listener) { this.click = listener; },
        append(...children) { this.children.push(...children); },
        replaceChildren() { this.children = []; },
    });
    const elements = Object.fromEntries(['postsMonthTitle', 'postsNextMonth', 'postsHeading', 'postsShowMonth', 'postsEmpty', 'postsList', 'postsCalendar'].map(id => [id, node('div')]));
    context.$ = id => elements[id];
    context.el = node;
    context.iconButton = (icon, label) => { const button = node('button', icon); button.setAttribute('aria-label', label); return button; };
    context.isAdminUser = () => false;
    context.copenhagenDate = value => String(value).slice(0, 10);
    context.danishDateTime = value => value;
    context.formatDisplayDate = value => value.replace(/-/g, '');
    context.parsePostBody = require('../community-utils.js').parsePostBody;
    context.monthGrid = require('../calendar-utils.js').monthGrid;
    context.isoWeekNumber = require('../calendar-utils.js').isoWeekNumber;
    vm.runInContext(`
        renderCommunityPhotos = async () => {};
        postYear = 2030; postMonth = 6;
        posts = [{id:'p', user_id:'me', author_name:'Anna', body:'Hej', insert_time:'2030-07-02T10:00:00Z'}];
        postComments = [{id:'c', post_id:'p', author_name:'Bo', body:'Svar', insert_time:'2030-07-02T11:00:00Z'}];
        renderPosts();
    `, context);
    let card = elements.postsList.children[0];
    let actions = card.children[3];
    let comments = card.children[4];
    assert.equal(comments.hidden, false);
    assert.equal(comments.children[0].children[1].text, 'Svar');
    assert.equal(actions.children[1].attributes['aria-label'], 'Rediger opslag');
    assert.equal(actions.children[2].attributes['aria-label'], 'Slet opslag');
    assert.equal(elements.postsCalendar.children[8].text, '27');
    assert.equal(elements.postsCalendar.children[9].text, '1');
    actions.children[3].click();
    assert.equal(comments.hidden, true);
    assert.equal(actions.children[3].attributes['aria-expanded'], 'false');
    vm.runInContext('renderPosts()', context);
    card = elements.postsList.children[0];
    assert.equal(card.children[4].hidden, true);
    vm.runInContext("currentUser.id = 'other'; renderPosts()", context);
    actions = elements.postsList.children[0].children[3];
    assert.equal(actions.children.length, 2);
});
