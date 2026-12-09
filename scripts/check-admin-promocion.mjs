/**
 * Verificación de la Promoción del barrio (panel admin + home + compartir en
 * WhatsApp e Instagram/redes). Corre con: node scripts/check-admin-promocion.mjs
 *
 * Invariantes:
 *   1. Los tres `kind` son los mismos en el CHECK de la migración, en la
 *      lib y en la home (no se pueden desincronizar en silencio).
 *   2. El deep-link del producto es el que ya usa la home (?menu=1&oferta=).
 *   3. Los textos de WhatsApp llevan link, precio y comercio; la lista
 *      linkea a la HOME (?p=<kind>#ancla), no a una página aparte.
 *   3b. Los captions de Instagram NO llevan markdown (fuera de WhatsApp
 *       `*negrita*` se ve literal) y sí hashtags de la zona.
 *   4. La huella cambia cuando cambia la selección (cache-bust de la card).
 *   4b. Compartir en redes: hoja nativa con File si se puede; si no,
 *       portapapeles + imagen (nunca deja al admin sin camino).
 *   4c. Compartir en IG usa la tarjeta VERTICAL 1080x1350 (4:5); la
 *       apaisada de 1200x630 sigue siendo la de WhatsApp/og.
 *   5. La API exige admin en los 4 verbos, valida producto disponible +
 *      comercio público + catálogo público, y respeta el tope por lista.
 *   6. Tolerancia a migración sin aplicar: 503 nombrando el archivo.
 *   7. El panel muestra la MISMA tarjeta que la home (OfferCard preview).
 *   8. Las rutas og existen, están cableadas en next.config y nunca
 *      devuelven una tarjeta en blanco (fallback).
 *   9. La home publica cada lista en SU sección y /promocion ya no existe
 *      como página (redirige permanente a "/", fuera del sitemap).
 */
import { readFileSync } from "node:fs";
import {
  KIND_HOME_ANCHORS,
  KIND_LABELS,
  PROMO_CAP,
  PROMO_KINDS,
  isPromoKind,
  promotedProductHref,
  promocionContentHash,
  promoHashtags,
  promoShareHref,
} from "../src/lib/promocion.ts";
import {
  promotedItemCaption,
  promotedItemText,
  promotedRailCaption,
  promotedRailText,
} from "../src/lib/promocion-share.ts";
import {
  promoHashtags as socialHashtags,
  promoListCardUrl,
  promoProductCardUrl,
  sharePromoCard,
} from "../src/lib/promo-social-share.ts";

let failures = 0;
const check = (name, cond, extra) => {
  if (cond) console.log(`  ok   ${name}`);
  else {
    failures += 1;
    console.log(`  FAIL ${name}`, extra ?? "");
  }
};

const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), "utf8");
const migration = read("supabase/self-host/migrate-portal-promocion.sql");
const api = read("src/app/api/admin/promocion/route.ts");
const page = read("src/app/admin/promocion/page.tsx");
const offerCard = read("src/components/offers/offer-card.tsx");
const productoOg = read("src/app/api/share/producto/[id]/route.tsx");
const promocionOg = read("src/app/api/share/promocion/route.tsx");
const publicPage = read("src/app/promocion/page.tsx");
const motor = read("src/lib/promocion-server.ts");
const tienda = read("src/app/tienda/[slug]/page.tsx");
const sidebar = read("src/components/admin/admin-sidebar.tsx");
const bottomNav = read("src/components/admin/admin-bottom-nav.tsx");
const nextConfig = read("next.config.ts");
const sitemap = read("src/app/sitemap.ts");
const home = read("src/app/page.tsx");
const social = read("src/lib/promo-social-share.ts");
// Las rutas og que renderizan las tarjetas (WhatsApp apaisada / IG vertical).
const sharePromoRoute = read("src/app/api/share/promocion/route.tsx");
const shareProductRoute = read("src/app/api/share/producto/[id]/route.tsx");
// La sección "La oferta del día" (ancla #ofertas) vive en su propio
// componente client, no en el archivo de la home.
const homeSections = home + read("src/components/home/split-offers.tsx");

