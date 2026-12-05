'use strict';

let initiatives = [];
let initiativeVotes = [];
let initiativeComments = [];
let initiativeView = 'voting';
let activeInitiativeId = null;
let editingInitiativeId = null;
let initiativeTimer = null;
let posts = [];
let postComments = [];
let postYear;
let postMonth;
let postDay = null;
let collapsedPostComments = new Set();
let activePostId = null;
let editingPostId = null;
let communityBusy = false;

const canManageCommunity = item => item.user_id === currentUser.id || isAdminUser(currentUser);
const initiativeStatus = { voting: 'Afstemning', approved: 'Godkendt', dismissed: 'Afvist' };

function createCommunityPhotoControls(prefix) {
    const group = photoGroup(prefix);
    const wrapper = el('div', 'photo-attachment');
    const button = $('attachPhotoBtn').cloneNode(true);
    button.id = group.button;
    button.addEventListener('click', () => openPhotoPicker(prefix));
    const count = el('span', 'photo-count');
    count.id = group.count;
    count.hidden = true;
    count.setAttribute('aria-hidden', 'true');
    const status = el('span', 'sr-only');
    status.id = group.selection;
    status.setAttribute('role', 'status');
    status.setAttribute('aria-live', 'polite');
    wrapper.append(button, count, status);
    for (const [id, accept, capture] of [
        [group.photos, 'image/jpeg,image/png,image/webp,image/gif', false],
        [group.camera, 'image/*', true],
    ]) {
        const input = el('input', 'sr-only');
        input.id = id;
        input.type = 'file';
        input.accept = accept;
        input.tabIndex = -1;
        input.setAttribute('aria-hidden', 'true');
        if (capture) input.setAttribute('capture', 'environment');
        else input.multiple = true;
        input.addEventListener('change', () => updatePhotoSelection(prefix));
        wrapper.append(input);
    }
    $(`${prefix}PhotoSlot`).append(wrapper);
}

function selectedCommunityPhotos(prefix) {
    const group = photoGroup(prefix);
    return [...$(group.photos).files, ...$(group.camera).files];
}

function validateCommunityPhotos(files) {
    return files.every(file => Object.hasOwn(photoTypes, file.type) && file.size > 0 && file.size <= photoLimit);
}

async function uploadCommunityPhotos(folder, files, ordered = false) {
    let failed = 0;
    // Ordered names make the Nth attached photo match the [[foto N]] placeholder in a post.
    const stamp = Date.now().toString(36).padStart(9, '0');
    for (const [index, file] of files.entries()) {
        try {
            const random = Array.from(crypto.getRandomValues(new Uint8Array(16)), byte => byte.toString(16).padStart(2, '0')).join('');
            const { error } = await supabaseClient.storage.from('community-photos')
                .upload(`${folder}/${ordered ? `${stamp}-${String(index).padStart(2, '0')}-` : ''}${random}.${photoTypes[file.type]}`, file, { contentType: file.type });
            if (error) failed++;
        } catch (error) {
            failed++;
        }
    }
    if (failed) showToast(`${failed} billeder kunne ikke uploades. Teksten er gemt.`, 'error');
}

async function communityPhotoPaths(folder) {
    const paths = [];
    for (let offset = 0; ; offset += 100) {
        const { data, error } = await supabaseClient.storage.from('community-photos')
            .list(folder, { limit: 100, offset, sortBy: { column: 'name', order: 'asc' } });
        if (error) throw new Error(error.message);
        paths.push(...data.filter(file => file.id).map(file => `${folder}/${file.name}`));
        if (data.length < 100) return paths;
    }
}

async function removeCommunityPhotos(folders) {
    const paths = (await Promise.all(folders.map(communityPhotoPaths))).flat();
    for (let offset = 0; offset < paths.length; offset += 100) {
        const batch = paths.slice(offset, offset + 100);
        const { data, error } = await supabaseClient.storage.from('community-photos').remove(batch);
        if (error) throw new Error(error.message);
        if (!data || data.length !== batch.length) throw new Error('Ikke alle billeder kunne slettes.');
    }
}

