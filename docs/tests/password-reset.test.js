'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

function setup(resetPasswordForEmail) {
    const elements = {
        loginEmail: { value: ' person@example.com ' },
        forgotButton: { disabled: false },
        authMessage: { textContent: '', classList: { toggle() {} } },
    };
    const context = vm.createContext({
        document: { getElementById: id => elements[id], addEventListener() {} },
        window: { location: { origin: 'https://example.com', pathname: '/app/' } },
        resetPasswordForEmail,
    });
    vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'app.js'), 'utf8'), context);
    vm.runInContext('supabaseClient = { auth: { resetPasswordForEmail } }', context);
    return { elements, send: () => vm.runInContext('sendPasswordLink()', context) };
}

test('reset requests use the app redirect and do not promise delivery', async () => {
    let request;
    const { elements, send } = setup(async (email, options) => {
        request = { email, redirectTo: options.redirectTo };
        return { error: null };
    });
    await send();
    assert.deepEqual(request, { email: 'person@example.com', redirectTo: 'https://example.com/app/' });
    assert.match(elements.authMessage.textContent, /Hvis.*kan du snart modtage/);
    assert.equal(elements.forgotButton.disabled, false);
});

test('reset request errors and network failures are not reported as success', async () => {
    for (const reset of [
        async () => ({ error: { status: 400 } }),
        async () => { throw new Error('network error'); },
    ]) {
        const { elements, send } = setup(reset);
        await send();
        assert.match(elements.authMessage.textContent, /kunne ikke bestilles/);
        assert.equal(elements.forgotButton.disabled, false);
    }
    const limited = setup(async () => ({ error: { status: 429 } }));
    await limited.send();
    assert.match(limited.elements.authMessage.textContent, /For mange anmodninger/);
    assert.equal(limited.elements.forgotButton.disabled, false);
});
