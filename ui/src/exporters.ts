// Export the AI news brief to PDF and XLSX, in the browser, from the same data the panel shows.
// The files carry the model's own limits line and the "model output, not advice" label, so an exported
// report cannot be mistaken for a measured fact once it leaves the terminal.

import type { BriefPayload } from "./news";

export interface BriefRow { section: string; item: string; detail: string }

/** Flat rows for the spreadsheet and the PDF: one row per fact, section first. Pure, so it is tested. */
export function briefRows(b: BriefPayload): BriefRow[] {
  const rows: BriefRow[] = [];
  const r = b.report;
  rows.push({ section: "meta", item: "Model", detail: b.model || "unknown" });
  rows.push({ section: "meta", item: "Generated", detail: b.generated ? new Date(b.generated).toISOString() : "unknown" });
  rows.push({ section: "meta", item: "Headlines analysed", detail: String(b.items.length) });
  rows.push({ section: "meta", item: "Label", detail: "Model output from headlines and summaries only. Not advice, not a prediction stated as fact." });
  if (!r) {
    if (b.raw) rows.push({ section: "unparsed", item: "Model text", detail: b.raw });
    if (b.error) rows.push({ section: "error", item: "Error", detail: b.error });
    return rows;
  }
  rows.push({ section: "overview", item: "Overview", detail: r.overview });
  for (const t of r.themes) {
    rows.push({ section: "theme", item: t.name, detail: `${t.evidence}${t.ids.length ? ` [items ${t.ids.join(", ")}]` : ""}`.trim() });
  }
  for (const s of r.stories) {
    const ref = b.items.find((i) => i.id === s.id);
    const head = ref ? `${ref.title} (${ref.source})` : `item ${s.id}`;
    rows.push({ section: "story", item: head, detail: `What happened: ${s.whatHappened} | Why it matters: ${s.whyItMatters} | What to watch: ${s.whatToWatch}` });
  }
  if (r.marketRead) {
    const m = r.marketRead;
    rows.push({ section: "forward read", item: "Bias", detail: `${m.bias} (confidence ${m.confidence}, horizon ${m.horizon})` });
    rows.push({ section: "forward read", item: "Reasoning", detail: m.reasoning });
    rows.push({ section: "forward read", item: "Risks it named", detail: m.risks });
  }
  if (r.limits) rows.push({ section: "limits", item: "What the model could not support", detail: r.limits });
  return rows;
}

const stamp = (at: number) => new Date(at).toISOString().replace(/[:.]/g, "-").slice(0, 19);

export function briefFilename(kind: "pdf" | "xlsx", at = Date.now()): string {
  return `krypto-shesha-news-brief-${stamp(at)}.${kind}`;
}

/** jsPDF's built-in fonts are Latin-1 only. Common punctuation is transliterated; anything else becomes "?". */
export function pdfSafe(s: string): string {
  return String(s ?? "")
    .replace(/[\u2018\u2019\u201a\u201b]/g, "'")
    .replace(/[\u201c\u201d\u201e]/g, '"')
    .replace(/[\u2013\u2014\u2212]/g, "-")
    .replace(/\u2026/g, "...")
    .replace(/[\u2022\u00b7]/g, "-")
    .replace(/\u2192/g, "->")
    .replace(/[^\u0000-\u00ff]/g, "?");
}

export interface ExportResult { name: string; bytes: number }

function saveBlob(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}

