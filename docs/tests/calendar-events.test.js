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
