// Vignette d'un modèle de facture dans la galerie : un croquis de page qui
// reprend les réglages visibles (côté du destinataire, style et couleur de
// l'entête du tableau, densité, blocs). Le papier est blanc et le texte gris,
// comme le document imprimé : ces couleurs sont celles du PDF, pas de
// l'interface (voir la règle « Charte sobre » de exports-charte.md).
import type { ConfigFacture } from '../../lib/documentModels';
import { colonnesImprimees } from '../../lib/documentModels';

const PAPIER = '#FFFFFF';
const ENCRE = '#3C3C3C';
const TRAIT = '#D1D5DB';
const PALE = '#E5E7EB';

const Barre = ({ w, h = 3, c = PALE }: { w: string; h?: number; c?: string }) => (
  <div style={{ width: w, height: h, background: c, borderRadius: 1 }} />
);

/** Croquis de la disposition épurée : titre et solde à gauche, logo et cabinet à droite, sous-total, solde sur fond gris. */
function VignetteEpuree({ config, accent }: { config: ConfigFacture; accent: string | null }) {
  const enteteFond = config.styleTableau === 'filets' ? PAPIER : config.styleTableau === 'accent' && accent ? accent : ENCRE;
  const colonnes = colonnesImprimees(config);
  return (
    <div aria-hidden className="w-full aspect-[210/297] flex flex-col p-3" style={{ background: PAPIER, gap: 5 }}>
      <div className="flex justify-between items-start">
        <div className="flex flex-col" style={{ gap: 2 }}>
          <Barre w="46px" h={6} c={ENCRE} />
          <Barre w="30px" h={2} />
          <div style={{ height: 3 }} />
          <Barre w="18px" h={2} />
          <Barre w="26px" h={3} c={ENCRE} />
        </div>
        <div className="flex flex-col items-end" style={{ gap: 2 }}>
          <div style={{ width: 12, height: 12, borderRadius: 2, background: ENCRE }} />
          <Barre w="40px" h={2} c={ENCRE} />
          {[30, 26, 34].map(w => <Barre key={w} w={`${w}px`} h={2} />)}
        </div>
      </div>
      <div className="flex justify-between">
        <div className="flex flex-col" style={{ gap: 3, width: '45%' }}>
          {[0, 1, 2].map(i => <Barre key={i} w="80%" h={2} />)}
        </div>
        <div className="flex flex-col" style={{ gap: 2, width: '35%' }}>
          <Barre w="40%" h={2} c={TRAIT} />
          <Barre w="80%" h={2} c={ENCRE} />
          <Barre w="70%" h={2} />
          <Barre w="55%" h={2} />
        </div>
      </div>
      <div>
        <div className="flex" style={{ gap: 2, padding: 2, background: enteteFond }}>
          {colonnes.map(c => <div key={c.id} style={{ flex: c.id === 'designation' ? 3 : 1, height: 2, background: config.styleTableau === 'filets' ? ENCRE : PAPIER, opacity: 0.85 }} />)}
        </div>
        <div className="flex" style={{ gap: 2, padding: '3px 2px 10px', borderBottom: `1px solid ${TRAIT}` }}>
          {colonnes.map(c => <div key={c.id} style={{ flex: c.id === 'designation' ? 3 : 1, height: 2, background: PALE }} />)}
        </div>
        <div className="flex justify-end py-1" style={{ borderBottom: `1px solid ${TRAIT}` }}><Barre w="40%" h={2} /></div>
      </div>
      <div className="self-end flex flex-col items-end" style={{ gap: 3, width: '50%' }}>
        <Barre w="60%" h={2} c={ENCRE} />
        <div className="w-full p-1" style={{ background: '#F5F4F3' }}><Barre w="60%" h={2} c={ENCRE} /></div>
      </div>
      {config.blocs.syntheseTaxes && (
        <div className="flex flex-col" style={{ gap: 2 }}>
          <div style={{ height: 5, background: enteteFond }} />
          <Barre w="100%" h={2} />
        </div>
      )}
      <div className="mt-auto flex flex-col items-center pt-1" style={{ gap: 2, borderTop: `1px solid ${TRAIT}` }}>
        <Barre w="50%" h={2} />
        <Barre w="70%" h={2} />
      </div>
    </div>
  );
}

