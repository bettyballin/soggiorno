#!/usr/bin/env node
/** Checks the configured AI endpoint: reachable, model present, vision capable, answers JSON. */
import { cfg } from "../src/config.js";
import { aiEnabled, aiStatus, isOllama, model, askJson } from "../src/integrations/ai.js";

if (!aiEnabled()) { console.log("AI is off (AI_PROVIDER empty). IDs are still read locally from the machine-readable zone; an AI would add reading of printed sides and recipe self-repair."); process.exit(0); }
console.log(`Provider: ${cfg.aiProvider}${isOllama() ? " (local Ollama)" : ""}   endpoint: ${cfg.aiBaseUrl || "default"}   model: ${model()}`);
const st = await aiStatus(true);
if (!st.ok) { console.log("✗ " + st.detail); process.exit(1); }
console.log("✓ endpoint reachable, model available");
if (isOllama()) {
  try {
    const r = await fetch(cfg.aiBaseUrl.replace(/\/v1\/?$/, "") + "/api/show", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ name: model() }) });
    const j = await r.json(); const caps = j.capabilities || [];
    console.log(caps.includes("vision") ? "✓ model has vision (can read ID photos)" : "✗ model has NO vision capability: pick qwen3-vl:8b, qwen3-vl:2b or gemma3:4b");
    if (j.details?.parameter_size) console.log(`  size ${j.details.parameter_size}, quantization ${j.details.quantization_level || "?"}`);
  } catch (e) { console.log("  (could not query /api/show: " + e.message + ")"); }
}
const t0 = Date.now();
try {
  const j = await askJson({ system: "Answer with JSON only.", prompt: 'Return {"ok": true, "city": "the capital of Italy"}', maxTokens: 200 });
  console.log(`✓ JSON answer in ${((Date.now() - t0) / 1000).toFixed(1)}s: ${JSON.stringify(j)}`);
} catch (e) { console.log("✗ model call failed: " + e.message); process.exit(1); }
console.log("All good. First image reads on CPU take 20–90 s; later ones are faster while the model stays loaded.");
