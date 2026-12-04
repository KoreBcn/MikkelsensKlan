'use strict';

let doodles = [];
let doodleDates = [];
let doodleVotes = [];
let doodleView = 'voting';
let doodleTimer = null;
let doodleBusy = false;
let editingDoodleId = null;
const doodleScrollPositions = new Map();
const doodleChoices = [
    { value: 1, label: 'Kan', symbol: '✓', className: 'yes' },
    { value: 0, label: 'Måske', symbol: '?', className: 'maybe' },
    { value: -1, label: 'Kan ikke', symbol: '✕', className: 'no' },
];
let specialEvents = [];
let editingEventId = null;
let eventBusy = false;

function resetDoodlesEvents() {
    clearTimeout(doodleTimer);
    doodles = [];
    doodleDates = [];
    doodleVotes = [];
    specialEvents = [];
    doodleView = 'voting';
    doodleScrollPositions.clear();
    editingDoodleId = null;
    editingEventId = null;
    $('doodleVotingTab').classList.add('active');
    $('doodleCompletedTab').classList.remove('active');
    $('doodleStatus').textContent = '';
    $('doodleFormModal').classList.remove('open');
    $('eventModal').classList.remove('open');
    syncModalLock();
}

async function loadDoodles() {
    const userId = currentUser && currentUser.id;
    const [polls, dates, votes] = await Promise.all([
        supabaseClient.from('doodle_results').select('*').order('insert_time', { ascending: false }),
        supabaseClient.from('doodle_dates').select('doodle_id, date').order('date', { ascending: true }),
        supabaseClient.rpc('doodle_voters'),
    ]);
    const error = polls.error || dates.error || votes.error;
    if (!currentUser || currentUser.id !== userId) return;
    if (error) return showToast(`Afstemninger kunne ikke hentes: ${error.message}`, 'error');
    doodles = polls.data;
    doodleDates = dates.data;
    doodleVotes = votes.data;
    renderDoodles();
    clearTimeout(doodleTimer);
    const waits = doodles.filter(poll => poll.result === 'voting')
        .map(poll => Date.parse(poll.deadline) - Date.parse(poll.server_time) + 1000);
    if (waits.length) doodleTimer = setTimeout(() => {
        if (currentUser) loadDoodles();
    }, Math.min(Math.max(1000, Math.min(...waits)), 2147483647));
}

function setDoodleView(view) {
    doodleView = view;
    $('doodleVotingTab').classList.toggle('active', view === 'voting');
    $('doodleCompletedTab').classList.toggle('active', view === 'completed');
    renderDoodles();
}

function renderDoodles() {
    const list = $('doodleList');
    list.replaceChildren();
    const visible = doodles.filter(poll => poll.result === doodleView);
    $('doodleEmpty').hidden = visible.length > 0;
    for (const poll of visible) {
        const item = el('li', 'doodle-card');
        item.append(el('h3', '', poll.title));
        if (poll.description) item.append(el('p', '', poll.description));
        item.append(el('p', 'idea-author', `Frist: ${danishDateTime(poll.deadline, formatCompactDate)} · ${poll.result === 'voting' ? 'Afstemning' : 'Afsluttet'}`));
        const grid = renderDoodleGrid(poll);
        item.append(grid);
        if (isAdminUser(currentUser) || poll.user_id === currentUser.id) {
            const edit = iconButton('edit', 'Rediger afstemning');
            edit.addEventListener('click', () => openDoodleForm(poll));
            item.append(edit);
        }
        if (isAdminUser(currentUser)) {
            const remove = iconButton('delete', 'Slet afstemning', 'icon-btn icon-btn-danger doodle-delete');
            remove.addEventListener('click', () => deleteDoodle(poll));
            item.append(remove);
        }
        list.append(item);
        grid.scrollLeft = doodleScrollPositions.get(poll.id) || 0;
    }
}

