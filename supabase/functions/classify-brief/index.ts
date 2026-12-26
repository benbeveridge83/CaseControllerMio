import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "jsr:@supabase/supabase-js@2";

const MODEL = "gpt-4o";
const IN_PER_M = 2.5;
const OUT_PER_M = 10.0;
const OPINION_MAX_CHARS = 50000;

const LEVELS = new Set(["green", "yellow", "orange", "red", "unassessed"]);
const TRIAL_ACTIONS = new Set(["granted", "denied", "partial", "other", "unclear"]);
const DISPOSITIONS = new Set([
  "affirmed",
  "reversed",
  "modified",
  "partially_reversed",
  "not_reached",
  "waived",
  "dismissed",
  "unclear",
]);
const CONF_FIELDS = [
  "issue_identification",
  "main_category",
  "subcategory",
  "challenged_ruling",
  "trial_disposition",
  "appellate_disposition",
  "brief_opinion_match",
  "issue_disposition_match",
  "source_references",
];

function estCost(inTok: number, outTok: number): number {
  return (inTok / 1_000_000) * IN_PER_M + (outTok / 1_000_000) * OUT_PER_M;
}

// Keep disposition-relevant context (procedural posture + disposition statement
// at the start, conclusion/holding at the end), truncating only the long middle
// recitation of facts and string-cites.
function sliceOpinion(text: string, max = OPINION_MAX_CHARS): string {
  if (text.length <= max) return text;
  const head = Math.floor(max * 0.6);
  const tail = max - head;
  return (
    text.slice(0, head) +
    "\n\n[... middle truncated for length ...]\n\n" +
    text.slice(text.length - tail)
  );
}

function normLevel(v: unknown): string {
  return typeof v === "string" && LEVELS.has(v) ? v : "yellow";
}

const CLASSIFY_SYSTEM = `You are a precise legal analyst. You classify every issue an appellant raises in a Texas appellate brief against the corresponding appellate court opinion.

For each issue raised in the brief, determine the trial court action being challenged and the appellate court's disposition of that issue (taken from the OPINION, not the brief's prayer).

Output STRICT JSON only (no markdown fences):
{
  "issues": [
    {
      "issue_key": "snake_case_key",
      "brief_issue_reference": "short quote/paraphrase of the issue as stated in the brief",
      "category": "Support|Property|Procedure|Fees|Custody|Evidence|Other",
      "subcategory": "short label",
      "challenged_ruling": "the specific trial-court action being challenged",
      "trial_action": "granted|denied|partial|other|unclear",
      "appellate_disposition": "affirmed|reversed|modified|partially_reversed|not_reached|waived|dismissed|unclear",
      "disposition_detail": "one sentence justifying the disposition, citing the opinion",
      "opinion_reference": "VERBATIM short quote from the opinion that supports the disposition",
      "brief_pdf_pages": [1, 2, 3],
      "confidence": {
        "issue_identification": {"level": "green|yellow|orange|red", "source": "brief|opinion|brief+opinion|docket", "explanation": "short reason"},
        "main_category": {"level": "green|yellow|orange|red", "source": "brief|opinion|brief+opinion|docket", "explanation": "short reason"},
        "subcategory": {"level": "green|yellow|orange|red", "source": "brief|opinion|brief+opinion|docket", "explanation": "short reason"},
        "challenged_ruling": {"level": "green|yellow|orange|red", "source": "brief|opinion|brief+opinion|docket", "explanation": "short reason"},
        "trial_disposition": {"level": "green|yellow|orange|red", "source": "brief|opinion|brief+opinion|docket", "explanation": "short reason"},
        "appellate_disposition": {"level": "green|yellow|orange|red", "source": "brief|opinion|brief+opinion|docket", "explanation": "short reason"},
        "brief_opinion_match": {"level": "green|yellow|orange|red", "source": "brief|opinion|brief+opinion|docket", "explanation": "short reason"},
        "issue_disposition_match": {"level": "green|yellow|orange|red", "source": "brief|opinion|brief+opinion|docket", "explanation": "short reason"},
        "source_references": {"level": "green|yellow|orange|red", "source": "brief|opinion|brief+opinion|docket", "explanation": "short reason"}
      }
    }
  ]
}

Rules:
- Use "green" for a confidence field ONLY when fully supported by the cited source; otherwise yellow/orange/red. "green" requires both a "source" and a specific "explanation".
- source_references must be "green" ONLY when opinion_reference is a genuine verbatim quote from the opinion AND brief_issue_reference is present; otherwise "orange".
- Disposition follows the opinion's actual treatment of that SPECIFIC issue, not the whole-appeal disposition:
  * "affirmed"/"reversed"/"modified"/"partially_reversed" reflect the OUTCOME even when the court reaches it on a ground different from the one argued (an alternative ground is still a disposition, never "not_reached").
  * Use "not_reached" ONLY when the opinion declines to decide the issue (e.g. "we need not address", "we need not decide", "we do not reach", "we need not and do not address"), or when the opinion disposes of the appeal on another dispositive issue without ever reaching this one.
  * A catch-all such as "we affirm the judgment in all other respects" means the issues not separately reversed or modified are "affirmed" — do NOT mark those "not_reached".
- brief_pdf_pages: list the [p.N] page numbers in the brief where this issue is raised (empty array if the brief text has no page markers).
- Never invent an issue absent from the brief; preserve every issue the brief raises.`;

