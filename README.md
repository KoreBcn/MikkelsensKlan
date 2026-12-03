# MikkelsensKlan

Private family app (about 10 users), mobile-first, hosted on GitHub Pages with Supabase as backend.
The interface is in Danish and includes a calendar, projects, initiatives, doodles and posts.
Dates are displayed and entered as `YYYYMMdd` (for example `20261203`); the database continues to store ISO dates and timestamps.

## Behaviour

- Tap a free day, then another day, to select a range; tap **Book** to book. Add a comment if you like.
- Tap a booked day (or a row in *Upcoming bookings*) to view it. Owners can edit dates/comment or cancel (trash icon).
- Two active bookings can never overlap, except for the hand-over day: one stay may end the day another starts (check-out morning, check-in afternoon). Enforced by a database exclusion constraint and checked in the UI.
- You can only open, edit or cancel your own bookings; other people's bookings are read-only and not clickable.
- Creating, cancelling or **changing the dates** of a booking emails every user. Comment-only edits send nothing.
- **Projects** tab: anyone can add ideas (title, comments, budget, start date, time required) and vote once per idea (tap again to retract). Ideas rank by votes. Voter names appear in the idea details and when hovering over the idea or its vote button. Tap an idea for details and the dated comment history; only the author or an admin can edit or delete it. Re-run `db/schema.sql` to add the tables and voter-name function.
- **Initiativer**: members can create initiatives with a title, description and deadline, comment with photos, and vote for or against directly in the list or in the details. Members can change their vote before the deadline. The server closes voting at the deadline: more positive than negative votes means approved; ties or no votes mean dismissed. Closed initiatives appear under **Afsluttede**. The creator or an admin can edit the initiative and extend the deadline to reopen it. Deadlines are entered in Danish time; nonexistent daylight-saving times are rejected and repeated times use the later occurrence.
- **Doodles**: admins create polls with one or more distinct dates and a deadline. The creator or an admin can edit a poll, including a closed poll, and extend its deadline to reopen it. Votes on unchanged dates are preserved; removing a date deletes its votes after confirmation. For each date, members can vote that they can or cannot attend, change or remove their vote until the database deadline, and see counts and names for both choices. Closed polls appear under **Afsluttede**. Closing a poll does not create an event.
- **Calendar events**: admins can create, edit or delete special events with a title, description and date range. Events appear on the calendar and in the monthly event list for everyone, independently of bookings: they may overlap bookings and do not send emails.
- **Opslag**: members can create posts and reply with photos. Authors and admins can edit or delete their posts. The calendar marks dates with posts and filters by day or month, using creation dates in Danish time.
- Wide screens (>1024px) show a left menu with the user and sign-out at the bottom.
- The database sets `insert_time` and `update_time` on every row; clients cannot override them.

## Layout

| Path | Purpose |
| --- | --- |
| `docs/` | Static site served by GitHub Pages (`index.html`, `app.js`, `calendar-utils.js`, `styles.css`, PWA files) |
| `db/schema.sql` | Tables, overlap constraint, timestamp/outbox triggers, row level security |
| `db/community.sql` | Initiative and post tables, permissions, deadline results and private photo storage |
| `db/doodles-events.sql` | Doodle voting, server-side deadlines and admin-only calendar events |
| `supabase/functions/send-booking-emails/` | Edge function that emails all users from the outbox |
| `skills.md` | Design and product guidance (copied from HomeFin, plus MikkelsensKlan section) |

## Setup

1. Create a new Supabase project. In **SQL editor** run [db/schema.sql](db/schema.sql), then [db/community.sql](db/community.sql) and [db/doodles-events.sql](db/doodles-events.sql). Run the new scripts on existing deployments before using their features.
   Re-run `db/doodles-events.sql` on existing deployments to enable doodle editing. Existing selections remain "can attend" when upgrading from the older vote format. Deploy the updated site at the same time.
2. **Authentication → Users**: add each person manually (email + password, optionally `display_name` in user metadata). Disable public sign-ups in Authentication settings.
3. Put the project URL and publishable key in [docs/supabase-config.js](docs/supabase-config.js).
4. Email delivery uses [Resend](https://resend.com) (verify a sending domain), then:
   ```
   supabase link --project-ref <ref>
   supabase secrets set RESEND_API_KEY=<key> MAIL_FROM="MikkelsensKlan <bookings@yourdomain.com>"
   supabase functions deploy send-booking-emails
   ```
   Redeploy the function to apply changes to the Danish booking emails.
5. In GitHub: Settings → Pages → Source = GitHub Actions. Pushing to `main` deploys `docs/`.
6. **Authentication → URL Configuration**: set **Site URL** to the deployed app (e.g. `https://<user>.github.io/MikkelsensKlan/`, not `localhost`) and add it, plus `http://localhost:5000/` for local testing, to **Redirect URLs**. Invite users through **Authentication → Users → Invite user**. The **Forgot password?** button requests a reset email, not an invitation. Check the *Invite user* and *Reset password* email templates still use `{{ .ConfirmationURL }}`.
7. Configure [custom SMTP for Supabase Auth](https://supabase.com/docs/guides/auth/auth-smtp) to deliver invitations and password resets. The default SMTP only sends to project team addresses and is heavily rate-limited. The Resend secrets above configure booking notifications only, not Auth email. For Resend SMTP, verify a domain and configure the sender and SMTP credentials in Supabase; see [Resend's setup guide](https://resend.com/docs/send-with-supabase-smtp). Keep credentials out of the app and repository. Check spam, Auth logs, and provider logs if mail does not arrive.

Run `db/schema.sql` again to create the private `idea-photos` Storage bucket and its policies. Any signed-in user can use **Attach photos** in a text comment to take a picture or choose files (JPEG, PNG, WebP or GIF, up to 10 MB each). Camera availability depends on the device and browser. Photos are visible to signed-in users in the comment history. Deleting a comment or idea in the app removes its photos first.

`db/community.sql` creates the separate private `community-photos` bucket. Post and reply photos use the same file limits and camera picker. The app removes related photos before deleting a post, initiative or comment; removing rows directly in the database does not clean up Storage objects. A failed upload is reported separately after saving the text.

If an email fails, the event stays in `booking_events` (see its `error` column) and is retried on the next booking change.

## Develop

```
node --test docs/tests/*.test.js
python server.py          # http://localhost:5000 (add --lan to test from a phone)
```

Note: Supabase must allow the local URL under Authentication → URL Configuration if you use redirects; password sign-in works from any origin.
