// A card's preview and activity line from its newest assistant messages: a port of activity.ts.

const Text = require("./text");

/**
 * Category: "read" | "search" | "web" | "run" | "edit" | "agent" | "other"
 * ActivityWords: { active: { [category]: string }, done: { [category]: string }, thinking: string }
 */

const Activity = {};

Activity.CATEGORIES = ["read", "search", "web", "run", "edit", "agent", "other"];

function isTable(value) {
  return typeof value === "object" && value !== null;
}

// Lua's `string.lower`: ASCII letters only.
function asciiLower(s) {
  return s.replace(/[A-Z]/g, (c) => c.toLowerCase());
}

// A host table as a plain array, in order (`#t` / `ipairs` in the Luau).
function listOf(value) {
  return isTable(value) ? Object.values(value) : [];
}

function label(name) {
  let last = name;
  for (const part of name.replace(/__/g, ".").split(".")) {
    if (part !== "") {
      last = part;
    }
  }
  return asciiLower(last !== "" ? last : name);
}

function startsWithAny(s, words) {
  for (const word of words) {
    if (s.startsWith(word)) {
      return true;
    }
  }
  return false;
}

function containsAny(s, words) {
  for (const word of words) {
    if (s.includes(word)) {
      return true;
    }
  }
  return false;
}

Activity.categoryOf = function categoryOf(name) {
  const tool = label(name);
  if (startsWithAny(tool, ["bash", "shell", "command", "exec", "execute", "run", "terminal", "powershell"])) {
    return "run";
  } else if (containsAny(tool, ["edit", "write", "patch", "apply", "todowrite"])) {
    return "edit";
  } else if (containsAny(tool, ["websearch", "webfetch", "fetch", "browse", "url", "browser"])) {
    return "web";
  } else if (containsAny(tool, ["subagent", "task", "agent"])) {
    return "agent";
  } else if (containsAny(tool, ["grep", "glob", "search", "find", "list", "ls"])) {
    return "search";
  } else if (containsAny(tool, ["read", "view", "cat", "open", "skill"])) {
    return "read";
  }
  return "other";
};

const HINT_KEYS = ["description", "command", "filePath", "path", "pattern", "query", "url", "file"];

/** The one input detail that says what a call is about: the command, the file it reads, the query. */
Activity.hintOf = function hintOf(input) {
  if (!isTable(input)) {
    return "";
  }
  for (const key of HINT_KEYS) {
    const value = input[key];
    if (typeof value === "string" && Text.trim(value) !== "") {
      let text = value;
      if (key === "filePath" || key === "path" || key === "file") {
        const tail = /([^\\/]+)[\\/]*$/.exec(value);
        text = tail ? tail[1] : value;
      }
      return Text.clip(Text.squash(text), 60);
    }
  }
  return "";
};

// Lua `%s` is ASCII whitespace.
const TABLE_RULE = /^[ \t\n\v\f\r|:-]+$/;
const BULLET = /^[ \t\n\v\f\r]*[-*+][ \t\n\v\f\r]+/;
const NUMBERED = /^[ \t\n\v\f\r]*\d+[.)][ \t\n\v\f\r]+/;

