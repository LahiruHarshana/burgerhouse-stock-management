import { items, subRecipes, sections, categories, locations, unitConversions, posCategoryLabels, SOURCE } from './restaurant-menu-data.mjs';

const itemMap = Object.fromEntries(items.map((i) => [i.code, i]));
const subMap = Object.fromEntries(subRecipes.map((s) => [s.code, s]));

export function usableUnitCost(it) {
  if (it.costStatus !== 'ESTIMATED' && it.costStatus !== 'VERIFIED') return null;
  if (it.purchasePrice == null || !it.purchaseQty) return null;
  const usable = it.purchaseQty * ((it.yieldPct || 100) / 100);
  if (!usable) return null;
  return it.purchasePrice / usable;
}

const memo = new Map();

export function subCost(code, stack = new Set()) {
  if (memo.has(code)) return memo.get(code);
  if (stack.has(code)) {
    const err = new Error(`Circular recipe dependency: ${code}`);
    err.code = 'CYCLE';
    throw err;
  }
  const sub = subMap[code];
  if (!sub) {
    const err = new Error(`Unknown sub-recipe ${code}`);
    err.code = 'MISSING';
    throw err;
  }
  stack.add(code);
  let total = 0;
  let incomplete = false;
  const lines = sub.lines.map(([ref, qty]) => {
    const row = componentCost(ref, qty, stack);
    if (row.lineCost == null) incomplete = true;
    else total += row.lineCost;
    return row;
  });
  stack.delete(code);
  const result = {
    total: incomplete ? null : round2(total),
    unit: incomplete ? null : round2(total / sub.yieldQty),
    incomplete,
    lines,
  };
  memo.set(code, result);
  return result;
}

export function componentCost(code, qty, stack = new Set()) {
  if (itemMap[code]) {
    const it = itemMap[code];
    const unitCost = usableUnitCost(it);
    return {
      code, name: it.name, qty, unit: it.unit, kind: 'ITEM',
      basis: 'usable',
      unitCost: unitCost == null ? null : round4(unitCost),
      lineCost: unitCost == null ? null : round2(unitCost * qty),
      costStatus: it.costStatus,
    };
  }
  if (subMap[code]) {
    const sub = subMap[code];
    const cost = subCost(code, stack);
    return {
      code, name: sub.name, qty, unit: sub.yieldUnit, kind: 'SUB',
      basis: 'prepared',
      unitCost: cost.unit,
      lineCost: cost.unit == null ? null : round2(cost.unit * qty),
      costStatus: cost.incomplete ? 'INCOMPLETE' : 'ESTIMATED',
    };
  }
  const err = new Error(`Unknown ingredient ${code}`);
  err.code = 'MISSING';
  throw err;
}

function round2(n) { return Math.round(n * 100) / 100; }
function round4(n) { return Math.round(n * 10000) / 10000; }

