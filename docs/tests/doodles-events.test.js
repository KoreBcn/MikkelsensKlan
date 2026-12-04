'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const calendar = require('../calendar-utils.js');
const community = require('../community-utils.js');

function setup() {
    const calls = [];
    const elements = {
        doodleTitle: { value: 'Planlægning' },
        doodleDescription: { value: 'Vælg en dato' },
        doodleDeadline: { value: '2030.07.01' },
        doodleDeadlineTime: { value: '12:00' },
        doodleDateInputs: { querySelectorAll: () => [{ value: '2030.07.02' }, { value: '2030.07.03' }] },
        doodleFormError: { textContent: '' },
        doodleStatus: { textContent: '' },
        eventTitle: { value: 'Fælles arbejde' },
        eventDescription: { value: '' },
        eventStart: { value: '20300702' },
        eventEnd: { value: '20300703' },
        eventAllowOverlap: { checked: false },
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
        parseDisplayDate: calendar.parseDisplayDate,
        formatDisplayDate: calendar.formatDisplayDate,
        formatCompactDate: calendar.formatCompactDate,
        formatDoodleDate: calendar.formatDoodleDate,
        validateBookingDates: calendar.validateBookingDates,
        todayIso: () => '2030-01-01',
        bookerNameFromUser: () => 'Bo',
        copenhagenInstant: community.copenhagenInstant,
        copenhagenInput: community.copenhagenInput,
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
    elements.doodleDateInputs.querySelectorAll = () => [{ value: '20300702' }, { value: '20300702' }];
    await submit('submitDoodle');
    assert.match(elements.doodleFormError.textContent, /gentagelser/);
    vm.runInContext('currentUser.admin = false', context);
    await submit('submitDoodle');
    assert.equal(calls.length, 1);
});

test('creator and admins can edit, preserve an unchanged deadline, and confirm date removal', async () => {
    const { context, calls, elements, submit } = setup();
    const renderStates = [];
    context.renderDoodles = () => renderStates.push(vm.runInContext('doodleBusy', context));
    vm.runInContext(`
        currentUser.admin = false;
        doodles = [{id:'poll', user_id:'me', deadline:'2030-07-01T10:00:45Z', result:'completed'}];
        doodleDates = [{doodle_id:'poll', date:'2030-07-02'}, {doodle_id:'poll', date:'2030-07-04'}];
        editingDoodleId = 'poll';
    `, context);
    context.window.confirm = () => false;
    await submit('submitDoodle');
    assert.equal(calls.length, 0);
    context.window.confirm = () => true;
    await submit('submitDoodle');
    assert.equal(calls[0].name, 'update_doodle');
    assert.equal(calls[0].args.p_doodle_id, 'poll');
    assert.equal(calls[0].args.p_deadline, '2030-07-01T10:00:45Z');
    assert.deepEqual(Array.from(calls[0].args.p_dates), ['2030-07-02', '2030-07-03']);
    assert.equal(renderStates.at(-1), false);
    vm.runInContext("currentUser.id = 'other'", context);
    await submit('submitDoodle');
    assert.equal(calls.length, 1);
    vm.runInContext('currentUser.admin = true', context);
    elements.doodleDeadline.value = '20300702';
    await submit('submitDoodle');
    assert.equal(calls[1].name, 'update_doodle');
    assert.equal(calls[1].args.p_deadline, '2030-07-02T10:00:00.000Z');
});

test('editing fills the form with existing fields and date choices', () => {
    const { context, elements } = setup();
    const dates = [];
    elements.doodleForm = { reset() {} };
    elements.doodleDateInputs.replaceChildren = () => { dates.length = 0; };
    elements.doodleFormTitle = { textContent: '' };
    elements.doodleSave = { textContent: '' };
    elements.doodleTitle.focus = () => {};
    context.addDoodleDate = date => dates.push(date);
    vm.runInContext(`
        currentUser.admin = false;
        doodleDates = [{doodle_id:'poll', date:'2030-07-02'}, {doodle_id:'poll', date:'2030-07-03'}];
        openDoodleForm({id:'poll', user_id:'me', title:'Fest', description:'Hej', deadline:'2030-07-01T10:00:00Z'});
    `, context);
    assert.equal(elements.doodleFormTitle.textContent, 'Rediger afstemning');
    assert.equal(elements.doodleTitle.value, 'Fest');
    assert.equal(elements.doodleDescription.value, 'Hej');
    assert.equal(elements.doodleDeadline.value, '2030.07.01');
    assert.equal(elements.doodleDeadlineTime.value, '12:00');
    assert.deepEqual(dates, ['2030-07-02', '2030-07-03']);
    assert.equal(elements.doodleSave.textContent, 'Gem');
    vm.runInContext("openDoodleForm({id:'other', user_id:'other'})", context);
    assert.equal(elements.doodleTitle.value, 'Fest');
});

