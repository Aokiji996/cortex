// Renders note-path templates with the Nunjucks bundled in Obsidian Zotero Integration.
//
// Used by tests/test_render_note_path_template.py to check that the Python mirror and the
// plugin agree. Reads one JSON object on stdin — {bundle, templates: {key: text},
// items: [item]} — and prints {key: [rendered, …]} on stdout. An item's `date` is
// [YYYY, MM] or null. Exits 2 when the bundle holds no recognizable Nunjucks.

import fs from "node:fs";
import vm from "node:vm";

// The UMD header of the bundled Nunjucks names the CommonJS wrapper's exports and module.
const HEADER =
  /\(function\(\w+,(\w+)\)\{typeof (\w+)=="object"&&typeof (\w+)=="object"\?\3\.exports=\1\(\)/g;
const FOOTER = "}])})";

/**
 * Evaluates the Nunjucks module bundled in the plugin's main.js.
 * @param {string} source main.js
 * @return {object|null} the nunjucks exports, or null when not found
 */
function loadNunjucks(source) {
  for (const header of source.matchAll(HEADER)) {
    if (!source.slice(header.index, header.index + 400).includes(".nunjucks=")) continue;
    const [, , exportsName, moduleName] = header;
    // The module ends at one of the following webpack footers: the first that evaluates.
    let end = source.indexOf(FOOTER, header.index);
    while (end !== -1) {
      const body = source.slice(header.index, end + FOOTER.length);
      try {
        const module = { exports: {} };
        new vm.Script(`(function(${exportsName}, ${moduleName}){${body}\n})`)
          .runInThisContext()(module.exports, module);
        if (module.exports && module.exports.Environment) return module.exports;
      } catch {
        // Not the end yet.
      }
      end = source.indexOf(FOOTER, end + 1);
    }
  }
  return null;
}

// Stands in for the moment the plugin builds from the CSL `issued` date.
class PluginDate {
  constructor([year, month]) {
    this.year = year;
    this.month = month;
  }

  format(fmt) {
    return { YYYY: this.year, MM: this.month }[fmt];
  }
}

const input = JSON.parse(fs.readFileSync(0, "utf8"));
const nunjucks = loadNunjucks(fs.readFileSync(input.bundle, "utf8"));
if (!nunjucks) {
  console.error(`no bundled Nunjucks found in ${input.bundle}`);
  process.exit(2);
}

// As main.js configures it: no autoescape, methods callable on values, the `format` filter.
nunjucks.runtime.memberLookup = function (t, a) {
  if (t != null)
    return a == "__proto__" || a == "constructor"
      ? function () { return function () {}; }
      : typeof t[a] == "function" ? (...n) => t[a].apply(t, n) : t[a];
};
const env = new nunjucks.Environment(null, { autoescape: false });
env.addFilter("format", (e, t) =>
  e instanceof PluginDate
    ? e.format(t)
    : "Error: `format` can only be applied to dates. Tried for format " + typeof e,
);

const items = input.items.map((item) => ({
  ...item,
  date: item.date ? new PluginDate(item.date) : null,
}));
const output = {};
for (const [key, template] of Object.entries(input.templates)) {
  output[key] = items.map((item) => env.renderString(template, item));
}
process.stdout.write(JSON.stringify(output));
