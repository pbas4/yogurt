# Yogurt Local for Apple silicon

Open `~/Applications/Yogurt Local.app` after quitting Yogurt, including its menu bar item. Wait until your current meeting has ended. The two apps share the profile at `~/Library/Application Support/Yogurt` and only one can run at a time. If the official app starts at login, turn off its login item before enabling the one for Yogurt Local. The local bundle has its own identity and an ad hoc signature. macOS may ask for permissions again, including after rebuilds.

The first time you open Yogurt Local with an existing library, it saves a private snapshot at `~/Library/Application Support/Yogurt before Yogurt Local` before migrating. It copies the local database, journals, preferences and meetings **including recordings**. Downloadable models and caches are excluded. The snapshot is independent of later edits and deletions. Treat it as sensitive and remove it when you no longer need it. Keep a separate backup before later upgrades.

To roll back the initial migration, quit both apps. Keep a copy of the newer profile to preserve changes. Restore the backed-up database, journals, preferences and meetings together before launching the original app. Do not mix journals from different snapshots. You can also use Yogurt’s regular meeting export to move newer meetings. The meeting export keeps attendees and summaries and omits the private directory, templates and template selections.

## Window and Dock

Yogurt Local defaults to **Menu bar and Dock**. While its window is active you can use the normal Mac application menus. Change **Settings → General → Show Yogurt in** to customize the icons for this build. The original Yogurt app keeps its own choice.

The window keeps its size and position when they fit on a connected screen. If a display goes away, the window fits inside the remaining work area, centering on the primary display when its old position is entirely off-screen. A hidden or minimized window stays that way until you reopen it. Use **Window → Move to Main Display** (⌥⌘0) to bring it back to the primary screen.

## Meeting tools

- **Settings → People** automatically saves new names and optional email addresses from the attendee list after each recording ends, even when summaries are manual. The list can include calendar invitees who did not join. People you add to a finished note with **Add an attendee** are saved too. Yogurt skips your own recognized identities and calendar rooms.
- Yogurt matches email addresses regardless of case. When either entry lacks an email, it compares names, ignoring case and extra spaces and recognizing “Last, First” order. Different email addresses stay separate. Existing contacts keep their names and addresses. You can edit or remove contacts without changing meetings. A removed contact can return if listed in a later meeting.
- **Add an attendee** suggests missing invitees, people listed in the latest five meetings in the same series, and people listed at least twice in recent meetings with the same distinctive title. Each suggestion explains its source. Select it to add the person. Type part of a name or email to search. These suggestions use meeting metadata only. An invitation or past listing cannot establish who attended.
- **Settings → Recording & notes → Summary options → New template** saves instructions for the local notes model. Choose a default for new meetings, then override it in any note using **Summary template**. The selector appears after you create a template. Choose **Yogurt** for the built-in format. A template name can contain up to 80 characters and its instructions up to 2,000.
- New notes and recordings start in **Auto**. Yogurt checks the meeting title locally at creation and when the note title changes before recording stops. The **Summary template** picker under **Folder** shows the result. Pick any template, including the current match or **Yogurt**, to lock it for this meeting. Choose **Auto** to match again using the current default as fallback. Previously created notes keep their choices unless you opt in.
- Auto looks for the saved template names below. Capitalization and punctuation can vary. Unrecognized or conflicting titles use the default saved when Auto was enabled. A specific meeting type takes precedence over the chapter name, so “FE Chapter retro” uses **Sprint retrospective**.

  | Saved template | Example titles |
  | --- | --- |
  | Daily stand-up | CRM Daily, Daily Scrum, Team Standup |
  | 1-on-1 | Sam 1:1, One on one, 1x1 |
  | FE Chapter | FE Chapter sync, Frontend Chapter |
  | Technical refinement | Backlog refinement, Backlog grooming |
  | Sprint retrospective | Team Retro, Sprint 22 retrospective |
  | Leadership meeting | Leadership sync, Leadership team |

