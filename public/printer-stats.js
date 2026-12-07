// Printer stats: the roll formers' hourly output, turned into per-operator
// totals for each shift.
//
// Each line (E1–E5) exports a CSV of metres run per hour per operator. A shift
// is read off the hour band and belongs to the day it starts on, so a day's
// night shift runs past midnight: each line needs two days of CSV, the chosen
// day's last two hours plus the next day's first six.

export const LINES = ["E1", "E2", "E3", "E4", "E5"];

// Whole-hour shift bands, so every row of the CSV lands in exactly one shift
// and the totals reconcile against the file. (The job log's own shifts change
// at 5:45 and 1:30; these are rounded to the hour to match the data.)
// In the order the day runs, now that a day's night is the one that starts
// that evening: morning, afternoon, then night out the other side of midnight.
export const SHIFT_BANDS = [
  { key: "morning", label: "Morning", hint: "6am–2pm" },
  { key: "afternoon", label: "Afternoon", hint: "2pm–10pm" },
  { key: "night", label: "Night", hint: "10pm–6am" }
];

// "No filter": every shift side by side, which is how the tab opens.
export const ALL_SHIFTS = "all";

// Everything a table needs for the shift or shifts on screen. With no filter
// that is the three bands as before; with one picked it is that column alone,
// re-ranked by it and without the operators who didn't work it — which is the
// whole point of picking one. Kept here, not in the renderer, so the shared
// workbook narrows by exactly the same rule.
export function narrowSummary(summary, shiftKey) {
  const index = SHIFT_BANDS.findIndex((band) => band.key === shiftKey);
  if (index < 0) {
    return { ...summary, bands: SHIFT_BANDS, heldBack: 0 };
  }
  const pick = (rows) =>
    rows
      .map((row) => ({ name: row.name, values: [row.values[index]], unsplit: 0, total: row.values[index] }))
      .filter((row) => row.total > 0);
  return {
    operators: pick(summary.operators).sort((a, b) => b.total - a.total),
    // Lines stay in their own order, E1 through E5, rather than being ranked.
    lines: pick(summary.lines).sort((a, b) => a.name.localeCompare(b.name)),
    shiftTotals: [summary.shiftTotals[index]],
    grand: summary.shiftTotals[index],
    unsplitTotal: 0,
    dayTotalLines: [],
    // Metres from a day-total file belong to no shift, so a shift view leaves
    // them out. Saying how many keeps the figure from looking like a loss.
    heldBack: summary.unsplitTotal ?? 0,
    bands: [SHIFT_BANDS[index]]
  };
}

// Which shift an hour belongs to. A shift belongs to the day it starts on, the
// same way the job log dates one: the night shift of the 12th runs 10pm on the
// 12th through 6am on the 13th. `fromNextDay` marks rows read out of the
// following day's file, where only the first six hours count — they are the
// tail of this day's night.
export function shiftForHour(hour, fromNextDay) {
  if (!Number.isInteger(hour) || hour < 0 || hour > 23) {
    return null;
  }
  if (fromNextDay) {
    return hour < 6 ? "night" : null;
  }
  // Before 6am on the chosen day is the tail of the PREVIOUS day's night, and
  // belongs to that day's report.
  if (hour < 6) {
    return null;
  }
  if (hour < 14) {
    return "morning";
  }
  if (hour < 22) {
    return "afternoon";
  }
  return "night";
}

// Splits one CSV line, honouring quoted fields so a name with a comma survives.
function splitCsvLine(line) {
  const out = [];
  let value = "";
  let quoted = false;

  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i];
    if (quoted) {
      if (ch === '"') {
        if (line[i + 1] === '"') {
          value += '"';
          i += 1;
        } else {
          quoted = false;
        }
      } else {
        value += ch;
      }
    } else if (ch === '"') {
      quoted = true;
    } else if (ch === ",") {
      out.push(value);
      value = "";
    } else {
      value += ch;
    }
  }
  out.push(value);
  return out;
}

