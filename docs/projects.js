'use strict';

let ideas = [];
let ideaVotes = [];
let ideaComments = [];
let openIdeaId = null;
let editingIdea = null;
let ideaBusy = false;
let projectView = 'ideas';

const findIdea = id => ideas.find(idea => idea.id === id) || null;
const hasVoted = ideaId => ideaVotes.some(vote => vote.idea_id === ideaId && vote.user_id === currentUser.id);
const plural = (count, word) => `${count} ${word}${count === 1 ? '' : 's'}`;

function resetProjects() {
    ideas = [];
    ideaVotes = [];
    ideaComments = [];
    openIdeaId = null;
    editingIdea = null;
    projectView = 'ideas';
    for (const id of ['ideaModal', 'ideaFormModal', 'helpModal']) $(id).classList.remove('open');
    syncModalLock();
}

// ===== DATA =====
async function loadIdeas() {
    const [ideaResult, voteResult, commentResult] = await Promise.all([
        supabaseClient.from('ideas').select('*').order('insert_time', { ascending: true }),
        supabaseClient.from('idea_votes').select('idea_id, user_id'),
        supabaseClient.from('idea_comments').select('id, idea_id, user_id, author_name, body, insert_time').order('insert_time', { ascending: true }),
    ]);
    const error = ideaResult.error || voteResult.error || commentResult.error;
    if (error) {
        showToast('Failed to load projects: ' + error.message, 'error');
        return;
    }
    ideaVotes = voteResult.data;
    ideaComments = commentResult.data;
    const isDone = idea => idea.status === 'Done';
    const open = rankIdeas(ideaResult.data.filter(idea => !isDone(idea)), ideaVotes);
    const completed = rankIdeas(ideaResult.data.filter(isDone), ideaVotes)
        .map(idea => ({ ...idea, rank: null }))
        .sort((a, b) => String(b.update_time).localeCompare(String(a.update_time)));
    ideas = [...open, ...completed];
    renderIdeas();
    if (openIdeaId) {
        if (findIdea(openIdeaId)) renderIdeaDetails();
        else closeIdeaDetails();
    }
}

async function toggleVote(ideaId) {
    const target = findIdea(ideaId);
    if (ideaBusy || !target || target.status === 'Done') return;
    ideaBusy = true;
    try {
        const query = supabaseClient.from('idea_votes');
        const { error } = hasVoted(ideaId)
            ? await query.delete().eq('idea_id', ideaId).eq('user_id', currentUser.id)
            : await query.insert({ idea_id: ideaId });
        // 23505: already voted from another device; reloading shows the real state.
        if (error && error.code !== '23505') {
            showToast('Could not save your vote: ' + error.message, 'error');
            return;
        }
        await loadIdeas();
    } finally {
        ideaBusy = false;
    }
}

// ===== LIST =====
function voteButton(idea, className) {
    const voted = hasVoted(idea.id);
    const button = el('button', `vote-btn ${className || ''}`.trim());
    button.type = 'button';
    button.classList.toggle('voted', voted);
    button.setAttribute('aria-pressed', String(voted));
    button.setAttribute('aria-label', `${voted ? 'Remove your vote from' : 'Vote for'} ${idea.title}, ${plural(idea.voteCount, 'vote')}`);
    button.title = voted ? 'Remove your vote' : 'Vote';
    if (idea.status === 'Done') {
        button.disabled = true;
        button.title = 'Completed ideas are closed for voting';
    }
    button.append(el('span', 'vote-arrow', '▲'), el('span', 'vote-count', String(idea.voteCount)));
    button.addEventListener('click', event => {
        event.stopPropagation();
        toggleVote(idea.id);
    });
    return button;
}

function setProjectView(view) {
    projectView = view;
    const completed = view === 'completed';
    for (const button of document.querySelectorAll('.subtab-btn')) {
        const active = button.dataset.view === view;
        button.classList.toggle('active', active);
        button.setAttribute('aria-selected', String(active));
    }
    $('ideaList').hidden = completed;
    $('completedList').hidden = !completed;
    $('ideaEmpty').hidden = completed || !!$('ideaList').children.length;
    $('completedEmpty').hidden = !completed || !!$('completedList').children.length;
}

