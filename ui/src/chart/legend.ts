// Chart legend layout. The header line above a chart used to be drawn as one unbounded string at a fixed x, so in a
// narrow pane it ran under the price axis and off the edge of the canvas: "C 47,851.71 +0." with the percentage and
// the volume simply gone, and the top axis tick landing in the same corner as the indicator line.
//
// Shortening the line to make it fit would hide the problem, because the volume is one of the figures a reader is
// looking at. So the line wraps to the pane's plot width instead, and anything that still does not fit in the rows a
// pane can spare ends in an ellipsis with the whole line carried in the pane's hover text.

export type LegendRows = { rows: string[]; overflow: boolean };

/** Break one legend line into rows that fit `maxW`, splitting only between figures. The legend strings separate
 *  their figures with two or more spaces, so a number is never split across rows. At most `maxRows` rows come back;
 *  when the text does not fit, the last row ends in an ellipsis and `overflow` says so. */
export function wrapLegend(text: string, maxW: number, measure: (s: string) => number, maxRows = 2): LegendRows {
  const t = text.trim();
  if (!t) return { rows: [], overflow: false };
  const tokens = t.split(/\s{2,}/).filter(Boolean);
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