// "0-1" / "23-24" -> the hour it starts.
export function hourFromBand(value) {
  const match = String(value ?? "").trim().match(/^(\d{1,2})\s*-\s*\d{1,2}$/);
  if (!match) {
    return null;
  }
  const hour = Number(match[1]);
  return hour >= 0 && hour <= 23 ? hour : null;
}

const MONTHS = [
  "jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"
];

// A date out of a report cell, as a YYYY-MM-DD key, or null when the cell
// isn't one. Numeric forms are read day first (1/12/2026 is the 1st of
// December), which is how dates are written here — so a file is always worth
// a glance at the days it says it filled, which the upload message lists.
export function dateFromCell(value) {
  const text = String(value ?? "").trim();
  if (!text) {
    return null;
  }
  const pad = (n) => String(n).padStart(2, "0");
  const key = (year, month, day) => {
    if (month < 1 || month > 12 || day < 1 || day > 31) {
      return null;
    }
    const date = new Date(year, month - 1, day);
    // Rejects the 31st of a 30-day month rather than rolling it into the next.
    return date.getMonth() === month - 1 && date.getDate() === day
      ? `${date.getFullYear()}-${pad(month)}-${pad(day)}`
      : null;
  };

  const iso = text.match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})$/);
  if (iso) {
    return key(Number(iso[1]), Number(iso[2]), Number(iso[3]));
  }

  const dmy = text.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{2}|\d{4})$/);
  if (dmy) {
    const year = Number(dmy[3]);
    return key(year < 100 ? 2000 + year : year, Number(dmy[2]), Number(dmy[1]));
  }

  // "1 Dec 2026", "Dec 1 2026", "1 December 2026" — commas and ordinals and all.
  const named = text
    .toLowerCase()
    .replace(/(\d)(st|nd|rd|th)\b/g, "$1")
    .match(/^(?:\w+,\s*)?(?:(\d{1,2})\s+([a-z]+)|([a-z]+)\s+(\d{1,2}))[\s,]+(\d{4})$/);
  if (named) {
    const month = MONTHS.indexOf((named[2] ?? named[3]).slice(0, 3));
    if (month >= 0) {
      return key(Number(named[5]), month + 1, Number(named[1] ?? named[4]));
    }
  }
  return null;
}

// Operator names come through with doubled spaces ("Pema  Wangchuk"), which
// would otherwise split one person into two.
export function tidyName(value) {
  return String(value ?? "").replace(/\s+/g, " ").trim();
}

export function parseMetersCsv(text) {
  const lines = String(text ?? "")
    .split(/\r?\n/)
    .filter((line) => line.trim() !== "");
  if (lines.length === 0) {
    throw new Error("That file is empty.");
  }

  const header = splitCsvLine(lines[0]).map((h) => h.trim().toLowerCase());
  // The hourly export calls its first column "Column Name" and fills it with
  // hour bands; a weekly one puts a date there, or in a column of its own.
  const bandAt = header.findIndex((h) => h === "column name" || h === "hour");
  const dateAt = header.findIndex((h) => h === "date" || h === "day" || h === "shiftdate");
  const metresAt = header.findIndex((h) => h === "metersrun" || h === "metresrun");
  const operatorAt = header.findIndex((h) => h === "operator");
  const formerAt = header.findIndex((h) => h === "rollformer");

  if ((bandAt < 0 && dateAt < 0) || metresAt < 0 || operatorAt < 0) {
    throw new Error("Expected a header with Column Name (or Date), MetersRun and Operator.");
  }

  const rows = [];
  lines.slice(1).forEach((line) => {
    const cells = splitCsvLine(line);
    const metres = Number(String(cells[metresAt] ?? "").trim());
    const operator = tidyName(cells[operatorAt]);
    if (!Number.isFinite(metres) || !operator) {
      return;
    }
    // One cell can hold either; an hour band wins, since "0-1" is never a date.
    const hour = bandAt >= 0 ? hourFromBand(cells[bandAt]) : null;
    const dateKey =
      (dateAt >= 0 ? dateFromCell(cells[dateAt]) : null) ||
      (hour === null && bandAt >= 0 ? dateFromCell(cells[bandAt]) : null);
    if (hour === null && !dateKey) {
      return;
    }
    rows.push({
      // A row with an hour can be placed in a shift; one with only a date
      // can't, and is carried as that day's total instead.
      ...(hour === null ? {} : { hour }),
      ...(dateKey ? { dateKey } : {}),
      metres,
      operator,
      rollFormer: formerAt >= 0 ? tidyName(cells[formerAt]) : ""
    });
  });

  if (rows.length === 0) {
    throw new Error("No hourly or daily rows could be read from that file.");
  }
  return rows;
}

