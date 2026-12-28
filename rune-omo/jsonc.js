// JSONC 定向编辑器 —— 只改 agents.<id>.model 这一个键，注释和排版原样保留
//
// 不用 JSON.parse + stringify：那会丢掉全部注释，也会重排整个文件。
// 这里用字符级扫描，跳过注释和字符串，定位到具体位置后做最小替换。

// 跳过空白和注释，返回下一个有效字符的位置
function skipTrivia(text, i, end) {
  while (i < end) {
    const c = text[i];
    if (c === " " || c === "\t" || c === "\r" || c === "\n") {
      i++;
      continue;
    }
    // 行注释
    if (c === "/" && text[i + 1] === "/") {
      i += 2;
      while (i < end && text[i] !== "\n") i++;
      continue;
    }
    // 块注释
    if (c === "/" && text[i + 1] === "*") {
      i += 2;
      while (i < end && !(text[i] === "*" && text[i + 1] === "/")) i++;
      i += 2;
      continue;
    }
    break;
  }
  return i;
}

// 跳过字符串，i 指向开头的引号，返回结尾引号之后的位置
function skipString(text, i, end) {
  i++; // 跳过开头的引号
  while (i < end) {
    if (text[i] === "\\") {
      i += 2;
      continue;
    }
    if (text[i] === '"') return i + 1;
    i++;
  }
  return end;
}

// 读一个字符串的值（不含引号），i 指向开头的引号
function readString(text, i, end) {
  const stop = skipString(text, i, end);
  return text.slice(i + 1, stop - 1);
}

// 从 { 或 [ 开始，找配对的收尾符，返回其后位置
function matchBracket(text, i, end) {
  const open = text[i];
  const close = open === "{" ? "}" : "]";
  let depth = 0;
  while (i < end) {
    const c = text[i];
    if (c === '"') {
      i = skipString(text, i, end);
      continue;
    }
    if (c === "/" && (text[i + 1] === "/" || text[i + 1] === "*")) {
      i = skipTrivia(text, i, end);
      continue;
    }
    if (c === open) depth++;
    else if (c === close) {
      depth--;
      if (depth === 0) return i + 1;
    }
    i++;
  }
  return end;
}

// 在对象里找 key，返回 { valueStart, valueEnd } 或 null
// objStart 指向 {，objEnd 指向 } 之后
function findMember(text, objStart, objEnd, key) {
  let i = objStart + 1;
  while (i < objEnd) {
    i = skipTrivia(text, i, objEnd);
    if (i >= objEnd) break;
    if (text[i] === "}") break;
    if (text[i] === ",") {
      i++;
      continue;
    }
    if (text[i] !== '"') {
      // 结构不对，放弃
      return null;
    }
    const keyStart = i;
    const keyEnd = skipString(text, i, objEnd);
    const name = text.slice(i + 1, keyEnd - 1);
    i = skipTrivia(text, keyEnd, objEnd);
    if (text[i] !== ":") return null;
    i = skipTrivia(text, i + 1, objEnd);
    const valueStart = i;
    // 值可能是对象、数组、字符串、数字、字面量
    let valueEnd;
    if (text[i] === "{" || text[i] === "[") {
      valueEnd = matchBracket(text, i, objEnd);
    } else if (text[i] === '"') {
      valueEnd = skipString(text, i, objEnd);
    } else {
      while (i < objEnd && !",}]".includes(text[i])) i++;
      valueEnd = i;
      while (valueEnd > valueStart && /\s/.test(text[valueEnd - 1])) valueEnd--;
    }
    if (name === key) return { keyStart, valueStart, valueEnd };
    i = valueEnd;
  }
  return null;
}

// 找顶层成员
function findTopLevel(text, key) {
  const start = skipTrivia(text, 0, text.length);
  if (text[start] !== "{") return null;
  const end = matchBracket(text, start, text.length);
  return findMember(text, start, end, key);
}

// 把字符串转成 JSON 字面量（带引号）。null 在这里是编程错误，抛出来别静默写成 "null"
function quote(s) {
  if (s === null || s === undefined) {
    throw new Error("quote() got null; callers should check first");
  }
  return JSON.stringify(String(s));
}

