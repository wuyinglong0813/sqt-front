const { context, sameContext, retailRequest, today, documentView, documentTerms, retailTerms,
  lineCents, addCents, centsMoney, refundCents } = require('../../utils/retail');
const tax = require('../../utils/taxPricing');
const { RETAIL_QUOTE_OPTIONS, retailTaxSetting, calculateRetailLine, retailTaxDeductions, retailTaxRefundCents } = require('../../utils/retailTaxPricing');
const INVENTORY_LIMIT = 50;
const blankItem = () => ({ key: `item-${Date.now()}-${Math.random().toString(36).slice(2)}`, lineType: 'PRODUCT', productName: '', model: '', specification: '', baseUnit: '', quantity: '', unitPrice: '', remark: '',
  ...retailTaxSetting(), deductibleAmount: '' });
Page({
  data: { id: '', customerId: '', customer: null, documentType: 'SALES_ORDER', isReturn: false, terms: retailTerms(),
    orderDate: '', remark: '', items: [], totalText: '0.00', originalDocumentId: '', originalDocumentNo: '',
    originals: [], originalPage: 1, originalHasMore: false, warehouses: [], warehouseIndex: 0, processStock: false,
    loading: false, saving: false, error: '', requestId: '',
    iosTableInputs: false, inventoryRowKey: '', inventoryKeyword: '', inventoryProducts: [], inventoryLoading: false, inventoryError: '',
    quoteOptions: RETAIL_QUOTE_OPTIONS, taxTypes: tax.TAX_OPTIONS, taxBasis: '', taxBasisIndex: 0,
    taxSummary: null, returnUsesTax: false },
  onLoad(options) {
    this.companyContext = context();
    const typeTerms = documentTerms(options.type);
    const terms = options.direction === 'PURCHASE' ? retailTerms(options.direction) : typeTerms;
    const isReturn = options.type === typeTerms.returnType;
    const device = typeof wx.getDeviceInfo === 'function' ? wx.getDeviceInfo() : {};
    this.setData({ id: options.id || '', customerId: options.customerId || '',
      originalDocumentId: options.originalId || '', orderDate: today(), items: isReturn ? [] : [blankItem()],
      iosTableInputs: device.platform === 'ios',
      requestId: `retail-${Date.now()}-${Math.random().toString(36).slice(2, 12)}` });
    this.setOrderType(terms, isReturn);
    return this.loadData();
  },
  setOrderType(terms, isReturn) {
    this.setData({ terms, isReturn, documentType: isReturn ? terms.returnType : terms.orderType });
    const orderTitle = isReturn && terms.isPurchase ? terms.returnOrder : terms.business + (isReturn ? terms.returnOrder : terms.order);
    wx.setNavigationBarTitle({ title: `开${orderTitle}` });
  },
  onShow() {
    if (sameContext(this.companyContext)) return;
    this.closeInventoryPicker();
    this.setData({ customer: null, items: [], originals: [], error: '企业已切换，请返回首页重新进入' });
  },
  onUnload() { this.inventorySearch = null; },
  async loadData() {
    this.setData({ loading: true, error: '' });
    try {
      const customer = await retailRequest(this.companyContext, { url: `/retail/customers/${this.data.customerId}` });
      this.setData({ customer });
      this.setOrderType(retailTerms(customer.direction), this.data.isReturn);
      if (customer.canManageStock) {
        const warehouses = await retailRequest(this.companyContext, { url: '/warehouses' }).catch(() => []);
        this.setData({ warehouses });
      }
      if (this.data.id) {
        const doc = await retailRequest(this.companyContext, { url: `/retail/documents/${this.data.id}` });
        const terms = documentTerms(doc.documentType);
        this.setOrderType(terms, doc.documentType === terms.returnType);
        if (doc.status !== 'DRAFT') { this.openDetail(doc.id); return; }
        const pricing = tax.readPricing(doc.taxPricing);
        const draftBasis = pricing && !this.data.isReturn ? pricing.basis : '';
        this.setData({ originalDocumentId: doc.originalDocumentId || '', originalDocumentNo: doc.originalDocumentNo || '',
          taxBasis: draftBasis, taxBasisIndex: RETAIL_QUOTE_OPTIONS.findIndex(option => option.value === draftBasis),
          returnUsesTax: this.data.isReturn && !!pricing,
          orderDate: doc.orderDate, remark: doc.remark || '', items: doc.items.map((item, rowIndex) => {
            const line = pricing && pricing.lines.find(value => value.rowIndex === rowIndex);
            return { ...item, ...retailTaxSetting(line?.taxTreatment, line?.taxRate), key: String(item.id),
              quantity: String(item.quantity), unitPrice: String(item.unitPrice) };
          }) });
        if (this.data.isReturn) {
          const original = await retailRequest(this.companyContext, { url: `/retail/documents/${doc.originalDocumentId}` });
          this.setData({ returnUsesTax: !!tax.readPricing(original.taxPricing), items: this.data.items.map(item => {
            const source = original.items.find(row => String(row.id) === String(item.originalItemId)) || {};
            return { ...item, originalGrossAmount: source.amount, returnableQuantity: source.returnableQuantity || '0',
              returnedQuantity: source.returnedQuantity || '0', returnedAmount: source.returnedAmount || '0' };
          }) });
        }
      } else if (this.data.isReturn) {
        if (this.data.originalDocumentId) await this.loadOriginal(this.data.originalDocumentId);
        else await this.loadOriginals(true);
      }
      this.recalculate();
    } catch (e) { this.setData({ error: e.message }); }
    finally { this.setData({ loading: false }); }
  },
  async loadOriginals(reset) {
    const page = reset ? 1 : this.data.originalPage + 1;
    const result = await retailRequest(this.companyContext, { url: `/retail/customers/${this.data.customerId}/documents?documentType=${this.data.terms.orderType}&status=CONFIRMED&page=${page}&size=20` });
    this.setData({ originals: reset ? result.items.map(documentView) : this.data.originals.concat(result.items.map(documentView)),
      originalPage: page, originalHasMore: result.hasMore });
  },
  async moreOriginals() {
    if (this.data.loading) return;
    this.setData({ loading: true });
    try { await this.loadOriginals(false); } catch (e) { this.setData({ error: e.message }); }
    finally { this.setData({ loading: false }); }
  },
  async selectOriginal(e) {
    if (this.data.loading) return;
    this.setData({ loading: true, error: '' });
    try { await this.loadOriginal(e.currentTarget.dataset.id); }
    catch (err) { this.setData({ error: err.message }); }
    finally { this.setData({ loading: false }); }
  },
  async loadOriginal(id) {
    const doc = await retailRequest(this.companyContext, { url: `/retail/documents/${id}` });
    const rows = doc.items.filter(item => Number(item.returnableQuantity) > 0).map(item => ({ ...item,
      key: String(item.id), originalItemId: String(item.id), originalGrossAmount: item.amount,
      quantity: '', unitPrice: String(item.unitPrice) }));
    if (!rows.length) throw new Error(`这张${this.data.terms.order}已全部退货，请选择其他${this.data.terms.order}`);
    this.setData({ originalDocumentId: String(id), originalDocumentNo: doc.documentNo,
      returnUsesTax: !!tax.readPricing(doc.taxPricing), items: rows }); this.recalculate();
  },
  changeOriginal() {
    this.setData({ originalDocumentId: '', originalDocumentNo: '', items: [], totalText: '0.00', returnUsesTax: false });
    this.loadOriginals(true).catch(e => this.setData({ error: e.message }));
  },
  onInput(e) {
    const field = e.currentTarget.dataset.field;
    if (['remark', 'orderDate'].includes(field)) this.setData({ [field]: e.detail.value });
  },
  onItemInput(e) {
    const index = Number(e.currentTarget.dataset.index), field = e.currentTarget.dataset.field;
    const allowed = this.data.isReturn ? ['quantity', 'remark'] : ['productName', 'model', 'specification', 'baseUnit', 'quantity', 'unitPrice', 'remark', 'taxRate', 'deductibleAmount'];
    if (!allowed.includes(field) || !this.data.items[index]) return;
    this.setData({ [`items[${index}].${field}`]: e.detail.value }); this.recalculate();
  },
  revealItemInput(e) {
    const { height } = e.detail;
    if (!this.data.iosTableInputs || !height) return;
    // On iOS, moving the page vertically keeps the table's horizontal offset intact.
    const { index, key } = e.currentTarget.dataset;
    const query = wx.createSelectorQuery().in(this);
    query.select(`#retail-product-row-${index}`).boundingClientRect();
    query.selectViewport().scrollOffset();
    query.exec((result) => {
      const [rect, viewport] = result || [];
      if (!rect || !viewport || this.data.items[index]?.key !== key || this.data.inventoryRowKey) return;
      const covered = rect.bottom - (wx.getWindowInfo().windowHeight - height - 16);
      if (covered > 0) wx.pageScrollTo({ scrollTop: viewport.scrollTop + covered, duration: 0 });
    });
  },
  openInventoryPicker(e) {
    const { key } = e.currentTarget.dataset;
    if (!key || this.data.documentType !== 'SALES_ORDER' || this.data.saving || this.data.loading
        || !this.data.items.some(item => item.key === key && item.lineType !== 'FEE')) return;
    this.setData({ inventoryRowKey: key, inventoryKeyword: '' });
    return this.searchInventory();
  },
  closeInventoryPicker() {
    this.inventorySearch = null;
    this.setData({ inventoryRowKey: '', inventoryKeyword: '', inventoryProducts: [], inventoryLoading: false, inventoryError: '' });
  },
  onInventoryKeyword(e) { this.setData({ inventoryKeyword: e.detail.value }); },
  async searchInventory() {
    if (!this.data.inventoryRowKey) return;
    const search = {};
    this.inventorySearch = search;
    const keyword = this.data.inventoryKeyword.trim();
    this.setData({ inventoryProducts: [], inventoryLoading: true, inventoryError: '' });
    try {
      const products = await retailRequest(this.companyContext, {
        url: `/inventory/products?limit=${INVENTORY_LIMIT}&keyword=${encodeURIComponent(keyword)}`
      });
      if (this.inventorySearch === search) this.setData({ inventoryProducts: products, inventoryLoading: false });
    } catch (error) {
      if (this.inventorySearch === search) this.setData({ inventoryError: error.message, inventoryLoading: false });
    }
  },
  selectInventoryProduct(e) {
    const { inventoryRowKey, inventoryProducts } = this.data;
    if (!inventoryRowKey || !sameContext(this.companyContext)) return;
    const selected = inventoryProducts.find(product => String(product.id) === String(e.currentTarget.dataset.id));
    const index = this.data.items.findIndex(item => item.key === inventoryRowKey);
    if (!selected || index < 0) return;
    this.setData({ [`items[${index}]`]: {
      ...this.data.items[index], productName: selected.productName, model: selected.model || '',
      specification: selected.specification || '', baseUnit: selected.baseUnit || ''
    } });
    this.closeInventoryPicker();
  },
  noop() {},
  changeTaxBasis(e) {
    const index = Number(e.detail.value), choice = RETAIL_QUOTE_OPTIONS[index];
    if (!choice || choice.value === this.data.taxBasis) return;
    const items = this.data.items.map(item => ({
      ...item, deductibleAmount: '',
      unitPrice: this.data.taxBasis && choice.value ? tax.convertQuote(item.unitPrice, item.taxRate, choice.value) : item.unitPrice
    }));
    this.setData({ taxBasis: choice.value, taxBasisIndex: index, items });
    this.recalculate();
  },
  changeTaxType(e) {
    const index = Number(e.currentTarget.dataset.index), item = this.data.items[index];
    const selected = tax.TAX_OPTIONS[Number(e.detail.value)];
    if (!item || !selected) return;
    const items = this.data.items.slice();
    items[index] = { ...item, ...retailTaxSetting(selected.key, item.taxRateRequired ? item.taxRate : ''), deductibleAmount: '' };
    this.setData({ items });
    this.recalculate();
  },
  addItem(e) {
    if (this.data.items.length >= 100) { wx.showToast({ title: '最多 100 条明细', icon: 'none' }); return; }
    const fee = e.currentTarget.dataset.fee === '1';
    this.setData({ items: this.data.items.concat(fee ? { ...blankItem(), lineType: 'FEE', baseUnit: '项', quantity: '1' } : blankItem()) });
  },
  removeItem(e) {
    const index = Number(e.currentTarget.dataset.index);
    if (this.data.items[index]?.key === this.data.inventoryRowKey) this.closeInventoryPicker();
    this.setData({ items: this.data.items.filter((item, i) => i !== index) });
    this.recalculate();
  },
  recalculate() {
    let cents = '0';
    const calculatedLines = [];
    const items = this.data.items.map((item, rowIndex) => {
      if (this.data.taxBasis) {
        const line = calculateRetailLine(item, rowIndex, this.data.taxBasis);
        if (line) calculatedLines.push(line);
        const cost = line ? tax.subtractMoney(line.grossAmount, item.deductibleAmount || '0') : null;
        return { ...item, taxAmount: line?.taxAmount, taxableDeduction: item.lineType === 'PRODUCT' && !!line && Number(line.taxAmount) > 0,
          amountText: line?.grossAmount || '—', costText: cost || '—' };
      }
      const amountCents = this.data.isReturn
        ? (this.data.returnUsesTax ? retailTaxRefundCents(item) : refundCents(item))
        : lineCents(item.quantity, item.unitPrice);
      cents = addCents(cents, amountCents); return { ...item, amountText: centsMoney(amountCents) };
    });
    const summary = this.data.taxBasis ? tax.totals(calculatedLines) : null;
    this.setData({ items, totalText: summary ? summary.grossAmount : centsMoney(cents),
      taxSummary: summary, quoteLabel: this.data.taxBasis ? tax.basisLabel(this.data.taxBasis) : '单价' });
  },
  toggleStock(e) { this.setData({ processStock: !!e.detail.value }); },
  selectWarehouse(e) { this.setData({ warehouseIndex: Number(e.detail.value) }); },
  async save(e) {
    if (this.data.saving || this.data.loading) return;
    const confirm = e.currentTarget.dataset.confirm === '1';
    const items = this.data.isReturn ? this.data.items.filter(item => String(item.quantity).trim() && Number(item.quantity) !== 0) : this.data.items;
    if (!items.length) { wx.showToast({ title: '请填写商品明细和数量', icon: 'none' }); return; }
    for (const item of items) {
      if (!/^\d+(\.\d{1,4})?$/.test(String(item.quantity)) || Number(item.quantity) <= 0
          || !/^\d+(\.\d{1,6})?$/.test(String(item.unitPrice))
          || !item.productName.trim() || !item.baseUnit.trim()) {
        wx.showToast({ title: '请填写商品名称、单位、数量和单价', icon: 'none' }); return;
      }
      if (this.data.isReturn && Number(item.quantity) > Number(item.returnableQuantity)) {
        wx.showToast({ title: '退货数量超过可退数量', icon: 'none' }); return;
      }
    }
    if (this.data.isReturn && !this.data.remark.trim()) { wx.showToast({ title: '请填写退货原因', icon: 'none' }); return; }
    const warehouse = this.data.processStock ? this.data.warehouses[this.data.warehouseIndex] : null;
    if (confirm && this.data.processStock && !warehouse) { wx.showToast({ title: '请选择仓库', icon: 'none' }); return; }
    const body = { requestId: this.data.requestId, documentType: this.data.documentType, originalDocumentId: this.data.originalDocumentId || null,
      orderDate: this.data.orderDate, remark: this.data.remark,
      items: items.map(item => ({ originalItemId: item.originalItemId || null, lineType: item.lineType,
        productName: item.productName, model: String(item.model || '').trim(), specification: item.specification, baseUnit: item.baseUnit,
        quantity: item.quantity, unitPrice: item.unitPrice, remark: item.remark || '' })) };
    const confirmBody = { warehouseId: warehouse ? warehouse.id : null };
    if (this.data.taxBasis) {
      const lines = items.map((item, rowIndex) => calculateRetailLine(item, rowIndex, this.data.taxBasis));
      if (lines.some(line => !line)) { wx.showToast({ title: '请检查明细的税务处理和税率', icon: 'none' }); return; }
      body.taxPricing = { version: 1, basis: this.data.taxBasis, lines };
      if (confirm && warehouse) {
        try { confirmBody.taxDeductions = retailTaxDeductions(lines, items.map(item => item.deductibleAmount)); }
        catch (error) { wx.showToast({ title: error.message, icon: 'none' }); return; }
      }
    }
    this.setData({ saving: true, error: '' });
    try {
      let doc;
      if (this.data.id) {
        const current = await retailRequest(this.companyContext, { url: `/retail/documents/${this.data.id}` });
        if (current.status === 'CONFIRMED') { this.openDetail(current.id); return; }
        doc = await retailRequest(this.companyContext, { url: `/retail/documents/${this.data.id}/draft`, method: 'POST', data: body });
      } else doc = await retailRequest(this.companyContext, { url: `/retail/customers/${this.data.customerId}/documents`, method: 'POST', data: body });
      this.setData({ id: String(doc.id) });
      if (confirm) await retailRequest(this.companyContext, { url: `/retail/documents/${doc.id}/confirm`, method: 'POST', data: confirmBody });
      this.openDetail(doc.id);
    } catch (err) { this.setData({ error: err.message + (this.data.id ? '；草稿已保留，可继续修改或重试' : '') }); }
    finally { this.setData({ saving: false }); }
  },
  openDetail(id) { wx.redirectTo({ url: `/pages/retail-order-detail/retail-order-detail?id=${id}${this.data.terms.directionParam}` }); }
});
