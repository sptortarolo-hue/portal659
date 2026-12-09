import { query, queryOne, queryMany, withTransaction } from "@/lib/db";
import { logApiError } from "@/lib/api-error";
import { adjustStockForItems, OutOfStockError } from "@/lib/stock";
import { sendPushToUser } from "@/lib/push";
import { sendEmail, newOrderVendorEmail } from "@/lib/email";
import { formatDeliveryWindow } from "@/lib/delivery-schedule";
import { getVendorMpToken } from "@/lib/mp-oauth";
import { dispatchPrint, type PrinterVendor } from "@/lib/thermal-printer";
import { upsertCustomerFromOrder } from "@/lib/customers";
import { toE164 } from "@/lib/phone";
import { resolveVendorPlan } from "@/lib/plans";
import { orderNeedsKitchen } from "@/lib/order-utils";
import { normalizeIvaRate } from "@/lib/iva";
import { NextResponse } from "next/server";
import crypto from "crypto";

/**
 * Emisión fiscal automática post-cobro. Best-effort por diseño: si ARCA falla
 * se loguea y el cobro queda intacto (se puede reemitir a mano desde el panel).
 * Nunca debe lanzar hacia el webhook: un 500 haría reintentar a MP.
 */
async function autoFiscalForPaidOrder(params: {
  vendorId: string;
  orderId?: string | null;
  bookingId?: string | null;
  total?: number | null;
  receptorNombre?: string | null;
}) {
  try {
    const { emitFiscalForOrder } = await import("@/lib/arca/emit-for-order");
    const r = await emitFiscalForOrder({
      ...params,
      requireAutoEmit: true,
    });
    if (!r.ok && r.error) {
      logApiError("mp-webhook/fiscal", new Error(`${r.code || "fiscal"}: ${r.error}`));
    }
  } catch (e) {
    logApiError("mp-webhook/fiscal", e);
  }
}

/**
 * Registro de caja de un cobro online que NO genera pedido (giftcard y pack
 * comprados en el micrositio con Mercado Pago): la plata cae en la cuenta MP
 * del comercio y debe entrar a los totales (Caja, cierre Z, consolidado,
 * "Tarjetas vendidas"). Se guarda como `manual_income` — el mismo registro
 * que usan las ventas manuales del panel — con el id del pago de MP en la
 * nota para la idempotencia (MP re-notifica). Best-effort: si falla, la
 * emisión/crédito ya quedó hecha.
 */
async function registerOnlineIncome(
  vendorId: string,
  kind: "giftcard" | "pack",
  amount: number,
  refId: string | null,
  mpPaymentId: string,
  label: string
) {
  if (!vendorId || !(amount > 0)) return;
  try {
    const note = `${label} (MP ${mpPaymentId || "s/id"})`;
    const dup = await queryOne<{ id: string }>(
      `SELECT id FROM manual_income WHERE vendor_id = $1 AND note = $2 LIMIT 1`,
      [vendorId, note]
    );
    if (dup) return;
    await query(
      `INSERT INTO manual_income (vendor_id, kind, ref_id, amount, payment_method, note, created_by)
       VALUES ($1, $2, $3, $4, 'mercadopago', $5, NULL)`,
      [vendorId, kind, refId, Math.round(amount * 100) / 100, note]
    );
  } catch {
    /* best-effort: no rompe el webhook (MP reintenta si hay 500) */
  }
}

/**
 * Verificación de firma de webhooks de Mercado Pago (esquema v1).
 * Header: `x-signature: ts=<ts>,v1=<sha256hex>`.
 * MP NO firma el body: firma el manifiesto
 *   `id:<data.id>;request-id:<x-request-id>;ts:<ts>;`
 * con HMAC-SHA256 usando el secret del panel (Docs MP → Webhooks → "Validar
 * firma"). Por eso la parseamos por clave/valor y comparamos timing-safe.
 */
