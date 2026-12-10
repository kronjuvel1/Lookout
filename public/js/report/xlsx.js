// A small XLSX writer: cells, styles, formulas, merged cells, frozen panes, conditional
// formatting, internal hyperlinks and native Excel charts (line, column, area).
// No dependencies, and no DOM or Node APIs, so the browser and the server share it.
//
//   const wb = new Workbook({ title: 'Report', creator: 'Lookout for i' });
//   const ws = wb.addSheet('Overview');
//   ws.set(1, 1, 'Hello', 'title');
//   ws.chart({ type: 'line', title: 'CPU', at: [14, 4], size: [8, 15], series: [...] });
//   const bytes = await wb.toBytes();   // Uint8Array, a complete .xlsx file

const enc = new TextEncoder();
const xml = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]))
  // Characters XML 1.0 does not allow at all.
  .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F￾￿]/g, '');
const HEAD = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';
const NS = {
  main: 'http://schemas.openxmlformats.org/spreadsheetml/2006/main',
  r: 'http://schemas.openxmlformats.org/officeDocument/2006/relationships',
  rel: 'http://schemas.openxmlformats.org/package/2006/relationships',
  c: 'http://schemas.openxmlformats.org/drawingml/2006/chart',
  a: 'http://schemas.openxmlformats.org/drawingml/2006/main',
  xdr: 'http://schemas.openxmlformats.org/drawingml/2006/spreadsheetDrawing',
};
const REL = {
  doc: 'http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument',
  core: 'http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties',
  app: 'http://schemas.openxmlformats.org/officeDocument/2006/relationships/extended-properties',
  sheet: 'http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet',
  styles: 'http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles',
  drawing: 'http://schemas.openxmlformats.org/officeDocument/2006/relationships/drawing',
  chart: 'http://schemas.openxmlformats.org/officeDocument/2006/relationships/chart',
};

/** Column number (1-based) to letters: 1 -> A, 27 -> AA. */
export function colName(n) {
  let s = '';
  for (; n > 0; n = Math.floor((n - 1) / 26)) s = String.fromCharCode(65 + ((n - 1) % 26)) + s;
  return s;
}
export const cellRef = (row, col, abs = false) => (abs ? `$${colName(col)}$${row}` : `${colName(col)}${row}`);
/** A sheet name as it must appear in a formula. */
export const sheetRef = (name) => `'${String(name).replace(/'/g, "''")}'`;
export const rangeRef = (sheet, r1, c1, r2, c2) => `${sheetRef(sheet)}!${cellRef(r1, c1, true)}:${cellRef(r2, c2, true)}`;

// ---------- styles ----------
/**
 * A style is a plain object: { font: { b, i, sz, color, name }, fill: 'RRGGBB', numFmt: '0.0',
 * align: { h, v, wrap, indent }, border: { b: 'RRGGBB', t: 'RRGGBB' } }.
 * Styles are registered by name and turned into the styles.xml tables on save.
 */
class Styles {
  constructor() {
    this.named = new Map();
    this.fonts = ['<font><sz val="11"/><color rgb="FF16181D"/><name val="Calibri"/><family val="2"/></font>'];
    this.fills = ['<fill><patternFill patternType="none"/></fill>', '<fill><patternFill patternType="gray125"/></fill>'];
    this.borders = ['<border><left/><right/><top/><bottom/><diagonal/></border>'];
    this.numFmts = [];
    this.xfs = ['<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>'];
    this.dxfs = [];
  }

  static font(f = {}) {
    return `<font>${f.b ? '<b/>' : ''}${f.i ? '<i/>' : ''}${f.u ? '<u/>' : ''}<sz val="${f.sz || 11}"/><color rgb="FF${f.color || '16181D'}"/><name val="${xml(f.name || 'Calibri')}"/><family val="2"/></font>`;
  }

  index(list, item) {
    let i = list.indexOf(item);
    if (i < 0) { list.push(item); i = list.length - 1; }
    return i;
  }

  numFmtId(code) {
    if (!code || code === 'General') return 0;
    const builtin = { 0: 1, '0.00': 2, '#,##0': 3, '#,##0.00': 4, '0%': 9, '0.00%': 10 };
    if (builtin[code] != null) return builtin[code];
    let f = this.numFmts.find((x) => x.code === code);
    if (!f) { f = { id: 164 + this.numFmts.length, code }; this.numFmts.push(f); }
    return f.id;
  }

  define(name, s) { this.named.set(name, this.xf(s)); return this; }

