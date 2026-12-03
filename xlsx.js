// Minimal .xlsx reader: returns the first visible sheet as rows of text.
// An .xlsx file is a zip of XML files, and browsers can unpack both natively.
const Xlsx = (() => {
  'use strict';

  function zipEntries(bytes) {
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    let end = bytes.length - 22;
    while (end >= 0 && view.getUint32(end, true) !== 0x06054b50) end--;
    if (end < 0) throw new Error('This Excel file looks damaged.');
    const entries = new Map();
    let at = view.getUint32(end + 16, true);
    for (let n = view.getUint16(end + 10, true); n > 0; n--) {
      const nameLength = view.getUint16(at + 28, true);
      const name = new TextDecoder().decode(bytes.subarray(at + 46, at + 46 + nameLength));
      entries.set(name, {
        method: view.getUint16(at + 10, true),
        size: view.getUint32(at + 20, true),
        offset: view.getUint32(at + 42, true),
      });
      at += 46 + nameLength + view.getUint16(at + 30, true) + view.getUint16(at + 32, true);
    }
    return async (name) => {
      const e = entries.get(name);
      if (!e) return null;
      const start = e.offset + 30 + view.getUint16(e.offset + 26, true) + view.getUint16(e.offset + 28, true);
      const data = new Blob([bytes.subarray(start, start + e.size)]);
      const stream = e.method === 8 ? data.stream().pipeThrough(new DecompressionStream('deflate-raw')) : data.stream();
      return new DOMParser().parseFromString(await new Response(stream).text(), 'application/xml');
    };
  }

  const all = (node, tag) => [...node.getElementsByTagNameNS('*', tag)];

  // Joins formatted runs, leaving out phonetic guides.
  const textOf = (node) => all(node, 't')
    .filter((t) => t.parentNode.localName !== 'rPh').map((t) => t.textContent).join('');

  // "C12" -> [11, 2] (row, column)
  function position(ref) {
    const [, letters, row] = /^([A-Z]+)(\d+)$/.exec(ref);
    return [row - 1, [...letters].reduce((n, c) => n * 26 + c.charCodeAt(0) - 64, 0) - 1];
  }

  async function read(bytes) {
    const open = zipEntries(bytes);
    const workbook = await open('xl/workbook.xml');
    if (!workbook) throw new Error('This is not an Excel workbook. Use .xlsx or .csv, or paste the words.');
    const sheets = all(workbook, 'sheet');
    const visible = sheets.filter((s) => !s.getAttribute('state') || s.getAttribute('state') === 'visible');
    const sheet = visible[0] || sheets[0];
    const link = all(await open('xl/_rels/workbook.xml.rels'), 'Relationship')
      .find((r) => r.getAttribute('Id') === sheet.getAttribute('r:id'));
    const target = link.getAttribute('Target');
    const xml = await open(target.startsWith('/') ? target.slice(1) : `xl/${target}`);
    const sharedXml = await open('xl/sharedStrings.xml');
    const shared = sharedXml ? all(sharedXml, 'si').map(textOf) : [];

    const rows = [];
    all(xml, 'row').forEach((row) => {
      const rowIndex = row.getAttribute('r') ? row.getAttribute('r') - 1 : rows.length;
      const cells = rows[rowIndex] = [];
      all(row, 'c').forEach((c) => {
        const column = c.getAttribute('r') ? position(c.getAttribute('r'))[1] : cells.length;
        const type = c.getAttribute('t');
        const value = all(c, 'v')[0]?.textContent ?? '';
        cells[column] = type === 's' ? shared[value] ?? '' : type === 'inlineStr' ? textOf(c) : value;
      });
    });

    // A category merged down several rows applies to each of them.
    all(xml, 'mergeCell').forEach((m) => {
      const [from, to = from] = m.getAttribute('ref').split(':').map(position);
      if (from[1] !== to[1]) return; // titles merged across columns are not data
      const value = rows[from[0]]?.[from[1]];
      for (let r = from[0] + 1; r <= Math.min(to[0], rows.length - 1); r++) {
        if (rows[r]) rows[r][from[1]] = value;
      }
    });

    return {
      sheet: sheet.getAttribute('name'),
      otherSheets: visible.length - 1,
      rows: Array.from(rows, (r) => Array.from(r || [], (c) => c ?? '')).filter((r) => r.some((c) => c.trim())),
    };
  }

  // Tab-separated text, the same as copying the cells out of Excel.
  const toText = (rows) => rows.map((r) => r.map((c) => (/[\t\n\r]|^"/.test(c) ? `"${c.replace(/"/g, '""')}"` : c))
    .join('\t')).join('\n');

  return { read, toText };
})();
