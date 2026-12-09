import { ImageResponse } from "next/og";
import type { ReactElement } from "react";
import { NextResponse } from "next/server";
import { queryOne } from "@/lib/db";
import { getSiteUrl } from "@/lib/site-url";
import { isPreviewTokenValid } from "@/lib/preview";
import { discountOf, promoMoney } from "@/lib/promo";
import { loadImageBuffer, toJpegDataUri } from "@/lib/share-image";

export const runtime = "nodejs";

const W = 1200;
const H = 630;
/** Instagram (feed): 4:5 vertical. */
const IG_W = 1080;
const IG_H = 1350;
const FONT = "system-ui, sans-serif";

/** ¿La piden para Instagram? (`?formato=ig` en el link que manda el panel). */
function wantsIg(params: URLSearchParams): boolean {
  return params.get("formato") === "ig";
}

/**
 * Tarjeta og:image de UN producto (la preview que ve el que recibe el
 * WhatsApp). Misma familia que las tarjetas de tienda (/og/tienda) y promo
 * (/og/promo): foto siempre embebida como JPEG (resvg no dibuja WebP/AVIF),
 * recorte smart en servidor, PNG→JPEG con sharp y cache de 1h en el edge.
 *
 * Solo productos disponibles de comercios públicos (o hidden con token de
 * preview válido: la tarjeta sale con cinta MODO PRUEBA). Si no se puede
 * leer la foto, la tarjeta sale igual con degradé — nunca en blanco.
 */
async function ogJpeg(element: ReactElement, w: number = W, h: number = H): Promise<Response> {
  const res = new ImageResponse(element, { width: w, height: h });
  const png = Buffer.from(await res.arrayBuffer());
  const sharp = (await import("sharp")).default;
  const jpeg = await sharp(png)
    .flatten({ background: "#111111" }) // el JPEG no tiene alpha
    .jpeg({ quality: 82, mozjpeg: true })
    .toBuffer();
  return new Response(new Uint8Array(jpeg), {
    headers: {
      "Content-Type": "image/jpeg",
      "Cache-Control": "public, max-age=3600, s-maxage=3600, stale-while-revalidate=86400",
    },
  });
}

