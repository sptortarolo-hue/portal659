/** MENU EXPERIENCE hero video. Direct MP4/WebM + YouTube + Vimeo. Client-safe. */
export type MxVideo = { kind: "direct" | "youtube" | "vimeo"; src: string; embed: string | null; id: string | null };

export function resolveMxVideo(raw: string | null | undefined): MxVideo | null {
  if (!raw || typeof raw !== "string") return null;
  const url = raw.trim();
  if (!/^https?:\/\//i.test(url)) {
    // /uploads/... directo
    if (url.startsWith("/uploads/")) return { kind: "direct", src: url, embed: null, id: null };
    return null;
  }
  // YouTube
  let u: URL;
  try { u = new URL(url); } catch { return null; }
  const host = u.hostname.replace(/^www\./, "").toLowerCase();
  let ytId: string | null = null;
  if (host === "youtu.be") ytId = u.pathname.split("/").filter(Boolean)[0] ?? null;
  else if (host.endsWith("youtube.com") || host.endsWith("youtube-nocookie.com")) {
    if (u.pathname.startsWith("/embed/")) ytId = u.pathname.split("/")[2] ?? null;
    else if (u.pathname.startsWith("/shorts/")) ytId = u.pathname.split("/")[2] ?? null;
    else ytId = u.searchParams.get("v");
  }
  if (ytId && /^[\w-]{6,20}$/.test(ytId)) {
    const q = `autoplay=1&mute=1&loop=1&controls=0&playsinline=1&rel=0&modestbranding=1&playlist=${encodeURIComponent(ytId)}`;
    return { kind: "youtube", src: url, embed: `https://www.youtube-nocookie.com/embed/${encodeURIComponent(ytId)}?${q}`, id: ytId };
  }
  // Vimeo
  if (host.endsWith("vimeo.com")) {
    const id = u.pathname.split("/").filter(Boolean).find((p) => /^\d+$/.test(p)) ?? null;
    if (id) return { kind: "vimeo", src: url, embed: `https://player.vimeo.com/video/${id}?autoplay=1&muted=1&loop=1&background=1`, id };
  }
  // Vimeo player ya
  if (host.endsWith("player.vimeo.com")) {
    const id = u.pathname.split("/").filter(Boolean).find((p) => /^\d+$/.test(p)) ?? null;
    return { kind: "vimeo", src: url, embed: url.includes("?") ? url + "&autoplay=1&muted=1&loop=1" : url + "?autoplay=1&muted=1&loop=1", id };
  }
  // video directo
  return { kind: "direct", src: url, embed: null, id: null };
}
