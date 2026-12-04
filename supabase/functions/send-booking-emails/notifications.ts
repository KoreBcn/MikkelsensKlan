export type BookingEvent = {
    id: string;
    event_type: 'created' | 'cancelled' | 'dates_changed';
    booker_name: string;
    start_date: string;
    end_date: string;
    old_start_date: string | null;
    old_end_date: string | null;
    comment: string;
};

const escapeHtml = (value: string) =>
    value.replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]!);

const formatDate = (date: string) => date.replace(/-/g, '.');
export const formatRange = (start: string, end: string) =>
    (start === end ? formatDate(start) : `${formatDate(start)} → ${formatDate(end)}`);

export function buildEmail(event: BookingEvent): { subject: string; text: string; html: string } {
    const range = formatRange(event.start_date, event.end_date);
    const lines: string[] = [];
    let subject: string;

    if (event.event_type === 'created') {
        subject = `Ny booking: ${event.booker_name}, ${range}`;
        lines.push(`${event.booker_name} har booket ${range}.`);
    } else if (event.event_type === 'cancelled') {
        subject = `Booking annulleret: ${event.booker_name}, ${range}`;
        lines.push(`${event.booker_name} har annulleret bookingen ${range}. Datoerne er ledige igen.`);
    } else {
        const previous = formatRange(event.old_start_date ?? event.start_date, event.old_end_date ?? event.end_date);
        subject = `Booking ændret: ${event.booker_name}, ${range}`;
        lines.push(`${event.booker_name} har ændret bookingen fra ${previous} til ${range}.`);
    }
    if (event.comment.trim() && event.event_type !== 'cancelled') lines.push(`Kommentar: ${event.comment.trim()}`);

    return {
        subject,
        text: lines.join('\n\n'),
        html: lines.map(line => `<p>${escapeHtml(line)}</p>`).join(''),
    };
}