  xf(s = {}) {
    const fontId = this.index(this.fonts, Styles.font(s.font));
    const fillId = s.fill ? this.index(this.fills, `<fill><patternFill patternType="solid"><fgColor rgb="FF${s.fill}"/><bgColor indexed="64"/></patternFill></fill>`) : 0;
    const b = s.border || {};
    const side = (k, tag) => (b[k] ? `<${tag} style="${b.style || 'thin'}"><color rgb="FF${b[k]}"/></${tag}>` : `<${tag}/>`);
    const borderId = s.border ? this.index(this.borders, `<border>${side('l', 'left')}${side('r', 'right')}${side('t', 'top')}${side('b', 'bottom')}<diagonal/></border>`) : 0;
    const numFmtId = this.numFmtId(s.numFmt);
    const a = s.align;
    const align = a ? `<alignment${a.h ? ` horizontal="${a.h}"` : ''}${a.v ? ` vertical="${a.v}"` : ''}${a.wrap ? ' wrapText="1"' : ''}${a.indent ? ` indent="${a.indent}"` : ''}/>` : '';
    const x = `<xf numFmtId="${numFmtId}" fontId="${fontId}" fillId="${fillId}" borderId="${borderId}" xfId="0"${numFmtId ? ' applyNumberFormat="1"' : ''}${fontId ? ' applyFont="1"' : ''}${fillId ? ' applyFill="1"' : ''}${borderId ? ' applyBorder="1"' : ''}${align ? ' applyAlignment="1">' + align + '</xf>' : '/>'}`;
    return this.index(this.xfs, x);
  }

  id(name) {
    if (name == null) return 0;
    if (typeof name === 'object') return this.xf(name);
    if (!this.named.has(name)) throw new Error(`Unknown cell style "${name}"`);
    return this.named.get(name);
  }

  /** A differential format, for conditional formatting. */
  dxf({ fill, color, b }) {
    return this.index(this.dxfs, `<dxf>${color || b ? `<font>${b ? '<b/>' : ''}${color ? `<color rgb="FF${color}"/>` : ''}</font>` : ''}${fill ? `<fill><patternFill patternType="solid"><bgColor rgb="FF${fill}"/></patternFill></fill>` : ''}</dxf>`);
  }

  toXml() {
    return `${HEAD}<styleSheet xmlns="${NS.main}">`
      + (this.numFmts.length ? `<numFmts count="${this.numFmts.length}">${this.numFmts.map((f) => `<numFmt numFmtId="${f.id}" formatCode="${xml(f.code)}"/>`).join('')}</numFmts>` : '')
      + `<fonts count="${this.fonts.length}">${this.fonts.join('')}</fonts>`
      + `<fills count="${this.fills.length}">${this.fills.join('')}</fills>`
      + `<borders count="${this.borders.length}">${this.borders.join('')}</borders>`
      + '<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>'
      + `<cellXfs count="${this.xfs.length}">${this.xfs.join('')}</cellXfs>`
      + '<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>'
      + `<dxfs count="${this.dxfs.length}">${this.dxfs.join('')}</dxfs>`
      + '<tableStyles count="0" defaultTableStyle="TableStyleMedium2" defaultPivotStyle="PivotStyleLight16"/>'
      + '</styleSheet>';
  }
}

// ---------- worksheets ----------
export class Sheet {
  constructor(wb, name, opts = {}) {
    if (!name || name.length > 31 || /[\\/?*[\]:]/.test(name)) throw new Error(`Invalid sheet name "${name}"`);
    this.wb = wb; this.name = name; this.opts = opts;
    this.rows = new Map(); // row -> Map(col -> { v, s, f })
    this.heights = new Map();
    this.cols = [];
    this.merges = [];
    this.conds = [];
    this.links = [];
    this.charts = [];
    this.filter = null;
  }

  /**
   * Set a cell. value: number | string | null | { f: 'SUM(A1:A3)', v: cachedValue }.
   * Dates are numbers (Excel serials) with a date number format.
   */
  set(row, col, value, style) {
    if (!this.rows.has(row)) this.rows.set(row, new Map());
    this.rows.get(row).set(col, { value, s: this.wb.styles.id(style) });
    return this;
  }

  /** Set several cells in one row, starting at col. */
  row(row, col, values, style) {
    values.forEach((v, i) => {
      if (v && typeof v === 'object' && 'value' in v) this.set(row, col + i, v.value, v.style ?? style);
      else this.set(row, col + i, v, style);
    });
    return this;
  }

  width(col, w) { this.cols[col] = w; return this; }
  height(row, h) { this.heights.set(row, h); return this; }
  merge(r1, c1, r2, c2) { this.merges.push(`${cellRef(r1, c1)}:${cellRef(r2, c2)}`); return this; }
  link(row, col, sheetName, target = 'A1') { this.links.push({ ref: cellRef(row, col), location: `${sheetRef(sheetName)}!${target}` }); return this; }
  autoFilter(r1, c1, r2, c2) { this.filter = `${cellRef(r1, c1)}:${cellRef(r2, c2)}`; return this; }

