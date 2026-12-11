# 🛡️ Sentinel · Sé dueño de lo que usas

Agente de inversión conectado a la API de [Wallbit](https://developer.wallbit.io/docs).
Lee tus gastos, detecta las empresas donde gastas (Uber, Netflix, Amazon…) y te propone
comprar acciones de esas empresas. **Nunca compra sin tu confirmación** y sigue reglas de
seguridad que se aplican en código, no en el modelo.

Funciona en tres canales, todos sobre el mismo backend:

- **Web instalable (PWA)**: se instala como app en el celular o la PC.
- **Telegram**: con botones de *Confirmar* y *Cancelar*.
- **WhatsApp** (vía Twilio): confirmas respondiendo *SI*.

```
sentinel-core/
├── backend/            Node + TypeScript (Express). Guarda las keys, habla con Wallbit y con Claude.
│   └── src/
│       ├── wallbit/    Cliente de la API (live) + cuenta de demostración (mock)
│       ├── agent/      Agente (Claude), reglas de seguridad y planes de inversión
│       └── channels/   Telegram, WhatsApp y lógica de conversación compartida
└── frontend/           React + Vite (PWA). Solo habla con el backend (/api), nunca ve las keys.
```

## Cómo funciona

1. Le escribes al agente, por ejemplo: «invierte 10 dólares en lo que más uso».
2. El agente lee tu saldo y tus transacciones, agrupa el gasto por empresa y verifica en Wallbit qué empresas se pueden comprar.
3. Propone un plan repartido según lo que gastas en cada una. El backend lo valida contra las reglas y el saldo.
4. Tú confirmas (botón, o «SI» en el chat).
5. El backend vuelve a validar, mueve fondos de la cuenta corriente a inversión si hace falta
   (`POST /operations/internal`) y envía las órdenes de compra a mercado por monto en USD (`POST /trades`).

Comprar solo ocurre en el paso 5, tras tu confirmación.

### Motor del agente

- **`AGENT_ENGINE=rules` (por defecto):** motor propio que entiende pedidos en español con patrones
  (`backend/src/agent/rules.ts`). No usa ningún servicio de IA externo ni necesita keys adicionales.
  Entiende: «¿en qué gasté este mes?», «invierte 10 dólares en lo que más uso», «pon 5 dólares en el S&P 500»,
  «compra 3 dólares de UBER y Netflix», «¿cuánto tengo?», «¿qué es NFLX?», «reglas».
- **`AGENT_ENGINE=claude` (opcional):** conversación libre con Claude (`backend/src/agent/agent.ts`); requiere `ANTHROPIC_API_KEY`.
  El modelo solo tiene herramientas de lectura y una para *proponer* planes: no puede comprar.

## Puesta en marcha

Requisitos: Node.js 20 o superior.

```bash
npm run install:all
cp backend/.env.example backend/.env    # en Windows: copy backend\.env.example backend\.env
```

Abre dos terminales:

```bash
npm run backend    # http://127.0.0.1:3001
npm run frontend   # http://localhost:5173
```

Por defecto arranca en **modo demo** (`WALLBIT_MODE=mock`): una cuenta ficticia con gastos en
Uber, Netflix, Amazon, etc. Puedes probar todo el flujo sin dinero real.

### Conectar tu cuenta real de Wallbit

1. En la app de Wallbit: **Agents → Create agent**, con permisos `read` y `trade`. La key se muestra una sola vez.
2. En `backend/.env`:
   ```
   WALLBIT_MODE=live
   WALLBIT_API_KEY=tu_key
   EXECUTE_TRADES=false   # primero en simulación: muestra la petición exacta sin enviarla
   ```
3. Cuando quieras invertir de verdad (para el video), cambia a `EXECUTE_TRADES=true` y reinicia el backend.

> Mover fondos a la cuenta de inversión requiere tener completo el KYC de inversión en Wallbit.
> La API no tiene sandbox: con `EXECUTE_TRADES=true` el dinero es real.

### Reglas de seguridad (configurables en `backend/.env`)

| Variable | Por defecto | Qué hace |
|---|---|---|
| `MAX_PER_ORDER_USD` | 10 | Máximo por orden |
| `MAX_PER_PLAN_USD` | 25 | Máximo por plan |
| `MAX_DAILY_USD` | 50 | Máximo invertido por día |
| `MIN_CASH_RESERVE_USD` | 20 | Saldo mínimo que siempre queda en la cuenta corriente |
| `MAX_ORDERS_PER_PLAN` | 5 | Órdenes por plan |
| `ALLOWED_SYMBOLS` | (vacío) | Lista blanca de tickers, opcional |

Además: solo compras a mercado por monto en USD, los planes caducan a los 15 minutos, un plan no se
puede confirmar dos veces y las órdenes nunca se reintentan solas (la API no documenta idempotencia).

### Telegram

1. Crea un bot con [@BotFather](https://t.me/BotFather) y pon el token en `TELEGRAM_BOT_TOKEN`.
2. Reinicia el backend y escríbele al bot: te responderá con tu *chat ID*.
3. Ponlo en `TELEGRAM_ALLOWED_CHAT_IDS` y reinicia. No necesita URL pública.

### WhatsApp (Twilio Sandbox, sin aprobación de Meta)

1. Crea una cuenta en Twilio y activa el **WhatsApp Sandbox**: Messaging → Try it out → Send a WhatsApp message.
   Desde tu WhatsApp, envía el código `join ...` al número del sandbox.
2. Expón el backend con ngrok: `ngrok http 3001`.
3. En `backend/.env`: `TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN`, `TWILIO_WHATSAPP_FROM=whatsapp:+14155238886`
   (el número del sandbox), `WHATSAPP_ALLOWED_NUMBERS=whatsapp:+51XXXXXXXXX` (tu número) y `PUBLIC_URL=https://xxxx.ngrok-free.app`.
4. En el sandbox de Twilio, en *When a message comes in*, pon `https://xxxx.ngrok-free.app/webhooks/whatsapp` (POST).
5. Si expones el backend con ngrok, define también `APP_TOKEN` para proteger la API web.

El backend verifica la firma de Twilio y solo responde a los números autorizados.

### Instalar la web como app

`npm run build --prefix frontend` y luego `npm run preview --prefix frontend`. Abre http://localhost:4173 y,
en Chrome o Edge, usa el icono de **Instalar** de la barra de direcciones. En el celular: «Agregar a pantalla de inicio».

## Guion para el video (2 minutos)

1. **Problema** (10 s): «Todos los meses le pagamos a Uber, Netflix y Amazon… pero no somos dueños de nada».
2. **Panel** (15 s): la web muestra «Tus gastos → tus acciones» con datos reales de Wallbit.
3. **Agente** (40 s): escribe «invierte 10 dólares en lo que más uso». Se ven los pasos: analiza los gastos,
   busca las empresas en Wallbit y arma el plan.
4. **Confianza** (15 s): muestra las reglas de seguridad y el botón de confirmación: el agente no puede comprar solo.
5. **Inversión** (20 s): confirma. Las órdenes llegan a Wallbit y el portafolio se actualiza.
6. **Cierre** (20 s): lo mismo desde WhatsApp o Telegram: «SI» y listo.
