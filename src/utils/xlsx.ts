/**
 * Маленький писатель .xlsx без библиотек (13.12.2026, «Мотивашки → Скачать
 * Excel»). Готовые библиотеки весят 400–900 КБ ради одной кнопки; здесь нужно
 * только: листы, ширины, шапка, закрепление, автофильтр, деньги, даты, итоги.
 *
 * .xlsx — это ZIP с XML внутри; ZIP пишем без сжатия (файлы в килобайты).
 * Текст кладётся строкой (`inlineStr`), поэтому «=ФОРМУЛА» в чужом комментарии
 * формулой не станет. Формулы задаём только мы сами.
 */

export type XlsxStyle =
  | "title"
  | "subtitle"
  | "header"
  | "text"
  | "wrap"
  | "center"
  | "int"
  | "money"
  | "date"
  | "yes"
  | "no"
  | "totalText"
  | "totalInt"
  | "totalMoney";

export type XlsxCell =
  | null
  | { v: string | number; s?: XlsxStyle }
  /** Дата «YYYY-MM-DD». */
  | { date: string; s?: XlsxStyle }
  /** Формула и её готовое значение — просмотрщики, которые не считают, покажут его. */
  | { f: string; v: number; s?: XlsxStyle };

export interface XlsxSheet {
  name: string;
  /** Ширины столбцов в знаках. */
  widths: number[];
  rows: XlsxCell[][];
  /** Сколько верхних строк закрепить. */
  freezeRows?: number;
  /** «A4:F20» — строка шапки и данные под ней. */
  autoFilter?: string;
  /** «A1:F1» — объединить (заголовок листа). */
  merges?: string[];
  landscape?: boolean;
}

/** Порядок = номер стиля в styles.xml (0 — без стиля). */
const STYLE_ORDER: XlsxStyle[] = [
  "title",
  "subtitle",
  "header",
  "text",
  "wrap",
  "center",
  "int",
  "money",
  "date",
  "yes",
  "no",
  "totalText",
  "totalInt",
  "totalMoney",
];

const HEAD = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';
const NS = 'xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"';
const REL = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";

function esc(value: string): string {
  return (
    value
      // Управляющие знаки XML 1.0 не допускает — с ними Excel считает файл битым.
      // eslint-disable-next-line no-control-regex
      .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F￾￿]/g, "")
      .replace(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g, "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
  );
}

/** 0 → A, 25 → Z, 26 → AA. */
export function columnName(index: number): string {
  let n = index + 1;
  let out = "";
  while (n > 0) {
    out = String.fromCharCode(65 + ((n - 1) % 26)) + out;
    n = Math.floor((n - 1) / 26);
  }
  return out;
}

/** Дата «YYYY-MM-DD» → число дней Excel (30.12.1899 = 0). */
export function excelDate(date: string): number | null {
  const ms = Date.parse(`${date}T00:00:00Z`);
  return Number.isFinite(ms) ? Math.round(ms / 86_400_000) + 25_569 : null;
}

function cellXml(cell: XlsxCell, ref: string): string {
  if (!cell) return "";
  const style = cell.s ? ` s="${STYLE_ORDER.indexOf(cell.s) + 1}"` : "";
  if ("date" in cell) {
    const n = excelDate(cell.date);
    return n === null ? `<c r="${ref}"${style}/>` : `<c r="${ref}"${style}><v>${n}</v></c>`;
  }
  if ("f" in cell) return `<c r="${ref}"${style}><f>${esc(cell.f)}</f><v>${cell.v}</v></c>`;
  if (typeof cell.v === "number") return `<c r="${ref}"${style}><v>${Number.isFinite(cell.v) ? cell.v : 0}</v></c>`;
  if (cell.v === "") return `<c r="${ref}"${style}/>`;
  return `<c r="${ref}"${style} t="inlineStr"><is><t xml:space="preserve">${esc(cell.v)}</t></is></c>`;
}

