/**
 * Empaqueta dist/win-unpacked en dist/portal-print-agent.zip.
 *
 * - Crea la carpeta interna "Portal Print Agent/" (al extraer queda con nombre).
 * - Recorta locales/ a es/en (reduce ~269MB -> ~220MB).
 * - Usa tar (bsdtar de Windows 10+), sin dependencias nuevas.
 * - Imprime tamaño y MD5 del zip final.
 *
 * Uso: node scripts/package-zip.mjs   (desde services/print-agent)
 *   → dist/win-unpacked → dist/portal-print-agent.zip
 * Con args (build legacy Win7): node scripts/package-zip.mjs <dir-unpacked> <zip>
 *   → ej. dist-win7/win-unpacked → dist-win7/portal-print-agent-win7-x64.zip
 *   (el zip sale junto a la carpeta, con la misma carpeta interna).
 */
import { execFileSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, readdirSync, rmSync, statSync, createReadStream, openSync, readSync, closeSync } from "node:fs";
import { createHash } from "node:crypto";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const DIR = dirname(fileURLToPath(import.meta.url));
const ROOT = join(DIR, "..");
// Sin args: comportamiento histórico. Con args: <dir-unpacked> <nombre-zip>
// (rutas relativas a ROOT; el zip queda junto a la carpeta de entrada).
const SRC = process.argv[2] ? join(ROOT, process.argv[2]) : join(ROOT, "dist", "win-unpacked");
const OUT_DIR = dirname(SRC);
const OUT_NAME = process.argv[3] || "portal-print-agent.zip";
const STAGING = join(OUT_DIR, "Portal Print Agent");
const OUT = join(OUT_DIR, OUT_NAME);

const KEEP_LOCALES = new Set(["es", "es-419", "en", "en-US", "en-GB"]);

function md5File(filePath) {
  return new Promise((resolve, reject) => {
    const hash = createHash("md5");
    createReadStream(filePath)
      .on("data", (chunk) => hash.update(chunk))
      .on("error", reject)
      .on("end", () => resolve(hash.digest("hex")));
  });
}

function trimLocales() {
  const localesDir = join(STAGING, "locales");
  if (!existsSync(localesDir)) return;
  for (const name of readdirSync(localesDir)) {
    const base = name.replace(/\.pak$/i, "");
    if (!KEEP_LOCALES.has(base)) {
      rmSync(join(localesDir, name), { recursive: true, force: true });
    }
  }
  const kept = readdirSync(localesDir).map((n) => n.replace(/\.pak$/i, ""));
  console.log(`locales recortados a: ${kept.join(", ")}`);
}

async function main() {
  if (!existsSync(SRC)) {
    console.error(`No existe ${SRC}. Corré primero el build (npm run build:win o build:win7)`);
    process.exit(1);
  }

  rmSync(STAGING, { recursive: true, force: true });
  rmSync(OUT, { force: true });
  mkdirSync(STAGING, { recursive: true });

  cpSync(SRC, STAGING, { recursive: true });
  trimLocales();

  // bsdtar de Windows crea .zip con -a (extensión .zip => compresor zip).
  // OJO 1: hay que llamar al bsdtar del sistema por ruta absoluta: si `tar`
  // se resuelve por PATH puede caer en el GNU tar de Git-for-Windows, que
  // genera un TAR sin comprimir (empieza con el nombre de la carpeta y
  // termina en ceros) aunque el archivo se llame .zip.
  // OJO 2: bsdtar interpreta "C:\..." del -f como host remoto ("C:"); por eso
  // se corre con cwd=directorio del zip y rutas relativas (mismo layout:
  // carpeta superior "Portal Print Agent/").
  const tarBin =
    process.platform === "win32"
      ? join(process.env.SystemRoot || "C:\\Windows", "System32", "tar.exe")
      : "tar";
  execFileSync(tarBin, ["-a", "-c", "-f", OUT_NAME, "Portal Print Agent"], {
    stdio: "inherit",
    cwd: OUT_DIR,
  });

  // Validación: el .zip tiene que abrir (firma PK + listado legible).
  // Si tar generó un TAR plano, esto falla ANTES de publicar basura.
  const fd = openSync(OUT, "r");
  try {
    const magic = Buffer.alloc(2);
    if (readSync(fd, magic, 0, 2, 0) !== 2 || magic.toString("latin1") !== "PK") {
      console.error("El archivo generado no es un ZIP válido (firma PK ausente).");
      process.exit(1);
    }
  } finally {
    closeSync(fd);
  }
  execFileSync(tarBin, ["-tf", OUT_NAME], {
    stdio: "ignore",
    cwd: OUT_DIR,
  });

  rmSync(STAGING, { recursive: true, force: true });

  const size = statSync(OUT).size;
  console.log(`zip generado: ${OUT}`);
  console.log(`tamaño: ${(size / 1e6).toFixed(1)} MB (${size} bytes)`);
  console.log(`md5: ${await md5File(OUT)}`);
}

await main();