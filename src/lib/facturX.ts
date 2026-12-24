// Shared Factur-X / EN 16931 invoice mapping — the single source of truth for
// turning ArchiOffice's invoice model into the two representations the app
// actually needs:
//   - buildFacturXCiiXml(): a self-contained CII XML string, downloaded
//     alongside the PDF export (InvoiceGenerator.tsx) so a tenant always has
//     a structured-data copy on hand, independent of any e-invoicing platform.
//   - buildEnInvoiceData(): an EN16931 JSON object fed to SuperPDP's
//     `/v1.beta/invoices/convert?from=en16931&to=cii` endpoint when actually
//     transmitting an invoice (server.ts's /api/superpdp/send/:invoiceId).
// These used to be two independent, hand-rolled implementations (one in
// InvoiceGenerator.tsx, one in server.ts) that could silently drift apart —
// e.g. a VAT-rate rounding tweak made in one and forgotten in the other,
// invisible until a client or SuperPDP itself rejects an invoice. Both now
// derive from the same FacturXInvoiceData shape and the same computeTotals()
// helper, so a change to invoice math only has one place to go wrong.
//
// Caveat (see the engineering-maturity plan, Phase 3): this module is
// unit-tested for structural/mapping correctness (tests/facturX.test.ts), but
// has NOT been validated against the real EN16931/Factur-X XSD or a
// PDP-accepted sample — this sandbox has no network access to fetch the
// schema. Treat the XML/JSON shape as "matches the pre-existing
// implementations' intent," not as a certified-compliant guarantee.

import { arrondiCentime, montantsDesLignes, montantTtc, tauxTvaOu, type VentilationTva } from './invoiceTotals';

export interface FacturXLineItem {
  description: string;
  quantity: number;
  unitPrice: number;
  vatRate: number;
}

export interface FacturXParty {
  name: string;
  address?: string;
  siret?: string;
  vatNumber?: string;
  email?: string;
}

export interface FacturXInvoiceData {
  invoiceNumber: string;
  /** 'acompte' → CII TypeCode 386 (deposit invoice); 'avoir' → 381 (credit note); anything else → 380 (standard). */
  invoiceType?: 'standard' | 'acompte' | 'avoir';
  issueDate: string; // YYYY-MM-DD
  dueDate?: string; // YYYY-MM-DD
  currency?: string; // default EUR
  /** Header-level VAT rate (ApplicableTradeTax / vat_break_down) — used when the lines don't match the invoice totals (see ventilationTva). */
  vatRate: number;
  items: FacturXLineItem[];
  /** Used as the single line's name when items is empty — buildEnInvoiceData() only. */
  description?: string;
  seller: FacturXParty & { iban?: string; bic?: string };
  buyer: FacturXParty;
  /**
   * Overrides computeFacturXTotals(items) when given. The server passes the
   * invoice's own stored amount/tax_amount/total_amount here (its source of
   * truth — e.g. an acompte invoice bills a percentage of a mission, not
   * necessarily the sum of its display line items), while the client leaves
   * this unset so totals stay live-computed from the items being edited.
   */
  totals?: FacturXTotals;
}

export interface FacturXTotals {
  net: number;
  vat: number;
  gross: number;
}

export function computeFacturXTotals(items: FacturXLineItem[]): FacturXTotals {
  const { net, vat, gross } = montantsDesLignes(enLignes(items));
  return { net, vat, gross };
}

const enLignes = (items: FacturXLineItem[]) =>
  items.map(i => ({ quantity: i.quantity, unit_price: i.unitPrice, vat_rate: i.vatRate }));

/**
 * TVA ventilée par taux (EN 16931 BG-23) : une entrée par taux présent sur les
 * lignes. Quand les lignes ne correspondent pas aux totaux de la facture
 * (acompte dont les lignes décrivent la mission entière), une seule entrée au
 * taux de l'en-tête, sur les totaux de la facture.
 */
export function ventilationTva(items: FacturXLineItem[], totals: FacturXTotals, headerRate: number): VentilationTva[] {
  const lignes = montantsDesLignes(enLignes(items));
  const conforme = items.length > 0
    && arrondiCentime(lignes.net) === arrondiCentime(totals.net)
    && arrondiCentime(lignes.vat) === arrondiCentime(totals.vat);
  return conforme ? lignes.tva : [{ taux: headerRate, base: totals.net, montant: totals.vat }];
}

/**
 * Totaux d'une ligne `invoices` pour une transmission (SuperPDP, Chorus Pro).
 * Une facture ancienne enregistrée avec une TVA et un TTC à zéro est
 * complétée depuis son HT : elle ne part jamais avec un TTC nul.
 */
