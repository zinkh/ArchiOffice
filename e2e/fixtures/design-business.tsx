import React, { useState } from 'react';
import { createRoot } from 'react-dom/client';
import { ProReadOnlyPanel } from '../../src/components/pro/ProReadOnlyPanel';
import { ProDraftBanner, ProLoadErrorPanel, ProSaveFailingBanner } from '../../src/components/pro/ProSaveBanners';
import ApercuDocumentDialog from '../../src/components/ApercuDocumentDialog';
import { AorLayout } from '../../src/components/aor/AorLayout';
import { FeeDistributionGrid, type FeeDistributionDoc } from '../../src/components/FeeDistributionGrid';
import { FeeDistributionToolbar } from '../../src/components/FeeDistributionToolbar';
import { InvoiceCancellationPanel } from '../../src/components/invoices/InvoiceCancellationPanel';
import type { DPGF } from '../../src/types/dpgf';
import type { Milestone } from '../../src/types';
import { i18nReady } from '../../src/i18n';
import '../../src/index.css';

const dpgf: DPGF = {
  id:'audit-dpgf',projectId:'audit-project',titre:'DPGF de démonstration',version:'1.0',dateCreation:'2026-12-01',statut:'draft',TVA:20,totalHT:12000,totalTTC:14400,
  lots:[{id:'lot1',numero:'01',titre:'Gros œuvre',sousTotal:12000,chapitres:[{id:'ch1',numero:'01.1',titre:'Fondations',lignes:[
    {id:'l1',numero:'01.1.1',designation:'Béton de fondation',unite:'m³',quantite:20,prixUnitaire:300,prixTotal:6000,type:'ouvrage',cctpDescription:'Béton de fondation selon étude de structure.'},
    {id:'l2',numero:'01.1.2',designation:'Dallage armé',unite:'m²',quantite:100,prixUnitaire:60,prixTotal:6000,type:'ouvrage',cctpDescription:'Dallage sur terre-plein, finition talochée.'},
  ]}]}],
};
const noop = () => {};
const asyncNoop = async () => {};
function Fees() {
  const [doc,setDoc] = useState<FeeDistributionDoc>({amount:45000,decimal_precision:2,vat_rate:20});
  const [milestones,setMilestones] = useState<Milestone[]>([]);
  return <>
    <FeeDistributionToolbar feeDistribution={doc.fee_distribution} onFeeDistributionChange={fee_distribution=>setDoc(d=>({...d,fee_distribution}))} decimals={doc.decimal_precision} onDecimalsChange={decimal_precision=>setDoc(d=>({...d,decimal_precision}))} onAddMission={noop} onExportXlsx={noop} onLoadMop={noop}/>
    <div className="overflow-x-auto"><FeeDistributionGrid doc={doc} contacts={[]} onChange={data=>setDoc(d=>({...d,...data}))} milestones={milestones} onMilestonesChange={setMilestones} milestoneEntityField="proposal_id"/></div>
  </>;
}
function Fixture() {
  const scenario=new URLSearchParams(location.search).get('case');
  return <main className="p-4 space-y-4">
    <h1 className="text-xl font-semibold">Recette métier isolée</h1>
    {scenario==='pro-dpgf' && <ProReadOnlyPanel dpgf={dpgf}/>}
    {scenario==='pro-cctp' && <ProReadOnlyPanel dpgf={dpgf} cctp/>}
    {scenario==='pro-estimation' && <ProReadOnlyPanel dpgf={dpgf} estimation/>}
    {scenario==='pro-draft' && <ProDraftBanner enregistreLe={Date.parse('2026-12-01T10:00:00Z')} historique onRestore={asyncNoop} onDiscard={asyncNoop}/>}
    {scenario==='pro-save-error' && <ProSaveFailingBanner failingSince={Date.now()-120000} lastError={{message:'Serveur de test indisponible',status:503}} onRetry={asyncNoop}/>}
    {scenario==='pro-load-error' && <ProLoadErrorPanel erreur={{message:'Serveur de test indisponible',status:503}} onRetry={noop}/>}
    {scenario==='aor-nav' && <AorLayout sections={[
      {id:'reserves',label:'Réserves',count:3,total:12,alert:true,children:<p>Contenu fictif — trois réserves ouvertes</p>},
      {id:'doe',label:'DOE',count:2,total:8,alert:true,children:<p>Contenu fictif — DOE</p>},
      {id:'pv',label:'Réception',count:1,children:<p>Contenu fictif — réception</p>},
      {id:'plans',label:'Plans',count:4,children:<p>Contenu fictif — plans</p>},
    ]}/>}
    {scenario==='ged-format' && <ApercuDocumentDialog nom="Plan-test.dwg" charger={async()=>new ArrayBuffer(0)} onClose={noop} onOuvrir={noop}/>}
    {scenario==='ged-error' && <ApercuDocumentDialog nom="Notice-test.pdf" charger={async()=>{throw new Error('Fichier fictif indisponible');}} onClose={noop} onOuvrir={noop}/>}
    {scenario==='honoraires' && <Fees/>}
    {scenario==='facture-annulee' && <InvoiceCancellationPanel invoice={{id:'audit-invoice',invoice_number:'TEST-001',status:'Cancelled',invoice_type:'invoice',cancelled_at:'2026-12-01',cancelled_source:'archioffice',cancellation_reason:'Motif de recette'}} canWrite/>}
  </main>;
}
void i18nReady.then(()=>createRoot(document.getElementById('root')!).render(<Fixture/>));
