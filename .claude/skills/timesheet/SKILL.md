---
name: timesheet
description: Use when someone asks for their monthly hours, a timesheet, a work
  report for a month, "таблица часов", "отчёт за месяц", "табель", or a
  table of tracked time and git activity to import into Google Sheets.
---

# timesheet

Builds one person's month as a table — date, day, task, link, description,
hours — from solidtime, Plane and the git clones, as a CSV that Google Sheets
imports.

Two scripts do the mechanical part. The hours are the ones solidtime tracked;
wording each row is yours.

Hours exist in solidtime from 2026-11-30. Earlier months were estimated from
Jira, which this skill no longer reads, so they cannot be rebuilt here.

The delivery cycle in `CLAUDE.md` is for changes to the repo. This report makes
none, so it takes no task, no branch, no commit and no time entry.

## 1 · Collect

```bash
node .claude/skills/timesheet/scripts/collect.mjs --month 2026-12
```

Without `--month` it takes the current month from the 15th on, the previous
one before that. It scans this clone plus the `runtime` and `bridle` clones
beside it (`--repos a,b` to override, `--out file.json` to choose where the
data lands). It reads `TIME_API_KEY` and `TASKS_API_KEY` from `.env.project`
and only reads: nothing is written to solidtime or Plane.

It prints a short header and two paths. Read the `digest` file in full: it is
the month day by day, each task with its time entries, its Plane events and
its commits. `data` is the same as JSON.

Everything in the digest is the person's own: time they tracked, commits they
authored, tasks they created, status changes and comments they made. Work
before 05:00 is already filed under the evening before and marked `+1d`; a
time entry belongs, whole, to the working day it started on.

A time entry counts for ranch when its description, or its solidtime task,
names a `RANCH-<n>` id, or when it sits in a solidtime project called ranch.
The rest of the person's entries (other projects, no id) stay out, and the
header counts them.

## 2 · Read the identity line first

The first line of the header says whose month this is. It is always the owner
of the two keys in `.env.project`: solidtime answers with nobody else's time.

| First line | What to do |
|---|---|
| `identity: … (verified)` | `git config user.email` is the key owner's address. Carry on. |
| `WARNING identity: …` | The git address is unset or is somebody else's, and the data is the **key owner's**. Build the table all the same, and open your reply with the warning, naming both addresses, before anything else. |
| `timesheet: …` and exit 1 | Nothing was collected. Report the message and stop. |

The person is never chosen by name, by guess, or from the conversation. To
report for someone else, that person runs it from their own clone, with their
own keys.

## 3 · Turn the digest into rows

One row per task per day. Take the first line of this table that fits:

| The task that day | Row |
|---|---|
| has `tracked H:MM -> N` | yes, with `N` hours |
| is `(no task)` with tracked time | joins a task when the entry's description names the same work as that task's title or commits; otherwise no |
| shows `no time tracked` | no |

`(no task)` commits join a task when the subject names the same feature as
that task's title or its other commits; they help word its row and never add
hours.

**Hours**

- The number after the arrow, as it is: tracked time to the nearest quarter of
  an hour, a quarter at the least. Never estimate, never round up to a whole
  hour, never move time to another task or day.
- `(running)` means the entry had no end yet and was counted up to the moment
  of the run. Say so.
- `days with work that has no time tracked` — those tasks get no row. List the
  days and their tasks, and ask. Hours the person then names for them go in as
  rows and under assumptions, as their word.
- `days where entries overlap` — two entries ran at once, so the day's rows add
  up to more than the clock. Rows keep each task's own time; name the day with
  both numbers.
- Above 10 hours `build-csv.mjs` names the day. Look for an overlap or a timer
  left running and report what you find. Do not trim it yourself.
- A `CLEAN-<n>` id is from Jira, the tracker before Plane. Tracked time under
  one still gets its row, without a link and worded from its commits.

**Days**

- `weekdays still ahead` — leave them out and say so.
- `today` — today gets what it shows so far. Say the day was not over.
- `weekdays without any activity` — leave them out and list them.
- A weekend day gets what it shows.
- `solidtime holds hours from …` — the days before that date have no rows.
  Say so, with the date.

**Descriptions** — Russian, one line, up to about 100 characters, no full stop.
Say what landed that day, from the commit subjects. When a task spans several
days, each day names its own part. A row without commits is worded from the
task title: `Постановка: …` when the task was created that day,
`Проверка и обсуждение: …` otherwise.

## 4 · Build the CSV

Write the rows to a file in the scratchpad or temp directory:

```json
{ "month": "2026-12", "rows": [
  { "date": "2026-12-01", "key": "RANCH-4", "text": "Табель читает часы из solidtime и задачи из Plane", "hours": 1.25 }
] }
```

```bash
node .claude/skills/timesheet/scripts/build-csv.mjs --rows <rows.json>
```

It checks the rows, adds the day names, links and the `ИТОГО` row, and writes
`timesheet-YYYY-MM.csv` to the person's Downloads folder (`--out` to override).
Exit 1 lists rows to fix; fix them and run it again. A `days above 10h` line
comes with exit 0 and a written file: see Hours. Do not write the CSV by hand.
`рабочих дней` in the last row counts every day worked, weekends too.

Hours are written with a decimal comma (`1,25`), which a sheet with a Russian
or Ukrainian locale reads as a number. For a sheet with an English locale add
`--decimal dot`.

## 5 · Report

In the language the person wrote in, in this order:

1. Whose month it is: the name and the address. With the identity warning, if
   there was one, in front of it.
2. The path of the CSV, the number of rows and days, the total hours.
3. Hours per day.
4. What is not in the table: days and tasks with work and no time tracked,
   entries that name no task, entries of other projects, days before solidtime
   held hours, days left out.
5. Assumptions: hours taken on the person's word, overlapping entries, an entry
   still running, today if unfinished, weekend rows.

## Never

- Print or paste values from `.env.project`.
- Invent a task, a day, a commit or an hour the digest does not show.
- Write to solidtime or Plane: this skill only reads.
- Leave the CSV inside the repo.