- Changing templates keeps existing summaries intact. Choose **Regenerate summary** in the meeting menu, compare the proposed text with the current summary and decide which to keep. Summary history keeps up to 20 versions per meeting. Automatic summaries and approved MCP changes can still update the note directly. A one-time rewrite request takes priority. Custom templates control the final structure, including whether the summary should include next steps.

For a project review, try “Group notes under Decisions, Risks and Next steps. For each action, include an owner and date only if stated. Keep unresolved questions separate.”

## My actions

Open **My actions** in the sidebar. Older meetings are indexed in small batches on this computer. The new controls and extraction patterns use English.

- **My actions** shows concrete follow-ups with an original quote. A spoken promise needs an identifiable action and specific details such as a deliverable or a ticket. “Yes, I’ll send the report” qualifies. “I’ll share the meeting link in a second” and “I’ll update the deployment plan, I think” do not. An immediate correction such as “Actually, Sam will do that instead” withdraws the suggestion when it is your next transcript line within eight seconds. This does not undo an approval. Summary actions must match a spoken promise or a request addressed to you by name in the transcript. A summary checkbox alone is insufficient. Personal notes require a concrete unchecked task. Set **Your name** in **Connections** to help with ownership. Select a source to check the original wording and timestamp when available. The local English rules favor precision and can miss paraphrases, split sentences and unfamiliar verbs. A microphone label cannot prove speaker identity. **Dismiss** clears the suggestion locally. **Accept** checks Obsidian first. Both clear the suggestion from the inbox and digest once resolved. A later meeting can suggest the same wording again. Yogurt stores a local receipt per source. Only explicit approvals include the selected action text. Dismissed, covered and legacy receipts cannot authorize creation. Previously open or waiting tasks return for review once. Completed and dismissed items stay hidden.
- **Decisions** lets you review proposed decisions, record them and link replacements to superseded decisions. For more reliable extraction use headings such as “Decisions”, “Action items”, “Blockers” and “Open questions”. Include owners and due dates when known. Identical wording can group separate items, and paraphrases can create duplicates or be missed.
- **People** adds teams, roles, aliases and private notes to the directory. Review duplicate profiles before merging. Attendance is unconfirmed until you mark it in meeting history. Upcoming calendar events remain invitations.
- **Weekly digest** groups meetings by role and folder and includes accomplishments, decisions, unreviewed suggestions, blockers and repeated topics. Use the week controls to browse or copy Markdown. While Yogurt is running, a dot appears on this tab from Friday at 16:00 local time or over the weekend. Reports are rebuilt from currently visible meetings and pending suggestions.
- **Rules** selects the first rule whose conditions all match. You can set a summary template, folder, role for the weekly digest, summary focus, project vocabulary and action sources. Move specific rules above broad ones. Your manual template and folder choices take priority. If a rule leaves the template on Auto, the title matching above still applies.
- **Connections → Save configuration** saves an unencrypted JSON file containing templates, rules, people and private profile notes. It omits meetings, audio, integration credentials and MCP permissions. Restore only trusted files. Restoring replaces the rules and default template and updates matching people and templates after confirmation.

## Meeting rules

Open **My actions → Rules**. Click **Add rule** or **Edit** beside a rule.

1. In **Title contains any of**, enter phrases separated by commas, such as `Daily, Standup, Daily Scrum`. Matching ignores case. Any phrase can match anywhere in the title. **Exclude titles containing** vetoes a match if any listed phrase occurs. For example, include `FE Chapter` and exclude `Retro` so chapter retrospectives can use a different template. Existing titles containing commas keep their original literal meaning until edited.
2. Add other conditions if needed. Attendee name or email and calendar name use exact matches ignoring case. A calendar invite does not confirm attendance. The minimum length uses the calendar estimate until recording ends.
3. **Preview** lists eligible finished meetings, their dates, matching conditions and any higher-priority rule. Private and trashed meetings are omitted. Results appear as the local index finishes loading. Saving rules does not rewrite existing summaries or move older meetings. Yogurt can create a folder and file an unfiled meeting at the end of recording.
4. **Suggest actions from** controls spoken commitments, summary actions and personal notes for the matching category. Clear all three to silence suggestions. Saving updates the review list and weekly digest for existing meetings too. Decisions, previous approvals and dismissals are preserved. No rule approves a task.
5. Click **Save rules** to enable your changes. **Discard** restores the last saved rule list.