function renderDoodleGrid(poll) {
    const dates = doodleDates.filter(option => option.doodle_id === poll.id);
    const votes = doodleVotes.filter(vote => vote.doodle_id === poll.id);
    const participants = new Map();
    for (const vote of votes) {
        if (vote.user_id !== currentUser.id) participants.set(vote.user_id, vote.voter_name);
    }
    const people = [{ id: currentUser.id, name: bookerNameFromUser(currentUser), own: true },
        ...[...participants].map(([id, name]) => ({ id, name, own: false })).sort((a, b) => a.name.localeCompare(b.name, 'da'))];
    const wrapper = el('div', 'doodle-grid-wrap');
    wrapper.setAttribute('role', 'region');
    wrapper.setAttribute('aria-label', `Afstemning for ${poll.title}`);
    wrapper.tabIndex = 0;
    wrapper.addEventListener('scroll', () => {
        if (wrapper.isConnected) doodleScrollPositions.set(poll.id, wrapper.scrollLeft);
    });
    const table = el('table', 'doodle-grid');
    table.append(el('caption', 'sr-only', `Datoer og stemmer for ${poll.title}`));
    const head = el('thead');
    const headings = el('tr');
    const participantHeading = el('th', '', 'Deltager');
    participantHeading.scope = 'col';
    headings.append(participantHeading);
    for (const option of dates) {
        const heading = el('th', '', formatDoodleDate(option.date));
        heading.scope = 'col';
        headings.append(heading);
    }
    head.append(headings);
    table.append(head);
    const body = el('tbody');
    const totals = el('tr', 'doodle-total-row');
    const totalLabel = el('th', '', 'I alt');
    totalLabel.scope = 'row';
    totals.append(totalLabel);
    for (const option of dates) {
        const cell = el('td');
        const summary = el('div', 'doodle-summary');
        for (const choice of doodleChoices) {
            const count = votes.filter(vote => vote.date === option.date && vote.choice === choice.value).length;
            const value = el('span', `doodle-summary-${choice.className}`, `${choice.symbol} ${count}`);
            value.setAttribute('aria-label', `${choice.label}: ${count}`);
            summary.append(value);
        }
        cell.append(summary);
        totals.append(cell);
    }
    body.append(totals);
    for (const person of people) {
        const row = el('tr', person.own ? 'doodle-own-row' : '');
        const name = el('th', '', person.own ? `${person.name} (dig)` : person.name);
        name.scope = 'row';
        row.append(name);
        for (const option of dates) {
            const cell = el('td');
            const vote = votes.find(entry => entry.user_id === person.id && entry.date === option.date);
            if (person.own && poll.result === 'voting') {
                const controls = el('div', 'doodle-vote-controls');
                for (const choice of doodleChoices) {
                    const selected = !!vote && vote.choice === choice.value;
                    const button = el('button', `doodle-vote doodle-${choice.className}`, choice.symbol);
                    button.type = 'button';
                    button.disabled = doodleBusy;
                    button.classList.toggle('voted', selected);
                    button.setAttribute('aria-pressed', String(selected));
                    button.setAttribute('aria-label', `${choice.label}, ${formatCompactDate(option.date)}, ${poll.title}`);
                    button.title = choice.label;
                    button.addEventListener('click', () => {
                        doodleScrollPositions.set(poll.id, wrapper.scrollLeft);
                        return setDoodleVote(poll.id, option.date, selected ? null : choice.value);
                    });
                    controls.append(button);
                }
                cell.append(controls);
            } else {
                const choice = vote && doodleChoices.find(entry => entry.value === vote.choice);
                const result = el('span', choice ? `doodle-result doodle-${choice.className}` : 'doodle-result', choice ? choice.symbol : '—');
                result.setAttribute('aria-label', choice ? choice.label : 'Intet svar');
                cell.append(result);
            }
            row.append(cell);
        }
        body.append(row);
    }
    table.append(body);
    wrapper.append(table);
    return wrapper;
}

async function setDoodleVote(id, date, choice) {
    const poll = doodles.find(item => item.id === id);
    if (!poll || poll.result !== 'voting' || doodleBusy) return;
    doodleBusy = true;
    $('doodleStatus').textContent = 'Gemmer dit valg …';
    renderDoodles();
    try {
        const { error } = await supabaseClient.rpc('set_doodle_vote', { p_doodle_id: id, p_date: date, p_choice: choice });
        if (error) showToast(`Dit valg kunne ikke gemmes: ${error.message}`, 'error');
        await loadDoodles();
    } finally {
        doodleBusy = false;
        $('doodleStatus').textContent = '';
        if (currentUser) renderDoodles();
    }
}

function addDoodleDate(value = '') {
    const row = el('div', 'doodle-date-row');
    const input = el('input', 'doodle-date-input');
    input.type = 'text';
    input.inputMode = 'numeric';
    input.placeholder = 'YYYYMMdd';
    input.maxLength = 8;
    input.required = true;
    input.value = formatCompactDate(value);
    input.setAttribute('aria-label', 'Foreslået dato');
    const remove = el('button', 'icon-btn', '✕');
    remove.type = 'button';
    remove.setAttribute('aria-label', 'Fjern dato');
    remove.addEventListener('click', () => row.remove());
    row.append(input, remove);
    $('doodleDateInputs').append(row);
    addCompactDatePicker(input, formatCompactDate);
}

