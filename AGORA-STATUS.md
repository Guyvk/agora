# Agora: where we are

This is the handover note. Whoever works on Agora, a person or Claude, reads it first and updates it before stopping. Keep it short and plain. Replace old facts instead of adding to a log.

**Last updated:** 23 December 2026 (#112 live on b0449d775f). "23 December" and the two "9 November" sections are current; older sections below are partly out of date.

## 23 December 2026: login check, agenda and notes, action points, Circles page, backup copy

- **Live on b0449d775f** (deploy unit `agora-update-1223a`, 10:44 UTC, Guy's "go"). Pull request #112 replaced #107 to #111. Migration `20261222170000_add_agora_meeting_agenda_notes` ran. Board cards #83, #87, #88, #91 and #106 are Live. Before it, the server ran 749013ed6a (#96 chat threads, #105 room invites, live since 9 November).
- **Checked after the deploy:** services up, no errors in the logs, logged-out pages go to `/login`, logged-out GraphQL returns nothing. NOT yet tried on the live site by a person who is logged in: the Circles page, a real meeting with agenda and notes, a guest link, the action points after a meeting.
- **Off-server backup:** installed but OFF until `/etc/agora/offsite-backup.conf` is filled in (Guy sets the password himself). Then run `offsite-backup.sh check` and try one real upload, list and fetch.
- **Open for Guy:** should the privacy page name the meeting notes and the kDrive copy?

## 9 November 2026: build board

- **Board:** GitHub Project "Agora build", https://github.com/users/Guyvk/projects/1, linked to Guyvk/agora. Columns (Status field) To do, Doing, In review, Live; fields Owner (Guy, Nana, David, Claude builders) and Circle (Tech Support, Governance, Communication, 7BP). Issues switched on for Guyvk/agora (Guy, 9 November). Cards #79 to #92 = the open rows of the early access plan, in plain words, nothing private. Help desk requests never go on the board by themselves (Guy): Guy or Nana writes a short card without names.
- **Moves:** GitHub's built-in "Item closed" and "Pull request merged" automations stay OFF, because a merge closes the issue before the server is updated. After every deploy run `node agora/board-sync.mjs --apply <deployed commit>` on the Mac (dry run without `--apply`): linked pull request -> In review, merge inside the deployed commit -> Live plus a comment on the issue. Script and the board rules for AIs (`AGENTS.md`, `docs/CODING-WITH-AI.md`) are in PR #93.
- **Build page in Agora:** plan doc https://claude.ai/artifact/TnhCzmuKBFrFcAGh4Cqhaf, card #79. Guy decided: Tech Support circle only, its members can move cards, a classic token with only the `project` scope (Guy puts it in the server .env as `AGORA_GITHUB_BOARD_TOKEN`). Not built yet.

## 9 November 2026: tasks, and the evening deploy

- **Live on 268d66ccaf** (deploy unit `agora-update-1109batch`, 22:29 UTC, Guy's "deploy"). It shipped #97, #101, #100, #102 (chat rooms) and #99 (Build page; stays off until Guy sets its two `.env` settings). Earlier the same day: #74/#73/#75 (project tasks, 18:05 UTC, `agora-update-1109tasks2`; the first try failed on a bare `agora/...` import), and #76 (Files merged into Resources: `/files` redirects to Resources, the Files menu line is gone) with #98 (dragging a card on the project board now saves) on 973ff816ce (`agora-update-1109r`). #96 (chat threads) is merged after that and NOT live yet.
- **Tasks, what members see:** a Tasks part on every project post (Board and List, side panel with people, due date, status, project, comments, delete with Undo); projects open on their own full page (#101) and "Leave Project" is in the post's ... menu; every circle has a Tasks menu line and page (`/groups/<circle>/tasks`, `?task=<id>` opens one); `/my-tasks` (Overdue, This week, Later, No date, Done in the last 14 days); "Your tasks here" on a circle's welcome page; on minutes posts an "Action points" box; at the top of My tasks "From the minutes, for you"; on a meeting's page "Open tasks from last time".
- **Minutes to tasks (#100):** the minutes AI now returns `who` as a list, `due` as YYYY-MM-DD and an optional project id. Action points are stored as suggestions (tables `agora_task_suggestions`, `agora_task_suggestion_people`, migration `20261110120000_add_agora_task_suggestions`), names matched to members who were in the meeting (guests never). A suggestion becomes a task only when the person named, the host or a steward says yes (Guy: hosts and stewards may add for others). Circle of a meeting posted in several circles: the 7BP main circle if it is one of them, else the first circle the post was made in. Emails (Agora mailer, respect email-off): "the minutes suggest a task for you" and "you are on a task" (for every task assignment, one per person on "Add all").
- **Code:** server `lib/agora/{tasks,taskSuggestions,minutesActions,taskNotify,tasksFromMinutes}.js`, `AgoraTasksController.js`, API `/noo/agora/tasks/api`; web `apps/web/src/agora/tasks/`; Hylo files touched are in AGORA-CHANGES.md. In Hylo files import Agora code as `@/agora/...` (Jest resolves a bare `agora/...`, Vite does not).
- **Rules:** any circle member sees, adds, moves and comments; the people on a task, its maker and stewards (Administration or Manage Content, or an Agora admin) change or delete it; people can only be put on a task if they are members of that circle.
- **Still to do:** the backfill `apps/backend/scripts/agora-tasks-from-minutes.js` reads action points from the older minutes posts; run it on the server WITHOUT `--apply` first and show Guy the list; `--apply` only on his OK (it emails nobody). Translations of the tasks texts (de, es, fr, hi, pt) need a check by someone who speaks them. Not yet tried by a person in a browser. No bell notification for tasks (email only). Plan doc: https://claude.ai/artifact/GcSDBgth2kqAXtkbofKkro. Board card #80 is Live.
- **Nana** said in the Tech Support meeting that she would work on task management too; Guy was going to share the plan with her.

## 8 November 2026

- Clean-up PR (branch `agora-cleanup-1108`, not merged or deployed): the 3 logged-out reading tests in `api/graphql/index.test.js` (4 before, two profile tests joined) now check that logged-out `groups`, `group`, `post`, `posts` and `person` return nothing; the email-change code mail has its own text (`agora_email_change_code`) in the Agora mailer, English only like all Agora mail texts; `test/setup/index.js` is back on Hylo's 50000 timeout and `index.js.bak` is gone; the space and group URL previews show the real host of the site instead of hylo.com. The Terms and Privacy links on the login, sign-up, footer and menus already point to Agora's own /terms and /privacy pages (nothing pointed to Hylo), so they were left alone.

## 8 November 2026

Calendar feed fixed: `.ics` addresses reached no controller (Sails `skipAssets`), so Apple Calendar said "A calendar wasn't found"; route fixed, plus the library file download route, with a router test. The calendar link now lives behind an "Add to my calendar" button in the calendar header (popup, with an Open in Apple Calendar button). PR `agora-calendar-button`, awaits merge and deploy.

## 3-4 November 2026

- **Live on aad374c0d3** (deployed 3 Nov 22:37 UTC, unit agora-update-1103c). No open pull requests.
- Merged and live on 3 November (Guy: "merge all of them"): #35 safer update.sh + auto-update.sh (the timer is NOT installed; Claude advised to leave it off for now), #34 roles from the Accounts tab, #32 Meetings and Events + calendar + private feed (the 5 existing events became Meetings; "for all of 7BP" items readable by every logged-in member), #28 Ask (hidden: `AGORA_ASK_ENABLED` unset; Guy said yes to anonymous private themes for when it is switched on), #29 circle library (the Resources tab of a circle is now the library; kDrive Files unchanged; recordings are turned into text, max 240 min each). Server got pgvector, poppler-utils, unzip, ffmpeg.
- #66: "invite everyone" calendar mail skips people who unsubscribed from all email or switched email off in every circle.
- David (user 6) is in `AGORA_ADMINS=1,6` (backup `.env.bak-before-david-admin-20261103`); `agora-admins-everywhere.js --apply` made him Administrator of Governance, Tech Support (joined) and 7BP.
- #67: upstream Hylo dev up to d1ec91655a merged in (257 commits: session hardening, email change verified first, custom roles fix, emoji button, profile hover card, pinned spaces, native date pickers). Hylo deleted apps/mobile. 4 Hylo migrations ran. Checked live: logged-out `groups`/`posts` return nothing; the logged-out mutations are the same 7 as before.
- Deploy tip: when update.sh itself changes, fast-forward `/srv/agora` first (`sudo -u agora git -C /srv/agora merge --ff-only origin/agora`), then run `update.sh --force`, so the script is not replaced while it runs.
- Never create a branch named `dev` on Guyvk/agora: Hylo's CI workflows would start running.
- Tests known to fail on agora (not real breakage): help.test.js "Coming soon: A guest link"; agora.test.js verification link (Node 24 writes `<` as `%3C`); claims.test.js "gives a claimed profile no new link" in the full file (two tests share an email); 4 logged-out reading tests in api/graphql/index.test.js (the lockdown removes that on purpose).
- Small follow-ups: the email-change code mail reuses the sign-up text; rewrite the 4 logged-out tests for the lockdown; `test/setup/index.js` has a committed timeout of 300000 and a tracked `index.js.bak`; optional `scripts/report-session-counts.js --purge` (dry run first).

## 25 October 2026

- **Live on 732c2e5572** (deployed 18:15 server time, unit agora-update-1025a): #39 admins everywhere, #49 join links + Join button at the top + nothing readable logged out, #50 "This week in 7BP", #51 7BP Home look. (#48 7BP Home and #30 were already live on 3502ba3393 from 24 October.)
- Reviews: #39 Fable: one fix, `lib/agora/mainGroup.js` `firstActiveAgoraAdmin` still matched email entries; now ids only via `agoraAdminList()` (in the merge commit c28df2439e). #49 Fable re-check of the post-review fixes: safe. #51 Sonnet check: safe; its locale files conflicted with #50 and were merged keeping both key sets.
- Server: `AGORA_ADMINS=1`, `AGORA_HELPDESK_ADMINS=1` (ids, so #39's ids-only rule changed nothing). `scripts/agora-admins-everywhere.js --apply` ran: Guy joined Test group (4) as Administrator; a second dry run finds nothing. The hourly cron keeps it so.
- Checked live: /login 200; a logged-out `groups` query returns an empty list.
- Side effect of #49 to know: `/noo/uploads` needs a login, so pictures inside notification emails no longer load.
- Nits left (no fix needed): #39 `--remove` cannot take back a role given to an admin who was already a plain member; #49 a failed join on Apple/Google login is retried at every later login; #51 the 7BP look can be missing up to 60 s after login (cache race).
- Plan for 23 to 27 October: Sunday done. Next: Monday #32 (Meetings and Events, calendar), the invite-by-email check. Guy still open: try the meeting room, why the 21 October comms meeting (post 12) did not start in Agora, ask Christiaan for agora@7bp.org, the switched-off routines, the Build Plan questions.
- Old worktrees under ~/agora/.claude/worktrees can be cleaned up; ~/agora itself is on branch kdrive-test with someone's uncommitted AGORA-STATUS.md edits (leave them).

## Evening of 23 October 2026

- **Live on 0181ce8e5** (deployed 18:26 UTC): #38 meeting room fixes, #40 Files menu line and Google Doc links, #42 guide's Files part, #44 Files page inside the app with move, select several and sort, #46 David's quick fixes (sign-up password X, "Video meeting in Agora (with minutes)", room opens in the same tab and sends members back to the post 4 s after the end). #41 status note merged, #15 closed. #43: the uptime check no longer uses Issues and emails only when Agora is down.
- AGORA_GUEST_LINK_KEY is deliberately not set: the key derived from COOKIE_SECRET is used, and setting one later would break guest links already shared.
- Rule from Guy: every menu item and page opens inside the Agora app, never a separate page or new tab (also in AGORA-CLOUD.md).
- Merges need Guy's explicit "merge N" per PR. Warn him before each deploy (about 15 s restart).
- The 5-day plan (23 to 27 October, per-day to-do lists, credit rules, David's onboarding notes from help desk request 3) is a Claude doc: https://claude.ai/artifact/2vtNgBHgkuyiuxCWNDNbLx. Goal: the Governance meeting on Tuesday 27 October at 17:00 runs in Agora.
- Next (Saturday): finish #39 (branch agora-admins-everywhere, WIP 632020ac0c; tests, description, Fable re-check), then merge and run the admins script. Guy: try one real move in Files (only tested against a pretend kDrive) and the meeting room; say why the 21 October comms meeting (post 12) did not run in Agora.
- Mac tests: a hang at start-up is often a wrong DATABASE_URL database name in a worktree's apps/backend/.env, or the 50 s limit in test/setup/index.js; raise it to 400000 locally, never commit that. One test process at a time.

## Latest (23 October 2026)

**Online:** https://agora.guyvankoolwijk.nl on the Infomaniak Public Cloud server 83.228.228.200 (log in as `ubuntu` with Guy's Mac key). The server runs `agora` at 0c8dba7c2, which has:
- #31 meeting room: chat next to the call, Agora's own end screen, meetings end by themselves (10 min empty).
- #36 minutes post shows only the summary and who was there (transcript and chat only if no summary could be written).
- #37 circle files in Infomaniak kDrive. Guy's key is set; `AGORA_KDRIVE_DRIVE_ID=4471619`, `AGORA_KDRIVE_ROOT_FOLDER_ID=7` (his private "Agora" folder). The Files page is at `/noo/agora/files/<circle>` (no menu item yet; #40 adds it).
- Claude key: a workspace-scoped key (workspace "Agora" in platform.claude.com), checked working on 21 October.
- Email via Infomaniak: agora@agora.guyvankoolwijk.nl (domain records in Hestia, SPF and DKIM verified).
- Guy (user 1) is Administrator in all three circles and the only entry in `AGORA_ADMINS`.

**How to put a change live:** merge on GitHub, then `ssh ubuntu@83.228.228.200 'sudo systemd-run --unit agora-update-<name> --collect /srv/agora/agora/vps/update.sh'`, wait with `systemctl is-active agora-update-<name>` (not pgrep, it matches itself), check the log for "Done: Agora now runs ...", that agora-api, agora-worker and agora-web are active, and that /login answers 200. update.sh backs up the database, builds, migrates and restarts.

**Open pull requests and what each waits on** (Guy already said: merge and put live once the Fable review passes):
- #38 meeting fixes (head 09376f07e4): never end a meeting while people are in it (8 h cap), transcript and chat fenced off from the minutes instructions, no chat on phones, every member can see and copy the guest link (secret derived with a per-link salt). Fable re-check: safe to merge. Waits on: reading the four test logs in /tmp/review38b-*.log (expected 41/30/5/14 passing), then merge; set `AGORA_GUEST_LINK_KEY` on the server (`openssl rand -hex 32` in /srv/agora/apps/backend/.env, then restart) and deploy.
- #39 Agora admins are Administrator everywhere (head 632020ac0c, work in progress): admins always rejoin every circle and space; `AGORA_ADMINS` takes user numbers only (email entries were a privilege-escalation hole: users can change their own email without re-verification); per-group error isolation; `--remove <id>` offboarding. Waits on: running adminDashboard, help, stewardRoles and Group tests, README + AGORA-CHANGES + PR body (state note ~/agora-fix39-STATE.md), then a Fable re-check, then merge.
- #40 Files item in every circle menu + "Add a Google Doc" links on the kDrive Files page (head a1113965e5). Fable: safe to merge after one fix: links and files sort in random order (`byFolderThenName` in lib/agora/kdriveCircles.js:261-264). Later: deleting a folder leaves its links hidden. Small text conflicts with #38 (schema.sql) and #39 (AGORA-CHANGES.md).
- #32 Meetings vs Events + one calendar with a private feed + items for all of 7BP: seven review fixes in, partly tested; needs `agora` merged in, tests, and a Fable re-review. Guy approved merging after that review. Open question for Guy: should the "invite everyone" email go to people who switched email off?
- #15, #33 and others from the other chat: see `gh pr list -R Guyvk/agora`.

**Decided by Guy:** builders run on Sonnet, reviewers on Fable. Admins see everything except other people's direct messages and the chat of meetings they did not join. Google Doc links only in the kDrive Files version; 1000 links per circle is fine.

**Waiting on Guy:** why the comms meeting of 21 October (post 12) did not happen in Agora (no meeting was started). Whether to make admins' email-change hole fixed in Hylo too (follow-up).

**Mac:** Guy's main folder ~/agora is on branch `kdrive-test` (same as the old agora-kdrive branch) with uncommitted edits to AGORA-STATUS.md from another chat; switch back with `git checkout agora && git pull --ff-only fork agora` once those edits are saved. The Mac is short on memory: run one test process at a time, backend tests one file at a time with `--timeout 120000` and `BABEL_CACHE_PATH=/tmp/<own>.json`.

## What Agora is

Agora is the online home of 7 Billion Presidents (7BP): about forty volunteers, organised in circles. It is our own copy of Hylo, with our own additions. Guy builds it with Claude. It will live at agora.7billionpresidents.org. Nothing is online yet.

## Where things are written down

| What | Where |
| --- | --- |
| The plan, the decisions, every idea and the open questions for the founder | The doc "Agora Build Plan": https://claude.ai/code/artifact/e7ccd166-f04e-42bb-bc8d-6a90c6e9a1ad. A text copy is `build-plan.md` in the main folder. The doc is the master |
| What is done, what is half done, what comes next | This file |
| What Agora adds to Hylo and how to run it | `README-AGORA.md` |
| Every Hylo file we changed | `AGORA-CHANGES.md` |
| Ideas seen in Iberozoa's app (iberozoa.app), ranked for Agora, 12 October | `ideas-from-iberozoa.md` |

## Done

Built on 11 October 2026 in Claude's cloud workspace, on top of Hylo `dev` at commit `58f7666`:

- Agora starts from an empty database with a made-up 7BP: six circles, six people, sample playbook proposals, two events.
- Meeting room that writes its own minutes, at `/noo/meeting/<event id>/room`.
- Our own email sender (eight texts; prints emails in the Terminal unless Brevo is set).
- The name Agora in the browser title and the English texts. Other languages still say Hylo.
- No tracking, no Hylo landing site.
- Setup and start scripts, README, change list, seven small tests.

On this Mac (2017 Intel MacBook, macOS 13), confirmed on 12 October:

- Agora runs at http://localhost:3000 from the main folder, started with `./agora/start.sh`, and Guy has used it in his browser.
- 17 October: the main folder was moved to GitHub's `agora` branch (#1 to #7 merged), the Drive table was added to the `agora` database, and Agora was restarted. The main folder is back on branch `agora`, equal to GitHub after #8. The old local commit (Iberozoa ideas and an older note) is kept in branch `agora-mac-backup-2026-10-17`; `ideas-from-iberozoa.md` stays on disk, hidden from git by `.git/info/exclude`. A backup of the demo database from before is `agora-before-update.dump` in the Claude job folder. The working copies under `.claude/worktrees` are all merged and can be removed. The code is on GitHub as `Guyvk/agora` (public, main branch `agora`). `ideas-from-iberozoa.md` stays on the Mac only: it describes a members-only app.
- Tools, all without Homebrew, which builds everything from source on macOS 13: Postgres.app with PostgreSQL 17 and PostGIS in Applications, Node 24 in `~/.local/share/agora-node24`, Redis built from source in `~/.local/share/agora-redis`. Databases: `agora` with the demo data, and `agora_test`, which the tests empty every time.
- Committed on `agora-mac-setup`, each one tested:
  - `50c985f` The setup script uses Postgres.app, Node from nodejs.org and Redis from source. It ran twice from scratch. The build of an old picture tool (sharp 0.32.6) is skipped in `package.json`.
  - `c59cf80` An event without a video call link gets its Agora meeting room as its link.
  - `74530a1` A Files page per circle that lists its Google Drive folder, read only. Tested with a pretend Drive only: there is no Google robot account yet.
  - `9895ec9` The Commons (Hylo's public area) is hidden. One switch in `apps/web/src/agora/config.js` brings it back.
  - `88da613` Without speech to text, the meeting room records nothing and says so, instead of promising minutes.
  - `e6f7373` The background worker, which writes the minutes, no longer stops itself on this Mac.
  - `a452bb9` `./agora/start.sh` opens Agora fast: a ready-built web app and no restarts. A page loads in under a second instead of about 30. `./agora/start.sh dev` is for changing code.
  - `0015cdc` `build-plan.md` and `CLAUDE.local.md` are kept out of git.
  - `44bd452` A shared Contacts page (a small CRM), with a button in the left bar. Chosen with Guy on 12 October: one list for everyone, partners, press, funders and interested people, notes, follow-ups, a change log, every Agora member can edit. Only five made-up demo contacts are in it. Real contacts wait for a privacy review (see README, "Contacts"). In the main folder and running.
  - `4e12d75` Tests keep their background jobs in their own queue (`q-test`). Before this, test runs leaked jobs into the running Agora, which added about 150 extra activities and notifications and a few event invitations to the demo data on 12 October.
  - `bf4f8fd` The Delete tab of a circle's settings says when deleting failed, instead of doing nothing.
  - `37ffc40` The Contacts page is part of the app at `/contacts`, like Messages: the left bar stays, it looks like the rest of Agora, nothing reloads, and each contact has its own address. The loading screen shows the 7BP mark and the word Agora.
- Cleaned on 12 October: the 153 activities, 152 notifications and 6 event invitations that leaked test jobs added to the demo data, and the unread counters they raised. Guy's own chat message stayed. A backup from before is in the Claude job folder (`agora-before-cleanup.dump`).
- Guy tried to delete the Network circle and it stayed. Demo Steward is allowed to, and Hylo's delete works (tried and rolled back). Most likely the confirmation box was closed without clicking OK. Network is still there.
- Guy held a test meeting. No minutes came, because speech to text is not connected: there are no keys in `apps/backend/.env` yet.
- Unfinished: the keys for speech to text, Claude and Google Drive are missing.

## Cloud sessions

Done in the first cloud session (13 to 14 October), all merged on 13 October:

- #1 `agora-cloud-setup`: `./agora/setup-cloud.sh` works on the cloud machine (5 minutes the first time, 30 seconds again). Test results are in the comment on #1: backend 7 failing, web 6 failing, none caused by us (a blocked Vimeo download, missing upload settings, tests that expect a Mixpanel token, old snapshots). They are listed in `AGORA-CLOUD.md`.
- #2 `cloud/cookie-and-login`: the cookie notice and login page no longer show Hylo's services or logo. Waits for Guy: Terms and Privacy links still point to hylo.com, and the translations need a native check.
- #3 `cloud/hide-commons-mentions`: no more words about The Commons while it is off. Waits for Guy: should "public posts" stay?

Merged on 17 October, made in a Mac chat:

- #5 Email texts for events, posts, mentions and digests, and sending through any mail server (SMTP).
- #6 Circle members add files to Google Drive (off unless `AGORA_DRIVE_UPLOADS=on`). An administrator links each circle's folder with `scripts/agora-drive-link.js`.
- #7 Agora on its own server at Infomaniak (VPS Lite M, Switzerland) instead of Heroku: `agora/vps/`. Not yet run on a real server.

Merged on 18 October: #10 `agora-event-invites`, from Guy's test on 17 October. People invited to an event were not told, member search failed on the Mac, and the demo people had email switched off. Waits for Guy: switch on email for the existing demo people (one line, given in the chat of 17 October), restart Agora from the branch, redo the event test, then merge.

Merged on 17 October: #8 `agora-fix-web-build`. After #2 and #3 the web app no longer built (imports written `agora/...` instead of `@/agora/...`), so `./agora/start.sh` failed. Fixed and tested on the Mac: build works, web tests 999 passing and the same 6 known failures, Agora backend tests 86 passing, the login page opens without errors.

In the cloud, nothing was started in a browser in the cloud and ESLint does not start in this repo (its config does not fit ESLint 9).

## Not tested yet

Real voices and real microphones. The kMeet call inside the room with real muting. A summary written by Claude itself. Infomaniak's speech to text: its price per minute, and whether it accepts the sound format the room sends. The Files pages against a real Google Drive. Sending email through Brevo. Phones.

## Next, in this order

**Cloud agents and Signal (Guy's answers, 13 October):** both are written up in the Build Plan doc, sections "Cloud agents" and "Signal". (a) First cloud job: not yet, so no cloud agent is set up. (b) Public draft pull requests on `Guyvk/agora`: yes; the Claude GitHub app still needs access to that repo only. (c) Signal: to figure out with 7BP. Signal's terms forbid "auto-messaging", so the plan suggests option A, a steward pastes an update Agora prepares, and lists B (a bot with its own number), C (not suggested) and D (no connection). Guy then asked for cloud sessions that keep working while the laptop is off, but no nightly timer yet. `AGORA-CLOUD.md` holds the rules for them and `agora/setup-cloud.sh` sets Agora up on a cloud machine. Each cloud session opens draft pull requests on `Guyvk/agora`; Guy merges.

**Jobs a cloud session can do without keys or Guy**, in this order:

1. (Done, #1.) Cloud setup and tests.
2. (Done, #2 and #3.) Cookie notice, login page, Commons mentions.
3. (Done, #5.) Email texts.
4. Translations of the Contacts texts. **Next cloud job.** Before opening a pull request that touches `apps/web`, run the web build (`cd apps/web && node scripts/build.js`): the tests alone missed the broken build.
5. The playbook page (step 9), on demo data.
6. The weekly update (step 8) with a fallback that works without a Claude key, and a "Copy for Signal" button (Signal option A in the Build Plan).
7. A welcome for new volunteers (part of step 12).

2. Before real contacts go into the Contacts page: an experienced developer reviews it, and 7BP agrees who answers when someone asks what is kept about them or asks to be removed.
4. Connect speech to text with Infomaniak (chosen on 12 October; Scaleway in France is the backup). Guy puts the address and key into `apps/backend/.env` himself, plus a Claude key for the summaries. Then one short test recording.
5. Try the meeting room with real voices: three or four people with headphones, ten minutes.
6. Put Agora online. **Under way since 17 October:** Guy ordered Infomaniak **Public Cloud** (billed monthly, no commitment, CHF 300 credit for 3 months; VPS Lite is only sold by the year). Order c-8313116 was still "processing" that night. When it is ready: Guy creates a project (his own password), Claude creates an Ubuntu 24.04 instance with 2 processors and 4 GB, key `~/.ssh/id_ed25519.pub`, ports 22, 80 and 443, points **agora.guyvankoolwijk.nl** (Hestia DNS) at it as a first address, and runs `agora/vps/setup-server.sh`. Later the address moves to agora.7billionpresidents.org, once we know who manages that domain (asked David on 17 October).
   Waiting for David (emailed 17 October from Guy's Gmail): a Shared Drive "7BP Agora" with a folder per circle, a way for Agora to reach it, the mailbox agora@ with an app password for sending email, and who manages the domain.
7. Connect Google Drive once Guy has the 7BP Google login. The steps are under "Google Drive" in the README. The Files pages are built.
8. The weekly update written by the assistant. A steward approves it during the first month.
9. A playbook page: every chapter with its owner and status.
10. The weekly update and new decisions also go to the Signal group.
11. The helper in the corner: a chat window at the bottom right that explains Agora, takes questions for the team, and helps people shape an addition they can build themselves.
12. Drafts of accountability reports per circle, a message house section for the communications circle, and a welcome for new volunteers.
13. Uploads stored with Infomaniak's Swiss Backup, with an upload button of our own instead of Filestack. Check first whether Swiss Backup can serve files by link.

Small jobs for in between:

- Offer the fix in `Websockets.js` back to Hylo. That is a public pull request, so ask Guy first.
- The Build Plan doc still says the setup script has not run on a Mac. Correct it: it has, and the demo opened.
- The Terms of Service and Privacy Policy links on the login pages still point to hylo.com. Agora needs its own texts.

## Ideas and where each one stands

| Idea | Status |
| --- | --- |
| Profiles that show who can do what | In Hylo already (profiles with skills) |
| Circles that keep their information open to everyone | In Hylo already (groups inside groups). The demo has six |
| Minutes after every meeting, without anyone switching it on | Built. Needs speech to text (step 3) and the trial with real voices (step 4) |
| AI that keeps track and sends a weekly update | Planned, step 7 |
| Progress on the governance playbook, visible to all | Chapters go in as proposals. The page is step 8 |
| Files in Google Drive, shown inside Agora | Built. Needs the Google robot account, step 6 |
| Everyone can see their tasks | Tasks on project pages live since 9 November; My tasks and minutes to tasks are next (see "9 November 2026") |
| A CRM for people outside Agora | Built: the Contacts page. Needs a privacy review before real contacts go in |
| Accountability reports | Planned, step 11 |
| Message house for the communications circle | Planned, step 11 |
| Onboarding for volunteers | Planned, step 11. Hylo has join questions and welcome emails |
| Updates in Signal | Planned, step 10. How it works and what it needs: "Signal" in the Build Plan. Signal forbids bots, so a steward posting what Agora prepares is suggested first. Waits for 7BP |
| Cloud agents that test and fix Agora at night | Written up in the Build Plan, "Cloud agents". Waits for Guy's three choices |
| People build additions on their own computer and offer them as proposals | Described in the README. Try-out copies per proposal are not set up |
| A few people share control | Three key holders for every outside account. In the plan, nothing in the code |
| Helper at the bottom right | Later, step 10 |

## Things we learned the hard way

- The server will not start without `STRIPE_SECRET_KEY`. A placeholder that starts with `sk_test_` is enough.
- `OIDC_KEYS` must be an RSA key in the old PKCS#1 format. `agora/make-env.mjs` makes the right kind.
- A new migration must also be added to `apps/backend/migrations/schema.sql`, because fresh installs load that file and mark all migrations as done.
- Hylo's own sample data fails on the current database. Use `scripts/agora-demo.js`.
- The web app's development server needs about 3 GB of memory and is slow: about 30 seconds for one page on this Mac. `./agora/start.sh` now uses a ready-built copy instead.
- On this Mac, Homebrew has no ready-made packages for macOS 13 and builds from source: 134 packages for PostGIS, and llvm plus Rust for Redis. Use Postgres.app, nodejs.org and Redis from source.
- The server's file watcher (nodemon) runs out of open files on this Mac and then stops the worker, so no minutes get written. `./agora/start.sh dev` sets `CHOKIDAR_USEPOLLING=1`; the normal start uses no watcher.
- Hylo's database tests empty the database they run on. Always run them with `DATABASE_URL` pointing at `agora_test`.
- Tests also put jobs on the Redis queue. They now use their own queue (`q-test`, set in `test/setup/core.js`); without it, the running Agora's worker runs them on the demo data.
- On a cloud machine, postgresql.org and repo.yarnpkg.com are blocked. The cloud script uses Ubuntu's PostgreSQL 16 and fetches Yarn from the npm registry, and `yarn install` needs `YARN_NETWORK_CONCURRENCY=4` because 16 downloads at once drop connections.
- Backend tests leave the `knex_migrations` list of `agora_test` empty, so the setup script only migrates a database whose list has rows.
- Each server program keeps up to 30 database connections open. `DB_POOL_MIN`/`DB_POOL_MAX` (#6) lower that.
- On this Mac, backend tests hang at the start with `DATABASE_URL=postgres://localhost/agora_test`. Use `postgres://guyvk@localhost:5432/agora_test` and run mocha directly: `node node_modules/mocha/bin/mocha -r test/setup/core -r @babel/register --exit --timeout 60000 test/unit/agora/` from `apps/backend`. The `agora_test` migration list is empty, so `yarn migrate` fails there; the tests rebuild it from `schema.sql`.
- Jest finds imports written `agora/...`, the web build does not. Always write `@/agora/...`.
- Playwright has no browser of its own on this Mac. Use the installed Chrome with `chromium.launch({ channel: 'chrome' })`. Hylo's `yarn screenshot` does not work here (it expects a database user `postgres`).
