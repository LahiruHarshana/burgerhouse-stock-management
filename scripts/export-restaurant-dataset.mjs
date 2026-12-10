import { mkdir, writeFile } from 'fs/promises';
import path from 'path';
import ExcelJS from 'exceljs';
import { buildDataset } from './restaurant-menu-engine.mjs';

const root = path.resolve('data/restaurant-menu-seed');
const data = buildDataset();

await mkdir(root, { recursive: true });

const files = {
  'inventory-categories.json': data.categories,
  'inventory-items.json': data.items,
  'stock-locations.json': data.locations,
  'purchase-prices.json': data.items.map(priceRow),
  'unit-conversions.json': data.unitConversions,
  'pos-categories.json': Object.entries(data.posCategoryLabels).map(([code, name]) => ({ code, name, systemEnum: code })),
  'menu-extraction.json': data.menu.map(extraction),
  'sub-recipes.json': data.subRecipes,
  'sub-recipe-ingredients.json': data.subLines,
  'menu-recipes.json': data.menuRecipes,
  'menu-recipe-ingredients.json': data.recipeLines,
  'data-quality-issues.json': data.issues,
  'chef-approval.json': data.chef,
  'food-costing.json': data.costing,
  'seed-manifest.json': { ...data.summary, generatedAt: new Date().toISOString(), databaseWrites: 0 },
};

for (const [name, value] of Object.entries(files)) {
  await writeFile(path.join(root, name), JSON.stringify(value, null, 2));
  await writeFile(path.join(root, name.replace(/\.json$/, '.csv')), toCsv(value));
}

await writeWorkbook(path.join(root, 'Restaurant_Complete_Menu_Inventory_Recipes.xlsx'), data);
console.log(JSON.stringify(data.summary, null, 2));
console.log(`Wrote ${Object.keys(files).length} JSON files, matching CSVs, and the workbook in ${root}`);

function priceRow(it) {
  const usableQty = it.purchasePrice == null ? null : it.purchaseQty * (it.yieldPct / 100);
  const raw = it.purchasePrice == null ? null : it.purchasePrice / it.purchaseQty;
  const usable = usableQty ? it.purchasePrice / usableQty : null;
  return {
    code: it.code, name: it.name, purchaseQty: it.purchaseQty, unit: it.unit,
    totalPurchasePriceLkr: it.purchasePrice, rawUnitCost: raw == null ? null : Math.round(raw * 10000) / 10000,
    yieldPct: it.yieldPct, usableQty, usableUnitCost: usable == null ? null : Math.round(usable * 10000) / 10000,
    costStatus: it.costStatus, source: it.costStatus === 'ESTIMATED' ? 'Provisional Colombo planning rate 2026-12-10. Not a supplier invoice.' : it.notes,
    openingQty: null, openingStatus: 'UNCONFIRMED',
  };
}

function extraction(e) {
  return {
    page: e.page, category: e.sourceCategory, code: e.code, name: e.name, nameSi: e.nameSi,
    description: e.description, sellPriceLkr: e.price, classification: e.classification,
    posEligible: e.classification === 'SELLABLE', priceConfirmed: e.price != null,
    reviewNotes: e.notes || '',
  };
}

function toCsv(rows) {
  const list = Array.isArray(rows) ? rows : [rows];
  if (!list.length) return '';
  const keys = [...new Set(list.flatMap((r) => Object.keys(flatten(r))))];
  const lines = [keys.join(',')];
  for (const row of list) {
    const flat = flatten(row);
    lines.push(keys.map((k) => csv(flat[k])).join(','));
  }
  return `\uFEFF${lines.join('\n')}\n`;
}

function flatten(row, prefix = '', out = {}) {
  if (row == null || typeof row !== 'object' || row instanceof Date) {
    out[prefix || 'value'] = row == null ? '' : String(row);
    return out;
  }
  if (Array.isArray(row)) {
    out[prefix || 'value'] = JSON.stringify(row);
    return out;
  }
  for (const [k, v] of Object.entries(row)) {
    const key = prefix ? `${prefix}.${k}` : k;
    if (v && typeof v === 'object' && !Array.isArray(v)) flatten(v, key, out);
    else out[key] = Array.isArray(v) ? JSON.stringify(v) : v;
  }
  return out;
}

function csv(v) {
  const s = v == null ? '' : String(v);
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

async function writeWorkbook(file, d) {
  const wb = new ExcelJS.Workbook();
  wb.creator = 'Burger House menu seed';
  sheet(wb, '01 Summary', [d.summary]);
  sheet(wb, '02 Menu_Extraction', d.menu.map(extraction));
  sheet(wb, '03 Inventory_Categories', d.categories);
  sheet(wb, '04 Inventory_Items', d.items);
  sheet(wb, '05 Stock_Locations', d.locations);
  sheet(wb, '06 Purchase_Prices', d.items.map(priceRow));
  sheet(wb, '07 Sub_Recipes', d.subRecipes.map(({ lines, ...s }) => s));
  sheet(wb, '08 Sub_Recipe_Ingredients', d.subLines);
  sheet(wb, '09 Menu_Recipes', d.menuRecipes.map(({ lines, ...s }) => ({ ...s, ingredientCount: lines.length })));
  sheet(wb, '10 Recipe_Ingredients', d.recipeLines);
  sheet(wb, '11 POS_Categories', Object.entries(d.posCategoryLabels).map(([code, name]) => ({ code, name })));
  const cost = sheet(wb, '12 Food_Costing', d.costing);
  cost.getColumn('sellPrice').numFmt = '#,##0.00';
  cost.getColumn('recipeCost').numFmt = '#,##0.00';
  sheet(wb, '13 Unit_Conversions', d.unitConversions);
  sheet(wb, '14 Data_Quality_Issues', d.issues);
  sheet(wb, '15 Chef_Approval', d.chef);
  sheet(wb, '16 Seed_Validation', [{
    check: 'Dataset built without a database write',
    printedMenuEntries: d.summary.printedMenuEntries,
    confirmedSellingPrices: d.summary.confirmedSellingPrices,
    inventoryItems: d.summary.inventoryItems,
    subRecipes: d.summary.subRecipes,
    sellableRecipes: d.summary.sellableRecipes,
    productionRecordsCreated: 0,
  }]);
  await wb.xlsx.writeFile(file);
}

function sheet(wb, name, rows) {
  const ws = wb.addWorksheet(name.slice(0, 31));
  const list = rows.map((r) => flatten(r));
  const keys = [...new Set(list.flatMap((r) => Object.keys(r)))];
  ws.columns = keys.map((k) => ({ header: k, key: k, width: Math.min(42, Math.max(14, k.length + 2)) }));
  list.forEach((r) => ws.addRow(r));
  ws.autoFilter = { from: { row: 1, column: 1 }, to: { row: Math.max(list.length + 1, 1), column: keys.length } };
  ws.views = [{ state: 'frozen', ySplit: 1 }];
  ws.getRow(1).font = { bold: true };
  return ws;
}
