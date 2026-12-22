import '../../src/index.css';
import React, { useState } from 'react';
import { createRoot } from 'react-dom/client';
import { i18nReady } from '../../src/i18n';
import { TenderDecision } from '../../src/components/TenderDecision';
import type { Tender } from '../../src/types';

function Fixture() {
  const [tender, setTender] = useState<Tender>({
    id: 'demo', title: 'Collège', client: 'Metz', status: 'Draft', notes: '', value: 0,
    submission_deadline: '2099-01-01', specialties_list: [{ id: 's', specialty_name: 'Structure', tender_id: 'demo' }],
  });
  return <TenderDecision tender={tender} onSaved={bid_assessment => setTender({ ...tender, bid_assessment })} />;
}
i18nReady.then(() => createRoot(document.getElementById('root')!).render(<Fixture />));
