import React, { useEffect, useRef, useState } from 'react';
import { getSupabaseClient } from '../services/supabase';

type Money = { amount: string; currencyCode: string };
type Variant = { id: string; displayName: string; price: string; availableForSale: boolean };
type CartItem = Variant & { quantity: number };
type Address = { firstName: string; lastName: string; address1: string; address2: string; city: string; province: string; zip: string; countryCode: string };
type Order = { id: string; name: string; cancelledAt: string | null; displayFinancialStatus: string; displayFulfillmentStatus: string; totalPriceSet: { presentmentMoney: Money } };
type Draft = { id: string; name: string; status: string; invoiceUrl?: string; totalPriceSet?: { presentmentMoney: Money } };
type History = { id: string; action: string; state: string; resource_key: string; result: any; created_at: string };
const inputClass = 'mt-1 w-full rounded-lg border border-slate-600 bg-slate-950 px-3 py-2 text-sm text-white';
const buttonClass = 'min-h-11 rounded-lg bg-violet-600 px-4 py-2 text-sm font-semibold text-white disabled:opacity-50';
const moneyText = (money?: Money) => money ? `${money.amount} ${money.currencyCode}` : 'Unavailable';
const statusText = (value: string) => value.replace(/_/g, ' ').toLowerCase();
function paymentLink(value?: string) {
  try { const url = new URL(value || ''); return url.protocol === 'https:' && !url.username && !url.password ? url.href : null; } catch { return null; }
}

