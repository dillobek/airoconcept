import { test } from "node:test";
import assert from "node:assert/strict";
import {
  overlaps, findConflicts, validateSlot, dayPosition, handoffFor, orderRisk, dayRange, todayIso, daysLeftLabelUz,
  PERMISSION_GROUPS, ALL_PERMISSIONS,
} from "../src/index.js";

const t = (h: number, m = 0) => new Date(Date.UTC(2026, 10, 29, h - 5, m)); // Toshkent vaqti

test("koordinatsiya: to'qnashuv — bir odam/mashina bir vaqtda ikki joyda emas", () => {
  assert.ok(overlaps({ startsAt: t(9), endsAt: t(11) }, { startsAt: t(10), endsAt: t(12) }));
  assert.ok(!overlaps({ startsAt: t(9), endsAt: t(10) }, { startsAt: t(10), endsAt: t(11) }), "chegaralar tegishi to'qnashuv emas");
  const existing = [
    { id: "a", startsAt: t(9), endsAt: t(11), assigneeId: "u1", vehicleId: "v1" },
    { id: "b", startsAt: t(13), endsAt: t(15), assigneeId: "u2" },
    { id: "c", startsAt: t(9), endsAt: t(12), assigneeId: "u3", status: "CANCELLED" },
  ];
  assert.deepEqual(findConflicts(existing, { startsAt: t(10), endsAt: t(12), assigneeId: "u1" }), [{ eventId: "a", resource: "assignee" }]);
  assert.deepEqual(findConflicts(existing, { startsAt: t(10), endsAt: t(12), vehicleId: "v1", assigneeId: "u9" }), [{ eventId: "a", resource: "vehicle" }]);
  assert.deepEqual(findConflicts(existing, { startsAt: t(10), endsAt: t(12), assigneeId: "u3" }), [], "bekor qilingan hisobga olinmaydi");
  assert.deepEqual(findConflicts(existing, { id: "a", startsAt: t(10), endsAt: t(12), assigneeId: "u1" }), [], "o'zini o'zi bilan solishtirmaydi");
});

test("koordinatsiya: vaqt tekshiruvi va jadvaldagi joy", () => {
  assert.equal(validateSlot({ startsAt: t(10), endsAt: t(9) }), "Tugash vaqti boshlanishdan keyin bo'lishi kerak");
  assert.equal(validateSlot({ startsAt: t(10), endsAt: t(10, 10) }), "Kamida 15 daqiqa");
  assert.equal(validateSlot({ startsAt: t(6), endsAt: t(20) }), "Bitta tadbir 12 soatdan oshmasin");
  assert.equal(validateSlot({ startsAt: t(10), endsAt: t(11) }), null);
  const { start } = dayRange("2026-11-29");
  assert.equal(start.toISOString(), "2026-11-28T19:00:00.000Z");
  assert.deepEqual(dayPosition({ startsAt: t(8), endsAt: t(19) }, start), { leftPct: 0, widthPct: 100 });
  assert.deepEqual(dayPosition({ startsAt: t(13, 30), endsAt: t(19) }, start), { leftPct: 50, widthPct: 50 });
  assert.equal(todayIso(new Date("2026-11-29T20:00:00Z")), "2026-11-30", "Toshkentda yarim tundan keyin — ertangi kun");
  assert.throws(() => dayRange("29.11.2026"));
});

test("koordinatsiya: bo'limlar orasida topshirish va kechikish", () => {
  const now = t(12);
  const h = handoffFor("PLACED", new Date(now.getTime() - 30 * 3600_000), now);
  assert.ok(h && h.overdue && h.to === "O'lchov" && h.waitedHours === 30);
  const planned = handoffFor("PLACED", new Date(now.getTime() - 30 * 3600_000), now, ["MEASURE"]);
  assert.ok(planned && planned.planned && !planned.overdue, "o'lchov belgilangan bo'lsa — kechikmagan");
  assert.equal(handoffFor("IN_PRODUCTION", now, now), null, "sex bosqichi topshirish emas");
});

test("koordinatsiya: muddat xavfi", () => {
  const now = new Date("2026-11-29T07:00:00Z");
  const created = new Date("2026-11-01T07:00:00Z");
  assert.equal(orderRisk(created, new Date("2026-11-30T07:00:00Z"), now).level, "bad");
  assert.equal(orderRisk(created, new Date("2026-12-04T07:00:00Z"), now).level, "warn");
  assert.equal(orderRisk(created, new Date("2026-12-30T07:00:00Z"), now).level, "ok");
  assert.equal(orderRisk(created, new Date("2026-12-30T07:00:00Z"), now, { lateWorkOrders: 1 }).level, "warn");
  assert.equal(orderRisk(created, new Date("2026-11-27T07:00:00Z"), now).daysLeft, -2);
  assert.equal(daysLeftLabelUz(-2), "2 kun kechikdi");
  assert.equal(daysLeftLabelUz(0), "bugun");
});

test("huquqlar: har bir huquq bitta guruhda", () => {
  const all = PERMISSION_GROUPS.flatMap((g) => g.items);
  assert.equal(new Set(all).size, all.length);
  assert.deepEqual([...all].sort(), [...ALL_PERMISSIONS].sort());
});
