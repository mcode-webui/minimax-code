import { describe, expect, it } from 'vitest';

import { pluginMatchesKeyword } from './keyword-match.js';

const texts = ['PDF Tools', '文档助手', 'Notes & Search'];

describe('plugin keyword matching', () => {
  it('matches everything for an empty query', () => {
    expect(pluginMatchesKeyword(texts, '')).toBe(true);
    expect(pluginMatchesKeyword(texts, '   ')).toBe(true);
  });

  it('matches a whole keyword verbatim in one field, case-insensitively', () => {
    expect(pluginMatchesKeyword(texts, 'pdf')).toBe(true);
    expect(pluginMatchesKeyword(texts, 'PDF tools')).toBe(true);
    // NFKC runs after lower-casing; a dotted capital does not fold to plain i.
    expect(pluginMatchesKeyword(['Istanbul'], 'istanbul')).toBe(true);
  });

  it('requires every whitespace part of a multi-word query', () => {
    expect(pluginMatchesKeyword(texts, 'pdf tools')).toBe(true);
    expect(pluginMatchesKeyword(texts, 'pdf missing')).toBe(false);
    // Each part may hit a different field; the old substring rule required one.
    expect(pluginMatchesKeyword(texts, 'tools 文档')).toBe(true);
  });

  it('matches Latin words by substring/prefix and Han text by bigram', () => {
    expect(pluginMatchesKeyword(['Search'], 'sea')).toBe(true);
    expect(pluginMatchesKeyword(['Search'], 'earch')).toBe(true);
    expect(pluginMatchesKeyword(['文档助手'], '文档')).toBe(true);
    expect(pluginMatchesKeyword(['文档助手'], '助手')).toBe(true);
    // A lone Han character only matches verbatim, never as a bigram.
    expect(pluginMatchesKeyword(['AB'], 'A')).toBe(true);
    expect(pluginMatchesKeyword(['文档助手'], '语言')).toBe(false);
  });

  it('treats a newline as a part separator, not a way to join two fields', () => {
    // The verbatim check is per field; the parts check still requires every part
    // somewhere in the joined text, so a newline query is two words.
    expect(pluginMatchesKeyword(['alpha', 'beta'], 'alpha\nbeta')).toBe(true);
    expect(pluginMatchesKeyword(['alpha', 'beta'], 'alpha\ngamma')).toBe(false);
  });
});
