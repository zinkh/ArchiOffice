// Couche commune à ArchiOffice et au module d'agents : lecture des documents, OCR, accès web
// protégé, identité du cabinet. Les modèles d'IA sont dans ./llm. Aucun agent ici.
export { extractKnowledgeDocText, readStorageObject } from './documentReading.js';
export { OCR_PARTIAL_MARKER } from './ocr.js';
export { SCANNED_PAGES_MARKER } from './scannedPages.js';
export { fetchBinaryUrlSafely } from './webFetch.js';
export { setExternalFileReader, type ExternalFileReader } from './externalFiles.js';
export { extractDocumentText, withTextExtractionTimeout, MAX_EXTRACTED_TEXT_CHARS } from './documentTextExtraction.js';
export {
  describeDocumentParser, setDocumentParserEngine, setDocumentParserSettingsClient,
  invalidateDocumentParserCache, DOCUMENT_PARSER_ENGINES, type DocumentParserEngine,
} from './documentParser.js';
export { isNomicConfigured, nomicUploadFile, nomicExtract, nomicContentType, nomicParseResultToText, NomicError } from './nomic.js';
export { loadAgencyIdentity, type AgencyIdentity } from './agencyIdentity.js';