export async function GET(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id } = await params;
  const previewParam = new URL(request.url).searchParams.get("preview");
  const UUID_RE = /^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$/;
  if (!UUID_RE.test(id)) return new Response("Not found", { status: 404 });

  const row = await queryOne<{
    id: string;
    name: string;
    price: number;
    promo_price: number | null;
    promo_only: boolean | null;
    image_url: string | null;
    unit: string | null;
    category: string | null;
    available: boolean;
    store_name: string;
    store_slug: string | null;
    logo_url: string | null;
    visibility: string | null;
    visible: boolean | null;
    preview_token: string | null;
    preview_token_expires_at: string | null;
  }>(
    `SELECT p.id, p.name, (p.price)::float8 AS price, (p.promo_price)::float8 AS promo_price,
            p.promo_only, p.image_url, p.unit, p.category, p.available,
            v.store_name, v.slug AS store_slug, v.logo_url, v.visibility, v.visible,
            v.preview_token, v.preview_token_expires_at
       FROM products p JOIN vendors v ON v.id = p.vendor_id
      WHERE p.id = $1
      LIMIT 1`,
    [id]
  ).catch(() => null);

  if (!row || !row.available) {
    return new Response("Not found", { status: 404 });
  }

  // Misma regla que la tarjeta de tienda: hidden pide token de preview
  // (y sale con cinta MODO PRUEBA); private y public salen normales.
  const isPreview = row.visibility === "hidden" || (row.visibility == null && row.visible === false);
  if (isPreview && !isPreviewTokenValid(row, previewParam)) {
    return new Response("Not found", { status: 404 });
  }

  const siteUrl = getSiteUrl();
  const domain = siteUrl.replace(/^https?:\/\//, "").replace(/\/$/, "");
  const storeName = row.store_name;
  // Instagram: la MISMA ficha, dibujada en 4:5 vertical (1080x1350).
  const ig = wantsIg(new URL(request.url).searchParams);
  const cw = ig ? IG_W : W;
  const ch = ig ? IG_H : H;

  const off = discountOf(row);
  const price = Number(row.price) || 0;
  const promo = row.promo_price != null ? Number(row.promo_price) : null;
  const hasOff = promo != null && promo > 0 && promo < price;
  const unitLabel = row.unit === "kg" ? " / kg" : "";

  // Fotos listas para el render: JPEG embebido (data URI) con recorte.
  // Disco primero (evita el hairpin VPS→Cloudflare→VPS).
  // OJO: la normalización va con su propia protección. Es el paso más caro
  // (1200x630 con recorte smart sobre una foto de teléfono en un VPS de 2GB)
  // y si se escapa una excepción la tarjeta entera daba 500 en vez de salir
  // sin foto.
  async function resolvePhoto(url: string | null, width: number, height?: number): Promise<string | null> {
    if (!url) return null;
    const img = await loadImageBuffer(url, 8000);
    if (!img) return null;
    return toJpegDataUri(img.buf, { width, height, fit: "cover", smart: true });
  }
  let photo: string | null = null;
  let logo: string | null = null;
  try {
    [photo, logo] = await Promise.all([
      resolvePhoto(row.image_url, cw, ch),
      resolvePhoto(row.logo_url, 256, 256),
    ]);
  } catch (err) {
    console.error("[share-producto] no se pudo normalizar la foto, sigo sin ella:", err);
  }
  if (!photo && row.image_url) {
    console.error("[share-producto] no se pudo usar la foto del producto", { id, url: row.image_url });
  }

  // Diagnóstico: ?debug=1 → cómo viene la foto y si sharp pudo con ella.
  // ?debug=2 → además rendéa la tarjeta de verdad y devuelve el error
  // exacto (un 500 sin mensaje no se puede diagnosticar).
  // Va DESPUÉS de construir `card` (más abajo).
  const debugMode = new URL(request.url).searchParams.get("debug");

  function ribbon() {
    if (!isPreview) return null;
    return (
      <div
        style={{
          position: "absolute",
          top: 36,
          right: 48,
          background: "#fbbf24",
          color: "#451a03",
          fontSize: 24,
          fontWeight: 800,
          padding: "8px 20px",
          borderRadius: 999,
        }}
      >
        MODO PRUEBA
      </div>
    );
  }

  // Root sin padding: los hijos absolutos se posicionan respecto del lienzo
  // (misma lección que la tarjeta de tienda).
  const rootStyle: Record<string, unknown> = {
    width: W,
    height: H,
    display: "flex",
    flexDirection: "row",
    position: "relative",
    fontFamily: FONT,
  };
  if (!photo) {
    rootStyle.background = "linear-gradient(135deg, #1a2e05 0%, #3f6212 55%, #65a30d 100%)";
  }

  const card = (
    <div style={rootStyle}>
      {photo && (
        <img
          src={photo}
          width={W}
          height={H}
          style={{ position: "absolute", left: 0, top: 0, width: W, height: H, objectFit: "cover" }}
        />
      )}
      <div
        style={{
          position: "absolute",
          left: 0,
          top: 0,
          width: W,
          height: H,
          background:
            "linear-gradient(to right, rgba(0,0,0,0.82) 0%, rgba(0,0,0,0.55) 42%, rgba(0,0,0,0.10) 78%)",
        }}
      />
      {ribbon()}

      <div
        style={{
          position: "relative",
          width: 760,
          display: "flex",
          flexDirection: "column",
          justifyContent: "center",
          alignItems: "flex-start",
          padding: "48px 24px 48px 56px",
        }}
      >
        <div
          style={{
            display: "flex",
            alignItems: "center",
            gap: 12,
          }}
        >
          <div
            style={{
              display: "flex",
              background: "#ffffff",
              color: "#3f6212",
              fontSize: 24,
              fontWeight: 800,
              padding: "8px 22px",
              borderRadius: 999,
            }}
          >
            {off > 0 ? `PROMO · -${off}%` : "PORTAL 659"}
          </div>
          {row.category ? (
            <div
              style={{
                display: "flex",
                fontSize: 20,
                fontWeight: 600,
                color: "rgba(255,255,255,0.85)",
                background: "rgba(255,255,255,0.16)",
                padding: "8px 18px",
                borderRadius: 999,
              }}
            >
              {row.category}
            </div>
          ) : null}
        </div>

        <div style={{ fontSize: 58, fontWeight: 800, color: "#ffffff", lineHeight: 1.06, marginTop: 18, maxWidth: 660 }}>
          {row.name}
        </div>

        <div style={{ display: "flex", alignItems: "center", gap: 18, marginTop: 22 }}>
          {hasOff && (
            <div style={{ display: "flex", fontSize: 30, color: "rgba(255,255,255,0.7)", textDecoration: "line-through" }}>
              {promoMoney(price)}
            </div>
          )}
          <div
            style={{
              display: "flex",
              background: "#ffffff",
              color: "#1a2e05",
              fontSize: 44,
              fontWeight: 800,
              padding: "10px 26px",
              borderRadius: 999,
            }}
          >
            {promoMoney(hasOff ? promo! : price)}
            {unitLabel ? <span style={{ fontSize: 22, marginLeft: 6, alignSelf: "flex-end" }}>{unitLabel.trim()}</span> : null}
          </div>
        </div>

        <div style={{ display: "flex", alignItems: "center", gap: 16, marginTop: 26 }}>
          {logo && (
            <img
              src={logo}
              width={84}
              height={84}
              style={{ borderRadius: 999, objectFit: "cover", border: "4px solid rgba(255,255,255,0.9)" }}
            />
          )}
          <div style={{ display: "flex", flexDirection: "column" }}>
            <div style={{ fontSize: 30, fontWeight: 700, color: "#ffffff" }}>{storeName}</div>
            {row.store_slug ? (
              // OJO: UN solo string. Satori revienta con varios hijos de
              // texto en un div sin display:flex — y si eso pasa en la
              // tarjeta principal Y en el fallback, el 500 es seguro.
              <div style={{ fontSize: 20, color: "rgba(255,255,255,0.8)", marginTop: 4 }}>
                {`${domain}/tienda/${row.store_slug}`}
              </div>
            ) : null}
          </div>
        </div>
      </div>
    </div>
  );

  // --- Instagram (4:5 vertical): la MISMA ficha, otra composición --------
  // En el feed de IG la apaisada de 1200x630 se recorta a un rectángulo
  // chico: acá la FOTO ocupa todo el lienzo y el texto va abajo, grande,
  // sobre un degradado vertical (así se lee en el scroll del feed).
  const igCard = (
    <div
      style={{
        width: IG_W,
        height: IG_H,
        display: "flex",
        flexDirection: "column",
        justifyContent: "flex-end",
        padding: 72,
        position: "relative",
        fontFamily: FONT,
        ...(photo ? {} : { background: "linear-gradient(160deg, #1a2e05 0%, #3f6212 55%, #65a30d 100%)" }),
      }}
    >
      {photo && (
        <img
          src={photo}
          width={IG_W}
          height={IG_H}
          style={{ position: "absolute", left: 0, top: 0, width: IG_W, height: IG_H, objectFit: "cover" }}
        />
      )}
      <div
        style={{
          position: "absolute",
          left: 0,
          top: 0,
          width: IG_W,
          height: IG_H,
          background:
            "linear-gradient(to bottom, rgba(0,0,0,0.18) 0%, rgba(0,0,0,0.04) 34%, rgba(0,0,0,0.55) 66%, rgba(0,0,0,0.92) 100%)",
        }}
      />
      {ribbon()}

      <div style={{ position: "relative", display: "flex", flexDirection: "column", alignItems: "flex-start" }}>
        <div style={{ display: "flex", alignItems: "center", gap: 14 }}>
          <div
            style={{
              display: "flex",
              background: "#ffffff",
              color: "#3f6212",
              fontSize: 30,
              fontWeight: 800,
              padding: "10px 28px",
              borderRadius: 999,
            }}
          >
            {off > 0 ? `PROMO · -${off}%` : "PORTAL 659"}
          </div>
          {row.category ? (
            <div
              style={{
                display: "flex",
                fontSize: 26,
                fontWeight: 600,
                color: "rgba(255,255,255,0.9)",
                background: "rgba(255,255,255,0.18)",
                padding: "10px 24px",
                borderRadius: 999,
              }}
            >
              {row.category}
            </div>
          ) : null}
        </div>

        {/* UN solo string por div con más de un hijo de texto (regla satori). */}
        <div style={{ fontSize: 84, fontWeight: 800, color: "#ffffff", lineHeight: 1.05, marginTop: 26, maxWidth: 900 }}>
          {row.name}
        </div>

        <div style={{ display: "flex", alignItems: "center", gap: 22, marginTop: 30 }}>
          {hasOff && (
            <div style={{ display: "flex", fontSize: 42, color: "rgba(255,255,255,0.72)", textDecoration: "line-through" }}>
              {promoMoney(price)}
            </div>
          )}
          <div
            style={{
              display: "flex",
              background: "#ffffff",
              color: "#1a2e05",
              fontSize: 64,
              fontWeight: 800,
              padding: "14px 36px",
              borderRadius: 999,
            }}
          >
            {promoMoney(hasOff ? promo! : price)}
            {unitLabel ? <span style={{ fontSize: 30, marginLeft: 8, alignSelf: "flex-end" }}>{unitLabel.trim()}</span> : null}
          </div>
        </div>

        <div style={{ display: "flex", alignItems: "center", gap: 20, marginTop: 34 }}>
          {logo && (
            <img
              src={logo}
              width={104}
              height={104}
              style={{ borderRadius: 999, objectFit: "cover", border: "5px solid rgba(255,255,255,0.9)" }}
            />
          )}
          <div style={{ display: "flex", flexDirection: "column" }}>
            <div style={{ fontSize: 42, fontWeight: 700, color: "#ffffff" }}>{storeName}</div>
            {row.store_slug ? (
              <div style={{ fontSize: 26, color: "rgba(255,255,255,0.82)", marginTop: 6 }}>
                {`${domain}/tienda/${row.store_slug}`}
              </div>
            ) : null}
          </div>
        </div>
      </div>
    </div>
  );

  const finalCard = ig ? igCard : card;

  // Diagnóstico (después de construir la tarjeta): ?debug=1 datos de la foto,
  // ?debug=2 además rendéa de verdad y reporta el error exacto.
  if (debugMode === "1" || debugMode === "2") {
    let photoLen = 0;
    let err: string | null = null;
    try {
      if (photo) photoLen = photo.length;
    } catch (e) {
      err = e instanceof Error ? e.message : String(e);
    }
    const out: Record<string, unknown> = {
      code: "producto-og",
      formato: ig ? "ig" : "og",
      id,
      name: row.name,
      store: row.store_name,
      price: row.price,
      promo: row.promo_price,
      url: row.image_url,
      photoOk: !!photo,
      photoLen,
      logoOk: !!logo,
      err,
    };
    if (debugMode === "2") {
      const render: Record<string, string> = {};
      try {
        const b = Buffer.from(await (await ogJpeg(finalCard, cw, ch)).arrayBuffer());
        render.primary = `ok ${b.byteLength} bytes`;
      } catch (e) {
        render.primary = e instanceof Error ? `${e.message} :: ${String(e.stack || "").split("\n").slice(0, 6).join(" | ")}` : String(e);
      }
      out.render = render;
    }
    return NextResponse.json(out);
  }

  try {
    return await ogJpeg(finalCard, cw, ch);
  } catch (err) {
    console.error("[share-producto] fallo render, usando fallback:", err);
    return await ogJpeg(
      <div
        style={{
          width: cw,
          height: ch,
          display: "flex",
          flexDirection: "column",
          justifyContent: "flex-end",
          alignItems: "flex-start",
          padding: ig ? 72 : "48px 56px",
          background: "linear-gradient(135deg, #1a2e05 0%, #3f6212 55%, #65a30d 100%)",
          position: "relative",
          fontFamily: FONT,
        }}
      >
        {ribbon()}
        <div style={{ display: "flex", flexDirection: "column", color: "#fff" }}>
          <div style={{ fontSize: ig ? 76 : 52, fontWeight: 800 }}>{row.name}</div>
          {/* UN solo string: satori no acepta varios hijos de texto sueltos. */}
          <div style={{ fontSize: ig ? 34 : 26, marginTop: 10, opacity: 0.92 }}>
            {`${storeName} · ${domain} · 0% comisión`}
          </div>
        </div>
      </div>,
      cw,
      ch
    );
  }
}