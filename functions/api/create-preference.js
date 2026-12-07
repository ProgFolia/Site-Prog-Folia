/**
 * functions/api/create-preference.js
 * Cloudflare Pages Function - Integração Mercado Pago
 */

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'Content-Type, Authorization',
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
  'Content-Type': 'application/json'
};

export async function onRequestOptions() {
  return new Response(null, { status: 204, headers: corsHeaders });
}

// Rota GET de diagnóstico: abra /api/create-preference no navegador para testar
export async function onRequestGet(context) {
  const { env } = context;
  const mpConfigurado = Boolean(env.MP_ACCESS_TOKEN);

  return new Response(JSON.stringify({
    status: 'online',
    mercado_pago_ativo: mpConfigurado,
    mensagem: mpConfigurado
      ? 'Configuração pronta para processar vendas.'
      : 'Defina a variável MP_ACCESS_TOKEN nas configurações da Cloudflare.'
  }, null, 2), {
    status: 200,
    headers: corsHeaders
  });
}

// Rota POST: Cria preferência no Mercado Pago
export async function onRequestPost(context) {
  const { request, env } = context;

  try {
    const token = env.MP_ACCESS_TOKEN;
    if (!token) {
      return new Response(JSON.stringify({
        error: 'Chave de acesso do Mercado Pago não configurada (MP_ACCESS_TOKEN ausente).'
      }), { status: 500, headers: corsHeaders });
    }

    const body = await request.json();
    const buyer = body.buyer || {};

    // Normalização dos itens recebidos
    let rawItems = [];
    if (Array.isArray(body.items) && body.items.length > 0) {
      rawItems = body.items;
    } else if (Array.isArray(body.carrinho) && body.carrinho.length > 0) {
      rawItems = body.carrinho;
    } else if (body.title && (body.unitPrice || body.price || body.unit_price)) {
      rawItems = [{
        title: body.title,
        unitPrice: Number(body.unitPrice ?? body.unit_price ?? body.price),
        quantity: Number(body.quantity) || 1,
        size: buyer.size || 'M'
      }];
    }

    if (rawItems.length === 0) {
      return new Response(JSON.stringify({
        error: 'Nenhum item informado no carrinho.'
      }), { status: 400, headers: corsHeaders });
    }

    // Formatação dos itens para o Mercado Pago (lendo unitPrice corretamente)
    const mpItems = rawItems.map((item, idx) => {
      const preco = Number(item.unitPrice ?? item.unit_price ?? item.price);
      const quantidade = Math.max(1, parseInt(item.quantity, 10) || 1);

      if (!Number.isFinite(preco) || preco <= 0) {
        throw new Error(`Preço inválido no item ${idx + 1}.`);
      }

      const detalheTamanho = item.isCustom
        ? `Sob Encomenda: ${item.customLabel || 'Personalizado'}`
        : (item.size || buyer.size || '');

      const tituloBase = item.title || 'Abadá Prog Folia 2027';
      const tituloFinal = detalheTamanho ? `${tituloBase} [${detalheTamanho}]` : tituloBase;

      return {
        title: tituloFinal.slice(0, 250),
        quantity: quantidade,
        unit_price: Number(preco.toFixed(2)),
        currency_id: 'BRL',
        description: item.description || tituloFinal
      };
    });

    // Dados do comprador
    const payer = {
      name: buyer.name || 'Folião Prog Folia',
      email: buyer.email || 'contato@progfolia.com.br'
    };

    if (buyer.cpf) {
      payer.identification = {
        type: 'CPF',
        number: String(buyer.cpf).replace(/\D/g, '')
      };
    }

    if (buyer.phone) {
      const foneLimpo = String(buyer.phone).replace(/\D/g, '');
      if (foneLimpo.length >= 10) {
        payer.phone = {
          area_code: foneLimpo.slice(0, 2),
          number: foneLimpo.slice(2)
        };
      }
    }

    const url = new URL(request.url);
    const origin = url.origin;

    // Payload de criação da Preferência no Mercado Pago Checkout Pro
    const preferencePayload = {
      items: mpItems,
      payer: payer,
      back_urls: {
        success: `${origin}/?pagamento=sucesso`,
        failure: `${origin}/?pagamento=erro`,
        pending: `${origin}/?pagamento=pendente`
      },
      auto_return: 'approved',
      statement_descriptor: 'PROGFOLIA',
      external_reference: `PF-${Date.now()}`
    };

    // Chamada à API do Mercado Pago
    const mpResponse = await fetch('https://api.mercadopago.com/checkout/preferences', {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${token}`,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify(preferencePayload)
    });

    const mpData = await mpResponse.json();

    if (!mpResponse.ok || !mpData.init_point) {
      return new Response(JSON.stringify({
        error: mpData.message || mpData.error || 'Erro ao emitir cobrança no Mercado Pago.',
        detalhes: mpData
      }), { status: 400, headers: corsHeaders });
    }

    return new Response(JSON.stringify({
      id: mpData.id,
      init_point: mpData.init_point
    }), {
      status: 200,
      headers: corsHeaders
    });

  } catch (err) {
    return new Response(JSON.stringify({
      error: 'Erro interno ao processar pedido.',
      detalhes: err.message
    }), {
      status: 500,
      headers: corsHeaders
    });
  }
}
