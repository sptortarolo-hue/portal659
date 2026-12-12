import type { ReactNode } from "react";

/** MENU EXPERIENCE: sin nav/footer/carrito del portal. `.mx-root` se pone en la página. */
export default async function MenuExperienceLayout({
  children,
  params,
}: {
  children: ReactNode;
  params: Promise<{ slug: string }>;
}) {
  const { slug } = await params;
  // La clase del skin (si el comercio tiene uno configurado) la pone la raíz de
  // la carta (MxApp/MxRoot), que ya cargó la configuración: acá nunca por slug.
  return (
    <>
      <style
        dangerouslySetInnerHTML={{
          __html: `
[data-portal-chrome] { display: none !important; }
main[data-portal-main] { padding-bottom: 0 !important; }
`,
        }}
      />
      <div className="mx-root" data-mx-layout="1" data-mx-store={slug}>
        {children}
      </div>
    </>
  );
}
