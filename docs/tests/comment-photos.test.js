'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

function setup({ files = [], cameraFiles = [], upload = async () => ({ error: null }), list, remove } = {}) {
    const calls = { inserts: [], uploads: [], messages: [] };
    const fileInput = selected => ({
        files: selected,
        get value() { return this.files.length ? 'selected' : ''; },
        set value(value) { if (!value) this.files = []; },
    });
    const elements = {
        commentBody: { value: 'A photo' },
        commentPhotos: fileInput(files),
        commentCamera: fileInput(cameraFiles),
        commentSubmit: { disabled: false },
        commentList: { lastElementChild: null },
        photoSelection: { textContent: '' },
        photoCount: { textContent: '', hidden: true },
        clearPhotosBtn: { hidden: true },
        photoPickerModal: { classList: { add() {}, remove() {} } },
        takePhotoBtn: { focus() {} },
        attachPhotoBtn: { focus() {} },
        appShell: { append() {} },
    };
    const storage = {
        upload: async (...args) => { calls.uploads.push(args); return upload(...args); },
        list: list || (async () => ({ data: [], error: null })),
        remove: remove || (async () => ({ data: [], error: null })),
    };
    const context = vm.createContext({
        document: { getElementById: id => elements[id], addEventListener() {} },
        crypto: { getRandomValues: bytes => bytes.fill(1) },
        supabaseStub: {
            from: () => ({ insert: value => {
                calls.inserts.push(value);
                return { select: () => ({ single: async () => ({ data: { id: 'comment-id' }, error: null }) }) };
            } }),
            storage: { from: () => storage },
        },
        recordToast: (...args) => calls.messages.push(args),
    });
    vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'projects.js'), 'utf8'), context);
    vm.runInContext(`
        let currentUser = { id: 'another-user' };
        let supabaseClient = supabaseStub;
        const $ = id => document.getElementById(id);
        const bookerNameFromUser = () => 'Another user';
        const showToast = recordToast;
        const syncModalLock = () => {};
        openIdeaId = 'idea-id';
        loadIdeas = async () => {};
    `, context);
    return { calls, elements, context, submit: () => vm.runInContext('submitComment({ preventDefault() {} })', context) };
}

test('a user can attach photos to their comment on an idea', async () => {
    const photo = { type: 'image/png', size: 1024 };
    const { calls, elements, submit } = setup({ files: [photo] });
    await submit();
    assert.equal(calls.inserts[0].idea_id, 'idea-id');
    assert.match(calls.uploads[0][0], /^idea-id\/comment-id\/[0-9a-f]{32}\.png$/);
    assert.equal(calls.uploads[0][1], photo);
    assert.equal(elements.commentSubmit.disabled, false);
});

test('a camera photo and selected photos are uploaded together and cleared', async () => {
    const selected = { type: 'image/png', size: 1024 };
    const captured = { type: 'image/jpeg', size: 2048 };
    const { calls, elements, submit } = setup({ files: [selected], cameraFiles: [captured] });
    await submit();
    assert.equal(calls.uploads.length, 2);
    assert.equal(calls.uploads[0][1], selected);
    assert.equal(calls.uploads[1][1], captured);
    assert.match(calls.uploads[1][0], /\.jpg$/);
    assert.equal(elements.commentPhotos.value, '');
    assert.equal(elements.commentCamera.value, '');
    assert.equal(elements.photoSelection.textContent, '');
});

test('the picker shows the number selected and can clear both sources', () => {
    const { context, elements } = setup({
        files: [{ type: 'image/png', size: 1024 }],
        cameraFiles: [{ type: 'image/jpeg', size: 2048 }],
    });
    vm.runInContext('openPhotoPicker()', context);
    assert.equal(elements.photoSelection.textContent, '2 billeder valgt');
    assert.equal(elements.photoCount.textContent, '2');
    assert.equal(elements.photoCount.hidden, false);
    assert.equal(elements.clearPhotosBtn.hidden, false);
    vm.runInContext('clearPhotoSelection()', context);
    assert.equal(elements.photoSelection.textContent, '');
    assert.equal(elements.photoCount.hidden, true);
    assert.equal(elements.clearPhotosBtn.hidden, true);
});

test('invalid photos are rejected before creating a comment', async () => {
    for (const file of [{ type: 'image/svg+xml', size: 100 }, { type: 'image/jpeg', size: 10485761 }]) {
        const { calls, submit } = setup({ files: [file] });
        await submit();
        assert.equal(calls.inserts.length, 0);
        assert.match(calls.messages[0][0], /JPEG, PNG/);
    }
});

test('an unsupported camera image is rejected without creating a comment', async () => {
    const { calls, submit } = setup({ cameraFiles: [{ type: 'image/heic', size: 1024 }] });
    await submit();
    assert.equal(calls.inserts.length, 0);
    assert.match(calls.messages[0][0], /JPEG, PNG/);
});

test('a failed photo upload does not hide the saved comment', async () => {
    const { calls, elements, submit } = setup({
        files: [{ type: 'image/jpeg', size: 10 }],
        upload: async () => ({ error: { message: 'storage unavailable' } }),
    });
    await submit();
    assert.equal(calls.inserts.length, 1);
    assert.match(calls.messages[0][0], /Kommentaren er gemt.*kunne ikke uploades/);
    assert.equal(elements.commentSubmit.disabled, false);
});

test('listing photos fetches all pages for cleanup', async () => {
    const { context } = setup({
        list: async (_folder, options) => ({
            data: options.offset === 0
                ? Array.from({ length: 100 }, (_, i) => ({ id: String(i), name: `${i}.png` }))
                : [{ id: '100', name: '100.png' }],
            error: null,
        }),
    });
    const paths = await vm.runInContext("commentPhotoPaths({ idea_id: 'idea', id: 'comment' })", context);
    assert.equal(paths.length, 101);
    assert.equal(paths[100], 'idea/comment/100.png');
});

test('cleanup fails if storage does not delete every requested photo', async () => {
    const { context } = setup({
        list: async () => ({ data: [{ id: '1', name: 'photo.png' }], error: null }),
        remove: async () => ({ data: [], error: null }),
    });
    await assert.rejects(
        vm.runInContext("removeCommentPhotos([{ idea_id: 'idea', id: 'comment' }])", context),
        /Ikke alle billeder kunne slettes/,
    );
});