  /** Highlight cells in a range: rule = { op: 'greaterThanOrEqual' | 'greaterThan' | 'between', values: [n], style: { fill, color, b } } */
  highlight(r1, c1, r2, c2, rule) {
    if (r2 < r1) return this;
    this.conds.push({ sqref: `${cellRef(r1, c1)}:${cellRef(r2, c2)}`, ...rule, dxfId: this.wb.styles.dxf(rule.style) });
    return this;
  }

  /**
   * Add a chart.
   * { type: 'line' | 'column' | 'area', title, at: [col, row] (1-based top-left), size: [cols, rows],
   *   categories: { ref, values: [...], numFmt },
   *   series: [{ name, ref, values: [...], color: 'RRGGBB', width, dash, fillAlpha }],
   *   y: { title, min, max, numFmt, majorUnit }, x: { title, numFmt, skip }, legend: 'b' | 't' | 'r' | null,
   *   y2: { title, min, max, numFmt, majorUnit } — a right-hand axis; series with axis: 2 are drawn on it as lines }
   */
  chart(spec) { this.charts.push(spec); return this; }

  toXml(index) {
    const o = this.opts;
    const used = [...this.rows.entries()].filter(([, cells]) => cells.size);
    const maxRow = Math.max(1, ...used.map(([r]) => r));
    const maxCol = Math.max(1, ...used.flatMap(([, cells]) => [...cells.keys()]));
    const pane = o.freeze
      ? `<pane${o.freeze.col > 1 ? ` xSplit="${o.freeze.col - 1}"` : ''}${o.freeze.row > 1 ? ` ySplit="${o.freeze.row - 1}"` : ''} topLeftCell="${cellRef(o.freeze.row, o.freeze.col)}" activePane="${o.freeze.col > 1 && o.freeze.row > 1 ? 'bottomRight' : o.freeze.row > 1 ? 'bottomLeft' : 'topRight'}" state="frozen"/>`
      : '';
    const sel = o.freeze ? `<selection pane="${o.freeze.col > 1 && o.freeze.row > 1 ? 'bottomRight' : o.freeze.row > 1 ? 'bottomLeft' : 'topRight'}" activeCell="${cellRef(o.freeze.row, o.freeze.col)}" sqref="${cellRef(o.freeze.row, o.freeze.col)}"/>` : '<selection activeCell="A1" sqref="A1"/>';
    let out = `${HEAD}<worksheet xmlns="${NS.main}" xmlns:r="${NS.r}">`;
    out += `<sheetPr>${o.tab ? `<tabColor rgb="FF${o.tab}"/>` : ''}</sheetPr>`;
    out += `<dimension ref="A1:${cellRef(maxRow, maxCol)}"/>`;
    out += `<sheetViews><sheetView${o.gridLines === false ? ' showGridLines="0"' : ''}${index === 0 ? ' tabSelected="1"' : ''}${o.zoom ? ` zoomScale="${o.zoom}" zoomScaleNormal="${o.zoom}"` : ''} workbookViewId="0">${pane}${sel}</sheetView></sheetViews>`;
    out += '<sheetFormatPr defaultRowHeight="15"/>';
    const cols = this.cols.map((w, c) => (w ? `<col min="${c}" max="${c}" width="${w}" customWidth="1"/>` : '')).join('');
    if (cols) out += `<cols>${cols}</cols>`;
    out += '<sheetData>';
    for (const r of [...new Set([...this.rows.keys(), ...this.heights.keys()])].sort((a, b) => a - b)) {
      const cells = this.rows.get(r) || new Map();
      const h = this.heights.get(r);
      out += `<row r="${r}"${h ? ` ht="${h}" customHeight="1"` : ''}>`;
      for (const c of [...cells.keys()].sort((a, b) => a - b)) {
        const { value: v, s } = cells.get(c);
        const ref = cellRef(r, c), st = s ? ` s="${s}"` : '';
        if (v == null || v === '') out += s ? `<c r="${ref}"${st}/>` : '';
        else if (typeof v === 'number') out += Number.isFinite(v) ? `<c r="${ref}"${st}><v>${v}</v></c>` : `<c r="${ref}"${st}/>`;
        else if (typeof v === 'object' && 'f' in v) {
          const cached = v.v;
          if (typeof cached === 'string') out += `<c r="${ref}"${st} t="str"><f>${xml(v.f)}</f><v>${xml(cached)}</v></c>`;
          else out += `<c r="${ref}"${st}><f>${xml(v.f)}</f>${cached != null && Number.isFinite(cached) ? `<v>${cached}</v>` : ''}</c>`;
        } else out += `<c r="${ref}"${st} t="inlineStr"><is><t xml:space="preserve">${xml(v)}</t></is></c>`;
      }
      out += '</row>';
    }
    out += '</sheetData>';
    if (this.filter) out += `<autoFilter ref="${this.filter}"/>`;
    if (this.merges.length) out += `<mergeCells count="${this.merges.length}">${this.merges.map((m) => `<mergeCell ref="${m}"/>`).join('')}</mergeCells>`;
    let prio = 1;
    for (const c of this.conds) {
      const f = c.values.map((v) => `<formula>${xml(v)}</formula>`).join('');
      out += `<conditionalFormatting sqref="${c.sqref}"><cfRule type="cellIs" dxfId="${c.dxfId}" priority="${prio++}" operator="${c.op}">${f}</cfRule></conditionalFormatting>`;
    }
    if (this.links.length) out += `<hyperlinks>${this.links.map((l) => `<hyperlink ref="${l.ref}" location="${xml(l.location)}" display="${xml(l.location)}"/>`).join('')}</hyperlinks>`;
    out += '<pageMargins left="0.5" right="0.5" top="0.6" bottom="0.6" header="0.3" footer="0.3"/>';
    out += `<pageSetup orientation="${o.landscape === false ? 'portrait' : 'landscape'}" fitToWidth="1" fitToHeight="0"/>`;
    if (this.charts.length) out += '<drawing r:id="rId1"/>';
    return `${out}</worksheet>`;
  }
}

