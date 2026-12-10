import { query, queryOne, queryMany } from "@/lib/db";
import { getVendorByRequest } from "@/lib/vendor-utils";
import { NextResponse } from "next/server";
import { dispatchPrint, dispatchSticker, type CashClosingPrintData, type CashSnapshotData, type FiscalPrintInfo, type PrinterVendor } from "@/lib/thermal-printer";
import { buildStickerForProduct, calibrateSticker } from "@/lib/sticker-server";
import { readLabelPrinterConfig } from "@/lib/label-spec";
import { getSiteUrl } from "@/lib/site-url";
import { computeCashClosing, computeShiftSummary, getOpenShift, lastClosingSince, applyClosingAdjustments, listClosingAdjustments } from "@/lib/cash-closing";
import { resolveRequestedCashBox } from "@/lib/cash-boxes-server";
import { resolveVendorPlan } from "@/lib/plans";
import { fetchOrderPayments } from "@/lib/order-payments";
import { isOrderBooking } from "@/lib/agenda";
import { formatShipmentCode } from "@/lib/shipping";
import type { Order, Plan, Vendor } from "@/types/database";

export async function POST(request: Request) {
  const { vendor: gateVendor, staffRole } = await getVendorByRequest(request);
  if (!gateVendor) {
    return NextResponse.json({ ok: false, error: "No autenticado" }, { status: 401 });
  }
  // Repartidores no imprimen (mismo alcance que antes: dueño/admin/preview).
  if (staffRole === "delivery") {
    return NextResponse.json({ ok: false, error: "No autorizado" }, { status: 403 });
  }

  const body = await request.json();
  const { orderId, test, type, tableName, subLabel, items, total } = body;
  // Info de efectivo para precuenta (viene del panel, es solo informativa).
  const cashPct = Number(body.cashPct) || 0;
  const cashTotal = Number(body.cashTotal) || 0;
  // "¿Con cuánto paga?" (efectivo): el cierre de mesa imprime el vuelto de la
  // CUENTA (no del pedido portador), así que viaja como el total del ticket.
  const cashAmount = Number(body.cashAmount) > 0 ? Math.round(Number(body.cashAmount) * 100) / 100 : null;
  // Pago combinado: el panel lo manda en el cierre fiscal de mesa (el total
  // impreso es el de la cuenta). Para el resto, sale de order_payments.
  const paymentsBody = Array.isArray(body.payments)
    ? (body.payments as { method: string; amount: number; tendered?: number | null }[]).filter(
        (p) => Number(p?.amount) > 0
      )
    : null;

  const vendor = await queryOne<PrinterVendor & Vendor>(
    `SELECT * FROM vendors WHERE id = $1 LIMIT 1`,
    [gateVendor.id]
  );

  if (!vendor) {
    return NextResponse.json({ ok: false, error: "No autorizado" }, { status: 403 });
  }

  const plans = await queryMany<Plan>(`SELECT * FROM plans`);
  const plan = resolveVendorPlan(vendor, plans || []);
  // La oblea de envío extendido es operación del Portal (logística partner): no
  // se gatea por plan — acompañar el envío es obligación del plataforma.
  if (!plan.can("printer") && type !== "shipment_label") {
    return NextResponse.json(
      { ok: false, error: "Impresión exclusiva del plan Gestión integral", code: "plan_limit" },
      { status: 403 }
    );
  }

  if (test) {
    const result = await dispatchPrint({ vendor, type: "test" });
    await recordLastPrint(vendor.id, result);
    return printResponse({
    ...result,
    ipFixed: await applyIpFix(vendor.id, vendor.printer_ip, result),
  });
  }

  // Etiqueta adhesiva (productos por unidad y pesables): impresora de
  // etiquetas USB, distinta de la de tickets. Body:
  //   { type: "sticker", productId, kg?, copies?, template?, packedAt?, shelfLifeDays? }  → imprime
  //   { type: "sticker", calibrate: "tspl" | "zpl" | "escpos" }                            → calibración
  //   { type: "sticker", preview: true, productId, ... }                                    → no llega acá (ruta propia)
  if (type === "sticker") {
    if (!Object.prototype.hasOwnProperty.call(vendor, "label_printer_config")) {
      return NextResponse.json(
        {
          ok: false,
          error: "Falta aplicar supabase/self-host/migrate-label-printer.sql (columna vendors.label_printer_config).",
        },
        { status: 503 }
      );
    }
    const cfg = readLabelPrinterConfig((vendor as any).label_printer_config);
    const cal = body.calibrate;
    if (cal) {
      const calRes = await calibrateSticker(vendor, cal);
      if (!calRes.ok) {
        return NextResponse.json({ ok: false, error: calRes.error }, { status: calRes.status });
      }
      const result = await dispatchSticker({
        vendor,
        png: calRes.png,
        widthMm: calRes.spec.widthMm,
        heightMm: calRes.spec.heightMm,
        copies: 1,
        language: calRes.language,
        usbName: cfg.usbName,
        gapMm: cfg.gapMm,
        invert: cfg.invert,
      });
      await recordLastPrint(vendor.id, result);
      return NextResponse.json({
        ok: result.ok,
        mode: result.mode,
        offline: result.offline,
        error: result.error,
        usbUsed: result.usbUsed ?? null,
        calibrated: calRes.language,
      });
    }
    const built = await buildStickerForProduct(vendor, {
      productId: typeof body.productId === "string" ? body.productId : null,
      kg: body.kg != null ? Number(body.kg) : null,
      copies: Math.min(50, Math.max(1, Math.floor(Number(body.copies) || 1))),
      template: body.template === "gondola" ? "gondola" : body.template === "envasado" ? "envasado" : null,
      packedAt: body.packedAt ?? null,
      shelfLifeDays: body.shelfLifeDays != null ? Number(body.shelfLifeDays) : null,
    });
    if (!built.ok) {
      return NextResponse.json({ ok: false, error: built.error }, { status: built.status });
    }
    const language =
      cfg.language === "auto" ? "tspl" : cfg.language === "zpl" || cfg.language === "escpos" ? cfg.language : "tspl";
    const result = await dispatchSticker({
      vendor,
      png: built.png,
      widthMm: built.spec.widthMm,
      heightMm: built.spec.heightMm,
      copies: Math.min(50, Math.max(1, Math.floor(Number(body.copies) || 1))),
      language,
      usbName: cfg.usbName,
      gapMm: cfg.gapMm,
      invert: cfg.invert,
    });
    await recordLastPrint(vendor.id, result);
    return NextResponse.json({
      ok: result.ok,
      mode: result.mode,
      offline: result.offline,
      error: result.error,
      usbUsed: result.usbUsed ?? null,
      language,
      template: built.content.template,
      unit: built.product.unit,
      total: built.content.total,
      kg: built.content.kg,
      packedAt: built.packedAt,
      expiresAt: built.expiresAt,
      code: built.content.code,
      barcode: built.spec.barcode,
      warnings: built.spec.warnings,
    });
  }

  // Cierre de caja (Z): imprime el cierre guardado tal cual quedó en la DB.
  if (type === "cash_close") {
    const closingId = body.closingId;
    if (!closingId) {
      return NextResponse.json({ ok: false, error: "closingId requerido" }, { status: 400 });
    }
    const closing = await queryOne<CashClosingPrintData>(
      `SELECT c.closed_at, c.since, c.orders_count, c.gross_total, c.discounts_total, c.net_total,
              c.by_method, c.cash_declared, c.cash_difference, c.notes,
              s.opened_at, c.opening_amount, p.full_name AS opened_by_name,
              cb.full_name AS closed_by_name,
              COALESCE(hp.full_name, s.handed_to_name) AS handed_to,
              c.movements, c.expected_cash,
              CASE WHEN EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name = 'cash_closings' AND column_name = 'cash_box_name') THEN c.cash_box_name ELSE NULL END AS cash_box_name
       FROM cash_closings c
       LEFT JOIN cash_shifts s ON s.id = c.shift_id
       LEFT JOIN profiles p ON p.id = s.opened_by
       LEFT JOIN profiles cb ON cb.id = c.created_by
       LEFT JOIN profiles hp ON hp.id = s.handed_to_profile
       WHERE c.id = $1 AND c.vendor_id = $2 LIMIT 1`,
      [closingId, vendor.id]
    ).catch(async () => {
      // Migración de turnos sin aplicar: ticket legacy sin datos de apertura.
      return queryOne<CashClosingPrintData>(
        `SELECT closed_at, since, orders_count, gross_total, discounts_total, net_total,
                by_method, cash_declared, cash_difference, notes
         FROM cash_closings WHERE id = $1 AND vendor_id = $2 LIMIT 1`,
        [closingId, vendor.id]
      );
    });
    if (!closing) {
      return NextResponse.json({ ok: false, error: "Cierre no encontrado" }, { status: 404 });
    }
    // Ajustes post-cierre: el Z se imprime con su bloque de ajustes (si los
    // hay) y el neto/diferencia "ajustados". Sin migración aplicada no hay
    // ajustes y el ticket sale igual que siempre.
    const closingAdjustments = await listClosingAdjustments(vendor.id, [String(closingId)]);
    const closingWithAdjustments = applyClosingAdjustments(closing, closingAdjustments);
    const result = await dispatchPrint({ vendor, type: "cash_close", extra: { closing: closingWithAdjustments } });
    await recordLastPrint(vendor.id, result);
    return printResponse({
    ...result,
    ipFixed: await applyIpFix(vendor.id, vendor.printer_ip, result),
  });
  }

  // Vista parcial de caja (X): snapshot en vivo del turno/período, sin cerrar.
  if (type === "cash_snapshot") {
    if (!plan.can("pos")) {
      return NextResponse.json({ ok: false, error: "La caja forma parte del plan Gestión integral", code: "plan_limit" }, { status: 403 });
    }
    const snapBox = await resolveRequestedCashBox(
      vendor.id,
      typeof body?.cashBoxId === "string" ? body.cashBoxId : typeof body?.cash_box_id === "string" ? body.cash_box_id : null
    );
    const since = await lastClosingSince(vendor.id, snapBox.id);
    const summary = await computeCashClosing(vendor.id, since, { cashBoxId: snapBox.id });
    const shift = await getOpenShift(vendor.id, snapBox.id);
    let opening_amount: number | null = null;
    let opened_at: string | null = null;
    let opened_by_name: string | null = null;
    let movements: { ingresos: number; retiros: number } | null = null;
    let expected_cash: number | null = null;
    if (shift) {
      const ss = await computeShiftSummary(vendor.id, shift);
      opening_amount = shift.opening_amount;
      opened_at = shift.opened_at;
      opened_by_name = shift.opened_by_name;
      movements = { ingresos: ss.ingresosTotal, retiros: ss.retirosTotal };
      expected_cash = ss.expectedCash;
    }
    const snapshot: CashSnapshotData = {
      since,
      now: new Date().toISOString(),
      orders_count: summary.ordersCount,
      gross_total: summary.grossTotal,
      discounts_total: summary.discountsTotal,
      net_total: summary.netTotal,
      by_method: summary.byMethod,
      opening_amount,
      opened_at,
      opened_by_name,
      movements,
      expected_cash,
    };
    const result = await dispatchPrint({ vendor, type: "cash_snapshot", extra: { snapshot } });
    await recordLastPrint(vendor.id, result);
    return printResponse({
    ...result,
    ipFixed: await applyIpFix(vendor.id, vendor.printer_ip, result),
  });
  }

  // Órdenes de servicio (taller): comprobante del cliente (80mm) o etiqueta
  // del equipo (58mm). Gate de impresión normal (Gestión) —ver arriba—, igual
  // que el resto de los documentos del comercio.
  if (type === "orden" || type === "orden_tag") {
    const bookingId = body.bookingId;
    if (!bookingId) {
      return NextResponse.json({ ok: false, error: "bookingId requerido" }, { status: 400 });
    }
    const order = await queryOne<{
      id: string;
      kind: string | null;
      work_order_no: number | null;
      customer_name: string | null;
      customer_phone: string | null;
      booking_date: string;
      delivery_date: string | null;
      declared_issue: string | null;
      diagnosis: string | null;
      deposit_amount: number | null;
      deposit_status: string | null;
      service_price: number | null;
      amount_paid: number | null;
      payment_status: string | null;
      payment_method: string | null;
      completed_at: string | null;
      quote_id: string | null;
      equipment_brand: string | null;
      equipment_model: string | null;
      equipment_identifier: string | null;
      equipment_rodado: string | null;
      equipment_color: string | null;
    }>(
      `SELECT b.id, b.kind, b.work_order_no, b.customer_name, b.customer_phone,
              b.booking_date::text AS booking_date, b.delivery_date::text AS delivery_date,
              b.declared_issue, b.diagnosis, b.deposit_amount, b.deposit_status, b.service_price,
              b.amount_paid, b.payment_status, b.payment_method,
              b.completed_at::text AS completed_at, b.quote_id,
              e.brand AS equipment_brand, e.model AS equipment_model, e.identifier AS equipment_identifier,
              e.rodado AS equipment_rodado, e.color AS equipment_color
         FROM bookings b
         LEFT JOIN equipment e ON e.id = b.equipment_id
        WHERE b.id = $1 AND b.vendor_id = $2 LIMIT 1`,
      [bookingId, vendor.id]
    ).catch(() => undefined);
    if (!order) {
      return NextResponse.json({ ok: false, error: "Orden no encontrada" }, { status: 404 });
    }
    if (!isOrderBooking(order as any)) {
      return NextResponse.json({ ok: false, error: "Esa reserva no es una orden de servicio" }, { status: 400 });
    }
    const eqParts = [
      [order.equipment_brand, order.equipment_model].filter(Boolean).join(" ") || null,
      order.equipment_rodado ? `Rodado ${order.equipment_rodado}` : null,
      order.equipment_identifier ? `N° ${order.equipment_identifier}` : null,
      order.equipment_color,
    ].filter(Boolean) as string[];
    // Partidas de la cuenta: del presupuesto vinculado a la orden (repuestos,
    // mano de obra, materiales). Tolerante a quote_items sin migrar.
    const cuentaItems: { kind: string | null; description: string; qty: number; unit_price: number }[] = order.quote_id
      ? (
          await queryMany<{ kind: string | null; description: string | null; qty: number | string; unit_price: number | string }>(
            `SELECT kind, description, qty, unit_price
               FROM quote_items WHERE quote_id = $1 ORDER BY position ASC`,
            [order.quote_id]
          ).catch(() => [])
        ).map((it) => ({
          kind: it.kind,
          description: String(it.description || ""),
          qty: Number(it.qty) || 1,
          unit_price: Number(it.unit_price) || 0,
        }))
      : [];
    // Sin presupuesto: la cuenta se armó en la ficha de la orden con repuestos
    // del catálogo + mano de obra. Esos datos existen (work_order_parts +
    // labor_amount): se imprimen igual para que el cliente vea el detalle.
    if (cuentaItems.length === 0) {
      const [parts, laborRow] = await Promise.all([
        queryMany<{ name: string | null; qty: number | string; unit_price: number | string }>(
          `SELECT name, qty, unit_price FROM work_order_parts
            WHERE vendor_id = $1 AND booking_id = $2 ORDER BY created_at ASC`,
          [vendor.id, bookingId]
        ).catch(() => []),
        queryOne<{ labor_amount: number | null }>(
          `SELECT labor_amount FROM bookings WHERE id = $1`,
          [bookingId]
        ).catch(() => null),
      ]);
      for (const p of parts) {
        cuentaItems.push({
          kind: "repuesto",
          description: String(p.name || "Repuesto"),
          qty: Number(p.qty) || 1,
          unit_price: Number(p.unit_price) || 0,
        });
      }
      if (laborRow?.labor_amount != null && Number(laborRow.labor_amount) > 0) {
        cuentaItems.push({ kind: "labor", description: "Mano de obra", qty: 1, unit_price: Number(laborRow.labor_amount) });
      }
    }
    const result = await dispatchPrint({
      vendor,
      type,
      extra: {
        workOrder: {
          order_no: order.work_order_no != null ? Number(order.work_order_no) : null,
          customer_name: String(order.customer_name || ""),
          customer_phone: (order.customer_phone as string) || null,
          equipment_label: eqParts.length > 0 ? eqParts.join(" · ") : null,
          declared_issue: (order.declared_issue as string) || null,
          diagnosis: (order.diagnosis as string) || null,
          intake_date: String(order.booking_date || ""),
          delivery_date: order.delivery_date != null ? String(order.delivery_date) : null,
          deposit_amount: order.deposit_amount != null ? Number(order.deposit_amount) : null,
          deposit_paid: order.deposit_status === "paid",
          price: order.service_price != null ? Number(order.service_price) : null,
          paid: order.payment_status === "paid",
          amount_paid: order.amount_paid != null ? Number(order.amount_paid) : null,
          payment_method: (order.payment_method as string) || null,
          completed_date: order.completed_at != null ? String(order.completed_at) : null,
          items: cuentaItems,
        },
      },
    });
    await recordLastPrint(vendor.id, result);
    return printResponse({
      ...result,
      ipFixed: await applyIpFix(vendor.id, vendor.printer_ip, result),
    });
  }

  // Comprobante de un TURNO cobrado (servicio/estética/taller): recibo con el
  // detalle de la cuenta y, si se facturó, el bloque FACTURA C (CAE + QR).
  if (type === "turno") {
    const bookingId = body.bookingId;
    if (!bookingId) {
      return NextResponse.json({ ok: false, error: "bookingId requerido" }, { status: 400 });
    }
    const turno = await queryOne<{
      id: string;
      kind: string | null;
      customer_name: string | null;
      customer_phone: string | null;
      booking_date: string;
      booking_time: string | null;
      service_label: string | null;
      product_name: string | null;
      service_price: number | null;
      deposit_amount: number | null;
      deposit_status: string | null;
      amount_paid: number | null;
      payment_status: string | null;
      payment_method: string | null;
      paid_at: string | null;
      quote_id: string | null;
      labor_amount: number | null;
      equipment_brand: string | null;
      equipment_model: string | null;
      equipment_identifier: string | null;
      equipment_rodado: string | null;
      equipment_color: string | null;
    }>(
      `SELECT b.id, b.kind, b.customer_name, b.customer_phone,
              b.booking_date::text AS booking_date, b.booking_time::text AS booking_time,
              b.service_price::numeric AS service_price, b.deposit_amount, b.deposit_status,
              b.amount_paid, b.payment_status, b.payment_method, b.paid_at::text AS paid_at,
              b.quote_id, b.labor_amount, b.product_name,
              CASE WHEN s.id IS NOT NULL THEN s.name END AS service_label,
              e.brand AS equipment_brand, e.model AS equipment_model, e.identifier AS equipment_identifier,
              e.rodado AS equipment_rodado, e.color AS equipment_color
         FROM bookings b
         LEFT JOIN services s ON s.id = b.service_id
         LEFT JOIN equipment e ON e.id = b.equipment_id
        WHERE b.id = $1 AND b.vendor_id = $2 LIMIT 1`,
      [bookingId, vendor.id]
    ).catch(() => undefined);
    if (!turno) {
      return NextResponse.json({ ok: false, error: "Turno no encontrado" }, { status: 404 });
    }
    if (isOrderBooking(turno as any)) {
      return NextResponse.json({ ok: false, error: "Esa reserva es una orden de servicio: usá el comprobante de orden" }, { status: 400 });
    }
    if (turno.payment_status !== "paid") {
      return NextResponse.json({ ok: false, error: "El turno todavía no está cobrado" }, { status: 400 });
    }
    const eqParts = [
      [turno.equipment_brand, turno.equipment_model].filter(Boolean).join(" ") || null,
      turno.equipment_rodado ? `Rodado ${turno.equipment_rodado}` : null,
      turno.equipment_identifier ? `N° ${turno.equipment_identifier}` : null,
      turno.equipment_color,
    ].filter(Boolean) as string[];
    // Detalle de la cuenta: presupuesto vinculado → partidas guardadas al
    // cobrar (work_order_parts) + mano de obra → el precio del servicio.
    const turnoItems: { kind?: string | null; description: string; qty: number; unit_price: number }[] = turno.quote_id
      ? (
          await queryMany<{ kind: string | null; description: string | null; qty: number | string; unit_price: number | string }>(
            `SELECT kind, description, qty, unit_price FROM quote_items WHERE quote_id = $1 ORDER BY position ASC`,
            [turno.quote_id]
          ).catch(() => [])
        ).map((it) => ({
          kind: it.kind,
          description: String(it.description || ""),
          qty: Number(it.qty) || 1,
          unit_price: Number(it.unit_price) || 0,
        }))
      : [];
    if (turnoItems.length === 0) {
      const parts = await queryMany<{ name: string | null; qty: number | string; unit_price: number | string }>(
        `SELECT name, qty, unit_price FROM work_order_parts WHERE vendor_id = $1 AND booking_id = $2 ORDER BY created_at ASC`,
        [vendor.id, bookingId]
      ).catch(() => []);
      for (const p of parts) {
        turnoItems.push({
          kind: "repuesto",
          description: String(p.name || "Repuesto"),
          qty: Number(p.qty) || 1,
          unit_price: Number(p.unit_price) || 0,
        });
      }
      if (turno.labor_amount != null && Number(turno.labor_amount) > 0) {
        turnoItems.push({ kind: "labor", description: "Mano de obra", qty: 1, unit_price: Number(turno.labor_amount) });
      }
      if (turnoItems.length === 0 && turno.service_price != null && Number(turno.service_price) > 0) {
        turnoItems.push({
          kind: null,
          description: turno.service_label || turno.product_name || "Servicio",
          qty: 1,
          unit_price: Number(turno.service_price),
        });
      }
    }
    // Factura C del turno (booking_id en invoices): tolerante a la columna o
    // a la migración fiscal sin aplicar — sin factura, sale sin bloque fiscal.
    let turnoFiscal: FiscalPrintInfo | null = null;
    if (vendor.cuit) {
      type TurnoInvRow = {
        cbte_tipo: number;
        punto_venta: number;
        cbte_nro: number;
        cae: string;
        cae_vto: string;
        total: number;
        created_at: string;
        receptor_doc_tipo: number | null;
        receptor_doc_nro: string | null;
        receptor_nombre: string | null;
      };
      const caeVtoTurno = `CASE WHEN pg_typeof(cae_vto) = 'date'::regtype THEN to_char(cae_vto, 'YYYYMMDD') ELSE cae_vto::text END AS cae_vto`;
      const buildTurnoSql = (receptorCols: string) =>
        `SELECT cbte_tipo, punto_venta, cbte_nro, cae, ${caeVtoTurno}, total, created_at, ${receptorCols}
           FROM invoices WHERE vendor_id = $1 AND booking_id = $2 ORDER BY created_at ASC LIMIT 1`;
      let inv: TurnoInvRow | null = null;
      try {
        inv =
          (await queryOne<TurnoInvRow>(
            buildTurnoSql("receptor_doc_tipo, receptor_doc_nro, receptor_nombre"),
            [vendor.id, bookingId]
          )) ?? null;
      } catch {
        // migrate-fiscal-receptor.sql (o booking_id) sin aplicar: igual imprime.
        inv =
          (await queryOne<TurnoInvRow>(
            buildTurnoSql(
              "NULL::integer AS receptor_doc_tipo, NULL::text AS receptor_doc_nro, NULL::text AS receptor_nombre"
            ),
            [vendor.id, bookingId]
          ).catch(() => null)) ?? null;
      }
      if (inv) {
        const { buildQrUrl } = await import("@/lib/arca/qr");
        turnoFiscal = {
          cuit: vendor.cuit,
          puntoVenta: Number(inv.punto_venta),
          cbteNro: Number(inv.cbte_nro),
          cae: String(inv.cae),
          caeVto: String(inv.cae_vto).replace(/\D/g, ""),
          fechaEmision: inv.created_at ? new Date(inv.created_at).toISOString() : null,
          condIva: vendor.fiscal_cond_iva ?? null,
          docLabel: "FACTURA C",
          receptorDocTipo: inv.receptor_doc_tipo ?? null,
          receptorDocNro: inv.receptor_doc_nro ?? null,
          receptorNombre: inv.receptor_nombre || turno.customer_name || null,
          asocLabel: null,
          qrUrl: buildQrUrl({
            cuit: vendor.cuit,
            ptoVta: Number(inv.punto_venta),
            cbteTipo: Number(inv.cbte_tipo) || 11,
            cbteNro: Number(inv.cbte_nro),
            importe: Number(inv.total),
            cae: String(inv.cae),
            fecha: inv.created_at ? new Date(inv.created_at) : new Date(),
            receptorDocTipo: inv.receptor_doc_tipo,
            receptorDocNro: inv.receptor_doc_nro,
          }),
        };
      }
    }
    const result = await dispatchPrint({
      vendor,
      type: "turno",
      extra: {
        turno: {
          booking_date: String(turno.booking_date || ""),
          booking_time: turno.booking_time ? String(turno.booking_time) : null,
          customer_name: String(turno.customer_name || ""),
          customer_phone: (turno.customer_phone as string) || null,
          service_label: turno.service_label || turno.product_name || null,
          equipment_label: eqParts.length > 0 ? eqParts.join(" · ") : null,
          items: turnoItems,
          total: Number(turno.service_price) || 0,
          deposit_amount: turno.deposit_amount != null ? Number(turno.deposit_amount) : null,
          deposit_paid: turno.deposit_status === "paid",
          amount_paid: turno.amount_paid != null ? Number(turno.amount_paid) : null,
          payment_method: (turno.payment_method as string) || null,
          paid_at: turno.paid_at != null ? String(turno.paid_at) : null,
          fiscal: turnoFiscal,
        },
      },
    });
    await recordLastPrint(vendor.id, result);
    return printResponse({
      ...result,
      ipFixed: await applyIpFix(vendor.id, vendor.printer_ip, result),
    });
  }

  // Presupuesto de oficio (servicios): imprime el cotizado guardado. Gatea por
  // quotes_respond (Oficios), no por impresora: el plomero imprime su
  // presupuesto aunque no tenga cocina ni POS.
  if (type === "presupuesto") {
    if (!plan.can("quotes_respond")) {
      return NextResponse.json(
        { ok: false, error: "Imprimir presupuestos requiere el plan Oficios", code: "plan_limit" },
        { status: 403 }
      );
    }
    const quoteId = body.quoteId;
    if (!quoteId) {
      return NextResponse.json({ ok: false, error: "quoteId requerido" }, { status: 400 });
    }
    const quote = await queryOne<Record<string, unknown>>(
      `SELECT customer_name, customer_phone, service_name, description, quoted_price,
              deposit_pct, deposit_amount, preferred_date, created_at
       FROM quotes WHERE id = $1 AND vendor_id = $2 LIMIT 1`,
      [quoteId, vendor.id]
    );
    if (!quote) {
      return NextResponse.json({ ok: false, error: vendor.vertical === "estetica" || vendor.vertical === "salud" ? "Consulta no encontrada" : "Presupuesto no encontrado" }, { status: 404 });
    }
    const items = await queryMany<{ kind: string; description: string; qty: number; unit_price: number }>(
      `SELECT kind, description, qty, unit_price FROM quote_items WHERE quote_id = $1 ORDER BY position ASC`,
      [quoteId]
    ).catch(() => []);
    const total = items.length > 0
      ? Math.round(items.reduce((s, it) => s + Number(it.qty) * Number(it.unit_price), 0) * 100) / 100
      : Number(quote.quoted_price) || 0;
    const result = await dispatchPrint({
      vendor,
      type: "presupuesto",
      extra: {
        quote: {
          docTitle: vendor.vertical === "estetica" || vendor.vertical === "salud" ? "CONSULTA" : undefined,
          customer_name: String(quote.customer_name || ""),
          customer_phone: (quote.customer_phone as string) || null,
          service_name: (quote.service_name as string) || null,
          description: String(quote.description || ""),
          items: (items || []).map((it) => ({
            kind: String(it.kind || "material"),
            description: String(it.description || ""),
            qty: Number(it.qty) || 0,
            unit_price: Number(it.unit_price) || 0,
          })),
          total,
          deposit_pct: quote.deposit_pct != null ? Number(quote.deposit_pct) : null,
          deposit_amount: quote.deposit_amount != null ? Number(quote.deposit_amount) : null,
          validity: quote.preferred_date ? `Fecha estimada: ${quote.preferred_date}` : null,
          created_at: String(quote.created_at || new Date().toISOString()),
        },
      },
    });
    await recordLastPrint(vendor.id, result);
    return printResponse({
    ...result,
    ipFixed: await applyIpFix(vendor.id, vendor.printer_ip, result),
  });
  }

  // Precuenta de mesa: no es un pedido; solo ítems + total + nombre de mesa.
  if (type === "precuenta") {
    if (!Array.isArray(items) || items.length === 0 || !total) {
      return NextResponse.json({ ok: false, error: "items y total requeridos" }, { status: 400 });
    }
    const result = await dispatchPrint({
      vendor,
      type: "precuenta",
      extra: { tableName, items, total: Number(total), cashPct, cashTotal, volumeDiscount: Number(body.volumeDiscount) || 0, manualDiscount: Number(body.manualDiscount) || 0 },
    });
    await recordLastPrint(vendor.id, result);
    return printResponse({
    ...result,
    ipFixed: await applyIpFix(vendor.id, vendor.printer_ip, result),
  });
  }

  // Etiqueta de góndola: dos modos.
  //  - rows[] (editor moda/comercio): filtra tal cual el editor los define
  //    (nombre con color/talle, precio, código). La etiqueta es material del
  //    propio local, no es prubea de precio — no se re-valida contra la DB.
  //  - productId | productIds[]: lote desde el catálogo (hasta 50), usa sku.
  if (type === "label") {
    const rawRows = Array.isArray(body.rows) ? body.rows.slice(0, 50) : null;
    let rowsPrint: { name: string; price: number; oldPrice: number | null; unit: string | null; code: string }[] = [];
    if (rawRows && rawRows.length > 0) {
      rowsPrint = rawRows
        .map((r: Record<string, unknown>) => {
          const name = String(r?.name ?? "").trim();
          const price = Number(r?.price) || 0;
          const oldPrice = r?.oldPrice != null && Number.isFinite(Number(r.oldPrice)) && Number(r.oldPrice) > price ? Number(r.oldPrice) : null;
          const code = String(r?.code ?? "").trim() || "";
          return { name, price, oldPrice, unit: null, code };
        })
        .filter((r: { name: string; price: number }) => r.name);
      const copies = Math.min(50, Math.max(1, Math.floor(Number(body.copies) || 1)));
      if (rowsPrint.length === 0) {
        return NextResponse.json({ ok: false, error: "Faltan etiquetas por imprimir" }, { status: 400 });
      }
      let printed = 0;
      let lastResult: { ok: boolean; error?: string } = { ok: false };
      for (const p of rowsPrint) {
        const result = await dispatchPrint({
          vendor,
          type: "label",
          extra: {
            label: {
              name: p.name || "Producto",
              price: p.price || 0,
              oldPrice: p.oldPrice,
              unit: null,
              code: p.code || `P-${Math.random().toString(36).slice(2, 12).toUpperCase()}`,
              copies,
            },
          },
        });
        await recordLastPrint(vendor.id, result);
        lastResult = result;
        if (result.ok) printed++;
      }
      return NextResponse.json({
        ok: lastResult.ok,
        printed,
        total: rowsPrint.length,
        ...(lastResult.ok ? {} : { error: lastResult.error || "Fallo de impresión" }),
      });
    }
    const singleId = typeof body.productId === "string" && body.productId ? body.productId : null;
    const idsList = Array.isArray(body.productIds)
      ? body.productIds
          .filter((v: unknown): v is string => typeof v === "string" && !!v)
          .slice(0, 50)
      : [];
    const ids = singleId ? [singleId] : idsList;
    if (ids.length === 0) {
      return NextResponse.json({ ok: false, error: "productId requerido" }, { status: 400 });
    }
    const selectSql = (skuExpr: string) =>
      `SELECT id, name, price, promo_price, unit, ${skuExpr} FROM products WHERE vendor_id = $1 AND id = ANY($2::uuid[]) ORDER BY name`;
    let products: Array<{
      id: string;
      name: string;
      price: number;
      promo_price: number | null;
      unit: string | null;
      sku: string | null;
    }> = [];
    try {
      products = await queryMany(selectSql("sku"), [vendor.id, ids]);
    } catch {
      products = await queryMany(selectSql("NULL::text AS sku"), [vendor.id, ids]);
    }
    if (products.length === 0) {
      return NextResponse.json({ ok: false, error: "Producto no encontrado" }, { status: 404 });
    }
    const sinCodigo: string[] = [];
    const toPrint = products.map((p) => {
      const sku = String((p as any).sku || "").trim();
      if (sku) return { ...p, _code: sku };
      sinCodigo.push(String(p.name));
      return { ...p, _code: `P-${String(p.id).replace(/-/g, "").slice(0, 10).toUpperCase()}` };
    });
    if (toPrint.length === 0) {
      return NextResponse.json({ ok: false, error: "No hay productos para imprimir" }, { status: 400 });
    }
    const copies = Math.min(50, Math.max(1, Math.floor(Number(body.copies) || 1)));
    let printed = 0;
    let lastResult: { ok: boolean; error?: string } = { ok: false };
    for (const p of toPrint) {
      const result = await dispatchPrint({
        vendor,
        type: "label",
        extra: {
          label: {
            name: String(p.name || "Producto"),
            price: Number(p.promo_price ?? p.price) || 0,
            oldPrice: p.promo_price != null ? Number(p.price) : null,
            unit: p.unit ?? null,
            code: p._code,
            copies,
          },
        },
      });
      await recordLastPrint(vendor.id, result);
      lastResult = result;
      if (result.ok) printed++;
    }
    return NextResponse.json({
      ok: lastResult.ok,
      printed,
      total: toPrint.length,
      sinCodigo,
      ...(lastResult.ok ? {} : { error: lastResult.error || "No se pudo imprimir" }),
    });
  }

  // Oblea de envío extendido (Portal 659 Envíos): imprime el encargo guardado.
  // Tolera migración sin aplicar con 503 explícito (nunca error silencioso).
  if (type === "shipment_label") {
    const shipmentId = typeof body.shipmentId === "string" && body.shipmentId ? body.shipmentId : null;
    if (!shipmentId) {
      return NextResponse.json({ ok: false, error: "shipmentId requerido" }, { status: 400 });
    }
    let row: Record<string, unknown> | undefined = undefined;
    try {
      row = await queryOne<Record<string, unknown>>(
        `SELECT s.code, s.shipping_zone_name, o.customer_name, o.customer_phone, o.customer_address
         FROM shipments s
         JOIN orders o ON o.id = s.order_id
         WHERE s.id = $1 AND s.vendor_id = $2
         LIMIT 1`,
        [shipmentId, vendor.id]
      );
    } catch {
      return NextResponse.json(
        { ok: false, error: "Falta aplicar la migración de envíos (migrate-portal-shipments.sql)" },
        { status: 503 }
      );
    }
    if (!row) {
      return NextResponse.json({ ok: false, error: "Envío no encontrado" }, { status: 404 });
    }
    const code = formatShipmentCode(String(row.code));
    const result = await dispatchPrint({
      vendor,
      type: "shipment_label",
      extra: {
        shipmentLabel: {
          code,
          trackUrl: `${getSiteUrl(request)}/envio/${encodeURIComponent(code)}`,
          customer_name: row.customer_name != null ? String(row.customer_name) : null,
          customer_phone: row.customer_phone != null ? String(row.customer_phone) : null,
          customer_address: row.customer_address != null ? String(row.customer_address) : null,
          zone_name: row.shipping_zone_name != null ? String(row.shipping_zone_name) : null,
          store_name: vendor.store_name || null,
          copies: Math.min(5, Math.max(1, Math.floor(Number(body.copies) || 1))),
        },
      },
    });
    await recordLastPrint(vendor.id, result);
    return printResponse({
      ...result,
      ipFixed: await applyIpFix(vendor.id, vendor.printer_ip, result),
    });
  }

  if (!orderId) {
    return NextResponse.json({ ok: false, error: "orderId requerido" }, { status: 400 });
  }

  const order = await queryOne<Order>(
    `SELECT * FROM orders WHERE id = $1 AND vendor_id = $2 LIMIT 1`,
    [orderId, vendor.id]
  );

  if (!order) {
    return NextResponse.json({ error: "Pedido no encontrado" }, { status: 404 });
  }

  // Fiado impago: saldo de la cuenta para el ticket (tolerante).
  async function fiadoBalanceExtra(vendorId: string, o: Order): Promise<{ fiadoBalance?: number }> {
    try {
      if ((o.payment_method as string) !== "fiado" || o.paid_at || !o.customer_phone) return {};
      const r = await queryOne<{ balance: number }>(
        `SELECT COALESCE(SUM(CASE WHEN kind = 'charge' THEN amount ELSE -amount END), 0) AS balance
         FROM account_moves WHERE vendor_id = $1 AND customer_phone = $2`,
        [vendorId, o.customer_phone]
      );
      const b = Math.round(Number(r?.balance) * 100) / 100;
      return Number.isFinite(b) && b > 0 ? { fiadoBalance: b } : {};
    } catch {
      return {};
    }
  }

  const resolvedType = type === "ticket" ? "ticket" : type === "retiro" ? "retiro" : type === "despacho" ? "despacho" : "comanda";
  // Venta directa: ticket completo en todas las verticales, sin cartel
  // grande ni talones: "Mostrador · Nro. X" en tamaño normal.
  // La señal puede venir de la columna is_direct (migración aplicada) o del
  // body (el cliente que cobró sabe que fue directa): sin ninguna de las
  // dos, una directa retail caía en el cartel grande "RETIRO".
  const isDirectOrder = (order as any)?.is_direct === true || (body as any)?.direct === true;
  // Retail (moda/comercio/estética): el ticket sale como COMPROBANTE con Nro. diario
  // y datos del cliente; gastronomía mantiene TICKET. La directa no usa retail.
  const isRetailVendor = !isDirectOrder && (vendor.vertical === "moda" || vendor.vertical === "comercio" || vendor.vertical === "estetica" || vendor.vertical === "salud" || vendor.vertical === "taller");
  // Bloque fiscal: si el pedido tiene comprobante ARCA, el ticket lo imprime
  // con CAE + QR (tolerante a migración fiscal sin aplicar).
  let fiscal: FiscalPrintInfo | null = null;
  if (resolvedType === "ticket") {
    try {
      // invoiceId opcional: reimprime un comprobante puntual (ej. la NC en
      // vez de la factura). Sin él, el primero del pedido.
      const invoiceId = typeof body.invoiceId === "string" && body.invoiceId ? body.invoiceId : null;
      type InvRow = {
        cbte_tipo: number;
        punto_venta: number;
        cbte_nro: number;
        cae: string;
        cae_vto: string;
        total: number;
        created_at: string;
        asoc_pto: number | null;
        asoc_nro: number | null;
        receptor_doc_tipo: number | null;
        receptor_doc_nro: string | null;
        receptor_nombre: string | null;
      };
      const caeVtoSql = `CASE WHEN pg_typeof(cae_vto) = 'date'::regtype THEN to_char(cae_vto, 'YYYYMMDD') ELSE cae_vto::text END AS cae_vto`;
      const whereSql = invoiceId
        ? `WHERE vendor_id = $1 AND id = $2 LIMIT 1`
        : `WHERE vendor_id = $1 AND order_id = $2 ORDER BY created_at ASC LIMIT 1`;
      const whereVals = invoiceId ? [vendor.id, invoiceId] : [vendor.id, orderId];
      // Tolerante a migrate-fiscal-nc.sql sin aplicar (sin asoc_* igual
      // imprime la factura) y a migrate-fiscal-receptor.sql sin aplicar.
      let inv: InvRow | null = null;
      try {
        inv =
          (await queryOne<InvRow>(
            `SELECT cbte_tipo, punto_venta, cbte_nro, cae, ${caeVtoSql}, total, created_at, asoc_pto, asoc_nro,
                    receptor_doc_tipo, receptor_doc_nro, receptor_nombre
             FROM invoices ${whereSql}`,
            whereVals
          )) ?? null;
      } catch {
        inv =
          (await queryOne<InvRow>(
            `SELECT cbte_tipo, punto_venta, cbte_nro, cae, ${caeVtoSql}, total, created_at,
                    NULL::integer AS asoc_pto, NULL::bigint AS asoc_nro,
                    NULL::integer AS receptor_doc_tipo, NULL::text AS receptor_doc_nro,
                    NULL::text AS receptor_nombre
             FROM invoices ${whereSql}`,
            whereVals
          )) ?? null;
      }
      if (inv && vendor.cuit) {
        const { buildQrUrl } = await import("@/lib/arca/qr");
        const cbteTipo = Number(inv.cbte_tipo) || 11;
        fiscal = {
          cuit: vendor.cuit,
          puntoVenta: Number(inv.punto_venta),
          cbteNro: Number(inv.cbte_nro),
          cae: String(inv.cae),
          caeVto: String(inv.cae_vto).replace(/\D/g, ""),
          fechaEmision: inv.created_at ? new Date(inv.created_at).toISOString() : null,
          condIva: vendor.fiscal_cond_iva ?? null,
          docLabel: cbteTipo === 13 ? "NOTA DE CRÉDITO C" : "FACTURA C",
          receptorDocTipo: inv.receptor_doc_tipo ?? null,
          receptorDocNro: inv.receptor_doc_nro ?? null,
          receptorNombre: inv.receptor_nombre ?? null,
          asocLabel:
            cbteTipo === 13 && inv.asoc_nro != null
              ? `${String(inv.asoc_pto ?? inv.punto_venta).padStart(4, "0")}-${String(inv.asoc_nro).padStart(8, "0")}`
              : null,
          qrUrl: buildQrUrl({
            cuit: vendor.cuit,
            ptoVta: Number(inv.punto_venta),
            cbteTipo,
            cbteNro: Number(inv.cbte_nro),
            importe: Number(inv.total),
            cae: String(inv.cae),
            fecha: inv.created_at ? new Date(inv.created_at) : new Date(),
            receptorDocTipo: inv.receptor_doc_tipo,
            receptorDocNro: inv.receptor_doc_nro,
          }),
        };
      }
    } catch {
      fiscal = null;
    }
  }
  // Desglose del pago para el ticket: si el panel lo manda (cierre fiscal de
  // mesa) manda; si no, sale de order_payments del pedido (tolerante a
  // migración sin aplicar: devuelve {} y el ticket imprime el medio único).
  const splitPaymentsExtra = async (): Promise<{
    payments: { method: string; amount: number; tendered?: number | null }[];
  }> => {
    if (paymentsBody && paymentsBody.length > 0) return { payments: paymentsBody };
    if (!order?.id) return {} as { payments: never[] };
    const rows = await fetchOrderPayments(vendor.id, [String(order.id)]);
    const list = rows[String(order.id)];
    return list && list.length > 0 ? { payments: list } : ({} as { payments: never[] });
  };

  const result = await dispatchPrint({
    vendor,
    order,
    type: resolvedType,
    extra: {
      tableName,
      subLabel,
      fiscal,
      ...(resolvedType === "ticket" && isDirectOrder
        ? { docTitle: "TICKET", direct: true }
        : resolvedType === "ticket" && isRetailVendor
          ? { docTitle: "COMPROBANTE", retail: true }
          : {}),
      // Cierre de mesa fiscal: ítems/total de la CUENTA agregada (el pedido
      // individual es solo portador de la factura).
      ...(resolvedType === "ticket" && Array.isArray(items) && items.length > 0
        ? {
          items: (items as any[]).slice(0, 60).map((it) => ({
              name: String(it?.name || "Ítem"),
              price: Number(it?.price) || 0,
              qty: Number(it?.qty) || 1,
              ...(Array.isArray(it?.modifiers) && it.modifiers.length > 0
                ? { modifiers: it.modifiers.map(String) }
                : {}),
              ...(Array.isArray(it?.combo_members) && it.combo_members.length > 0
                ? {
                    combo_members: it.combo_members.slice(0, 12).map((m: any) => ({
                      product_id: String(m?.product_id || ""),
                      name: String(m?.name || "?"),
                      qty: Number(m?.qty) || 1,
                    })),
                  }
                : {}),
              ...(it?.unit ? { unit: String(it.unit) } : {}),
            })),
            total: Number(total),
          }
        : {}),
      // "¿Con cuánto paga?" (efectivo): el cierre de mesa fiscal muestra el
      // vuelto de la cuenta. Fuera de la mesa el pedido ya trae cash_amount.
      ...(cashAmount != null ? { cashAmount } : {}),
      // Pago combinado: una línea por medio (manda sobre cashAmount).
      // Si el panel no la manda, sale del desglose guardado del pedido.
      ...(await splitPaymentsExtra()),
      ...(await fiadoBalanceExtra(vendor.id, order)),
    },
  });
  await recordLastPrint(vendor.id, result);
  return printResponse({
    ...result,
    ipFixed: await applyIpFix(vendor.id, vendor.printer_ip, result),
  });
}