async function renderCommunityPhotos(folder, container, slots = []) {
    try {
        const paths = await communityPhotoPaths(folder);
        if (!paths.length || !container.isConnected) return;
        const { data, error } = await supabaseClient.storage.from('community-photos').createSignedUrls(paths, 3600);
        if (error) throw new Error(error.message);
        if (!container.isConnected) return;
        for (const [index, photo] of data.entries()) {
            const target = slots[index] || container;
            if (photo.error || !photo.signedUrl) {
                target.append(el('span', 'form-error', 'Billedet kunne ikke hentes.'));
                continue;
            }
            const link = el('a', 'comment-photo');
            link.href = photo.signedUrl;
            link.target = '_blank';
            link.rel = 'noopener noreferrer';
            const image = el('img');
            image.src = photo.signedUrl;
            image.alt = 'Vedhæftet billede';
            image.loading = 'lazy';
            image.referrerPolicy = 'no-referrer';
            image.addEventListener('error', () => link.replaceWith(el('span', 'form-error', 'Billedet kunne ikke hentes.')));
            link.append(image);
            target.append(link);
        }
    } catch (error) {
        if (container.isConnected) container.append(el('span', 'form-error', `Billeder kunne ikke hentes: ${error.message}`));
    }
}

function renderRichText(container, body) {
    container.replaceChildren();
    const slots = [];
    for (const block of parsePostBody(body)) {
        if (block.type === 'photo') {
            const slot = el('div', 'comment-photos');
            slots[block.index] = slot;
            container.append(slot);
            continue;
        }
        const node = el(block.type === 'title' ? 'h4' : 'p');
        for (const part of block.parts) {
            const piece = el(part.bold ? 'strong' : part.italic ? 'em' : 'span', '', part.text);
            node.append(piece);
        }
        container.append(node);
    }
    return slots;
}

function openCommunityModal(id) {
    $(id).classList.add('open');
    syncModalLock();
}

function closeCommunityModal(id) {
    $(id).classList.remove('open');
    syncModalLock();
}

function resetCommunity() {
    clearTimeout(initiativeTimer);
    initiatives = [];
    initiativeVotes = [];
    initiativeComments = [];
    posts = [];
    postComments = [];
    postYear = undefined;
    postMonth = undefined;
    postDay = null;
    collapsedPostComments.clear();
    initiativeView = 'voting';
    $('initiativeVotingTab').classList.add('active');
    $('initiativeClosedTab').classList.remove('active');
    activeInitiativeId = null;
    activePostId = null;
    for (const id of ['initiativeModal', 'initiativeFormModal', 'postModal', 'postFormModal']) $(id).classList.remove('open');
    for (const prefix of ['initiativeComment', 'postComment', 'postForm']) clearPhotoSelection(prefix);
    syncModalLock();
}

async function loadInitiatives() {
    const [result, votes, comments] = await Promise.all([
        supabaseClient.from('initiative_results').select('*').order('insert_time', { ascending: false }),
        supabaseClient.rpc('initiative_voters'),
        supabaseClient.from('initiative_comments').select('*').order('insert_time', { ascending: true }),
    ]);
    const error = result.error || votes.error || comments.error;
    if (error) return showToast(`Initiativer kunne ikke hentes: ${error.message}`, 'error');
    initiatives = result.data;
    initiativeVotes = votes.data;
    initiativeComments = comments.data;
    renderInitiatives();
    if (activeInitiativeId) {
        if (initiatives.some(item => item.id === activeInitiativeId)) renderInitiativeDetails();
        else closeInitiativeDetails();
    }
    clearTimeout(initiativeTimer);
    const waits = initiatives.filter(item => item.result === 'voting')
        .map(item => Date.parse(item.deadline) - Date.parse(item.server_time) + 1000);
    if (waits.length) initiativeTimer = setTimeout(() => {
        if (currentUser) loadInitiatives();
    }, Math.min(Math.max(1000, Math.min(...waits)), 2147483647));
}

function setInitiativeView(view) {
    initiativeView = view;
    $('initiativeVotingTab').classList.toggle('active', view === 'voting');
    $('initiativeClosedTab').classList.toggle('active', view === 'closed');
    renderInitiatives();
}

