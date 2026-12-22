/**
 * Imprimantes Zebra.
 *
 * - Navigateur : client Zebra Browser Print (service local installé par Zebra). Points
 *   d'accès : /available, /default, /write, /read sur http://127.0.0.1:9100 ou https://127.0.0.1:9101.
 * - Application de bureau : en plus, envoi direct sans Browser Print (crate Rust
 *   `mlz-printer`) aux imprimantes réseau (TCP, port 9100) ajoutées par leur adresse et
 *   aux imprimantes du système (file Windows / CUPS en mode brut). Ces imprimantes ont
 *   `provider: 'mlz-native'` ; leur `uid` est `tcp://hôte:port` ou `spool://nom`.
 */
import { guessLang } from './printLang/detect';
import { diagnose, type Diagnosis, type ProbeOptions, type ProbeTransport } from './printLang/probe';
import type { PrintLang } from './printLang/encode';
import { prefGet, prefSet } from './storage';
import { isDesktop, nativePrinters, type SystemPrinter } from './platform';

export interface ZebraDevice {
  name: string;
  uid: string;
  connection: string;
  deviceType: string;
  provider?: string;
  manufacturer?: string;
  version?: number;
}

export interface PrinterSettings {
  /** Langage d'impression ; absent = détection automatique */
  lang?: PrintLang;
  /** langage choisi à la main : le diagnostic ne le remplace pas */
  langManual?: boolean;
  /** EPL : bit à 1 = noir (certaines émulations) */
  invert?: boolean;
  /** EPL, DP, IPL : image retournée de 180° */
  flip?: boolean;
  darkness?: number;
  speed?: number;
  dpi?: number;
  widthDots?: number;
  lengthDots?: number;
  model?: string;
}

export interface PrinterStatus {
  ok: boolean;
  paperOut: boolean;
  paused: boolean;
  headOpen: boolean;
  ribbonOut: boolean;
  raw: string;
}

const BASES = ['http://127.0.0.1:9100', 'https://127.0.0.1:9101'];
let base: string | null = null;

async function fetchT(url: string, init: RequestInit = {}, ms = 2500) {
  const ctl = new AbortController();
  const tm = setTimeout(() => ctl.abort(), ms);
  try {
    return await fetch(url, { ...init, signal: ctl.signal });
  } finally {
    clearTimeout(tm);
  }
}

async function call(path: string, init?: RequestInit, ms?: number): Promise<Response> {
  const list = base ? [base, ...BASES.filter((b) => b !== base)] : BASES;
  let lastErr: unknown;
  for (const b of list) {
    try {
      const r = await fetchT(b + path, init, ms);
      base = b;
      return r;
    } catch (e) {
      lastErr = e;
    }
  }
  throw lastErr ?? new Error('Browser Print indisponible');
}

export class BrowserPrintMissing extends Error {}

// ---------- imprimantes directes (application de bureau) ----------

export const NATIVE_PROVIDER = 'mlz-native';
export const isNative = (d: ZebraDevice) => d.provider === NATIVE_PROVIDER;
/** imprimante du système : écriture seule, l'état ne peut pas être lu */
export const isSpool = (d: ZebraDevice) => isNative(d) && d.uid.startsWith('spool://');

export interface NetworkPrinter {
  name: string;
  host: string;
  port: number;
}

const NET_KEY = 'zebra.network';
export const networkPrinters = () => prefGet<NetworkPrinter[]>(NET_KEY, []);
const hostPart = (h: string) => (h.includes(':') ? `[${h}]` : h);
export const networkUid = (p: Pick<NetworkPrinter, 'host' | 'port'>) => `tcp://${hostPart(p.host)}:${p.port}`;

export function networkDevice(p: NetworkPrinter): ZebraDevice {
  return { name: p.name || `${p.host}:${p.port}`, uid: networkUid(p), connection: 'network', deviceType: 'printer', provider: NATIVE_PROVIDER };
}

export function spoolDevice(p: SystemPrinter): ZebraDevice {
  return { name: p.name, uid: p.uid, connection: 'system', deviceType: 'printer', provider: NATIVE_PROVIDER };
}

/**
 * Adresse saisie → hôte et port : « 192.168.1.50 », « zebra.local:6101 »,
 * « fe80::1 », « [fe80::1]:9100 ». Port par défaut : 9100. null si invalide.
 */
