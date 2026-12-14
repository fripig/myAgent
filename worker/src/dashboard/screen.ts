// The session screen: one xterm.js terminal fed by `term` frames (design: "Raw terminal stream
// rendered by xterm.js"). It never takes keyboard input, always uses the terminal's own size, and
// shrinks its font to fit the panel width (scrolling sideways below the minimum size).

import { Terminal } from "@xterm/xterm";
import { fitFontSize, paletteColor, type ReadLine, type ReadRun, type ScreenFont, type ScreenGrid } from "./model.ts";

/** Horizontal padding of the screen container, in px (matches `.screen` in style.css). */
const PAD_X = 24;

export interface Screen {
  readonly term: Terminal;
  /** Clear the emulator and its scrollback, then size it. */
  reset(cols: number, rows: number): void;
  resize(cols: number, rows: number): void;
  /** Write output; `done` runs once xterm.js has parsed it. */
  write(bytes: Uint8Array, done?: () => void): void;
  /** Recompute the font size: fit the container's width in automatic mode, else the fixed size. */
  fit(): void;
  /** Automatic or a fixed size in px (see "Screen font size control"). */
  setFont(choice: ScreenFont): void;
  /** The font size in use now, in px. */
  fontSize(): number;
  /** The program has turned mouse reporting on. */
  mouseReporting(): boolean;
  /** Where the cells are on the page now. */
  grid(): ScreenGrid;
  /** Scroll the local scrollback; positive is towards newer output. */
  scrollLines(n: number): void;
  /** Scrollback and screen, cell by cell with styles, for the reading view. */
  readLines(): ReadLine[];
  /** The live screen's rows as text, trailing spaces removed, whatever the owner has scrolled to. */
  visibleRows(): string[];
  /** The text the owner has selected in the emulator, or "". */
  selection(): string;
}

const hex6 = (n: number) => `#${n.toString(16).padStart(6, "0")}`;

function cssVar(name: string): string {
  return getComputedStyle(document.documentElement).getPropertyValue(name).trim();
}

export function createScreen(container: HTMLElement, initialFont: ScreenFont = "auto"): Screen {
  let font = initialFont;
  const term = new Terminal({
    cols: 80,
    rows: 24,
    disableStdin: true,
    scrollback: 1000,
    cursorBlink: false,
    // While the program reports the mouse, xterm.js selects on a Mac only with Option held; the
    // page turns a Shift press into an Option press (see forcesSelection).
    macOptionClickForcesSelection: true,
    fontFamily: cssVar("--mono") || "monospace",
    fontSize: 12,
    theme: { background: cssVar("--bg"), foreground: cssVar("--text"), cursor: cssVar("--muted") },
  });
  term.open(container);

  const fit = () => {
    let size: number;
    if (font === "auto") {
      const width = Math.max(0, container.clientWidth - PAD_X);
      if (width === 0) return;
      size = fitFontSize(width, term.cols);
    } else size = font;
    if (term.options.fontSize !== size) term.options.fontSize = size;
  };
  const sizeTo = (cols: number, rows: number) => {
    if (cols > 0 && rows > 0 && (cols !== term.cols || rows !== term.rows)) term.resize(cols, rows);
    fit();
  };

  return {
    term,
    reset(cols, rows) {
      term.reset();
      term.clear();
      sizeTo(cols, rows);
    },
    resize: sizeTo,
    write: (bytes, done) => term.write(bytes, done),
    fit,
    setFont(choice) {
      font = choice;
      fit();
    },
    fontSize: () => term.options.fontSize ?? 12,
    mouseReporting: () => term.modes.mouseTrackingMode !== "none",
    grid() {
      const cells = (term.element?.querySelector(".xterm-screen") as HTMLElement | null) ?? container;
      const r = cells.getBoundingClientRect();
      return { left: r.left, top: r.top, cellWidth: r.width / term.cols, cellHeight: r.height / term.rows, cols: term.cols, rows: term.rows };
    },
    scrollLines: (n) => term.scrollLines(n),
    selection: () => term.getSelection(),
    visibleRows() {
      const buf = term.buffer.active;
      const rows: string[] = [];
      for (let y = buf.baseY; y < buf.baseY + term.rows; y++) rows.push(buf.getLine(y)?.translateToString(true) ?? "");
      return rows;
    },
    readLines() {
      const buf = term.buffer.active;
      const lines: ReadLine[] = [];
      let cell = buf.getNullCell();
      const defaultBg = cssVar("--bg"); // read once per call, not per reverse-video cell
      const defaultFg = cssVar("--text");
      for (let y = 0; y < buf.length; y++) {
        const line = buf.getLine(y);
        if (!line) continue;
        const runs: ReadRun[] = [];
        for (let x = 0; x < line.length; x++) {
          const c = line.getCell(x, cell);
          if (!c) continue;
          cell = c;
          if (c.getWidth() === 0) continue; // second half of a wide character
          const run: ReadRun = { text: c.getChars() || " " };
          let fg = c.isFgDefault() ? undefined : c.isFgPalette() ? paletteColor(c.getFgColor()) : hex6(c.getFgColor());
          let bg = c.isBgDefault() ? undefined : c.isBgPalette() ? paletteColor(c.getBgColor()) : hex6(c.getBgColor());
          if (c.isInverse()) [fg, bg] = [bg ?? defaultBg, fg ?? defaultFg];
          if (fg) run.fg = fg;
          if (bg) run.bg = bg;
          if (c.isBold()) run.bold = true;
          if (c.isItalic()) run.italic = true;
          if (c.isUnderline()) run.underline = true;
          runs.push(run);
        }
        lines.push({ wrapped: line.isWrapped, runs });
      }
      return lines;
    },
  };
}
