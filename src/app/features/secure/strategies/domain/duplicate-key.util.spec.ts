import { duplicateKeyPath } from './duplicate-key.util';

/**
 * `JSON.parse` garde la **dernière** valeur d'une clé écrite deux fois, sans rien dire : une EMA
 * collée avec `"period": 21, "period": 50` deviendrait une EMA 50.
 */
describe('duplicateKeyPath', () => {
  it('finds nothing in an object whose keys are all different', () => {
    expect(duplicateKeyPath('{"a":1,"b":{"a":2},"c":[{"a":3},{"a":4}]}')).toBeNull();
  });

  it('says where a key is written twice, however deep', () => {
    expect(duplicateKeyPath('{"a":1,"a":2}')).toBe('a');
    expect(duplicateKeyPath('{"block":{"rules":[{"p":1},{"p":21,"q":{},"p":50}]}}')).toBe(
      'block.rules[1].p',
    );
  });

  it('starts at the entry number in a bare list', () => {
    expect(duplicateKeyPath('[{"a":1},{"a":1,"a":1}]')).toBe('[1].a');
  });

  it('is not fooled by text that looks like JSON', () => {
    expect(duplicateKeyPath(String.raw`{"a":"\"a\":1,{","b":"a","c":["a","a"]}`)).toBeNull();
  });

  it('sees the same key behind two ways of writing it', () => {
    expect(duplicateKeyPath(String.raw`{"a":1,"\u0061":2}`)).toBe('a');
  });
});
