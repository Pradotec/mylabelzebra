/**
 * Banc d'essai réseau : de fausses imprimantes TCP (ZPL, EPL, DP, IPL, muette, en veille,
 * port fermé) et un faux serveur web, interrogées par un transport TCP réel qui se
 * comporte comme l'envoi direct de l'application (connexion par requête, fin de réponse
 * au silence).
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import net from 'node:net';
import http from 'node:http';
import { diagnose, parseDp, parseEplUq, parseIplEnq, parseZplHh, parseZplHi, parseZplHs, reachLabel, webTitle, type ProbeTransport } from './probe';

type Behaviour = (input: string, reply: (s: string) => void, sock: net.Socket) => void;

interface Sim {
  port: number;
  received: string[];
  close: () => Promise<void>;
}

const HS_OK = '\x02030,0,0,1245,000,0,0,0,000,0,0,0\x03\r\n\x02000,0,0,0,0,2,4,0,00000000,1,000\x03\r\n\x021234,0\x03\r\n';
const HS_PAUSED_NO_PAPER = '\x02030,1,1,1245,000,0,0,0,000,0,0,0\x03\r\n\x02000,0,0,0,0,2,4,0,00000000,1,000\x03\r\n\x021234,0\x03\r\n';
const HH = [
  '\x02',
  '  +10.0               DARKNESS',
  '  4 IPS               PRINT SPEED',
  '  TEAR OFF            PRINT MODE',
  '  GAP/NOTCH           MEDIA TYPE',
  '  DIRECT-THERMAL      PRINT METHOD',
  '  832                 PRINT WIDTH',
  '  1218                LABEL LENGTH',
  '  8 DOTS/MM           RESOLUTION',
  '\x03',
].join('\r\n');
const UQ = ['UKQ1935HLU     V4.70.1A', 'S/N: 42A000000', 'I8,A,001 rY JF WY', 'S4 D10 R016,000 ZT UN', 'q816 Q1218,25', 'Option:D,Ff', ''].join('\r\n');

const zpl =
  (hs = HS_OK): Behaviour =>
  (input, reply) => {
    if (input.includes('~HI')) reply('\x02ZD421-203dpi,V84.20.18Z,8,8192KB\x03\r\n');
    else if (input.includes('~HS')) reply(hs);
    else if (input.includes('^HH')) reply(HH);
  };
const epl =
  (printed: string[]): Behaviour =>
  (input, reply) => {
    if (/(^|\n)UQ\n/.test(input)) reply(UQ);
    // une ligne « P… » imprime en EPL : ne doit jamais arriver pendant une détection
    for (const l of input.split('\n')) if (/^P/.test(l)) printed.push(l);
  };
const ipl =
  (status = '\x11'): Behaviour =>
  (input, reply) => {
    if (input.includes('\x05')) reply(status);
  };
const dp =
  (prstat = 0): Behaviour =>
  (input, reply) => {
    if (input.includes('?VERSION$(1)')) reply('PC43t\r\n' + (input.includes('?PRSTAT') ? `${prstat}\r\n` : ''));
  };
const silent: Behaviour = () => {};

/** Fausse imprimante : la réponse arrive après 30 ms, en deux morceaux. */
function sim(b: Behaviour): Promise<Sim> {
  const received: string[] = [];
  const server = net.createServer((sock) => {
    let buf = '';
    sock.setEncoding('latin1');
    sock.on('data', (chunk: string) => {
      buf += chunk;
      received.push(chunk);
      const input = buf;
      buf = '';
      b(
        input,
        (s) =>
          setTimeout(() => {
            if (sock.destroyed) return;
            const half = Math.ceil(s.length / 2);
            sock.write(Buffer.from(s.slice(0, half), 'latin1'));
            setTimeout(() => !sock.destroyed && sock.write(Buffer.from(s.slice(half), 'latin1')), 20);
          }, 30),
        sock,
      );
    });
    sock.on('error', () => {});
  });
  return new Promise((res) =>
    server.listen(0, '127.0.0.1', () =>
      res({
        port: (server.address() as net.AddressInfo).port,
        received,
        close: () => new Promise<void>((r) => server.close(() => r())),
      }),
    ),
  );
}

