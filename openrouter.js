const OPENROUTER_ENDPOINT = "https://openrouter.ai/api/v1/chat/completions";

async function chatCompletion({
  apiKey,
  model = "openai/gpt-4o-mini",
  messages,
  temperature = 0.2,
  maxTokens = 2000,
}) {
  if (!apiKey) {
    throw new Error(
      "Missing OpenRouter API key. Set OPENROUTER_API_KEY in your environment."
    );
  }

  const response = await fetch(OPENROUTER_ENDPOINT, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${apiKey}`,
      "HTTP-Referer": "http://localhost",
      "X-Title": "CLI-Agent",
    },
    body: JSON.stringify({
      model,
      messages,
      temperature,
      max_tokens: maxTokens,
    }),
  });

  if (!response.ok) {
    const text = await response.text();
    throw new Error(`OpenRouter request failed (${response.status}): ${text}`);
  }

  const data = await response.json();
  const content = data?.choices?.[0]?.message?.content;

  if (!content) {
    throw new Error("OpenRouter response missing message content.");
  }

  return {
    content,
    raw: data,
  };
}

module.exports = {
  chatCompletion,
};
