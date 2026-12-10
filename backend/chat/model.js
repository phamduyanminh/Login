/**
 * @file Chat model selection. Everything else talks to the {@link ChatModel}
 * interface, never to Gemini directly.
 */

import { GoogleGenAI } from '@google/genai';
import { createScriptedModel } from './scriptedModel.js';

/**
 * A chat model. `generate` throws on any failure.
 *
 * @typedef {object} ChatModel
 * @property {(request: {
 *     systemInstruction: string,
 *     contents: object[],
 *     tools: object[]
 * }) => Promise<{ content: object }>} generate
 *     Sends the whole conversation so far (Gemini Content objects) with the
 *     function declarations, and resolves to the model's reply as one Gemini
 *     Content: `{ role: 'model', parts: Part[] }`.
 */

/** Gemini model used when CHAT_MODEL_ID is not set. */
export const DEFAULT_MODEL_ID = 'gemini-3.5-flash-lite';
/** Timeout for one Gemini request, in milliseconds. */
export const REQUEST_TIMEOUT_MS = 30000;

/**
 * Whether CHAT_MODEL_MODE selects the scripted model instead of Gemini.
 *
 * @returns {boolean}
 */
export function isScriptedMode() {
    return process.env.CHAT_MODEL_MODE === 'scripted';
}

// The scripted model makes the assistant answer whatever a test tells it to,
// so it must never be reachable on a production server.
if (isScriptedMode() && process.env.NODE_ENV === 'production') {
    throw new Error('CHAT_MODEL_MODE=scripted is not allowed when NODE_ENV=production.');
}

let geminiModel = null;
let scriptedModel = null;

/**
 * Returns the chat model, created once and reused.
 *
 * @returns {ChatModel | null} null when the assistant is not configured (no API key).
 */
export function getChatModel() {
    if (isScriptedMode()) {
        scriptedModel ??= createScriptedModel();
        return scriptedModel;
    }

    const apiKey = process.env.GEMINI_API_KEY;
    if (!apiKey) return null;

    if (!geminiModel) {
        const modelId = process.env.CHAT_MODEL_ID || DEFAULT_MODEL_ID;
        geminiModel = createGeminiModel({ apiKey, modelId });
    }
    return geminiModel;
}

/**
 * Creates a {@link ChatModel} backed by the Gemini API.
 *
 * @param {object} options
 * @param {string} options.apiKey
 * @param {string} options.modelId
 * @returns {ChatModel}
 */
function createGeminiModel({ apiKey, modelId }) {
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