// ---------- charts ----------
const EMU_PER_PX = 9525;
const txPr = (sz = 900, color = '5B6170', bold = false) => `<c:txPr><a:bodyPr/><a:lstStyle/><a:p><a:pPr><a:defRPr sz="${sz}" b="${bold ? 1 : 0}"><a:solidFill><a:srgbClr val="${color}"/></a:solidFill><a:latin typeface="Calibri"/></a:defRPr></a:pPr><a:endParaRPr lang="en-US"/></a:p></c:txPr>`;
const richTitle = (text, sz = 1200) => `<c:title><c:tx><c:rich><a:bodyPr/><a:lstStyle/><a:p><a:pPr><a:defRPr sz="${sz}" b="1"><a:solidFill><a:srgbClr val="16181D"/></a:solidFill></a:defRPr></a:pPr><a:r><a:rPr lang="en-US" sz="${sz}" b="1"><a:solidFill><a:srgbClr val="16181D"/></a:solidFill></a:rPr><a:t>${xml(text)}</a:t></a:r></a:p></c:rich></c:tx><c:overlay val="0"/></c:title>`;
const numCache = (values, fmt = 'General') => `<c:numCache><c:formatCode>${xml(fmt)}</c:formatCode><c:ptCount val="${values.length}"/>${values.map((v, i) => (v == null || !Number.isFinite(v) ? '' : `<c:pt idx="${i}"><c:v>${v}</c:v></c:pt>`)).join('')}</c:numCache>`;
const strCache = (values) => `<c:strCache><c:ptCount val="${values.length}"/>${values.map((v, i) => `<c:pt idx="${i}"><c:v>${xml(v)}</c:v></c:pt>`).join('')}</c:strCache>`;
const line = (color, width = 2.25, dash) => `<a:ln w="${Math.round(width * 12700)}" cap="rnd"><a:solidFill><a:srgbClr val="${color}"/></a:solidFill>${dash ? `<a:prstDash val="${dash}"/>` : ''}<a:round/></a:ln>`;

