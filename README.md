# MikkelsensKlan

Private family app (about 10 users), mobile-first, hosted on GitHub Pages with Supabase as backend.
First feature: a **Calendar** tab for booking full days.

## Behaviour

- Tap a free day, then another day, to select a range; tap **＋** to book. Add a comment if you like.
- Tap a booked day (or a row in *Upcoming bookings*) to view it. Owners can edit dates/comment or cancel (trash icon).
- Two active bookings can never overlap, except for the hand-over day: one stay may end the day another starts (check-out morning, check-in afternoon). Enforced by a database exclusion constraint and checked in the UI.
- You can only open, edit or cancel your own bookings; other people's bookings are read-only and not clickable.
- Creating, cancelling or **changing the dates** of a booking emails every user. Comment-only edits send nothing.
- **Projects** tab: anyone can add ideas (title, comments, budget, start date, time required) and vote once per idea (tap again to retract). Ideas rank by votes. Voter names appear in the idea details and when hovering over the idea or its vote button. Tap an idea for details and the dated comment history; only the author or an admin can edit or delete it. Re-run `db/schema.sql` to add the tables and voter-name function.
- Wide screens (>1024px) show a left menu with the user and sign-out at the bottom.
- The database sets `insert_time` and `update_time` on every row; clients cannot override them.

## Layout

| Path | Purpose |
| --- | --- |
| `docs/` | Static site served by GitHub Pages (`index.html`, `app.js`, `calendar-utils.js`, `styles.css`, PWA files) |
| `db/schema.sql` | Tables, overlap constraint, timestamp/outbox triggers, row level security |
| `supabase/functions/send-booking-emails/` | Edge function that emails all users from the outbox |
| `skills.md` | Design and product guidance (copied from HomeFin, plus MikkelsensKlan section) |

## Setup

1. Create a new Supabase project. In **SQL editor** run [db/schema.sql](db/schema.sql).
2. **Authentication → Users**: add each person manually (email + password, optionally `display_name` in user metadata). Disable public sign-ups in Authentication settings.
3. Put the project URL and publishable key in [docs/supabase-config.js](docs/supabase-config.js).
4. Email delivery uses [Resend](https://resend.com) (verify a sending domain), then:
   ```
   supabase link --project-ref <ref>
   supabase secrets set RESEND_API_KEY=<key> MAIL_FROM="MikkelsensKlan <bookings@yourdomain.com>"
   supabase functions deploy send-booking-emails
   ```
5. In GitHub: Settings → Pages → Source = GitHub Actions. Pushing to `main` deploys `docs/`.
6. **Authentication → URL Configuration**: set **Site URL** to the deployed app (e.g. `https://<user>.github.io/MikkelsensKlan/`, not `localhost`) and add it, plus `http://localhost:5000/` for local testing, to **Redirect URLs**. Invite users through **Authentication → Users → Invite user**. The **Forgot password?** button requests a reset email, not an invitation. Check the *Invite user* and *Reset password* email templates still use `{{ .ConfirmationURL }}`.
7. Configure [custom SMTP for Supabase Auth](https://supabase.com/docs/guides/auth/auth-smtp) to deliver invitations and password resets. The default SMTP only sends to project team addresses and is heavily rate-limited. The Resend secrets above configure booking notifications only, not Auth email. For Resend SMTP, verify a domain and configure the sender and SMTP credentials in Supabase; see [Resend's setup guide](https://resend.com/docs/send-with-supabase-smtp). Keep credentials out of the app and repository. Check spam, Auth logs, and provider logs if mail does not arrive.

Run `db/schema.sql` again to create the private `idea-photos` Storage bucket and its policies. Any signed-in user can use **Attach photos** in a text comment to take a picture or choose files (JPEG, PNG, WebP or GIF, up to 10 MB each). Camera availability depends on the device and browser. Photos are visible to signed-in users in the comment history. Deleting a comment or idea in the app removes its photos first.

If an email fails, the event stays in `booking_events` (see its `error` column) and is retried on the next booking change.

## Develop

```
node --test docs/tests/calendar-utils.test.js
python server.py          # http://localhost:5000 (add --lan to test from a phone)
```

Note: Supabase must allow the local URL under Authentication → URL Configuration if you use redirects; password sign-in works from any origin.
