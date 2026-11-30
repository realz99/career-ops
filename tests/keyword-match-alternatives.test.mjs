import assert from 'node:assert/strict';
import { test } from 'node:test';
import { keywordCount } from '../keyword-match.mjs';

test('either complete option satisfies an explicit and/or keyword', () => {
  const term = 'quantitative and/or qualitative data';
  assert.equal(keywordCount(term, 'Analysed quantitative data.'), 1);
  assert.equal(keywordCount(term, 'Coded qualitative data.'), 1);
  assert.equal(keywordCount(term, 'Analysed data.'), 0);
});