function renderInitiatives() {
    const list = $('initiativeList');
    list.replaceChildren();
    const visible = initiatives.filter(item => (item.result === 'voting') === (initiativeView === 'voting'));
    $('initiativeEmpty').hidden = visible.length > 0;
    for (const item of visible) {
        const li = el('li', 'idea-item');
        const card = el('button', 'idea-card');
        card.type = 'button';
        const text = el('span', 'idea-text');
        text.append(el('strong', 'idea-name', item.title),
            el('span', 'idea-author', `af ${item.author_name} · ${initiativeStatus[item.result]}`),
            el('span', 'idea-author', `Frist: ${danishDateTime(item.deadline)}`),
            el('span', 'idea-author initiative-voter-summary', initiativeVoterSummary(item.id)));
        card.append(text);
        card.addEventListener('click', () => openInitiativeDetails(item.id));
        li.append(card, initiativeVoteButton(item, 1), initiativeVoteButton(item, -1));
        list.append(li);
    }
}

function initiativeVoterSummary(id) {
    const names = choice => initiativeVotes
        .filter(vote => vote.initiative_id === id && vote.choice === choice)
        .map(vote => vote.voter_name || 'Ukendt').join(', ') || 'Ingen';
    return `For: ${names(1)} · Imod: ${names(-1)}`;
}

function initiativeVoteButton(item, choice) {
    const positive = choice === 1;
    const count = positive ? item.positive_votes : item.negative_votes;
    const voted = initiativeVotes.some(vote => vote.initiative_id === item.id && vote.user_id === currentUser.id && vote.choice === choice);
    const button = el('button', `vote-btn initiative-vote-btn ${positive ? 'initiative-positive' : 'initiative-negative'}`);
    button.type = 'button';
    button.classList.toggle('voted', voted);
    button.setAttribute('aria-pressed', String(voted));
    button.setAttribute('aria-label', `${positive ? 'Stem for' : 'Stem imod'} ${item.title}, ${count} stemmer`);
    button.title = item.result === 'voting' ? (positive ? 'Stem for' : 'Stem imod') : 'Afstemningen er afsluttet';
    button.disabled = item.result !== 'voting';
    button.append(el('span', 'vote-arrow', positive ? '▲' : '▼'), el('span', 'vote-count', String(count)));
    button.addEventListener('click', () => voteInitiative(choice, item.id));
    return button;
}

function openInitiativeDetails(id) {
    activeInitiativeId = id;
    $('initiativeCommentBody').value = '';
    clearPhotoSelection('initiativeComment');
    renderInitiativeDetails();
    openCommunityModal('initiativeModal');
}

function closeInitiativeDetails() {
    activeInitiativeId = null;
    closeCommunityModal('initiativeModal');
}

function renderCommunityComments(listOrId, comments, category, parentId, deleteHandler) {
    const list = typeof listOrId === 'string' ? $(listOrId) : listOrId;
    list.replaceChildren();
    if (!comments.length) list.append(el('li', 'empty-note', 'Ingen kommentarer endnu.'));
    for (const comment of comments) {
        const item = el('li', 'comment');
        const head = el('div', 'comment-head');
        head.append(el('strong', '', comment.author_name), el('time', 'comment-time', danishDateTime(comment.insert_time)));
        if (isAdminUser(currentUser)) {
            const button = iconButton('delete', 'Slet kommentar', 'comment-remove');
            button.addEventListener('click', () => deleteHandler(comment));
            head.append(button);
        }
        const photos = el('div', 'comment-photos');
        item.append(head, el('p', 'comment-body', comment.body), photos);
        list.append(item);
        renderCommunityPhotos(`${category}/${parentId}/${comment.id}`, photos);
    }
}

