import { resolveMxConfig, mxOrderingEnabled, safeColor, safeUrl, parseMxContext, mxOrderedCategories } from "@/lib/menu-experience";

test("defaults BOTH + immersive-hybrid", () => {
  const mx = resolveMxConfig(null, "v1", "gastronomia");
  expect(mx.mode).toBe("both");
  expect(mx.template).toBe("immersive-hybrid");
  expect(mx.orderingMethods.mesa).toBe(false);
});

test("menu_only apaga ordering", () => {
  expect(mxOrderingEnabled({ mode: "menu_only", canCart: true, vendorSellsOnline: true, enabled: true, published: true })).toBe(false);
});

test("BOTH requiere canCart + enabled + published", () => {
  expect(mxOrderingEnabled({ mode: "both", canCart: true, vendorSellsOnline: true, enabled: true, published: true })).toBe(true);
  expect(mxOrderingEnabled({ mode: "both", canCart: true, vendorSellsOnline: true, enabled: false, published: true })).toBe(false);
  expect(mxOrderingEnabled({ mode: "both", canCart: false, vendorSellsOnline: false, enabled: true, published: true })).toBe(false);
});

test("sanitiza color/url (no inyecta CSS/HTML)", () => {
  expect(safeColor("#fff", "#000")).toBe("#fff");
  expect(safeColor("red; background:url(x)", "#000")).toBe("#000");
  expect(safeUrl("javascript:alert(1)")).toBe(null);
  expect(safeUrl("/uploads/a.jpg")).toBe("/uploads/a.jpg");
});

test("parseMxContext mesa/campaign", () => {
  const c = parseMxContext({ table: "t1", campaign: "promo", product: "p1" });
  expect(c.table).toBe("t1"); expect(c.campaign).toBe("promo"); expect(c.product).toBe("p1");
});

test("orden categorías por mx + position", () => {
  const cats = [{ id: "a", name: "A", position: 2 }, { id: "b", name: "B", position: 1 }];
  const mx = resolveMxConfig({ category_order: ["a"] }, "v", null);
  expect(mxOrderedCategories(cats, mx).map((c) => c.id)).toEqual(["a", "b"]);
});
