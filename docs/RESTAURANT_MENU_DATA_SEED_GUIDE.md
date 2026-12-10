# Restaurant menu data seed

Source of truth for names and selling prices: `Special (5).pdf`, both pages, extracted 2026-12-10.

The database is MongoDB via Mongoose. There is no Prisma schema and no tenant model. Branch is the string `Main` on locations. Recipes use `kind` `MENU` or `SUB`. POS categories were extended on the existing `posCategory` enum so every printed menu section can be stored explicitly.

## What was extracted

- 110 printed menu entries.
- 105 entries with a printed LKR price.
- 5 unpriced breakfast entries: Poke Bowl, Coconut Roti, Smoothie Bowl, Sandwich, More Roti Varieties.
- Poke Bowl, Smoothie Bowl, Sandwich, and More Roti Varieties are category or generic references. They are not POS products and have no invented price.
- Coconut Roti is a real product with no printed price (`PRICE_PENDING`). It stays inactive.
- Food Platter has a printed price of LKR 1,400 but the contents are not printed (`REVIEW_REQUIRED`). It stays inactive.

Confirmed examples:

| Item | Price (LKR) |
|---|---|
| Chicken Burger | 1,800 |
| Chicken Fried Rice | 1,350 |
| Cheese Kottu | 1,900 |
| Grilled Tuna Poke Bowl | 1,900 |
| Egg & Cheese Hopper | 550 |
| Two Paratha | 350 |
| Watalappan | 600 |

Two Paratha and Two Coconut Rotis are one sale each. The selling recipe yield is 1 serving. The ingredient quantity is 2 pieces.

## Codes

- Inventory: `MEAT-001`, `FISH-001`, `VEG-001`, `BAK-001`, and the same pattern.
- Sub-recipes: `SB-...`
- Menu recipes: `MN-...`

These codes do not replace the older demo codes such as `BUN-01` or `CHICKEN-BURGER`.

## Units

Stock units are `g`, `ml`, or `pcs`.

- 1 kg = 1,000 g
- 1 L = 1,000 ml
- 1 dozen eggs = 12 pcs

Weight is not converted to volume. Recipe quantities are in the ingredient's stock unit, or in the sub-recipe's yield unit (grams of sauce, pieces of roti).

## Cost and yield

Purchase prices in the workbook are **ESTIMATED** Colombo planning rates dated 2026-12-10. They are not supplier invoices. Curry leaves (`HERB-002`) have no price, so any recipe that uses them, including chicken curry, is `INCOMPLETE` and is not given a zero cost.

```
usable quantity = purchase quantity × yield% / 100
usable unit cost = purchase price / usable quantity
line cost = quantity × usable unit cost
food cost % = recipe cost / selling price × 100
```

Yield is applied once in the workbook. The live app's `recipeCost` also grosses up by `yieldPct` when `costPerUnit` is a raw purchase cost. Estimated prices are **not** written to `costPerUnit`, so the live reports do not treat estimates as stock value.

Opening quantities are unknown. The seed writes no stock movements and leaves `costPerUnit` at 0.

Gross margin here is food gross margin only. Labour, utilities, overhead, and tax are not included. No tax rate was printed.

## Stock deduction

Sales already explode nested sub-recipes and deduct raw items once (`src/lib/recipe.js`). Prepared batches are not also held as stock, so the same component is not deducted twice. Inactive recipes are hidden from the terminal list. The sales API still deducts if it is given a recipe id directly; do not activate these drafts until the chef approves them.

## Approval

Every recipe and ingredient line is `PENDING_CHEF` in `chef-approval.json` and the Chef_Approval sheet. An inventory manager still has to replace estimated purchase prices with invoices before costs are posted through GRN.

## Commands

Validate the dataset (no database):

```bash
npm run menu:validate
```

Regenerate JSON, CSV, and the workbook:

```bash
npm run menu:export
```

Dry-run (no connection):

```bash
npm run menu:seed
```

Import into a **local test database**:

```bash
MONGODB_URI="mongodb://127.0.0.1:27017/burger_stock_menu_review" node scripts/seed-restaurant-menu.mjs --apply
```

Running it again skips existing codes.

## Production

Do not point this seed at the Atlas URI in `.env`. The script refuses `mongodb.net` and `mongodb+srv` unless `ALLOW_PRODUCTION_SEED=yes` is set. That flag is only for an explicit approval after a backup.

Before any production import:

1. Back up the database.
2. Confirm locations are real rooms, not just proposed names.
3. Confirm chef quantities.
4. Enter verified purchase costs through GRN rather than the estimated sheet.
5. Activate a recipe only after approval (`active` is false on every seeded recipe).

Recovery: the seed does not delete or overwrite existing codes. A failed run can be repeated. To remove only this import from the test database, drop `burger_stock_menu_review`. Do not drop the live database.

## Files

Dataset: `data/restaurant-menu-seed/`

Workbook: `data/restaurant-menu-seed/Restaurant_Complete_Menu_Inventory_Recipes.xlsx`

Source data: `scripts/restaurant-menu-data.mjs`
