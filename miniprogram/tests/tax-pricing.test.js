const assert = require('node:assert/strict');
const test = require('node:test');
const {
  calculateLine, convertQuote, inheritedPricing, inheritedReferences, pricingSummary, sumMoney
} = require('../utils/taxPricing');

const goods = {
  lineType: 'PRODUCT',
  lineId: 'PRODUCT:2',
  taxTreatment: 'TAXABLE',
  taxRate: '13',
  quantity: '100',
  quoteUnitPrice: '120'
};

test('NET and GROSS quotations keep settlement, tax, and price modes separate', () => {
  const net = calculateLine(goods, 'NET');
  assert.equal(net.netAmount, '12000.00');
  assert.equal(net.taxAmount, '1560.00');
  assert.equal(net.grossAmount, '13560.00');
  assert.equal(convertQuote(goods.quoteUnitPrice, '13', 'GROSS'), '135.6');

  const gross = calculateLine({ ...goods, quoteUnitPrice: '135.60' }, 'GROSS');
  assert.equal(gross.grossAmount, net.grossAmount);
  assert.equal(gross.netAmount, net.netAmount);
  assert.equal(gross.taxAmount, net.taxAmount);
  assert.equal(sumMoney(['10000.00', '12000.00']), '22000.00');
});

test('cent boundaries and separately identified non-taxable treatments are exact', () => {
  const line = calculateLine({ ...goods, quantity: '1', quoteUnitPrice: '1.005' }, 'NET');
  assert.deepEqual([line.netAmount, line.taxAmount, line.grossAmount], ['1.01', '0.13', '1.14']);
  assert.equal(calculateLine({ ...goods, taxRate: '0' }, 'NET'), null);
  assert.equal(calculateLine({ ...goods, taxTreatment: 'EXEMPT', taxRate: '0' }, 'NET').taxAmount, '0.00');
  assert.equal(calculateLine({ ...goods, taxTreatment: 'SIMPLE', taxRate: '1.12345' }, 'NET'), null);
});

test('partial fulfillment keeps source line IDs and never edits the inherited quote', () => {
  const columns = ['商品', '数量', '单价', '金额'];
  const rows = [['球阀', '25', '9999', '0']];
  const sources = [{ ...goods, sourceLineId: 'PRODUCT:2' }];
  const partial = inheritedPricing(columns, rows, sources, 'NET');
  assert.deepEqual(partial.rows[0], ['球阀', '25', '120', '3390.00']);
  assert.equal(partial.summary.grossAmount, '3390.00');
  assert.deepEqual(inheritedReferences(sources), {
    version: 1, lines: [{ rowIndex: 0, sourceLineId: 'PRODUCT:2' }]
  });
  assert.equal(pricingSummary({ version: 1, basis: 'NET', lines: sources, ...partial.summary }).taxAmount, '390.00');
});