// 把 {providerID, model, variant} 展开成多行对象字面量
// indent 是这个值所在行的缩进，内部再缩两格，收尾括号跟键名对齐
// 跟 opencode 自己写出来的格式一致，改完文件看起来还是原样
function modelLines(model, indent) {
  const inner = indent + "  ";
  const lines = ["{"];
  lines.push(inner + '"providerID": ' + quote(model.providerID) + ",");
  if (model.variant) {
    lines.push(inner + '"model": ' + quote(model.model) + ",");
    lines.push(inner + '"variant": ' + quote(model.variant));
  } else {
    lines.push(inner + '"model": ' + quote(model.model));
  }
  lines.push(indent + "}");
  return lines;
}

// 某个位置所在行的缩进
function lineIndent(text, at) {
  const start = text.lastIndexOf("\n", at) + 1;
  const m = /^[ \t]*/.exec(text.slice(start, at));
  return m ? m[0] : "";
}

// 在对象末尾插入一个成员。objStart 指向 {，objEnd 指向 } 之后
// 保留原有缩进风格：新成员的缩进取自最后一个已有成员
function insertMember(text, objStart, objEnd, member) {
  // 扫一遍拿到：最后一个成员的起始位置、结尾位置、尾逗号位置、有没有内容
  let lastMemberStart = -1;
  let lastValueEnd = objStart + 1;
  let lastCommaEnd = -1;
  let sawContent = false;

  let i = skipTrivia(text, objStart + 1, objEnd - 1);
  while (i < objEnd - 1) {
    if (text[i] === "}") break;
    if (text[i] === ",") {
      // 记下逗号结束位置，最后判断它是不是最后一个成员的尾逗号
      lastCommaEnd = i + 1;
      i = skipTrivia(text, i + 1, objEnd - 1);
      continue;
    }
    if (text[i] !== '"') break;
    sawContent = true;
    lastMemberStart = i;

    // 键名
    const kEnd = skipString(text, i, objEnd - 1);
    let j = skipTrivia(text, kEnd, objEnd - 1);
    if (text[j] !== ":") break;
    j = skipTrivia(text, j + 1, objEnd - 1);

    // 值
    if (text[j] === "{" || text[j] === "[") j = matchBracket(text, j, objEnd - 1);
    else if (text[j] === '"') j = skipString(text, j, objEnd - 1);
    else while (j < objEnd - 1 && !",}]".includes(text[j])) j++;

    lastValueEnd = j;
    i = skipTrivia(text, j, objEnd - 1);
  }

  // 空对象：直接塞进去，用两格缩进
  if (!sawContent) {
    const openLine = text.lastIndexOf("\n", objStart) + 1;
    const outerIndent = /^[ \t]*/.exec(text.slice(openLine, objStart))[0];
    const inner = outerIndent + "  ";
    return text.slice(0, objStart + 1) + "\n" + inner + member + "\n" + outerIndent + text.slice(objEnd - 1);
  }

  // 最后一个成员后面已经有尾逗号时，插在逗号之后；否则补一个逗号再插
  const trailingComma = lastCommaEnd > lastValueEnd;
  const insertAt = trailingComma ? lastCommaEnd : lastValueEnd;
  // 新成员沿用最后一个成员的缩进。
  // member 可以是多行：每一行都加上同样的缩进，这样传进来的字符串
  // 只要按相对缩进写就行，不用自己算绝对位置
  const memberLine = text.lastIndexOf("\n", lastMemberStart) + 1;
  const indent = /^[ \t]*/.exec(text.slice(memberLine, lastMemberStart))[0];
  const head = text.slice(0, insertAt);
  const tail = text.slice(insertAt);
  const sep = trailingComma ? "" : ",";
  const body = member
    .split("\n")
    .map(function (line) { return line.length > 0 ? indent + line : line; })
    .join("\n");
  return head + sep + "\n" + body + tail;
}

