'use strict';

const WEEKDAYS = ['Man', 'Tir', 'Ons', 'Tor', 'Fre', 'Lør', 'Søn'];
const MONTHS = ['januar', 'februar', 'marts', 'april', 'maj', 'juni', 'juli', 'august', 'september', 'oktober', 'november', 'december'];

let supabaseClient = null;
let currentUser = null;
let bookings = [];
let viewYear;
let viewMonth;
let selection = { start: null, end: null };
let editingBooking = null;
let busy = false;

const $ = id => document.getElementById(id);
const todayIso = () => formatLocalDate(new Date());

function el(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
}

function iconButton(icon, label, className = 'icon-btn') {
    const button = el('button', className);
    button.type = 'button';
    button.setAttribute('aria-label', label);
    button.title = label;
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('aria-hidden', 'true');
    const use = document.createElementNS('http://www.w3.org/2000/svg', 'use');
    use.setAttribute('href', `#icon-${icon}`);
    svg.append(use);
    button.append(svg);
    return button;
}

function showToast(message, kind = 'info') {
    const toast = $('toast');
    toast.textContent = message;
    toast.className = `toast show ${kind}`;
    clearTimeout(showToast.timer);
    showToast.timer = setTimeout(() => toast.classList.remove('show'), 3500);
}

const formatRange = (start, end) => (start === end ? formatDisplayDate(start) : `${formatDisplayDate(start)} → ${formatDisplayDate(end)}`);

let datePickerSequence = 0;
let openDatePicker = null;

function closeDatePicker(restoreFocus = false) {
    if (!openDatePicker) return false;
    const { panel, button } = openDatePicker;
    panel.hidden = true;
    button.setAttribute('aria-expanded', 'false');
    openDatePicker = null;
    if (restoreFocus && !button.disabled) button.focus();
    return true;
}

function addCompactDatePicker(input, formatDate = formatDisplayDate) {
    const wrapper = el('div', 'compact-date-field');
    const button = el('button', 'icon-btn compact-date-picker', '📅');
    button.type = 'button';
    button.setAttribute('aria-label', `Vælg dato for ${input.getAttribute('aria-label') || input.labels[0].textContent}`);
    button.setAttribute('aria-expanded', 'false');
    const panel = el('div', 'date-picker-panel');
    panel.id = `date-picker-${++datePickerSequence}`;
    panel.hidden = true;
    panel.setAttribute('role', 'group');
    panel.setAttribute('aria-label', 'Vælg dato');
    button.setAttribute('aria-controls', panel.id);
    input.before(wrapper);
    wrapper.append(input, button, panel);
    let year;
    let month;
    const position = () => {
        const rect = button.getBoundingClientRect();
        const width = Math.min(320, window.innerWidth - 16);
        panel.style.width = `${width}px`;
        panel.style.left = `${Math.max(8, Math.min(rect.right - width, window.innerWidth - width - 8))}px`;
        const height = panel.offsetHeight;
        panel.style.top = `${Math.max(8, Math.min(rect.bottom + 4, window.innerHeight - height - 8))}px`;
    };
    const renderPicker = () => {
        panel.replaceChildren();
        const toolbar = el('div', 'date-picker-toolbar');
        const previous = el('button', 'icon-btn', '‹');
        previous.type = 'button';
        previous.setAttribute('aria-label', 'Forrige måned');
        previous.disabled = year === 1 && month === 0;
        const next = el('button', 'icon-btn', '›');
        next.type = 'button';
        next.setAttribute('aria-label', 'Næste måned');
        next.disabled = year === 9999 && month === 11;
        const shift = delta => {
            month += delta;
            if (month < 0) { year--; month = 11; }
            if (month > 11) { year++; month = 0; }
            renderPicker();
            const sameButton = panel.querySelector(delta < 0 ? '[aria-label="Forrige måned"]' : '[aria-label="Næste måned"]');
            (sameButton.disabled ? panel.querySelector('.date-picker-day:not(:disabled)') : sameButton).focus();
        };
        previous.addEventListener('click', () => shift(-1));
        next.addEventListener('click', () => shift(1));
        toolbar.append(previous, el('strong', '', `${MONTHS[month]} ${year}`), next);
        panel.append(toolbar);
        const grid = el('div', 'date-picker-grid');
        grid.append(el('span', 'calendar-week-heading', 'Uge'));
        for (const name of WEEKDAYS) grid.append(el('span', 'posts-calendar-weekday', name.slice(0, 1)));
        const selected = parseDisplayDate(input.value);
        for (const week of monthGrid(year, month)) {
            const number = el('span', 'calendar-week-number', String(isoWeekNumber(week[0].date)));
            number.setAttribute('aria-label', `Uge ${number.textContent}`);
            grid.append(number);
            for (const cell of week) {
                const day = el('button', 'date-picker-day', String(cell.day));
                day.type = 'button';
                day.disabled = !isValidIsoDate(cell.date);
                day.classList.toggle('outside', !cell.inMonth);
                day.classList.toggle('selected', cell.date === selected);
                day.setAttribute('aria-label', formatDate(cell.date));
                day.setAttribute('aria-pressed', String(cell.date === selected));
                day.addEventListener('click', () => {
                    input.value = formatDate(cell.date);
                    input.dispatchEvent(new Event('input', { bubbles: true }));
                    closeDatePicker(true);
                });
                grid.append(day);
            }
        }
        panel.append(grid);
        position();
    };
    button.addEventListener('click', () => {
        if (openDatePicker && openDatePicker.button === button) {
            closeDatePicker();
            return;
        }
        closeDatePicker();
        const date = parseDisplayDate(input.value) || todayIso();
        [year, month] = date.split('-').map(Number);
        month--;
        panel.hidden = false;
        openDatePicker = { panel, button, position };
        button.setAttribute('aria-expanded', 'true');
        renderPicker();
    });
}

