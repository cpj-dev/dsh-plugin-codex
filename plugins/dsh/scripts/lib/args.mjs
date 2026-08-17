/**
 * Minimal argv parsing. Unknown options are collected so skills can forward
 * raw user text safely.
 */

export function splitRawArgumentString(raw) {
  const tokens = [];
  let current = "";
  let quote = null;
  let hasToken = false;

  for (let i = 0; i < raw.length; i += 1) {
    const ch = raw[i];
    if (quote) {
      if (ch === quote) {
        quote = null;
      } else {
        current += ch;
      }
      continue;
    }
    if (ch === "'" || ch === '"') {
      quote = ch;
      hasToken = true;
      continue;
    }
    if (/\s/.test(ch)) {
      if (hasToken || current) {
        tokens.push(current);
        current = "";
        hasToken = false;
      }
      continue;
    }
    current += ch;
    hasToken = true;
  }
  if (hasToken || current) {
    tokens.push(current);
  }
  return tokens;
}

export function parseArgs(argv, config = {}) {
  const valueOptions = new Set(config.valueOptions ?? []);
  const booleanOptions = new Set(config.booleanOptions ?? []);
  const aliasMap = config.aliasMap ?? {};
  const unknownMode = config.unknownMode ?? "collect";

  const options = {};
  const positionals = [];
  const unknown = [];

  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i];
    if (token === "--") {
      positionals.push(...argv.slice(i + 1));
      break;
    }
    if (!token.startsWith("-") || token === "-") {
      positionals.push(token);
      continue;
    }

    let name = token.replace(/^--?/, "");
    let inlineValue = null;
    const eq = name.indexOf("=");
    if (eq !== -1) {
      inlineValue = name.slice(eq + 1);
      name = name.slice(0, eq);
    }
    if (aliasMap[name]) {
      name = aliasMap[name];
    }

    if (booleanOptions.has(name)) {
      options[name] = true;
      continue;
    }
    if (valueOptions.has(name)) {
      if (inlineValue !== null) {
        options[name] = inlineValue;
      } else {
        options[name] = argv[i + 1];
        i += 1;
      }
      continue;
    }
    if (unknownMode === "positional") {
      positionals.push(token);
    } else {
      unknown.push(token);
    }
  }

  return { options, positionals, unknown };
}