// 主函数：把 agents.<agentId>.model 设成 model
// model 是 {providerID, model, variant?} 对象；null 表示删掉这个键
function setAgentModel(text, agentId, model) {
  if (model === "" || model === undefined) model = null;

  const agents = findTopLevel(text, "agents");

  // 没有 agents 块：整块加进去。要删就没有可删的
  if (!agents) {
    if (model === null) return { text: text, ok: true, action: "noop" };
    const start = skipTrivia(text, 0, text.length);
    if (text[start] !== "{") return { text: text, ok: false, error: "err.topNotObject" };
    const end = matchBracket(text, start, text.length);
    const inner = [
      quote(agentId) + ": {",
      "  \"model\": " + modelLines(model, "  ").join("\n  "),
      "}",
    ].join("\n");
    const member = '"agents": {\n' + inner.split("\n").map(function (l) { return "  " + l; }).join("\n") + "\n}";
    return { text: insertMember(text, start, end, member), ok: true, action: "added-agents" };
  }

  const agentsStart = agents.valueStart;
  const agentsEnd = agents.valueEnd;
  if (text[agentsStart] !== "{") return { text: text, ok: false, error: "err.agentsNotObject" };

  const entry = findMember(text, agentsStart, agentsEnd, agentId);

  // agent 不存在：加进 agents
  if (!entry) {
    if (model === null) return { text: text, ok: true, action: "noop" };
    const lines = modelLines(model, "");
    const member = quote(agentId) + ": {\n  \"model\": " + lines.join("\n  ") + "\n}";
    return { text: insertMember(text, agentsStart, agentsEnd, member), ok: true, action: "added-agent" };
  }

  const entryStart = entry.valueStart;
  const entryEnd = entry.valueEnd;
  if (text[entryStart] !== "{") {
    const lines = modelLines(model, "");
    const replacement = "{\n  \"model\": " + lines.join("\n  ") + "\n}";
    return { text: text.slice(0, entryStart) + replacement + text.slice(entryEnd), ok: true, action: "replaced-agent" };
  }

  const found = findMember(text, entryStart, entryEnd, "model");

  if (found) {
    if (model === null) {
      // 用 model 键的绝对位置换算，别用 lastIndexOf 找文本：
      // 值里可能还有别的 "model" 字样，会找错
      const whole = text.slice(entryStart + 1, entryEnd - 1);
      const modelKeyStart = found.keyStart - entryStart - 1;
      const modelKeyEnd = found.valueEnd - entryStart - 1;
      const rest = whole.slice(0, modelKeyStart) + whole.slice(modelKeyEnd);
      if (rest.replace(/[\s,]/g, "").length === 0) {
        return removeWholeAgent(text, entry, agentsStart, agentsEnd);
      }
      return removeOneKey(text, found, entryStart, entryEnd, "removed-model");
    }
    // 原来的值是单行（键和值同一行）就保持单行，别把紧凑写法撑成多行
    const valueLine = text.lastIndexOf("\n", found.valueStart);
    const endLine = text.lastIndexOf("\n", found.valueEnd - 1);
    const flat = { providerID: model.providerID, model: model.model };
    if (model.variant) flat.variant = model.variant;
    if (valueLine === endLine) {
      const oneLine = "{ " + Object.keys(flat).map(function (k) {
        return quote(k) + ": " + quote(flat[k]);
      }).join(", ") + " }";
      return {
        text: text.slice(0, found.valueStart) + oneLine + text.slice(found.valueEnd),
        ok: true,
        action: "set-model",
      };
    }
    const indent = lineIndent(text, found.keyStart);
    const lines = modelLines(model, indent);
    return {
      text: text.slice(0, found.valueStart) + lines.join("\n") + text.slice(found.valueEnd),
      ok: true,
      action: "set-model",
    };
  }

  if (model === null) return { text: text, ok: true, action: "noop" };
  const indent = lineIndent(text, entryStart);
  const lines = modelLines(model, indent + "  ");
  return {
    text: insertMember(text, entryStart, entryEnd, '"model": ' + lines.join("\n")),
    ok: true,
    action: "added-model",
  };
}

