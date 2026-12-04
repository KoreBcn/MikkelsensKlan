'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const calendar = require('../calendar-utils.js');

test('calendar selection rejects blocked event dates and ranges but allows other events', () => {
    const messages = [];
    const context = vm.createContext({
        document: { addEventListener() {} },
        formatLocalDate: () => '2099-01-01',
        canStartOn: () => true,
        findConflict: () => null,
        orderRange: calendar.orderRange,
        isAdminUser: () => false,
        messages,
    });
    vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'app.js'), 'utf8'), context);
    vm.runInContext(`
        let specialEvents = [
            {start_date:'2099-07-02',end_date:'2099-07-03',allow_booking_overlap:false},
            {start_date:'2099-07-05',end_date:'2099-07-05',allow_booking_overlap:true}
        ];
        showToast = message => messages.push(message);
        render = () => {};
        onDayClick('2099-07-02', []);
    `, context);
    assert.match(messages[0], /kan ikke bookes/);
    assert.equal(vm.runInContext('selection.start', context), null);
    vm.runInContext("onDayClick('2099-07-01', []); onDayClick('2099-07-04', [])", context);
    assert.match(messages[1], /overlapper en begivenhed/);
    assert.equal(vm.runInContext('selection.end', context), null);
    vm.runInContext("selection = {start:null,end:null}; onDayClick('2099-07-05', [])", context);
    assert.equal(vm.runInContext('selection.start', context), '2099-07-05');
});

test('date picker navigates months and writes a formatted date to its input', () => {
    const node = (tag, className = '', text = '') => ({
        tag, className, textContent: text, children: [], attributes: {}, handlers: {}, style: {}, hidden: false,
        classList: { toggle() {} },
        setAttribute(name, value) { this.attributes[name] = value; },
        getAttribute(name) { return this.attributes[name]; },
        append(...children) { this.children.push(...children); },
        replaceChildren() { this.children = []; },
        addEventListener(name, fn) { this.handlers[name] = fn; },
        dispatchEvent(event) { if (this.handlers[event.type]) this.handlers[event.type](event); },
        getBoundingClientRect() { return { right: 300, bottom: 100 }; },
        focus() {},
        querySelector(selector) {
            const all = this.children.flatMap(child => [child, ...descendants(child)]);
            if (selector.startsWith('[aria-label=')) return all.find(child => child.attributes['aria-label'] === selector.split('"')[1]);
            return all.find(child => child.className === 'date-picker-day' && !child.disabled);
        },
    });
    const descendants = element => element.children.flatMap(child => [child, ...descendants(child)]);
    const input = node('input');
    input.value = '2027.01.03';
    input.labels = [{ textContent: 'Fra' }];
    input.before = wrapper => { input.wrapper = wrapper; };
    const context = vm.createContext({
        ...calendar, Event, window: { innerWidth: 320, innerHeight: 700 },
        document: { createElement: tag => node(tag), addEventListener() {} },
    });
    vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'app.js'), 'utf8'), context);
    context.addCompactDatePicker(input);
    const [, button, panel] = input.wrapper.children;
    button.handlers.click();
    assert.equal(panel.hidden, false);
    assert.equal(descendants(panel).find(item => item.className === 'calendar-week-number').textContent, '53');
    descendants(panel).find(item => item.attributes['aria-label'] === 'Næste måned').handlers.click();
    assert.equal(panel.children[0].children[1].textContent, 'februar 2027');
    descendants(panel).find(item => item.attributes['aria-label'] === '2027.02.03').handlers.click();
    assert.equal(input.value, '2027.02.03');
    assert.equal(panel.hidden, true);
    assert.equal(button.attributes['aria-expanded'], 'false');
    context.addCompactDatePicker(input, calendar.formatCompactDate);
    const [, doodleButton, doodlePanel] = input.wrapper.children;
    doodleButton.handlers.click();
    descendants(doodlePanel).find(item => item.attributes['aria-label'] === '20270204').handlers.click();
    assert.equal(input.value, '20270204');
});