export function parseNetworkAddress(input: string): { host: string; port: number } | null {
  const s = input.trim().replace(/^tcp:\/\//i, '').replace(/\/+$/, '');
  let host = s;
  let port = 9100;
  const v6 = /^\[([0-9a-f:.]+)\](?::(\d+))?$/i.exec(s);
  if (v6) {
    host = v6[1];
    if (v6[2]) port = +v6[2];
  } else if ((s.match(/:/g) ?? []).length === 1) {
    const i = s.indexOf(':');
    host = s.slice(0, i);
    if (!/^\d+$/.test(s.slice(i + 1))) return null;
    port = +s.slice(i + 1);
  }
  if (!host || !/^[a-z0-9._:-]+$/i.test(host) || host.length > 253) return null;
  if (!Number.isInteger(port) || port < 1 || port > 65535) return null;
  return { host, port };
}

/** Ajoute (ou renomme) une imprimante réseau ; lève une erreur si l'adresse est invalide. */
export function addNetworkPrinter(name: string, address: string): ZebraDevice {
  const a = parseNetworkAddress(address);
  if (!a) throw new Error('Adresse invalide');
  const p: NetworkPrinter = { name: name.trim(), ...a };
  const list = networkPrinters().filter((x) => networkUid(x) !== networkUid(p));
  prefSet(NET_KEY, [...list, p]);
  return networkDevice(p);
}

export function removeNetworkPrinter(uid: string) {
  prefSet(
    NET_KEY,
    networkPrinters().filter((x) => networkUid(x) !== uid),
  );
  if (lastPrinter()?.uid === uid) rememberPrinter(null);
}

// ---------- Browser Print (et choix selon la plateforme) ----------

export async function isAvailable(): Promise<boolean> {
  if (isDesktop()) return true;
  try {
    await call('/default?type=printer', undefined, 1500);
    return true;
  } catch {
    return false;
  }
}

export async function getDefaultPrinter(): Promise<ZebraDevice | null> {
  if (isDesktop()) {
    // Browser Print reste utilisable s'il est installé ; sinon, première imprimante réseau
    const bp = await browserPrintDefault().catch(() => null);
    const net = networkPrinters()[0];
    return bp ?? (net ? networkDevice(net) : null);
  }
  return browserPrintDefault();
}

async function browserPrintDefault(): Promise<ZebraDevice | null> {
  try {
    const r = await call('/default?type=printer');
    const txt = await r.text();
    if (!txt.trim()) return null;
    return JSON.parse(txt) as ZebraDevice;
  } catch {
    throw new BrowserPrintMissing();
  }
}

export async function listPrinters(): Promise<ZebraDevice[]> {
  if (isDesktop()) {
    const [sys, bp] = await Promise.all([nativePrinters.system().catch(() => [] as SystemPrinter[]), browserPrintList(2500).catch(() => [] as ZebraDevice[])]);
    const all = [...networkPrinters().map(networkDevice), ...sys.map(spoolDevice), ...bp];
    return all.filter((d, i) => all.findIndex((x) => x.uid === d.uid) === i);
  }
  return browserPrintList();
}

async function browserPrintList(ms = 6000): Promise<ZebraDevice[]> {
  try {
    const r = await call('/available', undefined, ms);
    const j = await r.json();
    return ((j.printer || []) as ZebraDevice[]).filter(Boolean);
  } catch {
    throw new BrowserPrintMissing();
  }
}

/** Envoi binaire impossible sans l'application de bureau */
export class BinaryNotSupported extends Error {}

/**
 * Envoie des données à l'imprimante. `binary` : un caractère = un octet (images EPL et DP),
 * possible seulement en envoi direct (application de bureau).
 */
export async function write(device: ZebraDevice, data: string, ms = 20000, binary = false): Promise<void> {
  if (isNative(device)) return nativePrinters.write(device.uid, data, ms, binary);
  if (binary && /[\x80-\xff]/.test(data)) throw new BinaryNotSupported('Ce langage envoie des images binaires : utilisez l’application de bureau (envoi direct).');
  const r = await call('/write', { method: 'POST', body: JSON.stringify({ device, data }), headers: { 'Content-Type': 'text/plain;charset=UTF-8' } }, ms);
  if (!r.ok) throw new Error('Erreur d’envoi (' + r.status + ')');
}

/** Aucune imprimante mémorisée ni par défaut dans Browser Print */
export class NoPrinterSelected extends Error {}

/** Imprimante à utiliser : la dernière choisie, sinon celle par défaut de Browser Print. */
export async function resolvePrinter(): Promise<ZebraDevice> {
  const dev = lastPrinter() ?? (await getDefaultPrinter());
  if (!dev) throw new NoPrinterSelected();
  return dev;
}

/**
 * Envoie un programme ZPL tel quel (aucun préambule de réglages, aucune réécriture) :
 * étiquettes transporteur importées. Délai d'envoi proportionnel à la taille.
 */
export async function sendRaw(data: string): Promise<ZebraDevice> {
  const dev = await resolvePrinter();
  await write(dev, data, Math.max(20000, Math.ceil(data.length / 20000) * 1000));
  return dev;
}

export async function read(device: ZebraDevice): Promise<string> {
  // envoi direct : la réponse est lue par query()
  if (isNative(device)) return '';
  const r = await call('/read', { method: 'POST', body: JSON.stringify({ device }), headers: { 'Content-Type': 'text/plain;charset=UTF-8' } }, 5000);
  return r.text();
}

/** Envoie une commande puis lit la réponse (plusieurs tentatives) */
export async function query(device: ZebraDevice, cmd: string, tries = 6): Promise<string> {
  if (isSpool(device)) return '';
  // réseau direct : écriture et lecture sur la même connexion (fin de réponse au silence)
  if (isNative(device)) return nativePrinters.query(device.uid, cmd, 1500 + tries * 250);
  await write(device, cmd);
  let acc = '';
  for (let i = 0; i < tries; i++) {
    await new Promise((r) => setTimeout(r, 250));
    const part = await read(device).catch(() => '');
    acc += part;
    if (acc && !part) break;
  }
  return acc;
}

export function parseHostStatus(raw: string): PrinterStatus {
  // ~HS : chaîne 1 = aaa,b,c,... (b = papier épuisé, c = pause) ; chaîne 2 = mmm,n,o,p,... (o = tête ouverte, p = ruban épuisé)
  const lines = raw
    .split(/[\x02\x03\r\n]+/)
    .map((s) => s.trim())
    .filter(Boolean);
  const f1 = (lines[0] || '').split(',');
  const f2 = (lines[1] || '').split(',');
  const paperOut = f1[1] === '1';
  const paused = f1[2] === '1';
  const headOpen = f2[2] === '1';
  const ribbonOut = f2[3] === '1';
  return { ok: !paperOut && !paused && !headOpen && !ribbonOut && lines.length > 0, paperOut, paused, headOpen, ribbonOut, raw };
}

export async function getStatus(device: ZebraDevice): Promise<PrinterStatus> {
  return parseHostStatus(await query(device, '~HS'));
}

/**
 * Réponse ~HS exploitable : au moins les deux premières chaînes, chacune avec assez de
 * champs. Sinon (réponse vide ou tronquée — Browser Print ne relaie pas toujours la
 * lecture), l'état est « inconnu » : on ne conclut ni « prête » ni « en erreur ».
 */
export function isStatusReadable(s: PrinterStatus): boolean {
  const lines = s.raw
    .split(/[\x02\x03\r\n]+/)
    .map((x) => x.trim())
    .filter(Boolean);
  return lines.length >= 2 && lines[0].split(',').length >= 3 && lines[1].split(',').length >= 4;
}

/** Problèmes signalés par ~HS, en clair (textes français, à passer par t()) */
export function statusProblems(s: PrinterStatus): string[] {
  const out: string[] = [];
  if (s.paperOut) out.push('Plus de papier');
  if (s.ribbonOut) out.push('Plus de ruban');
  if (s.headOpen) out.push('Tête ouverte');
  if (s.paused) out.push('En pause');
  return out;
}

export type Readiness =
  | { state: 'ready'; status: PrinterStatus }
  /** l'imprimante signale un problème (problems : textes français) */
  | { state: 'notReady'; status: PrinterStatus; problems: string[] }
  /**
   * état illisible : pas de réponse exploitable à ~HS. `unsupported` : l'imprimante ne
   * peut pas être interrogée (file d'impression du système) — l'envoi se fait sans demander.
   */
  | { state: 'unknown'; error?: string; unsupported?: boolean };

/**
 * Vérifie que l'imprimante est prête (~HS). Ne lève pas : une erreur de lecture donne
 * « unknown ». Seuls les indicateurs documentés de ~HS sont utilisés (papier, pause,
 * tête ouverte, ruban) ; aucun autre état n'est déduit.
 */
export async function checkReady(device: ZebraDevice): Promise<Readiness> {
  if (isSpool(device)) return { state: 'unknown', unsupported: true };
  let status: PrinterStatus;
  try {
    status = await getStatus(device);
  } catch (e) {
    return { state: 'unknown', error: (e as Error)?.message || String(e) };
  }
  if (!isStatusReadable(status)) return { state: 'unknown' };
  const problems = statusProblems(status);
  return problems.length ? { state: 'notReady', status, problems } : { state: 'ready', status };
}

export function parseSettings(hi: string, hh: string): PrinterSettings {
  const s: PrinterSettings = {};
  const dm = /(\d{3})\s*dpi/i.exec(hi) || /(\d{3})\s*DPI/.exec(hh);
  if (dm) s.dpi = +dm[1];
  const model = hi.replace(/[\x02\x03]/g, '').split(',')[0]?.trim();
  if (model) s.model = model;
  const num = (re: RegExp) => {
    const m = re.exec(hh);
    return m ? parseFloat(m[1]) : undefined;
  };
  s.darkness = num(/([+-]?\d+(?:\.\d+)?)\s+DARKNESS/i);
  s.speed = num(/(\d+(?:\.\d+)?)\s*IPS\s+PRINT SPEED/i);
  s.widthDots = num(/(\d+)\s+PRINT WIDTH/i);
  s.lengthDots = num(/(\d+)\s+LABEL LENGTH/i);
  if (!s.dpi) {
    const r = /(\d+)\s*DOTS\/MM|(\d+)\s*DPMM/i.exec(hh);
    if (r) s.dpi = Math.round(+(r[1] || r[2]) * 25.4);
  }
  return s;
}

export async function readSettings(device: ZebraDevice): Promise<PrinterSettings> {
  const hi = await query(device, '~HI').catch(() => '');
  const hh = await query(device, '^XA^HH^XZ', 10).catch(() => '');
  return parseSettings(hi, hh);
}

export function settingsZpl(s: PrinterSettings): string {
  let z = '';
  if (s.darkness != null) z += `~SD${String(Math.max(0, Math.min(30, Math.round(s.darkness)))).padStart(2, '0')}`;
  if (s.speed != null) z += `^XA^PR${Math.max(1, Math.min(14, Math.round(s.speed)))}^XZ`;
  return z;
}

const key = (d: ZebraDevice) => 'zebra.settings.' + (d.uid || d.name);
const nameKey = (d: ZebraDevice) => 'zebra.lang.' + d.name.trim().toLowerCase();

/**
 * Réglages mémorisés de l'imprimante. Adresse ou identifiant inconnu (nouvelle IP donnée par
 * la box, pilote réinstallé) : le langage est repris de l'imprimante du même nom.
 */
export function savedSettings(d: ZebraDevice): PrinterSettings {
  return prefGet<PrinterSettings | null>(key(d), null) ?? prefGet<PrinterSettings>(nameKey(d), {});
}
export function saveSettings(d: ZebraDevice, s: PrinterSettings) {
  prefSet(key(d), s);
  prefSet(nameKey(d), { lang: s.lang, langManual: s.langManual, flip: s.flip, invert: s.invert });
}

/** Langage deviné d'après le nom, le fabricant et le modèle (ZPL faute d'indice). */
export const guessedLang = (d: ZebraDevice, s: PrinterSettings = savedSettings(d)): PrintLang =>
  guessLang(d.name, d.manufacturer, s.model) ?? 'zpl';

/** Langage d'impression : choisi pour l'imprimante, sinon deviné. */
export function printerLang(d: ZebraDevice): PrintLang {
  const s = savedSettings(d);
  return s.lang ?? guessedLang(d, s);
}

/** Moyens d'interroger l'imprimante pour le diagnostic (aucun pour une file système). */
export function probeTransport(d: ZebraDevice): ProbeTransport {
  if (isSpool(d)) return {};
  if (isNative(d))
    return {
      ping: () => nativePrinters.ping(d.uid, 2500),
      query: (cmd, ms) => nativePrinters.query(d.uid, cmd, ms),
      http: () => nativePrinters.http(d.uid, 3000),
    };
  // Browser Print : ni test de connexion ni page web ; lecture par /read
  return { query: (cmd, ms) => query(d, cmd, Math.max(2, Math.round(ms / 250))) };
}

/** Diagnostic complet : en ligne, langage accepté, modèle, état, support. */
export function diagnosePrinter(d: ZebraDevice, o?: ProbeOptions): Promise<Diagnosis> {
  const s = savedSettings(d);
  return diagnose(probeTransport(d), { name: d.name, manufacturer: d.manufacturer, model: s.model, lang: s.lang }, o);
}

export type OnlineState = { state: 'online' | 'offline' | 'unreachable' | 'unknown'; ms?: number; message?: string };

/**
 * L'imprimante est-elle en ligne ? Réseau direct : connexion seule (rien n'est envoyé ni
 * imprimé). Browser Print : réponse à ~HS. File du système : inconnu.
 */
export async function checkOnline(d: ZebraDevice): Promise<OnlineState> {
  if (isSpool(d)) return { state: 'unknown' };
  if (isNative(d)) {
    const p = await nativePrinters.ping(d.uid, 2500).catch((e: unknown) => ({ online: false, ms: 0, reason: 'error' as const, message: String((e as Error)?.message ?? e) }));
    return { state: p.online ? 'online' : p.reason === 'refused' ? 'offline' : p.reason === 'error' ? 'unknown' : 'unreachable', ms: p.ms, message: p.message };
  }
  const r = await query(d, '~HS', 3).catch(() => '');
  return { state: r.trim() ? 'online' : 'unknown' };
}
export const lastPrinter = () => prefGet<ZebraDevice | null>('zebra.last', null);
export const rememberPrinter = (d: ZebraDevice | null) => prefSet('zebra.last', d);

export const BROWSER_PRINT_URL = 'https://www.zebra.com/us/en/support-downloads/software/printer-software/browser-print.html';