function setCompactDateDisabled(input, disabled) {
    input.disabled = disabled;
    const button = input.parentElement.querySelector('.compact-date-picker');
    if (disabled && openDatePicker && openDatePicker.button === button) closeDatePicker();
    button.disabled = disabled;
}
// Owners and admins may change a booking.
const isOwner = booking => !!currentUser && (booking.user_id === currentUser.id || isAdminUser(currentUser));
const userColor = booking => `hsl(${colorForUser(booking.user_id)} 55% 38%)`;

// ===== DATA =====
async function loadBookings() {
    const { data, error } = await supabaseClient
        .from('bookings')
        .select('id, user_id, booker_name, start_date, end_date, comment, status, insert_time, update_time')
        .eq('status', 'active')
        .order('start_date', { ascending: true });
    if (error) {
        showToast('Bookinger kunne ikke hentes: ' + error.message, 'error');
        return;
    }
    bookings = data;
    render();
}

// Emails are produced from a server-side outbox; this only asks the server to deliver pending ones.
async function deliverNotifications() {
    const { error } = await supabaseClient.functions.invoke('send-booking-emails');
    if (error) showToast('Gemt, men e-mailen kunne ikke sendes. Der forsøges igen ved næste ændring.', 'error');
}

function describeSaveError(error) {
    if (error.code === '23P01' && error.message.includes('begivenhed')) return error.message;
    if (error.code === '23P01') return 'Datoerne overlapper en anden booking. Kalenderen er opdateret.';
    if (error.code === '42501') return 'Du kan kun ændre dine egne bookinger.';
    return error.message || 'Bookingen kunne ikke gemmes.';
}

// ===== RENDERING =====
function render() {
    renderCalendar();
    renderList();
    renderSelectionBar();
}