export function buildDataset() {
  const menu = [];
  for (const section of sections) {
    section.items.forEach((entry, index) => {
      menu.push({ ...entry, page: section.page, sourceCategory: section.source, posCategory: section.key, sort: index + 1 });
    });
  }

  const menuRecipes = menu.filter((e) => ['SELLABLE', 'PRICE_PENDING', 'REVIEW_REQUIRED'].includes(e.classification));
  const recipeLines = [];
  const costing = [];
  const chef = [];

  for (const recipe of menuRecipes) {
    let total = 0;
    let incomplete = false;
    recipe.lines.forEach(([code, qty], i) => {
      const row = componentCost(code, qty);
      if (row.lineCost == null) incomplete = true;
      else total += row.lineCost;
      recipeLines.push({
        recipeCode: recipe.code, line: i + 1, ...row,
        verificationStatus: 'PENDING_CHEF',
      });
      chef.push({
        recipeCode: recipe.code, recipeName: recipe.name, line: i + 1,
        proposedIngredient: row.name, proposedCode: code, proposedQty: qty, proposedUnit: row.unit,
        approvedIngredient: '', approvedQty: '', approvalStatus: 'PENDING', approvedBy: '', approvalDate: '', notes: recipe.notes || '',
      });
    });
    const price = recipe.price;
    const cost = incomplete ? null : round2(total);
    const profit = price && cost != null ? round2(price - cost) : null;
    const margin = price && cost != null ? round2(((price - cost) / price) * 100) : null;
    const foodCostPct = price && cost != null ? round2((cost / price) * 100) : null;
    costing.push({
      code: recipe.code, name: recipe.name, category: recipe.sourceCategory,
      sellPrice: price, recipeCost: cost, grossProfit: profit, grossMarginPct: margin, foodCostPct,
      costStatus: incomplete ? 'INCOMPLETE' : 'ESTIMATED',
      approvalStatus: 'PENDING_CHEF',
      posEligible: recipe.classification === 'SELLABLE',
      limitation: 'Food gross margin only. Labour, utilities, overhead, packaging labour and tax are excluded. No tax rate is known.',
    });
  }

  const subLines = [];
  for (const sub of subRecipes) {
    const cost = subCost(sub.code);
    sub.lines.forEach(([code, qty], i) => {
      const row = componentCost(code, qty);
      subLines.push({ recipeCode: sub.code, line: i + 1, ...row, verificationStatus: 'PENDING_CHEF' });
      chef.push({
        recipeCode: sub.code, recipeName: sub.name, line: i + 1,
        proposedIngredient: row.name, proposedCode: code, proposedQty: qty, proposedUnit: row.unit,
        approvedIngredient: '', approvedQty: '', approvalStatus: 'PENDING', approvedBy: '', approvalDate: '', notes: sub.notes || '',
      });
    });
    sub.batchCost = cost.total;
    sub.unitCost = cost.unit;
    sub.costStatus = cost.incomplete ? 'INCOMPLETE' : 'ESTIMATED';
  }

  const issues = [];
  for (const entry of menu) {
    if (entry.price == null) issues.push({ type: 'MISSING_PRICE', code: entry.code, name: entry.name, detail: entry.classification });
    if (entry.classification !== 'SELLABLE') issues.push({ type: 'NOT_ACTIVATED', code: entry.code, name: entry.name, detail: entry.notes || entry.classification });
    if (entry.notes) issues.push({ type: 'ASSUMPTION', code: entry.code, name: entry.name, detail: entry.notes });
  }
  for (const it of items) {
    if (it.costStatus !== 'VERIFIED') issues.push({ type: 'UNCONFIRMED_COST', code: it.code, name: it.name, detail: it.costStatus });
    issues.push({ type: 'OPENING_STOCK_UNKNOWN', code: it.code, name: it.name, detail: 'No physical count. Opening quantity is not fabricated.' });
    if (it.notes) issues.push({ type: 'ASSUMPTION', code: it.code, name: it.name, detail: it.notes });
  }
  issues.push({ type: 'STOCK_LOCATION', code: '', name: '', detail: 'Locations other than Main Store are proposed and need confirmation before they are treated as real rooms.' });
  issues.push({ type: 'YIELD', code: '', name: '', detail: 'Usable yield percentages are planning assumptions, not a kitchen yield study.' });

  const priced = menu.filter((e) => e.price != null);
  const summary = {
    source: SOURCE,
    printedMenuEntries: menu.length,
    confirmedSellingPrices: priced.length,
    unpricedEntries: menu.filter((e) => e.price == null).length,
    sellableRecipes: menuRecipes.filter((e) => e.classification === 'SELLABLE').length,
    pricePendingRecipes: menuRecipes.filter((e) => e.classification === 'PRICE_PENDING').length,
    reviewRequiredRecipes: menuRecipes.filter((e) => e.classification === 'REVIEW_REQUIRED').length,
    inventoryCategories: categories.length,
    inventoryItems: items.length,
    subRecipes: subRecipes.length,
    menuIngredientLines: recipeLines.length,
    subIngredientLines: subLines.length,
    ingredientMappings: recipeLines.length + subLines.length,
    posCategories: Object.keys(posCategoryLabels).length,
    verifiedPurchasePrices: items.filter((i) => i.costStatus === 'VERIFIED').length,
    estimatedPurchasePrices: items.filter((i) => i.costStatus === 'ESTIMATED').length,
    unavailablePurchasePrices: items.filter((i) => i.costStatus === 'NOT_AVAILABLE').length,
    recipesPendingChefApproval: menuRecipes.length + subRecipes.length,
    productionSeed: 'NOT_RUN',
  };

  return {
    summary, menu, menuRecipes, recipeLines, subRecipes, subLines, costing, chef, issues,
    items, categories, locations, unitConversions, posCategoryLabels,
  };
}
