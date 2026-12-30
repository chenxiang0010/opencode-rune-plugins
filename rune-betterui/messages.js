"use strict";
// Reads pages of a session's messages and keeps only the words a card or a drawing can be in. A message carries its
// screenshots whole, and the host keeps every answer decoded in the plugin's 64 MB for as long as it runs: a few pages of
// a chat full of pictures stopped the plugin. So each page is given back to the host as soon as its words are taken.
const Loose = require("./loose");
const WORDS = /betterui|<!--pizarra|```+[ \t]*ui/i;
const MAX_PAGES = 120;

// The message's JSON without its long inline files, so that decoding it does not copy them.
function withoutFiles(text) {
  const out = [];
  let from = 0, at = text.indexOf('"data:');
  while (at >= 0) {
    const end = text.indexOf('"', at + 1);
    if (end < 0) break;
    // An escaped quote on either side is a data URI quoted inside a text: that one stays.
    if (end - at > 1000 && text[at - 1] !== "\\" && text[end - 1] !== "\\") { out.push(text.slice(from, at + 1)); from = end; }
    at = text.indexOf('"data:', end);
  }
  return from ? out.join("") + text.slice(from) : text;
}

// `deps`: warn and textOf, which gives a decoded message's words.
exports.reader = (Server, deps) => {
  const pages = new Map(); // path -> { version, items, json, generation }
  let serial = 0;
  function slim(row) {
    const id = row.id, kind = row.kind;
    let text = "";
    // A short message of the user's: its words, by which a reaction without its fence is known (loose.js).
    if (kind === "user") {
      if (row.text.length < Loose.SHORT) { try { text = JSON.stringify({ type: kind, text: Loose.asked(JSON.parse(row.text)) }); } catch (e) { deps.warn("message", e); } }
    } else if (WORDS.test(row.text) || (kind === "assistant" && Loose.MAYBE.test(row.text))) {
      try { text = JSON.stringify({ type: kind, content: [{ type: "text", text: deps.textOf(JSON.parse(withoutFiles(row.text))) }] }); } catch (e) { deps.warn("message", e); }
    }
    return { id, kind, text };
  }
  // As Server.Resource with `items`: the last answer stays while a newer one is on its way or fails.
  return (path, version) => {
    const old = pages.get(path);
    if (old && old.version === version) return Object.assign({ status: "ready" }, old);
    const res = Server.Resource(path, version, true);
    if (!res || !Server.Invalidate) return res;
    if (res.status !== "ready" || !res.items) return old && res.status !== "ready" ? Object.assign({}, old, { status: res.status, error: res.error }) : res;
    const page = { version, items: res.items.map(slim), json: { cursor: res.json && res.json.cursor }, generation: ++serial };
    pages.delete(path);
    pages.set(path, page);
    if (pages.size > MAX_PAGES) pages.delete(pages.keys().next().value);
    Server.Invalidate(path);
    return Object.assign({ status: "ready" }, page);
  };
};
exports.withoutFiles = withoutFiles;
