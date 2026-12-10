import { json, uid } from "@/lib/format";

/* Agent-builder draft <-> AgentSpec payload. Same rules as the previous console. */
export const CALLBACK_PRESETS = [
  ["validate", "before_tool", "validate_args_schema", "Validate tool arguments against the API schema"],
  ["guard", "before_model", "guardrail_policy", "Screen inputs with the guardrail policy (prompt-injection keywords)"],
  ["pii", "after_tool", "redact_pii", "Redact emails, card numbers and IDs from tool results"],
];

export function newBuilder() {
  return { name: "", goal: "", pattern: "single", sequential: false, steps: [], rules: [], channel: "chat", confidence: "",
    callbacks: { validate: true, guard: true, pii: true }, keywords: "", notes: "", max_llm_calls: 25, from: null };
}

export function skeleton(schema) {
  const out = {}, props = (schema || {}).properties || {};
  for (const k of (schema || {}).required || []) {
    const t = (props[k] || {}).type;
    out[k] = t === "integer" || t === "number" ? 0 : t === "boolean" ? false : t === "array" ? [] : "";
  }
  return out;
}

export function stepFromTool(t, mode = "model") {
  return { key: uid(), capability_id: t.capability_id, tool: t.tool, mode, args: mode === "fixed" ? json(skeleton(t.input_schema)) : "{}",
    instruction: t.description || t.tool, approval: false };
}

export function stepIds(steps) {
  const seen = {};
  return steps.map((s) => { const base = s.tool.replace(/[^A-Za-z0-9_]/g, "_"); seen[base] = (seen[base] || 0) + 1; return seen[base] > 1 ? `${base}_${seen[base]}` : base; });
}

export function builderPayload(b) {
  const ids = stepIds(b.steps);
  const steps = b.steps.map((s, i) => {
    let args; try { args = JSON.parse(s.args || "{}"); } catch { throw new Error(`Step ${i + 1}: arguments are not valid JSON`); }
    return { step_id: ids[i], kind: "tool_call", capability_id: s.capability_id, tool_name: s.tool, instruction: s.instruction || s.tool,
      arguments: args, argument_mode: s.mode, depends_on: b.sequential && i ? [ids[i - 1]] : [] };
  });
  const callbacks = CALLBACK_PRESETS.filter(([k]) => b.callbacks[k]).map(([, hook, kind]) => ({ hook, kind, params: kind === "guardrail_policy" ? { policy_id: "default" } : {} }));
  const words = b.keywords.split(",").map((w) => w.trim()).filter(Boolean);
  if (words.length) callbacks.push({ hook: "before_model", kind: "block_keywords", params: { keywords: words } });
  const coerce = (v) => (v === "" ? v : !isNaN(Number(v)) ? Number(v) : v === "true" ? true : v === "false" ? false : v);
  return {
    name: b.name.trim(), author_notes: b.notes,
    plan: { plan_id: `plan_ui_${uid().slice(0, 12)}`, goal: b.goal.trim(), steps },
    runtime: { pattern: b.pattern, max_llm_calls: Number(b.max_llm_calls) || 25, callbacks,
      tool_policy: { require_approval_before: b.steps.map((s, i) => (s.approval ? ids[i] : null)).filter(Boolean),
        confidence_threshold: b.confidence === "" ? null : Number(b.confidence), approval_channel: b.channel,
        rules: b.rules.filter((r) => r.fact).map((r, i) => ({ name: `rule_${i + 1}`, tools: [r.tool || ids[0]], effect: r.effect, reason: r.reason,
          when: [{ fact: r.fact, op: r.op, value: r.op === "in" ? String(r.value).split(",").map((x) => coerce(x.trim())) : coerce(r.value) }] })) } },
  };
}

export function builderFromSpec(spec) {
  const tp = spec.runtime.tool_policy || {}, gate = new Set(tp.require_approval_before || []), cbs = spec.runtime.callbacks || [];
  return { name: spec.name, goal: spec.goal, pattern: spec.runtime.pattern, from: `${spec.name} (v${spec.version})`,
    sequential: spec.steps.some((s) => (s.depends_on || []).length),
    steps: spec.steps.filter((s) => s.kind === "tool_call").map((s) => ({ key: uid(), capability_id: s.capability_id, tool: s.tool_name || "", mode: s.argument_mode || "fixed",
      args: json(s.arguments || {}), instruction: s.instruction, approval: gate.has(s.step_id) })),
    rules: (tp.rules || []).map((r) => ({ key: uid(), tool: (r.tools || [])[0] || "", fact: (r.when[0] || {}).fact || "", op: (r.when[0] || {}).op || "gt",
      value: Array.isArray((r.when[0] || {}).value) ? r.when[0].value.join(",") : (r.when[0] || {}).value ?? "", effect: r.effect, reason: r.reason || "" })),
    channel: tp.approval_channel || "chat", confidence: tp.confidence_threshold ?? "",
    callbacks: Object.fromEntries(CALLBACK_PRESETS.map(([k, , kind]) => [k, cbs.some((c) => c.kind === kind)])),
    keywords: ((cbs.find((c) => c.kind === "block_keywords") || {}).params || {}).keywords?.join(", ") || "",
    notes: "", max_llm_calls: spec.runtime.max_llm_calls || 25 };
}