function chartXml(spec) {
  const type = spec.type || 'line';
  const cat = spec.categories;
  const catXml = cat
    ? (cat.strings
      ? `<c:cat><c:strRef><c:f>${xml(cat.ref)}</c:f>${strCache(cat.values)}</c:strRef></c:cat>`
      : `<c:cat><c:numRef><c:f>${xml(cat.ref)}</c:f>${numCache(cat.values, cat.numFmt)}</c:numRef></c:cat>`)
    : '';
  const serXml = (list, type, offset = 0) => list.map((s, k) => {
    const i = k + offset;
    const tx = s.nameRef ? `<c:tx><c:strRef><c:f>${xml(s.nameRef)}</c:f>${strCache([s.name])}</c:strRef></c:tx>` : `<c:tx><c:v>${xml(s.name)}</c:v></c:tx>`;
    let sp;
    if (type === 'line') sp = `<c:spPr>${line(s.color, s.width ?? 2.25, s.dash)}</c:spPr><c:marker><c:symbol val="none"/></c:marker>`;
    else if (type === 'area') sp = `<c:spPr><a:solidFill><a:srgbClr val="${s.color}"><a:alpha val="${Math.round((s.fillAlpha ?? 0.35) * 100000)}"/></a:srgbClr></a:solidFill>${line(s.color, 1.5)}</c:spPr>`;
    else sp = `<c:spPr><a:solidFill><a:srgbClr val="${s.color}"/></a:solidFill><a:ln><a:noFill/></a:ln></c:spPr><c:invertIfNegative val="0"/>`;
    const val = `<c:val><c:numRef><c:f>${xml(s.ref)}</c:f>${numCache(s.values, s.numFmt || 'General')}</c:numRef></c:val>`;
    return `<c:ser><c:idx val="${i}"/><c:order val="${i}"/>${tx}${sp}${catXml}${val}${type === 'line' ? '<c:smooth val="0"/>' : ''}</c:ser>`;
  }).join('');
  const main = spec.series.filter((s) => s.axis !== 2), side = spec.y2 ? spec.series.filter((s) => s.axis === 2) : [];
  const ser = serXml(main, type);
  const AX = [500000001, 500000002, 500000003, 500000004];
  const axIds = `<c:axId val="${AX[0]}"/><c:axId val="${AX[1]}"/>`;
  let plot;
  if (type === 'line') plot = `<c:lineChart><c:grouping val="standard"/><c:varyColors val="0"/>${ser}<c:marker val="1"/>${axIds}</c:lineChart>`;
  else if (type === 'area') plot = `<c:areaChart><c:grouping val="standard"/><c:varyColors val="0"/>${ser}${axIds}</c:areaChart>`;
  else plot = `<c:barChart><c:barDir val="col"/><c:grouping val="clustered"/><c:varyColors val="0"/>${ser}<c:gapWidth val="${spec.gap ?? 60}"/><c:overlap val="${spec.overlap ?? -10}"/>${axIds}</c:barChart>`;

  if (side.length) plot += `<c:lineChart><c:grouping val="standard"/><c:varyColors val="0"/>${serXml(side, 'line', main.length)}<c:marker val="1"/><c:axId val="${AX[2]}"/><c:axId val="${AX[3]}"/></c:lineChart>`;

  const gridLine = '<c:majorGridlines><c:spPr><a:ln w="6350"><a:solidFill><a:srgbClr val="ECEDF0"/></a:solidFill></a:ln></c:spPr></c:majorGridlines>';
  const axisLine = '<c:spPr><a:ln w="6350"><a:solidFill><a:srgbClr val="CFD3DA"/></a:solidFill></a:ln></c:spPr>';
  const noLine = '<c:spPr><a:ln><a:noFill/></a:ln></c:spPr>';
  const x = spec.x || {}, y = spec.y || {};
  const axTitle = (t) => (t ? `<c:title><c:tx><c:rich><a:bodyPr/><a:lstStyle/><a:p><a:pPr><a:defRPr sz="900" b="0"><a:solidFill><a:srgbClr val="5B6170"/></a:solidFill></a:defRPr></a:pPr><a:r><a:rPr lang="en-US" sz="900" b="0"><a:solidFill><a:srgbClr val="5B6170"/></a:solidFill></a:rPr><a:t>${xml(t)}</a:t></a:r></a:p></c:rich></c:tx><c:overlay val="0"/></c:title>` : '');
  const catAx = `<c:catAx><c:axId val="${AX[0]}"/><c:scaling><c:orientation val="minMax"/></c:scaling><c:delete val="0"/><c:axPos val="b"/>${axTitle(x.title)}`
    + `<c:numFmt formatCode="${xml(x.numFmt || cat?.numFmt || 'General')}" sourceLinked="0"/><c:majorTickMark val="none"/><c:minorTickMark val="none"/><c:tickLblPos val="low"/>${axisLine}${txPr()}`
    + `<c:crossAx val="${AX[1]}"/><c:crosses val="autoZero"/><c:auto val="0"/><c:lblAlgn val="ctr"/><c:lblOffset val="100"/>${x.skip ? `<c:tickLblSkip val="${x.skip}"/><c:tickMarkSkip val="${x.skip}"/>` : ''}<c:noMultiLvlLbl val="0"/></c:catAx>`;
  const scaling = `<c:scaling><c:orientation val="minMax"/>${y.max != null ? `<c:max val="${y.max}"/>` : ''}${y.min != null ? `<c:min val="${y.min}"/>` : ''}</c:scaling>`;
  const valAx = `<c:valAx><c:axId val="${AX[1]}"/>${scaling}<c:delete val="0"/><c:axPos val="l"/>${gridLine}${axTitle(y.title)}`
    + `<c:numFmt formatCode="${xml(y.numFmt || 'General')}" sourceLinked="0"/><c:majorTickMark val="none"/><c:minorTickMark val="none"/><c:tickLblPos val="nextTo"/>${noLine}${txPr()}`
    + `<c:crossAx val="${AX[0]}"/><c:crosses val="autoZero"/><c:crossBetween val="${type === 'column' ? 'between' : 'midCat'}"/>${y.majorUnit ? `<c:majorUnit val="${y.majorUnit}"/>` : ''}</c:valAx>`;
  const y2 = spec.y2 || {};
  const sideAx = side.length
    ? `<c:catAx><c:axId val="${AX[2]}"/><c:scaling><c:orientation val="minMax"/></c:scaling><c:delete val="1"/><c:axPos val="b"/><c:majorTickMark val="none"/><c:minorTickMark val="none"/><c:tickLblPos val="nextTo"/><c:crossAx val="${AX[3]}"/><c:crosses val="autoZero"/><c:auto val="0"/><c:lblAlgn val="ctr"/><c:lblOffset val="100"/><c:noMultiLvlLbl val="0"/></c:catAx>`
      + `<c:valAx><c:axId val="${AX[3]}"/><c:scaling><c:orientation val="minMax"/>${y2.max != null ? `<c:max val="${y2.max}"/>` : ''}${y2.min != null ? `<c:min val="${y2.min}"/>` : ''}</c:scaling><c:delete val="0"/><c:axPos val="r"/>${axTitle(y2.title)}`
      + `<c:numFmt formatCode="${xml(y2.numFmt || 'General')}" sourceLinked="0"/><c:majorTickMark val="none"/><c:minorTickMark val="none"/><c:tickLblPos val="nextTo"/>${noLine}${txPr()}<c:crossAx val="${AX[2]}"/><c:crosses val="max"/><c:crossBetween val="midCat"/>${y2.majorUnit ? `<c:majorUnit val="${y2.majorUnit}"/>` : ''}</c:valAx>`
    : '';
  const legend = spec.legend === null ? '' : `<c:legend><c:legendPos val="${spec.legend || 'b'}"/><c:overlay val="0"/>${txPr(900, '3A3A3C')}</c:legend>`;

  return `${HEAD}<c:chartSpace xmlns:c="${NS.c}" xmlns:a="${NS.a}" xmlns:r="${NS.r}"><c:date1904 val="0"/><c:lang val="en-US"/><c:roundedCorners val="0"/>`
    + `<c:chart>${spec.title ? richTitle(spec.title) : ''}<c:autoTitleDeleted val="${spec.title ? 0 : 1}"/><c:plotArea><c:layout/>${plot}${catAx}${valAx}${sideAx}<c:spPr><a:noFill/><a:ln><a:noFill/></a:ln></c:spPr></c:plotArea>${legend}<c:plotVisOnly val="1"/><c:dispBlanksAs val="gap"/></c:chart>`
    + `<c:spPr><a:solidFill><a:srgbClr val="FFFFFF"/></a:solidFill><a:ln><a:noFill/></a:ln></c:spPr>`
    + `<c:txPr><a:bodyPr/><a:lstStyle/><a:p><a:pPr><a:defRPr><a:latin typeface="Calibri"/></a:defRPr></a:pPr><a:endParaRPr lang="en-US"/></a:p></c:txPr>`
    + '<c:printSettings><c:headerFooter/><c:pageMargins b="0.75" l="0.7" r="0.7" t="0.75" header="0.3" footer="0.3"/><c:pageSetup/></c:printSettings></c:chartSpace>';
}

