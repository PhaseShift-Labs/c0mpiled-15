**English** | [日本語](README.ja.md)

# c0mpiled-15 — SanFransokyo #3 (PhaseShift team)

**Event:** Sat 2026-12-05, 12:00–21:30 JST, DG Dragon Gate (Shibuya PARCO DG Bldg 18F)
**Lead idea:** City Hall Software Factory (RFS: AI for Local Governments). See `docs/IDEATION.md`
**Submission deadline: 20:30 JST** — 90-second demo video + GitHub URL (both required)
**Team:** 2–4 people

## The brief (verbatim)

> "Build an AI agent-powered Software Factory and use it to develop a product addressing one of the challenges outlined in Y Combinator's Requests for Startups (RFS)."
> "Your challenge is to automate or reinvent one or more stages of the software development lifecycle."

That means **two deliverables judged together**:

1. **The factory**: agents that automate one or more SDLC stages (below)
2. **The product the factory built**: it must address one YC RFS (Winter 2027)

**SDLC stages:** 1 Spec & Requirements · 2 Architecture & Design · 3 Code Gen & AI Agents · 4 Testing & QA · 5 Code Review & Security · 6 Deployment & Infra · 7 Operations & Monitoring · 8 Maintenance & Migration

**RFS list (W27):** Cheap Access to Space · $15/hour Experts · American-Made Robots · LLMs That Write Well · Plaid for Government Benefits · Financial Services for Physical Infrastructure · Vertical Foundation Models · **AI for Local Governments** · Data Center Supply Chain · AI for Air-Gapped Environments · Own Your Own Intelligence

## Repo layout

```
docs/PLAYBOOK.md   ← START HERE: timeline, roles
docs/DELTA.md      ← first-time Delta guide (threads, forks, merges)
Idea survey (score + pick): https://claude.ai/artifact/UwdfsR36wHsdmaMagoZc2j
docs/IDEATION.md   ← the idea, open questions, decision log
docs/SUBMISSION.md ← video script + submission checklist
factory/           ← the Software Factory (discover → compile → gates → repair → generate app)
product/           ← generated city apps (citizen portal + staff console)
demo/              ← video assets, screenshots, sample runs
```

## Event resources
- Discord: https://discord.gg/cFj4xAjvD · Shisa AI $50 open-model credits (Qwen4 etc., side jobs only) · Stripe $250 credits
- Organizer: "Software Factory takes more time than you expect", so scope ruthlessly

## Rules we are unsure of
The event page doesn't say whether pre-existing code is allowed. Everything here
was started on event day; keep it that way, and commit often so the history shows it.
