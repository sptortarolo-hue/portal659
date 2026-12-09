import { ImageResponse } from "next/og";
import type { ReactElement } from "react";
import { NextResponse } from "next/server";
import { queryMany } from "@/lib/db";
import { getSiteUrl } from "@/lib/site-url";
import { promoMoney } from "@/lib/promo";
import { loadImageBuffer, toJpegDataUri } from "@/lib/share-image";
import { KIND_SHORT, PROMO_KINDS, isPromoKind, type PromoKind } from "@/lib/promocion";
import { loadPromocionLists, homePoolDiag, resolvePromoZone, type PromoCard } from "@/lib/promocion-server";
import type { Plan } from "@/types/database";

export const runtime = "nodejs";

const W = 1200;
const H = 630;
/** Instagram (feed): 4:5 vertical. La apaisada de 1200x630 en el feed se
 *  recorta a un rectángulo chico y los productos se vuelven ilegibles. */
const IG_W = 1080;
const IG_H = 1350;
const FONT = "system-ui, sans-serif";
/** Fotos que entran en la grilla (2x2). */
const PHOTO_SLOTS = 4;

/** ¿La piden para Instagram? (`?formato=ig` en el link que manda el panel). */
function wantsIg(params: URLSearchParams): boolean {
  return params.get("formato") === "ig";
}

/**
 * Tarjeta og:image de la lista compartida. La declara la HOME como og:image
 * de la variante `/?p=<lista>` (el link que el admin manda por WhatsApp);
 * el que recibe aterriza scrolleado a la sección de la home donde vive la
 * lista. Compone hasta 4 fotos de productos + el título de la lista. Cache
 * 1h en el edge: la URL viene versionada (?v=) por la home, así que al
 * cambiar la selección WhatsApp baja la tarjeta nueva.
 *
 * Misma selección que muestran las secciones de la home (motor compartido):
 * fijados + automáticos. Si algo falla (o no hay nada), tarjeta
 * institucional: la preview NUNCA puede ser un 500.
 */
async function ogJpeg(element: ReactElement, w: number = W, h: number = H): Promise<Response> {
  const res = new ImageResponse(element, { width: w, height: h });
  const png = Buffer.from(await res.arrayBuffer());
  const sharp = (await import("sharp")).default;
  const jpeg = await sharp(png)
    .flatten({ background: "#111111" })
    .jpeg({ quality: 82, mozjpeg: true })
    .toBuffer();
  return new Response(new Uint8Array(jpeg), {
    headers: {
      "Content-Type": "image/jpeg",
      "Cache-Control": "public, max-age=3600, s-maxage=3600, stale-while-revalidate=86400",
    },
  });
}

async function resolvePhoto(url: string | null, size: number, height?: number): Promise<string | null> {
  if (!url) return null;
  const img = await loadImageBuffer(url, 8000);
  if (!img) return null;
  return toJpegDataUri(img.buf, { width: size, height: height ?? size, fit: "cover", smart: true });
}

/** Tarjeta de respaldo (sin productos / error de render): nunca falla la preview. */
function fallbackCard(kind: PromoKind, zoneName: string, domain: string, w: number = W, h: number = H): ReactElement {
  return (
    <div
      style={{
        width: w,
        height: h,
        display: "flex",
        flexDirection: "column",
        justifyContent: "center",
        alignItems: "flex-start",
        padding: w === IG_W ? "64px 72px" : "48px 56px",
        background: "linear-gradient(135deg, #1a2e05 0%, #3f6212 55%, #65a30d 100%)",
        position: "relative",
        fontFamily: FONT,
      }}
    >
      <div
        style={{
          display: "flex",
          background: "#ffffff",
          color: "#3f6212",
          fontSize: w === IG_W ? 30 : 26,
          fontWeight: 800,
          padding: "10px 26px",
          borderRadius: 999,
        }}
      >
        PORTAL 659
      </div>
      <div style={{ fontSize: w === IG_W ? 64 : 52, fontWeight: 800, color: "#ffffff", marginTop: 16 }}>
        {KIND_SHORT[kind]}
      </div>
      {/* UN solo string: satori revienta con varios hijos de texto en un div
          sin display:flex. Con la lista vacía se rendéaba justo este
          fallback y la tarjeta daba 500. */}
      <div style={{ fontSize: w === IG_W ? 30 : 24, color: "rgba(255,255,255,0.9)", marginTop: 10 }}>
        {`${zoneName} · ${domain} · 0% comisión`}
      </div>
    </div>
  );
}

