// Shopify Admin API stays server-side. Never send its access token to the browser.
export const SHOPIFY_API_VERSION = '2026-10';

export class MerchandiseError extends Error {
  constructor(message: string, public status = 400, public uncertain = false) { super(message); }
}

export const operations = {
  products: `query MerchandiseProducts($query: String!, $after: String) {
    shop { currencyCode }
    productVariants(first: 30, after: $after, query: $query) {
      nodes { id displayName price availableForSale product { status } }
      pageInfo { hasNextPage endCursor }
    }
  }`,
  variants: `query MerchandiseVariants($ids: [ID!]!) {
    nodes(ids: $ids) { ... on ProductVariant { id availableForSale product { status } } }
  }`,
  calculate: `mutation MerchandiseQuote($input: DraftOrderInput!) {
    draftOrderCalculate(input: $input) {
      calculatedDraftOrder { totalPriceSet { presentmentMoney { amount currencyCode } } availableShippingRates { handle title price { amount currencyCode } } }
      userErrors { field message }
    }
  }`,
  create: `mutation MerchandiseCreate($input: DraftOrderInput!) {
    draftOrderCreate(input: $input) {
      draftOrder { id name invoiceUrl status totalPriceSet { presentmentMoney { amount currencyCode } } }
      userErrors { field message }
    }
  }`,
  invoice: `mutation MerchandiseInvoice($id: ID!, $email: EmailInput!) {
    draftOrderInvoiceSend(id: $id, email: $email) {
      draftOrder { id name invoiceUrl invoiceSentAt }
      userErrors { field message }
    }
  }`,
  list: `query MerchandiseOrders($query: String!, $after: String, $draftQuery: String!) {
    orders(first: 20, after: $after, query: $query, sortKey: CREATED_AT, reverse: true) {
      nodes { id name email cancelledAt displayFinancialStatus displayFulfillmentStatus totalPriceSet { presentmentMoney { amount currencyCode } } }
      pageInfo { hasNextPage endCursor }
    }
    draftOrders(first: 20, query: $draftQuery, sortKey: UPDATED_AT, reverse: true) {
      nodes { id name email status invoiceUrl totalPriceSet { presentmentMoney { amount currencyCode } } }
    }
  }`,
  order: `query MerchandiseOrder($id: ID!) {
    order(id: $id) {
      id name email cancelledAt displayFinancialStatus displayFulfillmentStatus
      totalPriceSet { presentmentMoney { amount currencyCode } }
      transactions(first: 100) { kind status }
      suggestedRefund(suggestFullRefund: true) {
        maximumRefundableSet { presentmentMoney { amount currencyCode } }
        suggestedTransactions { kind gateway maximumRefundableSet { presentmentMoney { amount currencyCode } } parentTransaction { id manualPaymentGateway } }
      }
    }
  }`,
  draft: `query MerchandiseDraft($id: ID!) {
    draftOrder(id: $id) { id email status tags invoiceUrl }
  }`,
  cancel: `mutation MerchandiseCancel($id: ID!, $reason: OrderCancelReason!, $restock: Boolean!, $refund: OrderCancelRefundMethodInput!, $note: String!) {
    orderCancel(orderId: $id, reason: $reason, restock: $restock, refundMethod: $refund, notifyCustomer: true, staffNote: $note) {
      job { id done }
      orderCancelUserErrors { field message code }
    }
  }`,
  refund: `mutation MerchandiseRefund($input: RefundInput!, $key: String!) {
    refundCreate(input: $input) @idempotent(key: $key) {
      refund { id transactions(first: 100) { nodes { id status kind } } }
      userErrors { field message }
    }
  }`,
  job: `query MerchandiseJob($id: ID!) { job(id: $id) { id done } }`,
  refundStatus: `query MerchandiseRefundStatus($id: ID!) {
    refund(id: $id) { id transactions(first: 100) { nodes { id status kind } } }
  }`
};

export function shopifyConfiguration() {
  const domain = process.env.SHOPIFY_STORE_DOMAIN?.trim().toLowerCase();
  const token = process.env.SHOPIFY_ADMIN_ACCESS_TOKEN?.trim();
  if (!domain || !/^[a-z0-9][a-z0-9-]*\.myshopify\.com$/.test(domain) || !token) {
    throw new MerchandiseError('Shopify order management is not configured. Ask an administrator to connect the store.', 503);
  }
  return { domain, token };
}

export type ShopifyCall = (query: string, variables?: Record<string, unknown>) => Promise<any>;

