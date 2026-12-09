import { NextResponse } from "next/server";
import { queryOne } from "@/lib/db";
import { getVendorByRequest } from "@/lib/vendor-utils";
import { getVendorMpToken } from "@/lib/mp-oauth";
import { sendPushToUser } from "@/lib/push";

export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const url = new URL(request.url);
  const simulate = url.searchParams.get("simulate") === "1";
  const gate = await (async () => {
    try {
      const { vendor, previewSession } = await getVendorByRequest(request);
      return { vendor, previewSession };
    } catch {
      return null;
    }
  })();
  if (!gate?.vendor) {
    console.log(`[mp-qr poll] hit id=${id} sin vendor (403)`);
    return NextResponse.json({ error: "No autorizado" }, { status: 403 });
  }
  const vendorId = (gate.vendor as any).id as string;
  const isPreview = gate.previewSession === true;

  // Tolerante a migración sin aplicar: SELECT base sin columnas opcionales
  // (is_direct/booking_id pueden no existir en prod — migrate-mp-qr-direct.sql
  // sin aplicar rompía AMBOS selects y el polling moría antes de consultar a
  // MP: la pantalla quedaba "esperando" para siempre). Las opcionales van en
  // try separados; sin ellas el QR acredita igual (no marca seña ni completa
  // la directa, como ya degradaba el POST).
  let row: {
    id: string;
    status: string;
    amount: number;
    paid_at: string | null;
    expires_at: string | null;
    order_id: string | null;
    mp_order_id: string | null;
    external_reference?: string | null;
    vendor_id: string;
    is_direct?: boolean | null;
    booking_id?: string | null;
  } | null = null;
  row = (await queryOne<{
    id: string; status: string; amount: number; paid_at: string | null; expires_at: string | null;
    order_id: string | null; mp_order_id: string | null; external_reference: string | null; vendor_id: string;
  }>(
    `SELECT id, status, amount, paid_at, expires_at, order_id, mp_order_id, external_reference, vendor_id
     FROM mp_qr_orders WHERE id = $1 AND vendor_id = $2 LIMIT 1`,
    [id, vendorId]
  )) ?? null;
  if (row) {
    try {
      const extra = await queryOne<{ is_direct: boolean | null }>(
        `SELECT is_direct FROM mp_qr_orders WHERE id = $1`,
        [row.id]
      );
      row.is_direct = extra?.is_direct ?? null;
    } catch { /* columna sin migrar: se trata como no-directa */ }
    try {
      const extra = await queryOne<{ booking_id: string | null }>(
        `SELECT booking_id FROM mp_qr_orders WHERE id = $1`,
        [row.id]
      );
      row.booking_id = extra?.booking_id ?? null;
    } catch { /* columna sin migrar: la seña se marca a mano */ }
  }
  console.log(`[mp-qr poll] hit id=${id} vendor=${vendorId} row=${row?.status ?? "none"} mp_order=${row?.mp_order_id ?? "null"}`);

  if (!row) {
    return NextResponse.json({ error: "No encontrado" }, { status: 404 });
  }

  const markPaid = async (paymentId: string | null) => {
    // Tolerante a una tabla creada sin `updated_at` (migración vieja): sin
    // fallback, el primer UPDATE lanzaba y la acreditación entera se perdía
    // en silencio en cada poll (la pantalla quedaba "esperando" para siempre).
    try {
      await queryOne(
        `UPDATE mp_qr_orders SET status = 'paid', payment_id = $1, paid_at = now(), updated_at = now() WHERE id = $2`,
        [paymentId, id]
      );
    } catch {
      await queryOne(
        `UPDATE mp_qr_orders SET status = 'paid', payment_id = $1, paid_at = now() WHERE id = $2`,
        [paymentId, id]
      );
    }
    // Seña del turno (QR generado desde el alta manual de turno).
    if (row?.booking_id) {
      try {
        await queryOne(
          `UPDATE bookings
              SET deposit_status = 'paid', deposit_paid_at = now(), deposit_method = 'mercadopago',
                  status = CASE WHEN status = 'pending' THEN 'confirmed' ELSE status END
            WHERE id = $1 AND COALESCE(deposit_status, '') <> 'paid'`,
          [row.booking_id]
        );
      } catch {
        /* columnas sin migrar: la seña se marca a mano */
      }
    }
    if (row.order_id) {
      if (row.is_direct) {
        // Venta directa: al cobrar se completa y cierra (no forma pedido con flow).
        try {
          await queryOne(
            `UPDATE orders SET payment_status = 'paid', paid_at = now(), payment_method = 'mercadopago', status = 'completed', closed_at = now() WHERE id = $1`,
            [row.order_id]
          );
        } catch {
          // Tolerante: sin columna closed_at (migración vieja).
          await queryOne(
            `UPDATE orders SET payment_status = 'paid', paid_at = now(), payment_method = 'mercadopago', status = 'completed' WHERE id = $1`,
            [row.order_id]
          ).catch(() => {});
        }
      } else {
        // Retiro/envío: solo marca pagada y sigue el flow normal.
        try {
          await queryOne(
            `UPDATE orders SET payment_status = 'paid', paid_at = now(), payment_method = 'mercadopago' WHERE id = $1`,
            [row.order_id]
          );
        } catch { /* columnas sin migrar */ }
      }
    }
    // El webhook puede no llegar (polling): emitir acá también. El pre-check +
    // UNIQUE de invoices evita duplicar si después llega el webhook.
    if (row.order_id && !isPreview) {
      try {
        const { emitFiscalForOrder } = await import("@/lib/arca/emit-for-order");
        await emitFiscalForOrder({
          vendorId,
          orderId: row.order_id,
          total: row.amount,
          requireAutoEmit: true,
        });
      } catch (e) {
        console.warn("[mp-qr] fiscal automático falló:", (e as any)?.message);
      }
    }
    try {
      const v = await queryOne<{ user_id: string }>(
        `SELECT user_id FROM vendors WHERE id = $1 LIMIT 1`,
        [vendorId]
      );
      if (v?.user_id) {
        await sendPushToUser(v.user_id, {
          title: "Cobro QR acreditado",
          body: `Se acreditó un cobro por QR de $${row.amount}.`,
          link: "/vendor/dashboard",
        });
      }
    } catch { /* push best-effort */ }
    if (row) {
      row.status = "paid";
      row.paid_at = new Date().toISOString();
    }
  };

  // Simulación en preview: marca como pagada.
  if (simulate && isPreview && row.status === "pending") {
    await markPaid(null);
    return NextResponse.json(row);
  }

  // Polling activo ANTES de expirar: si el cliente pagó, acreditamos aunque
  // haya pasado la expiración local (10 min): la orden/preferencia en MP puede
  // seguir vigente. Sin esto, un pago tardío quedaba "vencido" acá.
  if (!isPreview && row.status === "pending") {
    console.log(`[mp-qr poll] check id=${id} mp_order_id=${row.mp_order_id ?? "null"} ext=${row.external_reference ?? "null"}`);
    try {
      const vendor = await queryOne<any>(
        `SELECT * FROM vendors WHERE id = $1 LIMIT 1`,
        [vendorId]
      );
      if (vendor) {
        const token = await getVendorMpToken(vendor);
        if (token && row.mp_order_id) {
          // QR por Orders API (EMVCo): estado de la orden en MP.
          const res = await fetch(`https://api.mercadopago.com/v1/orders/${row.mp_order_id}`, {
            headers: { Authorization: `Bearer ${token}` },
          });
          const order = await res.json().catch(() => null);
          console.log(`[mp-qr poll] order=${row.mp_order_id} status=${order?.status} ext=${order?.external_reference}`);
          const txPayments = (order?.transactions?.payments || []) as Array<{ status?: string }>;
          const paidByTx = txPayments.some((t) => t?.status === "processed" || t?.status === "approved");
          if (order?.status === "processed" || order?.status_detail === "accredited" || paidByTx) {
            await markPaid(row.mp_order_id);
          } else if (order?.status === "canceled" || order?.status === "expired") {
            await queryOne(`UPDATE mp_qr_orders SET status = 'expired', updated_at = now() WHERE id = $1`, [id]).catch(() =>
              queryOne(`UPDATE mp_qr_orders SET status = 'expired' WHERE id = $1`, [id])
            );
            row.status = "expired";
          } else if (row.external_reference) {
            // Refuerzo: la orden puede tardar en reflejar el pago (o venir en
            // otro estado intermedio) mientras el pago ya existe aprobado en
            // MP. Buscamos por external_reference, igual que la vía preferencia.
            const payRes = await fetch(
              `https://api.mercadopago.com/v1/payments/search?external_reference=${encodeURIComponent(row.external_reference)}&sort=date_desc&criteria=desc&limit=5`,
              { headers: { Authorization: `Bearer ${token}` } }
            );
            const payData = await payRes.json().catch(() => null);
            const found = ((payData?.results || []) as Array<{ id?: unknown; status?: string }>).find((p) => p?.status === "approved");
            console.log(`[mp-qr poll] orders-paysearch ext=${row.external_reference} found=${found ? String(found.id) : "none"}`);
            if (found?.id != null) await markPaid(String(found.id));
          }
        } else if (token && row.external_reference) {
          // QR por preferencia (fallback de la Orders API): mp_order_id queda
          // null, así que antes el polling NUNCA consultaba a MP y la
          // acreditación dependía solo del webhook (que puede no llegar:
          // el evento orders/payment no siempre está habilitado). Buscamos
          // el pago aprobado por external_reference.
          const res = await fetch(
            `https://api.mercadopago.com/v1/payments/search?external_reference=${encodeURIComponent(row.external_reference)}&sort=date_desc&criteria=desc&limit=5`,
            { headers: { Authorization: `Bearer ${token}` } }
          );
          const data = await res.json().catch(() => null);
          const found = ((data?.results || []) as Array<{ id?: unknown; status?: string }>).find((p) => p?.status === "approved");
          console.log(`[mp-qr poll] preference ext=${row.external_reference} found=${found ? String(found.id) : "none"}`);
          if (found?.id != null) await markPaid(String(found.id));
        } else if (!token) {
          console.warn("[mp-qr poll] sin token MP válido vendor=", vendorId);
        }
      }
    } catch (e) {
      console.warn("[mp-qr poll] error:", (e as any)?.message);
    }
  }

  // Expirar si pasó el tiempo y sigue pendiente tras chequear MP.
  if (!isPreview && row.status === "pending" && row.expires_at && new Date(row.expires_at) < new Date()) {
    await queryOne(`UPDATE mp_qr_orders SET status = 'expired', updated_at = now() WHERE id = $1`, [id]).catch(() =>
      queryOne(`UPDATE mp_qr_orders SET status = 'expired' WHERE id = $1`, [id])
    );
    row.status = "expired";
    return NextResponse.json(row);
  }

  return NextResponse.json(row);
}
