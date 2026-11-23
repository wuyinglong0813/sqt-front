const {
  downloadApiFile,
  downloadChunkedApiFile,
  localFileReady,
  uploadMultipartApiFile
} = require('../../utils/fileTransfer');
const { normalizeContractTable, reorderClauses, stripClauseNumber } = require('../../utils/chineseCurrency');
const { formatDateTime } = require('../../utils/datetime');
const { money } = require('../../utils/retail');
const { runPrivacyAction } = require('../../utils/privacy');
const { serviceRecovery, serviceRecoveryUrl } = require('../../utils/signingContinuation');
const { createPdfPreview } = require('../../utils/pdfPreview');
const { readPricing, pricingSummary, sumMoney, inheritedPricing, inheritedReferences, taxLineLabel } = require('../../utils/taxPricing');

function isPdfAttachment(item) {
  const type = String(item.contentType || '').split(';')[0].trim().toLowerCase();
  return type === 'application/pdf' || ((!type || type === 'application/octet-stream')
    && /\.pdf$/i.test(String(item.originalName || '')));
}

function isProductNameColumn(column) {
  const text = String(column || '');
  return !/型号|规格/.test(text) && /品名|名称|产品|商品/.test(text);
}

function today() {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
}

const FULFILLMENT_SECTIONS = [
  { key: 'SALES_ORDER', label: '销售单', mark: '销', tone: 'sales', list: 'salesDocuments', error: 'sales', permission: 'canViewContractContent' },
  { key: 'RETURN_ORDER', label: '退货单', mark: '退', tone: 'return', list: 'returnDocuments', error: 'returns', permission: 'canViewContractContent' },
  { key: 'PAYMENT_VOUCHER', label: '转款凭证', mark: '款', tone: 'payment', list: 'paymentAttachments', error: 'payments', permission: 'canViewPayments' },
  { key: 'INVOICE', label: '发票', mark: '票', tone: 'invoice', list: 'invoiceList', error: 'invoices', permission: 'canViewInvoices' },
  { key: 'LOGISTICS', label: '物流单', mark: '物', tone: 'logistics', list: 'logisticsList', error: 'logistics', permission: 'canViewContractContent' },
  { key: 'OTHER', label: '其它资料', mark: '资', tone: 'other', list: 'otherAttachments', error: 'others', permission: 'canViewOtherAttachments' }
];

