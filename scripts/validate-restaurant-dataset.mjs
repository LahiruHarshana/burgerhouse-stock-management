import assert from 'node:assert/strict';
import { buildDataset, componentCost, subCost } from './restaurant-menu-engine.mjs';

const d = buildDataset();
const byCode = Object.fromEntries(d.menu.map((m) => [m.code, m]));
const costBy = Object.fromEntries(d.costing.map((c) => [c.code, c]));

assert.equal(d.summary.printedMenuEntries, 110, 'printed menu entries');
assert.equal(d.summary.confirmedSellingPrices, 105, 'priced entries');
assert.equal(d.summary.unpricedEntries, 5, 'unpriced entries');
assert.equal(d.menu.filter((m) => m.page === 1).length + d.menu.filter((m) => m.page === 2).length, 110);

for (const [code, price] of [
  ['MN-CHK-BURGER', 1800],
  ['MN-FR-CHK', 1350],
  ['MN-KOT-CHE', 1900],
  ['MN-POKE-TUNA', 1900],
  ['MN-HOP-EGG-CHE', 550],
  ['MN-PARATHA-2', 350],
  ['MN-WATALAPPAN', 600],
]) {
  assert.equal(byCode[code].price, price, code);
}

assert.equal(byCode['MN-POKE-REF'].classification, 'CATEGORY_REFERENCE');
assert.equal(byCode['MN-COCONUT-ROTI'].price, null);
assert.equal(byCode['MN-PARATHA-2'].lines[0][1], 2);
assert.equal(d.menuRecipes.find((r) => r.code === 'MN-PARATHA-2').price, 350);

const codes = new Set();
for (const row of [...d.items, ...d.subRecipes, ...d.menu]) {
  assert.equal(codes.has(row.code), false, `duplicate ${row.code}`);
  codes.add(row.code);
}

const chicken = costBy['MN-CHK-BURGER'];
assert.ok(chicken.recipeCost > 0, 'chicken burger has an estimated cost');
assert.ok(chicken.foodCostPct > 0 && chicken.foodCostPct < 100);
assert.equal(chicken.grossProfit, Math.round((1800 - chicken.recipeCost) * 100) / 100);

const curry = costBy['MN-RC-CHK'];
assert.equal(curry.costStatus, 'INCOMPLETE', 'chicken curry uses curry leaves with no price');
assert.equal(curry.recipeCost, null);

const batch = subCost('SB-CHK-CURRY');
assert.equal(batch.incomplete, true);
const sauce = subCost('SB-HOUSE-MAYO');
assert.equal(sauce.incomplete, false);
assert.ok(sauce.unit > 0);

const seen = new Set();
(function walk(code, stack) {
  if (stack.has(code)) throw new Error(`cycle ${code}`);
  if (seen.has(code)) return;
  const sub = d.subRecipes.find((s) => s.code === code);
  if (!sub) return;
  stack.add(code);
  for (const [ref] of sub.lines) walk(ref, stack);
  stack.delete(code);
  seen.add(code);
})('SB-SHRED-CHICKEN', new Set());

const burgerLines = d.recipeLines.filter((l) => l.recipeCode === 'MN-CHK-BURGER').map((l) => l.code);
assert.ok(burgerLines.includes('SB-CHK-PATTY'));
assert.equal(burgerLines.includes('MEAT-001'), false, 'raw chicken is inside the patty, not also on the burger');

assert.equal(d.summary.verifiedPurchasePrices, 0);
assert.ok(d.summary.estimatedPurchasePrices > 0);
assert.equal(d.items.find((i) => i.code === 'HERB-002').costStatus, 'NOT_AVAILABLE');
assert.equal(componentCost('HERB-002', 1).lineCost, null);

console.log('validate-restaurant-dataset: ok');
console.log(JSON.stringify({
  menu: d.summary.printedMenuEntries,
  priced: d.summary.confirmedSellingPrices,
  sellable: d.summary.sellableRecipes,
  items: d.summary.inventoryItems,
  subs: d.summary.subRecipes,
  mappings: d.summary.ingredientMappings,
  chickenBurgerCost: chicken.recipeCost,
  chickenBurgerFoodCostPct: chicken.foodCostPct,
}, null, 2));
