'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

function setup(href, registration) {
    const calls = [];
    const location = new URL(href);
    const context = vm.createContext({
        URL, window: { location },
        document: { addEventListener() {} },
        navigator: { serviceWorker: {
            getRegistration: async scope => { calls.push(['get', scope]); return registration; },
            register: async script => { calls.push(['register', script]); },
        } },
    });
    vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'app.js'), 'utf8'), context);
    return { calls, configure: () => vm.runInContext('configureServiceWorker()', context) };
}

test('local app unregisters only its own service worker', async () => {
    let removed = 0;
    const registration = {
        scope: 'http://localhost:5000/app/',
        active: { scriptURL: 'http://localhost:5000/app/sw.js' },
        unregister: async () => { removed++; },
    };
    const local = setup('http://localhost:5000/app/index.html', registration);
    await local.configure();
    assert.equal(removed, 1);
    assert.deepEqual(local.calls, [['get', 'http://localhost:5000/app/']]);
    registration.active.scriptURL = 'http://localhost:5000/other-sw.js';
    await local.configure();
    assert.equal(removed, 1);
    registration.active.scriptURL = 'http://localhost:5000/app/sw.js';
    registration.scope = 'http://localhost:5000/';
    await local.configure();
    assert.equal(removed, 1);
});

test('deployed sites continue registering their offline worker', async () => {
    const deployed = setup('https://example.com/app/', null);
    await deployed.configure();
    assert.deepEqual(deployed.calls, [['register', 'sw.js']]);
});