/** One workbook: the brief, the stories, the themes, and the headlines the model was given. */
export async function downloadXlsx(b: BriefPayload): Promise<ExportResult> {
  const XLSX = await import("xlsx");
  const wb = XLSX.utils.book_new();
  const rows = briefRows(b);
  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(rows.map((r) => ({ Section: r.section, Item: r.item, Detail: r.detail }))), "Brief");
  const stories = (b.report?.stories ?? []).map((s) => {
    const ref = b.items.find((i) => i.id === s.id);
    return { Headline: ref?.title ?? `item ${s.id}`, Source: ref?.source ?? "", Published: ref?.published ? new Date(ref.published).toISOString() : "", "What happened": s.whatHappened, "Why it matters": s.whyItMatters, "What to watch": s.whatToWatch };
  });
  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(stories.length ? stories : [{ Headline: "no stories returned" }]), "Stories");
  const themes = (b.report?.themes ?? []).map((t) => ({ Theme: t.name, Evidence: t.evidence, Items: t.ids.join(", ") }));
  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(themes.length ? themes : [{ Theme: "no themes returned" }]), "Themes");
  const heads = b.items.map((i) => ({ Source: i.source, Published: new Date(i.published).toISOString(), Headline: i.title }));
  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(heads.length ? heads : [{ Headline: "no headlines" }]), "Headlines");
  const buf = XLSX.write(wb, { type: "array", bookType: "xlsx" }) as ArrayBuffer;
  const name = briefFilename("xlsx");
  saveBlob(new Blob([buf], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" }), name);
  return { name, bytes: buf.byteLength };
}

/** A readable A4 report with the same sections, the reasoning, and the model label on every page. */
export async function downloadPdf(b: BriefPayload): Promise<ExportResult> {
  const { jsPDF } = await import("jspdf");
  const doc = new jsPDF({ unit: "pt", format: "a4" });
  const W = doc.internal.pageSize.getWidth();
  const margin = 44;
  const bottom = doc.internal.pageSize.getHeight() - 46;
  let y = margin;

  const label = () => {
    doc.setFont("helvetica", "italic");
    doc.setFontSize(7.5);
    doc.setTextColor(120);
    doc.text(pdfSafe("Model output from headlines and summaries only. Not advice, not a prediction stated as fact."), margin, doc.internal.pageSize.getHeight() - 26);
    doc.text(pdfSafe(`page ${doc.getNumberOfPages()}`), W - margin, doc.internal.pageSize.getHeight() - 26, { align: "right" });
    doc.setTextColor(20);
  };
  const need = (h: number) => { if (y + h > bottom) { label(); doc.addPage(); y = margin; } };
  const para = (text: string, size = 9.5, bold = false) => {
    doc.setFont("helvetica", bold ? "bold" : "normal");
    doc.setFontSize(size);
    const lines = doc.splitTextToSize(pdfSafe(text), W - margin * 2) as string[];
    for (const ln of lines) { need(size + 4); doc.text(ln, margin, y); y += size + 3; }
  };
  const head = (text: string) => { y += 8; need(20); doc.setFont("helvetica", "bold"); doc.setFontSize(11.5); doc.text(pdfSafe(text.toUpperCase()), margin, y); y += 15; };

  doc.setFont("helvetica", "bold");
  doc.setFontSize(16);
  doc.text("Krypto Shesha - AI news brief", margin, y);
  y += 18;
  para(`Model: ${b.model || "unknown"} · generated ${b.generated ? new Date(b.generated).toISOString() : "unknown"} · ${b.items.length} headlines analysed`, 9);

  const r = b.report;
  if (!r) {
    if (b.raw) { head("Unparsed model text"); para(b.raw); }
    if (b.error) { head("Error"); para(b.error); }
  } else {
    head("Overview"); para(r.overview || "(none returned)");
    if (r.themes.length) { head("Themes"); for (const t of r.themes) para(`• ${t.name}: ${t.evidence}`, 9.5); }
    if (r.stories.length) {
      head("Per-story analysis");
      for (const s of r.stories) {
        const ref = b.items.find((i) => i.id === s.id);
        para(ref ? `${ref.title} - ${ref.source}` : `item ${s.id}`, 9.5, true);
        para(`What happened: ${s.whatHappened}`, 9);
        para(`Why it matters: ${s.whyItMatters}`, 9);
        para(`What to watch: ${s.whatToWatch}`, 9);
        y += 4;
      }
    }
    if (r.marketRead) {
      head("Forward read (model reading, not a forecast)");
      para(`${r.marketRead.bias} · confidence ${r.marketRead.confidence} · horizon ${r.marketRead.horizon}`, 10, true);
      para(`Reasoning: ${r.marketRead.reasoning}`, 9);
      para(`Risks it named: ${r.marketRead.risks}`, 9);
    }
    if (r.limits) { head("What the model could not support"); para(r.limits, 9); }
  }
  head("Headlines analysed");
  for (const i of b.items) para(`[${i.id}] ${i.source} - ${new Date(i.published).toISOString()} - ${i.title}`, 8.5);

  label();
  const blob = doc.output("blob") as Blob;
  const name = briefFilename("pdf");
  saveBlob(blob, name);
  return { name, bytes: blob.size };
}
