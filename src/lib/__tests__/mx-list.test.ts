import { mxListLineSignature } from "@/lib/mx-list";

test("firma de línea MX: variante y unidad distinguen, misma clave coincide", () => {
  const base = { offerId: "p1", variantId: "v1", modifiers: [{ group: "Color", label: "Rojo", price_mod: 0 }], unit: "unidad" };
  expect(mxListLineSignature(base)).toBe(mxListLineSignature({ ...base }));
  expect(mxListLineSignature(base)).not.toBe(mxListLineSignature({ ...base, variantId: "v2" }));
  expect(mxListLineSignature(base)).not.toBe(mxListLineSignature({ ...base, unit: "kg" }));
  expect(mxListLineSignature({ offerId: "p1" })).toBe(mxListLineSignature({ offerId: "p1", variantId: null, modifiers: [], unit: null }));
});

test("firma de línea MX: el orden de modificadores no cambia la línea", () => {
  const a = { offerId: "p1", modifiers: [{ group: "A", label: "x", price_mod: 0 }, { group: "B", label: "y", price_mod: 0 }] };
  const b = { offerId: "p1", modifiers: [{ group: "B", label: "y", price_mod: 0 }, { group: "A", label: "x", price_mod: 0 }] };
  // Mismo conjunto en otro orden = misma línea (suma cantidad).
  expect(mxListLineSignature(a)).toBe(mxListLineSignature(b));
});