function renderCalendar() {
    $('monthTitle').textContent = `${MONTHS[viewMonth]} ${viewYear}`;
    const calendar = $('calendar');
    calendar.replaceChildren();
    calendar.append(el('div', 'calendar-week-heading', 'Uge'));
    for (const name of WEEKDAYS) calendar.append(el('div', 'weekday', name));

    const today = todayIso();
    const { start, end } = selection;
    const rangeEnd = end || start;
    for (const week of monthGrid(viewYear, viewMonth)) {
        const number = el('span', 'calendar-week-number', String(isoWeekNumber(week[0].date)));
        number.setAttribute('aria-label', `Uge ${number.textContent}`);
        calendar.append(number);
        for (const cell of week) {
            const dayBookings = bookingsOnDate(bookings, cell.date);
            const dayEvents = specialEvents.filter(event => event.start_date <= cell.date && event.end_date >= cell.date);
            const blocked = dayEvents.some(event => !event.allow_booking_overlap);
            const booking = dayBookings[0] || null;
            const button = el('button', 'day');
            button.type = 'button';
            button.dataset.date = cell.date;
            if (!cell.inMonth) button.classList.add('outside');
            if (cell.date === today) button.classList.add('today');
            if (cell.date < today && !booking) button.classList.add('past');
            if (blocked) button.classList.add('event-blocked');
            if (start && cell.date >= start && cell.date <= rangeEnd) button.classList.add('selected');

            button.append(el('span', 'day-number', String(cell.day)));
            if (booking) {
                button.classList.add('booked');
                if (dayBookings.some(isOwner)) button.classList.add('mine');
                const colors = dayBookings.map(userColor);
                button.style.setProperty('--booking-color', colors[0]);
                if (colors.length > 1) {
                    button.classList.add('shared');
                    button.style.setProperty('--booking-color-2', colors[1]);
                }
                for (const b of dayBookings) button.append(el('span', 'day-name', b.booker_name));
                button.setAttribute('aria-label', `${formatDisplayDate(cell.date)}, booket af ${dayBookings.map(b => b.booker_name).join(' og ')}`);
            } else {
                button.setAttribute('aria-label', `${formatDisplayDate(cell.date)}, ${blocked ? 'ikke ledig til booking' : 'ledig'}`);
            }
            if (dayEvents.length) {
                for (const event of dayEvents) button.append(el('span', 'day-event', `◆ ${event.title}`));
                button.setAttribute('aria-label', `${button.getAttribute('aria-label')}, begivenheder: ${dayEvents.map(event => `${event.title}${event.allow_booking_overlap ? '' : ' (ingen booking)'}`).join(', ')}`);
            }
            button.addEventListener('click', () => onDayClick(cell.date, dayBookings));
            calendar.append(button);
        }
    }
    renderSpecialEvents();
}

function renderList() {
    const list = $('bookingList');
    list.replaceChildren();
    const today = todayIso();
    const upcoming = bookings.filter(b => b.end_date >= today);
    $('bookingEmpty').hidden = upcoming.length > 0;
    for (const booking of upcoming) {
        const item = el('li');
        const mine = isOwner(booking);
        const button = el(mine ? 'button' : 'div', 'booking-item');
        if (mine) button.type = 'button';
        button.style.setProperty('--booking-color', userColor(booking));
        const text = el('span', 'booking-text');
        text.append(el('strong', '', booking.booker_name), el('span', 'booking-range', formatRange(booking.start_date, booking.end_date)));
        if (booking.comment) text.append(el('span', 'booking-comment', booking.comment));
        button.append(text);
        if (mine) {
            button.append(el('span', 'booking-edit', '✎'));
            button.setAttribute('aria-label', `${booking.booker_name}, ${formatRange(booking.start_date, booking.end_date)}, rediger`);
            button.addEventListener('click', () => openBookingModal(booking));
        }
        item.append(button);
        list.append(item);
    }
}

function renderSelectionBar() {
    const bar = $('selectionBar');
    const { start, end } = selection;
    bar.hidden = !start;
    document.body.classList.toggle('has-selection', !!start);
    if (!start) return;
    const last = end || start;
    const days = daysInRange(start, last);
    $('selectionText').textContent = `${formatRange(start, last)} · ${days} ${days === 1 ? 'dag' : 'dage'}`;
}

// ===== SELECTION =====
function onDayClick(date, dayBookings) {
    const pending = selection.start && !selection.end;
    const own = dayBookings.find(isOwner);
    if (own && !pending) {
        openBookingModal(own);
        return;
    }
    if (date < todayIso()) {
        if (!dayBookings.length) showToast('Tidligere datoer kan ikke bookes.', 'info');
        return;
    }
    if (specialEvents.some(event => !event.allow_booking_overlap && event.start_date <= date && event.end_date >= date)) {
        showToast('Dagen kan ikke bookes på grund af en begivenhed.', 'error');
        return;
    }
    if (!pending) {
        if (!canStartOn(bookings, date)) {
            if (!dayBookings.length) return;
            showToast('Dagen er allerede booket.', 'info');
            return;
        }
        selection = { start: date, end: null };
    } else {
        const range = orderRange(selection.start, date);
        if (range.start === range.end) {
            selection = { start: date, end: null };
        } else if (specialEvents.some(event => !event.allow_booking_overlap && event.start_date <= range.end && event.end_date >= range.start)) {
            showToast('Perioden overlapper en begivenhed, der ikke tillader booking.', 'error');
            return;
        } else if (findConflict(bookings, range.start, range.end)) {
            showToast('Perioden overlapper en booking.', 'error');
            selection = { start: date, end: null };
        } else {
            selection = { start: range.start, end: range.end };
        }
    }
    render();
}

