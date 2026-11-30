// Collects one person's month from solidtime, Plane and the local git clones.
//
//   node .claude/skills/timesheet/scripts/collect.mjs [--month YYYY-MM] [--repos a,b] [--out file.json]
//
// The person is whoever owns the two keys in `.env.project`: solidtime only ever answers
// with its key owner's entries. `git config user.email` has to name the same person; when
// it does not, the month is still the key owner's and the first lines printed say so.
import { existsSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import {
  DAY_NAMES,
  LEGACY_PREFIX,
  TASK_PREFIX,
  TIME_ORGANIZATION_ID,
  TRACKED_SINCE,
  clock,
  defaultMonth,
  git,
  loadEnv,
  localDate,
  localTime,
  monthBounds,
  parseArgs,
  planeClient,
  repoRoot,
  taskUrl,
  timeClient,
  toHours,
  tryGit,
} from './env.mjs';

const SIBLING_REPOS = ['runtime', 'bridle'];
const FIELD_SEPARATOR = '\x1f';
const NIGHT_ENDS_AT = 5;
const NO_TASK = '(no task)';

const args = parseArgs(process.argv.slice(2));
const root = repoRoot();
const env = loadEnv(root);
const plane = planeClient(env);
const time = timeClient(env);
const month = typeof args.month === 'string' ? args.month : defaultMonth();
const { start, end } = monthBounds(month);
const now = new Date();
const inMonth = (date) => date >= start && date < end;
const sameAddress = (a, b) => (a ?? '').toLowerCase() === (b ?? '').toLowerCase();
const keyPattern = () => new RegExp(`\\b(?:${TASK_PREFIX}|${LEGACY_PREFIX})-\\d+\\b`, 'g');
const isLegacy = (key) => key.startsWith(`${LEGACY_PREFIX}-`);

// Both keys are personal, so who they belong to is the answer to "whose month is this".
async function resolveIdentity() {
  const timeUser = (await time('/users/me')).data;
  const planeUser = await plane('/users/me/');
  if (!sameAddress(timeUser.email, planeUser.email)) {
    throw new Error(
      `TIME_API_KEY belongs to ${timeUser.email} and TASKS_API_KEY to ${planeUser.email}. ` +
        'A month is one person: both keys have to be theirs.',
    );
  }
  const memberships = (await time('/users/me/memberships')).data ?? [];
  const membership = memberships.find((item) => item.organization?.id === TIME_ORGANIZATION_ID);
  if (!membership) throw new Error(`${timeUser.email} is not a member of the solidtime organization.`);

  const gitEmail = tryGit(root, ['config', 'user.email']);
  const warning = sameAddress(gitEmail, timeUser.email)
    ? null
    : `${gitEmail ? `git user.email ${gitEmail} is not` : 'git user.email is not set, so it cannot be checked against'} ` +
      `the owner of the keys in .env.project, ${timeUser.email} (${timeUser.name}). ` +
      "This table is the key owner's: their hours, their tasks, their commits. " +
      'It is not necessarily the month of whoever ran the command.';
  return {
    gitEmail: gitEmail || null,
    email: timeUser.email,
    name: timeUser.name,
    memberId: membership.id,
    planeUserId: planeUser.id,
    warning,
  };
}

function reposToScan() {
  if (typeof args.repos === 'string') return args.repos.split(',').map((path) => resolve(path.trim()));
  // Siblings sit next to the main checkout, which is not the worktree's own parent.
  const common = tryGit(root, ['rev-parse', '--git-common-dir']);
  const main = common ? dirname(resolve(root, common)) : root;
  const siblings = SIBLING_REPOS.map((name) => join(dirname(main), name)).filter((path) =>
    existsSync(join(path, '.git')),
  );
  return [root, ...siblings];
}

function readCommits(repo) {
  const since = new Date(start.getTime() - 24 * 60 * 60 * 1000).toISOString();
  const format = ['%H', '%aI', '%an', '%ae', '%s'].join('%x1f');
  // `--all` would also walk refs/stash, whose entries look like commits but are not work landed.
  const refs = ['--exclude=refs/stash', '--all'];
  const log = git(repo, ['log', ...refs, '--no-merges', `--since=${since}`, `--pretty=format:${format}`]);
  return log
    .split('\n')
    .filter(Boolean)
    .map((line) => {
      const [hash, authored, name, email, subject] = line.split(FIELD_SEPARATOR);
      return { hash, date: new Date(authored), name, email, subject, repo: basename(repo) };
    })
    .filter((commit) => inMonth(commit.date));
}

// GitHub squash-merges keep the author's name but may swap the address for a noreply one,
// so a name that was ever seen with the person's address counts as theirs too.
function ownCommits(commits, email) {
  const names = new Set(commits.filter((commit) => sameAddress(commit.email, email)).map((commit) => commit.name));
  const seen = new Set();
  return commits
    .filter((commit) => sameAddress(commit.email, email) || names.has(commit.name))
    .filter((commit) => {
      const key = `${commit.date.getTime()} ${commit.subject}`;
      if (seen.has(commit.hash) || seen.has(key)) return false;
      seen.add(commit.hash);
      seen.add(key);
      return true;
    })
    .sort((a, b) => a.date - b.date);
}

// solidtime entries of the month, each told apart as ranch's or somebody else's project.
// A ranch entry names its task in the description, `RANCH-12 · title`; once the
// organization has a project and tasks for ranch, their names say the same.
async function readEntries(memberId) {
  const [projects, tasks, raw] = await Promise.all([
    time(`${time.organization}/projects`, { allowMissing: true }),
    time(`${time.organization}/tasks`, { allowMissing: true }),
    time.entries(memberId, start, end),
  ]);
  const projectName = new Map((projects?.data ?? []).map((item) => [item.id, item.name]));
  const taskName = new Map((tasks?.data ?? []).map((item) => [item.id, item.name]));

  const ranch = [];
  const other = new Map();
  for (const entry of raw) {
    const from = new Date(entry.start);
    if (!inMonth(from)) continue;
    const running = !entry.end;
    const to = running ? now : new Date(entry.end);
    const seconds = Math.max(0, Math.round((to - from) / 1000));
    const project = projectName.get(entry.project_id) ?? null;
    const label = [taskName.get(entry.task_id), entry.description].filter(Boolean).join(' ');
    const key = label.match(keyPattern())?.[0] ?? null;
    if (key || /ranch/i.test(project ?? '')) {
      ranch.push({ from, to, seconds, running, key: key ?? NO_TASK, description: entry.description ?? '', project });
    } else {
      const group = project ?? 'no project';
      const sum = other.get(group) ?? { entries: 0, seconds: 0 };
      other.set(group, { entries: sum.entries + 1, seconds: sum.seconds + seconds });
    }
  }
  ranch.sort((a, b) => a.from - b.from);
  return { ranch, other };
}

async function readTasks(userId) {
  const base = plane.project;
  const [all, states, members] = await Promise.all([
    plane.list(`${base}/issues/`),
    plane.list(`${base}/states/`),
    plane.list(`${base}/members/`),
  ]);
  const stateName = new Map(states.map((state) => [state.id, state.name]));
  const memberName = new Map(members.map((member) => [member.id, member.display_name]));
  const keyOf = (issue) => `${TASK_PREFIX}-${issue.sequence_id}`;
  const keyById = new Map(all.map((issue) => [issue.id, keyOf(issue)]));

  const tasks = new Map();
  for (const issue of all) {
    const created = new Date(issue.created_at);
    const touched = new Date(issue.updated_at) >= start && created < end;
    const events = [];
    if (touched) {
      const [activities, comments] = await Promise.all([
        plane.list(`${base}/issues/${issue.id}/activities/`),
        plane.list(`${base}/issues/${issue.id}/comments/`),
      ]);
      for (const activity of activities) {
        const date = new Date(activity.created_at);
        if (activity.actor !== userId || !inMonth(date)) continue;
        if (activity.verb === 'created' && !activity.field) events.push({ date, kind: 'created', text: 'created' });
        if (activity.field === 'state') {
          events.push({ date, kind: 'status', text: `${activity.old_value} → ${activity.new_value}` });
        }
      }
      for (const comment of comments) {
        const date = new Date(comment.created_at);
        if ((comment.actor ?? comment.created_by) === userId && inMonth(date)) {
          events.push({ date, kind: 'comment', text: 'comment' });
        }
      }
    }
    tasks.set(keyOf(issue), {
      key: keyOf(issue),
      summary: issue.name,
      status: stateName.get(issue.state) ?? null,
      assignee: (issue.assignees ?? []).map((id) => memberName.get(id) ?? 'someone').join(', ') || null,
      mine: (issue.assignees ?? []).includes(userId),
      parent: issue.parent ? (keyById.get(issue.parent) ?? null) : null,
      touched,
      events: events.sort((a, b) => a.date - b.date),
    });
  }
  return tasks;
}

const identity = await resolveIdentity();

const repos = reposToScan();
const commits = ownCommits(repos.flatMap(readCommits), identity.email);
for (const commit of commits) commit.keys = [...new Set(commit.subject.match(keyPattern()) ?? [])];

const { ranch: entries, other: otherEntries } = await readEntries(identity.memberId);
const planeTasks = await readTasks(identity.planeUserId);

const namedKeys = new Set([...commits.flatMap((commit) => commit.keys), ...entries.map((entry) => entry.key)]);
namedKeys.delete(NO_TASK);
const missing = [...namedKeys].filter((key) => !isLegacy(key) && !planeTasks.has(key));
const issues = [...planeTasks.values()]
  .filter((task) => namedKeys.has(task.key) || task.events.length > 0 || (task.mine && task.touched))
  .sort((a, b) => Number(a.key.split('-')[1]) - Number(b.key.split('-')[1]));

// One bucket per local day, holding what happened on each task that day.
const days = new Map();

// An evening that runs past midnight is still that evening's working day, so anything
// before 05:00 is filed under the date before, unless that date belongs to another month.
function workday(date) {
  const evening = new Date(date.getFullYear(), date.getMonth(), date.getDate() - 1);
  if (date.getHours() >= NIGHT_ENDS_AT || evening < start) return { day: localDate(date), time: localTime(date) };
  return { day: localDate(evening), time: `${localTime(date)}+1d` };
}

function place(date, key) {
  const { day, time: at } = workday(date);
  if (!days.has(day)) days.set(day, { tickets: new Map(), spans: [] });
  const tickets = days.get(day).tickets;
  if (!tickets.has(key)) tickets.set(key, { seconds: 0, running: false, time: [], plane: [], git: [] });
  return { activity: tickets.get(key), at, day };
}

// An entry belongs to the working day it started on, whole, even when it ends after midnight.
for (const entry of entries) {
  const { activity, at, day } = place(entry.from, entry.key);
  const until = entry.running ? 'now, still running' : localTime(entry.to);
  activity.seconds += entry.seconds;
  activity.running ||= entry.running;
  activity.time.push(`${at}–${until} ${clock(entry.seconds)}`);
  days.get(day).spans.push([entry.from.getTime(), entry.to.getTime()]);
}
for (const issue of issues) {
  for (const event of issue.events) {
    const { activity, at } = place(event.date, issue.key);
    activity.plane.push(`${at} ${event.text}`);
  }
}
for (const commit of commits) {
  for (const key of commit.keys.length ? commit.keys : [NO_TASK]) {
    const { activity, at } = place(commit.date, key);
    activity.git.push(`${at} ${commit.repo}: ${commit.subject}`);
  }
}

// Two entries running at once (two agents, or a timer left on) add up to more than the
// clock shows. Both numbers are reported; which one counts is the person's call.
function wallClock(spans) {
  let seconds = 0;
  let reach = -Infinity;
  for (const [from, to] of [...spans].sort((a, b) => a[0] - b[0])) {
    if (to <= reach) continue;
    seconds += (to - Math.max(from, reach)) / 1000;
    reach = to;
  }
  return Math.round(seconds);
}

const weekdaysWithoutActivity = [];
const daysNotYetWorked = [];
for (let date = new Date(start); date < end; date.setDate(date.getDate() + 1)) {
  const weekend = date.getDay() === 0 || date.getDay() === 6;
  const day = localDate(date);
  if (days.has(day) || weekend) continue;
  if (day > localDate(now)) daysNotYetWorked.push(day);
  else weekdaysWithoutActivity.push(day);
}

const byKey = new Map(issues.map((issue) => [issue.key, issue]));
const reportDays = [...days.keys()].sort().map((day) => {
  const { tickets, spans } = days.get(day);
  const list = [...tickets].map(([key, activity]) => ({
    key,
    seconds: activity.seconds,
    hours: activity.seconds > 0 ? toHours(activity.seconds) : 0,
    running: activity.running,
    time: activity.time,
    plane: activity.plane,
    git: activity.git,
  }));
  return {
    date: day,
    day: DAY_NAMES[new Date(`${day}T12:00:00`).getDay()],
    trackedSeconds: list.reduce((sum, ticket) => sum + ticket.seconds, 0),
    wallClockSeconds: wallClock(spans),
    tickets: list,
  };
});

const trackedTotal = reportDays.reduce((sum, day) => sum + day.trackedSeconds, 0);
const untrackedDays = reportDays.filter((day) => day.tickets.some((ticket) => ticket.seconds === 0));
const overlapDays = reportDays.filter((day) => day.trackedSeconds - day.wallClockSeconds >= 60);
const running = entries.filter((entry) => entry.running);
const unnamed = entries.filter((entry) => entry.key === NO_TASK);

const report = {
  month,
  generatedAt: now.toISOString(),
  identity: {
    gitEmail: identity.gitEmail,
    email: identity.email,
    person: identity.name,
    warning: identity.warning,
  },
  taskBase: taskUrl(`${TASK_PREFIX}-0`).replace(/[^/]+\/$/, ''),
  trackedSince: TRACKED_SINCE,
  repos: repos.map((repo) => basename(repo)),
  issues: issues.map(({ touched, ...issue }) => issue),
  missingIssues: missing,
  entries: entries.map((entry) => ({
    key: entry.key,
    start: entry.from.toISOString(),
    end: entry.running ? null : entry.to.toISOString(),
    seconds: entry.seconds,
    description: entry.description,
    project: entry.project,
  })),
  otherEntries: [...otherEntries].map(([group, sum]) => ({ group, ...sum })),
  trackedSeconds: trackedTotal,
  days: reportDays,
  weekdaysWithoutActivity,
  daysNotYetWorked,
};

const out = typeof args.out === 'string' ? resolve(args.out) : join(tmpdir(), `timesheet-${month}.json`);
writeFileSync(out, JSON.stringify(report, null, 1), 'utf8');

const list = (values) => (values.length ? values.join(', ') : 'none');
const sumClock = (items) => clock(items.reduce((sum, item) => sum + item.seconds, 0));
const header = [
  identity.warning
    ? `WARNING identity: ${identity.warning}`
    : `identity: git user.email ${identity.gitEmail} -> solidtime and Plane "${identity.name}" (verified)`,
  '',
  `month ${month} · repos ${report.repos.join(', ')} · ${issues.length} tasks · ${commits.length} commits · ` +
    `${entries.length} time entries · tracked ${clock(trackedTotal)}`,
  `today ${localDate(now)} ${localTime(now)}`,
];
if (localDate(start) < TRACKED_SINCE) {
  header.push(
    TRACKED_SINCE < localDate(end)
      ? `solidtime holds hours from ${TRACKED_SINCE}: the days of this month before it have none here`
      : `solidtime holds hours from ${TRACKED_SINCE}: this month has none here, it was reported from Jira`,
  );
}
header.push(
  `entries still running, counted up to now: ${list(running.map((entry) => `${entry.key} since ${workday(entry.from).time}`))}`,
  `ranch entries that name no task: ${unnamed.length ? `${unnamed.length}, ${sumClock(unnamed)}` : 'none'}`,
  `other entries of the month, not in this table: ${list([...otherEntries].map(([group, sum]) => `${group} ${sum.entries} × ${clock(sum.seconds)}`))}`,
  `tasks named in commits or entries but absent in Plane: ${list(missing)}`,
  `days with work that has no time tracked: ${list(untrackedDays.map((day) => day.date))}`,
  `days where entries overlap: ${list(overlapDays.map((day) => `${day.date} (tracked ${clock(day.trackedSeconds)} in ${clock(day.wallClockSeconds)})`))}`,
  `weekdays without any activity: ${list(weekdaysWithoutActivity)}`,
  `weekdays still ahead, leave them out: ${list(daysNotYetWorked)}`,
);

const digest = [...header];
for (const day of report.days) {
  digest.push('', `${day.date} ${day.day} · tracked ${clock(day.trackedSeconds)}`);
  for (const ticket of day.tickets) {
    const issue = byKey.get(ticket.key);
    const unknown = isLegacy(ticket.key) ? 'Jira id, not looked up' : ticket.key === NO_TASK ? '' : 'absent in Plane';
    const notes = issue
      ? [
          `[${issue.status}]`,
          issue.parent ? `subtask of ${issue.parent}` : '',
          issue.mine ? '' : `assignee: ${issue.assignee ?? 'nobody'}`,
        ]
      : [unknown];
    const tracked = ticket.seconds
      ? `tracked ${clock(ticket.seconds)} -> ${ticket.hours}${ticket.running ? ' (running)' : ''}`
      : 'no time tracked';
    digest.push(`  ${[ticket.key, issue?.summary.slice(0, 100), ...notes, tracked].filter(Boolean).join(' · ')}`);
    if (ticket.time.length) digest.push(`    time  ${ticket.time.join('; ')}`);
    if (ticket.plane.length) digest.push(`    plane ${ticket.plane.join('; ')}`);
    for (const line of ticket.git) digest.push(`    git   ${line}`);
  }
}

// The day-by-day part runs to hundreds of lines, more than a tool result keeps,
// so it goes to a file and only the header is printed.
const digestFile = out.replace(/\.json$/i, '') + '.txt';
writeFileSync(digestFile, digest.join('\n') + '\n', 'utf8');

console.log(header.join('\n'));
console.log(`\ndigest ${digestFile}`);
console.log(`data   ${out}`);
