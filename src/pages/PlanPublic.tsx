// Page ouverte par le QR code d'un plan imprimé : l'indice est-il toujours en vigueur ? Publique, sans compte,
// pensée pour un téléphone sur le chantier. Un échec de lecture n'affiche jamais « à jour ».
import { useEffect, useState } from 'react';
import { useParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { IconAlertTriangle, IconCircleCheck, IconExternalLink, IconLoader2 } from '@tabler/icons-react';

interface Indice { indice: string; date: string | null }
interface EtatPlan {
  statut: 'a_jour' | 'perime' | 'retire';
  operation: string | null;
  plan: string;
  imprime: Indice;
  enVigueur: Indice | null;
  architecte: string | null;
}

const VUES = {
  a_jour: { titre: 'plan_public_ok', texte: 'plan_public_ok_text', couleur: 'var(--tblr-success-ink)', Icone: IconCircleCheck },
  perime: { titre: 'plan_public_old', texte: 'plan_public_old_text', couleur: 'var(--tblr-danger-ink)', Icone: IconAlertTriangle },
  retire: { titre: 'plan_public_gone', texte: 'plan_public_gone_text', couleur: 'var(--tblr-danger-ink)', Icone: IconAlertTriangle },
} as const;

export default function PlanPublic() {
  const { token = '' } = useParams();
  const { t, i18n } = useTranslation();
  const [etat, setEtat] = useState<EtatPlan | null>(null);
  const [erreur, setErreur] = useState<string | null>(null);
  const [ouverture, setOuverture] = useState(false);
  const base = `/api/public/plan/${encodeURIComponent(token)}`;

  const lire = async (url: string) => {
    const r = await fetch(url);
    const corps = await r.json().catch(() => null);
    if (!r.ok || !corps) throw new Error(corps?.error || t('plan_public_failed'));
    return corps;
  };

  useEffect(() => {
    let vivant = true;
    setEtat(null); setErreur(null);
    lire(base)
      .then(e => { if (vivant) setEtat(e); })
      .catch(e => { if (vivant) setErreur(e.message); });
    return () => { vivant = false; };
  }, [base]);

  const ouvrir = async () => {
    setOuverture(true); setErreur(null);
    try { window.location.assign((await lire(`${base}/fichier`)).url); }
    catch (e: any) { setErreur(e.message); }
    finally { setOuverture(false); }
  };

  const libelle = (i: Indice) => t('plan_public_index_date', { index: i.indice, date: i.date ? new Date(i.date).toLocaleDateString(i18n.language) : '' });
  const vue = etat && VUES[etat.statut];

  return (
    <main className="min-h-dvh px-4 py-8 mx-auto max-w-xl" style={{ background: 'var(--tblr-surface)', color: 'var(--tblr-text)' }}>
      {!etat && !erreur && <div className="flex items-center gap-2 text-sm"><IconLoader2 className="animate-spin" size={18} />{t('plan_public_loading')}</div>}
      {etat && vue && (
        <>
          <p className="text-xs font-bold uppercase tracking-widest" style={{ color: 'var(--tblr-muted)' }}>{t('plan_public_title')}</p>
          <div role="status" className="mt-3 p-4 rounded-lg border-2" style={{ borderColor: vue.couleur }}>
            <p className="flex items-center gap-2 text-2xl font-bold" style={{ color: vue.couleur }}><vue.Icone size={30} aria-hidden="true" />{t(vue.titre)}</p>
            <p className="mt-2">{t(vue.texte, { index: etat.imprime.indice })}</p>
          </div>
          <h1 className="mt-6 text-lg font-bold break-words">{etat.plan}</h1>
          {etat.operation && <p className="text-sm">{etat.operation}</p>}
          <dl className="mt-4 text-sm space-y-3">
            <div><dt className="font-bold">{t('plan_public_printed')}</dt><dd>{libelle(etat.imprime)}</dd></div>
            {etat.enVigueur && <div><dt className="font-bold">{t('plan_public_current')}</dt><dd>{libelle(etat.enVigueur)}</dd></div>}
          </dl>
          {etat.enVigueur && (
            <button type="button" className="btn btn-primary mt-6 w-full min-h-11 justify-center" onClick={() => void ouvrir()} disabled={ouverture}>
              {ouverture ? <IconLoader2 size={18} className="animate-spin" aria-hidden="true" /> : <IconExternalLink size={18} aria-hidden="true" />}{t('plan_public_open')}
            </button>
          )}
          {etat.architecte && <p className="mt-8 text-xs" style={{ color: 'var(--tblr-muted)' }}>{t('plan_public_by', { name: etat.architecte })}</p>}
        </>
      )}
      {erreur && <div role="alert" className="mt-4 flex items-center gap-2 text-sm"><IconAlertTriangle size={18} className="shrink-0" />{erreur}</div>}
    </main>
  );
}
