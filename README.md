# MikkelsensKlan

Private family app (about 10 users), mobile-first, hosted on GitHub Pages with Supabase as backend.
First feature: a **Calendar** tab for booking full days.

## Behaviour

- Tap a free day, then another day, to select a range; tap **＋** to book. Add a comment if you like.
- Tap a booked day (or a row in *Upcoming bookings*) to view it. Owners can edit dates/comment or cancel (trash icon).
- Two active bookings can never overlap, except for the hand-over day: one stay may end the day another starts (check-out morning, check-in afternoon). Enforced by a database exclusion constraint and checked in the UI.
- You can only open, edit or cancel your own bookings; other people's bookings are read-only and not clickable.
- Creating, cancelling or **changing the dates** of a booking emails every user. Comment-only edits send nothing.
- **Projects** tab: anyone can add ideas (title, comments, budget, start date, time required) and vote once per idea (tap again to retract). Ideas rank by votes. Tap an idea for details and the dated comment history; only the author can edit or delete it. Re-run `db/schema.sql` to add these tables.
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

If an email fails, the event stays in `booking_events` (see its `error` column) and is retried on the next booking change.

## Develop

```
node --test docs/tests/calendar-utils.test.js
python server.py          # http://localhost:5000 (add --lan to test from a phone)
```

Note: Supabase must allow the local URL under Authentication → URL Configuration if you use redirects; password sign-in works from any origin.