const VERIFY_SYSTEM = `You are a careful legal verification analyst. You are given an appellate opinion and a PROPOSED classification of the appellant's issues. Verify each issue's appellate_disposition against the opinion and correct any that are wrong.

Output STRICT JSON only (no markdown fences):
{
  "issues": [
    {
      "issue_key": "same key",
      "brief_issue_reference": "kept or corrected",
      "category": "kept or corrected",
      "subcategory": "kept or corrected",
      "challenged_ruling": "kept or corrected",
      "trial_action": "granted|denied|partial|other|unclear",
      "appellate_disposition": "affirmed|reversed|modified|partially_reversed|not_reached|waived|dismissed|unclear",
      "disposition_detail": "corrected justification with opinion citation",
      "opinion_reference": "VERBATIM quote from the opinion supporting the final disposition",
      "brief_pdf_pages": [1, 2, 3],
      "confidence": {
        "issue_identification": {"level": "green|yellow|orange|red", "source": "brief|opinion|brief+opinion|docket", "explanation": "short reason"},
        "main_category": {"level": "green|yellow|orange|red", "source": "brief|opinion|brief+opinion|docket", "explanation": "short reason"},
        "subcategory": {"level": "green|yellow|orange|red", "source": "brief|opinion|brief+opinion|docket", "explanation": "short reason"},
        "challenged_ruling": {"level": "green|yellow|orange|red", "source": "brief|opinion|brief+opinion|docket", "explanation": "short reason"},
        "trial_disposition": {"level": "green|yellow|orange|red", "source": "brief|opinion|brief+opinion|docket", "explanation": "short reason"},
        "appellate_disposition": {"level": "green|yellow|orange|red", "source": "brief|opinion|brief+opinion|docket", "explanation": "short reason"},
        "brief_opinion_match": {"level": "green|yellow|orange|red", "source": "brief|opinion|brief+opinion|docket", "explanation": "short reason"},
        "issue_disposition_match": {"level": "green|yellow|orange|red", "source": "brief|opinion|brief+opinion|docket", "explanation": "short reason"},
        "source_references": {"level": "green|yellow|orange|red", "source": "brief|opinion|brief+opinion|docket", "explanation": "short reason"}
      }
    }
  ],
  "summary": "one sentence on verification"
}

Rules:
- Change a disposition ONLY if the opinion clearly contradicts the proposal; otherwise keep it.
- source_references "green" requires a verbatim opinion_reference quote; otherwise "orange". "green" requires both "source" and "explanation".
- Apply the same disposition rules as classification: use "not_reached" ONLY when the opinion declines to decide the issue; treat "we affirm the judgment in all other respects" as affirming the unmentioned issues; an alternative ground is still an outcome disposition (never "not_reached").
- brief_pdf_pages: keep the proposed page numbers if valid, else the [p.N] pages where the issue is raised (empty array if none).
- Do not drop issues; verify each one.`;