function clearSelection() {
    selection = { start: null, end: null };
    render();
}

// ===== BOOKING DIALOG =====
function setModalError(message) {
    $('bookingError').textContent = message;
}

// Page scroll is locked while any dialog is open; Escape closes the topmost one.
function syncModalLock() {
    if (openDatePicker && !openDatePicker.button.closest('.modal-overlay.open')) closeDatePicker();
    document.body.classList.toggle('modal-open', !!document.querySelector('.modal-overlay.open'));
}

function closeTopModal() {
    const open = [...document.querySelectorAll('.modal-overlay.open')];
    if (open.length) open[open.length - 1].querySelector('.modal-close').click();
}

function openBookingModal(booking) {
    editingBooking = booking || null;
    const readOnly = !!booking && !isOwner(booking);
    $('bookingModalTitle').textContent = !booking ? 'Ny booking' : readOnly ? 'Booking' : 'Rediger booking';
    $('bookingOwner').textContent = booking ? `Booket af ${booking.booker_name}` : '';
    $('bookingOwner').hidden = !booking;
    $('bookingStart').value = formatDisplayDate(booking ? booking.start_date : selection.start);
    $('bookingEnd').value = formatDisplayDate(booking ? booking.end_date : (selection.end || selection.start));
    $('bookingComment').value = booking ? booking.comment : '';
    for (const id of ['bookingStart', 'bookingEnd']) setCompactDateDisabled($(id), readOnly);
    $('bookingComment').disabled = readOnly;
    $('bookingSubmit').hidden = readOnly;
    $('bookingSubmit').textContent = booking ? 'Gem' : 'Book';
    $('bookingCancelBooking').hidden = !booking || readOnly;
    setModalError('');
    $('bookingModal').classList.add('open');
    syncModalLock();
    if (!readOnly) $(booking ? 'bookingComment' : 'bookingStart').focus();
}

function closeBookingModal() {
    $('bookingModal').classList.remove('open');
    syncModalLock();
    editingBooking = null;
}

async function submitBooking(event) {
    event.preventDefault();
    if (busy) return;
    const start = parseDisplayDate($('bookingStart').value);
    const end = parseDisplayDate($('bookingEnd').value);
    const comment = $('bookingComment').value.trim();

    // Only enforce "not in the past" when the dates are new or changed, so old bookings stay editable.
    const datesChanged = !editingBooking || start !== editingBooking.start_date || end !== editingBooking.end_date;
    const invalid = validateBookingDates(start, end, { today: todayIso(), requireFuture: datesChanged });
    if (invalid) return setModalError(invalid);
    // Other people may have booked since this device last loaded.
    await loadBookings();
    if (findConflict(bookings, start, end, editingBooking && editingBooking.id)) {
        return setModalError('Datoerne overlapper en anden booking.');
    }

    busy = true;
    $('bookingSubmit').disabled = true;
    try {
        const { error } = editingBooking
            ? await supabaseClient.from('bookings').update({ start_date: start, end_date: end, comment }).eq('id', editingBooking.id)
            : await supabaseClient.from('bookings').insert({ booker_name: bookerNameFromUser(currentUser), start_date: start, end_date: end, comment });
        if (error) {
            setModalError(describeSaveError(error));
            if (error.code === '23P01') await loadBookings();
            return;
        }
        const wasEdit = !!editingBooking;
        closeBookingModal();
        selection = { start: null, end: null };
        await loadBookings();
        showToast(wasEdit ? 'Bookingen er opdateret.' : 'Bookingen er oprettet.', 'success');
        deliverNotifications();
    } finally {
        busy = false;
        $('bookingSubmit').disabled = false;
    }
}

