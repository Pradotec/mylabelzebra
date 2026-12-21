import { Undo2, Redo2, HelpCircle, Plus, FolderOpen, Save, FileText, FileDown, FileUp, Image as ImageIcon, FileType, Copy, Download, ScanLine, ClipboardCopy, ClipboardPaste, Languages, Barcode, QrCode, Grid3x3, Printer, Check, History, Truck, Apple, ScanBarcode, ListOrdered, PanelsTopLeft } from 'lucide-react';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { useStore, type UiLayout } from '../store';
import { Dropdown } from './ui';
import { t, getLang, setLang, LANGS } from '../i18n';
import { newLabel, saveCurrent, importJsonText } from '../actions';
import { exportJson, docToJson } from '../export';
import { startJob } from '../jobs';
import { copyText, pickFile } from '../util';
import { openCarrierDialog } from './CarrierDialog';
import { openNutritionDialog } from './NutritionDialog';
import { useQueue, activeCount } from '../printQueue';
import { PrintQueuePanel } from './PrintQueuePanel';
import { StationMode } from './StationMode';

export function Logo({ size = 30 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 32 32" aria-hidden>
      <defs>
        <clipPath id="mlzc">
          <path d="M4 7a3 3 0 0 1 3-3h14l7 7v14a3 3 0 0 1-3 3H7a3 3 0 0 1-3-3z" />
        </clipPath>
      </defs>
      <path d="M4 7a3 3 0 0 1 3-3h14l7 7v14a3 3 0 0 1-3 3H7a3 3 0 0 1-3-3z" fill="#16213e" />
      <g clipPath="url(#mlzc)" fill="#fff">
        <path d="M2 20 14 4h4L6 20z" />
        <path d="M8 28 24 6h3L11 28z" />
        <path d="M16 30 30 12v4L19 30z" />
      </g>
      <circle cx="22.5" cy="9.5" r="2.5" fill="#ff5a36" />
    </svg>
  );
}

/** Indicateur de la file d'impression (nombre de travaux actifs) ; ouvre le panneau */
export function QueueButton({ onClick, open }: { onClick: () => void; open: boolean }) {
  const n = useQueue((s) => activeCount(s.items));
  const paused = useQueue((s) => s.items.some((i) => i.status === 'paused'));
  return (
    <button
      className={'icon-btn' + (open ? ' on' : '')}
      aria-label={n ? t('File d’impression : {n} travail(aux) en cours', { n }) : t('File d’impression')}
      title={n ? t('File d’impression : {n} travail(aux) en cours', { n }) : t('File d’impression')}
      aria-expanded={open}
      onClick={onClick}
      style={{ position: 'relative' }}
    >
      <ListOrdered size={18} />
      {n > 0 && (
        <span className="badge" style={{ position: 'absolute', top: -4, right: -4, background: paused ? 'var(--err)' : undefined }}>
          {n}
        </span>
      )}
    </button>
  );
}

