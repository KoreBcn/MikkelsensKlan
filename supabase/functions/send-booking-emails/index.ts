// Sends pending booking notifications (created / cancelled / dates changed) to every user.
// Called by the app after each booking change; it only ever processes the server-side outbox
// (public.booking_events), so a caller cannot choose recipients or content.
// Secrets: RESEND_API_KEY, MAIL_FROM (e.g. "MikkelsensKlan <bookings@yourdomain.com>").
import { createClient } from 'jsr:@supabase/supabase-js@2';
import { buildEmail, type BookingEvent } from './notifications.ts';

const corsHeaders = {
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
};

const json = (body: unknown, status = 200) =>
    new Response(JSON.stringify(body), { status, headers: { ...corsHeaders, 'Content-Type': 'application/json' } });

async function allUserEmails(admin: ReturnType<typeof createClient>): Promise<string[]> {
    const emails: string[] = [];
    for (let page = 1; ; page++) {
        const { data, error } = await admin.auth.admin.listUsers({ page, perPage: 200 });
        if (error) throw error;
        emails.push(...data.users.map(user => user.email).filter((email): email is string => !!email));
        if (data.users.length < 200) break;
    }
    return [...new Set(emails)];
}

async function sendEmail(apiKey: string, from: string, recipients: string[], mail: ReturnType<typeof buildEmail>) {
    // One message per recipient keeps addresses private from each other.
    const response = await fetch('https://api.resend.com/emails/batch', {
        method: 'POST',
        headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
        body: JSON.stringify(recipients.map(to => ({ from, to: [to], subject: mail.subject, text: mail.text, html: mail.html }))),
    });
    if (!response.ok) throw new Error(`Email provider ${response.status}: ${await response.text()}`);
}

Deno.serve(async request => {
    if (request.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders });

    const apiKey = Deno.env.get('RESEND_API_KEY');
    const from = Deno.env.get('MAIL_FROM');
    if (!apiKey || !from) return json({ error: 'RESEND_API_KEY and MAIL_FROM must be set' }, 500);

    const admin = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!);

    // Claim pending events atomically; a stale claim (crashed run) is retried after 5 minutes.
    const staleClaim = new Date(Date.now() - 5 * 60_000).toISOString();
    const { data: events, error } = await admin
        .from('booking_events')
        .update({ claimed_at: new Date().toISOString(), update_time: new Date().toISOString() })
        .is('sent_at', null)
        .or(`claimed_at.is.null,claimed_at.lt.${staleClaim}`)
        .select('id, event_type, booker_name, start_date, end_date, old_start_date, old_end_date, comment, insert_time')
        .order('insert_time', { ascending: true });
    if (error) return json({ error: error.message }, 500);
    if (!events?.length) return json({ sent: 0 });

    let sent = 0;
    let recipients: string[] | null = null;
    for (const event of events as (BookingEvent & { insert_time: string })[]) {
        try {
            recipients ??= await allUserEmails(admin);
            if (recipients.length) await sendEmail(apiKey, from, recipients, buildEmail(event));
            await admin.from('booking_events')
                .update({ sent_at: new Date().toISOString(), update_time: new Date().toISOString(), error: null })
                .eq('id', event.id);
            sent++;
        } catch (failure) {
            await admin.from('booking_events')
                .update({ claimed_at: null, update_time: new Date().toISOString(), error: String(failure).slice(0, 500) })
                .eq('id', event.id);
        }
    }
    return json({ sent, failed: events.length - sent });
});
