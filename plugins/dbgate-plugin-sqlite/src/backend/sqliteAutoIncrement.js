// AUTOINCREMENT is only legal on the INTEGER PRIMARY KEY column definition.
// Searching the whole CREATE text marks every primary-key column when the word
// appears in a table name, a default, a comment, or another column.

function skipQuoted(sql, start) {
  const quote = sql[start];
  const end = quote == '[' ? ']' : quote;
  let index = start + 1;
  while (index < sql.length) {
    if (sql[index] == end) {
      const escaped = (end == '"' || end == "'" || end == '`') && sql[index + 1] == end;
      const escapedBracket = end == ']' && sql[index + 1] == ']';
      if (escaped || escapedBracket) {
        index += 2;
        continue;
      }
      return index + 1;
    }
    index++;
  }
  return index;
}

function skipComment(sql, start) {
  if (sql[start] == '-' && sql[start + 1] == '-') {
    let index = start + 2;
    while (index < sql.length && sql[index] != '\n') index++;
    return index;
  }
  if (sql[start] == '/' && sql[start + 1] == '*') {
    let index = start + 2;
    while (index < sql.length && !(sql[index] == '*' && sql[index + 1] == '/')) index++;
    return Math.min(sql.length, index + 2);
  }
  return start;
}

function firstTopLevelParen(sql) {
  let index = 0;
  while (index < sql.length) {
    const commentEnd = skipComment(sql, index);
    if (commentEnd != index) {
      index = commentEnd;
      continue;
    }
    const ch = sql[index];
    if (ch == "'" || ch == '"' || ch == '`' || ch == '[') {
      index = skipQuoted(sql, index);
      continue;
    }
    if (ch == '(') return index;
    index++;
  }
  return -1;
}

function matchingParen(sql, open) {
  let depth = 0;
  let index = open;
  while (index < sql.length) {
    const commentEnd = skipComment(sql, index);
    if (commentEnd != index) {
      index = commentEnd;
      continue;
    }
    const ch = sql[index];
    if (ch == "'" || ch == '"' || ch == '`' || ch == '[') {
      index = skipQuoted(sql, index);
      continue;
    }
    if (ch == '(') depth++;
    else if (ch == ')') {
      depth--;
      if (depth == 0) return index;
    }
    index++;
  }
  return -1;
}

function splitTopLevelCommas(text) {
  const parts = [];
  let current = '';
  let depth = 0;
  let index = 0;
  while (index < text.length) {
    const commentEnd = skipComment(text, index);
    if (commentEnd != index) {
      current += text.slice(index, commentEnd);
      index = commentEnd;
      continue;
    }
    const ch = text[index];
    if (ch == "'" || ch == '"' || ch == '`' || ch == '[') {
      const quotedEnd = skipQuoted(text, index);
      current += text.slice(index, quotedEnd);
      index = quotedEnd;
      continue;
    }
    if (ch == '(') depth++;
    if (ch == ')' && depth > 0) depth--;
    if (ch == ',' && depth == 0) {
      parts.push(current);
      current = '';
      index++;
      continue;
    }
    current += ch;
    index++;
  }
  if (current.trim()) parts.push(current);
  return parts;
}

function unquoteIdent(token) {
  if (token.startsWith('"') && token.endsWith('"')) return token.slice(1, -1).replace(/""/g, '"');
  if (token.startsWith('`') && token.endsWith('`')) return token.slice(1, -1).replace(/``/g, '`');
  if (token.startsWith('[') && token.endsWith(']')) return token.slice(1, -1).replace(/\]\]/g, ']');
  return token;
}

function firstIdent(definition) {
  const match = definition.match(/^\s*(`(?:``|[^`])*`|"(?:""|[^"])*"|\[(?:\]\]|[^\]])*\]|[A-Za-z_][A-Za-z0-9_$]*)/);
  return match ? match[1] : null;
}

function withoutStringsAndComments(sql) {
  let out = '';
  let index = 0;
  while (index < sql.length) {
    const commentEnd = skipComment(sql, index);
    if (commentEnd != index) {
      out += ' ';
      index = commentEnd;
      continue;
    }
    if (sql[index] == "'") {
      index = skipQuoted(sql, index);
      out += ' ';
      continue;
    }
    out += sql[index];
    index++;
  }
  return out;
}

function columnDefHasAutoIncrement(definition) {
  const ident = firstIdent(definition);
  const rest = ident ? definition.slice(definition.indexOf(ident) + ident.length) : definition;
  return /\bautoincrement\b/i.test(withoutStringsAndComments(rest));
}

function sqliteColumnIsAutoIncrement(createSql, columnName) {
  if (!createSql || !columnName) return false;
  const open = firstTopLevelParen(createSql);
  if (open < 0) return false;
  const close = matchingParen(createSql, open);
  if (close < 0) return false;
  const wanted = String(columnName).toLowerCase();
  for (const part of splitTopLevelCommas(createSql.slice(open + 1, close))) {
    const ident = firstIdent(part);
    if (!ident) continue;
    if (unquoteIdent(ident).toLowerCase() != wanted) continue;
    return columnDefHasAutoIncrement(part);
  }
  return false;
}

module.exports = {
  sqliteColumnIsAutoIncrement,
};