function renderInitiativeDetails() {
    const item = initiatives.find(row => row.id === activeInitiativeId);
    if (!item) return;
    $('initiativeTitle').textContent = item.title;
    $('initiativeMeta').textContent = `af ${item.author_name} · ${initiativeStatus[item.result]} · Frist: ${danishDateTime(item.deadline)}`;
    $('initiativeDescription').textContent = item.comments;
    $('initiativeResult').textContent = `For: ${item.positive_votes} · Imod: ${item.negative_votes} — ${initiativeVoterSummary(item.id)}`;
    $('initiativeVoteActions').hidden = item.result !== 'voting';
    const ownVote = initiativeVotes.find(vote => vote.initiative_id === item.id && vote.user_id === currentUser.id);
    for (const [id, choice] of [['initiativeYes', 1], ['initiativeNo', -1]]) {
        $(id).classList.toggle('voted', !!ownVote && ownVote.choice === choice);
        $(id).setAttribute('aria-pressed', String(!!ownVote && ownVote.choice === choice));
    }
    $('initiativeEdit').hidden = !canManageCommunity(item);
    $('initiativeDelete').hidden = !canManageCommunity(item);
    renderCommunityComments('initiativeComments', initiativeComments.filter(comment => comment.initiative_id === item.id),
        'initiatives', item.id, deleteInitiativeComment);
}

async function voteInitiative(choice, initiativeId = activeInitiativeId) {
    const item = initiatives.find(row => row.id === initiativeId);
    if (!item || item.result !== 'voting' || communityBusy) return;
    communityBusy = true;
    try {
        const existing = initiativeVotes.find(vote => vote.initiative_id === item.id && vote.user_id === currentUser.id);
        const query = supabaseClient.from('initiative_votes');
        const result = existing
            ? await query.update({ choice }).eq('initiative_id', item.id).eq('user_id', currentUser.id).select('choice').single()
            : await query.insert({ initiative_id: item.id, choice }).select('choice').single();
        if (result.error) showToast(`Stemmen kunne ikke gemmes: ${result.error.message}`, 'error');
        await loadInitiatives();
    } finally {
        communityBusy = false;
    }
}

function openInitiativeForm(item) {
    editingInitiativeId = item ? item.id : null;
    $('initiativeFormTitle').textContent = item ? 'Rediger initiativ' : 'Nyt initiativ';
    $('initiativeName').value = item ? item.title : '';
    $('initiativeText').value = item ? item.comments : '';
    const deadline = item ? copenhagenInput(item.deadline) : '';
    $('initiativeDeadline').value = deadline ? formatDisplayDate(deadline.slice(0, 10)) : '';
    $('initiativeDeadlineTime').value = deadline ? deadline.slice(11) : '';
    $('initiativeFormError').textContent = '';
    openCommunityModal('initiativeFormModal');
    $('initiativeName').focus();
}

async function submitInitiative(event) {
    event.preventDefault();
    if (communityBusy) return;
    const parsed = parseIdeaForm({
        title: $('initiativeName').value, comments: $('initiativeText').value,
    });
    const previous = initiatives.find(item => item.id === editingInitiativeId);
    const date = parseDisplayDate($('initiativeDeadline').value);
    const localDeadline = date ? `${date}T${$('initiativeDeadlineTime').value}` : '';
    const deadline = previous && copenhagenInput(previous.deadline) === localDeadline
        ? previous.deadline : copenhagenInstant(localDeadline);
    if (parsed.error || !deadline) {
        $('initiativeFormError').textContent = parsed.error || 'Vælg en gyldig frist i dansk tid. Tidspunktet findes ikke ved skift til sommertid.';
        return;
    }
    const { title, comments } = parsed.value;
    const values = { title, comments };
    communityBusy = true;
    try {
        const result = editingInitiativeId
            ? await supabaseClient.from('initiatives').update({ ...values, deadline }).eq('id', editingInitiativeId).select('id').single()
            : await supabaseClient.from('initiatives').insert({ ...values, deadline, author_name: bookerNameFromUser(currentUser) }).select('id').single();
        if (result.error) {
            $('initiativeFormError').textContent = `Kunne ikke gemme initiativet: ${result.error.message}`;
            return;
        }
        closeCommunityModal('initiativeFormModal');
        await loadInitiatives();
    } finally {
        communityBusy = false;
    }
}

