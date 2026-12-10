// Chart legend layout. The header line above a chart used to be drawn as one unbounded string at a fixed x, so in a
// narrow pane it ran under the price axis and off the edge of the canvas: "C 47,851.71 +0." with the percentage and
// the volume simply gone, and the top axis tick landing in the same corner as the indicator line.
//
// Shortening the line to make it fit would hide the problem, because the volume is one of the figures a reader is
// looking at. So the line wraps to the pane's plot width instead, and anything that still does not fit in the rows a
// pane can spare ends in an ellipsis with the whole line carried in the pane's hover text.

export type LegendRows = { rows: string[]; overflow: boolean };

/** The figures in a legend line. They are separated by two or more spaces, so a number is never split across rows. */
const figures = (t: string): string[] => t.split(/\s{2,}/).filter(Boolean);

/** Packs figures into rows no wider than `maxW`, never splitting one. A figure too wide on its own goes in alone. */
function pack(tokens: string[], maxW: number, measure: (s: string) => number): string[] {
  const rows: string[] = [];
  let row = "";
  for (const tok of tokens) {
    const next = row ? `${row}  ${tok}` : tok;
    // A row is never left empty for a figure that is too wide on its own: it goes in alone and the row after it
    // starts clean, because dropping a number is worse than a row that runs a few pixels long.
    if (!row || measure(next) <= maxW) { row = next; continue; }
    rows.push(row);
    row = tok;
  }
  if (row) rows.push(row);
  return rows;
}

/** Break one legend line into rows that fit `maxW`, splitting only between figures. The legend strings separate
 *  their figures with two or more spaces, so a number is never split across rows. At most `maxRows` rows come back;
 *  when the text does not fit, the last row ends in an ellipsis and `overflow` says so. */
export function wrapLegend(text: string, maxW: number, measure: (s: string) => number, maxRows = 2): LegendRows {
  const t = text.trim();
  if (!t) return { rows: [], overflow: false };
  const rows = pack(figures(t), maxW, measure);
  if (rows.length <= maxRows) return { rows, overflow: false };
  const kept = rows.slice(0, maxRows);
  let last = kept[maxRows - 1];
  while (last.length > 1 && measure(`${last}...`) > maxW) {
    const cut = last.lastIndexOf("  ");
    if (cut <= 0) break;
    last = last.slice(0, cut);
  }
  kept[maxRows - 1] = `${last}...`;
  return { rows: kept, overflow: true };
}

/** An indicator line laid out for a pane, and what had to give when it did not fit. */
export type IndicatorLegend = LegendRows & {
  /** Figures left out on purpose, by name, so the pane can say why they are missing. */
  dropped: string[];
  /** Figures not shown at all because even the reduced line was too long, counted rather than ellipsized. */
  hiddenFigures: number;
};

/** The indicator line, laid out the same way as the price line and with the same rule behind it: grow the rows it
 *  needs, and if it still does not fit, drop something on purpose and say so. Ellipsizing a figure ("EMA50
 *  48,530.85...") hides a number the reader was looking at and gives them no way to know what it was; "BB hidden:
 *  pane too narrow" is something a visitor can reason about.
 *
 *  Order of retreat: rows up to `maxRows`, then the pair named in `dropPrefixes` (the Bollinger band, which is two
 *  figures and the least load-bearing of them at a glance), then, only if the line is still too long, a count of the
 *  figures not shown. The whole line stays in the pane's hover text in every case. */
export function wrapIndicator(
  text: string,
  maxW: number,
  measure: (s: string) => number,
  maxRows: number,
  dropPrefixes: string[] = ["BB up", "BB lo"],
): IndicatorLegend {
  const t = text.trim();
  if (!t) return { rows: [], overflow: false, dropped: [], hiddenFigures: 0 };
  const all = figures(t);
  if (pack(all, maxW, measure).length <= maxRows) return { rows: pack(all, maxW, measure), overflow: false, dropped: [], hiddenFigures: 0 };

  const isDropped = (f: string) => dropPrefixes.some((p) => f === p || f.startsWith(`${p} `));
  const kept = all.filter((f) => !isDropped(f));
  const dropped = all.filter(isDropped).map((f) => f.slice(0, f.lastIndexOf(" ")));
  // The marker names the family that went missing, not every figure: "BB hidden" reads, "BB up, BB lo hidden" does not.
  const families = [...new Set(dropPrefixes.map((p) => p.split(" ")[0]))].join("/");
  const marker = `${families} hidden: pane too narrow`;
  if (dropped.length === 0) {
    // Nothing here was allowed to go, so the only honest thing left is a count.
    const rows = pack(all, maxW, measure);
    const head = rows.slice(0, Math.max(1, maxRows - 1));
    const hiddenFigures = all.length - figures(head.join("  ")).length;
    return { rows: [...head, `${hiddenFigures} more figure${hiddenFigures === 1 ? "" : "s"}: hover`], overflow: true, dropped, hiddenFigures };
  }

  // The marker gets the last row to itself, because a reader has to be told the pair went missing; the figures it
  // displaced are counted in the same breath when there is no room for both.
  const keptRows = pack(kept, maxW, measure);
  const room = Math.max(0, maxRows - 1);
  const head = keptRows.slice(0, room);
  const hiddenFigures = kept.length - figures(head.join("  ")).length;
  // One tail row, and it always names the pair: a reader who sees the Bollinger band missing is told it is missing
  // because the pane is narrow, not left to wonder whether it is off or broken. The count joins it when the figures
  // the marker displaced did not fit either.
  const tail = hiddenFigures === 0 ? marker : `${families} hidden, ${hiddenFigures} more figure${hiddenFigures === 1 ? "" : "s"}: hover`;
  return { rows: [...head, tail], overflow: hiddenFigures > 0, dropped, hiddenFigures };
}