function drawingXml(charts, firstId) {
  const anchors = charts.map((spec, i) => {
    const [col, row] = spec.at, [w, h] = spec.size;
    return `<xdr:twoCellAnchor editAs="oneCell"><xdr:from><xdr:col>${col - 1}</xdr:col><xdr:colOff>0</xdr:colOff><xdr:row>${row - 1}</xdr:row><xdr:rowOff>0</xdr:rowOff></xdr:from>`
      + `<xdr:to><xdr:col>${col - 1 + w}</xdr:col><xdr:colOff>0</xdr:colOff><xdr:row>${row - 1 + h}</xdr:row><xdr:rowOff>0</xdr:rowOff></xdr:to>`
      + `<xdr:graphicFrame macro=""><xdr:nvGraphicFramePr><xdr:cNvPr id="${firstId + i + 1}" name="${xml(spec.title || `Chart ${i + 1}`)}"/><xdr:cNvGraphicFramePr/></xdr:nvGraphicFramePr>`
      + '<xdr:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/></xdr:xfrm>'
      + `<a:graphic><a:graphicData uri="${NS.c}"><c:chart xmlns:c="${NS.c}" r:id="rId${i + 1}"/></a:graphicData></a:graphic></xdr:graphicFrame><xdr:clientData/></xdr:twoCellAnchor>`;
  }).join('');
  return `${HEAD}<xdr:wsDr xmlns:xdr="${NS.xdr}" xmlns:a="${NS.a}" xmlns:r="${NS.r}">${anchors}</xdr:wsDr>`;
}