export function DocumentModelThumbnail({ config, accentTheme }: { config: ConfigFacture; accentTheme?: string | null }) {
  if (config.disposition === 'epure') return <VignetteEpuree config={config} accent={config.couleurAccent ?? accentTheme ?? null} />;
  const accent = config.couleurAccent ?? accentTheme ?? null;
  const style = config.styleTableau;
  const enteteFond = style === 'filets' ? PAPIER : style === 'accent' && accent ? accent : ENCRE;
  const compact = config.densite === 'compacte';
  const gap = compact ? 3 : 5;
  const colonnes = colonnesImprimees(config);
  const destinataire = (
    <div className="flex flex-col" style={{ gap: 2, width: '42%' }}>
      <Barre w="40%" h={2} c={TRAIT} />
      <Barre w="80%" c={ENCRE} />
      <Barre w="70%" />
      <Barre w="55%" />
    </div>
  );
  const emetteur = config.blocs.emetteur ? (
    <div className="flex flex-col" style={{ gap: 2, width: '42%' }}>
      <Barre w="40%" h={2} c={TRAIT} />
      <Barre w="70%" c={ENCRE} />
      <Barre w="60%" />
    </div>
  ) : <div style={{ width: '42%' }} />;

  return (
    <div aria-hidden className="w-full aspect-[210/297] flex flex-col p-3" style={{ background: PAPIER, gap }}>
      <div className="flex justify-between items-start pb-1.5" style={{ borderBottom: `1px solid ${accent ?? TRAIT}` }}>
        <div className="flex items-center gap-1.5">
          <div style={{ width: 14, height: 14, borderRadius: 2, background: PALE }} />
          <Barre w="34px" c={accent ?? ENCRE} />
        </div>
        <div className="flex flex-col items-end" style={{ gap: 2 }}>
          <Barre w="38px" h={4} c={ENCRE} />
          <Barre w="26px" h={2} />
        </div>
      </div>
      <div className="flex justify-between">
        {config.destinataire === 'gauche' ? <>{destinataire}{emetteur}</> : <>{emetteur}{destinataire}</>}
      </div>
      <div className="flex justify-between py-1" style={{ borderTop: `1px solid ${TRAIT}`, borderBottom: `1px solid ${TRAIT}` }}>
        {[0, 1, 2].map(i => <Barre key={i} w="22%" h={2} c={TRAIT} />)}
      </div>
      <div>
        <div className="flex" style={{ gap: 2, padding: 2, background: enteteFond, borderBottom: style === 'filets' ? `1px solid ${accent ?? ENCRE}` : undefined }}>
          {colonnes.map(c => <div key={c.id} style={{ flex: c.id === 'designation' ? 3 : 1, height: 2, background: style === 'filets' ? ENCRE : PAPIER, opacity: 0.85 }} />)}
        </div>
        {[0, 1, 2].map(i => (
          <div key={i} className="flex" style={{ gap: 2, padding: compact ? '2px' : '3px 2px', background: style !== 'filets' && i % 2 === 1 ? '#F3F4F6' : PAPIER }}>
            {colonnes.map(c => <div key={c.id} style={{ flex: c.id === 'designation' ? 3 : 1, height: 2, background: PALE }} />)}
          </div>
        ))}
      </div>
      <div className="self-end flex flex-col items-end" style={{ gap: 2, width: '40%' }}>
        <Barre w="100%" h={2} />
        <Barre w="100%" h={2} />
        <div style={{ width: '100%', borderTop: `1px solid ${accent ?? ENCRE}`, paddingTop: 2 }}><Barre w="100%" c={ENCRE} /></div>
      </div>
      <div className="mt-auto flex flex-col" style={{ gap: 2 }}>
        {config.blocs.coordonneesBancaires && <Barre w="50%" h={2} />}
        <Barre w="90%" h={2} />
        <div className="flex justify-between items-center pt-1" style={{ borderTop: `1px solid ${accent ?? TRAIT}` }}>
          <Barre w="55%" h={2} />
          <Barre w="10%" h={2} c={ENCRE} />
        </div>
      </div>
    </div>
  );
}
