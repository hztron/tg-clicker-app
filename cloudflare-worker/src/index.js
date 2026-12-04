export default {
  async fetch(request, env) {
    const url = new URL(request.url);

    if (url.pathname === '/health') {
      return json({ ok: true, service: 'tg-clicker-stars' });
    }

    if (url.pathname === '/api/webhook' && request.method === 'POST') {
      const update = await request.json();

      if (update.pre_checkout_query) {
        const query = update.pre_checkout_query;
        const payload = query.invoice_payload;
        const price = query.total_amount;

        if (!payload || !payload.startsWith('tg_clicker:')) {
          return botAnswer(env, 'answerPreCheckoutQuery', {
            pre_checkout_query_id: query.id,
            ok: false,
            error_message: 'Неизвестный товар'
          });
        }

        const invoice = await env.PAYMENTS_KV.get(`invoice:${payload}`, { type: 'json' });
        if (!invoice || invoice.status !== 'created' || invoice.amount !== price) {
          return botAnswer(env, 'answerPreCheckoutQuery', {
            pre_checkout_query_id: query.id,
            ok: false,
            error_message: 'Счёт недействителен'
          });
        }

        if (invoice.userId !== query.from.id) {
          return botAnswer(env, 'answerPreCheckoutQuery', {
            pre_checkout_query_id: query.id,
            ok: false,
            error_message: 'Неверный пользователь'
          });
        }

        return botAnswer(env, 'answerPreCheckoutQuery', {
          pre_checkout_query_id: query.id,
          ok: true
        });
      }

      if (update.message?.successful_payment) {
        const payment = update.message.successful_payment;
        const payload = payment.invoice_payload;
        const key = `invoice:${payload}`;

        const invoice = await env.PAYMENTS_KV.get(key, { type: 'json' });
        if (!invoice) return json({ ok: true, ignored: 'unknown_payload' });

        if (invoice.status === 'paid') {
          return json({ ok: true, ignored: 'already_paid' });
        }

        await env.PAYMENTS_KV.put(key, JSON.stringify({
          ...invoice,
          status: 'paid',
          telegramPaymentChargeId: payment.telegram_payment_charge_id,
          providerPaymentChargeId: payment.provider_payment_charge_id,
          paidAt: new Date().toISOString()
        }), { expirationTtl: 60 * 60 * 24 * 365 });

        await env.PAYMENTS_KV.put(`claimed:${payload}`, '1', {
          expirationTtl: 60 * 60 * 24 * 365
        });

        return json({ ok: true, paid: payload });
      }

      return json({ ok: true });
    }

    if (url.pathname === '/api/invoice' && request.method === 'POST') {
      if (!env.BOT_TOKEN) return json({ ok: false, error: 'BOT_TOKEN is missing' }, 500);

      const body = await request.json();
      const sku = String(body.sku || '');
      const title = String(body.title || 'Покупка');
      const price = Number(body.priceStars);
      const userId = Number(body.userId);

      const catalog = {
        chest_5k: { title: 'Сундук Монет (+5,000)', price: 10 },
        gold_finger: { title: 'Золотой Палец (+5 за клик)', price: 25 },
        vip_sub: { title: 'VIP Статус', price: 50 },
        casino_vip_spin: { title: 'VIP Спин в Рулетке', price: 15 }
      };

      const product = catalog[sku];
      if (!product || product.price !== price || !Number.isInteger(userId)) {
        return json({ ok: false, error: 'Invalid product or user' }, 400);
      }

      const payload = `tg_clicker:${sku}:${crypto.randomUUID()}`;
      await env.PAYMENTS_KV.put(`invoice:${payload}`, JSON.stringify({
        payload,
        sku,
        title: product.title,
        amount: product.price,
        userId,
        status: 'created',
        createdAt: new Date().toISOString()
      }), { expirationTtl: 60 * 60 * 24 });

      const telegramResponse = await fetch(`https://api.telegram.org/bot${env.BOT_TOKEN}/createInvoiceLink`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          title: product.title,
          description: `Покупка ${product.title} в TG Clicker`,
          payload,
          currency: 'XTR',
          prices: [{ label: product.title, amount: product.price }]
        })
      });

      const telegramJson = await telegramResponse.json();
      if (!telegramJson.ok) {
        return json({ ok: false, error: telegramJson.description || 'Telegram API error' }, 502);
      }

      return json({ ok: true, invoiceUrl: telegramJson.result, payload });
    }

    if (url.pathname.startsWith('/api/status/') && request.method === 'GET') {
      const payload = decodeURIComponent(url.pathname.slice('/api/status/'.length));
      const invoice = await env.PAYMENTS_KV.get(`invoice:${payload}`, { type: 'json' });
      if (!invoice) return json({ ok: false, error: 'Not found' }, 404);

      const claimed = await env.PAYMENTS_KV.get(`claimed:${payload}`);
      if (invoice.status === 'paid' && !claimed) {
        await env.PAYMENTS_KV.put(`claimed:${payload}`, '1', { expirationTtl: 60 * 60 * 24 * 365 });
      }

      return json({
        ok: true,
        status: invoice.status,
        sku: invoice.sku,
        payload,
        firstClaim: invoice.status === 'paid' && !claimed
      });
    }

    return json({ ok: false, error: 'Not found' }, 404);
  }
};

async function botAnswer(env, method, body) {
  const response = await fetch(`https://api.telegram.org/bot${env.BOT_TOKEN}/${method}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body)
  });
  const data = await response.json();
  return json(data);
}

function json(value, status = 200) {
  return new Response(JSON.stringify(value), {
    status,
    headers: {
      'content-type': 'application/json; charset=utf-8',
      'access-control-allow-origin': 'https://hztron.github.io',
      'access-control-allow-methods': 'POST, GET, OPTIONS',
      'access-control-allow-headers': 'content-type'
    }
  });
}