function openDoodleForm(poll = null) {
    if (!currentUser || (poll ? !isAdminUser(currentUser) && poll.user_id !== currentUser.id : !isAdminUser(currentUser))) return;
    editingDoodleId = poll ? poll.id : null;
    $('doodleForm').reset();
    $('doodleDateInputs').replaceChildren();
    $('doodleFormTitle').textContent = poll ? 'Rediger afstemning' : 'Ny afstemning';
    $('doodleSave').textContent = poll ? 'Gem' : 'Opret';
    if (poll) {
        $('doodleTitle').value = poll.title;
        $('doodleDescription').value = poll.description;
        const deadline = copenhagenInput(poll.deadline);
        $('doodleDeadline').value = formatCompactDate(deadline.slice(0, 10));
        $('doodleDeadlineTime').value = deadline.slice(11);
        for (const option of doodleDates.filter(date => date.doodle_id === poll.id)) addDoodleDate(option.date);
    } else {
        addDoodleDate();
    }
    $('doodleFormError').textContent = '';
    openCommunityModal('doodleFormModal');
    $('doodleTitle').focus();
}

async function submitDoodle(event) {
    event.preventDefault();
    const previous = doodles.find(poll => poll.id === editingDoodleId);
    if (!currentUser || doodleBusy || (editingDoodleId
        ? !previous || (!isAdminUser(currentUser) && previous.user_id !== currentUser.id)
        : !isAdminUser(currentUser))) return;
    const title = $('doodleTitle').value.trim();
    const description = $('doodleDescription').value.trim();
    const deadlineDate = parseDisplayDate($('doodleDeadline').value);
    const localDeadline = deadlineDate ? `${deadlineDate}T${$('doodleDeadlineTime').value}` : '';
    const deadline = previous && copenhagenInput(previous.deadline) === localDeadline
        ? previous.deadline : copenhagenInstant(localDeadline);
    const dates = [...$('doodleDateInputs').querySelectorAll('.doodle-date-input')].map(input => parseDisplayDate(input.value));
    if (!title) return $('doodleFormError').textContent = 'Skriv en titel.';
    if (!deadline) return $('doodleFormError').textContent = 'Vælg en gyldig frist i dansk tid.';
    if (!dates.length || dates.some(date => !isValidIsoDate(date)) || new Set(dates).size !== dates.length) {
        return $('doodleFormError').textContent = 'Vælg mindst én gyldig dato uden gentagelser.';
    }
    if (previous && doodleDates.some(option => option.doodle_id === previous.id && !dates.includes(option.date))
        && !window.confirm('Fjernede datoer og deres stemmer slettes. Vil du fortsætte?')) return;
    doodleBusy = true;
    const button = event.currentTarget.querySelector('button[type="submit"]');
    button.disabled = true;
    try {
        const values = { p_title: title, p_description: description, p_deadline: deadline, p_dates: dates };
        const { error } = editingDoodleId
            ? await supabaseClient.rpc('update_doodle', { p_doodle_id: editingDoodleId, ...values })
            : await supabaseClient.rpc('create_doodle', values);
        if (error) {
            $('doodleFormError').textContent = `Afstemningen kunne ikke gemmes: ${error.message}`;
            return;
        }
        closeCommunityModal('doodleFormModal');
        await loadDoodles();
        if (!previous) setDoodleView('voting');
        else {
            const updated = doodles.find(poll => poll.id === previous.id);
            if (updated) setDoodleView(updated.result);
        }
    } finally {
        button.disabled = false;
        doodleBusy = false;
        if (currentUser) renderDoodles();
    }
}

async function deleteDoodle(poll) {
    if (!isAdminUser(currentUser) || doodleBusy || !window.confirm(`Slet afstemningen "${poll.title}" og dens stemmer?`)) return;
    doodleBusy = true;
    try {
        const { error } = await supabaseClient.from('doodles').delete().eq('id', poll.id).select('id').single();
        if (error) return showToast(`Afstemningen kunne ikke slettes: ${error.message}`, 'error');
        await loadDoodles();
    } finally {
        doodleBusy = false;
    }
}

async function loadSpecialEvents() {
    const userId = currentUser && currentUser.id;
    const { data, error } = await supabaseClient.from('special_events').select('*').order('start_date', { ascending: true });
    if (!currentUser || currentUser.id !== userId) return;
    if (error) return showToast(`Begivenheder kunne ikke hentes: ${error.message}`, 'error');
    specialEvents = data;
    renderCalendar();
}