// Muestras reutilizadas por los checks de texto (WhatsApp y redes): UNA
// fija, así los dos caminos se comparan contra el mismo producto/lista.
const itemSample = {
  id: "r1",
  kind: "destacado",
  zone: "z",
  product_id: "p1",
  vendor_id: "v1",
  position: 0,
  active: true,
  note: null,
  share_text: null,
  image_url: null,
  created_at: "",
  product: {
    id: "p1",
    name: "Empanadas",
    description: null,
    price: 900,
    promo_price: 700,
    promo_only: null,
    image_url: null,
    category: null,
    unit: null,
    available: true,
    featured_today: false,
  },
  vendor: { id: "v1", slug: "dona-nely", store_name: "Doña Nely", vertical: "gastronomia", neighborhood: null, visibility: "public", logo_url: null },
};
const railSample = Array.from({ length: 10 }).map((_, i) => ({
  id: `r${i}`,
  kind: "recomendado",
  zone: "z",
  product_id: `p${i}`,
  vendor_id: "v1",
  position: i,
  active: true,
  note: null,
  share_text: null,
  image_url: null,
  created_at: "",
  product: { id: `p${i}`, name: `Producto ${i}`, description: null, price: 100, promo_price: null, promo_only: null, image_url: null, category: null, unit: null, available: true, featured_today: false },
  vendor: { id: "v1", slug: "s", store_name: "S", vertical: "comercio", neighborhood: null, visibility: "public", logo_url: null },
}));

// --- 1. kinds consistentes en todos lados ---
check("migración existe y crea la tabla", /CREATE TABLE IF NOT EXISTS portal_promoted_products/.test(migration));
const kindCheck = migration.match(/CHECK \(kind IN \(([^)]+)\)\)/);
const sqlKinds = kindCheck ? kindCheck[1].split(",").map((s) => s.trim().replace(/^'|'$/g, "")).sort() : [];
check("kinds del CHECK = kinds de la lib", JSON.stringify(sqlKinds) === JSON.stringify([...PROMO_KINDS].sort()), sqlKinds);
check("UNIQUE por (kind, zone, product_id)", /UNIQUE INDEX IF NOT EXISTS portal_promoted_unique/.test(migration) && /\(kind, zone, product_id\)/.test(migration));
check("CASCADE del producto", /product_id uuid NOT NULL REFERENCES products\(id\) ON DELETE CASCADE/.test(migration));
check("6 filas de metadatos", ["note", "share_text", "image_url", "position", "active", "zone"].every((c) => new RegExp(`\\b${c}\\b`).test(migration)));

// --- 2. deep-link ---
check("deep-link del producto", promotedProductHref("almacen-bo", "abc") === "/tienda/almacen-bo?menu=1&oferta=abc", promotedProductHref("almacen-bo", "abc"));
check("escapa slugs raros", promotedProductHref("a b", "x") === "/tienda/a%20b?menu=1&oferta=x");

// --- 3. textos de WhatsApp ---
check("isPromoKind", isPromoKind("destacado") && isPromoKind("mas_vendido") && isPromoKind("recomendado") && !isPromoKind("otros"));
const itemText = promotedItemText({
  item: itemSample,
  siteUrl: "https://www.portal659.com.ar",
  zoneName: "Sicardi y Garibaldi",
});
check("texto de ítem con precio promo", itemText.includes("$700") && itemText.includes("antes $900"), itemText);
check("texto de ítem con link al micrositio", itemText.includes("https://www.portal659.com.ar/tienda/dona-nely?menu=1&oferta=p1"));
const railText = promotedRailText({
  kind: "recomendado",
  items: railSample,
  siteUrl: "https://www.portal659.com.ar",
  zoneName: "Sicardi y Garibaldi",
});
// El link compartido apunta a la HOME con el ancla de la sección: los tres
  // listados ya viven ahí (ver src/app/page.tsx), /promocion se jubiló.
  check("texto de lista linkea la home (/?p=#ancla)", railText.includes("/?p=recomendado#recomendados"), railText);
  check("link compartido de cada lista", PROMO_KINDS.every((k) => promoShareHref(k) === `/?p=${k}#${KIND_HOME_ANCHORS[k]}`), PROMO_KINDS.map((k) => promoShareHref(k)));
