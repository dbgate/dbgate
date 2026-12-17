const { jsonToScriptLiteral } = require('./packageTools');
const { ScriptWriterJavaScript } = require('./ScriptWriter');

// GHSA-3c4w-gp54-phvr: a "__proto__" key of a JSON script is an own property after JSON.parse, so the
// path checks of the request do not see what is under it. Written into the generated script as an
// object literal it became the prototype - fileName under it reached the called function.

function evalLiteral(literal) {
  return new Function(`return (${literal});`)();
}

describe('jsonToScriptLiteral', () => {
  test('__proto__ key stays an own property, nothing is inherited', () => {
    const props = JSON.parse('{"__proto__":{"fileName":"/etc/evil.js"},"header":false}');
    expect(props.fileName).toBeUndefined();

    const value = evalLiteral(jsonToScriptLiteral(props));
    expect(value.fileName).toBeUndefined();
    const { fileName } = value;
    expect(fileName).toBeUndefined();
    expect(Object.getPrototypeOf(value)).toBe(Object.prototype);
    expect(Object.prototype.hasOwnProperty.call(value, '__proto__')).toBe(true);
    expect(value.header).toBe(false);
  });

  test('nested __proto__ key is handled', () => {
    const props = JSON.parse('{"a":[{"b":{"__proto__":{"fileName":"/x"}}}]}');
    const value = evalLiteral(jsonToScriptLiteral(props));
    expect(value.a[0].b.fileName).toBeUndefined();
  });

  test('"__proto__": inside a string value is not changed', () => {
    const props = { sql: 'select \'"__proto__":\' from t', key: '"__proto__":' };
    const value = evalLiteral(jsonToScriptLiteral(props));
    expect(value).toEqual(props);
  });

  test('key ending with "__proto__ is kept and the script stays valid', () => {
    const props = JSON.parse('{"x\\"__proto__":1,"y\\\\\\"__proto__":{"__proto__":2}}');
    const value = evalLiteral(jsonToScriptLiteral(props));
    expect(JSON.stringify(value)).toBe(JSON.stringify(props));
    const nested = value['y\\"__proto__'];
    expect(Object.getPrototypeOf(nested)).toBe(Object.prototype);
    expect(Object.prototype.hasOwnProperty.call(nested, '__proto__')).toBe(true);
  });

  test('crafted keys and values cannot inject code', () => {
    globalThis.__scriptLiteralPwn = 0;
    const props = JSON.parse(
      '{"x\\"__proto__":"]:0,y:(globalThis.__scriptLiteralPwn=1)}),({z:\\"","__proto__":{"a\\")+(globalThis.__scriptLiteralPwn=1)+(\\"":1}}'
    );
    const value = evalLiteral(jsonToScriptLiteral(props));
    expect(globalThis.__scriptLiteralPwn).toBe(0);
    expect(JSON.stringify(value)).toBe(JSON.stringify(props));
    delete globalThis.__scriptLiteralPwn;
  });

  test('values without a __proto__ key stay plain literals', () => {
    const props = { fileName: 'a.jsonl', sql: "select '__proto__' from t", nested: { proto: [1, 2] } };
    expect(jsonToScriptLiteral(props)).toBe(JSON.stringify(props));
    expect(jsonToScriptLiteral(props, 2)).toBe(JSON.stringify(props, null, 2));
  });

  test('plain values round trip', () => {
    for (const v of [null, 1, 'a b', [1, { x: 'y' }], { a: { b: [true, null] } }]) {
      expect(evalLiteral(jsonToScriptLiteral(v))).toEqual(v);
    }
  });
});

describe('ScriptWriterJavaScript', () => {
  test('a value with a __proto__ key does not depend on a name the script can shadow', () => {
    const writer = new ScriptWriterJavaScript();
    writer.assignValue('JSON', JSON.parse('{"__proto__":{"a":1},"b":2}'));
    writer.assignValue('copy', JSON.parse('{"__proto__":{"c":3}}'));
    const script = writer.getScript();
    const values = new Function(`${script}; return [JSON, copy];`)();
    expect(Object.keys(values[0])).toEqual(['__proto__', 'b']);
    expect(values[0].a).toBeUndefined();
    expect(values[1].c).toBeUndefined();
  });

  test('assign does not turn __proto__ into the prototype of props', () => {
    const props = JSON.parse('{"__proto__":{"fileName":"/etc/evil.js"}}');
    const writer = new ScriptWriterJavaScript();
    writer.assign('writer1', 'jsonLinesWriter', props);
    const script = writer.getScript();
    expect(script).toContain('["__proto__"]:');
    expect(script).not.toContain('{"__proto__":');

    let received;
    const run = new Function('dbgateApi', `return (async () => { ${script} })();`);
    return run({ jsonLinesWriter: async p => (received = p) }).then(() => {
      expect(received.fileName).toBeUndefined();
    });
  });
});