function printResponse(result: {
  ok: boolean;
  mode: string;
  skipped?: boolean;
  offline?: boolean;
  error?: string;
  ipFixed?: { from: string; to: string } | null;
  usbUsed?: string | null;
}) {
  const body: Record<string, unknown> = { ok: result.ok, mode: result.mode };
  if (result.skipped) body.reason = "Impresora no configurada";
  if (result.offline) body.offline = true;
  if (result.ipFixed) body.ipFixed = result.ipFixed;
  if (result.usbUsed) body.usbUsed = result.usbUsed;
  body.error = result.error;
  return NextResponse.json(body);
}

/**
 * Auto-fix de DHCP (cierre del loop): si la app/agente imprimió OK con una
 * IP distinta a la configurada (una sola candidata en la red), se actualiza
 * `vendors.printer_ip` para que el dashboard y los próximos trabajos usen la
 * nueva. Sin migración (la columna existe). Solo con éxito + autoFixed.
 */
async function applyIpFix(
  vendorId: string,
  vendorIp: string | null | undefined,
  result: { ok: boolean; autoFixed?: boolean; printerIpUsed?: string | null }
): Promise<{ from: string; to: string } | null> {
  const to = result.printerIpUsed;
  if (!result.ok || !result.autoFixed || !to || to === (vendorIp || null)) return null;
  try {
    await query(`UPDATE vendors SET printer_ip = $1 WHERE id = $2`, [to, vendorId]);
  } catch {
    return null;
  }
  return { from: vendorIp || "(sin IP)", to };
}

async function recordLastPrint(
  vendorId: string,
  result: { ok: boolean; skipped?: boolean; error?: string }
) {
  if (result.skipped) return;
  await query(
    `UPDATE vendors SET last_print_at = now(), last_print_ok = $1, last_print_error = $2 WHERE id = $3`,
    [result.ok, result.ok ? null : result.error || null, vendorId]
  );
}