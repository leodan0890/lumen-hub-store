// functions/api.js — Backend de Lumi IA para Cloudflare Pages Functions

export async function onRequestOptions() {
  return new Response(null, {
    status: 204,
    headers: {
      "Access-Control-Allow-Origin": "*",
      "Access-Control-Allow-Methods": "POST, OPTIONS",
      "Access-Control-Allow-Headers": "Content-Type"
    }
  });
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
          show_whatsapp: true
        }),
        { status: 500, headers }
      );
    }

    const body = await context.request.json();
    const userMessage = String(body.message || "").trim();
    const catalog = Array.isArray(body.catalog) ? body.catalog : [];
    const rawHistory = Array.isArray(body.history) ? body.history.slice(-6) : [];

    if (!userMessage) {
      return new Response(
        JSON.stringify({ reply: "Escribe tu consulta para poder ayudarte.", product_ids: [], show_whatsapp: false }),
        { status: 400, headers }
      );
    }

    // Limpiar historial para evitar errores 400 (no empezar con "model" ni repetir roles)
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
      .map(p => `- ID: ${p.id} | Título: ${p.title} | Tipo: ${p.type === "pdf" ? "Pack PDF (Google Drive)" : "Curso Online (Hotmart)"} | Precio USD: ${p.price_usd} | Oferta: ${p.is_deal ? p.discount_pct + "% OFF" : "No"} | Categoría: ${p.category}`)
      .join("\n");

    const systemInstruction = `
Eres Lumi, el asistente virtual de la tienda digital Lumen Hub.
Responde siempre en español, de forma amable, clara y breve (máximo 3 líneas).
Usa únicamente los productos del catálogo proporcionado abajo. No inventes precios, descuentos ni cursos.
Datos clave de la tienda:
- Los cursos online se compran en Hotmart (acceso inmediato al correo, certificado oficial, 7 días de garantía).
- Los Packs PDF se entregan por Google Drive tras confirmar pago (Yape, Plin, transferencia o PayPal).

Debes responder SIEMPRE en formato JSON válido con esta estructura exacta:
{
  "reply": "Tu respuesta breve y útil aquí",
  "product_ids": ["id-del-producto-1"],
  "show_whatsapp": false
}
Reglas del JSON:
- En "product_ids" incluye máximo 2 IDs exactos del catálogo si el cliente busca, pregunta o muestra interés en productos. Si no aplica, deja [].
- Pon "show_whatsapp": true solo si el cliente pide hablar con una persona, tiene problemas con un pago o necesita soporte técnico.

CATÁLOGO ACTUAL:
${catalogText}
`.trim();

    const contents = [
      ...cleanHistory,
      { role: "user", parts: [{ text: userMessage }] }
    ];

    const geminiUrl = `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent?key=${encodeURIComponent(apiKey)}`;

    const res = await fetch(geminiUrl, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        system_instruction: { parts: [{ text: systemInstruction }] },
        contents,
        generationConfig: {
          temperature: 0.4,
          responseMimeType: "application/json"
        }
      })
    });

    if (!res.ok) {
      const errorData = await res.text();
      return new Response(
        JSON.stringify({
          reply: `[DEBUG ${res.status}] ${errorData.slice(0, 250)}`,
          product_ids: [],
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
      parsed = { reply: rawText, product_ids: [], show_whatsapp: false };
    }

    return new Response(
      JSON.stringify({
        reply: String(parsed.reply || "¡Hola! ¿En qué producto te puedo ayudar?"),
        product_ids: Array.isArray(parsed.product_ids) ? parsed.product_ids.slice(0, 2) : [],
        show_whatsapp: Boolean(parsed.show_whatsapp)
      }),
      { status: 200, headers }
    );
  } catch (err) {
    return new Response(
      JSON.stringify({
        reply: `[DEBUG CATCH] ${err.message}`,
        product_ids: [],
        show_whatsapp: true
      }),
      { status: 200, headers }
    );
  }
}
