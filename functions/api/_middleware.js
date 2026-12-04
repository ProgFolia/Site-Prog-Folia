// functions/_middleware.js
// Cloudflare Pages Middleware • Proteção Real no Servidor (Server-Side)
// Impede que o index.html e as rotas da API sejam enviados ao navegador sem autenticação válida.

const COOKIE_NAME = "pf_auth";
const SESSION_DURATION_SECONDS = 60 * 60 * 12; // 12 horas de sessão autenticada

/**
 * Gera uma assinatura HMAC-SHA256 em hexadecimal usando a Web Crypto API nativa da Cloudflare.
 */
async function signHmac(message, secret) {
  const encoder = new TextEncoder();
  const key = await crypto.subtle.importKey(
    "raw",
    encoder.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"]
  );
  const signature = await crypto.subtle.sign("HMAC", key, encoder.encode(message));
  return Array.from(new Uint8Array(signature))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

/**
 * Comparação em tempo constante (evita ataques de timing na verificação de senhas e tokens).
 */
function timingSafeEqual(a, b) {
  if (typeof a !== "string" || typeof b !== "string") return false;
  if (a.length !== b.length) return false;
  let mismatch = 0;
  for (let i = 0; i < a.length; i++) {
    mismatch |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return mismatch === 0;
}

/**
 * Extrai um cookie específico do cabeçalho Cookie da requisição.
 */
function getCookie(request, name) {
  const cookieHeader = request.headers.get("Cookie") || "";
  const pairs = cookieHeader.split(";");
  for (const pair of pairs) {
    const [rawKey, ...rest] = pair.trim().split("=");
    if (rawKey === name) {
      return decodeURIComponent(rest.join("="));
    }
  }
  return null;
}

/**
 * Cria um token assinado contendo o timestamp de expiração.
 */
async function createSessionToken(secret) {
  const expiresAt = Math.floor(Date.now() / 1000) + SESSION_DURATION_SECONDS;
  const payload = `authorized.${expiresAt}`;
  const signature = await signHmac(payload, secret);
  return `${payload}.${signature}`;
}

/**
 * Valida a assinatura e a validade temporal do cookie de sessão.
 */
async function isSessionValid(token, secret) {
  if (!token) return false;
  const parts = token.split(".");
  if (parts.length !== 3) return false;

  const [prefix, expStr, providedSig] = parts;
  if (prefix !== "authorized") return false;

  const expiresAt = Number(expStr);
  if (!Number.isFinite(expiresAt) || expiresAt < Math.floor(Date.now() / 1000)) {
    return false;
  }

  const expectedSig = await signHmac(`${prefix}.${expStr}`, secret);
  return timingSafeEqual(providedSig, expectedSig);
}

/**
 * Renderiza a tela de bloqueio oficial (enviada no lugar do site enquanto não autenticado).
 */
function renderLockScreen(hasError = false) {
  const errorBanner = hasError
    ? `<div style="margin-top:12px;padding:10px 14px;border-radius:10px;background:rgba(255,0,85,0.16);border:1px solid rgba(255,0,85,0.5);color:#ff8ca3;font-size:12px;font-family:monospace;">
         Senha incorreta. Tente novamente.
       </div>`
    : "";

  const html = `<!DOCTYPE html>
<html lang="pt-BR">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>Acesso Restrito | Prog Folia 2027</title>
  <link rel="preconnect" href="https://fonts.googleapis.com">
  <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
  <link href="https://fonts.googleapis.com/css2?family=Orbitron:wght@700;900&family=Space+Grotesk:wght@400;600&display=swap" rel="stylesheet">
  <style>
    * { box-sizing: border-box; margin: 0; padding: 0; }
    body {
      min-height: 100vh;
      display: flex;
      align-items: center;
      justify-content: center;
      padding: 20px;
      background: radial-gradient(circle at 20% 20%, rgba(138,43,226,0.28), transparent 45%),
                  radial-gradient(circle at 80% 80%, rgba(255,0,127,0.25), transparent 45%),
                  #07040d;
      color: #f3f4f6;
      font-family: 'Space Grotesk', sans-serif;
    }
    .card {
      width: 100%;
      max-width: 420px;
      background: rgba(14, 7, 30, 0.92);
      border: 1.5px solid rgba(138, 43, 226, 0.5);
      border-radius: 24px;
      padding: 36px 28px;
      text-align: center;
      box-shadow: 0 0 40px rgba(138, 43, 226, 0.35);
      backdrop-filter: blur(18px);
    }
    .badge {
      display: inline-block;
      font-family: 'Orbitron', sans-serif;
      font-size: 10px;
      letter-spacing: 3px;
      text-transform: uppercase;
      color: #00F5D4;
      margin-bottom: 10px;
    }
    h1 {
      font-family: 'Orbitron', sans-serif;
      font-size: 28px;
      font-weight: 900;
      letter-spacing: 2px;
      margin-bottom: 10px;
    }
    h1 span { color: #FF007F; }
    p {
      font-size: 13px;
      color: #9ca3af;
      line-height: 1.6;
      margin-bottom: 24px;
    }
    input[type="password"] {
      width: 100%;
      padding: 14px 16px;
      border-radius: 14px;
      border: 1px solid rgba(255,255,255,0.2);
      background: rgba(0,0,0,0.55);
      color: #fff;
      font-size: 14px;
      text-align: center;
      letter-spacing: 3px;
      outline: none;
      transition: border-color 0.2s;
    }
    input[type="password"]:focus { border-color: #00F5D4; }
    button {
      width: 100%;
      margin-top: 14px;
      padding: 15px;
      border: none;
      border-radius: 14px;
      background: linear-gradient(90deg, #FF007F, #8A2BE2, #00F5D4);
      color: #fff;
      font-family: 'Orbitron', sans-serif;
      font-size: 12px;
      font-weight: 900;
      letter-spacing: 1.5px;
      text-transform: uppercase;
      cursor: pointer;
      transition: transform 0.15s;
    }
    button:hover { transform: scale(1.02); }
    button:active { transform: scale(0.98); }
    .footer {
      margin-top: 22px;
      padding-top: 14px;
      border-top: 1px solid rgba(255,255,255,0.08);
      font-size: 11px;
      color: #6b7280;
      font-family: monospace;
    }
  </style>
</head>
<body>
  <div class="card">
    <div class="badge">Proteção no Servidor</div>
    <h1>PROG<span>FOLIA</span></h1>
    <p>O site está temporariamente privado para revisão interna. Digite a senha autorizada para liberar o acesso.</p>
    <form method="POST" action="/__auth-unlock">
      <input type="password" name="password" placeholder="Digite a senha" required autofocus>
      ${errorBanner}
      <button type="submit">Liberar Acesso</button>
    </form>
    <div class="footer">Prog Folia 2027 • Memento Vivere</div>
  </div>
</body>
</html>`;

  return new Response(html, {
    status: hasError ? 401 : 200,
    headers: {
      "Content-Type": "text/html; charset=utf-8",
      "Cache-Control": "no-store, no-cache, must-revalidate",
    },
  });
}

/**
 * Interceptador principal do Cloudflare Pages.
 * Executa antes de servir qualquer arquivo estático ou função em /api/*.
 */
export async function onRequest(context) {
  const { request, env } = context;
  const url = new URL(request.url);

  // 1. Se MAINTENANCE_MODE não estiver explicitamente como "true", libera o site normalmente
  const isMaintenanceActive = String(env.MAINTENANCE_MODE || "").toLowerCase() === "true";
  if (!isMaintenanceActive) {
    return context.next();
  }

  const configuredPassword = (env.SITE_PASSWORD || "").trim();
  const signingSecret = (env.AUTH_SECRET || configuredPassword || "progfolia-fallback-key").trim();

  // Caso MAINTENANCE_MODE esteja "true" mas SITE_PASSWORD ainda não foi cadastrada na Cloudflare
  if (!configuredPassword) {
    return new Response(
      "Site em manutenção. Configure a variável SITE_PASSWORD no painel do Cloudflare Pages.",
      { status: 503, headers: { "Content-Type": "text/plain; charset=utf-8" } }
    );
  }

  // 2. Rota de logout rápido (acesse /__auth-logout para trancar novamente no seu navegador)
  if (url.pathname === "/__auth-logout") {
    return new Response(null, {
      status: 302,
      headers: {
        Location: "/",
        "Set-Cookie": `${COOKIE_NAME}=; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=0`,
      },
    });
  }

  // 3. Processamento do formulário de login (POST /__auth-unlock)
  if (url.pathname === "/__auth-unlock" && request.method === "POST") {
    try {
      const formData = await request.formData();
      const submittedPassword = String(formData.get("password") || "").trim();

      // Compara o hash das duas senhas em tempo constante
      const submittedHash = await signHmac(submittedPassword, signingSecret);
      const expectedHash = await signHmac(configuredPassword, signingSecret);

      if (timingSafeEqual(submittedHash, expectedHash)) {
        const sessionToken = await createSessionToken(signingSecret);
        return new Response(null, {
          status: 302,
          headers: {
            Location: "/",
            "Set-Cookie": `${COOKIE_NAME}=${encodeURIComponent(sessionToken)}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${SESSION_DURATION_SECONDS}`,
          },
        });
      }

      return renderLockScreen(true);
    } catch {
      return renderLockScreen(true);
    }
  }

  // 4. Verifica se o visitante já possui um cookie de sessão válido
  const token = getCookie(request, COOKIE_NAME);
  if (await isSessionValid(token, signingSecret)) {
    return context.next();
  }

  // 5. Bloqueia chamadas diretas de API sem sessão válida
  if (url.pathname.startsWith("/api/")) {
    return new Response(JSON.stringify({ error: "Acesso não autorizado." }), {
      status: 401,
      headers: { "Content-Type": "application/json; charset=utf-8" },
    });
  }

  // 6. Exibe a tela de bloqueio sem jamais enviar o index.html real
  return renderLockScreen(false);
}
