// 积分明细 CSV 导出纯函数：UTF-8 BOM、正确转义、防公式注入（不联网，可被单测直接引用）。

// 表格软件会把这些开头字符当公式执行；前置单引号让单元格按纯文本处理。
const FORMULA_LEADING = ['=', '+', '-', '@', '\t', '\r']

/** UTF-8 BOM（导出与单测共用）。 */
export const CSV_BOM = String.fromCharCode(0xfeff)

/** 防公式注入：以 = + - @ 或制表/回车开头的单元格前置单引号。 */
export function csvSafeValue(value) {
  const text = value === null || value === undefined ? '' : String(value)
  if (text.length > 0 && FORMULA_LEADING.includes(text[0])) {
    return "'" + text
  }
  return text
}

/** 单个 CSV 单元格：含逗号 / 引号 / 换行时双引号包裹，内部引号成对转义。 */
export function toCsvCell(value) {
  const text = csvSafeValue(value)
  if (/[",\r\n]/.test(text)) {
    return '"' + text.replace(/"/g, '""') + '"'
  }
  return text
}

/**
 * 由行对象拼 CSV 文本。
 * headers: [{ key, label }]；rows: 与 key 对应的对象数组。
 */
export function buildCsv(rows, headers) {
  const head = headers.map((h) => toCsvCell(h.label)).join(',')
  const body = rows.map((row) => headers.map((h) => toCsvCell(row[h.key])).join(','))
  return [head, ...body].join('\r\n')
}

/** 带 UTF-8 BOM 的 CSV Blob（Excel / WPS 打开中文不乱码）。 */
export function csvBlob(text) {
  return new Blob([CSV_BOM + text], { type: 'text/csv;charset=utf-8;' })
}

/** 文件名日期片段：YYYYMMDD。 */
export function csvDateStamp(d = new Date()) {
  const p = (n) => String(n).padStart(2, '0')
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}`
}

/** 导出文件名：`<prefix>-YYYYMMDD.csv`。 */
export function csvFilename(prefix, d = new Date()) {
  return `${prefix}-${csvDateStamp(d)}.csv`
}
