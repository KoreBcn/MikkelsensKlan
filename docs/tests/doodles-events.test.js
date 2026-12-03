'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const calendar = require('../calendar-utils.js');

function setup() {
    const calls = [];
    const elements = {
        doodleTitle: { value: 'Planlægning' },
        doodleDescription: { value: 'Vælg en dato' },
        doodleDeadline: { value: '2030-07-01T12:00' },
        doodleDateInputs: { querySelectorAll: () => [{ value: '2030-07-02' }, { value: '2030-07-03' }] },
        doodleFormError: { textContent: '' },
        doodleStatus: { textContent: '' },
        eventTitle: { value: 'Fælles arbejde' },
        eventDescription: { value: '' },
        eventStart: { value: '2030-07-02' },
        eventEnd: { value: '2030-07-03' },
        eventError: { textContent: '' },
        eventSave: { disabled: false },
    };
    const client = {
        rpc: async (name, args) => { calls.push({ name, args }); return { error: null }; },
        from: table => ({ insert: values => {
            calls.push({ table, values });
            return { select: () => ({ single: async () => ({ data: { id: 'event' }, error: null }) }) };
        } }),
    };
    const context = vm.createContext({
        document: { addEventListener() {} }, client,
        $: id => elements[id],
        isAdminUser: user => !!user && user.admin,
        isValidIsoDate: calendar.isValidIsoDate,
        validateBookingDates: calendar.validateBookingDates,
        todayIso: () => '2030-01-01',
        copenhagenInstant: () => '2030-07-01T10:00:00.000Z',
        openCommunityModal() {}, closeCommunityModal() {},
        showToast() {}, window: { confirm: () => true },
    });
    vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'doodles-events.js'), 'utf8'), context);
    const renderActualDoodles = context.renderDoodles;
    vm.runInContext(`
        let currentUser = { id: 'me', admin: true };
        let supabaseClient = client;
        loadDoodles = async () => {};
        renderDoodles = () => {};
        loadSpecialEvents = async () => {};
        setDoodleView = () => {};
    `, context);
    const submit = code => vm.runInContext(`${code}({ preventDefault() {}, currentTarget: { querySelector: () => ({ disabled: false }) } })`, context);
    return { context, calls, elements, submit, renderActualDoodles };
}

test('only admins create a poll, with distinct date choices', async () => {
    const { context, calls, elements, submit } = setup();
    await submit('submitDoodle');
    assert.equal(calls[0].name, 'create_doodle');
    assert.deepEqual(Array.from(calls[0].args.p_dates), ['2030-07-02', '2030-07-03']);
    elements.doodleDateInputs.querySelectorAll = () => [{ value: '2030-07-02' }, { value: '2030-07-02' }];
    await submit('submitDoodle');
    assert.match(elements.doodleFormError.textContent, /gentagelser/);
    vm.runInContext('currentUser.admin = false', context);
    await submit('submitDoodle');
    assert.equal(calls.length, 1);
});

test('members can change or remove their choice for each date until closing', async () => {
    const { context, calls } = setup();
    vm.runInContext("currentUser.admin = false; doodles = [{id:'poll', result:'voting'}]", context);
    await vm.runInContext("setDoodleVote('poll', '2030-07-02', 1)", context);
    await vm.runInContext("setDoodleVote('poll', '2030-07-03', -1)", context);
    await vm.runInContext("setDoodleVote('poll', '2030-07-02', -1)", context);
    await vm.runInContext("setDoodleVote('poll', '2030-07-02', null)", context);
    assert.deepEqual(calls.map(call => call.args.p_choice), [1, -1, -1, null]);
    vm.runInContext("doodles[0].result = 'completed'", context);
    await vm.runInContext("setDoodleVote('poll', '2030-07-03', 1)", context);
    assert.equal(calls.length, 4);
});

test('each date shows the names and counts for and against, including closed polls', async () => {
    const { context, calls, elements, renderActualDoodles } = setup();
    const node = (tag, className, text) => ({
        tag, className, text, attributes: {}, children: [],
        classList: { toggle() {} },
        setAttribute(name, value) { this.attributes[name] = value; },
        addEventListener(_name, listener) { this.click = listener; },
        append(...children) { this.children.push(...children); },
        replaceChildren() { this.children = []; },
    });
    context.el = node;
    context.danishDateTime = () => 'frist';
    elements.doodleList = node('ul');
    elements.doodleEmpty = { hidden: true };
    vm.runInContext(`
        currentUser.admin = false;
        doodles = [{id:'poll', title:'Fest', description:'', deadline:'2030-01-01', result:'voting'}];
        doodleDates = [{doodle_id:'poll', date:'2030-07-02'}];
        doodleVotes = [
            {doodle_id:'poll', date:'2030-07-02', user_id:'a', choice:1, voter_name:'Anna'},
            {doodle_id:'poll', date:'2030-07-02', user_id:'me', choice:-1, voter_name:'Bo'}
        ];
    `, context);
    renderActualDoodles();
    const card = elements.doodleList.children[0].children[2].children[0];
    const [, yes, no] = card.children[0].children;
    assert.equal(yes.children[1].text, '1');
    assert.equal(no.children[1].text, '1');
    assert.equal(yes.attributes['aria-pressed'], 'false');
    assert.equal(no.attributes['aria-pressed'], 'true');
    assert.equal(card.children[1].text, 'Kan: Anna');
    assert.equal(card.children[2].text, 'Kan ikke: Bo');
    await yes.click();
    assert.equal(calls[0].args.p_choice, 1);
    await no.click();
    assert.equal(calls[1].args.p_choice, null);
    vm.runInContext("doodles[0].result = 'completed'; doodleView = 'completed'", context);
    renderActualDoodles();
    const closedRow = elements.doodleList.children[0].children[2].children[0].children[0];
    assert.equal(closedRow.children[1].disabled, true);
    assert.equal(closedRow.children[2].disabled, true);
});

test('only admins create events; an event is saved separately from bookings', async () => {
    const { context, calls, elements, submit } = setup();
    vm.runInContext('currentUser.admin = false', context);
    await submit('submitEvent');
    assert.equal(calls.length, 0);
    vm.runInContext('currentUser.admin = true', context);
    elements.eventEnd.value = '2030-07-01';
    await submit('submitEvent');
    assert.match(elements.eventError.textContent, /før/);
    elements.eventEnd.value = '2030-07-03';
    await submit('submitEvent');
    assert.equal(calls.length, 1);
    assert.equal(calls[0].table, 'special_events');
    assert.equal(calls[0].values.start_date, '2030-07-02');
});
