// Charts for the shared workbook.
//
// A chart is a part of its own (xl/charts/chartN.xml) pointed at by a drawing
// (xl/drawings/drawingN.xml) that the sheet anchors. The series read cells on
// the sheet, so the chart is live: correct a figure and the bar follows it.
//
// A chart is described in rows and columns rather than A1 refs, so the caller
// can place one while it is still building the rows and never has to count
// letters.

import { columnName, escapeXml } from "./xlsx-xml.js";

// Three shifts want three colours that stay apart for everyone: an orange, a
// teal and a deep blue differ in hue AND in lightness, so they survive both a
// colour-blind reader and a black-and-white printer. Grey is for metres a
// daily file never split, which are not a shift and shouldn't look like one.
export const SERIES_COLOURS = {
  morning: "E08A1E",
  afternoon: "2E8B8B",
  night: "3D5A8C",
  unsplit: "9AA7B0",
  single: "A85B00"
};

// A cell range as a chart wants it, sheet name and all:
// 'BBS Count'!$A$11:$A$17
export const chartRef = (sheetName, column, from, to) =>
  `'${String(sheetName).replace(/'/g, "''")}'!$${columnName(column)}$${from + 1}` +
  (to === undefined ? "" : `:$${columnName(column)}$${to + 1}`);

const textProps = (size = 900) =>
  `<c:txPr><a:bodyPr/><a:lstStyle/><a:p><a:pPr><a:defRPr sz="${size}"/></a:pPr>` +
  `<a:endParaRPr lang="en-AU"/></a:p></c:txPr>`;

const richText = (text, bold, size) =>
  `<c:rich><a:bodyPr/><a:lstStyle/>` +
  `<a:p><a:pPr><a:defRPr sz="${size}" b="${bold ? 1 : 0}"/></a:pPr>` +
  `<a:r><a:rPr lang="en-AU" sz="${size}" b="${bold ? 1 : 0}"/>` +
  `<a:t>${escapeXml(text)}</a:t></a:r></a:p></c:rich>`;

function seriesXml(sheetName, chart, series, index) {
  const cats = chart.cats;
  return (
    `<c:ser>` +
    `<c:idx val="${index}"/><c:order val="${index}"/>` +
    `<c:tx><c:strRef><c:f>${chartRef(sheetName, series.name.col, series.name.row)}</c:f></c:strRef></c:tx>` +
    `<c:spPr><a:solidFill><a:srgbClr val="${series.colour}"/></a:solidFill>` +
    `<a:ln><a:noFill/></a:ln></c:spPr>` +
    `<c:invertIfNegative val="0"/>` +
    `<c:cat><c:strRef><c:f>${chartRef(sheetName, cats.col, cats.from, cats.to)}</c:f></c:strRef></c:cat>` +
    `<c:val><c:numRef><c:f>` +
    chartRef(sheetName, series.values.col, series.values.from, series.values.to) +
    `</c:f></c:numRef></c:val>` +
    `</c:ser>`
  );
}

