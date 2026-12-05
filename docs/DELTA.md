**English** | [日本語](DELTA.ja.md)

# Working in Delta: first-time guide for Valli + Yuki

Delta holds our **agent threads** (conversations with Claude and the code they touch) and syncs each
thread's **worktree** (its copy of this repo) between our machines. GitHub stays the record for submission.

**Kickoff thread:** https://delta.dev/join/thread_01m929sy1907sxrv9vptzrh37y (PhaseShift org, repo attached)
**Idea survey (score + pick):** https://claude.ai/artifact/UwdfsR36wHsdmaMagoZc2j

## 0. One-time setup (10 min, now)
| Who | Do |
|---|---|
| Yuki | Install Delta: `curl -fsSL https://delta.dev/install.sh -o delta-install.sh && sh delta-install.sh`, then `delta auth login` |
| Valli | `delta org invite <yuki's email>` (PhaseShift org) |
| Yuki | Accept, then `delta org switch` to PhaseShift; check with `delta org current` |
| Both | `delta open https://delta.dev/join/thread_01m929sy1907sxrv9vptzrh37y` opens the kickoff thread in the app |
| Both | Log in to Codex once: `codex` |

## 1. How we split work
- **Kickoff thread = main line.** Decisions, the integrated build, the demo. Nobody hacks in it directly.
- **One subthread per track per person**, forked from the kickoff thread. Each gets its own worktree, so two agents
  never edit the same files at once:
  `delta thread fork --subthread <kickoff link>` (in the app: **Fork**). Name it after the track, e.g. "engine", "app".
- **Merge back when a track's checks pass:** `delta thread merge <subthread> --into <kickoff>`. Conflicts arrive as
  normal conflict markers; resolve them in the kickoff thread.
- **Push to GitHub at every milestone** from the kickoff worktree (`git push`). The judges see GitHub, not Delta.

## 2. Talking across threads
- Ask another track's agent something: `delta thread send <thread link> "Engine: the CityBundle schema is locked in docs/SPEC.md"`.
- Find a past decision: `delta thread ask "what did we decide about the cut line?" --thread <kickoff link>`.
- Search everything: `delta thread search "holdout"`.

## 3. For the pitch
- `delta blame <file>` shows which agent turn wrote which lines. That's a ready-made "how the factory built itself" slide.

## 4. Do a 5-minute dry run before real work
Fork a subthread, have its agent add one line to `docs/IDEATION.md`, merge it into the kickoff thread, and confirm the
other person sees it. **This is our first time using Delta, and the flow above comes from the CLI help, not a tested run.**
If fork or merge misbehaves, fall back to plain git branches (`factory/*`, `gates/*`, `product/*`) plus PRs, and keep
Delta for the shared threads.

## 5. If something looks off
- `delta worktree list` shows each checkout's state. "inactive" means nothing is syncing it: open the thread in the app
  (or keep `delta thread mount --owner <you> <thread link>` running in a terminal).
- `delta auth status` checks the sign-in; `delta update` updates the app.