function renderIdeas() {
    $('ideaList').replaceChildren();
    $('completedList').replaceChildren();
    for (const idea of ideas) {
        const done = idea.status === 'Done';
        const item = el('li', 'idea-item');
        const card = el('button', 'idea-card');
        card.type = 'button';
        card.classList.toggle('ongoing', idea.status === 'Implementing');
        card.setAttribute('aria-label', `Open ${idea.title}, ${idea.status}`);
        card.addEventListener('click', () => openIdeaDetails(idea.id));

        const text = el('span', 'idea-text');
        text.append(el('strong', 'idea-name', idea.title), el('span', 'idea-author', `by ${idea.author_name}`));
        const chips = el('span', 'idea-chips');
        chips.append(el('span', `chip chip-status chip-${idea.status.toLowerCase()}`, idea.status));
        if (idea.estimated_budget !== null) chips.append(el('span', 'chip', `💰 ${formatBudget(idea.estimated_budget)}`));
        if (idea.estimated_start_date) chips.append(el('span', 'chip', `🗓 ${idea.estimated_start_date}`));
        if (idea.time_required) chips.append(el('span', 'chip', `⏱ ${idea.time_required}`));
        const commentCount = ideaComments.filter(comment => comment.idea_id === idea.id).length;
        if (commentCount) chips.append(el('span', 'chip', `💬 ${commentCount}`));
        text.append(chips);

        card.append(el('span', 'idea-rank', done ? '✓' : `#${idea.rank}`), text);
        item.append(card, voteButton(idea));
        (done ? $('completedList') : $('ideaList')).append(item);
    }
    $('ideasCount').textContent = `(${$('ideaList').children.length})`;
    $('completedCount').textContent = `(${$('completedList').children.length})`;
    setProjectView(projectView);
}

// ===== DETAILS =====
function openIdeaDetails(ideaId) {
    openIdeaId = ideaId;
    renderIdeaDetails();
    $('commentBody').value = '';
    $('ideaModal').classList.add('open');
    syncModalLock();
    $('ideaModal').querySelector('.modal').scrollTop = 0;
}

function closeIdeaDetails() {
    openIdeaId = null;
    $('ideaModal').classList.remove('open');
    syncModalLock();
}

function renderIdeaDetails() {
    const idea = findIdea(openIdeaId);
    if (!idea) return;
    const owner = idea.user_id === currentUser.id;
    $('ideaTitle').textContent = idea.title;
    $('ideaMeta').textContent = `${idea.rank ? `Rank #${idea.rank}` : 'Completed'} · by ${idea.author_name} · added ${formatDateTime(idea.insert_time)}`
        + (idea.update_time && formatDateTime(idea.update_time) !== formatDateTime(idea.insert_time) ? ` · edited ${formatDateTime(idea.update_time)}` : '');
    $('ideaEdit').hidden = !owner;
    $('ideaDelete').hidden = !owner;

    const oldVote = $('ideaVote');
    const newVote = voteButton(idea, 'vote-btn-wide');
    newVote.id = 'ideaVote';
    newVote.append(el('span', 'vote-label', hasVoted(idea.id) ? 'Voted' : 'Vote'));
    oldVote.replaceWith(newVote);

    const facts = $('ideaFacts');
    facts.replaceChildren();
    for (const [label, value] of [
        ['Status', idea.status],
        ['Estimated budget', idea.estimated_budget === null ? '' : formatBudget(idea.estimated_budget)],
        ['Estimated start', idea.estimated_start_date || ''],
        ['Time required', idea.time_required],
    ]) {
        const row = el('div', 'idea-fact');
        row.append(el('dt', '', label), el('dd', '', value || '—'));
        facts.append(row);
    }
    $('ideaDescription').textContent = idea.comments;
    $('ideaDescription').hidden = !idea.comments;

    const comments = ideaComments.filter(comment => comment.idea_id === idea.id);
    $('ideaCommentCount').textContent = `(${comments.length})`;
    const list = $('commentList');
    list.replaceChildren();
    if (!comments.length) list.append(el('li', 'empty-note', 'No comments yet.'));
    for (const comment of comments) {
        const item = el('li', 'comment');
        const head = el('div', 'comment-head');
        head.append(el('strong', '', comment.author_name), el('time', 'comment-time', formatDateTime(comment.insert_time)));
        item.append(head, el('p', 'comment-body', comment.body));
        list.append(item);
    }
}

async function submitComment(event) {
    event.preventDefault();
    const body = $('commentBody').value.trim();
    if (!body || !openIdeaId || ideaBusy) return;
    ideaBusy = true;
    $('commentSubmit').disabled = true;
    try {
        const { error } = await supabaseClient.from('idea_comments')
            .insert({ idea_id: openIdeaId, author_name: bookerNameFromUser(currentUser), body });
        if (error) {
            showToast('Could not post the comment: ' + error.message, 'error');
            return;
        }
        $('commentBody').value = '';
        await loadIdeas();
        const list = $('commentList');
        list.lastElementChild && list.lastElementChild.scrollIntoView({ block: 'nearest' });
    } finally {
        ideaBusy = false;
        $('commentSubmit').disabled = false;
    }
}

