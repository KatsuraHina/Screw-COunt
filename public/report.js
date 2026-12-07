// The shared report: the Charts tab's jobs, the printer stats and the steel
// bay's cut breakdown, gathered into one workbook to send on.
//
// Everything here is plain data in, sheet definitions out, so the numbers can
// be checked without a browser.

import { ALL_SHIFTS, SHIFT_BANDS, narrowSummary } from "./printer-stats.js";
import { SERIES_COLOURS } from "./xlsx-chart.js";
import { downloadXlsx } from "./xlsx.js";

const SHIFT_LABELS = { morning: "Morning", afternoon: "Afternoon", night: "Night" };

const hours = (minutes) => (Number(minutes) || 0) / 60;

// The roster's name wins over the one stored on the job, so fixing a spelling
// fixes it everywhere the worker appears, past jobs included.
function crewNames(job, namesById) {
  const resolved = (job.assignedWorkerIds || []).map((id) => namesById.get(id)).filter(Boolean);
  if (resolved.length > 0) {
    return resolved;
  }
  const named = (job.assignedWorkers || []).map((worker) => worker?.name).filter(Boolean);
  if (named.length > 0) {
    return named;
  }
  return job.assignedToLabel ? [job.assignedToLabel] : [];
}

// A job's output counts for the whole crew, so each worker is credited with
// their share — the same split the Charts tab shows.
const perWorker = (job) => (Number(job.totalUnits) || 0) / Math.max(1, job.workerCount || 1);

const isWalls = (job) => job.jobType === "walls";

// Trusses and walls are counted in different units and read as different work,
// so each gets its own sheet rather than a Type column to filter on. The job
// number sits second, right after the date, because that is what gets looked up.
function jobsSheet(name, key, jobs, namesById, walls) {
  const header = [
    "Date",
    "Job number",
    "Shift",
    "Bench",
    "Crew",
    "Workers",
    ...(walls ? ["Screws", "Metres"] : ["Metres"]),
    walls ? "Screws per worker/hr" : "Metres per worker/hr",
    "Hidden"
  ];

  const rows = jobs.map((job) => {
    const crew = crewNames(job, namesById);
    return [
      { date: job.dayKey },
      job.jobNumber || "",
      SHIFT_LABELS[job.shift] || job.shift || "",
      job.benchNumber || "",
      crew.join(", "),
      crew.length || job.workerCount || "",
      ...(walls
        ? [Number(job.totalUnits) || 0, Number(job.metres) || 0]
        : [Number(job.totalUnits) || 0]),
      Number(job.rate) || 0,
      job.hidden ? "Hidden" : ""
    ];
  });

  if (rows.length === 0) {
    return {
      name,
      key,
      rows: [header, [`No ${walls ? "wall" : "truss"} jobs in this period.`]],
      boldRows: [0],
      headRows: [0]
    };
  }

  // Hidden jobs are listed but left out of the totals, the same as the charts.
  const visible = jobs.filter((job) => !job.hidden);
  const sum = (pick) => visible.reduce((total, job) => total + (Number(pick(job)) || 0), 0);
  const totals = [
    "Total",
    "",
    "",
    "",
    "",
    "",
    ...(walls ? [sum((job) => job.totalUnits), sum((job) => job.metres)] : [sum((job) => job.totalUnits)]),
    "",
    ""
  ];

  return { name, key, rows: [header, ...rows, totals], boldRows: [0, rows.length + 1], headRows: [0] };
}

// Per worker, over the same jobs. Hidden jobs are left out, as they are in the
// charts — hiding a job is how a mistake is taken out of the numbers.
export function workerTotals(jobs, workers) {
  const namesById = new Map(workers.map((worker) => [worker.id, worker.name]));
  const totals = new Map();

  const bucket = (key, name) => {
    if (!totals.has(key)) {
      totals.set(key, { name, jobs: 0, hours: 0, metres: 0, screws: 0, trussHours: 0, wallHours: 0 });
    }
    return totals.get(key);
  };

  jobs
    .filter((job) => !job.hidden)
    .forEach((job) => {
      const ids = (job.assignedWorkerIds || []).filter(Boolean);
      const named = (job.assignedWorkers || []).filter((worker) => worker?.id || worker?.name);
      const crew =
        ids.length > 0
          ? ids.map((id) => ({ key: id, name: namesById.get(id) || "(removed worker)" }))
          : named.length > 0
            ? named.map((worker) => ({ key: worker.id || worker.name, name: worker.name }))
            : [{ key: "__none__", name: "(no crew recorded)" }];

      crew.forEach(({ key, name }) => {
        const row = bucket(key, name);
        row.jobs += 1;
        row.hours += hours(job.netWorkedMinutes);
        if (isWalls(job)) {
          row.screws += perWorker(job);
          row.wallHours += hours(job.netWorkedMinutes);
        } else {
          row.metres += perWorker(job);
          row.trussHours += hours(job.netWorkedMinutes);
        }
      });
    });

  return [...totals.values()].sort((a, b) => b.metres + b.screws - (a.metres + a.screws));
}