function renderSpecialEvents() {
    const list = $('eventList');
    list.replaceChildren();
    const start = formatLocalDate(new Date(viewYear, viewMonth, 1));
    const end = formatLocalDate(new Date(viewYear, viewMonth + 1, 0));
    const visible = specialEvents.filter(event => event.start_date <= end && event.end_date >= start);
    $('eventEmpty').hidden = visible.length > 0;
    for (const event of visible) {
        const item = el('li');
        const button = el('button', 'booking-item event-item');
        button.type = 'button';
        const text = el('span', 'booking-text');
        text.append(el('strong', '', event.title), el('span', 'booking-range', formatRange(event.start_date, event.end_date)));
        if (!event.allow_booking_overlap) text.append(el('span', 'booking-comment', 'Bookinger er ikke tilladt på disse datoer'));
        if (event.description) text.append(el('span', 'booking-comment', event.description));
        button.append(text);
        button.addEventListener('click', () => openEventForm(event));
        item.append(button);
        list.append(item);
    }
}

function openEventForm(event) {
    if (!event && !isAdminUser(currentUser)) return;
    const admin = isAdminUser(currentUser);
    editingEventId = event ? event.id : null;
    $('eventFormTitle').textContent = event ? (admin ? 'Rediger begivenhed' : 'Begivenhed') : 'Ny begivenhed';
    $('eventTitle').value = event ? event.title : '';
    $('eventDescription').value = event ? event.description : '';
    $('eventStart').value = event ? formatDisplayDate(event.start_date) : '';
    $('eventEnd').value = event ? formatDisplayDate(event.end_date) : '';
    $('eventAllowOverlap').checked = event ? event.allow_booking_overlap : true;
    $('eventAllowOverlap').disabled = !admin;
    for (const id of ['eventTitle', 'eventDescription']) $(id).disabled = !admin;
    for (const id of ['eventStart', 'eventEnd']) setCompactDateDisabled($(id), !admin);
    $('eventDelete').hidden = !admin || !event;
    $('eventSave').hidden = !admin;
    $('eventError').textContent = '';
    openCommunityModal('eventModal');
    if (admin) $('eventTitle').focus();
}

async function submitEvent(event) {
    event.preventDefault();
    if (!isAdminUser(currentUser) || eventBusy) return;
    const title = $('eventTitle').value.trim();
    const description = $('eventDescription').value.trim();
    const start_date = parseDisplayDate($('eventStart').value);
    const end_date = parseDisplayDate($('eventEnd').value);
    if (!title) return $('eventError').textContent = 'Skriv en titel.';
    const invalid = validateBookingDates(start_date, end_date, { today: todayIso(), requireFuture: false });
    if (invalid) return $('eventError').textContent = invalid;
    eventBusy = true;
    $('eventSave').disabled = true;
    try {
        const values = { title, description, start_date, end_date, allow_booking_overlap: $('eventAllowOverlap').checked };
        const result = editingEventId
            ? await supabaseClient.from('special_events').update(values).eq('id', editingEventId).select('id').single()
            : await supabaseClient.from('special_events').insert(values).select('id').single();
        if (result.error) {
            $('eventError').textContent = `Begivenheden kunne ikke gemmes: ${result.error.message}`;
            return;
        }
        closeCommunityModal('eventModal');
        await loadSpecialEvents();
    } finally {
        $('eventSave').disabled = false;
        eventBusy = false;
    }
}

async function deleteEvent() {
    if (!editingEventId || !isAdminUser(currentUser) || eventBusy || !window.confirm('Slet begivenheden?')) return;
    eventBusy = true;
    try {
        const { error } = await supabaseClient.from('special_events').delete().eq('id', editingEventId).select('id').single();
        if (error) return showToast(`Begivenheden kunne ikke slettes: ${error.message}`, 'error');
        closeCommunityModal('eventModal');
        await loadSpecialEvents();
    } finally {
        eventBusy = false;
    }
}

document.addEventListener('DOMContentLoaded', () => {
    $('newDoodleBtn').addEventListener('click', () => openDoodleForm());
    $('doodleVotingTab').addEventListener('click', () => setDoodleView('voting'));
    $('doodleCompletedTab').addEventListener('click', () => setDoodleView('completed'));
    $('addDoodleDate').addEventListener('click', () => addDoodleDate());
    $('doodleForm').addEventListener('submit', submitDoodle);
    $('doodleFormClose').addEventListener('click', () => closeCommunityModal('doodleFormModal'));
    $('newEventBtn').addEventListener('click', () => openEventForm(null));
    $('eventClose').addEventListener('click', () => closeCommunityModal('eventModal'));
    $('eventForm').addEventListener('submit', submitEvent);
    $('eventDelete').addEventListener('click', deleteEvent);
    for (const id of ['doodleFormModal', 'eventModal']) {
        $(id).addEventListener('click', event => { if (event.target === $(id)) closeCommunityModal(id); });
    }
});
