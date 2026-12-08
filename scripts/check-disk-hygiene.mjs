/**
 * Verificación estática de la higiene de disco del VPS (incidentes sep/dic-2026).
 * Correr: node scripts/check-disk-hygiene.mjs
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";

const root = process.cwd();
const read = (p) => readFileSync(join(root, p), "utf8");
const deploy = read(".github/workflows/deploy.yml");
const monitor = read("scripts/health-monitor.sh");
const panel = read("src/app/admin/monitor/page.tsx");
const logrotate = read("scripts/portal659-logrotate.conf");

const checks = [
  ["deploy: image prune -a", deploy.includes("docker image prune -a -f")],
  // El prune va SIN `--filter until`: con varios deploys por hora todo el cache
  // tiene minutos de vida y el filtro matcheaba 0 B mientras crecía (12,88 GB).
  // Verificado en el VPS 08-dic-2026: `-a -f` a secas es lo que libera.
  ["deploy: builder prune -a SIN filtro", /docker builder prune -a -f(?! --filter)/.test(deploy)],
  ["deploy: buildx prune (builder alterno)", /docker buildx prune --all -f(?! --filter)/.test(deploy)],
  ["deploy: NINGÚN prune con until", !deploy.includes("prune") || !/--filter until=/.test(deploy)],
  ["deploy: salida del builder prune visible (sin 2>/dev/null)", !/docker builder prune[^\n]*2>\/dev\/null/.test(deploy)],
  ["deploy: journald SystemMaxUse=300M", deploy.includes("SystemMaxUse=300M")],
  ["deploy: journalctl vacuum ahora", deploy.includes("journalctl --vacuum-size=300M")],
  ["deploy: apt clean", deploy.includes("apt-get clean")],
  ["deploy: instala logrotate del host", deploy.includes("/etc/logrotate.d/portal659")],
  ["deploy: NUNCA system prune --volumes", !/docker\s+system\s+prune[^\n]*--volumes/.test(deploy)],
  ["monitor: parser con base decimal", monitor.includes("to_mb_dec") && monitor.includes("1000000000 / 1048576")],
  ["monitor: dedup ANTES del head -12", /awk -F'\\t' '!seen\[\$2\]\+\+' \| sort -rn \| head -12/.test(monitor)],
  ["monitor: volúmenes ordenados", /grep -v '\/var\/lib\/docker\/volumes\$' \| sort -rn \| head -8/.test(monitor)],
  ["monitor: disk_hot_pct exportado", monitor.includes('"disk_hot_pct": $DISK_HOT_PCT')],
  ["panel: label viejo 'todas sus capas' eliminado", !panel.includes("Docker (todas sus capas)")],
  ["panel: chip engañoso 'Recuperable con prune' eliminado", !panel.includes("Recuperable con prune")],
  ["panel: containerd etiquetado", panel.includes("Containerd (capas + cache de Docker)")],
  ["panel: aviso de datos viejos", panel.includes("desactualizado")],
  ["logrotate: 3 archivos cubiertos", ["/var/log/portal659-cron.log", "errors.log", "forensics-*.log"].every((p) => logrotate.includes(p))],
];

let bad = 0;
for (const [name, ok] of checks) {
  console.log(`${ok ? "ok  " : "FAIL"} ${name}`);
  if (!ok) bad++;
}
if (bad) {
  console.error(`${bad}/${checks.length} invariantes fallaron`);
  process.exit(1);
}
console.log(`${checks.length}/${checks.length} invariantes OK`);