const ROW_HEIGHT: Partial<Record<XlsxStyle, number>> = { title: 28, header: 24, totalText: 22 };

function sheetXml(sheet: XlsxSheet, first: boolean): string {
  const freeze = sheet.freezeRows ?? 0;
  const rows = sheet.rows
    .map((cells, r) => {
      const lead = cells.find(Boolean)?.s;
      const height = lead ? ROW_HEIGHT[lead] : undefined;
      const body = cells.map((c, i) => cellXml(c, `${columnName(i)}${r + 1}`)).join("");
      return `<row r="${r + 1}"${height ? ` ht="${height}" customHeight="1"` : ""}>${body}</row>`;
    })
    .join("");
  const pane = freeze
    ? `<pane ySplit="${freeze}" topLeftCell="A${freeze + 1}" activePane="bottomLeft" state="frozen"/><selection pane="bottomLeft" activeCell="A${freeze + 1}" sqref="A${freeze + 1}"/>`
    : "";
  return (
    `${HEAD}<worksheet ${NS}><sheetPr><pageSetUpPr fitToPage="1"/></sheetPr>` +
    `<sheetViews><sheetView showGridLines="0"${first ? ' tabSelected="1"' : ""} workbookViewId="0">${pane}</sheetView></sheetViews>` +
    `<sheetFormatPr defaultRowHeight="18" customHeight="1"/>` +
    `<cols>${sheet.widths.map((w, i) => `<col min="${i + 1}" max="${i + 1}" width="${w}" customWidth="1"/>`).join("")}</cols>` +
    `<sheetData>${rows}</sheetData>` +
    (sheet.autoFilter ? `<autoFilter ref="${sheet.autoFilter}"/>` : "") +
    (sheet.merges?.length ? `<mergeCells count="${sheet.merges.length}">${sheet.merges.map((m) => `<mergeCell ref="${m}"/>`).join("")}</mergeCells>` : "") +
    `<pageMargins left="0.4" right="0.4" top="0.5" bottom="0.5" header="0.3" footer="0.3"/>` +
    `<pageSetup paperSize="9" orientation="${sheet.landscape ? "landscape" : "portrait"}" fitToWidth="1" fitToHeight="0"/>` +
    `</worksheet>`
  );
}

