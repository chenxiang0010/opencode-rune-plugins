// The end-of-call card instructions, written next to the call's transcript (calls/<stamp>.card.md) so the prompt the
// plugin posts in the chat stays one line: the chat shows the prompt's text as is (it ignores `displayText` and shows
// HTML comments in user bubbles), so anything put in the prompt is on screen. The plugin names the section to follow:
// "BetterUI" when that plugin is on, "Rune UI" otherwise. Both templates are the syntax itself, so the summary turn
// never goes looking for a skill (a bot once hunted a missing `rune-ui` skill across the disk and hung the run).

/** "14s", "1m 04s": the same format the plugin shows. */
export function formatDuration(seconds) {
  const total = Math.max(0, Math.round(Number(seconds) || 0));
  const mins = Math.floor(total / 60);
  const secs = total % 60;
  return mins > 0 ? `${mins}m ${String(secs).padStart(2, '0')}s` : `${secs}s`;
}

const clean = (s) => String(s || '').replace(/["\r\n]/g, ' ').trim();

/** Markdown with a "BetterUI" and a "Rune UI" section; `dur` and `provider` are filled in. */
export function cardInstructions({ durationSec, provider }) {
  const dur = formatDuration(durationSec);
  const prov = clean(provider) || 'voice';
  return [
    '# Tarjeta de fin de llamada',
    '',
    'Escribe la respuesta directamente con la plantilla de tu seccion: NO cargues skills, NO uses mas herramientas ni busques la sintaxis; ya la tienes aqui. Rellena solo los textos <entre comillas angulares>. Despues, la transcripcion literal del archivo de la llamada en un bloque de cita Markdown. Nada mas.',
    '',
    '## BetterUI',
    '',
    'Empieza la respuesta con exactamente este comentario oculto (el chat no lo muestra; se dibuja como tarjeta). Un Event por punto acordado o hecho (tono "success") o pendiente (tono "warning"); 2 o 3 sugerencias cortas para seguir la conversacion; nunca uses comillas dobles dentro de un texto; cada linea es `nombre = ...`; nada de Markdown dentro del comentario. No repitas el resumen en prosa: la tarjeta ya lo muestra.',
    '',
    '<!--betterui',
    `root = Card("Llamada de voz", "${dur} · ${prov}", "chat", [points, facts, next])`,
    'points = Timeline([Event("<punto acordado o hecho>", "", "<detalle breve>", "success"), Event("<pendiente, si hay>", "", "", "warning")])',
    `facts = KeyValue([["Duracion", "${dur}"], ["Proveedor", "${prov}"], ["Tema", "<tema en 2-4 palabras>"]])`,
    'next = Suggestions(["<siguiente pregunta util>", "<otra>"])',
    '-->',
    '',
    '## Rune UI',
    '',
    'Empieza la respuesta con exactamente un bloque ```ui (outline nativo de Rune). Un item por punto acordado o pendiente; maximo 30 lineas; hijos indentados con 2 espacios; no inventes colores ni tamanos, el tono va solo entre llaves {done|proposal|risk|working}. Despues, un resumen en prosa de 2-3 puntos.',
    '',
    '```ui',
    'box Llamada de voz',
    '  item {done} <punto acordado o hecho>',
    '  item {proposal} <pendiente, si hay>',
    `  kv Duracion: ${dur}`,
    `  kv Proveedor: ${prov}`,
    '  chips voz, resumen',
    '```',
    '',
  ].join('\n');
}
