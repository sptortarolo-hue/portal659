import { SignJWT, jwtVerify, decodeJwt } from "jose";

function secret(): Uint8Array {
  const s = process.env.JWT_SECRET || "";
  if (!s) throw new Error("JWT_SECRET no está configurado");
  return new TextEncoder().encode(s);
}

/**
 * Token seguro de mesa (F8): no confiar en tableId público.
 *
 * Es una credencial FÍSICA (el QR está impreso en la mesa): no lleva
 * vencimiento. Válido mientras la mesa exista y la firma verifique;
 * borrar la mesa lo revoca. Los QR ya impresos con la versión anterior
 * (12 h) siguen funcionando por la misma razón: la firma es la credencial,
 * no el reloj.
 */
export async function signMxTableToken(vendorId: string, tableId: string): Promise<string> {
  const now = Math.floor(Date.now() / 1000);
  return new SignJWT({ sub: tableId, vendorId, kind: "mx-table" })
    .setProtectedHeader({ alg: "HS256" }).setIssuedAt(now).sign(secret());
}

export async function verifyMxTableToken(token: string, vendorId: string, tableId: string): Promise<boolean> {
  try {
    // Verificación normal primero; si el token viejo venció (emitidos con
    // TTL de 12 h, ya impresos), se re-verifica la FIRMA con el reloj puesto
    // en su `iat`: la firma manda, el vencimiento no (credencial física).
    let payload: Awaited<ReturnType<typeof jwtVerify>>["payload"] | null = null;
    try {
      payload = (await jwtVerify(token, secret())).payload;
    } catch {
      const decoded = decodeJwt(token);
      const atSeconds = typeof decoded.iat === "number" ? decoded.iat : typeof decoded.exp === "number" ? decoded.exp - 1 : 0;
      if (!atSeconds) return false;
      payload = (await jwtVerify(token, secret(), { currentDate: new Date(atSeconds * 1000) })).payload;
    }
    return payload.kind === "mx-table" && payload.sub === tableId && payload.vendorId === vendorId;
  } catch { return false; }
}