async function cancelBooking() {
    if (!editingBooking || busy) return;
    if (!window.confirm(`Annuller bookingen ${formatRange(editingBooking.start_date, editingBooking.end_date)}?`)) return;
    busy = true;
    try {
        const { error } = await supabaseClient.from('bookings').update({ status: 'cancelled' }).eq('id', editingBooking.id);
        if (error) return setModalError(describeSaveError(error));
        closeBookingModal();
        await loadBookings();
        showToast('Bookingen er annulleret.', 'success');
        deliverNotifications();
    } finally {
        busy = false;
    }
}

// ===== NAVIGATION =====
function shiftMonth(delta) {
    const date = new Date(viewYear, viewMonth + delta, 1);
    viewYear = date.getFullYear();
    viewMonth = date.getMonth();
    renderCalendar();
}

function goToToday() {
    const now = new Date();
    viewYear = now.getFullYear();
    viewMonth = now.getMonth();
    renderCalendar();
}

function setTabMenuOpen(open) {
    $('tabSwitcher').classList.toggle('open', open);
    $('tabMenuToggle').setAttribute('aria-expanded', String(open));
}

function switchTab(tab) {
    for (const button of document.querySelectorAll('.tab-btn')) button.classList.toggle('active', button.dataset.tab === tab);
    for (const panel of document.querySelectorAll('.tab-panel')) panel.hidden = panel.id !== `${tab}Tab`;
    document.body.classList.toggle('calendar-active', tab === 'calendar');
    window.scrollTo(0, 0);
}

function bindUi() {
    for (const id of ['bookingStart', 'bookingEnd', 'eventStart', 'eventEnd', 'ideaFormStart', 'initiativeDeadline']) addCompactDatePicker($(id));
    addCompactDatePicker($('doodleDeadline'), formatCompactDate);
    $('prevMonth').addEventListener('click', () => shiftMonth(-1));
    $('nextMonth').addEventListener('click', () => shiftMonth(1));
    $('todayBtn').addEventListener('click', goToToday);
    $('selectionClear').addEventListener('click', clearSelection);
    $('selectionBook').addEventListener('click', () => openBookingModal(null));
    $('bookingClose').addEventListener('click', closeBookingModal);
    $('bookingForm').addEventListener('submit', submitBooking);
    $('bookingCancelBooking').addEventListener('click', cancelBooking);
    $('bookingModal').addEventListener('click', event => { if (event.target === $('bookingModal')) closeBookingModal(); });
    const help = {
        calendar: ['Kalender', 'Vælg datoer for at booke. Administratorer kan oprette begivenheder og vælge, om bookinger må overlappe dem.'],
        initiatives: ['Initiativer', 'Stem for eller imod inden fristen. Flere stemmer for end imod godkender initiativet; ellers afvises det.'],
        doodles: ['Doodles', 'Vælg kan, måske eller kan ikke for hver dato. Tryk igen for at fjerne dit valg. Efter fristen vises afstemningen under Afsluttede.'],
        posts: ['Opslag', 'Del opslag og billeder, og svar på andres opslag. Brug kalenderen til at finde opslag fra en bestemt dag eller måned.'],
    };
    for (const button of document.querySelectorAll('.tab-help')) button.addEventListener('click', () => {
        const [title, text] = help[button.dataset.help];
        $('tabHelpTitle').textContent = `Om ${title.toLowerCase()}`;
        $('tabHelpText').textContent = text;
        $('tabHelpModal').classList.add('open');
        syncModalLock();
    });
    const closeTabHelp = () => { $('tabHelpModal').classList.remove('open'); syncModalLock(); };
    $('tabHelpClose').addEventListener('click', closeTabHelp);
    $('tabHelpModal').addEventListener('click', event => { if (event.target === $('tabHelpModal')) closeTabHelp(); });
    document.addEventListener('keydown', event => {
        if (event.key === 'Escape' && !closeDatePicker(true)) closeTopModal();
    });
    document.addEventListener('click', event => {
        if (openDatePicker && !event.composedPath().includes(openDatePicker.panel) && !event.composedPath().includes(openDatePicker.button)) closeDatePicker();
    });
    document.addEventListener('scroll', () => { if (openDatePicker) openDatePicker.position(); }, true);
    window.addEventListener('resize', () => { if (openDatePicker) openDatePicker.position(); });
    $('tabMenuToggle').addEventListener('click', () => setTabMenuOpen(!$('tabSwitcher').classList.contains('open')));
    $('tabSwitcher').addEventListener('click', event => {
        const button = event.target.closest('.tab-btn');
        if (button) switchTab(button.dataset.tab);
        setTabMenuOpen(false);
    });

    // Horizontal swipe on the calendar changes month.
    let touchStart = null;
    const calendar = $('calendar');
    calendar.addEventListener('touchstart', event => { touchStart = event.changedTouches[0]; }, { passive: true });
    calendar.addEventListener('touchend', event => {
        if (!touchStart) return;
        const dx = event.changedTouches[0].clientX - touchStart.clientX;
        const dy = event.changedTouches[0].clientY - touchStart.clientY;
        touchStart = null;
        if (Math.abs(dx) > 60 && Math.abs(dx) > Math.abs(dy) * 1.5) shiftMonth(dx < 0 ? 1 : -1);
    }, { passive: true });

    // Pick up bookings made by others while the app was in the background.
    document.addEventListener('visibilitychange', () => {
        if (document.visibilityState === 'visible' && currentUser) { loadBookings(); loadIdeas(); loadInitiatives(); loadPosts(); loadDoodles(); loadSpecialEvents(); }
    });
}

