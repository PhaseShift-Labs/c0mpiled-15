import type { CompilerModel } from "./model.ts";
import { judgeVerdictSchema, type VisibleCase } from "./types.ts";

export type JudgeVerdict = NonNullable<VisibleCase["judge"]>;

const unavailable: JudgeVerdict = { verdict: "unsure", faithful: false, helpful: false, reason: "judge unavailable" };

function prompt(c: VisibleCase): string {
  return `A resident asked a city assistant a question. Judge whether the answer is faithful to the quoted official text
and actually answers the question. Do not invent facts; if the quotes don't settle it, say "unsure".
Compare with the test's expectation, but judge the answer itself.

Question (${c.lang}): ${JSON.stringify(c.input)}
Test expects: outcome ${JSON.stringify(c.expected.outcome)}, mentions ${JSON.stringify(c.expected.must_mention)}
App's outcome label: ${JSON.stringify(c.observed ?? "none")}
App's answer: ${JSON.stringify(c.answer)}
Quoted official text: ${JSON.stringify(c.citations.map((x) => x.quote ?? x.label))}

Return one JSON object: {"verdict":"agree"|"disagree"|"unsure","faithful":true|false,"helpful":true|false,"reason":"one sentence, at most 200 characters"}.
"agree" means the answer is right for this question; "disagree" means it is wrong or unsupported.`;
}

function parse(raw: string): JudgeVerdict | undefined {
  const match = raw.match(/\{[\s\S]*\}/);
  if (!match) return;
  try {
    const value = JSON.parse(match[0]);
    if (typeof value?.reason === "string") value.reason = value.reason.slice(0, 240);
    return judgeVerdictSchema.parse(value);
  } catch {
    return;
  }
}

/** Ask the judge about each visible case (one retry each); failures become "unsure", never a score change. */
export async function judgeCases(cases: VisibleCase[], model: CompilerModel, concurrency = 3): Promise<VisibleCase[]> {
  const out = cases.map((c) => ({ ...c }));
  const queue = out.map((_, i) => i);
  await Promise.all(Array.from({ length: Math.min(concurrency, queue.length) }, async () => {
    for (let i = queue.shift(); i !== undefined; i = queue.shift()) {
      let verdict: JudgeVerdict | undefined;
      for (let attempt = 0; attempt < 2 && !verdict; attempt++) {
        try {
          verdict = parse(await model.generate(prompt(out[i])));
        } catch { /* retry once, then unsure */ }
      }
      out[i].judge = verdict ?? unavailable;
    }
  }));
  return out;
}
