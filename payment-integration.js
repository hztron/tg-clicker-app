/*
 * Telegram Stars payment integration for index.html.
 * Load this file after the existing inline application script:
 * <script src="./payment-integration.js"></script>
 *
 * Requires the Cloudflare Worker routes /api/invoice and /api/status/:payload.
 * The app must be opened inside Telegram; sandbox mode intentionally cannot pay.
 */
(() => {
  'use strict';

  const WORKER_URL = 'https://tg-clicker-stars.hztron100.workers.dev';
  const tgApp = window.Telegram?.WebApp;
  const paymentLocks = new Set();
  const grantedPayloads = new Set(
    JSON.parse(localStorage.getItem('tg_clicker_granted_payments') || '[]')
  );

  async function createInvoice(product) {
    const userId = tgApp?.initDataUnsafe?.user?.id;
    if (!tgApp || !tgApp.initData || !Number.isInteger(userId)) {
      throw new Error('Откройте приложение через Telegram, чтобы оплатить Stars.');
    }

    const response = await fetch(`${WORKER_URL}/api/invoice`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        sku: product.sku,
        title: product.title,
        priceStars: product.priceStars,
        userId
      })
    });
    const result = await response.json();
    if (!response.ok || !result.ok || !result.invoiceUrl || !result.payload) {
      throw new Error(result.error || 'Не удалось создать счёт Telegram Stars.');
    }
    return result;
  }

  function openTelegramInvoice(invoiceUrl) {
    return new Promise((resolve, reject) => {
      if (!tgApp?.openInvoice) {
        reject(new Error('Telegram WebApp не поддерживает открытие счёта.'));
        return;
      }
      try {
        tgApp.openInvoice(invoiceUrl, (status) => resolve(status));
      } catch (error) {
        reject(error);
      }
    });
  }

  async function waitForPaidStatus(payload) {
    const deadline = Date.now() + 30000;
    while (Date.now() < deadline) {
      const response = await fetch(
        `${WORKER_URL}/api/status/${encodeURIComponent(payload)}`,
        { cache: 'no-store' }
      );
      const result = await response.json();
      if (result.status === 'paid') return result;
      if (!response.ok && response.status !== 404) {
        throw new Error(result.error || 'Не удалось проверить статус платежа.');
      }
      await new Promise((resolve) => setTimeout(resolve, 1500));
    }
    throw new Error('Платёж пока не подтверждён сервером. Проверьте покупки позже.');
  }

  function grantPaidProduct(product, payload) {
    if (grantedPayloads.has(payload)) return false;
    product.grant(state);
    grantedPayloads.add(payload);
    localStorage.setItem(
      'tg_clicker_granted_payments',
      JSON.stringify([...grantedPayloads])
    );
    updateUI();
    saveState();
    playSound('buy');
    triggerHaptic('success');
    showToast(`✅ Куплено: ${product.title}`, 'success');
    logEvent('Telegram Stars', `Подтверждена покупка ${product.sku}`);
    return true;
  }

  async function payProduct(product) {
    const request = await createInvoice(product);
    const invoiceStatus = await openTelegramInvoice(request.invoiceUrl);

    if (invoiceStatus === 'cancelled') return { status: 'cancelled' };
    if (invoiceStatus === 'failed') return { status: 'failed' };
    if (invoiceStatus !== 'paid') return { status: 'pending' };

    const paymentStatus = await waitForPaidStatus(request.payload);
    if (paymentStatus.firstClaim) {
      grantPaidProduct(product, request.payload);
    } else {
      logEvent('Telegram Stars', 'Платёж подтверждён, но этот счёт уже был обработан.');
    }
    return { status: 'paid', payload: request.payload };
  }

  window.handleStarsPurchase = async function handleStarsPurchase(sku) {
    if (paymentLocks.has(sku)) return;
    const product = CATALOG.starsProducts.find((item) => item.sku === sku);
    if (!product) return;

    paymentLocks.add(sku);
    try {
      logEvent('PaymentAdapter', `Создание реального счёта: ${sku}`);
      const result = await payProduct(product);
      if (result.status === 'cancelled') {
        showToast('Оплата отменена.', 'warning');
      } else if (result.status === 'pending') {
        showToast('Платёж ожидает подтверждения Telegram.', 'info');
      } else if (result.status === 'failed') {
        showToast('Telegram не завершил оплату.', 'error');
      }
    } catch (error) {
      logEvent('Telegram Stars Error', error.message || String(error));
      showToast(error.message || 'Ошибка оплаты Stars.', 'error');
    } finally {
      paymentLocks.delete(sku);
    }
  };

  window.handleCasinoSpin = async function handleCasinoSpin(mode) {
    if (isSpinning) return;
    if (mode === 'ad') {
      const adResult = await AdAdapter.showRewarded('casino_spin');
      if (adResult.rewarded) runCasinoWheel('ad');
      return;
    }
    if (mode !== 'stars') return;

    const product = {
      sku: 'casino_vip_spin',
      title: 'VIP Спин в Рулетке',
      priceStars: CATALOG.casinoSpinPriceStars,
      grant() {}
    };

    if (paymentLocks.has(product.sku)) return;
    paymentLocks.add(product.sku);
    try {
      const result = await payProduct(product);
      if (result.status === 'paid') {
        runCasinoWheel('stars');
      } else if (result.status === 'cancelled') {
        showToast('Оплата VIP-спина отменена.', 'warning');
      } else {
        showToast('VIP-спин не оплачен или ожидает подтверждения.', 'error');
      }
    } catch (error) {
      logEvent('Telegram Stars Error', error.message || String(error));
      showToast(error.message || 'Ошибка оплаты VIP-спина.', 'error');
    } finally {
      paymentLocks.delete(product.sku);
    }
  };

  const mockControl = document.getElementById('mock-tx-outcome');
  if (mockControl) {
    const mockLabel = mockControl.previousElementSibling;
    if (mockLabel) mockLabel.textContent = 'Реальные оплаты:';
    mockControl.remove();
  }

  logEvent('Telegram Stars', 'Реальная оплата подключена; тестовый сценарий отключён.');
})();
