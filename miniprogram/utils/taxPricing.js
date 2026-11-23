const TAX_OPTIONS = [
  { key: 'TAXABLE', label: '一般计税', rateRequired: true },
  { key: 'SIMPLE', label: '简易计税', rateRequired: true },
  { key: 'EXEMPT', label: '免税', rateRequired: false },
  { key: 'ZERO_RATE', label: '零税率', rateRequired: false },
  { key: 'OUT_OF_SCOPE', label: '不征税', rateRequired: false }
];

function taxSetting(treatment = 'TAXABLE', rate = '') {
  const index = Math.max(0, TAX_OPTIONS.findIndex(item => item.key === treatment));
  return { ...TAX_OPTIONS[index], index, rate: TAX_OPTIONS[index].rateRequired ? String(rate == null ? '' : rate) : '0' };
}

// WeChat clients without native BigInt can still preview common amounts. The server
// calculates and freezes the authoritative amounts on submission.
const integer = typeof BigInt === 'function' ? BigInt : Number;
const hundred = integer(100);

function decimal(value, maxScale) {
  const text = String(value == null ? '' : value).trim();
  if (!/^(?:\d+(?:\.\d*)?|\.\d+)$/.test(text)) return null;
  const [whole, fraction = ''] = text.split('.');
  if (fraction.length > maxScale || whole.length > 18) return null;
  return {
    units: integer((whole || '0') + fraction),
    scale: integer(10 ** fraction.length),
    text: (whole.replace(/^0+(?=\d)/, '') || '0') + (fraction ? '.' + fraction : '')
  };
}

function roundDivide(numerator, denominator) {
  if (typeof numerator === 'bigint') return (numerator * integer(2) + denominator) / (denominator * integer(2));
  return Math.round(numerator / denominator);
}

function fixed(units, places) {
  if (!places) return String(units);
  const text = String(units).padStart(places + 1, '0');
  return text.slice(0, -places) + '.' + text.slice(-places);
}

function moneyCents(value) {
  const parsed = decimal(value, 2);
  return parsed ? parsed.units * (hundred / parsed.scale) : null;
}

function moneyLessOrEqual(left, right) {
  const a = moneyCents(left);
  const b = moneyCents(right);
  return a != null && b != null && a <= b;
}

function subtractMoney(left, right) {
  const a = moneyCents(left);
  const b = moneyCents(right);
  return a == null || b == null || a < b ? null : fixed(a - b, 2);
}

function sumMoney(values) {
  return fixed(values.reduce((sum, value) => sum + (moneyCents(value) || integer(0)), integer(0)), 2);
}

function calculateLine(line, basis) {
  const quantity = decimal(line.quantity, 4);
  const quote = decimal(line.quoteUnitPrice, 6);
  const rate = decimal(line.taxRate, 4);
  const treatment = TAX_OPTIONS.find(item => item.key === line.taxTreatment);
  if (!quantity || quantity.units <= integer(0) || !quote || !rate
    || !treatment || treatment.rateRequired !== (rate.units > integer(0))
    || rate.units > hundred * rate.scale) return null;
  const factor = hundred * rate.scale;
  const quotedCents = roundDivide(quantity.units * quote.units * hundred, quantity.scale * quote.scale);
  let net;
  let gross;
  let tax;
  if (basis === 'GROSS') {
    gross = quotedCents;
    net = roundDivide(gross * factor, factor + rate.units);
    tax = gross - net;
  } else {
    net = quotedCents;
    tax = roundDivide(net * rate.units, factor);
    gross = net + tax;
  }
  return {
    ...line,
    taxRate: rate.text,
    quantity: quantity.text,
    quoteUnitPrice: quote.text,
    netAmount: fixed(net, 2),
    taxAmount: fixed(tax, 2),
    grossAmount: fixed(gross, 2)
  };
}

function convertQuote(value, taxRate, targetBasis) {
  const quote = decimal(value, 6);
  const rate = decimal(taxRate, 4);
  if (!quote || !rate || rate.units > hundred * rate.scale) return value;
  const factor = hundred * rate.scale;
  const unit = quote.units * integer(1000000);
  const converted = targetBasis === 'GROSS'
    ? roundDivide(unit * (factor + rate.units), quote.scale * factor)
    : roundDivide(unit * factor, quote.scale * (factor + rate.units));
  return fixed(converted, 6).replace(/\.?0+$/, '');
}

