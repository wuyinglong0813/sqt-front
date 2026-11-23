const tax = require('./taxPricing');

const RETAIL_QUOTE_OPTIONS = [
  { value: '', label: '沿用原金额' },
  { value: 'GROSS', label: '含税单价' },
  { value: 'NET', label: '不含税单价' }
];

function retailTaxSetting(treatment, rate) {
  const option = tax.taxSetting(treatment, rate);
  return { taxTreatment: option.key, taxTypeIndex: option.index, taxRate: option.rate,
    taxRateRequired: option.rateRequired };
}

function calculateRetailLine(item, rowIndex, basis) {
  return tax.calculateLine({
    rowIndex, lineType: item.lineType || 'PRODUCT', quantity: item.quantity,
    quoteUnitPrice: item.unitPrice, taxTreatment: item.taxTreatment, taxRate: item.taxRate
  }, basis);
}

function retailTaxDeductions(lines, enteredAmounts) {
  return lines.filter(line => line.lineType === 'PRODUCT' && Number(line.taxAmount) > 0).map(line => {
    const amount = String(enteredAmounts[line.rowIndex] || '').trim();
    if (!amount) return { rowIndex: line.rowIndex, status: 'PENDING' };
    if (!tax.moneyLessOrEqual(amount, line.taxAmount)) {
      throw new Error(`第 ${line.rowIndex + 1} 行的可抵扣金额须在 0 和税额之间`);
    }
    return { rowIndex: line.rowIndex, status: 'CONFIRMED', deductibleAmount: amount };
  });
}

function retailTaxRefundCents(item) {
  const integer = typeof BigInt === 'function' ? BigInt : Number;
  const scale = (value, places) => {
    const match = String(value || '0').match(/^(\d+)(?:\.(\d*))?$/);
    return match ? integer(match[1] + (match[2] || '').padEnd(places, '0').slice(0, places)) : integer(0);
  };
  const available = scale(item.originalGrossAmount, 2) - scale(item.returnedAmount, 2);
  const quantity = scale(item.quantity, 4);
  const returnable = scale(item.returnableQuantity, 4);
  if (quantity <= 0 || quantity > returnable || available <= 0) return '0';
  if (quantity === returnable) return String(available);
  const numerator = available * quantity;
  return String(typeof numerator === 'bigint'
    ? (numerator * integer(2) + returnable) / (returnable * integer(2))
    : Math.round(numerator / returnable));
}

module.exports = { RETAIL_QUOTE_OPTIONS, retailTaxSetting, calculateRetailLine, retailTaxDeductions, retailTaxRefundCents };
