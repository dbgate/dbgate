// Native restore runs a dump file with the database command line client (mysql, psql). The clients
// do not only send SQL to the server - they also run their own commands from the file, and some of
// them run a shell command or read / write files on the machine of the client, i.e. the DbGate server:
//
//   mysql: \! cmd, system cmd, \. file, source file, \T file, tee file, \P cmd, pager cmd, \e, edit
//   psql:  \! cmd, \o |cmd, \g |cmd, \w |cmd, \copy ... program 'cmd', \i file, \lo_export ...,
//          and `cmd` in the arguments of any backslash command, e.g. \set x `cmd`
//
// psql has no switch that turns these off, so the file is checked before it is passed to the client.
// mysql runs long-form commands (system ...) at the start of any statement, also after a delimiter
// in the middle of a line - the restore runs it with --binary-mode, which turns them off; the check
// here is a second layer. GHSA-wm9j-w4f7-ghx3, GHSA-hmjf-fpqm-jm5j
//
// The check does not parse SQL: a command is looked for anywhere in a line, also inside string
// literals and COPY data, where the client would not run it. That may refuse an unusual dump, but
// a mistake in parsing cannot let a command through. Dumps made by mysqldump and pg_dump contain
// none of the refused commands - backslashes in their data are doubled, and \\ is not a command.

export type SqlClientCommandSyntax = 'mysql' | 'psql';

// mysql: a backslash followed by one character, case sensitive (\t is notee, \T is tee)
const MYSQL_UNSAFE_SHORT_COMMANDS = new Set(['!', '.', 'T', 'P', 'e']);
// mysql: long forms, case insensitive, recognized at the beginning of a line
const MYSQL_UNSAFE_LONG_COMMAND_RE = /^\s*(system|source|tee|pager|edit)(\s|;|$)/i;

// psql: commands that run a shell command, read or write local files, or read the environment.
// Names are compared case insensitive, psql itself only does so for \copy.
const PSQL_UNSAFE_COMMANDS = new Set([
  '!',
  'o',
  'out',
  'g',
  'gx',
  'w',
  'write',
  'watch',
  'i',
  'include',
  'ir',
  'include_relative',
  'copy',
  'cd',
  'setenv',
  'getenv',
  'e',
  'edit',
  'ef',
  'ev',
  's',
]);
// Old psql versions ran an unknown command \xyz as the one-letter command \x with argument yz.
// So a name starting with the letter of an unsafe one-letter command is refused, unless it is
// one of these known commands.
const PSQL_UNSAFE_FIRST_CHARS = new Set(['!', 'o', 'g', 'w', 'i', 'e', 's']);
const PSQL_SAFE_COMMANDS = new Set([
  'echo',
  'elif',
  'else',
  'endif',
  'endpipeline',
  'encoding',
  'errverbose',
  'if',
  'gdesc',
  'getresults',
  'gexec',
  'gset',
  'set',
  'sf',
  'sf+',
  'sv',
  'sv+',
  'sendpipeline',
  'startpipeline',
  'syncpipeline',
  'warn',
]);
// psql runs `text` in backquotes in the arguments of a command it knows as a shell command; after an
// unknown command the rest of the line is skipped. A name is taken as a known command when it starts
// with a letter psql commands start with (one-letter commands included, for the old psql versions).
// Escapes in COPY data starting with other letters (\N, \n, \v) are not refused for a backquote.
const PSQL_COMMAND_FIRST_CHARS = new Set('abcdefghilopqrstuwxz!?'.split(''));
// The command name ends at whitespace or a backslash (psqlscanslash.l)
const PSQL_COMMAND_NAME_RE = /[^ \t\n\r\f\v\\]*/y;

function isUnsafePsqlCommand(name: string): boolean {
  const lname = name.toLowerCase();
  if (PSQL_UNSAFE_COMMANDS.has(lname)) return true;
  if (lname.startsWith('lo_')) return true;
  if (PSQL_SAFE_COMMANDS.has(lname)) return false;
  return PSQL_UNSAFE_FIRST_CHARS.has(lname[0]);
}

/**
 * Returns the backslash commands of a line: for each backslash that is not escaped (it ends an odd
 * run of backslashes - \\ is an escaped backslash in data and the separator command in psql),
 * the position after it.
 */
function findCommandStarts(line: string): number[] {
  const res = [];
  let pos = line.indexOf('\\');
  while (pos >= 0 && pos < line.length) {
    let end = pos;
    while (line[end] == '\\') end++;
    if ((end - pos) % 2 == 1) res.push(end);
    pos = line.indexOf('\\', end);
  }
  return res;
}

/**
 * Finds a client command in one line of a file to be run with the command line client,
 * that runs a shell command or works with local files.
 * @returns description of the command found, or null
 */
export function findUnsafeSqlClientCommand(line: string, syntax: SqlClientCommandSyntax): string | null {
  if (syntax == 'mysql') {
    const long = line.match(MYSQL_UNSAFE_LONG_COMMAND_RE);
    if (long) return long[1];
    for (const start of findCommandStarts(line)) {
      const command = line[start];
      if (MYSQL_UNSAFE_SHORT_COMMANDS.has(command)) return `\\${command}`;
    }
    return null;
  }

  if (syntax == 'psql') {
    // a backquote after a command start - found once per line, a search per command would make
    // a long line with many escapes (COPY data) quadratic
    const lastBackquote = line.lastIndexOf('`');
    for (const start of findCommandStarts(line)) {
      PSQL_COMMAND_NAME_RE.lastIndex = start;
      const command = PSQL_COMMAND_NAME_RE.exec(line)?.[0] ?? '';
      if (isUnsafePsqlCommand(command)) return `\\${command}`;
      if (PSQL_COMMAND_FIRST_CHARS.has(command[0]?.toLowerCase()) && lastBackquote >= start) {
        return `\\${command} with backquotes`;
      }
    }
    return null;
  }

  throw new Error(`DBGM-00000 Unknown SQL client syntax: ${syntax}`);
}
