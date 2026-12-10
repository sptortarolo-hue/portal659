import { sanitizePublicProduct } from "@/lib/menu-experience";

function keysDeep(value: unknown, prefix = ""): string[] {
  if (Array.isArray(value)) return value.flatMap((v, i) => keysDeep(v, `${prefix}[${i}]`));
  if (value && typeof value === "object") {
    return Object.entries(value as Record<string, unknown>).flatMap(([k, v]) => [`${prefix}.${k}`, ...keysDeep(v, `${prefix}.${k}`)]);
  }
  return [];
}

test("sanitizePublicProduct: sin costos en ningún nivel y sin presentaciones", () => {
  const dirty = {
    id: "p1",
    name: "Café",
    price: 100,
    cost_last: 40,
    cost_avg: 35,
    supplier_id: "sup-1",
    margin_list_id: "m1",
    presentations: [{ id: "child", name: "Pack", cost_last: 10, price: 90 }],
    variants: [{ id: "v1", price: 100, cost_last: 30 }],
    mx: { featured: true },
  };
  const clean = sanitizePublicProduct(dirty);
  const keys = keysDeep(clean);
  expect(keys.some((k) => k.includes("cost_"))).toBe(false);
  expect(keys.some((k) => k.includes("supplier_id"))).toBe(false);
  expect(keys.some((k) => k.endsWith(".presentations") || k.includes("presentations"))).toBe(false);
  expect(clean.name).toBe("Café");
  expect((clean.mx as { featured?: boolean }).featured).toBe(true);
});