/** Transport TCP réel, mêmes règles que l'envoi direct (crate mlz-printer). */
function tcp(port: number, httpPort?: number): ProbeTransport {
  return {
    ping: () =>
      new Promise((res) => {
        const t0 = Date.now();
        const s = net.connect({ host: '127.0.0.1', port });
        const timer = setTimeout(() => {
          s.destroy();
          res({ online: false, ms: Date.now() - t0, reason: 'timeout' });
        }, 1500);
        s.on('connect', () => {
          clearTimeout(timer);
          s.end();
          res({ online: true, ms: Date.now() - t0 });
        });
        s.on('error', (e: NodeJS.ErrnoException) => {
          clearTimeout(timer);
          res({ online: false, ms: Date.now() - t0, reason: e.code === 'ECONNREFUSED' ? 'refused' : 'error', message: e.message });
        });
      }),
    query: (cmd, ms) =>
      new Promise((res, rej) => {
        let out = '';
        let idle: ReturnType<typeof setTimeout> | undefined;
        const s = net.connect({ host: '127.0.0.1', port }, () => s.write(Buffer.from(cmd, 'latin1')));
        s.setEncoding('latin1');
        const done = () => {
          clearTimeout(total);
          clearTimeout(idle);
          s.destroy();
          res(out);
        };
        const total = setTimeout(done, ms);
        s.on('data', (c: string) => {
          out += c;
          clearTimeout(idle);
          idle = setTimeout(done, 150); // fin de réponse au silence
        });
        s.on('error', (e) => {
          clearTimeout(total);
          rej(e);
        });
      }),
    http: httpPort
      ? () =>
          new Promise((res) => {
            http.get({ host: '127.0.0.1', port: httpPort, path: '/' }, (r) => {
              let body = `HTTP/1.0 ${r.statusCode}\r\nServer: ${r.headers.server ?? ''}\r\n\r\n`;
              r.setEncoding('utf8');
              r.on('data', (c) => (body += c));
              r.on('end', () => res(body));
            }).on('error', () => res(''));
          })
      : undefined,
  };
}

const fast = { replyMs: 600, wakeMs: 300 };
const sims: Sim[] = [];
const start = async (b: Behaviour) => {
  const s = await sim(b);
  sims.push(s);
  return s;
};
let web: http.Server;
let webPort = 0;
beforeAll(async () => {
  web = http.createServer((_, res) => {
    res.setHeader('Server', 'Honeywell-HTTPD');
    res.end('<html><head><title>Honeywell PC43t - Web Page</title></head><body>…</body></html>');
  });
  await new Promise<void>((r) => web.listen(0, '127.0.0.1', () => r()));
  webPort = (web.address() as net.AddressInfo).port;
});
afterAll(async () => {
  await Promise.all(sims.map((s) => s.close()));
  await new Promise<void>((r) => web.close(() => r()));
});

describe('détection sur le réseau (fausses imprimantes TCP)', () => {
  it('Zebra ZPL prête : langage, modèle, micrologiciel, support', async () => {
    const s = await start(zpl());
    const d = await diagnose(tcp(s.port), { name: 'Quai 1' }, fast);
    expect(d).toMatchObject({ reach: 'online', answered: true, lang: 'zpl', best: 'zpl', source: 'reply', model: 'ZD421-203dpi', firmware: 'V84.20.18Z', ready: true, problems: [] });
    expect(d.media).toEqual({ kind: 'gap', method: 'direct', widthDots: 832, lengthDots: 1218, dpi: 203 });
    expect(reachLabel(d)).toEqual({ text: 'Prête', tone: 'ok' });
    // aucune requête d'un autre langage envoyée une fois le ZPL reconnu
    expect(d.log.map((l) => l.step)).toEqual(['ZPL ~HI', 'ZPL ~HS', 'ZPL ^HH']);
  });

  it('Zebra ZPL en pause et sans papier', async () => {
    const s = await start(zpl(HS_PAUSED_NO_PAPER));
    const d = await diagnose(tcp(s.port), {}, fast);
    expect(d.ready).toBe(false);
    expect(d.problems).toEqual(['Plus de papier', 'En pause']);
    expect(reachLabel(d).tone).toBe('warn');
  });

  it('EPL : reconnue par UQ, rien d’imprimé', async () => {
    const printed: string[] = [];
    const s = await start(epl(printed));
    const d = await diagnose(tcp(s.port), { name: 'Expédition' }, fast);
    expect(d).toMatchObject({ lang: 'epl', source: 'reply', model: 'UKQ1935HLU', firmware: 'V4.70.1A' });
    expect(d.media).toEqual({ widthDots: 816, lengthDots: 1218, kind: 'gap' });
    expect(printed).toEqual([]);
  });

  it('EPL qui ne répond pas à UQ : la requête DP n’est jamais envoyée', async () => {
    const printed: string[] = [];
    // ancienne EPL en sens unique : ne répond à rien, imprime toute ligne « P… »
    const s = await start((input, _reply, sock) => epl(printed)(input.replace(/UQ/g, ''), () => {}, sock));
    const d = await diagnose(tcp(s.port), { name: 'LP 2844' }, fast);
    expect(d.log.some((l) => l.step.startsWith('DP'))).toBe(false);
    expect(s.received.join('')).not.toMatch(/VERSION/);
    expect(d).toMatchObject({ lang: null, best: 'epl', source: 'name', answered: false });
    expect(printed).toEqual([]);
  });

  it('Honeywell Direct Protocol : modèle et état PRSTAT', async () => {
    const s = await start(dp(0));
    const d = await diagnose(tcp(s.port), { name: 'Imprimante quai' }, fast);
    expect(d).toMatchObject({ lang: 'dp', source: 'reply', model: 'PC43t', ready: true });
    const s2 = await start(dp(128 + 1));
    const d2 = await diagnose(tcp(s2.port), {}, fast);
    expect(d2.problems).toEqual(['Tête ouverte', 'Plus de papier']);
  });

  it('Intermec IPL : état par <ENQ>', async () => {
    const s = await start(ipl());
    const d = await diagnose(tcp(s.port), {}, fast);
    expect(d).toMatchObject({ lang: 'ipl', ready: true, problems: [] });
    expect(d.log.map((l) => l.step)).toEqual(['ZPL ~HI', 'IPL <ENQ>']);
    const s2 = await start(ipl('\x19'));
    expect((await diagnose(tcp(s2.port), {}, fast)).problems).toEqual(['Plus de papier']);
  });

  it('muette : en ligne mais sans réponse, langage déduit de la page web puis du nom', async () => {
    const s = await start(silent);
    const d = await diagnose(tcp(s.port, webPort), { name: 'Quai 3' }, fast);
    expect(d).toMatchObject({ reach: 'online', answered: false, lang: null, best: 'dp', source: 'web' });
    expect(d.web).toBe('Honeywell PC43t - Web Page · Honeywell-HTTPD');
    expect(reachLabel(d)).toEqual({ text: 'En ligne, sans réponse (veille ou langage muet)', tone: 'warn' });
    const d2 = await diagnose(tcp(s.port), { name: 'Intermec PF4i' }, fast);
    expect(d2).toMatchObject({ best: 'ipl', source: 'name' });
  }, 15000);

  it('en veille : muette au premier essai, répond après le délai de réveil', async () => {
    const wakeAt = Date.now() + 2000; // assez pour couvrir le premier essai complet
    let woke = false;
    const s = await start((input, reply, sock) => {
      if (!woke && Date.now() < wakeAt) return;
      woke = true;
      zpl()(input, reply, sock);
    });
    const d = await diagnose(tcp(s.port), {}, { replyMs: 600, sleep: async () => void (await new Promise((r) => setTimeout(r, Math.max(0, wakeAt - Date.now() + 50)))) });
    expect(d).toMatchObject({ reach: 'online', lang: 'zpl', wokeUp: true, ready: true });
  }, 10000);

  it('port fermé : hors ligne, aucune requête', async () => {
    const s = await sim(silent);
    await s.close();
    const d = await diagnose(tcp(s.port), { name: 'Zebra ZT410' }, fast);
    expect(d).toMatchObject({ reach: 'offline', answered: false, best: 'zpl', source: 'name', log: [] });
    expect(reachLabel(d)).toEqual({ text: 'Hors ligne (port fermé)', tone: 'err' });
  });

  it('injoignable (délai de connexion dépassé)', async () => {
    const d = await diagnose({ ping: async () => ({ online: false, ms: 2000, reason: 'timeout' }), query: async () => 'jamais' }, {}, fast);
    expect(d).toMatchObject({ reach: 'unreachable', log: [] });
    expect(reachLabel(d).text).toBe('Injoignable (éteinte ou hors réseau)');
  });

  it('sans test de connexion (Browser Print) : état inconnu tant qu’elle ne répond pas', async () => {
    const d = await diagnose({ query: async () => '' }, { name: 'ZDesigner GK420d (EPL)' }, fast);
    expect(d).toMatchObject({ reach: 'unknown', best: 'epl', source: 'name' });
    expect(reachLabel(d).text).toBe('État inconnu');
  });
});