// A row the file dated but didn't give an hour for: it belongs to a day, but
// to no shift within it.
export const isDayTotalRow = (row) => row && row.dateKey && !Number.isInteger(row.hour);

// Roll the loaded files up into per-operator and per-line totals for each shift.
// `files` is { E1: { day: rows|null, next: rows|null }, … }.
export function summarise(files) {
  const operators = new Map();
  const lines = new Map();
  const shiftTotals = new Map(SHIFT_BANDS.map((s) => [s.key, 0]));
  // Metres from a file that gave a day but no hour: they count towards the day
  // and whoever ran them, but there is no honest way to put them in a shift.
  const unsplitBy = { operators: new Map(), lines: new Map() };
  let unsplitTotal = 0;
  const dayTotalLines = new Set();
  let grand = 0;

  const blankShifts = () => new Map(SHIFT_BANDS.map((s) => [s.key, 0]));
  const bump = (map, key, amount) => map.set(key, (map.get(key) ?? 0) + amount);

  LINES.forEach((line) => {
    const slots = files[line] || {};
    [
      ["day", false],
      ["next", true]
    ].forEach(([slot, fromNextDay]) => {
      const rows = slots[slot];
      if (!Array.isArray(rows)) {
        return;
      }
      rows.forEach((row) => {
        if (isDayTotalRow(row)) {
          // Already filed under the day the file named, so it is only ever
          // this day's — never the tail of the night before it.
          if (fromNextDay) {
            return;
          }
          if (!operators.has(row.operator)) {
            operators.set(row.operator, blankShifts());
          }
          if (!lines.has(line)) {
            lines.set(line, blankShifts());
          }
          bump(unsplitBy.operators, row.operator, row.metres);
          bump(unsplitBy.lines, line, row.metres);
          dayTotalLines.add(line);
          unsplitTotal += row.metres;
          grand += row.metres;
          return;
        }
        const shift = shiftForHour(row.hour, fromNextDay);
        if (!shift) {
          return;
        }
        if (!operators.has(row.operator)) {
          operators.set(row.operator, blankShifts());
        }
        if (!lines.has(line)) {
          lines.set(line, blankShifts());
        }
        operators.get(row.operator).set(shift, operators.get(row.operator).get(shift) + row.metres);
        lines.get(line).set(shift, lines.get(line).get(shift) + row.metres);
        shiftTotals.set(shift, shiftTotals.get(shift) + row.metres);
        grand += row.metres;
      });
    });
  });

  const toRows = (map, unsplitMap) =>
    [...map.entries()]
      .map(([name, shifts]) => {
        const values = SHIFT_BANDS.map((s) => shifts.get(s.key));
        const unsplit = unsplitMap.get(name) ?? 0;
        return {
          name,
          values,
          unsplit,
          total: values.reduce((a, b) => a + b, 0) + unsplit
        };
      })
      // Biggest producer first — who did what is the point of the table.
      .sort((a, b) => b.total - a.total);

  return {
    operators: toRows(operators, unsplitBy.operators),
    lines: toRows(lines, unsplitBy.lines).sort((a, b) => a.name.localeCompare(b.name)),
    shiftTotals: SHIFT_BANDS.map((s) => shiftTotals.get(s.key)),
    // What came from day-total files, and which lines they were.
    unsplitTotal,
    dayTotalLines: [...dayTotalLines].sort(),
    grand
  };
}

