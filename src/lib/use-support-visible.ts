"use client";

import { useEffect, useState } from "react";

/**
 * Unica fuente del flag de visibilidad del soporte. Lo usan el botón del
 * header y la entrada de la sidebar para que ?support=0 / localStorage="0"
 * oculte ambos a la vez. Default: visible.
 */
export function useSupportVisible(): boolean {
  const [visible, setVisible] = useState(false);
  useEffect(() => {
    try {
      const url = new URLSearchParams(window.location.search);
      const offByUrl = url.get("support") === "0";
      const offByStorage = window.localStorage.getItem("portal659-support-ui") === "0";
      setVisible(!offByUrl && !offByStorage);
    } catch {
      setVisible(true);
    }
  }, []);
  return visible;
}