test('doodle date fields use dotted dates and the standard picker format', () => {
    const { context, elements } = setup();
    const node = () => ({
        children: [],
        setAttribute() {},
        addEventListener() {},
        append(...children) { this.children.push(...children); },
    });
    elements.doodleDateInputs = node();
    context.el = node;
    let pickerInput;
    context.addCompactDatePicker = input => { pickerInput = input; };
    vm.runInContext("addDoodleDate('2030-07-02')", context);
    const input = elements.doodleDateInputs.children[0].children[0];
    assert.equal(input.value, '2030.07.02');
    assert.equal(input.placeholder, 'YYYY.MM.DD');
    assert.equal(input.maxLength, 10);
    assert.equal(pickerInput, input);
});

test('members can change or remove their choice for each date until closing', async () => {
    const { context, calls } = setup();
    vm.runInContext("currentUser.admin = false; doodles = [{id:'poll', result:'voting'}]", context);
    await vm.runInContext("setDoodleVote('poll', '2030-07-02', 1)", context);
    await vm.runInContext("setDoodleVote('poll', '2030-07-03', -1)", context);
    await vm.runInContext("setDoodleVote('poll', '2030-07-03', 0)", context);
    await vm.runInContext("setDoodleVote('poll', '2030-07-02', -1)", context);
    await vm.runInContext("setDoodleVote('poll', '2030-07-02', null)", context);
    assert.deepEqual(calls.map(call => call.args.p_choice), [1, -1, 0, -1, null]);
    vm.runInContext("doodles[0].result = 'completed'", context);
    await vm.runInContext("setDoodleVote('poll', '2030-07-03', 1)", context);
    assert.equal(calls.length, 5);
});

test('grid shows counts and individual votes, including maybe and closed polls', async () => {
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
        doodleDates = [{doodle_id:'poll', date:'2030-07-02'}, {doodle_id:'poll', date:'2030-07-03'}];
        doodleVotes = [
            {doodle_id:'poll', date:'2030-07-02', user_id:'a', choice:1, voter_name:'Anna'},
            {doodle_id:'poll', date:'2030-07-02', user_id:'me', choice:0, voter_name:'Bo'},
            {doodle_id:'poll', date:'2030-07-03', user_id:'a', choice:-1, voter_name:'Anna'}
        ];
    `, context);
    renderActualDoodles();
    const grid = elements.doodleList.children[0].children[2];
    grid.scrollLeft = 120;
    let table = grid.children[0];
    let rows = table.children[2].children;
    assert.equal(table.children[1].children[0].children[1].text, '2. jul. 2030');
    assert.deepEqual(rows[0].children[1].children[0].children.map(child => child.text), ['✓ 1', '? 1', '✕ 0']);
    assert.equal(rows[1].children[0].text, 'Bo (dig)');
    const [yes, maybe] = rows[1].children[1].children[0].children;
    assert.equal(yes.attributes['aria-pressed'], 'false');
    assert.equal(yes.attributes['aria-label'], 'Kan, 2030.07.02, Fest');
    assert.equal(maybe.attributes['aria-pressed'], 'true');
    assert.equal(rows[2].children[0].text, 'Anna');
    assert.equal(rows[2].children[1].children[0].attributes['aria-label'], 'Kan');
    assert.equal(rows[2].children[2].children[0].attributes['aria-label'], 'Kan ikke');
    await yes.click();
    assert.equal(calls[0].args.p_choice, 1);
    assert.equal(vm.runInContext("doodleScrollPositions.get('poll')", context), 120);
    await maybe.click();
    assert.equal(calls[1].args.p_choice, null);
    vm.runInContext("doodles[0].result = 'completed'; doodleView = 'completed'", context);
    renderActualDoodles();
    table = elements.doodleList.children[0].children[2].children[0];
    rows = table.children[2].children;
    assert.equal(rows[1].children[1].children[0].attributes['aria-label'], 'Måske');
    assert.equal(rows[1].children[2].children[0].attributes['aria-label'], 'Intet svar');
});

test('only admins create events; an event is saved separately from bookings', async () => {
    const { context, calls, elements, submit } = setup();
    vm.runInContext('currentUser.admin = false', context);
    await submit('submitEvent');
    assert.equal(calls.length, 0);
    vm.runInContext('currentUser.admin = true', context);
    elements.eventStart.value = '2030.07.02';
    elements.eventEnd.value = '2030.07.01';
    await submit('submitEvent');
    assert.match(elements.eventError.textContent, /før/);
    elements.eventEnd.value = '2030.07.03';
    await submit('submitEvent');
    assert.equal(calls.length, 1);
    assert.equal(calls[0].table, 'special_events');
    assert.equal(calls[0].values.start_date, '2030-07-02');
    assert.equal(calls[0].values.allow_booking_overlap, false);
});
