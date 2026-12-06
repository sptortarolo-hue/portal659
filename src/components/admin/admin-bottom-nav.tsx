"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { LayoutDashboard, Store, Users, Star, Settings, Megaphone, BarChart3, Tag, CreditCard, MessageCircle, Truck, Phone, Activity, Coins, Sparkles } from "lucide-react";

const ITEMS = [
  { href: "/admin", label: "Dashboard", icon: LayoutDashboard },
  { href: "/admin/metricas", label: "Métricas", icon: BarChart3 },
  { href: "/admin/monitor", label: "Monitor", icon: Activity },
  { href: "/admin/logisticas", label: "Envíos", icon: Truck },
  { href: "/admin/portal-wa", label: "WA Portal", icon: Phone },
  { href: "/admin/bots", label: "Bots", icon: MessageCircle },
  { href: "/admin/ia", label: "IA $", icon: Coins },
  { href: "/admin/comercios", label: "Comercios", icon: Store },
  { href: "/admin/promocion", label: "Promo", icon: Sparkles },
  { href: "/admin/suscripciones", label: "Suscrip.", icon: CreditCard },
  { href: "/admin/usuarios", label: "Usuarios", icon: Users },
  { href: "/admin/resenas", label: "Reseñas", icon: Star },
  { href: "/admin/planes", label: "Planes", icon: Tag },
  { href: "/admin/alerta", label: "Alerta", icon: Megaphone },
  { href: "/admin/config", label: "Config", icon: Settings },
];

export default function AdminBottomNav() {
  const pathname = usePathname();

  return (
    <nav className="fixed bottom-0 left-0 right-0 z-40 bg-card border-t border-border sm:hidden" style={{ paddingBottom: "env(safe-area-inset-bottom, 0px)" }}>
      <div className="flex items-center justify-around py-2 overflow-x-auto">
        {ITEMS.map((item) => {
          const isActive = pathname === item.href || (item.href !== "/admin" && pathname.startsWith(item.href));
          return (
            <Link
              key={item.href}
              href={item.href}
              className={`flex flex-col items-center gap-0.5 px-2 py-1 text-[10px] font-medium transition-colors ${
                isActive ? "text-primary" : "text-muted-foreground"
              }`}
            >
              <item.icon className="h-5 w-5" />
              {item.label}
            </Link>
          );
        })}
      </div>
    </nav>
  );
}
