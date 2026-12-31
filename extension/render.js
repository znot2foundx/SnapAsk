(() => {
const md = window.markdownit({ html:false, breaks:true, linkify:false });
md.disable("image");
md.validateLink = url => /^https?:\/\//i.test(url);
md.renderer.rules.link_open = (tokens, i, opts, env, self) => {
  tokens[i].attrSet("target", "_blank");
  tokens[i].attrSet("rel", "noopener noreferrer");
  return self.renderToken(tokens, i, opts);
};

// Tokenize TeX before Markdown interprets escapes, underscores or asterisks.
// Code spans and fenced code have their own parsing rules and remain literal.
const pairs = [["$$","$$"], ["\\[","\\]"], ["\\(","\\)"], ["$","$"]];
md.inline.ruler.before("escape", "formula", (state, silent) => {
  const { src, pos } = state;
  const pair = pairs.find(([open]) => src.startsWith(open, pos));
  if (!pair) return false;
  const [open, close] = pair;
  const start = pos + open.length;
  if (open === "$" && /\s/.test(src[start])) return false;
  let end = src.indexOf(close, start);
  while (end !== -1 && src[end-1] === "\\") end = src.indexOf(close, end + close.length);
  if (end <= start || end >= state.posMax || end-start > 8000) return false;
  if (open === "$" && (/\s/.test(src[end-1]) || /\d/.test(src[end+1]))) return false;
  if (!silent) {
    const token = state.push("formula", "", 0);
    token.content = src.slice(start,end);
    token.block = open === "$$" || open === "\\[";
  }
  state.pos = end + close.length;
  return true;
});
md.renderer.rules.formula = (tokens, i, opts, env) => {
  env.math.push(tokens[i]);
  return '<span class="formula"></span>';
};

globalThis.snapAskRender = function render(node, source) {
  try {
    const env = {math:[]};
    // Only markdown-it output with raw HTML, images and unsafe links disabled.
    node.innerHTML = md.render(source,env);
    node.querySelectorAll(".formula").forEach((el,i) => {
      const token = env.math[i];
      try {
        window.katex.render(token.content, el, {
          displayMode:token.block, trust:false, maxExpand:500, maxSize:20,
          strict:"ignore", throwOnError:true
        });
      } catch {
        el.textContent = token.content;
      }
    });
    node.querySelectorAll("table").forEach(table => {
      const wrap = document.createElement("div");
      wrap.className = "tableWrap";
      table.replaceWith(wrap);
      wrap.append(table);
    });
  } catch {
    node.textContent = source;
  }
};
})();
