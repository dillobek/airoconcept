import { test } from "node:test";
import assert from "node:assert/strict";
import {
  resolvePermissions, DEFAULT_ROLE_PERMISSIONS, ALL_PERMISSIONS, hasAny,
  avgCostAfterReceipt, canIssue, adjustmentDelta, stockValueTiyin,
  nextStage, bomRequirement, shortages, purchaseStatusAfterReceive, purchaseTotalTiyin, payrollBalance, pieceEarning,
  validatePassword, lockMinutes,
} from "../src/index.js";

test("huquqlar: rahbar hammasi, mijoz hech narsa, noma'lum huquq tashlanadi", () => {
  assert.equal(resolvePermissions("OWNER", []).length, ALL_PERMISSIONS.length, "rahbar huquqini kamaytirib bo'lmaydi");
  assert.deepEqual(resolvePermissions("CLIENT", ["inventory.view"]), []);
  assert.deepEqual(resolvePermissions("MANAGER", null), DEFAULT_ROLE_PERMISSIONS.MANAGER);
  assert.deepEqual(resolvePermissions("WAREHOUSE", ["inventory.view", "hack.all", "roles.manage"]), ["inventory.view"]);
  assert.ok(hasAny(["inventory.view"], ["inventory.move", "inventory.view"]));
});

test("ombor: o'rtacha tannarx, chiqim, inventarizatsiya", () => {
  // 10 dona × 100 000 so'm, keyin 10 dona × 120 000 so'm => 110 000 so'm
  const b = { qtyMilli: 10_000, reservedMilli: 0, avgCostTiyin: 10_000_000 };
  assert.equal(avgCostAfterReceipt(b, 10_000, 12_000_000), 11_000_000);
  assert.equal(avgCostAfterReceipt({ qtyMilli: 0, reservedMilli: 0, avgCostTiyin: 0 }, 2_500, 7_000), 7_000);
  assert.deepEqual(canIssue({ qtyMilli: 5_000, reservedMilli: 3_000, avgCostTiyin: 1 }, 3_000), { ok: false, reason: "Omborda yetarli emas (bo'sh qoldiq: 2)" });
  assert.deepEqual(canIssue({ qtyMilli: 5_000, reservedMilli: 3_000, avgCostTiyin: 1 }, 3_000, true), { ok: true });
  assert.equal(adjustmentDelta({ qtyMilli: 5_000, reservedMilli: 1_000, avgCostTiyin: 1 }, 4_000), -1_000);
  assert.throws(() => adjustmentDelta({ qtyMilli: 5_000, reservedMilli: 3_000, avgCostTiyin: 1 }, 2_000));
  assert.throws(() => canIssue({ qtyMilli: 5, reservedMilli: 0, avgCostTiyin: 1 }, -1));
  assert.equal(stockValueTiyin(2_500, 10_500_000), 26_250_000);
});

test("ishlab chiqarish: bosqichlar, spetsifikatsiya, yetishmovchilik", () => {
  assert.equal(nextStage("PLANNED"), "CUTTING");
  assert.equal(nextStage("QC"), "DONE");
  assert.equal(nextStage("DONE"), null);
  const req = bomRequirement([{ itemId: "ldsp", qtyMilli: 3_200 }, { itemId: "kromka", qtyMilli: 12_000 }, { itemId: "ldsp", qtyMilli: 800 }], 2);
  assert.deepEqual(req, [{ itemId: "ldsp", qtyMilli: 8_000 }, { itemId: "kromka", qtyMilli: 24_000 }]);
  assert.deepEqual(shortages(req, new Map([["ldsp", 10_000], ["kromka", 20_000]])), [{ itemId: "kromka", qtyMilli: 4_000 }]);
  assert.throws(() => bomRequirement([], 0));
});

test("ta'minot va ish haqi", () => {
  assert.equal(purchaseStatusAfterReceive([{ qtyMilli: 10, receivedMilli: 10 }, { qtyMilli: 5, receivedMilli: 0 }]), "PARTIAL");
  assert.equal(purchaseStatusAfterReceive([{ qtyMilli: 10, receivedMilli: 10 }]), "RECEIVED");
  assert.equal(purchaseTotalTiyin([{ qtyMilli: 20_000, priceTiyin: 10_500_000 }, { qtyMilli: 1_500, priceTiyin: 3_000 }]), 210_004_500);
  assert.equal(payrollBalance([{ kind: "EARNING", amountTiyin: 500_000_00 }, { kind: "ADVANCE", amountTiyin: 200_000_00 }, { kind: "PAYOUT", amountTiyin: 100_000_00 }]), 200_000_00);
  assert.equal(pieceEarning(15_000_00, 3), 45_000_00);
  assert.throws(() => payrollBalance([{ kind: "EARNING", amountTiyin: -1 }]));
});

test("parol siyosati va bloklash", () => {
  assert.ok(validatePassword("short").length > 0);
  assert.ok(validatePassword("Qwerty123456!").some((e) => e.includes("oddiy")));
  assert.ok(validatePassword("malika-yaxshi-ish-2026", { username: "malika" }).length > 0);
  assert.deepEqual(validatePassword("Tog'-Daryo_Sohil#47"), []);
  assert.equal(lockMinutes(4), 0);
  assert.equal(lockMinutes(5), 15);
  assert.equal(lockMinutes(6), 30);
  assert.equal(lockMinutes(40), 1440);
});
