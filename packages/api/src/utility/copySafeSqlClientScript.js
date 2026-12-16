const fs = require('fs');
const { pipeline, Transform } = require('stream');
const { promisify } = require('util');
const { findUnsafeSqlClientCommand } = require('dbgate-tools');

// longer lines are refused, they would not fit into a string
const MAX_LINE_LENGTH = 256 * 1024 * 1024;

/**
 * Copies a file that is to be run with a database command line client (native restore with mysql
 * or psql) and refuses it, when it contains a client command running a shell command or working with
 * local files. The client gets the copy: the original may be in a folder users can write to, so it
 * could be changed between the check and the run. GHSA-wm9j-w4f7-ghx3, GHSA-hmjf-fpqm-jm5j
 *
 * The bytes are copied unchanged. The commands are ASCII, so the text is checked as latin1, which
 * reads any encoding and any bytes.
 * @param {string} sourceFile
 * @param {string} targetFile - in a folder only DbGate can write to
 * @param {import('dbgate-tools').SqlClientCommandSyntax} syntax
 */
async function copySafeSqlClientScript(sourceFile, targetFile, syntax) {
  let rest = '';
  let lineNumber = 0;

  const checkLine = line => {
    lineNumber += 1;
    // mysql skips a UTF-8 BOM at the start of the file, so a command after it would run (latin1 of EF BB BF)
    if (lineNumber == 1 && line.startsWith('\u00ef\u00bb\u00bf')) {
      line = line.substring(3);
    }
    const command = findUnsafeSqlClientCommand(line, syntax);
    if (command) {
      throw new Error(
        `DBGM-00000 The file contains the client command ${command.substring(0, 50)} on line ${lineNumber}, ` +
          'which could run a command or access files on the server. Remove the command from the file, ' +
          'or use another restore tool.'
      );
    }
  };

  const checker = new Transform({
    transform(chunk, encoding, done) {
      try {
        // Only \n ends a line, for both clients - psql reads a single \r as whitespace, so a command and
        // its arguments may be on both sides of it. \r of \r\n stays at the end of the line.
        const parts = chunk.toString('latin1').split('\n');
        if (parts.length > 1) {
          checkLine(rest + parts[0]);
          parts.slice(1, -1).forEach(checkLine);
          rest = '';
        }
        // the last part may continue in the next chunk
        rest += parts[parts.length - 1];
        if (rest.length > MAX_LINE_LENGTH) {
          // a line is checked as a whole - a command and its arguments could be far from each other
          throw new Error(`DBGM-00000 Line ${lineNumber + 1} of the file is too long to be checked`);
        }
        done(null, chunk);
      } catch (err) {
        done(err);
      }
    },
    flush(done) {
      try {
        checkLine(rest);
        done();
      } catch (err) {
        done(err);
      }
    },
  });

  await promisify(pipeline)(
    fs.createReadStream(sourceFile),
    checker,
    fs.createWriteStream(targetFile, { flags: 'wx', mode: 0o600 })
  );
}

module.exports = copySafeSqlClientScript;