// 设置 agents.<agentId>.disabled（true 写入或改值，false 删掉这个键）
function setAgentDisabled(text, agentId, disabled) {
  const agents = findTopLevel(text, "agents");

  // 没有 agents 块：只有要禁用时才新建整块
  if (!agents) {
    if (!disabled) return { text: text, ok: true, action: "noop" };
    const start = skipTrivia(text, 0, text.length);
    if (text[start] !== "{") return { text: text, ok: false, error: "err.topNotObject" };
    const end = matchBracket(text, start, text.length);
    const inner = [
      quote(agentId) + ": {",
      "  \"disabled\": true",
      "}",
    ].join("\n");
    const member = '"agents": {\n' + inner.split("\n").map(function (l) { return "  " + l; }).join("\n") + "\n}";
    return { text: insertMember(text, start, end, member), ok: true, action: "added-agents" };
  }

  const agentsStart = agents.valueStart;
  const agentsEnd = agents.valueEnd;
  if (text[agentsStart] !== "{") return { text: text, ok: false, error: "err.agentsNotObject" };

  const entry = findMember(text, agentsStart, agentsEnd, agentId);

  // agent 不存在：要禁用就新建条目，否则什么都不改
  if (!entry) {
    if (!disabled) return { text: text, ok: true, action: "noop" };
    const member = quote(agentId) + ": {\n  \"disabled\": true\n}";
    return { text: insertMember(text, agentsStart, agentsEnd, member), ok: true, action: "added-agent" };
  }

  const entryStart = entry.valueStart;
  const entryEnd = entry.valueEnd;
  if (text[entryStart] !== "{") {
    if (!disabled) return { text: text, ok: true, action: "noop" };
    const replacement = "{\n  \"disabled\": true\n}";
    return { text: text.slice(0, entryStart) + replacement + text.slice(entryEnd), ok: true, action: "replaced-agent" };
  }

  const found = findMember(text, entryStart, entryEnd, "disabled");

  // 已有 disabled 键：改值或删除
  if (found) {
    if (disabled) {
      if (text.slice(found.valueStart, found.valueEnd) === "true") return { text: text, ok: true, action: "noop" };
      return { text: text.slice(0, found.valueStart) + "true" + text.slice(found.valueEnd), ok: true, action: "set-disabled" };
    }
    const next = removeOneKey(text, found, entryStart, entryEnd, "removed-disabled").text;
    // 删掉后如果这个 agent 对象空了，就把整个 agent 条目一起删掉
    const ag = findTopLevel(next, "agents");
    if (ag) {
      const en = findMember(next, ag.valueStart, ag.valueEnd, agentId);
      if (en) {
        const inner = next.slice(en.valueStart + 1, en.valueEnd - 1);
        if (inner.replace(/[\s,]/g, "").length === 0) {
          return removeWholeAgent(next, en, ag.valueStart, ag.valueEnd);
        }
      }
    }
    return { text: next, ok: true, action: "removed-disabled" };
  }

  // 没有 disabled 键：要禁用就加进去
  if (!disabled) return { text: text, ok: true, action: "noop" };
  return { text: insertMember(text, entryStart, entryEnd, '"disabled": true'), ok: true, action: "added-disabled" };
}

// 主入口：同时改 model 和 disabled（disabled 传 undefined 表示不改这个键）
function setAgentConfig(text, agentId, model, disabled) {
  const r1 = setAgentModel(text, agentId, model);
  if (!r1.ok || disabled === undefined) return r1;
  const r2 = setAgentDisabled(r1.text, agentId, disabled === true);
  if (!r2.ok) return r2;
  return {
    text: r2.text,
    ok: true,
    action: r1.action !== "noop" ? r1.action : r2.action,
  };
}

// 从 text 里整段删掉一个 agent 条目，顺带处理前后逗号和行首空白
function removeWholeAgent(text, entry, agentsStart, agentsEnd) {
  let s = entry.keyStart;
  let e = entry.valueEnd;
  const after = skipTrivia(text, e, agentsEnd);
  if (text[after] === ",") {
    // 后面还有兄弟，连同它后面的逗号一起删
    e = after + 1;
  } else {
    // 最后一个：删掉前面那个逗号，再把行首空白一起吃掉
    let before = s - 1;
    while (before > agentsStart && /\s/.test(text[before])) before--;
    if (text[before] === ",") s = before;
  }
  // 从行首开始删，避免留下一行纯空白
  const lineStart = text.lastIndexOf("\n", s) + 1;
  if (/^[ \t]*$/.test(text.slice(lineStart, s))) s = lineStart;
  const next = text.slice(0, s) + text.slice(e);
  // agents 里一个 agent 都不剩了，就把整个 agents 成员也删掉，别留下空的 "agents": {}
  const ag = findTopLevel(next, "agents");
  if (ag && next.slice(ag.valueStart + 1, ag.valueEnd - 1).replace(/[\s,]/g, "").length === 0) {
    const topStart = skipTrivia(next, 0, next.length);
    const topEnd = matchBracket(next, topStart, next.length);
    return removeWholeAgent(next, ag, topStart, topEnd);
  }
  return { text: next, ok: true, action: "removed-agent" };
}