export function totauxFactureEnregistree(invoice: { amount?: unknown; tax_amount?: unknown; total_amount?: unknown; vat_rate?: unknown }): FacturXTotals {
  const net = arrondiCentime(invoice.amount);
  const gross = arrondiCentime(montantTtc(invoice));
  const sansTotal = !Number(invoice.total_amount);
  const vat = sansTotal || invoice.tax_amount === null || invoice.tax_amount === undefined
    ? arrondiCentime(gross - net) : arrondiCentime(invoice.tax_amount);
  return { net, vat, gross };
}

/** Taux d'une ligne enregistrée, à défaut celui de la facture. */
export const tauxLigne = (item: { vat_rate?: unknown }, headerRate: number): number => tauxTvaOu(item.vat_rate, headerRate);

function escapeXml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

/** Self-contained Cross Industry Invoice XML (EN 16931 — Factur-X Basic profile). */
/**
 * Un avoir est stocké en montants négatifs (sa somme avec la facture
 * corrigée vaut zéro) ; EN 16931 le décrit au contraire par le type 381 et des
 * montants positifs. Rendre les deux cohérents ici évite un double signe.
 */
function asCreditNoteData(data: FacturXInvoiceData): FacturXInvoiceData {
  if (data.invoiceType !== 'avoir') return data;
  // Tout le document change de signe d'un bloc : une ligne de remise garde
  // ainsi son signe opposé à celui des autres lignes.
  const negatif = data.items.reduce((s, i) => s + i.quantity * i.unitPrice, 0) < 0;
  return {
    ...data,
    items: negatif ? data.items.map(item => ({ ...item, unitPrice: -item.unitPrice })) : data.items,
    totals: data.totals
      ? { net: Math.abs(data.totals.net), vat: Math.abs(data.totals.vat), gross: Math.abs(data.totals.gross) }
      : undefined,
  };
}

function typeCode(invoiceType: FacturXInvoiceData['invoiceType']): string {
  if (invoiceType === 'acompte') return '386';
  if (invoiceType === 'avoir') return '381';
  return '380';
}