export const shopifyAdmin: ShopifyCall = async (query, variables = {}) => {
  const { domain, token } = shopifyConfiguration();
  const mutation = query.trimStart().startsWith('mutation') && !query.includes('draftOrderCalculate');
  let response: Response;
  try {
    response = await fetch(`https://${domain}/admin/api/${SHOPIFY_API_VERSION}/graphql.json`, {
      method: 'POST', redirect: 'error', cache: 'no-store', signal: AbortSignal.timeout(20000),
      headers: { 'Content-Type': 'application/json', 'X-Shopify-Access-Token': token },
      body: JSON.stringify({ query, variables })
    });
  } catch {
    throw new MerchandiseError(mutation ? 'Shopify did not confirm the result. Check the operation history before trying again.' : 'Shopify is temporarily unavailable.', 502, mutation);
  }
  if (!response.ok) throw new MerchandiseError(`Shopify request failed (${response.status}).${mutation ? ' Check the operation history before retrying.' : ''}`, 502, mutation);
  let payload: any;
  try { payload = await response.json(); }
  catch { throw new MerchandiseError('Shopify returned an unreadable response. Check the operation history.', 502, mutation); }
  if (payload.errors?.length || !payload.data) {
    // Do not expose upstream debug data, customer details, or credentials.
    throw new MerchandiseError('Shopify could not complete this request. Check the app permissions and operation history.', 502, mutation);
  }
  return payload.data;
};

export function mutationResult(payload: any, field: string) {
  const result = payload[field];
  if (!result) throw new MerchandiseError('Shopify did not confirm the result. Ask an administrator to reconcile this operation.', 502, true);
  const errors = result.userErrors ?? result.orderCancelUserErrors ?? [];
  if (errors.length) {
    const mayHaveApplied = Boolean(result.refund?.id || result.draftOrder?.id || result.job?.id);
    throw new MerchandiseError(errors.map((e: any) => String(e.message).slice(0, 300)).join(' ').slice(0, 1200), 422, mayHaveApplied);
  }
  return result;
}

export function ownsMerchandise(resource: any, email: string) {
  return typeof resource?.email === 'string' && resource.email.trim().toLowerCase() === email.trim().toLowerCase();
}

export function currencyDecimals(currency: string) {
  if (!/^[A-Z]{3}$/.test(currency)) throw new MerchandiseError('Invalid currency.');
  return new Intl.NumberFormat('en', { style: 'currency', currency }).resolvedOptions().maximumFractionDigits;
}

export function moneyUnits(amount: unknown, currency: string): bigint {
  const decimals = currencyDecimals(currency);
  if (typeof amount !== 'string' || !/^\d{1,10}(\.\d{1,6})?$/.test(amount)) throw new MerchandiseError('Enter a valid monetary amount.');
  const [whole, fraction = ''] = amount.split('.');
  if (fraction.slice(decimals).replace(/0/g, '')) throw new MerchandiseError(`Use no more than ${decimals} decimal places for ${currency}.`);
  return BigInt(whole) * 10n ** BigInt(decimals) + BigInt(fraction.slice(0, decimals).padEnd(decimals, '0') || '0');
}

export function unitsMoney(units: bigint, currency: string) {
  const decimals = currencyDecimals(currency);
  const value = units.toString().padStart(decimals + 1, '0');
  return decimals ? `${value.slice(0, -decimals)}.${value.slice(-decimals)}` : value;
}

// Allocate a monetary refund only to original, non-manual payment transactions.
// No inventory is restocked by a monetary refund. Physical returns are a separate workflow.
export function refundTransactions(order: any, amount: string, currency: string) {
  const suggested = order.suggestedRefund;
  const maximum = suggested?.maximumRefundableSet?.presentmentMoney;
  if (!maximum || maximum.currencyCode !== currency) throw new MerchandiseError('Refresh the order: its refund currency changed.', 409);
  let remaining = moneyUnits(amount, currency);
  if (remaining <= 0n || remaining > moneyUnits(maximum.amount, currency)) throw new MerchandiseError('Refund must be positive and no greater than the remaining refundable balance.');
  const transactions: any[] = [];
  for (const candidate of suggested.suggestedTransactions ?? []) {
    if (candidate.kind !== 'REFUND' || !candidate.parentTransaction?.id || candidate.parentTransaction.manualPaymentGateway || !candidate.gateway) continue;
    const money = candidate.maximumRefundableSet?.presentmentMoney;
    if (!money || money.currencyCode !== currency) continue;
    const available = moneyUnits(money.amount, currency);
    const allocated = available < remaining ? available : remaining;
    if (allocated > 0n) transactions.push({ orderId: order.id, parentId: candidate.parentTransaction.id, gateway: candidate.gateway, kind: 'REFUND', amount: unitsMoney(allocated, currency) });
    remaining -= allocated;
    if (!remaining) return transactions;
  }
  throw new MerchandiseError('This amount cannot be refunded automatically to the original payment methods. Review it in Shopify Admin.', 422);
}

export function refundOutcome(refund: any) {
  const transactions = refund?.transactions?.nodes ?? [];
  if (!transactions.length) return 'submitted';
  if (transactions.some((t: any) => ['FAILURE', 'ERROR'].includes(t.status))) return 'review';
  return transactions.every((t: any) => t.status === 'SUCCESS') ? 'succeeded' : 'submitted';
}