// ===== AUTH =====
function setAuthMessage(message, ok = false) {
    $('authMessage').textContent = message;
    $('authMessage').classList.toggle('ok', ok);
}

// Invite and password-reset emails open the app with a one-time session in the URL. That session
// must only be used to choose a password, so the app stays on the password form until it is saved.
let passwordSetupPending = false;

function readAuthLink() {
    const params = new URLSearchParams(window.location.hash.replace(/^#/, ''));
    return { type: params.get('type'), error: params.get('error_description') };
}

function showAuthForm(which) {
    $('loginForm').hidden = which !== 'login';
    $('passwordForm').hidden = which !== 'password';
    if (which === 'password') $('newPassword').focus();
}

async function submitNewPassword(event) {
    event.preventDefault();
    const password = $('newPassword').value;
    const message = text => { $('passwordMessage').textContent = text; };
    message('');
    if (password.length < 8) return message('Brug mindst 8 tegn.');
    if (password !== $('confirmPassword').value) return message('Adgangskoderne er ikke ens.');
    const button = $('passwordButton');
    button.disabled = true;
    const { error } = await supabaseClient.auth.updateUser({ password });
    button.disabled = false;
    if (error) return message(error.message || 'Adgangskoden kunne ikke gemmes.');
    $('newPassword').value = '';
    $('confirmPassword').value = '';
    passwordSetupPending = false;
    showAuthForm('login');
    const { data } = await supabaseClient.auth.getSession();
    await applyAuthSession(data.session);
    showToast('Adgangskoden er gemt. Velkommen!', 'success');
}

async function cancelPasswordSetup() {
    passwordSetupPending = false;
    $('newPassword').value = '';
    $('confirmPassword').value = '';
    showAuthForm('login');
    await supabaseClient.auth.signOut();
}

async function sendPasswordLink() {
    const email = $('loginEmail').value.trim();
    if (!email) return setAuthMessage('Indtast først din e-mail ovenfor.');
    const button = $('forgotButton');
    button.disabled = true;
    setAuthMessage('');
    try {
        const { error } = await supabaseClient.auth.resetPasswordForEmail(email, {
            redirectTo: window.location.origin + window.location.pathname,
        });
        if (error) {
            if (error.status === 429) return setAuthMessage('For mange anmodninger. Vent lidt og prøv igen.');
            return setAuthMessage('E-mailen til nulstilling kunne ikke bestilles. Prøv igen eller kontakt en administrator.');
        }
        setAuthMessage('Hvis e-mailadressen har en konto, kan du snart modtage en e-mail til nulstilling.', true);
    } catch (error) {
        setAuthMessage('E-mailen til nulstilling kunne ikke bestilles. Kontroller forbindelsen og prøv igen.');
    } finally {
        button.disabled = false;
    }
}

async function applyAuthSession(session) {
    if (session && passwordSetupPending) {
        showAuthForm('password');
        return;
    }
    const user = session ? session.user : null;
    if ((user && user.id) === (currentUser && currentUser.id)) return;
    currentUser = user;
    if (!user) {
        document.body.classList.remove('is-authenticated');
        bookings = [];
        selection = { start: null, end: null };
        closeBookingModal();
        $('tabHelpModal').classList.remove('open');
        syncModalLock();
        resetProjects();
        resetCommunity();
        resetDoodlesEvents();
        return;
    }
    $('signedInName').textContent = bookerNameFromUser(user);
    $('adminBadge').hidden = !isAdminUser(user);
    $('newEventBtn').hidden = !isAdminUser(user);
    $('newDoodleBtn').hidden = !isAdminUser(user);
    document.body.classList.add('is-authenticated');
    switchTab('calendar');
    goToToday();
    await Promise.all([loadBookings(), loadIdeas(), loadInitiatives(), loadPosts(), loadDoodles(), loadSpecialEvents()]);
}

async function initializeSupabaseAuth() {
    const config = window.SUPABASE_CONFIG;
    if (!config || !config.url || !config.anonKey) {
        setAuthMessage('Angiv Supabase-projektets URL og offentlige nøgle i supabase-config.js.');
        return;
    }
    if (!window.supabase || !window.supabase.createClient) {
        setAuthMessage('Supabase kunne ikke indlæses. Kontroller forbindelsen og genindlæs siden.');
        return;
    }
    const link = readAuthLink();
    passwordSetupPending = link.type === 'invite' || link.type === 'recovery';
    if (link.error) {
        setAuthMessage('Linket er ugyldigt eller udløbet. Brug "Glemt adgangskode?" for at få et nyt.');
        window.history.replaceState(null, '', window.location.pathname + window.location.search);
    }
    supabaseClient = window.supabase.createClient(config.url.trim(), config.anonKey.trim());

    $('passwordForm').addEventListener('submit', submitNewPassword);
    $('passwordCancel').addEventListener('click', cancelPasswordSetup);
    $('forgotButton').addEventListener('click', sendPasswordLink);

    $('loginForm').addEventListener('submit', async event => {
        event.preventDefault();
        const button = $('loginButton');
        button.disabled = true;
        button.textContent = 'Logger ind…';
        setAuthMessage('');
        const { data, error } = await supabaseClient.auth.signInWithPassword({
            email: $('loginEmail').value.trim(),
            password: $('loginPassword').value,
        });
        button.disabled = false;
        button.textContent = 'Log ind';
        if (error) return setAuthMessage('Kunne ikke logge ind. Kontroller dine oplysninger og prøv igen.');
        $('loginPassword').value = '';
        await applyAuthSession(data.session);
    });

    $('signOutButton').addEventListener('click', async () => {
        const { error } = await supabaseClient.auth.signOut();
        if (error) showToast('Kunne ikke logge ud: ' + error.message, 'error');
    });

    supabaseClient.auth.onAuthStateChange((event, session) => {
        if (event === 'PASSWORD_RECOVERY') passwordSetupPending = true;
        // Deferred: awaiting supabase calls inside this callback can deadlock the auth client.
        setTimeout(() => applyAuthSession(session).catch(error => showToast('Loginfejl: ' + error.message, 'error')), 0);
    });
    const { data } = await supabaseClient.auth.getSession();
    if (!data.session) passwordSetupPending = false;
    await applyAuthSession(data.session);
}

async function configureServiceWorker() {
    if (!('serviceWorker' in navigator)) return;
    if (['localhost', '127.0.0.1', '[::1]'].includes(window.location.hostname)) {
        const script = new URL('sw.js', window.location.href).href;
        const scope = new URL('.', script).href;
        const registration = await navigator.serviceWorker.getRegistration(scope);
        if (registration && registration.scope === scope
            && [registration.active, registration.waiting, registration.installing].some(worker => worker && worker.scriptURL === script)) {
            await registration.unregister();
        }
        return;
    }
    await navigator.serviceWorker.register('sw.js');
}

document.addEventListener('DOMContentLoaded', () => {
    const now = new Date();
    viewYear = now.getFullYear();
    viewMonth = now.getMonth();
    bindUi();
    initializeSupabaseAuth();
    configureServiceWorker().catch(error => console.warn('Service worker kunne ikke konfigureres:', error));
});
