import type { PartialCatalog } from '../catalog';

/**
 * Second bundled locale (Spanish, FR-022). Intentionally partial: any key omitted here falls back to
 * the default `en` string (key-fallback invariant). Covers the high-traffic chrome.
 */
export const es: PartialCatalog = {
  'app.name': 'NovaFlow',
  'nav.myDay': 'Mi día',
  'nav.board': 'Tablero',
  'nav.table': 'Tabla',
  'nav.timeline': 'Cronograma',
  'nav.calendar': 'Calendario',
  'nav.insights': 'Análisis',
  'nav.query': 'Consulta',
  'nav.conflicts': 'Conflictos',
  'nav.members': 'Miembros',
  'nav.openMenu': 'Abrir menú',
  'nav.skipToContent': 'Saltar al contenido principal',
  'action.help': 'Ayuda',

  'theme.label': 'Tema',
  'theme.light': 'Claro',
  'theme.dark': 'Oscuro',
  'theme.system': 'Según el sistema',
  'locale.label': 'Idioma',

  'action.create': 'Crear',
  'action.cancel': 'Cancelar',
  'action.save': 'Guardar',
  'action.dismiss': 'Descartar',
  'action.clearFilter': 'Limpiar filtro',
  'action.retry': 'Reintentar',
  'action.next': 'Siguiente',
  'action.back': 'Atrás',
  'action.skip': 'Omitir',
  'action.done': 'Listo',
  'action.close': 'Cerrar',

  'board.addTask': 'Añadir tarea',
  'board.moveLeft': 'Mover a la izquierda',
  'board.moveRight': 'Mover a la derecha',
  'status.open': 'Abierto',
  'status.in_progress': 'En curso',
  'status.blocked': 'Bloqueado',
  'status.done': 'Hecho',

  'state.loading': 'Cargando…',
  'state.error': 'Algo salió mal',

  'empty.board.title': 'Aún no hay tareas',
  'empty.board.body': 'Crea tu primera tarea para empezar a trabajar en el tablero.',
  'empty.filtered.title': 'Sin coincidencias',
  'empty.filtered.body': 'Ningún elemento coincide con el filtro o la búsqueda actual.',

  'onboarding.title': 'Bienvenido a NovaFlow',
  'onboarding.reopen': 'Mostrar el recorrido de bienvenida',
};