function workersSheet(jobs, workers) {
  const rows = workerTotals(jobs, workers);
  // Hours are still what the rates are worked out from; they just aren't a
  // column any more.
  const header = ["Worker", "Jobs", "Metres", "Screws", "Metres/hr", "Screws/hr"];
  const body = rows.map((row) => [
    row.name,
    row.jobs,
    row.metres,
    row.screws,
    row.trussHours > 0 ? row.metres / row.trussHours : "",
    row.wallHours > 0 ? row.screws / row.wallHours : ""
  ]);
  const totals = [
    "All",
    rows.reduce((sum, row) => sum + row.jobs, 0),
    rows.reduce((sum, row) => sum + row.metres, 0),
    rows.reduce((sum, row) => sum + row.screws, 0),
    "",
    ""
  ];
  return {
    name: "Workers",
    key: "workers",
    rows: [header, ...body, totals],
    boldRows: [0, body.length + 1],
    headRows: [0]
  };
}

// Days with something in them, each kept apart, and narrowed to whichever
// shift the tab is showing — so the workbook reads like the tab it was
// exported from, each line's own figures narrowed by the same rule. The day
// after the chosen one can only have its night as far as midnight, so it says
// so rather than pretending to a full night.
const printerDays = (printer) => {
  const shift = printer?.shift ?? ALL_SHIFTS;
  return (printer?.days || [])
    .map((day) => ({
      ...day,
      summary: narrowSummary(day.summary || { operators: [], lines: [], shiftTotals: [], grand: 0 }, shift),
      byLine: (day.byLine || []).map((entry) => ({
        ...entry,
        summary: narrowSummary(entry.summary, shift)
      }))
    }))
    .filter((day) => day.summary.grand > 0 || day.summary.heldBack > 0)
    .map((day) => ({ ...day, byLine: day.byLine.filter((entry) => entry.summary.grand > 0) }));
};

// A short day label for a chart's category axis. The detail tables below keep
// real dates; a chart wants something readable along the bottom.
function shortDay(dayKey) {
  const [year, month, day] = String(dayKey ?? "").split("-").map(Number);
  if (!year || !month || !day) {
    return String(dayKey ?? "");
  }
  return new Date(year, month - 1, day).toLocaleDateString("en-AU", {
    weekday: "short",
    day: "numeric",
    month: "short"
  });
}

// Add up one of a day's tables (operators, or lines) across every day on the
// sheet, so the period can be read in one table instead of day by day.
function totalUp(days, which) {
  const byName = new Map();
  days.forEach((day) => {
    (day.summary?.[which] || []).forEach((row) => {
      if (!byName.has(row.name)) {
        byName.set(row.name, {
          name: row.name,
          values: row.values.map(() => 0),
          unsplit: 0,
          total: 0
        });
      }
      const into = byName.get(row.name);
      row.values.forEach((value, index) => {
        into.values[index] += value;
      });
      into.unsplit += row.unsplit ?? 0;
      into.total += row.total;
    });
  });
  return [...byName.values()];
}

// The shift the printer figures were taken under, for the heading that says so.
const printerShiftLabel = (printer) =>
  SHIFT_BANDS.find((band) => band.key === printer?.shift)?.label ?? "";