// A day's own figures, from its file and the following day's: its 6am–10pm,
// plus the night it starts, which needs the next day's midnight–6am to finish.
// `rowsFor(dateKey)` hands back { line: rows } for a day, or {} when that day
// has nothing loaded.
export function summariseDay(dateKey, rowsFor) {
  const own = rowsFor(dateKey) || {};
  const after = rowsFor(nextDay(dateKey)) || {};
  // Narrowed to one line, or to all of them: the same maths either way, so a
  // line's own figures can never drift from the day's.
  const slots = (keep) =>
    Object.fromEntries(
      LINES.map((line) => [
        line,
        keep.includes(line) ? { day: own[line] ?? null, next: after[line] ?? null } : { day: null, next: null }
      ])
    );
  const summary = summarise(slots(LINES));
  return {
    dateKey,
    summary,
    // Each roll former on its own, for the shared report. Lines that ran
    // nothing are left out rather than printed as a row of dashes.
    byLine: LINES.map((line) => ({ line, summary: summarise(slots([line])) })).filter(
      (entry) => entry.summary.grand > 0
    ),
    // Without the next day's file the night stops at midnight, and saying so
    // is the difference between a short night and a wrong one.
    partialNight: LINES.every((line) => !after[line]),
    loaded: LINES.some((line) => Boolean(own[line]))
  };
}

// The chosen day and the one after it, each totalled on its own.
export function summariseDays(dateKey, rowsFor) {
  return [summariseDay(dateKey, rowsFor), summariseDay(nextDay(dateKey), rowsFor)];
}

// --- The tab ----------------------------------------------------------------

const STORE_PREFIX = "screwcount.printerStats.";

let elements = {};
let userKey = "anon";
let pendingSlot = null;

// A CSV is a day's file, so it is stored under that day — not under "the slot
// I happened to drop it in". Changing the date then shows that date's own
// files, every other day stays saved, and the file loaded as one day's "next
// day" is already there when you go to that day.
// { "2026-11-12": { E1: {name, rows}, … }, … }
const emptyState = () => ({ workDate: "", days: {}, shift: ALL_SHIFTS });

// Days are small (a few hundred hourly rows), but they are kept forever
// otherwise; the oldest go first once there are more than this.
const MAX_DAYS = 60;

let state = emptyState();

function storeKey() {
  return `${STORE_PREFIX}${userKey}`;
}

function persist() {
  try {
    localStorage.setItem(storeKey(), JSON.stringify(state));
  } catch {
    // Storage unavailable, or the day's files are too big for it — the stats
    // just won't still be here after a reload.
  }
}

function restore() {
  state = emptyState();
  try {
    const raw = localStorage.getItem(storeKey());
    if (!raw) {
      return;
    }
    const stored = JSON.parse(raw);
    if (!stored || typeof stored !== "object") {
      return;
    }
    state.workDate = typeof stored.workDate === "string" ? stored.workDate : "";
    // An unknown shift (an older save, or a band since renamed) falls back to
    // showing them all rather than an empty tab.
    state.shift =
      stored.shift === ALL_SHIFTS || SHIFT_BANDS.some((band) => band.key === stored.shift)
        ? stored.shift
        : ALL_SHIFTS;

    if (stored.days && typeof stored.days === "object") {
      Object.entries(stored.days).forEach(([dateKey, lines]) => {
        LINES.forEach((line) => {
          const entry = lines?.[line];
          if (entry && Array.isArray(entry.rows)) {
            setFile(dateKey, line, { name: String(entry.name ?? ""), rows: entry.rows });
          }
        });
      });
      return;
    }

    // Anything saved before files were filed by date: the "day" slot was the
    // chosen day's file and "next" the day after's, so put them there.
    LINES.forEach((line) => {
      const slot = stored.files?.[line];
      if (!slot) {
        return;
      }
      [["day", state.workDate], ["next", nextDay(state.workDate)]].forEach(([key, dateKey]) => {
        const entry = slot[key];
        if (dateKey && entry && Array.isArray(entry.rows)) {
          setFile(dateKey, line, { name: String(entry.name ?? ""), rows: entry.rows });
        }
      });
    });
  } catch {
    state = emptyState();
  }
}

