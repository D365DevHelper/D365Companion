// The one icon set: 16x16, 1.5 stroke, currentColor. Each icon is a list of path data (no markup strings, no innerHTML).
// Glyphs are hand-drawn in the style of Lucide (ISC); keep this the only icon source.
export const ICONS = {
  plus: ["M8 3v10", "M3 8h10"],
  x: ["M4 4l8 8", "M12 4l-8 8"],
  "chevron-down": ["M4 6l4 4 4-4"],
  "chevron-right": ["M6 4l4 4-4 4"],
  "arrow-left": ["M13 8H3", "M7 4L3 8l4 4"],
  search: ["M7 12.5a5.5 5.5 0 1 0 0-11 5.5 5.5 0 0 0 0 11z", "M11 11l3.5 3.5"],
  gear: ["M2 4.5h12", "M2 11.5h12", "M5.5 2.5v4", "M10.5 9.5v4"], // settings: two sliders (the old sun-like glyph read as a theme switch)
  grip: ["M6 3.5h.01", "M10 3.5h.01", "M6 8h.01", "M10 8h.01", "M6 12.5h.01", "M10 12.5h.01"],
  columns: ["M2.5 3h11v10h-11z", "M6.2 3v10", "M9.8 3v10"],
  more: ["M3 8h.01", "M8 8h.01", "M13 8h.01"],
  copy: ["M5.5 5.5h7v8h-7z", "M3.5 10.5v-8h7"],
  external: ["M9 3h4v4", "M13 3L7.5 8.5", "M11 9.5v3h-8v-8h3"],
  folder: ["M2 4.5h4l1.5 1.5H14v6.5H2z"],
  target: ["M8 13a5 5 0 1 0 0-10 5 5 0 0 0 0 10z", "M8 8h.01", "M8 1v2M8 13v2M1 8h2M13 8h2"],
  download: ["M8 2v8", "M4.5 7L8 10.5 11.5 7", "M3 13.5h10"],
  upload: ["M8 10V2", "M4.5 5L8 1.5 11.5 5", "M3 13.5h10"],
  refresh: ["M13 8a5 5 0 1 1-1.5-3.5", "M13 2.5v3h-3"],
  check: ["M3 8.5l3.5 3.5L13 5"],
  form: ["M2.5 3h11v3.5h-11z", "M2.5 9.5h11V13h-11z"],
  table: ["M2.5 3h11v10h-11z", "M2.5 6.5h11", "M2.5 10h11", "M7 6.5V13"],
  database: ["M3 4c0-1.1 2.2-2 5-2s5 .9 5 2-2.2 2-5 2-5-.9-5-2z", "M3 4v8c0 1.1 2.2 2 5 2s5-.9 5-2V4", "M3 8c0 1.1 2.2 2 5 2s5-.9 5-2"],
};

const NS = "http://www.w3.org/2000/svg";

/** SVG element for an icon name; unknown names give an empty svg. */
export function icon(name, size = 16) {
  const svg = document.createElementNS(NS, "svg");
  svg.setAttribute("viewBox", "0 0 16 16");
  svg.setAttribute("width", size);
  svg.setAttribute("height", size);
  svg.setAttribute("aria-hidden", "true");
  svg.setAttribute("class", "icon");
  for (const d of ICONS[name] || []) {
    const p = document.createElementNS(NS, "path");
    p.setAttribute("d", d);
    svg.appendChild(p);
  }
  return svg;
}