function printerSheet(printer) {
  const rows = [];
  const bold = [];
  const heads = [];
  const bands = [];
  const days = printerDays(printer);
  const shiftLabel = printerShiftLabel(printer);
  const nightShowing = !shiftLabel || printer?.shift === "night";

  if (days.length === 0) {
    rows.push([
      shiftLabel
        ? `Nothing ran on the ${shiftLabel.toLowerCase()} shift of the days loaded.`
        : "No CSVs loaded on the Printer stats tab."
    ]);
    return { name: "Printer stats", key: "printer", rows, boldRows: bold };
  }

  // Say which shift these figures are, so a filtered sheet is never mistaken
  // for a whole day's.
  if (shiftLabel) {
    bold.push(rows.length);
    rows.push([`${shiftLabel} shift only`]);
  }

  // --- the period at a glance, and the charts drawn from it ----------------
  //
  // The day-by-day blocks further down are the detail; nobody can read a month
  // of them. These three tables put the same figures in one place, and each
  // one is what a chart beside it is plotted from — so the picture and the
  // numbers can never disagree.
  const charts = [];
  const bandsOn = days[0].summary.bands || SHIFT_BANDS;
  const anySplit = days.some((day) => (day.summary.unsplitTotal ?? 0) > 0);
  // Metres a daily file never broke into shifts get a column and a band of
  // their own, so a stacked bar still comes to the day's total.
  const columns = [...bandsOn.map((band) => band.label), ...(anySplit ? ["Not split"] : [])];
  const colourFor = (label) =>
    SERIES_COLOURS[String(label).toLowerCase()] ?? SERIES_COLOURS.unsplit;

  const figures = (entry) => [
    ...entry.values,
    ...(anySplit ? [entry.unsplit ?? 0] : []),
    entry.total
  ];

  // Lays out one summary table and hands back where its numbers landed, so a
  // chart can point at them.
  const summaryTable = (title, firstHeading, entries) => {
    if (rows.length > 0) {
      rows.push([]);
    }
    bold.push(rows.length);
    bands.push(rows.length);
    rows.push([title]);
    const headRow = rows.length;
    bold.push(headRow);
    heads.push(headRow);
    rows.push([firstHeading, ...columns, "Total"]);
    const firstRow = rows.length;
    entries.forEach((entry) => rows.push([entry.name, ...figures(entry)]));
    const lastRow = rows.length - 1;
    return { headRow, firstRow, lastRow };
  };

  // The three sit one under another in a band of rows kept clear for them,
  // right below the tables they are drawn from — where someone scrolling the
  // sheet will actually meet them, rather than parked off to the right.
  // Four columns is narrow in cells but wide on the page, these columns being
  // sized for job numbers and item names — and it fits a printed page.
  const CHART_SIZE = { cols: 4, rows: 18 };
  const pending = [];
  const plot = (title, at, kind) => {
    if (at.lastRow >= at.firstRow) {
      pending.push({ title, at, kind });
    }
  };

  const perDay = summaryTable(
    "Metres run per day",
    "Day",
    days.map((day) => ({
      name: shortDay(day.dateKey),
      values: day.summary.shiftTotals,
      unsplit: day.summary.unsplitTotal ?? 0,
      total: day.summary.grand
    }))
  );
  plot("Metres run per day", perDay, "col");

  const perLine = summaryTable("Metres run per line", "Line",
    totalUp(days, "lines").sort((a, b) => a.name.localeCompare(b.name)));
  plot("Metres run per line", perLine, "col");

  const perOperator = summaryTable("Metres run per operator", "Operator",
    totalUp(days, "operators").sort((a, b) => b.total - a.total));
  // Names are long, so the operators lie on their side where they have room.
  plot("Metres run per operator", perOperator, "bar");

  if (pending.length > 0) {
    rows.push([]);
    const anchorRow = rows.length;
    // Blank rows the charts sit on, so nothing below is covered up.
    for (let i = 0; i < pending.length * (CHART_SIZE.rows + 1); i += 1) {
      rows.push([]);
    }
    pending.forEach(({ title, at, kind }, index) => {
      charts.push({
        title,
        kind,
        stacked: columns.length > 1,
        anchor: { col: 0, row: anchorRow + index * (CHART_SIZE.rows + 1) },
        size: CHART_SIZE,
        cats: { col: 0, from: at.firstRow, to: at.lastRow },
        series: columns.map((label, column) => ({
          name: { col: column + 1, row: at.headRow },
          values: { col: column + 1, from: at.firstRow, to: at.lastRow },
          colour: columns.length > 1 ? colourFor(label) : SERIES_COLOURS.single
        }))
      });
    });
  }

  // A blank line between tables, but not between a day's heading and the
  // first table under it.
  let underHeading = false;
  const block = (title, entries, totalsRow, totalsLabel = "All") => {
    if (rows.length > 0 && !underHeading) {
      rows.push([]);
    }
    underHeading = false;
    bold.push(rows.length);
    heads.push(rows.length);
    rows.push([title, ...totalsRow.bands.map((band) => band.label), "Total"]);
    // A row carrying metres that belong to no shift can't put a nil in a shift
    // column: blank says "not known from this file", where 0 would say "ran
    // none that shift". A row with every metre placed keeps its honest zeroes.
    const cells = (values, unsplit) =>
      values.map((value) => (value === 0 && unsplit > 0 ? "" : value));
    entries.forEach((entry) =>
      rows.push([entry.name, ...cells(entry.values, entry.unsplit ?? 0), entry.total])
    );
    bold.push(rows.length);
    rows.push([
      totalsLabel,
      ...cells(totalsRow.shiftTotals, totalsRow.unsplitTotal ?? 0),
      totalsRow.grand
    ]);
  };

  if (days.length > 0) {
    rows.push([]);
    bold.push(rows.length);
    heads.push(rows.length);
    rows.push(["Day by day, line by line"]);
  }

  days.forEach((day) => {
    if (rows.length > 0) {
      rows.push([]);
    }
    bold.push(rows.length);
    bands.push(rows.length);
    // What the reader has to know about this day before reading its figures:
    // a night that stops at midnight, and metres that came from a daily file
    // and so sit in the Total with the shift columns empty.
    const caveats = [];
    if (day.partialNight && nightShowing) {
      caveats.push("night to midnight only");
    }
    if (day.summary.unsplitTotal > 0) {
      caveats.push(
        `${day.summary.dayTotalLines.join(", ")} from a daily file — day totals, no shift split`
      );
    }
    if (day.summary.heldBack > 0) {
      caveats.push(`${day.summary.heldBack.toFixed(2)} m from a daily file is not on any shift`);
    }
    rows.push([day.dateKey ? { date: day.dateKey } : "Day", caveats.join("; ")]);
    underHeading = true;

    // Each roll former on its own, with the operators who ran it.
    (day.byLine || []).forEach(({ line, summary }) => {
      block(line, summary.operators, summary, `${line} total`);
    });

    // Then the day across all five, operator by operator and line by line —
    // skipped when only one line ran, where it would repeat that line's block.
    if ((day.byLine || []).length > 1) {
      block("Every line · operator", day.summary.operators, day.summary);
      block("Every line · line", day.summary.lines, day.summary);
    }
  });

  if (printer.files?.length) {
    rows.push([]);
    bold.push(rows.length);
    heads.push(rows.length);
    // Second column: a long file name in the first would stretch it for every
    // table on the sheet.
    rows.push(["Files read", printer.files[0]]);
    printer.files.slice(1).forEach((file) => rows.push(["", file]));
  }

  return {
    name: "Printer stats",
    key: "printer",
    rows,
    boldRows: bold,
    headRows: heads,
    bandRows: bands,
    // Rows here are counted from the start of this section; buildReport moves
    // them to where the section lands on the sheet.
    charts
  };
}