export function chartXml(sheetName, chart) {
  // Any two ids will do, so long as each axis names the other.
  const catAxis = 111111111;
  const valAxis = 222222222;
  const horizontal = chart.kind === "bar";
  const stacked = chart.stacked !== false && chart.series.length > 1;

  const axis = (id, pos, cross, extra) =>
    `<c:axId val="${id}"/>` +
    `<c:scaling><c:orientation val="minMax"/></c:scaling>` +
    `<c:delete val="0"/>` +
    `<c:axPos val="${pos}"/>` +
    extra +
    textProps() +
    `<c:crossAx val="${cross}"/>`;

  return (
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
    `<c:chartSpace xmlns:c="http://schemas.openxmlformats.org/drawingml/2006/chart"` +
    ` xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"` +
    ` xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">` +
    `<c:chart>` +
    `<c:title><c:tx>${richText(chart.title, true, 1100)}</c:tx><c:overlay val="0"/></c:title>` +
    `<c:autoTitleDeleted val="0"/>` +
    `<c:plotArea><c:layout/>` +
    `<c:barChart>` +
    `<c:barDir val="${horizontal ? "bar" : "col"}"/>` +
    `<c:grouping val="${stacked ? "stacked" : "clustered"}"/>` +
    `<c:varyColors val="0"/>` +
    chart.series.map((series, index) => seriesXml(sheetName, chart, series, index)).join("") +
    `<c:gapWidth val="${stacked ? 60 : 80}"/>` +
    // Stacked bars sit on top of each other; clustered ones beside.
    `<c:overlap val="${stacked ? 100 : -20}"/>` +
    `<c:axId val="${catAxis}"/><c:axId val="${valAxis}"/>` +
    `</c:barChart>` +
    `<c:catAx>${axis(catAxis, horizontal ? "l" : "b", valAxis, "")}</c:catAx>` +
    `<c:valAx>${axis(
      valAxis,
      horizontal ? "b" : "l",
      catAxis,
      `<c:majorGridlines/>` +
        `<c:title><c:tx>${richText("Metres", false, 900)}</c:tx><c:overlay val="0"/></c:title>` +
        `<c:numFmt formatCode="#,##0" sourceLinked="0"/>`
    )}</c:valAx>` +
    `</c:plotArea>` +
    // One series needs no legend: the title already says what the bars are.
    (chart.series.length > 1
      ? `<c:legend><c:legendPos val="b"/><c:overlay val="0"/>${textProps()}</c:legend>`
      : "") +
    `<c:plotVisOnly val="1"/><c:dispBlanksAs val="gap"/>` +
    `</c:chart>` +
    `<c:spPr><a:solidFill><a:srgbClr val="FFFFFF"/></a:solidFill>` +
    `<a:ln><a:solidFill><a:srgbClr val="D0D7DC"/></a:solidFill></a:ln></c:spPr>` +
    `</c:chartSpace>`
  );
}

// One drawing per sheet, holding every chart on it, each anchored to a block
// of cells so it moves and sizes with the grid.
export function drawingXml(charts) {
  return (
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
    `<xdr:wsDr xmlns:xdr="http://schemas.openxmlformats.org/drawingml/2006/spreadsheetDrawing"` +
    ` xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main">` +
    charts
      .map((chart, index) => {
        const { col, row } = chart.anchor;
        const size = chart.size || { cols: 9, rows: 18 };
        return (
          `<xdr:twoCellAnchor editAs="oneCell">` +
          `<xdr:from><xdr:col>${col}</xdr:col><xdr:colOff>0</xdr:colOff>` +
          `<xdr:row>${row}</xdr:row><xdr:rowOff>0</xdr:rowOff></xdr:from>` +
          `<xdr:to><xdr:col>${col + size.cols}</xdr:col><xdr:colOff>0</xdr:colOff>` +
          `<xdr:row>${row + size.rows}</xdr:row><xdr:rowOff>0</xdr:rowOff></xdr:to>` +
          `<xdr:graphicFrame macro="">` +
          `<xdr:nvGraphicFramePr>` +
          `<xdr:cNvPr id="${index + 2}" name="${escapeXml(chart.title)}"/>` +
          `<xdr:cNvGraphicFramePr/>` +
          `</xdr:nvGraphicFramePr>` +
          `<xdr:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/></xdr:xfrm>` +
          `<a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/chart">` +
          `<c:chart xmlns:c="http://schemas.openxmlformats.org/drawingml/2006/chart"` +
          ` xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"` +
          ` r:id="rId${index + 1}"/>` +
          `</a:graphicData></a:graphic>` +
          `</xdr:graphicFrame>` +
          `<xdr:clientData/>` +
          `</xdr:twoCellAnchor>`
        );
      })
      .join("") +
    `</xdr:wsDr>`
  );
}

// drawingN.xml needs a relationship per chart it frames.
export const drawingRels = (charts, firstChartNumber) =>
  `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
  `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
  charts
    .map(
      (_, index) =>
        `<Relationship Id="rId${index + 1}"` +
        ` Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/chart"` +
        ` Target="../charts/chart${firstChartNumber + index}.xml"/>`
    )
    .join("") +
  `</Relationships>`;
