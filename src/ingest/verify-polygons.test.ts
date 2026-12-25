import { describe, expect, it } from 'vitest';
import { californiaListedRates, californiaListUrl, quarterWindow, minnesotaComponents, nebraskaComponents } from './verify-polygons.js';
const span = { from: '2026-10-01', to: '2026-12-31' };
describe('verifying native source components', () => {
  it('keeps quarter validity bounded, including year end', () => {
    expect(quarterWindow('2026Q4')).toEqual(span);
    expect(quarterWindow('2024Q1')?.to).toBe('2024-03-31');
    expect(quarterWindow('2026Q5')).toBeNull();
  });
  it('uses explicit Minnesota codes and verifies the complete component sum', () => {
    const attrs = { taxst: '27', StFrmal: '6.875%', taxcty: '109', CtyFrmal: '0.5%', taxcity: '54880', CityFrmal: '0.75%', TotalFrmal: '8.125%', sst_code: 'stale' };
    expect([...minnesotaComponents(attrs)!]).toEqual([['45:27', .06875], ['00:109', .005], ['01:54880', .0075]]);
    expect(minnesotaComponents({ ...attrs, StFrmal: '6.875' })).not.toBeNull();
    expect(minnesotaComponents({ ...attrs, TotalFrmal: '8%' })).toBeNull();
    expect(minnesotaComponents({ ...attrs, taxcity: null })).toBeNull();
  });
  it('retains Nebraska state tax in city tiles and checks percent summary units', () => {
    const a = {StateFIPS:'31', StateRate:5.5, CountyFIPS:'N/A', CountyRate:0, CityFIPS:'37000', CityRate:1.5, TotalRate:7};
    expect([...nebraskaComponents(a)!]).toEqual([['45:31',.055],['01:37000',.015]]);
    expect(nebraskaComponents({...a,TotalRate:.07})).toBeNull();
    expect(nebraskaComponents({...a,CityFIPS:'N/A'})).toBeNull();
  });
  it("reads California's next-quarter rate list by place and county", () => {
    expect(californiaListUrl('2027-01-01')).toBe('https://cdtfa.ca.gov/taxes-and-fees/SalesTaxRates1-1-27.xlsx');
    expect(californiaListUrl('2026-10-01')).toContain('SalesTaxRates10-1-26.xlsx');
    const filler = Array.from({ length: 500 }, (_, i) => [`Town ${i}`, '0.0725', 'Elsewhere', 'City']);
    const rate = californiaListedRates([['Effective Sales and Use Tax Rates'], ['Location', 'Rate', 'County', 'Type', 'Notes'], ...filler,
      ['City of Commerce', '0.1125', 'Los Angeles', 'City'], ['Marin County', '0.0825', 'Marin', 'County'],
      ['Kern County', '', 'Kern', 'County', 'Please refer to'], ['Kern County Unincorporated Area', '8.2500000000000004E-2', 'Kern', 'County'],
      ['Twice', '0.08', 'Kern', 'City'], ['Twice', '0.09', 'Kern', 'City']]);
    const of = (JURIS_NAME: string, County_name: string) => rate({ JURIS_NAME, County_name });
    expect(of('COMMERCE', 'LOS ANGELES')).toBe(.1125);
    expect(of('COMMERCE', 'KERN')).toBeNull();
    expect(of('UNINCORPORATED AREA-KERN', 'KERN')).toBe(.0825);
    expect(of('UNINCORPORATED AREA-MARIN', 'MARIN')).toBe(.0825);
    expect(of('TWICE', 'KERN')).toBeNull();
    expect(() => californiaListedRates([['Location', 'Total']])).toThrow(/columns/);
    expect(() => californiaListedRates([['Location', 'Rate', 'County'], ...filler.slice(0, 9)])).toThrow(/only 9/);
  });
});
