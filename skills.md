# Shared design and product guidance

The following sections apply only to their named project. The current user request
takes precedence over this guidance.

## Ask Yggdrasil design and product practices

The layout mirrors HomeFin: light green theme with a sticky header, logo, tab switcher (burger on mobile) and an icon-only sign-out button.

### Date formatting

- Display full dates as `YYYY.MM.DD` (for example `2026.12.03`), including in emails and date-time labels; accept both that format and `YYYYMMdd` in date inputs. Doodles retain their existing formats, including abbreviated Danish date headings such as `3. dec. 2026`. Keep ISO dates and timestamps in the backend; convert at the interface boundary. Date-time values retain their time and applicable time zone.
- All calendars, including date pickers, start on Monday and show ISO week numbers on the left.

### Calendar bookings

- Bookings are full days with an inclusive start and end date. Two active bookings never overlap; this is enforced by the database (exclusion constraint) and mirrored in the UI for fast feedback.
- Tap a free day to start a selection and a second day to complete the range; a range containing a booked day is rejected. A compact selection bar with icon-only clear and add buttons appears at the bottom.
- Tapping a booked day opens it. Only the owner can edit or cancel; others see it read-only. Bookings carry an optional comment and are cancelled (status change), never deleted.
- Every booking has server-managed `insert_time` and `update_time` (triggers; clients cannot set them).
- Notifications: every creation, cancellation and date change emails all users. Comment-only edits never notify. The server decides what to send (outbox table); the client only triggers delivery.
- Escape all user text (names, comments) by rendering with `textContent`.

### Mobile first

- Minimum 44px tap targets for every button and input; inputs use at least 16px text so iOS does not zoom.
- No horizontal overflow at 360px width; check down to 320px. Calendar day cells stay readable with truncated names.
- The booking dialog is a bottom sheet on mobile; respect safe-area insets for the header, selection bar and toasts.
- Month can be changed by swiping the calendar as well as with the arrows.
- Hide the account name on mobile; keep sign-out beside the app title.

## MollerupFin UI design guidance

- Aim for minimalistic components with clear, purposeful controls.
- Follow a consistent layout, spacing, and visual style across components.
- Keep controls accessible and usable on desktop and mobile.
- On wide screens the main navigation (Home, Investments) is a left sidebar; on narrow screens it collapses into a burger menu.
- Match Home and Investments subtab backgrounds to the menu; on mobile, keep them sticky below the header.
- Investments subtabs are Portfolio, Transactions, Analytics and House.
- Search fields should have a small decorative icon on the left and retain a clear accessible label.
- The filter pane should always be right underneath the subtab
- All add / remove / edit buttons should be following a minimalistic aproach with a sign or icon.
- Display and accept dates in YYYY-MM-DD format; keep storage formats appropriate for the backend.
- Use an accessible icon-only sign-out button; on mobile, hide the account name and place the button beside the app title. Keep the account name visible on desktop.

## Mealwise design and product practices

### Consistent, minimal interface

- Reuse existing controls, spacing, colors, and interaction patterns across tabs. Match pagination to Item Insights: previous/next arrows and a page indicator. Paginate through all matching results rather than imposing an arbitrary top-item limit.
- Prefer compact icon buttons for familiar actions and toggles. Keep accessible names, keyboard support, visible focus, and descriptive hover titles. Position related controls alongside their filters or section heading.
- Keep search fields consistent with ingredient search; put the meal search directly beneath Meals planned. Avoid redundant headings, subtitles, and explanatory text when the interface already conveys the information.
- Use horizontal spending bars with the amount overlaid, and keep Item Insights and Spending Breakdown visually consistent. Category and supermarket bars should filter Item Insights.

### Mobile and responsive layout

- Keep the mobile navigation and analytics tabs available while scrolling. Place filters below the tabs, fitting two per row where practical. On mobile, show Spending Breakdown before Item Insights.
- Make mobile layouts compact without changing desktop behavior unnecessarily. Keep related titles and controls in the same row when they fit; abbreviate secondary labels rather than wrapping controls. Hide the account name on mobile and put sign-out beside the app title.
- Preserve the existing width of Spending components; enlarge their vertical space on mobile, targeting at least 80% of the viewport height for the Spending panel.
- Use the same minimal receipt dialog on mobile and desktop. Group items by supermarket, show the supermarket and date as the heading, then price and savings, followed by one-line Item, Amount, Price, and Discount rows. Include an accessible red X at the top right. Support multiple supermarkets and unknown supermarket names.

### Analytics and data behavior

- Spending defaults to the current month; calendar dates show shopping activity and use green intensity to reflect spending. Selecting a date opens its receipt dialog and updates the KPIs.
- Insights follows its filter pane, not the month or day selected in Spending. Mappings ignores year and month selections entirely; its purchase counts and spending cover all dates, subject to the other visible filters.
- Round KPIs and chart values to whole currency units, but keep receipt amounts and totals precise. Savings totals include regular and Netto Plus discounts.
- Keep meaningful data available when simplifying a view. Avoid redundant or low-value display elements, such as historical rank labels or separately repeating a date already shown in the calendar.

### Access and automation

- Mealwise is a private, manually provisioned application: do not add a public account-creation flow.
- Regular receipt imports must exclude history emails; history import is a separate operation. Re-imports should avoid duplicate receipt facts, and clearing shopping checks must persist to Supabase, including checks outside the current view.
- Categorization runs in the GitHub workflow using a hosted API, avoiding heavy model downloads in free-tier Actions. Use the existing category vocabulary; instruct the model to leave items uncategorized below its estimated 90% confidence. This self-assessment is not an accuracy guarantee. Preserve existing categories and concurrent manual edits.
- Do not reintroduce local keyword or similar-item category suggestions in Mappings. Leave uncertain items available for manual categorization.

### Validate changes

- Check narrow mobile and desktop layouts, including aligned controls, overflow, pagination, and dialogs. Confirm icon controls still work and expose accessible labels.
- Test affected data behavior, including filter scope, multi-supermarket receipts, persistence, and category updates. Use synthetic data for external API validation; do not send real receipts during tests.