export default function CustomerMerchandise({ userId, email, onActivityChanged }: { userId: string; email: string; onActivityChanged?: () => void }) {
  const [orders, setOrders] = useState<Order[]>([]);
  const [drafts, setDrafts] = useState<Draft[]>([]);
  const [history, setHistory] = useState<History[]>([]);
  const [products, setProducts] = useState<Variant[]>([]);
  const [productCurrency, setProductCurrency] = useState('');
  const [search, setSearch] = useState('');
  const [productCursor, setProductCursor] = useState<string | null>(null);
  const [orderCursor, setOrderCursor] = useState<string | null>(null);
  const [cart, setCart] = useState<CartItem[]>([]);
  const [address, setAddress] = useState<Address>({ firstName: '', lastName: '', address1: '', address2: '', city: '', province: '', zip: '', countryCode: 'GB' });
  const [note, setNote] = useState('');
  const [rates, setRates] = useState<{ handle: string; title: string; price: Money }[]>([]);
  const [shippingRateHandle, setShippingRateHandle] = useState('');
  const [quote, setQuote] = useState<Money | null>(null);
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(true);
  const [message, setMessage] = useState('');
  const [action, setAction] = useState<{ type: 'cancel' | 'refund'; order: any } | null>(null);
  const [reason, setReason] = useState('CUSTOMER');
  const [actionNote, setActionNote] = useState('');
  const [refundAmount, setRefundAmount] = useState('');
  const [cancelRefund, setCancelRefund] = useState(true);
  const [restock, setRestock] = useState(false);
  const [confirmed, setConfirmed] = useState(false);
  const active = useRef(true);

  const api = async (path = '', body?: unknown) => {
    const client = getSupabaseClient();
    const { data } = client ? await client.auth.getSession() : { data: { session: null } };
    if (!data.session?.access_token) throw new Error('Please sign in to manage merchandise.');
    const response = await fetch(`/api/v1/admin/crm/users/${userId}/merchandise${path}`, {
      method: body === undefined ? 'GET' : 'POST', cache: 'no-store',
      headers: { Authorization: `Bearer ${data.session.access_token}`, 'Content-Type': 'application/json' },
      ...(body !== undefined ? { body: JSON.stringify(body) } : {})
    });
    const result = await response.json();
    if (!response.ok) {
      const error = new Error(`${result.error || 'Merchandise request failed.'}${result.operationId ? ` Operation: ${result.operationId}.` : ''}`) as Error & { result?: any };
      error.result = result; throw error;
    }
    return result;
  };

  const refresh = async (after?: string) => {
    const data = await api(after ? `?after=${encodeURIComponent(after)}` : '');
    if (!active.current) return;
    setOrders(previous => after ? [...previous, ...data.orders.filter((o: Order) => !previous.some(p => p.id === o.id))] : data.orders);
    setDrafts(data.drafts); setHistory(data.history);
    for (const key of Object.keys(sessionStorage)) {
      if (!key.startsWith(`q-merch-intent:${userId}:`)) continue;
      try {
        const intent = JSON.parse(sessionStorage.getItem(key) || '{}');
        if (data.history.some((op: History) => op.id === intent.requestId && ['succeeded', 'failed', 'submitted'].includes(op.state))) sessionStorage.removeItem(key);
      } catch { /* A corrupt entry must not interfere with loading order history. */ }
    }
    setOrderCursor(data.pageInfo.hasNextPage ? data.pageInfo.endCursor : null);
  };
  const findProducts = async (after?: string) => {
    const data = await api(`/products?q=${encodeURIComponent(search)}${after ? `&after=${encodeURIComponent(after)}` : ''}`);
    if (!active.current) return;
    setProducts(previous => after ? [...previous, ...data.products.filter((p: Variant) => !previous.some(v => v.id === p.id))] : data.products);
    setProductCurrency(data.currency); setProductCursor(data.pageInfo.hasNextPage ? data.pageInfo.endCursor : null);
  };
  useEffect(() => {
    active.current = true;
    Promise.allSettled([refresh(), findProducts()]).then(results => {
      if (!active.current) return;
      const failed = results.find(r => r.status === 'rejected');
      if (failed?.status === 'rejected') setMessage(failed.reason.message);
      setLoading(false);
    });
    return () => { active.current = false; };
  }, [userId]);

  const run = async (task: () => Promise<void>) => {
    setBusy(true); setMessage('');
    try { await task(); } catch (error: any) { if (active.current) setMessage(error.message || 'Request failed. Refresh the operation history before retrying.'); }
    finally { if (active.current) setBusy(false); }
  };
  const mutate = async (path: string, body: any, resource = '') => {
    // Retain an opaque intent across tab changes/reloads after a lost response. No address,
    // customer email, checkout URL or order contents are put in browser storage.
    const key = `q-merch-intent:${userId}:${path}:${resource}`;
    const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(JSON.stringify(body)));
    const fingerprint = Array.from(new Uint8Array(digest), b => b.toString(16).padStart(2, '0')).join('');
    const stored = sessionStorage.getItem(key);
    const intent = stored ? JSON.parse(stored) : { requestId: crypto.randomUUID(), fingerprint };
    if (intent.fingerprint !== fingerprint) throw new Error('An earlier request has an unconfirmed result. Refresh the history and resolve it before changing this action.');
    sessionStorage.setItem(key, JSON.stringify(intent));
    try {
      const result = await api(path, { ...body, requestId: intent.requestId });
      sessionStorage.removeItem(key);
      onActivityChanged?.();
      return result;
    } catch (error: any) {
      if (error.result?.state === 'failed' || (error.result && !error.result.operationId && !error.result.uncertain)) sessionStorage.removeItem(key);
      throw error;
    }
  };
  const invalidate = () => { setQuote(null); setRates([]); setShippingRateHandle(''); };
  const basket = () => ({ lineItems: cart.map(({ id, quantity }) => ({ variantId: id, quantity })), shippingAddress: address, note });
  const blocked = (id: string) => history.some(op => op.resource_key === id && ['pending', 'submitted', 'unknown', 'review'].includes(op.state));

  const prepareAction = (type: 'cancel' | 'refund', orderId: string) => run(async () => {
    const data = await api(`/order?orderId=${encodeURIComponent(orderId)}`);
    setAction({ type, order: data.order }); setActionNote(''); setConfirmed(false); setRestock(false); setCancelRefund(true); setReason('CUSTOMER'); setRefundAmount(data.order.maximumRefund?.amount || '');
  });

  return <section className="mt-4 space-y-5 text-slate-200" aria-label="Q merchandise orders">
    <div className="flex flex-wrap items-center justify-between gap-3"><div><h3 className="text-lg font-bold text-white">Q Merchandise · Shopify</h3><p className="text-sm text-slate-400">Create a customer checkout link, send an invoice, or manage an existing order.</p></div><button className={buttonClass} disabled={busy || loading} onClick={() => void run(async () => { await refresh(); setMessage('Order history refreshed.'); })}>Refresh orders and status</button></div>
    {message && <p role="status" className="rounded-lg border border-violet-400/40 bg-violet-500/10 p-3 text-sm">{message}</p>}
    {loading ? <p role="status">Loading merchandise…</p> : <>
      <details className="rounded-xl border border-slate-700 p-4">
        <summary className="cursor-pointer font-bold text-white">Create merchandise order</summary>
        <fieldset disabled={busy} className="mt-4 space-y-4 disabled:opacity-60">
          <p className="text-sm">Checkout email: <strong>{email}</strong>. Payment is collected by Shopify. Do not enter card details in the CRM.</p>
          <form className="flex flex-wrap items-end gap-2" onSubmit={event => { event.preventDefault(); void run(() => findProducts()); }}><label className="flex-1 text-sm">Find product or SKU<input className={inputClass} value={search} maxLength={100} onChange={event => setSearch(event.target.value)} /></label><button className={buttonClass} type="submit">Search products</button></form>
          <div className="max-h-64 space-y-2 overflow-y-auto">{products.map(product => <div key={product.id} className="flex items-center justify-between gap-3 rounded-lg bg-slate-800 p-3 text-sm"><span>{product.displayName} · {product.price} {productCurrency}{!product.availableForSale && ' · unavailable'}</span><button type="button" className={buttonClass} disabled={!product.availableForSale || cart.some(i => i.id === product.id) || cart.length >= 20} onClick={() => { setCart([...cart, { ...product, quantity: 1 }]); invalidate(); }}>Add</button></div>)}{!products.length && <p className="text-sm text-slate-400">No products found.</p>}</div>
          {productCursor && <button className={buttonClass} onClick={() => void run(() => findProducts(productCursor))}>Load more products</button>}
          <h4 className="font-bold">Basket</h4>{!cart.length && <p className="text-sm text-slate-400">Add products to start an order.</p>}
          {cart.map(item => <div key={item.id} className="flex flex-wrap items-end gap-3 text-sm"><span className="flex-1">{item.displayName}</span><label>Quantity<input type="number" min={1} max={50} className={`${inputClass} max-w-24`} value={item.quantity} onChange={event => { setCart(cart.map(i => i.id === item.id ? { ...i, quantity: Number(event.target.value) } : i)); invalidate(); }} /></label><button type="button" className="min-h-11 px-3 text-rose-300" onClick={() => { setCart(cart.filter(i => i.id !== item.id)); invalidate(); }}>Remove</button></div>)}
          <div className="grid gap-3 sm:grid-cols-2">{Object.entries({ firstName: 'First name', lastName: 'Last name', address1: 'Street address', address2: 'Address line 2 (optional)', city: 'City', province: 'County / state / province', zip: 'Postcode / ZIP', countryCode: 'Country code (GB, US, etc.)' }).map(([key, label]) => <label key={key} className="text-sm">{label}<input className={inputClass} value={address[key as keyof Address]} maxLength={key === 'countryCode' ? 2 : 160} onChange={event => { setAddress({ ...address, [key]: key === 'countryCode' ? event.target.value.toUpperCase() : event.target.value }); invalidate(); }} /></label>)}</div>
          <label className="block text-sm">Internal order note (optional)<input className={inputClass} maxLength={255} value={note} onChange={event => { setNote(event.target.value); invalidate(); }} /></label>
          <button className={buttonClass} disabled={!cart.length} onClick={() => void run(async () => { const data = await api('/quote', basket()); setRates(data.rates); setShippingRateHandle(''); setQuote(null); setMessage('Choose a shipping option, then calculate the total.'); })}>Get shipping options</button>
          {rates.length > 0 && <div className="space-y-3"><label className="block text-sm">Shipping<select className={inputClass} value={shippingRateHandle} onChange={event => { setShippingRateHandle(event.target.value); setQuote(null); }}><option value="">Choose shipping</option>{rates.map(rate => <option key={rate.handle} value={rate.handle}>{rate.title} · {moneyText(rate.price)}</option>)}</select></label><button className={buttonClass} disabled={!shippingRateHandle} onClick={() => void run(async () => { const data = await api('/quote', { ...basket(), shippingRateHandle }); setQuote(data.total); })}>Calculate total</button></div>}
          {quote && <div className="rounded-xl border border-emerald-600 p-4"><p className="font-bold">Total including quoted shipping and tax: {moneyText(quote)}</p><p className="mt-1 text-sm text-slate-300">Creates an unpaid draft. The customer reviews the final checkout total before paying. Inventory is not reserved.</p><button className={`${buttonClass} mt-3`} onClick={() => void run(async () => {
            const result = await mutate('/drafts', { ...basket(), shippingRateHandle, expectedTotal: quote.amount, currency: quote.currencyCode });
            setCart([]); invalidate();
            setDrafts(previous => [result.draft, ...previous.filter(draft => draft.id !== result.draft.id)]);
            setMessage(`Draft ${result.draft.name} created. Review it below, then copy the payment link or send the invoice.`);
            try { await refresh(); } catch { setMessage(`Draft ${result.draft.name} was created. Its payment link is available below; do not create it again.`); }
            // Shopify search indexing can lag behind the creation response.
            setDrafts(previous => [result.draft, ...previous.filter(draft => draft.id !== result.draft.id)]);
          })}>Create unpaid order and payment link</button></div>}
        </fieldset>
      </details>

      <div className="rounded-xl border border-slate-700 p-4"><h4 className="font-bold text-white">Recent customer drafts</h4><p className="mt-1 text-xs text-slate-400">Up to 20 recent drafts created for this customer through Q CRM.</p><div className="mt-3 space-y-3">{drafts.map(draft => { const link = paymentLink(draft.invoiceUrl); return <div key={draft.id} className="rounded-lg bg-slate-800 p-3"><p className="font-semibold">{draft.name} · {statusText(draft.status)} · {moneyText(draft.totalPriceSet?.presentmentMoney)}</p>{draft.status !== 'COMPLETED' && <div className="mt-2 flex flex-wrap gap-2">{link && <><a href={link} target="_blank" rel="noopener noreferrer" className={buttonClass}>Review checkout</a><button className={buttonClass} disabled={busy} onClick={() => void run(async () => { await navigator.clipboard.writeText(link); setMessage('Secure payment link copied.'); })}>Copy payment link</button></>}<button className={buttonClass} disabled={busy || blocked(draft.id)} onClick={() => void run(async () => { await mutate('/invoice', { draftId: draft.id }, draft.id); setMessage(`Shopify confirmed the invoice was sent to ${email}.`); await refresh(); })}>Send Shopify invoice</button></div>}</div>; })}{!drafts.length && <p className="text-sm text-slate-400">No CRM-created drafts found.</p>}</div></div>

      <div className="rounded-xl border border-slate-700 p-4"><h4 className="font-bold text-white">Customer orders</h4><div className="mt-3 space-y-3">{orders.map(order => <div key={order.id} className="rounded-lg bg-slate-800 p-3"><p className="font-semibold">{order.name} · {moneyText(order.totalPriceSet.presentmentMoney)}</p><p className="mt-1 text-sm">{statusText(order.displayFinancialStatus)} · {statusText(order.displayFulfillmentStatus)}{order.cancelledAt && ' · cancelled'}</p><div className="mt-3 flex flex-wrap gap-2"><button className={buttonClass} disabled={busy || blocked(order.id) || Boolean(order.cancelledAt)} onClick={() => void prepareAction('cancel', order.id)}>Cancel order</button><button className={buttonClass} disabled={busy || blocked(order.id)} onClick={() => void prepareAction('refund', order.id)}>Refund payment</button></div>{blocked(order.id) && <p className="mt-2 text-sm text-amber-200">An operation is pending or needs review. Refresh status before making another change.</p>}</div>)}{!orders.length && <p className="text-sm text-slate-400">No matching orders found.</p>}</div>{orderCursor && <button className={`${buttonClass} mt-3`} disabled={busy} onClick={() => void run(() => refresh(orderCursor))}>Load older orders</button>}</div>

      {action && <form aria-label={`${action.type === 'cancel' ? 'Cancel' : 'Refund'} ${action.order.name}`} className="rounded-xl border border-amber-500 p-4" onSubmit={event => { event.preventDefault(); void run(async () => {
        const result = action.type === 'cancel'
          ? await mutate('/cancel', { orderId: action.order.id, reason, restock, refund: cancelRefund, note: actionNote, confirmed }, action.order.id)
          : await mutate('/refund', { orderId: action.order.id, amount: refundAmount, currency: action.order.maximumRefund?.currencyCode, note: actionNote, confirmed }, action.order.id);
        setAction(null); setMessage(`${result.message || 'Operation recorded.'} Status: ${statusText(result.state)}.`); await refresh();
      }); }}><fieldset disabled={busy} className="space-y-3"><legend className="font-bold text-white">{action.type === 'cancel' ? 'Cancel order' : 'Refund payment'} · {action.order.name}</legend>
        {action.type === 'cancel' ? <><p className="text-sm text-amber-100">Cancellation is irreversible. Check supplier production first: cancelling in Shopify may not stop an item already in production. Shopify will notify the customer.</p><label className="block text-sm">Cancellation reason<select className={inputClass} value={reason} onChange={event => setReason(event.target.value)}>{['CUSTOMER', 'DECLINED', 'FRAUD', 'INVENTORY', 'OTHER', 'STAFF'].map(value => <option key={value} value={value}>{statusText(value)}</option>)}</select></label><label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={cancelRefund} onChange={event => setCancelRefund(event.target.checked)} />Refund paid amounts to original payment methods</label><label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={restock} onChange={event => setRestock(event.target.checked)} />Restock inventory committed to this order</label><p className="text-xs text-slate-400">Payment authorisations may be voided even when the refund option is unchecked.</p></> : <><p className="text-sm">Remaining refundable balance: {moneyText(action.order.maximumRefund)}. Refunds go to the original supported payment methods. No stock is restocked and no physical return is created.</p><label className="block text-sm">Refund amount ({action.order.maximumRefund?.currencyCode || 'unavailable'})<input required inputMode="decimal" className={inputClass} value={refundAmount} onChange={event => setRefundAmount(event.target.value)} /></label></>}
        <label className="block text-sm">Internal reason / note<input required maxLength={255} className={inputClass} value={actionNote} onChange={event => setActionNote(event.target.value)} /></label>
        <label className="flex items-start gap-2 text-sm"><input type="checkbox" checked={confirmed} onChange={event => setConfirmed(event.target.checked)} />{action.type === 'cancel' ? 'I have checked fulfilment and supplier production and confirm these cancellation, refund and stock choices.' : `I confirm a refund of ${refundAmount || '0'} ${action.order.maximumRefund?.currencyCode || ''} for this customer under Q policy.`}</label>
        <div className="flex gap-2"><button type="submit" className={buttonClass} disabled={!confirmed || !actionNote.trim() || (action.type === 'refund' && !action.order.maximumRefund)}>Confirm {action.type === 'cancel' ? 'cancellation' : 'refund'}</button><button type="button" className="min-h-11 px-4" onClick={() => setAction(null)}>Back</button></div>
      </fieldset></form>}

      <details className="rounded-xl border border-slate-700 p-4" open={history.some(op => ['unknown', 'review', 'pending', 'submitted'].includes(op.state))}><summary className="cursor-pointer font-bold">Merchandise operation history</summary><p className="mt-2 text-sm text-slate-400">Submitted means Shopify is still processing. Unknown, review, or a long-running pending operation requires administrator reconciliation before another action on that order.</p><div className="mt-3 space-y-2">{history.map(op => <div key={op.id} className="rounded-lg bg-slate-800 p-3 text-sm"><p>{statusText(op.action)} · <strong>{statusText(op.state)}</strong> · {new Date(op.created_at).toLocaleString()}</p>{op.result?.error && <p className="mt-1 text-amber-200">{op.result.error}</p>}<p className="mt-1 break-all text-xs text-slate-400">Reference: {op.id}</p></div>)}{!history.length && <p className="text-sm text-slate-400">No agent merchandise actions yet.</p>}</div></details>
    </>}
  </section>;
}
