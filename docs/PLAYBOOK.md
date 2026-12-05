**English** | [日本語](PLAYBOOK.ja.md)

# Team playbook (today, Dec 5 2026, all times JST)

**Hard deadline: 20:30 submission.** Our internal deadline is **20:00** so we have a buffer.

## Timeline
| Time | Phase | Output |
|---|---|---|
| 14:00–14:30 | Setup | Everyone has the repo and the Delta thread open; Codex and Claude are logged in |
| 14:30–15:00 | Opening + judges | Note what judges care about and add it to IDEATION.md |
| 15:00–15:40 | **Ideation → lock** | A decision in IDEATION.md: RFS, product, the stages we cover, demo moment |
| 15:40–16:00 | Spec | `docs/SPEC.md`: pipeline contract, proof JSON schema, CLI commands, done criteria |
| 16:00–18:30 | **Build** (parallel tracks below) | The factory runs end to end at least once by 17:30 |
| 18:30–19:15 | Integrate + demo freeze | Rehearsed demo path, no new features after 19:15 |
| 19:15–19:50 | Video | 90-second video recorded and uploaded (unlisted YouTube or Loom) |
| 19:50–20:00 | **Submit** | GitHub URL + video link submitted; repo made accessible to judges |
| 20:30– | Judging | Live demo ready on one laptop |

## Ideation (15:00–15:40)
Use this to decide, and keep the decision short:
1. **Factory first.** The brief judges the *factory*, plus the product it built. Which SDLC stages
   do we automate or reinvent? (Recommendation: 1 Spec, 4 Testing, 5 Review, with a proof layer across them.)
2. **One RFS, named explicitly.** (Recommendation: AI for Air-Gapped Environments.)
3. **The 90-second story.** Can we say the demo moment in one sentence? If not, narrow the scope.
4. **The cut line.** What we drop at 17:30 if the end-to-end run isn't working.
Write the decision in the IDEATION.md decision log, then stop debating.

## Roles (adjust to 2–4 people)
- **Factory orchestrator:** the pipeline runner and stage agents (spec → code → test → review).
- **Proof/verify:** proof format, hashing and signing, the `verify` CLI, the dossier HTML.
- **Product + demo:** the input regulation doc, the product the factory builds, the video script, the pitch.
- Everyone reviews each other's PRs with Codex or Claude, which is itself a factory stage we can show.

## How we work in Delta
Delta is installed (`delta` CLI). We're in the **PhaseShift** org.
- **Shared worktree:** the repo is registered in Delta (`delta worktree list`). Teammates mount it with
  `delta worktree mount <reference> ~/c0mpiled-15` to sync the same working tree.
- **Threads:** the agent conversations for this hackathon live in Delta threads. Share them with
  `delta thread share <id> --visibility organization` so everyone (and every agent) can read them.
  `delta thread search <words>` finds past decisions.
- **Invite teammates:** `delta org invite <email>` (org), `delta thread invite <thread> <email>`.
- **Attribution:** `delta blame <file>` shows which agent or tool call wrote which lines. That's a
  ready-made provenance signal we can show in the demo as part of the proof story.
- **Merging agent work:** `delta thread merge` / `delta worktree merge` brings a forked agent's
  worktree back into the main one. Fork a thread (`delta thread fork`) to try something risky.

## How we work in Git
- `main` should always run. Work on short branches named `factory/...`, `proof/...`, `product/...`.
- Commit every 30 minutes or less. The history shows the work happened today.
- Agents follow `AGENTS.md`. Every agent-produced PR includes its gate proof (tests run, output).

## Agents we use
- **Claude Code / Delta threads:** main builders.
- **Codex CLI** (`codex`, installed and logged in once): independent reviewer. Run it on every PR
  before merge, as the "second model red-teams" stage.
- **Local models** (Ollama/MLX on the Studio): optional, only to show the gates catching a weaker model. Never the builder.

## Submission
See `docs/SUBMISSION.md`.