// `[$₸-43F]` — тенге с привязкой к Казахстану: просто «₸» русский Excel молча
// подменяет на «₽» (проверено в настоящем Excel 13.12.2026).
function stylesXml(): string {
  const font = (extra: string, size = 11, color = "FF1F2933") =>
    `<font>${extra}<sz val="${size}"/><color rgb="${color}"/><name val="Calibri"/><family val="2"/></font>`;
  const fonts = [
    font(""), // 0 обычный
    font("<b/>", 16), // 1 заголовок листа
    font("", 11, "FF6B7280"), // 2 подпись
    font("<b/>", 11, "FFFFFFFF"), // 3 шапка
    font("<b/>"), // 4 итог
    font("<b/>", 11, "FF1B7F4B"), // 5 «да»
    font("<b/>", 11, "FFB45309"), // 6 «нет»
  ];
  const solid = (rgb: string) => `<fill><patternFill patternType="solid"><fgColor rgb="${rgb}"/><bgColor indexed="64"/></patternFill></fill>`;
  const fills = ['<fill><patternFill patternType="none"/></fill>', '<fill><patternFill patternType="gray125"/></fill>', solid("FF1F5F6B"), solid("FFE6F2F4")];
  const line = (side: string, rgb: string, kind = "thin") => `<${side} style="${kind}"><color rgb="${rgb}"/></${side}>`;
  const borders = [
    "<border><left/><right/><top/><bottom/><diagonal/></border>",
    `<border><left/><right/><top/>${line("bottom", "FFDDE3E8")}<diagonal/></border>`,
    `<border><left/><right/>${line("top", "FF1F5F6B", "medium")}<bottom/><diagonal/></border>`,
  ];
  const xf = (o: { num?: number; font?: number; fill?: number; border?: number; h?: string; wrap?: boolean }) =>
    `<xf numFmtId="${o.num ?? 0}" fontId="${o.font ?? 0}" fillId="${o.fill ?? 0}" borderId="${o.border ?? 0}" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1">` +
    `<alignment vertical="center"${o.h ? ` horizontal="${o.h}"` : ""}${o.wrap ? ' wrapText="1"' : ""}/></xf>`;
  const byStyle: Record<XlsxStyle, string> = {
    title: xf({ font: 1 }),
    subtitle: xf({ font: 2 }),
    header: xf({ font: 3, fill: 2, h: "center", wrap: true }),
    text: xf({ border: 1 }),
    wrap: xf({ border: 1, wrap: true }),
    center: xf({ border: 1, h: "center" }),
    int: xf({ num: 3, border: 1, h: "center" }),
    money: xf({ num: 164, border: 1, h: "right" }),
    date: xf({ num: 165, border: 1, h: "center" }),
    yes: xf({ font: 5, border: 1, h: "center" }),
    no: xf({ font: 6, border: 1, h: "center" }),
    totalText: xf({ font: 4, fill: 3, border: 2 }),
    totalInt: xf({ num: 3, font: 4, fill: 3, border: 2, h: "center" }),
    totalMoney: xf({ num: 164, font: 4, fill: 3, border: 2, h: "right" }),
  };
  const xfs = ['<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>', ...STYLE_ORDER.map((s) => byStyle[s])];
  const group = (tag: string, list: string[]) => `<${tag} count="${list.length}">${list.join("")}</${tag}>`;
  return (
    `${HEAD}<styleSheet ${NS}>` +
    `<numFmts count="2"><numFmt numFmtId="164" formatCode="#,##0\\ [$₸-43F]"/><numFmt numFmtId="165" formatCode="dd\\.mm\\.yyyy"/></numFmts>` +
    group("fonts", fonts) +
    group("fills", fills) +
    group("borders", borders) +
    `<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>` +
    group("cellXfs", xfs) +
    `<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>`
  );
}

/** Имя листа: до 31 знака, без запрещённых Excel символов, без повторов. */
function sheetNames(sheets: XlsxSheet[]): string[] {
  const used = new Set<string>();
  return sheets.map((s, i) => {
    const base = s.name.replace(/[\\/?*[\]:]/g, " ").trim().slice(0, 28) || `Лист ${i + 1}`;
    let name = base;
    for (let n = 2; used.has(name.toLowerCase()); n++) name = `${base} ${n}`;
    used.add(name.toLowerCase());
    return name;
  });
}