export function buildFacturXCiiXml(input: FacturXInvoiceData): string {
  const data = asCreditNoteData(input);
  const { net, vat, gross } = data.totals ?? computeFacturXTotals(data.items);
  const tva = ventilationTva(data.items, { net, vat, gross }, data.vatRate);
  const currency = data.currency || 'EUR';
  const sellerName = data.seller.name || 'Architecte';

  return `<?xml version="1.0" encoding="UTF-8"?>
<rsm:CrossIndustryInvoice xmlns:qdt="urn:un:unece:uncefact:data:standard:QualifiedDataType:100" xmlns:ram="urn:un:unece:uncefact:data:standard:ReusableAggregateBusinessInformationEntity:100" xmlns:udt="urn:un:unece:uncefact:data:standard:UnqualifiedDataType:100" xmlns:rsm="urn:un:unece:uncefact:data:standard:CrossIndustryInvoice:100" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance">
  <rsm:ExchangedDocumentContext>
    <ram:GuidelineSpecifiedDocumentContextParameter>
      <ram:ID>urn:cen.eu:en16931:2017#compliant#urn:factur-x.eu:1p0:basic</ram:ID>
    </ram:GuidelineSpecifiedDocumentContextParameter>
  </rsm:ExchangedDocumentContext>
  <rsm:ExchangedDocument>
    <ram:ID>${escapeXml(data.invoiceNumber)}</ram:ID>
    <ram:TypeCode>${typeCode(data.invoiceType)}</ram:TypeCode>
    <ram:IssueDateTime>
      <udt:DateTimeString format="102">${data.issueDate.replace(/-/g, '')}</udt:DateTimeString>
    </ram:IssueDateTime>
  </rsm:ExchangedDocument>
  <rsm:SupplyChainTransaction>
    ${data.items.map((item, idx) => `
    <ram:IncludedSupplyChainTradeLineItem>
      <ram:AssociatedDocumentLineDocument>
        <ram:LineID>${idx + 1}</ram:LineID>
      </ram:AssociatedDocumentLineDocument>
      <ram:SpecifiedTradeProduct>
        <ram:Name>${escapeXml(item.description)}</ram:Name>
      </ram:SpecifiedTradeProduct>
      <ram:SpecifiedLineTradeAgreement>
        <ram:NetPriceProductTradePrice>
          <ram:ChargeAmount>${item.unitPrice.toFixed(2)}</ram:ChargeAmount>
        </ram:NetPriceProductTradePrice>
      </ram:SpecifiedLineTradeAgreement>
      <ram:SpecifiedLineTradeDelivery>
        <ram:BilledQuantity unitCode="HUR">${item.quantity}</ram:BilledQuantity>
      </ram:SpecifiedLineTradeDelivery>
      <ram:SpecifiedLineTradeSettlement>
        <ram:ApplicableTradeTax>
          <ram:TypeCode>VAT</ram:TypeCode>
          <ram:CategoryCode>S</ram:CategoryCode>
          <ram:RateApplicablePercent>${item.vatRate}</ram:RateApplicablePercent>
        </ram:ApplicableTradeTax>
        <ram:SpecifiedTradeSettlementLineMonetarySummation>
          <ram:LineTotalAmount>${(item.quantity * item.unitPrice).toFixed(2)}</ram:LineTotalAmount>
        </ram:SpecifiedTradeSettlementLineMonetarySummation>
      </ram:SpecifiedLineTradeSettlement>
    </ram:IncludedSupplyChainTradeLineItem>`).join('')}
    <ram:ApplicableHeaderTradeAgreement>
      <ram:SellerTradeParty>
        <ram:Name>${escapeXml(sellerName)}</ram:Name>
        <ram:SpecifiedLegalOrganization>
          <ram:ID schemeID="0002">${escapeXml((data.seller.siret || '').replace(/\s/g, ''))}</ram:ID>
        </ram:SpecifiedLegalOrganization>
        <ram:PostalTradeAddress>
          <ram:LineOne>${escapeXml(data.seller.address || '')}</ram:LineOne>
          <ram:CountryID>FR</ram:CountryID>
        </ram:PostalTradeAddress>
        <ram:SpecifiedTaxRegistration>
          <ram:ID schemeID="VA">${escapeXml((data.seller.vatNumber || '').replace(/\s/g, ''))}</ram:ID>
        </ram:SpecifiedTaxRegistration>
      </ram:SellerTradeParty>
      <ram:BuyerTradeParty>
        <ram:Name>${escapeXml(data.buyer.name || 'Client')}</ram:Name>${data.buyer.siret ? `
        <ram:SpecifiedLegalOrganization>
          <ram:ID schemeID="0002">${escapeXml(data.buyer.siret.replace(/\s/g, ''))}</ram:ID>
        </ram:SpecifiedLegalOrganization>` : ''}
        <ram:PostalTradeAddress>
          <ram:LineOne>${escapeXml(data.buyer.address || '')}</ram:LineOne>
          <ram:CountryID>FR</ram:CountryID>
        </ram:PostalTradeAddress>${data.buyer.vatNumber ? `
        <ram:SpecifiedTaxRegistration>
          <ram:ID schemeID="VA">${escapeXml(data.buyer.vatNumber.replace(/\s/g, ''))}</ram:ID>
        </ram:SpecifiedTaxRegistration>` : ''}
      </ram:BuyerTradeParty>
    </ram:ApplicableHeaderTradeAgreement>
    <ram:ApplicableHeaderTradeSettlement>
      <ram:InvoiceCurrencyCode>${currency}</ram:InvoiceCurrencyCode>
      <ram:SpecifiedTradeSettlementPaymentMeans>
        <ram:TypeCode>30</ram:TypeCode>
        <ram:PayeePartyCredential>
          <ram:IBANID>${escapeXml((data.seller.iban || '').replace(/\s/g, ''))}</ram:IBANID>
        </ram:PayeePartyCredential>
      </ram:SpecifiedTradeSettlementPaymentMeans>${tva.map(tx => `
      <ram:ApplicableTradeTax>
        <ram:CalculatedAmount>${tx.montant.toFixed(2)}</ram:CalculatedAmount>
        <ram:TypeCode>VAT</ram:TypeCode>
        <ram:BasisAmount>${tx.base.toFixed(2)}</ram:BasisAmount>
        <ram:CategoryCode>S</ram:CategoryCode>
        <ram:RateApplicablePercent>${tx.taux}</ram:RateApplicablePercent>
      </ram:ApplicableTradeTax>`).join('')}
      <ram:SpecifiedTradePaymentTerms>
        <ram:DueDateDateTime>
          <udt:DateTimeString format="102">${(data.dueDate || '').replace(/-/g, '')}</udt:DateTimeString>
        </ram:DueDateDateTime>
      </ram:SpecifiedTradePaymentTerms>
      <ram:SpecifiedTradeSettlementHeaderMonetarySummation>
        <ram:LineTotalAmount>${net.toFixed(2)}</ram:LineTotalAmount>
        <ram:TaxBasisTotalAmount>${net.toFixed(2)}</ram:TaxBasisTotalAmount>
        <ram:TaxTotalAmount currencyID="${currency}">${vat.toFixed(2)}</ram:TaxTotalAmount>
        <ram:GrandTotalAmount>${gross.toFixed(2)}</ram:GrandTotalAmount>
        <ram:DuePayableAmount>${gross.toFixed(2)}</ram:DuePayableAmount>
      </ram:SpecifiedTradeSettlementHeaderMonetarySummation>
    </ram:ApplicableHeaderTradeSettlement>
  </rsm:SupplyChainTransaction>
</rsm:CrossIndustryInvoice>`;
}

