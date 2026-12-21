/**
 * Plateforme d'exécution : navigateur (site, PWA) ou application de bureau (Tauri,
 * `src-tauri/`). Le reste du code ne teste jamais Tauri directement : il passe par ici.
 *
 * Dans l'application, les fonctions natives sont appelées par `invoke` (commandes Rust de
 * `src-tauri/src/lib.rs`). Les modules `@tauri-apps/*` sont chargés à la demande : la
 * version web n'en télécharge rien.
 */

/** Vrai dans l'application de bureau. */
export function isDesktop(): boolean {
  return typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;
}

type InvokeArgs = Record<string, unknown> | ArrayBuffer | Uint8Array;

/** Appelle une commande native (application de bureau uniquement). */
export async function invokeNative<T>(cmd: string, args?: InvokeArgs, headers?: Record<string, string>): Promise<T> {
  if (!isDesktop()) throw new Error('Fonction réservée à l’application de bureau');
  const { invoke } = await import('@tauri-apps/api/core');
  try {
    return await invoke<T>(cmd, args, headers ? { headers } : undefined);
  } catch (e) {
    // les commandes Rust renvoient leurs erreurs sous forme de texte
    throw e instanceof Error ? e : new Error(String(e));
  }
}

/** Imprimante déclarée dans le système (Windows, CUPS). */
export interface SystemPrinter {
  name: string;
  uid: string;
  isDefault: boolean;
}

export interface NativePing {
  online: boolean;
  ms: number;
  reason?: 'refused' | 'timeout' | 'unresolved' | 'error';
  message?: string;
}

export const nativePrinters = {
  system: () => invokeNative<SystemPrinter[]>('printers_system'),
  /** `binary` : un caractère = un octet (U+0000 à U+00FF), pour les images EPL et DP. */
  write: (uid: string, data: string, timeoutMs?: number, binary?: boolean) =>
    invokeNative<void>('printer_write', { uid, data, timeoutMs, binary: binary || undefined }),
  query: (uid: string, cmd: string, timeoutMs?: number) => invokeNative<string>('printer_query', { uid, cmd, timeoutMs }),
  /** connexion seule : l'imprimante est-elle en ligne ? */
  ping: (uid: string, timeoutMs?: number) => invokeNative<NativePing>('printer_ping', { uid, timeoutMs }),
  /** page d'accueil web de l'imprimante (port 80) */
  http: (uid: string, timeoutMs?: number) => invokeNative<string>('printer_http', { uid, timeoutMs }),
};

/**
 * Enregistre un fichier avec la boîte « Enregistrer sous » du système. Renvoie le chemin,
 * ou null si l'utilisateur annule.
 */
export async function saveFileNative(blob: Blob, filename: string): Promise<string | null> {
  const bytes = new Uint8Array(await blob.arrayBuffer());
  return invokeNative<string | null>('save_file', bytes, { 'x-file-name': encodeURIComponent(filename) });
}

/** Ouvre un lien dans le navigateur par défaut (les nouvelles fenêtres ne s'ouvrent pas dans l'application). */
export async function openExternal(url: string): Promise<void> {
  const { openUrl } = await import('@tauri-apps/plugin-opener');
  await openUrl(url);
}

/**
 * Réglages propres à l'application de bureau, à appeler une fois au démarrage :
 * les liens externes (`target="_blank"`, `window.open`) s'ouvrent dans le navigateur.
 */
export function initDesktop() {
  if (!isDesktop()) return;
  document.documentElement.classList.add('desktop');
  const isExternal = (href: string) => /^(https?:|mailto:|tel:)/i.test(href) && !href.startsWith(location.origin);
  document.addEventListener(
    'click',
    (e) => {
      const a = (e.target as Element | null)?.closest?.('a[href]') as HTMLAnchorElement | null;
      if (!a || a.hasAttribute('download') || !isExternal(a.href)) return;
      e.preventDefault();
      openExternal(a.href).catch(() => undefined);
    },
    true,
  );
  const open = window.open.bind(window);
  window.open = (url?: string | URL, target?: string, features?: string) => {
    const href = url ? String(url) : '';
    if (href && isExternal(href)) {
      openExternal(href).catch(() => undefined);
      return null;
    }
    return open(url, target, features);
  };
}