// 只删一个键，顺带处理逗号和行首空白
function removeOneKey(text, found, objStart, objEnd, action) {
  let k = found.keyStart;
  let e = found.valueEnd;
  const after = skipTrivia(text, e, objEnd);
  if (text[after] === ",") {
    e = after + 1;
  } else {
    let before = k - 1;
    while (before > objStart && /\s/.test(text[before])) before--;
    if (text[before] === ",") k = before;
  }
  const lineStart = text.lastIndexOf("\n", k) + 1;
  if (/^[ \t]*$/.test(text.slice(lineStart, k))) k = lineStart;
  return { text: text.slice(0, k) + text.slice(e), ok: true, action: action };
}

// 列出数组里的元素范围，给删除 plugins 条目用
function listArrayItems(text, arrStart, arrEnd) {
  const items = [];
  let i = skipTrivia(text, arrStart + 1, arrEnd - 1);
  while (i < arrEnd - 1) {
    if (text[i] === "]") break;
    if (text[i] === ",") {
      i = skipTrivia(text, i + 1, arrEnd - 1);
      continue;
    }
    const start = i;
    const valueStart = i;
    let valueEnd;
    if (text[i] === "{" || text[i] === "[") valueEnd = matchBracket(text, i, arrEnd - 1);
    else if (text[i] === '"') valueEnd = skipString(text, i, arrEnd - 1);
    else {
      while (i < arrEnd - 1 && text[i] !== "," && text[i] !== "]") i++;
      valueEnd = i;
      while (valueEnd > valueStart && /\s/.test(text[valueEnd - 1])) valueEnd--;
    }
    items.push({ start: start, end: valueEnd, valueStart: valueStart, valueEnd: valueEnd });
    i = skipTrivia(text, valueEnd, arrEnd - 1);
  }
  return items;
}

// 从数组里删掉一个元素，顺带处理逗号和行首空白
function removeArrayItem(text, item, arrStart, arrEnd) {
  let s = item.start;
  let e = item.end;
  const after = skipTrivia(text, e, arrEnd);
  if (text[after] === ",") {
    e = after + 1;
  } else {
    let before = s - 1;
    while (before > arrStart && /\s/.test(text[before])) before--;
    if (text[before] === ",") s = before;
  }
  const lineStart = text.lastIndexOf("\n", s) + 1;
  if (/^[ \t]*$/.test(text.slice(lineStart, s))) s = lineStart;
  return text.slice(0, s) + text.slice(e);
}

// 删掉 plugins 数组里匹配的条目（旧的 git omo-compat 或手写的 rune-omo 条目）
function removePluginEntries(text, needles) {
  const list = needles && needles.length ? needles : ["omo-compat", "rune-omo"];
  let removed = 0;
  for (let guard = 0; guard < 20; guard++) {
    const plugins = findTopLevel(text, "plugins");
    if (!plugins) break;
    const arrStart = plugins.valueStart;
    const arrEnd = plugins.valueEnd;
    if (text[arrStart] !== "[") break;
    const items = listArrayItems(text, arrStart, arrEnd);
    let target = null;
    for (const item of items) {
      const raw = text.slice(item.valueStart, item.valueEnd).toLowerCase();
      if (list.some(function (n) { return raw.indexOf(String(n).toLowerCase()) >= 0; })) {
        target = item;
        break;
      }
    }
    if (!target) break;
    text = removeArrayItem(text, target, arrStart, arrEnd);
    removed++;
  }
  return { ok: true, text: text, removed: removed };
}

module.exports = { setAgentModel, setAgentConfig, setAgentDisabled, removePluginEntries };