describe('lecture des réponses', () => {
  it('ZPL', () => {
    expect(parseZplHi('\x02ZT410-300dpi,V75.20.01Z,12,8176KB\x03')).toEqual({ model: 'ZT410-300dpi', firmware: 'V75.20.01Z', dpi: 300 });
    expect(parseZplHi('')).toBeNull();
    expect(parseZplHs('\x02030,0\x03')).toBeNull();
    expect(parseZplHh('  CONTINUOUS          MEDIA TYPE\r\n  THERMAL-TRANS.      PRINT METHOD')).toMatchObject({ kind: 'continuous', method: 'transfer' });
    expect(parseZplHh('MARK.......MEDIA TYPE').kind).toBe('mark');
  });
  it('EPL', () => {
    expect(parseEplUq('UKQ1935HLU V4.70.1A\r\nq832 Q400,B24\r\n')?.media).toEqual({ widthDots: 832, lengthDots: 400, kind: 'mark' });
    expect(parseEplUq('X V1.0\r\nQ0,0')?.media.kind).toBe('continuous');
    expect(parseEplUq('\x02ZT410-300dpi,V75.20.01Z\x03')).toBeNull();
  });
  it('IPL et DP', () => {
    expect(parseIplEnq('\x11')).toEqual({ problems: [] });
    expect(parseIplEnq('bonjour\x11')).toBeNull();
    expect(parseIplEnq('')).toBeNull();
    expect(parseDp('?VERSION$(1)\r\nPM43\r\n?PRSTAT\r\n8\r\nOk\r\n')).toEqual({ model: 'PM43', problems: ['Plus de ruban'] });
    expect(parseDp('Unknown command')).toBeNull();
  });
  it('page web', () => {
    expect(webTitle('<title>Zebra Technologies\n  ZTC ZT410-203dpi ZPL</title>')).toBe('Zebra Technologies ZTC ZT410-203dpi ZPL');
    expect(webTitle('rien')).toBeUndefined();
  });
});
