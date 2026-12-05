**English** | [日本語](IDEATION.ja.md)

# Ideation

## Yesterday's build: keep the learnings, not the code
What we built on Dec 4 (Company OS plugin, brain-search, workbench prototypes) turned out weak,
probably because it was built without frontier models. So:
- **Don't import or extend that code.** Start fresh in this repo, so it's also clean for the hackathon rules.
- **Build with frontier models** (Claude Opus 5.5 in Claude Code/Delta, Codex as reviewer). This is non-negotiable today.
- **Lesson:** a factory is only as good as its weakest model. Weak models make convincing-looking output
  that falls apart, which is exactly why *proof gates* matter. Use that in the pitch.
- **Tension to decide in ideation:** the air-gapped story needs local models, but local models were the
  weak link. Options: (a) frontier models build the product, and the *verify* step plus one gated stage
  run fully offline (verification needs no model at all); (b) treat models as pluggable, demo on
  frontier, and show the gates catching a weaker local model's mistakes; (c) choose a primary RFS that
  doesn't need air-gapped (e.g. AI for Local Governments). Recommendation: (b). The demo then shows
  the gates catching bad model output, which is the core value.

## Essential ideas worth keeping
- **Valli's Company OS thinking (Antigravity session, Dec 4):** *"Formalized, human-validated specs +
  deterministic gates + contradiction logs give enterprises auditable proof of what the system
  guarantees instead of asking a compliance officer to read 100K lines of generated code."* Also **Gate
  Proof**: every agent slice surfaces (a) an executable gate proof (tests, invariants, screenshots, error-loop
  trace), (b) a mental-model delta, (c) a contradiction check, and (d) a "teach me this change" walkthrough.
- **Same session:** on-prem/air-gapped inference for enterprise customers; local models on the Studio
  (Ornith-1.5-35B, Inkling 2 Mini) and Sandcastle-style isolation for agent workers.
- **Research note (Rauch, Nov 19):** a "Software Factory Rubric" that measures *signal-to-resolution latency*;
  DeepSec-style multi-model red-teaming of code before adoption.

## Recommended direction: **Proof-Carrying Software Factory**
> An agent software factory for regulated and air-gapped organizations. Every stage emits a signed
> proof, so an auditor verifies the *process* instead of reading the code.

**Factory (the main thing we're judged on)**
| Stage | What our agents do | Proof emitted |
|---|---|---|
| 1 Spec & Requirements | Regulation/policy text → numbered, testable requirements (human approves) | `spec.attest`: source doc hash → requirement IDs |
| 3 Code Gen | Agent implements against requirement IDs, in a sandbox | `build.attest`: model, prompt hash, diff hash |
| 4 Testing & QA | Generated tests, one or more per requirement; traceability matrix | `test.attest`: req ID → test → result |
| 5 Review & Security | Second model red-teams; contradiction check vs spec | `review.attest`: findings, resolved/accepted |
| (6 Deploy) | Only artifacts with a complete proof chain can ship | `release.attest`: Merkle root of all of the above |

`verify <dossier>` recomputes hashes and checks ed25519 signatures against
**in-toto/SLSA-shaped** statements. Tampering with any file or step makes verification fail and names
the broken link. Output is an **auditor-readable compliance dossier** (HTML/PDF).

**RFS fit:** primary **AI for Air-Gapped Environments** (the whole factory runs on local models and needs no
network), with **Own Your Own Intelligence** and **AI for Local Governments** as secondary fits, because the demo
product is a local-government tool.

**Product the factory builds live (pick one small one):**
- Permit-application checker for a city (a zoning rule PDF becomes the spec)
- Benefits-eligibility screener (also touches *Plaid for Government Benefits*)
- Procurement/FOI request triage

**Bilingual (EN/JA) by design:** the input is a real **Japanese municipal regulation** (e.g. a Shibuya/Tokyo
ordinance or a 自治体 permit rule). The factory produces requirements, the product UI and the compliance
dossier in **both Japanese and English**, with requirement IDs shared across languages so an
auditor in either language checks the same proof. This plays to the Tokyo venue and to Japanese judges, and it's
a real moat: most compliance tooling is English-only.

**Demo moment:** (1) Feed the regulation into the factory, which builds the app with a green dossier. (2) Secretly edit
one generated line. (3) `verify` turns red: "test.attest for REQ-7 no longer matches build". (4) Re-run the factory,
which fixes it and turns green.

## Alternatives (for discussion)
- **B: Compliance-spec agent only.** Regulation becomes executable tests that gate the build. Easier, less "factory".
- **C: Air-gapped model supply chain.** Signed, reproducible fine-tune and eval pipeline for a vertical model.
  Uses our ML strengths best, but it's hard to show in 90 seconds.

## Questions to settle in the first 30 minutes
1. Do we lock direction A? Which product do we build live?
2. Which models: local (Ollama/MLX) for the air-gapped claim, plus a frontier model for speed during dev?
3. Signing format: in-toto statement JSON + ed25519 (recommended) or sigstore/cosign?
4. Who's the pitch persona: a city IT lead, a defense contractor's compliance officer, or a bank?
5. Roles (see PLAYBOOK.md).

## Decision log
| Time (JST) | Decision | Who |
|---|---|---|
| | | |
