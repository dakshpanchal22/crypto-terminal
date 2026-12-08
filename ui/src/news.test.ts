import { describe, expect, it } from "vitest";
import { ago, baseOf, Headline, mentions, merge, parseRss2Json, parseUtc } from "./news";

const h = (title: string, time: number, link = "https://x.com/" + title): Headline => ({ source: "S", title, link, time });

describe("parse", () => {
  it("treats rss2json dates as UTC", () => {
    expect(parseUtc("2026-12-08 11:59:29")).toBe(Date.UTC(2026, 11, 8, 11, 59, 29));
    expect(parseUtc("nonsense")).toBeNaN();
  });
  it("parses items and drops bad ones", () => {
    const j = {
      status: "ok",
      items: [
        { title: " Good ", link: "https://a.com/1", pubDate: "2026-12-08 10:00:00" },
        { title: "", link: "https://a.com/2", pubDate: "2026-12-08 10:00:00" },
        { title: "Bad link", link: "javascript:alert(1)", pubDate: "2026-12-08 10:00:00" },
        { title: "Bad date", link: "https://a.com/3", pubDate: "x" },
      ],
    };
    const r = parseRss2Json("CoinDesk", j);
    expect(r).toHaveLength(1);
    expect(r[0].title).toBe("Good");
    expect(r[0].source).toBe("CoinDesk");
  });
  it("returns empty on error payloads", () => {
    expect(parseRss2Json("X", { status: "error" })).toEqual([]);
    expect(parseRss2Json("X", null)).toEqual([]);
  });
});

describe("filter and merge", () => {
  it("matches coin names as whole words", () => {
    expect(mentions("Bitcoin hits new high", "BTCUSDT")).toBe(true);
    expect(mentions("Ether ETF inflows", "ETHUSDT")).toBe(true);
    expect(mentions("A solution for fees", "SOLUSDT")).toBe(false);
    expect(mentions("Solana outage", "SOLUSDT")).toBe(true);
    expect(mentions("PEPE rallies", "PEPEUSDT")).toBe(true);
  });
  it("baseOf strips quote", () => expect(baseOf("ethusdt")).toBe("ETH"));
  it("sorts newest first", () => {
    const m = merge([[h("A", 1), h("B", 3)], [h("C", 2)]]);
    expect(m.map((x) => x.title)).toEqual(["B", "C", "A"]);
  });
  it("removes repeats by link", () => {
    const m = merge([[h("One", 2, "https://l1")], [h("Two", 3, "https://l1")]]);
    expect(m.map((x) => x.title)).toEqual(["Two"]);
  });
  it("removes repeats by title, case-insensitive", () => {
    const m = merge([[h("Same", 2, "https://l1")], [h("same", 1, "https://l2")]]);
    expect(m.map((x) => x.title)).toEqual(["Same"]);
  });
});

describe("ago", () => {
  const now = 10_000_000_000;
  it("formats", () => {
    expect(ago(now - 10_000, now)).toBe("just now");
    expect(ago(now - 5 * 60000, now)).toBe("5m ago");
    expect(ago(now - 3 * 3600000, now)).toBe("3h ago");
    expect(ago(now - 72 * 3600000, now)).toBe("3d ago");
    expect(ago(now + 5000, now)).toBe("just now");
  });
});
