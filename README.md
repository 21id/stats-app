# 21 Stats

`stats.21app.uz`: a 21ID mini-app that helps students find a project teammate or a peer reviewer.
A table of campus students (search, column and project filters, links that keep the filters), a project
catalogue, 14-day marks ("need a teammate", "need a reviewer", "can review"), ready messages through 21ID
and optional alerts. Everything needs "Sign in with 21ID". Five languages, light and dark.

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
4. Optionally set `CAMPUSES` (short names, default `Tashkent,Samarkand`). Never set `DEMO`.

A button without a stored template is not shown.

## Sync

A schedule calls `/api/sync` every minute. A run makes School 21 requests one at a time, at least 1.05 s
apart, for up to 45 s, and saves after each one, so the next run continues where this one stopped.
Students with current projects, XP in the last 14 days or a recent visit are refreshed every 12 hours,
everyone else every 3 days. On 429 the sync backs off (longer each time, up to an hour, or as long as
asked). The list of students is read every 12 hours; a student missing from a complete list, or answered
with 404, is only tried again later. Students of a campus removed from `CAMPUSES` are deleted at the
next listing. Expelled and blocked students are hidden everywhere.

If `school:students:read` is withdrawn (or the app is unlisted), the next run notices it, every page is
refused, and after 7 days the student data, marks and alert choices are deleted. The page shows when the data was last updated.

### Size of one full sync, 3000 students

| Requests | Count |
|---|---:|
| Campus list | 1 |
| Permission check, one per run (about 400 runs) | ~400 |
| Student lists (1000 per page, plus the closing empty page) | 4 |
| Project graph | 1 |
| Profile, projects, points, XP history, coalition per student | 15 000 |
| Project details (about 200 projects, refreshed monthly) | ~200 |
| **Total** | **~15 600** |

A run fits about 38 requests, so the first full sync takes about 6.7 hours (longer if School 21 answers
slower than a second). Later refreshes skip the coalition for a week. Even if all 3000 students are
active, a day needs about 24 000 requests, under the limit of 50 000.

## Limits to know

- 21ID lets one app send 100 messages a day in total, 10 per sender and 3 per recipient. Contacts and
  alerts share this budget, so one new mark alerts at most 3 students.
  The page says so before a mark is set.
- An alert is sent in the name of the student who set the mark, through their own 21ID session.
- "Has a 21ID account" means the student can be found in the 21ID directory.