function verifyMercadoPagoSignature(
  signatureHeader: string | null,
  requestId: string | null,
  dataId: string | null,
  webhookSecret: string
): boolean {
  if (!signatureHeader || !requestId || !dataId) return false;
  const parsed: Record<string, string> = {};
  for (const part of signatureHeader.split(",")) {
    const idx = part.indexOf("=");
    if (idx === -1) continue;
    parsed[part.slice(0, idx).trim()] = part.slice(idx + 1).trim();
  }
  const ts = parsed["ts"];
  const v1 = parsed["v1"];
  if (!ts || !v1) return false;
  const manifest = `id:${dataId};request-id:${requestId};ts:${ts};`;
  const expected = crypto.createHmac("sha256", webhookSecret).update(manifest).digest("hex");
  const a = Buffer.from(expected, "utf8");
  const b = Buffer.from(v1, "utf8");
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

export async function POST(request: Request) {
  const bodyText = await request.text();
  // Secreto(s) de firma: el global (suscripciones/checkout de la app del portal)
  // y, si está cargado, el de la app que firma las notificaciones de QR
  // (application_id de las órdenes mpqr_*). Sin el segundo, los webhooks de
  // "orders" se rechazaban por firma y la acreditación dependía solo del polling.
  const webhookSecrets = [...new Set([process.env.MP_WEBHOOK_SECRET, process.env.MP_QR_WEBHOOK_SECRET].filter(Boolean))] as string[];
  const isProd = process.env.NODE_ENV === "production";
  let body: any;
  try {
    body = JSON.parse(bodyText);
  } catch {
    // Body roto: 400 (no reintentable) en vez de 500.
    return NextResponse.json({ error: "Body inválido" }, { status: 400 });
  }

  // Ping del panel de MP (se dispara al guardar la configuración del
  // webhook): no procesa nada, no lleva firma verificable.
  if (body?.type === "ping") {
    return NextResponse.json({ ok: true });
  }

  // ============================================================
  // FAIL-CLOSED: en producción la firma es OBLIGATORIA.
  // Antes, si faltaba MP_WEBHOOK_SECRET (o data.id), el webhook se
  // aceptaba sin verificar: un atacante que descubriera la URL podía
  // falsificar acreditaciones de pago. Ahora:
  //   - sin secret en prod → 500 (MP reintenta mientras se arregla el .env)
  //   - con secret pero sin data.id → 401 (imposible verificar)
  // En dev se permite sin secret para probar localmente.
  // ============================================================
  if (webhookSecrets.length === 0) {
    if (isProd) {
      console.error(
        "[mp-webhook] MP_WEBHOOK_SECRET no configurada: webhook RECHAZADO (fail-closed)"
      );
      return NextResponse.json({ error: "Webhook sin verificar" }, { status: 500 });
    }
    console.warn("[mp-webhook] sin MP_WEBHOOK_SECRET (dev): se omite verificación");
  } else {
    const signature = request.headers.get("x-signature");
    const requestId = request.headers.get("x-request-id");
    const url = new URL(request.url);
    // data.id puede venir en el query param (webhook de app) o en el body
    // (notification_url de la preferencia). Sin data.id no se puede armar
    // el manifiesto de firma → rechazo (en dev se deforma y sigue).
    const dataId =
      url.searchParams.get("data.id") ||
      (body?.data?.id != null ? String(body.data.id) : null) ||
      (body?.id != null ? String(body.id) : null);
    if (!dataId) {
      if (isProd) {
        console.error(
          `[mp-webhook] sin data.id: imposible verificar firma (type=${body?.type || "?"}, request-id=${requestId || "?"}) — RECHAZADO (fail-closed)`
        );
        return NextResponse.json({ error: "Invalid signature" }, { status: 401 });
      }
      console.warn(
        `[mp-webhook] sin data.id para verificar firma (type=${body?.type || "?"}, request-id=${requestId || "?"}) — se omite verificación (dev)`
      );
    } else if (!webhookSecrets.some((s) => verifyMercadoPagoSignature(signature, requestId, dataId, s))) {
      console.warn(
        `[mp-webhook] firma rechazada (data.id=${dataId}, request-id=${requestId || "?"})`
      );
      return NextResponse.json({ error: "Invalid signature" }, { status: 401 });
    }
  }

  // Rama Orders API (QR): MP notifica con type "orders" (NO "payment").
  // Traemos la orden con el token del comercio y, si está procesada (pagada),
  // marcamos el cobro QR como acreditado.
  if (body.type === "orders" || body.type === "order") {
    const orderId = body.data?.id || body.id;
    if (!orderId) return NextResponse.json({ ok: true });
    const mpUserId = body.user_id != null ? Number(body.user_id) : null;

    // Token del comercio dueño de la orden (multi-tenant).
    let accessToken: string | null = null;
    if (mpUserId != null) {
      const matched = await queryOne<{
        id: string; mp_user_id: number | null; mp_access_token: string | null;
        mp_refresh_token: string | null; mp_public_key: string | null;
        mp_expires_at: string | null; mp_connected_at: string | null;
      }>(
        `SELECT id, mp_user_id, mp_access_token, mp_refresh_token, mp_public_key, mp_expires_at, mp_connected_at
         FROM vendors WHERE mp_user_id = $1 LIMIT 1`,
        [mpUserId]
      );
      if (matched) accessToken = await getVendorMpToken(matched);
    }
    if (!accessToken) accessToken = process.env.MP_ACCESS_TOKEN || null;
    if (!accessToken) return NextResponse.json({ ok: true });

    try {
      const res = await fetch(`https://api.mercadopago.com/v1/orders/${orderId}`, {
        headers: { Authorization: `Bearer ${accessToken}` },
      });
      const order = await res.json();
      const txPayments = (order?.transactions?.payments || []) as Array<{ status?: string }>;
      const orderPaid =
        order?.status === "processed" ||
        order?.status_detail === "accredited" ||
        txPayments.some((t) => t?.status === "processed" || t?.status === "approved");
      console.log(`[mp-webhook] orders QR: id=${orderId} status=${order?.status}/${order?.status_detail} tx=${txPayments.map((t) => t?.status).join(",")} ext=${order?.external_reference}`);
      if (orderPaid && order?.external_reference?.startsWith("mpqr_")) {
        // Tolerante a migración sin aplicar: SELECT base sin columnas
        // opcionales (is_direct/booking_id — pedirlas en ambas ramas rompía
        // los dos SELECT y la acreditación entera en prod). Cada opcional va
        // en su try; sin ellas el QR acredita igual.
        let qrOrder: { id: string; vendor_id: string; order_id: string | null; booking_id?: string | null; amount: number; is_direct?: boolean | null } | null = null;
        qrOrder = (await queryOne<{ id: string; vendor_id: string; order_id: string | null; amount: number }>(
          `SELECT id, vendor_id, order_id, amount FROM mp_qr_orders WHERE external_reference = $1 LIMIT 1`,
          [order.external_reference]
        )) ?? null;
        if (qrOrder) {
          try {
            const extra = await queryOne<{ booking_id: string | null }>(
              `SELECT booking_id FROM mp_qr_orders WHERE id = $1`,
              [qrOrder.id]
            );
            qrOrder.booking_id = extra?.booking_id ?? null;
          } catch { /* columna sin migrar */ }
          try {
            const extra = await queryOne<{ is_direct: boolean | null }>(
              `SELECT is_direct FROM mp_qr_orders WHERE id = $1`,
              [qrOrder.id]
            );
            qrOrder.is_direct = extra?.is_direct ?? null;
          } catch { /* columna sin migrar */ }
        }
        if (qrOrder) {
          await queryOne(
            `UPDATE mp_qr_orders SET status = 'paid', payment_id = $1, paid_at = now(), updated_at = now() WHERE id = $2`,
            [String(orderId), qrOrder.id]
          );
          if (qrOrder.order_id) {
            await queryOne(
              `UPDATE orders SET payment_status = 'paid', paid_at = now(), payment_method = 'mercadopago' WHERE id = $1`,
              [qrOrder.order_id]
            );
            if (qrOrder.is_direct) {
              try {
                await queryOne(
                  `UPDATE orders SET status = 'completed', closed_at = now() WHERE id = $1`,
                  [qrOrder.order_id]
                );
              } catch {
                await queryOne(
                  `UPDATE orders SET status = 'completed' WHERE id = $1`,
                  [qrOrder.order_id]
                );
              }
            }
          }
          // Seña de turno cobrada por QR (mismo efecto que el link MP).
          if (qrOrder.booking_id) {
            try {
              await queryOne(
                `UPDATE bookings
                    SET deposit_status = 'paid', deposit_paid_at = now(), deposit_method = 'mercadopago',
                        status = CASE WHEN status = 'pending' THEN 'confirmed' ELSE status END
                  WHERE id = $1 AND COALESCE(deposit_status, '') <> 'paid'`,
                [qrOrder.booking_id]
              );
            } catch {
              /* columna sin migrar: la seña se marca a mano */
            }
          }
          if (qrOrder.order_id) {
            await autoFiscalForPaidOrder({
              vendorId: qrOrder.vendor_id,
              orderId: qrOrder.order_id,
              total: qrOrder.amount,
            });
          }
          try {
            const vendor = await queryOne<{ user_id: string }>(
              `SELECT user_id FROM vendors WHERE id = $1 LIMIT 1`,
              [qrOrder.vendor_id]
            );
            if (vendor?.user_id) {
              await sendPushToUser(vendor.user_id, {
                title: "Cobro QR acreditado",
                body: `Se acreditó un cobro por QR de $${qrOrder.amount}.`,
                link: "/vendor/dashboard",
              });
            }
          } catch { /* push best-effort */ }
        }
      }
    } catch (e) {
      console.warn("[mp-webhook] orders QR error:", (e as any)?.message);
    }
    return NextResponse.json({ ok: true });
  }

  if (body.type === "payment") {
    const paymentId = body.data?.id;
    if (!paymentId) return NextResponse.json({ ok: true });

    // Multi-tenant: responder con el token del comercio al que pertenece el pago.
    // El checkeo de email a vendors.mp_user_id nos dice qué cuenta de MP cobró.
    const mpUserId = body.user_id != null ? Number(body.user_id) : null;

    let accessToken: string | null = null;

    if (mpUserId != null) {
      const matched = await queryOne<{
        id: string;
        mp_user_id: number | null;
        mp_access_token: string | null;
        mp_refresh_token: string | null;
        mp_public_key: string | null;
        mp_expires_at: string | null;
        mp_connected_at: string | null;
      }>(
        `SELECT id, mp_user_id, mp_access_token, mp_refresh_token, mp_public_key, mp_expires_at, mp_connected_at
         FROM vendors WHERE mp_user_id = $1 LIMIT 1`,
        [mpUserId]
      );
      if (matched) {
        accessToken = await getVendorMpToken(matched);
      }
    }

    // Fallback: el token global (suscripciones del portal y recibos sin comercio MP conectado).
    if (!accessToken) {
      accessToken = process.env.MP_ACCESS_TOKEN || null;
    }

    if (!accessToken) {
          return NextResponse.json({ ok: true });
        }

    try {
      const res = await fetch(`https://api.mercadopago.com/v1/payments/${paymentId}`, {
        headers: { Authorization: `Bearer ${accessToken}` },
      });
      const payment = await res.json();

      if (payment.status === "approved") {
        const externalRef = payment.external_reference;

        // Rama cobro por QR MP interoperable: portal659_mpqr_{vendorId}_{ts}.
        if (externalRef?.startsWith("mpqr_")) {
          try {
            // Tolerante a migración sin aplicar (ver nota en la rama orders):
            // SELECT base + opcionales (booking_id/is_direct) en try separados.
            let qrOrder: { id: string; vendor_id: string; order_id: string | null; booking_id?: string | null; amount: number; is_direct?: boolean | null } | null = null;
            qrOrder = (await queryOne<{ id: string; vendor_id: string; order_id: string | null; amount: number }>(
              `SELECT id, vendor_id, order_id, amount FROM mp_qr_orders WHERE external_reference = $1 LIMIT 1`,
              [externalRef]
            )) ?? null;
            if (qrOrder) {
              try {
                const extra = await queryOne<{ booking_id: string | null }>(
                  `SELECT booking_id FROM mp_qr_orders WHERE id = $1`,
                  [qrOrder.id]
                );
                qrOrder.booking_id = extra?.booking_id ?? null;
              } catch { /* columna sin migrar */ }
              try {
                const extra = await queryOne<{ is_direct: boolean | null }>(
                  `SELECT is_direct FROM mp_qr_orders WHERE id = $1`,
                  [qrOrder.id]
                );
                qrOrder.is_direct = extra?.is_direct ?? null;
              } catch { /* columna sin migrar */ }
            }
            if (qrOrder) {
              await queryOne(
                `UPDATE mp_qr_orders SET status = 'paid', payment_id = $1, paid_at = now(), updated_at = now() WHERE id = $2`,
                [String(paymentId), qrOrder.id]
              );
              if (qrOrder.order_id) {
                await queryOne(
                  `UPDATE orders SET payment_status = 'paid', paid_at = now(), payment_method = 'mercadopago' WHERE id = $1`,
                  [qrOrder.order_id]
                );
                if (qrOrder.is_direct) {
                  try {
                    await queryOne(
                      `UPDATE orders SET status = 'completed', closed_at = now() WHERE id = $1`,
                      [qrOrder.order_id]
                    );
                  } catch {
                    await queryOne(
                      `UPDATE orders SET status = 'completed' WHERE id = $1`,
                      [qrOrder.order_id]
                    );
                  }
                }
              }
              // Seña de turno cobrada por QR: mismo efecto que el link MP
              // (deposit_status='paid' + fecha/medio, y pending → confirmed).
              if (qrOrder.booking_id) {
                try {
                  await queryOne(
                    `UPDATE bookings
                        SET deposit_status = 'paid', deposit_paid_at = now(), deposit_method = 'mercadopago',
                            status = CASE WHEN status = 'pending' THEN 'confirmed' ELSE status END
                      WHERE id = $1 AND COALESCE(deposit_status, '') <> 'paid'`,
                    [qrOrder.booking_id]
                  );
                } catch {
                  /* columna sin migrar: la seña se marca a mano */
                }
              }
              if (qrOrder.order_id) {
                await autoFiscalForPaidOrder({
                  vendorId: qrOrder.vendor_id,
                  orderId: qrOrder.order_id,
                  total: qrOrder.amount,
                });
              }
              try {
                const { sendPushToUser } = await import("@/lib/push");
                const vendor = await queryOne<{ user_id: string }>(
                  `SELECT user_id FROM vendors WHERE id = $1 LIMIT 1`,
                  [qrOrder.vendor_id]
                );
                if (vendor?.user_id) {
                  await sendPushToUser(vendor.user_id, {
                    title: "Cobro QR acreditado",
                    body: `Se acreditó un cobro por QR de $${qrOrder.amount}.`,
                    link: "/vendor/dashboard",
                  });
                }
              } catch { /* push best-effort */ }
            }
          } catch (e) {
            console.warn("[mp-qr webhook] error:", (e as any)?.message);
          }
          return NextResponse.json({ ok: true });
        }

        // Rama suscripción: portal659_sub_{vendorId}_{planSlug}_{periodStart}
        if (externalRef?.startsWith("portal659_sub_")) {
          const parts = externalRef.split("_");
          const vendorId = parts[2];
          const planSlug = parts[3];
          if (vendorId && planSlug) {
            const plan = await queryOne<{ id: string; name: string }>(
              `SELECT id, name FROM plans WHERE slug = $1 LIMIT 1`,
              [planSlug]
            );

            if (plan) {
              const vendor = await queryOne<{ user_id: string; plan_expires_at: string | null }>(
                `SELECT user_id, plan_expires_at FROM vendors WHERE id = $1 LIMIT 1`,
                [vendorId]
              );

              const base = vendor?.plan_expires_at
                ? Math.max(Date.now(), new Date(vendor.plan_expires_at).getTime())
                : Date.now();
              const periodStart = new Date(base).toISOString();
              const periodEnd = new Date(base + 30 * 24 * 60 * 60 * 1000).toISOString();

              await query(
                `UPDATE vendors SET plan_id = $1, plan_status = 'active', plan_expires_at = $2 WHERE id = $3`,
                [plan.id, periodEnd, vendorId]
              );

              await query(
                `INSERT INTO vendor_subscriptions (vendor_id, plan_id, status, current_period_start, current_period_end, note)
                 VALUES ($1, $2, 'active', $3, $4, $5)`,
                [vendorId, plan.id, periodStart, periodEnd, `Pago Mercado Pago aprobado — 1 mes ${plan.name}`]
              );

              if (vendor?.user_id) {
                const title = "¡Suscripción activada!";
                const body = `Tu plan ${plan.name} está activo por 1 mes (pago MP).`;
                await query(
                  `INSERT INTO notifications (user_id, title, body, type, link)
                   VALUES ($1, $2, $3, 'payment', '/vendor/suscripcion')`,
                  [vendor.user_id, title, body]
                );
                await sendPushToUser(vendor.user_id, { title, body, link: "/vendor/suscripcion" });
              }
            }
          }

          return NextResponse.json({ ok: true });
        }

        // Rama seña de TURNO: portal659_sena_turno_{bookingId}_{ts}. Marca la
        // seña del turno como pagada (plan Oficios; estética y servicios).
        // Va ANTES de la rama de presupuestos: el ref también empieza con
        // "portal659_sena_" pero el segmento [2] es "turno", no un quoteId.
        if (externalRef?.startsWith("portal659_sena_turno_")) {
          const bookingId = externalRef.split("_")[3];
          if (bookingId) {
            const booking = await queryOne<{
              id: string;
              vendor_id: string;
              customer_name: string | null;
              customer_phone: string | null;
              deposit_amount: number | null;
              deposit_status: string | null;
            }>(
              `SELECT id, vendor_id, customer_name, customer_phone, deposit_amount, deposit_status
               FROM bookings WHERE id = $1 LIMIT 1`,
              [bookingId]
            ).catch(() => undefined);
            if (booking && booking.deposit_status !== "paid") {
              const paidAmount = Number(payment.transaction_amount) || 0;
              const expected = Number(booking.deposit_amount) || 0;
              const mismatch = expected > 0 && Math.abs(paidAmount - expected) > 1;
              // Persistencia verificada: si falla, 500 para que MP reintente
              // (plata cobrada pero seña sin marcar = estado roto).
              try {
                const marked = await queryOne<{ id: string }>(
                  `UPDATE bookings SET deposit_status = 'paid', mp_payment_id = $1, status = CASE WHEN status = 'pending' THEN 'confirmed' ELSE status END WHERE id = $2 RETURNING id`,
                  [String(payment.id || ""), bookingId]
                );
                if (!marked) throw new Error("update sin fila");
              } catch (e) {
                logApiError("mp-webhook/sena-turno-persist", e);
                return NextResponse.json({ error: "Reintentar" }, { status: 500 });
              }
              await query(
                `UPDATE bookings SET deposit_paid_at = now(), deposit_method = 'mercadopago' WHERE id = $1 AND deposit_paid_at IS NULL`,
                [bookingId]
              ).catch(() => undefined);
              const vrow = await queryOne<{ user_id: string; store_name: string }>(
                `SELECT user_id, store_name FROM vendors WHERE id = $1 LIMIT 1`,
                [booking.vendor_id]
              ).catch(() => undefined);
              // Al acreditar la seña el turno empieza a ocupar el horario:
              // si mientras tanto otra clienta lo tomó (confirmado), avisar.
              try {
                const own = await queryOne<{ booking_date: string; starts_at: string | null; ends_at: string | null; staff_id: string | null }>(
                  `SELECT booking_date::text AS booking_date, starts_at::text AS starts_at, ends_at::text AS ends_at, staff_id::text AS staff_id
                   FROM bookings WHERE id = $1 LIMIT 1`,
                  [bookingId]
                ).catch(() => undefined);
                if (own?.booking_date) {
                  const others = await queryMany<{ id: string; starts_at: string | null; ends_at: string | null; staff_id: string | null }>(
                    `SELECT id, starts_at::text AS starts_at, ends_at::text AS ends_at, staff_id::text AS staff_id
                     FROM bookings
                     WHERE vendor_id = $1 AND booking_date = $2 AND status = 'confirmed' AND id <> $3
                       AND NOT (status = 'pending' AND COALESCE(deposit_status, 'none') = 'pending')`,
                    [booking.vendor_id, own.booking_date, bookingId]
                  ).catch(() => []);
                  const clash = (others || []).find((o) => {
                    if (own.staff_id && o.staff_id && o.staff_id !== own.staff_id) return false;
                    if (!own.starts_at || !own.ends_at || !o.starts_at || !o.ends_at) return false;
                    const os = new Date(own.starts_at).getTime();
                    const oe = new Date(own.ends_at).getTime();
                    const xs = new Date(o.starts_at).getTime();
                    const xe = new Date(o.ends_at).getTime();
                    if ([os, oe, xs, xe].some((n) => Number.isNaN(n))) return false;
                    return os < xe && xs < oe;
                  });
                  if (clash && vrow?.user_id) {
                    const wtitle = "⚠️ Turno tomado: seña pagada";
                    const wbody = `${booking.customer_name || "La clienta"} pagó la seña, pero el horario ya había sido reservado por otro turno confirmado. Revisá la agenda y contactala.`;
                    await query(
                      `INSERT INTO notifications (user_id, title, body, type, link)
                       VALUES ($1, $2, $3, 'payment', $4)`,
                       [vrow.user_id, wtitle, wbody, '/vendor/dashboard?booking=' + bookingId]
                    ).catch(() => undefined);
                  }
                }
              } catch { /* best-effort: el aviso de seña pagada igual sale */ }
              if (vrow?.user_id) {
                const title = "¡Seña de turno pagada!";
                const body = `${booking.customer_name || "La clienta"} pagó $${paidAmount.toLocaleString("es-AR")} de seña${mismatch ? ` (difiere de $${expected.toLocaleString("es-AR")}, revisar)` : ""}.`;
                await query(
                  `INSERT INTO notifications (user_id, title, body, type, link)
                    VALUES ($1, $2, $3, 'payment', $4)`,
                   [vrow.user_id, title, body, '/vendor/dashboard?booking=' + bookingId]
                ).catch(() => undefined);
                try {
                  const { sendPushToUser } = await import("@/lib/push");
                  await sendPushToUser(vrow.user_id, { title, body, link: `/vendor/dashboard?booking=${bookingId}` });
                } catch { /* best-effort */ }
              }
              if (booking.customer_phone) {
                try {
                  const { notifyServiceClient } = await import("@/lib/service-notify");
                  await notifyServiceClient(booking.customer_phone, {
                    title: `Seña recibida — ${(booking.customer_name || "").split(" ")[0] || "gracias"}`,
                    body: "Tu seña fue acreditada. Te esperamos en tu turno.",
                  });
                } catch { /* best-effort */ }
              }
              console.log(`[mp-webhook] seña turno ok booking=${bookingId} mismatch=${mismatch}`);
            }
          }
          return NextResponse.json({ ok: true });
        }

        // Rama seña de servicio: portal659_sena_{quoteId}_{ts}. Marca la seña
        // como pagada y acepta el presupuesto (plan Oficios).
        if (externalRef?.startsWith("portal659_sena_")) {
          const quoteId = externalRef.split("_")[2];
          if (quoteId) {
            const quote = await queryOne<{
              id: string;
              vendor_id: string;
              customer_name: string;
              customer_phone: string;
              quoted_price: number | null;
              deposit_amount: number | null;
              deposit_status: string | null;
            }>(
              `SELECT id, vendor_id, customer_name, customer_phone, quoted_price, deposit_amount, deposit_status
               FROM quotes WHERE id = $1 LIMIT 1`,
              [quoteId]
            );
            if (quote && quote.deposit_status !== "paid") {
              const paidAmount = Number(payment.transaction_amount) || 0;
              const expected = Number(quote.deposit_amount) || 0;
              // Tolerancia de $1 por redondeo; si difiere mucho igual se marca
              // (la plata entró) pero se avisa en la notificación.
              const mismatch = expected > 0 && Math.abs(paidAmount - expected) > 1;
              try {
                const marked = await queryOne<{ id: string }>(
                  `UPDATE quotes SET deposit_status = 'paid', status = 'accepted', mp_payment_id = $1, accepted_at = now()
                   WHERE id = $2 RETURNING id`,
                  [String(payment.id || ""), quoteId]
                );
                if (!marked) throw new Error("update sin fila");
              } catch (e) {
                logApiError("mp-webhook/sena-persist", e);
                return NextResponse.json({ error: "Reintentar" }, { status: 500 });
              }
              await query(
                `UPDATE quotes SET deposit_paid_at = now(), deposit_method = 'mercadopago' WHERE id = $1 AND deposit_paid_at IS NULL`,
                [quoteId]
              ).catch(() => undefined);
              const vrow = await queryOne<{ user_id: string; store_name: string; vertical: string | null }>(
                `SELECT user_id, store_name, vertical FROM vendors WHERE id = $1 LIMIT 1`,
                [quote.vendor_id]
              );
              if (vrow?.user_id) {
                const title = "¡Seña pagada!";
                const body = `${quote.customer_name} pagó $${paidAmount.toLocaleString("es-AR")} de seña${mismatch ? ` (difiere de $${expected.toLocaleString("es-AR")}, revisar)` : ""}. ${vrow.vertical === "estetica" || vrow.vertical === "salud" ? "Consulta aceptada." : "Presupuesto aceptado."}`;
                await query(
                  `INSERT INTO notifications (user_id, title, body, type, link)
                   VALUES ($1, $2, $3, 'payment', '/vendor/dashboard')`,
                  [vrow.user_id, title, body]
                );
                try {
                  const { sendPushToUser } = await import("@/lib/push");
                  await sendPushToUser(vrow.user_id, { title, body, link: "/vendor/dashboard" });
                } catch { /* best-effort */ }
              }
              try {
                const { notifyServiceClient } = await import("@/lib/service-notify");
                await notifyServiceClient(quote.customer_phone, {
                  title: `Seña recibida — ${quote.customer_name.split(" ")[0] || "gracias"}`,
                  body: "Tu seña fue acreditada. El profesional coordina el trabajo con vos.",
                });
              } catch { /* best-effort */ }
              console.log(`[mp-webhook] seña ok quote=${quoteId} amount=${paidAmount} mismatch=${mismatch}`);
            }
          }
          return NextResponse.json({ ok: true });
        }

        // Rama compra de PACK online: portal659_pack_{vendorId}_{packId}_{ts}.
        // Acredita las sesiones al teléfono de la compradora (plan Oficios).
        if (externalRef?.startsWith("portal659_pack_")) {
          const metadata = payment.metadata || {};
          const pVendorId = String(metadata.vendor_id || externalRef.split("_")[2] || "");
          const packId = String(metadata.pack_id || externalRef.split("_")[3] || "");
          const phone = String(metadata.customer_phone || "");
          if (pVendorId && packId && phone) {
            try {
              const pack = await queryOne<{ sessions_total: number; name: string }>(
                `SELECT sessions_total, name FROM service_packs WHERE id = $1 AND vendor_id = $2 LIMIT 1`,
                [packId, pVendorId]
              ).catch(() => undefined);
              if (pack && Number(pack.sessions_total) > 0) {
                await query(
                  `INSERT INTO service_pack_credits (pack_id, vendor_id, customer_phone, remaining)
                   VALUES ($1, $2, $3, $4)
                   ON CONFLICT (pack_id, customer_phone) DO UPDATE SET remaining = service_pack_credits.remaining + EXCLUDED.remaining`,
                  [packId, pVendorId, phone, Math.max(1, Number(pack.sessions_total) || 1)]
                ).catch(() => undefined);
                // Registro de caja del cobro online: la plata cae en la cuenta
                // MP del comercio, así que entra a los totales (Caja, cierre Z,
                // consolidado) como ingreso manual de tipo pack. Antes no
                // quedaba registro en ningún lado. Idempotente por pago de MP.
                await registerOnlineIncome(
                  pVendorId,
                  "pack",
                  Math.round(Number(payment.transaction_amount) || 0),
                  packId,
                  String(payment.id ?? ""),
                  `Pack ${pack.name}`
                );
                const vrow = await queryOne<{ user_id: string }>(
                  `SELECT user_id FROM vendors WHERE id = $1 LIMIT 1`,
                  [pVendorId]
                ).catch(() => undefined);
                if (vrow?.user_id) {
                  const title = "¡Pack vendido online!";
                  const body = `${String(metadata.customer_name || phone).slice(0, 60)} compró el pack ${pack.name} (${pack.sessions_total} sesiones). Ya acreditadas a ${phone}.`;
                  await query(
                    `INSERT INTO notifications (user_id, title, body, type, link)
                     VALUES ($1, $2, $3, 'payment', '/vendor/dashboard')`,
                    [vrow.user_id, title, body]
                  ).catch(() => undefined);
                  try {
                    const { sendPushToUser } = await import("@/lib/push");
                    await sendPushToUser(vrow.user_id, { title, body, link: "/vendor/dashboard" });
                  } catch { /* best-effort */ }
                }
                console.log(`[mp-webhook] pack ok vendor=${pVendorId} pack=${packId}`);
              }
            } catch (e) {
              logApiError("mp-webhook/pack", e);
            }
          }
          return NextResponse.json({ ok: true });
        }

        // Rama compra de GIFTCARD online: portal659_giftcard_{vendorId}_{monto}_{ts}.
        // Emite el código con saldo y se lo avisa al comercio (lo reenvía por WA).
        if (externalRef?.startsWith("portal659_giftcard_")) {
          const metadata = payment.metadata || {};
          const gVendorId = String(metadata.vendor_id || externalRef.split("_")[2] || "");
          const gAmount = Math.round(Number(metadata.giftcard_amount || externalRef.split("_")[3] || 0));
          const gPhone = String(metadata.customer_phone || "");
          const gName = String(metadata.customer_name || "").slice(0, 120);
          if (gVendorId && gAmount > 0 && gPhone) {
            try {
              const { randomBytes } = await import("crypto");
              const { giftCodePrefix } = await import("@/lib/giftcards");
              // Idempotencia: un payment.id emite una sola giftcard aunque
              // MP re-notifique (mismo patrón que la rama de fiado).
              const mpId = String(payment.id ?? "");
              if (mpId) {
                const dup = await queryOne<{ id: string }>(
                  `SELECT id FROM giftcards WHERE mp_payment_id = $1 LIMIT 1`,
                  [`mp:${mpId}`]
                ).catch(() => null);
                if (dup) return NextResponse.json({ ok: true, dedup: true });
              }
              const vvert = await queryOne<{ vertical: string | null }>(
                `SELECT vertical FROM vendors WHERE id = $1 LIMIT 1`,
                [gVendorId]
              ).catch(() => null);
              const prefix = giftCodePrefix(vvert?.vertical);
              // Tolerante a migración sin aplicar (sin mp_payment_id no hay
              // idempotencia, pero la emisión no se rompe).
              let hasMpCol = true;
              try {
                const chk = await queryOne<{ exists: boolean }>(
                  `SELECT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name = 'giftcards' AND column_name = 'mp_payment_id') AS exists`
                );
                hasMpCol = chk?.exists === true;
              } catch {
                hasMpCol = false;
              }
              let card: { code: string } | undefined;
              for (let i = 0; i < 5 && !card; i++) {
                try {
                  const code = `${prefix}-${randomBytes(3).toString("hex").toUpperCase()}`;
                  card = hasMpCol
                    ? (await queryOne<{ code: string }>(
                        `INSERT INTO giftcards (vendor_id, code, amount, balance, customer_name, customer_phone, mp_payment_id)
                         VALUES ($1, $2, $3, $3, $4, $5, $6) RETURNING code`,
                        [gVendorId, code, gAmount, gName || null, gPhone, mpId ? `mp:${mpId}` : null]
                      )) || undefined
                    : (await queryOne<{ code: string }>(
                        `INSERT INTO giftcards (vendor_id, code, amount, balance, customer_name, customer_phone)
                         VALUES ($1, $2, $3, $3, $4, $5) RETURNING code`,
                        [gVendorId, code, gAmount, gName || null, gPhone]
                      )) || undefined;
                } catch (e) {
                  if (!/duplicate|unique/i.test((e as Error)?.message || "")) throw e;
                }
              }
              if (card) {
                // Registro de caja del cobro online: la plata cae en la cuenta
                // MP del comercio, así que entra a los totales (Caja, cierre Z,
                // consolidado) como ingreso manual de tipo giftcard. Antes no
                // quedaba registro en ningún lado. Idempotente por pago de MP.
                await registerOnlineIncome(
                  gVendorId,
                  "giftcard",
                  gAmount,
                  (card as { id?: string }).id ?? null,
                  String(payment.id ?? ""),
                  `Giftcard ${card.code}`
                );
                const vrow = await queryOne<{ user_id: string }>(
                  `SELECT user_id FROM vendors WHERE id = $1 LIMIT 1`,
                  [gVendorId]
                ).catch(() => undefined);
                if (vrow?.user_id) {
                  const title = "¡Giftcard vendida online!";
                  const body = `${gName || gPhone} compró una giftcard de $${gAmount.toLocaleString("es-AR")}. Código ${card.code} — pasáselo por WhatsApp al ${gPhone}.`;
                  await query(
                    `INSERT INTO notifications (user_id, title, body, type, link)
                     VALUES ($1, $2, $3, 'payment', '/vendor/dashboard')`,
                    [vrow.user_id, title, body]
                  ).catch(() => undefined);
                  try {
                    const { sendPushToUser } = await import("@/lib/push");
                    await sendPushToUser(vrow.user_id, { title, body, link: "/vendor/dashboard" });
                  } catch { /* best-effort */ }
                }
                console.log(`[mp-webhook] giftcard ok vendor=${gVendorId} amount=${gAmount}`);
              }
            } catch (e) {
              logApiError("mp-webhook/giftcard", e);
            }
          }
          return NextResponse.json({ ok: true });
        }

        // Rama cobro de fiado: portal659_fiado_{vendorId}_{digits}_{ts}.
        // Registra el pago en cuenta corriente e imputa a fiados pendientes
        // (NO crea pedido). Idempotente por payment id de MP.
        if (externalRef?.startsWith("portal659_fiado_")) {
          const parts = externalRef.split("_");
          const fVendorId = parts[2] || "";
          const metadata = payment.metadata || {};
          const debtPhone = toE164(typeof metadata.debt_phone === "string" ? metadata.debt_phone : "");
          const paidAmount = Math.round(Number(payment.transaction_amount) * 100) / 100;
          if (fVendorId && debtPhone && paidAmount > 0) {
            const mpNote = `mp:${String(payment.id ?? "")}`;
            try {
              const { imputeFiadoPayment: imputeFn } = await import("@/lib/fiados");
              const dup = await queryOne<{ id: string }>(
                `SELECT id FROM account_moves WHERE vendor_id = $1 AND customer_phone = $2 AND kind = 'payment' AND note = $3 LIMIT 1`,
                [fVendorId, debtPhone, mpNote]
              ).catch(() => null);
              if (!dup) {
                const now = new Date().toISOString();
                const covered = await withTransaction(async (tx) => {
                  await tx.queryVoid(
                    `INSERT INTO account_moves (vendor_id, customer_phone, kind, amount, note)
                     VALUES ($1, $2, 'payment', $3, $4)`,
                    [fVendorId, debtPhone, paidAmount, mpNote]
                  );
                  const { coveredIds } = await imputeFn(tx, fVendorId, debtPhone, paidAmount, now);
                  return coveredIds;
                }).catch(() => [] as string[]);
                const vrow = await queryOne<{ user_id: string; store_name: string }>(
                  `SELECT user_id, store_name FROM vendors WHERE id = $1 LIMIT 1`,
                  [fVendorId]
                );
                if (vrow?.user_id) {
                  const title = "¡Cobro de fiado por MP! 📓";
                  const body = `Se acreditaron $${paidAmount.toLocaleString("es-AR")} de ${debtPhone}${covered.length > 0 ? ` (${covered.length} pedido(s) saldado(s))` : ""}.`;
                  await query(
                    `INSERT INTO notifications (user_id, title, body, type, link)
                     VALUES ($1, $2, $3, 'payment', '/vendor/dashboard')`,
                    [vrow.user_id, title, body]
                  );
                  try {
                    const { sendPushToUser } = await import("@/lib/push");
                    await sendPushToUser(vrow.user_id, { title, body, link: "/vendor/dashboard" });
                  } catch { /* best-effort */ }
                }
                console.log(`[mp-webhook] fiado ok vendor=${fVendorId} amount=${paidAmount} covered=${covered.length}`);
              }
            } catch (e) {
              logApiError("mp-webhook/fiado", e);
            }
          }
          return NextResponse.json({ ok: true });
        }

        // Rama seña de apartado (moda): portal659_apartado_{orderId}_{ts}.        // Marca la seña como cobrada; el saldo se cobra aparte y el pedido
        // sigue en 'new' hasta que el comercio lo acepta por el flujo normal.
        if (externalRef?.startsWith("portal659_apartado_")) {
          const orderId = externalRef.split("_")[2];
          if (orderId) {
            const order = await queryOne<{
              id: string;
              vendor_id: string;
              customer_name: string;
              total: number | null;
              is_apartado: boolean | null;
              deposit_amount: number | null;
              deposit_status: string | null;
              remainder_paid_at: string | null;
            }>(
              `SELECT id, vendor_id, customer_name, total, is_apartado, deposit_amount, deposit_status, remainder_paid_at
               FROM orders WHERE id = $1 LIMIT 1`,
              [orderId]
            ).catch(() => undefined);
            if (order && order.is_apartado && order.deposit_status !== "paid" && !order.remainder_paid_at) {
              const paidAmount = Number(payment.transaction_amount) || 0;
              const expected = Number(order.deposit_amount) || 0;
              const mismatch = expected > 0 && Math.abs(paidAmount - expected) > 1;
              await query(
                `UPDATE orders SET deposit_status = 'paid', deposit_paid_at = now(), mp_payment_id = $1 WHERE id = $2`,
                [String(payment.id || ""), orderId]
              ).catch(() => {});
              const vrow = await queryOne<{ user_id: string; store_name: string }>(
                `SELECT user_id, store_name FROM vendors WHERE id = $1 LIMIT 1`,
                [order.vendor_id]
              );
              if (vrow?.user_id) {
                const title = "¡Seña de apartado pagada! 🏷️";
                const body = `${order.customer_name} pagó $${paidAmount.toLocaleString("es-AR")} de seña${mismatch ? ` (difiere de $${expected.toLocaleString("es-AR")}, revisar)` : ""}. Falta cobrar el saldo.`;
                await query(
                  `INSERT INTO notifications (user_id, title, body, type, link)
                   VALUES ($1, $2, $3, 'payment', '/vendor/dashboard')`,
                  [vrow.user_id, title, body]
                );
                try {
                  const { sendPushToUser } = await import("@/lib/push");
                  await sendPushToUser(vrow.user_id, { title, body, link: "/vendor/dashboard" });
                } catch { /* best-effort */ }
              }
              console.log(`[mp-webhook] apartado ok order=${orderId} amount=${paidAmount} mismatch=${mismatch}`);
            }
          }
          return NextResponse.json({ ok: true });
        }

        // Rama cobro de pedido post-peso (pesables, modo "confirmar"):
        // portal659_order_{orderId}_{ts}. El pedido YA existe (nació pendiente
        // de peso): acá solo se marca pagado y se avisa a comercio y cliente.
        // Idempotente: si ya está pagado, no toca nada.
        if (externalRef?.startsWith("portal659_order_")) {
          const orderId = externalRef.split("_")[2];
          if (orderId) {
            const wOrder = await queryOne<{
              id: string;
              vendor_id: string;
              customer_name: string;
              customer_phone: string | null;
              total: number | null;
              pickup_number: number | null;
              status: string;
              payment_status: string;
              track_token: string | null;
            }>(
              `SELECT id, vendor_id, customer_name, customer_phone, total, pickup_number, status, payment_status, track_token
               FROM orders WHERE id = $1 LIMIT 1`,
              [orderId]
            ).catch(() => undefined);
            if (wOrder && wOrder.payment_status !== "paid" && wOrder.status !== "cancelled") {
              await query(
                `UPDATE orders SET payment_status = 'paid', mp_payment_id = $1, paid_at = now() WHERE id = $2 AND payment_status <> 'paid'`,
                [String(payment.id || ""), orderId]
              ).catch((e) => logApiError("mp-webhook/order-paid", e));

              await autoFiscalForPaidOrder({
                vendorId: wOrder.vendor_id,
                orderId: wOrder.id,
                total: wOrder.total,
                receptorNombre: wOrder.customer_name,
              });

              // Tarjetas emitidas por esta venta (idempotente por unidad).
              try {
                const { issueGiftcardsForOrder } = await import("@/lib/giftcards");
                const { withTransaction: wTx, queryOne: q1o } = await import("@/lib/db");
                const itemsRow = await q1o<{ items: any[] | null }>(
                  `SELECT items FROM orders WHERE id = $1 LIMIT 1`,
                  [orderId]
                );
                if (itemsRow?.items) {
                  await wTx(async (tx) => {
                    await issueGiftcardsForOrder(tx, {
                      vendorId: wOrder.vendor_id,
                      orderId,
                      items: itemsRow.items as any[],
                      customerName: wOrder.customer_name,
                      customerPhone: wOrder.customer_phone,
                      isPreview: false,
                      note: `Venta online MP${wOrder.pickup_number != null ? ` #${wOrder.pickup_number}` : ""}`,
                    });
                  });
                }
              } catch (e) {
                logApiError("mp-webhook/order-giftcards", e);
              }

              // Aviso al comercio.
              const vrow = await queryOne<{ user_id: string; store_name: string }>(
                `SELECT user_id, store_name FROM vendors WHERE id = $1 LIMIT 1`,
                [wOrder.vendor_id]
              );
              if (vrow?.user_id) {
                const title = "¡Pago acreditado! 💰";
                const body = `El cliente pagó el pedido${wOrder.pickup_number != null ? ` Nro. ${wOrder.pickup_number}` : ""} de $${Number(wOrder.total || 0).toLocaleString("es-AR")} por Mercado Pago.`;
                await query(
                  `INSERT INTO notifications (user_id, title, body, type, link)
                   VALUES ($1, $2, $3, 'payment', '/vendor/dashboard')`,
                  [vrow.user_id, title, body]
                ).catch(() => {});
                try {
                  await sendPushToUser(vrow.user_id, { title, body, link: "/vendor/dashboard" });
                } catch { /* best-effort */ }
              }

              // Aviso al cliente (el pago online recién confirmó el total real).
              if (wOrder.customer_phone && !wOrder.customer_phone.startsWith("lid:")) {
                try {
                  const { phoneVariantsAR } = await import("@/lib/phone");
                  const cProfile = await queryOne<{ id: string }>(
                    `SELECT id FROM profiles
                     WHERE regexp_replace(phone, '[^0-9]', '', 'g') = ANY($1)
                        OR regexp_replace(whatsapp, '[^0-9]', '', 'g') = ANY($1)
                     LIMIT 1`,
                    [phoneVariantsAR(wOrder.customer_phone)]
                  );
                  if (cProfile) {
                    const cTitle = "✅ ¡Pago aprobado!";
                    const cBody = `Tu pago de $${Number(wOrder.total || 0).toLocaleString("es-AR")} en ${vrow?.store_name || "el comercio"} fue aprobado. Ya preparan tu pedido.`;
                    await query(
                      `INSERT INTO notifications (user_id, title, body, type, link)
                       VALUES ($1, $2, $3, 'order', $4)`,
                      [cProfile.id, cTitle, cBody, wOrder.track_token ? `/seguimiento/${wOrder.track_token}` : "/mis-pedidos"]
                    ).catch(() => {});
                    try {
                      await sendPushToUser(cProfile.id, {
                        title: cTitle,
                        body: cBody,
                        link: wOrder.track_token ? `/seguimiento/${wOrder.track_token}` : "/mis-pedidos",
                      });
                    } catch { /* best-effort */ }
                  }
                } catch { /* best-effort */ }
              }
              console.log(`[mp-webhook] order-paid ok order=${orderId} amount=${Number(payment.transaction_amount) || 0}`);
            }
          }
          return NextResponse.json({ ok: true });
        }

        const parts = externalRef.split("_");
        const vendorId = parts[1];

        const metadata = payment.metadata || {};
        const isPickup = metadata.delivery_method === "pickup";
        const customerPhone = metadata.customer_phone || payment.payer?.phone?.number || "";
        const customerAddress = metadata.customer_address || null;
        // Nombre del cliente: el que escribió en el checkout (metadata) gana —
        // payment.payer suele venir vacío y caía en "Cliente MP" genérico.
        const customerName =
          typeof metadata.customer_name === "string" && metadata.customer_name.trim()
            ? metadata.customer_name.trim()
            : payment.payer?.first_name || "Cliente MP";

        // Número correlativo (solo si es retiro en local): misma regla central
        // que el resto de los canales (diaria en gastronomía, continua en
        // retail), con lock anti-carrera y medianoche argentina.
        let pickupNumber: number | null = null;
        if (isPickup) {
          const { nextOrderNumber } = await import("@/lib/order-number");
          pickupNumber = await withTransaction((tx) => nextOrderNumber(tx, vendorId));
        }

        const items = payment.additional_info?.items || [];
        const customerE164 = toE164(customerPhone);
        const trackToken = crypto.randomBytes(20).toString("hex");
        // Snapshot de combos por unidad: viaja en metadata.stock_items (mismo
        // orden que additional_info.items). Se cuelga al ítem para que el
        // pedido persista el armado (desglose y stock por variante).
        let mpComboByIndex: (({ product_id: string; name?: string; qty: number; variant_id?: string; color?: string; talle?: string }[] | null)[]) | null = null;
        let mpPackageByIndex: (boolean[] | null) = null;
        try {
          const rawStock = (metadata as Record<string, unknown>).stock_items;
          const parsed = typeof rawStock === "string" ? JSON.parse(rawStock) : null;
          if (Array.isArray(parsed) && parsed.length === items.length) {
            const combos = parsed.map((s: any) =>
              Array.isArray(s?.combo_members) ? (s.combo_members as any[]).filter(Boolean) : null
            );
            if (combos.some(Boolean)) mpComboByIndex = combos;
            const packs = parsed.map((s: any) => s?.package === true);
            if (packs.some(Boolean)) mpPackageByIndex = packs;
          }
        } catch {
          mpComboByIndex = null;
          mpPackageByIndex = null;
        }
        const orderItems = items.map((i: any, idx: number) => ({
          name: i.title,
          price: Number(i.unit_price),
          qty: Number(i.quantity),
          ...(mpComboByIndex?.[idx] ? { combo_members: mpComboByIndex[idx] } : {}),
          ...(mpPackageByIndex?.[idx] ? { package: true } : {}),
        }));
        // Fase D (margen real): snapshot del costo por ítem desde cost_last de
        // la DB (los precios ya vienen del checkout, el costo no viaja por MP).
        // Best-effort y tolerante: sin migrate-inventory.sql los ítems quedan
        // sin costo y el margen del período sale "parcial".
        try {
          const stockRaw = (metadata as Record<string, unknown>).stock_items;
          const stockParsed = typeof stockRaw === "string" ? JSON.parse(stockRaw) : null;
          if (Array.isArray(stockParsed) && stockParsed.length === items.length) {
            const costCols = await queryMany<{ table_name: string; column_name: string }>(
              `SELECT table_name, column_name FROM information_schema.columns
                WHERE table_schema = 'public'
                  AND ((table_name = 'products' AND column_name IN ('cost_last', 'packaging_cost'))
                    OR (table_name = 'product_variants' AND column_name = 'cost_last'))`
            );
            const hasCost = new Set(costCols.map((c) => `${c.table_name}.${c.column_name}`));
            const hasPackagingCost = hasCost.has("products.packaging_cost");
            if (hasCost.has("products.cost_last")) {
              const pIds = [...new Set(stockParsed.map((s: any) => (typeof s?.product_id === "string" ? s.product_id : null)).filter(Boolean))] as string[];
              const vIds = hasCost.has("product_variants.cost_last")
                ? ([...new Set(stockParsed.map((s: any) => (typeof s?.variant_id === "string" ? s.variant_id : null)).filter(Boolean))] as string[])
                : [];
              const pRows = pIds.length
                ? await queryMany<{ id: string; cost_last: number | null; packaging_cost?: number | null }>(
                    `SELECT id, cost_last${hasPackagingCost ? ", packaging_cost" : ""}
                       FROM products WHERE id = ANY($1) AND vendor_id = $2`,
                    [pIds, vendorId]
                  )
                : [];
              const vRows = vIds.length
                ? await queryMany<{ id: string; cost_last: number | null; packaging_cost?: number | null }>(
                    `SELECT v.id, v.cost_last${hasPackagingCost ? ", p.packaging_cost AS packaging_cost" : ""}
                       FROM product_variants v JOIN products p ON p.id = v.product_id
                      WHERE v.id = ANY($1) AND p.vendor_id = $2`,
                    [vIds, vendorId]
                  )
                : [];
              const costById = new Map<string, number>();
              for (const r of pRows) {
                const c = Number(r.cost_last);
                const pk = hasPackagingCost ? Number(r.packaging_cost) || 0 : 0;
                if (Number.isFinite(c) && c >= 0) costById.set(String(r.id), Math.round((c + pk) * 10000) / 10000);
              }
              for (const r of vRows) {
                const c = Number(r.cost_last);
                const pk = hasPackagingCost ? Number(r.packaging_cost) || 0 : 0;
                if (Number.isFinite(c) && c >= 0) costById.set(`v:${String(r.id)}`, Math.round((c + pk) * 10000) / 10000);
              }
              stockParsed.forEach((s: any, idx: number) => {
                if (!orderItems[idx]) return;
                const c =
                  (s?.variant_id ? costById.get(`v:${String(s.variant_id)}`) : undefined) ??
                  (s?.product_id ? costById.get(String(s.product_id)) : undefined);
                if (c != null) (orderItems[idx] as any).cost = c;
              });
            }
          }
        } catch {
          /* margen parcial para esta vía: no bloquea el pedido */
        }
        // IVA discriminable (migrate-product-iva.sql): snapshot de la
        // alícuota por producto desde la DB (mismo criterio que el costo de
        // arriba; nunca desde el cliente). Las variantes heredan la del
        // producto. Best-effort: sin la columna el pedido sale sin bloque
        // de IVA en el ticket, como antes.
        try {
          const ivaCol = await queryOne<{ exists: boolean }>(
            `SELECT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'products' AND column_name = 'iva_rate') AS exists`
          );
          if (ivaCol?.exists === true) {
            const stockRawIva = (metadata as Record<string, unknown>).stock_items;
            const stockParsedIva = typeof stockRawIva === "string" ? JSON.parse(stockRawIva) : null;
            if (Array.isArray(stockParsedIva) && stockParsedIva.length === items.length) {
              const pIdsIva = [...new Set(stockParsedIva.map((s: any) => (typeof s?.product_id === "string" ? s.product_id : null)).filter(Boolean))] as string[];
              if (pIdsIva.length > 0) {
                const rowsIva = await queryMany<{ id: string; iva_rate: number | null }>(
                  `SELECT id, iva_rate FROM products WHERE id = ANY($1) AND vendor_id = $2`,
                  [pIdsIva, vendorId]
                );
                const ivaByProduct = new Map(rowsIva.map((r) => [String(r.id), normalizeIvaRate(r.iva_rate)]));
                stockParsedIva.forEach((s: any, idx: number) => {
                  if (!orderItems[idx] || typeof s?.product_id !== "string") return;
                  const rate = ivaByProduct.get(String(s.product_id));
                  if (rate != null) (orderItems[idx] as any).iva_rate = rate;
                });
              }
            }
          }
        } catch {
          /* sin migración: el pedido sale sin snapshot de IVA */
        }
        // Zona de envío (metadata del checkout): se valida contra el comercio.
        // Zona inexistente/inactiva → fuera de zona (entra a convenir).
        // Zona extendida del catálogo (Portal 659 Envíos) → shipping_zone_id.
        let mpZoneId: string | null = null;
        let mpZoneName: string | null = null;
        let mpOutOfArea = false;
        let mpShipId: string | null = null;
        let mpShipName: string | null = null;
        if (!isPickup) {
          try {
            const { fetchVendorDelivery } = await import("@/lib/delivery-server");
            const dcfg = await fetchVendorDelivery(vendorId);
            const rawZone = typeof metadata.delivery_zone_id === "string" ? metadata.delivery_zone_id : "";
            const rawShip = typeof metadata.shipping_zone_id === "string" ? metadata.shipping_zone_id : "";
            const resolveShipZone = async (): Promise<boolean> => {
              // true = zona extendida válida asignada.
              if (!rawShip) return false;
              try {
                const { fetchVendorShipZones } = await import("@/lib/shipping-server");
                const ext = await fetchVendorShipZones(vendorId);
                const ez = ext.find((zz) => zz.id === rawShip);
                if (ez) {
                  mpShipId = ez.id;
                  mpShipName = ez.name;
                  return true;
                }
              } catch {
                /* sin migración: ignora */
              }
              return false;
            };
            if (metadata.delivery_out_of_area === "1" || metadata.delivery_out_of_area === 1) {
              mpOutOfArea = true;
            } else if (dcfg.mode === "zones" && rawZone) {
              const z = dcfg.zones.find((zz) => zz.id === rawZone);
              if (z) {
                mpZoneId = z.id;
                mpZoneName = z.name;
              } else if (!(await resolveShipZone())) {
                mpOutOfArea = true;
              }
            } else if (!(await resolveShipZone())) {
              // Sin zona regular válida ni extendida válida: se guarda sin
              // zona (o fuera de zona si el flujo web así lo pedía).
            }
          } catch {
            /* sin config: se guarda sin zona */
          }
        }
        // Fee pagado = total MP − suma de ítems (en MP no hay cash ni cuotas
        // raras: el espejo del checkout ya sumó el envío al total).
        const mpItemsSum = orderItems.reduce((s: number, i: any) => s + (Number(i.price) || 0) * (Number(i.qty) || 0), 0);
        const mpFee = !isPickup ? Math.max(0, Math.round(((Number(payment.transaction_amount) || 0) - mpItemsSum) * 100) / 100) : 0;
        // Turno de entrega retail (metadata del checkout): se valida contra
        // los próximos slots; si viene vacío/trucho se auto-asigna el próximo.
        // Zona extendida (Portal 659 Envíos): el horario lo maneja la
        // logística (eta del carrier) — no se promete el turno del local.
        let mpWindow: string | null = null;
        let mpExtZone = false;
        try {
          const { fetchVendorShipZones } = await import("@/lib/shipping-server");
          const ezones = await fetchVendorShipZones(vendorId);
          const rawShip = typeof metadata.shipping_zone_id === "string" ? metadata.shipping_zone_id : "";
          mpExtZone = !isPickup && rawShip !== "" && ezones.some((z) => String(z.id) === rawShip);
        } catch {
          mpExtZone = false;
        }
        if (!isPickup && !mpExtZone) {
          try {
            const { nextDeliverySlots, isValidDeliveryWindow } = await import(
              "@/lib/delivery-schedule"
            );
            const { fetchVendorDelivery } = await import("@/lib/delivery-server");
            const wcfg = await fetchVendorDelivery(vendorId);
            const wrow = await queryOne<{ vertical: string }>(
              `SELECT vertical FROM vendors WHERE id = $1 LIMIT 1`,
              [vendorId]
            );
            const wvertical = String(wrow?.vertical || "");
            if (wvertical === "moda" || wvertical === "comercio") {
              const wslots = nextDeliverySlots(
                {
                  hours: wcfg.hours,
                  delivery_hours: wcfg.deliveryHours,
                  open_override: wcfg.openOverride,
                  delivery_override: wcfg.deliveryOverride,
                  delivery_paused_until: wcfg.deliveryPausedUntil,
                  delivery_pause_reason: wcfg.deliveryPauseReason,
                  delivery_extra_days: wcfg.deliveryExtraDays,
                },
                { timeZone: "America/Argentina/Buenos_Aires", count: 3 }
              );
              if (wslots.length > 0) {
                const raw = typeof metadata.delivery_window === "string" ? metadata.delivery_window : "";
                mpWindow = raw && isValidDeliveryWindow(raw, wslots) ? raw : wslots[0].id;
              }
            }
          } catch {
            mpWindow = null;
          }
        }
        // Columna del turno (tolerante a migración sin aplicar).
        let mpWindowCol = false;
        try {
          const wc = await queryOne<{ exists: boolean }>(
            `SELECT EXISTS (
               SELECT 1 FROM information_schema.columns
               WHERE table_name = 'orders' AND column_name = 'delivery_window'
             ) AS exists`
          );
          mpWindowCol = wc?.exists === true;
        } catch {
          mpWindowCol = false;
        }
        // Columnas de zona (tolerante a migración sin aplicar).
        let mpZoneCols = false;
        try {
          const zc = await queryOne<{ exists: boolean }>(
            `SELECT EXISTS (
               SELECT 1 FROM information_schema.columns
               WHERE table_name = 'orders' AND column_name = 'delivery_zone_id'
             ) AS exists`
          );
          mpZoneCols = zc?.exists === true;
        } catch {
          mpZoneCols = false;
        }
        // Columnas de zona extendida (tolerante a migración sin aplicar).
        let mpShipCols = false;
        try {
          const sc = await queryOne<{ exists: boolean }>(
            `SELECT EXISTS (
               SELECT 1 FROM information_schema.columns
               WHERE table_name = 'orders' AND column_name = 'shipping_zone_id'
             ) AS exists`
          );
          mpShipCols = sc?.exists === true;
        } catch {
          mpShipCols = false;
        }
        let order: any = null;
        let mpIssued: { id: string; code: string; amount: number }[] = [];
        await withTransaction(async (tx) => {
          const cols = `vendor_id, customer_name, customer_phone, customer_address, method, items, total, status, pickup_number, payment_method, payment_status, track_token, mp_payment_id${mpZoneCols ? ", delivery_zone_id, delivery_zone_name, delivery_out_of_area, delivery_fee" : ""}${mpShipCols ? ", shipping_zone_id, shipping_zone_name" : ""}${mpWindowCol ? ", delivery_window" : ""}`;
          const vals: unknown[] = [
            vendorId,
            customerName,
            customerPhone,
            customerAddress,
            isPickup ? "pickup" : "delivery",
            JSON.stringify(orderItems),
            payment.transaction_amount,
            "new",
            pickupNumber,
            "mercadopago",
            "paid",
            trackToken,
            String(payment.id ?? ""),
            ...(mpZoneCols ? [mpZoneId, mpZoneName, mpOutOfArea, mpFee] : []),
            ...(mpShipCols ? [mpShipId, mpShipName] : []),
            ...(mpWindowCol ? [mpWindow] : []),
          ];
          const placeholders = vals.map((_, i) => `$${i + 1}`).join(", ");
          const inserted = await tx.query<{ id: string }>(
            `INSERT INTO orders (${cols})
             VALUES (${placeholders})
             RETURNING id`,
            vals
          );
          order = {
            id: inserted[0]?.id,
            vendor_id: vendorId,
            customer_name: customerName,
            customer_phone: customerPhone,
            customer_address: customerAddress,
            method: isPickup ? "pickup" : "delivery",
            items: orderItems,
            total: payment.transaction_amount,
            status: "new",
            payment_method: "mercadopago",
            payment_status: "paid",
            pickup_number: pickupNumber,
            track_token: trackToken,
            paid_at: new Date().toISOString(),
          };

          // CRM: el pago MP trae el teléfono del cliente → ficha.
          if (customerE164) {
            await upsertCustomerFromOrder(tx, vendorId, {
              phone: customerE164,
              name: customerName !== "Cliente MP" ? customerName : payment.payer?.first_name || null,
              address: customerAddress,
              total: Number(payment.transaction_amount),
            });
          }

          // Reservar stock (viene en metadata de la preferencia). Si no alcanza,
          // el pedido entra igual: el pago ya fue aprobado por MP.
          try {
            const raw = (metadata as Record<string, unknown>).stock_items;
            const stockItems = typeof raw === "string" ? JSON.parse(raw) : [];
             if (Array.isArray(stockItems)) {
               let _changed = false;
               for (let _idx = 0; _idx < stockItems.length; _idx++) {
                 const _s = stockItems[_idx];
                 if (Array.isArray(_s?.combo_members) && _s.combo_members.length > 0) continue;
                 if (typeof _s?.product_id !== "string") continue;
                 const _t = await tx.query<{ ok: boolean }>(
                   `SELECT to_regclass('public.combo_items') IS NOT NULL AS ok`
                 );
                 if (!_t[0]?.ok) continue;
                 const _crows = await tx.query<{ member_product_id: string; qty: number }>(
                   `SELECT member_product_id, qty FROM combo_items WHERE combo_product_id = $1`,
                   [_s.product_id]
                 );
                 if (_crows.length === 0) continue;
                 const _mids = [...new Set(_crows.map((c) => c.member_product_id))];
                 const _mrows = _mids.length
                   ? await tx.query<{ id: string; name: string }>(
                       `SELECT id, name FROM products WHERE id = ANY($1)`,
                       [_mids]
                     )
                   : [];
                 const _mName = new Map(_mrows.map((m) => [m.id, m.name]));
                 const _members = _crows.map((c) => ({
                   product_id: String(c.member_product_id),
                   name: String(_mName.get(c.member_product_id) || "?"),
                   qty: Math.max(1, Math.round(Number(c.qty) || 1)),
                 }));
                 _s.combo_members = _members;
                 if (orderItems[_idx]) (orderItems as any)[_idx].combo_members = _members;
                 _changed = true;
               }
               if (_changed) {
                 await tx.queryVoid(`UPDATE orders SET items = $1 WHERE id = $2`, [
                   JSON.stringify(orderItems),
                   order?.id,
                 ]);
               }
             }
            // Por peso no descuenta stock (igual que app/mostrador),
            // EXCEPTO paquetes envasados (count_pack): 1 paquete por línea.
            const { stockItemsForMovement } = await import("@/lib/stock");
            const stockable = Array.isArray(stockItems)
              ? await stockItemsForMovement(tx, vendorId, stockItems as any[])
              : [];
            const moved = await adjustStockForItems(tx, stockable, "decrement");
            // Kardex: la venta MP también deja rastro (antes era invisible).
            const { logStockMovement } = await import("@/lib/stock-ledger");
            for (const m of moved || []) {
              await logStockMovement(tx, {
                vendorId,
                product_id: (m as any).product_id || null,
                variant_id: (m as any).variant_id || null,
                qty_delta: -Math.abs(Number((m as any).qty) || 0),
                reason: "venta",
                ref_order: order?.id || null,
              });
            }
          } catch (e) {
            // Sin stock: el pedido entra igual (best-effort de diseño — el
            // pago ya fue aprobado por MP). Un error SQL real NO se traga:
            // la tx ya está abortada y el catch-and-continue solo cambia
            // el punto de falla; re-lanzar = rollback limpio = MP reintenta.
            if (!(e instanceof OutOfStockError)) throw e;
          }

          // Emisión automática de giftcards vendidas (F2): el pago ya está
          // aprobado (pedidos MP nunca son preview). Idempotente: los
          // reintentos del webhook no duplican códigos. Sin try/catch: un
          // fallo genuino acá deja la tx abortada, se loguea rompiendo igual
          // en el COMMIT (mejor rollback limpio + reintento de MP).
          try {
            const { issueGiftcardsForOrder } = await import("@/lib/giftcards");
            mpIssued = await issueGiftcardsForOrder(tx, {
              vendorId,
              orderId: String(order?.id || ""),
              items: (orderItems || []) as any[],
              customerName,
              customerPhone,
              isPreview: false,
              note: `Venta online MP${pickupNumber ? ` #${pickupNumber}` : ""}`,
            });
          } catch (e) {
            logApiError("mp-webhook/giftcard-issue", e);
            throw e;
          }
        });

        // Factura C automática (opt-in del comercio). Va antes de la impresión
        // para que el ticket salga con CAE + QR en el mismo trabajo.
        if (order?.id) {
          await autoFiscalForPaidOrder({
            vendorId,
            orderId: order.id,
            total: Number(payment.transaction_amount),
            receptorNombre: customerName,
          });
        }

        const vendor = await queryOne<{ user_id: string; store_name: string }>(
          `SELECT user_id, store_name FROM vendors WHERE id = $1 LIMIT 1`,
          [vendorId]
        );

        if (vendor?.user_id) {
          const title = "¡Pago aprobado! Nuevo pedido";
          const giftTxt = mpIssued.length > 0
            ? ` · 🎁 ${mpIssued.length} tarjeta(s): ${mpIssued.map((g) => g.code).join(", ")}`
            : "";
          const body = `Nuevo pedido pagado de $${Number(payment.transaction_amount).toLocaleString("es-AR")} vía Mercado Pago${pickupNumber ? ` · Pedido #${pickupNumber}` : ""}${giftTxt}`;
          await query(
            `INSERT INTO notifications (user_id, title, body, type, link)
             VALUES ($1, $2, $3, 'payment', '/vendor/dashboard')`,
            [vendor.user_id, title, body]
          );
          await sendPushToUser(vendor.user_id, { title, body, link: "/vendor/dashboard" });

          // Email al comercio (mismo respaldo que los pedidos web).
          try {
            const profile = await queryOne<{ email: string }>(
              `SELECT email FROM profiles WHERE id = $1 LIMIT 1`,
              [vendor.user_id]
            );
            let mpCoordinar = false;
            try {
              const vrow = await queryOne<{ delivery_coordinar: boolean | null }>(
                `SELECT delivery_coordinar FROM vendors WHERE id = $1 LIMIT 1`,
                [vendorId]
              );
              mpCoordinar = vrow?.delivery_coordinar === true;
            } catch {
              mpCoordinar = false;
            }
            if (profile?.email && order) {
              const emailContent = newOrderVendorEmail({
                storeName: vendor.store_name || "Tu comercio",
                orderNumber: pickupNumber,
                customerName: order.customer_name,
                customerPhone: customerPhone,
                paymentLabel: "💳 Mercado Pago (online)",
                items: orderItems,
                total: payment.transaction_amount,
                method: isPickup ? "pickup" : "delivery",
                address: customerAddress,
                deliveryWindow: mpWindow ? formatDeliveryWindow(mpWindow) : null,
                deliveryCoordinar: mpCoordinar,
              });
              await sendEmail({ to: profile.email, ...emailContent });
            }
          } catch (e) {
            logApiError("mp-webhook/email", e);
          }
        }

        // Comanda automática al aprobar el pago: solo con auto_print ON y plan
        // con impresora. Best-effort; un fallo no rompe el webhook ni el pedido.
        try {
          if (order?.id) {
            const printerVendor = await queryOne<PrinterVendor & { auto_print?: boolean; vertical?: string | null }>(
              `SELECT id, store_name, logo_url, address, phone, whatsapp, instagram, facebook,
                      printer_ip, printer_port, paper_size, print_mode, print_token,
                      print_logo, print_address, print_phone, print_social, auto_print,
                      vertical, plan_id, plan_status, plan_expires_at, trial_ends_at
               FROM vendors WHERE id = $1 LIMIT 1`,
              [vendorId]
            );
            if (printerVendor?.auto_print) {
              const planRows = await queryMany<any>(`SELECT * FROM plans`);
              if (resolveVendorPlan(printerVendor as any, planRows || []).can("printer")) {
                // Sin ítems de cocina: retail (comercio/moda/estética) imprime el
                // comprobante de venta; el resto, el stub de retiro.
                const isRetailVendor =
                  printerVendor?.vertical === "moda" || printerVendor?.vertical === "comercio" || printerVendor?.vertical === "estetica" || printerVendor?.vertical === "salud" || printerVendor?.vertical === "taller";
                const printType = orderNeedsKitchen(order) ? "comanda" : isRetailVendor ? "ticket" : "retiro";
                const printed = await dispatchPrint({
                  vendor: printerVendor,
                  order,
                  type: printType,
                  ...(printType === "ticket" && isRetailVendor
                    ? { extra: { docTitle: "COMPROBANTE", retail: true } }
                    : {}),
                });
                if (!printed.ok) logApiError("mp-webhook/print", new Error(printed.error || "print falló"));
              }
            }
          }
        } catch (e) {
          logApiError("mp-webhook/print", e);
        }
      }
    } catch (e) {
      // Mercado Pago reintenta, no fallar (pero se loguea: un fallo acá es plata sin pedido)
      logApiError("mp-webhook", e);
    }
  }

  return NextResponse.json({ ok: true });
}
