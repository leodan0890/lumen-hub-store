// functions/api.js â€” Backend de Lumi IA para Cloudflare Pages Functions
// IMPORTANTE: Configura la variable secreta GEMINI_API_KEY en Cloudflare Pages
// (ConfiguraciÃ³n -> Variables y secretos -> Agregar -> Cifrar).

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
    const apiKey = context.env.GEMINI_API_KEY;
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
    const history = Array.isArray(body.history) ? body.history.slice(-6) : [];

    if (!userMessage) {
      return new Response(
        JSON.stringify({ reply: "Escribe tu consulta para poder ayudarte.", product_ids: [], show_whatsapp: false }),
        { status: 400, headers }
      );
    }

    const catalogText = catalog
      .map(p => `- ID: ${p.id} | TÃ­tulo: ${p.title} | Tipo: ${p.type === "pdf" ? "Pack PDF (Google Drive)" : "Curso Online (Hotmart)"} | Precio USD: ${p.price_usd} | Oferta: ${p.is_deal ? p.discount_pct + "% OFF" : "No"} | CategorÃ­a: ${p.category}`)
      .join("\n");

    const systemInstruction = `
Eres Lumi, el asistente virtual de la tienda digital Lumen Hub.
Responde siempre en espaÃ±ol, de forma amable, clara y breve (mÃ¡ximo 3 lÃ­neas).
Usa Ãºnicamente los productos del catÃ¡logo proporcionado abajo. No inventes precios, descuentos ni cursos.
Datos clave de la tienda:
- Los cursos online se compran en Hotmart (acceso inmediato al correo, certificado oficial, 7 dÃ­as de garantÃ­a).
- Los Packs PDF se entregan por Google Drive tras confirmar pago (Yape, Plin, transferencia o PayPal).

Debes responder SIEMPRE en formato JSON vÃ¡lido con esta estructura exacta:
{
  "reply": "Tu respuesta breve y Ãºtil aquÃ­",
  "product_ids": ["id-del-producto-1"],
  "show_whatsapp": false
}
Reglas del JSON:
- En "product_ids" incluye mÃ¡ximo 2 IDs exactos del catÃ¡logo si el cliente busca, pregunta o muestra interÃ©s en productos. Si no aplica, deja [].
- Pon "show_whatsapp": true solo si el cliente pide hablar con una persona, tiene problemas con un pago o necesita soporte tÃ©cnico.

CATÃLOGO ACTUAL:
${catalogText}
`.trim();

    const contents = [
      ...history.map(h => ({
        role: h.role === "user" ? "user" : "model",
        parts: [{ text: String(h.text || "") }]
      })),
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
      return new Response(
        JSON.stringify({
          reply: "En este momento tengo una pequeÃ±a demora al responder. Â¿Deseas escribirnos por WhatsApp?",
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
        reply: String(parsed.reply || "Â¡Hola! Â¿En quÃ© producto te puedo ayudar?"),
        product_ids: Array.isArray(parsed.product_ids) ? parsed.product_ids.slice(0, 2) : [],
        show_whatsapp: Boolean(parsed.show_whatsapp)
      }),
      { status: 200, headers }
    );
  } catch (err) {
    return new Response(
      JSON.stringify({
        reply: "OcurriÃ³ un error al procesar tu consulta. Intenta de nuevo o contÃ¡ctanos por WhatsApp.",
        product_ids: [],
        show_whatsapp: true
      }),
      { status: 200, headers }
    );
  }
}
