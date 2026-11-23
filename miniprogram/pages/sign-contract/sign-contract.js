const {
  calcTableTotal,
  calcFeeTotal,
  findContractColumn,
  normalizeContractTable,
  numberToChineseCurrency,
  reorderClauses
} = require('../../utils/chineseCurrency');
const {
  TAX_OPTIONS, taxSetting, calculateLine, convertQuote, basisLabel, pricedAmount, totals,
  readPricing, amountLines
} = require('../../utils/taxPricing');

const FEE_TYPE_OPTIONS = ['运费', '装卸费', '包装费', '服务费', '其他费用'];

function isProductNameColumn(column) {
  const text = String(column || '');
  return !/型号|规格/.test(text) && /品名|名称|产品|商品/.test(text);
}

function newClientRequestId() {
  return `contract-${Date.now()}-${Math.random().toString(16).slice(2, 14)}`;
}

function normalizeNumericText(value) {
  const text = String(value == null ? '' : value).trim();
  return /^0+\d/.test(text) ? text.replace(/^0+(?=\d)/, '') : text;
}

function contractTotalChanges(productTotal, feeItems) {
  const normalizedProductTotal = Math.round((parseFloat(productTotal) || 0) * 100) / 100;
  const feeTotal = calcFeeTotal(feeItems);
  const grandTotal = Math.round((normalizedProductTotal + feeTotal) * 100) / 100;
  return {
    productTotalAmount: String(normalizedProductTotal),
    feeTotalAmount: String(feeTotal),
    totalAmount: String(grandTotal),
    totalAmountCn: numberToChineseCurrency(grandTotal)
  };
}

function taxFormState(data) {
  const {
    taxBasis, tableRows, feeItems, taxProductSettings,
    quantityColumnIndex, priceColumnIndex, amountColumnIndex, productColumnIndex
  } = data;
  if (!taxBasis) return {};
  const lines = [];
  const errors = [];
  function priceLine(lineType, rowIndex, setting, quantity, quoteUnitPrice) {
    const { key, rate } = setting || taxSetting();
    const line = calculateLine({
      lineType, rowIndex, taxTreatment: key, taxRate: rate, quantity, quoteUnitPrice
    }, taxBasis);
    if (line) lines.push(line);
    else errors.push(lineType === 'PRODUCT' ? `请核对商品第 ${rowIndex + 1} 行的数量、单价、税率`
      : `请核对费用第 ${rowIndex + 1} 行的金额、税率`);
    return line;
  }
  const rows = tableRows.map((row, rowIndex) => {
    const next = row.slice();
    const name = String(row[productColumnIndex] || '').trim();
    const hasAmount = [quantityColumnIndex, priceColumnIndex, amountColumnIndex].some(index => {
      const value = String(row[index] || '').trim();
      return value && Number(value) !== 0;
    });
    if (!name && !hasAmount) return next;
    if (!name) {
      errors.push(`请填写商品第 ${rowIndex + 1} 行的产品名称`);
      return next;
    }
    const line = priceLine('PRODUCT', rowIndex, taxProductSettings[rowIndex], row[quantityColumnIndex], row[priceColumnIndex]);
    if (amountColumnIndex >= 0) next[amountColumnIndex] = line ? pricedAmount(line, taxBasis) : '';
    return next;
  });
  feeItems.forEach((fee, rowIndex) => priceLine('FEE', rowIndex, fee.tax, '1', fee.amount));
  const summary = totals(lines);
  return {
    tableRows: rows,
    taxLines: lines,
    taxSummary: summary,
    taxErrors: errors,
    taxPriceLabel: basisLabel(taxBasis),
    productTotalAmount: totals(lines.filter(line => line.lineType === 'PRODUCT')).grossAmount,
    feeTotalAmount: totals(lines.filter(line => line.lineType === 'FEE')).grossAmount,
    totalAmount: summary.grossAmount,
    totalAmountCn: numberToChineseCurrency(Number(summary.grossAmount))
  };
}