const filesOn = (dateKey) => state.days[dateKey] || null;

const fileOn = (dateKey, line) => filesOn(dateKey)?.[line] || null;

function setFile(dateKey, line, entry) {
  if (!dateKey) {
    return;
  }
  if (!state.days[dateKey]) {
    state.days[dateKey] = {};
  }
  if (entry) {
    state.days[dateKey][line] = entry;
  } else {
    delete state.days[dateKey][line];
    if (Object.keys(state.days[dateKey]).length === 0) {
      delete state.days[dateKey];
    }
  }
  // Keep the newest days; an old one nobody has opened in months isn't worth
  // failing a save over.
  const keys = Object.keys(state.days).sort();
  while (keys.length > MAX_DAYS) {
    delete state.days[keys.shift()];
  }
}

// summarise() reads a line's rows; the stored files carry their name alongside,
// so the rows are unwrapped here for both the tab and the report.
const rowsFor = (dateKey) =>
  Object.fromEntries(LINES.map((line) => [line, fileOn(dateKey, line)?.rows ?? null]));

// Every day that has at least one file, newest first.
export function loadedDays() {
  return Object.keys(state.days)
    .filter((dateKey) => Object.keys(state.days[dateKey]).length > 0)
    .sort((a, b) => b.localeCompare(a));
}

// Which days the shared report covers. Given the Charts tab's period it is
// every day in it that has figures, so the printer stats line up with the jobs
// beside them instead of being whatever day this tab happened to be left on.
// A day can have figures without a file of its own — its night runs into the
// next day's file — so each loaded day's eve is a candidate too.
function daysInRange(startKey, endKey) {
  const candidates = new Set();
  loadedDays().forEach((dateKey) => {
    candidates.add(dateKey);
    candidates.add(shiftDay(dateKey, -1));
  });
  return [...candidates]
    .filter((dateKey) => dateKey && dateKey >= startKey && dateKey <= endKey)
    .sort();
}

// What the tab holds, for the shared report: the days it covers, the totals
// they come to, and which files they were read from. With a period from the
// Charts tab the report follows that; without one it is the day on the tab.
export function getPrinterSnapshot(startKey = "", endKey = "") {
  const days =
    startKey && endKey
      ? daysInRange(startKey, endKey).map((dateKey) => summariseDay(dateKey, rowsFor))
      : summariseDays(state.workDate, rowsFor);

  // Only the files the figures above were actually read from, which for a
  // day's night includes the morning of the day after it.
  const seen = new Set();
  const files = [];
  days
    .filter((day) => day.summary.grand > 0)
    .forEach((day) => {
      [day.dateKey, nextDay(day.dateKey)].forEach((dateKey) => {
        LINES.forEach((line) => {
          const loaded = fileOn(dateKey, line);
          const label = loaded ? `${line} · ${dayLabel(dateKey)} · ${loaded.name}` : "";
          if (label && !seen.has(label)) {
            seen.add(label);
            files.push(label);
          }
        });
      });
    });

  return {
    workDate: state.workDate,
    days,
    // The workbook follows the picker, so the sheet reads like the tab did.
    shift: state.shift,
    files
  };
}

export function setPrinterStatsUser(uid) {
  const next = uid || "anon";
  if (next === userKey) {
    return;
  }
  userKey = next;
  restore();
}

