/**
 * functions/api/create-preference.js
 * Cloudflare Pages Function - Integração Mercado Pago com Cálculo Seguro no Servidor
 */

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'Content-Type, Authorization',
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
  'Content-Type': 'application/json'
};

// Tabela oficial de preços (única fonte de verdade para cobrança)
const PRICING = {
  FIRST_LOT_PRICE: 60,
  SECOND_LOT_PRICE: 70,
  FIRST_LOT_MAX_SALES: 50,
  CUSTOM_SIZE_FEE: 10,
  ABADA_KIT_ADDON_FEE: 18,
  SALES_END_DATE: new Date('2026-12-25T23:59:59-03:00'),
  STANDARD_SIZES: ['PP', 'P', 'M', 'G', 'GG', 'G1'],
  ACCESSORIES: {
    copo: { name: 'Copo Oficial Prog Folia', price: 15, tag: 'Edição 2027' },
    tirante: { name: 'Tirante Oficial Prog Folia', price: 18, tag: 'Edição 2027' },
    kit: { name: 'Kit Completo (Copo + Tirante + Porta Copo)', price: 25, tag: 'Combo Oficial' }
  }
};

// Determina o preço vigente do abadá no servidor (1º ou 2º Lote)
async function resolveAbadaLot(env) {
  // Permite forçar o 2º lote manualmente via variável de ambiente (ABADA_LOT = "2")
  if (String(env.ABADA_LOT || '').trim() === '2') {
    return { lotName: '2º Lote', basePrice: PRICING.SECOND_LOT_PRICE, source: 'env' };
  }

  // Consulta automática na planilha se GOOGLE_SHEETS_URL estiver configurada na Cloudflare
  const sheetsUrl = env.GOOGLE_SHEETS_URL || env.GOOGLE_SHEET_WEBHOOK_URL;
  if (sheetsUrl && sheetsUrl.startsWith('http')) {
    try {
      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), 3500);
      const resp = await fetch(sheetsUrl, { method: 'GET', redirect: 'follow', signal: controller.signal });
      clearTimeout(timeoutId);

      if (resp.ok) {
        const data = await resp.json();
        const orders = Array.isArray(data.orders) ? data.orders : [];
        const abadasVendidos = orders.reduce((sum, ord) => {
          if (!Array.isArray(ord.items)) return sum;
          return sum + ord.items.reduce((s, it) => {
            return (!it.productType || it.productType === 'abada') ? s + (Number(it.quantity) || 0) : s;
          }, 0);
        }, 0);

        if (abadasVendidos >= PRICING.FIRST_LOT_MAX_SALES) {
          return { lotName: '2º Lote', basePrice: PRICING.SECOND_LOT_PRICE, source: 'sheets', abadasVendidos };
        }
        return { lotName: '1º Lote', basePrice: PRICING.FIRST_LOT_PRICE, source: 'sheets', abadasVendidos };
      }
    } catch (_) {
      // Se a planilha demorar, segue com o preço padrão sem travar o checkout
    }
  }

  return { lotName: '1º Lote', basePrice: PRICING.FIRST_LOT_PRICE, source: 'default' };
}

export async function onRequestOptions() {
  return new Response(null, { status: 204, headers: corsHeaders });
}

// Rota GET de diagnóstico: abra /api/create-preference no navegador para conferir
export async function onRequestGet(context) {
  const { env } = context;
  const mpConfigurado = Boolean(env.MP_ACCESS_TOKEN);
  const lotInfo = await resolveAbadaLot(env);

  return new Response(JSON.stringify({
    status: 'online',
    mercado_pago_ativo: mpConfigurado,
    preco_seguro_servidor: true,
    lote_vigente: lotInfo.lotName,
    valor_abada_base: lotInfo.basePrice,
    origem_lote: lotInfo.source,
    mensagem: mpConfigurado
      ? 'Configuração pronta com cálculo de preços blindado no servidor.'
      : 'Defina a variável MP_ACCESS_TOKEN nas configurações da Cloudflare.'
  }, null, 2), {
    status: 200,
    headers: corsHeaders
  });
}