async function submitCommunityComment(event, type) {
    event.preventDefault();
    if (communityBusy) return;
    const initiative = type === 'initiative';
    const id = initiative ? activeInitiativeId : activePostId;
    const prefix = initiative ? 'initiativeComment' : 'postComment';
    const body = $(`${prefix}Body`).value.trim();
    const files = selectedCommunityPhotos(prefix);
    if (!id || !body) return showToast('Skriv en kommentar først.', 'error');
    if (!validateCommunityPhotos(files)) return showToast('Brug JPEG, PNG, WebP eller GIF på højst 10 MB pr. billede.', 'error');
    communityBusy = true;
    const button = event.currentTarget.querySelector('button[type="submit"]');
    button.disabled = true;
    try {
        const table = initiative ? 'initiative_comments' : 'post_comments';
        const parent = initiative ? { initiative_id: id } : { post_id: id };
        const { data, error } = await supabaseClient.from(table)
            .insert({ ...parent, author_name: bookerNameFromUser(currentUser), body }).select('id').single();
        if (error) return showToast(`Kommentaren kunne ikke gemmes: ${error.message}`, 'error');
        $(`${prefix}Body`).value = '';
        clearPhotoSelection(prefix);
        await uploadCommunityPhotos(`${initiative ? 'initiatives' : 'posts'}/${id}/${data.id}`, files);
        if (initiative) await loadInitiatives();
        else await loadPosts();
    } finally {
        button.disabled = false;
        communityBusy = false;
    }
}

async function deleteCommunityComment(comment, type) {
    if (!isAdminUser(currentUser) || communityBusy || !window.confirm('Slet kommentaren og dens billeder?')) return;
    communityBusy = true;
    try {
        const parent = type === 'initiative' ? comment.initiative_id : comment.post_id;
        const category = type === 'initiative' ? 'initiatives' : 'posts';
        await removeCommunityPhotos([`${category}/${parent}/${comment.id}`]);
        const { error } = await supabaseClient.from(type === 'initiative' ? 'initiative_comments' : 'post_comments').delete().eq('id', comment.id);
        if (error) throw new Error(error.message);
        if (type === 'initiative') await loadInitiatives();
        else await loadPosts();
    } catch (error) {
        showToast(`Kommentaren eller billederne kunne ikke slettes: ${error.message}`, 'error');
    } finally {
        communityBusy = false;
    }
}

const deleteInitiativeComment = comment => deleteCommunityComment(comment, 'initiative');
const deletePostComment = comment => deleteCommunityComment(comment, 'post');

async function deleteInitiative() {
    const item = initiatives.find(row => row.id === activeInitiativeId);
    if (!item || !canManageCommunity(item) || communityBusy || !window.confirm('Slet initiativet, dets stemmer og kommentarer?')) return;
    communityBusy = true;
    try {
        await removeCommunityPhotos(initiativeComments.filter(c => c.initiative_id === item.id).map(c => `initiatives/${item.id}/${c.id}`));
        const { error } = await supabaseClient.from('initiatives').delete().eq('id', item.id);
        if (error) throw new Error(error.message);
        closeInitiativeDetails();
        await loadInitiatives();
    } catch (error) {
        showToast(`Initiativet kunne ikke slettes: ${error.message}`, 'error');
    } finally {
        communityBusy = false;
    }
}

async function loadPosts() {
    const [postResult, commentResult] = await Promise.all([
        supabaseClient.from('posts').select('*').order('insert_time', { ascending: false }),
        supabaseClient.from('post_comments').select('*').order('insert_time', { ascending: true }),
    ]);
    const error = postResult.error || commentResult.error;
    if (error) return showToast(`Opslag kunne ikke hentes: ${error.message}`, 'error');
    posts = postResult.data;
    postComments = commentResult.data;
    renderPosts();
    if (activePostId) {
        if (posts.some(post => post.id === activePostId)) renderPostDetails();
        else closePostDetails();
    }
}

