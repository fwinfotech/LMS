// @novaflow/reporting — the framework-agnostic dashboards & reporting core (epic 049). Owns the
// dashboard domain model, widget resolution, the selection→scope mapper, and CSV/PDF serialization
// behind a port. Browser-safe and server-safe: no `pg`, no Node-only APIs. Web + mobile + the
// sync-server import the SAME logic from here (Constitution X) — no per-platform re-implementation.
//
export { escapeField, parseCsv, serializeCsv } from './csv';
export {
  addWidget,
  cloneDashboard,
  type Dashboard,
  defaultLayout,
  isWidgetKind,
  makeDashboard,
  moveWidget,
  normalizeOrder,
  removeWidget,
  reorderWidgets,
  type Widget,
  WIDGET_KINDS,
  type WidgetKind,
  type WidgetLayout,
} from './dashboard';
export {
  buildCsvExport,
  buildExport,
  buildPdfExport,
  DEFAULT_CSV_ROW_CAP,
  DEFAULT_PDF_ELEMENT_CAP,
  type ExportArtifact,
  type ExportMeta,
} from './export';
export {
  type PdfRenderer,
  type RenderedArtifact,
  type ReportDocument,
  type ReportSection,
  TableSectionPdfRenderer,
} from './pdf-port';
export {
  type NarrowedScope,
  type NotApplicableScope,
  pruneSelection,
  scopeForWidget,
  type WidgetScope,
} from './selection-scope';
export {
  type AnalyticDescriptor,
  type AnalyticResolution,
  type ResolutionContext,
  resolveWidget,
  type SavedViewResolution,
  type UnavailableResolution,
  type WidgetResolution,
} from './widget-resolution';
