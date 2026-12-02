import { SignJWT, jwtVerify } from "jose";

function secret(): Uint8Array {
  const s = process.env.JWT_SECRET || "";
  if (!s) throw new Error("JWT_SECRET no está configurado");
  return new TextEncoder().encode(s);
}

/** Token seguro de mesa (F8): no confiar en tableId público. `tables.id + vendor_id` se revalida igual. */
export async function signMxTableToken(vendorId: string, tableId: string, ttlSeconds = 60 * 60 * 12): Promise<string> {
  const now = Math.floor(Date.now() / 1000);
  return new SignJWT({ sub: tableId, vendorId, kind: "mx-table" })
    .setProtectedHeader({ alg: "HS256" }).setIssuedAt(now).setExpirationTime(now + ttlSeconds).sign(secret());
}

export async function verifyMxTableToken(token: string, vendorId: string, tableId: string): Promise<boolean> {
  try {
    const { payload } = await jwtVerify(token, secret());
    return payload.kind === "mx-table" && payload.sub === tableId && payload.vendorId === vendorId;
  } catch { return false; }
}