let crcTable: Uint32Array | null = null;
function crc32(data: Uint8Array): number {
  if (!crcTable) {
    crcTable = new Uint32Array(256);
    for (let i = 0; i < 256; i++) {
      let c = i;
      for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
      crcTable[i] = c >>> 0;
    }
  }
  let crc = 0xffffffff;
  for (let i = 0; i < data.length; i++) crc = crcTable[(crc ^ data[i]) & 0xff] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

/** ZIP без сжатия. Имена файлов — латиница. */
function zip(files: Array<{ name: string; text: string }>): Uint8Array {
  const enc = new TextEncoder();
  // 01.01.2026 00:00 в формате DOS: время внутри архива никому не нужно.
  const DOS_DATE = ((2026 - 1980) << 9) | (1 << 5) | 1;
  const parts: Uint8Array[] = [];
  const central: Uint8Array[] = [];
  let offset = 0;
  for (const file of files) {
    const name = enc.encode(file.name);
    const data = enc.encode(file.text);
    const crc = crc32(data);
    const common = (view: DataView, at: number) => {
      view.setUint16(at, 20, true);
      view.setUint16(at + 2, 0x0800, true);
      view.setUint16(at + 4, 0, true);
      view.setUint16(at + 6, 0, true);
      view.setUint16(at + 8, DOS_DATE, true);
      view.setUint32(at + 10, crc, true);
      view.setUint32(at + 14, data.length, true);
      view.setUint32(at + 18, data.length, true);
      view.setUint16(at + 22, name.length, true);
    };
    const local = new Uint8Array(30 + name.length);
    const lv = new DataView(local.buffer);
    lv.setUint32(0, 0x04034b50, true);
    common(lv, 4);
    local.set(name, 30);
    const entry = new Uint8Array(46 + name.length);
    const ev = new DataView(entry.buffer);
    ev.setUint32(0, 0x02014b50, true);
    ev.setUint16(4, 20, true);
    common(ev, 6);
    ev.setUint32(42, offset, true);
    entry.set(name, 46);
    parts.push(local, data);
    central.push(entry);
    offset += local.length + data.length;
  }
  const centralSize = central.reduce((s, e) => s + e.length, 0);
  const end = new Uint8Array(22);
  const dv = new DataView(end.buffer);
  dv.setUint32(0, 0x06054b50, true);
  dv.setUint16(8, files.length, true);
  dv.setUint16(10, files.length, true);
  dv.setUint32(12, centralSize, true);
  dv.setUint32(16, offset, true);
  const out = new Uint8Array(offset + centralSize + end.length);
  let at = 0;
  for (const chunk of [...parts, ...central, end]) {
    out.set(chunk, at);
    at += chunk.length;
  }
  return out;
}

export function buildXlsx(sheets: XlsxSheet[]): Uint8Array {
  const names = sheetNames(sheets);
  const filters = sheets
    .map((s, i) => {
      if (!s.autoFilter) return "";
      const abs = s.autoFilter.replace(/([A-Z]+)(\d+)/g, "$$$1$$$2");
      return `<definedName name="_xlnm._FilterDatabase" localSheetId="${i}" hidden="1">'${esc(names[i].replace(/'/g, "''"))}'!${abs}</definedName>`;
    })
    .join("");
  const files = [
    {
      name: "[Content_Types].xml",
      text:
        `${HEAD}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">` +
        `<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/>` +
        `<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>` +
        `<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>` +
        sheets
          .map((_, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`)
          .join("") +
        `</Types>`,
    },
    {
      name: "_rels/.rels",
      text: `${HEAD}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="${REL}/officeDocument" Target="xl/workbook.xml"/></Relationships>`,
    },
    {
      name: "xl/workbook.xml",
      text:
        `${HEAD}<workbook ${NS} xmlns:r="${REL}"><sheets>` +
        names.map((n, i) => `<sheet name="${esc(n)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join("") +
        `</sheets>${filters ? `<definedNames>${filters}</definedNames>` : ""}<calcPr calcId="191029" fullCalcOnLoad="1"/></workbook>`,
    },
    {
      name: "xl/_rels/workbook.xml.rels",
      text:
        `${HEAD}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
        sheets.map((_, i) => `<Relationship Id="rId${i + 1}" Type="${REL}/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join("") +
        `<Relationship Id="rId${sheets.length + 1}" Type="${REL}/styles" Target="styles.xml"/></Relationships>`,
    },
    { name: "xl/styles.xml", text: stylesXml() },
    ...sheets.map((s, i) => ({ name: `xl/worksheets/sheet${i + 1}.xml`, text: sheetXml(s, i === 0) })),
  ];
  return zip(files);
}

export function downloadXlsx(filename: string, sheets: XlsxSheet[]) {
  const bytes = buildXlsx(sheets);
  const blob = new Blob([bytes as BlobPart], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename.replace(/[\\/:*?"<>|]/g, " ");
  document.body.appendChild(a);
  a.click();
  a.remove();
  // Сразу отзывать нельзя: Safari ещё не начал качать.
  setTimeout(() => URL.revokeObjectURL(url), 30_000);
}