check("texto de lista recorta a `limit`", !railText.includes("Producto 8") && railText.includes("y 2 más"), railText);

// --- 3b. captions de redes (Instagram/Facebook) ---
  // Sin markdown: `*negrita*` es sintaxis de WhatsApp; en un caption de IG se
  // vería literal y queda espantoso.
  const railCaption = promotedRailCaption({
    kind: "recomendado",
    items: railSample,
    siteUrl: "https://www.portal659.com.ar",
    zoneName: "Sicardi y Garibaldi",
  });
  check("caption de lista SIN markdown", !railCaption.includes("*"), railCaption);
  check("caption de lista con hashtags", /#Sicardi #Garibaldi #Portal659 #LaPlata/.test(railCaption), railCaption);
  check("caption de lista con link a la home", railCaption.includes("https://www.portal659.com.ar/?p=recomendado#recomendados"), railCaption);
  check("caption de lista con precio y comercio", /Producto 0 — \$100 \(S\)/.test(railCaption), railCaption);
  const itemCaption = promotedItemCaption({
    item: itemSample,
    siteUrl: "https://www.portal659.com.ar",
    zoneName: "Sicardi y Garibaldi",
  });
  check("caption de ítem con link al micrositio", itemCaption.includes("https://www.portal659.com.ar/tienda/dona-nely?menu=1&oferta=p1"), itemCaption);
  check("caption de ítem con precio promo", itemCaption.includes("$700") && itemCaption.includes("antes $900"), itemCaption);
  // La zona sin acentos ni conectores: "Sicardi y Garibaldi" -> esos dos tags.
  check("hashtags de zona (sin conectores)", promoHashtags("Sicardi y Garibaldi") === "#Sicardi #Garibaldi #Portal659 #LaPlata", promoHashtags("Sicardi y Garibaldi"));
  check("hashtags sin zona = solo marca y ciudad", promoHashtags("") === "#Portal659 #LaPlata", promoHashtags(""));
  check("hashtags sin tildes", promoHashtags("Arana y Corrientes") === "#Arana #Corrientes #Portal659 #LaPlata", promoHashtags("Arana y Corrientes"));
  // Una sola implementación de tags: si alguien copia el helper en el otro
  // módulo, los captions de WhatsApp y de redes se empiezan a separar.
  check("tags: UNA sola fuente", socialHashtags === promoHashtags);

  // --- 3c. compartir en redes con imagen ---
  check("card de lista versionada por huella", promoListCardUrl({ kind: "destacado", zone: "sicardi-garibaldi", items: [{ key: "a" }, { key: "b" }], siteUrl: "https://x.com/" }) === "https://x.com/og/promocion.jpg?tipo=destacado&zona=sicardi-garibaldi&v=" + promocionContentHash([{ id: "a" }, { id: "b" }]));
  check("card de producto al og correcto", promoProductCardUrl({ productId: "p1", siteUrl: "https://x.com" }) === "https://x.com/og/producto/p1.jpg");
  // Instagram: la apaisada de 1200x630 en el feed se recorta y los
  // productos quedan ilegibles, así que el panel pide la vertical 4:5.
  check("card de lista con formato IG", promoListCardUrl({ kind: "destacado", zone: "z", items: [{ key: "a" }], siteUrl: "https://x.com", formato: "ig" }).includes("&formato=ig"));
  check("card de producto con formato IG", promoProductCardUrl({ productId: "p1", siteUrl: "https://x.com", formato: "ig" }) === "https://x.com/og/producto/p1.jpg?formato=ig");
  check("panel comparte IG con la tarjeta vertical", page.includes('formato: "ig"'));
  // Las dos rutas og tienen que entender el parámetro y renderizar 4:5.
  check("ruta lista: formato IG 1080x1350", sharePromoRoute.includes('params.get("formato") === "ig"') && /IG_W = 1080/.test(sharePromoRoute) && /IG_H = 1350/.test(sharePromoRoute));
  check("ruta producto: formato IG 1080x1350", shareProductRoute.includes('params.get("formato") === "ig"') && /IG_W = 1080/.test(shareProductRoute) && /IG_H = 1350/.test(shareProductRoute));
  check("ruta lista: layout vertical con fotos 2x2", sharePromoRoute.includes("IG_W,"));
  check("ruta producto: texto abajo sobre degradado vertical", shareProductRoute.includes("justifyContent: \"flex-end\""));
  // Sin formato IG todo sigue igual: la preview de WhatsApp no cambia.
  check("sin formato IG = URL de siempre", !promoListCardUrl({ kind: "destacado", zone: "z", items: [{ key: "a" }], siteUrl: "https://x.com" }).includes("formato="));
  // Geometría de la grilla: 2 fotos por fila dentro de 1080 con padding 72
  // por lado. Se lee el ancho DEL FUENTE y se cuenta el borde por afuera por
  // las dudas (si el box-sizing fuera content-box, 440+12 por foto sigue
  // entrando): si alguien agranda las fotos, la grilla pasa a 1 por fila y
  // la tarjeta se desborda.
  const tile = sharePromoRoute.match(/width=\{(\d+)\}\s+height=\{(\d+)\}\s+style=\{\{ borderRadius: 32/);
  check(
    "IG: la grilla 2x2 entra en el lienzo",
    !!tile && Number(tile[1]) * 2 + 20 <= 1080 - 144 && (Number(tile[1]) + 12) * 2 + 20 <= 1080 - 144,
    tile ? `${tile[1]}x${tile[2]}` : "no encontré la foto de la grilla"
  );
  check("compartir exporta la función", typeof sharePromoCard === "function");
  check("compartir: hoja nativa con File", social.includes("navigator.canShare({ files: [file] })"));
  check("compartir: fallback al portapapeles", social.includes('await navigator.clipboard.writeText(text)'));
  check("compartir: la imagen se abre para guardarla", social.includes('window.open(imageUrl, "_blank", "noopener")'));
  // El admin cerrando la hoja nativa NO es un error: si no, vería un aviso
  // rojo cada vez que comparte y cree que falló.
  check("compartir: cancelar no es error", social.includes('err instanceof DOMException && err.name === "AbortError"'));

  // --- 4. huella (cache-bust) ---
const rows = [{ id: "a", updated_at: "1" }, { id: "b", updated_at: "2" }];
check("huella estable", promocionContentHash(rows) === promocionContentHash(rows));
check("huella cambia con la selección", promocionContentHash(rows) !== promocionContentHash([...rows, { id: "c", updated_at: "3" }]));
check("huella cambia al editar", promocionContentHash(rows) !== promocionContentHash([{ id: "a", updated_at: "9" }, { id: "b", updated_at: "2" }]));

// --- 5. API: guard, validaciones, tope, tolerancia ---
for (const verb of ["GET", "POST", "PATCH", "DELETE"]) {
  check(`API declara ${verb}`, api.includes(`export async function ${verb}(`));
}
check("API exige admin (isAdmin + getAuthUser)", api.includes("isAdmin(request)") && api.includes("getAuthUser(request)") && api.includes("user?.is_admin"));
check("API valida producto disponible", api.includes("no está disponible"));
check("API valida comercio público", api.includes("El comercio no es público"));
check("API gatea catálogo público", api.includes("catalogPublicFor"));
check("API respeta el tope", api.includes("PROMO_CAP"));
check("API tolera migración (503 nombrada)", api.includes("migration_pending") && api.includes("migrate-portal-promocion.sql"));
check("API evita duplicados", api.includes("23505"));
check("API usa updated_at en el patch", api.includes("updated_at = now()"));
check("API busca por nombre/SKU/comercio", /p\.name ILIKE/.test(api) && /COALESCE\(p\.sku/.test(api));

// --- 6. panel admin ---
check("página del panel existe", page.includes("/api/admin/promocion"));
check("panel usa OfferCard en preview", page.includes("preview") && page.includes("OfferCard"));
check("panel tiene selector de zona", page.includes("portal659-promocion-zone"));
check("panel comparte por WhatsApp", page.includes("promocionWaLink"));
check("panel avisa migración faltante", page.includes("migrate-portal-promocion.sql"));
check("sidebar tiene Promoción", sidebar.includes("/admin/promocion"));
check("bottom-nav tiene Promoción", bottomNav.includes("/admin/promocion"));

// --- 7. OfferCard preview (sin estirar: tapaba las acciones en mobile) ---
check("OfferCard acepta preview", /preview\?: boolean/.test(offerCard));
check("OfferCard en preview no navega", /if \(preview\) \{[\s\S]*?return <div className="block">\{body\}<\/div>;/.test(offerCard));
// La rama preview NO debe tener h-full (la del Link, de la página, sí).
const previewBranch = offerCard.slice(offerCard.indexOf("if (preview) {"), offerCard.indexOf("return (", offerCard.indexOf("if (preview) {")));
check("OfferCard preview SIN h-full (no tapa acciones)", /return <div className="block">\{body\}<\/div>;/.test(previewBranch));

// --- 8. rutas og + rewrites ---
check("og producto: 404 sin uuid válido", productoOg.includes("404") && /UUID_RE/.test(productoOg));
check("og producto: foto siempre JPEG embebido", productoOg.includes("toJpegDataUri") && productoOg.includes("loadImageBuffer"));
check("og producto: fallback de render", productoOg.includes("fallo render, usando fallback"));
// La normalización de la foto (1200x630 smart) es el paso más caro del VPS:
// protegida, si no la tarjeta entera daba 500 en vez de salir sin foto.
check("og producto: foto protegida (nunca 500)", productoOg.includes("no se pudo normalizar la foto"));
// Satori revienta con VARIOS hijos de texto en un div sin display:flex
// (regla documentada del cartel). Si pasa en la tarjeta principal Y en el
// fallback, el 500 es seguro: la primary falla, el catch arma el fallback y
// el fallback también explota → excepción sin manejar. Los template literals
// (`{`${a} · ${b}`}`) son UN solo hijo: válidos, por eso el patrón busca
// `} · {` / `{x}/…/{y}` (un cierre de expresión, texto suelto y otra
// expresión) y no lo que hay dentro de un template.
// (regla del cartel: un div sin display:flex acepta UN solo hijo de texto)
check("og producto: deep-link de la tienda en un solo string", productoOg.includes("{`${domain}/tienda/${row.store_slug}`}"));
check("og producto: fallback en un solo string", productoOg.includes("{`${storeName} \u00b7 ${domain} \u00b7 0% comisi\u00f3n`}"));
check("og promocion: fallback en un solo string", promocionOg.includes("{`${zoneName} \u00b7 ${domain} \u00b7 0% comisi\u00f3n`}"));
check("og promocion: fallback sin items", promocionOg.includes("fallbackCard"));
check("og promocion: cache 1h", /max-age=3600/.test(promocionOg));
check("rewrite /og/producto/:id.jpg", nextConfig.includes('"/og/producto/:id.jpg"'));
check("rewrite /og/promocion.jpg", nextConfig.includes('"/og/promocion.jpg"'));

// --- 9. página pública + motor compartido ---
check("motor compartido existe y exporta las listas", /export async function loadPromocionLists/.test(motor) && /export function resolvePromoZone/.test(motor));
check("motor: gate de publicación", motor.includes("catalogPublicFor") && motor.includes("isPublishable"));
check("motor: destacados automáticos (oferta del día)", /featuredOnly: true/.test(motor));
check("motor: más vendidos automáticos (RPC)", motor.includes("get_most_ordered_products"));
// El top de ventas se trae por id EXACTO, no del pool limitado a los mas
// nuevos: con el pool, productos viejos (los que mas se venden) quedaban
// afuera y la lista salía vacía (bug real en producción).
check("motor: mas vendidos trae por id exacto (no del pool)", /WHERE p\.id = ANY\(\$1\) AND p\.available = true/.test(motor) && /await candidateByIds\(ids\)/.test(motor));
// El pool pagina hasta juntar candidatos publicables: con una sola página
// de "los mas nuevos", una zona con muchos comercios nuevos en plan
// gratuito dejaba Destacados/Recomendados vacíos (bug real en producción).
check("motor: pool paginado (candidatePool)", /async function candidatePool/.test(motor));
check("motor: recomendados pagina el pool", /const cands = await candidatePool\(hoods, plans/.test(motor));
check("motor: destacados pagina el pool", /candidatePool\(hoods, plans, \{ need: cap, featuredOnly: true/.test(motor));
// Si la zona tiene pocos comercios con catálogo público, la lista se completa
// con lo que ya está en las otras (publicable por definición): nunca vacía.
// "Recomendados del barrio" tiene que ser EL MISMO listado que la home
// (src/app/page.tsx): mismos productos, mismo orden, misma diversificacion.
// Réplica: sin LIMIT, sin featured, sin servicio, score por ventas 30d del
// comercio, pickDiverseByGroup 1 por comercio. El admin puede fijar/quitar
// encima (filas activas/inactivas), no cambiar el relleno.
check("motor: recomendados = replica de la home", /async function homeRecomendados/.test(motor));
check("motor: recomendados usa la replica", /const cands = await homeRecomendados\(hoods, plans, \{ limit: room, skipIds: skip \}\)/.test(motor));
check("motor: recomendados SIN top-up (no diverge de la home)", !/Top-up/.test(motor));
check("motor: replica pasa el visible real (rama preview)", /visible: v\.visible \?\? null/.test(motor));
check("motor: replica ordena igual que la home", /ORDER BY p\.featured_today DESC, p\.created_at DESC/.test(motor));
check("motor: replica sin LIMIT (como la home)", /WHERE p\.neighborhood = ANY\(\$1\) AND p\.available = true/.test(motor));
check("motor: replica excluye oferta del dia y servicio", /c\.product\.featured_today !== true &&[\s\S]{0,80}c\.vendor\.vertical !== "servicio"/.test(motor));
check("motor: replica score = ventas 30d (como la home)", /score: stats\[c\.vendor\.id\]\?\.orders30d \?\? 0/.test(motor));
check("motor: destacados sin servicio (como la home)", / const sinServicio = cands\.filter/.test(motor));
check("motor: recomendados automáticos (surtido 1 por comercio)", motor.includes("pickDiverseByGroup") && motor.includes("fetchRankStats"));
check("motor: fila inactiva = excluido", /excludedByKind/.test(motor));
check("motor: tope por lista", motor.includes("PROMO_CAP"));
check("motor tolera migración sin aplicar", /catch \{[\s\S]*?rows = \[\]/.test(motor));
// /promocion ya NO es una página: redirige permanente a "/" (los links ya
  // compartidos no se rompen) y no se indexa.
  check("/promocion redirige a la home", /permanentRedirect\("\/"\)/.test(publicPage));
  check("/promocion no consulta nada", !/queryMany|loadPromocionLists/.test(publicPage));

  // --- 9b. la home es el destino: anclas + og:image por lista ---
  // Cada lista vive en una sección concreta de la home: si ese id desaparece
  // o cambia, el link compartido deja de scrollear y el que recibe aterriza
  // en cualquier lado (bug silencioso: nadie se daría cuenta desde el panel).
  for (const k of PROMO_KINDS) {
    check(`home tiene el ancla #${KIND_HOME_ANCHORS[k]}`, new RegExp(`id="${KIND_HOME_ANCHORS[k]}"`).test(homeSections), KIND_HOME_ANCHORS[k]);
  }
  check("home declara generateMetadata", /export async function generateMetadata/.test(home));
  check("home lee el ?p del link compartido", /searchParams/.test(home) && /isPromoKind\(sp\?\.p\)/.test(home));
  // La variante declara la tarjeta de la lista; el canonical sigue siendo
  // SIEMPRE "/" (si no, Google indexa /?p=... como contenido duplicado).
  check("home: og:image de la lista en la variante", home.includes("/og/promocion.jpg") && home.includes("promocionContentHash"));
  const metaCanonical = [...home.matchAll(/alternates: \{ canonical: "([^"]+)" \}/g)].map((m) => m[1]);
  check("home: canonical SIEMPRE /", metaCanonical.length === 2 && metaCanonical.every((c) => c === "/"), metaCanonical);
  check("og promocion usa el motor compartido", promocionOg.includes("loadPromocionLists"));
  // La promo no publica página propia: nada de /promocion en el sitemap
  // (una URL de redirección en el sitemap es ruido para Google).
  // La promo no publica página propia: nada de /promocion en el sitemap
  // (una URL de redirección en el sitemap es ruido para Google). El regex
  // busca la URL armada, no la mención en los comentarios.
  check("sitemap NO incluye /promocion", !/\$\{base\}\/promocion/.test(sitemap) && !/promoRoutes/.test(sitemap));

// --- 10. panel: automáticas + fijar/quitar + mobile ---
check("panel muestra fijados y automáticos", page.includes("card.auto") && page.includes("lists"));
check("panel permite fijar un automático", page.includes("Fijar"));
check("panel permite quitar un automático (exclusión)", page.includes("Quitar"));
check("API acepta exclusión (active:false)", /wantedActive = body\.active === false \? false : true/.test(api));
check("API devuelve lists y rows", api.includes("lists,") && api.includes("rows,") || (api.includes("loadPromocionLists") && api.includes("lists")));
check("API topea solo las activas", /AND active = true/.test(api));
check("acciones del panel envuelven en mobile", /flex flex-wrap items-center gap-1/.test(page));
// El PATCH habla camelCase: si el panel manda snake, editar texto/foto
// se guarda en silencio en la nada (bug real de esta iteración).
check("PATCH habla camelCase", /body\.shareText !== undefined/.test(api) && /body\.imageUrl !== undefined/.test(api));
check("panel guarda edición en camelCase", page.includes("shareText: editForm.share_text") && page.includes("imageUrl: editForm.image_url"));
// Un solo lugar arma los textos de WhatsApp (anti-deriva).
check("panel reusa los textos compartidos", page.includes("promotedItemText") && page.includes("promotedRailText"));
  // Con /promocion jubilado, el panel no puede ofrecer "ver la página": lo
  // que abre es el link compartido (home + sección) para ver dónde aterriza.
  check("panel no linkea /promocion", !page.includes('href="/promocion"'));
  check("panel linkea el destino compartido", page.includes("promoShareHref(bestKindForLink)"));
  // Dos canales de compartir, uno al lado del otro: WhatsApp (texto) y redes
  // (caption + imagen). Si falta el de redes, el admin sólo puede WhatsApp.
  check("panel comparte en WhatsApp", page.includes("promocionWaLink"));
  check("panel comparte en redes (Instagram)", page.includes("shareRailSocial") && page.includes("shareCardSocial"));
  check("panel: caption de redes desde la lib", page.includes("promotedItemCaption") && page.includes("promotedRailCaption"));
  check("panel: tarjeta de la lista y del producto", page.includes("promoListCardUrl") && page.includes("promoProductCardUrl"));
  check("panel: feedback de compartir", page.includes("setShareMsg"));

// --- 10. micrositio: preview por producto ---
check("tienda lee ?oferta", tienda.includes("oferta"));
check("tienda apunta og al producto", tienda.includes("/og/producto/"));
check("tienda conserva canonical limpio", tienda.includes('canonical: `/tienda/${slug}`'));

// --- extra: consistencia de labels ---
check("las 3 listas tienen label", Object.keys(KIND_LABELS).length === 3 && PROMO_CAP > 0);

console.log(
  failures === 0
    ? `\ncheck-admin-promocion: OK (todas las invariantes pasan)`
    : `\ncheck-admin-promocion: ${failures} FALLO(S)`
);
process.exit(failures === 0 ? 0 : 1);