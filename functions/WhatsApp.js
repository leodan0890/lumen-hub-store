// Ruta final de tu webhook: https://tu-pagina.pages.dev/api/whatsapp

// 1. Verificación del Webhook (Meta llama aquí una sola vez para confirmar tu servidor)
export async function onRequestGet({ request, env }) {
  const url = new URL(request.url);
  const modo = url.searchParams.get("hub.mode");
  const token = url.searchParams.get("hub.verify_token");
  const desafio = url.searchParams.get("hub.challenge");

  const tokenVerificacion = env.VERIFY_TOKEN || "lumen_hub_2026";

  if (modo === "subscribe" && token === tokenVerificacion) {
    return new Response(desafio, { status: 200 });
  }

  return new Response("Token de verificación incorrecto", { status: 403 });
}

// 2. Recepción y respuesta de mensajes de WhatsApp
export async function onRequestPost({ request, env }) {
  try {
    const datos = await request.json();

    // Extraer el mensaje entrante de la estructura de Meta
    const entrada = datos.entry?.[0];
    const cambio = entrada?.changes?.[0]?.value;
    const mensaje = cambio?.messages?.[0];

    // Si es una notificación de estado (enviado, leído) y no un mensaje nuevo, respondemos OK y salimos
    if (!mensaje) {
      return new Response("OK", { status: 200 });
    }

    const numeroCliente = mensaje.from;
    const textoCliente = mensaje.text?.body;

    // Por ahora solo procesamos mensajes de texto
    if (!textoCliente) {
      await enviarMensajeWhatsApp(
        numeroCliente,
        "Por el momento solo puedo leer mensajes de texto. ¿En qué te ayudo hoy?",
        env
      );
      return new Response("OK", { status: 200 });
    }

    // Consultar a Gemini para generar la respuesta de Lumi
    const respuestaIA = await consultarGemini(textoCliente, env);

    // Enviar la respuesta al WhatsApp del cliente
    await enviarMensajeWhatsApp(numeroCliente, respuestaIA, env);

    return new Response("OK", { status: 200 });
  } catch (error) {
    console.error("Error en webhook de WhatsApp:", error);
    // Siempre devolvemos 200 a Meta para evitar reintentos infinitos
    return new Response("OK", { status: 200 });
  }
}

// Función para pedirle respuesta a Gemini
async function consultarGemini(mensajeUsuario, env) {
  const modelo = "gemini-3.5-flash-lite";
  const urlGemini = `https://generativelanguage.googleapis.com/v1beta/models/${modelo}:generateContent?key=${env.GEMINI_API_KEY}`;

  const cuerpo = {
    system_instruction: {
      parts: [
        {
          text: "Eres Lumi, el asistente virtual de Lumen Hub. Responde siempre en español, de forma amable, clara y breve, ideal para leer desde WhatsApp."
        }
      ]
    },
    contents: [
      {
        role: "user",
        parts: [{ text: mensajeUsuario }]
      }
    ]
  };

  const respuesta = await fetch(urlGemini, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(cuerpo)
  });

  const resultado = await respuesta.json();
  return (
    resultado.candidates?.[0]?.content?.parts?.[0]?.text ||
    "Disculpa, tuve un pequeño problema para responder. ¿Puedes escribirme de nuevo?"
  );
}

// Función para enviar el mensaje de vuelta por la API de WhatsApp
async function enviarMensajeWhatsApp(destinatario, texto, env) {
  const urlMeta = `https://graph.facebook.com/v22.0/${env.WHATSAPP_PHONE_ID}/messages`;

  await fetch(urlMeta, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${env.WHATSAPP_TOKEN}`,
      "Content-Type": "application/json"
    },
    body: JSON.stringify({
      messaging_product: "whatsapp",
      to: destinatario,
      type: "text",
      text: { body: texto }
    })
  });
}