export interface EnInvoiceJson {
  number: string;
  issue_date: string;
  type_code: string;
  currency_code: string;
  process_control: { specification_identifier: string };
  payment_due_date?: string;
  seller: {
    name: string;
    electronic_address: { value: string; scheme: string };
    postal_address: { address_line1: string; country_code: string };
    vat_identifier?: string;
    legal_registration_identifier?: { value: string; scheme: string };
  };
  buyer: {
    name: string;
    postal_address: { address_line1?: string; country_code: string };
    vat_identifier?: string;
    legal_registration_identifier?: { value: string; scheme: string };
  };
  totals: {
    sum_invoice_lines_amount: string;
    total_without_vat: string;
    total_vat_amount: { value: string };
    total_with_vat: string;
    amount_due_for_payment: string;
  };
  vat_break_down: Array<{
    vat_category_code: string;
    vat_category_rate: string;
    vat_category_taxable_amount: string;
    vat_category_tax_amount: string;
  }>;
  lines: Array<{
    identifier: string;
    invoiced_quantity: string;
    invoiced_quantity_code: string;
    net_amount: string;
    item_information: { name: string };
    price_details: { item_net_price: string };
    vat_information: { vat_category_code: string; vat_category_rate: string };
  }>;
}

/** EN16931 JSON payload for SuperPDP's `from=en16931&to=cii` conversion endpoint. */
export function buildEnInvoiceData(input: FacturXInvoiceData): EnInvoiceJson {
  const data = asCreditNoteData(input);
  const { net, vat, gross } = data.totals ?? computeFacturXTotals(data.items);
  const sellerName = data.seller.name || 'Architecte';
  const sellerEmail = data.seller.email || '';

  const lines = data.items.length > 0 ? data.items.map((item, idx) => ({
    identifier: String(idx + 1),
    invoiced_quantity: String(item.quantity),
    invoiced_quantity_code: 'C62',
    net_amount: (item.quantity * item.unitPrice).toFixed(2),
    item_information: { name: item.description || 'Prestation' },
    price_details: { item_net_price: item.unitPrice.toFixed(2) },
    vat_information: { vat_category_code: 'S', vat_category_rate: String(item.vatRate) },
  })) : [{
    identifier: '1',
    invoiced_quantity: '1',
    invoiced_quantity_code: 'C62',
    net_amount: net.toFixed(2),
    item_information: { name: data.description || 'Honoraires d\'architecture' },
    price_details: { item_net_price: net.toFixed(2) },
    vat_information: { vat_category_code: 'S', vat_category_rate: String(data.vatRate) },
  }];

  return {
    number: data.invoiceNumber,
    issue_date: data.issueDate,
    type_code: typeCode(data.invoiceType),
    currency_code: data.currency || 'EUR',
    process_control: { specification_identifier: 'urn:cen.eu:en16931:2017' },
    payment_due_date: data.dueDate || undefined,
    seller: {
      name: sellerName,
      electronic_address: { value: sellerEmail || 'contact@cabinet.fr', scheme: 'EM' },
      postal_address: { address_line1: data.seller.address || '', country_code: 'FR' },
      ...(data.seller.vatNumber ? { vat_identifier: data.seller.vatNumber } : {}),
      ...(data.seller.siret ? { legal_registration_identifier: { value: data.seller.siret, scheme: '0002' } } : {}),
    },
    // A French invoice's Maître d'Ouvrage carries the same legal mentions as
    // the seller when it's a company (SIRET, VAT number) — this used to be
    // dropped entirely regardless of what the caller passed in `data.buyer`.
    buyer: {
      name: data.buyer.name || 'Client',
      postal_address: { address_line1: data.buyer.address || '', country_code: 'FR' },
      ...(data.buyer.vatNumber ? { vat_identifier: data.buyer.vatNumber } : {}),
      ...(data.buyer.siret ? { legal_registration_identifier: { value: data.buyer.siret, scheme: '0002' } } : {}),
    },
    totals: {
      sum_invoice_lines_amount: net.toFixed(2),
      total_without_vat: net.toFixed(2),
      total_vat_amount: { value: vat.toFixed(2) },
      total_with_vat: gross.toFixed(2),
      amount_due_for_payment: gross.toFixed(2),
    },
    vat_break_down: ventilationTva(data.items, { net, vat, gross }, data.vatRate).map(tx => ({
      vat_category_code: 'S',
      vat_category_rate: String(tx.taux),
      vat_category_taxable_amount: tx.base.toFixed(2),
      vat_category_tax_amount: tx.montant.toFixed(2),
    })),
    lines,
  };
}
