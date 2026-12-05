# Agent instructions (Claude, Codex, Delta threads)

Hackathon repo: c0mpiled-15, submission at 20:30 JST today. Speed matters, but it has to work.

- Read `README.md` and `docs/IDEATION.md` (decision log) before starting. Build only what's decided.
- Keep `main` runnable. Work on a branch: `factory/*`, `proof/*` or `product/*`.
- Every change ends with a **gate proof** in the PR or commit message: commands run and their output
  (tests, a demo run). No proof means not done.
- Never commit secrets, API keys or `.env`. The repo may be made public for judging.
- Prefer small, boring dependencies. Python 3.12 or TypeScript: whatever the decision log says.
- Build with frontier models. Do not import code from earlier PhaseShift prototypes (Company OS plugin,
  brain-search, etc.); start fresh here. Keep the factory's model client behind one interface so
  local and cloud models are interchangeable.
- Write down any decision you make in `docs/IDEATION.md` → Decision log.
