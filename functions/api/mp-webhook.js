/**
 * functions/api/mp-webhook.js
 * Recebe notificações do Mercado Pago, valida o pagamento na API e atualiza a Planilha Google
 */

const STATUS_MAP = {
  approved: 'Pago',
  pending: 'Pendente',
  in_process: 'Em Análise',
  rejected: 'Recusado',
  cancelled: 'Cancelado',
  refunded: 'Estornado',
  charged_back: 'Contestado'
};

export async function onRequestGet() {
  return new Response(JSON.stringify({ status: 'webhook_online' }), {
    status: 200,
    headers: { 'Content-Type': 'application/json' }
  });
}

export async function onRequestPost(context) {
  const { request, env } = context;

  try {
    const url = new URL(request.url);
    const body = await request.json().catch(() => ({}));

    // O Mercado Pago pode enviar o ID do pagamento na URL ou no corpo JSON
    const topic = body.type || body.topic || url.searchParams.get('type') || url.searchParams.get('topic') || '';
    const paymentId = body.data?.id || url.searchParams.get('data.id') || url.searchParams.get('id') || '';

    // Ignora eventos que não sejam de pagamento (mas responde 200 para evitar reenvios infinitos)
    if (!paymentId || (topic && !String(topic).includes('payment'))) {
      return new Response(JSON.stringify({ received: true, ignored: true }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' }
      });
    }

    const token = env.MP_ACCESS_TOKEN;
    const sheetsUrl = env.GOOGLE_SHEETS_URL || env.GOOGLE_SHEET_WEBHOOK_URL;

    if (!token || !sheetsUrl) {
      return new Response(JSON.stringify({ error: 'Variáveis MP_ACCESS_TOKEN ou GOOGLE_SHEETS_URL ausentes.' }), {
        status: 500,
        headers: { 'Content-Type': 'application/json' }
      });
    }

    // 1. Consulta o pagamento diretamente na API do Mercado Pago para validar autenticidade
    const mpResp = await fetch(`https://api.mercadopago.com/v1/payments/${encodeURIComponent(paymentId)}`, {
      method: 'GET',
      headers: { 'Authorization': `Bearer ${token}` }
    });

    if (!mpResp.ok) {
      return new Response(JSON.stringify({ received: true, mp_status: mpResp.status }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' }
      });
    }

    const payment = await mpResp.json();
    const orderId = payment.external_reference;
    const statusFormatado = STATUS_MAP[payment.status] || payment.status || 'Desconhecido';
    const formaPagamento = payment.payment_method_id
      ? `${payment.payment_method_id} (${payment.payment_type_id || ''})`
      : '';

    // 2. Atualiza a linha correspondente na aba "Pedidos" da Planilha Google
    if (orderId) {
      await fetch(sheetsUrl, {
        method: 'POST',
        redirect: 'follow',
        headers: { 'Content-Type': 'text/plain;charset=utf-8' },
        body: JSON.stringify({
          action: 'update_order_status',
          orderId: String(orderId),
          status: statusFormatado,
          paymentId: String(payment.id || paymentId),
          paymentMethod: formaPagamento
        })
      });
    }

    return new Response(JSON.stringify({
      received: true,
      orderId,
      status: statusFormatado
    }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' }
    });
  } catch (err) {
    console.error('Erro no webhook MP:', err);
    return new Response(JSON.stringify({ error: err.message }), {
      status: 500,
      headers: { 'Content-Type': 'application/json' }
    });
  }
}
