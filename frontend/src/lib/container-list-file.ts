export interface ContainerListInput { containerId: string; supplier: string; lines: { material: string; quantity: number }[] }
export interface ContainerTable { lists: ContainerListInput[]; problems: string[] }

const norm = (value: unknown) => String(value ?? '').toLowerCase().replace(/[^a-z0-9一-鿿]+/g, ' ').trim();
/** Same rule as the server: Supplier-Number, for example Rahul-6. */
export const isContainerId = (value: string) => /^[^\s-][^-]*-\d+$/u.test(value.trim().replace(/\s*-\s*/g, '-'));
export const cleanContainerId = (value: string) => value.trim().replace(/\s*-\s*/g, '-').replace(/\s+/g, ' ');

/**
 * Container lists from a sheet with one row per material: a Container ID column (Rahul-1, Rahul-6, ...), a Material column and a Quantity column.
 * A Supplier column is optional. A blank Container ID continues the container above (merged cells).
 * Rows that cannot be used are reported in `problems` instead of being guessed.
 */
export function parseContainerTable(table: string[][]): ContainerTable {
  for (let h = 0; h < Math.min(table.length, 30); h++) {
    let id = -1, material = -1, qty = -1, supplier = -1;
    (table[h] || []).forEach((raw, i) => {
      const n = norm(raw); if (!n) return;
      if (id < 0 && /(container|box id|箱号|集装箱|柜号)/.test(n)) id = i;
      else if (qty < 0 && /(qty|quantity|数量)/.test(n)) qty = i;
      else if (supplier < 0 && /(supplier|vendor|供应商)/.test(n)) supplier = i;
      else if (material < 0 && /(material|item|desc|product|goods|name|品名|材料|物料)/.test(n)) material = i;
    });
    if (id < 0 || material < 0 || qty < 0) continue;
    const lists = new Map<string, ContainerListInput>(), problems: string[] = [];
    let last = '';
    table.slice(h + 1).forEach((row, n) => {
      const at = (i: number) => (i < 0 ? '' : String(row[i] ?? '').trim()), rowNo = h + n + 2;
      if (!row.some(c => String(c ?? '').trim())) return;
      const rawId = at(id) || last; last = rawId;
      const text = at(material), quantity = Math.round(Number(at(qty).replace(/,/g, '')));
      if (!rawId) { problems.push(`Row ${rowNo}: Container ID is missing.`); return; }
      if (!isContainerId(rawId)) { problems.push(`Row ${rowNo}: "${rawId}" is not a container ID like Rahul-6.`); return; }
      if (!text) { problems.push(`Row ${rowNo}: Material is missing.`); return; }
      if (!Number.isSafeInteger(quantity) || quantity < 1) { problems.push(`Row ${rowNo}: Quantity must be a whole number above zero.`); return; }
      const containerId = cleanContainerId(rawId), key = containerId.toLowerCase();
      if (!lists.has(key)) lists.set(key, { containerId, supplier: at(supplier) || containerId.replace(/-\d+$/, ''), lines: [] });
      lists.get(key)!.lines.push({ material: text, quantity });
    });
    return { lists: [...lists.values()], problems };
  }
  return { lists: [], problems: ['Could not find the columns Container ID, Material and Quantity in the first rows of this file.'] };
}
