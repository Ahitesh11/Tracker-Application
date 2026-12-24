import { strToU8, zipSync } from 'fflate';

/** The columns of the standard import file. Every heading here is one the Excel reader (pi-excel.ts) recognises. */
export const templateColumns: [heading: string, width: number, help: string][] = [
  ['PI No', 14, 'Final PI number. Writing it in the first row is enough. One PI per file.'],
  ['Order Ref', 16, 'Order reference. First row is enough.'],
  ['Customer Name', 22, 'First row is enough.'],
  ['Vendor Name *', 20, 'Required. A blank cell takes the vendor of the row above.'],
  ['Product Name *', 34, 'Required.'],
  ['Dimensions', 22, 'Example: 2000*900*750'],
  ['Material', 22, ''],
  ['Colour', 14, ''],
  ['Qty *', 9, 'Required. Whole number only, for example 12'],
  ['Unit', 8, 'pcs, set or pair. Blank means pcs.'],
  ['Delivery Date *', 17, 'Day/Month/Year, for example 15/03/2027'],
  ['Category', 30, 'Pick from the list in the cell. Blank means it is guessed from the product name.'],
  ['Remarks', 30, ''],
  ['Photo', 18, 'Optional. Place one picture inside the cell.'],
];
const rows = 201; // the heading and the 200 rows one import can take
const xml = (text: string) => text.replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);
const letter = (i: number) => String.fromCharCode(65 + i);
const ns = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main', rel = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const head = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';
const text = (ref: string, value: string, style = 0) => `<c r="${ref}" t="inlineStr"${style ? ` s="${style}"` : ''}><is><t>${xml(value)}</t></is></c>`;
const table = (data: string[][], boldFirst = false) => data.map((row, r) => `<row r="${r + 1}">${row.map((v, c) => text(letter(c) + (r + 1), v, boldFirst && !r ? 1 : 0)).join('')}</row>`).join('');
const cols = (widths: number[], styles: number[] = []) => `<cols>${widths.map((w, i) => `<col min="${i + 1}" max="${i + 1}" width="${w}" customWidth="1"${styles[i] ? ` style="${styles[i]}"` : ''}/>`).join('')}</cols>`;

/** The template as .xlsx bytes: a PI sheet to fill in, instructions, and the category list behind the drop-down. */
export function buildPiTemplate(leads: { category: string; subcategory: string }[]): Uint8Array {
  const categories = leads.map(l => `${l.category} / ${l.subcategory}`), column = (start: string) => letter(templateColumns.findIndex(c => c[0].startsWith(start)));
  const range = (start: string) => `${column(start)}2:${column(start)}${rows}`;
  const validations = [
    `<dataValidation type="whole" allowBlank="1" showErrorMessage="1" error="Whole number from 1 to 1000000" sqref="${range('Qty')}"><formula1>1</formula1><formula2>1000000</formula2></dataValidation>`,
    `<dataValidation type="date" allowBlank="1" showErrorMessage="1" error="Enter a date, for example 15/03/2027" sqref="${range('Delivery')}"><formula1>36526</formula1><formula2>73051</formula2></dataValidation>`,
    ...(categories.length ? [`<dataValidation type="list" allowBlank="1" showErrorMessage="1" error="Pick a category from the list" sqref="${range('Category')}"><formula1>Categories!$A$1:$A$${categories.length}</formula1></dataValidation>`] : []),
  ];
  // style 1: bold heading, 2: date, 3: plain text (so a PI number like 001 keeps its zeros)
  const styles = templateColumns.map(([h]) => h.startsWith('Delivery') ? 2 : h.startsWith('Qty') ? 0 : 3);
  const sheet = (body: string, extra = '', before = '') => `${head}<worksheet xmlns="${ns}">${before}<sheetData>${body}</sheetData>${extra}</worksheet>`;
  const sheets = [
    ['PI', sheet(table([templateColumns.map(c => c[0])], true), `<dataValidations count="${validations.length}">${validations.join('')}</dataValidations>`,
      `<sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews>${cols(templateColumns.map(c => c[1]), styles)}`)],
    ['Instructions', sheet(table([['Column', 'What to write'], ...templateColumns.map(c => [c[0], c[2]])], true), '', cols([20, 80]))],
    ['Categories', sheet(table((categories.length ? categories : ['']).map(c => [c])), '', cols([40]))],
  ];
  const files: Record<string, string> = {
    '[Content_Types].xml': `${head}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>${sheets.map((_, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join('')}</Types>`,
    '_rels/.rels': `${head}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="${rel}/officeDocument" Target="xl/workbook.xml"/></Relationships>`,
    'xl/workbook.xml': `${head}<workbook xmlns="${ns}" xmlns:r="${rel}"><sheets>${sheets.map(([name], i) => `<sheet name="${name}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join('')}</sheets></workbook>`,
    'xl/_rels/workbook.xml.rels': `${head}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${sheets.map((_, i) => `<Relationship Id="rId${i + 1}" Type="${rel}/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join('')}<Relationship Id="rId${sheets.length + 1}" Type="${rel}/styles" Target="styles.xml"/></Relationships>`,
    'xl/styles.xml': `${head}<styleSheet xmlns="${ns}"><fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font></fonts><fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills><borders count="1"><border/></borders><cellStyleXfs count="1"><xf/></cellStyleXfs><cellXfs count="4"><xf/><xf fontId="1" applyFont="1"/><xf numFmtId="14" applyNumberFormat="1"/><xf numFmtId="49" applyNumberFormat="1"/></cellXfs></styleSheet>`,
  };
  sheets.forEach(([, content], i) => { files[`xl/worksheets/sheet${i + 1}.xml`] = content; });
  return zipSync(Object.fromEntries(Object.entries(files).map(([name, content]) => [name, strToU8(content)])));
}

export function downloadPiTemplate(leads: { category: string; subcategory: string }[]) {
  const url = URL.createObjectURL(new Blob([buildPiTemplate(leads) as BlobPart], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' })), link = document.createElement('a');
  link.href = url; link.download = 'PI-import-template.xlsx'; link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
