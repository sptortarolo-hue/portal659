// Verificación de la recuperación de la balanza en `watchScale` (modal POS y
// afines): el supervisor debe reiniciar la sesión ante stream cerrado, writer
// que rechaza o silencio prolongado; reacquirir el puerto autorizado por
// Chrome (`getPorts` + huella USB persistida) tras recarga/reinicio; re-detectar
// parámetros si nunca llega un frame; y escalar a `needs-picker` recién como
// último nivel, con el botón de re-elección adentro del modal (nunca calle-
// jones sin salida que obliguen a recargar con Ctrl+F5 o ir a Configuración).
// Uso: node scripts/check-scale-reader.mjs
import { readFileSync } from "node:fs";

const root = new URL("..", import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1");
const read = (p) => readFileSync(root + p, "utf8");

let failures = 0;
const check = (name, ok, detail = "") => {
  console.log(`${ok ? "ok " : "FAIL"} ${name}${detail ? ` — ${detail}` : ""}`);
  if (!ok) failures++;
};

const scale = read("src/lib/scale-reader.ts");
const modal = read("src/components/vendor/weigh-modal.tsx");
const config = read("src/components/dashboard/scale-config-section.tsx");

// Persistencia del puerto: huella USB en localStorage + getPorts.
check("huella del puerto persistida (portal659-scale-port)", scale.includes("portal659-scale-port:"));
check("requestScalePort guarda la huella", /requestScalePort[^)]*\)[\s\S]{0,400}saveScalePortFingerprint\(port/.test(scale));
check("getGrantedScalePort usa navigator.serial.getPorts", scale.includes("getGrantedScalePort") && scale.includes("getPorts()") || scale.includes("serial.getPorts"));
check("resolveScalePort: cache → autorizado → picker", scale.includes("resolveScalePort") && scale.includes("getGrantedScalePort(opts.vendorId)"));

// Supervisor: reinicios de sesión por las tres causas de muerte conocidas.
check("watchdog de silencio (silenceMs)", scale.includes("silenceMs") && scale.includes('"silent"'));
check("sin frame válido la sesión se da por mala (no-data)", scale.includes('"no-data"'));
check("stream cerrado (done) reinicia sesión", /if \(done\) return \{ reason: "lost"/.test(scale));
check("writer que rechaza cuenta fallas y reinicia (no se traga en silencio)", scale.includes("writeFails++") && scale.includes("WATCH_WRITE_FAIL_LIMIT") && scale.includes('"write-failed"'));
check("read() rechazado reinicia sesión", scale.includes('return { reason: "lost", gotBytes, gotFrame };'));

// Escalera de recuperación.
check("estado reconnecting con backoff", scale.includes('"reconnecting"') && scale.includes("sleepInterruptible"));
check("nivel reacquire (getPorts) ante open fallido", scale.includes('"reacquiring"') && scale.includes("reacquireScalePort("));
check("nivel redetect con quickDetectScaleParams", scale.includes("quickDetectScaleParams") && scale.includes('"redetecting"'));
check("último nivel needs-picker (con onError una sola vez)", scale.includes('"needs-picker"') && scale.includes("pickerNotified"));
check("candado entre ventanas (Web Locks)", scale.includes("portal659-scale-watch") && scale.includes("ifAvailable"));
check("stop() interrumpe reader y backoff", scale.includes("interruptReader") && scale.includes("wakeSleep?.()"));

// Modal: la recuperación se ofrece sin salir a Configuración.
check("modal usa resolveScalePort (autorizado tras reinicio, sin picker)", modal.includes("resolveScalePort"));
check("modal consume onStatus", modal.includes("onStatus") && modal.includes("needs-picker"));
check("modal tiene botón Elegir balanza", modal.includes("Elegir balanza") && modal.includes("rechooseScalePort"));
check("modal tiene botón Reconectar ahora", modal.includes("Reconectar ahora") && modal.includes("reconnectNow"));

// Configuración reutiliza la misma resolución (con forcePicker para re-elegir).
check("config usa resolveScalePort con forcePicker", config.includes("resolveScalePort({ vendorId:") && config.includes("forcePicker"));

console.log(failures === 0 ? "\nSCALE-READER OK" : `\nSCALE-READER FALLA (${failures})`);
process.exit(failures === 0 ? 0 : 1);