function renderPosts() {
    if (postYear === undefined) {
        const [year, month] = copenhagenDate(Date.now()).split('-').map(Number);
        postYear = year;
        postMonth = month - 1;
    }
    const monthKey = `${postYear}-${String(postMonth + 1).padStart(2, '0')}`;
    const title = new Intl.DateTimeFormat('da-DK', { month: 'long', year: 'numeric', timeZone: 'UTC' })
        .format(new Date(Date.UTC(postYear, postMonth, 1)));
    $('postsMonthTitle').textContent = title;
    const [nowYear, nowMonth] = copenhagenDate(Date.now()).split('-').map(Number);
    $('postsNextMonth').disabled = postYear * 12 + postMonth >= nowYear * 12 + nowMonth - 1;
    $('postsHeading').textContent = postDay ? formatDisplayDate(postDay) : title;
    $('postsHeading').classList.toggle('month-heading', !postDay);
    $('postsShowMonth').hidden = !postDay;
    const monthPosts = posts.filter(post => copenhagenDate(post.insert_time).startsWith(monthKey));
    const visible = monthPosts.filter(post => !postDay || copenhagenDate(post.insert_time) === postDay);
    $('postsEmpty').hidden = visible.length > 0;
    const list = $('postsList');
    list.replaceChildren();
    for (const post of visible) {
        const card = el('article', 'post-card');
        const head = el('div', 'post-card-head');
        const avatar = el('span', 'post-avatar', post.author_name.trim().charAt(0).toUpperCase());
        avatar.setAttribute('aria-hidden', 'true');
        const author = el('div', 'post-author');
        author.append(el('strong', '', post.author_name), el('time', 'post-time', danishDateTime(post.insert_time)));
        head.append(avatar, author);
        const bodyNode = el('div', 'post-card-body post-rich');
        const slots = renderRichText(bodyNode, post.body);
        card.append(head, bodyNode);
        const photos = el('div', 'comment-photos');
        card.append(photos);
        renderCommunityPhotos(`posts/${post.id}/${post.id}`, photos, slots);
        const comments = postComments.filter(comment => comment.post_id === post.id);
        const actions = el('div', 'post-actions');
        const reply = iconButton('comment', `Svar på opslag (${comments.length})`, 'icon-btn post-reply');
        reply.append(el('span', 'post-comment-count', String(comments.length)));
        reply.addEventListener('click', () => openPostDetails(post.id));
        actions.append(reply);
        if (canManageCommunity(post)) {
            const edit = iconButton('edit', 'Rediger opslag');
            edit.addEventListener('click', () => openPostForm(post));
            const remove = iconButton('delete', 'Slet opslag', 'icon-btn icon-btn-danger');
            remove.addEventListener('click', () => deletePost(post.id));
            actions.append(edit, remove);
        }
        const toggle = el('button', 'post-comments-toggle', collapsedPostComments.has(post.id) ? '⌄' : '⌃');
        toggle.type = 'button';
        toggle.setAttribute('aria-label', collapsedPostComments.has(post.id) ? 'Vis kommentarer' : 'Skjul kommentarer');
        toggle.setAttribute('aria-expanded', String(!collapsedPostComments.has(post.id)));
        const commentsId = `post-comments-${post.id}`;
        toggle.setAttribute('aria-controls', commentsId);
        toggle.addEventListener('click', () => {
            if (collapsedPostComments.has(post.id)) collapsedPostComments.delete(post.id);
            else collapsedPostComments.add(post.id);
            const expanded = !collapsedPostComments.has(post.id);
            commentList.hidden = !expanded;
            toggle.textContent = expanded ? '⌃' : '⌄';
            toggle.setAttribute('aria-expanded', String(expanded));
            toggle.setAttribute('aria-label', expanded ? 'Skjul kommentarer' : 'Vis kommentarer');
        });
        actions.append(toggle);
        const commentList = el('ul', 'comment-list post-comments');
        commentList.id = commentsId;
        commentList.hidden = collapsedPostComments.has(post.id);
        renderCommunityComments(commentList, comments, 'posts', post.id, deletePostComment);
        card.append(actions, commentList);
        list.append(card);
    }
    const calendar = $('postsCalendar');
    calendar.replaceChildren();
    calendar.append(el('span', 'calendar-week-heading', 'Uge'));
    for (const day of ['M', 'T', 'O', 'T', 'F', 'L', 'S']) calendar.append(el('span', 'posts-calendar-weekday', day));
    const daysWithPosts = new Set(monthPosts.map(post => copenhagenDate(post.insert_time)));
    for (const week of monthGrid(postYear, postMonth)) {
        const number = el('span', 'calendar-week-number', String(isoWeekNumber(week[0].date)));
        number.setAttribute('aria-label', `Uge ${number.textContent}`);
        calendar.append(number);
        for (const cell of week) {
            if (!cell.inMonth) {
                calendar.append(el('span'));
                continue;
            }
            const button = el('button', 'posts-calendar-day', String(cell.day));
            button.type = 'button';
            button.classList.toggle('has-posts', daysWithPosts.has(cell.date));
            button.classList.toggle('selected', postDay === cell.date);
            button.setAttribute('aria-label', `${formatDisplayDate(cell.date)}${daysWithPosts.has(cell.date) ? ', har opslag' : ''}`);
            button.setAttribute('aria-pressed', String(postDay === cell.date));
            button.addEventListener('click', () => { postDay = cell.date; renderPosts(); });
            calendar.append(button);
        }
    }
}

