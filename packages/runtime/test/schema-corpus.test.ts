import { readFileSync } from 'node:fs';
import { fileUrl, files } from '@ugas/spec';
import { parse } from 'yaml';
import { describe, expect, test } from 'vitest';
import { validateEntity } from '../src/index.ts';

const corpus = files({ kind: 'conformance' });

test('the conformance corpus is packaged', () => {
  expect(corpus.filter((r) => r.path.startsWith('conformance/valid/')).length).toBeGreaterThan(0);
  expect(corpus.filter((r) => r.path.startsWith('conformance/invalid/')).length).toBeGreaterThan(0);
});

describe('schema corpus', () => {
  for (const r of corpus) {
    const shouldPass = r.path.startsWith('conformance/valid/');
    test(`${shouldPass ? 'accepts' : 'rejects'} ${r.path}`, () => {
      const entity = parse(readFileSync(fileUrl(r.path), 'utf8'), { version: '1.1' });
      expect(validateEntity(entity), JSON.stringify(validateEntity.errors)).toBe(shouldPass);
    });
  }
});
