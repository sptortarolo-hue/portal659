import { getAuthUser } from "@/lib/auth";
import { getVendorByRequest } from "@/lib/vendor-utils";

/** Identidad del lado del panel para las rutas de soporte (comercio o admin). */
export async function supportWho(request: Request) {
  const user = await getAuthUser(request).catch(() => null);
  if (user) {
    return {
      profileId: user.id as string | null,
      email: user.email,
      name: user.full_name || user.email,
      area: user.is_admin ? "admin" : "vendor",
      vendorId: null as string | null,
      isAdmin: !!user.is_admin,
    };
  }
  try {
    const { vendor } = await getVendorByRequest(request);
    if (vendor) {
      return {
        profileId: null,
        email: String((vendor as any).contact_email || ""),
        name: String((vendor as any).store_name || "Comercio"),
        area: "vendor",
        vendorId: String(vendor.id),
        vendorName: String((vendor as any).store_name || ""),
        isAdmin: false,
      };
    }
  } catch {
    /* sin sesión */
  }
  return null;
}