export async function GET(request: Request) {
  const params = new URL(request.url).searchParams;
  const zone = resolvePromoZone(params.get("zona"));
  const zoneName = zone.name;
  const siteUrl = getSiteUrl();
  const domain = siteUrl.replace(/^https?:\/\//, "").replace(/\/$/, "");
  // Instagram: la misma lista, dibujada en 4:5 vertical (1080x1350).
  const ig = wantsIg(params);
  const cw = ig ? IG_W : W;
  const ch = ig ? IG_H : H;

  // `kind` se conoce fuera del try para poder dibujar el fallback con el
  // título correcto pase lo que pase.
  let kind: PromoKind = "destacado";
  try {
    const loaded = await loadPromocionLists(zone.slug, zone.neighborhoods).catch(() => null);
    // OJO: el tipo va en una variable aparte, NO como genérico inline
    // (Record<PromoKind, ...> en un .tsx lo parsea el TSX como JSX y el
    // archivo entero deja de compilar).
    const emptyLists: Record<PromoKind, PromoCard[]> = {
      destacado: [],
      mas_vendido: [],
      recomendado: [],
    };
    const lists = loaded?.lists ?? emptyLists;
    const rows = loaded?.rows ?? [];
    const engineDiag = loaded?.diag ?? null;

    // Lista pedida o, si no viene, la que tenga más productos.
    const wanted = isPromoKind(params.get("tipo")) ? (params.get("tipo") as PromoKind) : null;
    kind =
      wanted ??
      ([...PROMO_KINDS].sort((a, b) => (lists[b]?.length ?? 0) - (lists[a]?.length ?? 0))[0] as PromoKind);
    const items = (lists[kind] || []).slice(0, PHOTO_SLOTS);

    // Diagnóstico: ?debug=1 → qué hay en cada lista y cómo viene cada foto
    // (si sharp pudo normalizarla o si alguna rompe el render).
    if (params.get("debug") === "1") {
      const detail = await Promise.all(
        items.map(async (c) => {
          const url = c.imageOverride || c.product.image_url;
          let photoLen = 0;
          let err: string | null = null;
          try {
            const img = await loadImageBuffer(url, 8000);
            if (img) {
              const dataUri = await toJpegDataUri(img.buf, { width: 320, height: 320, fit: "cover", smart: true });
              photoLen = dataUri?.length ?? 0;
            } else {
              err = "sin imagen legible";
            }
          } catch (e) {
            err = e instanceof Error ? e.message : String(e);
          }
          return {
            id: c.key,
            auto: c.auto,
            name: c.product.name,
            store: c.vendor?.store_name ?? null,
            price: c.product.price,
            promo: c.product.promo_price,
            unit: c.product.unit,
            url,
            photoLen,
            err,
          };
        })
      );

      // Diagnóstico del pool de Recomendados (por qué da 0 si da 0): se
      // calcula en una línea aparte a propósito, para no anidar ternarios
      // raros dentro del objeto.
      let poolRecomendados: Record<string, unknown> | undefined;
      if (kind === "recomendado") {
        const plans = await queryMany<Plan>(`SELECT * FROM plans`).catch(() => [] as Plan[]);
        poolRecomendados = await homePoolDiag(zone.neighborhoods, plans);
      }

      // Espacio libre que le queda a la lista (lo que se pasa como limit al
      // auto-fill): si da 0, el bloque no corre y la lista queda vacía.
      const roomDebug = {
        destacado: 12 - (lists.destacado || []).length,
        mas_vendido: 12 - (lists.mas_vendido || []).length,
        recomendado: 12 - (lists.recomendado || []).length,
      };

      return NextResponse.json({
        code: "promocion-og",
        formato: ig ? "ig" : "og",
        zone: zone.slug,
        kind,
        counts: Object.fromEntries(PROMO_KINDS.map((k) => [k, (lists[k] || []).length])),
        roomDebug,
        engineDiag,
        items: detail,
        poolRecomendados,
        // Filas de la tabla: si hay muchas INACTIVAS de un kind, el auto
        // fill las excluye todas y la lista queda vacía sin explicación.
        rowsInfo: {
          total: (rows || []).length,
          byKind: Object.fromEntries(
            PROMO_KINDS.map((k) => {
              const of = (rows || []).filter((r) => r.kind === k);
              return [k, { total: of.length, active: of.filter((r) => r.active).length, inactive: of.filter((r) => !r.active).length }];
            })
          ),
        },
      });
    }

    if (items.length === 0) {
      return await ogJpeg(fallbackCard(kind, zoneName, domain, cw, ch), cw, ch);
    }

    const priceOf = (c: { product: { price: number; promo_price: number | null } }) => {
      const price = Number(c.product.price) || 0;
      const promo =
        c.product.promo_price != null && Number(c.product.promo_price) > 0 && Number(c.product.promo_price) < price
          ? Number(c.product.promo_price)
          : null;
      return promoMoney(promo ?? price);
    };
    const photoOf = (c: { imageOverride: string | null; product: { image_url: string | null } }) =>
      c.imageOverride || c.product.image_url;

    const photos = await Promise.all(items.map((c) => resolvePhoto(photoOf(c), ig ? 440 : 320, ig ? 330 : undefined)));
    const lines = items.slice(0, 3).map((c) => `• ${c.product.name} — ${priceOf(c)} (${c.vendor?.store_name ?? ""})`);

    // --- Instagram (4:5 vertical): la misma lista, otra composición -------
    // En el feed de IG la apaisada de 1200x630 se recorta a un rectángulo
    // chico: acá mandan las FOTOS (grilla 2x2 arriba) y el texto va abajo,
    // con tipografía grande para que se lea en el scroll.
    if (ig) {
      return await ogJpeg(
        <div
          style={{
            width: IG_W,
            height: IG_H,
            display: "flex",
            flexDirection: "column",
            padding: "72px 72px 64px",
            position: "relative",
            background: "linear-gradient(160deg, #1a2e05 0%, #3f6212 55%, #65a30d 100%)",
            fontFamily: FONT,
          }}
        >
          <div style={{ position: "absolute", left: 760, top: -180, width: 460, height: 460, borderRadius: 999, background: "rgba(255,255,255,0.07)" }} />
          <div style={{ position: "absolute", left: -140, top: 980, width: 360, height: 360, borderRadius: 999, background: "rgba(0,0,0,0.12)" }} />

          <div style={{ display: "flex", background: "#ffffff", color: "#3f6212", fontSize: 30, fontWeight: 800, padding: "12px 30px", borderRadius: 999, alignSelf: "flex-start" }}>
            {zoneName.toUpperCase()} · 0% COMISIÓN
          </div>
          <div style={{ fontSize: 64, fontWeight: 800, color: "#ffffff", marginTop: 18, lineHeight: 1.08, maxWidth: 900 }}>
            {KIND_SHORT[kind]}
          </div>

          {photos.filter(Boolean).length > 0 && (
            <div style={{ display: "flex", flexWrap: "wrap", gap: 20, marginTop: 30 }}>
              {items.map((c, i) =>
                photos[i] ? (
                  <img
                    key={c.key}
                    src={photos[i] as string}
                    width={440}
                    height={330}
                    style={{ borderRadius: 32, objectFit: "cover", border: "6px solid rgba(255,255,255,0.92)" }}
                  />
                ) : null
              )}
            </div>
          )}

          <div style={{ display: "flex", flexDirection: "column", gap: 10, marginTop: 30 }}>
            {lines.map((l, i) => (
              <div key={i} style={{ display: "flex", fontSize: 26, color: "rgba(255,255,255,0.94)", maxWidth: 900 }}>
                {l}
              </div>
            ))}
          </div>

          <div style={{ display: "flex", fontSize: 26, fontWeight: 700, background: "rgba(255,255,255,0.16)", color: "#ffffff", padding: "14px 28px", borderRadius: 999, marginTop: 32, alignSelf: "flex-start" }}>
            {`${domain} · Pedí directo al comercio`}
          </div>
        </div>,
        IG_W,
        IG_H
      );
    }

    return await ogJpeg(
      <div
        style={{
          width: W,
          height: H,
          display: "flex",
          flexDirection: "row",
          position: "relative",
          background: "linear-gradient(120deg, #1a2e05 0%, #3f6212 55%, #65a30d 100%)",
          fontFamily: FONT,
        }}
      >
        <div style={{ position: "absolute", left: 900, top: -150, width: 420, height: 420, borderRadius: 999, background: "rgba(255,255,255,0.07)" }} />
        <div style={{ position: "absolute", left: -120, top: 420, width: 300, height: 300, borderRadius: 999, background: "rgba(0,0,0,0.12)" }} />
        <div
          style={{
            position: "relative",
            width: photos.filter(Boolean).length > 0 ? 640 : W,
            display: "flex",
            flexDirection: "column",
            justifyContent: "center",
            alignItems: "flex-start",
            padding: "48px 24px 48px 56px",
          }}
        >
          <div style={{ display: "flex", background: "#ffffff", color: "#3f6212", fontSize: 26, fontWeight: 800, padding: "10px 26px", borderRadius: 999 }}>
            {zoneName.toUpperCase()} · 0% COMISIÓN
          </div>
          <div style={{ fontSize: photos.filter(Boolean).length > 0 ? 46 : 54, fontWeight: 800, color: "#ffffff", marginTop: 14, maxWidth: 560, lineHeight: 1.08 }}>
            {KIND_SHORT[kind]}
          </div>
          <div style={{ display: "flex", flexDirection: "column", gap: 8, marginTop: 18 }}>
            {lines.map((l, i) => (
              <div key={i} style={{ display: "flex", fontSize: 21, color: "rgba(255,255,255,0.92)", maxWidth: 540 }}>
                {l}
              </div>
            ))}
          </div>
          <div style={{ marginTop: 24, display: "flex", fontSize: 20, fontWeight: 600, background: "rgba(255,255,255,0.16)", color: "#ffffff", padding: "9px 18px", borderRadius: 999 }}>
            {domain} · Pedí directo al comercio
          </div>
        </div>
        {photos.filter(Boolean).length > 0 && (
          <div
            style={{
              position: "relative",
              flex: 1,
              display: "flex",
              flexWrap: "wrap",
              alignContent: "center",
              justifyContent: "center",
              gap: 16,
              padding: 48,
            }}
          >
            {items.map((c, i) =>
              photos[i] ? (
                <img
                  key={c.key}
                  src={photos[i] as string}
                  width={252}
                  height={252}
                  style={{ borderRadius: 28, objectFit: "cover", border: "5px solid rgba(255,255,255,0.92)" }}
                />
              ) : null
            )}
          </div>
        )}
      </div>
    );
  } catch (err) {
    // La preview NUNCA puede ser un 500: cae a la tarjeta institucional.
    console.error("[share-promocion] fallo render, usando fallback:", err);
    return await ogJpeg(fallbackCard(kind, zoneName, domain, cw, ch), cw, ch);
  }
}