**Suggested rules** looks locally for recurring series, or repeated titles on the same calendar when there is no series ID. A pattern needs at least two different days and a meeting outside existing rules. Yogurt reuses a common folder or suggests one based on the title. It proposes a template when the same custom template was used throughout. **Review draft** adds an editable draft. Only **Save rules** activates it.

In a note, expand **Why these settings?** to see how Yogurt selected the template and folder. A planned folder is rechecked when recording stops. The recorded reason keeps the rule number and conditions from the time of selection. Older selections without a recorded reason have no historical explanation.

## Sharing and privacy

Open **Settings → Connections → AI apps** to manage MCP. These permissions apply to all connected clients, including Codex. Leave **Saved audio paths** off to deny the audio tool. To share only summary and transcript text, select **Summaries** and **Transcripts**, clear the other content and change options, set any date range and folder exclusions, then click **Save permissions**. Review the choices before enabling the master switch. Leave the separate switch for changes off for read-only use.

Meeting IDs, links, times and folder metadata can still be returned. Allowed text can contain names, addresses or other sensitive details. These controls cover the Yogurt Local MCP server. They cannot limit independent access to local files or another server such as the original app. **Recent access** shows up to 200 calls with a self-reported client name, tool, time, outcome and sometimes a meeting ID. Some tools disappear with restricted permissions. For example, Ask requires all text, participant names and emails, live access and no folder or date limits.

Mark a note **Private meeting** in the meeting menu to exclude it from general search, Ask, MCP, My actions, exports, meeting backups, sharing and phone sync. You can still open the note directly. This setting does not encrypt data or erase prior exports, copies, contact entries or earlier answers. If a link was already shared, check that revocation succeeded when online. The official app shares the profile and does not enforce these local controls.

## Obsidian and Jira

Use **My actions → Connections** to select a vault. Meeting notes go to `Wiki/Meetings`, the decision register to `Wiki/Decisions` and personal follow-ups to `Work/Tasks`. Use a unique name or alias from `Wiki/People` for the task owner.

**Accept** searches Markdown notes throughout `Work/Tasks`, across all roles and statuses. It recognizes Yogurt identifiers and normalized next actions, falling back to titles and filenames. Similar wording or a shared Jira key prompts a review. Choose **Already covered** to clear the suggestion or **Approve separate task** for a distinct action. Yogurt checks again before saving. Text matching can miss paraphrases. A failed check or write leaves the suggestion available.

Yogurt never writes personal tasks. Accept queues only the selected action for Codex. The local Codex approval check runs every 15 minutes on this Mac while Codex is available. If absent or offline, approvals wait. A queued notice does not confirm filing. Exact duplicates and Already covered clear the suggestion without a new approval.

Codex runs `python3 scripts/yogurt_approvals.py pending` in this checkout. This read-only helper checks the configured vault, receipt IDs, all source meetings and the vault log. Its optional `--vault` argument selects a different destination for verification only. The approval workflow is separate from the meeting MCP. The helper does not read recordings, transcripts or personal notes. Approved text can originate in My notes. Private, missing, excluded and trashed sources cannot authorize filing. A blocked approval may become eligible again if access is restored.

Codex rechecks for duplicates and uses the current vault instructions and personal follow-up template. It links source meetings, records the approval identifier on the task, and writes a matching receipt in Wiki/Log.md after successful filing or matching. Keep those log markers to prevent replay. Only Obsidian manages task state. The independent meeting importer uses the helper’s `exports` mode to filter new exports by meeting ID. Files without a verified ID are withheld.

