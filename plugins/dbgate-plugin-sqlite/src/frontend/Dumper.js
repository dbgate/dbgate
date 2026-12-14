const { SqlDumper, arrayToHexString } = global.DBGATE_PACKAGES['dbgate-tools'];

class Dumper extends SqlDumper {
  renameColumn(column, newcol) {
    this.putCmd('^alter ^table %f ^rename ^column %i ^to %i', column, column.columnName, newcol);
  }

  renameTable(obj, newname) {
    this.putCmd('^alter ^table %f ^rename ^to %i', obj, newname);
  }

  putByteArrayValue(value) {
    this.putRaw(`x'${arrayToHexString(value)}'`);
  }

  truncateTable(name) {
    this.putCmd('^delete ^from %f', name);
  }

  transform(type, dumpExpr) {
    const truncFormats = {
      'TRUNC:YEAR': '%Y-01-01 00:00:00',
      'TRUNC:MONTH': '%Y-%m-01 00:00:00',
      'TRUNC:DAY': '%Y-%m-%d 00:00:00',
      'TRUNC:HOUR': '%Y-%m-%d %H:00:00',
      'TRUNC:MINUTE': '%Y-%m-%d %H:%M:00',
    };
    const dumpDateValue = () => this.putChartDateValue(dumpExpr);
    if (type == 'TRUNC:WEEK') {
      // 'weekday 0' = next Sunday (or the same day), then back to Monday
      this.put("^strftime('%s', %c, 'weekday 0', '-6 days')", '%Y-%m-%d 00:00:00', dumpDateValue);
      return;
    }
    if (truncFormats[type]) {
      this.put("^strftime('%s', %c)", truncFormats[type], dumpDateValue);
      return;
    }
    super.transform(type, dumpExpr);
  }

  // SQLite has no date type - dates are stored as text, or as Unix time in seconds or milliseconds (number);
  // small numbers are left as they are (julian day numbers)
  putChartDateValue(dumpExpr) {
    this.put(
      "^case ^when ^typeof(%c) ^in ('integer', 'real') ^and %c > 100000000000 ^then ^datetime(%c / 1000, 'unixepoch') " +
        "^when ^typeof(%c) ^in ('integer', 'real') ^and %c > 100000000 ^then ^datetime(%c, 'unixepoch') ^else %c ^end",
      dumpExpr,
      dumpExpr,
      dumpExpr,
      dumpExpr,
      dumpExpr,
      dumpExpr,
      dumpExpr
    );
  }

  selectScopeIdentity() {
    this.put('^select last_insert_rowid()');
  }

  columnDefinition(column, flags) {
    if (column.dataType && column.dataType.toLowerCase().includes('int') && column.notNull && column.autoIncrement) {
      this.put('^integer ^primary ^key ^autoincrement');
      return;
    }
    super.columnDefinition(column, flags);
  }

  createTablePrimaryKeyCore(table) {
    const column = table.columns.find((x) => x.autoIncrement);
    if (column && column.dataType && column.dataType.toLowerCase().includes('int') && column.notNull) {
      return;
    }
    super.createTablePrimaryKeyCore(table);
  }

  enableAllForeignKeys(enabled) {
    this.putCmd('^pragma ^foreign_keys = %s', enabled ? 'on' : 'off');
  }
}

module.exports = Dumper;
