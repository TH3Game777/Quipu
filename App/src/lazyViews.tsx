import { lazy, Suspense, type ComponentProps } from "react";

// These sections are downloaded only when first opened, so Quipu starts faster.
// The service worker keeps them for offline use.
const LazyRichNoteEditor = lazy(() => import("./RichNoteEditor").then((module) => ({ default: module.RichNoteEditor })));
const LazyTrackingPage = lazy(() => import("./TrackingPage").then((module) => ({ default: module.TrackingPage })));
const LazyWeatherPage = lazy(() => import("./WeatherPage").then((module) => ({ default: module.WeatherPage })));

const loading = <div className="lazy-loading" role="status">Cargando…</div>;

export function RichNoteEditor(props: ComponentProps<typeof LazyRichNoteEditor>) {
  return <Suspense fallback={loading}><LazyRichNoteEditor {...props} /></Suspense>;
}
export function TrackingPage(props: ComponentProps<typeof LazyTrackingPage>) {
  return <Suspense fallback={loading}><LazyTrackingPage {...props} /></Suspense>;
}
export function WeatherPage() {
  return <Suspense fallback={loading}><LazyWeatherPage /></Suspense>;
}
const LazyCalendarImportDialog = lazy(() => import("./CalendarImportDialog").then((module) => ({ default: module.CalendarImportDialog })));
const LazyNoteImportDialog = lazy(() => import("./NoteImportDialog").then((module) => ({ default: module.NoteImportDialog })));
const LazyMicrosoftTodoImportDialog = lazy(() => import("./MicrosoftTodoImportDialog").then((module) => ({ default: module.MicrosoftTodoImportDialog })));
export function CalendarImportDialog(props: ComponentProps<typeof LazyCalendarImportDialog>) {
  return <Suspense fallback={null}><LazyCalendarImportDialog {...props} /></Suspense>;
}
export function NoteImportDialog(props: ComponentProps<typeof LazyNoteImportDialog>) {
  return <Suspense fallback={null}><LazyNoteImportDialog {...props} /></Suspense>;
}
export function MicrosoftTodoImportDialog(props: ComponentProps<typeof LazyMicrosoftTodoImportDialog>) {
  return <Suspense fallback={null}><LazyMicrosoftTodoImportDialog {...props} /></Suspense>;
}