function escapeHtml(value) {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

const fmt = (metres) =>
  metres.toLocaleString(undefined, { minimumFractionDigits: 1, maximumFractionDigits: 1 });

// The day after the chosen one, as YYYY-MM-DD — where the night shift finishes.
export function shiftDay(dateKey, delta) {
  const match = String(dateKey ?? "").match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!match) {
    return "";
  }
  const date = new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
  date.setDate(date.getDate() + delta);
  const pad = (n) => String(n).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

export function nextDay(dateKey) {
  const match = String(dateKey ?? "").match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!match) {
    return "";
  }
  const date = new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
  date.setDate(date.getDate() + 1);
  const pad = (n) => String(n).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

function dayLabel(dateKey) {
  const match = String(dateKey ?? "").match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!match) {
    return "";
  }
  const date = new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
  return date.toLocaleDateString(undefined, { weekday: "short", day: "numeric", month: "short" });
}

function setStatus(message, tone = "hint") {
  elements.printerStatus.textContent = message;
  elements.printerStatus.className =
    tone === "warning" || tone === "success" ? `hint ${tone}` : "hint";
}

async function loadFile(file, line, dateKey) {
  if (!file || !dateKey) {
    return;
  }
  try {
    const rows = parseMetersCsv(await file.text());
    const dated = rows.filter((row) => row.dateKey);

    // A weekly file says which day each figure belongs to, so it fills those
    // days itself and the slot it was dropped on doesn't come into it.
    if (dated.length > 0) {
      const byDay = new Map();
      dated.forEach((row) => {
        if (!byDay.has(row.dateKey)) {
          byDay.set(row.dateKey, []);
        }
        byDay.get(row.dateKey).push(row);
      });
      const days = [...byDay.keys()].sort();
      days.forEach((key) => setFile(key, line, { name: file.name, rows: byDay.get(key) }));
      // Land on the last day it filled, so its figures are on screen rather
      // than whichever day the tab happened to be showing.
      state.workDate = days[days.length - 1];
      persist();
      renderPrinterStats();

      const noHours = dated.every((row) => !Number.isInteger(row.hour));
      const span =
        days.length === 1
          ? dayLabel(days[0])
          : `${dayLabel(days[0])} to ${dayLabel(days[days.length - 1])}`;
      setStatus(
        `${line} · ${file.name}: ${days.length} day${days.length === 1 ? "" : "s"}, ${span}.` +
          (noHours
            ? " Day totals only — the file has no hours, so these can't be split by shift."
            : ""),
        "success"
      );
      return;
    }

    setFile(dateKey, line, { name: file.name, rows });
    persist();
    renderPrinterStats();
    // The file is this day's whole day; the hours that fall in its own shifts
    // are everything from 6am, the rest finishing the previous day's night.
    const own = rows.filter((row) => shiftForHour(row.hour, false)).length;
    setStatus(
      `${line} · ${file.name}: ${rows.length} hourly rows, ${own} in ${dayLabel(dateKey)}'s own shifts.`,
      "success"
    );
  } catch (error) {
    console.error(error);
    setStatus(`${file.name}: ${error.message}`, "warning");
  }
}

function clearSlot(line, dateKey) {
  setFile(dateKey, line, null);
  persist();
  renderPrinterStats();
}

