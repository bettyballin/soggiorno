/**
 * Local OCR of the machine-readable zone (MRZ) of passports and ID cards: tesseract.js (pure JS/WASM,
 * runs inside the Node process, no binary, no network) with an OCR-B model trained for MRZ fonts
 * (src/data/ocrb_int.traineddata, from github.com/Shreeshrii/tessdata_ocrb). A 1 600 px photo takes
 * 1–4 s on a laptop CPU. The MRZ carries name, document number, birth date, sex, nationality and expiry,
 * each protected by check digits (see mrz.js), so this is both the fastest and the most reliable path.
 */
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createWorker, PSM } from "tesseract.js";
import { parseMrz } from "../mrz.js";

const dataDir = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "data");
const WHITELIST = "ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789<";
let workerP = null, busy = Promise.resolve();

async function worker() {
  if (!workerP) workerP = (async () => {
    // errorHandler: without one, tesseract.js throws a failed read from its message handler as well, outside every
    // try/catch, and a single unreadable upload ends the whole server process
    const w = await createWorker("ocrb_int", 1, { langPath: dataDir, gzip: false, cacheMethod: "none", errorHandler: e => console.error("ocr: " + (e?.message || e)) });
    await w.setParameters({ tessedit_char_whitelist: WHITELIST, tessedit_pageseg_mode: PSM.SINGLE_BLOCK, preserve_interword_spaces: "0" });
    return w;
  })().catch(e => { workerP = null; throw e; });
  return workerP;
}
/** Load the model once at start-up so the first guest does not pay for it. */
export const ocrWarmUp = () => worker().catch(e => console.error("ocr: " + e.message));
/** Stop the worker thread (tests; the server just exits). */
export async function ocrShutdown() { if (!workerP) return; const w = await workerP.catch(() => null); workerP = null; if (w) await w.terminate(); }

/** Width/height of a JPEG or PNG without decoding it (for the crop rectangles). */
export function imageSize(buf) {
  if (buf[0] === 0x89 && buf[1] === 0x50) return { width: buf.readUInt32BE(16), height: buf.readUInt32BE(20) };
  if (buf[0] === 0xff && buf[1] === 0xd8) {
    let i = 2;
    while (i < buf.length - 9) {
      if (buf[i] !== 0xff) { i++; continue; }
      const m = buf[i + 1], len = buf.readUInt16BE(i + 2);
      if (m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc) return { height: buf.readUInt16BE(i + 5), width: buf.readUInt16BE(i + 7) };
      i += 2 + len;
    }
  }
  return null;
}

/** Candidate MRZ line groups from raw OCR text: 3×30 (ID cards), 2×44 (passports), 2×36. */
export function mrzCandidates(text) {
  const lines = String(text).toUpperCase().split("\n").map(l => l.replace(/[^A-Z0-9<]/g, "")).filter(l => l.length >= 26 && l.includes("<"));
  const out = [];
  for (let i = 0; i < lines.length; i++) {
    if (i + 2 < lines.length && [lines[i], lines[i + 1], lines[i + 2]].every(l => l.length >= 26 && l.length <= 32)) out.push(lines.slice(i, i + 3).join("\n"));
    if (i + 1 < lines.length && [lines[i], lines[i + 1]].every(l => l.length >= 40 && l.length <= 46)) out.push(lines.slice(i, i + 2).join("\n"));
    if (i + 1 < lines.length && [lines[i], lines[i + 1]].every(l => l.length >= 33 && l.length <= 38)) out.push(lines.slice(i, i + 2).join("\n"));
  }
  return out;
}

/**
 * Read the MRZ from a photo (JPEG/PNG buffer). Tries the whole picture, then the lower part where the
 * MRZ sits, then sparse-text mode. Returns { parsed, mrz, ms } with parsed = null when nothing verifiable
 * was found; a parse with all check digits right ends the search early.
 */
export async function readMrz(buffer) {
  const t0 = Date.now();
  const size = imageSize(buffer);
  const attempts = [{}];
  if (size) attempts.push({ rectangle: { left: 0, top: Math.round(size.height * 0.45), width: size.width, height: Math.round(size.height * 0.55) } });
  attempts.push({ psm: PSM.SPARSE_TEXT });
  const run = async () => {
    const w = await worker();
    let best = null;
    for (const a of attempts) {
      if (a.psm !== undefined) await w.setParameters({ tessedit_pageseg_mode: a.psm });
      let text = "";
      try { ({ data: { text } } = await w.recognize(buffer, a.rectangle ? { rectangle: a.rectangle } : {})); } catch (e) { console.error("ocr: " + e.message); }
      if (a.psm !== undefined) await w.setParameters({ tessedit_pageseg_mode: PSM.SINGLE_BLOCK });
      for (const cand of mrzCandidates(text)) {
        const p = parseMrz(cand);
        if (p && (!best || (p.mrz_valid && !best.parsed.mrz_valid))) best = { parsed: p, mrz: cand };
        if (best?.parsed.mrz_valid) return best;
      }
    }
    return best;
  };
  // one recognition at a time: the WASM worker is single-threaded anyway
  const result = busy.then(run, run); busy = result.catch(() => {});
  const r = await result;
  return { parsed: r?.parsed || null, mrz: r?.mrz || null, ms: Date.now() - t0 };
}
