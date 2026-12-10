import {
  resolveMxConfig, mxOrderingEnabled, safeColor, safeUrl, parseMxContext, mxOrderedCategories,
  mesaNameLabel, sanitizeMxSections, MX_SECTION_OTHERS, MX_NAV_MODES, MX_TEMPLATES,
} from "@/lib/menu-experience";

test("defaults BOTH + immersive-hybrid", () => {
  const mx = resolveMxConfig(null, "v1", "gastronomia");
  expect(mx.mode).toBe("both");
  expect(mx.template).toBe("immersive-hybrid");
  expect(mx.orderingMethods.mesa).toBe(false);
});

test("menu_only apaga ordering", () => {
  expect(mxOrderingEnabled({ mode: "menu_only", canCart: true, vendorSellsOnline: true, enabled: true, published: true })).toBe(false);
});

test("se mantienen solo 4 plantillas activas", () => {
  expect(MX_TEMPLATES).toEqual(["immersive-hybrid", "editorial", "minimal", "fast-kitchen"]);
});

test("plantillas antiguas caen a alias equivalente", () => {
  expect(resolveMxConfig({ template: "tasting-menu" }, "v", "gastronomia").template).toBe("minimal");
  expect(resolveMxConfig({ template: "mesa-qr" }, "v", "gastronomia").template).toBe("fast-kitchen");
  expect(resolveMxConfig({ template: "cinematic" }, "v", "gastronomia").template).toBe("immersive-hybrid");
});

test("orderingMethods permite mesa y mostrador sin borrarse", () => {
  expect(resolveMxConfig({ ordering_methods: { pickup: false, delivery: false, mesa: true, mostrador: true } }, "v", "gastronomia").orderingMethods).toEqual({
    pickup: false, delivery: false, mesa: true, mostrador: true,
  });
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

test("parseMxContext no recorta el token de mesa", () => {
  const token = "x".repeat(263);
  const c = parseMxContext({ table: "t1", tableToken: token });
  expect(c.tableToken).toBe(token);
  expect(c.tableToken).toHaveLength(263);
});

test("mesaNameLabel evita 'Mesa Mesa 1'", () => {
  expect(mesaNameLabel("Mesa 1")).toBe("Mesa 1");
  expect(mesaNameLabel("1")).toBe("Mesa 1");
  expect(mesaNameLabel("  Patio 2 ")).toBe("Patio 2");
  expect(mesaNameLabel(null)).toBe(null);
});

test("orden categorías por mx + position", () => {
  const cats = [{ id: "a", name: "A", position: 2 }, { id: "b", name: "B", position: 1 }];
  const mx = resolveMxConfig({ category_order: ["a"] }, "v", null);
  expect(mxOrderedCategories(cats, mx).map((c) => c.id)).toEqual(["a", "b"]);
});

test("sanitizeMxSections: nombre obligatorio, items saneada y sin duplicados", () => {
  const out = sanitizeMxSections([
    { id: "s1", name: "  Cafetería  ", items: ["p1", "p2"] },
    { name: "", items: ["p3"] },                     // sin nombre: se cae
    { name: "Para compartir", items: ["p1", "p2"] }, // duplicados: se vacía y se cae
    { name: "Bebidas", items: ["p3", "p4", "p3"] },  // dup interno
  ]);
  expect(out.map((s) => s.name)).toEqual(["Cafetería", "Bebidas"]);
  expect(out[0].items).toEqual(["p1", "p2"]);
  expect(out[1].items).toEqual(["p3", "p4"]);
});

test("sanitizeMxSections: valida ids contra el catálogo visible", () => {
  const valid = new Set(["p1", "p9"]);
  const out = sanitizeMxSections([
    { name: "X", items: ["p1", "pXX", "p9"] },
  ], valid);
  expect(out[0].items).toEqual(["p1", "p9"]);
});

test("navMode: default 'lista' y acepta 'carta'", () => {
  expect(resolveMxConfig(null, "v", null).navMode).toBe("lista");
  expect(resolveMxConfig({ nav_mode: "carta" }, "v", null).navMode).toBe("carta");
  expect(resolveMxConfig({ nav_mode: "cualquier cosa" }, "v", null).navMode).toBe("lista");
  expect(MX_NAV_MODES).toEqual(["lista", "carta"]);
});

test("bucket Otros como constante estable", () => {
  expect(MX_SECTION_OTHERS).toBe("Otros");
});

test("mxFeaturedIds: destacados != promos, recomendados son otra cosa", async () => {
  const { mxFeaturedIds } = await import("@/lib/menu-experience");
  const mx = resolveMxConfig({ promo_ids: ["promo1"] }, "v", null);
  const products = [
    { id: "a", featured_today: true },
    { id: "b" },
    { id: "c" },
    { id: "promo1" },
  ] as never[];
  const overrides = {
    b: { featured: true, recommended: false },
    c: { featured: false, recommended: true },
  } as never;
  const ids = mxFeaturedIds(products, mx, overrides);
  expect(ids.has("a")).toBe(true);       // featured_today (catálogo)
  expect(ids.has("b")).toBe(true);       // override featured (gestor MX)
  expect(ids.has("c")).toBe(false);      // recommended NO es destacado
  expect(ids.has("promo1")).toBe(false); // promoIds ya no se cuela en destacados
});
