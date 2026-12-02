import type { ReactNode } from "react";

/** MENU EXPERIENCE: sin nav/footer/carrito del portal. `.mx-root` se pone en la página. */
export default function MenuExperienceLayout({ children }: { children: ReactNode }) {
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
      <div className="mx-root" data-mx-layout="1">{children}</div>
    </>
  );
}
