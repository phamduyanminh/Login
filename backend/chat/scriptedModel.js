// A chat model for tests and local checks that never calls Gemini.
//
// It implements the same interface as the Gemini model in model.js. The script
// travels in the user message, so there is no shared state between requests:
//
//   SCRIPT:[{"tool":"search_employees","input":{"query":"PW001"}},{"text":"Found one."}]
//
// Step kinds:
//   { "tool": name, "input": {...} }                emits one function call
//   { "calls": [{ "tool": name, "input": {...} }] } emits several calls in one response
//   { "text": "..." }                               emits the final reply
//   { "fail": true }                                throws, like a provider outage
//
// Before emitting anything it checks the history the way Gemini does, so a bug
// that would make the real API answer 400 fails here too.

export const SCRIPT_PREFIX = 'SCRIPT:';
export const SCRIPTED_SIGNATURE = 'scripted-signature';

function functionCalls(content) {
    return (content.parts ?? []).filter((part) => part.functionCall);
}

function functionResponses(content) {
    return (content.parts ?? []).filter((part) => part.functionResponse);
}

function isFunctionResponseContent(content) {
    return content.role === 'user' && functionResponses(content).length > 0;
}

function invalid(reason) {
    return new Error(`Invalid history: ${reason}`);
}

// The conditions under which the real Gemini API answers 400.
export function checkHistory(contents) {
    if (!Array.isArray(contents) || contents.length === 0) {
        throw invalid('no contents');
    }
    if (contents[0].role !== 'user') {
        throw invalid('the first content is not from the user');
    }

    contents.forEach((content, i) => {
        if (content.role !== 'model') return;
        const calls = functionCalls(content);
        if (calls.length === 0) return;

        if (calls[0].thoughtSignature !== SCRIPTED_SIGNATURE) {
            throw invalid(`content ${i} lost the thought signature on its first function call`);
        }

        const next = contents[i + 1];
        const responses = next && next.role === 'user' ? functionResponses(next) : [];
        if (responses.length !== calls.length) {
            throw invalid(`content ${i} has ${calls.length} function calls but the next content answers ${responses.length}`);
        }
        calls.forEach((call, j) => {
            if (responses[j].functionResponse.name !== call.functionCall.name) {
                throw invalid(`content ${i + 1} answers ${responses[j].functionResponse.name} where ${call.functionCall.name} was called`);
            }
        });
    });
}

function readScript(contents) {
    let index = -1;
    for (let i = contents.length - 1; i >= 0; i--) {
        const content = contents[i];
        if (content.role === 'user' && !isFunctionResponseContent(content)
            && (content.parts ?? []).some((part) => typeof part.text === 'string')) {
            index = i;
            break;
        }
    }
    if (index === -1) throw new Error('Scripted model: no user message found.');

    const text = contents[index].parts.find((part) => typeof part.text === 'string').text;
    if (!text.startsWith(SCRIPT_PREFIX)) {
        throw new Error('Scripted model: the message has no script.');
    }

    let steps;
    try {
        steps = JSON.parse(text.slice(SCRIPT_PREFIX.length));
    } catch {
        throw new Error('Scripted model: the script is not valid JSON.');
    }
    if (!Array.isArray(steps)) throw new Error('Scripted model: the script must be an array.');

    // One function-response content follows each step that called tools.
    const stepIndex = contents.slice(index + 1).filter(isFunctionResponseContent).length;
    return { steps, stepIndex };
}

function callParts(calls) {
    return calls.map(({ tool, input }, i) => {
        const part = { functionCall: { name: tool, args: input ?? {} } };
        // Gemini puts the signature on the first function-call part only.
        if (i === 0) part.thoughtSignature = SCRIPTED_SIGNATURE;
        return part;
    });
}

export function createScriptedModel() {
    return {
        async generate({ contents }) {
            checkHistory(contents);
            const { steps, stepIndex } = readScript(contents);

            const step = steps[stepIndex];
            if (!step) throw new Error(`Scripted model: the script has no step ${stepIndex + 1}.`);

            if (step.fail) throw new Error('Scripted model: simulated failure.');
            if (typeof step.text === 'string') {
                return { content: { role: 'model', parts: [{ text: step.text }] } };
            }
            if (typeof step.tool === 'string') {
                return { content: { role: 'model', parts: callParts([step]) } };
            }
            if (Array.isArray(step.calls) && step.calls.length > 0) {
                return { content: { role: 'model', parts: callParts(step.calls) } };
            }
            throw new Error(`Scripted model: step ${stepIndex + 1} is not a known kind.`);
        }
    };
}