Page({
  data: {
    contractId: '',
    contractName: '',
    counterpartyName: '',
    // 合同详情
    contract: null,
    canViewContractContent: false,
    canViewPayments: false,
    canViewInvoices: false,
    canViewOtherAttachments: false,
    canUploadAttachments: false,
    fulfillmentErrors: {},
    fulfillmentFilter: 'ALL',
    fulfillmentSearch: '',
    fulfillmentStatusIndex: 0,
    fulfillmentStatusChoices: [
      { key: 'ALL', label: '全部状态' }, { key: 'PENDING', label: '待确认' },
      { key: 'DRAFT', label: '草稿' }, { key: 'EFFECTIVE', label: '已通过' },
      { key: 'REJECTED', label: '已驳回' }, { key: 'VOIDED', label: '已作废' }
    ],
    fulfillmentVisibleLimit: 20,
    fulfillmentMatchCount: 0,
    fulfillmentHasMore: false,
    fulfillmentHasFilters: false,
    fulfillmentShowStatus: false,
    fulfillmentCategoryLabel: '',
    fulfillmentCreateLabel: '',
    fulfillmentTabs: [],
    fulfillmentTabAnchor: '',
    visibleFulfillmentGroups: [],
    canAddFulfillment: false,
    showFulfillmentMenu: false,
    fulfillmentMenuTitle: '',
    fulfillmentMenuSubtitle: '',
    fulfillmentMenuActions: [],
    showFulfillmentDetail: false,
    fulfillmentDetail: null,
    fulfillmentDetailImage: '',
    fulfillmentDetailImageLoading: false,
    fulfillmentDetailImageError: '',
    fulfillmentDetailPdfPages: [],
    fulfillmentDetailPdfLoading: false,
    fulfillmentDetailPdfError: '',
    fulfillmentDetailPdfVersionChanged: false,
    fulfillmentDetailPdfFileLoading: false,
    // Tab
    tabs: [
      { key: 'detail', label: '合同' },
      { key: 'fulfillment', label: '履约资料' }
    ],
    activeTab: 'detail',
    // 列表
    logisticsList: [],
    logisticsLoading: false,
    logisticsUploading: false,
    salesDocuments: [],
    returnDocuments: [],
    paymentAttachments: [],
    otherAttachments: [],
    attachmentLoading: false,
    attachmentUploading: false,
    showPaymentConfirmationSignature: false,
    paymentConfirmationAttachment: null,
    paymentConfirmationSignerName: '',
    showPaymentAmountEditor: false,
    paymentAmount: '',
    paymentDate: today(),
    paymentAmountError: '',
    pendingPaymentAttachment: null,
    showInvoiceEditor: false,
    invoiceDate: today(),
    invoiceAmount: '',
    invoiceError: '',
    pendingInvoiceAttachment: null,
    fulfillmentLoading: false,
    fulfillmentCount: 0,
    invoiceList: [],
    loading: false,
    pdfLoading: false,
    pdfTitle: '购销合同',
    pdfSupplier: '',
    pdfBuyer: '',
    pdfSupplierSignText: '待签署',
    pdfBuyerSignText: '待签署',
    pdfDate: '',
    // 结构化合同
    hasStructured: false,
    sData: null,
    contractTableTitle: '商品明细',
    contractTableColumns: [],
    contractTableRows: [],
    contractFees: [],
    contractFeeTotal: '0',
    contractTaxSummary: null,
    contractClauses: [],
    contractTotalAmount: '',
    contractTotalAmountCn: '',
    canCancelContract: false,
    canEditContract: false,
    canDeleteContract: false,
    canRequestEnd: false,
    canRequestVoid: false,
    contractReadOnly: false,
    signingTimedOut: false,
    activeContractAction: null,
    contractActionLoading: false,
    signing: null,
    signedContractArchived: false,
    signedPreviewLoading: false,
    signedPreviewReady: false,
    signedPreviewFilePath: '',
    signedPreviewError: '',
    signedPreviewPages: [],
    signedPreviewPageCount: 0,
    signedPreviewLoadedCount: 0,
    signedPreviewLegacy: false,
    signedPreviewArchiveKey: '',
    signedPreviewVersionChanged: false,
    canSignContract: false,
    serviceRecoveryAvailable: false,
    signButtonText: '签署合同',
    canCreateSalesOrder: false,
    canCreateReturnOrder: false,
    createAsDraft: false,
    salesOrderCreateText: '创建销售单',
    salesOrderEmptyHint: '等待合同供方创建销售单',
    personalMemo: '',
    memoDraft: '',
    memoPreview: '尚未记录，点击添加',
    memoUpdatedAt: '',
    memoSaving: false,
    memoLoading: false,
    memoLoadError: '',
    memoDraftDirty: false,
    showMemoEditor: false,
    showContractMore: false,
    showProjectLedgerPrompt: false,
    projectLedgerHasProjects: false,
    projectLedgerProjectCount: 0,
    projectLedgerContractId: '',
    projectLedgerContractName: '',
    projectLedgerPromptStorageKey: '',
    projectLedgerPromptLoading: false,
    // 详情面板
    showDetail: false,
    detailTitle: '',
    detailFields: [],
    // 销售单创建编辑器
    showDocumentEditor: false,
    documentEditorType: '',
    documentEditorLabel: '',
    documentTemplates: [],
    documentTemplateIndex: -1,
    documentTitle: '',
    documentCompanyName: '',
    documentCounterpartyName: '',
    documentContractNo: '',
    documentDate: '',
    documentColumns: [],
    documentRows: [],
    documentRowTypes: [],
    documentHasFees: false,
    documentBlankRows: 1,
    documentTotalAmount: '0',
    documentTaxBasis: '',
    documentTaxLines: [],
    documentTaxSummary: null,
    documentTaxEditableColumns: [],
    documentSourceSales: [],
    documentSourceSaleIndex: -1,
    documentSourceTaxLines: null,
    documentSourceSaleLoading: false,
    documentEditorReady: false,
    documentEditorSubmitting: false
  },

  onLoad(options) {
    this._pdfPageUnloaded = false;
    const contractId = options.contractId || '';
    const contractName = decodeURIComponent(options.contractName || '');
    const counterpartyName = decodeURIComponent(options.counterpartyName || '');
    this.setData({ contractId, contractName, counterpartyName });
    wx.setNavigationBarTitle({ title: '合同详情' });
    this.loadContractDetail().then(() => this.syncContractSigningInBackground());
  },

  onShow() {
    if (!this.hasLoadedContract) return;
    this.loadContractDetail().then(() => this.syncContractSigningInBackground());
  },

  onUnload() {
    this._pdfPageUnloaded = true;
    if (this._fulfillmentPdfPreview) this._fulfillmentPdfPreview.dispose();
    if (this._businessDocumentDownloading || this.data.pdfLoading) wx.hideLoading();
    this._signedPreviewGeneration = (this._signedPreviewGeneration || 0) + 1;
  },

  onPullDownRefresh() {
    const tasks = [this.loadContractDetail().then(() => this.syncContractSigningInBackground())];
    if (this.data.activeTab === 'fulfillment') {
      tasks.push(
        this.loadBusinessDocuments('SALES_ORDER'),
        this.loadBusinessDocuments('RETURN_ORDER'),
        this.loadFulfillmentData()
      );
    }
    Promise.all(tasks).finally(() => wx.stopPullDownRefresh());
  },

  onReachBottom() {
    if (this.data.activeTab === 'fulfillment') this.showMoreFulfillment();
  },

  switchTab(e) {
    const tab = e.currentTarget.dataset.tab;
    if (tab === this.data.activeTab) return;
    this.setData({ activeTab: tab });
    if (tab === 'fulfillment') {
      this.updateFulfillmentCount();
      this.loadBusinessDocuments('SALES_ORDER');
      this.loadBusinessDocuments('RETURN_ORDER');
      this.loadFulfillmentData();
    }
  },

  /* 加载合同详情 */
  hasAnyPermission(...required) {
    const app = getApp();
    const member = app.globalData.memberInfo || {};
    let permissions = member.permissions || [];
    if (!Array.isArray(permissions)) {
      try { permissions = JSON.parse(permissions); } catch (error) { permissions = []; }
    }
    return permissions.includes('all') || required.some(value => permissions.includes(value));
  },

  async loadContractDetail() {
    const { request } = require('../../utils/request');
    try {
      const canViewContractContent = this.hasAnyPermission('contract_view', 'contract_sign');
      const canViewPayments = this.hasAnyPermission('contract_view', 'contract_sign', 'reconciliation', 'contract_attachment_upload');
      const canViewInvoices = canViewPayments || this.hasAnyPermission('invoice_view');
      const canManageContract = this.hasAnyPermission('contract_sign');
      const canCreateDocument = this.hasAnyPermission('contract_sign', 'order_create');
      if (!canViewContractContent) this._contractMemoLoad = null;
      this.setData({
        canViewContractContent, canViewPayments, canViewInvoices,
        ...(!canViewContractContent ? { showContractMore: false, showMemoEditor: false,
          personalMemo: '', memoDraft: '', memoLoading: false, memoLoadError: '' } : {}),
        canViewOtherAttachments: canViewPayments,
        canUploadAttachments: this.hasAnyPermission('contract_attachment_upload', 'contract_sign', 'order_create', 'reconciliation'),
        tabs: canViewContractContent
          ? [{ key: 'detail', label: '合同' }, { key: 'fulfillment', label: '履约资料' }]
          : [{ key: 'fulfillment', label: '履约资料' }],
        activeTab: canViewContractContent ? this.data.activeTab : 'fulfillment'
      });
      this.updateFulfillmentCount();
      const [contract, activeContractAction, signing] = await Promise.all([
        request({ url: `/contracts/${this.data.contractId}` }),
        request({
          url: `/bilateral-actions/active?bizType=CONTRACT&bizId=${this.data.contractId}`
        }).catch(() => ({})),
        canViewContractContent ? request({
          url: `/contracts/${this.data.contractId}/signing`
        }).catch(() => null) : Promise.resolve(null)
      ]);
      const statusMap = {
        PENDING: '待签署',
        ACTIVE: '履行中',
        REJECTED: '已拒绝',
        CANCELLED: '已撤回',
        COMPLETED: '已结束',
        VOIDED: '已作废'
      };
      // 尝试解析结构化合同数据
      let sData = null;
      try {
        sData = JSON.parse(contract.terms || '');
        if (!sData || (!sData.fields && !sData.sections)) sData = null;
      } catch (e) { /* 非 JSON，使用旧版显示 */ }

      const structuredFields = (sData && sData.fields) || [];
      const structuredSections = (sData && Array.isArray(sData.sections)) ? sData.sections : [];
      const contractTable = structuredSections.find(item => item && item.type === 'table') || {};
      const normalizedContractTable = Array.isArray(contractTable.columns) && contractTable.columns.length > 0
        ? normalizeContractTable(contractTable.columns, contractTable.rows)
        : { columns: [], rows: [] };
      const contractTableRows = normalizedContractTable.rows
        .filter(row => Array.isArray(row) && row.some(value => String(value == null ? '' : value).trim()));
      const clauseSections = structuredSections.filter(item => item && item.type === 'clause');
      if (!clauseSections.length && !sData && contract.terms && !/^[\s]*[\[{]/.test(contract.terms)) {
        clauseSections.push({ title: '合同条款', content: contract.terms });
      }
      const contractClauses = reorderClauses(clauseSections)
        .map(item => ({
          ...item,
          label: `${item._label}${item.title || '合同条款'}`,
          content: String(item.content || '').trim() || '（未约定）'
        }));
      const feeSection = structuredSections.find(item => item && item.type === 'fees') || {};
      const contractPricing = readPricing(sData && sData.taxPricing);
      const contractFees = (Array.isArray(feeSection.items) ? feeSection.items : []).map((item, rowIndex) => {
        const priced = contractPricing && contractPricing.lines.find(line => line.lineType === 'FEE' && line.rowIndex === rowIndex);
        return {
          feeType: String(item.feeType || item.name || '其他费用'),
          amount: String(priced ? priced.grossAmount : item.amount || '0'),
          remark: String(item.remark || '')
        };
      });
      const contractFeeTotal = contractPricing ? sumMoney(contractFees.map(item => item.amount))
        : Math.round(contractFees.reduce((sum, item) => sum + (parseFloat(item.amount) || 0), 0) * 100) / 100;
      const fieldValue = key => {
        const field = structuredFields.find(item => item.key === key);
        return (field && field.value) || '';
      };
      const isPurchase = (contract.viewerDirection || contract.direction) === 'PURCHASE';
      const currentCompany = this.currentCompanyName();
      const viewerCounterpartyName = contract.viewerCounterpartyName || contract.counterpartyName;
      const pdfTitle = contract.name || (sData && sData.title) || this.data.contractName || '购销合同';
      const pdfSupplier = contract.supplierCompanyName || fieldValue('supplier')
        || (isPurchase ? viewerCounterpartyName : currentCompany);
      const pdfBuyer = contract.buyerCompanyName || fieldValue('buyer')
        || (isPurchase ? currentCompany : viewerCounterpartyName);
      const pdfDate = fieldValue('signDate')
        || contract.startDate
        || String(contract.createdAt || '').slice(0, 10);
      const viewerDirection = contract.viewerDirection || contract.direction;
      const isSupplier = viewerDirection === 'SALE';
      const actionPending = contract.status === 'ACTIVE' && !!(activeContractAction && activeContractAction.id);
      const signingStatus = String((signing && signing.status) || contract.signingStatus || '');
      const signingTimedOut = contract.status === 'CANCELLED'
        && String(contract.signingStatus || '').toUpperCase() === 'SIGNING_TIMEOUT';
      const pendingSigningText = contract.status === 'PENDING' ? {
        task_terminated: '签署已终止', expired: '签署已过期', task_expired: '签署已过期',
        task_finished: '签署结果确认中', sign_completed: '签署结果确认中'
      }[signingStatus.toLowerCase()] : '';
      const contractReadOnly = actionPending || ['COMPLETED', 'VOIDED'].includes(contract.status);
      const canCreateSalesOrder = canCreateDocument && isSupplier
        && !contractReadOnly && (contract.status === 'PENDING' || contract.status === 'ACTIVE');
      const canCreateReturnOrder = canCreateDocument && !contractReadOnly
        && (contract.status === 'PENDING' || contract.status === 'ACTIVE');
      const outgoing = contract.perspective === 'OUTGOING';
      const initiatorIsSupplier = String(contract.direction || '').toUpperCase() === 'SALE';
      const partySigned = value => {
        const state = String(value || '').toLowerCase();
        if (['signed', 'sign_completed', 'completed'].includes(state)) return true;
        return state === 'wait_sign' ? false : null;
      };
      const initiatorSigned = partySigned(signing && signing.initiatorSignStatus);
      const counterpartySigned = partySigned(signing && signing.counterpartySignStatus);
      const partyProgress = contract.partySigningProgress;
      const supplierSigned = partyProgress ? partyProgress.supplierSigned
        : initiatorIsSupplier ? initiatorSigned : counterpartySigned;
      const buyerSigned = partyProgress ? partyProgress.buyerSigned
        : initiatorIsSupplier ? counterpartySigned : initiatorSigned;
      const waitingToStart = ['waiting_auth', 'creating', 'create_failed']
        .includes(signingStatus.toLowerCase());
      const partySignText = signed => {
        if (signed === true) return '已签署';
        return signed === false || waitingToStart ? '待签署' : '签署状态待同步';
      };
      const createAsDraft = true;
      const recovery = serviceRecovery(getApp());

      this.setData({
        contract: {
          ...contract,
          statusText: actionPending
            ? (activeContractAction.bizType === 'CONTRACT'
              ? (activeContractAction.actionType === 'END' ? '结束待确认' : '作废待确认')
              : `${activeContractAction.targetText || '履约资料'}作废待确认`)
            : (signingTimedOut ? '超过默认签署时间已撤回'
              : ['COMPLETED', 'VOIDED'].includes(contract.status) ? statusMap[contract.status]
              : (pendingSigningText || (contract.status === 'PENDING' && signing && signing.statusText)
                || contract.statusText || statusMap[contract.status] || contract.status)),
          amount: contract.amount || 0,
          contractAmountText: money(contract.amount),
          salesAmountText: money(contract.salesAmount),
          returnAmountText: money(contract.returnAmount),
          netSalesAmountText: money((Number(contract.salesAmount || 0) - Number(contract.returnAmount || 0)).toFixed(2))
        },
        contractName: contract.name || this.data.contractName,
        counterpartyName: viewerCounterpartyName || this.data.counterpartyName,
        hasStructured: !!sData,
        sData,
        contractTableTitle: stripClauseNumber(contractTable.title || '商品明细'),
        contractTableColumns: normalizedContractTable.columns,
        contractTableRows,
        contractFees,
        contractFeeTotal: String(contractFeeTotal),
        contractTaxSummary: pricingSummary(contractPricing),
        contractClauses,
        contractTotalAmount: contractTable.summary && contractTable.summary.totalAmount
          ? String(contractTable.summary.totalAmount) : String(contract.amount || ''),
        contractTotalAmountCn: contractTable.summary && contractTable.summary.totalAmountCn
          ? String(contractTable.summary.totalAmountCn) : '',
        canCancelContract: canManageContract && !contractReadOnly && outgoing && contract.status === 'PENDING',
        signingTimedOut,
        canEditContract: canManageContract && !contractReadOnly && outgoing && ['PENDING', 'REJECTED', 'CANCELLED'].includes(contract.status),
        canDeleteContract: canManageContract && (contract.status === 'VOIDED'
          || (!contractReadOnly && outgoing && ['REJECTED', 'CANCELLED'].includes(contract.status))),
        canRequestEnd: canManageContract && !contractReadOnly && contract.status === 'ACTIVE',
        canRequestVoid: canManageContract && !contractReadOnly && contract.status === 'ACTIVE',
        contractReadOnly,
        activeContractAction: actionPending ? activeContractAction : null,
        signing: pendingSigningText ? { ...(signing || {}), status: signingStatus, statusText: pendingSigningText } : signing,
        serviceRecoveryAvailable: !!(canManageContract && recovery && recovery.target.contractId === this.data.contractId
          && recovery.target.scene === 'contract' && contract.status === 'PENDING' && !pendingSigningText),
        signedContractArchived: !!(signing && signing.signedFileArchived),
        canSignContract: canManageContract && contract.status === 'PENDING'
          && !!(signing && signing.canSign) && !pendingSigningText,
        signButtonText: recovery && recovery.target.scene === 'contract'
          && recovery.target.contractId === this.data.contractId ? '继续签署' : '签署合同',
        canCreateSalesOrder,
        canCreateReturnOrder,
        createAsDraft,
        salesOrderCreateText: '创建草稿',
        salesOrderEmptyHint: canCreateSalesOrder
          ? (contract.status === 'PENDING'
            ? '合同待签署，可先按合同产品准备销售单草稿'
            : '先创建销售单草稿，确认内容后再提交给需方')
          : '等待合同供方创建销售单',
        pdfTitle,
        pdfSupplier: pdfSupplier || '—',
        pdfBuyer: pdfBuyer || '—',
        pdfSupplierSignText: partySignText(supplierSigned),
        pdfBuyerSignText: partySignText(buyerSigned),
        pdfDate: pdfDate || '—'
      }, () => {
        this.updateFulfillmentCount();
        if (this.data.signedContractArchived) {
          this.loadSignedContractPreview();
        } else if (this.data.signedPreviewPages.length || this.data.signedPreviewFilePath
          || this.data.signedPreviewError || this.data.signedPreviewLoading) {
          this._signedPreviewGeneration = (this._signedPreviewGeneration || 0) + 1;
          this.setData({
            signedPreviewLoading: false,
            signedPreviewReady: false,
            signedPreviewFilePath: '',
            signedPreviewError: '',
            signedPreviewPages: [],
            signedPreviewPageCount: 0,
            signedPreviewLoadedCount: 0,
            signedPreviewLegacy: false,
            signedPreviewArchiveKey: '',
            signedPreviewVersionChanged: false
          });
        }
        if (canViewContractContent) this.loadContractMemo();
        if (this.data.activeTab === 'fulfillment') {
          this.loadBusinessDocuments('SALES_ORDER');
          this.loadBusinessDocuments('RETURN_ORDER');
          this.loadFulfillmentData();
        }
        this.promptProjectLedgerIfNeeded(contract);
      });
      this.hasLoadedContract = true;
      wx.setNavigationBarTitle({ title: '合同详情' });
    } catch (e) {
      wx.showToast({ title: '加载合同失败', icon: 'none' });
    }
  },

  async syncContractSigningInBackground() {
    if (this.signingSyncInFlight || !this.data.contractId || !this.data.canViewContractContent
        || !this.data.contract || !['PENDING', 'ACTIVE'].includes(this.data.contract.status)) return;
    this.signingSyncInFlight = true;
    const { request } = require('../../utils/request');
    try {
      await request({
        url: `/contracts/${this.data.contractId}/signing/sync`,
        method: 'POST'
      });
      await this.loadContractDetail();
    } catch (error) {
      // 页面先使用本地签署状态，远程同步失败不阻塞合同详情展示。
    } finally {
      this.signingSyncInFlight = false;
    }
  },

  editContract() {
    if (!this.data.canEditContract || this.data.contractActionLoading) return;
    wx.navigateTo({
      url: `/pages/sign-contract/sign-contract?mode=edit&contractId=${this.data.contractId}`
    });
  },

  signContract() {
    if (!this.data.canSignContract || this.data.contractActionLoading) return;
    if (this.data.serviceRecoveryAvailable) {
      this.renewServiceLink();
      return;
    }
    wx.navigateTo({
      url: `/pages/fadada-auth/fadada-auth?scene=contract&contractId=${this.data.contractId}`
    });
  },
  renewServiceLink() {
    const recovery = serviceRecovery(getApp());
    if (!this.data.serviceRecoveryAvailable || !recovery || recovery.target.contractId !== this.data.contractId) return;
    wx.navigateTo({ url: serviceRecoveryUrl(getApp()) });
  },

  cancelContract() {
    if (!this.data.canCancelContract || this.data.contractActionLoading) return;
    wx.showModal({
      title: '撤回合同',
      content: '撤回后对方将不能继续签署，你可以修改合同后重新发起。',
      confirmText: '确认撤回',
      success: result => {
        if (result.confirm) this.submitContractAction('cancel');
      }
    });
  },

  deleteContract() {
    if (!this.data.canDeleteContract || this.data.contractActionLoading) return;
    wx.showModal({
      title: '从我方列表删除',
      content: '仅从我方合同列表移除，不影响对方记录和已归档文件，删除后无法在列表中恢复。',
      confirmText: '确认删除',
      confirmColor: '#d94848',
      success: result => {
        if (result.confirm) this.submitContractAction('delete');
      }
    });
  },

  requestContractEnd() {
    if (!this.data.canRequestEnd || this.data.contractActionLoading) return;
    wx.showModal({
      title: '申请结束合同',
      content: '适用于双方业务已经完成的合同。结束会保留现有单据、库存和对账结果；对方同意后，合同及履约资料永久只读。请先完成草稿、待确认及待入库事项。',
      confirmText: '我已了解',
      confirmColor: '#2989e5',
      success: riskResult => {
        if (!riskResult.confirm) return;
        wx.showModal({
          title: '填写结束原因',
          editable: true,
          placeholderText: '请输入合同结束原因',
          confirmText: '下一步',
          success: reasonResult => {
            const reason = String(reasonResult.content || '').trim();
            if (!reasonResult.confirm) return;
            if (!reason) {
              wx.showToast({ title: '请输入结束原因', icon: 'none' });
              return;
            }
            wx.showModal({
              title: '最终确认',
              editable: true,
              placeholderText: '请输入“确认结束”',
              confirmText: '提交申请',
              confirmColor: '#d94848',
              success: confirmResult => {
                if (!confirmResult.confirm) return;
                if (String(confirmResult.content || '').trim() !== '确认结束') {
                  wx.showToast({ title: '请输入“确认结束”', icon: 'none' });
                  return;
                }
                this.submitBilateralAction('CONTRACT', this.data.contractId, 'END', reason, true);
              }
            });
          }
        });
      }
    });
  },

  requestContractVoid() {
    if (!this.data.canRequestVoid || this.data.contractActionLoading) return;
    wx.showModal({
      title: '申请作废合同',
      content: '适用于不再履行的合同。请先撤回、删除或作废关联单据、发票和凭证；对方同意后，合同永久只读。已签署文件及历史记录仍会保留。',
      editable: true,
      placeholderText: '请输入作废原因',
      confirmText: '提交申请',
      confirmColor: '#d94848',
      success: result => {
        if (!result.confirm) return;
        const reason = String(result.content || '').trim();
        if (!reason) {
          wx.showToast({ title: '请输入作废原因', icon: 'none' });
          return;
        }
        this.submitBilateralAction('CONTRACT', this.data.contractId, 'VOID', reason, false);
      }
    });
  },

  async submitBilateralAction(bizType, bizId, actionType, reason, riskConfirmed) {
    if (this.data.contractActionLoading) return;
    const { request } = require('../../utils/request');
    try {
      this.setData({ contractActionLoading: true });
      await request({
        url: '/bilateral-actions',
        method: 'POST',
        data: { bizType, bizId, actionType, reason, riskConfirmed }
      });
      wx.showToast({ title: '申请已提交，等待对方确认', icon: 'success' });
      await this.loadContractDetail();
    } catch (error) {
      wx.showToast({ title: error.message || '申请提交失败', icon: 'none' });
    } finally {
      this.setData({ contractActionLoading: false });
    }
  },

  reviewContractAction(e) {
    const decision = e.currentTarget.dataset.decision;
    const action = this.data.activeContractAction;
    if (!action || !action.id || !action.canReview
        || (action.bizType === 'CONTRACT' && !['END', 'VOID'].includes(action.actionType))) return;
    if (decision === 'REJECT') {
      wx.showModal({
        title: `拒绝${action.actionText || '合同操作'}申请`,
        editable: true,
        placeholderText: '请输入拒绝原因',
        confirmText: '确认拒绝',
        success: result => {
          if (result.confirm && String(result.content || '').trim()) {
            this.submitContractActionDecision(action.id, 'REJECT', String(result.content).trim());
          }
        }
      });
      return;
    }
    wx.showModal({
      title: `同意${action.actionText || '合同操作'}`,
      content: action.actionType === 'END'
        ? '确认后合同永久只读，不能恢复或继续履约。'
        : '确认后将在商签通内作废合同，合同及履约资料永久只读，不能恢复履约。',
      confirmText: '确认同意',
      confirmColor: '#d94848',
      success: result => {
        if (result.confirm) this.submitContractActionDecision(action.id, 'APPROVE', '');
      }
    });
  },

  async submitContractActionDecision(actionId, decision, reason) {
    const { request } = require('../../utils/request');
    const action = this.data.activeContractAction;
    try {
      this.setData({ contractActionLoading: true });
      await request({
        url: `/bilateral-actions/${actionId}/decision`,
        method: 'POST',
        data: { decision, reason }
      });
      await this.loadContractDetail();
      wx.showToast({ title: decision === 'APPROVE'
        ? (action && action.actionType === 'VOID' ? '已作废' : '已确认') : '已拒绝', icon: 'success' });
    } catch (error) {
      wx.showToast({ title: error.message || '处理失败', icon: 'none' });
    } finally {
      this.setData({ contractActionLoading: false });
    }
  },

  async cancelContractBilateralAction() {
    const action = this.data.activeContractAction;
    if (!action || !action.id || action.status !== 'PENDING' || !action.canCancel || this.data.contractActionLoading) return;
    const { request } = require('../../utils/request');
    try {
      this.setData({ contractActionLoading: true });
      await request({ url: `/bilateral-actions/${action.id}/cancel`, method: 'POST', data: {} });
      wx.showToast({ title: '申请已撤回', icon: 'success' });
      await this.loadContractDetail();
    } catch (error) {
      wx.showToast({ title: error.message || '撤回失败', icon: 'none' });
    } finally {
      this.setData({ contractActionLoading: false });
    }
  },

  async submitContractAction(action) {
    const { request } = require('../../utils/request');
    try {
      this.setData({ contractActionLoading: true });
      await request({
        url: `/contracts/${this.data.contractId}/${action}`,
        method: 'POST',
        data: {}
      });
      if (action === 'delete') {
        wx.showToast({ title: '已从我方列表删除', icon: 'success' });
        setTimeout(() => wx.navigateBack({ delta: 1 }), 500);
        return;
      }
      wx.showToast({ title: '合同已撤回', icon: 'success' });
      await this.loadContractDetail();
    } catch (error) {
      wx.showToast({ title: error.message || '操作失败', icon: 'none' });
    } finally {
      this.setData({ contractActionLoading: false });
    }
  },

  currentCompanyName() {
    const app = getApp();
    const companies = app.globalData.companies || [];
    const currentCompanyId = String(
      app.globalData.currentCompanyId
      || (app.globalData.userInfo && app.globalData.userInfo.currentCompanyId)
      || ''
    );
    const company = companies.find(item => String(item.companyId) === currentCompanyId);
    return (company && company.companyName) || '本方企业';
  },

  canManageProjectLedger() {
    const member = getApp().globalData.memberInfo || {};
    let permissions = member.permissions || [];
    if (!Array.isArray(permissions)) {
      try { permissions = JSON.parse(permissions); } catch (e) {
        permissions = String(permissions).split(',').map(item => item.trim());
      }
    }
    return ['LEGAL', 'ADMIN'].includes(member.roleCode)
      || permissions.includes('all')
      || permissions.includes('member_manage')
      || permissions.includes('auth_manage');
  },

  projectPromptStorageKey(contractId) {
    const companyId = getApp().getCurrentCompanyId() || 'unknown';
    return `tradepass_project_prompt_${companyId}_${contractId}`;
  },

  async promptProjectLedgerIfNeeded(contract) {
    if (!contract || contract.status !== 'ACTIVE' || !this.canManageProjectLedger()) return;
    if (this.projectLedgerPromptChecked) return;
    const storageKey = this.projectPromptStorageKey(contract.id || this.data.contractId);
    if (wx.getStorageSync(storageKey)) return;
    this.projectLedgerPromptChecked = true;
    const { request } = require('../../utils/request');
    try {
      const assignment = await request({
        url: `/project-ledgers/contracts/${contract.id || this.data.contractId}/assignment`
      });
      if (assignment && (assignment.assigned || assignment.dismissed)) {
        wx.setStorageSync(storageKey, true);
        return;
      }
      const projects = await request({ url: '/project-ledgers' });
      const hasProjects = Array.isArray(projects) && projects.length > 0;
      this.setData({
        showProjectLedgerPrompt: true,
        projectLedgerHasProjects: hasProjects,
        projectLedgerProjectCount: hasProjects ? projects.length : 0,
        projectLedgerContractId: String(contract.id || this.data.contractId),
        projectLedgerContractName: contract.name || this.data.contractName || '当前合同',
        projectLedgerPromptStorageKey: storageKey,
        projectLedgerPromptLoading: false
      });
    } catch (error) {
      // 项目账套是签约后的可选归集动作，失败不影响合同详情和电子签署结果。
      this.projectLedgerPromptChecked = false;
    }
  },

  async dismissProjectLedgerPrompt(contractId, storageKey) {
    const { request } = require('../../utils/request');
    this.setData({ projectLedgerPromptLoading: true });
    try {
      await request({
        url: `/project-ledgers/contracts/${contractId}/dismiss`,
        method: 'POST',
        data: {}
      });
      wx.setStorageSync(storageKey, true);
      this.setData({ showProjectLedgerPrompt: false, projectLedgerPromptLoading: false });
      wx.showToast({ title: '本合同不再提醒', icon: 'none' });
    } catch (error) {
      wx.showToast({ title: error.message || '设置失败，请重试', icon: 'none' });
      this.projectLedgerPromptChecked = false;
      this.setData({ projectLedgerPromptLoading: false });
    }
  },

  closeProjectLedgerPrompt() {
    if (this.data.projectLedgerPromptLoading) return;
    this.setData({ showProjectLedgerPrompt: false });
  },

  chooseProjectLedgerAction(e) {
    if (this.data.projectLedgerPromptLoading) return;
    const action = e.currentTarget.dataset.action;
    const contractId = this.data.projectLedgerContractId;
    if (action === 'dismiss') {
      this.dismissProjectLedgerPrompt(contractId, this.data.projectLedgerPromptStorageKey);
      return;
    }
    if (action !== 'assign' && action !== 'create') return;
    this.setData({ showProjectLedgerPrompt: false });
    wx.navigateTo({
      url: `/pages/project-ledger/project-ledger?action=${action}`
        + `&contractId=${encodeURIComponent(contractId)}`
        + `&contractName=${encodeURIComponent(this.data.projectLedgerContractName || '')}`
    });
  },

  async loadSignedContractPreview(force) {
    if (!this.data.signedContractArchived || this.data.signedPreviewLoading) return;
    const { request } = require('../../utils/request');
    const generation = (this._signedPreviewGeneration || 0) + 1;
    this._signedPreviewGeneration = generation;
    this.setData({
      signedPreviewLoading: true,
      signedPreviewError: ''
    });
    try {
      let manifest;
      try {
        manifest = await request({
          url: `/contracts/${this.data.contractId}/signed-preview-manifest`, timeout: 60000
        });
      } catch (error) {
        // A rolling deployment may still serve the old signature-page endpoint.
        // Permission and network failures must never silently become a partial preview.
        if (Number(error.statusCode) !== 404 && Number(error.code) !== 404) throw error;
        await this.loadLegacySignedContractPreview(force, generation);
        return;
      }
      if (!this.isSignedPreviewCurrent(generation)) return;
      const pageCount = Number(manifest && manifest.pageCount);
      if (!Number.isSafeInteger(pageCount) || pageCount <= 0) {
        throw new Error('归档合同页数异常，请重新加载或查看 PDF');
      }
      if (!manifest.archiveKey) throw new Error('归档合同版本异常，请重新加载或查看 PDF');
      const archiveKey = encodeURIComponent(String(manifest.archiveKey))
        .replace(/\./g, '%2E');
      if (!force && this.data.signedPreviewReady && !this.data.signedPreviewLegacy
        && archiveKey === this.data.signedPreviewArchiveKey
        && pageCount === this.data.signedPreviewPageCount) return;
      const pages = Array.from({ length: pageCount }, (_, index) => ({
        pageNumber: index + 1, filePath: '', loading: true, error: ''
      }));
      this.setData({ signedPreviewPages: pages, signedPreviewPageCount: pageCount,
        signedPreviewLoadedCount: 0, signedPreviewArchiveKey: archiveKey,
        signedPreviewReady: false, signedPreviewFilePath: '', signedPreviewLegacy: false,
        signedPreviewVersionChanged: false });
      this.cleanObsoleteSignedPreviewFiles(pageCount);
      // Start with the first page and reveal every page in reading order. Keeping
      // the downloads sequential also avoids flooding the mini-program file API.
      for (let pageNumber = 1; pageNumber <= pageCount; pageNumber += 1) {
        if (!this.isSignedPreviewCurrent(generation)) return;
        await this.loadSignedContractPreviewPage(pageNumber, force, generation);
        if (this.data.signedPreviewVersionChanged) break;
      }
    } catch (error) {
      if (!this.isSignedPreviewCurrent(generation)) return;
      this.setData({ signedPreviewPages: [], signedPreviewPageCount: 0,
        signedPreviewLoadedCount: 0, signedPreviewReady: false, signedPreviewFilePath: '',
        signedPreviewLegacy: false, signedPreviewError: error.message || '归档合同加载失败' });
    } finally {
      if (this.isSignedPreviewCurrent(generation)) this.setData({ signedPreviewLoading: false });
    }
  },

  isSignedPreviewCurrent(generation) {
    return this.data.signedContractArchived && generation === this._signedPreviewGeneration;
  },

  updateSignedPreviewPage(pageNumber, patch) {
    const pages = this.data.signedPreviewPages.map(page => page.pageNumber === pageNumber
      ? { ...page, ...patch } : page);
    const loadedCount = pages.filter(page => !!page.filePath && !page.error).length;
    this.setData({
      signedPreviewPages: pages,
      signedPreviewLoadedCount: loadedCount,
      signedPreviewReady: pages.length > 0 && loadedCount === pages.length
    });
  },

  signedPreviewPageFilePath(pageNumber) {
    return `${wx.env.USER_DATA_PATH}/contract-${this.data.contractId}-signed-${this.data.signedPreviewArchiveKey}-page-${pageNumber}.png`;
  },

  cleanObsoleteSignedPreviewFiles(pageCount) {
    const prefix = `contract-${this.data.contractId}-signed-`;
    const retained = new Set(Array.from({ length: pageCount }, (_, index) =>
      this.signedPreviewPageFilePath(index + 1)));
    try {
      const fileSystem = wx.getFileSystemManager();
      fileSystem.readdirSync(wx.env.USER_DATA_PATH).forEach(name => {
        const filePath = `${wx.env.USER_DATA_PATH}/${name}`;
        if (name.startsWith(prefix) && name.endsWith('.png') && !retained.has(filePath)) {
          try { fileSystem.unlinkSync(filePath); } catch (error) {}
        }
      });
    } catch (error) {
      // Cache cleanup must not prevent reading the archived contract.
    }
  },

  async loadSignedContractPreviewPage(pageNumber, force, generation) {
    const filePath = this.signedPreviewPageFilePath(pageNumber);
    if (!force && localFileReady(filePath)) {
      this.updateSignedPreviewPage(pageNumber, { filePath, loading: false, error: '' });
      return;
    }
    this.updateSignedPreviewPage(pageNumber, { filePath: '', loading: true, error: '' });
    try {
      wx.getFileSystemManager().unlinkSync(filePath);
    } catch (error) {
      // The page may not have been downloaded yet.
    }
    try {
      const result = await downloadChunkedApiFile(
        `/contracts/${this.data.contractId}/signed-preview-chunk-data?page=${pageNumber}`
          + `&archiveKey=${this.data.signedPreviewArchiveKey}`, filePath
      );
      if (!this.isSignedPreviewCurrent(generation)) return;
      this.updateSignedPreviewPage(pageNumber, { filePath: result.filePath, loading: false, error: '' });
    } catch (error) {
      if (!this.isSignedPreviewCurrent(generation)) return;
      if (Number(error.code) === 409 || Number(error.statusCode) === 409) {
        this.setData({ signedPreviewVersionChanged: true, signedPreviewReady: false,
          signedPreviewLoadedCount: 0, signedPreviewPages: this.data.signedPreviewPages.map(page => ({
            ...page, filePath: '', loading: false, error: '归档版本已更新，请重新加载全部页面'
          })) });
        return;
      }
      this.updateSignedPreviewPage(pageNumber, { filePath: '', loading: false,
        error: error.message || `第 ${pageNumber} 页加载失败` });
    }
  },

  async loadLegacySignedContractPreview(force, generation) {
    if (!this.isSignedPreviewCurrent(generation)) return;
    this.setData({ signedPreviewReady: false, signedPreviewFilePath: '', signedPreviewLegacy: false,
      signedPreviewPages: [], signedPreviewPageCount: 0, signedPreviewLoadedCount: 0 });
    const filePath = `${wx.env.USER_DATA_PATH}/contract-${this.data.contractId}-signed-preview.png`;
    let result = { filePath };
    if (force || !localFileReady(filePath)) {
      result = await downloadChunkedApiFile(
        `/contracts/${this.data.contractId}/signed-preview-chunk-data`, filePath
      );
    }
    if (this.isSignedPreviewCurrent(generation)) {
      this.setData({
        signedPreviewReady: true,
        signedPreviewFilePath: result.filePath,
        signedPreviewError: '',
        signedPreviewLegacy: true,
        signedPreviewPages: [],
        signedPreviewPageCount: 0,
        signedPreviewLoadedCount: 0
      });
    }
  },

  async retrySignedContractPreview(event) {
    if (this.data.signedPreviewLoading) return;
    const pageNumber = Number(event && event.currentTarget && event.currentTarget.dataset.page);
    if (!pageNumber || this.data.signedPreviewVersionChanged
      || !this.data.signedPreviewPages.some(page => page.pageNumber === pageNumber)) {
      return this.loadSignedContractPreview(true);
    }
    const generation = this._signedPreviewGeneration;
    this.setData({ signedPreviewLoading: true });
    try {
      await this.loadSignedContractPreviewPage(pageNumber, true, generation);
    } finally {
      if (this.isSignedPreviewCurrent(generation)) this.setData({ signedPreviewLoading: false });
    }
  },

  onSignedPreviewError(event) {
    const pageNumber = Number(event && event.currentTarget && event.currentTarget.dataset.page);
    if (pageNumber) {
      this.updateSignedPreviewPage(pageNumber, { filePath: '', loading: false,
        error: `第 ${pageNumber} 页显示失败，请重新加载或查看 PDF` });
      return;
    }
    this.setData({
      signedPreviewReady: false,
      signedPreviewFilePath: '',
      signedPreviewError: '真实签章页显示失败，请重新加载或查看归档 PDF'
    });
  },

  openContractPdf() {
    if (!this.data.contract || this.data.pdfLoading) return;
    this.downloadContractPdfFile(false);
  },

  downloadContractPdf() {
    if (!this.data.contract || this.data.pdfLoading) return;
    this.downloadContractPdfFile(true);
  },

  async downloadContractPdfFile(showDownloadedToast) {
    if (this._pdfPageUnloaded || this.data.pdfLoading || this._businessDocumentDownloading) return;
    const safeName = String(this.data.pdfTitle || '购销合同')
      .replace(/[\\/:*?"<>|\r\n]/g, '_')
      .trim() || '购销合同';
    const filePath = `${wx.env.USER_DATA_PATH}/${safeName}.pdf`;
    try {
      wx.getFileSystemManager().unlinkSync(filePath);
    } catch (e) {
      // 首次下载时文件不存在。
    }

    this.setData({ pdfLoading: true });
    wx.showLoading({ title: '生成PDF中...' });
    try {
      const result = await downloadApiFile(
        `/contracts/${this.data.contractId}/pdf-data`, filePath,
        { shouldContinue: () => !this._pdfPageUnloaded }
      );
      if (this._pdfPageUnloaded) return;
      if (showDownloadedToast) wx.showToast({ title: 'PDF已下载', icon: 'success' });
      this.openPdfDocument(result.filePath);
    } catch (error) {
      if (this._pdfPageUnloaded) return;
      wx.showToast({ title: `PDF下载失败：${error.message || '网络异常'}`, icon: 'none' });
    } finally {
      if (!this._pdfPageUnloaded) {
        wx.hideLoading();
        this.setData({ pdfLoading: false });
      }
    }
  },

  openPdfDocument(filePath) {
    wx.openDocument({
      filePath,
      fileType: 'pdf',
      showMenu: true,
      fail: () => {
        wx.showToast({ title: 'PDF打开失败，请重新下载', icon: 'none' });
      }
    });
  },

  async loadLogisticsDocuments() {
    if (this.data.logisticsLoading) return;
    const { request } = require('../../utils/request');
    this.setData({ logisticsLoading: true });
    try {
      const list = await request({
        url: `/contracts/${this.data.contractId}/logistics-documents`
      });
      const logisticsList = (list || []).map(item => ({
        ...item,
        dateText: formatDateTime(item.createdAt),
        fileSizeText: this.formatFileSize(item.fileSize)
      }));
      this.setData({ logisticsList }, () => this.updateFulfillmentCount());
    } catch (error) {
      wx.showToast({ title: error.message || '物流单加载失败', icon: 'none' });
    } finally {
      this.setData({ logisticsLoading: false });
    }
  },

  chooseLogisticsImage() {
    if (this.data.logisticsUploading) return;
    return runPrivacyAction(() => wx.chooseMedia({
      count: 1,
      mediaType: ['image'],
      sourceType: ['album', 'camera'],
      sizeType: ['compressed'],
      success: result => {
        const file = result.tempFiles && result.tempFiles[0];
        if (!file || !file.tempFilePath) return;
        if (file.size && file.size > 10 * 1024 * 1024) {
          wx.showToast({ title: '物流单图片不能超过10MB', icon: 'none' });
          return;
        }
        this.uploadLogisticsImage(file.tempFilePath);
      }
    }));
  },

  async uploadLogisticsImage(filePath) {
    const originalName = this.buildLogisticsFileName(filePath);

    this.setData({ logisticsUploading: true });
    wx.showLoading({ title: '上传图片中...' });
    try {
      await uploadMultipartApiFile(
        `/contracts/${this.data.contractId}/logistics-documents`,
        filePath,
        { originalName }
      );
      wx.showToast({ title: '物流单已上传', icon: 'success' });
      await this.loadFulfillmentData(true);
    } catch (error) {
      wx.showToast({ title: error.message || '物流单上传失败', icon: 'none' });
    } finally {
      wx.hideLoading();
      this.setData({ logisticsUploading: false });
    }
  },

  buildLogisticsFileName(filePath) {
    const matched = String(filePath || '').match(/\.([a-zA-Z0-9]+)$/);
    const candidate = matched ? matched[1].toLowerCase() : 'jpg';
    const extension = ['jpg', 'jpeg', 'png', 'gif', 'webp'].includes(candidate)
      ? candidate
      : 'jpg';
    const now = new Date();
    const pad = value => String(value).padStart(2, '0');
    const timestamp = [
      now.getFullYear(),
      pad(now.getMonth() + 1),
      pad(now.getDate()),
      '-',
      pad(now.getHours()),
      pad(now.getMinutes()),
      pad(now.getSeconds())
    ].join('');
    return `物流单-${timestamp}.${extension}`;
  },

  async previewLogisticsImage(e) {
    const document = e.currentTarget.dataset.document;
    if (!document || !document.id) return;
    const extensionMap = {
      'image/png': 'png',
      'image/gif': 'gif',
      'image/webp': 'webp'
    };
    const extension = extensionMap[document.contentType] || 'jpg';
    const filePath = `${wx.env.USER_DATA_PATH}/logistics-${document.id}.${extension}`;
    const fileSize = Number(document.fileSize || 0);
    const cached = localFileReady(filePath, fileSize);
    if (!cached) {
      try {
        wx.getFileSystemManager().unlinkSync(filePath);
      } catch (error) {
        // 首次查看时文件不存在。
      }
      wx.showLoading({ title: '加载图片中...' });
    }
    try {
      const result = cached
        ? { filePath }
        : await downloadChunkedApiFile(
          `/logistics-documents/${document.id}/image-chunk-data`,
          filePath,
          fileSize > 0 ? fileSize : undefined
        );
      wx.previewImage({
        current: result.filePath,
        urls: [result.filePath],
        fail: () => wx.showToast({ title: '图片打开失败', icon: 'none' })
      });
    } catch (error) {
      wx.showToast({ title: error.message || '图片加载失败', icon: 'none' });
    } finally {
      if (!cached) wx.hideLoading();
    }
  },

  deleteLogisticsDocument(e) {
    const document = e.currentTarget.dataset.document;
    if (!document || !document.id || !document.canDelete) return;
    wx.showModal({
      title: '删除物流单',
      content: `确定删除“${document.originalName}”吗？删除后双方列表中都不再显示。`,
      confirmText: '确认删除',
      confirmColor: '#d94848',
      success: result => {
        if (result.confirm) this.submitDeleteLogistics(document.id);
      }
    });
  },

  async submitDeleteLogistics(id) {
    const { request } = require('../../utils/request');
    try {
      await request({ url: `/logistics-documents/${id}/delete`, method: 'POST', data: {} });
      wx.showToast({ title: '物流单已删除', icon: 'success' });
      await this.loadFulfillmentData(true);
    } catch (error) {
      wx.showToast({ title: error.message || '删除失败', icon: 'none' });
    }
  },

  formatFileSize(size) {
    const bytes = Number(size || 0);
    if (bytes < 1024) return `${bytes}B`;
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)}KB`;
    return `${(bytes / 1024 / 1024).toFixed(1)}MB`;
  },

  async loadFulfillmentData(force = false) {
    if (!this.data.contractId || this._pdfPageUnloaded) return;
    const contractId = this.data.contractId;
    const permissions = [this.data.canViewContractContent, this.data.canViewPayments,
      this.data.canViewInvoices, this.data.canViewOtherAttachments];
    const key = JSON.stringify([contractId, permissions]);
    if (!force && this._fulfillmentLoad && this._fulfillmentLoad.key === key) return this._fulfillmentLoad.promise;
    const pending = { key };
    this._fulfillmentLoad = pending;
    const current = () => !this._pdfPageUnloaded && this.data.contractId === contractId
      && this._fulfillmentLoad === pending;
    const { request } = require('../../utils/request');
    this.setData({ fulfillmentLoading: true });
    pending.promise = (async () => {
      try {
        const fulfillmentErrors = { logistics: '', payments: '', invoices: '', others: '' };
        const loadSection = async (section, allowed, path, label) => {
          if (!allowed) return [];
          try { return await request({ url: `/contracts/${contractId}/${path}` }); }
          catch (error) {
            const message = error.message || '';
            fulfillmentErrors[section] = /^request:fail/.test(message)
              ? `${label}加载失败，请下拉刷新重试` : message || `${label}加载失败，请下拉刷新重试`;
            return null;
          }
        };
        const [logistics, payments, invoices, others] = await Promise.all([
          loadSection('logistics', permissions[0], 'logistics-documents', '物流单'),
          loadSection('payments', permissions[1], 'attachments?category=PAYMENT_VOUCHER', '转款凭证'),
          loadSection('invoices', permissions[2], 'attachments?category=INVOICE', '发票'),
          loadSection('others', permissions[3], 'attachments?category=OTHER', '其它资料')
        ]);
        if (!current()) return;
        const logisticsList = logistics === null ? this.data.logisticsList : (logistics || []).map(item => ({
          ...item,
          dateText: formatDateTime(item.createdAt),
          fileSizeText: this.formatFileSize(item.fileSize)
        }));
        const mapAttachment = item => ({
          ...item,
          fileSizeText: this.formatFileSize(item.fileSize),
          dateText: formatDateTime(item.createdAt),
          isImage: String(item.contentType || '').indexOf('image/') === 0,
          voucherAmountText: item.voucherAmount === null || item.voucherAmount === undefined
            ? '金额未填写'
            : `转款金额 ¥${Number(item.voucherAmount).toFixed(2)}`,
          invoiceAmountText: item.invoiceAmount === null || item.invoiceAmount === undefined
            ? '金额未填写'
            : `发票金额 ¥${Number(item.invoiceAmount).toFixed(2)}`
        });
        this.setData({
          fulfillmentErrors: { ...this.data.fulfillmentErrors, ...fulfillmentErrors },
          logisticsList,
          paymentAttachments: payments === null ? this.data.paymentAttachments : (payments || []).map(mapAttachment),
          invoiceList: invoices === null ? this.data.invoiceList : (invoices || []).map(mapAttachment),
          otherAttachments: others === null ? this.data.otherAttachments : (others || []).map(mapAttachment)
        }, () => this.updateFulfillmentCount());
      } catch (error) {
        if (current()) this.setData({
          fulfillmentErrors: { ...this.data.fulfillmentErrors, others: '履约资料加载失败，请下拉刷新重试' }
        }, () => this.updateFulfillmentCount());
      } finally {
        if (current()) this.setData({ fulfillmentLoading: false });
        if (this._fulfillmentLoad === pending) this._fulfillmentLoad = null;
      }
    })();
    return pending.promise;
  },

  updateFulfillmentCount() {
    const sections = FULFILLMENT_SECTIONS.filter(section => this.data[section.permission]);
    const createActions = this.fulfillmentCreateActions();
    const count = sections.reduce((sum, section) => sum + this.data[section.list].length, 0);
    const filter = this.data.fulfillmentFilter === 'ALL' || sections.some(section => section.key === this.data.fulfillmentFilter)
      ? this.data.fulfillmentFilter : 'ALL';
    const query = filter === 'ALL' ? '' : String(this.data.fulfillmentSearch || '').trim().toLowerCase();
    const statusIndex = filter === this.data.fulfillmentFilter ? this.data.fulfillmentStatusIndex : 0;
    const status = this.data.fulfillmentStatusChoices[statusIndex] || this.data.fulfillmentStatusChoices[0];
    const limit = Math.max(20, Number(this.data.fulfillmentVisibleLimit) || 20);
    let matchCount = 0;
    const groups = sections.filter(section => filter === 'ALL' || section.key === filter).map(section => {
      // The API already orders by created_at DESC, id DESC. Filter the complete
      // authorized list before slicing so search also finds later batches.
      const records = this.data[section.list].filter(item => filter === 'ALL' || (
        (!query || [item.documentNo, item.invoiceNo, item.originalName, item.uploaderCompanyName,
          item.dateText, item.invoiceDate, item.voucherDate].some(value => String(value || '').toLowerCase().includes(query)))
        && this.matchesFulfillmentStatus(item, status.key)
      ));
      if (filter !== 'ALL') matchCount = records.length;
      return {
        ...section, count: this.data[section.list].length,
        createLabel: (createActions.find(action => action.key === section.key) || {}).label || '',
        errorText: this.data.fulfillmentErrors[section.error] || '',
        items: records.slice(0, filter === 'ALL' ? 3 : limit).map(item => {
          const amount = section.key === 'INVOICE' ? item.invoiceAmount
            : section.key === 'PAYMENT_VOUCHER' ? item.voucherAmount : item.totalAmount;
          const date = item.invoiceDate || item.voucherDate || item.dateText || '';
          return { id: String(item.id), title: item.documentNo || item.invoiceNo || item.originalName || section.label,
            status: item.status || '', statusText: item.statusText || '', rejectedReason: item.rejectedReason || '',
            amountText: amount === null || amount === undefined || amount === '' ? '' : `¥${money(amount)}`,
            dateText: String(date).slice(0, 10), companyName: item.uploaderCompanyName || '' };
        })
      };
    }).filter(group => filter !== 'ALL' || group.items.length > 0 || group.errorText || group.createLabel);
    const context = this._fulfillmentMenuContext;
    if (context && (context.contractId !== this.data.contractId
        || (context.kind && !this.fulfillmentRecord(context.kind, context.id)))) {
      this.closeFulfillmentMenu();
    }
    this.syncFulfillmentDetail();
    this.setData({
      fulfillmentCount: count, fulfillmentFilter: filter, visibleFulfillmentGroups: groups,
      fulfillmentTabAnchor: filter !== this.data.fulfillmentFilter ? `fulfillment-filter-${filter}` : this.data.fulfillmentTabAnchor,
      fulfillmentSearch: filter === 'ALL' ? '' : this.data.fulfillmentSearch,
      fulfillmentStatusIndex: filter === 'ALL' ? 0 : statusIndex,
      fulfillmentMatchCount: matchCount, fulfillmentHasMore: filter !== 'ALL' && matchCount > limit,
      fulfillmentHasFilters: filter !== 'ALL' && (!!query || status.key !== 'ALL'),
      fulfillmentShowStatus: !['ALL', 'LOGISTICS', 'OTHER'].includes(filter),
      fulfillmentCategoryLabel: (sections.find(section => section.key === filter) || {}).label || '',
      fulfillmentCreateLabel: (createActions.find(action => action.key === filter) || {}).label || '',
      fulfillmentTabs: [{ key: 'ALL', label: '全部', count }, ...sections.map(section => ({
        key: section.key, label: section.label, count: this.data[section.list].length
      }))], canAddFulfillment: createActions.length > 0
    });
  },

  filterFulfillment(e) {
    this.setData({ fulfillmentFilter: e.currentTarget.dataset.key, fulfillmentSearch: '',
      fulfillmentStatusIndex: 0, fulfillmentVisibleLimit: 20,
      fulfillmentTabAnchor: `fulfillment-filter-${e.currentTarget.dataset.key}` });
    this.updateFulfillmentCount();
    if (wx.pageScrollTo) wx.pageScrollTo({ selector: '#fulfillment-panel', duration: 200 });
  },

  matchesFulfillmentStatus(item, status) {
    if (status === 'ALL') return true;
    if (status === 'PENDING') return ['ISSUED', 'PENDING_CONFIRMATION'].includes(item.status) || !!item.pendingActionId;
    if (status === 'EFFECTIVE') return ['APPROVED', 'ACKNOWLEDGED', 'INBOUNDED'].includes(item.status);
    return item.status === status;
  },

  onFulfillmentSearch(e) {
    this.setData({ fulfillmentSearch: e.detail.value, fulfillmentVisibleLimit: 20 });
    this.updateFulfillmentCount();
  },

  clearFulfillmentSearch() {
    this.setData({ fulfillmentSearch: '', fulfillmentVisibleLimit: 20 });
    this.updateFulfillmentCount();
  },

  onFulfillmentStatusChange(e) {
    const index = Number(e.detail.value);
    if (!Number.isInteger(index) || !this.data.fulfillmentStatusChoices[index]) return;
    this.setData({ fulfillmentStatusIndex: index, fulfillmentVisibleLimit: 20 });
    this.updateFulfillmentCount();
  },

  showMoreFulfillment() {
    if (this.data.fulfillmentFilter === 'ALL' || !this.data.fulfillmentHasMore) return;
    this.setData({ fulfillmentVisibleLimit: this.data.fulfillmentVisibleLimit + 20 });
    this.updateFulfillmentCount();
  },

  fulfillmentRecord(kind, id) {
    const section = FULFILLMENT_SECTIONS.find(section => section.key === kind && this.data[section.permission]);
    return section && this.data[section.list].find(item => String(item.id) === String(id));
  },

  openFulfillmentRecord(e) {
    const { kind, id } = e.currentTarget.dataset;
    const item = this.fulfillmentRecord(kind, id);
    if (!item) return;
    const event = { currentTarget: { dataset: { document: item, attachment: item } } };
    if (kind === 'SALES_ORDER' || kind === 'RETURN_ORDER') return this.openSalesOrderDetail(event);
    this.closeFulfillmentMenu();
    if (this._fulfillmentPdfPreview) this._fulfillmentPdfPreview.dispose();
    this._fulfillmentPdfPreview = null;
    this._fulfillmentDetailContext = { contractId: this.data.contractId, kind, id: String(id) };
    this.setData({ showFulfillmentDetail: true, fulfillmentDetailImage: '',
      fulfillmentDetailImageError: '', fulfillmentDetailImageLoading: false,
      fulfillmentDetailPdfPages: [], fulfillmentDetailPdfLoading: false, fulfillmentDetailPdfError: '',
      fulfillmentDetailPdfVersionChanged: false, fulfillmentDetailPdfFileLoading: false });
    this.syncFulfillmentDetail();
    if (this.data.fulfillmentDetail && this.data.fulfillmentDetail.isImage) this.loadFulfillmentDetailImage();
    if (this.data.fulfillmentDetail && this.data.fulfillmentDetail.isPdf) this.loadFulfillmentDetailPdf();
  },

  syncFulfillmentDetail() {
    const context = this._fulfillmentDetailContext;
    if (!context) return;
    const item = context.contractId === this.data.contractId && this.fulfillmentRecord(context.kind, context.id);
    if (!item || this._pdfPageUnloaded) return this.closeFulfillmentDetail();
    const section = FULFILLMENT_SECTIONS.find(section => section.key === context.kind);
    const amount = context.kind === 'INVOICE' ? item.invoiceAmount : item.voucherAmount;
    this.setData({ fulfillmentDetail: {
      id: context.id, kind: context.kind, label: section.label,
      title: item.originalName || item.invoiceNo || section.label,
      status: item.status || '', statusText: item.pendingActionId && item.pendingActionType === 'VOID' ? '作废待确认' : item.statusText || '',
      amountText: amount === null || amount === undefined || amount === '' ? '' : `¥${money(amount)}`,
      isImage: context.kind === 'LOGISTICS' || item.isImage || String(item.contentType || '').startsWith('image/'),
      isPdf: isPdfAttachment(item),
      hasMoreActions: this.fulfillmentRecordActions(context.kind, item).length > 0,
      fields: [
        { label: '发票号码', value: item.invoiceNo },
        { label: '所属企业', value: item.uploaderCompanyName },
        { label: '日期', value: item.invoiceDate || item.voucherDate || item.dateText },
        { label: '文件大小', value: item.fileSizeText },
        { label: '作废原因', value: item.pendingActionType === 'VOID' ? item.pendingActionReason : '' },
        { label: '驳回原因', value: item.rejectedReason }
      ].filter(field => field.value)
    } });
  },

  closeFulfillmentDetail() {
    if (this._fulfillmentPdfPreview) this._fulfillmentPdfPreview.dispose();
    this._fulfillmentPdfPreview = null;
    this._fulfillmentDetailContext = null;
    this._fulfillmentDetailImageRequest = null;
    this.closeFulfillmentMenu();
    this.setData({ showFulfillmentDetail: false, fulfillmentDetail: null,
      fulfillmentDetailImage: '', fulfillmentDetailImageLoading: false, fulfillmentDetailImageError: '',
      fulfillmentDetailPdfPages: [], fulfillmentDetailPdfLoading: false, fulfillmentDetailPdfError: '',
      fulfillmentDetailPdfVersionChanged: false, fulfillmentDetailPdfFileLoading: false });
  },

  openFulfillmentDetailMore() {
    const context = this._fulfillmentDetailContext;
    if (!context || context.contractId !== this.data.contractId || this.data.fulfillmentDetailPdfFileLoading) return;
    this.openFulfillmentMenu({ currentTarget: { dataset: context } });
  },

  async openFulfillmentDetailPdf(e) {
    const context = this._fulfillmentDetailContext;
    if (!context || context.contractId !== this.data.contractId || this.data.fulfillmentDetailPdfFileLoading) return;
    const item = this.fulfillmentRecord(context.kind, context.id);
    if (!item || !this.data.fulfillmentDetail || !this.data.fulfillmentDetail.isPdf) return;
    this.setData({ fulfillmentDetailPdfFileLoading: true });
    try {
      await this.downloadAttachmentFile(item, !!(e && e.currentTarget && e.currentTarget.dataset.download), {
        shouldContinue: () => !this._pdfPageUnloaded && context === this._fulfillmentDetailContext
          && context.contractId === this.data.contractId && !!this.fulfillmentRecord(context.kind, context.id)
      });
    } finally {
      if (!this._pdfPageUnloaded && context === this._fulfillmentDetailContext) this.setData({ fulfillmentDetailPdfFileLoading: false });
    }
  },

  loadFulfillmentDetailPdf(force = false) {
    const context = this._fulfillmentDetailContext;
    if (!context || context.contractId !== this.data.contractId || !this.data.fulfillmentDetail || !this.data.fulfillmentDetail.isPdf) return;
    if (!this._fulfillmentPdfPreview) {
      const current = () => !this._pdfPageUnloaded && context === this._fulfillmentDetailContext
        && context.contractId === this.data.contractId && !!this.fulfillmentRecord(context.kind, context.id);
      this._fulfillmentPdfPreview = createPdfPreview({
        baseUrl: `/contract-attachments/${context.id}`,
        cachePrefix: `attachment-${context.id}`,
        isCurrent: current,
        onState: state => {
          if (current()) this.setData({ fulfillmentDetailPdfPages: state.pages,
            fulfillmentDetailPdfLoading: state.loading, fulfillmentDetailPdfError: state.error,
            fulfillmentDetailPdfVersionChanged: state.versionChanged });
        }
      });
    }
    return this._fulfillmentPdfPreview.load(force);
  },

  retryFulfillmentDetailPdf(e) {
    if (!this._fulfillmentPdfPreview) return this.loadFulfillmentDetailPdf(true);
    return this._fulfillmentPdfPreview.retry(Number(e && e.currentTarget && e.currentTarget.dataset.page));
  },

  onFulfillmentPdfImageError(e) {
    if (this._fulfillmentPdfPreview) this._fulfillmentPdfPreview.imageError(Number(e.currentTarget.dataset.page));
  },

  viewFulfillmentDetailFile() {
    const context = this._fulfillmentDetailContext;
    if (!context || context.contractId !== this.data.contractId) return;
    const item = this.fulfillmentRecord(context.kind, context.id);
    if (!item) return this.closeFulfillmentDetail();
    if (this.data.fulfillmentDetailImageLoading) {
      wx.showToast({ title: '图片加载中，请稍候', icon: 'none' });
      return;
    }
    const event = { currentTarget: { dataset: { document: item, attachment: item } } };
    return context.kind === 'LOGISTICS' ? this.previewLogisticsImage(event) : this.viewAttachment(event);
  },

  async loadFulfillmentDetailImage() {
    const context = this._fulfillmentDetailContext;
    if (!context || this._pdfPageUnloaded) return;
    const item = context.contractId === this.data.contractId && this.fulfillmentRecord(context.kind, context.id);
    if (!item || !this.data.fulfillmentDetail || !this.data.fulfillmentDetail.isImage) return;
    const pending = {};
    this._fulfillmentDetailImageRequest = pending;
    const current = () => this._fulfillmentDetailImageRequest === pending
      && this._fulfillmentDetailContext === context && !this._pdfPageUnloaded
      && context.contractId === this.data.contractId && !!this.fulfillmentRecord(context.kind, context.id);
    this.setData({ fulfillmentDetailImageLoading: true, fulfillmentDetailImageError: '' });
    let filePath, imageLoad;
    try {
      const logistics = context.kind === 'LOGISTICS';
      const extension = ({ 'image/png': 'png', 'image/gif': 'gif', 'image/webp': 'webp' })[item.contentType] || 'jpg';
      filePath = logistics ? `${wx.env.USER_DATA_PATH}/logistics-${item.id}.${extension}` : this.attachmentDownloadPath(item);
      const fileSize = Number(item.fileSize || 0);
      this._fulfillmentImageLoads = this._fulfillmentImageLoads || {};
      imageLoad = this._fulfillmentImageLoads[filePath];
      if (!imageLoad) {
        imageLoad = localFileReady(filePath, fileSize) ? Promise.resolve({ filePath }) : downloadChunkedApiFile(
          logistics ? `/logistics-documents/${item.id}/image-chunk-data` : `/contract-attachments/${item.id}/content-chunk-data`,
          filePath, fileSize > 0 ? fileSize : undefined);
        this._fulfillmentImageLoads[filePath] = imageLoad;
      }
      const result = await imageLoad;
      if (current()) this.setData({ fulfillmentDetailImage: result.filePath });
    } catch (error) {
      if (current()) this.setData({ fulfillmentDetailImageError: '图片加载失败，请重试' });
    } finally {
      if (this._fulfillmentImageLoads && this._fulfillmentImageLoads[filePath] === imageLoad) delete this._fulfillmentImageLoads[filePath];
      if (current()) this.setData({ fulfillmentDetailImageLoading: false });
    }
  },

  onFulfillmentDetailImageError() {
    this.setData({ fulfillmentDetailImage: '', fulfillmentDetailImageError: '图片加载失败，请重试' });
  },

  fulfillmentCreateActions() {
    if (this.data.contractReadOnly) return [];
    const actions = [];
    if (this.data.canViewContractContent && this.data.canCreateSalesOrder) actions.push({ key: 'SALES_ORDER', label: '新建销售单' });
    if (this.data.canViewContractContent && this.data.canCreateReturnOrder) actions.push({ key: 'RETURN_ORDER', label: '新建退货单' });
    if (!this.data.contractReadOnly) {
      if (this.data.canUploadAttachments && this.data.canViewPayments) actions.push({ key: 'PAYMENT_VOUCHER', label: '上传转款凭证' });
      if (this.data.canUploadAttachments && this.data.canViewInvoices) actions.push({ key: 'INVOICE', label: '上传发票' });
      if (this.data.canViewContractContent) actions.push({ key: 'LOGISTICS', label: '上传物流单' });
      if (this.data.canUploadAttachments && this.data.canViewOtherAttachments) actions.push({ key: 'OTHER', label: '上传其它资料' });
    }
    return actions;
  },

  openAddFulfillment(e) {
    const filter = e && e.currentTarget && e.currentTarget.dataset.kind || this.data.fulfillmentFilter;
    if (filter !== 'ALL') return this.createFulfillmentRecord(filter);
  },

  createFulfillmentRecord(kind) {
    if (!this.fulfillmentCreateActions().some(action => action.key === kind)) return;
    const event = { currentTarget: { dataset: { type: kind, category: kind } } };
    if (kind === 'SALES_ORDER' || kind === 'RETURN_ORDER') return this.createBusinessDocument(event);
    if (kind === 'LOGISTICS') return this.chooseLogisticsImage();
    return this.chooseAttachment(event);
  },

  fulfillmentRecordActions(kind, item) {
    const document = kind === 'SALES_ORDER' || kind === 'RETURN_ORDER';
    const pdf = !document && isPdfAttachment(item);
    const actions = pdf ? [] : [{ key: 'VIEW', label: document ? (item.status === 'DRAFT' ? '预览 PDF' : '查看 PDF') : '查看文件' }];
    if (!pdf && kind !== 'LOGISTICS') actions.push({ key: 'DOWNLOAD', label: '下载' });
    if (document) actions.push({ key: 'DETAIL', label: item.canEditDraft && !this.data.contractReadOnly ? '编辑草稿' : '查看详情' });
    if (document) return actions;
    const terminal = this.data.contract && ['COMPLETED', 'VOIDED', 'CANCELLED'].includes(this.data.contract.status);
    if (terminal) return actions;
    // A pending request locks ordinary edits; it must still be possible to
    // review or withdraw that exact request so the lock can be resolved.
    if (item.pendingActionId && item.pendingActionType === 'VOID') {
      if (item.canReviewAction) actions.push({ key: 'VOID_APPROVE', label: '同意作废', tone: 'danger' }, { key: 'VOID_REJECT', label: '拒绝作废' });
      if (item.canCancelAction) actions.push({ key: 'VOID_CANCEL', label: '撤回作废申请' });
    }
    if (this.data.contractReadOnly) return actions;
    if (item.canConfirm) actions.push({ key: 'APPROVE', label: '同意', tone: 'primary' }, { key: 'REJECT', label: '驳回', tone: 'danger' });
    if (item.canWithdraw) actions.push({ key: 'WITHDRAW', label: '撤回' });
    if (item.canRequestVoid) actions.push({ key: 'VOID', label: '申请作废', tone: 'danger' });
    if (item.canDelete) actions.push({ key: 'DELETE', label: '删除', tone: 'danger' });
    return actions;
  },

  openFulfillmentMenu(e) {
    const { kind, id } = e.currentTarget.dataset;
    if (kind === 'SALES_ORDER' || kind === 'RETURN_ORDER') return;
    const item = this.fulfillmentRecord(kind, id);
    if (!item) return;
    const actions = this.fulfillmentRecordActions(kind, item);
    if (!actions.length) return this.closeFulfillmentMenu();
    this._fulfillmentMenuContext = { contractId: this.data.contractId, kind, id: String(id), actionId: String(item.pendingActionId || '') };
    this.setData({ showFulfillmentMenu: true, fulfillmentMenuTitle: item.documentNo || item.invoiceNo || item.originalName || '资料操作',
      fulfillmentMenuSubtitle: [item.statusText, item.uploaderCompanyName, item.fileSizeText, item.dateText].filter(Boolean).join(' · '),
      fulfillmentMenuActions: actions });
  },

  closeFulfillmentMenu() {
    this._fulfillmentMenuContext = null;
    this.setData({ showFulfillmentMenu: false });
  },

  retryFulfillmentSection(e) {
    const kind = e.currentTarget.dataset.kind;
    if (kind === 'SALES_ORDER' || kind === 'RETURN_ORDER') return this.loadBusinessDocuments(kind, true);
    return this.loadFulfillmentData(true);
  },

  runFulfillmentAction(e) {
    const context = this._fulfillmentMenuContext;
    const key = e.currentTarget.dataset.key;
    if (!context || context.contractId !== this.data.contractId || this._pdfPageUnloaded
        || this.data.fulfillmentDetailPdfFileLoading || this.data.contractActionLoading || this.data.attachmentLoading || this.data.attachmentUploading || this.data.logisticsUploading) return;
    const { kind, id } = context;
    const item = this.fulfillmentRecord(kind, id);
    if (!item || (key.startsWith('VOID_') && context.actionId !== String(item.pendingActionId || ''))
        || !this.fulfillmentRecordActions(kind, item).some(action => action.key === key)) {
      this.closeFulfillmentMenu();
      return;
    }
    if (['VIEW', 'DOWNLOAD'].includes(key) && this.data.fulfillmentDetailImageLoading) {
      wx.showToast({ title: '图片加载中，请稍候', icon: 'none' });
      return;
    }
    this.closeFulfillmentMenu();
    const event = { currentTarget: { dataset: { document: item, attachment: item,
      decision: key === 'VOID_APPROVE' ? 'APPROVE' : 'REJECT' } } };
    if (key === 'DETAIL') return this.openSalesOrderDetail(event);
    if (key === 'VIEW') {
      if (kind === 'LOGISTICS') return this.previewLogisticsImage(event);
      return kind === 'SALES_ORDER' || kind === 'RETURN_ORDER' ? this.viewBusinessDocument(event) : this.viewAttachment(event);
    }
    if (key === 'DOWNLOAD') return kind === 'SALES_ORDER' || kind === 'RETURN_ORDER' ? this.downloadBusinessDocument(event) : this.downloadAttachment(event);
    if (key === 'DELETE') return kind === 'LOGISTICS' ? this.deleteLogisticsDocument(event) : this.deleteAttachment(event);
    if (key === 'APPROVE') return this.approveAttachment(event);
    if (key === 'REJECT') return this.rejectAttachment(event);
    if (key === 'WITHDRAW') return this.withdrawAttachment(event);
    if (key === 'VOID') return this.requestAttachmentVoid(event);
    if (key === 'VOID_CANCEL') return this.cancelAttachmentVoid(event);
    if (key === 'VOID_APPROVE' || key === 'VOID_REJECT') return this.reviewAttachmentVoid(event);
  },

  async cancelAttachmentVoid(e) {
    const attachment = e.currentTarget.dataset.attachment;
    const current = attachment && this.fulfillmentRecord(attachment.category, attachment.id);
    if (!current || !this.fulfillmentRecordActions(attachment.category, current).some(action => action.key === 'VOID_CANCEL')
        || String(current.pendingActionId) !== String(attachment.pendingActionId) || this.data.contractActionLoading) return;
    const { request } = require('../../utils/request');
    try {
      this.setData({ contractActionLoading: true });
      await request({ url: `/bilateral-actions/${current.pendingActionId}/cancel`, method: 'POST', data: {} });
      wx.showToast({ title: '作废申请已撤回', icon: 'success' });
      await this.loadContractDetail();
    } catch (error) {
      wx.showToast({ title: error.message || '撤回失败', icon: 'none' });
    } finally {
      this.setData({ contractActionLoading: false });
    }
  },

  async loadContractMemo() {
    if (!this.data.contractId || this._pdfPageUnloaded) return;
    const contractId = this.data.contractId;
    if (this._contractMemoLoad && this._contractMemoLoad.contractId === contractId) {
      return this._contractMemoLoad.promise;
    }
    const pending = { contractId };
    this._contractMemoLoad = pending;
    this.setData({ memoLoading: true, memoLoadError: '' });
    const current = () => !this._pdfPageUnloaded && this.data.contractId === contractId
      && this._contractMemoLoad === pending;
    const { request } = require('../../utils/request');
    pending.promise = (async () => {
      try {
        const memo = await request({ url: `/contracts/${contractId}/memo` });
        if (!current()) return;
        this.setData({
          personalMemo: (memo && memo.content) || '',
          memoDraft: this.data.showMemoEditor && this.data.memoDraftDirty ? this.data.memoDraft : (memo && memo.content) || '',
          memoPreview: this.memoPreviewText((memo && memo.content) || ''),
          memoUpdatedAt: memo && memo.updatedAt ? formatDateTime(memo.updatedAt) : '',
          memoLoadError: ''
        });
      } catch (error) {
        if (current()) this.setData({ memoLoadError: '进展暂时无法读取，请重试' });
      } finally {
        if (current()) this.setData({ memoLoading: false });
        if (this._contractMemoLoad === pending) this._contractMemoLoad = null;
      }
    })();
    return pending.promise;
  },

  onMemoInput(e) {
    if (this.data.memoSaving || this.data.contractReadOnly) return;
    this.setData({ memoDraft: e.detail.value, memoDraftDirty: true });
  },

  memoPreviewText(content) {
    const text = String(content || '').replace(/\s+/g, ' ').trim();
    if (!text) return '尚未记录，点击添加';
    return text.length > 54 ? `${text.slice(0, 54)}…` : text;
  },

  toggleContractMore() {
    if (!this.data.contract || !this.data.canViewContractContent) return;
    this.setData({ showContractMore: !this.data.showContractMore });
  },

  closeContractMore() {
    this.setData({ showContractMore: false });
  },

  runContractMoreAction(e) {
    const method = {
      edit: 'editContract', withdraw: 'cancelContract', delete: 'deleteContract',
      end: 'requestContractEnd', void: 'requestContractVoid', cancelRequest: 'cancelContractBilateralAction'
    }[e.currentTarget.dataset.action];
    if (!method || !this.data.canViewContractContent || this.data.contractActionLoading) return;
    this.closeContractMore();
    return this[method]();
  },

  retryContractMemo() {
    return this.loadContractMemo();
  },

  openMemoEditor() {
    if (!this.data.canViewContractContent) return;
    this.setData({ showContractMore: false, showMemoEditor: true,
      memoDraft: this.data.personalMemo, memoDraftDirty: false });
  },

  closeMemoEditor() {
    if (this.data.memoSaving) return;
    this.setData({ showMemoEditor: false, memoDraft: this.data.personalMemo, memoDraftDirty: false });
  },

  async saveContractMemo() {
    if (this.data.memoSaving || this.data.contractReadOnly || this.data.memoLoading
        || this.data.memoLoadError || !this.data.canViewContractContent) return;
    const { request } = require('../../utils/request');
    const contractId = this.data.contractId;
    try {
      this.setData({ memoSaving: true });
      const memo = await request({
        url: `/contracts/${contractId}/memo`,
        method: 'POST',
        data: { content: this.data.memoDraft }
      });
      if (this._pdfPageUnloaded || this.data.contractId !== contractId || !this.data.canViewContractContent) return;
      this._contractMemoLoad = null;
      this.setData({
        memoLoading: false,
        memoDraftDirty: false,
        personalMemo: (memo && memo.content) || '',
        memoDraft: (memo && memo.content) || '',
        memoPreview: this.memoPreviewText((memo && memo.content) || ''),
        memoLoadError: '',
        showMemoEditor: false,
        memoUpdatedAt: memo && memo.updatedAt ? formatDateTime(memo.updatedAt) : ''
      });
      wx.showToast({ title: '个人备忘录已保存', icon: 'success' });
    } catch (error) {
      wx.showToast({ title: error.message || '备忘录保存失败', icon: 'none' });
    } finally {
      this.setData({ memoSaving: false });
    }
  },

  async loadAttachments(category) {
    if (this.data.attachmentLoading) return;
    const { request } = require('../../utils/request');
    this.setData({ attachmentLoading: true });
    try {
      const list = await request({
        url: `/contracts/${this.data.contractId}/attachments?category=${category}`
      });
      const attachments = (list || []).map(item => ({
        ...item,
        fileSizeText: this.formatFileSize(item.fileSize),
        dateText: formatDateTime(item.createdAt),
        isImage: String(item.contentType || '').indexOf('image/') === 0,
        voucherAmountText: item.voucherAmount === null || item.voucherAmount === undefined
          ? '金额未填写'
          : `转款金额 ¥${Number(item.voucherAmount).toFixed(2)}`,
        invoiceAmountText: item.invoiceAmount === null || item.invoiceAmount === undefined
          ? '金额未填写'
          : `发票金额 ¥${Number(item.invoiceAmount).toFixed(2)}`
      }));
      const dataKey = {
        PAYMENT_VOUCHER: 'paymentAttachments',
        INVOICE: 'invoiceList',
        OTHER: 'otherAttachments'
      }[category];
      this.setData({
        [dataKey]: attachments
      }, () => this.updateFulfillmentCount());
    } catch (error) {
      wx.showToast({ title: error.message || '资料加载失败', icon: 'none' });
    } finally {
      this.setData({ attachmentLoading: false });
    }
  },

  chooseAttachment(e) {
    if (this.data.attachmentUploading) return;
    const category = e.currentTarget.dataset.category;
    wx.showActionSheet({
      itemList: ['拍照或从相册选择图片', '从聊天文件选择'],
      success: result => {
        if (result.tapIndex === 0) {
          this.chooseAttachmentImage(category);
        } else {
          this.chooseAttachmentFile(category);
        }
      }
    });
  },

  chooseAttachmentImage(category) {
    return runPrivacyAction(() => wx.chooseMedia({
      count: 1,
      mediaType: ['image'],
      sourceType: ['album', 'camera'],
      sizeType: ['compressed'],
      success: result => {
        const file = result.tempFiles && result.tempFiles[0];
        if (!file || !file.tempFilePath) return;
        if (file.size && file.size > 10 * 1024 * 1024) {
          wx.showToast({ title: '文件不能超过10MB', icon: 'none' });
          return;
        }
        this.prepareAttachmentUpload(
          category,
          file.tempFilePath,
          this.attachmentFileName(file.tempFilePath, 'jpg', category)
        );
      }
    }));
  },

  chooseAttachmentFile(category) {
    return runPrivacyAction(() => wx.chooseMessageFile({
      count: 1,
      type: 'file',
      extension: category === 'OTHER' ? ['pdf', 'doc', 'docx'] : ['pdf'],
      success: result => {
        const file = result.tempFiles && result.tempFiles[0];
        if (!file || !file.path) return;
        if (file.size && file.size > 10 * 1024 * 1024) {
          wx.showToast({ title: '文件不能超过10MB', icon: 'none' });
          return;
        }
        this.prepareAttachmentUpload(
          category,
          file.path,
          file.name || this.attachmentFileName(file.path, 'pdf', category)
        );
      }
    }));
  },

  attachmentFileName(filePath, fallbackExtension, category) {
    const matched = String(filePath || '').match(/\.([a-zA-Z0-9]+)$/);
    const extension = matched ? matched[1].toLowerCase() : fallbackExtension;
    const prefix = {
      PAYMENT_VOUCHER: '转款凭证',
      INVOICE: '发票',
      OTHER: '其它资料'
    }[category] || '合同资料';
    return `${prefix}-${Date.now()}.${extension}`;
  },

  prepareAttachmentUpload(category, filePath, originalName) {
    if (category === 'OTHER') {
      this.uploadAttachment(category, filePath, originalName);
      return;
    }
    if (category === 'INVOICE') {
      this.setData({
        showInvoiceEditor: true,
        invoiceDate: today(),
        invoiceAmount: '',
        invoiceError: '',
        pendingInvoiceAttachment: { filePath, originalName }
      });
      return;
    }
    this.setData({
      showPaymentAmountEditor: true,
      paymentAmount: '',
      paymentDate: today(),
      paymentAmountError: '',
      pendingPaymentAttachment: { filePath, originalName }
    });
  },

  onPaymentAmountInput(e) {
    this.setData({
      paymentAmount: e.detail.value,
      paymentAmountError: ''
    });
  },

  onPaymentDateChange(e) {
    this.setData({ paymentDate: e.detail.value });
  },

  closePaymentAmountEditor() {
    if (this.data.attachmentUploading) return;
    this.setData({
      showPaymentAmountEditor: false,
      paymentAmount: '',
      paymentDate: today(),
      paymentAmountError: '',
      pendingPaymentAttachment: null
    });
  },

  confirmPaymentAttachmentUpload() {
    if (this.data.attachmentUploading) return;
    const amount = String(this.data.paymentAmount || '').trim();
    if (!/^\d{1,16}(\.\d{1,2})?$/.test(amount)) {
      this.setData({ paymentAmountError: '请输入正确金额，最多保留两位小数' });
      return;
    }
    const attachment = this.data.pendingPaymentAttachment;
    if (!attachment || !attachment.filePath) return;
    const paymentDate = this.data.paymentDate;
    const [integerPart, decimalPart = ''] = amount.split('.');
    const normalizedAmount = `${integerPart}.${decimalPart.padEnd(2, '0')}`;
    this.setData({
      showPaymentAmountEditor: false,
      paymentAmount: '',
      paymentDate: today(),
      paymentAmountError: '',
      pendingPaymentAttachment: null
    }, () => {
      this.uploadAttachment(
        'PAYMENT_VOUCHER',
        attachment.filePath,
        attachment.originalName,
        { voucherAmount: normalizedAmount, voucherDate: paymentDate }
      );
    });
  },

  onInvoiceAmountInput(e) {
    this.setData({ invoiceAmount: e.detail.value, invoiceError: '' });
  },

  onInvoiceDateChange(e) {
    this.setData({ invoiceDate: e.detail.value, invoiceError: '' });
  },

  closeInvoiceEditor() {
    if (this.data.attachmentUploading) return;
    this.setData({
      showInvoiceEditor: false,
      invoiceDate: today(),
      invoiceAmount: '',
      invoiceError: '',
      pendingInvoiceAttachment: null
    });
  },

  confirmInvoiceUpload() {
    if (this.data.attachmentUploading) return;
    const amount = String(this.data.invoiceAmount || '').trim();
    if (!/^\d{1,16}(\.\d{1,2})?$/.test(amount)) {
      this.setData({ invoiceError: '请输入正确金额，最多保留两位小数' });
      return;
    }
    const attachment = this.data.pendingInvoiceAttachment;
    if (!attachment || !attachment.filePath) return;
    const [integerPart, decimalPart = ''] = amount.split('.');
    const normalizedAmount = `${integerPart}.${decimalPart.padEnd(2, '0')}`;
    const metadata = {
      invoiceDate: this.data.invoiceDate,
      invoiceAmount: normalizedAmount
    };
    this.setData({
      showInvoiceEditor: false,
      invoiceDate: today(),
      invoiceAmount: '',
      invoiceError: '',
      pendingInvoiceAttachment: null
    }, () => this.uploadAttachment('INVOICE', attachment.filePath, attachment.originalName, metadata));
  },

  async uploadAttachment(category, filePath, originalName, metadata = {}) {
    this.setData({ attachmentUploading: true });
    wx.showLoading({ title: '上传资料中...' });
    try {
      await uploadMultipartApiFile(
        `/contracts/${this.data.contractId}/attachments`,
        filePath,
        { category, originalName, ...metadata }
      );
      const label = category === 'PAYMENT_VOUCHER'
        ? '转款凭证'
        : category === 'INVOICE' ? '发票' : '资料';
      wx.showToast({
        title: category === 'OTHER' ? `${label}已上传` : `${label}已提交确认`,
        icon: 'success'
      });
      await this.loadFulfillmentData(true);
    } catch (error) {
      wx.showToast({ title: error.message || '资料上传失败', icon: 'none' });
    } finally {
      wx.hideLoading();
      this.setData({ attachmentUploading: false });
    }
  },

  approveAttachment(e) {
    const attachment = e.currentTarget.dataset.attachment;
    if (!attachment || !attachment.id) return;
    if (attachment.category === 'PAYMENT_VOUCHER') {
      this.openPaymentConfirmationSignature(attachment);
      return;
    }
    wx.showModal({
      title: `确认${attachment.category === 'INVOICE' ? '发票' : '转款凭证'}`,
      content: '通过后将正式共享给双方，并立即更新客户对账。',
      confirmText: '确认通过',
      success: result => {
        if (result.confirm) this.submitAttachmentDecision(attachment, 'APPROVE', '');
      }
    });
  },

  openPaymentConfirmationSignature(attachment) {
    const app = getApp();
    const member = app.globalData.memberInfo || {};
    const user = app.globalData.userInfo || {};
    this.paymentSignatureHasInk = false;
    this.paymentSignatureStrokeLength = 0;
    this.paymentSignatureLastPoint = null;
    this.setData({
      showPaymentConfirmationSignature: true,
      paymentConfirmationAttachment: attachment,
      paymentConfirmationSignerName: user.nickname || member.userName || '当前用户'
    }, () => this.initializePaymentSignatureCanvas());
  },

  closePaymentConfirmationSignature() {
    if (this.data.attachmentLoading) return;
    this.paymentSignatureCanvas = null;
    this.paymentSignatureContext = null;
    this.paymentSignatureHasInk = false;
    this.paymentSignatureLastPoint = null;
    this.setData({
      showPaymentConfirmationSignature: false,
      paymentConfirmationAttachment: null
    });
  },

  initializePaymentSignatureCanvas() {
    wx.createSelectorQuery().select('#contractPaymentSignatureCanvas')
      .fields({ node: true, size: true })
      .exec(result => {
        const target = result && result[0];
        if (!target || !target.node) {
          wx.showToast({ title: '签名板加载失败，请重试', icon: 'none' });
          return;
        }
        const canvas = target.node;
        const ratio = Math.max(1, wx.getSystemInfoSync().pixelRatio || 1);
        canvas.width = Math.round(target.width * ratio);
        canvas.height = Math.round(target.height * ratio);
        const context = canvas.getContext('2d');
        context.scale(ratio, ratio);
        context.lineWidth = 3;
        context.lineCap = 'round';
        context.lineJoin = 'round';
        context.strokeStyle = '#172536';
        this.paymentSignatureCanvas = canvas;
        this.paymentSignatureContext = context;
        this.paymentSignatureCanvasWidth = target.width;
        this.paymentSignatureCanvasHeight = target.height;
      });
  },

  paymentSignaturePoint(e) {
    const touch = e.touches && e.touches[0];
    if (!touch) return null;
    return {
      x: Number(touch.x !== undefined ? touch.x : touch.clientX),
      y: Number(touch.y !== undefined ? touch.y : touch.clientY)
    };
  },

  onPaymentSignatureTouchStart(e) {
    const point = this.paymentSignaturePoint(e);
    if (!point || !this.paymentSignatureContext) return;
    this.paymentSignatureContext.beginPath();
    this.paymentSignatureContext.moveTo(point.x, point.y);
    this.paymentSignatureLastPoint = point;
  },

  onPaymentSignatureTouchMove(e) {
    const point = this.paymentSignaturePoint(e);
    if (!point || !this.paymentSignatureContext) return;
    const last = this.paymentSignatureLastPoint;
    if (last) {
      this.paymentSignatureStrokeLength += Math.hypot(point.x - last.x, point.y - last.y);
      this.paymentSignatureHasInk = this.paymentSignatureStrokeLength >= 12;
    }
    this.paymentSignatureContext.lineTo(point.x, point.y);
    this.paymentSignatureContext.stroke();
    this.paymentSignatureLastPoint = point;
  },

  onPaymentSignatureTouchEnd() {
    if (this.paymentSignatureContext) this.paymentSignatureContext.closePath();
    this.paymentSignatureLastPoint = null;
  },

  clearPaymentSignature() {
    if (!this.paymentSignatureContext) return;
    this.paymentSignatureContext.clearRect(
      0, 0, this.paymentSignatureCanvasWidth || 0, this.paymentSignatureCanvasHeight || 0
    );
    this.paymentSignatureHasInk = false;
    this.paymentSignatureStrokeLength = 0;
    this.paymentSignatureLastPoint = null;
  },

  paymentSignatureTempFile() {
    return new Promise((resolve, reject) => {
      wx.canvasToTempFilePath({
        canvas: this.paymentSignatureCanvas,
        fileType: 'png',
        destWidth: Math.round((this.paymentSignatureCanvasWidth || 320) * 2),
        destHeight: Math.round((this.paymentSignatureCanvasHeight || 150) * 2),
        success: result => resolve(result.tempFilePath),
        fail: error => reject(new Error((error && error.errMsg) || '签名图片生成失败'))
      });
    });
  },

  async confirmPaymentSignature() {
    const attachment = this.data.paymentConfirmationAttachment;
    if (!attachment || this.data.attachmentLoading) return;
    if (!this.paymentSignatureHasInk || !this.paymentSignatureCanvas) {
      wx.showToast({ title: '请先手写签名', icon: 'none' });
      return;
    }
    try {
      this.setData({ attachmentLoading: true });
      wx.showLoading({ title: '正在确认...' });
      const filePath = await this.paymentSignatureTempFile();
      await uploadMultipartApiFile(
        `/contract-attachments/${attachment.id}/decision`,
        filePath,
        { decision: 'APPROVE', reason: '' },
        'signature'
      );
      this.paymentSignatureCanvas = null;
      this.paymentSignatureContext = null;
      this.paymentSignatureHasInk = false;
      this.setData({
        showPaymentConfirmationSignature: false,
        paymentConfirmationAttachment: null
      });
      wx.showToast({ title: '已签字确认并更新对账', icon: 'success' });
      await this.loadFulfillmentData(true);
    } catch (error) {
      wx.showToast({ title: error.message || '签字确认失败', icon: 'none' });
    } finally {
      wx.hideLoading();
      this.setData({ attachmentLoading: false });
    }
  },

  rejectAttachment(e) {
    const attachment = e.currentTarget.dataset.attachment;
    if (!attachment || !attachment.id) return;
    wx.showModal({
      title: '驳回资料',
      content: '',
      editable: true,
      placeholderText: '请输入驳回原因',
      confirmText: '确认驳回',
      success: result => {
        if (!result.confirm) return;
        const reason = String(result.content || '').trim();
        if (!reason) {
          wx.showToast({ title: '请输入驳回原因', icon: 'none' });
          return;
        }
        this.submitAttachmentDecision(attachment, 'REJECT', reason);
      }
    });
  },

  async submitAttachmentDecision(attachment, decision, reason) {
    if (this.data.attachmentLoading) return;
    const { request } = require('../../utils/request');
    try {
      this.setData({ attachmentLoading: true });
      await request({
        url: `/contract-attachments/${attachment.id}/decision`,
        method: 'POST',
        data: { decision, reason }
      });
      wx.showToast({ title: decision === 'APPROVE' ? '已通过并更新对账' : '已驳回', icon: 'success' });
      this.setData({ attachmentLoading: false });
      await this.loadFulfillmentData(true);
    } catch (error) {
      wx.showToast({ title: error.message || '确认失败', icon: 'none' });
    } finally {
      this.setData({ attachmentLoading: false });
    }
  },

  withdrawAttachment(e) {
    const attachment = e.currentTarget.dataset.attachment;
    if (!attachment || !attachment.canWithdraw) return;
    wx.showModal({
      title: '撤回待确认资料',
      content: '撤回后，对方待办将移除并保留“上传方已撤回”的处理记录。',
      confirmText: '确认撤回',
      success: result => {
        if (result.confirm) this.submitAttachmentRemoval(attachment, 'withdraw');
      }
    });
  },

  deleteAttachment(e) {
    const attachment = e.currentTarget.dataset.attachment;
    if (!attachment || !attachment.canDelete) return;
    wx.showModal({
      title: '删除资料',
      content: `确定删除“${attachment.originalName}”吗？`,
      confirmText: '确认删除',
      confirmColor: '#d94848',
      success: result => {
        if (result.confirm) this.submitAttachmentRemoval(attachment, 'delete');
      }
    });
  },

  async submitAttachmentRemoval(attachment, action) {
    const { request } = require('../../utils/request');
    try {
      await request({
        url: `/contract-attachments/${attachment.id}/${action}`,
        method: 'POST',
        data: {}
      });
      wx.showToast({ title: action === 'withdraw' ? '资料已撤回' : '资料已删除', icon: 'success' });
      await this.loadFulfillmentData(true);
    } catch (error) {
      wx.showToast({ title: error.message || '操作失败', icon: 'none' });
    }
  },

  requestAttachmentVoid(e) {
    const attachment = e.currentTarget.dataset.attachment;
    if (!attachment || !attachment.canRequestVoid) return;
    wx.showModal({
      title: `申请作废${attachment.category === 'INVOICE' ? '发票' : '转款凭证'}`,
      editable: true,
      placeholderText: '请输入作废原因',
      confirmText: '提交申请',
      confirmColor: '#d94848',
      success: result => {
        if (!result.confirm) return;
        const reason = String(result.content || '').trim();
        if (!reason) {
          wx.showToast({ title: '请输入作废原因', icon: 'none' });
          return;
        }
        this.submitBilateralAction('ATTACHMENT', attachment.id, 'VOID', reason, false);
      }
    });
  },

  reviewAttachmentVoid(e) {
    const attachment = e.currentTarget.dataset.attachment;
    const decision = e.currentTarget.dataset.decision;
    if (!attachment || !attachment.pendingActionId || !attachment.canReviewAction) return;
    if (decision === 'REJECT') {
      wx.showModal({
        title: '拒绝作废申请', editable: true, placeholderText: '请输入拒绝原因',
        confirmText: '确认拒绝',
        success: result => {
          const reason = String(result.content || '').trim();
          if (result.confirm && reason) {
            this.submitContractActionDecision(attachment.pendingActionId, 'REJECT', reason);
          }
        }
      });
      return;
    }
    wx.showModal({
      title: '确认作废资料',
      content: '确认后原资料保留为“已作废”，相关对账金额将生成冲销记录。',
      confirmText: '确认作废',
      confirmColor: '#d94848',
      success: result => {
        if (result.confirm) this.submitContractActionDecision(attachment.pendingActionId, 'APPROVE', '');
      }
    });
  },

  viewAttachment(e) {
    this.downloadAttachmentFile(e.currentTarget.dataset.attachment, false);
  },

  downloadAttachment(e) {
    this.downloadAttachmentFile(e.currentTarget.dataset.attachment, true);
  },

  attachmentDownloadPath(attachment) {
    const originalName = String(attachment.originalName || '').trim();
    const matched = originalName.match(/\.([a-zA-Z0-9]{1,8})$/);
    const extensionByType = {
      'image/jpeg': 'jpg',
      'image/png': 'png',
      'image/gif': 'gif',
      'image/webp': 'webp',
      'application/pdf': 'pdf',
      'application/msword': 'doc',
      'application/vnd.openxmlformats-officedocument.wordprocessingml.document': 'docx'
    };
    const extension = matched
      ? matched[1].toLowerCase()
      : (extensionByType[attachment.contentType] || 'bin');
    const rawBaseName = matched ? originalName.slice(0, -matched[0].length) : originalName;
    const safeBaseName = rawBaseName
      .replace(/[\\/:*?"<>|\r\n]/g, '_')
      .replace(/^\.+/, '')
      .trim()
      .slice(0, 80) || '合同资料';
    return `${wx.env.USER_DATA_PATH}/${safeBaseName}-${attachment.id}.${extension}`;
  },

  async downloadAttachmentFile(attachment, download, options = {}) {
    if (!attachment || !attachment.id) return;
    const current = () => !options.shouldContinue || options.shouldContinue();
    if (!current()) return;
    const localFilePath = this.attachmentDownloadPath(attachment);
    const fileSize = Number(attachment.fileSize || 0);
    const cached = localFileReady(localFilePath, fileSize);
    if (!cached) {
      try {
        wx.getFileSystemManager().unlinkSync(localFilePath);
      } catch (error) {
        // 首次下载时目标文件不存在。
      }
      wx.showLoading({ title: download ? '下载中...' : '打开中...' });
    }
    try {
      const result = cached
        ? { filePath: localFilePath }
        : await downloadChunkedApiFile(
          `/contract-attachments/${attachment.id}/content-chunk-data`,
          localFilePath,
          fileSize > 0 ? fileSize : undefined
        );
      const path = result.filePath;
      if (!current()) return;
      if (attachment.isImage) {
        if (download) {
          await runPrivacyAction(() => wx.saveImageToPhotosAlbum({
            filePath: path,
            success: () => wx.showToast({ title: '图片已保存到相册', icon: 'success' }),
            fail: () => wx.showToast({ title: '图片保存失败，请检查相册权限', icon: 'none' })
          }));
          return;
        }
        wx.previewImage({ current: path, urls: [path] });
        return;
      }
      const extension = String(attachment.originalName || '').split('.').pop().toLowerCase();
      wx.openDocument({
        filePath: path,
        fileType: ['pdf', 'doc', 'docx'].includes(extension) ? extension : undefined,
        showMenu: true,
        success: () => {
          if (download) wx.showToast({ title: '文件已下载', icon: 'success' });
        },
        fail: () => wx.showToast({ title: '文件打开失败', icon: 'none' })
      });
    } catch (error) {
      if (current()) wx.showToast({ title: error.message || '文件获取失败', icon: 'none' });
    } finally {
      if (!cached) wx.hideLoading();
    }
  },

  async loadBusinessDocuments(documentType, force = false) {
    if (!this.data.canViewContractContent || !this.data.contractId || this._pdfPageUnloaded) return;
    const contractId = this.data.contractId;
    this._businessDocumentLoads = this._businessDocumentLoads || {};
    const existing = this._businessDocumentLoads[documentType];
    if (!force && existing && existing.contractId === contractId) return existing.promise;
    const { request } = require('../../utils/request');
    this.documentRequestSeq = this.documentRequestSeq || {};
    const requestSeq = (this.documentRequestSeq[documentType] || 0) + 1;
    this.documentRequestSeq[documentType] = requestSeq;
    const errorKey = documentType === 'RETURN_ORDER' ? 'returns' : 'sales';
    const label = documentType === 'RETURN_ORDER' ? '退货单' : '销售单';
    const current = () => !this._pdfPageUnloaded && this.data.contractId === contractId
      && this.data.canViewContractContent && requestSeq === this.documentRequestSeq[documentType];
    const pending = { contractId };
    this._businessDocumentLoads[documentType] = pending;
    pending.promise = (async () => {
      try {
        const list = await request({ url: `/contracts/${contractId}/documents?type=${documentType}` });
        if (!current()) return;
        const documents = (list || []).map(item => ({
          ...item,
          dateText: formatDateTime(item.createdAt)
        }));
        const key = documentType === 'RETURN_ORDER' ? 'returnDocuments' : 'salesDocuments';
        this.setData({
          [key]: documents,
          fulfillmentErrors: { ...this.data.fulfillmentErrors, [errorKey]: '' }
        }, () => this.updateFulfillmentCount());
      } catch (error) {
        if (current()) this.setData({
          fulfillmentErrors: {
            ...this.data.fulfillmentErrors,
            [errorKey]: `${label}加载失败，请下拉刷新重试`
          }
        }, () => this.updateFulfillmentCount());
      } finally {
        if (this._businessDocumentLoads[documentType] === pending) {
          delete this._businessDocumentLoads[documentType];
        }
      }
    })();
    return pending.promise;
  },

  async createBusinessDocument(e) {
    const documentType = e.currentTarget.dataset.type;
    const label = documentType === 'RETURN_ORDER' ? '退货单' : '销售单';
    const { request } = require('../../utils/request');
    try {
      wx.showLoading({ title: '加载模板中...' });
      const templates = await request({
        url: `/document-templates?type=${documentType}`
      });
      if (!templates || templates.length === 0) {
        wx.showModal({
          title: `暂无${label}模板`,
          content: `请先到“企业 - 交易单据模板”上传${label}模板。`,
          showCancel: false
        });
        return;
      }
      const contract = this.data.contract || {};
      const defaultTemplate = {
        ...templates[0],
        name: `合同默认${label}（${contract.contractNo || contract.id || this.data.contractId}）`,
        sourceType: 'CONTRACT_DEFAULT'
      };
      const selectableTemplates = [defaultTemplate].concat(templates.map(item => ({
        ...item,
        sourceType: 'TEMPLATE'
      })));
      const pricing = readPricing(this.data.sData && this.data.sData.taxPricing);
      const isTaxReturn = !!pricing && documentType === 'RETURN_ORDER';
      if (isTaxReturn) await this.loadBusinessDocuments('SALES_ORDER', true);
      const documentSourceSales = isTaxReturn ? this.data.salesDocuments
        .filter(item => item.taxPricing && ['ACKNOWLEDGED', 'INBOUNDED'].includes(item.status))
        .map(item => ({ ...item, label: item.documentNo || String(item.id) })) : [];
      if (isTaxReturn && !documentSourceSales.length) {
        wx.showToast({ title: '请先确认原销售单，再创建退货单', icon: 'none' });
        return;
      }
      this._sourceSaleSequence = (this._sourceSaleSequence || 0) + 1;
      this.setData({
        showDocumentEditor: true,
        documentEditorType: documentType,
        documentEditorLabel: label,
        documentTemplates: selectableTemplates,
        documentTemplateIndex: -1,
        documentTitle: label,
        documentCompanyName: this.currentCompanyName(),
        documentCounterpartyName: '',
        documentContractNo: '',
        documentDate: this.todayText(),
        documentColumns: [],
        documentRows: [],
        documentRowTypes: [],
        documentHasFees: false,
        documentBlankRows: 8,
        documentTotalAmount: '0',
        documentTaxBasis: pricing ? pricing.basis : '',
        documentTaxLines: [], documentTaxSummary: null, documentTaxEditableColumns: [],
        documentSourceSales, documentSourceSaleIndex: -1, documentSourceTaxLines: null,
        documentSourceSaleLoading: false,
        documentEditorReady: false,
        documentEditorSubmitting: false
      }, () => {
        this.applyDocumentTemplate(0);
        if (documentSourceSales.length === 1) this.onDocumentSourceSaleChange({ detail: { value: 0 } });
      });
    } catch (error) {
      wx.showToast({ title: error.message || '模板加载失败', icon: 'none' });
    } finally {
      wx.hideLoading();
    }
  },

  onDocumentTemplateChange(e) {
    const index = Number(e.detail.value);
    if (!Number.isInteger(index) || index < 0) return;
    this.applyDocumentTemplate(index);
  },

  async onDocumentSourceSaleChange(e) {
    const index = Number(e.detail.value);
    const source = this.data.documentSourceSales[index];
    if (!source) return;
    const sequence = this._sourceSaleSequence = (this._sourceSaleSequence || 0) + 1;
    this.setData({ documentSourceSaleLoading: true, documentSourceSaleIndex: -1, documentSourceTaxLines: null });
    try {
      const { request } = require('../../utils/request');
      const detail = await request({ url: `/trade-documents/${source.id}` });
      if (sequence !== this._sourceSaleSequence || !this.data.showDocumentEditor) return;
      const pricing = readPricing(detail && detail.content && detail.content.taxPricing);
      if (!pricing) throw new Error('该销售单没有价税明细，请选择其他销售单');
      this.setData({ documentSourceSaleIndex: index, documentSourceTaxLines: pricing.lines });
      this.applyDocumentTemplate(this.data.documentTemplateIndex);
    } catch (error) {
      if (sequence === this._sourceSaleSequence) {
        wx.showToast({ title: error.message || '原销售单加载失败', icon: 'none' });
      }
    } finally {
      if (sequence === this._sourceSaleSequence) this.setData({ documentSourceSaleLoading: false });
    }
  },

  applyDocumentTemplate(index) {
    const template = this.data.documentTemplates[index];
    if (!template) return;
    try {
      const templateContent = JSON.parse(template.content || '{}');
      const columns = Array.isArray(templateContent.columns)
        ? templateContent.columns.map(item => String(item || '').trim()).filter(Boolean)
        : [];
      if (columns.length === 0) {
        wx.showToast({ title: '模板内容为空', icon: 'none' });
        return;
      }
      const contract = this.data.contract || {};
      if (this.data.documentTaxBasis) {
        if (!columns.some(isProductNameColumn)) columns.push('产品名称');
        if (!columns.some(column => column.includes('规格'))) columns.push('规格');
        if (!columns.some(column => column.includes('单位'))) columns.push('单位');
        if (!columns.some(column => column.includes('数量'))) columns.push('数量');
        if (!columns.some(column => column.includes('单价'))) columns.push('单价');
        if (!columns.some(column => column.includes('金额'))) columns.push('金额');
      }
      const rows = this.buildDocumentRows(columns);
      const rowTypes = this.builtDocumentRowTypes || rows.map(() => 'PRODUCT');
      const taxLines = this.builtDocumentTaxLines || [];
      const pricing = this.data.documentTaxBasis
        ? inheritedPricing(columns, rows, taxLines, this.data.documentTaxBasis) : null;
      const totalAmount = this.calculateDocumentTotal(
        columns,
        rows,
        contract.amount || 0
      );
      this.setData({
        documentTemplateIndex: index,
        documentTitle: this.data.documentEditorLabel,
        documentCompanyName: this.currentCompanyName(),
        documentCounterpartyName: contract.viewerCounterpartyName
          || this.data.counterpartyName
          || contract.counterpartyName
          || '',
        documentContractNo: contract.contractNo || String(contract.id || this.data.contractId || ''),
        documentDate: this.todayText(),
        documentColumns: columns,
        documentRows: pricing ? pricing.rows : rows,
        documentRowTypes: rowTypes,
        documentHasFees: rowTypes.some(type => type === 'FEE'),
        documentBlankRows: Math.max(
          rows.length,
          Number(templateContent.blankRows) || 8
        ),
        documentTotalAmount: pricing ? pricing.summary.grossAmount : totalAmount,
        documentTaxSummary: pricing ? pricing.summary : null,
        documentTaxLines: taxLines.map(line => ({ ...line, taxLabel: taxLineLabel(line) })),
        documentTaxEditableColumns: columns.map(column => column.includes('数量') ? 'quantity' : column.includes('备注') ? 'remark' : ''),
        documentEditorReady: true
      });
    } catch (error) {
      wx.showToast({ title: '模板格式异常', icon: 'none' });
    }
  },

  todayText() {
    const now = new Date();
    const pad = value => String(value).padStart(2, '0');
    return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
  },

  buildDocumentRows(columns) {
    const sections = (this.data.sData && this.data.sData.sections) || [];
    const table = sections.find(item => item && item.type === 'table') || {};
    const sourceColumns = Array.isArray(table.columns) ? table.columns : [];
    const pricing = readPricing(this.data.sData && this.data.sData.taxPricing);
    const selectedSaleLines = this.data.documentSourceTaxLines;
    const sourceLine = (lineType, rowIndex) => {
      const line = pricing && pricing.lines.find(item => item.lineType === lineType && item.rowIndex === rowIndex);
      if (!line || !selectedSaleLines) return line;
      return selectedSaleLines.find(item => String(item.sourceLineId) === String(line.lineId)) || null;
    };
    const productEntries = (Array.isArray(table.rows) ? table.rows : []).map((row, index) => ({
      row, line: sourceLine('PRODUCT', index)
    })).filter(({ row, line }) =>
      pricing ? !!line : Array.isArray(row) && row.some(value => {
        const text = String(value == null ? '' : value).trim();
        return text && text !== '0' && text !== '0.00';
      })
    );
    const sourceRows = productEntries.map(entry => entry.row);
    const isModelColumn = column => String(column || '').includes('型号') && !String(column || '').includes('规格');
    const modelIndex = sourceColumns.findIndex(isModelColumn);
    if (modelIndex >= 0 && !columns.some(isModelColumn)
        && sourceRows.some(row => String(row[modelIndex] == null ? '' : row[modelIndex]).trim())) {
      // Extend the editor's own column list together with its rows, preserving
      // the independent model even when an older document template omits it.
      const specificationIndex = columns.findIndex(column => String(column || '').includes('规格'));
      const productIndex = columns.findIndex(isProductNameColumn);
      columns.splice(specificationIndex >= 0 ? specificationIndex : productIndex >= 0 ? productIndex + 1 : 0, 0, '型号');
    }
    const rows = productEntries.map(({ row, line }, rowIndex) => columns.map(column =>
      line && column.includes('数量') ? String(line.quantity) : this.valueForDocumentColumn(column, rowIndex, sourceColumns, row)
    ));
    const rowTypes = rows.map(() => 'PRODUCT');
    const taxLines = productEntries.map(entry => entry.line);
    const feeSection = sections.find(item => item && item.type === 'fees') || {};
    (Array.isArray(feeSection.items) ? feeSection.items : []).forEach((item, index) => {
      const line = sourceLine('FEE', index);
      if (pricing && !line) return;
      const rowIndex = rows.length;
      rows.push(columns.map(column => this.valueForDocumentFeeColumn(column, rowIndex, item)));
      rowTypes.push('FEE');
      taxLines.push(line);
    });
    if (rows.length === 0) {
      rows.push(columns.map(column => String(column).includes('序号') ? '1' : ''));
      rowTypes.push('PRODUCT');
    }
    this.builtDocumentRowTypes = rowTypes;
    this.builtDocumentTaxLines = pricing ? taxLines : [];
    return rows;
  },

  valueForDocumentFeeColumn(targetColumn, rowIndex, item) {
    const target = String(targetColumn || '').trim();
    if (target.includes('序号')) return String(rowIndex + 1);
    if (isProductNameColumn(target)) {
      return String(item.feeType || item.name || '其他费用');
    }
    if (target.includes('单位')) return '项';
    if (target.includes('数量')) return '1';
    if (target.includes('单价') || target.includes('金额')) return String(item.amount || '0');
    if (target.includes('备注')) return String(item.remark || '');
    return '';
  },

  valueForDocumentColumn(targetColumn, rowIndex, sourceColumns, sourceRow) {
    const target = String(targetColumn || '').trim();
    if (target.includes('序号')) return String(rowIndex + 1);
    let aliases = [target];
    if (target.includes('规格')) {
      aliases = ['规格'];
    } else if (target.includes('型号')) {
      const modelIndex = sourceColumns.findIndex(column => String(column || '').includes('型号')
        && !String(column || '').includes('规格'));
      return modelIndex >= 0 && modelIndex < sourceRow.length
        ? String(sourceRow[modelIndex] == null ? '' : sourceRow[modelIndex]) : '';
    } else if (isProductNameColumn(target)) {
      const productIndex = sourceColumns.findIndex(isProductNameColumn);
      return productIndex >= 0 && productIndex < sourceRow.length
        ? String(sourceRow[productIndex] == null ? '' : sourceRow[productIndex]) : '';
    } else if (target.includes('单位')) {
      aliases = ['单位'];
    } else if (target.includes('数量')) {
      aliases = ['数量'];
    } else if (target.includes('单价')) {
      aliases = ['单价'];
    } else if (target.includes('金额')) {
      aliases = ['金额'];
    } else if (target.includes('备注')) {
      aliases = ['备注'];
    }
    const sourceIndex = sourceColumns.findIndex(column =>
      aliases.some(alias => String(column || '').includes(alias))
    );
    return sourceIndex >= 0 && sourceIndex < sourceRow.length
      ? String(sourceRow[sourceIndex] == null ? '' : sourceRow[sourceIndex])
      : '';
  },

  onDocumentFieldInput(e) {
    const field = e.currentTarget.dataset.field;
    const editableFields = [
      'documentTitle', 'documentCompanyName', 'documentCounterpartyName',
      'documentContractNo', 'documentTotalAmount'
    ];
    if (!editableFields.includes(field)) return;
    this.setData({ [field]: e.detail.value });
  },

  onDocumentDateChange(e) {
    this.setData({ documentDate: e.detail.value });
  },

  onDocumentCellInput(e) {
    const rowIndex = Number(e.currentTarget.dataset.row);
    const columnIndex = Number(e.currentTarget.dataset.col);
    const rows = this.data.documentRows.map(row => row.slice());
    if (!rows[rowIndex] || columnIndex < 0) return;
    rows[rowIndex][columnIndex] = e.detail.value;

    const columns = this.data.documentColumns;
    if (this.data.documentTaxBasis) {
      const editable = this.data.documentTaxEditableColumns[columnIndex];
      if (!editable || (editable === 'quantity' && this.data.documentRowTypes[rowIndex] === 'FEE')) return;
      const pricing = inheritedPricing(columns, rows, this.data.documentTaxLines, this.data.documentTaxBasis);
      this.setData({ documentRows: pricing.rows, documentTaxSummary: pricing.summary,
        documentTotalAmount: pricing.summary.grossAmount });
      return;
    }
    const quantityIndex = columns.findIndex(column => String(column).includes('数量'));
    const priceIndex = columns.findIndex(column => String(column).includes('单价'));
    const amountIndex = columns.findIndex(column => String(column).includes('金额'));
    const changesCalculatedAmount = (columnIndex === quantityIndex || columnIndex === priceIndex)
      && quantityIndex >= 0 && priceIndex >= 0 && amountIndex >= 0;
    if (changesCalculatedAmount) {
      const amount = (parseFloat(rows[rowIndex][quantityIndex]) || 0)
        * (parseFloat(rows[rowIndex][priceIndex]) || 0);
      rows[rowIndex][amountIndex] = this.formatDocumentAmount(amount);
    }
    const shouldRecalculateTotal = changesCalculatedAmount || columnIndex === amountIndex;
    this.setData({
      documentRows: rows,
      documentTotalAmount: shouldRecalculateTotal
        ? this.calculateDocumentTotal(columns, rows, 0)
        : this.data.documentTotalAmount
    });
  },

  addDocumentRow() {
    if (this.data.documentTaxBasis) return;
    const columns = this.data.documentColumns;
    if (columns.length === 0) return;
    const rows = this.data.documentRows.map(row => row.slice());
    const rowTypes = this.data.documentRowTypes.slice();
    rows.push(columns.map(column => String(column).includes('序号') ? String(rows.length + 1) : ''));
    rowTypes.push('PRODUCT');
    this.setData({
      documentRows: rows,
      documentRowTypes: rowTypes,
      documentHasFees: rowTypes.some(type => type === 'FEE'),
      documentBlankRows: Math.max(this.data.documentBlankRows, rows.length)
    });
  },

  deleteDocumentRow(e) {
    if (this.data.documentRows.length <= 1) return;
    const index = Number(e.currentTarget.dataset.index);
    const sequenceIndex = this.data.documentColumns.findIndex(column => String(column).includes('序号'));
    const rows = this.data.documentRows
      .filter((_, rowIndex) => rowIndex !== index)
      .map((row, rowIndex) => {
        const next = row.slice();
        if (sequenceIndex >= 0) next[sequenceIndex] = String(rowIndex + 1);
        return next;
      });
    const rowTypes = this.data.documentRowTypes.filter((_, rowIndex) => rowIndex !== index);
    const taxLines = this.data.documentTaxLines.filter((_, rowIndex) => rowIndex !== index);
    const pricing = this.data.documentTaxBasis
      ? inheritedPricing(this.data.documentColumns, rows, taxLines, this.data.documentTaxBasis)
      : null;
    this.setData({
      documentRows: pricing ? pricing.rows : rows,
      documentRowTypes: rowTypes,
      documentHasFees: rowTypes.some(type => type === 'FEE'),
      documentTaxLines: taxLines,
      documentTaxSummary: pricing ? pricing.summary : null,
      documentTotalAmount: pricing ? pricing.summary.grossAmount : this.calculateDocumentTotal(
        this.data.documentColumns,
        rows,
        0
      )
    });
  },

  calculateDocumentTotal(columns, rows, fallback) {
    const amountIndex = (columns || []).findIndex(column => String(column).includes('金额'));
    if (amountIndex < 0) return this.formatDocumentAmount(fallback);
    const values = (rows || []).map(row => String(row[amountIndex] == null ? '' : row[amountIndex]).trim());
    if (!values.some(Boolean)) return this.formatDocumentAmount(fallback);
    return this.formatDocumentAmount(values.reduce((sum, value) => sum + (parseFloat(value) || 0), 0));
  },

  formatDocumentAmount(value) {
    const amount = Math.round((parseFloat(value) || 0) * 100) / 100;
    return String(amount);
  },

  closeDocumentEditor() {
    if (this.data.documentEditorSubmitting) return;
    this._sourceSaleSequence = (this._sourceSaleSequence || 0) + 1;
    this.setData({ showDocumentEditor: false });
  },

  async submitBusinessDocument() {
    const {
      documentEditorType, documentEditorLabel, documentTemplates, documentTemplateIndex,
      documentTitle, documentCompanyName, documentCounterpartyName, documentContractNo,
      documentDate, documentColumns, documentRows, documentRowTypes, documentBlankRows,
      documentTotalAmount, documentTaxBasis, documentTaxLines, documentSourceSales,
      documentSourceSaleIndex, documentSourceSaleLoading
    } = this.data;
    if (documentTemplateIndex < 0 || !documentTemplates[documentTemplateIndex]) {
      wx.showToast({ title: `请选择${documentEditorLabel}模板`, icon: 'none' });
      return;
    }
    if (!documentTitle.trim()) {
      wx.showToast({ title: '请输入单据标题', icon: 'none' });
      return;
    }
    if (documentTaxBasis && documentEditorType === 'RETURN_ORDER'
      && (documentSourceSaleLoading || documentSourceSaleIndex < 0)) {
      wx.showToast({ title: '请选择原销售单', icon: 'none' });
      return;
    }
    const taxPricing = documentTaxBasis ? inheritedReferences(documentTaxLines) : null;
    if (taxPricing && !inheritedPricing(documentColumns, documentRows, documentTaxLines, documentTaxBasis).complete) {
      wx.showToast({ title: '请核对单据商品数量', icon: 'none' });
      return;
    }
    if (taxPricing && documentEditorType === 'RETURN_ORDER') {
      taxPricing.sourceDocumentId = String(documentSourceSales[documentSourceSaleIndex].id);
    }
    const confirmed = await new Promise(resolve => {
      wx.showModal({
        title: `确认保存${documentEditorLabel}草稿`,
        content: `模板：${documentTemplates[documentTemplateIndex].name}\n保存后可继续编辑，提交并经需方确认后才会进入对账。`,
        success: result => resolve(!!result.confirm),
        fail: () => resolve(false)
      });
    });
    if (!confirmed) return;

    const { request } = require('../../utils/request');
    try {
      this.setData({ documentEditorSubmitting: true });
      wx.showLoading({ title: '创建中...' });
      await request({
        url: `/contracts/${this.data.contractId}/documents`,
        method: 'POST',
        data: {
          documentType: documentEditorType,
          templateId: documentTemplates[documentTemplateIndex].id,
          sourceType: documentTemplates[documentTemplateIndex].sourceType || 'TEMPLATE',
          content: {
            title: documentTitle.trim(),
            companyName: documentCompanyName.trim(),
            counterpartyName: documentCounterpartyName.trim(),
            contractNo: documentContractNo.trim(),
            date: documentDate,
            columns: documentColumns,
            rows: documentRows,
            rowTypes: documentRowTypes,
            blankRows: documentBlankRows,
            totalAmount: documentTotalAmount,
            ...(taxPricing ? { taxPricing } : {})
          }
        }
      });
      await this.loadBusinessDocuments(documentEditorType, true);
      this.setData({ showDocumentEditor: false });
      wx.showToast({ title: `${documentEditorLabel}草稿已保存`, icon: 'success' });
    } catch (error) {
      wx.showToast({ title: error.message || '单据生成失败', icon: 'none' });
    } finally {
      wx.hideLoading();
      this.setData({ documentEditorSubmitting: false });
    }
  },

  viewBusinessDocument(e) {
    return this.downloadBusinessDocumentFile(e.currentTarget.dataset.document, false);
  },

  downloadBusinessDocument(e) {
    return this.downloadBusinessDocumentFile(e.currentTarget.dataset.document, true);
  },

  async downloadBusinessDocumentFile(document, showDownloadedToast) {
    if (!document || !document.id || this._pdfPageUnloaded
      || this._businessDocumentDownloading || this.data.pdfLoading) return;
    this._businessDocumentDownloading = true;
    const label = document.documentType === 'RETURN_ORDER' ? '退货单' : '销售单';
    const safeNo = String(document.documentNo || document.id).replace(/[\\/:*?"<>|\r\n]/g, '_');
    const filePath = `${wx.env.USER_DATA_PATH}/${label}-${safeNo}.pdf`;
    try {
      wx.getFileSystemManager().unlinkSync(filePath);
    } catch (error) {
      // 首次生成时目标文件不存在。
    }
    wx.showLoading({ title: '下载PDF中...', mask: true });
    try {
      const result = await downloadApiFile(
        `/trade-documents/${document.id}/pdf-data`, filePath,
        { shouldContinue: () => !this._pdfPageUnloaded }
      );
      if (this._pdfPageUnloaded) return;
      if (showDownloadedToast) wx.showToast({ title: 'PDF已下载', icon: 'success' });
      this.openPdfDocument(result.filePath);
    } catch (error) {
      if (this._pdfPageUnloaded) return;
      wx.showToast({ title: error.message || 'PDF下载失败', icon: 'none' });
    } finally {
      this._businessDocumentDownloading = false;
      if (!this._pdfPageUnloaded) wx.hideLoading();
    }
  },

  openSalesOrderDetail(e) {
    const document = e.currentTarget.dataset.document;
    if (!document || !document.id) return;
    wx.navigateTo({
      url: `/pages/sales-order-detail/sales-order-detail?id=${document.id}&documentNo=${encodeURIComponent(document.documentNo || '')}`
    });
  },

  /* 列表项点击 → 显示详情面板 */
  onItemTap(e) {
    const { type, item } = e.currentTarget.dataset;
    if (type === '发票') {
      this.showInvoiceDetail(item);
    }
  },

  showInvoiceDetail(inv) {
    this.setData({
      showDetail: true,
      detailTitle: '发票详情',
      detailFields: [
        { label: '系统编号', value: inv.invoiceNo },
        { label: '发票类型', value: inv.type },
        { label: '开票状态', value: inv.status, highlight: true },
        { label: '发票金额', value: `¥${inv.amount}`, amount: true },
        { label: '税率', value: inv.taxRate },
        { label: '开票日期', value: inv.date || '--' }
      ]
    });
  },

  closeDetail() {
    this.setData({ showDetail: false, detailSteps: [] });
  },

  noop() {}
});