Meeting and decision exports still have a preview. Keep hand edits outside the marked Yogurt section. Refresh stops if that section has been edited. Enter the HTTPS Jira site for issue links in meeting notes.

## Recording and editing

Press ⇧⌘B in the recording note to bookmark a moment. Select a bookmark later to jump back. A sustained quiet microphone or call can trigger a warning after 30 seconds.

Use **Split or merge** on a finished, non-private meeting. The operation makes new meetings and keeps the originals. A line crossing a cut stays with the first part. If you merge meetings, both need audio or both must be transcript-only. Audio copies use uncompressed WAV and can take extra space.

## Reviewing updates

Keep the customized version on your fork’s `main`. Use `origin` for the fork and `upstream` for [FrigadeHQ/yogurt](https://github.com/FrigadeHQ/yogurt). The local build has no official binary update feed.

1. In your fork, [enable GitHub Actions](https://docs.github.com/en/actions/how-tos/manage-workflow-runs/disable-and-enable-workflows) and the **Check for Yogurt releases** workflow on the default branch. It checks daily at 06:17 UTC. Use **Run workflow** to check immediately. Review inherited workflows before enabling them.
2. The check compares the [latest stable release](https://github.com/FrigadeHQ/yogurt/releases/latest) against your fork. For a new tag it creates `feature/upstream-vX.Y.Z` pointing to the existing release commit. It tries to open a draft PR targeting your fork. If [Actions cannot create pull requests](https://docs.github.com/en/repositories/managing-your-repositorys-settings-and-features/enabling-features-for-your-repository/managing-github-actions-settings-for-a-repository), the workflow summary links to the comparison. If GitHub refuses the branch push, follow the manual commands in that summary. The check never creates a commit, overwrites an existing branch or merges a PR.
3. Review the diff, including any workflow changes. If needed, resolve conflicts on the update branch against your fork’s `main`. Use a merge commit when accepting the update so future checks can recognize the original release. The installed app stays on the previous build throughout review.
4. After the merge, quit Yogurt Local. From the clean `main` checkout run `sh scripts/yogurt-local.sh update`. The command accepts only a fast-forward from `origin/main`. It runs checks, builds the app, verifies signatures, starts the notes engine and tests a temporary fake profile before replacing the local app. It prints the path to the previous bundle. A failed build leaves the installed app intact.

Once the changes reach the default branch and Actions is enabled, the daily workflow summary also reports the status of six upstream proposals. These cover [client authentication](https://github.com/FrigadeHQ/yogurt/pull/94), [retention](https://github.com/FrigadeHQ/yogurt/pull/95), [consecutive calls](https://github.com/FrigadeHQ/yogurt/pull/281), [microphone warnings](https://github.com/FrigadeHQ/yogurt/pull/311), [model providers](https://github.com/FrigadeHQ/yogurt/pull/133) and [settings sync](https://github.com/FrigadeHQ/yogurt/pull/326). The check reports open, closed, merged or unavailable. It never applies a proposal.

To compare releases and check these proposals from your checkout without publishing anything, use `node scripts/check-upstream.mjs` with Node 24 or newer. To check only the six proposals without fetching Git references, run `node scripts/check-upstream.mjs --proposals-only`.

## Local build

Use macOS 14.4 or newer on Apple silicon, the Xcode Command Line Tools, CMake, Node 24 and Corepack. See [building Yogurt](building.md) for native dependencies. The shell script looks for Node 24 under NVM and also recognizes a checkout-local CMake in `output/build-tools/cmake/data/bin`.

- `sh scripts/yogurt-local.sh build` checks the current checkout and builds `app/dist/mac-arm64/Yogurt Local.app`.
- `sh scripts/yogurt-local.sh install` also installs that build in your Applications folder without fetching source changes.
- `sh scripts/yogurt-local.sh update` fetches your fork before building and installing.

The app’s bundled MCP launcher targets this local bundle when it starts Yogurt. Installation does not enable MCP or change any client's configuration. A separate client configured to run the original app’s helper will still use that helper.