function shiftPostMonth(delta) {
    if (delta > 0 && $('postsNextMonth').disabled) return;
    const date = new Date(Date.UTC(postYear, postMonth + delta, 1));
    postYear = date.getUTCFullYear();
    postMonth = date.getUTCMonth();
    postDay = null;
    renderPosts();
}

function openPostDetails(id) {
    activePostId = id;
    $('postCommentBody').value = '';
    clearPhotoSelection('postComment');
    renderPostDetails();
    openCommunityModal('postModal');
}

function closePostDetails() {
    activePostId = null;
    closeCommunityModal('postModal');
}

function renderPostDetails() {
    const post = posts.find(row => row.id === activePostId);
    if (!post) return;
    $('postMeta').textContent = `${post.author_name} · ${danishDateTime(post.insert_time)}`;
    const slots = renderRichText($('postBody'), post.body);
    $('postEdit').hidden = !canManageCommunity(post);
    $('postDelete').hidden = !canManageCommunity(post);
    $('postPhotos').replaceChildren();
    renderCommunityPhotos(`posts/${post.id}/${post.id}`, $('postPhotos'), slots);
    renderCommunityComments('postComments', postComments.filter(comment => comment.post_id === post.id),
        'posts', post.id, deletePostComment);
}

function openPostForm(post) {
    editingPostId = post ? post.id : null;
    $('postFormTitle').textContent = post ? 'Rediger opslag' : 'Nyt opslag';
    $('postFormBody').value = post ? post.body : '';
    $('postFormError').textContent = '';
    clearPhotoSelection('postForm');
    openCommunityModal('postFormModal');
    $('postFormBody').focus();
}

function formatPostBody(format) {
    const area = $('postFormBody');
    const { selectionStart: start, selectionEnd: end, value } = area;
    const selected = value.slice(start, end);
    let insert;
    let caret;
    if (format === 'photo') {
        const used = [...value.matchAll(/\[\[foto (\d+)\]\]/g)].map(match => Number(match[1]));
        const count = selectedCommunityPhotos('postForm').length;
        let number = 1;
        while (used.includes(number) && number <= count) number++;
        if (used.includes(number)) number = Math.max(...used) + 1;
        const before = start && value[start - 1] !== '\n' ? '\n' : '';
        insert = `${before}[[foto ${number}]]\n`;
        caret = start + insert.length;
    } else if (format === 'title') {
        const lineStart = value.lastIndexOf('\n', start - 1) + 1;
        if (value.startsWith('# ', lineStart)) return area.focus();
        area.setRangeText('# ', lineStart, lineStart, 'preserve');
        area.focus();
        return;
    } else {
        const mark = format === 'bold' ? '**' : '*';
        insert = `${mark}${selected}${mark}`;
        caret = selected ? start + insert.length : start + mark.length;
    }
    area.setRangeText(insert, start, end, 'end');
    area.setSelectionRange(caret, caret);
    area.focus();
}

async function submitPost(event) {
    event.preventDefault();
    if (communityBusy) return;
    const body = $('postFormBody').value.trim();
    const files = selectedCommunityPhotos('postForm');
    if (!body) return $('postFormError').textContent = 'Skriv et opslag først.';
    if (!validateCommunityPhotos(files)) return $('postFormError').textContent = 'Brug JPEG, PNG, WebP eller GIF på højst 10 MB pr. billede.';
    communityBusy = true;
    try {
        const result = editingPostId
            ? await supabaseClient.from('posts').update({ body }).eq('id', editingPostId).select('id').single()
            : await supabaseClient.from('posts').insert({ body, author_name: bookerNameFromUser(currentUser) }).select('id').single();
        if (result.error) {
            $('postFormError').textContent = `Opslaget kunne ikke gemmes: ${result.error.message}`;
            return;
        }
        closeCommunityModal('postFormModal');
        clearPhotoSelection('postForm');
        await uploadCommunityPhotos(`posts/${result.data.id}/${result.data.id}`, files, true);
        await loadPosts();
    } finally {
        communityBusy = false;
    }
}

