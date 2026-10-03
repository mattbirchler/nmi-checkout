import { test, expect } from "bun:test";
import { createDb, newId } from "../src/server/db";
import { parseConfig } from "../src/shared/config";

const config = () => {
  const r = parseConfig({ name: "Invoice", charge: { type: "fixed", amount: 2500 } });
  if (!r.ok) throw new Error("bad fixture");
  return r.config;
};

test("checkout round trip", () => {
  const db = createDb(":memory:");
  const id = newId("co");
  expect(id).toMatch(/^co_[A-Za-z0-9]{16}$/);
  db.insertCheckout(id, config());
  expect(db.getCheckout(id)!.config.name).toBe("Invoice");
  expect(db.getCheckout("co_missing")).toBeNull();
  expect(db.updateCheckout(id, { ...config(), name: "Renamed" })).toBe(true);
  expect(db.updateCheckout("co_missing", config())).toBe(false);
  expect(db.listCheckouts().map((c) => c.config.name)).toEqual(["Renamed"]);
});

test("payments are unique per attempt", () => {
  const db = createDb(":memory:");
  db.insertCheckout("co_1", config());
  const base = { checkoutId: "co_1", attemptId: "a-1", amount: 2500, cardBrand: "visa", cardLast4: "1111" };
  expect(db.insertPayment({ id: "pay_1", ...base })).toBe(true);
  expect(db.insertPayment({ id: "pay_2", ...base })).toBe(false);
  expect(db.getPaymentByAttempt("a-1")!.id).toBe("pay_1");
  expect(db.getPayment("pay_1")!.status).toBe("pending");
  db.updatePayment("pay_1", { status: "paid", transactionId: "123" });
  const p = db.getPayment("pay_1")!;
  expect(p.status).toBe("paid");
  expect(p.transactionId).toBe("123");
  expect(p.cardLast4).toBe("1111");
});

test("vault ids and the payment customer_vault_id column", () => {
  expect(newId("cv")).toMatch(/^cv_[A-Za-z0-9]{16}$/);
  const db = createDb(":memory:");
  db.insertCheckout("co_1", config());
  db.insertPayment({ id: "pay_1", checkoutId: "co_1", attemptId: "a-1", amount: 100, cardBrand: null, cardLast4: null });
  expect(db.getPayment("pay_1")!.customerVaultId).toBeNull();
  db.updatePayment("pay_1", { customerVaultId: "cv_abc" });
  expect(db.getPayment("pay_1")!.customerVaultId).toBe("cv_abc");
});
