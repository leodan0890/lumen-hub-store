// functions/api.js â€” Backend Ejecutivo de Lumi IA (Auto-detecciÃ³n de modelo Gemini + Roles Supabase)

const SUPABASE_URL = "https://yyatsezctwlugrvdlekh.supabase.co";
const SUPABASE_ANON_KEY = "sb_publishable_-FCi8cSn8VCtx32uZXzzcw_VFHHIy5g";
const SUPER_ADMIN_EMAIL = "jhenryhhuaman@gmail.com";

export async function onRequestOptions() {
  return new Response(null, {
    status: 204,
    headers: {
      "Access-Control-Allow-Origin": "*",
      "Access-Control-Allow-Methods": "POST, OPTIONS",
      "Access-Control-Allow-Headers": "Content-Type, Authorization"
    }
  });
}

async function resolveVerifiedRole(authToken) {
  if (!authToken) return { role: "client", email: "" };
  try {
    const userRes = await fetch(`${SUPABASE_URL}/auth/v1/user`, {
      headers: {
        apikey: SUPABASE_ANON_KEY,
        Authorization: `Bearer ${authToken}`
      }
    });
    if (!userRes.ok) return { role: "client", email: "" };
    const userData = await userRes.json();
    const email = String(userData?.email || "").toLowerCase().trim();
    if (!email) return { role: "client", email: "" };
    if (email === SUPER_ADMIN_EMAIL) return { role: "superadmin", email };

    const profRes = await fetch(
      `${SUPABASE_URL}/rest/v1/profiles?id=eq.${encodeURIComponent(userData.id)}&select=role,status`,
      {
        headers: {
          apikey: SUPABASE_ANON_KEY,
          Authorization: `Bearer ${authToken}`
        }
      }
    );
    if (profRes.ok) {
      const rows = await profRes.json();
      const prof = Array.isArray(rows) ? rows[0] : null;
      if (prof && String(prof.role).toLowerCase() === "admin" && String(prof.status).toLowerCase() === "active") {
        return { role: "admin", email };
      }
    }
    return { role: "client", email };
  } catch {
    return { role: "client", email: "" };
  }
}