async function deleteIdea() {
    const idea = findIdea(openIdeaId);
    if (!idea || idea.user_id !== currentUser.id || ideaBusy) return;
    if (!window.confirm(`Delete "${idea.title}" with its votes and comments?`)) return;
    ideaBusy = true;
    try {
        const { error } = await supabaseClient.from('ideas').delete().eq('id', idea.id);
        if (error) {
            showToast('Could not delete the idea: ' + error.message, 'error');
            return;
        }
        closeIdeaDetails();
        await loadIdeas();
        showToast('Idea deleted.', 'success');
    } finally {
        ideaBusy = false;
    }
}

// ===== ADD / EDIT =====
function openIdeaForm(idea) {
    editingIdea = idea || null;
    $('ideaFormTitle').textContent = idea ? 'Edit idea' : 'New idea';
    $('ideaFormSubmit').textContent = idea ? 'Save' : 'Add idea';
    $('ideaFormName').value = idea ? idea.title : '';
    $('ideaFormComments').value = idea ? idea.comments : '';
    $('ideaFormBudget').value = idea && idea.estimated_budget !== null ? String(idea.estimated_budget) : '';
    $('ideaFormStart').value = idea ? idea.estimated_start_date || '' : '';
    $('ideaFormTime').value = idea ? idea.time_required : '';
    $('ideaFormStatus').value = idea ? idea.status : 'Idea';
    $('ideaFormError').textContent = '';
    $('ideaFormModal').classList.add('open');
    syncModalLock();
    $('ideaFormName').focus();
}

function closeIdeaForm() {
    $('ideaFormModal').classList.remove('open');
    syncModalLock();
    editingIdea = null;
}

async function submitIdeaForm(event) {
    event.preventDefault();
    if (ideaBusy) return;
    const parsed = parseIdeaForm({
        title: $('ideaFormName').value,
        comments: $('ideaFormComments').value,
        budget: $('ideaFormBudget').value,
        startDate: $('ideaFormStart').value,
        timeRequired: $('ideaFormTime').value,
        status: $('ideaFormStatus').value,
    });
    if (parsed.error) {
        $('ideaFormError').textContent = parsed.error;
        return;
    }
    ideaBusy = true;
    $('ideaFormSubmit').disabled = true;
    try {
        const { error } = editingIdea
            ? await supabaseClient.from('ideas').update(parsed.value).eq('id', editingIdea.id)
            : await supabaseClient.from('ideas').insert({ author_name: bookerNameFromUser(currentUser), ...parsed.value });
        if (error) {
            $('ideaFormError').textContent = error.code === '42501' ? 'Only the author can change this idea.' : error.message;
            return;
        }
        const wasEdit = !!editingIdea;
        closeIdeaForm();
        await loadIdeas();
        showToast(wasEdit ? 'Idea updated.' : 'Idea added.', 'success');
    } finally {
        ideaBusy = false;
        $('ideaFormSubmit').disabled = false;
    }
}

document.addEventListener('DOMContentLoaded', () => {
    $('newIdeaBtn').addEventListener('click', () => openIdeaForm(null));
    for (const button of document.querySelectorAll('.subtab-btn')) {
        button.addEventListener('click', () => setProjectView(button.dataset.view));
    }
    $('helpBtn').addEventListener('click', () => {
        $('helpModal').classList.add('open');
        syncModalLock();
    });
    const closeHelp = () => {
        $('helpModal').classList.remove('open');
        syncModalLock();
    };
    $('helpClose').addEventListener('click', closeHelp);
    $('helpModal').addEventListener('click', event => { if (event.target === $('helpModal')) closeHelp(); });
    $('ideaClose').addEventListener('click', closeIdeaDetails);
    $('ideaModal').addEventListener('click', event => { if (event.target === $('ideaModal')) closeIdeaDetails(); });
    $('ideaEdit').addEventListener('click', () => {
        const idea = findIdea(openIdeaId);
        if (idea && idea.user_id === currentUser.id) openIdeaForm(idea);
    });
    $('ideaDelete').addEventListener('click', deleteIdea);
    $('commentForm').addEventListener('submit', submitComment);
    $('ideaFormClose').addEventListener('click', closeIdeaForm);
    $('ideaFormModal').addEventListener('click', event => { if (event.target === $('ideaFormModal')) closeIdeaForm(); });
    $('ideaForm').addEventListener('submit', submitIdeaForm);
});
