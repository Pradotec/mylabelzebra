import { Eye, EyeOff, Contrast, Hand, Minus, Plus } from 'lucide-react';
import { useStore } from '../store';
import { t } from '../i18n';
import { BASE_DPI } from '../types';

export const PHYS = 96 / BASE_DPI; // zoom correspondant à la taille réelle (100 %)

/** Aperçu, aperçu thermique, outil Main et zoom */
export function ZoomControls({ zoomOnly }: { zoomOnly?: boolean }) {
  const zoom = useStore((s) => s.zoom);
  const preview = useStore((s) => s.preview);
  const thermal = useStore((s) => s.thermal);
  const dpi = useStore((s) => s.doc.dpi);
  const hand = useStore((s) => s.hand);
  const spaceHand = useStore((s) => s.spaceHand);
  const st = useStore.getState();
  const pct = Math.round((zoom / PHYS) * 100);
  return (
    <>
      {!zoomOnly && (
        <>
          <button className={'icon-btn flat sm' + (preview ? ' on' : '')} title={t('Mode aperçu (masque les outils)')} aria-label={t('Mode aperçu')} onClick={() => useStore.setState({ preview: !preview, selected: [], editingTextId: null })}>
            {preview ? <EyeOff size={16} /> : <Eye size={16} />}
          </button>
          <button
            className={'icon-btn flat sm' + (thermal ? ' on' : '')}
            title={t('Aperçu thermique : rendu noir et blanc tel que l’imprimante l’imprimera ({dpi} dpi)', { dpi })}
            aria-label={t('Aperçu thermique')}
            aria-pressed={thermal}
            onClick={() => useStore.setState({ thermal: !thermal })}
          >
            <Contrast size={16} />
          </button>
          <button
            className={'icon-btn flat sm' + (hand || spaceHand ? ' on' : '')}
            title={t('Déplacer la vue (H, ou maintenir Espace)')}
            aria-label={t('Déplacer la vue (H, ou maintenir Espace)')}
            aria-pressed={hand}
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => useStore.setState({ hand: !useStore.getState().hand })}
            onDoubleClick={() => useStore.setState((s) => ({ fitRequest: s.fitRequest + 1 }))}
          >
            <Hand size={16} />
          </button>
        </>
      )}
      <button className="icon-btn flat sm" aria-label={t('Zoom arrière')} onClick={() => st.setZoom(zoom / 1.2)}>
        <Minus size={16} />
      </button>
      <input type="range" aria-label={t('Zoom')} min={10} max={800} value={pct} onChange={(e) => st.setZoom((+e.target.value / 100) * PHYS)} />
      <button className="icon-btn flat sm" aria-label={t('Zoom avant')} onClick={() => st.setZoom(zoom * 1.2)}>
        <Plus size={16} />
      </button>
      <button className="pct" title={t('Taille réelle (100 %)')} aria-label={t('Taille réelle (100 %)')} onClick={() => (st.setZoom(PHYS), useStore.setState({ pan: { x: 0, y: 0 } }))}>
        {pct}%
      </button>
    </>
  );
}
