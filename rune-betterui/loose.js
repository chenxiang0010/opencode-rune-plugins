"use strict";
// A reaction whose fence the model forgot: the chat shows its two lines as they are, "🚀" and "excited dancing #89". The
// number is the proof that it is one: server/index.ts gave it to that very message, and here it is worked out again.
// The host has no way to take the words away, so the picture goes under them (the footer in init.js).
const TAGGED = /^\[(MOBILE|DESKTOP)_CLIENT/, LONGEST = 160;
// The same number as `roll` in server/index.ts (test/loose.mjs keeps the two alike).
function roll(seed) {
  let h = 2166136261;
  for (let i = 0; i < seed.length; i++) h = Math.imul(h ^ seed.charCodeAt(i), 16777619) >>> 0;
  h = Math.imul(h ^ (h >>> 16), 2246822507) >>> 0;
  h = Math.imul(h ^ (h >>> 13), 3266489909) >>> 0;
  return (h ^ (h >>> 16)) >>> 0;
}
// The words of a user's message that may have got a number, as `closing` in server/index.ts; "" for one that never does:
// long, a question, with an attachment, or from the phone, which gets no block.
function asked(m) {
  if (!m || typeof m !== "object") return "";
  const files = m.files || m.attachments, from = m.metadata && m.metadata.notification;
  if ((files && Object.keys(files).length) || (from && from.callbackURL)) return "";
  const parts = m.content && typeof m.content === "object" ? Object.values(m.content) : [{ type: "text", text: m.text === undefined ? m.content : m.text }];
  if (parts.some((p) => !p || p.type !== "text" || String(p.text).startsWith("[MOBILE_CLIENT"))) return "";
  const own = parts.filter((p) => !TAGGED.test(p.text)), text = String((own[0] && own[0].text) || "").trim();
  return !text || text.length > LONGEST || /[?¿`]|https?:/.test(text) || text.startsWith("/") ? "" : text;
}
// The two lines, when a reply is only them; null for anything else.
function loose(text) {
  const m = /^(\S{1,4})[ \t]*\r?\n[ \t]*([^\r\n`]{1,60}#(\d{1,3}))$/.exec(String(text || "").trim());
  return m && !/[\w`]/.test(m[1]) ? { code: m[1] + "\n" + m[2], n: Number(m[3]) } : null;
}
// Whether `n` is the number of a message: `times` says how often the user had sent those same words by then.
const given = (sid, words, times, n) => { for (let i = 1; i <= times; i++) if (roll(sid + "|" + words + "|" + i + "|number") % 1000 === n) return true; return false; };
module.exports = { roll, asked, loose, given, MAYBE: /#\d{1,3}(?:\\[nrt]|\s)*"/, SHORT: 4000 };
