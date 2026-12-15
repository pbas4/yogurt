# Yogurt Local for Apple silicon

Open `~/Applications/Yogurt Local.app` after quitting Yogurt, including its menu bar item. Wait until your current meeting has ended. The two apps share the profile at `~/Library/Application Support/Yogurt` and only one can run at a time. If the official app starts at login, turn off its login item before enabling the one for Yogurt Local. The local bundle has its own identity and an ad hoc signature. macOS may ask for permissions again, including after rebuilds.

The first time you open Yogurt Local with an existing library, it saves a private snapshot at `~/Library/Application Support/Yogurt before Yogurt Local` before migrating. It copies the local database, journals, preferences and meetings **including recordings**. Downloadable models and caches are excluded. The snapshot is independent of later edits and deletions. Treat it as sensitive and remove it when you no longer need it. Keep a separate backup before later upgrades.

To roll back the initial migration, quit both apps. Keep a copy of the newer profile to preserve changes. Restore the backed-up database, journals, preferences and meetings together before launching the original app. Do not mix journals from different snapshots. You can also use Yogurt’s regular meeting export to move newer meetings. The meeting export keeps attendees and summaries and omits the private directory, templates and template selections.

## Window and Dock

Yogurt Local defaults to **Menu bar and Dock**. While its window is active you can use the normal Mac application menus. Change **Settings → General → Show Yogurt in** to customize the icons for this build. The original Yogurt app keeps its own choice.

The window keeps its size and position when they fit on a connected screen. If a display goes away, the window fits inside the remaining work area, centering on the primary display when its old position is entirely off-screen. A hidden or minimized window stays that way until you reopen it.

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

- Changing templates keeps existing summaries intact. Open the meeting menu and choose **Regenerate summary** to apply the change. A one-time rewrite request takes priority. Custom templates control the final structure, including whether the summary should include next steps.

For a project review, try “Group notes under Decisions, Risks and Next steps. For each action, include an owner and date only if stated. Keep unresolved questions separate.”

## Reviewing updates

Keep the customized version on your fork’s `main`. Use `origin` for the fork and `upstream` for [FrigadeHQ/yogurt](https://github.com/FrigadeHQ/yogurt). The local build has no official binary update feed.

1. In your fork, [enable GitHub Actions](https://docs.github.com/en/actions/how-tos/manage-workflow-runs/disable-and-enable-workflows) and the **Check for Yogurt releases** workflow on the default branch. It checks daily at 06:17 UTC. Use **Run workflow** to check immediately. Review inherited workflows before enabling them.
2. The check compares the [latest stable release](https://github.com/FrigadeHQ/yogurt/releases/latest) against your fork. For a new tag it creates `feature/upstream-vX.Y.Z` pointing to the existing release commit. It tries to open a draft PR targeting your fork. If [Actions cannot create pull requests](https://docs.github.com/en/repositories/managing-your-repositorys-settings-and-features/enabling-features-for-your-repository/managing-github-actions-settings-for-a-repository), the workflow summary links to the comparison. If GitHub refuses the branch push, follow the manual commands in that summary. The check never creates a commit, overwrites an existing branch or merges a PR.
3. Review the diff, including any workflow changes. If needed, resolve conflicts on the update branch against your fork’s `main`. Use a merge commit when accepting the update so future checks can recognize the original release. The installed app stays on the previous build throughout review.
4. After the merge, quit Yogurt Local. From the clean `main` checkout run `sh scripts/yogurt-local.sh update`. The command accepts only a fast-forward from `origin/main`. It runs checks, builds the app, verifies signatures, starts the notes engine and tests a temporary fake profile before replacing the local app. It prints the path to the previous bundle. A failed build leaves the installed app intact.

To compare releases from your checkout without publishing anything, use `node scripts/check-upstream.mjs` with Node 24 or newer.

## Local build

Use macOS 14.4 or newer on Apple silicon, the Xcode Command Line Tools, CMake, Node 24 and Corepack. See [building Yogurt](building.md) for native dependencies. The shell script looks for Node 24 under NVM and also recognizes a checkout-local CMake in `output/build-tools/cmake/data/bin`.

- `sh scripts/yogurt-local.sh build` checks the current checkout and builds `app/dist/mac-arm64/Yogurt Local.app`.
- `sh scripts/yogurt-local.sh install` also installs that build in your Applications folder without fetching source changes.
- `sh scripts/yogurt-local.sh update` fetches your fork before building and installing.

The app’s bundled MCP launcher targets this local bundle when it starts Yogurt. Installation does not enable MCP or change any client's configuration. A separate client configured to run the original app’s helper will still use that helper.