// Rota POST: Recalcula preços oficiais e cria a preferência no Mercado Pago
export async function onRequestPost(context) {
  const { request, env } = context;

  try {
    const token = env.MP_ACCESS_TOKEN;
    if (!token) {
      return new Response(JSON.stringify({
        error: 'Chave de acesso do Mercado Pago não configurada (MP_ACCESS_TOKEN ausente).'
      }), { status: 500, headers: corsHeaders });
    }

    if (new Date() > PRICING.SALES_END_DATE) {
      return new Response(JSON.stringify({
        error: 'O prazo de pedidos online para a fabricação foi encerrado.'
      }), { status: 400, headers: corsHeaders });
    }

    const body = await request.json();
    const buyer = body.buyer || {};
    const rawItems = Array.isArray(body.items) ? body.items : [];

    if (rawItems.length === 0) {
      return new Response(JSON.stringify({
        error: 'Nenhum item informado no carrinho.'
      }), { status: 400, headers: corsHeaders });
    }

    const lotInfo = await resolveAbadaLot(env);

    // Recalcula cada item ignorando qualquer preço ou título enviado pelo navegador
    const mpItems = rawItems.map((item, idx) => {
      const quantity = parseInt(item.quantity, 10);
      if (!Number.isInteger(quantity) || quantity < 1 || quantity > 99) {
        throw new Error(`Quantidade inválida no item ${idx + 1}.`);
      }

      const productType = String(item.productType || 'abada').toLowerCase().trim();

      // 1. Acessórios oficiais (copo, tirante, kit avulso)
      if (productType !== 'abada') {
        const accessory = PRICING.ACCESSORIES[productType];
        if (!accessory) {
          throw new Error(`Produto inválido no item ${idx + 1}.`);
        }

        const titulo = `${accessory.name} [${accessory.tag}]`;
        return {
          id: productType,
          title: titulo,
          quantity: quantity,
          unit_price: Number(accessory.price.toFixed(2)),
          currency_id: 'BRL',
          description: titulo
        };
      }

      // 2. Abadá oficial (com opcionais de tamanho sob encomenda e Kit Prog Folia)
      const isCustom = Boolean(item.isCustom);
      const withKit = Boolean(item.withKit);

      let unitPrice = lotInfo.basePrice;
      if (isCustom) unitPrice += PRICING.CUSTOM_SIZE_FEE;
      if (withKit) unitPrice += PRICING.ABADA_KIT_ADDON_FEE;

      let detalheTamanho = '';
      if (isCustom) {
        const customText = String(item.customLabel || '').trim().slice(0, 60);
        if (!customText) {
          throw new Error(`Tamanho sob encomenda não informado no item ${idx + 1}.`);
        }
        detalheTamanho = `Sob Encomenda: ${customText}`;
      } else {
        const rawSize = String(item.size || 'M').toUpperCase().trim();
        detalheTamanho = PRICING.STANDARD_SIZES.includes(rawSize) ? rawSize : 'M';
      }

      const tituloBase = withKit
        ? `Abadá Prog Folia 2027 + Kit (${lotInfo.lotName})`
        : `Abadá Prog Folia 2027 (${lotInfo.lotName})`;
      const tituloFinal = `${tituloBase} [${detalheTamanho}]`;

      return {
        id: withKit ? 'abada_kit' : 'abada',
        title: tituloFinal.slice(0, 250),
        quantity: quantity,
        unit_price: Number(unitPrice.toFixed(2)),
        currency_id: 'BRL',
        description: tituloFinal
      };
    });

    // Dados do comprador
    const payer = {
      name: String(buyer.name || 'Folião Prog Folia').trim().slice(0, 120),
      email: String(buyer.email || 'contato@progfolia.com.br').trim().slice(0, 120)
    };

    if (buyer.cpf) {
      const cpfLimpo = String(buyer.cpf).replace(/\D/g, '');
      if (cpfLimpo.length === 11) {
        payer.identification = { type: 'CPF', number: cpfLimpo };
      }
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

    const origin = new URL(request.url).origin;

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
      external_reference: String(body.orderId || `PF-${Date.now()}`).slice(0, 64),
      notification_url: `${origin}/api/mp-webhook`
    };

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
      init_point: mpData.init_point,
      lote_aplicado: lotInfo.lotName
    }), {
      status: 200,
      headers: corsHeaders
    });

  } catch (err) {
    return new Response(JSON.stringify({
      error: err.message || 'Erro interno ao processar pedido.'
    }), {
      status: 400,
      headers: corsHeaders
    });
  }
}