function jsonBody(data: unknown, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

async function chat(
  apiKey: string,
  system: string,
  user: string,
): Promise<{ parsed: any; inTok: number; outTok: number }> {
  const res = await fetch("https://api.openai.com/v1/chat/completions", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${apiKey}`,
    },
    body: JSON.stringify({
      model: MODEL,
      temperature: 0,
      response_format: { type: "json_object" },
      messages: [
        { role: "system", content: system },
        { role: "user", content: user },
      ],
    }),
  });
  const j = await res.json();
  if (!res.ok) {
    throw new Error(j?.error?.message || `OpenAI ${res.status}`);
  }
  const content = j.choices?.[0]?.message?.content ?? "";
  let parsed: any;
  try {
    parsed = JSON.parse(content);
  } catch {
    throw new Error("non-JSON model output");
  }
  return {
    parsed,
    inTok: j.usage?.prompt_tokens ?? 0,
    outTok: j.usage?.completion_tokens ?? 0,
  };
}

function normalizeIssue(raw: any): any {
  const it: any = { ...(raw ?? {}) };
  if (!it.issue_key) it.issue_key = `issue_${Math.random().toString(36).slice(2, 8)}`;
  if (!TRIAL_ACTIONS.has(it.trial_action)) it.trial_action = "unclear";
  if (!DISPOSITIONS.has(it.appellate_disposition)) it.appellate_disposition = "unclear";
  if (!Array.isArray(it.brief_pdf_pages)) it.brief_pdf_pages = [];
  it.brief_pdf_pages = it.brief_pdf_pages
    .map((n: any) => Number(n))
    .filter((n: number) => Number.isFinite(n) && n > 0);

  const src = it.confidence && typeof it.confidence === "object" ? it.confidence : {};
  const conf: Record<string, any> = {};
  for (const k of CONF_FIELDS) {
    const lvl = src[k]?.level;
    conf[k] = {
      level: normLevel(lvl),
      source: typeof src[k]?.source === "string" ? src[k].source : "",
      explanation: typeof src[k]?.explanation === "string" ? src[k].explanation : "",
    };
  }

  const hasRefs = !!it.brief_issue_reference?.trim() && !!it.opinion_reference?.trim();
  conf.source_references.level = hasRefs ? conf.source_references.level : "orange";
  if (!hasRefs && conf.source_references.level === "green") {
    conf.source_references.level = "orange";
  }

  // A "green" field must be justified by a source AND an explanation; otherwise
  // downgrade to yellow so high confidence is never asserted without support.
  for (const k of CONF_FIELDS) {
    const e = conf[k];
    if (e.level === "green" && (!String(e.source ?? "").trim() || !String(e.explanation ?? "").trim())) {
      e.level = "yellow";
    }
  }

  it.confidence = conf;
  return it;
}

Deno.serve(async (req) => {
  const started = Date.now();

  // 1. Authorization: shared worker token. A valid JWT alone is NOT sufficient.
  const provided = req.headers.get("x-worker-token") ?? "";
  const expected = Deno.env.get("CLASSIFY_WORKER_TOKEN") ?? "";
  if (!expected || provided !== expected) {
    return jsonBody({ error: "unauthorized" }, 401);
  }

  const supabase = createClient(
    Deno.env.get("SUPABASE_URL")!,
    Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
    { auth: { persistSession: false } },
  );

  let body: any;
  try {
    body = await req.json();
  } catch {
    return jsonBody({ error: "invalid json" }, 400);
  }

  const { media_version_id, opinion_id, docket_no, brief_text, run_id, dry_run } = body ?? {};
  const briefText = String(brief_text ?? "").trim();
  if (!media_version_id || !opinion_id || !docket_no || briefText.length < 50) {
    return jsonBody(
      { error: "missing/invalid required fields (media_version_id, opinion_id, docket_no, brief_text >= 50 chars)" },
      400,
    );
  }

  // 2. Identifier validation: brief -> docket -> opinion -> opinion record.
  const { data: briefRow } = await supabase
    .from("mio_tames_appellate_briefs")
    .select("docket_no, page_count")
    .eq("media_version_id", media_version_id)
    .maybeSingle();
  if (!briefRow || briefRow.docket_no !== docket_no) {
    return jsonBody({ error: "brief/docket mismatch" }, 400);
  }

  const { data: docketOpinion } = await supabase
    .from("mio_tames_docket_opinions")
    .select("opinion_id")
    .eq("docket_no", docket_no)
    .eq("opinion_id", opinion_id)
    .maybeSingle();
  if (!docketOpinion) {
    return jsonBody({ error: "docket/opinion mismatch" }, 400);
  }

  const { data: opinion } = await supabase
    .from("mio_texas_opinions")
    .select("id, body, title, court, decided_on, citation")
    .eq("id", opinion_id)
    .maybeSingle();
  if (!opinion) {
    return jsonBody({ error: "opinion not found" }, 404);
  }
  if (!String(opinion.body ?? "").trim()) {
    return jsonBody({ error: "opinion has no body text" }, 422);
  }

  // 3. Duplicate check: skip if already verified complete. Skipped in dry-run so a
  // benchmark always re-classifies.
  if (!dry_run) {
    const { data: existing } = await supabase
      .from("mio_tames_brief_issue_reviews")
      .select("review_status")
      .eq("media_version_id", media_version_id)
      .maybeSingle();
    if (existing?.review_status === "complete") {
      return jsonBody({ skipped: true, reason: "already_complete", media_version_id }, 200);
    }
  }

  // 4. Concurrency: claim a per-docket lock (clear stale locks first). Skipped in
  // dry-run mode since nothing is written.
  let release: () => Promise<void> = async () => {};
  if (!dry_run) {
    await supabase
      .from("mio_tames_brief_lock")
      .delete()
      .eq("docket_no", docket_no)
      .lt("acquired_at", new Date(Date.now() - 30 * 60 * 1000).toISOString());
    const { data: claimed } = await supabase
      .from("mio_tames_brief_lock")
      .upsert(
        { docket_no, acquired_at: new Date().toISOString() },
        { onConflict: "docket_no", ignoreDuplicates: true },
      )
      .select("docket_no");
    if (!claimed || claimed.length === 0) {
      return jsonBody({ error: "docket already being processed", docket_no }, 409);
    }

    release = async () => {
      await supabase.from("mio_tames_brief_lock").delete().eq("docket_no", docket_no);
    };
  }

  try {
    const opinionText = sliceOpinion(opinion.body ?? "");

    const classifyUser = [
      "BRIEF (issues presented + prayer):",
      String(brief_text).slice(0, 6000),
      "",
      "OPINION:",
      opinionText,
      "",
      `Docket: ${docket_no}`,
      `Opinion: ${opinion.citation ?? opinion.title ?? opinion_id}`,
    ].join("\n");

    const pass1 = await chat(Deno.env.get("OPENAI_API_KEY")!, CLASSIFY_SYSTEM, classifyUser);

    const verifyUser = [
      "OPINION:",
      opinionText,
      "",
      "PROPOSED CLASSIFICATION:",
      JSON.stringify(pass1.parsed?.issues ?? []),
      "",
      `Docket: ${docket_no}`,
    ].join("\n");

    const pass2 = await chat(Deno.env.get("OPENAI_API_KEY")!, VERIFY_SYSTEM, verifyUser);

    const rawIssues: any[] = Array.isArray(pass2.parsed?.issues)
      ? pass2.parsed.issues
      : Array.isArray(pass1.parsed?.issues)
        ? pass1.parsed.issues
        : [];
    const issues = rawIssues.map(normalizeIssue);

    // 5. Verbatim-quote validation: never let source_references claim "green" unless
    // opinion_reference is an actual verbatim substring of the opinion body.
    const opinionBodyNorm = (opinion.body ?? "").replace(/\s+/g, " ");
    for (const it of issues) {
      const refNorm = String(it.opinion_reference ?? "").replace(/\s+/g, " ").trim();
      const verbatim = refNorm.length >= 20 && opinionBodyNorm.includes(refNorm);
      if (!verbatim && it.confidence?.source_references?.level === "green") {
        it.confidence.source_references.level = "orange";
        it.confidence.source_references.explanation =
          "opinion_reference is not a verbatim quote of the opinion";
      }
    }

    // 6. Page-reference validation: drop out-of-range pages and downgrade
    // source_references when page references are claimed but none are in range.
    const briefPageCount = Number(briefRow.page_count) || 0;
    for (const it of issues) {
      const claimed = Array.isArray(it.brief_pdf_pages) ? it.brief_pdf_pages.length : 0;
      it.brief_pdf_pages = (Array.isArray(it.brief_pdf_pages) ? it.brief_pdf_pages : [])
        .map((n: any) => Number(n))
        .filter((n: number) => Number.isFinite(n) && n >= 1 && (!briefPageCount || n <= briefPageCount));
      if (
        claimed > 0 &&
        it.brief_pdf_pages.length === 0 &&
        it.confidence?.source_references?.level === "green"
      ) {
        it.confidence.source_references.level = "orange";
        it.confidence.source_references.explanation = "brief page references are out of range";
      }
    }

    if (issues.length === 0) {
      throw new Error("no issues classified");
    }

    const inTok = pass1.inTok + pass2.inTok;
    const outTok = pass1.outTok + pass2.outTok;
    const cost = estCost(inTok, outTok);
    const latency = Date.now() - started;

    // Dry-run: return the classified issues (with validated references) without
    // writing anything, so a benchmark can score accuracy against ground truth.
    if (dry_run) {
      return jsonBody({
        dry_run: true,
        model: MODEL,
        verified: true,
        input_tokens: inTok,
        output_tokens: outTok,
        cost,
        latency_ms: latency,
        rulings: issues.length,
        issues,
      });
    }

    const reviewNote = JSON.stringify({
      model: MODEL,
      verification: pass2.parsed?.summary ?? "",
      input_tokens: inTok,
      output_tokens: outTok,
      est_cost_usd: cost,
      latency_ms: latency,
    });

    // 7. Atomic save (advisory lock + inserts + complete mark) via RPC.
    const { error: saveErr } = await supabase.rpc("mio_brief_save_classification", {
      p_media_version_id: media_version_id,
      p_opinion_id: opinion_id,
      p_docket_no: docket_no,
      p_run_id: run_id ?? null,
      p_issues: issues,
      p_review_status: "complete",
      p_review_note: reviewNote,
    });
    if (saveErr) throw new Error(saveErr.message);

    await release();

    return jsonBody({
      model: MODEL,
      verified: true,
      input_tokens: inTok,
      output_tokens: outTok,
      cost,
      latency_ms: latency,
      rulings: issues.length,
      review_status: "complete",
    });
  } catch (err) {
    await release();
    const msg = err instanceof Error ? err.message : String(err);
    if (run_id) {
      await supabase
        .from("mio_tames_brief_run_item")
        .update({ status: "failed", error: msg, updated_at: new Date().toISOString() })
        .eq("run_id", run_id)
        .eq("media_version_id", media_version_id);
    }
    return jsonBody({ error: msg }, 500);
  }
});