export function TopBar() {
  const st = useStore();
  const { doc } = st;
  const [queueOpen, setQueueOpen] = useState(false);
  const [station, setStation] = useState(false);
  // un travail se met en pause sur un problème d'imprimante : le panneau s'ouvre
  const problemId = useQueue((s) => s.items.find((i) => i.status === 'paused' && i.problem)?.id);
  const lastProblem = useRef<string | undefined>();
  useEffect(() => {
    if (problemId && problemId !== lastProblem.current && !station) setQueueOpen(true);
    lastProblem.current = problemId;
  }, [problemId, station]);
  return (
    <header className="topbar hide-in-preview">
      <div className="brand" title="MyLabelZebra">
        <Logo />
        <span>
          MyLabel<b>Zebra</b>
        </span>
      </div>
      <div className="group pill" style={{ padding: 2 }}>
        <button className="icon-btn flat" aria-label={t('Annuler')} title={t('Annuler (Ctrl+Z)')} disabled={!st.past.length} onClick={st.undo}>
          <Undo2 size={18} />
        </button>
        <button className="icon-btn flat" aria-label={t('Rétablir')} title={t('Rétablir (Ctrl+Y)')} disabled={!st.future.length} onClick={st.redo}>
          <Redo2 size={18} />
        </button>
      </div>
      <button className="icon-btn hide-sm" aria-label={t('Aide')} title={t('Aide')} onClick={() => st.set('modal', 'help')}>
        <HelpCircle size={18} />
      </button>
      <button className="btn" onClick={newLabel} aria-label={t('Nouvelle étiquette')}>
        <Plus size={17} /> <span className="hide-sm">{t('Nouvelle étiquette')}</span>
      </button>
      <input
        className="docname"
        aria-label={t('Nom du document')}
        placeholder={t('Étiquette sans titre')}
        value={doc.name}
        onChange={(e) => st.setDoc((d) => void (d.name = e.target.value), 'name')}
        onKeyDown={(e) => {
          e.stopPropagation();
          if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
        }}
      />
      <span className="spacer" />
      <QueueButton open={queueOpen} onClick={() => setQueueOpen((o) => !o)} />
      {/* position relative : au-dessus du nom du document (centré en absolu) sur écran moyen, sinon le bouton n'est plus cliquable */}
      <button className="btn hide-sm" style={{ position: 'relative' }} onClick={() => setStation(true)} title={t('Écran « scanner → imprimer » pour un poste de préparation (douchette USB)')} aria-label={t('Mode poste')}>
        <ScanBarcode size={17} /> <span className="hide-sm">{t('Mode poste')}</span>
      </button>
      <button className="icon-btn hide-sm" aria-label={t('Mes étiquettes')} title={t('Mes étiquettes')} onClick={() => st.set('modal', 'saved')}>
        <FolderOpen size={18} />
      </button>
      <button className="btn" onClick={saveCurrent} aria-label={t('Enregistrer')}>
        <Save size={17} /> <span className="hide-sm">{t('Enregistrer')}</span>
        {st.dirty && <span className="status-dot" style={{ background: 'var(--accent)' }} title={t('Modifications non enregistrées')} />}
      </button>
      <OptionsMenu
        onQueue={() => setQueueOpen(true)}
        onStation={() => setStation(true)}
        button={(open, toggle) => (
          <button className={'btn dark'} onClick={toggle} aria-expanded={open} aria-label={t('Options')}>
            <FileText size={17} /> <span className="hide-sm">{t('Options')}</span>
          </button>
        )}
      />
      {queueOpen && <PrintQueuePanel onClose={() => setQueueOpen(false)} />}
      {station && <StationMode onClose={() => setStation(false)} />}
    </header>
  );
}

type Go = (f: () => unknown) => () => void;

/**
 * Entrées du menu principal, partagées par le menu « Options » (interface complète, une
 * seule liste) et la barre de menus horizontale (interface simple, un menu par thème).
 */