function steelBaySheet(sheets) {
  const header = ["Date", "Cut by", "Job No.", "Dims", "Material", "Length", "Leftover", "Waste"];
  const body = [];

  sheets.forEach((day) => {
    (day.rows || []).forEach((row) => {
      body.push([
        { date: day.date },
        day.cutBy || "",
        row.jobNumber || "",
        row.dims || "",
        row.material || "",
        Number(row.length) || 0,
        Number(row.leftover) || 0,
        Number(row.waste) || 0
      ]);
    });
  });

  if (body.length === 0) {
    return {
      name: "Steel bay",
      key: "steelbay",
      rows: [header, ["No cut breakdown saved for these days."]],
      boldRows: [0],
      headRows: [0]
    };
  }

  const totals = [
    "Total",
    "",
    "",
    "",
    "",
    body.reduce((sum, row) => sum + row[5], 0),
    "",
    body.reduce((sum, row) => sum + row[7], 0)
  ];

  return {
    name: "Steel bay",
    key: "steelbay",
    rows: [header, ...body, totals],
    boldRows: [0, body.length + 1],
    headRows: [0]
  };
}

// The stock take, one row per item counted. The counts hold only item ids, so
// the catalogue is what turns them back into names — an item renamed since the
// count still reads correctly, which is the whole point of keeping the two
// apart.
function stockSheet(stock) {
  const header = [
    "Date", "Shift", "Group", "Item", "Unit", "Location",
    "Count", "Re-order point", "Below", "Note"
  ];
  const byId = new Map((stock.catalogue || []).map((item) => [item.id, item]));
  const body = [];

  // Newest shift first: the figures people want are the latest ones.
  (stock.counts || []).forEach((take) => {
    const entries = take.counts && typeof take.counts === "object" ? take.counts : {};
    // Catalogue order within a shift, so the rows read in rack order rather
    // than whatever order the object happens to hold.
    (stock.catalogue || []).forEach((item) => {
      const entry = entries[item.id];
      if (!entry) {
        return;
      }
      const qty = Number(entry.qty);
      const point = Number(item.reorderPoint);
      const hasQty = String(entry.qty ?? "").trim() !== "" && Number.isFinite(qty);
      const hasPoint = item.reorderPoint !== null && item.reorderPoint !== "" && Number.isFinite(point);
      body.push([
        { date: take.dayKey },
        shiftName(take.shift),
        item.group || "",
        item.name || "",
        item.unit || "",
        item.location || "",
        hasQty ? qty : String(entry.qty ?? ""),
        hasPoint ? point : "",
        hasQty && hasPoint && qty <= point ? "ORDER" : "",
        String(entry.note ?? "")
      ]);
    });
    // An item counted but no longer on the list still has to show up, or the
    // workbook quietly loses a figure someone wrote down.
    Object.keys(entries).forEach((id) => {
      if (byId.has(id)) {
        return;
      }
      const entry = entries[id];
      body.push([
        { date: take.dayKey },
        shiftName(take.shift),
        "",
        `Removed item (${id})`,
        "", "",
        numeric(entry?.qty),
        "", "",
        String(entry?.note ?? "")
      ]);
    });
  });

  if (body.length === 0) {
    return {
      name: "Stock take",
      key: "stock",
      rows: [header, ["No stock take recorded for these days."]],
      boldRows: [0],
      headRows: [0]
    };
  }

  // No totals row: counts of different items in different units don't add up.
  return { name: "Stock take", key: "stock", rows: [header, ...body], boldRows: [0], headRows: [0] };
}

