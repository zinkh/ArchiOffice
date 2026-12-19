import { BidCosts, BidBalance } from '../../src/components/BidCosts';
import { CommercialStats, FacetFields } from '../../src/components/TenderAnalysis';
import { type Facets, matches } from '../../shared/tenderFacets';
import type { Tender } from '../../src/types';
import React, { useState } from 'react';
import { createRoot } from 'react-dom/client';
import { i18nReady } from '../../src/i18n';
import { ActivityNotes } from '../../src/components/ActivityNotes';
import { ProjectCategorySelect } from '../../src/components/ProjectCategorySelect';
import '../../src/index.css';

function Fixture() {
  const [category, setCategory] = useState('');
  const [filters, setFilters] = useState<Facets>({});
  const [bid, update] = useState({ id: "demo", status: "Lost" } as Tender);
  if (location.search === "?cost") return <main><BidCosts tender={bid} saved={bid_costs => update({ ...bid, bid_costs })} /><BidBalance rows={[bid]} /></main>;
  if (location.search === '?analysis') {
    const rows = [
      { title: 'Extension du lycée', status: 'Won', submission_deadline: '2025-04-04' },
      { title: 'Rénovation du stade', status: 'Lost', submission_deadline: '2025-01-02' },
      { title: 'Extension du collège', status: 'Submitted', submission_deadline: '2025-05-04' },
    ] as Tender[];
    return <main className="p-4">
      <FacetFields value={filters} change={setFilters} />
      <CommercialStats rows={rows.filter(row => matches(row, filters))} />
    </main>;
  }
  return <main className="p-4">
    <ProjectCategorySelect value={category} onChange={setCategory}
      endpoint="/api/tenders/demo/category" title="Extension du lycée" />
    <ActivityNotes tenderId="demo" />
  </main>;
}

i18nReady.then(() => createRoot(document.getElementById('root')!).render(<Fixture />));
