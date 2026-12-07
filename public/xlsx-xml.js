// The two bits of XML plumbing the sheet writer and the chart writer both
// need. They live apart so charts can use them without the two files having
// to import each other.

export const escapeXml = (value) =>
  String(value)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;")
    // Control characters are not valid in XML at all and would break the file.
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, "");

// 0 → A, 25 → Z, 26 → AA.
export function columnName(index) {
  let name = "";
  let n = index;
  while (n >= 0) {
    name = String.fromCharCode(65 + (n % 26)) + name;
    n = Math.floor(n / 26) - 1;
  }
  return name;
}
