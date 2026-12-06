// The chat model used by the assistant.
//
// A chat model is an object with one method:
//   generate({ systemInstruction, contents, tools }) -> Promise<{ content }>
//     systemInstruction: string
//     contents:          Content[]              (the whole conversation so far)
//     tools:             FunctionDeclaration[]
//     content:           the model's reply as one Gemini Content: { role: 'model', parts: Part[] }
//   It throws on any failure.
//
// This is the only file that imports @google/genai or reads the Gemini API key.
// Everything else talks to the interface above, so the real model and the
// scripted test model are interchangeable.

import { GoogleGenAI } from '@google/genai';

export const DEFAULT_MODEL_ID = 'gemini-3.5-flash-lite';
export const REQUEST_TIMEOUT_MS = 30000;

export function isScriptedMode() {
    return process.env.CHAT_MODEL_MODE === 'scripted';
}

// The scripted model makes the assistant answer whatever a test tells it to,
// so it must never be reachable on a production server.
if (isScriptedMode() && process.env.NODE_ENV === 'production') {
    throw new Error('CHAT_MODEL_MODE=scripted is not allowed when NODE_ENV=production.');
}

let geminiModel = null;

// Returns a chat model, or null when the assistant is not configured (no API key).
export function getChatModel() {
    if (isScriptedMode()) {
        // Added in Task 3 of docs/AI agent chatbot implementation.md (backend/chat/scriptedModel.js).
        throw new Error('The scripted chat model is not implemented yet.');
    }

    const apiKey = process.env.GEMINI_API_KEY;
    if (!apiKey) return null;

    if (!geminiModel) {
        const modelId = process.env.CHAT_MODEL_ID || DEFAULT_MODEL_ID;
        geminiModel = createGeminiModel({ apiKey, modelId });
    }
    return geminiModel;
}

function createGeminiModel({ apiKey, modelId }) {
    // Pass the key explicitly: left alone, the SDK reads GOOGLE_API_KEY before GEMINI_API_KEY.
    const ai = new GoogleGenAI({ apiKey, httpOptions: { timeout: REQUEST_TIMEOUT_MS } });

    return {
        // No temperature, topP or topK, no thinking settings, no ai.chats and no
        // automatic function calling: the tool loop lives in our own code.
        // SDK failures are thrown as ApiError (with a numeric status) and propagate.
        async generate({ systemInstruction, contents, tools }) {
            const config = { systemInstruction };
            if (tools?.length) config.tools = [{ functionDeclarations: tools }];

            const response = await ai.models.generateContent({ model: modelId, contents, config });

            // Return the content exactly as received: a function-call part carries a
            // thoughtSignature that Gemini requires back unchanged on the next call.
            const candidate = response.candidates?.[0];
            const content = candidate?.content;
            if (!content?.parts?.length) {
                const finishReason = candidate?.finishReason ?? 'none';
                const blockReason = response.promptFeedback?.blockReason ?? 'none';
                throw new Error(`Gemini returned no content (finishReason: ${finishReason}, blockReason: ${blockReason}).`);
            }
            return { content };
        }
    };
}
