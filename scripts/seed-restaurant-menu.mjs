/**
 * Idempotent menu seed. Dry-run unless --apply is passed.
 * Refuses a remote Atlas host unless ALLOW_PRODUCTION_SEED=yes.
 * Never writes opening stock, purchase invoices, or estimated costs into costPerUnit.
 * Existing codes are skipped, never overwritten.
 *
 *   npm run menu:seed
 *   MONGODB_URI="mongodb://127.0.0.1:27017/burger_stock_menu_review" node scripts/seed-restaurant-menu.mjs --apply
 */
import mongoose from 'mongoose';
import { readFileSync, existsSync } from 'fs';
import { buildDataset } from './restaurant-menu-engine.mjs';

const apply = process.argv.includes('--apply');
const data = buildDataset();
const report = {
  mode: apply ? 'apply' : 'dry-run',
  categoriesCreated: 0, categoriesReused: 0,
  locationsCreated: 0, locationsReused: 0,
  itemsCreated: 0, itemsReused: 0, itemsSkippedConflict: 0,
  subRecipesCreated: 0, subRecipesReused: 0,
  menuRecipesCreated: 0, menuRecipesReused: 0,
  stockMovements: 0, costsWritten: 0,
};

if (!apply) {
  console.log(JSON.stringify({ ...report, summary: data.summary, note: 'No database connection was opened.' }, null, 2));
  process.exit(0);
}

const env = existsSync('.env') ? Object.fromEntries(
  readFileSync('.env', 'utf8').split('\n').filter((l) => l.includes('=') && !l.trim().startsWith('#')).map((l) => {
    const i = l.indexOf('=');
    return [l.slice(0, i).trim(), l.slice(i + 1).trim().replace(/^["']|["']$/g, '')];
  }),
) : {};
const uri = process.env.MONGODB_URI || env.MONGODB_URI;
if (!uri) { console.error('MONGODB_URI is required for --apply'); process.exit(1); }
if (/mongodb\.net|mongodb\+srv/i.test(uri) && process.env.ALLOW_PRODUCTION_SEED !== 'yes') {
  console.error('Refusing to write to a remote MongoDB host. This seed is for a local or test database.');
  console.error('Set ALLOW_PRODUCTION_SEED=yes only after an explicit production approval.');
  process.exit(1);
}

await mongoose.connect(uri);
const db = mongoose.connection.db;
try {
  const catId = {};
  for (const c of data.categories) {
    const existing = await db.collection('categories').findOne({ name: c.name });
    if (existing) { catId[c.name] = existing._id; report.categoriesReused++; continue; }
    const ins = await db.collection('categories').insertOne({ name: c.name, kind: c.kind, sort: c.sort });
    catId[c.name] = ins.insertedId;
    report.categoriesCreated++;
  }
  const locId = {};
  for (const loc of data.locations) {
    const existing = await db.collection('locations').findOne({ name: loc.name, branch: loc.branch });
    if (existing) { locId[loc.name] = existing._id; report.locationsReused++; continue; }
    const ins = await db.collection('locations').insertOne({
      name: loc.name, type: loc.type, branch: loc.branch, active: true,
    });
    locId[loc.name] = ins.insertedId;
    report.locationsCreated++;
  }

  const itemId = {};
  const now = new Date();
  for (const it of data.items) {
    const existing = await db.collection('items').findOne({ code: it.code });
    if (existing) { itemId[it.code] = existing._id; report.itemsReused++; continue; }
    const byName = await db.collection('items').findOne({ name: it.name });
    if (byName) { report.itemsSkippedConflict++; itemId[it.code] = byName._id; continue; }
    const ins = await db.collection('items').insertOne({
      code: it.code, name: it.name, nameSi: it.nameSi, category: catId[it.category],
      type: it.type, unit: it.unit, purchaseUnits: purchaseUnits(it),
      yieldPct: it.yieldPct, reorderLevel: it.reorderLevel, maxLevel: it.maxLevel,
      defaultLocation: locId[it.location] || locId['Main Store'],
      costPerUnit: 0, lastPurchasePrice: 0, sellPrice: 0,
      trackExpiry: it.trackExpiry, perishable: it.trackExpiry,
      beverage: { isBeverage: it.isBeverage, container: '', containerSize: 0, depositValue: 0 },
      notes: [`Cost status: ${it.costStatus}. Estimated prices were NOT written to cost.`, it.notes].filter(Boolean).join(' '),
      active: true, createdAt: now, updatedAt: now,
    });
    itemId[it.code] = ins.insertedId;
    report.itemsCreated++;
  }

  const subId = {};
  for (const sub of topo(data.subRecipes)) {
    const existing = await db.collection('recipes').findOne({ code: sub.code });
    if (existing) { subId[sub.code] = existing._id; report.subRecipesReused++; continue; }
    const ins = await db.collection('recipes').insertOne(recipeDoc(sub, 'SUB', itemId, subId, now));
    subId[sub.code] = ins.insertedId;
    report.subRecipesCreated++;
  }
  for (const recipe of data.menuRecipes) {
    const existing = await db.collection('recipes').findOne({ code: recipe.code });
    if (existing) { report.menuRecipesReused++; continue; }
    await db.collection('recipes').insertOne(recipeDoc(recipe, 'MENU', itemId, subId, now));
    report.menuRecipesCreated++;
  }
} finally {
  await mongoose.disconnect();
}
console.log(JSON.stringify(report, null, 2));

function purchaseUnits(it) {
  if (it.unit === 'g') return [{ name: 'kg', factor: 1000 }];
  if (it.unit === 'ml') return [{ name: 'L', factor: 1000 }];
  if (it.code === 'EGG-001') return [{ name: 'dozen', factor: 12 }];
  return [];
}

function recipeDoc(recipe, kind, itemId, subId, now) {
  const lines = recipe.lines.map(([code, qty]) => {
    if (itemId[code]) return { item: itemId[code], qty, note: 'PENDING_CHEF usable quantity. Estimated.' };
    if (subId[code]) return { subRecipe: subId[code], qty, note: 'PENDING_CHEF prepared quantity. Estimated.' };
    throw new Error(`Unresolved ingredient ${code} on ${recipe.code}`);
  });
  return {
    code: recipe.code, name: recipe.name, nameSi: recipe.nameSi || '', kind,
    yieldQty: kind === 'SUB' ? recipe.yieldQty : 1,
    lines, modifiers: [],
    posCategory: kind === 'MENU' ? recipe.posCategory : undefined,
    sellPrice: kind === 'MENU' ? (recipe.price || 0) : 0,
    cachedCost: 0, costUpdatedAt: now,
    active: false,
    createdAt: now, updatedAt: now,
  };
}

function topo(subs) {
  const map = Object.fromEntries(subs.map((s) => [s.code, s]));
  const out = [];
  const seen = new Set();
  const stack = new Set();
  function visit(code) {
    if (seen.has(code)) return;
    if (stack.has(code)) throw new Error(`Circular sub-recipe ${code}`);
    const sub = map[code];
    if (!sub) return;
    stack.add(code);
    for (const [ref] of sub.lines) if (map[ref]) visit(ref);
    stack.delete(code);
    seen.add(code);
    out.push(sub);
  }
  subs.forEach((s) => visit(s.code));
  return out;
}