/** Markdown read as plain text: no table pipes or rules, list markers, emphasis, headings or code fences. */
Activity.collapse = function collapse(text, limit) {
  let s = Text.stripTag(text, "background-result");
  s = Text.stripFences(s);
  const lines = [];
  for (let line of s.split("\n")) {
    // Table rules: |---|:---:|
    if (line.includes("---") && TABLE_RULE.test(line)) {
      line = " ";
    }
    line = line.replace(/\|/g, " ");
    line = line.replace(BULLET, "");
    line = line.replace(NUMBERED, "");
    lines.push(line);
  }
  s = lines.join("\n");
  s = s.replace(/\[([^\]]+)\]\([^)]*\)/g, "$1");
  s = s.replace(/[#*_`>~]+/g, " ");
  return Text.clip(Text.squash(s), limit ?? 400);
};

/** Session statuses that mean the session waits on the user: its detail state is "attention". */
Activity.isAttention = function isAttention(status) {
  return status === "waiting-permission" || status === "waiting-question";
};

/** What `read` returns for a session without assistant messages. */
Activity.NOTHING = Object.freeze({ preview: "", work: undefined, done: Object.freeze([]) });

/**
 * What the newest assistant messages say, without a word of any language: `{ preview, work?, done }`, with `work` the
 * step in progress (`{ category, hint }` or `{ thinking: true }`) and `done` the three kinds of work it did most.
 * Messages are newest first, as `/api/session/<id>/message?type=assistant&order=desc` lists them.
 */
Activity.read = function read(messages) {
  const assistants = [];
  for (const message of listOf(messages)) {
    if (isTable(message) && message.type === "assistant" && isTable(message.content)) {
      assistants.push(message);
    }
  }

  let preview = "";
  for (const message of assistants) {
    const content = listOf(message.content);
    for (let i = content.length - 1; i >= 0; i--) {
      const part = content[i];
      if (part.type === "text" && typeof part.text === "string" && Text.trim(part.text) !== "") {
        preview = Activity.collapse(part.text);
        break;
      }
    }
    if (preview !== "") {
      break;
    }
  }

  let work;
  const newest = assistants.length > 0 ? listOf(assistants[0].content) : [];
  let tool;
  for (let i = newest.length - 1; i >= 0; i--) {
    if (newest[i].type === "tool") {
      tool = newest[i];
      break;
    }
  }
  const state = tool && tool.state;
  if (state && (state.status === "running" || state.status === "streaming")) {
    const hint = state.status === "running" ? Activity.hintOf(state.input) : "";
    work = { category: Activity.categoryOf(String(tool.name ?? "")), hint: hint };
  } else if (newest.length > 0 && newest[newest.length - 1].type === "reasoning") {
    work = { thinking: true };
  }

  const counts = {};
  const order = [];
  for (const message of assistants) {
    for (const part of listOf(message.content)) {
      if (part.type === "tool") {
        const category = Activity.categoryOf(String(part.name ?? ""));
        if (counts[category] === undefined) {
          order.push(category);
          counts[category] = 0;
        }
        counts[category] += 1;
      }
    }
  }
  const firstSeen = {};
  order.forEach((category, i) => {
    firstSeen[category] = i;
  });
  order.sort((a, b) => {
    if (counts[a] !== counts[b]) {
      return counts[b] - counts[a];
    }
    return firstSeen[a] - firstSeen[b];
  });
  return { preview: preview, work: work, done: order.slice(0, 3) };
};

/** The card's lines from what `read` found: `{ preview, activity, state? }`. */
Activity.describe = function describe(raw, running, words, attention) {
  if (attention) {
    return { preview: raw.preview, activity: words.attention ?? "", state: "attention" };
  }
  if (running) {
    const work = raw.work;
    if (!work) {
      return { preview: raw.preview, activity: "" };
    }
    if (work.thinking) {
      return { preview: raw.preview, activity: words.thinking };
    }
    const verb = words.active[work.category];
    return { preview: raw.preview, activity: work.hint !== "" ? `${verb} · ${work.hint}` : verb };
  }
  // Settled: the three kinds of work it did most, most frequent first.
  let activity = raw.done.map((category) => words.done[category]).join(", ");
  if (activity !== "") {
    // Lua's `string.upper` of the first byte: ASCII letters only.
    activity = activity.slice(0, 1).replace(/[a-z]/, (c) => c.toUpperCase()) + activity.slice(1);
  }
  return { preview: raw.preview, activity: activity };
};

Activity.detailFrom = function detailFrom(messages, running, words, status) {
  return Activity.describe(Activity.read(messages), running, words, Activity.isAttention(status));
};
module.exports = Activity;