async function discoverFlashModels(apiKey) {
  try {
    const res = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models?key=${encodeURIComponent(apiKey)}`
    );
    if (!res.ok) return [];
    const data = await res.json();
    const models = Array.isArray(data?.models) ? data.models : [];
    const valid = models
      .filter(m => Array.isArray(m.supportedGenerationMethods) && m.supportedGenerationMethods.includes("generateContent"))
      .map(m => String(m.name || "").replace(/^models\//, ""))
      .filter(name => /gemini/i.test(name) && !/embedding|imagen|veo|tts|audio|live|aqa/i.test(name));

    // Priorizar flash-lite / flash
    valid.sort((a, b) => {
      const score = n => (/flash-lite/i.test(n) ? 0 : /flash/i.test(n) ? 1 : 2);
      return score(a) - score(b);
    });
    return valid.slice(0, 4);
  } catch {
    return [];
  }
}

export async function onRequestPost(context) {
  const headers = {
    "Content-Type": "application/json; charset=utf-8",
    "Access-Control-Allow-Origin": "*"
  };

  try {
    const apiKey = (context.env.GEMINI_API_KEY || "").trim();
    if (!apiKey) {
      return new Response(
        JSON.stringify({
          reply: "Falta configurar GEMINI_API_KEY en las variables de entorno de Cloudflare.",
          product_ids: [],
          media: [],
          actions: [],
          show_whatsapp: true
        }),
        { status: 500, headers }
      );
    }

    const body = await context.request.json();
    const userMessage = String(body.message || "").trim();
    const catalog = Array.isArray(body.catalog) ? body.catalog : [];
    const rawHistory = Array.isArray(body.history) ? body.history.slice(-8) : [];
    const lumiMedia = Array.isArray(body.lumiMedia) ? body.lumiMedia : [];
    const stats = body.stats && typeof body.stats === "object" ? body.stats : null;
    const pageContext = String(body.pageContext || "index");
    const authHeader = context.request.headers.get("Authorization") || "";
    const authToken = String(body.authToken || authHeader.replace(/^Bearer\s+/i, "")).trim();

    if (!userMessage) {
      return new Response(
        JSON.stringify({
          reply: "Escribe tu consulta para poder ayudarte.",
          product_ids: [],
          media: [],
          actions: [],
          show_whatsapp: false
        }),
        { status: 400, headers }
      );
    }

    const { role: verifiedRole, email: verifiedEmail } = await resolveVerifiedRole(authToken);

    const cleanHistory = [];
    for (const h of rawHistory) {
      const text = String(h.text || "").trim();
      if (!text) continue;
      const role = h.role === "user" ? "user" : "model";
      if (cleanHistory.length === 0 && role === "model") continue;
      if (cleanHistory.length > 0 && cleanHistory[cleanHistory.length - 1].role === role) continue;
      cleanHistory.push({ role, parts: [{ text }] });
    }
    if (cleanHistory.length > 0 && cleanHistory[cleanHistory.length - 1].role === "user") {
      cleanHistory.pop();
    }

    const catalogText = catalog
      .map(
        p =>
          `- CÃ³digo: ${p.order_code || "N/A"} | ID: ${p.id} | TÃ­tulo: ${p.title} | Tipo: ${
            p.type === "pdf" ? "Pack PDF (Google Drive)" : "Curso Online (Hotmart)"
          } | Precio USD: ${p.price_usd} | Oferta: ${p.is_deal ? p.discount_pct + "% OFF" : "No"} | Insignia: ${
            p.badge || "Sin insignia"
          } | Visible: ${p.is_active === false ? "Oculto" : "Publicado"} | CategorÃ­a: ${p.category}`
      )
      .join("\n");

    const mediaText = lumiMedia.length
      ? lumiMedia
          .map(
            m =>
              `- [${m.media_type}] TÃ­tulo: ${m.title} | Temas: ${m.keywords} | Desc: ${m.description || ""} | URL: ${m.media_url}`
          )
          .join("\n")
      : "Sin recursos multimedia cargados.";

    const statsText =
      (verifiedRole === "superadmin" || verifiedRole === "admin") && stats
        ? JSON.stringify(stats)
        : "No disponible para este rol.";

    const roleRules =
      verifiedRole === "superadmin"
        ? `
ROL VERIFICADO DEL USUARIO: SUPER ADMINISTRADOR (${verifiedEmail}) â€” ACCESO TOTAL 100%.
Eres el asistente ejecutivo de Lumen Hub trabajando directamente con el propietario en "${pageContext}".
Puedes consultar mÃ©tricas en vivo y ejecutar CUALQUIER cambio que te ordene devolviendo objetos en "actions":
1. Ocultar o publicar producto:
   { "type": "toggle_product_visibility", "target_id": "ID_O_CODIGO", "params": { "is_active": false | true } }
2. Cambiar insignia (OFERTA, NUEVO, MÃS VENDIDO, TOP, o "" para quitar):
   { "type": "update_product_badge", "target_id": "ID_O_CODIGO", "params": { "badge": "OFERTA" } }
3. Cambiar precio USD de un producto:
   { "type": "update_product_price", "target_id": "ID_O_CODIGO", "params": { "price_usd": 19.99 } }
4. Editar otros campos de un producto (title, description, discount_pct, is_deal):
   { "type": "update_product_fields", "target_id": "ID_O_CODIGO", "params": { ... } }
5. Modificar configuraciÃ³n global de la tienda (whatsapp_sales, whatsapp_support, yape_number, plin_number, prex_number, payment_holder, announcement_enabled, announcement_text, maintenance_mode, push_prompt_enabled):
   { "type": "update_site_settings", "target_id": "site_settings", "params": { ... } }
Cuando ejecutes una acciÃ³n, confirma brevemente en "reply" quÃ© cambio estÃ¡s aplicando. Usa SIEMPRE el ID exacto (slug) o cÃ³digo exacto (ej. CERT-02) del catÃ¡logo.`
        : verifiedRole === "admin"
        ? `
ROL VERIFICADO DEL USUARIO: ADMINISTRADOR DELEGADO (${verifiedEmail}) â€” ACCESO LIMITADO.
Puedes responder mÃ©tricas en vivo del panel y ejecutar ÃšNICAMENTE acciones sobre el catÃ¡logo de productos:
- "toggle_product_visibility" (ocultar/publicar)
- "update_product_badge" (OFERTA, NUEVO, MÃS VENDIDO, TOP, "")
- "update_product_price" (cambiar precio USD)
- "update_product_fields" (editar tÃ­tulo, descripciÃ³n, descuento)
RESTRICCIÃ“N ESTRICTA DE SEGURIDAD:
Un Administrador Delegado NO tiene permisos para cambiar canales de WhatsApp, nÃºmeros/datos de pago (Yape, Plin, Prexpe, QR, titular), barra de anuncios, modo mantenimiento, notificaciones Push, banners rotativos ni roles/cuentas de administradores.
Si el usuario solicita cualquiera de esos cambios restringidos, DEBES dejar "actions": [] y responder: "No tienes acceso para realizar dicha operaciÃ³n. Solo el Super Administrador puede modificar canales, datos de pago, anuncios, notificaciones, banners o roles."`
        : `
ROL VERIFICADO DEL USUARIO: CLIENTE / VISITANTE.
Responde de forma amable, clara y breve (mÃ¡ximo 3 lÃ­neas).
Usa Ãºnicamente los productos PUBLICADOS del catÃ¡logo. No inventes precios, descuentos ni cursos.
Nunca ejecutes acciones administrativas: deja SIEMPRE "actions": [].
Datos clave de la tienda:
- Los cursos online se compran en Hotmart (acceso inmediato al correo, certificado oficial, 7 dÃ­as de garantÃ­a).
- Los Packs PDF se entregan por Google Drive tras confirmar pago (Yape, Plin, Prex PerÃº / Prexpe, transferencia o PayPal).`;

    const systemInstruction = `
Eres Lumi, la asistente virtual inteligente de Lumen Hub. Responde siempre en espaÃ±ol.
${roleRules}

Debes responder SIEMPRE en formato JSON vÃ¡lido con esta estructura exacta:
{
  "reply": "Tu respuesta clara y Ãºtil aquÃ­",
  "product_ids": ["id-del-producto"],
  "media": [{"type": "image", "url": "https://res.cloudinary.com/...", "title": "TÃ­tulo"}],
  "actions": [],
  "show_whatsapp": false
}

Reglas del JSON:
- "product_ids": mÃ¡ximo 2 IDs exactos (slug) del catÃ¡logo si el cliente pregunta o busca productos. Si no aplica, [].
- "media": incluye mÃ¡ximo 2 elementos EXACTOS de la lista RECURSOS MULTIMEDIA si ayudan visualmente a responder la duda (ej. cÃ³mo pagar, tutoriales, guÃ­as). Nunca inventes URLs.
- "actions": arreglo de acciones autorizadas segÃºn el rol del usuario. Si es consulta informativa o permiso denegado, [].
- "show_whatsapp": true solo si el cliente pide hablar con una persona, reporta un problema de pago o requiere soporte humano.

MÃ‰TRICAS EN VIVO DE LA TIENDA:
${statsText}

RECURSOS MULTIMEDIA DISPONIBLES (CLOUDINARY):
${mediaText}

CATÃLOGO ACTUAL:
${catalogText}
`.trim();

    const contents = [...cleanHistory, { role: "user", parts: [{ text: userMessage }] }];
    const initialModels = [
      (context.env.GEMINI_MODEL || "").trim(),
      "gemini-2.5-flash-lite",
      "gemini-2.5-flash",
      "gemini-2.0-flash"
    ].filter((m, i, arr) => m && arr.indexOf(m) === i);

    const callModel = async (modelName) => {
      const geminiUrl = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(
        modelName
      )}:generateContent?key=${encodeURIComponent(apiKey)}`;
      return fetch(geminiUrl, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          system_instruction: { parts: [{ text: systemInstruction }] },
          contents,
          generationConfig: {
            temperature: 0.3,
            responseMimeType: "application/json"
          }
        })
      });
    };

    let res = null;
    const errorLog = [];

    for (const modelName of initialModels) {
      const attempt = await callModel(modelName);
      if (attempt.ok) {
        res = attempt;
        break;
      }
      let msg = "";
      try {
        const j = await attempt.json();
        msg = j?.error?.message || "";
      } catch {}
      errorLog.push(`${modelName} (${attempt.status}): ${msg.slice(0, 90)}`);
    }

    // Si los modelos iniciales fallan, auto-descubrir los modelos activos para esta API Key
    if (!res || !res.ok) {
      const discovered = await discoverFlashModels(apiKey);
      for (const modelName of discovered) {
        if (initialModels.includes(modelName)) continue;
        const attempt = await callModel(modelName);
        if (attempt.ok) {
          res = attempt;
          break;
        }
        let msg = "";
        try {
          const j = await attempt.json();
          msg = j?.error?.message || "";
        } catch {}
        errorLog.push(`${modelName} (${attempt.status}): ${msg.slice(0, 90)}`);
      }
    }

    if (!res || !res.ok) {
      const isPrivileged = verifiedRole === "superadmin" || verifiedRole === "admin";
      const fallbackReply = isPrivileged
        ? `No pude conectar con Gemini API. Detalle: ${errorLog.join(" | ")}`
        : "En este momento tengo una pequeÃ±a demora al responder. Â¿Deseas escribirnos por WhatsApp?";
      return new Response(
        JSON.stringify({
          reply: fallbackReply,
          product_ids: [],
          media: [],
          actions: [],
          show_whatsapp: true
        }),
        { status: 200, headers }
      );
    }

    const data = await res.json();
    const rawText = data?.candidates?.[0]?.content?.parts?.[0]?.text || "{}";

    let parsed;
    try {
      parsed = JSON.parse(rawText);
    } catch {
      parsed = { reply: rawText, product_ids: [], media: [], actions: [], show_whatsapp: false };
    }

    const ALLOWED_DELEGATED = new Set([
      "toggle_product_visibility",
      "update_product_badge",
      "update_product_price",
      "update_product_fields"
    ]);
    const ALLOWED_SUPER = new Set([...ALLOWED_DELEGATED, "update_site_settings"]);

    let safeActions = Array.isArray(parsed.actions) ? parsed.actions : [];
    if (verifiedRole === "client") {
      safeActions = [];
    } else if (verifiedRole === "admin") {
      safeActions = safeActions.filter(a => a && ALLOWED_DELEGATED.has(a.type));
    } else if (verifiedRole === "superadmin") {
      safeActions = safeActions.filter(a => a && ALLOWED_SUPER.has(a.type));
    }

    const safeMedia = Array.isArray(parsed.media)
      ? parsed.media
          .filter(m => m && typeof m.url === "string" && /^https:\/\//i.test(m.url))
          .slice(0, 2)
      : [];

    return new Response(
      JSON.stringify({
        reply: String(parsed.reply || "Â¡Hola! Â¿En quÃ© te puedo ayudar?"),
        product_ids: Array.isArray(parsed.product_ids) ? parsed.product_ids.slice(0, 2) : [],
        media: safeMedia,
        actions: safeActions,
        show_whatsapp: Boolean(parsed.show_whatsapp),
        role_detected: verifiedRole
      }),
      { status: 200, headers }
    );
  } catch {
    return new Response(
      JSON.stringify({
        reply: "OcurriÃ³ un error al procesar tu consulta. Intenta de nuevo o contÃ¡ctanos por WhatsApp.",
        product_ids: [],
        media: [],
        actions: [],
        show_whatsapp: true
      }),
      { status: 200, headers }
    );
  }
}
