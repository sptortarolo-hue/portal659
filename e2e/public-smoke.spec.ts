import { expect, test } from "@playwright/test";

/** Detecta scroll horizontal accidental (regla: `overflow-x: clip` global). */
async function expectNoHorizontalOverflow(page: import("@playwright/test").Page) {
  const overflow = await page.evaluate(() => {
    const de = document.documentElement;
    return {
      scrollWidth: de.scrollWidth,
      innerWidth: window.innerWidth,
    };
  });
  // 2px de tolerancia por sub-píxel / scrollbar.
  expect(
    overflow.scrollWidth,
    `scrollWidth=${overflow.scrollWidth} innerWidth=${overflow.innerWidth}`,
  ).toBeLessThanOrEqual(overflow.innerWidth + 2);
}

test.beforeEach(async ({ page }) => {
  // El overlay de bienvenida (onboarding) tapa la pantalla en la 1ª visita:
  // lo marcamos como visto para poder testear la UI real de abajo.
  await page.addInitScript(() => {
    try {
      localStorage.setItem("portal659_onboarded", "1");
      localStorage.removeItem("portal659_cart");
    } catch {}
  });
});

test.describe("Home pública", () => {
  test("carga el hero y las secciones de descubrimiento", async ({ page }) => {
    const errors: string[] = [];
    page.on("console", (m) => {
      if (m.type() === "error") errors.push(m.text());
    });
    page.on("pageerror", (e) => errors.push(String(e)));

    const res = await page.goto("/");
    expect(res?.status()).toBeLessThan(400);
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
    await expect(page.locator(".pv2").first()).toBeVisible();

    // Categorías por vertical (carrusel de fichas con ícono vectorial).
    await expect(page.locator("#categorias a[href*='vertical=']").first()).toBeVisible();

    // Tarjetas de comercio con estado real (Abierto/Cerrado).
    await expect(page.locator(".pv2-status").first()).toBeVisible();

    // Ningún error de consola en la carga.
    expect(errors.filter((e) => !/favicon|manifest|sw\.js/i.test(e))).toEqual([]);

    await expectNoHorizontalOverflow(page);
  });

  test("el buscador del hero lleva a Explorar", async ({ page }) => {
    await page.goto("/");
    const input = page.locator('input[name="q"]').first();
    await expect(input).toBeVisible();
    await input.fill("pizza");
    await input.press("Enter");
    await expect(page).toHaveURL(/\/buscar\?q=pizza/);
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  });
});

test.describe("Explorar", () => {
  test("categorías y resultados con filtros", async ({ page }) => {
    const res = await page.goto("/buscar");
    expect(res?.status()).toBeLessThan(400);
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();

    // Grilla de categorías (data real).
    await expect(page.locator(".pv2-cat").first()).toBeVisible();
    // Barra de filtros sticky.
    await expect(page.locator(".pv2-filterbar")).toBeVisible();

    await expectNoHorizontalOverflow(page);
  });

  test("búsqueda por texto muestra resultados", async ({ page }) => {
    await page.goto("/buscar?q=pizza");
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
    // Con datos reales hay fichas de comercio en la grilla.
    await expect(page.locator("a[href^='/tienda/']").first()).toBeVisible();
    await expectNoHorizontalOverflow(page);
  });
});

test.describe("Micrositio de comercio", () => {
  test("carga header, catálogo y estado abierto/cerrado", async ({ page }) => {
    const res = await page.goto("/tienda/pizza-a-la-piedra-sicardi");
    expect(res?.status()).toBeLessThan(400);
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
    await expect(page.locator(".pv2-status").first()).toBeVisible();
    await expect(page.locator("#menu").first()).toBeVisible();
    await expectNoHorizontalOverflow(page);
  });

  test("un slug inexistente muestra la página 404 amigable", async ({ page }) => {
    await page.goto("/tienda/no-existe-este-comercio-xyz");
    // Next 16 con App Router: si el shell ya empezó a streamear, el status
    // HTTP queda 200 aunque `notFound()` se dispare. Lo que importa es la UI.
    await expect(page.getByRole("heading", { name: /página no encontrada/i })).toBeVisible();
    await expect(page.getByRole("link", { name: /volver al inicio/i })).toBeVisible();
  });
});

test.describe("Carrito y checkout", () => {
  test("el carrito vacío ofrece explorar el barrio", async ({ page }) => {
    await page.goto("/");
    await page.evaluate(() => localStorage.removeItem("portal659_cart"));
    await page.goto("/checkout");
    // Con carrito vacío el checkout avisa y no rompe.
    await expect(page.getByRole("main").first()).toBeVisible();
    await expect(page.getByText(/tu pedido está vacío/i).first()).toBeVisible();
    await expectNoHorizontalOverflow(page);
  });

  test("el drawer del carrito se abre desde la bottom nav (mobile)", async ({ page, isMobile }) => {
    test.skip(!isMobile, "solo aplica al viewport mobile");
    await page.goto("/");
    const cartBtn = page.getByRole("button", { name: /carrito/i }).first();
    await expect(cartBtn).toBeVisible();
    await cartBtn.click();
    await expect(page.getByText(/tu carrito está vacío/i).first()).toBeVisible();
  });
});

test.describe("Navegación móvil", () => {
  test("la bottom nav tiene Inicio · Explorar · Pedidos · Carrito · Mi cuenta", async ({
    page,
    isMobile,
  }) => {
    test.skip(!isMobile, "solo aplica al viewport mobile");
    await page.goto("/");
    const nav = page.locator("nav.pv2-bottom-nav").first();
    await expect(nav).toBeVisible();
    const labels = await nav.locator("a,button").allInnerTexts();
    const clean = labels.map((l) => l.replace(/\d+/g, "").trim()).filter(Boolean);
    expect(clean).toEqual(["Inicio", "Explorar", "Pedidos", "Carrito", "Mi cuenta"]);
  });
});
