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

export const formatRange = (start: string, end: string) => (start === end ? start : `${start} → ${end}`);

export function buildEmail(event: BookingEvent): { subject: string; text: string; html: string } {
    const range = formatRange(event.start_date, event.end_date);
    const lines: string[] = [];
    let subject: string;

    if (event.event_type === 'created') {
        subject = `New booking: ${event.booker_name}, ${range}`;
        lines.push(`${event.booker_name} booked ${range}.`);
    } else if (event.event_type === 'cancelled') {
        subject = `Booking cancelled: ${event.booker_name}, ${range}`;
        lines.push(`${event.booker_name} cancelled the booking ${range}. These days are free again.`);
    } else {
        const previous = formatRange(event.old_start_date ?? event.start_date, event.old_end_date ?? event.end_date);
        subject = `Booking moved: ${event.booker_name}, ${range}`;
        lines.push(`${event.booker_name} changed the booking from ${previous} to ${range}.`);
    }
    if (event.comment.trim() && event.event_type !== 'cancelled') lines.push(`Comment: ${event.comment.trim()}`);

    return {
        subject,
        text: lines.join('\n\n'),
        html: lines.map(line => `<p>${escapeHtml(line)}</p>`).join(''),
    };
}