const rels = (list) => `${HEAD}<Relationships xmlns="${NS.rel}">${list.map(([id, type, target]) => `<Relationship Id="${id}" Type="${type}" Target="${target}"/>`).join('')}</Relationships>`;

// ---------- zip ----------
const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();
export function crc32(bytes) {
  let c = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) c = CRC_TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

/** Raw DEFLATE with the platform's CompressionStream, or null to store uncompressed. */
async function deflateRaw(bytes) {
  if (typeof CompressionStream === 'undefined') return null;
  try {
    const stream = new Blob([bytes]).stream().pipeThrough(new CompressionStream('deflate-raw'));
    return new Uint8Array(await new Response(stream).arrayBuffer());
  } catch { return null; }
}

/** Build a zip archive from [{ name, data: Uint8Array }]. */
export async function zip(files, { date = new Date(), deflate = deflateRaw } = {}) {
  const dosTime = ((date.getHours() << 11) | (date.getMinutes() << 5) | (date.getSeconds() >> 1)) & 0xffff;
  const dosDate = (((date.getFullYear() - 1980) << 9) | ((date.getMonth() + 1) << 5) | date.getDate()) & 0xffff;
  const chunks = [], central = [];
  let offset = 0;
  for (const f of files) {
    const name = enc.encode(f.name);
    const crc = crc32(f.data);
    const packed = await deflate(f.data);
    const useDeflate = packed && packed.length < f.data.length;
    const body = useDeflate ? packed : f.data;
    const local = new DataView(new ArrayBuffer(30));
    local.setUint32(0, 0x04034b50, true); local.setUint16(4, 20, true); local.setUint16(6, 0x0800, true);
    local.setUint16(8, useDeflate ? 8 : 0, true); local.setUint16(10, dosTime, true); local.setUint16(12, dosDate, true);
    local.setUint32(14, crc, true); local.setUint32(18, body.length, true); local.setUint32(22, f.data.length, true);
    local.setUint16(26, name.length, true); local.setUint16(28, 0, true);
    chunks.push(new Uint8Array(local.buffer), name, body);
    const cd = new DataView(new ArrayBuffer(46));
    cd.setUint32(0, 0x02014b50, true); cd.setUint16(4, 20, true); cd.setUint16(6, 20, true); cd.setUint16(8, 0x0800, true);
    cd.setUint16(10, useDeflate ? 8 : 0, true); cd.setUint16(12, dosTime, true); cd.setUint16(14, dosDate, true);
    cd.setUint32(16, crc, true); cd.setUint32(20, body.length, true); cd.setUint32(24, f.data.length, true);
    cd.setUint16(28, name.length, true); cd.setUint32(42, offset, true);
    central.push(new Uint8Array(cd.buffer), name);
    offset += 30 + name.length + body.length;
  }
  const cdSize = central.reduce((a, c) => a + c.length, 0);
  const end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, 0x06054b50, true); end.setUint16(8, files.length, true); end.setUint16(10, files.length, true);
  end.setUint32(12, cdSize, true); end.setUint32(16, offset, true);
  const all = [...chunks, ...central, new Uint8Array(end.buffer)];
  const out = new Uint8Array(all.reduce((a, c) => a + c.length, 0));
  let p = 0;
  for (const c of all) { out.set(c, p); p += c.length; }
  return out;
}

// ---------- workbook ----------
export class Workbook {
  constructor({ title = '', creator = 'Lookout for i', subject = '', created = new Date() } = {}) {
    this.meta = { title, creator, subject, created };
    this.styles = new Styles();
    this.sheets = [];
  }

  addSheet(name, opts) {
    if (this.sheets.some((s) => s.name.toLowerCase() === name.toLowerCase())) throw new Error(`Duplicate sheet name "${name}"`);
    const s = new Sheet(this, name, opts);
    this.sheets.push(s);
    return s;
  }

