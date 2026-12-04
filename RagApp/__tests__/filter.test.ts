import {buildFilter} from '../src/rag/filter';

describe('buildFilter', () => {
  it('returns undefined when nothing is selected', () => {
    expect(buildFilter([], 'any')).toBeUndefined();
  });
  it('combines files and a date range', () => {
    expect(buildFilter(['a.pdf'], '7d', 1000000000)).toEqual({fileNames: ['a.pdf'], importedAfter: 1000000000 - 7 * 86400000});
  });
  it('date range alone', () => {
    expect(buildFilter([], '24h', 100000000)).toEqual({importedAfter: 100000000 - 86400000});
  });
});
