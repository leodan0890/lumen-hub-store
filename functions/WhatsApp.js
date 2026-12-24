export async function onRequestGet(context) {
  const { request, env } = context;
  const url = new URL(request.url);

  const mode = url.searchParams.get("hub.mode");
  const token = url.searchParams.get("hub.verify_token");
  const challenge = url.searchParams.get("hub.challenge");

  if (mode === "subscribe" && token && token === env.WHATSAPP_VERIFY_TOKEN) {
    return new Response(challenge, {
      status: 200,
      headers: { "Content-Type": "text/plain" },
    });
  }

  return new Response("Token de verificación inválido", { status: 403 });
}

export async function onRequestPost(context) {
  const { request, env } = context;

  let body;
  try {
    body = await request.json();
  } catch {
    return new Response("JSON inválido", { status: 400 });
  }

  if (body?.object === "whatsapp_business_account") {
    context.waitUntil(procesarEventos(body, env));
  }

  return new Response("OK", { status: 200 });
}

async function procesarEventos(body, env) {
  if (!env.WHATSAPP_TOKEN || !env.WHATSAPP_PHONE_ID) {
    console.error("Faltan WHATSAPP_TOKEN o WHATSAPP_PHONE_ID en Cloudflare.");
    return;
  }

  const entries = Array.isArray(body.entry) ? body.entry : [];

  for (const entry of entries) {
    const changes = Array.isArray(entry.changes) ? entry.changes : [];

    for (const change of changes) {
      const value = change?.value;
      const messages = Array.isArray(value?.messages) ? value.messages : [];

      for (const message of messages) {
        const from = message?.from;
        if (!from) continue;

        await responderMensaje(env, from, message);
      }
    }
  }
}

async function responderMensaje(env, to, message) {
  const tipo = message?.type;
  let respuesta = "";

  if (tipo === "text") {
    const textoUsuario = (message?.text?.body || "").trim();
    if (!textoUsuario) return;

    respuesta = await generarRespuestaConGemini(env, textoUsuario);
  } else if (tipo === "image") {
    respuesta =
      "Recibí tu imagen en Lumen Hub. En breve la revisamos y te confirmamos.";
  } else {
    respuesta =
      "Por ahora solo puedo leer mensajes de texto o imágenes. Escríbeme tu consulta y con gusto te ayudo.";
  }

  await enviarWhatsApp(env, to, respuesta.slice(0, 4000));
}

async function generarRespuestaConGemini(env, textoUsuario) {
  if (!env.GEMINI_API_KEY) {
    return `¡Hola! Soy Lumi de Lumen Hub. Recibí tu mensaje: "${textoUsuario}"`;
  }

  const model = env.GEMINI_MODEL || "gemini-3.5-flash-lite";
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`;

  try {
    const res = await fetch(url, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-goog-api-key": env.GEMINI_API_KEY,
      },
      body: JSON.stringify({
        system_instruction: {
          parts: [
            {
              text: "Eres Lumi, la asistente virtual de Lumen Hub. Responde siempre en español, de forma amable, clara y breve, ideal para leer por WhatsApp.",
            },
          ],
        },
        contents: [
          {
            role: "user",
            parts: [{ text: textoUsuario }],
          },
        ],
      }),
    });

    if (!res.ok) {
      console.error("Error de Gemini:", res.status, await res.text());
      return "¡Hola! Recibí tu mensaje en Lumen Hub, pero ahora mismo tengo un inconveniente temporal para responder. Inténtalo de nuevo en un momento.";
    }

    const data = await res.json();
    const texto = data?.candidates?.[0]?.content?.parts?.[0]?.text?.trim();
    return (
      texto ||
      "¡Hola! Recibí tu mensaje en Lumen Hub. ¿En qué producto o curso te puedo ayudar?"
    );
  } catch (err) {
    console.error("Fallo al llamar a Gemini:", err);
    return "¡Hola! Recibí tu mensaje en Lumen Hub. En breve te responderemos.";
  }
}

async function enviarWhatsApp(env, to, bodyText) {
  const version = env.WHATSAPP_API_VERSION || "v27.0";
  const url = `https://graph.facebook.com/${version}/${env.WHATSAPP_PHONE_ID}/messages`;

  try {
    const res = await fetch(url, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${env.WHATSAPP_TOKEN}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        messaging_product: "whatsapp",
        recipient_type: "individual",
        to,
        type: "text",
        text: {
          preview_url: false,
          body: bodyText,
        },
      }),
    });

    if (!res.ok) {
      console.error("Error de WhatsApp API:", res.status, await res.text());
    }
  } catch (err) {
    console.error("Fallo al enviar por WhatsApp:", err);
  }
}
