import React, { useState } from 'react';
import { createRoot } from 'react-dom/client';
import { Card, CardHeader, CardBody } from '../../src/components/ui/Card';
import { PillTabs } from '../../src/components/ui/PillTabs';
import { ModalShell } from '../../src/components/ui/ModalShell';
import { useConfirmDialog } from '../../src/components/ui/ConfirmDialog';
import { i18nReady } from '../../src/i18n';
import '../../src/index.css';

function Fixture() {
  const [tab, setTab] = useState('info');
  const [open, setOpen] = useState(false);
  const [value, setValue] = useState('');
  const [mode, setMode] = useState('normal');
  const { confirm, dialog } = useConfirmDialog();
  return <main className="p-4 space-y-4 max-w-4xl mx-auto">
    <h1 className="text-2xl font-bold">Catalogue de recette</h1>
    <PillTabs ariaLabel="Ateliers de démonstration" activeId={tab} onChange={setTab}
      tabs={[{id:'info',label:'Informations'},{id:'study',label:'Études'},{id:'site',label:'Chantier'},{id:'doc',label:'Documents'}]} />
    <Card>
      <CardHeader title="Affaire fictive — École de démonstration" description="Données de test uniquement"
        action={<button className="btn btn-primary" onClick={()=>setOpen(true)}>Ouvrir la fiche</button>}/>
      <CardBody className="space-y-4">
        <p>Atelier actif : {tab}</p>
        <div className="flex flex-wrap gap-2">
          <button className="btn btn-primary">Enregistrer</button>
          <button className="btn btn-secondary">Annuler</button>
          <button className="btn btn-ghost">Exporter</button>
          <button className="btn btn-danger" onClick={()=>void confirm({title:'Supprimer la ligne fictive ?',confirmLabel:'Supprimer',cancelLabel:'Annuler',tone:'danger'})}>Supprimer</button>
          <button className="btn btn-primary" disabled>Indisponible</button>
        </div>
        <label className="block">État du formulaire<select className="tblr-input" value={mode} onChange={e=>setMode(e.target.value)}><option value="normal">Normal</option><option value="error">Erreur</option><option value="readonly">Lecture seule</option></select></label>
        <label className="block">Référence<input className="tblr-input" defaultValue="TEST-001" readOnly={mode==='readonly'} aria-invalid={mode==='error'} aria-describedby={mode==='error'?'err':undefined}/></label>
        {mode==='error' && <p id="err" role="alert">Référence fictive invalide.</p>}
        <div className="overflow-x-auto"><table className="tblr-table"><thead><tr><th>Lot</th><th>Désignation</th><th>Montant HT</th></tr></thead><tbody><tr><td>01</td><td>Gros œuvre</td><td>12 000 €</td></tr><tr><td>02</td><td>Charpente</td><td>8 000 €</td></tr></tbody></table></div>
      </CardBody>
    </Card>
    {open && <ModalShell title="Fiche de recette" dirty={!!value} onClose={()=>{setOpen(false);setValue('');}} footer={<button className="btn btn-primary" onClick={()=>{setOpen(false);setValue('');}}>Valider la fiche</button>}>
      <div className="p-4"><label className="block">Observation<textarea className="tblr-input" value={value} onChange={e=>setValue(e.target.value)} /></label></div>
    </ModalShell>}
    {dialog}
  </main>;
}
void i18nReady.then(()=>createRoot(document.getElementById('root')!).render(<Fixture/>));