async function deletePost(id = activePostId) {
    const post = posts.find(row => row.id === id);
    if (!post || !canManageCommunity(post) || communityBusy || !window.confirm('Slet opslaget, dets svar og billeder?')) return;
    communityBusy = true;
    try {
        await removeCommunityPhotos([`posts/${post.id}/${post.id}`,
            ...postComments.filter(c => c.post_id === post.id).map(c => `posts/${post.id}/${c.id}`)]);
        const { error } = await supabaseClient.from('posts').delete().eq('id', post.id);
        if (error) throw new Error(error.message);
        if (activePostId === id) closePostDetails();
        await loadPosts();
    } catch (error) {
        showToast(`Opslaget kunne ikke slettes: ${error.message}`, 'error');
    } finally {
        communityBusy = false;
    }
}

document.addEventListener('DOMContentLoaded', () => {
    for (const prefix of ['initiativeComment', 'postComment', 'postForm']) createCommunityPhotoControls(prefix);
    $('initiativeVotingTab').addEventListener('click', () => setInitiativeView('voting'));
    $('initiativeClosedTab').addEventListener('click', () => setInitiativeView('closed'));
    $('newInitiativeBtn').addEventListener('click', () => openInitiativeForm(null));
    $('initiativeEdit').addEventListener('click', () => openInitiativeForm(initiatives.find(item => item.id === activeInitiativeId)));
    $('initiativeDelete').addEventListener('click', deleteInitiative);
    $('initiativeYes').addEventListener('click', () => voteInitiative(1));
    $('initiativeNo').addEventListener('click', () => voteInitiative(-1));
    $('initiativeForm').addEventListener('submit', submitInitiative);
    $('initiativeCommentForm').addEventListener('submit', event => submitCommunityComment(event, 'initiative'));
    $('initiativeClose').addEventListener('click', closeInitiativeDetails);
    $('initiativeFormClose').addEventListener('click', () => closeCommunityModal('initiativeFormModal'));
    $('newPostBtn').addEventListener('click', () => openPostForm(null));
    $('postEdit').addEventListener('click', () => openPostForm(posts.find(item => item.id === activePostId)));
    $('postDelete').addEventListener('click', () => deletePost());
    $('postForm').addEventListener('submit', submitPost);
    $('postCommentForm').addEventListener('submit', event => submitCommunityComment(event, 'post'));
    $('postClose').addEventListener('click', closePostDetails);
    $('postFormClose').addEventListener('click', () => closeCommunityModal('postFormModal'));
    for (const button of document.querySelectorAll('.rich-btn')) {
        button.addEventListener('click', () => formatPostBody(button.dataset.format));
    }
    $('postsNextMonth').addEventListener('click', () => shiftPostMonth(1));
    $('postsPrevMonth').addEventListener('click', () => shiftPostMonth(-1));
    $('postsShowMonth').addEventListener('click', () => { postDay = null; renderPosts(); });
    $('postsCalendarToggle').addEventListener('click', () => {
        const button = $('postsCalendarToggle');
        const expanded = button.getAttribute('aria-expanded') !== 'true';
        button.setAttribute('aria-expanded', String(expanded));
        button.setAttribute('aria-label', expanded ? 'Skjul kalender' : 'Vis kalender');
        button.textContent = expanded ? '⌃' : '⌄';
        $('postsCalendar').classList.toggle('expanded', expanded);
    });
    for (const [id, close] of [
        ['initiativeModal', closeInitiativeDetails], ['initiativeFormModal', () => closeCommunityModal('initiativeFormModal')],
        ['postModal', closePostDetails], ['postFormModal', () => closeCommunityModal('postFormModal')],
    ]) $(id).addEventListener('click', event => { if (event.target === $(id)) close(); });
});