function useMenuItems(onQueue: () => void, onStation: () => void) {
  const st = useStore();
  const { doc } = st;
  const importLabel = async () => {
    const f = await pickFile('.json,.mlz.json,application/json');
    if (f) importJsonText(await f.text());
  };
  const pasteJson = async () => {
    try {
      const txt = await navigator.clipboard.readText();
      await importJsonText(txt);
    } catch {
      st.toast(t('Lecture du presse-papiers refusée'), 'error');
    }
  };
  const tick = (on: boolean | undefined) => (on ? <Check size={16} /> : <span style={{ width: 16 }} />);
  return {
    newLabel: (go: Go) => (
      <button className="mi" onClick={go(newLabel)}>
        <Plus size={16} /> {t('Nouvelle étiquette')}
      </button>
    ),
    save: (go: Go) => (
      <button className="mi" onClick={go(saveCurrent)}>
        <Save size={16} /> {t('Enregistrer')} <span className="k">Ctrl+S</span>
      </button>
    ),
    saved: (go: Go) => (
      <button className="mi" onClick={go(() => st.set('modal', 'saved'))}>
        <FolderOpen size={16} /> {t('Mes étiquettes')}
      </button>
    ),
    history: (go: Go) => (
      <button className="mi" onClick={go(() => st.set('modal', 'history'))}>
        <History size={16} /> {t('Historique d’impression')}
      </button>
    ),
    queue: (go: Go) => (
      <button className="mi" onClick={go(onQueue)}>
        <ListOrdered size={16} /> {t('File d’impression')}
      </button>
    ),
    station: (go: Go) => (
      <button className="mi" onClick={go(onStation)}>
        <ScanBarcode size={16} /> {t('Mode poste (scanner → imprimer)')}
      </button>
    ),
    help: (go: Go) => (
      <button className="mi" onClick={go(() => st.set('modal', 'help'))}>
        <HelpCircle size={16} /> {t('Aide et raccourcis')}
      </button>
    ),
    design: (go: Go) => (
      <>
        <button className="mi" onClick={go(async () => (await copyText(docToJson(doc))) && st.toast(t('Étiquette copiée (JSON)'), 'ok'))}>
          <ClipboardCopy size={16} /> {t('Copier l’étiquette (JSON)')}
        </button>
        <button className="mi" onClick={go(pasteJson)}>
          <ClipboardPaste size={16} /> {t('Coller une étiquette (JSON)')}
        </button>
        <button className="mi" onClick={go(() => exportJson(doc))}>
          <FileDown size={16} /> {t('Exporter l’étiquette')}
        </button>
        <button className="mi" onClick={go(importLabel)}>
          <FileUp size={16} /> {t('Importer une étiquette')}
        </button>
      </>
    ),
    images: (go: Go) => (
      <>
        <button className="mi" onClick={go(() => startJob('png'))}>
          <ImageIcon size={16} /> {t('Télécharger en PNG')}
        </button>
        <button className="mi" onClick={go(() => startJob('jpg'))}>
          <ImageIcon size={16} /> {t('Télécharger en JPG')}
        </button>
        <button className="mi" onClick={go(() => startJob('svg'))}>
          <FileType size={16} /> {t('Télécharger en SVG')}
        </button>
        <button className="mi" onClick={go(() => st.set('modal', 'export'))}>
          <FileDown size={16} /> {t('Télécharger en PDF…')}
        </button>
        <button className="mi" onClick={go(() => st.set('modal', 'sheets'))}>
          <Grid3x3 size={16} /> {t('Planches A4 / Letter (Avery)…')}
        </button>
      </>
    ),
    zplFiles: (go: Go) => (
      <>
        <button className="mi" onClick={go(() => startJob('zpl-copie'))}>
          <Copy size={16} /> {t('Copier le ZPL')}
        </button>
        <button className="mi" onClick={go(() => startJob('zpl-fichier'))}>
          <Download size={16} /> {t('Télécharger le ZPL (.zpl)')}
        </button>
        <button className="mi" onClick={go(() => startJob('epl-fichier'))} title={t('Zebra EPL2 et émulation ESim (Honeywell, Intermec) : étiquette en image')}>
          <Download size={16} /> {t('Télécharger en EPL / ESim (.epl)')}
        </button>
        <button className="mi" onClick={go(() => startJob('dp-fichier'))} title={t('Honeywell / Intermec Direct Protocol et Fingerprint : étiquette en image')}>
          <Download size={16} /> {t('Télécharger en Direct Protocol (.dp)')}
        </button>
        <button className="mi" onClick={go(() => startJob('ipl-fichier'))} title={t('Intermec Printer Language : étiquette en image')}>
          <Download size={16} /> {t('Télécharger en IPL (.ipl)')}
        </button>
      </>
    ),
    zplViewer: (go: Go) => (
      <button className="mi" onClick={go(() => st.set('modal', 'zpl'))}>
        <ScanLine size={16} /> {t('Visionneuse ZPL')}
      </button>
    ),
    zebra: (go: Go) => (
      <>
        <button className="mi" onClick={go(() => st.set('modal', 'zebra'))}>
          <Printer size={16} /> {t('Imprimante Zebra…')}
        </button>
        <button className={'mi' + (doc.zplRaster ? ' on' : '')} onClick={go(() => st.setDoc((d) => void (d.zplRaster = !d.zplRaster)))} title={t('Envoie toute l’étiquette comme une image ^GFA : rendu identique à l’écran, fichier plus lourd')}>
          {tick(doc.zplRaster)} {t('ZPL : tout en image (^GFA)')}
        </button>
      </>
    ),
    tools: (go: Go) => (
      <>
        <button className="mi" onClick={go(() => st.set('modal', 'tool-barcode'))}>
          <Barcode size={16} /> {t('Générateur de code-barres')}
        </button>
        <button className="mi" onClick={go(() => st.set('modal', 'tool-qr'))}>
          <QrCode size={16} /> {t('Générateur de QR code')}
        </button>
        <button className="mi" onClick={go(openCarrierDialog)}>
          <Truck size={16} /> {t('Étiquettes transporteur…')}
        </button>
        <button className="mi" onClick={go(openNutritionDialog)}>
          <Apple size={16} /> {t('Valeurs nutritionnelles…')}
        </button>
      </>
    ),
    lang: (go: Go) => (
      <>
        <div className="mt">
          <Languages size={12} style={{ verticalAlign: -2 }} /> {t('Langue')}
        </div>
        {LANGS.map((l) => (
          <button key={l.id} className={'mi' + (getLang() === l.id ? ' on' : '')} onClick={go(() => setLang(l.id))}>
            {tick(getLang() === l.id)} {l.label}
          </button>
        ))}
      </>
    ),
    layout: (go: Go) => (
      <>
        <div className="mt">
          <PanelsTopLeft size={12} style={{ verticalAlign: -2 }} /> {t('Interface')}
        </div>
        {(
          [
            ['simple', t('Simple (barres d’outils en haut)')],
            ['complete', t('Complète (barres latérales)')],
          ] as const
        ).map(([v, label]) => (
          <button key={v} className={'mi' + (st.layout === v ? ' on' : '')} onClick={go(() => setLayout(v))}>
            {tick(st.layout === v)} {label}
          </button>
        ))}
      </>
    ),
  };
}

const goWith = (close: () => void): Go => (f) => () => {
  close();
  void f();
};

