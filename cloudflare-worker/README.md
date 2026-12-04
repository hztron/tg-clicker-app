# Telegram Stars Worker

Этот Worker создаёт invoice-ссылки Telegram Stars и принимает webhook об оплате.

## Необходимые настройки Cloudflare

1. Откройте Worker `tg-clicker-stars`.
2. В **Settings → Variables and Secrets** добавьте secret `BOT_TOKEN` со значением токена бота из BotFather.
3. В **Settings → Bindings** привяжите KV namespace:
   - Variable name: `PAYMENTS_KV`
   - Namespace: `tg_clicker_payments`
4. Вставьте содержимое `cloudflare-worker/src/index.js` в редактор Worker и выполните Deploy.

## Настройка webhook Telegram

Выполните в браузере или через curl:

```text
https://api.telegram.org/botВАШ_ТОКЕН/setWebhook?url=https://tg-clicker-stars.hztron100.workers.dev/api/webhook
```

Токен в URL должен оставаться секретным. Не публикуйте этот URL в GitHub или скриншотах.

Проверка webhook:

```text
https://api.telegram.org/botВАШ_ТОКЕН/getWebhookInfo
```

## API

- `GET /health`
- `POST /api/invoice`
- `POST /api/webhook`
- `GET /api/status/<payload>`

## Безопасность

Не храните `BOT_TOKEN` в GitHub, Mini App или Worker-коде. Товар начисляется только после `successful_payment` и статус в KV защищает от повторного начисления.