// A figure typed into a box: a number if it reads as one, so the column adds
// up in Excel, and otherwise the text as typed rather than a silent 0.
function numeric(value) {
  const text = String(value ?? "").trim();
  if (text === "") {
    return "";
  }
  const number = Number(text);
  return Number.isFinite(number) ? number : text;
}

function shiftName(shift) {
  const name = String(shift ?? "");
  return name ? `${name.charAt(0).toUpperCase()}${name.slice(1)}` : "";
}

function summarySheet({ generatedAt, range, filters, jobs, printer, steelBay, stock }) {
  const visible = jobs.filter((job) => !job.hidden);
  const metres = visible.reduce(
    (sum, job) => sum + (isWalls(job) ? Number(job.metres) || 0 : Number(job.totalUnits) || 0),
    0
  );
  const screws = visible.reduce((sum, job) => sum + (isWalls(job) ? Number(job.totalUnits) || 0 : 0), 0);
  const cut = steelBay.reduce(
    (sum, day) => sum + (day.rows || []).reduce((d, row) => d + (Number(row.length) || 0), 0),
    0
  );
  const waste = steelBay.reduce(
    (sum, day) => sum + (day.rows || []).reduce((d, row) => d + (Number(row.waste) || 0), 0),
    0
  );

  // Built row by row rather than as one literal, so a row that doesn't apply
  // can be left out without the bold headings sliding off their lines.
  const rows = [];
  const boldRows = [];
  const headRows = [];
  const head = (text) => {
    boldRows.push(rows.length);
    headRows.push(rows.length);
    rows.push([text]);
  };
  const line = (label, value) => rows.push([label, value]);
  const gap = () => rows.push([]);

  head("BBS Count");
  line("Generated", generatedAt);
  line("Period", range.label);
  // Left out when the period already names the shift ("This shift — …").
  if (filters.shift) {
    line("Shift", filters.shift);
  }

  gap();
  head("Jobs");
  // Counted the way they are now sheeted: trusses and walls apart.
  line("Trusses", visible.filter((job) => !isWalls(job)).length);
  line("Metres", metres);
  line("Walls", visible.filter(isWalls).length);
  line("Screws", screws);

  gap();
  head("Printer stats");
  const days = printerDays(printer);
  const printerShift = printerShiftLabel(printer);
  if (printerShift) {
    line("Shift", `${printerShift} only`);
  }
  if (days.length === 0) {
    line("Metres run", printerShift ? `Nothing ran on the ${printerShift.toLowerCase()}` : "No CSVs loaded");
  }
  days.forEach((day) => {
    // Each day on its own, and its metres split across the shifts on the sheet.
    line(
      day.dateKey ? { date: day.dateKey } : "Day",
      day.partialNight && (!printerShift || printer?.shift === "night") ? "night to midnight only" : ""
    );
    day.summary.bands.forEach((band, index) => line(band.label, day.summary.shiftTotals[index]));
    line("Metres run", day.summary.grand);
  });

  gap();
  head("Steel bay");
  line("Days", steelBay.length);
  line("Cut (mm)", cut);
  line("Waste (mm)", waste);

  gap();
  head("Stock take");
  const takes = (stock && stock.counts) || [];
  line("Shifts counted", takes.length);
  if (takes.length > 0) {
    // The latest count is the one that says what to order now; the earlier
    // ones in the period are history, and summing them would be meaningless.
    const latest = takes[0];
    const entries = latest.counts && typeof latest.counts === "object" ? latest.counts : {};
    const low = (stock.catalogue || []).filter((item) => {
      const qty = Number(entries[item.id]?.qty);
      const point = Number(item.reorderPoint);
      return (
        String(entries[item.id]?.qty ?? "").trim() !== "" &&
        Number.isFinite(qty) &&
        item.reorderPoint !== null &&
        item.reorderPoint !== "" &&
        Number.isFinite(point) &&
        qty <= point
      );
    }).length;
    line("Latest count", `${shiftName(latest.shift)} ${latest.dayKey}`);
    line("Items counted", Object.keys(entries).length);
    line("At or below re-order", low);
  }

  // Row 0 is the report's own title, so it takes the band; the rest of the
  // headings in here are sub-headings of it.
  return {
    name: "Summary",
    key: "summary",
    freezeHeader: false,
    boldRows,
    rows,
    headRows: headRows.filter((row) => row > 0),
    bandRows: [0]
  };
}