/**
 * Menu principal en une seule liste (fichier, exports, ZPL, outils, langue, disposition) :
 * bouton « Options » de l'interface complète.
 */
export function OptionsMenu({ button, onQueue, onStation }: { button: (open: boolean, toggle: () => void) => ReactNode; onQueue: () => void; onStation: () => void }) {
  const m = useMenuItems(onQueue, onStation);
  return (
    <Dropdown align="right" button={button}>
      {(close) => {
        const go = goWith(close);
        return (
          <>
            {m.saved(go)}
            {m.history(go)}
            {m.queue(go)}
            {m.station(go)}
            {m.help(go)}
            <hr />
            <div className="mt">{t('Design modifiable')}</div>
            {m.design(go)}
            <hr />
            <div className="mt">{t('Image / document')}</div>
            {m.images(go)}
            <hr />
            <div className="mt">{t('Zebra / ZPL')}</div>
            {m.zplFiles(go)}
            {m.zplViewer(go)}
            {m.zebra(go)}
            <hr />
            <div className="mt">{t('Outils')}</div>
            {m.tools(go)}
            <hr />
            {m.lang(go)}
            <hr />
            {m.layout(go)}
          </>
        );
      }}
    </Dropdown>
  );
}

/**
 * Barre de menus horizontale de l'interface simple : un menu court par thème. Un menu
 * ouvert, survoler un autre titre l'ouvre ; flèches gauche / droite pour passer de l'un à l'autre.
 */
export function MenuBar({ onQueue, onStation }: { onQueue: () => void; onStation: () => void }) {
  const st = useStore();
  const m = useMenuItems(onQueue, onStation);
  const [open, setOpen] = useState<number | null>(null);
  const barRef = useRef<HTMLElement>(null);
  const menus: { label: string; body: (go: Go) => ReactNode }[] = [
    {
      label: t('Fichier'),
      body: (go) => (
        <>
          {m.newLabel(go)}
          {m.saved(go)}
          {m.save(go)}
          <hr />
          {m.design(go)}
        </>
      ),
    },
    {
      label: t('Exporter'),
      body: (go) => (
        <>
          {m.images(go)}
          <hr />
          {m.zplFiles(go)}
        </>
      ),
    },
    {
      label: t('Impression'),
      body: (go) => (
        <>
          <button className="mi" onClick={go(() => st.set('modal', 'print'))}>
            <Printer size={16} /> {t('Imprimer…')} <span className="k">Ctrl+Maj+P</span>
          </button>
          {m.history(go)}
          {m.queue(go)}
          {m.station(go)}
          <hr />
          {m.zebra(go)}
        </>
      ),
    },
    {
      label: t('Outils'),
      body: (go) => (
        <>
          {m.tools(go)}
          {m.zplViewer(go)}
        </>
      ),
    },
    {
      label: t('Préférences'),
      body: (go) => (
        <>
          {m.layout(go)}
          <hr />
          {m.lang(go)}
        </>
      ),
    },
    { label: t('Aide'), body: (go) => m.help(go) },
  ];
  const focusTitle = (i: number) => barRef.current?.querySelectorAll<HTMLButtonElement>('.mb-title')[i]?.focus();
  const onKey = (e: React.KeyboardEvent) => {
    if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
    const cur = open ?? [...(barRef.current?.querySelectorAll('.mb-title') ?? [])].indexOf(document.activeElement as Element);
    if (cur < 0) return;
    e.preventDefault();
    const next = (cur + (e.key === 'ArrowRight' ? 1 : -1) + menus.length) % menus.length;
    if (open != null) setOpen(next);
    focusTitle(next);
  };
  return (
    <nav ref={barRef} className="menubar hide-in-preview" aria-label={t('Menu')} onKeyDown={onKey}>
      {menus.map((menu, i) => (
        <Dropdown
          key={menu.label}
          open={open === i}
          onOpenChange={(o) => setOpen(o ? i : open === i ? null : open)}
          button={(isOpen, toggle) => (
            <button className={'mb-title' + (isOpen ? ' on' : '')} onClick={toggle} onPointerEnter={() => open != null && open !== i && setOpen(i)} aria-expanded={isOpen} aria-haspopup="menu">
              {menu.label}
            </button>
          )}
        >
          {(close) => menu.body(goWith(close))}
        </Dropdown>
      ))}
    </nav>
  );
}

/** Change la disposition de l'interface : panneaux refermés, étiquette recadrée */
export function setLayout(v: UiLayout) {
  const st = useStore.getState();
  if (st.layout === v) return;
  useStore.setState({ leftPanel: null, rightPanel: null, propsOpen: false });
  st.set('layout', v);
  useStore.setState((s) => ({ fitRequest: s.fitRequest + 1 }));
}
