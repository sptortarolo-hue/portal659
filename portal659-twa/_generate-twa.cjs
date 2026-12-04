const path = require("path");
const fs = require("fs");
const crypto = require("crypto");
const core = require("C:/Users/IPS/AppData/Roaming/npm/node_modules/@bubblewrap/cli/node_modules/@bubblewrap/core");

const targetDirectory = process.cwd();
const manifestFile = path.join(targetDirectory, "twa-manifest.json");

(async () => {
  const twaManifest = await core.TwaManifest.fromFile(manifestFile);
  const twaGenerator = new core.TwaGenerator();
  const log = new core.ConsoleLog("Generating TWA");
  const progress = () => {};
  if (fs.existsSync(targetDirectory)) {
    await twaGenerator.removeTwaProject(targetDirectory);
  }
  await twaGenerator.createTwaProject(targetDirectory, twaManifest, log, progress);

  // Bubblewrap no agrega CAMERA por sí mismo. Sin android.permission.CAMERA,
  // Android no muestra la opción de Cámara de la app (ni del sitio) y
  // getUserMedia() rechaza SIEMPRE con NotAllowedError dentro de la TWA
  // ("La cámara está bloqueada para este sitio", sin opción para permitir).
  // Portal 659 usa la cámara para escanear códigos de barras (Alta rápida /
  // Mostrador) y sacar fotos, así que declaramos el permiso. El runtime
  // request lo hace el motor de Chrome/Trusted Web Activity. Cámara NO es
  // obligatoria para instalar la app.
  const androidManifestPath = path.join(targetDirectory, "app", "src", "main", "AndroidManifest.xml");
  try {
    let androidManifest = await fs.promises.readFile(androidManifestPath, "utf8");
    if (!androidManifest.includes("android.permission.CAMERA")) {
      const usesCamera = '    <uses-permission android:name="android.permission.CAMERA"/>\n';
      const usesFeature = '    <uses-feature android:name="android.hardware.camera" android:required="false"/>\n';
      androidManifest = androidManifest.replace(
        /(<manifest[^>]*>\s*\n)/,
        "$1\n" + usesCamera + usesFeature
      );
      await fs.promises.writeFile(androidManifestPath, androidManifest);
    }
  } catch (e) {
    console.warn("CAMERA_PATCH_WARN", e && e.message ? e.message : e);
  }

  const manifestContents = await fs.promises.readFile(manifestFile);
  const sum = crypto.createHash("sha1").update(manifestContents).digest("hex");
  await fs.promises.writeFile(path.join(targetDirectory, "manifest-checksum.txt"), sum);
  console.log("PROJECT_GENERATED checksum=" + sum);
})().catch((e) => {
  console.error("GEN_ERROR", e);
  process.exit(1);
});