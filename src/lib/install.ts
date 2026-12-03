// "Install the app" support. Chrome/Edge/Samsung fire beforeinstallprompt once, early, so it is caught
// as soon as this module loads (imported from main.tsx) and kept until the invitation asks for it.
// iPhone/iPad Safari has no such event: there the invitation shows the "Add to Home Screen" steps instead.

interface InstallEvent extends Event { prompt(): Promise<void>; userChoice: Promise<{ outcome: "accepted" | "dismissed" }> }

let deferred: InstallEvent | null = null;
const listeners = new Set<() => void>();

if (typeof window !== "undefined") {
  window.addEventListener("beforeinstallprompt", (e) => {
    e.preventDefault();               // keep the browser's own mini-bar away; our invitation decides when
    deferred = e as InstallEvent;
    listeners.forEach((f) => f());
  });
  window.addEventListener("appinstalled", () => { deferred = null; listeners.forEach((f) => f()); });
}

export const canPrompt = () => deferred !== null;
export const onInstallChange = (f: () => void) => { listeners.add(f); return () => { listeners.delete(f); }; };

export function isStandalone() {
  return window.matchMedia?.("(display-mode: standalone)").matches || (navigator as unknown as { standalone?: boolean }).standalone === true;
}

export function isIos() {
  const ua = navigator.userAgent;
  return /iPhone|iPad|iPod/.test(ua) || (ua.includes("Macintosh") && navigator.maxTouchPoints > 1);
}

/** shows the browser's install dialog; true = the user installed */
export async function promptInstall(): Promise<boolean> {
  if (!deferred) return false;
  const e = deferred; deferred = null;
  await e.prompt();
  const { outcome } = await e.userChoice;
  return outcome === "accepted";
}