// It all goes on one sheet: the summary at the top, then each section under
// its own heading, so the whole report reads top to bottom without anyone
// hunting through tabs.
export function buildReport(data) {
  const namesById = new Map((data.workers || []).map((worker) => [worker.id, worker.name]));
  const jobs = data.jobs || [];
  const sections = [
    summarySheet(data),
    jobsSheet("Trusses", "trusses", jobs.filter((job) => !isWalls(job)), namesById, false),
    jobsSheet("Walls", "walls", jobs.filter(isWalls), namesById, true),
    workersSheet(data.jobs, data.workers || []),
    printerSheet(data.printer),
    steelBaySheet(data.steelBay || []),
    stockSheet(data.stock || {})
  ];

  const rows = [];
  const boldRows = [];
  const charts = [];
  // Which rows are coloured, and how: a section heading sits on its strong
  // colour, its table headers on the pale one.
  const rowStyles = {};

  sections.forEach((section, index) => {
    // The summary leads with the report's own title, so it needs no heading of
    // its own; every section after it gets one, with a blank line above.
    if (index > 0) {
      rows.push([]);
      boldRows.push(rows.length);
      rowStyles[rows.length] = `band:${section.key}`;
      rows.push([section.name.toUpperCase()]);
    }
    const offset = rows.length;
    (section.boldRows || []).forEach((row) => boldRows.push(offset + row));
    (section.bandRows || []).forEach((row) => {
      rowStyles[offset + row] = `band:${section.key}`;
    });
    (section.headRows || []).forEach((row) => {
      rowStyles[offset + row] = `head:${section.key}`;
    });
    // A section's charts point at its own rows, which only now have a place on
    // the sheet — so every row in them moves by the same offset.
    (section.charts || []).forEach((chart) => {
      charts.push({
        ...chart,
        anchor: { ...chart.anchor, row: chart.anchor.row + offset },
        cats: { ...chart.cats, from: chart.cats.from + offset, to: chart.cats.to + offset },
        series: chart.series.map((series) => ({
          ...series,
          name: { ...series.name, row: series.name.row + offset },
          values: { ...series.values, from: series.values.from + offset, to: series.values.to + offset }
        }))
      });
    });
    section.rows.forEach((row) => rows.push(row));
  });

  return [{ name: "BBS Count", rows, boldRows, rowStyles, charts, freezeHeader: false }];
}

export function reportFilename(generatedKey) {
  return `bbs-count-${generatedKey}.xlsx`;
}

export function exportReport(data) {
  downloadXlsx(reportFilename(data.generatedKey), buildReport(data));
}
