# Running 21 Stats

## Run locally

Needs Bun and the `serverless` repository next to this folder.

```sh
bun install
cp .env.example .env   # DEMO=1: 600 synthetic students, nothing is sent
bun run dev            # http://localhost:4321, fake 21ID
bun test && bun run typecheck
```

## Set up the deployed app

1. Register the app in 21ID, link it (`21id link`) and have it approved and listed.
2. A 21ID admin grants it `school:students:read`.
3. Submit these message templates (one text field, `project`) and, once approved, store their ids with
   `21id secrets set <NAME>`:
   - `TEMPLATE_TEAMMATE`: `Want to team up on {{project}}?`
   - `TEMPLATE_REVIEW`: `Let's talk about a peer review of {{project}}.`
   - `TEMPLATE_QUESTION`: `I have a question about {{project}}.`
   - `TEMPLATE_ALERT`: `New mark on {{project}} matches yours. See 21 Stats.`
4. Optionally set `CAMPUSES` (city names, default `Tashkent,Samarkand`). Never set `DEMO`.

A button without a stored template is not shown.

## Sync

A schedule calls `/api/sync` every minute. A run makes School 21 requests one at a time, at least 1.05 s
apart, for up to 45 s, and saves after each one, so the next run continues where this one stopped.

Only core students are stored: those whose School 21 profile says `parallelName` is exactly
`Core program`. A campus list does not say that, so the lists are read every 12 hours (1000 logins a page)
and each new login's profile is read once. For anyone else only the login and the next check time are
kept; they are looked at again after 30 days, so a student who moves to the core programme appears then.
Their projects, points and XP are never read. A stored student whose profile stops being core is deleted
with their projects, marks and alert choice.

Active core students with current projects, XP in the last 14 days or a recent visit are refreshed every
12 hours, other active ones every 3 days, inactive ones weekly. A student missing from a complete list
is deleted; one answered with 404 is only tried again later. Students of a campus removed from `CAMPUSES`
are deleted at the next listing. Expelled and blocked students are hidden everywhere.

If `school:students:read` is withdrawn (or the app is unlisted), the next run notices it, every page is
refused, and after 7 days the student data, logins, marks and alert choices are deleted. The page shows
when the data was last updated.

### Size of a sync

The two campuses list about 17,300 logins (Tashkent 11,700, Samarkand 5,600). A run fits about 37
requests and the platform limit is 50,000 a day. Assuming 2,000 core students:

| | Requests |
|---|---|
| First sync: 15,300 profiles, then 5 reads for each core student | about 25,500, 12 hours |
| A day later on, all core students busy | about 18,000 |
| The day the monthly rechecks fall due together | about 33,000 |

With 3,000 core students the first sync is about 29,500 requests and a day up to 40,000.

## Limits to know

- 21ID lets one app send 100 messages a day in total, 10 per sender and 3 per recipient. Contacts and
  alerts share this budget, so one new mark alerts at most 3 students.
  The page says so before a mark is set.
- An alert is sent in the name of the student who set the mark, through their own 21ID session.
- "Has a 21ID account" means the student can be found in the 21ID directory.
