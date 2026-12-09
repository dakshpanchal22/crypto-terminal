import { describe, expect, it } from "vitest";
import { briefFilename, briefRows, pdfSafe } from "./exporters";
import type { BriefPayload } from "./news";

const brief = (over: Partial<BriefPayload> = {}): BriefPayload => ({
  model: "meta/llama-4-scout-17b-16e-instruct",
  generated: Date.UTC(2026, 11, 9, 14, 5, 0),
  items: [{ id: 0, source: "Decrypt", title: "ETF inflows", published: 1 }],
  parsed: true,
  report: {
    overview: "ETFs took in money.",
    themes: [{ name: "ETF demand", evidence: "$632M", ids: [0] }],
    stories: [{ id: 0, whatHappened: "Inflows", whyItMatters: "Demand", whatToWatch: "Next week" }],
    marketRead: { bias: "bullish", confidence: "medium", horizon: "weeks", reasoning: "Flows", risks: "Regulation" },
    limits: "Cannot see full articles.",
  },
  raw: null,
  error: null,
  ...over,
});

describe("brief rows", () => {
  it("carries the model label and every section", () => {
    const rows = briefRows(brief());
    const sections = new Set(rows.map((r) => r.section));
    for (const s of ["meta", "overview", "theme", "story", "forward read", "limits"]) expect(sections.has(s)).toBe(true);
    expect(rows.find((r) => r.item === "Label")?.detail).toMatch(/Not advice/);
    expect(rows.find((r) => r.section === "forward read" && r.item === "Bias")?.detail).toBe("bullish (confidence medium, horizon weeks)");
  });
  it("still produces rows for an unparsed answer", () => {
    const rows = briefRows(brief({ parsed: false, report: null, raw: "prose answer" }));
    expect(rows.some((r) => r.section === "unparsed" && r.detail === "prose answer")).toBe(true);
  });
});

describe("file names and text safety", () => {
  it("stamps the file name", () => {
    expect(briefFilename("pdf", Date.UTC(2026, 11, 9, 14, 5, 9))).toBe("krypto-shesha-news-brief-2026-12-09T14-05-09.pdf");
  });
  it("replaces characters the PDF font cannot show instead of dropping them", () => {
    expect(pdfSafe("a \u2019 b \u20ac c")).toBe("a ' b ? c");
    expect(pdfSafe("\u2022 bullet \u2014 dash \u201cquote\u201d \u2026")).toBe("- bullet - dash \"quote\" ...");
    expect(pdfSafe("plain ascii")).toBe("plain ascii");
  });
});