function renderSlots() {
  const nextKey = nextDay(state.workDate);
  const wrap = elements.printerSlots;
  wrap.innerHTML = "";

  LINES.forEach((line) => {
    const card = document.createElement("div");
    card.className = "line-card";

    const name = document.createElement("div");
    name.className = "line-name";
    name.textContent = line;
    card.appendChild(name);

    // Each line takes two days: the night shift it starts carries into the next.
    [
      ["day", state.workDate],
      ["next", nextKey]
    ].forEach(([slot, dateKey]) => {
      const loaded = fileOn(dateKey, line);
      const box = document.createElement("div");
      box.className = loaded ? "line-slot is-loaded" : "line-slot";

      const label = document.createElement("div");
      label.className = "line-slot-label";
      label.textContent = dateKey ? dayLabel(dateKey) : slot === "day" ? "Chosen day" : "Next day";

      // Only the loaded file's name goes here; an empty slot says it with the
      // date above and the button below.
      const hint = document.createElement("div");
      hint.className = "line-slot-note";
      hint.textContent = loaded ? loaded.name : "";

      const button = document.createElement("button");
      button.type = "button";
      button.className = "entry-action";
      button.textContent = loaded ? "Replace" : "Upload CSV";
      button.addEventListener("click", () => {
        pendingSlot = { line, dateKey };
        elements.printerFileInput.click();
      });

      box.append(label, hint, button);

      if (loaded) {
        const clear = document.createElement("button");
        clear.type = "button";
        clear.className = "entry-remove";
        clear.textContent = "Clear";
        clear.addEventListener("click", () => clearSlot(line, dateKey));
        box.appendChild(clear);
      }

      card.appendChild(box);
    });

    wrap.appendChild(card);
  });
}

function table(caption, rows, firstHeading, totals, grand, bands) {
  const head =
    `<tr><th>${escapeHtml(firstHeading)}</th>` +
    bands.map((s) => `<th>${escapeHtml(s.label)}<span>${escapeHtml(s.hint)}</span></th>`).join("") +
    `<th>Total</th></tr>`;

  const body =
    rows.length > 0
      ? rows
          .map(
            (row) =>
              `<tr><td>${escapeHtml(row.name)}</td>` +
              row.values.map((v) => `<td>${v > 0 ? fmt(v) : "—"}</td>`).join("") +
              `<td class="is-total">${fmt(row.total)}</td></tr>`
          )
          .join("")
      : `<tr><td class="is-none" colspan="${bands.length + 2}">Nobody on this shift.</td></tr>`;

  const foot =
    `<tr class="is-foot"><td>All</td>` +
    totals.map((v) => `<td>${v > 0 ? fmt(v) : "—"}</td>`).join("") +
    `<td class="is-total">${grand > 0 ? fmt(grand) : "—"}</td></tr>`;

  return (
    `<div class="stats-block">` +
    `<h3 class="section-subtitle">${escapeHtml(caption)}</h3>` +
    `<div class="stats-scroll"><table class="stats-table">${head}${body}${foot}</table></div>` +
    `</div>`
  );
}

// The chips, and which one is on.
function renderShiftFilter() {
  const wrap = elements.printerShiftFilter;
  if (!wrap) {
    return;
  }
  wrap.querySelectorAll("[data-printer-shift]").forEach((chip) => {
    chip.setAttribute("aria-pressed", String(chip.dataset.printerShift === state.shift));
  });
}

const shiftName = (key) => SHIFT_BANDS.find((band) => band.key === key)?.label ?? "";

