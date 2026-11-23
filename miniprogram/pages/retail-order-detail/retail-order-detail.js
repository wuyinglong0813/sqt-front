const { context, sameContext, retailRequest, money, documentView, documentTerms, retailTerms } = require('../../utils/retail');
const { downloadApiFile } = require('../../utils/fileTransfer');
const tax = require('../../utils/taxPricing');
const { retailTaxDeductions } = require('../../utils/retailTaxPricing');
Page({
  data: { id: '', detail: null, terms: retailTerms(), loading: false, working: false, error: '', warehouses: [], downloading: false,
    deductionItems: [] },
  onLoad(options) {
    this.companyContext = context();
    const terms = retailTerms(options.direction);
    this.setData({ id: options.id || '', terms });
    wx.setNavigationBarTitle({ title: `${terms.business}${terms.order}` });
  },
  onShow() { this.loadData(); },
  onPullDownRefresh() { this.loadData().finally(() => wx.stopPullDownRefresh()); },
  async loadData() {
    if (!sameContext(this.companyContext)) { this.setData({ detail: null, error: '企业已切换，请返回首页重新进入' }); return; }
    this.setData({ loading: true, error: '' });
    try {
      const doc = await retailRequest(this.companyContext, { url: `/retail/documents/${this.data.id}` });
      const terms = documentTerms(doc.documentType);
      const pricing = tax.readPricing(doc.taxPricing);
      const purchaseCosts = Array.isArray(doc.purchaseTaxCosts) ? doc.purchaseTaxCosts : [];
      const deductionItems = pricing && doc.canProcessStock && doc.documentType === 'PURCHASE_ORDER'
        ? pricing.lines.filter(line => line.lineType === 'PRODUCT' && Number(line.taxAmount) > 0).map(line => ({
          ...line, enteredAmount: '', name: doc.items[line.rowIndex]?.productName || `商品 ${line.rowIndex + 1}`,
          costText: line.grossAmount
        })) : [];
      const detail = { ...documentView(doc),
        taxSummary: tax.pricingSummary(pricing),
        items: doc.items.map((item, rowIndex) => {
          const purchaseCost = purchaseCosts.find(cost => cost.rowIndex === rowIndex);
          return { ...item, amountText: money(item.amount), purchaseCost,
            hasRoundingAdjustment: !pricing && Number(item.roundingAdjustment || 0) !== 0 };
        }) };
      this.setData({ detail, terms, deductionItems });
      wx.setNavigationBarTitle({ title: detail.isReturn && terms.isPurchase
        ? terms.returnOrder : terms.business + (detail.isReturn ? terms.returnOrder : terms.order) });
      if (detail.canProcessStock) this.setData({ warehouses: await retailRequest(this.companyContext, { url: '/warehouses' }).catch(() => []) });
    } catch (e) { this.setData({ error: e.message }); }
    finally { this.setData({ loading: false }); }
  },
  edit() {
    const { detail, terms } = this.data;
    wx.navigateTo({ url: `/pages/retail-order-form/retail-order-form?id=${detail.id}&customerId=${detail.customerId}&type=${detail.documentType}${terms.directionParam}` });
  },
  async confirm() { await this.mutate('confirm', {}); },
  onDeductibleInput(e) {
    const index = Number(e.currentTarget.dataset.index), item = this.data.deductionItems[index];
    if (!item) return;
    const enteredAmount = e.detail.value;
    const cost = tax.subtractMoney(item.grossAmount, enteredAmount || '0');
    this.setData({ [`deductionItems[${index}].enteredAmount`]: enteredAmount,
      [`deductionItems[${index}].costText`]: cost || '—' });
  },
  processStock() {
    if (this.data.working) return;
    if (!this.data.warehouses.length) { wx.showToast({ title: '请先在库存管理创建仓库', icon: 'none' }); return; }
    const body = {};
    if (this.data.deductionItems.length) {
      const enteredAmounts = {};
      for (const item of this.data.deductionItems) enteredAmounts[item.rowIndex] = item.enteredAmount;
      try { body.taxDeductions = retailTaxDeductions(this.data.deductionItems, enteredAmounts); }
      catch (error) { wx.showToast({ title: error.message, icon: 'none' }); return; }
    }
    wx.showActionSheet({ itemList: this.data.warehouses.map(w => w.name), success: result => {
      this.mutate('stock', { ...body, warehouseId: this.data.warehouses[result.tapIndex].id });
    } });
  },
  deleteDraft() {
    wx.showModal({ title: '删除草稿', content: `确认删除这张未生效的${this.data.terms.business}单据？`, success: async result => {
      if (!result.confirm || this.data.working) return;
      this.setData({ working: true });
      try { await retailRequest(this.companyContext, { url: `/retail/documents/${this.data.id}/delete`, method: 'POST' }); wx.navigateBack(); }
      catch (e) { this.setData({ error: e.message }); }
      finally { this.setData({ working: false }); }
    } });
  },
  async mutate(action, body) {
    if (this.data.working) return;
    this.setData({ working: true, error: '' });
    try { await retailRequest(this.companyContext, { url: `/retail/documents/${this.data.id}/${action}`, method: 'POST', data: body }); await this.loadData(); }
    catch (e) { this.setData({ error: e.message }); }
    finally { this.setData({ working: false }); }
  },
  createReturn() {
    const { detail, terms } = this.data;
    wx.navigateTo({ url: `/pages/retail-order-form/retail-order-form?customerId=${detail.customerId}&type=${terms.returnType}&originalId=${detail.id}${terms.directionParam}` });
  },
  openCustomer() { wx.navigateTo({ url: `/pages/retail-customer-detail/retail-customer-detail?id=${this.data.detail.customerId}${this.data.terms.directionParam}` }); },
  async viewPdf(e) {
    if (this.data.downloading || !sameContext(this.companyContext)) return;
    this.setData({ downloading: true });
    try {
      const filePath = `${wx.env.USER_DATA_PATH}/retail-${this.data.id}-${this.data.detail.status}.pdf`;
      const result = await downloadApiFile(`/retail/documents/${this.data.id}/pdf-data`, filePath);
      if (!sameContext(this.companyContext)) throw new Error('企业已切换，请返回首页');
      if (e.currentTarget.dataset.share === '1' && wx.shareFileMessage) wx.shareFileMessage({ filePath, fileName: result.fileName });
      else wx.openDocument({ filePath, fileType: 'pdf', showMenu: true, fail: () => wx.showToast({ title: 'PDF 打开失败，请重试', icon: 'none' }) });
    } catch (err) { wx.showToast({ title: err.message, icon: 'none' }); }
    finally { this.setData({ downloading: false }); }
  }
});