Page({
  data: {
    counterpartyName: '',
    counterpartyCompanyId: '',
    myCompanyName: '',
    role: 'supplier',
    contractActionText: '发起销售合同',
    // 合同名称
    contractName: '',
    // 模板
    templates: [],
    templateIndex: -1,
    // 合同编号（签订时自动生成）
    contractNo: '',
    // 头部字段（供方/需方/日期/地点）
    fields: [],
    // 产品表格
    tableSection: null,
    tableRows: [],
    productColumnIndex: 0,
    quantityColumnIndex: 3,
    priceColumnIndex: 4,
    amountColumnIndex: 5,
    amountAutoCalculated: true,
    tableTotalHint: '',
    taxOptions: TAX_OPTIONS,
    taxSupported: false,
    taxBasis: '',
    taxPriceLabel: '',
    taxProductSettings: [],
    taxLines: [],
    taxSummary: null,
    taxErrors: [],
    feeTypeOptions: FEE_TYPE_OPTIONS,
    feeItems: [],
    activeFeeTypeIndex: -1,
    productTotalAmount: '0',
    feeTotalAmount: '0',
    totalAmount: '0',
    totalAmountCn: '零元整',
    tableScrollLeft: 0,
    tableScrollbarVisible: false,
    tableScrollbarThumbWidth: 100,
    tableScrollbarThumbLeft: 0,
    tableActiveRow: -1,
    tableActiveCol: -1,
    tableFocusRow: -1,
    tableFocusCol: -1,
    tableKeyboardAvailable: false,
    iosTableInputs: false,
    // 条款
    clauses: [],
    // 是否已选择模板
    hasTemplate: false,
    clientRequestId: '',
    editMode: false,
    contractId: '',
    originalContractNo: '',
    inventoryProducts: [],
    productSuggestions: [],
    specificationSuggestions: [],
    suggestionRow: -1,
    submitting: false
  },

  async onLoad(options) {
    const name = decodeURIComponent(options.counterpartyName || '');
    const counterpartyCompanyId = decodeURIComponent(options.counterpartyCompanyId || '');
    const role = options.role === 'buyer' ? 'buyer' : 'supplier';
    const editMode = options.mode === 'edit' && !!options.contractId;
    const app = getApp();
    const companies = app.globalData.companies || [];
    const cid = (app.globalData.userInfo && app.globalData.userInfo.currentCompanyId) || '';
    const cur = companies.find(c => c.companyId === cid);
    this.setData({
      counterpartyName: name,
      counterpartyCompanyId,
      myCompanyName: (cur && cur.companyName) || '我的企业',
      role,
      contractActionText: role === 'supplier' ? '发起销售合同' : '发起采购合同',
      clientRequestId: newClientRequestId(),
      editMode,
      contractId: options.contractId || ''
    });
    await Promise.all([this.loadTemplates(), this.loadInventoryProducts()]);
    if (editMode) await this.loadExistingContract();
  },

  onShow() {
    this.tableViewVisible = true;
    this.tableViewEpoch = (this.tableViewEpoch || 0) + 1;
    const device = typeof wx.getDeviceInfo === 'function' ? wx.getDeviceInfo()
      : typeof wx.getSystemInfoSync === 'function' ? wx.getSystemInfoSync() : {};
    if (device.platform === 'ios' && !this.data.iosTableInputs) {
      this.setData({ iosTableInputs: true });
    }
    // Native inputs consume PC key events. Render selected cells as text until
    // editing starts, so ordinary clicks leave arrow-key navigation available.
    if (typeof wx.onKeyDown !== 'function' || typeof wx.offKeyDown !== 'function') return;
    if (!['windows', 'mac'].includes(device.platform)) return;
    this.setData({ tableKeyboardAvailable: true });
    if (!this.tableKeyListener) {
      this.tableKeyListener = event => this.onTableKeyDown(event);
      wx.onKeyDown(this.tableKeyListener);
    }
  },

  onHide() {
    this.tableViewVisible = false;
    this.tableViewEpoch = (this.tableViewEpoch || 0) + 1;
    if (this.tableKeyListener) wx.offKeyDown(this.tableKeyListener);
    this.tableKeyListener = null;
    this.clearTableSelection();
  },

  onUnload() {
    this.tableViewVisible = false;
    this.tableViewEpoch = (this.tableViewEpoch || 0) + 1;
    if (this.tableKeyListener) wx.offKeyDown(this.tableKeyListener);
    this.tableKeyListener = null;
  },

  async loadTemplates() {
    const { request } = require('../../utils/request');
    try {
      const payload = await request({ url: '/contract-templates?page=1&size=100' });
      const list = Array.isArray(payload) ? payload : (payload.items || []);
      const templates = (list || []).map(t => ({ id: t.id, name: t.name, content: t.content }));
      this.setData({ templates });
      // 默认选中第一个模板
      if (!this.data.editMode && templates.length > 0) {
        this.selectTemplate(0);
      }
      return templates;
    } catch (e) {
      // 静默
      return [];
    }
  },

  async loadExistingContract() {
    const { request } = require('../../utils/request');
    try {
      const contract = await request({ url: `/contracts/${this.data.contractId}` });
      if (contract.perspective !== 'OUTGOING'
        || !['PENDING', 'REJECTED', 'CANCELLED'].includes(contract.status)) {
        throw new Error('当前合同不能修改');
      }
      let content;
      try {
        content = JSON.parse(contract.terms || '{}');
      } catch (error) {
        throw new Error('合同正文格式异常，无法修改');
      }
      const tableSection = (content.sections || []).find(section => section.type === 'table');
      const feeSection = (content.sections || []).find(section => section.type === 'fees');
      const clauses = reorderClauses((content.sections || []).filter(section => section.type === 'clause'));
      const normalizedTable = this.normalizeSigningTable(
        tableSection && tableSection.columns,
        tableSection && tableSection.rows
      );
      const total = calcTableTotal(normalizedTable.rows, normalizedTable.columns);
      const savedTax = readPricing(content.taxPricing);
      const tableMetadata = this.tableColumnMetadata(normalizedTable.columns);
      const taxProductSettings = normalizedTable.rows.map((_, index) => {
        const line = savedTax && savedTax.lines.find(item => item.lineType === 'PRODUCT' && item.rowIndex === index);
        return line ? taxSetting(line.taxTreatment, line.taxRate) : taxSetting();
      });
      const feeItems = feeSection && Array.isArray(feeSection.items)
        ? feeSection.items.map((item, index) => {
          const line = savedTax && savedTax.lines.find(entry => entry.lineType === 'FEE' && entry.rowIndex === index);
          return {
            feeType: String(item.feeType || item.name || '运费'),
            amount: String(line ? line.quoteUnitPrice : item.amount || '0'),
            remark: String(item.remark || ''),
            tax: line ? taxSetting(line.taxTreatment, line.taxRate) : taxSetting()
          };
        })
        : [];
      const feeTotal = calcFeeTotal(feeItems);
      const grandTotal = Math.round((total.totalAmount + feeTotal) * 100) / 100;
      let templateIndex = this.data.templates.findIndex(item => item.name === contract.templateName);
      if (templateIndex < 0) {
        const templates = this.data.templates.concat([{
          id: `contract-${contract.id}`,
          name: contract.templateName || '原合同模板',
          content: contract.terms
        }]);
        templateIndex = templates.length - 1;
        this.setData({ templates });
      }
      const changes = {
        tableActiveRow: -1, tableActiveCol: -1, tableFocusRow: -1, tableFocusCol: -1,
        counterpartyName: contract.viewerCounterpartyName || contract.counterpartyName || '',
        counterpartyCompanyId: String(contract.viewerCounterpartyCompanyId || contract.counterpartyCompanyId || ''),
        role: (contract.viewerDirection || contract.direction) === 'PURCHASE' ? 'buyer' : 'supplier',
        contractActionText: '保存修改并重新发起',
        contractName: contract.name || content.title || '',
        originalContractNo: contract.contractNo || '',
        templateIndex,
        fields: (content.fields || []).map(field => ({ ...field })),
        tableSection: tableSection ? {
          title: tableSection.title,
          columns: normalizedTable.columns
        } : null,
        tableRows: total.rows,
        ...tableMetadata,
        taxBasis: savedTax ? savedTax.basis : '',
        taxProductSettings,
        taxLines: [], taxSummary: null, taxErrors: [],
        feeItems,
        productTotalAmount: String(total.totalAmount),
        feeTotalAmount: String(feeTotal),
        totalAmount: String(grandTotal),
        totalAmountCn: numberToChineseCurrency(grandTotal),
        clauses: clauses.map(clause => ({ title: clause.title || '', content: clause.content || '' })),
        hasTemplate: true
      };
      this.setData({ ...changes, ...taxFormState(changes) }, () => this.measureTableScrollbar());
      wx.setNavigationBarTitle({ title: '修改合同' });
    } catch (error) {
      wx.showToast({ title: error.message || '合同加载失败', icon: 'none' });
    }
  },

  selectTemplate(idx) {
    const tpl = this.data.templates[idx];
    if (!tpl) return;
    let content;
    try {
      content = JSON.parse(tpl.content || '{}');
    } catch (e) {
      wx.showToast({ title: '模板格式异常', icon: 'none' });
      return;
    }
    if (!content.fields && !content.sections) {
      wx.showToast({ title: '模板内容为空', icon: 'none' });
      return;
    }

    const myName = this.data.myCompanyName;
    const cpName = this.data.counterpartyName;
    const role = this.data.role;

    // 自动填充字段
    const fields = (content.fields || []).map(f => {
      let value = f.value || '';
      if (f.key === 'supplier') value = role === 'supplier' ? myName : cpName;
      else if (f.key === 'buyer') value = role === 'supplier' ? cpName : myName;
      else if (f.key === 'signDate') value = new Date().toISOString().slice(0, 10);
      return { ...f, value };
    });

    const tableSection = (content.sections || []).find(s => s.type === 'table');
    const rawClauses = (content.sections || []).filter(s => s.type === 'clause');
    const clauses = reorderClauses(rawClauses);
    const normalizedTable = this.normalizeSigningTable(
      tableSection && tableSection.columns,
      tableSection && tableSection.rows
    );
    const result = calcTableTotal(normalizedTable.rows, normalizedTable.columns);

    const tableMetadata = this.tableColumnMetadata(normalizedTable.columns);
    if (this.data.editMode && this.data.taxBasis && !tableMetadata.taxSupported) {
      wx.showToast({ title: '请选择含有产品、数量、单价和金额列的模板', icon: 'none' });
      return;
    }
    const changes = {
      templateIndex: idx,
      tableActiveRow: -1, tableActiveCol: -1, tableFocusRow: -1, tableFocusCol: -1,
      contractName: this.data.contractName || (content.title || '购销合同'),
      fields,
      tableSection: tableSection ? { title: tableSection.title, columns: normalizedTable.columns } : null,
      tableRows: result.rows,
      ...tableMetadata,
      taxBasis: tableMetadata.taxSupported ? this.data.taxBasis : '',
      taxProductSettings: result.rows.map(() => taxSetting()),
      taxLines: [], taxSummary: null, taxErrors: [],
      feeItems: [],
      productTotalAmount: String(result.totalAmount),
      feeTotalAmount: '0',
      totalAmount: String(result.totalAmount),
      totalAmountCn: result.totalAmountCn,
      clauses: clauses.map(c => ({ title: c.title || '', content: c.content || '' })),
      hasTemplate: true
    };
    this.setData({ ...changes, ...taxFormState(changes) }, () => this.measureTableScrollbar());
  },

  normalizeSigningTable(columns, rows) {
    const table = normalizeContractTable(columns, rows);
    const productIndex = table.columns.findIndex(isProductNameColumn);
    // Every goods contract needs a dedicated model field, including legacy templates.
    if (productIndex >= 0 && !table.columns.some(column => /型号/.test(column) && !/规格/.test(column))) {
      const specificationIndex = table.columns.findIndex(column => /规格/.test(column));
      const index = specificationIndex >= 0 ? specificationIndex : productIndex + 1;
      table.columns.splice(index, 0, '型号');
      table.rows.forEach(row => row.splice(index, 0, ''));
    }
    return table;
  },

  tableColumnMetadata(columns) {
    const productColumnIndex = columns.findIndex(isProductNameColumn);
    const quantityColumnIndex = findContractColumn(columns, ['数量']);
    const priceColumnIndex = findContractColumn(columns, ['单价']);
    const amountColumnIndex = findContractColumn(columns, ['金额']);
    const amountAutoCalculated = quantityColumnIndex >= 0 && priceColumnIndex >= 0;
    return {
      productColumnIndex,
      taxSupported: productColumnIndex >= 0 && amountAutoCalculated && amountColumnIndex >= 0,
      quantityColumnIndex, priceColumnIndex, amountColumnIndex, amountAutoCalculated,
      tableTotalHint: amountAutoCalculated
        ? '商品合计按数量 × 单价计算'
        : amountColumnIndex >= 0 ? '金额列可直接填写，商品合计按金额列相加' : '未设置金额或数量、单价列，商品合计为 0'
    };
  },

  onTaxBasisChange(e) {
    const taxBasis = e.currentTarget.dataset.basis;
    const previous = this.data.taxBasis;
    if (!this.data.taxSupported || !['GROSS', 'NET'].includes(taxBasis) || previous === taxBasis) return;
    const priceIndex = this.data.priceColumnIndex;
    const tableRows = this.data.tableRows.map((row, index) => {
      const next = row.slice();
      if (previous) next[priceIndex] = convertQuote(row[priceIndex], (this.data.taxProductSettings[index] || taxSetting()).rate, taxBasis);
      return next;
    });
    const feeItems = this.data.feeItems.map(item => ({
      ...item,
      amount: previous ? convertQuote(item.amount, item.tax && item.tax.rate, taxBasis) : item.amount
    }));
    const changes = { taxBasis, tableRows, feeItems };
    Object.assign(changes, taxFormState({ ...this.data, ...changes }));
    const apply = () => this.setData(changes, () => this.measureTableScrollbar());
    const hasPrices = this.data.tableRows.some(row => Number(row[priceIndex]) > 0)
      || this.data.feeItems.some(item => Number(item.amount) > 0);
    if (!hasPrices || !previous) {
      apply();
      return;
    }
    wx.showModal({
      title: '切换报价方式',
      content: this.data.taxErrors.length || changes.taxErrors.length
        ? '已填写税率的单价会换算，待填写税率的单价按新报价方式解释。'
        : `换算前价税合计 ¥${this.data.totalAmount}，换算后 ¥${changes.totalAmount}。`,
      success: result => { if (result.confirm) apply(); }
    });
  },

  onTaxSettingChange(e) {
    const { kind, index, field } = e.currentTarget.dataset;
    const rowIndex = Number(index);
    const isFee = kind === 'FEE';
    const current = isFee ? this.data.feeItems[rowIndex]?.tax : this.data.taxProductSettings[rowIndex];
    if (!current || !this.data.taxBasis) return;
    const selected = TAX_OPTIONS[Number(e.detail.value)];
    const next = field === 'rate'
      ? taxSetting(current.key, normalizeNumericText(e.detail.value))
      : selected && taxSetting(selected.key, current.rateRequired ? current.rate : '');
    if (!next) return;
    const changes = isFee
      ? { feeItems: this.data.feeItems.map((item, i) => i === rowIndex ? { ...item, tax: next } : item) }
      : { taxProductSettings: this.data.taxProductSettings.map((item, i) => i === rowIndex ? next : item) };
    this.setData({ ...changes, ...taxFormState({ ...this.data, ...changes }) });
  },

  onContractNameInput(e) { this.setData({ contractName: e.detail.value }); },

  onTemplateChange(e) {
    const idx = parseInt(e.detail.value);
    if (idx >= 0) {
      this.selectTemplate(idx);
    }
  },

  // ======= 字段编辑 =======
  onFieldChange(e) {
    const index = e.currentTarget.dataset.index;
    this.setData({ [`fields[${index}].value`]: e.detail.value });
  },

  onDateFieldChange(e) {
    const index = e.currentTarget.dataset.index;
    this.setData({ [`fields[${index}].value`]: e.detail.value });
  },

  async loadInventoryProducts() {
    const { request } = require('../../utils/request');
    try {
      const products = await request({ url: '/inventory/products?limit=200' });
      this.setData({ inventoryProducts: products || [] });
    } catch (error) {
      this.setData({ inventoryProducts: [] });
    }
  },

  tableColumnIndex(kind) {
    const columns = (this.data.tableSection && this.data.tableSection.columns) || [];
    if (kind === 'product') return columns.findIndex(isProductNameColumn);
    const aliases = {
      product: ['品名', '名称', '产品'],
      model: ['型号'],
      specification: ['规格'],
      unit: ['单位'],
      quantity: ['数量'],
      price: ['单价'],
      amount: ['金额']
    }[kind] || [];
    return columns.findIndex(column => (kind !== 'model' || !String(column || '').includes('规格'))
      && aliases.some(alias => String(column || '').includes(alias)));
  },

  ensureInventoryModelColumn(products) {
    if (this.tableColumnIndex('model') >= 0 || !products.some(item => String(item.model || '').trim())) return;
    const columns = this.data.tableSection.columns.slice();
    const specificationIndex = this.tableColumnIndex('specification');
    const insertIndex = specificationIndex >= 0 ? specificationIndex : this.tableColumnIndex('product') + 1;
    columns.splice(insertIndex, 0, '型号');
    const rows = this.data.tableRows.map(row => {
      const next = row.slice();
      next.splice(insertIndex, 0, '');
      return next;
    });
    this.setData({ tableSection: { ...this.data.tableSection, columns }, tableRows: rows,
      ...this.tableColumnMetadata(columns) }, () => this.measureTableScrollbar());
  },

  // ======= 产品表格编辑 =======
  editableTableColumns() {
    return ((this.data.tableSection && this.data.tableSection.columns) || [])
      .map((_, index) => index)
      .filter(index => !this.data.amountAutoCalculated || index !== this.data.amountColumnIndex);
  },

  selectTableCell(row, col, edit) {
    if (!this.data.tableRows[row] || !this.editableTableColumns().includes(col)) return;
    this.setData({
      tableActiveRow: row,
      tableActiveCol: col,
      tableFocusRow: edit ? row : -1,
      tableFocusCol: edit ? col : -1,
      productSuggestions: [], specificationSuggestions: [], suggestionRow: -1
    }, () => this.revealTableRow(row, col));
    this.revealTableColumn(col);
  },

  onTableCellFocus(e) {
    const { row, col } = e.currentTarget.dataset;
    if (this.data.iosTableInputs) this.tableKeyboardHeight = Number(e.detail && e.detail.height) || 0;
    this.selectTableCell(Number(row), Number(col), true);
  },

  onTableKeyboardHeightChange(e) {
    const row = Number(e.currentTarget.dataset.row);
    const col = Number(e.currentTarget.dataset.col);
    if (!this.data.iosTableInputs || row !== this.data.tableFocusRow || col !== this.data.tableFocusCol) return;
    const height = Number(e.detail.height) || 0;
    if (height === this.tableKeyboardHeight) return;
    this.tableKeyboardHeight = height;
    this.revealTableRow(row, col);
  },

  onTableCellTap(e) {
    if (!this.data.tableKeyboardAvailable) return;
    const row = Number(e.currentTarget.dataset.row);
    const col = Number(e.currentTarget.dataset.col);
    const previous = this.lastTableCellTap;
    const now = Date.now();
    const edit = !!previous && previous.row === row && previous.col === col
      && now - previous.time < 300
      && this.data.tableActiveRow === row && this.data.tableActiveCol === col;
    this.selectTableCell(row, col, edit);
    this.lastTableCellTap = edit ? null : { row, col, time: now };
  },

  clearTableSelection() {
    this.lastTableCellTap = null;
    this.setData({ tableActiveRow: -1, tableActiveCol: -1, tableFocusRow: -1, tableFocusCol: -1,
      productSuggestions: [], specificationSuggestions: [], suggestionRow: -1 });
  },

  onTableAreaTap() {
    // Keep clicks inside the table from clearing the selected cell on the page.
  },

  onTableCellBlur(e) {
    const { row, col } = e.currentTarget.dataset;
    // A previous input may blur after the next input has already received focus.
    if (Number(row) === this.data.tableFocusRow && Number(col) === this.data.tableFocusCol) {
      this.setData({ tableFocusRow: -1, tableFocusCol: -1 });
    }
  },

  onTableCellConfirm(e) {
    const { row, col } = e.currentTarget.dataset;
    if (!this.data.tableRows[row] || !this.editableTableColumns().includes(Number(col))) return;
    // Confirm also carries the final value (some keyboards confirm before input).
    this.onTableCellChange(e);
    if (Number(row) === this.data.tableActiveRow && Number(col) === this.data.tableActiveCol) {
      this.setData({ tableFocusRow: -1, tableFocusCol: -1,
        productSuggestions: [], specificationSuggestions: [], suggestionRow: -1 });
    }
  },

  moveTableSelection(direction, edit) {
    const columns = this.editableTableColumns();
    if (!columns.length || !this.data.tableRows.length) return;
    const valid = this.data.tableRows[this.data.tableActiveRow] && columns.includes(this.data.tableActiveCol);
    let row = valid ? this.data.tableActiveRow : 0;
    let colIndex = valid ? columns.indexOf(this.data.tableActiveCol) : 0;
    if (valid) {
      if (direction === 'up') row = Math.max(0, row - 1);
      if (direction === 'down') row = Math.min(this.data.tableRows.length - 1, row + 1);
      if (direction === 'left') colIndex = Math.max(0, colIndex - 1);
      if (direction === 'right') colIndex = Math.min(columns.length - 1, colIndex + 1);
    }
    this.selectTableCell(row, columns[colIndex], edit);
  },

  onTableKeyDown(e) {
    // WeChat declares modifier values as strings; "false" must not block navigation.
    const modifierPressed = value => value === true || value === 'true' || value === 1 || value === '1';
    const row = this.data.tableActiveRow;
    const col = this.data.tableActiveCol;
    if (!this.tableViewVisible || !this.data.tableKeyboardAvailable || this.data.tableFocusRow >= 0
      || !this.data.tableRows[row] || !this.editableTableColumns().includes(col)
      || [e.altKey, e.ctrlKey, e.metaKey].some(modifierPressed)) return;
    this.lastTableCellTap = null;
    const direction = { ArrowUp: 'up', ArrowDown: 'down', ArrowLeft: 'left', ArrowRight: 'right' }[e.key];
    if (direction) this.moveTableSelection(direction, false);
    else if (e.key === 'Enter' || e.key === 'F2') this.selectTableCell(row, col, true);
    else if (e.key === 'Escape') this.clearTableSelection();
  },

  revealTableColumn(col) {
    const metrics = this.tableScrollMetrics;
    const columns = (this.data.tableSection && this.data.tableSection.columns) || [];
    if (!metrics || !columns.length || metrics.contentWidth <= metrics.viewportWidth) return;
    const width = metrics.contentWidth / (columns.length + 56 / 150);
    const current = Number(this.tableScrollOffset || 0);
    const left = Math.max(0, Math.min(metrics.contentWidth - metrics.viewportWidth,
      col * width < current ? col * width
        : (col + 1) * width > current + metrics.viewportWidth
          ? (col + 1) * width - metrics.viewportWidth : current));
    if (left === current) return;
    this.tableScrollOffset = left;
    this.setData({ tableScrollLeft: left,
      tableScrollbarThumbLeft: left / (metrics.contentWidth - metrics.viewportWidth)
        * (100 - this.data.tableScrollbarThumbWidth) });
  },

  revealTableRow(row, col) {
    if (!this.tableViewVisible || typeof wx.createSelectorQuery !== 'function' || typeof wx.pageScrollTo !== 'function') return;
    const ios = this.data.iosTableInputs;
    const keyboardHeight = this.tableKeyboardHeight;
    // Embedded iOS inputs disable native page adjustment. Scroll vertically
    // only when the keyboard would cover the selected row.
    if (ios && (!keyboardHeight || row !== this.data.tableFocusRow || col !== this.data.tableFocusCol)) return;
    const epoch = this.tableViewEpoch;
    const query = wx.createSelectorQuery().in(this);
    query.select(`#contract-table-row-${row}`).boundingClientRect();
    query.selectViewport().scrollOffset();
    query.exec(result => {
      if (!this.tableViewVisible || this.tableViewEpoch !== epoch
        || this.data.tableActiveRow !== row || this.data.tableActiveCol !== col) return;
      if (ios && (row !== this.data.tableFocusRow || col !== this.data.tableFocusCol
        || this.tableKeyboardHeight !== keyboardHeight)) return;
      const [rect, scroll] = result || [];
      if (!rect || !scroll) return;
      const window = typeof wx.getWindowInfo === 'function' ? wx.getWindowInfo()
        : typeof wx.getSystemInfoSync === 'function' ? wx.getSystemInfoSync() : {};
      const top = 12;
      const bottom = Number(window.windowHeight || 0) - (ios ? keyboardHeight + 16 : 90);
      const delta = rect.top < top ? rect.top - top
        : bottom > top && rect.bottom > bottom ? rect.bottom - bottom : 0;
      if (delta) wx.pageScrollTo({ scrollTop: Math.max(0, scroll.scrollTop + delta), duration: 0 });
    });
  },

  onTableCellChange(e) {
    const { row, col } = e.currentTarget.dataset;
    const rowIndex = Number(row);
    const columnIndex = Number(col);
    const quantityIndex = this.tableColumnIndex('quantity');
    const priceIndex = this.tableColumnIndex('price');
    const amountIndex = this.tableColumnIndex('amount');
    const productIndex = this.tableColumnIndex('product');
    const modelIndex = this.tableColumnIndex('model');
    const specificationIndex = this.tableColumnIndex('specification');
    const value = [quantityIndex, priceIndex, amountIndex].includes(columnIndex)
      ? normalizeNumericText(e.detail.value)
      : e.detail.value;
    const targetRow = (this.data.tableRows[rowIndex] || []).slice();
    targetRow[columnIndex] = value;
    this.data.tableRows[rowIndex] = targetRow;
    const changes = { [`tableRows[${rowIndex}][${columnIndex}]`]: value };
    if ([quantityIndex, priceIndex, amountIndex].includes(columnIndex)) {
      const columns = (this.data.tableSection && this.data.tableSection.columns) || [];
      const result = calcTableTotal(this.data.tableRows, columns);
      if (amountIndex >= 0 && quantityIndex >= 0 && priceIndex >= 0) {
        const amount = result.rows[rowIndex][amountIndex];
        targetRow[amountIndex] = amount;
        changes[`tableRows[${rowIndex}][${amountIndex}]`] = amount;
      }
      Object.assign(changes, contractTotalChanges(result.totalAmount, this.data.feeItems));
    }
    if (columnIndex === productIndex) {
      const keyword = String(value || '').trim().toLowerCase();
      const products = this.data.inventoryProducts || [];
      const seen = new Set();
      changes.suggestionRow = rowIndex;
      changes.productSuggestions = keyword ? products.filter(item => {
        const name = String(item.productName || '');
        if (!name.toLowerCase().includes(keyword) || seen.has(name)) return false;
        seen.add(name);
        return true;
      }).slice(0, 8) : [];
      changes.specificationSuggestions = [];
    } else if (columnIndex === modelIndex || columnIndex === specificationIndex) {
      const productName = String(targetRow[productIndex] || '').trim();
      const keyword = String(value || '').trim().toLowerCase();
      changes.suggestionRow = rowIndex;
      changes.productSuggestions = [];
      changes.specificationSuggestions = (this.data.inventoryProducts || [])
        .filter(item => (!productName || item.productName === productName)
          && (productName || keyword)
          && (!keyword || String(item[columnIndex === modelIndex ? 'model' : 'specification'] || '').toLowerCase().includes(keyword)))
        .slice(0, 8);
    }
    if (this.data.taxBasis && [quantityIndex, priceIndex, productIndex].includes(columnIndex)) {
      delete changes[`tableRows[${rowIndex}][${columnIndex}]`];
      delete changes[`tableRows[${rowIndex}][${amountIndex}]`];
      Object.assign(changes, taxFormState(this.data));
    }
    this.setData(changes);
    return value;
  },

  selectInventoryProduct(e) {
    const rowIndex = Number(e.currentTarget.dataset.row);
    const productName = String(e.currentTarget.dataset.name || '');
    const products = (this.data.inventoryProducts || []).filter(item => item.productName === productName);
    if (!this.data.tableRows[rowIndex] || products.length === 0) return;
    this.ensureInventoryModelColumn(products);
    const productIndex = this.tableColumnIndex('product');
    if (productIndex < 0) return;
    const modelIndex = this.tableColumnIndex('model');
    const specificationIndex = this.tableColumnIndex('specification');
    const unitIndex = this.tableColumnIndex('unit');
    const changes = {
      [`tableRows[${rowIndex}][${productIndex}]`]: productName,
      productSuggestions: [],
      specificationSuggestions: products.slice(0, 8),
      suggestionRow: rowIndex
    };
    this.data.tableRows[rowIndex][productIndex] = productName;
    if (products.length === 1) {
      const selected = products[0];
      if (modelIndex >= 0) {
        this.data.tableRows[rowIndex][modelIndex] = selected.model || '';
        changes[`tableRows[${rowIndex}][${modelIndex}]`] = selected.model || '';
      }
      if (specificationIndex >= 0) {
        this.data.tableRows[rowIndex][specificationIndex] = selected.specification || '';
        changes[`tableRows[${rowIndex}][${specificationIndex}]`] = selected.specification || '';
      }
      if (unitIndex >= 0) {
        this.data.tableRows[rowIndex][unitIndex] = selected.baseUnit || '';
        changes[`tableRows[${rowIndex}][${unitIndex}]`] = selected.baseUnit || '';
      }
      changes.specificationSuggestions = [];
    } else {
      [modelIndex, specificationIndex, unitIndex].forEach(index => {
        if (index < 0) return;
        this.data.tableRows[rowIndex][index] = '';
        changes[`tableRows[${rowIndex}][${index}]`] = '';
      });
    }
    this.setData(changes);
  },

  selectInventorySpecification(e) {
    const rowIndex = Number(e.currentTarget.dataset.row);
    const productId = String(e.currentTarget.dataset.id || '');
    const selected = (this.data.inventoryProducts || [])
      .find(item => String(item.id) === productId);
    if (!selected || !this.data.tableRows[rowIndex]) return;
    this.ensureInventoryModelColumn([selected]);
    const productIndex = this.tableColumnIndex('product');
    const modelIndex = this.tableColumnIndex('model');
    const specificationIndex = this.tableColumnIndex('specification');
    const unitIndex = this.tableColumnIndex('unit');
    const changes = { productSuggestions: [], specificationSuggestions: [], suggestionRow: -1 };
    [
      [productIndex, selected.productName || ''],
      [modelIndex, selected.model || ''],
      [specificationIndex, selected.specification || ''],
      [unitIndex, selected.baseUnit || '']
    ].forEach(([index, value]) => {
      if (index < 0) return;
      this.data.tableRows[rowIndex][index] = value;
      changes[`tableRows[${rowIndex}][${index}]`] = value;
    });
    this.setData(changes);
  },

  onNumberCellFocus(e) {
    if (this.onTableCellFocus) this.onTableCellFocus(e);
    const { row, col } = e.currentTarget.dataset;
    const value = String((this.data.tableRows[row] || [])[col] || '').trim();
    if (/^0(?:\.0*)?$/.test(value)) {
      this.setData({ [`tableRows[${row}][${col}]`]: '' });
    }
  },

  onNumberCellBlur(e) {
    this.onTableCellBlur(e);
    const { row, col } = e.currentTarget.dataset;
    if (String(e.detail.value || '').trim()) return;
    // Ignore a late blur from a removed row or a cell whose value has since changed.
    if (!this.data.tableRows[row] || String(this.data.tableRows[row][col] || '').trim()) return;
    const rows = [...this.data.tableRows];
    rows[row][col] = '0';
    this.recalcTable(rows);
  },

  addTableRow() {
    const cols = this.data.tableSection ? this.data.tableSection.columns.length : 7;
    const newRow = new Array(cols).fill('');
    const amountIndex = this.tableColumnIndex('amount');
    if (amountIndex >= 0) newRow[amountIndex] = '0';
    const rows = [...this.data.tableRows, newRow];
    this.recalcTable(rows, { taxProductSettings: this.data.taxProductSettings.concat(taxSetting()) });
  },

  deleteTableRow(e) {
    const index = Number(e.currentTarget.dataset.index);
    if (this.data.tableRows.length <= 1) return;
    const rows = this.data.tableRows.filter((_, i) => i !== index);
    this.recalcTable(rows, { taxProductSettings: this.data.taxProductSettings.filter((_, i) => i !== index) });
    if (this.data.tableActiveRow >= 0) {
      const row = Math.min(rows.length - 1, this.data.tableActiveRow > index
        ? this.data.tableActiveRow - 1 : this.data.tableActiveRow);
      this.selectTableCell(row, this.data.tableActiveCol, false);
    }
  },

  recalcTable(rows, overrides = {}) {
    const columns = (this.data.tableSection && this.data.tableSection.columns) || [];
    const result = calcTableTotal(rows, columns);
    const changes = {
      ...overrides,
      tableRows: result.rows,
      ...contractTotalChanges(result.totalAmount, this.data.feeItems)
    };
    this.setData({ ...changes, ...taxFormState({ ...this.data, ...changes }) });
  },

  addFeeItem() {
    const feeItems = this.data.feeItems.concat([{ feeType: '运费', amount: '0', remark: '', tax: taxSetting() }]);
    this.setData({
      feeItems,
      activeFeeTypeIndex: feeItems.length - 1,
      ...contractTotalChanges(this.data.productTotalAmount, feeItems),
      ...taxFormState({ ...this.data, feeItems })
    });
  },

  toggleFeeTypeMenu(e) {
    const index = Number(e.currentTarget.dataset.index);
    this.setData({
      activeFeeTypeIndex: this.data.activeFeeTypeIndex === index ? -1 : index
    });
  },

  selectFeeType(e) {
    const index = Number(e.currentTarget.dataset.index);
    const feeType = String(e.currentTarget.dataset.type || '运费');
    if (!this.data.feeItems[index]) return;
    this.setData({
      [`feeItems[${index}].feeType`]: feeType,
      activeFeeTypeIndex: -1
    });
  },

  onFeeFieldInput(e) {
    const index = Number(e.currentTarget.dataset.index);
    const field = e.currentTarget.dataset.field;
    if (!this.data.feeItems[index] || !['amount', 'remark'].includes(field)) return;
    const value = field === 'amount' ? normalizeNumericText(e.detail.value) : e.detail.value;
    const feeItems = this.data.feeItems.map((item, itemIndex) => (
      itemIndex === index ? { ...item, [field]: value } : item
    ));
    this.setData({ feeItems, ...contractTotalChanges(this.data.productTotalAmount, feeItems),
      ...taxFormState({ ...this.data, feeItems }) });
    return value;
  },

  deleteFeeItem(e) {
    const index = Number(e.currentTarget.dataset.index);
    const feeItems = this.data.feeItems.filter((_, itemIndex) => itemIndex !== index);
    this.setData({
      feeItems,
      activeFeeTypeIndex: -1,
      ...contractTotalChanges(this.data.productTotalAmount, feeItems),
      ...taxFormState({ ...this.data, feeItems })
    });
  },

  onProductCellBlur(e) {
    this.onTableCellBlur(e);
    const rowIndex = Number(e.currentTarget.dataset.row);
    const value = String(e.detail.value || '').trim();
    if (!['运费', '装卸费', '包装费', '服务费'].includes(value)) return;
    wx.showModal({
      title: '检测到费用项目',
      content: `${value}不是库存商品，是否移动到“其他费用”？`,
      confirmText: '转为费用',
      success: result => {
        if (!result.confirm || !this.data.tableRows[rowIndex]) return;
        const amountIndex = this.tableColumnIndex('amount');
        const remarkIndex = ((this.data.tableSection && this.data.tableSection.columns) || [])
          .findIndex(column => String(column).includes('备注'));
        const row = this.data.tableRows[rowIndex];
        const feeItems = this.data.feeItems.concat([{
          feeType: value,
          amount: amountIndex >= 0 ? String(row[amountIndex] || '0') : '0',
          remark: remarkIndex >= 0 ? String(row[remarkIndex] || '') : '',
          tax: this.data.taxProductSettings[rowIndex] || taxSetting()
        }]);
        const rows = this.data.tableRows.length > 1
          ? this.data.tableRows.filter((_, index) => index !== rowIndex)
          : [new Array(((this.data.tableSection && this.data.tableSection.columns) || []).length).fill('')];
        const resultRows = calcTableTotal(rows,
          (this.data.tableSection && this.data.tableSection.columns) || []);
        const changes = {
          tableRows: resultRows.rows,
          taxProductSettings: this.data.tableRows.length > 1
            ? this.data.taxProductSettings.filter((_, index) => index !== rowIndex) : [taxSetting()],
          feeItems,
          productSuggestions: [],
          ...contractTotalChanges(resultRows.totalAmount, feeItems)
        };
        this.setData({ ...changes, ...taxFormState({ ...this.data, ...changes }) });
      }
    });
  },

  measureTableScrollbar() {
    setTimeout(() => {
      const query = wx.createSelectorQuery().in(this);
      query.select('.table-scroll').boundingClientRect();
      query.select('.table-wrap').boundingClientRect();
      query.select('.table-scrollbar').boundingClientRect();
      query.exec(result => {
        const viewport = result && result[0];
        const content = result && result[1];
        const track = result && result[2];
        if (!viewport || !content || !content.width) return;
        this.tableScrollMetrics = {
          viewportWidth: viewport.width,
          contentWidth: content.width,
          trackWidth: track ? track.width : viewport.width
        };
        this.tableScrollOffset = 0;
        this.tableScrollProgrammatic = false;
        const width = Math.min(100, Math.max(28, viewport.width / content.width * 100));
        this.setData({
          tableScrollbarVisible: content.width > viewport.width + 1,
          tableScrollbarThumbWidth: width,
          tableScrollbarThumbLeft: 0,
          tableScrollLeft: 0
        });
      });
    }, 30);
  },

  onTableScroll(e) {
    const metrics = this.tableScrollMetrics;
    if (!metrics || metrics.contentWidth <= metrics.viewportWidth) return;
    const scrollLeft = Number(e.detail.scrollLeft || 0);
    this.tableScrollOffset = scrollLeft;
    if (this.tableScrollbarDrag || this.tableScrollProgrammatic) return;
    const maxScroll = metrics.contentWidth - metrics.viewportWidth;
    const maxLeft = 100 - this.data.tableScrollbarThumbWidth;
    const left = Math.max(0, Math.min(maxLeft,
      (scrollLeft / maxScroll) * maxLeft));
    if (Math.abs(left - Number(this.data.tableScrollbarThumbLeft || 0)) < 0.2) return;
    this.setData({ tableScrollbarThumbLeft: left });
  },

  onTableScrollbarTouchStart(e) {
    const touch = e.touches && e.touches[0];
    const metrics = this.tableScrollMetrics;
    if (!touch || !metrics || metrics.contentWidth <= metrics.viewportWidth) return;
    this.tableScrollbarDrag = {
      startX: Number(touch.clientX == null ? touch.pageX : touch.clientX),
      startScrollLeft: Number(this.tableScrollOffset || 0)
    };
  },

  onTableScrollbarTouchMove(e) {
    const touch = e.touches && e.touches[0];
    const drag = this.tableScrollbarDrag;
    const metrics = this.tableScrollMetrics;
    if (!touch || !drag || !metrics) return;
    const currentX = Number(touch.clientX == null ? touch.pageX : touch.clientX);
    const maxScroll = metrics.contentWidth - metrics.viewportWidth;
    const thumbRatio = this.data.tableScrollbarThumbWidth / 100;
    const trackTravel = Math.max(1, metrics.trackWidth * (1 - thumbRatio));
    const scrollLeft = Math.max(0, Math.min(maxScroll,
      drag.startScrollLeft + (currentX - drag.startX) / trackTravel * maxScroll));
    const maxLeft = 100 - this.data.tableScrollbarThumbWidth;
    this.tableScrollOffset = scrollLeft;
    this.tableScrollProgrammatic = true;
    this.setData({
      tableScrollLeft: scrollLeft,
      tableScrollbarThumbLeft: maxScroll > 0 ? scrollLeft / maxScroll * maxLeft : 0
    }, () => {
      this.tableScrollProgrammatic = false;
    });
  },

  onTableScrollbarTouchEnd() {
    this.tableScrollbarDrag = null;
    this.tableScrollProgrammatic = false;
  },

  onClauseTitleInput(e) {
    const index = Number(e.currentTarget.dataset.index);
    this.setData({ [`clauses[${index}].title`]: e.detail.value });
  },

  onClauseContentInput(e) {
    const index = Number(e.currentTarget.dataset.index);
    this.setData({ [`clauses[${index}].content`]: e.detail.value });
  },

  addClause() {
    this.setData({ clauses: this.data.clauses.concat([{ title: '', content: '' }]) });
  },

  deleteClause(e) {
    const index = Number(e.currentTarget.dataset.index);
    this.setData({ clauses: this.data.clauses.filter((_, itemIndex) => itemIndex !== index) });
  },

  // ======= 提交 =======
  async onSubmit() {
    const { templates, templateIndex, contractName, fields, tableSection, tableRows, feeItems,
      productTotalAmount, feeTotalAmount, totalAmount, clauses,
      counterpartyName, counterpartyCompanyId, role, clientRequestId, editMode, contractId,
      submitting, taxBasis, taxPriceLabel, taxSummary } = this.data;
    if (submitting) return;
    if (templateIndex < 0) { wx.showToast({ title: '请选择合同模板', icon: 'none' }); return; }
    if (!contractName.trim()) { wx.showToast({ title: '请输入合同名称', icon: 'none' }); return; }
    const pricing = taxBasis ? taxFormState(this.data) : null;
    if (pricing && (pricing.taxErrors.length || !pricing.taxLines.length)) {
      wx.showToast({ title: pricing.taxErrors[0] || '请填写商品或费用明细', icon: 'none' });
      return;
    }

    const total = parseFloat(totalAmount) || 0;
    // 构建完整合同 JSON 存入 terms
    const contractContent = JSON.stringify({
      title: contractName.trim(),
      fields: fields.map(f => ({ ...f })),
      ...(pricing ? { taxPricing: { version: 1, basis: taxBasis, lines: pricing.taxLines } } : {}),
      sections: [
        ...(tableSection ? [{
          title: tableSection.title,
          type: 'table',
          columns: tableSection.columns.map((column, index) => {
            if (!pricing) return column;
            if (index === this.data.priceColumnIndex) return `${taxPriceLabel}(元)`;
            if (index === this.data.amountColumnIndex) return taxBasis === 'NET' ? '不含税金额(元)' : '含税金额(元)';
            return column;
          }),
          rows: tableRows.map(row => tableSection.columns.map((column, index) => {
            const value = row[index];
            return value == null ? '' : String(value);
          })),
          summary: {
            totalAmount: productTotalAmount,
            totalAmountCn: numberToChineseCurrency(parseFloat(productTotalAmount) || 0)
          }
        }] : []),
        ...(feeItems.length > 0 ? [{
          title: '其他费用',
          type: 'fees',
          items: feeItems.map(item => ({
            feeType: String(item.feeType || '其他费用'),
            amount: String(item.amount || '0'),
            remark: String(item.remark || '')
          })),
          summary: { totalAmount: feeTotalAmount }
        }] : []),
        ...clauses.map(c => ({ title: c.title, type: 'clause', content: c.content }))
      ]
    });

    const res = await new Promise(r => {
      wx.showModal({
        title: editMode ? '确认重新发起' : '确认签订',
        content: `即将与 ${counterpartyName} ${editMode ? '重新发起' : '签订'}合同\n${amountLines(taxSummary, totalAmount)}\n模板：${templates[templateIndex].name}\n\n提交后由双方依次完成电子签署，全部签完后生效`,
        success: r
      });
    });
    if (!res.confirm) return;

    const { request } = require('../../utils/request');
    try {
      this.setData({ submitting: true });
      wx.showLoading({ title: editMode ? '提交中...' : '发起中...' });
      const result = await request({
        url: editMode ? `/contracts/${contractId}/resubmit` : '/contracts',
        method: 'POST',
        data: {
          counterpartyName,
          counterpartyCompanyId: String(counterpartyCompanyId),
          direction: role === 'supplier' ? 'SALE' : 'PURCHASE',
          clientRequestId,
          name: contractName.trim(),
          templateName: templates[templateIndex].name,
          amount: total,
          startDate: (fields.find(f => f.key === 'signDate') || {}).value || null,
          endDate: null,
          terms: contractContent
        }
      });
      const resultContractId = String(result.id);
      wx.showToast({
        title: editMode ? '合同已更新，请继续签署' : '合同已发起，请继续签署',
        icon: 'success', duration: 1500
      });
      // 签订成功后跳转到合同预览页查看完整合同
      setTimeout(() => {
        wx.redirectTo({
          url: `/pages/contract-preview/contract-preview?contractId=${resultContractId}&contractName=${encodeURIComponent(contractName.trim())}&counterpartyName=${encodeURIComponent(counterpartyName)}`
        });
      }, 1500);
    } catch (e) {
      wx.showToast({ title: e.message, icon: 'none' });
    } finally {
      wx.hideLoading();
      this.setData({ submitting: false });
    }
  }
});