function renderResults() {
  const days = state.workDate ? summariseDays(state.workDate, rowsFor) : [];
  const showing = days
    .map((day) => ({ ...day, summary: narrowSummary(day.summary, state.shift) }))
    // With a shift picked, a day that ran nothing on it drops out entirely
    // rather than showing an empty table — unless it has metres that belong to
    // no shift, which still need saying.
    .filter((day) => day.summary.grand > 0 || day.summary.heldBack > 0);

  if (showing.length === 0) {
    const picked = shiftName(state.shift);
    elements.printerResults.innerHTML = `<p class="entry-empty">${
      !state.workDate
        ? "Pick a day, then upload a line's CSV."
        : picked
          ? `Nothing ran on the ${escapeHtml(picked.toLowerCase())} shift of ${escapeHtml(
              dayLabel(state.workDate)
            )}.`
          : `Nothing loaded for ${escapeHtml(dayLabel(state.workDate))} yet.`
    }</p>`;
    return;
  }

  // The night's tail lives in the next day's file, so the warning only means
  // something while the night is on screen.
  const nightShowing = state.shift === ALL_SHIFTS || state.shift === "night";

  elements.printerResults.innerHTML = showing
    .map(({ dateKey, partialNight, summary }) => {
      const heading = dayLabel(dateKey);
      // A weekly file gives a day but no hour, so those metres sit in the
      // Total and the shift columns stay empty. Said plainly, because an empty
      // shift column otherwise reads as "nothing ran".
      const dayTotals = summary.unsplitTotal > 0
        ? `<span>${escapeHtml(summary.dayTotalLines.join(", "))} came from a daily file — ` +
          `day totals only, no hours to split by shift</span>`
        : "";
      // Metres held out of a shift view because they belong to no shift.
      const held = summary.heldBack > 0
        ? `<span>${fmt(summary.heldBack)} m from a daily file isn't shown on a single shift</span>`
        : "";
      return (
        `<section class="day-block">` +
        `<h3 class="day-block-title">${escapeHtml(heading)}` +
        // Its night can't be finished without the following day's file, so the
        // figure is only the evening half and must not read as a full night.
        (partialNight && nightShowing ? `<span>night to midnight only</span>` : "") +
        dayTotals +
        held +
        `</h3>` +
        table("Metres per operator", summary.operators, "Operator", summary.shiftTotals, summary.grand, summary.bands) +
        table("Metres per line", summary.lines, "Line", summary.shiftTotals, summary.grand, summary.bands) +
        `</section>`
      );
    })
    .join("");
}

// The days that have files, so a day's work can be found again instead of
// being guessed at in the date box.
function renderLoadedDays() {
  const list = elements.printerDays;
  if (!list) {
    return;
  }
  const days = loadedDays();
  if (days.length === 0) {
    list.innerHTML = `<p class="entry-empty">No days loaded yet.</p>`;
    return;
  }

  list.innerHTML = days
    .map((dateKey) => {
      const count = Object.keys(state.days[dateKey] || {}).length;
      return (
        `<button type="button" class="sb-day${dateKey === state.workDate ? " is-active" : ""}" ` +
        `data-printer-day="${escapeHtml(dateKey)}">` +
        `<strong>${escapeHtml(dayLabel(dateKey))}</strong>` +
        `<span>${count} line${count === 1 ? "" : "s"}</span>` +
        `</button>`
      );
    })
    .join("");

  list.querySelectorAll("[data-printer-day]").forEach((button) => {
    button.addEventListener("click", () => {
      state.workDate = button.dataset.printerDay;
      persist();
      renderPrinterStats();
    });
  });
}

export function renderPrinterStats() {
  elements.printerDate.value = state.workDate;
  renderSlots();
  renderShiftFilter();
  renderResults();
  renderLoadedDays();
}

export function initPrinterStats(els) {
  elements = els;

  elements.printerDate.addEventListener("change", () => {
    state.workDate = elements.printerDate.value;
    persist();
    renderPrinterStats();
  });

  elements.printerFileInput.addEventListener("change", () => {
    const file = elements.printerFileInput.files?.[0];
    const target = pendingSlot;
    elements.printerFileInput.value = "";
    pendingSlot = null;
    if (file && target) {
      loadFile(file, target.line, target.dateKey);
    }
  });

  elements.printerShiftFilter?.querySelectorAll("[data-printer-shift]").forEach((chip) => {
    chip.addEventListener("click", () => {
      state.shift = chip.dataset.printerShift;
      persist();
      renderPrinterStats();
    });
  });

  // Clears the day on screen, not the lot: every other day stays where it is.
  elements.printerClearButton.addEventListener("click", () => {
    if (!state.workDate || !state.days[state.workDate]) {
      return;
    }
    if (!window.confirm(`Clear the files loaded for ${dayLabel(state.workDate)}?`)) {
      return;
    }
    delete state.days[state.workDate];
    persist();
    renderPrinterStats();
    setStatus(`Cleared ${dayLabel(state.workDate)}.`);
  });

  restore();
}