  files() {
    const files = [];
    const add = (name, text) => files.push({ name, data: enc.encode(text) });
    const sheets = this.sheets;
    let chartNo = 0, drawingNo = 0, frameId = 0;
    const overrides = [];

    sheets.forEach((s, i) => {
      add(`xl/worksheets/sheet${i + 1}.xml`, s.toXml(i));
      overrides.push([`/xl/worksheets/sheet${i + 1}.xml`, 'application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml']);
      if (!s.charts.length) return;
      drawingNo++;
      add(`xl/worksheets/_rels/sheet${i + 1}.xml.rels`, rels([['rId1', REL.drawing, `../drawings/drawing${drawingNo}.xml`]]));
      add(`xl/drawings/drawing${drawingNo}.xml`, drawingXml(s.charts, frameId));
      frameId += s.charts.length;
      overrides.push([`/xl/drawings/drawing${drawingNo}.xml`, 'application/vnd.openxmlformats-officedocument.drawing+xml']);
      const chartRels = [];
      s.charts.forEach((spec, k) => {
        chartNo++;
        add(`xl/charts/chart${chartNo}.xml`, chartXml(spec));
        overrides.push([`/xl/charts/chart${chartNo}.xml`, 'application/vnd.openxmlformats-officedocument.drawingml.chart+xml']);
        chartRels.push([`rId${k + 1}`, REL.chart, `../charts/chart${chartNo}.xml`]);
      });
      add(`xl/drawings/_rels/drawing${drawingNo}.xml.rels`, rels(chartRels));
    });

    const filters = sheets.map((s, i) => (s.filter ? `<definedName name="_xlnm._FilterDatabase" localSheetId="${i}" hidden="1">${xml(`${sheetRef(s.name)}!${s.filter.split(':').map((r) => r.replace(/([A-Z]+)(\d+)/, '$$$1$$$2')).join(':')}`)}</definedName>` : '')).join('');
    add('xl/workbook.xml', `${HEAD}<workbook xmlns="${NS.main}" xmlns:r="${NS.r}"><workbookPr defaultThemeVersion="164011"/>`
      + '<bookViews><workbookView xWindow="0" yWindow="0" windowWidth="28800" windowHeight="17000" activeTab="0"/></bookViews>'
      + `<sheets>${sheets.map((s, i) => `<sheet name="${xml(s.name)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join('')}</sheets>`
      + (filters ? `<definedNames>${filters}</definedNames>` : '')
      + '<calcPr calcId="191029" fullCalcOnLoad="1"/></workbook>');
    add('xl/_rels/workbook.xml.rels', rels([...sheets.map((s, i) => [`rId${i + 1}`, REL.sheet, `worksheets/sheet${i + 1}.xml`]), [`rId${sheets.length + 1}`, REL.styles, 'styles.xml']]));
    add('xl/styles.xml', this.styles.toXml());

    const iso = this.meta.created.toISOString().replace(/\.\d+Z$/, 'Z');
    add('docProps/core.xml', `${HEAD}<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/" xmlns:dcmitype="http://purl.org/dc/dcmitype/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance">`
      + `<dc:title>${xml(this.meta.title)}</dc:title><dc:subject>${xml(this.meta.subject)}</dc:subject><dc:creator>${xml(this.meta.creator)}</dc:creator><cp:lastModifiedBy>${xml(this.meta.creator)}</cp:lastModifiedBy>`
      + `<dcterms:created xsi:type="dcterms:W3CDTF">${iso}</dcterms:created><dcterms:modified xsi:type="dcterms:W3CDTF">${iso}</dcterms:modified></cp:coreProperties>`);
    add('docProps/app.xml', `${HEAD}<Properties xmlns="http://schemas.openxmlformats.org/officeDocument/2006/extended-properties" xmlns:vt="http://schemas.openxmlformats.org/officeDocument/2006/docPropsVTypes"><Application>Lookout for i</Application>`
      + `<TitlesOfParts><vt:vector size="${sheets.length}" baseType="lpstr">${sheets.map((s) => `<vt:lpstr>${xml(s.name)}</vt:lpstr>`).join('')}</vt:vector></TitlesOfParts></Properties>`);
    add('_rels/.rels', rels([['rId1', REL.doc, 'xl/workbook.xml'], ['rId2', REL.core, 'docProps/core.xml'], ['rId3', REL.app, 'docProps/app.xml']]));
    add('[Content_Types].xml', `${HEAD}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">`
      + '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/>'
      + '<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>'
      + '<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>'
      + '<Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/>'
      + '<Override PartName="/docProps/app.xml" ContentType="application/vnd.openxmlformats-officedocument.extended-properties+xml"/>'
      + `${overrides.map(([p, t]) => `<Override PartName="${p}" ContentType="${t}"/>`).join('')}</Types>`);
    // [Content_Types].xml first, as Office writes it.
    files.unshift(files.pop());
    return files;
  }

  async toBytes(opts) { return zip(this.files(), opts); }
}