function basisLabel(basis) {
  return basis === 'NET' ? '不含税单价' : '含税单价';
}

function pricedAmount(line, basis, heading) {
  const label = String(heading || '');
  if (label.includes('不含税') || label.includes('未税')) return line.netAmount;
  if (label.includes('含税') || label.includes('价税')) return line.grossAmount;
  return basis === 'NET' ? line.netAmount : line.grossAmount;
}

function totals(lines) {
  return {
    netAmount: sumMoney(lines.map(line => line.netAmount)),
    taxAmount: sumMoney(lines.map(line => line.taxAmount)),
    grossAmount: sumMoney(lines.map(line => line.grossAmount))
  };
}

function readPricing(pricing) {
  return pricing && pricing.version === 1 && ['GROSS', 'NET'].includes(pricing.basis)
    && Array.isArray(pricing.lines) ? pricing : null;
}

function pricingSummary(pricing) {
  const snapshot = readPricing(pricing);
  if (!snapshot || snapshot.grossAmount == null || snapshot.netAmount == null || snapshot.taxAmount == null) return null;
  const net = moneyCents(snapshot.netAmount);
  const tax = moneyCents(snapshot.taxAmount);
  const gross = moneyCents(snapshot.grossAmount);
  if (net == null || tax == null || gross == null) return null;
  return {
    basisLabel: basisLabel(snapshot.basis),
    netAmount: fixed(net, 2),
    taxAmount: fixed(tax, 2),
    grossAmount: fixed(gross, 2)
  };
}

function contractPricingSummary(terms) {
  try {
    const content = typeof terms === 'string' ? JSON.parse(terms) : terms;
    return pricingSummary(content && content.taxPricing);
  } catch (_) {
    return null;
  }
}

function amountLines(summary, legacyAmount) {
  return summary
    ? `不含税金额：¥${summary.netAmount}\n税额：¥${summary.taxAmount}\n价税合计：¥${summary.grossAmount}`
    : `金额：¥${legacyAmount}`;
}

function inheritedPricing(columns, rows, sourceLines, basis) {
  const quantityIndex = columns.findIndex(column => String(column).includes('数量'));
  const lines = [];
  const nextRows = rows.map((row, rowIndex) => {
    const source = sourceLines[rowIndex];
    if (!source) return row;
    const quantity = source.lineType === 'FEE' ? '1' : quantityIndex < 0 ? source.quantity : row[quantityIndex];
    const line = calculateLine({ ...source, quantity, rowIndex }, basis);
    if (line) lines.push(line);
    return columns.map((heading, index) => {
      const label = String(heading || '');
      if (label.includes('单价')) return String(source.quoteUnitPrice);
      if (label.includes('不含税金额') || label.includes('未税金额')) return line ? line.netAmount : '';
      if (label.includes('税额')) return line ? line.taxAmount : '';
      if (label.includes('金额') || label.includes('价税合计')) return line ? line.grossAmount : '';
      return row[index];
    });
  });
  return {
    rows: nextRows,
    summary: { ...totals(lines), basisLabel: basisLabel(basis) },
    complete: lines.length === sourceLines.filter(Boolean).length && lines.some(line => line.lineType === 'PRODUCT')
  };
}

function inheritedReferences(sourceLines) {
  return {
    version: 1,
    lines: sourceLines.flatMap((line, rowIndex) => line ? [{ rowIndex, sourceLineId: line.sourceLineId || line.lineId }] : [])
  };
}

function taxLineLabel(line) {
  const setting = taxSetting(line.taxTreatment, line.taxRate);
  return setting.rateRequired ? `${setting.rate}%` : setting.label;
}

module.exports = {
  TAX_OPTIONS, taxSetting, calculateLine, convertQuote, basisLabel, pricedAmount, totals, readPricing,
  pricingSummary, contractPricingSummary, amountLines, inheritedPricing, inheritedReferences,
  moneyLessOrEqual, subtractMoney, sumMoney, taxLineLabel
};
