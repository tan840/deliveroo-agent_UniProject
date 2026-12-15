import "dotenv/config";
import OpenAI from "openai";

// ==========================================
// 1. LiteLLM Configuration
// ==========================================

const baseURL = process.env.LITELLM_BASE_URL || "https://llm.bears.disi.unitn.it/v1";
const apiKey = process.env.LITELLM_API_KEY;
const MODEL = process.env.LOCAL_MODEL || "llama-3.3-70b-lmstudio";

if (!apiKey) {
  console.error("Error: missing LITELLM_API_KEY in .env file");
  process.exit(1);
}
console.log(`Using OpenAI-like service at ${baseURL} with model ${MODEL} and token ${apiKey}`);

// ==========================================
// 2. OpenAI-compatible client
// ==========================================

const client = new OpenAI({
  baseURL,
  apiKey,
});

// ==========================================
// 3. First LLM call
// ==========================================

const response = await client.chat.completions.create({
  model: MODEL,
  messages: [
    {
      role: "system",
      content: "What is my name?",
    },
  ],
  temperature: 1,
});

console.log(response.choices[0].message.content);