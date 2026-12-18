import { useCallback, useEffect, useState } from 'react';
import * as XLSX from 'xlsx';
import { IconUpload, IconTrash } from '@tabler/icons-react';
import {
  ajouterTitulaires, apercuListing, creerListing, lireListingServeur, listerListings, retirerTitulaire, supprimerListing,
  type ApercuListing, type ListingDetail, type ListingResume,
} from '../../lib/actJournalApi';

interface Props {
  listingId?: string;
  secteur?: string;
  onChange: (patch: { accord_cadre_listing_id?: string; secteur?: string }) => void;
}

/** Lit un CSV ou un classeur (première feuille) en grille de lignes ; le serveur relit et interprète les colonnes. */
async function lireGrille(fichier: File): Promise<unknown[][]> {
  const classeur = XLSX.read(await fichier.arrayBuffer(), { type: 'array', cellDates: false });
  const feuille = classeur.Sheets[classeur.SheetNames[0]];
  return XLSX.utils.sheet_to_json<unknown[]>(feuille, { header: 1, raw: false, defval: '' });
}

/**
 * Titulaires de l'accord-cadre (phase Préparation) : choix du listing, secteur de la consultation, import d'un fichier
 * CSV ou Excel avec aperçu des anomalies AVANT écriture. Le contrôle des offres s'appuie sur ce listing.
 */
export default function TitulairesPanel({ listingId, secteur, onChange }: Props) {
  const [listings, setListings] = useState<ListingResume[]>([]);
  const [detail, setDetail] = useState<ListingDetail | null>(null);
  const [erreur, setErreur] = useState<string | null>(null);
  const [apercu, setApercu] = useState<{ nomFichier: string; lignes: unknown[][]; lu: ApercuListing } | null>(null);
  const [nom, setNom] = useState('');
  const [occupe, setOccupe] = useState(false);

  const charger = useCallback(async () => {
    try { setListings(await listerListings()); setErreur(null); }
    catch (e: any) { setErreur(e?.message || 'Lecture des listings impossible.'); }
  }, []);
  useEffect(() => { void charger(); }, [charger]);
  useEffect(() => {
    if (!listingId) { setDetail(null); return; }
    lireListingServeur(listingId).then(setDetail).catch((e: any) => setErreur(e?.message || 'Lecture du listing impossible.'));
  }, [listingId]);

  const choisirFichier = async (fichier: File | undefined) => {
    if (!fichier) return;
    setErreur(null);
    try {
      const lignes = await lireGrille(fichier);
      const lu = await apercuListing(lignes);
      setApercu({ nomFichier: fichier.name, lignes, lu });
      setNom(fichier.name.replace(/\.[^.]+$/, ''));
    } catch (e: any) { setErreur(e?.message || 'Fichier illisible.'); }
  };

  const importer = async () => {
    if (!apercu) return;
    setOccupe(true);
    try {
      if (listingId && detail) {
        await ajouterTitulaires(listingId, apercu.lignes);
        setDetail(await lireListingServeur(listingId));
      } else {
        const cree = await creerListing({ nom: nom.trim(), source_fichier: apercu.nomFichier, lignes: apercu.lignes });
        await charger();
        onChange({ accord_cadre_listing_id: cree.id });
      }
      setApercu(null);
      setErreur(null);
    } catch (e: any) { setErreur(e?.message || 'Import impossible.'); }
    finally { setOccupe(false); }
  };

  const retirer = async (id: string) => {
    if (!listingId) return;
    try { await retirerTitulaire(listingId, id); setDetail(await lireListingServeur(listingId)); }
    catch (e: any) { setErreur(e?.message || 'Suppression impossible.'); }
  };

  const supprimer = async () => {
    if (!listingId) return;
    try { await supprimerListing(listingId); onChange({ accord_cadre_listing_id: '' }); await charger(); }
    catch (e: any) { setErreur(e?.message || 'Suppression impossible.'); }
  };

  return (
    <section className="card p-4 space-y-3" aria-labelledby="titulaires-titre">
      <div>
        <h3 id="titulaires-titre" className="text-sm font-bold">Titulaires de l'accord-cadre</h3>
        <p className="text-xs text-[var(--tblr-muted)]">
          Une offre d'une entreprise absente du listing pour ce lot ou ce secteur est signalée irrégulière (non titulaire).
          Le signalement ne se lève que par un motif écrit, tracé au journal.
        </p>
      </div>
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="text-xs font-bold">
          Listing
          <select className="tblr-input mt-1 w-full" value={listingId ?? ''} onChange={e => onChange({ accord_cadre_listing_id: e.target.value })}>
            <option value="">Aucun (pas de contrôle)</option>
            {listings.map(l => <option key={l.id} value={l.id}>{l.nom}</option>)}
          </select>
        </label>
        <label className="text-xs font-bold">
          Secteur de la consultation
          <input className="tblr-input mt-1 w-full" placeholder="LN10" value={secteur ?? ''} onChange={e => onChange({ secteur: e.target.value })} />
        </label>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <label className="btn btn-sm cursor-pointer">
          <IconUpload size={14} aria-hidden /> Importer un fichier (CSV, Excel)
          <input type="file" accept=".csv,.xlsx,.xls,.ods" className="sr-only" onChange={e => { void choisirFichier(e.target.files?.[0]); e.target.value = ''; }} />
        </label>
        {listingId && <button type="button" className="btn btn-sm" onClick={supprimer}><IconTrash size={14} aria-hidden /> Supprimer le listing</button>}
      </div>
      {erreur && <div role="alert" className="text-xs text-red-700">{erreur}</div>}
      {apercu && (
        <div className="rounded border border-[var(--tblr-border)] p-3 space-y-2 text-xs">
          <div className="font-bold">{apercu.lu.titulaires.length} titulaire(s) lu(s) dans « {apercu.nomFichier} »</div>
          {apercu.lu.anomalies.length > 0 && (
            <ul className="list-disc pl-4 text-amber-700">
              {apercu.lu.anomalies.slice(0, 20).map((a, i) => <li key={i}>Ligne {a.ligne} : {a.message}</li>)}
            </ul>
          )}
          {!listingId && (
            <label className="block font-bold">
              Nom du listing
              <input className="tblr-input mt-1 w-full" value={nom} onChange={e => setNom(e.target.value)} />
            </label>
          )}
          <div className="flex gap-2">
            <button type="button" className="btn btn-primary btn-sm" disabled={occupe || (!listingId && !nom.trim()) || !apercu.lu.titulaires.length} onClick={importer}>
              {listingId ? 'Ajouter au listing' : 'Créer le listing'}
            </button>
            <button type="button" className="btn btn-sm" onClick={() => setApercu(null)}>Annuler</button>
          </div>
        </div>
      )}
      {detail && (
        <div className="max-h-64 overflow-auto">
          <table className="w-full text-xs">
            <thead><tr className="text-left text-[var(--tblr-muted)]"><th className="py-1">Entreprise</th><th>SIRET</th><th>Lot</th><th>Secteur</th><th /></tr></thead>
            <tbody>
              {detail.titulaires.map(t => (
                <tr key={t.id} className="border-t border-[var(--tblr-border)]">
                  <td className="py-1">{t.entreprise_nom}</td><td>{t.siret || ''}</td><td>{t.lot}</td><td>{t.secteur || 'Tous'}</td>
                  <td className="text-right"><button type="button" className="btn btn-sm" aria-label={`Retirer ${t.entreprise_nom}`} onClick={() => retirer(t.id)}><IconTrash size={12} aria-hidden /></button></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
